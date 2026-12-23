-- Automations that start on chosen days of the week, at an hour in the workspace's own time zone.
-- Each matching lead gets one event per automation and day, so a restart or a changed hour never repeats it.
alter table crm_fake.automation_events drop constraint automation_events_kind_check;
alter table crm_fake.automation_events add constraint automation_events_kind_check check(kind in ('inbound','stage','created','tag','due','schedule'));
-- Only for a scheduled event: the one automation it belongs to.
alter table crm_fake.automation_events add column workflow_id uuid;
alter table crm_fake.automation_events add constraint automation_events_schedule check((kind='schedule')=(workflow_id is not null));
alter table crm_fake.automation_events add foreign key(tenant_id,workflow_id) references public.workflows(tenant_id,id);
create index events_workflow on crm_fake.automation_events(tenant_id,workflow_id) where workflow_id is not null;
alter table public.workflows add column last_slot timestamptz;

create function crm_fake.schedule_events() returns integer language plpgsql set search_path='' as $$
declare f record; slot timestamptz; today date; n integer:=0; added integer;
begin
 for f in select w.tenant_id,w.id,w.created_by,w.enabled_at,w.last_slot,v.graph->'trigger' as t,x.time_zone as zone from public.workflows w
   join public.workflow_versions v on v.tenant_id=w.tenant_id and v.workflow_id=w.id and v.number=w.published join public.tenants x on x.id=w.tenant_id
   where w.enabled and x.closed_at is null and v.graph->'trigger'->>'type'='schedule' order by w.tenant_id,w.id for update of w skip locked loop
   today:=(clock_timestamp() at time zone f.zone)::date;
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
end $$;

-- As before, and a scheduled event reaches only its own automation.
CREATE OR REPLACE FUNCTION crm_fake.next_event()
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare e crm_fake.automation_events; h crm_fake.threads; current_run uuid; f record; new_run uuid; verdict text;
begin
 select * into e from crm_fake.automation_events where done_at is null order by at,id limit 1 for update skip locked;
 if not found then return null; end if;
 update crm_fake.automation_events set done_at=clock_timestamp() where tenant_id=e.tenant_id and id=e.id;
 perform 1 from crm_fake.numbers where tenant_id=e.tenant_id order by phone for update;
 if e.thread_id is not null then
   select * into h from crm_fake.threads where tenant_id=e.tenant_id and id=e.thread_id;
   select id into current_run from crm_fake.runs where tenant_id=e.tenant_id and thread_id=e.thread_id and state in ('ready','waiting','asking') limit 1;
 end if;
 if e.kind='inbound' then
   if current_run is not null then return crm_fake.advance_run(e.tenant_id,current_run,e.body); end if;
   if h.human_at>clock_timestamp()-interval '24 hours' then return 'human'; end if;
 end if;
 for f in select w.id,w.published,w.created_by,nullif(lower(btrim(v.graph->'trigger'->>'keyword')),'') as keyword from public.workflows w
   join public.workflow_versions v on v.tenant_id=w.tenant_id and v.workflow_id=w.id and v.number=w.published
   where w.tenant_id=e.tenant_id and w.enabled and v.graph->'trigger'->>'type'=e.kind and (e.workflow_id is null or w.id=e.workflow_id)
   and (e.kind<>'stage' or v.graph->'trigger'->>'stage'=(select p.id::text from public.pipeline_stages p join public.leads l on l.tenant_id=p.tenant_id and l.stage=p.name where l.tenant_id=e.tenant_id and l.id=e.lead_id))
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
end $function$;

-- As before, with the settings of the new start.
CREATE OR REPLACE FUNCTION crm_fake.valid_graph(w uuid, graph jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created','tag','due','schedule'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 if t->>'type'='tag' and not coalesce(length(btrim(t->>'tag')) between 1 and 30 and t->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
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

revoke all on all functions in schema crm_fake from public,anon,authenticated;
