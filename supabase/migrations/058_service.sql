-- Running the CRM on a server: a database role of its own for the background worker, signs of life, and backup times.
-- The worker can change workspace data but not accounts, operators or the database's structure. The role cannot sign in until
-- whoever sets up the server gives it a password (docs/LAUNCH.md).
do $$ begin
 if not exists(select from pg_catalog.pg_roles where rolname='crm_worker') then create role crm_worker nologin bypassrls; end if;
end $$;
create table crm_fake.service(what text primary key check(what in ('worker','backup')),
 at timestamptz not null default clock_timestamp(),detail text check(length(detail)<=100));
alter table crm_fake.service enable row level security;
-- Called after every good round of the worker, and after every finished backup.
create function crm_fake.report_service(kind text,note text default null) returns void
language sql security definer set search_path='' as $$
 insert into crm_fake.service(what,at,detail) values(kind,clock_timestamp(),left(note,100))
 on conflict(what) do update set at=excluded.at,detail=excluded.detail
$$;
-- Ages in seconds and counts only. Never names or content.
create function crm_fake.service_state() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'worker',(select floor(extract(epoch from clock_timestamp()-s.at))::int from crm_fake.service s where s.what='worker'),
  'backup',(select floor(extract(epoch from clock_timestamp()-s.at))::int from crm_fake.service s where s.what='backup'),
  'waiting',(select floor(extract(epoch from clock_timestamp()-min(j.queued_at)))::int from crm_fake.jobs j where j.finished_at is null and j.failed_at is null),
  'failed',(select count(*)::int from crm_fake.jobs j where j.finished_at is null and j.failed_at is not null),
  -- Without a daily limit for messages and automations, every one of them is refused.
  'limits',(select count(distinct p.resource)=2 from crm_fake.capacity_policy p where p.resource in ('outbound','automation') and p.effective_at<=clock_timestamp()))
$$;
-- As 056, with the state of the service.
create or replace function public.operator_queue() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_operator() then raise insufficient_privilege; end if;
 return jsonb_build_object('places',crm_fake.places_left(),'health',crm_fake.health(),'limits',crm_fake.open_limits(),'raised',crm_fake.raised_limits(),'service',crm_fake.service_state(),
  'items',(select coalesce(jsonb_agg(to_jsonb(x) order by x.state<>'requested',x.requested_at,x.id),'[]') from (
    select t.id,t.name,t.activation as state,t.review as version,t.requested_at,t.closed_at is not null as closed,
     (select count(*) from public.memberships m where m.tenant_id=t.id and m.active) as members,
     (select count(*) from public.leads l where l.tenant_id=t.id) as leads,
     (select count(*) from crm_fake.inbound i where i.tenant_id=t.id)+(select count(*) from crm_fake.outbound_intents o where o.tenant_id=t.id)
       +(select count(*) from crm_fake.recipients r where r.tenant_id=t.id and r.attempt is not null) as messages,
     (select count(*) from crm_fake.outbound_intents o where o.tenant_id=t.id and o.state='unknown')
       +(select count(*) from crm_fake.recipients r where r.tenant_id=t.id and r.state='unknown') as held,
     (select count(*) from crm_fake.jobs j where j.tenant_id=t.id and j.finished_at is null and (j.failed_at is not null or j.queued_at<clock_timestamp()-interval '5 minutes')) as stuck
    from public.tenants t where t.activation in ('approved','restricted')
      -- Many requests must never hide a workspace that may need a pause.
      or t.id in (select q.id from public.tenants q where q.activation='requested' order by q.requested_at,q.id limit 100)) x),
  'recent',(select coalesce(jsonb_agg(to_jsonb(y) order by y.at desc),'[]') from (
    select t.id||'-'||g.seq as id,t.name,g.decision,g.reason,g.at,g.actor=auth.uid() as mine
    from crm_fake.operator_log g join public.tenants t on t.id=g.tenant_id order by g.at desc limit 20) y));
end $$;
grant usage on schema public,crm_fake to crm_worker;
grant select,insert,update,delete on all tables in schema public,crm_fake to crm_worker;
revoke all on crm_fake.operators,crm_fake.operator_log,public.recovery_codes,public.recovery_tries from crm_worker;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
grant execute on all functions in schema crm_fake to crm_worker;
-- The only functions outside that schema that its jobs call with their own rights.
do $$ declare f regprocedure; begin
 for f in select p.oid::regprocedure from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname in ('consent_state','stable_id','valid_details') loop
  execute format('grant execute on function %s to crm_worker',f);
 end loop;
end $$;
grant usage on all sequences in schema public,crm_fake to crm_worker;
-- Deleting a closed workspace also removes its operator history, which the worker cannot touch by itself.
alter function crm_fake.delete_closed() security definer;
-- Tables and functions of later migrations.
alter default privileges in schema public,crm_fake grant select,insert,update,delete on tables to crm_worker;
alter default privileges in schema crm_fake grant execute on functions to crm_worker;
alter default privileges in schema public,crm_fake grant usage on sequences to crm_worker;
