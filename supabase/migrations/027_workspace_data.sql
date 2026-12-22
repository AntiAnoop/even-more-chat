-- Workspace settings, automatic clean-up, and closing a workspace.
alter table public.tenants add column time_zone text not null default 'Asia/Kolkata',
 add column keep_days integer not null default 90 check(keep_days in (30,90,180,365)),
 add column closed_at timestamptz, add column paused_members uuid[] not null default '{}';
create function public.workspace_settings(workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return (select jsonb_build_object('name',t.name,'time_zone',t.time_zone,'keep_days',t.keep_days,'closed_at',t.closed_at,'delete_at',t.closed_at+interval '30 days') from public.tenants t where t.id=workspace);
end $$;
create function public.save_workspace_settings(workspace uuid,zone text,days integer) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 if zone is null or days is null or not exists(select from pg_catalog.pg_timezone_names z where z.name=zone and zone ~ '^([A-Z][A-Za-z_]+/[A-Za-z_/-]+|UTC)$') then raise invalid_parameter_value; end if;
 update public.tenants set time_zone=zone,keep_days=days where id=workspace;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'settings changed: '||zone||', keep messages '||days||' days');
end $$;

-- As 021, using the workspace's own time zone.
create or replace function crm_fake.advance_run(w uuid,r uuid,answer text) returns text
language plpgsql set search_path='' as $$
declare x crm_fake.runs; f public.workflows; g jsonb; s jsonb; lead public.leads; stage uuid; following integer; result text; local_hour integer; taking boolean:=answer is not null;
begin
 perform 1 from crm_fake.numbers where tenant_id=w order by phone for update;
 select * into x from crm_fake.runs where tenant_id=w and id=r for update;
 if not found or x.state not in ('ready','waiting','asking') or (x.state='asking' and answer is null and x.run_at>clock_timestamp())
   or (x.state='waiting' and x.run_at>clock_timestamp()) then return 'waiting'; end if;
 select * into f from public.workflows where tenant_id=w and id=x.workflow_id;
 if not f.enabled then return 'paused'; end if;
 if x.state='asking' and answer is null then perform crm_fake.end_run(w,r,'stopped','no_answer'); return 'stopped'; end if;
 select graph into g from public.workflow_versions where tenant_id=w and workflow_id=x.workflow_id and number=x.number;
 loop
   if x.step>jsonb_array_length(g->'steps') then perform crm_fake.end_run(w,r,'done',null); return 'done'; end if;
   select * into lead from public.leads where tenant_id=w and id=x.lead_id for update;
   if (x.lead_id is not null and not crm_fake.member_sees(w,x.lead_id,f.created_by)) or not exists(select from public.memberships m
     where m.tenant_id=w and m.user_id=f.created_by and m.active and (m.role='owner' or (m.role='manager' and x.lead_id is not null)))
   then perform crm_fake.end_run(w,r,'stopped','access_changed'); return 'stopped'; end if;
   if x.lead_id is not null and public.consent_state(w,x.lead_id)='stopped' then perform crm_fake.end_run(w,r,'stopped','opted_out'); return 'stopped'; end if;
   s:=g->'steps'->(x.step-1); following:=null;
   case s->>'type'
   when 'message','ask' then
     if not taking then
       result:=case when x.thread_id is null then 'blocked' else crm_fake.queue_reply(w,x.thread_id,public.stable_id(r::text||':'||x.step||':'||x.misses),crm_fake.step_text(s,lead.name)) end;
       if result<>'queued' then
         insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,case when result='blocked' then 'Message not sent: the reply window is closed or the customer opted out' else 'Message not sent: daily limit reached' end);
         perform crm_fake.end_run(w,r,case when result='blocked' then 'stopped' else 'handed_off' end,case when result='blocked' then 'reply_not_allowed' else 'limit' end);
         return 'stopped';
       end if;
       update crm_fake.outbound_intents set run_id=r where tenant_id=w and id=public.stable_id(r::text||':'||x.step||':'||x.misses);
       insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,case when s->>'type'='ask' then 'Asked a question' else 'Sent a message' end);
       if s->>'type'='ask' then
         update crm_fake.runs set state='asking',step=x.step,misses=x.misses,run_at=clock_timestamp()+interval '23 hours' where tenant_id=w and id=r; return 'asking';
       end if;
     end if;
   when 'wait' then
     if x.state<>'waiting' then
       insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Waiting');
       update crm_fake.runs set state='waiting',step=x.step,misses=0,run_at=clock_timestamp()+make_interval(mins=>(s->>'minutes')::integer) where tenant_id=w and id=r;
       return 'waiting';
     end if;
     x.state:='ready';
   when 'tag' then
     if lead.id is not null and cardinality(lead.tags)<20 and not lower(btrim(s->>'tag'))=any(lead.tags) then
       update public.leads set tags=tags||lower(btrim(s->>'tag')),version=version+1 where tenant_id=w and id=lead.id;
     end if;
     insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Tag: '||btrim(s->>'tag'));
   when 'stage' then
     select name into result from public.pipeline_stages where tenant_id=w and id::text=s->>'stage';
     if lead.id is not null and result is not null and result<>lead.stage then
       update public.leads l set stage=result,version=version+1 where l.tenant_id=w and l.id=lead.id;
       insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,lead.id,'stage',lead.stage||' → '||result);
     end if;
     insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Stage: '||coalesce(result,'no longer exists'));
   when 'task' then
     if lead.id is not null then
       insert into public.tasks(tenant_id,id,lead_id,title,due_at,created_by) values(w,public.stable_id(r::text||':'||x.step),lead.id,btrim(s->>'title'),clock_timestamp()+make_interval(days=>(s->>'days')::integer),f.created_by) on conflict do nothing;
       insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,lead.id,'task','Task added: '||btrim(s->>'title'));
     end if;
     insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Follow-up: '||btrim(s->>'title'));
   when 'handoff' then
     insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Handed to a person');
     perform crm_fake.end_run(w,r,'handed_off',null); return 'handed_off';
   else null; end case;
   -- Hours use India time until workspaces have their own time zone.
   local_hour:=extract(hour from clock_timestamp() at time zone (select t.time_zone from public.tenants t where t.id=w))::integer;
   select p.id into stage from public.pipeline_stages p join public.leads l on l.tenant_id=p.tenant_id and l.stage=p.name where l.tenant_id=w and l.id=x.lead_id;
   select l.tags into lead.tags from public.leads l where l.tenant_id=w and l.id=x.lead_id;
   following:=crm_fake.next_step(g,x.step,stage,coalesce(lead.tags,'{}'),local_hour,answer);
   if s->>'type'='condition' then insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,case when following=crm_fake.jump(g,x.step,s->>'yes') then 'Check: yes' else 'Check: no' end); end if;
   if taking then
     taking:=false; answer:=null;
     if following is null then
       x.misses:=x.misses+1;
       insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Answer did not match an option');
       if x.misses>=2 then perform crm_fake.end_run(w,r,'handed_off','answer_not_understood'); return 'handed_off'; end if;
       following:=x.step;
     else
       x.misses:=0;
       insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Answer matched an option');
     end if;
   end if;
   x.step:=following;
   update crm_fake.runs set step=x.step,misses=x.misses,state='ready' where tenant_id=w and id=r; x.state:='ready';
 end loop;
end $$;
-- As 025, using the workspace's own time zone.
create or replace function public.workspace_report(workspace uuid,days integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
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
   where l.tenant_id=workspace and public.visible_lead(l.tenant_id,l.assigned)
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
end $$;

-- One lead's file, shared by the single export and the workspace export.
create function crm_fake.lead_file(workspace uuid,lead uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare l public.leads;
begin
 select * into l from public.leads where tenant_id=workspace and id=lead;
 if not found then raise insufficient_privilege; end if;
 return jsonb_build_object('exported_at',clock_timestamp(),
  'lead',jsonb_build_object('id',l.id,'name',l.name,'phone',l.phone,'source',l.source,'stage',l.stage,'tags',l.tags,'created_at',l.created_at,
    'details',(select coalesce(jsonb_object_agg(coalesce(f.label,d.key),d.value),'{}') from jsonb_each(l.details) d
      left join public.lead_fields f on f.tenant_id=workspace and f.id::text=d.key)),
  'consent',jsonb_build_object('now',public.consent_state(workspace,lead),'history',(select coalesce(jsonb_agg(jsonb_build_object('at',e.at,'action',e.action,'phone',e.phone,'evidence',e.evidence) order by e.seq),'[]')
    from public.consent_events e where e.tenant_id=workspace and e.lead_id=lead)),
  'activity',(select coalesce(jsonb_agg(jsonb_build_object('at',a.at,'kind',a.kind,'text',a.body) order by a.at,a.id),'[]') from public.lead_activity a where a.tenant_id=workspace and a.lead_id=lead),
  'follow_ups',(select coalesce(jsonb_agg(jsonb_build_object('title',t.title,'due_at',t.due_at,'done_at',t.done_at) order by t.due_at,t.id),'[]') from public.tasks t where t.tenant_id=workspace and t.lead_id=lead),
  'messages',(select coalesce(jsonb_agg(jsonb_build_object('at',m.at,'direction',m.direction,'state',m.state,'text',m.body) order by m.at,m.direction),'[]') from (
    select i.occurred_at as at,'in' as direction,null as state,i.body from crm_fake.threads h join crm_fake.inbound i on i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.body from crm_fake.threads h join crm_fake.outbound_intents o on o.tenant_id=h.tenant_id and o.thread_id=h.id
      where h.tenant_id=workspace and h.lead_id=lead) m),
  'campaigns',(select coalesce(jsonb_agg(jsonb_build_object('campaign',c.name,'at',c.scheduled_at,'state',r.state,'phone',r.phone,'text',r.body) order by c.scheduled_at,r.id),'[]')
    from crm_fake.recipients r join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id where r.tenant_id=workspace and r.lead_id=lead));
end $$;
create or replace function public.export_lead(workspace uuid,lead uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare file jsonb;
begin
 perform public.require_workspace_owner(workspace);
 file:=crm_fake.lead_file(workspace,lead);
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),lead,'lead data exported');
 return file;
end $$;
create function public.export_workspace(workspace uuid,after uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 -- The first page is always recorded. So is a later page that does not follow a recent export.
 if after is null or not exists(select from public.access_history h where h.tenant_id=workspace and h.actor=auth.uid()
   and h.event='workspace data exported' and h.occurred_at>clock_timestamp()-interval '1 hour') then
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'workspace data exported');
 end if;
 return (select coalesce(jsonb_agg(crm_fake.lead_file(workspace,l.id) order by l.id),'[]') from (
   select x.id from public.leads x where x.tenant_id=workspace and (after is null or x.id>after) order by x.id limit 50) l);
end $$;

-- Removes old message text and finished logs. Rows stay for limits and duplicate checks.
create index inbound_text on crm_fake.inbound(tenant_id,received_at) where body not in ('[removed]','[erased]');
create index outbound_text on crm_fake.outbound_intents(tenant_id,created_at) where body not in ('[removed]','[erased]');
create function crm_fake.clean_up(batch integer) returns integer
language plpgsql set search_path='' as $$
declare n integer; total integer:=0;
begin
 if batch is null or batch not between 1 and 5000 then raise invalid_parameter_value; end if;
 update crm_fake.inbound i set body='[removed]' where (i.tenant_id,i.id) in (
   select x.tenant_id,x.id from public.tenants t join crm_fake.inbound x on x.tenant_id=t.id and x.received_at<clock_timestamp()-make_interval(days=>t.keep_days)
   join crm_fake.jobs j on j.tenant_id=x.tenant_id and j.inbound_id=x.id and (j.finished_at is not null or j.failed_at is not null) where x.body not in ('[removed]','[erased]') limit batch);
 get diagnostics n=row_count; total:=total+n;
 update crm_fake.outbound_intents o set body='[removed]' where (o.tenant_id,o.id) in (
   select x.tenant_id,x.id from public.tenants t join crm_fake.outbound_intents x on x.tenant_id=t.id and x.created_at<clock_timestamp()-make_interval(days=>t.keep_days)
   where x.body not in ('[removed]','[erased]') and x.state not in ('queued','sending') limit batch);
 get diagnostics n=row_count; total:=total+n;
 update crm_fake.recipients r set body='[removed]' where (r.tenant_id,r.id) in (
   select x.tenant_id,x.id from public.tenants t join public.campaigns c on c.tenant_id=t.id and c.scheduled_at<clock_timestamp()-make_interval(days=>t.keep_days)
   join crm_fake.recipients x on x.tenant_id=c.tenant_id and x.campaign_id=c.id where x.body<>'[removed]' and x.state not in ('pending','sending') limit batch);
 get diagnostics n=row_count; total:=total+n;
 delete from crm_fake.automation_events e where (e.tenant_id,e.id) in (
   select x.tenant_id,x.id from public.tenants t join crm_fake.automation_events x on x.tenant_id=t.id and x.done_at<clock_timestamp()-make_interval(days=>t.keep_days) limit batch);
 get diagnostics n=row_count; total:=total+n;
 delete from crm_fake.webhook_deliveries d where (d.tenant_id,d.id) in (
   select x.tenant_id,x.id from crm_fake.webhook_deliveries x where x.state in ('delivered','failed') and x.created_at<clock_timestamp()-interval '30 days' limit batch);
 get diagnostics n=row_count; return total+n;
end $$;

-- Nothing new starts in a closed workspace. Incoming messages are still recorded, so a STOP is never lost.
create function public.refuse_closed() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from public.tenants t where t.id=new.tenant_id and t.closed_at is not null) then
   raise exception 'workspace_closed' using errcode='55000'; end if;
 return new;
end $$;
create trigger open_only before insert on public.leads for each row execute function public.refuse_closed();
create trigger open_only before insert on public.agent_invites for each row execute function public.refuse_closed();
create trigger open_only before insert on public.api_keys for each row execute function public.refuse_closed();
create trigger open_only before insert on crm_fake.outbound_intents for each row execute function public.refuse_closed();
create trigger open_only before insert or update of state on public.campaigns for each row when(new.state in ('draft','scheduled','running')) execute function public.refuse_closed();
create trigger open_only before insert or update of enabled on public.workflows for each row when(new.enabled) execute function public.refuse_closed();
create trigger open_only before insert or update of enabled on crm_fake.webhooks for each row when(new.enabled) execute function public.refuse_closed();

create function public.close_workspace(workspace uuid,typed text) returns void
language plpgsql security definer set search_path='' as $$
declare t public.tenants; item record;
begin
 perform public.require_workspace_owner(workspace);
 select * into t from public.tenants where id=workspace for update;
 if t.closed_at is not null then return; end if;
 if typed is null or btrim(typed)<>btrim(t.name) then raise invalid_parameter_value; end if;
 update public.workflows set enabled=false,version=version+1 where tenant_id=workspace and enabled;
 update crm_fake.runs set state='stopped',reason='workspace_closed' where tenant_id=workspace and state in ('ready','waiting','asking');
 update public.campaigns set state='cancelled',version=version+1 where tenant_id=workspace and state in ('scheduled','running','paused');
 update crm_fake.recipients set state='cancelled',reason='workspace_closed' where tenant_id=workspace and state='pending';
 update crm_fake.webhooks set enabled=false where tenant_id=workspace;
 update public.api_keys set revoked_at=clock_timestamp() where tenant_id=workspace and revoked_at is null;
 update public.agent_invites set cancelled_at=clock_timestamp() where tenant_id=workspace and consumed_at is null and cancelled_at is null;
 for item in select id from crm_fake.outbound_intents where tenant_id=workspace and state='queued' order by id for update loop
   if crm_fake.resolve_capacity(workspace,'outbound',item.id,'released')<>'released' then raise exception 'reservation_mismatch'; end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=workspace and id=item.id;
 end loop;
 update public.tenants set closed_at=clock_timestamp(),paused_members=(select coalesce(array_agg(m.user_id),'{}') from public.memberships m
   where m.tenant_id=workspace and m.active and m.role<>'owner') where id=workspace;
 update public.memberships set active=false where tenant_id=workspace and active and role<>'owner';
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'workspace closed');
end $$;
-- Gives the team back its access. Campaigns, keys, automations and webhooks stay off until the owner turns them on.
create function public.reopen_workspace(workspace uuid) returns void
language plpgsql security definer set search_path='' as $$
declare t public.tenants;
begin
 perform public.require_workspace_owner(workspace);
 select * into t from public.tenants where id=workspace for update;
 if t.closed_at is null then return; end if;
 update public.tenants set closed_at=null,paused_members='{}' where id=workspace;
 update public.memberships set active=true where tenant_id=workspace and user_id=any(t.paused_members) and role<>'owner';
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'workspace reopened');
end $$;

-- Permanent deletion, 30 days after closing. The tombstone holds the workspace ID only.
create table crm_fake.closed_workspaces(id uuid primary key,deleted_at timestamptz not null default clock_timestamp());
alter table crm_fake.closed_workspaces enable row level security;
revoke all on crm_fake.closed_workspaces from public,anon,authenticated;
create or replace function public.keep_history() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' and current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 raise exception 'history_is_immutable' using errcode='42501';
end $$;
create or replace function public.keep_consent() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' and (current_setting('crm.erasing',true)=old.lead_id::text or current_setting('crm.deleting',true)=old.tenant_id::text) then return old; end if;
 if tg_op='UPDATE' and current_setting('crm.merging',true)=new.lead_id::text and to_jsonb(new)-'lead_id'=to_jsonb(old)-'lead_id' then return new; end if;
 raise exception 'history_is_immutable' using errcode='42501';
end $$;
-- Messages that were never confirmed still hold part of the shared daily limit. Count them as used first,
-- in a short transaction of its own, or that part would stay blocked for every other workspace.
create function crm_fake.settle_closed() returns integer
language plpgsql set search_path='' as $$
declare item record; n integer:=0;
begin
 for item in select r.tenant_id,r.resource,r.event_id from public.tenants t join crm_fake.reservations r on r.tenant_id=t.id
   where t.closed_at<=clock_timestamp()-interval '30 days' and r.state in ('reserved','unknown') order by r.resource,r.tenant_id,r.event_id limit 500 loop
   if crm_fake.resolve_capacity(item.tenant_id,item.resource,item.event_id,'settled')<>'settled' then raise exception 'reservation_mismatch'; end if;
   n:=n+1;
 end loop;
 return n;
end $$;
create function crm_fake.delete_closed() returns uuid
language plpgsql set search_path='' as $$
declare gone uuid; spot record; blocked boolean:=true;
begin
 select t.id into gone from public.tenants t where t.closed_at<=clock_timestamp()-interval '30 days'
 and not exists(select from crm_fake.reservations r where r.tenant_id=t.id and r.state in ('reserved','unknown'))
 order by t.closed_at,t.id limit 1 for update of t skip locked;
 if not found then return null; end if;
 perform set_config('crm.deleting',gone::text,true);
 -- Every table with a tenant_id is covered, including ones added later. Repeats until no row is still referenced.
 for i in 1..15 loop
   exit when not blocked; blocked:=false;
   for spot in select n.nspname,c.relname from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
     join pg_catalog.pg_attribute a on a.attrelid=c.oid and a.attname='tenant_id' and not a.attisdropped where c.relkind='r' and n.nspname in ('public','crm_fake') loop
     begin execute format('delete from %I.%I where tenant_id=$1',spot.nspname,spot.relname) using gone;
     exception when foreign_key_violation then blocked:=true; end;
   end loop;
 end loop;
 if blocked then raise exception 'workspace_not_deleted'; end if;
 delete from public.tenants where id=gone;
 insert into crm_fake.closed_workspaces(id) values(gone);
 perform set_config('crm.deleting','',true);
 return gone;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
revoke all on function public.refuse_closed(),public.keep_history(),public.keep_consent() from public,anon,authenticated;
revoke all on function public.workspace_settings(uuid),public.save_workspace_settings(uuid,text,integer),public.export_workspace(uuid,uuid),public.close_workspace(uuid,text),public.reopen_workspace(uuid) from public,anon;
grant execute on function public.workspace_settings(uuid),public.save_workspace_settings(uuid,text,integer),public.export_workspace(uuid,uuid),public.close_workspace(uuid,text),public.reopen_workspace(uuid) to authenticated;
