-- Fixes from the security audit of 23 December 2026. Each one is covered in tests/audit.test.ts.

-- A STOP stays with the number it was given for, also when the lead later gets another number.
create function crm_fake.keep_stop() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if public.consent_state(old.tenant_id,old.id)='stopped' then
   insert into crm_fake.stopped_numbers(tenant_id,digest) values(old.tenant_id,crm_fake.number_digest(old.tenant_id,old.phone)) on conflict do nothing;
 end if;
 return new;
end $$;
create trigger lead_number_stop before update of phone on public.leads for each row
 when(old.phone is not null and old.phone is distinct from new.phone) execute function crm_fake.keep_stop();

-- A STOP covers every chat of the same person, not only the one it was written in.
CREATE OR REPLACE FUNCTION crm_fake.reply_allowed(w uuid, t uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare target crm_fake.threads;
begin
 perform 1 from crm_fake.numbers n join crm_fake.threads h using(tenant_id,phone)
 where n.tenant_id=w and h.id=t and n.enabled for update of n;
 if not found then return false; end if;
 if exists(select from public.tenants x where x.id=w and x.activation='restricted') then return false; end if;
 select * into target from crm_fake.threads where tenant_id=w and id=t for share;
 if not found or target.opted_out or target.last_inbound<=clock_timestamp()-interval '24 hours'
   or target.last_inbound>clock_timestamp() or (target.lead_id is not null and public.consent_state(w,target.lead_id)='stopped') then return false; end if;
 return not exists(select from crm_fake.inbound where tenant_id=w and phone=target.phone
   and contact=target.contact and kind='opt_out');
end $function$
;
CREATE OR REPLACE FUNCTION public.demo_thread(workspace uuid, thread uuid, before timestamp with time zone DEFAULT NULL::timestamp with time zone, before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare h crm_fake.threads; reply text; items jsonb; n integer; notes jsonb; since timestamptz;
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid())
 then raise insufficient_privilege; end if;
 if (before is null)<>(before_id is null) then raise invalid_parameter_value; end if;
 select * into strict h from crm_fake.threads where tenant_id=workspace and id=thread;
 reply:=case
   when h.opted_out or exists(select from crm_fake.inbound i where i.tenant_id=workspace
     and i.phone=h.phone and i.contact=h.contact and i.kind='opt_out') or (h.lead_id is not null and public.consent_state(workspace,h.lead_id)='stopped') then 'opted_out'
   when not exists(select from crm_fake.numbers x where x.tenant_id=workspace
     and x.phone=h.phone and x.enabled) then 'disabled'
   when h.last_inbound<=clock_timestamp()-interval '24 hours' then 'window_closed'
   else 'open' end;
 -- One extra row shows whether anything older is left.
 with every_item as (
   select i.id,'in' as direction,i.body,least(i.occurred_at,i.received_at) as at,null::text as state,false as bot,null::text as progress
   from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
   where m.tenant_id=workspace and m.thread_id=thread
   union all
   select o.id,'out',o.body,o.created_at,o.state,o.run_id is not null,o.progress from crm_fake.outbound_intents o
   where o.tenant_id=workspace and o.thread_id=thread
 ), page as (
   select * from every_item e where before is null or (e.at,e.id)<(before,before_id) order by e.at desc,e.id desc limit 51
 ), shown as (select * from page order by at desc,id desc limit 50)
 select (select count(*) from page),coalesce(jsonb_agg(to_jsonb(s)||jsonb_build_object('frame',(select jsonb_build_object('header',crm_fake.template_header(t),'footer',t.footer,'buttons',t.buttons) from crm_fake.outbound_intents o
   join public.templates t on t.tenant_id=o.tenant_id and t.id=o.template_id where s.direction='out' and o.tenant_id=workspace and o.id=s.id and o.body not in ('[removed]','[erased]')
   and (o.template_digest is null or o.template_digest=crm_fake.template_digest(t))),'file',(select jsonb_build_object('type',f.type,'name',f.name,'size',octet_length(f.bytes))
   from crm_fake.chat_files f where f.tenant_id=workspace and f.thread_id=thread and f.id=s.id)) order by s.at,s.id),'[]') into n,items from shown s;
 -- Notes from this page's oldest message up to the previous page's oldest. The last page takes everything earlier.
 since:=case when n>50 then (items->0->>'at')::timestamptz end;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'body',x.body,'at',x.at,'author',case when x.author=auth.uid() then 'You' else coalesce(case when v.role='owner' then u.email::text else (select case p.role when 'agent' then 'Teammate' else initcap(p.role) end from public.memberships p where p.tenant_id=x.tenant_id and p.user_id=x.author) end,'Former teammate') end,
   'can_remove',x.author=auth.uid() or v.role in ('owner','manager')) order by x.at,x.id),'[]') into notes
 from crm_fake.thread_notes x join public.memberships v on v.tenant_id=x.tenant_id and v.user_id=auth.uid() and v.active left join auth.users u on u.id=x.author
 where x.tenant_id=workspace and x.thread_id=thread and x.body is not null and (since is null or x.at>=since) and (before is null or x.at<before);
 return jsonb_build_object('reply',reply,'items',items,'notes',notes,'more',n>50,'can_settle',exists(select from public.memberships v
   where v.tenant_id=workspace and v.user_id=auth.uid() and v.active and v.role in ('owner','manager')));
end $function$
;

-- Closing and reopening a workspace keeps the rights the owner had set. A paused person can be removed meanwhile.
create or replace function public.reset_rights() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.role=old.role and exists(select from public.tenants t where t.id=new.tenant_id and t.closed_at is not null) then return new; end if;
 new.sees_all:=false; new.may_export:=true; new.may_campaign:=true; return new;
end $$;
CREATE OR REPLACE FUNCTION public.reopen_workspace(workspace uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.tenants;
begin
 perform public.require_workspace_owner(workspace);
 select * into t from public.tenants where id=workspace for update;
 if t.closed_at is null then return; end if;
 update public.memberships set active=true where tenant_id=workspace and user_id=any(t.paused_members) and role<>'owner';
 -- After the members, so their rights are not reset.
 update public.tenants set closed_at=null,paused_members='{}' where id=workspace;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'workspace reopened');
end $function$
;
CREATE OR REPLACE FUNCTION public.remove_agent(workspace uuid, target uuid, pending boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare paused boolean;
begin
 perform public.require_workspace_owner(workspace);
 if not pending then perform 1 from crm_fake.numbers where tenant_id=workspace order by phone for update; end if;
 if pending then
   update public.agent_invites set cancelled_at=now() where tenant_id=workspace and id=target
    and cancelled_at is null and consumed_at is null;
 else
   update public.tenants set paused_members=array_remove(paused_members,target) where id=workspace and closed_at is not null and target=any(paused_members);
   paused:=found;
   update public.memberships set active=false,role='agent',team=null,sees_all=false,may_export=true,may_campaign=true where tenant_id=workspace and user_id=target and role<>'owner' and (active or paused);
 end if;
 if not found then raise insufficient_privilege; end if;
 if not pending then update public.leads set assigned=null where tenant_id=workspace and assigned=target; end if;
end $function$
;

-- The kind of a file decides its ending, whatever name it came with. Characters that hide the real ending go.
CREATE OR REPLACE FUNCTION crm_fake.keep_file(w uuid, chat uuid, message uuid, data text, title text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare content bytea; kind text; label text:=btrim(regexp_replace(coalesce(title,''),'[[:cntrl:]/\\\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]','','g'));
begin
 -- The length is checked first, so an oversized upload is never decoded.
 if data is null or length(data)>1398104 or length(data)%4<>0 or data !~ '^[A-Za-z0-9+/]+={0,2}$' then raise invalid_parameter_value; end if;
 content:=decode(data,'base64');
 kind:=case when substring(content from 1 for 3)='\xffd8ff'::bytea then 'image/jpeg' when substring(content from 1 for 8)='\x89504e470d0a1a0a'::bytea then 'image/png'
  when substring(content from 1 for 5)='\x255044462d'::bytea then 'application/pdf' end;
 if kind is null or octet_length(content)>1048576 then raise invalid_parameter_value; end if;
 label:=coalesce(nullif(label,''),'file');
 if label !~* (case kind when 'image/jpeg' then '\.jpe?g$' when 'image/png' then '\.png$' else '\.pdf$' end) or length(label)>100 then
   label:=left(label,96)||case kind when 'image/jpeg' then '.jpg' when 'image/png' then '.png' else '.pdf' end;
 end if;
 perform pg_advisory_xact_lock(7045,hashtext(w::text));
 if (select coalesce(sum(octet_length(bytes)),0) from crm_fake.chat_files where tenant_id=w)+octet_length(content)>41943040 then
   raise exception 'file_space_full' using errcode='54000'; end if;
 insert into crm_fake.chat_files(tenant_id,id,thread_id,type,name,bytes) values(w,message,chat,kind,label,content);
end $function$
;

-- Every export is recorded, whichever page it starts with.
CREATE OR REPLACE FUNCTION public.export_leads(workspace uuid, after uuid)
 RETURNS TABLE(id uuid, name text, phone text, stage text, source text, tags text[], details jsonb, consent text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace
   and m.user_id=auth.uid() and m.active and m.role<>'analyst' and m.may_export) then raise insufficient_privilege; end if;

 if after is null or not exists(select from public.access_history h where h.tenant_id=workspace and h.actor=auth.uid()
   and h.event='leads exported' and h.occurred_at>clock_timestamp()-interval '1 hour') then
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'leads exported');
 end if;
 return query select l.id,l.name,l.phone,l.stage,l.source,l.tags,l.details,public.consent_state(l.tenant_id,l.id),l.created_at
 from public.leads l where l.tenant_id=workspace and (after is null or l.id>after) and public.visible_lead(l.tenant_id,l.assigned)
 order by l.id limit 500;
end $function$
;

-- A session that was signed out cannot accept an invitation.
CREATE OR REPLACE FUNCTION public.join_workspace(code text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 invitation public.agent_invites;
 actor uuid:=auth.uid();
begin
 if public.session_level() is null then raise insufficient_privilege; end if;
 select * into invitation from public.agent_invites i where i.digest=sha256(convert_to(code,'UTF8'))
   and i.consumed_at is null and i.cancelled_at is null
   and exists(select from auth.users u where u.id=actor and u.email_confirmed_at is not null and lower(u.email)=i.email)
   for update;
 if not found or invitation.expires_at<=clock_timestamp() then raise insufficient_privilege; end if;
 perform 1 from public.memberships where tenant_id=invitation.tenant_id and user_id=invitation.issuer
   and role='owner' and active for share nowait;
 if not found then raise insufficient_privilege; end if;
 insert into public.memberships(tenant_id,user_id,role) values(invitation.tenant_id,actor,'agent')
 on conflict(tenant_id,user_id) do update set active=true
 where memberships.role='agent' and not memberships.active;
 if not found then raise insufficient_privilege; end if;
 update public.agent_invites set consumed_at=now() where digest=invitation.digest;
 return invitation.tenant_id;
end $function$
;

-- Without the right to run campaigns, nothing about them is shown.
CREATE OR REPLACE FUNCTION public.my_notices(workspace uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid:=auth.uid(); part text; since timestamptz;
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 select m.role into part from public.memberships m where m.tenant_id=workspace and m.user_id=me and m.active;
 if not found then raise insufficient_privilege; end if;
 since:=coalesce((select r.seen_at from crm_fake.notice_reads r where r.tenant_id=workspace and r.user_id=me),'-infinity');
 return (with every_one as (
   select 'due' as kind,k.id,l.id as lead,k.title||' · '||l.name as text,k.due_at as at from public.tasks k join public.leads l on l.tenant_id=k.tenant_id and l.id=k.lead_id
    where k.tenant_id=workspace and k.done_at is null and k.due_at between clock_timestamp()-interval '30 days' and clock_timestamp() and coalesce(l.assigned,k.created_by)=me and public.visible_lead(workspace,l.assigned) and part<>'analyst'
   union all select 'assigned',l.id,l.id,l.name,n.at from crm_fake.notices n join public.leads l on l.tenant_id=n.tenant_id and l.id=n.ref where n.tenant_id=workspace and n.user_id=me and n.kind='assigned' and l.assigned=me and public.visible_lead(workspace,l.assigned)
   union all select 'campaign',c.id,null,c.name,n.at from crm_fake.notices n join public.campaigns c on c.tenant_id=n.tenant_id and c.id=n.ref where n.tenant_id=workspace and n.user_id=me and n.kind='campaign' and part in ('owner','manager') and exists(select from public.memberships x where x.tenant_id=workspace and x.user_id=me and x.active and x.may_campaign)
   union all select 'limit',q.id,null,q.state,n.at from crm_fake.notices n join crm_fake.limit_requests q on q.tenant_id=n.tenant_id and q.id=n.ref where n.tenant_id=workspace and n.user_id=me and n.kind='limit' and part='owner'
 ) select jsonb_build_object('unread',(select count(*) from every_one e where e.at>since),'now',clock_timestamp(),
   'items',(select coalesce(jsonb_agg(jsonb_build_object('kind',s.kind,'id',s.id,'lead',s.lead,'text',s.text,'at',s.at,'new',s.at>since) order by s.at desc,s.id),'[]') from (select * from every_one order by at desc,id limit 50) s)));
end $function$
;
CREATE OR REPLACE FUNCTION public.lead_report(workspace uuid, days integer, person uuid, origin text)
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
  'campaigns',case when person is null and origin is null and v.may_campaign and v.role in ('owner','manager') then (select coalesce(jsonb_object_agg(state,n),'{}') from (select r.state,count(*) n from crm_fake.recipients r
    join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id where r.tenant_id=workspace and c.scheduled_at>=since and (v.role='owner' or c.created_by=v.user_id) group by r.state) z) end,
  'automations',case when person is null and origin is null and v.may_campaign and v.role in ('owner','manager') then (select coalesce(jsonb_object_agg(state,n),'{}') from (select r.state,count(*) n from crm_fake.runs r
    join public.workflows f on f.tenant_id=r.tenant_id and f.id=r.workflow_id where r.tenant_id=workspace and r.started_at>=since and (v.role='owner' or f.created_by=v.user_id) group by r.state) z) end));
end $function$
;

-- A bot message leaves only while its author may still run automations, as templates already do.
CREATE OR REPLACE FUNCTION crm_fake.begin_attempt(w uuid, e uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare item crm_fake.outbound_intents; token uuid; why text;
begin
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'capacity_requires_read_committed'; end if;
 select * into item from crm_fake.outbound_intents where tenant_id=w and id=e;
 -- An opt-out being received is seen first.
 perform 1 from crm_fake.numbers where tenant_id=w order by phone for update;
 if item.template_id is not null then
   perform 1 from crm_fake.runs where tenant_id=w and id=item.run_id for update;
 end if;
 select * into item from crm_fake.outbound_intents where tenant_id=w and id=e for update;
 if not found or item.state<>'queued' then return null; end if;
 if item.template_id is not null then
   why:=crm_fake.template_block(w,item.run_id,item.lead_id,item.template_id,item.thread_id,item.phone,item.created_at,item.created_by,item.template_digest);
   -- A run that stopped at a later step does not take back a template it already queued. A person's reply does.
   if why is null and exists(select from crm_fake.runs r where r.tenant_id=w and r.id=item.run_id and r.state='stopped' and r.reason='human_replied') then why:='human_replied'; end if;
   if why is not null then
     insert into crm_fake.run_log(tenant_id,run_id,detail) select w,r.id,crm_fake.template_refusal(why) from crm_fake.runs r where r.tenant_id=w and r.id=item.run_id;
     if item.run_id is null and item.lead_id is not null then insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,item.lead_id,'campaign',crm_fake.template_refusal(why)); end if;
   end if;
 end if;
 if why is not null or (item.template_id is null and (not crm_fake.reply_allowed(w,item.thread_id)
   or (item.created_by is not null and not crm_fake.sender_allowed(w,item.thread_id,item.created_by))
   or (item.run_id is not null and exists(select from crm_fake.runs r where r.tenant_id=w and r.id=item.run_id and r.state='stopped'))
   or (item.run_id is not null and not exists(select from crm_fake.runs r join public.workflows f on f.tenant_id=r.tenant_id and f.id=r.workflow_id
     join public.memberships x on x.tenant_id=f.tenant_id and x.user_id=f.created_by where r.tenant_id=w and r.id=item.run_id and x.active and x.role in ('owner','manager') and x.may_campaign)))) then
   if crm_fake.resolve_capacity(w,'outbound',e,'released')<>'released' then
     raise exception 'reservation_mismatch';
   end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=w and id=e;
   return null;
 end if;
 perform 1 from crm_fake.reservations where tenant_id=w and event_id=e and resource='outbound'
   and state='reserved' and units=1 for update;
 if not found then raise exception 'reservation_mismatch'; end if;
 token:=gen_random_uuid();
 update crm_fake.outbound_intents set state='sending',attempt=token,started_at=clock_timestamp()
 where tenant_id=w and id=e;
 return token;
end $function$
;

revoke all on all functions in schema crm_fake from public,anon,authenticated;
revoke all on function public.reset_rights() from public,anon,authenticated;
