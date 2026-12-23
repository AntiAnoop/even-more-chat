-- A chat from a number that is not a lead yet also waits for a reply. Home and the report left it out.
-- Only people who see every lead see such chats, as in chat_rows. An erased person's chat never waits.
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
  'waiting',case when v.role<>'analyst' then (select count(*) from crm_fake.threads c left join seen s on s.id=c.lead_id where c.tenant_id=workspace
    and (s.id is not null or c.lead_id is null and workspace=any((select public.full_workspaces())::uuid[])) and not c.opted_out and c.done_at is null
    and exists(select from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id where m.tenant_id=workspace and m.thread_id=c.id and i.kind='text' and i.body<>'[erased]'
      and least(i.occurred_at,i.received_at)>coalesce((select max(o.created_at) from crm_fake.outbound_intents o where o.tenant_id=workspace and o.thread_id=c.id and o.created_by is not null and o.state<>'cancelled'),'-infinity'))) end,
  'overdue',(select count(*) from due where due_at<clock_timestamp()),
  'due',(select count(*) from due where due_at>=clock_timestamp() and due_at<((midnight at time zone t.time_zone)+interval '1 day') at time zone t.time_zone),
  'fresh',(select count(*) from seen where created_at>=midnight),
  'setup',steps,'sending',case when v.role='owner' then crm_fake.meter(workspace,'outbound') end));
end $function$;

create or replace function public.lead_report(workspace uuid, days integer, person uuid, origin text)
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
 return (with mine as materialized(
   select l.id,l.source,l.assigned,l.created_at,l.stage,p.outcome from public.leads l
   join public.pipeline_stages p on p.tenant_id=l.tenant_id and p.name=l.stage
   where l.tenant_id=workspace and (l.tenant_id=any((select public.full_workspaces())::uuid[]) or l.tenant_id||':'||l.assigned=any((select public.seen_assignees())::text[]))
 ), seen as materialized(
   select * from mine where (person is null or assigned=person) and (origin is null or coalesce(source,'Not set')=origin)
 ), fresh as (select * from seen where created_at>=since)
 , chats as materialized(
   select h.id,h.last_inbound,h.opted_out,h.done_at from crm_fake.threads h left join seen s on s.id=h.lead_id where h.tenant_id=workspace
    and (s.id is not null or h.lead_id is null and person is null and origin is null and workspace=any((select public.full_workspaces())::uuid[]))
 ), human as materialized(
   select o.thread_id,o.created_by,o.created_at as at,lag(o.created_at) over(partition by o.thread_id order by o.created_at) as previous
   from crm_fake.outbound_intents o join chats c on c.id=o.thread_id
   where o.tenant_id=workspace and o.created_by is not null and o.state<>'cancelled'
 ), incoming as materialized(
   select m.thread_id,least(i.occurred_at,i.received_at) as at from crm_fake.messages m join chats c on c.id=m.thread_id
   join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id where m.tenant_id=workspace and i.kind='text' and i.body<>'[erased]'
 ), answered as (
   -- From the first unanswered customer message to the next reply by a person.
   select extract(epoch from h.at-(select min(i.at) from incoming i where i.thread_id=h.thread_id and i.at<=h.at and (h.previous is null or i.at>h.previous)))/60 as minutes
   from human h where h.at>=since)
 select jsonb_build_object('zone',zone,
  -- What the two filters offer. They do not shrink when one is chosen.
  'origins',(select coalesce(jsonb_agg(x.name order by x.n desc,x.name),'[]') from (select coalesce(source,'Not set') as name,count(*) n from mine group by 1 order by 2 desc,1 limit 50) x),
  'people',case when v.role in ('owner','manager') then (select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',u.email) order by u.email),'[]') from public.memberships m join auth.users u on u.id=m.user_id
    where m.tenant_id=workspace and m.active and m.role='agent' and (v.role='owner' or v.sees_all or m.team=v.team)) else '[]' end,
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
    from public.memberships m join auth.users u on u.id=m.user_id where m.tenant_id=workspace and m.active and m.role='agent' and (person is null or m.user_id=person) and (v.role='owner' or v.sees_all or m.team=v.team) limit 100) y) end,
  'campaigns',case when person is null and origin is null and v.role in ('owner','manager') then (select coalesce(jsonb_object_agg(state,n),'{}') from (select r.state,count(*) n from crm_fake.recipients r
    join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id where r.tenant_id=workspace and c.scheduled_at>=since and (v.role='owner' or c.created_by=v.user_id) group by r.state) z) end,
  'automations',case when person is null and origin is null and v.role in ('owner','manager') then (select coalesce(jsonb_object_agg(state,n),'{}') from (select r.state,count(*) n from crm_fake.runs r
    join public.workflows f on f.tenant_id=r.tenant_id and f.id=r.workflow_id where r.tenant_id=workspace and r.started_at>=since and (v.role='owner' or f.created_by=v.user_id) group by r.state) z) end));
end $function$;
