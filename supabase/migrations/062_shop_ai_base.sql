-- Shared ground for the ad welcome (063), the shop (064, 065) and the assistant (066, 067). See docs/PLAN_SHOP_AI.md.
-- The small functions below are empty places. Each part replaces its own, so no part rewrites what another needs.
alter table crm_fake.automation_events drop constraint automation_events_kind_check;
alter table crm_fake.automation_events add constraint automation_events_kind_check check(kind in ('inbound','stage','created','tag','due','schedule','form','cart','order'));
-- Written by the assistant, not by a person or an automation.
alter table crm_fake.outbound_intents add column assistant boolean not null default false;

create function crm_fake.shop_on(w uuid) returns boolean language sql stable set search_path='' as $$select false$$;
create function crm_fake.orders_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$select '[]'::jsonb$$;
create function crm_fake.product_frame(w uuid,message uuid) returns jsonb language sql stable set search_path='' as $$select null::jsonb$$;
create function crm_fake.cart_events() returns integer language sql set search_path='' as $$select 0$$;
create function crm_fake.tidy_shop() returns integer language sql set search_path='' as $$select 0$$;
-- on: the assistant may suggest. answers: it may also write by itself.
create function crm_fake.assistant_on(w uuid) returns boolean language sql stable set search_path='' as $$select false$$;
create function crm_fake.assistant_answers(w uuid) returns boolean language sql stable set search_path='' as $$select false$$;
create function crm_fake.assistant_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$select '[]'::jsonb$$;
create function crm_fake.offer_assistant(w uuid,message uuid,chat uuid) returns void language sql set search_path='' as $$select null::void$$;
create function crm_fake.tidy_assistant() returns integer language sql set search_path='' as $$select 0$$;

-- The one way to start automations for something that happened to a lead. The same event counts once.
create function crm_fake.raise_event(w uuid,event uuid,happened text,lead uuid,detail text) returns void language plpgsql set search_path='' as $$
begin
 if not exists(select from public.workflows f where f.tenant_id=w and f.enabled) then return; end if;
 insert into crm_fake.automation_events(tenant_id,id,kind,lead_id,thread_id,body)
 values(w,event,happened,lead,(select h.id from crm_fake.threads h where h.tenant_id=w and h.lead_id=lead order by h.last_inbound desc limit 1),detail) on conflict do nothing;
end $$;

-- As before, with the new starts and a hook for the assistant.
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
   and (e.kind<>'form' or nullif(v.graph->'trigger'->>'form','') is null or v.graph->'trigger'->>'form'=e.body)
   and (e.kind<>'order' or nullif(v.graph->'trigger'->>'status','') is null or v.graph->'trigger'->>'status'=e.body)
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

CREATE OR REPLACE FUNCTION crm_fake.capture_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare wanted text; h crm_fake.threads; message crm_fake.inbound;
begin
 if tg_table_name='messages' then wanted:='inbound'; elsif new.kind='stage' and new.actor is null then return new; else wanted:=new.kind; end if;
 if not exists(select from public.workflows f where f.tenant_id=new.tenant_id and f.enabled) and not (wanted='inbound' and crm_fake.assistant_answers(new.tenant_id)) then return new; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION crm_fake.valid_graph(w uuid, graph jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created','tag','due','schedule','form','cart','order'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 if t->>'type'='tag' and not coalesce(length(btrim(t->>'tag')) between 1 and 30 and t->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
 if t->>'type'='form' and nullif(t->>'form','') is not null and not exists(select from crm_fake.ad_forms f where f.tenant_id=w and f.id::text=t->>'form') then return false; end if;
 if t->>'type'='order' and nullif(t->>'status','') is not null and t->>'status' not in ('new','confirmed','packed','shipped','delivered','cancelled','returned') then return false; end if;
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
   when 'assign' then if not coalesce(jsonb_typeof(s->'free')='boolean' and (s->>'agent'='least' or exists(select from public.memberships m where m.tenant_id=w and m.user_id::text=s->>'agent' and m.active and m.role='agent')),false) then return false; end if;
   when 'handoff' then null;
   else return false; end case;
 end loop;
 return true;
end $function$;

-- As before, with orders and the assistant.
CREATE OR REPLACE FUNCTION crm_fake.lead_file(workspace uuid, lead uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  'deals',(select coalesce(jsonb_agg(jsonb_build_object('title',d.title,'amount',d.amount,'currency','INR','state',d.state,'expected',d.expected,'created_at',d.created_at,'closed_at',d.closed_at) order by d.created_at,d.id),'[]') from public.deals d where d.tenant_id=workspace and d.lead_id=lead),
  'follow_ups',(select coalesce(jsonb_agg(jsonb_build_object('title',t.title,'due_at',t.due_at,'done_at',t.done_at) order by t.due_at,t.id),'[]') from public.tasks t where t.tenant_id=workspace and t.lead_id=lead),
  'messages',(select coalesce(jsonb_agg(jsonb_build_object('at',m.at,'direction',m.direction,'state',m.state,'delivery',m.progress,'text',m.body) order by m.at,m.direction),'[]') from (
    select i.occurred_at as at,'in' as direction,null as state,null as progress,i.body from crm_fake.threads h join crm_fake.inbound i on i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.progress,o.body from crm_fake.threads h join crm_fake.outbound_intents o on o.tenant_id=h.tenant_id and o.thread_id=h.id
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.progress,o.body from crm_fake.outbound_intents o where o.tenant_id=workspace and o.lead_id=lead and o.thread_id is null) m),
  'conversation_notes',(select coalesce(jsonb_agg(jsonb_build_object('at',x.at,'text',x.body) order by x.at,x.id),'[]') from crm_fake.threads h join crm_fake.thread_notes x on x.tenant_id=h.tenant_id and x.thread_id=h.id
    where h.tenant_id=workspace and h.lead_id=lead and x.body is not null),
  'files',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'at',f.created_at,'name',f.name,'type',f.type,'size',octet_length(f.bytes)) order by f.created_at,f.id),'[]') from crm_fake.threads h join crm_fake.chat_files f on f.tenant_id=h.tenant_id and f.thread_id=h.id
    where h.tenant_id=workspace and h.lead_id=lead),
  'campaigns',(select coalesce(jsonb_agg(jsonb_build_object('campaign',c.name,'at',c.scheduled_at,'state',r.state,'delivery',r.progress,'phone',r.phone,'header',crm_fake.template_header(t),'text',r.body,'footer',t.footer) order by c.scheduled_at,r.id),'[]')
    from crm_fake.recipients r join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id
    join public.templates t on t.tenant_id=c.tenant_id and t.id=c.template_id where r.tenant_id=workspace and r.lead_id=lead),
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead));
end $function$;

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
   select i.id,'in' as direction,i.body,least(i.occurred_at,i.received_at) as at,null::text as state,false as bot,false as assistant,null::text as progress
   from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
   where m.tenant_id=workspace and m.thread_id=thread
   union all
   select o.id,'out',o.body,o.created_at,o.state,o.run_id is not null or o.assistant,o.assistant,o.progress from crm_fake.outbound_intents o
   where o.tenant_id=workspace and o.thread_id=thread
 ), page as (
   select * from every_item e where before is null or (e.at,e.id)<(before,before_id) order by e.at desc,e.id desc limit 51
 ), shown as (select * from page order by at desc,id desc limit 50)
 select (select count(*) from page),coalesce(jsonb_agg(to_jsonb(s)||jsonb_build_object('product',case when s.direction='out' and s.body not in ('[removed]','[erased]') then crm_fake.product_frame(workspace,s.id) end,'frame',(select jsonb_build_object('header',crm_fake.template_header(t),'footer',t.footer,'buttons',t.buttons) from crm_fake.outbound_intents o
   join public.templates t on t.tenant_id=o.tenant_id and t.id=o.template_id where s.direction='out' and o.tenant_id=workspace and o.id=s.id and o.body not in ('[removed]','[erased]')
   and (o.template_digest is null or o.template_digest=crm_fake.template_digest(t))),'file',(select jsonb_build_object('type',f.type,'name',f.name,'size',octet_length(f.bytes))
   from crm_fake.chat_files f where f.tenant_id=workspace and f.thread_id=thread and f.id=s.id)) order by s.at,s.id),'[]') into n,items from shown s;
 -- Notes from this page's oldest message up to the previous page's oldest. The last page takes everything earlier.
 since:=case when n>50 then (items->0->>'at')::timestamptz end;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'body',x.body,'at',x.at,'author',case when x.author=auth.uid() then 'You' else coalesce(case when v.role='owner' then u.email::text else (select case p.role when 'agent' then 'Teammate' else initcap(p.role) end from public.memberships p where p.tenant_id=x.tenant_id and p.user_id=x.author) end,'Former teammate') end,
   'can_remove',x.author=auth.uid() or v.role in ('owner','manager')) order by x.at,x.id),'[]') into notes
 from crm_fake.thread_notes x join public.memberships v on v.tenant_id=x.tenant_id and v.user_id=auth.uid() and v.active left join auth.users u on u.id=x.author
 where x.tenant_id=workspace and x.thread_id=thread and x.body is not null and (since is null or x.at>=since) and (before is null or x.at<before);
 return jsonb_build_object('reply',reply,'items',items,'notes',notes,'more',n>50,'tools',jsonb_build_object('shop',crm_fake.shop_on(workspace),'assistant',crm_fake.assistant_on(workspace)),'can_settle',exists(select from public.memberships v
   where v.tenant_id=workspace and v.user_id=auth.uid() and v.active and v.role in ('owner','manager')));
end $function$;

revoke all on all functions in schema crm_fake from public,anon,authenticated;
