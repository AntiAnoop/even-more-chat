-- Synthetic, non-monetary usage. No policy means voluntary work is disabled.
create table crm_fake.capacity_policy(
 resource text not null check(resource in ('outbound','automation')),
 effective_at timestamptz not null,
 global_units bigint not null check(global_units>=0),
 tenant_units bigint not null check(tenant_units>=0 and tenant_units<=global_units),
 primary key(resource,effective_at)
);
create table crm_fake.quota_windows(
 resource text not null, tenant_id uuid references public.tenants(id),
 period date not null, policy_at timestamptz not null,
 committed bigint not null default 0 check(committed>=0),
 reserved bigint not null default 0 check(reserved>=0),
 foreign key(resource,policy_at) references crm_fake.capacity_policy(resource,effective_at),
 unique nulls not distinct(resource,tenant_id,period)
);
create table crm_fake.reservations(
 tenant_id uuid not null references public.tenants(id), resource text not null,
 event_id uuid not null, units integer not null check(units>0), period date not null,
 state text not null default 'reserved' check(state in ('reserved','unknown','settled','released')),
 primary key(tenant_id,resource,event_id),
 foreign key(resource,tenant_id,period) references crm_fake.quota_windows(resource,tenant_id,period)
);
alter table crm_fake.capacity_policy enable row level security;
alter table crm_fake.quota_windows enable row level security;
alter table crm_fake.reservations enable row level security;
revoke all on crm_fake.capacity_policy,crm_fake.quota_windows,crm_fake.reservations from public,anon,authenticated;

create function crm_fake.reserve(w uuid,r text,e uuid,n integer) returns text
language plpgsql security definer set search_path='' as $$
declare p crm_fake.capacity_policy; prior crm_fake.reservations; d date; used_global bigint; used_tenant bigint;
begin
 if n is null or n<1 or w is null or e is null or r is null then raise invalid_parameter_value; end if;
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'capacity_requires_read_committed'; end if;
 perform pg_advisory_xact_lock(7021,hashtext(r));
 select * into prior from crm_fake.reservations where tenant_id=w and resource=r and event_id=e;
 if found then
  if prior.units<>n then return 'conflict'; end if;
  return prior.state;
 end if;
 select * into p from crm_fake.capacity_policy where resource=r and effective_at<=clock_timestamp()
 order by effective_at desc limit 1;
 if not found then return 'disabled'; end if;
 d:=(clock_timestamp() at time zone 'UTC')::date;
 -- Unresolved earlier reservations continue to consume headroom until reconciled.
 select coalesce(sum(reserved+case when period=d then committed else 0 end) filter(where tenant_id is null),0),
        coalesce(sum(reserved+case when period=d then committed else 0 end) filter(where tenant_id=w),0)
 into used_global,used_tenant from crm_fake.quota_windows
 where resource=r and (tenant_id is null or tenant_id=w) and (period=d or reserved>0);
 if n>p.global_units-used_global then return 'global_limit'; end if;
 if n>p.tenant_units-used_tenant then return 'tenant_limit'; end if;
 insert into crm_fake.quota_windows(resource,tenant_id,period,policy_at,reserved)
 values(r,null,d,p.effective_at,n),(r,w,d,p.effective_at,n)
 on conflict(resource,tenant_id,period) do update set reserved=quota_windows.reserved+n,policy_at=excluded.policy_at;
 insert into crm_fake.reservations(tenant_id,resource,event_id,units,period) values(w,r,e,n,d);
 return 'reserved';
end $$;
revoke all on function crm_fake.reserve(uuid,text,uuid,integer) from public,anon,authenticated;
create function crm_fake.resolve_capacity(w uuid,r text,e uuid,outcome text) returns text
language plpgsql security definer set search_path='' as $$
declare prior crm_fake.reservations; changed int;
begin
 if outcome is null or outcome not in ('unknown','settled','released') then raise invalid_parameter_value; end if;
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'capacity_requires_read_committed'; end if;
 perform pg_advisory_xact_lock(7021,hashtext(r));
 select * into prior from crm_fake.reservations where tenant_id=w and resource=r and event_id=e for update;
 if not found then return 'missing'; end if;
 if prior.state=outcome then return outcome; end if;
 if prior.state in ('released','settled') then return 'conflict'; end if;
 if outcome<>'unknown' then
   update crm_fake.quota_windows set reserved=reserved-prior.units,
     committed=committed+case when outcome='settled' then prior.units else 0 end
   where resource=r and period=prior.period and (tenant_id=w or tenant_id is null);
   get diagnostics changed=row_count;
   if changed<>2 then raise exception 'inconsistent_capacity_windows'; end if;
 end if;
 update crm_fake.reservations set state=outcome where tenant_id=w and resource=r and event_id=e;
 return outcome;
end $$;
revoke all on function crm_fake.resolve_capacity(uuid,text,uuid,text) from public,anon,authenticated;
