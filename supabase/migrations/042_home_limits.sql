-- The Home page, limits a shop owner can read, and asking for a higher one. Everything here is free.
-- A workspace without a row uses the standard limit in capacity_policy.
create table crm_fake.workspace_limits(
 tenant_id uuid not null references public.tenants(id), resource text not null check(resource in ('outbound','automation')),
 units bigint not null check(units>0), set_at timestamptz not null default clock_timestamp(), primary key(tenant_id,resource));
create table crm_fake.limit_requests(
 tenant_id uuid not null references public.tenants(id), id uuid not null, resource text not null check(resource in ('outbound','automation')),
 why text not null check(length(why) between 1 and 300 and why=btrim(why) and why !~ '[[:cntrl:]]'),
 state text not null default 'open' check(state in ('open','approved','declined')), granted bigint, answer text check(length(answer)<=300),
 asked_by uuid not null, asked_at timestamptz not null default clock_timestamp(), decided_by uuid, decided_at timestamptz, primary key(tenant_id,id),
 check((state='approved')=(granted is not null) and (state='declined')=(answer is not null) and (state='open')=(decided_by is null) and (state='open')=(decided_at is null)));
create unique index one_open_request on crm_fake.limit_requests(tenant_id,resource) where state='open';
create index limit_requests_recent on crm_fake.limit_requests(tenant_id,resource,asked_at desc);
alter table crm_fake.workspace_limits enable row level security;
alter table crm_fake.limit_requests enable row level security;
revoke all on crm_fake.workspace_limits,crm_fake.limit_requests from public,anon,authenticated;
create trigger open_only before insert on crm_fake.limit_requests for each row execute function public.refuse_closed();
create trigger open_only before insert or update on crm_fake.workspace_limits for each row execute function public.refuse_closed();

-- The one place that decides a workspace's daily limit. Never above the limit all workspaces share.
create function crm_fake.tenant_units(w uuid,p crm_fake.capacity_policy) returns bigint
language sql stable set search_path='' as $$
 select least(p.global_units,greatest(p.tenant_units,(select l.units from crm_fake.workspace_limits l where l.tenant_id=w and l.resource=p.resource)))
$$;
-- As 012, with the workspace's own limit. It is read under the lock, so a raise counts from the next reservation.
create or replace function crm_fake.reserve(w uuid,r text,e uuid,n integer) returns text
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
 if n>crm_fake.tenant_units(w,p)-used_tenant then return 'tenant_limit'; end if;
 insert into crm_fake.quota_windows(resource,tenant_id,period,policy_at,reserved)
 values(r,null,d,p.effective_at,n),(r,w,d,p.effective_at,n)
 on conflict(resource,tenant_id,period) do update set reserved=quota_windows.reserved+n,policy_at=excluded.policy_at;
 insert into crm_fake.reservations(tenant_id,resource,event_id,units,period) values(w,r,e,n,d);
 return 'reserved';
end $$;
-- As 020, with the workspace's own limit.
create or replace function crm_fake.campaign_units(w uuid) returns bigint
language sql stable security definer set search_path='' as $$
 select coalesce((select greatest(0,least(
   crm_fake.tenant_units(w,p)-ceil(crm_fake.tenant_units(w,p)*0.2)-coalesce((select sum(q.reserved+case when q.period=(clock_timestamp() at time zone 'UTC')::date then q.committed else 0 end)
     from crm_fake.quota_windows q where q.resource='outbound' and q.tenant_id=w),0),
   p.global_units-ceil(p.global_units*0.2)-coalesce((select sum(q.reserved+case when q.period=(clock_timestamp() at time zone 'UTC')::date then q.committed else 0 end)
     from crm_fake.quota_windows q where q.resource='outbound' and q.tenant_id is null),0)))::bigint
 from crm_fake.capacity_policy p where p.resource='outbound' and p.effective_at<=clock_timestamp() order by p.effective_at desc limit 1),0)
$$;

-- What reserve would allow now. Units on hold from earlier days still count.
create function crm_fake.meter(w uuid,r text) returns jsonb language sql stable set search_path='' as $$
 with p as (select x.policy,crm_fake.tenant_units(w,x.policy) as units from (select c as policy from crm_fake.capacity_policy c where c.resource=r and c.effective_at<=clock_timestamp() order by c.effective_at desc limit 1) x)
 , q as (select coalesce(sum(committed) filter(where tenant_id=w and period=today),0)::bigint as used,coalesce(sum(reserved) filter(where tenant_id=w),0)::bigint as held,
    coalesce(sum(reserved+case when period=today then committed else 0 end) filter(where tenant_id is null),0)::bigint as everyone
   from crm_fake.quota_windows,(select (clock_timestamp() at time zone 'UTC')::date as today) d where resource=r and (tenant_id=w or tenant_id is null))
 select jsonb_build_object('resource',r,'used',q.used,'held',q.held,'limit',p.units,
  'left',greatest(0,least(p.units-q.used-q.held,(p.policy).global_units-q.everyone)),
  'shared',coalesce((p.policy).global_units-q.everyone<p.units-q.used-q.held,false),'highest',coalesce(p.units>=(p.policy).global_units,true)) from q left join p on true
$$;

create function public.usage_overview(workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare zone text; reset timestamptz:=(((clock_timestamp() at time zone 'UTC')::date+1)::timestamp at time zone 'UTC');
begin
 perform public.require_workspace_owner(workspace);
 select t.time_zone into zone from public.tenants t where t.id=workspace;
 return jsonb_build_object('zone',zone,'resets',to_char(reset at time zone zone,'FMHH12:MI am'),'campaigns',crm_fake.campaign_units(workspace),
  'meters',(select jsonb_agg(crm_fake.meter(workspace,r)||jsonb_build_object('request',(select jsonb_build_object('state',l.state,'why',l.why,'answer',l.answer,'granted',l.granted,'at',coalesce(l.decided_at,l.asked_at))
    from crm_fake.limit_requests l where l.tenant_id=workspace and l.resource=r order by l.asked_at desc,l.id limit 1)) order by n) from unnest(array['outbound','automation']) with ordinality x(r,n)),
  -- Each limit here is enforced elsewhere. No limit means there is no fixed one.
  'counts',jsonb_build_array(
   jsonb_build_object('name','leads','used',(select count(*) from public.leads where tenant_id=workspace),'limit',null),
   jsonb_build_object('name','import','used',null,'limit',500),
   jsonb_build_object('name','templates','used',(select count(*) from public.templates where tenant_id=workspace),'limit',null),
   jsonb_build_object('name','pictures','used',(select coalesce(sum(octet_length(bytes)),0) from crm_fake.images where tenant_id=workspace),'limit',10485760),
   jsonb_build_object('name','notes','used',(select coalesce(max(n),0) from (select count(*) n from crm_fake.thread_notes where tenant_id=workspace group by thread_id) x),'limit',500),
   jsonb_build_object('name','stages','used',(select count(*) from public.pipeline_stages where tenant_id=workspace),'limit',12),
   jsonb_build_object('name','fields','used',(select count(*) from public.lead_fields where tenant_id=workspace and not archived),'limit',30),
   jsonb_build_object('name','forms','used',(select count(*) from crm_fake.ad_forms where tenant_id=workspace),'limit',20),
   jsonb_build_object('name','keys','used',(select count(*) from public.api_keys where tenant_id=workspace and revoked_at is null and expires_at>clock_timestamp()),'limit',10),
   jsonb_build_object('name','webhooks','used',(select count(*) from crm_fake.webhooks where tenant_id=workspace and removed_at is null),'limit',5)));
end $$;

create function public.ask_limit(workspace uuid,request uuid,meter text,reason text) returns void
language plpgsql security definer set search_path='' as $$
declare said text:=btrim(reason); found_row crm_fake.limit_requests;
begin
 perform public.require_workspace_owner(workspace);
 if request is null or meter is null or meter not in ('outbound','automation') or said is null or length(said) not between 1 and 300 or said ~ '[[:cntrl:]]' then raise invalid_parameter_value; end if;
 select * into found_row from crm_fake.limit_requests q where q.tenant_id=workspace and q.id=request;
 if found then
   if found_row.resource=meter and found_row.why=said then return; end if;
   raise exception 'refresh_required';
 end if;
 -- Already the highest there is, or nothing can be used at all.
 if (crm_fake.meter(workspace,meter)->>'highest')::boolean then raise invalid_parameter_value; end if;
 insert into crm_fake.limit_requests(tenant_id,id,resource,why,asked_by) values(workspace,request,meter,said,auth.uid()) on conflict do nothing;
 if not found then
   -- The same request arriving twice at once is a success. A second open request is not.
   if exists(select from crm_fake.limit_requests q where q.tenant_id=workspace and q.id=request and q.resource=meter and q.why=said) then return; end if;
   raise exception 'refresh_required';
 end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),request,'higher daily '||case meter when 'outbound' then 'message' else 'automation' end||' limit requested');
end $$;

-- A number approves, a reason declines. Exactly one of them is given.
create function public.decide_limit(workspace uuid,request uuid,units integer,reason text) returns void
language plpgsql security definer set search_path='' as $$
declare q crm_fake.limit_requests; p crm_fake.capacity_policy; said text:=nullif(btrim(reason),''); goal text; what text;
begin
 if not public.is_operator() then raise insufficient_privilege; end if;
 -- The workspace first, as in closing and deleting. A closed one is refused by the trigger on workspace_limits.
 perform 1 from public.tenants x where x.id=workspace for share;
 select * into q from crm_fake.limit_requests x where x.tenant_id=workspace and x.id=request for update;
 if not found then raise insufficient_privilege; end if;
 if (units is null)=(said is null) or length(said)>300 or said ~ '[[:cntrl:]]' then raise invalid_parameter_value; end if;
 goal:=case when units is null then 'declined' else 'approved' end;
 -- A repeated decision after a lost response is a success.
 if q.state=goal and q.decided_by=auth.uid() and q.granted is not distinct from units and q.answer is not distinct from said then return; end if;
 if q.state<>'open' then raise exception 'refresh_required'; end if;
 what:=case q.resource when 'outbound' then 'message' else 'automation' end;
 if goal='approved' then
   select * into p from crm_fake.capacity_policy c where c.resource=q.resource and c.effective_at<=clock_timestamp() order by c.effective_at desc limit 1;
   if not found or units<=crm_fake.tenant_units(workspace,p) or units>p.global_units then raise invalid_parameter_value; end if;
   insert into crm_fake.workspace_limits(tenant_id,resource,units) values(workspace,q.resource,decide_limit.units)
   on conflict(tenant_id,resource) do update set units=excluded.units,set_at=excluded.set_at;
 end if;
 update crm_fake.limit_requests x set state=goal,granted=decide_limit.units,answer=said,decided_by=auth.uid(),decided_at=clock_timestamp() where x.tenant_id=workspace and x.id=request;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),request,
  case goal when 'approved' then 'daily '||what||' limit raised to '||units||' by operator' else 'higher daily '||what||' limit declined by operator: '||said end);
end $$;

-- For the operator: counts only, across all workspaces.
create function crm_fake.health() returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('waiting',(select count(*) from crm_fake.jobs where finished_at is null and failed_at is null),
  'failed',(select count(*) from crm_fake.jobs where finished_at is null and failed_at is not null),
  'oldest_seconds',(select floor(extract(epoch from clock_timestamp()-min(queued_at)))::bigint from crm_fake.jobs where finished_at is null and failed_at is null),
  'queued',(select count(*) from crm_fake.outbound_intents where state='queued')+(select count(*) from crm_fake.recipients where state='pending'),
  'held',(select coalesce(sum(reserved),0) from crm_fake.quota_windows where resource='outbound' and tenant_id is null),
  'unconfirmed',(select count(*) from crm_fake.outbound_intents where state='unknown')+(select count(*) from crm_fake.recipients where state='unknown'),
  'shared',(select coalesce(jsonb_agg(jsonb_build_object('resource',r,'limit',p.global_units,'used',coalesce(q.used,0),'held',coalesce(q.held,0)) order by n),'[]')
    from unnest(array['outbound','automation']) with ordinality x(r,n)
    cross join lateral (select c.global_units from crm_fake.capacity_policy c where c.resource=r and c.effective_at<=clock_timestamp() order by c.effective_at desc limit 1) p
    cross join lateral (select sum(w.committed) filter(where w.period=(clock_timestamp() at time zone 'UTC')::date) as used,sum(w.reserved) as held from crm_fake.quota_windows w where w.resource=r and w.tenant_id is null) q),
  'workspaces',(select coalesce(jsonb_object_agg(state,n),'{}') from (select case when closed_at is null then activation else 'closed' end as state,count(*) n from public.tenants group by 1) y))
$$;
create function crm_fake.open_limits() returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.at,x.id),'[]') from (
  select q.id,q.tenant_id as workspace,t.name,t.activation as state,q.why,q.asked_at as at,q.resource,p.global_units as highest,
   m.v->'limit' as "limit",m.v->'used' as used,m.v->'held' as held
  from crm_fake.limit_requests q join public.tenants t on t.id=q.tenant_id and t.closed_at is null
  cross join lateral (select crm_fake.meter(q.tenant_id,q.resource) as v) m
  left join lateral (select c.global_units from crm_fake.capacity_policy c where c.resource=q.resource and c.effective_at<=clock_timestamp() order by c.effective_at desc limit 1) p on true
  where q.state='open' order by q.asked_at,q.id limit 100) x
$$;
-- As 035, with system health and requests for higher limits.
create or replace function public.operator_queue() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_operator() then raise insufficient_privilege; end if;
 return jsonb_build_object('places',crm_fake.places_left(),'health',crm_fake.health(),'limits',crm_fake.open_limits(),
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

-- What needs attention today. Leads the caller can see, in the workspace's time zone, as in workspace_report.
create function public.home_overview(workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v public.memberships; t public.tenants; midnight timestamptz; steps jsonb;
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 select * into v from public.memberships where tenant_id=workspace and user_id=auth.uid() and active;
 if not found then raise insufficient_privilege; end if;
 select * into t from public.tenants where id=workspace;
 midnight:=(clock_timestamp() at time zone t.time_zone)::date::timestamp at time zone t.time_zone;
 if v.role='owner' then
   steps:=jsonb_build_object('fields',t.crm_version>0,
    'team',exists(select from public.memberships m where m.tenant_id=workspace and m.active and m.role<>'owner')
      or exists(select from public.agent_invites i where i.tenant_id=workspace and i.cancelled_at is null and i.consumed_at is null and i.expires_at>clock_timestamp()),
    'lead',exists(select from public.leads l where l.tenant_id=workspace),
    'template',exists(select from public.templates x where x.tenant_id=workspace and x.state='approved'),
    'automation',exists(select from public.workflows f where f.tenant_id=workspace and f.enabled),
    -- A paused workspace was approved before.
    'approved',t.activation in ('approved','restricted'));
 end if;
 return (with seen as materialized(select l.id,l.created_at from public.leads l where l.tenant_id=workspace and public.visible_lead(l.tenant_id,l.assigned))
 , due as materialized(select k.due_at from public.tasks k join seen s on s.id=k.lead_id where k.tenant_id=workspace and k.done_at is null)
 select jsonb_build_object(
  -- Analysts have no chats. The rest matches "unanswered" in the report.
  'waiting',case when v.role<>'analyst' then (select count(*) from crm_fake.threads c join seen s on s.id=c.lead_id where c.tenant_id=workspace and not c.opted_out and c.done_at is null
    and exists(select from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id where m.tenant_id=workspace and m.thread_id=c.id and i.kind='text'
      and least(i.occurred_at,i.received_at)>coalesce((select max(o.created_at) from crm_fake.outbound_intents o where o.tenant_id=workspace and o.thread_id=c.id and o.created_by is not null and o.state<>'cancelled'),'-infinity'))) end,
  'overdue',(select count(*) from due where due_at<clock_timestamp()),
  'due',(select count(*) from due where due_at>=clock_timestamp() and due_at<((midnight at time zone t.time_zone)+interval '1 day') at time zone t.time_zone),
  'fresh',(select count(*) from seen where created_at>=midnight),
  'setup',steps,'sending',case when v.role='owner' then crm_fake.meter(workspace,'outbound') end));
end $$;

revoke all on all functions in schema crm_fake from public,anon,authenticated;
revoke all on function public.home_overview(uuid),public.usage_overview(uuid),public.ask_limit(uuid,uuid,text,text),public.decide_limit(uuid,uuid,integer,text) from public,anon;
grant execute on function public.home_overview(uuid),public.usage_overview(uuid),public.ask_limit(uuid,uuid,text,text),public.decide_limit(uuid,uuid,integer,text) to authenticated;
