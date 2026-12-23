-- The assistant, part two: answering by itself, handing over, and keeping out of a person's way.
-- An answer is an ordinary reply: window, STOP, number, daily limit and one attempt are checked by queue_reply and begin_attempt.
create table crm_fake.assistant_chats(
 tenant_id uuid not null references public.tenants(id), thread_id uuid not null,
 -- Quiet from here on, until a person marks the chat done or switches the assistant on again.
 quiet_at timestamptz, quiet_why text check(length(quiet_why)<=40), misses integer not null default 0, last_sources uuid[] not null default '{}', last_at timestamptz, told_at timestamptz,
 -- When a person switched it on again: what was written before is settled.
 listen_at timestamptz,
 primary key(tenant_id,thread_id), foreign key(tenant_id,thread_id) references crm_fake.threads(tenant_id,id));
alter table crm_fake.assistant_chats enable row level security;
revoke all on crm_fake.assistant_chats from public,anon,authenticated;
create trigger open_only before insert on crm_fake.assistant_chats for each row execute function public.refuse_closed();

create or replace function crm_fake.assistant_answers(w uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from crm_fake.assistant_settings s join public.tenants t on t.id=s.tenant_id where s.tenant_id=w and s.mode='answer' and t.closed_at is null and t.activation<>'restricted' and crm_fake.can_take_over(w,s.person))
$$;
create function crm_fake.newer_message(w uuid,chat uuid,message uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from crm_fake.threads h join crm_fake.inbound i on i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact where h.tenant_id=w and h.id=chat
  and i.received_at>(select m.received_at from crm_fake.inbound m where m.tenant_id=w and m.id=message))
$$;
create function crm_fake.last_sources(w uuid,chat uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce((select to_jsonb(c.last_sources) from crm_fake.assistant_chats c where c.tenant_id=w and c.thread_id=chat and c.last_at>clock_timestamp()-interval '24 hours'),'[]')
$$;
-- Why an answer must not be written any more. Checked before the work, after it, and once more at the moment of sending.
create function crm_fake.reply_stop(w uuid,q crm_fake.assistant_requests) returns text language sql stable set search_path='' as $$
 select case when not crm_fake.assistant_answers(w) then 'switched_off'
  when h.opted_out or exists(select from crm_fake.inbound i where i.tenant_id=w and i.phone=h.phone and i.contact=h.contact and i.kind='opt_out') or h.lead_id is not null and public.consent_state(w,h.lead_id)='stopped' then 'stopped'
  when h.human_at>q.created_at or exists(select from crm_fake.outbound_intents o where o.tenant_id=w and o.thread_id=h.id and o.created_by is not null and o.state<>'cancelled' and o.created_at>q.created_at) then 'person_replied'
  when exists(select from public.lead_activity a where a.tenant_id=w and a.lead_id=h.lead_id and a.kind='assignment' and a.actor is not null and a.at>q.created_at) and exists(select from public.leads l where l.tenant_id=w and l.id=h.lead_id and l.assigned is not null) then 'assigned'
  when c.quiet_at is not null then 'by_hand' when exists(select from crm_fake.runs r join public.workflows f on f.tenant_id=r.tenant_id and f.id=r.workflow_id where r.tenant_id=w and r.thread_id=h.id and r.state in ('ready','waiting','asking') and f.enabled) then 'automation' when crm_fake.newer_message(w,h.id,q.message_id) then 'newer_message' end
 from crm_fake.threads h left join crm_fake.assistant_chats c on c.tenant_id=h.tenant_id and c.thread_id=h.id where h.tenant_id=w and h.id=q.thread_id
$$;
create function crm_fake.reply_limit(w uuid,s crm_fake.assistant_settings,chat uuid) returns text language plpgsql stable set search_path='' as $$
declare zone text:=(select t.time_zone from public.tenants t where t.id=w); here timestamp:=clock_timestamp() at time zone zone; open boolean:=extract(hour from here) between s.opens and s.closes-1;
begin
 if s.hours='open' and not open or s.hours='closed' and open then return 'hours'; end if;
 if (select count(*) from crm_fake.assistant_requests q where q.tenant_id=w and q.kind='reply' and q.state='done' and q.finished_at>=(date_trunc('day',here) at time zone zone))>=s.cap then return 'cap'; end if;
 -- Nobody asks this much in an hour. Most likely another machine is answering.
 if (select count(*) from crm_fake.assistant_requests q where q.tenant_id=w and q.thread_id=chat and q.kind='reply' and q.state='done' and q.finished_at>clock_timestamp()-interval '1 hour')>=5 then return 'chat_cap'; end if;
 return null;
end $$;
-- Sends one text of the assistant. created_by stays empty, so it never counts as a person's reply.
create function crm_fake.assistant_send(w uuid,chat uuid,message uuid,words text) returns text language plpgsql set search_path='' as $$
declare result text:=crm_fake.queue_reply(w,chat,message,words);
begin
 if result='queued' then update crm_fake.outbound_intents set assistant=true where tenant_id=w and id=message; end if;
 return result;
end $$;
-- One follow-up, at most one fixed message a day, and then silence in this chat. When only the hour or a limit was in the way, it listens again as soon as that has passed.
create function crm_fake.hand_over(w uuid,q crm_fake.assistant_requests,why text) returns void language plpgsql set search_path='' as $$
declare s crm_fake.assistant_settings:=crm_fake.assistant_set(w); person uuid; message uuid:=public.stable_id(w::text||':told:'||q.id::text); told timestamptz; sent boolean:=false;
begin
 perform crm_fake.assistant_done(w,q.id,'handed',why);
 select h.lead_id into person from crm_fake.threads h where h.tenant_id=w and h.id=q.thread_id;
 if person is not null and not exists(select from public.tasks t where t.tenant_id=w and t.lead_id=person and t.done_at is null and t.automated and t.title='Reply to this customer') then
   insert into public.tasks(tenant_id,id,lead_id,title,due_at,created_by) values(w,q.id,person,'Reply to this customer',clock_timestamp(),s.person) on conflict do nothing;
   insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,person,'task','The assistant asked a person to reply');
 end if;
 select c.told_at into told from crm_fake.assistant_chats c where c.tenant_id=w and c.thread_id=q.thread_id;
 if s.notice is not null and (told is null or told<clock_timestamp()-interval '24 hours') and crm_fake.assistant_send(w,q.thread_id,message,s.notice)='queued' then
   sent:=true; update crm_fake.assistant_requests x set told=message where x.tenant_id=w and x.id=q.id;
 end if;
 insert into crm_fake.assistant_chats as c(tenant_id,thread_id,quiet_at,quiet_why,told_at) values(w,q.thread_id,case when why not in ('hours','cap','limit') then clock_timestamp() end,case when why not in ('hours','cap','limit') then why end,case when sent then clock_timestamp() end)
 on conflict(tenant_id,thread_id) do update set quiet_at=coalesce(excluded.quiet_at,c.quiet_at),quiet_why=coalesce(excluded.quiet_why,c.quiet_why),misses=0,last_sources='{}',told_at=coalesce(excluded.told_at,c.told_at);
end $$;
create function crm_fake.send_answer(w uuid,q crm_fake.assistant_requests,repeated boolean) returns text language plpgsql set search_path='' as $$
declare message uuid:=public.stable_id(w::text||':answer:'||q.id::text); c crm_fake.assistant_chats; why text; result text; before uuid[]; again boolean;
begin
 select * into c from crm_fake.assistant_chats x where x.tenant_id=w and x.thread_id=q.thread_id;
 before:=array(select jsonb_array_elements_text(crm_fake.last_sources(w,q.thread_id))::uuid); again:=repeated and cardinality(before)>0;
 -- The same source twice running, or a second try that also missed: a person can do better.
 why:=coalesce(crm_fake.reply_limit(w,crm_fake.assistant_set(w),q.thread_id),case when q.used && before or again and c.misses>=1 then 'two_misses' end);
 if why is null then
   result:=crm_fake.assistant_send(w,q.thread_id,message,q.answer);
   why:=case when result='queued' then null when result in ('tenant_limit','global_limit','disabled') then 'limit' else 'cannot_send' end;
 end if;
 if why is not null then perform crm_fake.hand_over(w,q,why); return 'handed'; end if;
 update crm_fake.assistant_requests x set intent=message where x.tenant_id=w and x.id=q.id;
 perform crm_fake.assistant_done(w,q.id,'done',null);
 insert into crm_fake.assistant_chats(tenant_id,thread_id,last_sources,last_at) values(w,q.thread_id,q.used,clock_timestamp())
 on conflict(tenant_id,thread_id) do update set last_sources=case when again then before||q.used else q.used end,misses=again::integer,last_at=clock_timestamp();
 return 'done';
end $$;

-- Takes back whatever has not left yet, in one chat or in the whole workspace. The caller holds the phone line, so nothing is leaving at this moment.
create function crm_fake.drop_assistant(w uuid,chat uuid,why text) returns void language plpgsql set search_path='' as $$
declare item record;
begin
 for item in select o.id from crm_fake.outbound_intents o where o.tenant_id=w and o.assistant and o.state='queued' and (chat is null or o.thread_id=chat) order by o.id for update loop
   update crm_fake.assistant_requests q set state='dropped',reason=why where q.tenant_id=w and q.intent=item.id and q.state='done';
   if crm_fake.resolve_capacity(w,'outbound',item.id,'released')<>'released' then raise exception 'reservation_mismatch'; end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=w and id=item.id;
 end loop;
 for item in select q.id from crm_fake.assistant_requests q where q.tenant_id=w and q.kind='reply' and q.state in ('waiting','working') and (chat is null or q.thread_id=chat) order by q.id for update loop
   perform crm_fake.assistant_done(w,item.id,'dropped',why);
 end loop;
end $$;
-- Called by next_event, which holds the phone line, when no automation took the message and no person wrote in the last 24 hours.
create or replace function crm_fake.offer_assistant(w uuid,message uuid,chat uuid) returns void language plpgsql set search_path='' as $$
begin
 if chat is null or not crm_fake.assistant_answers(w) or exists(select from crm_fake.assistant_chats c where c.tenant_id=w and c.thread_id=chat and c.quiet_at is not null)
   -- Messages can be handled out of order. Only the latest gets an answer.
   or crm_fake.newer_message(w,chat,message) or not crm_fake.reply_allowed(w,chat) then return; end if;
 perform crm_fake.drop_assistant(w,chat,'newer_message');
 insert into crm_fake.assistant_requests(tenant_id,id,kind,thread_id,message_id) values(w,public.stable_id(w::text||':assistant:'||message::text),'reply',chat,message) on conflict do nothing;
end $$;
-- The last look before an answer leaves. The fixed message only gives way to a person, a STOP and the switch.
create function crm_fake.assistant_block(w uuid,item crm_fake.outbound_intents) returns text language plpgsql set search_path='' as $$
declare q crm_fake.assistant_requests; why text;
begin
 select * into q from crm_fake.assistant_requests x where x.tenant_id=w and (x.intent=item.id or x.told=item.id) for update;
 if not found then return 'gone'; end if;
 why:=crm_fake.reply_stop(w,q);
 if q.told=item.id then return case when why in ('switched_off','person_replied','assigned','stopped') then why end; end if;
 if why is null and exists(select from unnest(q.used) u where not exists(select from crm_fake.known_parts(w) k where k.id=u and k.digest=q.digests->>u::text)) then why:='sources_changed'; end if;
 if why is null and crm_fake.says_never(w,item.body) then why:='check_words'; end if;
 if why in ('sources_changed','check_words') then perform crm_fake.hand_over(w,q,why);
 elsif why is not null then update crm_fake.assistant_requests x set state='dropped',reason=why where x.tenant_id=w and x.id=q.id; end if;
 return why;
end $$;
-- Two functions that other parts may also have changed, so only the one line each needs is added to whatever is there now.
do $$ declare spot record; old text; new text; begin
 for spot in select * from (values
   ('crm_fake.begin_attempt(uuid,uuid)','if not found or item.state<>''queued'' then return null; end if;',E'if not found or item.state<>''queued'' then return null; end if;\n if item.assistant then why:=crm_fake.assistant_block(w,item); end if;'),
   ('crm_fake.chat_rows(uuid)','true,o.run_id is not null,o.state','true,o.run_id is not null or o.assistant,o.state')) x(fn,was,becomes) loop
   old:=pg_get_functiondef(spot.fn::regprocedure); new:=replace(old,spot.was,spot.becomes);
   if length(old)-length(replace(old,spot.was,''))<>length(spot.was) then raise exception 'unexpected body of %',spot.fn; end if;
   execute new;
 end loop;
end $$;

-- A message of the assistant that did not leave does not count as an answer.
create function crm_fake.assistant_unsent() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update crm_fake.assistant_requests q set state='dropped',reason='not_sent' where q.tenant_id=new.tenant_id and q.intent=new.id and q.state='done';
 return new;
end $$;
create trigger assistant_unsent after update of state on crm_fake.outbound_intents for each row when (new.assistant and new.state='cancelled' and old.state<>'cancelled') execute function crm_fake.assistant_unsent();
-- A person wrote. Waiting answers go, and a suggestion they used remembers whether they changed it.
create function crm_fake.person_answers() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform crm_fake.drop_assistant(new.tenant_id,new.thread_id,'person_replied');
 if new.template_id is null then
   update crm_fake.assistant_requests q set sent=new.id,edited=btrim(q.answer)<>btrim(new.body) where q.tenant_id=new.tenant_id and q.id=(select x.id from crm_fake.assistant_requests x where x.tenant_id=new.tenant_id and x.thread_id=new.thread_id
     and x.created_by=new.created_by and x.kind='suggest' and x.sent is null and x.used_at>clock_timestamp()-interval '1 hour' order by x.used_at desc limit 1);
 end if;
 return new;
end $$;
create trigger person_answers after update of created_by on crm_fake.outbound_intents for each row when (old.created_by is null and new.created_by is not null and new.thread_id is not null) execute function crm_fake.person_answers();
create function crm_fake.assistant_listens() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update crm_fake.assistant_chats set quiet_at=null,quiet_why=null,misses=0,last_sources='{}',listen_at=clock_timestamp() where tenant_id=new.tenant_id and thread_id=new.id;
 return new;
end $$;
create trigger assistant_listens after update of done_at on crm_fake.threads for each row when (old.done_at is null and new.done_at is not null) execute function crm_fake.assistant_listens();
-- Closing or pausing a workspace turns this off, as it does with automations. Somebody has to turn it on again.
create function crm_fake.assistant_pauses() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update crm_fake.assistant_settings set mode='suggest',version=version+1 where tenant_id=new.id and mode='answer';
 if found then perform crm_fake.drop_assistant(new.id,null,'switched_off'); end if;
 return new;
end $$;
create trigger assistant_pauses after update of closed_at,activation on public.tenants for each row when (old.closed_at is null and new.closed_at is not null or new.activation='restricted' and old.activation<>'restricted') execute function crm_fake.assistant_pauses();

create function crm_fake.valid_setup(x jsonb) returns boolean language plpgsql immutable set search_path='' as $$
begin
 if x is null or jsonb_typeof(x)<>'object' or not x ?& array['person','cap','hours','opens','closes','notice'] or (select count(*) from jsonb_object_keys(x))<>6 then return false; end if;
 if not coalesce(x->>'cap' ~ '^[0-9]{1,3}$' and x->>'opens' ~ '^[0-9]{1,2}$' and x->>'closes' ~ '^[0-9]{1,2}$' and x->>'hours' in ('any','open','closed'),false) then return false; end if;
 return (x->>'cap')::integer between 1 and 500 and (x->>'opens')::integer between 0 and 23 and (x->>'closes')::integer between 1 and 24 and (x->>'opens')::integer<(x->>'closes')::integer
  and (jsonb_typeof(x->'person')='null' or coalesce(x->>'person' ~ '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$',false))
  and (jsonb_typeof(x->'notice')='null' or jsonb_typeof(x->'notice')='string' and length(btrim(x->>'notice')) between 1 and 300 and x->>'notice' !~ '[[:cntrl:]]|\{\{|\}\}');
end $$;
create function public.save_assistant_settings(workspace uuid,expected integer,mode text,setup jsonb,typed text) returns void language plpgsql security definer set search_path='' as $$
declare s crm_fake.assistant_settings; t public.tenants; chosen uuid;
begin
 perform public.require_marketer(workspace);
 if expected is null or save_assistant_settings.mode is null or save_assistant_settings.mode not in ('off','suggest','answer') or not crm_fake.valid_setup(setup) then raise invalid_parameter_value; end if;
 chosen:=(setup->>'person')::uuid;
 perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
 select * into t from public.tenants x where x.id=workspace;
 if t.closed_at is not null then raise exception 'workspace_closed' using errcode='55000'; end if;
 s:=crm_fake.assistant_row(workspace);
 if s.version::bigint=expected::bigint+1 and s.mode=save_assistant_settings.mode and (s.person,s.cap,s.hours,s.opens,s.closes,s.notice) is not distinct from (chosen,(setup->>'cap')::integer,setup->>'hours',(setup->>'opens')::integer,(setup->>'closes')::integer,btrim(setup->>'notice')) then return; end if;
 if s.version<>expected then raise exception 'refresh_required'; end if;
 if chosen is not null and (chosen is distinct from s.person or save_assistant_settings.mode='answer') then
   perform 1 from public.memberships m where m.tenant_id=workspace and m.user_id=chosen and m.active for share;
   if not found or not crm_fake.can_take_over(workspace,chosen) then raise invalid_parameter_value; end if;
 end if;
 if save_assistant_settings.mode='answer' then
   if chosen is null then raise invalid_parameter_value; end if;
   if t.activation='restricted' then raise exception 'workspace_restricted' using errcode='RS001'; end if;
   -- Writing to customers without a person looking is confirmed by typing the workspace's name.
   if s.mode<>'answer' and btrim(coalesce(typed,''))<>btrim(t.name) then raise invalid_parameter_value; end if;
 end if;
 update crm_fake.assistant_settings a set mode=save_assistant_settings.mode,person=chosen,cap=(setup->>'cap')::integer,hours=setup->>'hours',opens=(setup->>'opens')::integer,closes=(setup->>'closes')::integer,notice=btrim(setup->>'notice'),
  answers_at=case when save_assistant_settings.mode='answer' then case when s.mode='answer' then a.answers_at else clock_timestamp() end end,version=a.version+1 where a.tenant_id=workspace;
 if s.mode='answer' and save_assistant_settings.mode<>'answer' then perform crm_fake.drop_assistant(workspace,null,'switched_off'); end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),workspace,case when s.mode=save_assistant_settings.mode then 'assistant settings changed' when save_assistant_settings.mode='off' then 'assistant turned off'
  when save_assistant_settings.mode='suggest' then 'assistant only suggests' else 'assistant answers by itself' end);
end $$;
-- The stop switch. It needs no version: stopping is always right.
create function public.stop_assistant(workspace uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
 update crm_fake.assistant_settings a set mode='off',version=a.version+1 where a.tenant_id=workspace and a.mode<>'off';
 if not found then return; end if;
 perform crm_fake.drop_assistant(workspace,null,'switched_off');
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),workspace,'assistant turned off');
end $$;
-- The switch for one chat, for everybody who may write in it.
create function public.chat_assistant(workspace uuid,thread uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 return jsonb_build_object('answers',crm_fake.assistant_answers(workspace),'quiet',(select c.quiet_why from crm_fake.assistant_chats c where c.tenant_id=workspace and c.thread_id=chat_assistant.thread and c.quiet_at is not null))
  -- A person wrote, or an automation asked for one: next_event leaves the chat alone for 24 hours.
  ||coalesce((select jsonb_build_object('until',h.human_at+interval '24 hours') from crm_fake.threads h where h.tenant_id=workspace and h.id=chat_assistant.thread and h.human_at>clock_timestamp()-interval '24 hours'),'{}');
end $$;
create function public.set_chat_assistant(workspace uuid,thread uuid,active boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if active is null then raise invalid_parameter_value; end if;
 perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
 if not active then perform crm_fake.drop_assistant(workspace,thread,'by_hand'); end if;
 insert into crm_fake.assistant_chats(tenant_id,thread_id,quiet_at,quiet_why,listen_at) values(workspace,thread,case when not active then clock_timestamp() end,case when not active then 'by_hand' end,case when active then clock_timestamp() end)
 on conflict(tenant_id,thread_id) do update set quiet_at=excluded.quiet_at,quiet_why=excluded.quiet_why,misses=0,last_sources='{}',listen_at=coalesce(excluded.listen_at,assistant_chats.listen_at);
end $$;

do $$ declare f text; begin
 foreach f in array array['save_assistant_settings(uuid,integer,text,jsonb,text)','stop_assistant(uuid)','chat_assistant(uuid,uuid)','set_chat_assistant(uuid,uuid,boolean)'] loop
   execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
