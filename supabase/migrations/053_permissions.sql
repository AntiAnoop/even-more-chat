-- Rights for one person on top of their role. The owner sets them; a new role or leaving puts them back to normal.
-- sees_all: every lead and chat in the workspace, not only their own or their team's. may_export and may_campaign can be taken away.
alter table public.memberships add column sees_all boolean not null default false,add column may_export boolean not null default true,add column may_campaign boolean not null default true;
-- Owners always have everything, and an analyst never changes anything, so neither can hold a switch that says otherwise.
alter table public.memberships add constraint owner_rights check(role<>'owner' or (not sees_all and may_export and may_campaign));

create function public.reset_rights() returns trigger language plpgsql set search_path='' as $$
begin new.sees_all:=false; new.may_export:=true; new.may_campaign:=true; return new; end $$;
revoke all on function public.reset_rights() from public,anon,authenticated;
create trigger membership_rights before update of role,active on public.memberships for each row
 when(old.role is distinct from new.role or not new.active or not old.active) execute function public.reset_rights();
-- Open pages of someone who loses a right are refreshed at once, as with a role.
drop trigger membership_signal on public.memberships;
create trigger membership_signal after insert or update of active,role,team,sees_all,may_export,may_campaign on public.memberships
 for each row execute function public.signal_access_change();

create function public.set_right(workspace uuid,target uuid,ability text,allowed boolean) returns void language plpgsql security definer set search_path='' as $$
declare m public.memberships; was boolean;
begin
 perform public.require_workspace_owner(workspace);
 select * into m from public.memberships x where x.tenant_id=workspace and x.user_id=target and x.active and x.role<>'owner' for update;
 if not found then raise insufficient_privilege; end if;
 if allowed is null or ability is null or not (ability='see_all' or (ability='export' and m.role in ('agent','manager')) or (ability='campaigns' and m.role='manager')) then raise invalid_parameter_value; end if;
 was:=case ability when 'see_all' then m.sees_all when 'export' then m.may_export else m.may_campaign end;
 if was=allowed then return; end if;
 update public.memberships x set sees_all=case when ability='see_all' then allowed else x.sees_all end,may_export=case when ability='export' then allowed else x.may_export end,
   may_campaign=case when ability='campaigns' then allowed else x.may_campaign end where x.tenant_id=workspace and x.user_id=target;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),target,case ability
   when 'see_all' then case when allowed then 'can see every lead' else 'can no longer see every lead' end
   when 'export' then case when allowed then 'can export leads' else 'can no longer export leads' end
   else case when allowed then 'can use campaigns and automations' else 'can no longer use campaigns and automations' end end);
end $$;
create function public.member_rights(workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return (select coalesce(jsonb_object_agg(m.user_id,jsonb_build_object('see_all',m.sees_all,'export',m.may_export,'campaigns',m.may_campaign)),'{}')
   from public.memberships m where m.tenant_id=workspace and m.active and m.role<>'owner');
end $$;
revoke all on function public.set_right(uuid,uuid,text,boolean),public.member_rights(uuid) from public,anon;
grant execute on function public.set_right(uuid,uuid,text,boolean),public.member_rights(uuid) to authenticated;

-- The five places that decide who sees a lead. The isolation test compares the first with the next two.
CREATE OR REPLACE FUNCTION public.visible_lead(workspace uuid, assignee uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select public.verified_member() and exists(
 select from public.memberships viewer
 where viewer.user_id=auth.uid() and viewer.active and viewer.tenant_id=workspace and
 (viewer.role='owner' or viewer.sees_all or (viewer.role='agent' and viewer.user_id=assignee)
 or (viewer.role in ('manager','analyst') and exists(
 select from public.memberships ass where ass.tenant_id=workspace and ass.user_id=assignee and ass.active and ass.team=viewer.team))))
$function$;

CREATE OR REPLACE FUNCTION public.full_workspaces()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select case when public.verified_member() then array(select v.tenant_id from public.memberships v where v.user_id=auth.uid() and v.active and (v.role='owner' or v.sees_all)) else '{}'::uuid[] end
$function$;

CREATE OR REPLACE FUNCTION crm_fake.sender_allowed(w uuid, t uuid, member uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(
   select from crm_fake.threads h
   join public.memberships v on v.tenant_id=h.tenant_id and v.user_id=member and v.active
   left join public.leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id
   where h.tenant_id=w and h.id=t and (v.role='owner' or (v.sees_all and v.role in ('agent','manager'))
     or (v.role='agent' and l.assigned=member)
     or (v.role='manager' and exists(select from public.memberships a
       where a.tenant_id=w and a.user_id=l.assigned and a.active and a.team=v.team))))
$function$;

CREATE OR REPLACE FUNCTION crm_fake.member_sees(w uuid, lead uuid, member uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select from public.leads l join public.memberships v on v.tenant_id=l.tenant_id and v.user_id=member and v.active
   where l.tenant_id=w and l.id=lead and (v.role='owner' or (v.role='manager' and v.may_campaign and (v.sees_all or exists(select from public.memberships a
     where a.tenant_id=w and a.user_id=l.assigned and a.active and a.team=v.team)))))
$function$;

-- Campaigns, templates and automations need the right. A running one stops through member_sees.
CREATE OR REPLACE FUNCTION public.require_marketer(workspace uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 perform 1 from public.memberships where tenant_id=workspace and user_id=auth.uid() and active and role in ('owner','manager') and may_campaign for share;
 if not found then raise insufficient_privilege; end if;
end $function$;

-- Everyday tools of a manager that have nothing to do with campaigns.
CREATE OR REPLACE FUNCTION public.require_lead_manager(workspace uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 perform 1 from public.memberships where tenant_id=workspace and user_id=auth.uid() and active and role in ('owner','manager') for share;
 if not found then raise insufficient_privilege; end if;
end $function$;

revoke all on function public.require_lead_manager(uuid) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.save_saved_reply(workspace uuid, reply uuid, expected integer, label text, message text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.saved_replies; title text:=btrim(label); words text:=btrim(message,E' \t\r\n');
begin
 perform public.require_lead_manager(workspace);
 if reply is null or title is null or words is null or length(title) not between 1 and 40 or title ~ '[[:cntrl:]]' or length(words) not between 1 and 1000
   or regexp_replace(words,'\{\{name\}\}','','g') ~ '\{\{|\}\}' then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7041,hashtext(workspace::text));
 select * into r from public.saved_replies where tenant_id=workspace and id=reply;
 if found and r.name=title and r.body=words and r.version=coalesce(expected+1,0) then return; end if;
 if r.version is distinct from expected then raise exception 'refresh_required'; end if;
 if expected is null then
   if (select count(*) from public.saved_replies x where x.tenant_id=workspace)>=100 then raise exception 'saved_reply_limit' using errcode='54000'; end if;
   insert into public.saved_replies(tenant_id,id,name,body,created_by) values(workspace,reply,title,words,auth.uid());
 else update public.saved_replies set name=title,body=words,version=version+1 where tenant_id=workspace and id=reply; end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),reply,case when expected is null then 'saved reply added' else 'saved reply changed' end);
end $function$;

CREATE OR REPLACE FUNCTION public.remove_saved_reply(workspace uuid, reply uuid, expected integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare now_version integer;
begin
 perform public.require_lead_manager(workspace);
 select version into now_version from public.saved_replies where tenant_id=workspace and id=reply for update;
 if not found then return; end if;
 if now_version is distinct from expected then raise exception 'refresh_required'; end if;
 delete from public.saved_replies where tenant_id=workspace and id=reply;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),reply,'saved reply removed');
end $function$;

CREATE OR REPLACE FUNCTION public.settle_reply(workspace uuid, thread uuid, reply uuid, was_sent boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare item crm_fake.outbound_intents; result text:=case when was_sent then 'sent' else 'cancelled' end;
begin
 perform public.require_lead_manager(workspace);
 if not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if was_sent is null then raise invalid_parameter_value; end if;
 select * into item from crm_fake.outbound_intents where tenant_id=workspace and id=reply and thread_id=thread for update;
 if not found then raise insufficient_privilege; end if;
 if item.state=result then return; end if;
 if item.state<>'unknown' or exists(select from crm_fake.receipts r where r.tenant_id=workspace and r.intent_id=reply and r.attempt=item.attempt)
 then raise exception 'refresh_required'; end if;
 if crm_fake.finish_attempt(workspace,reply,item.attempt,result)<>result then raise exception 'refresh_required'; end if;
 insert into public.access_history(tenant_id,actor,subject,event)
 values(workspace,auth.uid(),reply,case when was_sent then 'unconfirmed reply marked sent' else 'unconfirmed reply marked not sent' end);
end $function$;

-- A manager who sees every lead can also give them to any agent.
CREATE OR REPLACE FUNCTION public.assign_chat(workspace uuid, thread uuid, expected integer, assignee uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.memberships;
begin
 perform public.require_lead_manager(workspace);
 select * into v from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid();
 if not crm_fake.sender_allowed(workspace,thread,v.user_id) or (assignee is null and v.role<>'owner') then raise insufficient_privilege; end if;
 if assignee is not null then
   perform 1 from public.memberships m where m.tenant_id=workspace and m.user_id=assignee and m.active and m.role='agent' and (v.role='owner' or v.sees_all or m.team=v.team) for share;
   if not found then raise insufficient_privilege; end if;
 end if;
 -- The version makes sure the lead is still where the caller saw it.
 update public.leads l set assigned=assignee from crm_fake.threads h where h.tenant_id=workspace and h.id=thread and l.tenant_id=h.tenant_id and l.id=h.lead_id
   and l.version=expected and l.assigned is distinct from assignee;
 if not found then raise exception 'refresh_required'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.chat_assignment(workspace uuid, thread uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.memberships;
begin
 select * into v from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role in ('owner','manager');
 if not found or not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,v.user_id) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('assigned',l.assigned,'version',l.version,'can_clear',v.role='owner','agents',(select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'address',u.email) order by u.email),'[]')
     from public.memberships m join auth.users u on u.id=m.user_id where m.tenant_id=workspace and m.active and m.role='agent' and (v.role='owner' or v.sees_all or m.team=v.team)))
   from crm_fake.threads h join public.leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id where h.tenant_id=workspace and h.id=thread);
end $function$;

CREATE OR REPLACE FUNCTION public.capture_lead(workspace uuid, request uuid, lead_name text, lead_phone text, lead_source text, assignee uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.memberships; target uuid:=assignee;
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 select * into v from public.memberships where tenant_id=workspace and user_id=auth.uid() and active for share;
 if not found or v.role='analyst' then raise insufficient_privilege; end if;
 if v.role='agent' then target:=v.user_id; end if;
 if target is null and v.role<>'owner' then raise insufficient_privilege; end if;
 if target is not null then
   perform 1 from public.memberships where tenant_id=workspace and user_id=target and role='agent' and active
     and (v.role<>'manager' or v.sees_all or team=v.team) for share;
   if not found then raise insufficient_privilege; end if;
 end if;
 if request is null or lead_name is null or length(btrim(lead_name)) not between 1 and 100 or lead_name ~ '[[:cntrl:]]'
 then raise invalid_parameter_value; end if;
 insert into public.leads(tenant_id,id,name,phone,source,assigned)
 values(workspace,request,btrim(lead_name),nullif(btrim(lead_phone),''),nullif(btrim(lead_source),''),target) on conflict do nothing;
 if not found and not exists(select from public.leads l where l.tenant_id=workspace and l.id=request
   and l.name=btrim(lead_name) and public.visible_lead(workspace,l.assigned)) then raise invalid_parameter_value; end if;
 return request;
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
    from public.memberships m join auth.users u on u.id=m.user_id where m.tenant_id=workspace and m.active and m.role='agent' and (v.role='owner' or v.sees_all or m.team=v.team) limit 100) y) end,
  'campaigns',case when v.role in ('owner','manager') then (select coalesce(jsonb_object_agg(state,n),'{}') from (select r.state,count(*) n from crm_fake.recipients r
    join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id where r.tenant_id=workspace and c.scheduled_at>=since and (v.role='owner' or c.created_by=v.user_id) group by r.state) z) end,
  'automations',case when v.role in ('owner','manager') then (select coalesce(jsonb_object_agg(state,n),'{}') from (select r.state,count(*) n from crm_fake.runs r
    join public.workflows f on f.tenant_id=r.tenant_id and f.id=r.workflow_id where r.tenant_id=workspace and r.started_at>=since and (v.role='owner' or f.created_by=v.user_id) group by r.state) z) end));
end $function$;

CREATE OR REPLACE FUNCTION public.export_leads(workspace uuid, after uuid)
 RETURNS TABLE(id uuid, name text, phone text, stage text, source text, tags text[], details jsonb, consent text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace
   and m.user_id=auth.uid() and m.active and m.role<>'analyst' and m.may_export) then raise insufficient_privilege; end if;
 if after is null then
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'leads exported');
 end if;
 return query select l.id,l.name,l.phone,l.stage,l.source,l.tags,l.details,public.consent_state(l.tenant_id,l.id),l.created_at
 from public.leads l where l.tenant_id=workspace and (after is null or l.id>after) and public.visible_lead(l.tenant_id,l.assigned)
 order by l.id limit 500;
end $function$;

revoke all on all functions in schema crm_fake from public,anon,authenticated;
