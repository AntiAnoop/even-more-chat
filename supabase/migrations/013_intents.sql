-- Trusted fake worker only. Client authorization is a separate boundary.
create table crm_fake.outbound_intents(
 tenant_id uuid not null, id uuid not null, thread_id uuid not null,
 resource text not null default 'outbound' check(resource='outbound'),
 body text not null check(length(btrim(body)) between 1 and 4096 and length(body)<=4096),
 created_at timestamptz not null default clock_timestamp(),
 state text not null default 'queued' check(state in ('queued','sending','unknown','sent','cancelled')),
 primary key(tenant_id,id),
 foreign key(tenant_id,thread_id) references crm_fake.threads(tenant_id,id),
 foreign key(tenant_id,resource,id) references crm_fake.reservations(tenant_id,resource,event_id)
);
alter table crm_fake.outbound_intents enable row level security;
revoke all on crm_fake.outbound_intents from public,anon,authenticated;
create index inbound_opt_out on crm_fake.inbound(tenant_id,phone,contact) where kind='opt_out';
-- Serialize with ingest's FOR SHARE lock before reading pending opt-outs.
-- Recheck at dispatch because consent and the service window can change.
create function crm_fake.reply_allowed(w uuid,t uuid) returns boolean
language plpgsql set search_path='' as $$
declare target crm_fake.threads;
begin
 perform 1 from crm_fake.numbers n join crm_fake.threads h using(tenant_id,phone)
 where n.tenant_id=w and h.id=t and n.enabled for update of n;
 if not found then return false; end if;
 select * into target from crm_fake.threads where tenant_id=w and id=t for share;
 if not found or target.opted_out or target.last_inbound<=clock_timestamp()-interval '24 hours'
   or target.last_inbound>clock_timestamp() then return false; end if;
 return not exists(select from crm_fake.inbound where tenant_id=w and phone=target.phone
   and contact=target.contact and kind='opt_out');
end $$;
revoke all on function crm_fake.reply_allowed(uuid,uuid) from public,anon,authenticated;

create function crm_fake.queue_reply(w uuid,t uuid,e uuid,msg text) returns text
language plpgsql set search_path='' as $$
declare prior crm_fake.outbound_intents; result text; allowed boolean;
begin
 if w is null or t is null or e is null or msg is null or msg !~ '[^[:space:]]' or length(msg)>4096
 then raise invalid_parameter_value; end if;
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'capacity_requires_read_committed'; end if;
 allowed:=crm_fake.reply_allowed(w,t);
 perform pg_advisory_xact_lock(7021,hashtext('outbound'));
 select * into prior from crm_fake.outbound_intents where tenant_id=w and id=e;
 if found then
   if prior.thread_id<>t or prior.body<>msg then return 'conflict'; end if;
   return prior.state;
 end if;
 if not allowed then return 'blocked'; end if;
 if exists(select from crm_fake.reservations where tenant_id=w and resource='outbound' and event_id=e)
 then return 'conflict'; end if;
 result:=crm_fake.reserve(w,'outbound',e,1);
 if result<>'reserved' then return result; end if;
 insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body) values(w,e,t,msg);
 return 'queued';
end $$;
revoke all on function crm_fake.queue_reply(uuid,uuid,uuid,text) from public,anon,authenticated;
