-- Who may see a lead was worked out again for every row: sign-in, two-step level, membership and team.
-- These two give the same answer once per request. The rule itself is unchanged: owners see everything,
-- agents their own leads, managers and analysts the leads of active people in their team.
create function public.full_workspaces() returns uuid[] language sql stable security definer set search_path='' as $$
 select case when public.verified_member() then array(select v.tenant_id from public.memberships v where v.user_id=auth.uid() and v.active and v.role='owner') else '{}'::uuid[] end
$$;
create function public.seen_assignees() returns text[] language sql stable security definer set search_path='' as $$
 select case when public.verified_member() then array(
  select v.tenant_id||':'||v.user_id from public.memberships v where v.user_id=auth.uid() and v.active and v.role='agent'
  union select a.tenant_id||':'||a.user_id from public.memberships v join public.memberships a on a.tenant_id=v.tenant_id and a.active and a.team=v.team
   where v.user_id=auth.uid() and v.active and v.role in ('manager','analyst')) else '{}'::text[] end
$$;
revoke all on function public.full_workspaces(),public.seen_assignees() from public,anon;
grant execute on function public.full_workspaces(),public.seen_assignees() to authenticated;

drop policy scoped on public.leads;
create policy scoped on public.leads for select to authenticated using(
 tenant_id=any((select public.full_workspaces())::uuid[]) or tenant_id||':'||assigned=any((select public.seen_assignees())::text[]));

-- The same functions as before, with the check above.
CREATE OR REPLACE FUNCTION crm_fake.chat_rows(workspace uuid)
 RETURNS TABLE(thread_id uuid, lead_name text, last_inbound timestamp with time zone, opted_out boolean, preview text, done boolean, lead_id uuid, unread integer, last_at timestamp with time zone, mine boolean, bot boolean, state text, progress text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select h.id,l.name,h.last_inbound,h.opted_out or exists(
   select from crm_fake.inbound i where i.tenant_id=h.tenant_id and i.phone=h.phone
   and i.contact=h.contact and i.kind='opt_out'),latest.preview,h.done_at is not null,
   l.id,fresh.n,coalesce(latest.at,h.last_inbound),coalesce(latest.mine,false),coalesce(latest.bot,false),latest.state,latest.progress
 from crm_fake.threads h
 join public.memberships v on v.tenant_id=h.tenant_id and v.user_id=auth.uid() and v.active
 left join public.leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id
 left join lateral (
   select * from (
     (select i.id,left(i.body,160) as preview,least(i.occurred_at,i.received_at) as at,false as mine,false as bot,null::text as state,null::text as progress from crm_fake.messages m
      join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
      where m.tenant_id=h.tenant_id and m.thread_id=h.id and i.phone=h.phone and i.contact=h.contact
      order by least(i.occurred_at,i.received_at) desc,i.id desc limit 1)
     union all
     (select o.id,left(o.body,160),o.created_at,true,o.run_id is not null,o.state,o.progress from crm_fake.outbound_intents o
      where o.tenant_id=h.tenant_id and o.thread_id=h.id order by o.created_at desc,o.id desc limit 1)) x
   order by x.at desc,x.id desc limit 1
 ) latest on true
 left join crm_fake.thread_reads r on r.tenant_id=h.tenant_id and r.thread_id=h.id and r.user_id=v.user_id
 cross join lateral (
   select count(*)::integer as n from (select from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
    where m.tenant_id=h.tenant_id and m.thread_id=h.id and i.received_at>coalesce(r.seen_at,'-infinity') limit 100) few
 ) fresh
 where h.tenant_id=workspace and v.role in ('owner','manager','agent')
 and (h.tenant_id=any((select public.full_workspaces())::uuid[]) or h.tenant_id||':'||l.assigned=any((select public.seen_assignees())::text[]))
$function$;

CREATE OR REPLACE FUNCTION public.home_overview(workspace uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 return (with seen as materialized(select l.id,l.created_at from public.leads l where l.tenant_id=workspace and (l.tenant_id=any((select public.full_workspaces())::uuid[]) or l.tenant_id||':'||l.assigned=any((select public.seen_assignees())::text[])))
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
end $function$;

CREATE OR REPLACE FUNCTION public.workspace_report(workspace uuid, days integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.memberships; since timestamptz; first_day date; zone text:=(select t.time_zone from public.tenants t where t.id=workspace);
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 select * into v from public.memberships where tenant_id=workspace and user_id=auth.uid() and active;
 if not found then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 first_day:=(clock_timestamp() at time zone zone)::date-(days-1);
 since:=first_day::timestamp at time zone zone;
 return (with seen as materialized(
   select l.id,l.source,l.assigned,l.created_at,l.stage,p.outcome from public.leads l
   join public.pipeline_stages p on p.tenant_id=l.tenant_id and p.name=l.stage
   where l.tenant_id=workspace and (l.tenant_id=any((select public.full_workspaces())::uuid[]) or l.tenant_id||':'||l.assigned=any((select public.seen_assignees())::text[]))
 ), fresh as (select * from seen where created_at>=since)
 , chats as materialized(
   select h.id,h.last_inbound,h.opted_out,h.done_at from crm_fake.threads h join seen s on s.id=h.lead_id where h.tenant_id=workspace
 ), human as materialized(
   select o.thread_id,o.created_by,o.created_at as at,lag(o.created_at) over(partition by o.thread_id order by o.created_at) as previous
   from crm_fake.outbound_intents o join chats c on c.id=o.thread_id
   where o.tenant_id=workspace and o.created_by is not null and o.state<>'cancelled'
 ), incoming as materialized(
   select m.thread_id,least(i.occurred_at,i.received_at) as at from crm_fake.messages m join chats c on c.id=m.thread_id
   join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id where m.tenant_id=workspace and i.kind='text'
 ), answered as (
   -- From the first unanswered customer message to the next reply by a person.
   select extract(epoch from h.at-(select min(i.at) from incoming i where i.thread_id=h.thread_id and i.at<=h.at and (h.previous is null or i.at>h.previous)))/60 as minutes
   from human h where h.at>=since)
 select jsonb_build_object('zone',zone,
  'added',(select count(*) from fresh),'won',(select count(*) from fresh where outcome='won'),'total',(select count(*) from seen),
  'daily',(select jsonb_agg(jsonb_build_object('day',d::date,'n',(select count(*) from fresh f where (f.created_at at time zone zone)::date=d::date)) order by d)
    from generate_series(first_day::timestamp,(first_day+days-1)::timestamp,interval '1 day') d),
  'stages',(select coalesce(jsonb_agg(jsonb_build_object('name',p.name,'n',(select count(*) from seen s where s.stage=p.name)) order by p.position,p.id),'[]') from public.pipeline_stages p where p.tenant_id=workspace),
  'sources',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select coalesce(source,'Not set') as name,count(*) as n,count(*) filter(where outcome='won') as won from fresh group by 1 order by 2 desc,1 limit 10) x),
  'replies',(select count(*) from human where at>=since),'median_minutes',(select round(percentile_cont(0.5) within group(order by minutes)::numeric,1) from answered where minutes is not null),
  'unanswered',(select count(*) from chats c where not c.opted_out and c.done_at is null and exists(select from incoming i where i.thread_id=c.id
    and i.at>coalesce((select max(h.at) from human h where h.thread_id=c.id),'-infinity'))),
  'overdue',(select count(*) from public.tasks t join seen s on s.id=t.lead_id where t.tenant_id=workspace and t.done_at is null and t.due_at<clock_timestamp()),
  'members',case when v.role in ('owner','manager') then (select coalesce(jsonb_agg(to_jsonb(y) order by y.name),'[]') from (
    select u.email::text as name,(select count(*) from seen s where s.assigned=m.user_id) as leads,(select count(*) from human h where h.created_by=m.user_id and h.at>=since) as replies,
     (select count(*) from fresh s where s.assigned=m.user_id and s.outcome='won') as won
    from public.memberships m join auth.users u on u.id=m.user_id where m.tenant_id=workspace and m.active and m.role='agent' and (v.role='owner' or m.team=v.team) limit 100) y) end,
  'campaigns',case when v.role in ('owner','manager') then (select coalesce(jsonb_object_agg(state,n),'{}') from (select r.state,count(*) n from crm_fake.recipients r
    join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id where r.tenant_id=workspace and c.scheduled_at>=since and (v.role='owner' or c.created_by=v.user_id) group by r.state) z) end,
  'automations',case when v.role in ('owner','manager') then (select coalesce(jsonb_object_agg(state,n),'{}') from (select r.state,count(*) n from crm_fake.runs r
    join public.workflows f on f.tenant_id=r.tenant_id and f.id=r.workflow_id where r.tenant_id=workspace and r.started_at>=since and (v.role='owner' or f.created_by=v.user_id) group by r.state) z) end));
end $function$;

-- An empty search no longer looks inside every lead.
CREATE OR REPLACE FUNCTION public.find_leads(workspace uuid, search text, in_stage text, skip integer)
 RETURNS TABLE(id uuid, name text, stage text, version integer, phone text, assigned uuid, tags text[], next_due timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select l.id,l.name,l.stage,l.version,l.phone,l.assigned,l.tags,
  (select min(t.due_at) from public.tasks t where t.tenant_id=l.tenant_id and t.lead_id=l.id and t.done_at is null)
 from public.leads l where l.tenant_id=workspace and (in_stage is null or l.stage=in_stage)
 and (coalesce(btrim(search),'')='' or public.lead_matches(l,search))
 order by l.created_at desc,l.id limit 21 offset least(greatest(skip,0),10000)
$function$;

CREATE OR REPLACE FUNCTION public.lead_board(workspace uuid, search text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(jsonb_agg(jsonb_build_object('stage',s.name,'outcome',s.outcome,'color',s.color,'total',c.total,'leads',c.leads) order by s.position,s.name),'[]')
 from public.pipeline_stages s cross join lateral (
  select count(*) as total,coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'stage',m.stage,'version',m.version,'phone',m.phone,
    'assigned',m.assigned,'tags',m.tags,'next_due',(select min(t.due_at) from public.tasks t where t.tenant_id=workspace and t.lead_id=m.id and t.done_at is null)) order by m.n) filter(where m.n<=20),'[]') as leads
  from (select l.*,row_number() over(order by l.created_at desc,l.id) as n from public.leads l where l.tenant_id=workspace and l.stage=s.name
   and (coalesce(btrim(search),'')='' or public.lead_matches(l,search))) m) c
 where s.tenant_id=workspace
$function$;

-- The permission of one lead used to look through every chat. Same answer, now through the leads that share its number.
create or replace function public.consent_state(workspace uuid,lead uuid) returns text language sql stable security definer set search_path='' as $$
 select case when exists(
   select from (select o.id from public.leads o where o.tenant_id=l.tenant_id and o.id=l.id union select o.id from public.leads o where o.tenant_id=l.tenant_id and o.phone=l.phone) same
   join crm_fake.threads h on h.tenant_id=l.tenant_id and h.lead_id=same.id
   where h.opted_out or exists(select from crm_fake.inbound i where i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact and i.kind='opt_out')
 ) or exists(select from crm_fake.stopped_numbers s where s.tenant_id=l.tenant_id and s.digest=crm_fake.number_digest(l.tenant_id,l.phone))
 then 'stopped' else coalesce((
   select e.action from public.consent_events e where e.tenant_id=l.tenant_id
   and (e.phone=l.phone or (e.phone is null and e.lead_id=l.id)) order by e.seq desc limit 1),'unknown') end
 from public.leads l where l.tenant_id=workspace and l.id=lead
$$;
create index inbound_contact on crm_fake.inbound(tenant_id,phone,contact);
create index recipients_lead on crm_fake.recipients(tenant_id,lead_id);
create index runs_lead on crm_fake.runs(tenant_id,lead_id) where lead_id is not null;

revoke all on all functions in schema crm_fake from public,anon,authenticated;
