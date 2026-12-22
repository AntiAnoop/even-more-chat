-- A step that sends an approved template, so an automation can write when the reply window is closed or no chat exists.
-- A message to a lead without a conversation has no thread. It uses the same queue, limits and holding as every other message.
alter table crm_fake.outbound_intents alter column thread_id drop not null,
 add column template_id uuid, add column lead_id uuid, add column phone text,
 add foreign key(tenant_id,template_id) references public.templates(tenant_id,id),
 add foreign key(tenant_id,lead_id) references public.leads(tenant_id,id),
 add check(thread_id is not null or template_id is not null);
create index intents_lead on crm_fake.outbound_intents(tenant_id,lead_id) where lead_id is not null;
-- A fingerprint of each template as it was when the version was published. Versions without template steps keep '{}'.
alter table public.workflow_versions add column templates jsonb not null default '{}';

-- The one place that turns a template into a message for a step. A header or footer with text is added here, and its variables below.
-- Nothing at all when a value is missing, so a header or footer can never go out alone.
create function crm_fake.template_message(t public.templates,mapping jsonb,lead public.leads) returns text
language sql stable set search_path='' as $$
 select case when m.body is not null then concat_ws(E'\n\n',case when t.header_image is not null then '[Picture]' else t.header_text end,m.body,t.footer) end
 from (select crm_fake.render(t.body,mapping,lead) as body) m
$$;
create function crm_fake.template_variables(t public.templates) returns text[]
language sql immutable set search_path='' as $$ select crm_fake.template_names(t.body) $$;
-- Covers every content column, including ones added later. A new column with a default value therefore stops
-- already published template steps until they are published again.
create function crm_fake.template_digest(t public.templates) returns text
language sql stable set search_path='' as $$
 select md5((jsonb_strip_nulls(to_jsonb(t))-array['state','reason','version','submitted_at','created_by','created_at','samples'])::text)
$$;
create function crm_fake.valid_template_step(w uuid,s jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare t public.templates; rule jsonb;
begin
 select * into t from public.templates p where p.tenant_id=w and p.id::text=s->>'template' and p.state='approved';
 if not found or jsonb_typeof(s->'mapping') is distinct from 'object' or length((s->'mapping')::text)>8000
   or exists(select from unnest(crm_fake.template_variables(t)) n where not s->'mapping'?n) then return false; end if;
 for rule in select value from jsonb_each(s->'mapping') loop
   if jsonb_typeof(rule)<>'object' or not coalesce(case rule->>'from' when 'name' then true
     when 'text' then jsonb_typeof(rule->'text')='string' and length(btrim(rule->>'text')) between 1 and 200
     when 'field' then exists(select from public.lead_fields f where f.tenant_id=w and f.id::text=rule->>'field') end,false) then return false; end if;
 end loop;
 return true;
end $$;
create function crm_fake.template_refusal(why text) returns text
language sql immutable set search_path='' as $$
 select 'Template not sent: '||case why when 'turned_off' then 'the automation was turned off' when 'no_lead' then 'this conversation is not linked to a lead'
  when 'opted_out' then 'the customer opted out' when 'no_phone' then 'the lead has no phone number' when 'phone_changed' then 'the phone number changed'
  when 'no_consent' then 'no marketing permission is recorded' when 'access_changed' then 'the author lost access to this lead'
  when 'template_unavailable' then 'the template is no longer approved' when 'template_changed' then 'the template changed after publishing. Publish again to use it'
  when 'human_replied' then 'a person replied' when 'number_off' then 'no WhatsApp number is turned on' when 'chat_busy' then 'another automation is active in this chat'
  when 'missing_data' then 'the lead has no value for part of the message' when 'same_phone' then 'this automation already sent it to this phone number today' when 'too_long' then 'the message is too long with this lead''s details'
  else 'daily limit reached' end
$$;
-- Every rule for sending a template to one lead. Checked when the step runs and again when the message leaves.
-- Same consent rule as campaigns: recorded permission is needed for every category.
create function crm_fake.template_block(w uuid,run uuid,lead uuid,template uuid,chat uuid,number text,since timestamptz) returns text
language plpgsql stable set search_path='' as $$
declare f public.workflows; l public.leads; t public.templates; published jsonb; consent text:=public.consent_state(w,lead);
begin
 select x.* into f from public.workflows x join crm_fake.runs r on r.tenant_id=x.tenant_id and r.workflow_id=x.id where r.tenant_id=w and r.id=run;
 if not found or not f.enabled then return 'turned_off'; end if;
 select v.templates into published from public.workflow_versions v join crm_fake.runs r on r.tenant_id=v.tenant_id and r.workflow_id=v.workflow_id and r.number=v.number
 where r.tenant_id=w and r.id=run;
 select * into l from public.leads where tenant_id=w and id=lead;
 if not found then return 'no_lead'; end if;
 select * into t from public.templates where tenant_id=w and id=template;
 return case when consent='stopped' then 'opted_out' when l.phone is null then 'no_phone' when l.phone<>number then 'phone_changed'
  when consent is distinct from 'granted' then 'no_consent' when not crm_fake.member_sees(w,lead,f.created_by) then 'access_changed'
  when t.state is distinct from 'approved' then 'template_unavailable'
  when crm_fake.template_digest(t) is distinct from published->>template::text then 'template_changed'
  when exists(select from crm_fake.outbound_intents o join crm_fake.threads h on h.tenant_id=o.tenant_id and h.id=o.thread_id
    where o.tenant_id=w and h.lead_id=lead and o.created_by is not null and o.state<>'cancelled' and o.created_at>since) then 'human_replied'
  when not exists(select from crm_fake.numbers n where n.tenant_id=w and n.enabled and (chat is null
    or n.phone=(select h.phone from crm_fake.threads h where h.tenant_id=w and h.id=chat))) then 'number_off' end;
end $$;
-- Returns 'queued' or the reason it was refused. The caller holds the number, run and lead locks.
create function crm_fake.queue_template(w uuid,x crm_fake.runs,s jsonb,lead public.leads) returns text
language plpgsql set search_path='' as $$
declare t public.templates; chat uuid; why text; msg text; e uuid:=public.stable_id(x.id::text||':'||x.step||':'||x.misses);
begin
 -- The run may be older than the conversation, so look for one now.
 select h.id into chat from crm_fake.threads h join crm_fake.numbers n on n.tenant_id=h.tenant_id and n.phone=h.phone and n.enabled
 where h.tenant_id=w and h.lead_id=lead.id order by coalesce(h.id=x.thread_id,false) desc,h.last_inbound desc,h.id limit 1;
 why:=crm_fake.template_block(w,x.id,lead.id,(s->>'template')::uuid,chat,lead.phone,x.started_at);
 if why is null and chat is distinct from x.thread_id and exists(select from crm_fake.runs r where r.tenant_id=w and r.thread_id=chat and r.id<>x.id
   and r.state in ('ready','waiting','asking')) then why:='chat_busy'; end if;
 if why is not null then return why; end if;
 select * into t from public.templates where tenant_id=w and id=(s->>'template')::uuid;
 msg:=crm_fake.template_message(t,s->'mapping',lead);
 if msg is null then return 'missing_data'; elsif length(msg)>1024 then return 'too_long'; end if;
 perform pg_advisory_xact_lock(7021,hashtext('outbound'));
 -- Two leads can share a number, and merging leads joins their runs. One person gets this template once a day.
 if exists(select from crm_fake.outbound_intents o join crm_fake.runs r on r.tenant_id=o.tenant_id and r.id=o.run_id
   where o.tenant_id=w and o.phone=lead.phone and o.template_id=t.id and o.state<>'cancelled' and r.id<>x.id and r.workflow_id=x.workflow_id
   and o.created_at>clock_timestamp()-interval '24 hours') then return 'same_phone'; end if;
 -- As campaigns, leave a fifth of the daily limit so people can still reply.
 if crm_fake.campaign_units(w)<1 or crm_fake.reserve(w,'outbound',e,1)<>'reserved' then return 'limit'; end if;
 insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body,run_id,template_id,lead_id,phone) values(w,e,chat,msg,x.id,t.id,lead.id,lead.phone);
 -- The run now belongs to that conversation, so a person's reply there stops it.
 update crm_fake.runs set thread_id=coalesce(chat,thread_id) where tenant_id=w and id=x.id;
 return 'queued';
end $$;
-- As 021, and template steps.
create or replace function crm_fake.valid_graph(w uuid,graph jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 for s in select value from jsonb_array_elements(graph->'steps') loop
   n:=n+1;
   if jsonb_typeof(s)<>'object' or not coalesce(s->>'id' ~ '^[a-z0-9]{1,20}$',false) or s->>'id' in ('next','end') or s->>'id'=any(ids) then return false; end if;
   ids:=ids||(s->>'id');
   case s->>'type'
   when 'message','ask' then
     if not coalesce(length(btrim(s->>'text')) between 1 and 1000,false) or regexp_replace(s->>'text','\{\{name\}\}','','g') ~ '\{\{|\}\}' then return false; end if;
     if s->>'type'='ask' then
       if jsonb_typeof(s->'options') is distinct from 'array' or jsonb_array_length(s->'options') not between 1 and 10 then return false; end if;
       labels:='{}';
       for o in select value from jsonb_array_elements(s->'options') loop
         if not coalesce(length(btrim(o->>'label')) between 1 and 24,false) or lower(btrim(o->>'label'))=any(labels) or crm_fake.jump(graph,n,o->>'go')=0 then return false; end if;
         labels:=labels||lower(btrim(o->>'label'));
       end loop;
     end if;
   when 'condition' then
     if crm_fake.jump(graph,n,s->>'yes')=0 or crm_fake.jump(graph,n,s->>'no')=0 or not coalesce(case s->>'test'
       when 'stage' then exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=s->>'value')
       when 'tag' then length(btrim(s->>'value')) between 1 and 30
       when 'hours' then s->>'value' ~ '^([01]?[0-9]|2[0-3])-([01]?[0-9]|2[0-4])$' end,false) then return false; end if;
   when 'wait' then if not coalesce(s->>'minutes' ~ '^[0-9]{1,5}$' and (s->>'minutes')::integer between 1 and 43200,false) then return false; end if;
   when 'tag' then if not coalesce(length(btrim(s->>'tag')) between 1 and 30 and s->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
   when 'stage' then if not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=s->>'stage') then return false; end if;
   when 'task' then if not coalesce(length(btrim(s->>'title')) between 1 and 200 and s->>'title' !~ '[[:cntrl:]]' and s->>'days' ~ '^[0-9]{1,2}$' and (s->>'days')::integer<=30,false) then return false; end if;
   when 'template' then if not crm_fake.valid_template_step(w,s) then return false; end if;
   when 'handoff' then null;
   else return false; end case;
 end loop;
 return true;
end $$;
-- As 021, and remembers what each template said.
create or replace function public.publish_workflow(workspace uuid,workflow uuid,expected integer) returns void
language plpgsql security definer set search_path='' as $$
declare x public.workflows:=crm_fake.own_workflow(workspace,workflow);
begin
 if x.version<>expected then raise exception 'refresh_required'; end if;
 if not crm_fake.valid_graph(workspace,x.draft) then raise invalid_parameter_value; end if;
 insert into public.workflow_versions(tenant_id,workflow_id,number,graph,published_by,templates) values(workspace,workflow,x.published+1,x.draft,auth.uid(),
   (select coalesce(jsonb_object_agg(t.id,crm_fake.template_digest(t)),'{}') from public.templates t where t.tenant_id=workspace
     and t.id::text in (select v->>'template' from jsonb_array_elements(x.draft->'steps') v where v->>'type'='template')));
 update public.workflows set published=published+1,enabled=true,version=version+1 where tenant_id=workspace and id=workflow;
end $$;
-- As 021, and shows a template filled with the sample customer. Lead fields use the template's own samples.
create or replace function public.simulate_workflow(workspace uuid,graph jsonb,stage uuid,tags text[],hour integer,answers text[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare i integer:=1; following integer; s jsonb; trace jsonb:='[]'; used integer:=0; misses integer:=0; answer text; sample public.leads;
begin
 perform public.require_marketer(workspace);
 if not crm_fake.valid_graph(workspace,graph) or hour is null or hour not between 0 and 23 or cardinality(answers)>30 then raise invalid_parameter_value; end if;
 sample.name:='Mira';
 while i<=jsonb_array_length(graph->'steps') loop
   s:=graph->'steps'->(i-1); answer:=null;
   if misses=0 then trace:=trace||jsonb_build_object('step',i,'type',s->>'type','text',case when s->>'type' in ('message','ask') then crm_fake.step_text(s,'Mira')
     when s->>'type'='template' then (select crm_fake.template_message(t,(select coalesce(jsonb_object_agg(key,case when value->>'from'='field' then jsonb_build_object('from','text','text',t.samples->>key) else value end),'{}')
       from jsonb_each(s->'mapping')),sample) from public.templates t where t.tenant_id=workspace and t.id::text=s->>'template') end); end if;
   if s->>'type'='handoff' then return jsonb_build_object('trace',trace,'end','handed_off'); end if;
   if s->>'type'='ask' then
     used:=used+1; answer:=answers[used];
     if answer is null then return jsonb_build_object('trace',trace,'end','asking'); end if;
     trace:=trace||jsonb_build_object('step',i,'type','answer','text',left(answer,100));
   end if;
   following:=crm_fake.next_step(graph,i,stage,coalesce(tags,'{}'),hour,answer);
   if following is null then
     misses:=misses+1;
     if misses=2 then return jsonb_build_object('trace',trace,'end','handed_off'); end if;
     trace:=trace||jsonb_build_object('step',i,'type','retry','text',crm_fake.step_text(s,'Mira'));
   else i:=following; misses:=0; end if;
 end loop;
 return jsonb_build_object('trace',trace,'end','done');
end $$;
-- As 027, and template steps.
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
-- As 021, and turning off takes back what is still waiting to be sent, so turning on again cannot release it.
create or replace function public.switch_workflow(workspace uuid,workflow uuid,expected integer,active boolean) returns void
language plpgsql security definer set search_path='' as $$
declare x public.workflows; item record;
begin
 perform public.require_marketer(workspace);
 -- Same order as advance_run and close_workspace: number, automation, message.
 if not active then perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update; end if;
 x:=crm_fake.own_workflow(workspace,workflow);
 if x.version<>expected or active is null or x.published=0 or x.enabled=active then raise exception 'refresh_required'; end if;
 update public.workflows set enabled=active,version=version+1 where tenant_id=workspace and id=workflow;
 if active then return; end if;
 -- A message locked by the sender is already leaving.
 for item in select o.id,o.run_id,o.template_id from crm_fake.outbound_intents o join crm_fake.runs r on r.tenant_id=o.tenant_id and r.id=o.run_id
   where o.tenant_id=workspace and r.workflow_id=workflow and o.state='queued' order by o.id for update of o skip locked loop
   if crm_fake.resolve_capacity(workspace,'outbound',item.id,'released')<>'released' then raise exception 'reservation_mismatch'; end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=workspace and id=item.id;
   insert into crm_fake.run_log(tenant_id,run_id,detail) values(workspace,item.run_id,case when item.template_id is null then 'Message not sent: the automation was turned off' else crm_fake.template_refusal('turned_off') end);
 end loop;
end $$;
-- As 021, and a template is checked against its own rules, because it does not need an open reply window.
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
   why:=crm_fake.template_block(w,item.run_id,item.lead_id,item.template_id,item.thread_id,item.phone,item.created_at);
   -- A run that stopped at a later step does not take back a template it already queued. A person's reply does.
   if why is null and exists(select from crm_fake.runs r where r.tenant_id=w and r.id=item.run_id and r.state='stopped' and r.reason='human_replied') then why:='human_replied'; end if;
   if why is not null then
     insert into crm_fake.run_log(tenant_id,run_id,detail) select w,r.id,crm_fake.template_refusal(why) from crm_fake.runs r where r.tenant_id=w and r.id=item.run_id;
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
-- As 014, and writes the result of a template in the run log and on the lead.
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
   if result='sent' then insert into public.lead_activity(tenant_id,lead_id,kind,body)
     select w,item.lead_id,'campaign','Automation template accepted by simulator: '||t.name from public.templates t where t.tenant_id=w and t.id=item.template_id and item.lead_id is not null; end if;
 end if;
 return result;
end $$;
-- As 024, and templates sent without a conversation.
create or replace function public.erase_lead(workspace uuid,lead uuid,expected integer) returns void
language plpgsql security definer set search_path='' as $$
declare l public.leads;
begin
 perform public.require_workspace_owner(workspace);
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
 delete from crm_fake.run_log g using crm_fake.runs r where r.tenant_id=workspace and g.tenant_id=r.tenant_id and g.run_id=r.id
  and (r.lead_id=lead or r.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 delete from crm_fake.runs r where r.tenant_id=workspace
  and (r.lead_id=lead or r.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 delete from crm_fake.automation_events e where e.tenant_id=workspace
  and (e.lead_id=lead or e.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 -- The conversation keeps its opt-out but no longer points to a person.
 update crm_fake.threads h set lead_id=null where h.tenant_id=workspace and h.lead_id=lead;
 delete from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead;
 delete from crm_fake.webhook_deliveries d where d.tenant_id=workspace and d.payload->'data'->>'lead_id'=lead::text;
 delete from public.consent_events e where e.tenant_id=workspace and e.lead_id=lead;
 delete from public.tasks t where t.tenant_id=workspace and t.lead_id=lead;
 delete from public.lead_activity a where a.tenant_id=workspace and a.lead_id=lead;
 delete from public.leads x where x.tenant_id=workspace and x.id=lead;
 perform set_config('crm.erasing','',true);
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),lead,'lead erased');
end $$;
-- As 030, and templates sent without a conversation.
create or replace function public.merge_leads(workspace uuid,keep uuid,versions jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare kept public.leads; other public.leads; ids uuid[]; differs text;
begin
 perform public.require_workspace_owner(workspace);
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
   update public.tasks set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update public.consent_events set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.threads set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.recipients set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.runs set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.outbound_intents set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.automation_events set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   -- The kept lead's own values win and empty ones are filled in. Values that differ are written to its activity.
   select concat_ws('; ',case when other.stage<>l.stage then 'Stage: '||other.stage end,case when other.source<>l.source then 'Source: '||other.source end,
     (select string_agg(f.label||': '||case other.details->>f.id::text when 'true' then 'Yes' when 'false' then 'No' else other.details->>f.id::text end,'; ' order by f.position,f.id)
      from public.lead_fields f where f.tenant_id=workspace and other.details->>f.id::text<>'' and l.details->>f.id::text<>'' and other.details->f.id::text<>l.details->f.id::text))
   into differs from public.leads l where l.tenant_id=workspace and l.id=keep;
   update public.leads l set source=coalesce(l.source,other.source),details=other.details||(select coalesce(jsonb_object_agg(d.key,d.value),'{}') from jsonb_each(l.details) d where d.value not in ('null','""')),
     tags=(select coalesce(array_agg(t order by t),'{}') from (select distinct t from unnest(l.tags||other.tags) t limit 20) x)
   where l.tenant_id=workspace and l.id=keep;
   delete from public.leads where tenant_id=workspace and id=other.id;
   -- Stops an old request from bringing the merged record back.
   insert into crm_fake.erased_leads(tenant_id,lead_id,actor) values(workspace,other.id,auth.uid());
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,keep,auth.uid(),'details',left('Merged with duplicate: '||other.name||case when differs<>'' then E'\nIt also had: '||differs else '' end,2000));
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),keep,'duplicate lead merged');
 end loop;
 update public.leads set version=version+1 where tenant_id=workspace and id=keep;
 perform set_config('crm.merging','',true);
end $$;
-- As 027, and templates sent without a conversation.
create or replace function crm_fake.lead_file(workspace uuid,lead uuid) returns jsonb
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
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.body from crm_fake.outbound_intents o where o.tenant_id=workspace and o.lead_id=lead and o.thread_id is null) m),
  'conversation_notes',(select coalesce(jsonb_agg(jsonb_build_object('at',x.at,'text',x.body) order by x.at,x.id),'[]') from crm_fake.threads h join crm_fake.thread_notes x on x.tenant_id=h.tenant_id and x.thread_id=h.id
    where h.tenant_id=workspace and h.lead_id=lead and x.body is not null),
  'campaigns',(select coalesce(jsonb_agg(jsonb_build_object('campaign',c.name,'at',c.scheduled_at,'state',r.state,'phone',r.phone,'header',crm_fake.template_header(t),'text',r.body,'footer',t.footer) order by c.scheduled_at,r.id),'[]')
    from crm_fake.recipients r join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id
    join public.templates t on t.tenant_id=c.tenant_id and t.id=c.template_id where r.tenant_id=workspace and r.lead_id=lead));
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
