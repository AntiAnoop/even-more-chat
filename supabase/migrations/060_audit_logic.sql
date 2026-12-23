-- Fixes from the data and logic audit of 23 December 2026. Each one is covered in tests/audit-logic.test.ts.

-- Only a message that comes after the question is an answer. Someone writing twice in a row no longer silences the bot.
CREATE OR REPLACE FUNCTION crm_fake.advance_run(w uuid, r uuid, answer text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare x crm_fake.runs; f public.workflows; g jsonb; s jsonb; lead public.leads; stage uuid; following integer; result text; local_hour integer; taking boolean:=answer is not null;
begin
 perform 1 from crm_fake.numbers where tenant_id=w order by phone for update;
 select * into x from crm_fake.runs where tenant_id=w and id=r for update;
 if not found or x.state not in ('ready','waiting','asking') or (x.state='asking' and answer is null and x.run_at>clock_timestamp())
   or (x.state='waiting' and x.run_at>clock_timestamp()) then return 'waiting'; end if;
 if x.state<>'asking' then answer:=null; taking:=false; end if;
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
   when 'template' then
     taking:=false; answer:=null;
     result:=crm_fake.queue_template(w,x,s,lead);
     if result<>'queued' then
       insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,crm_fake.template_refusal(result));
       perform crm_fake.end_run(w,r,case when result='limit' then 'handed_off' else 'stopped' end,result);
       return 'stopped';
     end if;
     insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Template waiting to send');
     -- The chat may have started after this run. The next message belongs there.
     select z.thread_id into x.thread_id from crm_fake.runs z where z.tenant_id=w and z.id=r;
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
   when 'assign' then
     result:=crm_fake.assign_by_rule(w,x.lead_id,s,f.created_by);
     insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,case result when 'assigned' then 'Given to an agent' when 'kept' then 'Already has an agent' else 'No agent could take it' end);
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
     local_hour:=extract(hour from clock_timestamp() at time zone (select t.time_zone from public.tenants t where t.id=w))::integer;
   select p.id into stage from public.pipeline_stages p join public.leads l on l.tenant_id=p.tenant_id and l.stage=p.name where l.tenant_id=w and l.id=x.lead_id;
   select l.tags into lead.tags from public.leads l where l.tenant_id=w and l.id=x.lead_id;
   following:=crm_fake.next_step(g,x.step,stage,coalesce(lead.tags,'{}'),local_hour,answer,coalesce((select l.details from public.leads l where l.tenant_id=w and l.id=x.lead_id),'{}'));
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
end $function$
;

-- A stage event remembers the stage it is about, so quick moves each start their own automation.
CREATE OR REPLACE FUNCTION crm_fake.capture_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare wanted text; h crm_fake.threads; message crm_fake.inbound;
begin
 if tg_table_name='messages' then wanted:='inbound'; elsif new.kind='stage' and new.actor is null then return new; else wanted:=new.kind; end if;
 if not exists(select from public.workflows f where f.tenant_id=new.tenant_id and f.enabled) then return new; end if;
 if wanted='inbound' then
   select * into h from crm_fake.threads where tenant_id=new.tenant_id and id=new.thread_id;
   select * into message from crm_fake.inbound where tenant_id=new.tenant_id and id=new.inbound_id;
   if message.kind<>'text' then return new; end if;
   insert into crm_fake.automation_events(tenant_id,id,kind,lead_id,thread_id,body) values(new.tenant_id,new.inbound_id,'inbound',h.lead_id,h.id,message.body) on conflict do nothing;
 else
   insert into crm_fake.automation_events(tenant_id,id,kind,lead_id,body,thread_id) values(new.tenant_id,new.id,wanted,new.lead_id,
     case when wanted='stage' then (select p.id::text from public.pipeline_stages p join public.leads l on l.tenant_id=p.tenant_id and l.stage=p.name where l.tenant_id=new.tenant_id and l.id=new.lead_id) end,
     (select t.id from crm_fake.threads t where t.tenant_id=new.tenant_id and t.lead_id=new.lead_id order by t.last_inbound desc limit 1)) on conflict do nothing;
 end if;
 return new;
end $function$
;

-- Someone in the middle of an automation that was turned off gets the current one when they write again.
CREATE OR REPLACE FUNCTION crm_fake.next_event()
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare e crm_fake.automation_events; h crm_fake.threads; current_run uuid; f record; new_run uuid; verdict text;
begin
 select * into e from crm_fake.automation_events where done_at is null order by at,id limit 1;
 if not found then return null; end if;
 perform 1 from crm_fake.numbers where tenant_id=e.tenant_id order by phone for update;
 -- Another worker may have taken it while this one waited.
 select * into e from crm_fake.automation_events where tenant_id=e.tenant_id and id=e.id and done_at is null for update skip locked;
 if not found then return 'taken'; end if;
 update crm_fake.automation_events set done_at=clock_timestamp() where tenant_id=e.tenant_id and id=e.id;
 if e.thread_id is not null then
   select * into h from crm_fake.threads where tenant_id=e.tenant_id and id=e.thread_id;
   select id into current_run from crm_fake.runs where tenant_id=e.tenant_id and thread_id=e.thread_id and state in ('ready','waiting','asking') limit 1;
   if e.kind='inbound' and exists(select from crm_fake.runs r join public.workflows w on w.tenant_id=r.tenant_id and w.id=r.workflow_id where r.tenant_id=e.tenant_id and r.id=current_run and not w.enabled) then
     perform crm_fake.end_run(e.tenant_id,current_run,'stopped','turned_off'); current_run:=null;
   end if;
 end if;
 if e.kind='inbound' then
   if current_run is not null then return crm_fake.advance_run(e.tenant_id,current_run,e.body); end if;
   if h.human_at>clock_timestamp()-interval '24 hours' then return 'human'; end if;
 end if;
 for f in select w.id,w.published,w.created_by,nullif(lower(btrim(v.graph->'trigger'->>'keyword')),'') as keyword from public.workflows w
   join public.workflow_versions v on v.tenant_id=w.tenant_id and v.workflow_id=w.id and v.number=w.published
   where w.tenant_id=e.tenant_id and w.enabled and v.graph->'trigger'->>'type'=e.kind and (e.workflow_id is null or w.id=e.workflow_id)
   and (e.kind<>'stage' or v.graph->'trigger'->>'stage'=coalesce(e.body,(select p.id::text from public.pipeline_stages p join public.leads l on l.tenant_id=p.tenant_id and l.stage=p.name where l.tenant_id=e.tenant_id and l.id=e.lead_id)))
   and (e.kind<>'tag' or lower(btrim(v.graph->'trigger'->>'tag'))=e.body)
   and (e.kind<>'inbound' or nullif(btrim(v.graph->'trigger'->>'keyword'),'') is null or strpos(lower(e.body),lower(btrim(v.graph->'trigger'->>'keyword')))>0)
   and (e.lead_id is null or crm_fake.member_sees(e.tenant_id,e.lead_id,w.created_by))
   and (e.lead_id is not null or exists(select from public.memberships m where m.tenant_id=e.tenant_id and m.user_id=w.created_by and m.active and m.role='owner'))
   order by (nullif(btrim(v.graph->'trigger'->>'keyword'),'') is null),w.created_at,w.id loop
   -- A general welcome runs once a day for each conversation.
   continue when e.kind='inbound' and f.keyword is null and exists(select from crm_fake.runs r where r.tenant_id=e.tenant_id
     and r.workflow_id=f.id and r.thread_id=e.thread_id and r.started_at>clock_timestamp()-interval '24 hours');
   new_run:=gen_random_uuid();
   verdict:=crm_fake.reserve(e.tenant_id,'automation',new_run,1);
   if verdict='reserved' then perform crm_fake.resolve_capacity(e.tenant_id,'automation',new_run,'settled'); end if;
   -- A second automation never talks over one already running in the conversation.
   insert into crm_fake.runs(tenant_id,id,workflow_id,number,event_id,lead_id,thread_id,state,reason)
   values(e.tenant_id,new_run,f.id,f.published,e.id,e.lead_id,case when current_run is null then e.thread_id end,
     case when verdict='reserved' then 'ready' else 'stopped' end,case when verdict<>'reserved' then 'limit' end);
   return case when verdict='reserved' then 'started' else 'limit' end;
 end loop;
 return 'ignored';
end $function$
;

-- A schedule late in the evening is still caught up after midnight.
CREATE OR REPLACE FUNCTION crm_fake.schedule_events()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare f record; slot timestamptz; today date; n integer:=0; added integer;
begin
 for f in select w.tenant_id,w.id,w.created_by,w.enabled_at,w.last_slot,v.graph->'trigger' as t,x.time_zone as zone from public.workflows w
   join public.workflow_versions v on v.tenant_id=w.tenant_id and v.workflow_id=w.id and v.number=w.published join public.tenants x on x.id=w.tenant_id
   where w.enabled and x.closed_at is null and v.graph->'trigger'->>'type'='schedule' order by w.tenant_id,w.id for update of w skip locked loop
   today:=(clock_timestamp() at time zone f.zone)::date;
   if clock_timestamp()<(today+make_interval(hours=>(f.t->>'hour')::integer)) at time zone f.zone then today:=today-1; end if;
   slot:=(today+make_interval(hours=>(f.t->>'hour')::integer)) at time zone f.zone;
   -- Up to three hours late is fine after a restart. Later than that, it waits for the next chosen day.
   continue when not f.t->'days' @> to_jsonb(extract(isodow from today)::integer) or clock_timestamp()<slot or clock_timestamp()>slot+interval '3 hours'
     or slot<=coalesce(f.enabled_at,'-infinity') or slot<=coalesce(f.last_slot,'-infinity');
   update public.workflows set last_slot=slot where tenant_id=f.tenant_id and id=f.id;
   insert into crm_fake.automation_events(tenant_id,id,kind,lead_id,thread_id,workflow_id)
   select f.tenant_id,public.stable_id(f.id::text||':'||today||':'||l.id),'schedule',l.id,(select h.id from crm_fake.threads h where h.tenant_id=l.tenant_id and h.lead_id=l.id order by h.last_inbound desc limit 1),f.id
   from public.leads l where l.tenant_id=f.tenant_id
   and (f.t->>'stage' is null or l.stage=(select p.name from public.pipeline_stages p where p.tenant_id=f.tenant_id and p.id::text=f.t->>'stage'))
   and (nullif(btrim(f.t->>'tag'),'') is null or lower(btrim(f.t->>'tag'))=any(l.tags))
   and crm_fake.member_sees(f.tenant_id,l.id,f.created_by) and public.consent_state(f.tenant_id,l.id)<>'stopped'
   order by l.created_at desc,l.id limit 200 on conflict do nothing;
   get diagnostics added=row_count; n:=n+added;
 end loop;
 return n;
end $function$
;

-- Erasing somebody settles a message that was never confirmed, so it does not hold a unit for ever.
CREATE OR REPLACE FUNCTION public.erase_lead(workspace uuid, lead uuid, expected integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l public.leads;
begin
 perform public.require_workspace_owner(workspace);
 perform 1 from crm_fake.numbers where tenant_id=workspace order by phone for update;
 if exists(select from crm_fake.erased_leads e where e.tenant_id=workspace and e.lead_id=lead) then return; end if;
 select * into l from public.leads where tenant_id=workspace and id=lead for update;
 if not found then raise insufficient_privilege; end if;
 if expected is null or l.version<>expected then raise exception 'refresh_required'; end if;
 perform 1 from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead order by h.id for update;
 perform 1 from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead order by r.id for update;
 -- Wait for a message that may be leaving right now. Uncertain ones never go out again, so they do not block.
 if exists(select from crm_fake.outbound_intents o join crm_fake.threads h on h.tenant_id=o.tenant_id and h.id=o.thread_id
     where h.tenant_id=workspace and h.lead_id=lead and o.state in ('queued','sending'))
   or exists(select from crm_fake.outbound_intents o where o.tenant_id=workspace and o.lead_id=lead and o.state in ('queued','sending'))
   or exists(select from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead and r.state='sending')
 then raise exception 'still_sending' using errcode='55006'; end if;
 if l.phone is not null and public.consent_state(workspace,lead)='stopped' then
   insert into crm_fake.stopped_numbers(tenant_id,digest) values(workspace,crm_fake.number_digest(workspace,l.phone)) on conflict do nothing;
 end if;
 insert into crm_fake.erased_leads(tenant_id,lead_id,actor) values(workspace,lead,auth.uid());
 perform set_config('crm.erasing',lead::text,true);

 -- Message rows keep their IDs and states for limits and duplicate checks. Their text goes.
 update crm_fake.inbound i set body='[erased]' from crm_fake.threads h
 where h.tenant_id=workspace and h.lead_id=lead and i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact;
 update crm_fake.outbound_intents o set body='[erased]' from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead and o.tenant_id=h.tenant_id and o.thread_id=h.id;
 update crm_fake.outbound_intents o set body='[erased]',lead_id=null,phone=null where o.tenant_id=workspace and o.lead_id=lead;
 update crm_fake.thread_notes x set body=null from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead and x.tenant_id=h.tenant_id and x.thread_id=h.id;
 delete from crm_fake.chat_files x using crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead and x.tenant_id=h.tenant_id and x.thread_id=h.id;
 delete from crm_fake.run_log g using crm_fake.runs r where r.tenant_id=workspace and g.tenant_id=r.tenant_id and g.run_id=r.id
  and (r.lead_id=lead or r.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 delete from crm_fake.runs r where r.tenant_id=workspace
  and (r.lead_id=lead or r.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 delete from crm_fake.automation_events e where e.tenant_id=workspace
  and (e.lead_id=lead or e.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 -- The conversation keeps its opt-out but no longer points to a person.
 update crm_fake.threads h set lead_id=null where h.tenant_id=workspace and h.lead_id=lead;
 perform crm_fake.resolve_capacity(workspace,'outbound',r.id,'settled') from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead and r.state='unknown';
 delete from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead;
 delete from crm_fake.webhook_deliveries d where d.tenant_id=workspace and d.payload->'data'->>'lead_id'=lead::text;
 delete from public.consent_events e where e.tenant_id=workspace and e.lead_id=lead;
 delete from public.deals d where d.tenant_id=workspace and d.lead_id=lead;
 delete from public.tasks t where t.tenant_id=workspace and t.lead_id=lead;
 delete from public.lead_activity a where a.tenant_id=workspace and a.lead_id=lead;
 delete from public.leads x where x.tenant_id=workspace and x.id=lead;
 perform set_config('crm.erasing','',true);
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),lead,'lead erased');
end $function$
;

-- A value that stays as it was is always accepted, also when the owner has since changed the choices.
CREATE OR REPLACE FUNCTION public.update_lead(workspace uuid, lead uuid, expected integer, lead_name text, lead_phone text, lead_source text, lead_tags text[], lead_details jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare clean text[]; before text[];
begin
 perform public.require_lead_editor(workspace,lead);
 select coalesce(array_agg(distinct lower(btrim(t))),'{}') into clean from unnest(lead_tags) t where btrim(t)<>'';
 if lead_name is null or length(btrim(lead_name)) not between 1 and 100 or lead_name ~ '[[:cntrl:]]'
   or exists(select from unnest(clean) t where length(t)>30 or t ~ '[[:cntrl:]]')
   or lead_details is null or jsonb_typeof(lead_details)<>'object' or not public.valid_details(workspace,(select coalesce(jsonb_object_agg(d.key,d.value),'{}') from jsonb_each(lead_details) d
     where not exists(select from public.leads o join public.lead_fields f on f.tenant_id=o.tenant_id and f.id::text=d.key and not f.archived where o.tenant_id=workspace and o.id=lead and o.details->d.key=d.value))) then raise invalid_parameter_value; end if;
 select tags into before from public.leads where tenant_id=workspace and id=lead for update;
 -- Values of archived fields stay on the lead.
 update public.leads l set name=btrim(lead_name),phone=nullif(btrim(lead_phone),''),source=nullif(btrim(lead_source),''),tags=clean,version=version+1,
   details=lead_details||coalesce((select jsonb_object_agg(d.key,d.value) from jsonb_each(l.details) d
     join public.lead_fields f on f.tenant_id=workspace and f.id::text=d.key and f.archived),'{}')
 where l.tenant_id=workspace and l.id=lead and l.version=expected;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details','Details updated');
 -- Only tags a person adds here start automations. Imports, merges and automations do not.
 if exists(select from public.workflows f where f.tenant_id=workspace and f.enabled) then
   insert into crm_fake.automation_events(tenant_id,id,kind,lead_id,thread_id,body)
   select workspace,gen_random_uuid(),'tag',lead,(select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead order by h.last_inbound desc limit 1),t
   from unnest(clean) t where not t=any(before);
 end if;
end $function$
;

-- Choices keep the order they were written in.
CREATE OR REPLACE FUNCTION public.save_fields(workspace uuid, expected integer, fields jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f jsonb; place integer:=0; field_id uuid; kept uuid[]:='{}'; choices text[];
begin
 perform public.bump_config(workspace,expected);
 if fields is null or jsonb_typeof(fields)<>'array' or jsonb_array_length(fields)>30 then raise invalid_parameter_value; end if;
 for f in select value from jsonb_array_elements(fields) loop
   select coalesce(array_agg(c.o order by c.p),'{}') into choices from (select btrim(x.o) as o,min(x.p) as p from jsonb_array_elements_text(coalesce(f->'options','[]')) with ordinality x(o,p) where btrim(x.o)<>'' group by 1) c;
   if cardinality(choices)>30 or exists(select from unnest(choices) o where length(o)>60) then raise invalid_parameter_value; end if;
   if f->>'id' is null then
     insert into public.lead_fields(tenant_id,label,kind,options,position) values(workspace,btrim(f->>'label'),f->>'kind',choices,place)
     on conflict(tenant_id,label) do update set archived=false,options=excluded.options,position=excluded.position
       where lead_fields.kind=excluded.kind returning id into field_id;
   else
     update public.lead_fields set label=btrim(f->>'label'),options=choices,position=place,archived=false
     where tenant_id=workspace and id=(f->>'id')::uuid and kind=f->>'kind' returning id into field_id;
   end if;
   if field_id is null or field_id=any(kept) then raise invalid_parameter_value; end if;
   kept:=kept||field_id; place:=place+1;
 end loop;
 update public.lead_fields set archived=true where tenant_id=workspace and not id=any(kept) and not archived;
end $function$
;

-- Merging keeps the agent when only the duplicate had one, and says what did not fit.
CREATE OR REPLACE FUNCTION public.merge_leads(workspace uuid, keep uuid, versions jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare kept public.leads; other public.leads; ids uuid[]; differs text;
begin
 perform public.require_workspace_owner(workspace);
 perform 1 from crm_fake.numbers where tenant_id=workspace order by phone for update;
 if keep is null or versions is null or jsonb_typeof(versions)<>'object' or not versions?keep::text then raise invalid_parameter_value; end if;
 select array_agg(k::uuid order by k::uuid) into ids from jsonb_object_keys(versions) k;
 if cardinality(ids) not between 2 and 20 then raise invalid_parameter_value; end if;
 perform 1 from public.leads where tenant_id=workspace and id=any(ids) order by id for update;
 if (select count(*) from public.leads l where l.tenant_id=workspace and l.id=any(ids) and l.version::text=versions->>l.id::text)<>cardinality(ids)
 then raise exception 'refresh_required'; end if;
 select * into kept from public.leads where tenant_id=workspace and id=keep;
 if kept.phone is null or exists(select from public.leads l where l.tenant_id=workspace and l.id=any(ids) and l.phone is distinct from kept.phone)
 then raise invalid_parameter_value; end if;
 perform set_config('crm.merging',keep::text,true);
 for other in select * from public.leads where tenant_id=workspace and id=any(ids) and id<>keep order by created_at,id loop
   update public.lead_activity set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update public.deals set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update public.tasks set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update public.consent_events set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.threads set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.recipients set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.runs set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.outbound_intents set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.automation_events set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   -- The kept lead's own values win and empty ones are filled in. Values that differ are written to its activity.
   select concat_ws('; ',case when other.stage<>l.stage then 'Stage: '||other.stage end,case when other.source<>l.source then 'Source: '||other.source end,case when other.assigned<>l.assigned then 'Another agent' end,
     (select 'Tags: '||string_agg(t,', ' order by t) from (select t from unnest(other.tags) t where not t=any(l.tags) order by t offset greatest(20-cardinality(l.tags),0)) x),
     (select string_agg(f.label||': '||case other.details->>f.id::text when 'true' then 'Yes' when 'false' then 'No' else other.details->>f.id::text end,'; ' order by f.position,f.id)
      from public.lead_fields f where f.tenant_id=workspace and other.details->>f.id::text<>'' and l.details->>f.id::text<>'' and other.details->f.id::text<>l.details->f.id::text))
   into differs from public.leads l where l.tenant_id=workspace and l.id=keep;
   update public.leads l set source=coalesce(l.source,other.source),assigned=coalesce(l.assigned,other.assigned),details=other.details||(select coalesce(jsonb_object_agg(d.key,d.value),'{}') from jsonb_each(l.details) d where d.value not in ('null','""')),
     tags=l.tags||(select coalesce(array_agg(t),'{}') from (select t from unnest(other.tags) t where not t=any(l.tags) order by t limit greatest(20-cardinality(l.tags),0)) x)
   where l.tenant_id=workspace and l.id=keep;
   delete from public.leads where tenant_id=workspace and id=other.id;
   -- Stops an old request from bringing the merged record back.
   insert into crm_fake.erased_leads(tenant_id,lead_id,actor) values(workspace,other.id,auth.uid());
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,keep,auth.uid(),'details',left('Merged with duplicate: '||other.name||case when differs<>'' then E'\nIt also had: '||differs else '' end,2000));
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),keep,'duplicate lead merged');
 end loop;
 update public.leads set version=version+1 where tenant_id=workspace and id=keep;
 perform set_config('crm.merging','',true);
end $function$
;

-- A practice file belongs to its own message, also when two arrive in the same moment.
CREATE OR REPLACE FUNCTION crm_fake.practice_file(w uuid, chat uuid, data text, title text, caption text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare h crm_fake.threads; message uuid; external uuid:=gen_random_uuid();
begin
 select * into strict h from crm_fake.threads where tenant_id=w and id=chat;
 perform crm_fake.ingest(h.phone,external,h.contact,'text',coalesce(nullif(btrim(caption),''),case when data like 'JVBERi%' then '📄 '||title else '📷 Photo' end),clock_timestamp());
 select i.id into strict message from crm_fake.inbound i where i.tenant_id=w and i.phone=h.phone and i.external_id=external;
 perform crm_fake.keep_file(w,chat,message,data,title);
 return message;
end $function$
;

-- A refused row does not block a later good row with the same number.
CREATE OR REPLACE FUNCTION public.import_leads(workspace uuid, request uuid, items jsonb, assignee uuid, apply boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r jsonb; n integer:=0; verdict text; results jsonb:='[]'; seen text[]:='{}'; number text; label text; origin text; extra jsonb; tag_list text[];
 made integer:=0; prior public.import_batches; hash bytea:=sha256(convert_to(coalesce(items::text,'')||coalesce(assignee::text,''),'UTF8')); outcome jsonb;
begin
 perform public.require_workspace_owner(workspace);
 if request is null or apply is null or items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 500
   or length(items::text)>2000000 then raise invalid_parameter_value; end if;
 if assignee is not null then
   perform 1 from public.memberships where tenant_id=workspace and user_id=assignee and role='agent' and active for share;
   if not found then raise insufficient_privilege; end if;
 end if;
 if apply then
   perform pg_advisory_xact_lock(hashtextextended(workspace::text,914));
   select * into prior from public.import_batches where tenant_id=workspace and id=request;
   if found then
     if prior.digest<>hash then raise invalid_parameter_value; end if;
     return prior.result;
   end if;
 end if;
 for r in select value from jsonb_array_elements(items) loop
   n:=n+1; verdict:='ready';
   if jsonb_typeof(r)<>'object' then raise invalid_parameter_value; end if;
   label:=btrim(r->>'name'); number:=nullif(btrim(r->>'phone'),''); origin:=coalesce(nullif(btrim(r->>'source'),''),'CSV import'); extra:=coalesce(r->'details','{}');
   select coalesce(array_agg(distinct lower(btrim(t))),'{}') into tag_list
     from jsonb_array_elements_text(case when jsonb_typeof(r->'tags')='array' then r->'tags' else '[]' end) t where btrim(t)<>'';
   if label is null or length(label) not between 1 and 100 or label ~ '[[:cntrl:]]' then verdict:='bad_name';
   elsif number !~ '^[+][1-9][0-9]{7,14}$' then verdict:='bad_phone';
   elsif length(origin)>60 or cardinality(tag_list)>20 or exists(select from unnest(tag_list) t where length(t)>30 or t ~ '[[:cntrl:]]')
     or not public.valid_details(workspace,extra) then verdict:='bad_details';
   elsif number=any(seen) then verdict:='repeated';
   elsif exists(select from public.leads l where l.tenant_id=workspace and l.phone=number) then verdict:='duplicate';
   end if;
   if verdict='ready' then
     if number is not null then seen:=seen||number; end if;
     made:=made+1;
     if apply then
       insert into public.leads(tenant_id,id,name,phone,source,tags,details,assigned)
       values(workspace,gen_random_uuid(),label,number,origin,tag_list,extra,assignee);
     end if;
   end if;
   results:=results||to_jsonb(verdict);
 end loop;
 outcome:=jsonb_build_object('ready',made,'rows',results);
 if apply then
   insert into public.import_batches(tenant_id,id,actor,digest,result) values(workspace,request,auth.uid(),hash,outcome);
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'leads imported: '||made);
 end if;
 return outcome;
end $function$
;

revoke all on all functions in schema crm_fake from public,anon,authenticated;
