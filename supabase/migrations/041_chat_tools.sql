-- Tools inside a chat: saved replies, sending an approved template by hand, and giving a chat to somebody.
create table public.saved_replies(
 tenant_id uuid not null references public.tenants(id), id uuid not null,
 name text not null check(name=btrim(name) and length(name) between 1 and 40 and name !~ '[[:cntrl:]]'),
 body text not null check(length(body) between 1 and 1000 and body ~ '[^[:space:]]'),
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create unique index saved_replies_name on public.saved_replies(tenant_id,lower(name));
alter table public.saved_replies enable row level security;
revoke all on public.saved_replies from public,anon,authenticated;
create trigger open_only before insert or update on public.saved_replies for each row execute function public.refuse_closed();

create function public.list_saved_replies(workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role in ('owner','manager','agent'))
 then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'body',r.body,'version',r.version) order by lower(r.name),r.id),'[]') from public.saved_replies r where r.tenant_id=workspace);
end $$;
-- expected is null for a new one. The same change sent twice counts once.
create function public.save_saved_reply(workspace uuid,reply uuid,expected integer,label text,message text) returns void
language plpgsql security definer set search_path='' as $$
declare r public.saved_replies; title text:=btrim(label); words text:=btrim(message,E' \t\r\n');
begin
 perform public.require_marketer(workspace);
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
end $$;
create function public.remove_saved_reply(workspace uuid,reply uuid,expected integer) returns void
language plpgsql security definer set search_path='' as $$
declare now_version integer;
begin
 perform public.require_marketer(workspace);
 select version into now_version from public.saved_replies where tenant_id=workspace and id=reply for update;
 if not found then return; end if;
 if now_version is distinct from expected then raise exception 'refresh_required'; end if;
 delete from public.saved_replies where tenant_id=workspace and id=reply;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),reply,'saved reply removed');
end $$;

-- A template sent by a person has an author and no run. The fingerprint is of the template they saw.
alter table crm_fake.outbound_intents add column template_digest text;
-- As 034, with two more reasons.
create or replace function crm_fake.template_refusal(why text) returns text
language sql immutable set search_path='' as $$
 select 'Template not sent: '||case why when 'turned_off' then 'the automation was turned off' when 'no_lead' then 'this conversation is not linked to a lead'
  when 'opted_out' then 'the customer opted out' when 'no_phone' then 'the lead has no phone number' when 'phone_changed' then 'the phone number changed'
  when 'no_consent' then 'no marketing permission is recorded' when 'access_changed' then 'the author lost access to this lead'
  when 'template_unavailable' then 'the template is no longer approved' when 'template_changed' then 'the template changed after publishing. Publish again to use it'
  when 'human_replied' then 'a person replied' when 'number_off' then 'no WhatsApp number is turned on' when 'chat_busy' then 'another automation is active in this chat'
  when 'missing_data' then 'the lead has no value for part of the message' when 'same_phone' then 'this automation already sent it to this phone number today' when 'too_long' then 'the message is too long with this lead''s details'
  when 'paused' then 'sending is paused for this workspace' when 'closed' then 'this workspace is closed'
  else 'daily limit reached' end
$$;
-- As 034, and the same rules for a person writing in a chat. Without a sender it is an automation.
-- A paused or closed workspace sends nothing. Consent is still needed for every category.
drop function crm_fake.template_block(uuid,uuid,uuid,uuid,uuid,text,timestamptz);
create function crm_fake.template_block(w uuid,run uuid,lead uuid,template uuid,chat uuid,number text,since timestamptz,sender uuid default null,published_as text default null) returns text
language plpgsql stable set search_path='' as $$
declare f public.workflows; l public.leads; t public.templates; w_state public.tenants; consent text:=public.consent_state(w,lead);
begin
 if sender is null then
   select x.* into f from public.workflows x join crm_fake.runs r on r.tenant_id=x.tenant_id and r.workflow_id=x.id where r.tenant_id=w and r.id=run;
   if not found or not f.enabled then return 'turned_off'; end if;
   select v.templates->>template::text into published_as from public.workflow_versions v join crm_fake.runs r on r.tenant_id=v.tenant_id and r.workflow_id=v.workflow_id and r.number=v.number
   where r.tenant_id=w and r.id=run;
 end if;
 select * into w_state from public.tenants where id=w;
 if w_state.closed_at is not null then return 'closed'; elsif w_state.activation='restricted' then return 'paused'; end if;
 select * into l from public.leads where tenant_id=w and id=lead;
 if not found then return 'no_lead'; end if;
 select * into t from public.templates where tenant_id=w and id=template;
 return case when consent='stopped' then 'opted_out' when l.phone is null then 'no_phone' when l.phone<>number then 'phone_changed'
  when consent is distinct from 'granted' then 'no_consent' when not case when sender is null then crm_fake.member_sees(w,lead,f.created_by)
    else crm_fake.sender_allowed(w,chat,sender) and exists(select from crm_fake.threads h where h.tenant_id=w and h.id=chat and h.lead_id=lead) end then 'access_changed'
  when t.state is distinct from 'approved' then 'template_unavailable'
  when crm_fake.template_digest(t) is distinct from published_as then 'template_changed'
  when sender is null and exists(select from crm_fake.outbound_intents o join crm_fake.threads h on h.tenant_id=o.tenant_id and h.id=o.thread_id
    where o.tenant_id=w and h.lead_id=lead and o.created_by is not null and o.state<>'cancelled' and o.created_at>since) then 'human_replied'
  when not exists(select from crm_fake.numbers n where n.tenant_id=w and n.enabled and (chat is null
    or n.phone=(select h.phone from crm_fake.threads h where h.tenant_id=w and h.id=chat))) then 'number_off' end;
end $$;
-- As 034, with the author of a template sent by hand. There is no run log for it, so the lead shows why it was stopped.
create or replace function crm_fake.begin_attempt(w uuid,e uuid) returns uuid
language plpgsql set search_path='' as $$
declare item crm_fake.outbound_intents; token uuid; why text;
begin
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'capacity_requires_read_committed'; end if;
 select * into item from crm_fake.outbound_intents where tenant_id=w and id=e;
 if item.template_id is not null then
   -- Same order as advance_run and close_workspace: number, run, message. An opt-out being received is seen first.
   perform 1 from crm_fake.numbers where tenant_id=w order by phone for update;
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
   or (item.run_id is not null and exists(select from crm_fake.runs r where r.tenant_id=w and r.id=item.run_id and r.state='stopped')))) then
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
end $$;
-- As 034, and names a template sent by hand correctly.
create or replace function crm_fake.finish_attempt(w uuid,e uuid,token uuid,result text) returns text
language plpgsql set search_path='' as $$
declare item crm_fake.outbound_intents; resolution text;
begin
 if result is null or result not in ('sent','unknown','cancelled') then raise invalid_parameter_value; end if;
 select * into item from crm_fake.outbound_intents where tenant_id=w and id=e for update;
 if not found or token is null or token is distinct from item.attempt then return 'stale'; end if;
 if item.state=result then return result; end if;
 if item.state not in ('sending','unknown') then return 'conflict'; end if;
 resolution:=case result when 'sent' then 'settled' when 'cancelled' then 'released' else 'unknown' end;
 if crm_fake.resolve_capacity(w,'outbound',e,resolution)<>resolution then raise exception 'reservation_mismatch'; end if;
 update crm_fake.outbound_intents set state=result where tenant_id=w and id=e;
 if item.template_id is not null then
   insert into crm_fake.run_log(tenant_id,run_id,detail) select w,r.id,case result when 'sent' then 'Template accepted by simulator' when 'cancelled' then 'Template was not sent'
     else 'Template not confirmed. It will not be repeated' end from crm_fake.runs r where r.tenant_id=w and r.id=item.run_id;
   if result='sent' then insert into public.lead_activity(tenant_id,lead_id,actor,kind,body)
     select w,item.lead_id,item.created_by,'campaign',case when item.run_id is null then 'Template' else 'Automation template' end||' accepted by simulator: '||t.name from public.templates t where t.tenant_id=w and t.id=item.template_id and item.lead_id is not null; end if;
 end if;
 return result;
end $$;
-- Approved templates only, and only for somebody who may reply in this chat.
create function public.chat_templates(workspace uuid,thread uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select t.id,t.name,t.language,t.category,t.body,t.buttons,crm_fake.template_variables(t) as variables
   from public.templates t where t.tenant_id=workspace and t.state='approved' order by t.name,t.created_at desc,t.id limit 100) x);
end $$;
-- The finished message, or the reason it cannot be sent. Used for the preview and again when it is queued.
create function crm_fake.chat_template(w uuid,chat uuid,template uuid,mapping jsonb,sender uuid,out why text,out message text)
language plpgsql stable set search_path='' as $$
declare l public.leads; t public.templates;
begin
 select x.* into l from crm_fake.threads h join public.leads x on x.tenant_id=h.tenant_id and x.id=h.lead_id where h.tenant_id=w and h.id=chat;
 select * into t from public.templates x where x.tenant_id=w and x.id=chat_template.template;
 why:=crm_fake.template_block(w,null,l.id,template,chat,l.phone,clock_timestamp(),sender,crm_fake.template_digest(t));
 if t.state is distinct from 'approved' then return; end if;
 if not crm_fake.valid_template_step(w,jsonb_build_object('template',template,'mapping',mapping)) then raise invalid_parameter_value; end if;
 if l.id is null then return; end if;
 message:=crm_fake.template_message(t,mapping,l);
 if why is null and message is null then why:='missing_data'; elsif why is null and length(message)>1024 then why:='too_long'; end if;
end $$;
create function public.preview_chat_template(workspace uuid,thread uuid,template uuid,mapping jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('refused',c.why,'text',c.message) from crm_fake.chat_template(workspace,thread,template,mapping,auth.uid()) c);
end $$;
-- seen is the previewed text, so nobody confirms one message and sends another.
-- Returns the state of the message, a limit, or a reason from template_block.
create function public.send_chat_template(workspace uuid,thread uuid,request uuid,template uuid,mapping jsonb,seen text) returns text
language plpgsql security definer set search_path='' as $$
declare prior crm_fake.outbound_intents; member uuid:=auth.uid(); person uuid; c record; result text;
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,member) then raise insufficient_privilege; end if;
 if request is null or template is null or seen is null then raise invalid_parameter_value; end if;
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'capacity_requires_read_committed'; end if;
 -- Same order as queue_template and erase_lead: number, lead, chat, limits. An opt-out being received is seen first.
 perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
 select h.lead_id into person from crm_fake.threads h where h.tenant_id=workspace and h.id=thread;
 perform 1 from public.leads l where l.tenant_id=workspace and l.id=person for update;
 perform 1 from crm_fake.threads h where h.tenant_id=workspace and h.id=thread for share;
 if not crm_fake.sender_allowed(workspace,thread,member) then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(7021,hashtext('outbound'));
 select * into prior from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then
   return case when prior.created_by is distinct from member or prior.thread_id is distinct from thread or prior.template_id is distinct from template or prior.body<>seen then 'conflict' else prior.state end;
 end if;
 select * into c from crm_fake.chat_template(workspace,thread,template,mapping,member);
 if c.why='closed' then raise exception 'workspace_closed' using errcode='55000'; end if;
 if c.why is not null then return c.why; end if;
 if c.message is distinct from seen then raise exception 'refresh_required'; end if;
 if exists(select from crm_fake.reservations r where r.tenant_id=workspace and r.resource='outbound' and r.event_id=request) then return 'conflict'; end if;
 result:=crm_fake.reserve(workspace,'outbound',request,1);
 if result<>'reserved' then return result; end if;
 insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body,template_id,template_digest,lead_id,phone)
 select workspace,request,thread,c.message,t.id,crm_fake.template_digest(t),l.id,l.phone from public.templates t join public.leads l on l.tenant_id=t.tenant_id and l.id=person where t.tenant_id=workspace and t.id=template;
 -- Naming the author afterwards is what stops a bot in this chat, as in demo_reply.
 update crm_fake.outbound_intents o set created_by=member where o.tenant_id=workspace and o.id=request;
 return 'queued';
end $$;

-- Who has this chat, and who may get it. Managers give chats to agents of their own team, as when they add a lead.
create function public.chat_assignment(workspace uuid,thread uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v public.memberships;
begin
 select * into v from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role in ('owner','manager');
 if not found or not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,v.user_id) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('assigned',l.assigned,'version',l.version,'can_clear',v.role='owner','agents',(select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'address',u.email) order by u.email),'[]')
     from public.memberships m join auth.users u on u.id=m.user_id where m.tenant_id=workspace and m.active and m.role='agent' and (v.role='owner' or m.team=v.team)))
   from crm_fake.threads h join public.leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id where h.tenant_id=workspace and h.id=thread);
end $$;
-- assign_lead stays owner only. This one also serves managers, for a chat they can open and an agent of their team.
create function public.assign_chat(workspace uuid,thread uuid,expected integer,assignee uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v public.memberships;
begin
 perform public.require_marketer(workspace);
 select * into v from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid();
 if not crm_fake.sender_allowed(workspace,thread,v.user_id) or (assignee is null and v.role<>'owner') then raise insufficient_privilege; end if;
 if assignee is not null then
   perform 1 from public.memberships m where m.tenant_id=workspace and m.user_id=assignee and m.active and m.role='agent' and (v.role='owner' or m.team=v.team) for share;
   if not found then raise insufficient_privilege; end if;
 end if;
 -- The version makes sure the lead is still where the caller saw it.
 update public.leads l set assigned=assignee from crm_fake.threads h where h.tenant_id=workspace and h.id=thread and l.tenant_id=h.tenant_id and l.id=h.lead_id
   and l.version=expected and l.assigned is distinct from assignee;
 if not found then raise exception 'refresh_required'; end if;
end $$;

-- Off unless the owner turns it on.
alter table public.tenants add column agents_pick_up boolean not null default false;
create function public.set_pick_up(workspace uuid,allowed boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 if allowed is null then raise invalid_parameter_value; end if;
 if exists(select from public.tenants t where t.id=workspace and t.closed_at is not null) then raise exception 'workspace_closed' using errcode='55000'; end if;
 update public.tenants set agents_pick_up=allowed where id=workspace and agents_pick_up<>allowed;
 if found then insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),workspace,case when allowed then 'agents can pick up chats' else 'agents cannot pick up chats' end); end if;
end $$;
-- For the owner the setting, for an agent also the waiting chats: a name and a time, never the text, number or lead.
create function public.unassigned_chats(workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare whose text; allowed boolean;
begin
 select m.role into whose from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role in ('owner','agent');
 if not found or not public.verified_member() then raise insufficient_privilege; end if;
 select t.agents_pick_up and t.closed_at is null into allowed from public.tenants t where t.id=workspace;
 return jsonb_build_object('allowed',allowed,'items',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
   select h.id,l.name,h.last_inbound as at from crm_fake.threads h join public.leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id
   where h.tenant_id=workspace and allowed and whose='agent' and l.assigned is null and h.done_at is null order by h.last_inbound desc,h.id limit 50) x));
end $$;
-- 'yours', or 'taken' when somebody else was first. The row lock on the lead lets one through.
create function public.pick_up_chat(workspace uuid,thread uuid) returns text
language plpgsql security definer set search_path='' as $$
declare person uuid; holder uuid;
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 perform 1 from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role='agent' for share;
 if not found or not exists(select from public.tenants t where t.id=workspace and t.agents_pick_up and t.closed_at is null) then raise insufficient_privilege; end if;
 select h.lead_id into person from crm_fake.threads h where h.tenant_id=workspace and h.id=thread;
 if person is null then raise insufficient_privilege; end if;
 update public.leads set assigned=auth.uid() where tenant_id=workspace and id=person and assigned is null;
 if found then return 'yours'; end if;
 select assigned into holder from public.leads where tenant_id=workspace and id=person;
 return case when holder=auth.uid() then 'yours' else 'taken' end;
end $$;

revoke all on function public.list_saved_replies(uuid),public.save_saved_reply(uuid,uuid,integer,text,text),public.remove_saved_reply(uuid,uuid,integer),
 public.chat_templates(uuid,uuid),public.preview_chat_template(uuid,uuid,uuid,jsonb),public.send_chat_template(uuid,uuid,uuid,uuid,jsonb,text),
 public.chat_assignment(uuid,uuid),public.assign_chat(uuid,uuid,integer,uuid),public.set_pick_up(uuid,boolean),public.unassigned_chats(uuid),public.pick_up_chat(uuid,uuid) from public,anon;
grant execute on function public.list_saved_replies(uuid),public.save_saved_reply(uuid,uuid,integer,text,text),public.remove_saved_reply(uuid,uuid,integer),
 public.chat_templates(uuid,uuid),public.preview_chat_template(uuid,uuid,uuid,jsonb),public.send_chat_template(uuid,uuid,uuid,uuid,jsonb,text),
 public.chat_assignment(uuid,uuid),public.assign_chat(uuid,uuid,integer,uuid),public.set_pick_up(uuid,boolean),public.unassigned_chats(uuid),public.pick_up_chat(uuid,uuid) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
