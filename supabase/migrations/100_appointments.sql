-- Appointments: a customer, a doctor or staff member of 099, a service and a time, in the calendar of 076 (ADR 014, clinics and salons).
-- The person is the host, so the rule of visit_times holds for them too: never two at once.
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,'visits',true,2 from public.tenants t where t.closed_at is null and t.category in ('clinic','salon') on conflict(tenant_id,key) do nothing;
alter table crm_fake.visits drop constraint visits_kind_check, add constraint visits_kind_check check(kind in ('visit','call','appointment')),
 add column with_name text check(length(with_name) between 1 and 80), add column service_id uuid, add column service text check(length(service) between 1 and 80),
 -- What it costs, as told to the customer when it was booked. again: a follow-up visit.
 add column fee bigint check(fee between 0 and 1000000000000), add column again boolean not null default false,
 add constraint visits_with check((kind='appointment')=(with_name is not null)), add constraint visits_service foreign key(tenant_id,service_id) references crm_fake.items(tenant_id,id) on delete set null (service_id);
create index visits_service_of on crm_fake.visits(tenant_id,service_id) where service_id is not null;
alter table crm_fake.visit_settings add column map_link text check(crm_fake.good_link(map_link,500));
create or replace function crm_fake.visit_rules(w uuid) returns crm_fake.visit_settings language sql stable set search_path='' as $$
 select coalesce((select s from crm_fake.visit_settings s where s.tenant_id=w),row(w,array[1,2,3,4,5,6,7],600,1080,60,24,null,null)::crm_fake.visit_settings)
$$;
create function public.save_map(workspace uuid,link text) returns void language plpgsql security definer set search_path='' as $$
declare clean text:=nullif(btrim(link),'');
begin
 perform public.require_lead_manager(workspace);
 if not crm_fake.good_link(clean,500) then raise invalid_parameter_value; end if;
 insert into crm_fake.visit_settings as s(tenant_id,days,opens,closes,minutes,remind_hours,map_link) select r.tenant_id,r.days,r.opens,r.closes,r.minutes,r.remind_hours,clean from crm_fake.visit_rules(workspace) r
 on conflict(tenant_id) do update set map_link=excluded.map_link;
end $$;
-- When a person works on one day. Nothing on a day of leave.
create function crm_fake.work_times(p crm_fake.people,day date,zone text) returns table(opens timestamptz,closes timestamptz,place text) language sql stable set search_path='' as $$
 select (day::timestamp+make_interval(mins=>(h->>'opens')::integer)) at time zone zone,(day::timestamp+make_interval(mins=>(h->>'closes')::integer)) at time zone zone,h->>'place' from jsonb_array_elements(p.hours) h
 where (h->>'day')::integer=extract(isodow from day)::integer and not exists(select from jsonb_array_elements(p.away) a where day between (a->>'first')::date and (a->>'last')::date)
$$;
create function crm_fake.appointment_minutes(w uuid,service uuid) returns integer language sql stable set search_path='' as $$
 select coalesce((select (s.details->>'minutes')::integer from crm_fake.items s where s.tenant_id=w and s.id=service and s.kind='service'),(crm_fake.visit_rules(w)).minutes)
$$;
-- The times a person could give that day, taken or not.
create function crm_fake.appointment_times(p crm_fake.people,day date,zone text,minutes integer) returns table(at timestamptz,place text) language sql stable set search_path='' as $$
 select q.at,coalesce(t.place,(crm_fake.visit_rules(p.tenant_id)).usual_place,z.name) from crm_fake.work_times(p,day,zone) t join public.tenants z on z.id=p.tenant_id
  cross join lateral generate_series(t.opens,t.closes-make_interval(mins=>minutes),make_interval(mins=>least(minutes,30))) q(at) where crm_fake.visit_time_ok(q.at,minutes)
$$;
-- Free times for a service with one person, or with whoever has the least that day. moving: an appointment whose own time counts as free.
create function public.free_appointments(workspace uuid,lead uuid,service uuid,specialist uuid,day date,moving uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare zone text; long integer;
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 if day is null or day not between current_date-1 and current_date+366 then raise invalid_parameter_value; end if;
 select t.time_zone into zone from public.tenants t where t.id=workspace; long:=crm_fake.appointment_minutes(workspace,service);
 return (select coalesce(jsonb_agg(jsonb_build_object('at',x.at,'host',x.id,'place',x.place) order by x.at),'[]') from (
  select distinct on (s.at) s.at,p.id,s.place from crm_fake.people p
   cross join lateral (select count(*) as busy from crm_fake.visits a where a.tenant_id=workspace and a.host=p.id and a.state='planned' and a.id is distinct from moving and (a.starts at time zone zone)::date=day) b
   cross join lateral crm_fake.appointment_times(p,day,zone,long) s
   where p.tenant_id=workspace and (specialist is null or p.id=specialist) and (service is null or exists(select from crm_fake.person_services x where x.tenant_id=workspace and x.person_id=p.id and x.service_id=free_appointments.service))
    and not exists(select from crm_fake.visit_times t where t.tenant_id=workspace and t.host=p.id and t.at>=s.at and t.at<s.at+make_interval(mins=>long) and t.visit_id is distinct from moving)
   order by s.at,b.busy,lower(p.name)) x);
end $$;
-- The person, kept as they are until the booking is saved, and the place. Refuses a time outside their timings.
create function crm_fake.appointment_place(w uuid,specialist uuid,service uuid,starts timestamptz) returns text language plpgsql set search_path='' as $$
declare p crm_fake.people; zone text; spot text;
begin
 select * into p from crm_fake.people x where x.tenant_id=w and x.id=specialist for share;
 if not found or not crm_fake.section_on(w,'people') or service is not null and not exists(select from crm_fake.person_services x where x.tenant_id=w and x.person_id=specialist and x.service_id=service) then raise exception 'refresh_required'; end if;
 if starts is null or not isfinite(starts) then raise invalid_parameter_value; end if;
 select t.time_zone into zone from public.tenants t where t.id=w;
 select t.place into spot from crm_fake.appointment_times(p,(starts at time zone zone)::date,zone,crm_fake.appointment_minutes(w,service)) t where t.at=starts;
 -- Their timings or leave have changed since the times were shown, or the time has passed.
 if not found then raise exception 'time_taken' using errcode='VS001'; end if;
 return spot;
end $$;
create function public.book_appointment(workspace uuid,visit uuid,lead uuid,service uuid,specialist uuid,starts timestamptz,again boolean,note text) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits; s crm_fake.items; spot text; words text:=btrim(coalesce(note,''),E' \t\r\n');
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 perform public.require_lead_editor(workspace,lead);
 select * into a from crm_fake.visits x where x.tenant_id=workspace and x.id=visit;
 -- Sent again after a lost answer.
 if found then
  if a.kind='appointment' and a.lead_id=lead and a.created_by=auth.uid() and a.version=0 and a.host=specialist and a.starts=book_appointment.starts and a.service_id is not distinct from book_appointment.service and a.again is not distinct from book_appointment.again then return; end if;
  raise exception 'refresh_required';
 end if;
 if visit is null or again is null or length(words)>500 then raise invalid_parameter_value; end if;
 if service is not null then
  select * into s from crm_fake.items i where i.tenant_id=workspace and i.id=service and i.kind='service' for share;
  if not found then raise exception 'refresh_required'; end if;
 end if;
 spot:=crm_fake.appointment_place(workspace,specialist,service,starts);
 insert into crm_fake.visits(tenant_id,kind,id,lead_id,place,host,with_name,service_id,service,fee,again,starts,ends,note,created_by)
  select workspace,'appointment',visit,lead,spot,p.id,p.name,s.id,s.name,case when again then coalesce((s.details->>'again_fee')::bigint,s.price) else s.price end,again,starts,starts+make_interval(mins=>crm_fake.appointment_minutes(workspace,service)),words,auth.uid()
  from crm_fake.people p where p.tenant_id=workspace and p.id=specialist returning * into a;
 perform crm_fake.take_times(a); perform crm_fake.visit_happened(a,'booked');
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details','Appointment booked: '||a.with_name);
end $$;
create function public.move_appointment(workspace uuid,visit uuid,expected integer,specialist uuid,starts timestamptz) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits:=crm_fake.own_visit(workspace,visit,expected); spot text;
begin
 if a.kind<>'appointment' or a.state<>'planned' then raise invalid_parameter_value; end if;
 spot:=crm_fake.appointment_place(workspace,specialist,a.service_id,starts);
 delete from crm_fake.visit_times t where t.tenant_id=workspace and t.visit_id=visit;
 update crm_fake.visits x set host=p.id,with_name=p.name,place=spot,starts=move_appointment.starts,ends=move_appointment.starts+make_interval(mins=>crm_fake.appointment_minutes(workspace,a.service_id)),set_at=clock_timestamp(),version=x.version+1
  from crm_fake.people p where p.tenant_id=workspace and p.id=specialist and x.tenant_id=workspace and x.id=visit returning x.* into a;
 perform crm_fake.take_times(a); perform crm_fake.visit_happened(a,'moved');
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,a.lead_id,auth.uid(),'details','Appointment moved: '||a.with_name);
end $$;
-- Somebody with planned appointments stays until those are moved or cancelled.
create function crm_fake.keep_booked() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if exists(select from crm_fake.visits a where a.tenant_id=old.tenant_id and a.host=old.id and a.kind='appointment' and a.state='planned' and a.ends>clock_timestamp()) then raise exception 'visits_planned' using errcode='VS002'; end if;
 return old;
end $$;
create trigger keep_booked before delete on crm_fake.people for each row execute function crm_fake.keep_booked();
-- As in 088, with appointments.
create or replace function crm_fake.visit_row(a crm_fake.visits) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'version',a.version,'lead_id',a.lead_id,'lead_name',l.name,'project',a.item_id,'place',coalesce(p.name,a.place),'map',case when a.kind='appointment' then (crm_fake.visit_rules(a.tenant_id)).map_link else p.details->>'map' end,'host',a.host,'mine',a.host=auth.uid(),
  -- As everywhere, agents see what a colleague does and not the address.
  'host_name',case when a.kind='appointment' then coalesce(d.name,a.with_name) when exists(select from public.memberships v where v.tenant_id=a.tenant_id and v.user_id=auth.uid() and v.active and v.role in ('owner','manager')) or a.host=auth.uid() then u.email else coalesce(m.role,'former member') end,
  'host_active',case when a.kind='appointment' then d.id is not null else coalesce(m.active,false) end,'starts',a.starts,'ends',a.ends,'note',a.note,'state',a.state,'kind',a.kind,'phone',case when a.kind='call' and crm_fake.shop_member(a.tenant_id) then l.phone end,'service',a.service,'service_id',a.service_id,'fee',a.fee,'again',a.again)
 from public.leads l left join crm_fake.items p on p.tenant_id=a.tenant_id and p.id=a.item_id left join auth.users u on u.id=a.host left join public.memberships m on m.tenant_id=a.tenant_id and m.user_id=a.host
 left join crm_fake.people d on d.tenant_id=a.tenant_id and d.id=a.host and a.kind='appointment'
 where l.tenant_id=a.tenant_id and l.id=a.lead_id
$$;
create or replace function crm_fake.visits_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('kind',a.kind,'place',a.place,'starts',a.starts,'ends',a.ends,'state',a.state,'note',a.note,'with',a.with_name,'service',a.service,'fee',a.fee) order by a.starts,a.id),'[]') from crm_fake.visits a where a.tenant_id=w and a.lead_id=lead
$$;
create or replace function crm_fake.visit_part(v crm_fake.visit_events,part text,lang text) returns text language sql stable set search_path='' as $$
 select case part
  when 'day' then case when lang like 'hi%' then (array['सोमवार','मंगलवार','बुधवार','गुरुवार','शुक्रवार','शनिवार','रविवार'])[extract(isodow from t.at)::integer]||', '||extract(day from t.at)||' '||(array['जनवरी','फ़रवरी','मार्च','अप्रैल','मई','जून','जुलाई','अगस्त','सितंबर','अक्टूबर','नवंबर','दिसंबर'])[extract(month from t.at)::integer]
   else (array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'])[extract(isodow from t.at)::integer]||', '||extract(day from t.at)||' '||(array['January','February','March','April','May','June','July','August','September','October','November','December'])[extract(month from t.at)::integer] end
  when 'time' then to_char(t.at,'FMHH12:MI')||case when extract(hour from t.at)<12 then ' am' else ' pm' end
  when 'place' then case when a.kind='call' and lang like 'hi%' then 'फ़ोन कॉल' else coalesce(p.name,a.place) end when 'address' then coalesce(p.details->>'address',p.details->>'area') when 'map' then case when a.kind='appointment' then (crm_fake.visit_rules(a.tenant_id)).map_link else p.details->>'map' end
  when 'with' then a.with_name when 'service' then a.service when 'fee' then crm_fake.rupees(a.fee) when 'bring' then (select s.details->>'bring' from crm_fake.items s where s.tenant_id=a.tenant_id and s.id=a.service_id) end
 from crm_fake.visits a join lateral (select v.starts at time zone z.time_zone as at from public.tenants z where z.id=a.tenant_id) t on true left join crm_fake.items p on p.tenant_id=a.tenant_id and p.id=a.item_id
 where a.tenant_id=v.tenant_id and a.id=v.visit_id
$$;
create or replace function public.visit_setup(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('days',s.days,'opens',s.opens,'closes',s.closes,'minutes',s.minutes,'remind_hours',s.remind_hours,'time_zone',t.time_zone,'usual_place',s.usual_place,'map_link',s.map_link) from public.tenants t cross join lateral crm_fake.visit_rules(t.id) s where t.id=workspace);
end $$;
create or replace function public.move_visit(workspace uuid,visit uuid,expected integer,host uuid,starts timestamptz,minutes integer) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits:=crm_fake.own_visit(workspace,visit,expected);
begin
 if a.kind='appointment' or a.state<>'planned' or not crm_fake.visit_time_ok(starts,minutes) then raise invalid_parameter_value; end if;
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
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,a.lead_id,auth.uid(),'details',case when a.kind='call' then case next_state when 'done' then 'Call done' when 'missed' then 'Nobody answered the call' else 'Call cancelled' end when a.kind='appointment' then case next_state when 'done' then 'Appointment done: ' when 'missed' then 'Did not come to the appointment: ' else 'Appointment cancelled: ' end||a.with_name else case next_state when 'done' then 'Visit done: ' when 'missed' then 'Visit missed: ' else 'Visit cancelled: ' end||a.place end);
end $$;
create or replace function public.send_visit(workspace uuid,thread uuid,request uuid,visit uuid) returns text language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits; body text; sent text; e crm_fake.visit_events;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or visit is null then raise invalid_parameter_value; end if;
 select x.* into a from crm_fake.visits x join crm_fake.threads h on h.tenant_id=workspace and h.id=thread and h.lead_id=x.lead_id where x.tenant_id=workspace and x.id=visit;
 if a.id is null then raise exception 'refresh_required'; end if;
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when strpos(sent,case a.kind when 'call' then 'We will call you: ' when 'appointment' then 'Your appointment with '||a.with_name else 'Your visit: '||a.place end)=1 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if a.state<>'planned' or a.starts<=clock_timestamp() then raise exception 'refresh_required'; end if;
 e.tenant_id:=workspace; e.visit_id:=visit; e.starts:=a.starts;
 body:=case when a.kind='call' then 'We will call you: '||crm_fake.visit_part(e,'day','en')||', '||crm_fake.visit_part(e,'time','en')||'. Reply here if you need another time.' when a.kind='appointment' then concat_ws(E'\n','Your appointment with '||a.with_name,a.service,crm_fake.visit_part(e,'day','en')||', '||crm_fake.visit_part(e,'time','en'),a.place,crm_fake.visit_part(e,'map','en'),'Fee: '||crm_fake.rupees(a.fee),'Please bring: '||crm_fake.visit_part(e,'bring','en'),'Reply here if you need another time.')
  else concat_ws(E'\n','Your visit: '||a.place,crm_fake.visit_part(e,'day','en')||', '||crm_fake.visit_part(e,'time','en'),crm_fake.visit_part(e,'address','en'),crm_fake.visit_part(e,'map','en')) end;
 return public.demo_reply(workspace,thread,request,body);
end $$;
-- As in 097, with appointments.
create or replace function crm_fake.require_order_start(graph jsonb) returns void language plpgsql immutable set search_path='' as $$
begin
 if exists(select from jsonb_array_elements(graph->'steps') s cross join jsonb_each(case when s->>'type'='template' then s->'mapping' else '{}' end) m where m.value->>'from'='order'
   and not case graph->'trigger'->>'type' when 'order' then m.value->>'part' in ('number','items','total','state','tracking','courier','pickup','refund','refund_by') when 'cart' then m.value->>'part' in ('items','total','link') or m.value->>'part' ~ '^coupon:' when 'visit' then m.value->>'part' in ('day','time','place','address','map','with','service','fee','bring') when 'payment' then m.value->>'part' in ('payment','amount','left','date','upi') when 'application' then m.value->>'part' in ('student','course','batch','papers') when 'own' then m.value->>'part' in ('entry','step','section') or m.value->>'part' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' else false end) then raise invalid_parameter_value; end if;
end $$;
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
 if t->>'type'='order' and nullif(t->>'status','') is not null and t->>'status' not in ('new','confirmed','packed','shipped','delivered','cancelled','returned','return_asked','return_approved','return_picked','return_received','return_refunded','return_exchanged','return_refused') then return false; end if;
 if t->>'type'='visit' and nullif(t->>'status','') is not null and t->>'status' not in ('booked','moved','soon','done','missed','cancelled') then return false; end if;
 if t->>'type'='payment' and nullif(t->>'status','') is not null and t->>'status' not in ('soon','today','overdue','received','refunded') then return false; end if;
 -- meeting: calls have their own automations. Without it, visits only, as before.
 if t->>'type'='visit' and nullif(t->>'meeting','') is not null and t->>'meeting' not in ('visit','call','appointment') then return false; end if;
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
-- As in 099, with how many appointments no longer fit the timings or leave.
create or replace function public.list_people(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return jsonb_build_object('today',crm_fake.today(workspace),
  'people',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'version',p.version,'name',p.name,'details',p.details,'hours',p.hours,'away',p.away,'clashes',(select count(*) from crm_fake.visits a where a.tenant_id=workspace and a.host=p.id and a.kind='appointment' and a.state='planned' and a.starts>clock_timestamp() and not exists(select from crm_fake.work_times(p,(a.starts at time zone z.time_zone)::date,z.time_zone) t where t.opens<=a.starts and t.closes>=a.ends)),

    'services',(select coalesce(jsonb_agg(s.service_id order by s.service_id),'[]') from crm_fake.person_services s where s.tenant_id=workspace and s.person_id=p.id)) order by lower(p.name),p.id),'[]') from crm_fake.people p join public.tenants z on z.id=p.tenant_id where p.tenant_id=workspace),
  'services',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) order by lower(s.name),s.id),'[]') from crm_fake.items s where s.tenant_id=workspace and s.kind='service'));
end $$;
do $$ declare f text; begin
 foreach f in array array['save_map(uuid,text)','free_appointments(uuid,uuid,uuid,uuid,date,uuid)','book_appointment(uuid,uuid,uuid,uuid,uuid,timestamptz,boolean,text)','move_appointment(uuid,uuid,integer,uuid,timestamptz)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
