-- Phone calls in the shared calendar, beside visits (ADR 014, education). One person is still never in two places: a call takes its time like a visit.
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,'visits',true,1 from public.tenants t where t.closed_at is null and t.category='education' on conflict do nothing;
alter table crm_fake.visits add column kind text not null default 'visit' check(kind in ('visit','call')), add constraint visits_call_place check(kind='visit' or item_id is null);
-- Where visits usually are, for example the campus, so nobody types it each time.
alter table crm_fake.visit_settings add column usual_place text check(length(usual_place) between 1 and 80 and usual_place=btrim(usual_place) and usual_place !~ '[[:cntrl:]]');
create or replace function crm_fake.visit_rules(w uuid) returns crm_fake.visit_settings language sql stable set search_path='' as $$
 select coalesce((select s from crm_fake.visit_settings s where s.tenant_id=w),row(w,array[1,2,3,4,5,6,7],600,1080,60,24,null)::crm_fake.visit_settings)
$$;
create or replace function crm_fake.visit_row(a crm_fake.visits) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'version',a.version,'lead_id',a.lead_id,'lead_name',l.name,'project',a.item_id,'place',coalesce(p.name,a.place),'map',p.details->>'map','host',a.host,'mine',a.host=auth.uid(),
  -- As everywhere, agents see what a colleague does and not the address.
  'host_name',case when exists(select from public.memberships v where v.tenant_id=a.tenant_id and v.user_id=auth.uid() and v.active and v.role in ('owner','manager')) or a.host=auth.uid() then u.email else coalesce(m.role,'former member') end,
  'host_active',coalesce(m.active,false),'starts',a.starts,'ends',a.ends,'note',a.note,'state',a.state,'kind',a.kind,'phone',case when a.kind='call' and crm_fake.shop_member(a.tenant_id) then l.phone end)
 from public.leads l left join crm_fake.items p on p.tenant_id=a.tenant_id and p.id=a.item_id left join auth.users u on u.id=a.host left join public.memberships m on m.tenant_id=a.tenant_id and m.user_id=a.host
 where l.tenant_id=a.tenant_id and l.id=a.lead_id
$$;
create or replace function crm_fake.visits_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('kind',a.kind,'place',a.place,'starts',a.starts,'ends',a.ends,'state',a.state,'note',a.note) order by a.starts,a.id),'[]') from crm_fake.visits a where a.tenant_id=w and a.lead_id=lead
$$;
create or replace function crm_fake.visit_part(v crm_fake.visit_events,part text,lang text) returns text language sql stable set search_path='' as $$
 select case part
  when 'day' then case when lang like 'hi%' then (array['सोमवार','मंगलवार','बुधवार','गुरुवार','शुक्रवार','शनिवार','रविवार'])[extract(isodow from t.at)::integer]||', '||extract(day from t.at)||' '||(array['जनवरी','फ़रवरी','मार्च','अप्रैल','मई','जून','जुलाई','अगस्त','सितंबर','अक्टूबर','नवंबर','दिसंबर'])[extract(month from t.at)::integer]
   else (array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'])[extract(isodow from t.at)::integer]||', '||extract(day from t.at)||' '||(array['January','February','March','April','May','June','July','August','September','October','November','December'])[extract(month from t.at)::integer] end
  when 'time' then to_char(t.at,'FMHH12:MI')||case when extract(hour from t.at)<12 then ' am' else ' pm' end
  when 'place' then case when a.kind='call' and lang like 'hi%' then 'फ़ोन कॉल' else coalesce(p.name,a.place) end when 'address' then coalesce(p.details->>'address',p.details->>'area') when 'map' then p.details->>'map' end
 from crm_fake.visits a join lateral (select v.starts at time zone z.time_zone as at from public.tenants z where z.id=a.tenant_id) t on true left join crm_fake.items p on p.tenant_id=a.tenant_id and p.id=a.item_id
 where a.tenant_id=v.tenant_id and a.id=v.visit_id
$$;
create or replace function public.visit_setup(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('days',s.days,'opens',s.opens,'closes',s.closes,'minutes',s.minutes,'remind_hours',s.remind_hours,'time_zone',t.time_zone,'usual_place',s.usual_place) from public.tenants t cross join lateral crm_fake.visit_rules(t.id) s where t.id=workspace);
end $$;
create function public.save_calendar(workspace uuid,days integer[],opens integer,closes integer,minutes integer,remind_hours integer,usual_place text) returns void language plpgsql security definer set search_path='' as $$
declare spot text:=nullif(btrim(usual_place),'');
begin
 -- Checks who may do this, and the hours.
 perform public.save_visit_setup(workspace,days,opens,closes,minutes,remind_hours);
 if not crm_fake.plain(spot,80) then raise invalid_parameter_value; end if;
 update crm_fake.visit_settings s set usual_place=spot where s.tenant_id=workspace;
end $$;
-- Every time somebody is free, with the person who has the least planned that day.
create function public.free_times(workspace uuid,lead uuid,day date,moving uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare hosts jsonb:=public.visit_hosts(workspace,lead); zone text;
begin
 select t.time_zone into zone from public.tenants t where t.id=workspace;
 return (select coalesce(jsonb_agg(jsonb_build_object('at',x.at,'host',x.host) order by x.at),'[]') from (
  select distinct on (s.at) s.at,h.host from (select (e->>'id')::uuid as host,n from jsonb_array_elements(hosts) with ordinality p(e,n)) h
   cross join lateral (select count(*) as busy from crm_fake.visits a where a.tenant_id=workspace and a.host=h.host and a.state='planned' and a.id is distinct from moving and (a.starts at time zone zone)::date=day) b
   cross join lateral unnest(public.visit_slots(workspace,lead,h.host,day,moving)) s(at) order by s.at,b.busy,h.n) x);
end $$;
create function public.book_meeting(workspace uuid,visit uuid,lead uuid,meeting text,project uuid,place text,host uuid,starts timestamptz,minutes integer,note text) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits; spot text:=nullif(btrim(place),''); words text:=btrim(coalesce(note,''),E' \t\r\n');
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 perform public.require_lead_editor(workspace,lead);
 select * into a from crm_fake.visits x where x.tenant_id=workspace and x.id=visit;
 -- Sent again after a lost answer.
 if found then
   if a.lead_id=lead and a.created_by=auth.uid() and a.version=0 and a.host=book_meeting.host and a.starts=book_meeting.starts and a.item_id is not distinct from project and a.kind=meeting then return; end if;
   raise exception 'refresh_required';
 end if;
 if meeting is null or meeting not in ('visit','call') or meeting='call' and project is not null then raise invalid_parameter_value; end if;
 if meeting='call' then spot:='Phone call'; end if;
 if visit is null or not crm_fake.visit_time_ok(starts,minutes) or length(words)>500 or not crm_fake.plain(spot,80) then raise invalid_parameter_value; end if;
 if not crm_fake.may_host(workspace,lead,host) then raise exception 'refresh_required'; end if;
 if project is not null then
   select i.name into spot from crm_fake.items i where i.tenant_id=workspace and i.id=project and i.kind='project' for share;
   if not found then raise exception 'refresh_required'; end if;
 end if;
 if spot is null then raise invalid_parameter_value; end if;
 insert into crm_fake.visits(tenant_id,kind,id,lead_id,item_id,place,host,starts,ends,note,created_by) values(workspace,meeting,visit,lead,project,spot,host,starts,starts+make_interval(mins=>minutes),words,auth.uid()) returning * into a;
 perform crm_fake.take_times(a); perform crm_fake.visit_happened(a,'booked');
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details',case meeting when 'call' then 'Call booked' else 'Visit booked: '||spot end);
end $$;
-- Apps from before calls book visits.
create or replace function public.book_visit(workspace uuid,visit uuid,lead uuid,project uuid,place text,host uuid,starts timestamptz,minutes integer,note text) returns void language sql security definer set search_path='' as $$
 select public.book_meeting(workspace,visit,lead,'visit',project,place,host,starts,minutes,note)
$$;
create or replace function public.move_visit(workspace uuid,visit uuid,expected integer,host uuid,starts timestamptz,minutes integer) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits:=crm_fake.own_visit(workspace,visit,expected);
begin
 if a.state<>'planned' or not crm_fake.visit_time_ok(starts,minutes) then raise invalid_parameter_value; end if;
 if not crm_fake.may_host(workspace,a.lead_id,host) then raise exception 'refresh_required'; end if;
 delete from crm_fake.visit_times t where t.tenant_id=workspace and t.visit_id=visit;
 update crm_fake.visits x set host=move_visit.host,starts=move_visit.starts,ends=move_visit.starts+make_interval(mins=>minutes),set_at=clock_timestamp(),version=x.version+1 where x.tenant_id=workspace and x.id=visit returning * into a;
 perform crm_fake.take_times(a); perform crm_fake.visit_happened(a,'moved');
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,a.lead_id,auth.uid(),'details',case a.kind when 'call' then 'Call moved' else 'Visit moved: '||a.place end);
end $$;
create or replace function public.end_visit(workspace uuid,visit uuid,expected integer,next_state text) returns void language plpgsql security definer set search_path='' as $$
declare b public.deals; a crm_fake.visits:=crm_fake.own_visit(workspace,visit,expected);
begin
 if next_state is null or not (next_state='cancelled' and a.state='planned' or next_state in ('done','missed') and a.state in ('planned','done','missed') and a.state<>next_state and a.starts<=clock_timestamp()) then raise invalid_parameter_value; end if;
 delete from crm_fake.visit_times t where t.tenant_id=workspace and t.visit_id=visit;
 update crm_fake.visits x set state=next_state,version=x.version+1 where x.tenant_id=workspace and x.id=visit returning * into a;
 perform crm_fake.visit_happened(a,next_state);
 -- The enquiry for a flat in this project moves on by itself (K-051). Moving the visit back does not move it back.
 if next_state='done' and a.item_id is not null then
   for b in update public.deals x set step='visited',version=x.version+1 where x.tenant_id=workspace and x.lead_id=a.lead_id and x.kind='booking' and x.state='open' and x.step='enquiry' and crm_fake.project_of(workspace,x.item_id)=a.item_id returning x.* loop
     insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,a.lead_id,auth.uid(),'deal','Booking visited: '||b.title);
   end loop;
 end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,a.lead_id,auth.uid(),'details',case when a.kind='call' then case next_state when 'done' then 'Call done' when 'missed' then 'Nobody answered the call' else 'Call cancelled' end else case next_state when 'done' then 'Visit done: ' when 'missed' then 'Visit missed: ' else 'Visit cancelled: ' end||a.place end);
end $$;
create or replace function public.send_visit(workspace uuid,thread uuid,request uuid,visit uuid) returns text language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits; body text; sent text; e crm_fake.visit_events;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or visit is null then raise invalid_parameter_value; end if;
 select x.* into a from crm_fake.visits x join crm_fake.threads h on h.tenant_id=workspace and h.id=thread and h.lead_id=x.lead_id where x.tenant_id=workspace and x.id=visit;
 if a.id is null then raise exception 'refresh_required'; end if;
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when strpos(sent,case a.kind when 'call' then 'We will call you: ' else 'Your visit: '||a.place end)=1 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if a.state<>'planned' or a.starts<=clock_timestamp() then raise exception 'refresh_required'; end if;
 e.tenant_id:=workspace; e.visit_id:=visit; e.starts:=a.starts;
 body:=case when a.kind='call' then 'We will call you: '||crm_fake.visit_part(e,'day','en')||', '||crm_fake.visit_part(e,'time','en')||'. Reply here if you need another time.' else concat_ws(E'\n','Your visit: '||a.place,crm_fake.visit_part(e,'day','en')||', '||crm_fake.visit_part(e,'time','en'),crm_fake.visit_part(e,'address','en'),crm_fake.visit_part(e,'map','en')) end;
 return public.demo_reply(workspace,thread,request,body);
end $$;
-- A call is not a visit, so it is not in the visit report.
create or replace function public.visit_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since timestamptz; boss boolean;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 select ((clock_timestamp() at time zone t.time_zone)::date-(days-1))::timestamp at time zone t.time_zone into since from public.tenants t where t.id=workspace;
 -- As in the lead report: numbers for each teammate are for owners and managers.
 boss:=exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.role in ('owner','manager'));
 return (with mine as materialized(select v.lead_id,v.state,v.starts,v.item_id,coalesce(p.name,v.place) as place,coalesce(nullif(l.source,''),'Not set') as source,coalesce(u.email::text,'Former teammate') as host
   from crm_fake.visits v join public.leads l on l.tenant_id=v.tenant_id and l.id=v.lead_id and public.visible_lead(workspace,l.assigned) left join crm_fake.items p on p.tenant_id=v.tenant_id and p.id=v.item_id
   left join public.memberships m on m.tenant_id=v.tenant_id and m.user_id=v.host and m.active left join auth.users u on u.id=m.user_id
   where v.tenant_id=workspace and v.starts>=since and v.starts<=clock_timestamp() and v.state in ('done','missed') and v.kind='visit'),
  -- The first time each flat was booked for this person, if it still is theirs.
  bought as materialized(select c.lead_id,crm_fake.project_of(workspace,c.item_id) as project,min(c.created_at) as at from crm_fake.item_claims c
   where c.tenant_id=workspace and c.state in ('booked','sold') and c.lead_id in (select x.lead_id from mine x) group by c.lead_id,c.item_id having bool_or(c.ended_at is null)),
  came as materialized(select x.*,exists(select from bought b where b.lead_id=x.lead_id and b.at>=x.starts and (x.item_id is null or b.project=x.item_id)) as booked from mine x where x.state='done'),
  sums as (select k.kind,k.name,count(distinct c.lead_id) as came,count(distinct c.lead_id) filter(where c.booked) as booked from came c cross join lateral (values('places',c.place),('hosts',case when boss then c.host end),('sources',c.source)) k(kind,name) where k.name is not null group by k.kind,k.name),
  ranked as (select s.*,row_number() over(partition by s.kind order by s.came desc,s.name) as n from sums s)
  select jsonb_build_object('came',(select count(distinct c.lead_id) from came c),'booked',(select count(distinct c.lead_id) from came c where c.booked),'missed',(select count(*) from mine x where x.state='missed'))
   ||(select jsonb_object_agg(g.kind,(select coalesce(jsonb_agg(jsonb_build_object('name',r.name,'came',r.came,'booked',r.booked) order by r.n),'[]') from ranked r where r.kind=g.kind and r.n<=20)) from (values('places'),('hosts'),('sources')) g(kind)));
end $$;
-- Functions of 087, with calls.
create or replace function crm_fake.valid_graph(w uuid, graph jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit','payment','own','application'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 if t->>'type'='tag' and not coalesce(length(btrim(t->>'tag')) between 1 and 30 and t->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
 if t->>'type'='form' and nullif(t->>'form','') is not null and not exists(select from crm_fake.ad_forms f where f.tenant_id=w and f.id::text=t->>'form') then return false; end if;
 if t->>'type'='order' and nullif(t->>'status','') is not null and t->>'status' not in ('new','confirmed','packed','shipped','delivered','cancelled','returned') then return false; end if;
 if t->>'type'='visit' and nullif(t->>'status','') is not null and t->>'status' not in ('booked','moved','soon','done','missed','cancelled') then return false; end if;
 if t->>'type'='payment' and nullif(t->>'status','') is not null and t->>'status' not in ('soon','today','overdue','received','refunded') then return false; end if;
 -- meeting: calls have their own automations. Without it, visits only, as before.
 if t->>'type'='visit' and nullif(t->>'meeting','') is not null and t->>'meeting' not in ('visit','call') then return false; end if;
 -- Always one moment: a paper reminder and news about a step never share a message.
 if t->>'type'='application' and not coalesce(t->>'status' in ('papers','applied','documents','offered','enrolled','refused','withdrawn'),false) then return false; end if;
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
   and (e.kind not in ('order','visit','payment','application') or nullif(v.graph->'trigger'->>'status','') is null or v.graph->'trigger'->>'status'=e.body)
   and (e.kind<>'visit' or coalesce(nullif(v.graph->'trigger'->>'meeting',''),'visit')=(select a.kind from crm_fake.visit_events n join crm_fake.visits a on a.tenant_id=n.tenant_id and a.id=n.visit_id where n.tenant_id=e.tenant_id and n.id=e.id))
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
do $$ declare f text; begin
 foreach f in array array['save_calendar(uuid,integer[],integer,integer,integer,integer,text)','free_times(uuid,uuid,date,uuid)','book_meeting(uuid,uuid,uuid,text,uuid,text,uuid,timestamptz,integer,text)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
