-- An entry in an own section can start an automation when it is added for a customer or reaches a step (ADR 014, part 9).
-- News about a step never leaves once the entry moved on, was given to another customer or was deleted.
create table crm_fake.record_events(
 tenant_id uuid not null, id uuid not null default gen_random_uuid(), record_id uuid not null, step uuid, at timestamptz not null default clock_timestamp(), primary key(tenant_id,id),
 foreign key(tenant_id,record_id) references crm_fake.custom_records(tenant_id,id) on delete cascade);
create index record_events_of on crm_fake.record_events(tenant_id,record_id);
alter table crm_fake.record_events enable row level security; revoke all on crm_fake.record_events from public,anon,authenticated;
create trigger open_only before insert or update on crm_fake.record_events for each row execute function public.refuse_closed();
alter table crm_fake.automation_events drop constraint automation_events_kind_check;
alter table crm_fake.automation_events add constraint automation_events_kind_check check(kind in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit','payment','own'));
create function crm_fake.record_happened(w uuid,record uuid,section uuid,lead uuid,step uuid) returns void language plpgsql set search_path='' as $$
declare e uuid:=gen_random_uuid();
begin
 if not exists(select from public.workflows f where f.tenant_id=w and f.enabled) then return; end if;
 insert into crm_fake.record_events(tenant_id,id,record_id,step) values(w,e,record,step);
 perform crm_fake.raise_event(w,e,'own',lead,section::text||':'||coalesce(step::text,''));
end $$;
create function crm_fake.record_over(w uuid,event uuid) returns boolean language sql stable set search_path='' as $$
 select coalesce((select r.step is distinct from v.step or not s.shown from crm_fake.record_events v join crm_fake.custom_records r on r.tenant_id=v.tenant_id and r.id=v.record_id
  join crm_fake.custom_sections s on s.tenant_id=r.tenant_id and s.id=r.section_id where v.tenant_id=w and v.id=event),false)
$$;
create function crm_fake.day_words(day date,lang text) returns text language sql immutable set search_path='' as $$
 select extract(day from day)||' '||(case when lang like 'hi%' then array['जनवरी','फ़रवरी','मार्च','अप्रैल','मई','जून','जुलाई','अगस्त','सितंबर','अक्टूबर','नवंबर','दिसंबर'] else array['January','February','March','April','May','June','July','August','September','October','November','December'] end)[extract(month from day)::integer]||' '||extract(year from day)
$$;
-- What a message can say: the title, the step, the section, or one field by its ID. An empty one means the message is not sent.
create function crm_fake.record_part(v crm_fake.record_events,part text,lang text) returns text language sql stable set search_path='' as $$
 select case part when 'entry' then r.title when 'section' then s.name when 'step' then (select x->>'name' from jsonb_array_elements(s.steps) x where (x->>'id')::uuid=v.step)
  else (select case f->>'kind' when 'money' then crm_fake.rupees((round((r.details->>part)::numeric*100))::bigint) when 'date' then crm_fake.day_words((r.details->>part)::date,lang)
    when 'checkbox' then case when lang like 'hi%' then case r.details->>part when 'true' then 'हाँ' when 'false' then 'नहीं' end else case r.details->>part when 'true' then 'Yes' when 'false' then 'No' end end else r.details->>part end
   from jsonb_array_elements(s.fields) f where f->>'id'=part) end
 from crm_fake.custom_records r join crm_fake.custom_sections s on s.tenant_id=r.tenant_id and s.id=r.section_id where r.tenant_id=v.tenant_id and r.id=v.record_id
$$;
create function crm_fake.stop_record(w uuid,record uuid) returns void language plpgsql set search_path='' as $$
begin
 if not exists(select from crm_fake.record_events x where x.tenant_id=w and x.record_id=record) then return; end if;
 perform 1 from crm_fake.numbers n where n.tenant_id=w order by n.phone for update;
 perform crm_fake.end_event_runs(w,v.id,'entry_changed') from (select x.id from crm_fake.record_events x where x.tenant_id=w and x.record_id=record order by x.at,x.id) v;
end $$;

-- Functions of 079, each with own sections added.
create or replace function crm_fake.valid_graph(w uuid, graph jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit','payment','own'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 if t->>'type'='tag' and not coalesce(length(btrim(t->>'tag')) between 1 and 30 and t->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
 if t->>'type'='form' and nullif(t->>'form','') is not null and not exists(select from crm_fake.ad_forms f where f.tenant_id=w and f.id::text=t->>'form') then return false; end if;
 if t->>'type'='order' and nullif(t->>'status','') is not null and t->>'status' not in ('new','confirmed','packed','shipped','delivered','cancelled','returned') then return false; end if;
 if t->>'type'='visit' and nullif(t->>'status','') is not null and t->>'status' not in ('booked','moved','soon','done','missed','cancelled') then return false; end if;
 if t->>'type'='payment' and nullif(t->>'status','') is not null and t->>'status' not in ('soon','today','overdue','received','refunded') then return false; end if;
 -- section: one the company built. status: the step an entry reaches, or empty for any.
 if t->>'type'='own' and not exists(select from crm_fake.custom_sections c where c.tenant_id=w and c.id::text=t->>'section' and (nullif(t->>'status','') is null or exists(select from jsonb_array_elements(c.steps) p where p->>'id'=t->>'status'))) then return false; end if;
 if t->>'type'='schedule' then
   if jsonb_typeof(t->'days') is distinct from 'array' or not coalesce(jsonb_typeof(t->'hour')='number' and t->>'hour' ~ '^([0-9]|1[0-9]|2[0-3])$',false) then return false; end if;
   if jsonb_array_length(t->'days') not between 1 and 7 or exists(select from jsonb_array_elements(t->'days') d where jsonb_typeof(d)<>'number' or d#>>'{}' !~ '^[1-7]$')
     or (select count(distinct d) from jsonb_array_elements(t->'days') d)<>jsonb_array_length(t->'days') then return false; end if;
   if t->>'stage' is not null and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
   if t->>'tag' is not null and (length(t->>'tag')>30 or t->>'tag' ~ '[[:cntrl:]]') then return false; end if;
 end if;
 for s in select value from jsonb_array_elements(graph->'steps') loop
   n:=n+1;
   if jsonb_typeof(s)<>'object' or not coalesce(s->>'id' ~ '^[a-z0-9]{1,20}$',false) or s->>'id' in ('next','end') or s->>'id'=any(ids) then return false; end if;
   ids:=ids||(s->>'id');
   -- Where a step goes next, and where it sits on the drag-and-drop page. Both are optional.
   if s ? 'go' and (jsonb_typeof(s->'go')<>'string' or crm_fake.jump(graph,n,s->>'go')=0) then return false; end if;
   if (s ? 'x' or s ? 'y') and not coalesce(jsonb_typeof(s->'x')='number' and jsonb_typeof(s->'y')='number'
     and (s->>'x')::numeric between 0 and 20000 and (s->>'y')::numeric between 0 and 20000,false) then return false; end if;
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
       when 'field' then length(s->>'value')<=200 and exists(select from public.lead_fields f where f.tenant_id=w and f.id::text=s->>'field' and not f.archived)
       when 'tag' then length(btrim(s->>'value')) between 1 and 30
       when 'hours' then s->>'value' ~ '^([01]?[0-9]|2[0-3])-([01]?[0-9]|2[0-4])$' end,false) then return false; end if;
   when 'wait' then if not coalesce(s->>'minutes' ~ '^[0-9]{1,5}$' and (s->>'minutes')::integer between 1 and 43200,false) then return false; end if;
   when 'tag' then if not coalesce(length(btrim(s->>'tag')) between 1 and 30 and s->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
   when 'stage' then if not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=s->>'stage') then return false; end if;
   when 'task' then if not coalesce(length(btrim(s->>'title')) between 1 and 200 and s->>'title' !~ '[[:cntrl:]]' and s->>'days' ~ '^[0-9]{1,2}$' and (s->>'days')::integer<=30,false) then return false; end if;
   when 'template' then if not crm_fake.valid_template_step(w,s) then return false; end if;
     -- A field used in the message must be in that section.
     if t->>'type'='own' and exists(select from jsonb_each(s->'mapping') m where m.value->>'from'='order' and m.value->>'part' not in ('entry','step','section') and not exists(select from crm_fake.custom_sections c cross join jsonb_array_elements(c.fields) f where c.tenant_id=w and c.id::text=t->>'section' and f->>'id'=m.value->>'part')) then return false; end if;
   when 'assign' then if not coalesce(jsonb_typeof(s->'free')='boolean' and (s->>'agent'='least' or exists(select from public.memberships m where m.tenant_id=w and m.user_id::text=s->>'agent' and m.active and m.role='agent')),false) then return false; end if;
   when 'handoff' then null;
   else return false; end case;
 end loop;
 return true;
end $function$;
create or replace function crm_fake.next_event()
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
   and (e.kind<>'form' or nullif(v.graph->'trigger'->>'form','') is null or v.graph->'trigger'->>'form'=e.body)
   and (e.kind not in ('order','visit','payment') or nullif(v.graph->'trigger'->>'status','') is null or v.graph->'trigger'->>'status'=e.body)
   and (e.kind<>'own' or v.graph->'trigger'->>'section'=split_part(e.body,':',1) and (nullif(v.graph->'trigger'->>'status','') is null or v.graph->'trigger'->>'status'=split_part(e.body,':',2))
     -- News of a private section only goes to automations of people who may see it.
     and exists(select from crm_fake.custom_sections c join public.memberships m on m.tenant_id=c.tenant_id and m.user_id=w.created_by and m.active where c.tenant_id=e.tenant_id and c.id::text=split_part(e.body,':',1) and (not c.private or m.role in ('owner','manager'))))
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
 -- No automation took the message, so the assistant may.
 if e.kind='inbound' then perform crm_fake.offer_assistant(e.tenant_id,e.id,e.thread_id); end if;
 return 'ignored';
end $function$;
create or replace function crm_fake.order_part(w uuid,event uuid,part text,lang text) returns text language sql stable set search_path='' as $$
 select coalesce((select case part when 'number' then o.number::text when 'items' then crm_fake.line_text(w,o.id) when 'total' then crm_fake.rupees(o.total) when 'state' then crm_fake.state_words(e.detail,lang) when 'tracking' then o.tracking end
   from public.order_events e join public.orders o on o.tenant_id=e.tenant_id and o.id=e.order_id where e.tenant_id=w and e.id=event),
  (select case part when 'items' then crm_fake.cart_text(c.items) when 'total' then crm_fake.rupees(c.total) when 'link' then c.link end from crm_fake.carts c where c.tenant_id=w and c.id=event),
  (select crm_fake.visit_part(v,part,lang) from crm_fake.visit_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.payment_part(v,part,lang) from crm_fake.payment_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.record_part(v,part,lang) from crm_fake.record_events v where v.tenant_id=w and v.id=event))
$$;
create or replace function crm_fake.require_order_start(graph jsonb) returns void language plpgsql immutable set search_path='' as $$
begin
 if exists(select from jsonb_array_elements(graph->'steps') s cross join jsonb_each(case when s->>'type'='template' then s->'mapping' else '{}' end) m where m.value->>'from'='order'
   and not case graph->'trigger'->>'type' when 'order' then m.value->>'part' in ('number','items','total','state','tracking') when 'cart' then m.value->>'part' in ('items','total','link') when 'visit' then m.value->>'part' in ('day','time','place','address','map') when 'payment' then m.value->>'part' in ('payment','amount','left','date','upi') when 'own' then m.value->>'part' in ('entry','step','section') or m.value->>'part' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' else false end) then raise invalid_parameter_value; end if;
end $$;
create or replace function crm_fake.valid_template_step(w uuid, s jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare t public.templates; rule jsonb;
begin
 select * into t from public.templates p where p.tenant_id=w and p.id::text=s->>'template' and p.state='approved';
 if not found or jsonb_typeof(s->'mapping') is distinct from 'object' or length((s->'mapping')::text)>8000
   or exists(select from unnest(crm_fake.template_variables(t)) n where not s->'mapping'?n) then return false; end if;
 for rule in select value from jsonb_each(s->'mapping') loop
   if jsonb_typeof(rule)<>'object' or not coalesce(case rule->>'from' when 'name' then true
     when 'text' then jsonb_typeof(rule->'text')='string' and length(btrim(rule->>'text')) between 1 and 200
     when 'order' then coalesce(rule->>'part','') in ('number','items','total','state','tracking','link','day','time','place','address','map','payment','amount','left','date','upi','entry','step','section') or coalesce(rule->>'part','') ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
     when 'field' then exists(select from public.lead_fields f where f.tenant_id=w and f.id::text=rule->>'field') end,false) then return false; end if;
 end loop;
 return true;
end $function$;
create or replace function crm_fake.template_refusal(why text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select 'Template not sent: '||case why when 'turned_off' then 'the automation was turned off' when 'no_lead' then 'this conversation is not linked to a lead'
  when 'opted_out' then 'the customer opted out' when 'no_phone' then 'the lead has no phone number' when 'phone_changed' then 'the phone number changed'
  when 'no_consent' then 'no marketing permission is recorded' when 'access_changed' then 'the author lost access to this lead'
  when 'template_unavailable' then 'the template is no longer approved' when 'template_changed' then 'the template changed after publishing. Publish again to use it'
  when 'human_replied' then 'a person replied' when 'number_off' then 'no WhatsApp number is turned on' when 'chat_busy' then 'another automation is active in this chat'
  when 'missing_data' then 'the lead has no value for part of the message' when 'same_phone' then 'this automation already sent it to this phone number today' when 'too_long' then 'the message is too long with this lead''s details'
  when 'bought' then 'the customer already bought' when 'cart_emptied' then 'the cart was emptied' when 'order_cancelled' then 'the order was cancelled' when 'order_returned' then 'the order was returned'
  when 'visit_changed' then 'the visit was changed, cancelled or is over'
  when 'payment_changed' then 'the payment was made, changed or cancelled'
  when 'entry_changed' then 'the entry was moved or changed'
  when 'paused' then 'sending is paused for this workspace' when 'closed' then 'this workspace is closed'
  else 'daily limit reached' end
$function$;
create or replace function crm_fake.queue_template(w uuid, x crm_fake.runs, s jsonb, lead leads)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare t public.templates; chat uuid; why text; msg text; e uuid:=public.stable_id(x.id::text||':'||x.step||':'||x.misses);
begin
 -- The run may be older than the conversation, so look for one now.
 select h.id into chat from crm_fake.threads h join crm_fake.numbers n on n.tenant_id=h.tenant_id and n.phone=h.phone and n.enabled
 where h.tenant_id=w and h.lead_id=lead.id order by coalesce(h.id=x.thread_id,false) desc,h.last_inbound desc,h.id limit 1;
 why:=crm_fake.template_block(w,x.id,lead.id,(s->>'template')::uuid,chat,lead.phone,x.started_at);
 if why is null and chat is distinct from x.thread_id and exists(select from crm_fake.runs r where r.tenant_id=w and r.thread_id=chat and r.id<>x.id
   and r.state in ('ready','waiting','asking')) then why:='chat_busy'; end if;
 if why is null then select case c.state when 'ordered' then 'bought' when 'emptied' then 'cart_emptied' end into why from crm_fake.carts c where c.tenant_id=w and c.id=x.event_id; end if;
 -- Cancelled or returned since: earlier news about this order is no longer true.
 if why is null then select 'order_'||o.state into why from public.order_events v join public.orders o on o.tenant_id=v.tenant_id and o.id=v.order_id where v.tenant_id=w and v.id=x.event_id and o.state in ('cancelled','returned') and v.detail<>o.state; end if;
 -- A visit that was moved, cancelled or has started: the day and time in this message are no longer news.
 if why is null then select 'visit_changed' into why from crm_fake.visit_events v join crm_fake.visits a on a.tenant_id=v.tenant_id and a.id=v.visit_id where v.tenant_id=w and v.id=x.event_id
   and (v.kind in ('booked','moved','soon') and (a.state<>'planned' or a.starts<>v.starts or a.starts<=clock_timestamp()) or v.kind in ('done','missed','cancelled') and a.state<>v.kind); end if;
 if why is null and crm_fake.payment_over(w,x.event_id) then why:='payment_changed'; end if;
 if why is null and crm_fake.record_over(w,x.event_id) then why:='entry_changed'; end if;
 if why is not null then return why; end if;
 select * into t from public.templates where tenant_id=w and id=(s->>'template')::uuid;
 msg:=crm_fake.template_message(t,crm_fake.fill_order(w,x.event_id,s->'mapping',t.language),lead);
 if msg is null then return 'missing_data'; elsif length(msg)>1024 then return 'too_long'; end if;
 perform pg_advisory_xact_lock(7021,hashtext('outbound'));
 -- Two leads can share a number, and merging leads joins their runs. One person gets this template once a day.
 -- Order updates are different news each time, and one change of an order starts an automation once.
 if not exists(select from public.order_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.visit_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.payment_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.record_events v where v.tenant_id=w and v.id=x.event_id) and exists(select from crm_fake.outbound_intents o join crm_fake.runs r on r.tenant_id=o.tenant_id and r.id=o.run_id
   where o.tenant_id=w and o.phone=lead.phone and o.template_id=t.id and o.state<>'cancelled' and r.id<>x.id and r.workflow_id=x.workflow_id
   and o.created_at>clock_timestamp()-interval '24 hours') then return 'same_phone'; end if;
 -- As campaigns, leave a fifth of the daily limit so people can still reply.
 if crm_fake.campaign_units(w)<1 or crm_fake.reserve(w,'outbound',e,1)<>'reserved' then return 'limit'; end if;
 insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body,run_id,template_id,lead_id,phone) values(w,e,chat,msg,x.id,t.id,lead.id,lead.phone);
 -- The run now belongs to that conversation, so a person's reply there stops it.
 update crm_fake.runs set thread_id=coalesce(chat,thread_id) where tenant_id=w and id=x.id;
 return 'queued';
end $function$;
create or replace function crm_fake.end_event_runs(w uuid,event uuid,why text) returns void language plpgsql set search_path='' as $$
declare r record; item record;
begin
 -- Runs, messages and people first, because giving units back locks the shared limit, which is always last (075).
 perform 1 from crm_fake.runs x where x.tenant_id=w and x.event_id=event order by x.id for update;
 perform 1 from public.leads l where l.tenant_id=w and l.id in (select x.lead_id from crm_fake.runs x where x.tenant_id=w and x.event_id=event) order by l.id for update;
 update crm_fake.automation_events e set done_at=clock_timestamp() where e.tenant_id=w and e.id=event and e.done_at is null;
 for r in select x.id from crm_fake.runs x where x.tenant_id=w and x.event_id=event and x.state in ('ready','waiting','asking') order by x.id for update loop
   perform crm_fake.end_run(w,r.id,'stopped',why);
   insert into crm_fake.run_log(tenant_id,run_id,detail) values(w,r.id,case why when 'bought' then 'The customer already bought' when 'cart_emptied' then 'The cart was emptied' when 'order_cancelled' then 'The order was cancelled' when 'visit_changed' then 'The visit was changed' when 'payment_changed' then 'The payment was made or changed' when 'entry_changed' then 'The entry was moved or changed' else 'The order was returned' end);
 end loop;
 -- A message locked by the sender is already leaving.
 for item in select o.id,o.run_id from crm_fake.outbound_intents o join crm_fake.runs x on x.tenant_id=o.tenant_id and x.id=o.run_id where o.tenant_id=w and x.event_id=event and o.state='queued' order by o.id for update of o skip locked loop
   if crm_fake.resolve_capacity(w,'outbound',item.id,'released')<>'released' then raise exception 'reservation_mismatch'; end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=w and id=item.id;
   insert into crm_fake.run_log(tenant_id,run_id,detail) values(w,item.run_id,case why when 'bought' then 'Message not sent: the customer already bought' when 'cart_emptied' then 'Message not sent: the cart was emptied'
     when 'order_cancelled' then 'Message not sent: the order was cancelled' when 'visit_changed' then 'Message not sent: the visit was changed' when 'payment_changed' then 'Message not sent: the payment was made or changed' when 'entry_changed' then 'Message not sent: the entry was moved or changed' else 'Message not sent: the order was returned' end);
 end loop;
end $$;
-- Functions of 082, now telling automations.
create or replace function public.save_record(workspace uuid,section uuid,record uuid,expected integer,lead uuid,title text,step uuid,details jsonb) returns void language plpgsql security definer set search_path='' as $$
declare s crm_fake.custom_sections; r crm_fake.custom_records; clean text:=btrim(title); target uuid:=step; was uuid; person uuid; old uuid;
begin
 perform crm_fake.own_section(workspace,section);
 select * into r from crm_fake.custom_records x where x.tenant_id=workspace and x.id=record; was:=r.lead_id; old:=r.step;
 -- Moved on, or given to somebody else: earlier news about it stops first. Phone line, then runs and messages, then the leads (075).
 if r.id is not null and expected is not null and (old is distinct from step or was is distinct from lead) then perform crm_fake.stop_record(workspace,record); end if;
 -- Always in the same order, so two people exchanging leads do not wait for each other.
 for person in select distinct x from unnest(array[lead,was]) x where x is not null order by x loop perform public.require_lead_editor(workspace,person); end loop;
 select * into s from crm_fake.custom_sections x where x.tenant_id=workspace and x.id=section for share;
 perform crm_fake.own_section(workspace,section);
 select * into r from crm_fake.custom_records x where x.tenant_id=workspace and x.id=record for update;
 if r.lead_id is distinct from was or r.step is distinct from old then raise exception 'refresh_required'; end if;
 if record is null or clean is null or clean='' or not crm_fake.plain(clean,100) or not crm_fake.own_values_ok(s.fields,details) then raise invalid_parameter_value; end if;
 if target is null then target:=(s.steps->0->>'id')::uuid; elsif not exists(select from jsonb_array_elements(s.steps) x where (x->>'id')::uuid=target) then raise exception 'refresh_required'; end if;
 if expected is null then
   if r.id is not null then
     if r.version=0 and r.created_by=auth.uid() and r.section_id=section and r.title=clean and r.details=save_record.details and r.lead_id is not distinct from lead then return; end if;
     raise exception 'refresh_required';
   end if;
   if not s.shown then raise exception 'section_hidden' using errcode='SC001'; end if;
   if (select count(*) from crm_fake.custom_records x where x.tenant_id=workspace and x.section_id=section)>=5000 then raise exception 'too_many' using errcode='54000'; end if;
   insert into crm_fake.custom_records(tenant_id,id,section_id,lead_id,title,step,details,created_by) values(workspace,record,section,lead,clean,target,details,auth.uid());
 else
   if r.id is null or r.section_id<>section or r.version<>expected then raise exception 'refresh_required'; end if;
   -- Values of removed fields stay.
   update crm_fake.custom_records x set lead_id=save_record.lead,title=clean,step=target,version=x.version+1,changed_at=clock_timestamp(),
     details=save_record.details||coalesce((select jsonb_object_agg(d.key,d.value) from jsonb_each(r.details) d where not exists(select from jsonb_array_elements(s.fields) f where f->>'id'=d.key)),'{}') where x.tenant_id=workspace and x.id=record;
 end if;
 if lead is not null and s.shown and (r.id is null or r.step is distinct from target or r.lead_id is distinct from lead) then perform crm_fake.record_happened(workspace,record,section,lead,target); end if;
 -- A private section leaves no trace on the lead, where the whole team reads.
 if lead is not null and not s.private and (r.id is null or r.step is distinct from target or r.lead_id is distinct from lead) then
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details',s.name||': '||clean||coalesce(' → '||(select x->>'name' from jsonb_array_elements(s.steps) x where (x->>'id')::uuid=target),''));
 end if;
end $$;
create or replace function public.delete_record(workspace uuid,record uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare r crm_fake.custom_records;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.own_boss(workspace) then raise insufficient_privilege; end if;
 select * into r from crm_fake.custom_records x where x.tenant_id=workspace and x.id=record;
 if r.id is null then raise exception 'refresh_required'; end if;
 perform crm_fake.stop_record(workspace,record);
 if r.lead_id is not null then perform public.require_lead_editor(workspace,r.lead_id); end if;
 delete from crm_fake.custom_records x where x.tenant_id=workspace and x.id=record and x.version=expected and x.lead_id is not distinct from r.lead_id;
 if not found then raise exception 'refresh_required'; end if;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
