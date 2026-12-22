create schema crm_fake;
revoke all on schema crm_fake from public,anon,authenticated;
create table crm_fake.numbers(
 tenant_id uuid not null references public.tenants(id), phone uuid not null unique,
 enabled boolean not null default true, primary key(tenant_id,phone)
);
create table crm_fake.inbound(
 tenant_id uuid not null, id uuid not null default gen_random_uuid(),
 phone uuid not null, external_id uuid not null, contact uuid not null,
 kind text not null check(kind in ('text','opt_out')),
 body text not null check(length(body) between 1 and 4096),
 occurred_at timestamptz not null, received_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), unique(phone,external_id),
 foreign key(tenant_id,phone) references crm_fake.numbers(tenant_id,phone)
);
create table crm_fake.jobs(
 tenant_id uuid not null, inbound_id uuid not null, priority smallint not null,
 queued_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,inbound_id),
 foreign key(tenant_id,inbound_id) references crm_fake.inbound(tenant_id,id)
);
create index fake_jobs_priority on crm_fake.jobs(priority,queued_at,inbound_id);
alter table crm_fake.numbers enable row level security;
alter table crm_fake.inbound enable row level security;
alter table crm_fake.jobs enable row level security;
revoke all on all tables in schema crm_fake from public,anon,authenticated;

create function crm_fake.ingest(p_phone uuid,p_external uuid,p_contact uuid,p_kind text,p_body text,p_occurred timestamptz)
returns text language plpgsql security definer set search_path='' as $$
declare workspace uuid; event_id uuid;
begin
 select tenant_id into workspace from crm_fake.numbers where phone=p_phone and enabled for share;
 if not found then return 'unknown'; end if;
 insert into crm_fake.inbound(tenant_id,phone,external_id,contact,kind,body,occurred_at)
 values(workspace,p_phone,p_external,p_contact,p_kind,p_body,p_occurred)
 on conflict(phone,external_id) do nothing returning id into event_id;
 if event_id is null then
   if exists(select from crm_fake.inbound where tenant_id=workspace and phone=p_phone and external_id=p_external
     and contact=p_contact and kind=p_kind and body=p_body and occurred_at=p_occurred)
   then return 'duplicate'; end if;
   return 'conflict';
 end if;
 insert into crm_fake.jobs(tenant_id,inbound_id,priority)
 values(workspace,event_id,case when p_kind='opt_out' then 0 else 1 end);
 return 'created';
end $$;
revoke all on function crm_fake.ingest(uuid,uuid,uuid,text,text,timestamptz) from public,anon,authenticated;