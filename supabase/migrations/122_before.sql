-- Reminders some days before a trip, stay, job, table, test drive, vehicle service or class (a fourth start of 115), and a video link for a visit or appointment.
-- What is planned, with its local day and time. ref names the booking, so each one is reminded of once for each day it has.
create view crm_fake.upcoming as
 select b.tenant_id,b.lead_id,b.id as ref,b.first_day as day,null::time as at,b.title as what,null::integer as guests,b.place,b.created_at from crm_fake.bookings b where b.state='booked'
 union all select s.tenant_id,s.lead_id,s.id,s.arrives,null,s.room_name,null,null,s.created_at from crm_fake.stays s where s.state='booked'
 union all select j.tenant_id,j.lead_id,j.id,j.day,j.from_time,j.title,null,coalesce(j.address,j.area),j.created_at from crm_fake.site_jobs j where j.state='planned'
 union all select t.tenant_id,t.lead_id,t.id,t.day,t.from_time,t.kind_name,t.guests,null,t.created_at from crm_fake.table_bookings t where t.state='planned'
 union all select d.tenant_id,d.lead_id,d.id,d.day,d.from_time,d.title,null,d.address,d.created_at from crm_fake.drives d where d.state='planned'
 union all select s.tenant_id,s.lead_id,public.stable_id(s.class_id::text||':'||s.lead_id),s.day,make_time(c.opens/60,c.opens%60,0),c.name,null,null,s.created_at from crm_fake.class_seats s join crm_fake.classes c on c.tenant_id=s.tenant_id and c.id=s.class_id
  where s.came is null and not exists(select from crm_fake.class_breaks b where b.tenant_id=s.tenant_id and b.class_id=s.class_id and b.day=s.day);
revoke all on crm_fake.upcoming from public,anon,authenticated;
-- The words of a reminder. The body of its event is before:day:ref.
create function crm_fake.before_part(w uuid,event uuid,part text,lang text) returns text language sql stable set search_path='' as $$
 select case part when 'what' then u.what||case when u.guests is null then '' when lang like 'hi%' then ', '||u.guests||' लोग' else ', '||u.guests||case when u.guests=1 then ' guest' else ' guests' end end
   when 'day' then crm_fake.whole_day(u.day,case when lang like 'hi%' then 'hi' else 'en' end) when 'time' then coalesce(crm_fake.time_words(u.day+u.at),case when lang like 'hi%' then 'दिन में' else 'during the day' end) when 'place' then u.place end
 from crm_fake.automation_events e join crm_fake.upcoming u on u.tenant_id=e.tenant_id and u.lead_id=e.lead_id and u.ref::text=split_part(e.body,':',3) and u.day::text=split_part(e.body,':',2)
 where e.tenant_id=w and e.id=event and e.kind='later' and e.body like 'before:%' limit 1
$$;
alter table crm_fake.visits add column video_link text check(crm_fake.good_link(video_link,500)), add constraint visits_video check(video_link is null or kind<>'call');
create function public.set_video(workspace uuid,visit uuid,expected integer,video text) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits:=crm_fake.own_visit(workspace,visit,expected); clean text:=nullif(btrim(coalesce(video,'')),'');
begin
 if a.state<>'planned' or a.kind='call' or not crm_fake.good_link(clean,500) then raise invalid_parameter_value; end if;
 update crm_fake.visits x set video_link=clean,version=x.version+1 where x.tenant_id=workspace and x.id=visit;
end $$;
-- Functions of 115, 113 and 112 with the new start and its words.
create or replace function crm_fake.later_events(moment timestamptz default clock_timestamp()) returns integer language plpgsql set search_path='' as $$
declare f record; slot timestamptz:=date_trunc('hour',moment); here timestamp; today date; wait integer; n integer:=0; added integer;
begin
 for f in select w.tenant_id,w.id,w.created_by,w.last_slot,v.graph->'trigger' as t,x.time_zone as zone from public.workflows w
   join public.workflow_versions v on v.tenant_id=w.tenant_id and v.workflow_id=w.id and v.number=w.published join public.tenants x on x.id=w.tenant_id
   where w.enabled and x.closed_at is null and v.graph->'trigger'->>'type'='later' order by w.tenant_id,w.id for update of w skip locked loop
   here:=moment at time zone f.zone; today:=here::date; wait:=(f.t->>'wait')::integer;
   continue when extract(hour from here) not between 9 and 19 or slot<=coalesce(f.last_slot,'-infinity') or not crm_fake.take_line(f.tenant_id);
   update public.workflows set last_slot=slot where tenant_id=f.tenant_id and id=f.id;
   insert into crm_fake.automation_events(tenant_id,id,kind,lead_id,thread_id,body,workflow_id)
   select f.tenant_id,c.event,'later',c.lead_id,(select h.id from crm_fake.threads h where h.tenant_id=f.tenant_id and h.lead_id=c.lead_id order by h.last_inbound desc limit 1),c.body,f.id
   from (select l.id as lead_id,(f.t->>'status')||':'||d.day||coalesce(':'||d.ref,'') as body,public.stable_id(f.id::text||':'||(f.t->>'status')||':'||l.id||':'||d.day||coalesce(':'||d.ref,'')) as event from (
      select distinct x.lead_id,x.day,null::uuid as ref from crm_fake.finished x where f.t->>'status'='after' and x.tenant_id=f.tenant_id and x.day between today-wait-2 and today-wait
      -- Not on the day it was booked: they know it still. A time that has passed is no reminder.
      union all select u.lead_id,u.day,u.ref from crm_fake.upcoming u where f.t->>'status'='before' and u.tenant_id=f.tenant_id and u.day=today+wait and (u.created_at at time zone f.zone)::date<today and (u.at is null or u.day+u.at>here)
      union all select q.lead_id,q.day,null from (select x.lead_id,max(x.day) as day from crm_fake.finished x where f.t->>'status'='quiet' and x.tenant_id=f.tenant_id group by x.lead_id) q
        where q.day between today-wait-2 and today-wait and not crm_fake.still_with_us(f.tenant_id,q.lead_id,today)
      -- 29 February is kept on the 28th in other years.
      union all select y.lead_id,today+wait,null from (select p.id as lead_id,(p.details->>(f.t->>'field'))::date as born from public.leads p join public.lead_fields k on k.tenant_id=p.tenant_id and k.id::text=f.t->>'field' and k.kind='date' and not k.archived
          where f.t->>'status'='date' and p.tenant_id=f.tenant_id and nullif(p.details->>(f.t->>'field'),'') is not null) y
        where y.born<=today+wait and (y.born+make_interval(years=>extract(year from today+wait)::integer-extract(year from y.born)::integer))::date=today+wait
     ) d join public.leads l on l.tenant_id=f.tenant_id and l.id=d.lead_id
     where crm_fake.member_sees(f.tenant_id,l.id,f.created_by) and public.consent_state(f.tenant_id,l.id) not in ('stopped','withdrawn')) c
   where not exists(select from crm_fake.automation_events e where e.tenant_id=f.tenant_id and e.id=c.event) order by c.lead_id limit 200 on conflict do nothing;
   get diagnostics added=row_count; n:=n+added;
 end loop;
 return n;
end $$;
create or replace function crm_fake.later_over(w uuid,event uuid,lead uuid) returns boolean language sql stable set search_path='' as $$
 select coalesce((select case split_part(e.body,':',1)
   when 'after' then not exists(select from crm_fake.finished x where x.tenant_id=w and x.lead_id=lead and x.day=split_part(e.body,':',2)::date)
   when 'quiet' then (select max(x.day) from crm_fake.finished x where x.tenant_id=w and x.lead_id=lead) is distinct from split_part(e.body,':',2)::date or crm_fake.still_with_us(w,lead,crm_fake.today(w)) when 'before' then not exists(select from crm_fake.upcoming u join public.tenants z on z.id=w where u.tenant_id=w and u.lead_id=lead and u.ref::text=split_part(e.body,':',3) and u.day::text=split_part(e.body,':',2) and (case when u.at is null then u.day+1 else u.day+u.at end)>clock_timestamp() at time zone z.time_zone) else false end
  from crm_fake.automation_events e where e.tenant_id=w and e.id=event and e.kind='later'),false)
$$;
create or replace function crm_fake.valid_graph(w uuid, graph jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit','payment','own','application','membership','later'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 if t->>'type'='tag' and not coalesce(length(btrim(t->>'tag')) between 1 and 30 and t->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
 if t->>'type'='form' and nullif(t->>'form','') is not null and not exists(select from crm_fake.ad_forms f where f.tenant_id=w and f.id::text=t->>'form') then return false; end if;
 if t->>'type'='order' and nullif(t->>'status','') is not null and t->>'status' not in ('new','confirmed','packed','shipped','delivered','cancelled','returned','return_asked','return_approved','return_picked','return_received','return_refunded','return_exchanged','return_refused') then return false; end if;
 if t->>'type'='visit' and nullif(t->>'status','') is not null and t->>'status' not in ('booked','moved','soon','done','missed','cancelled','back') then return false; end if;
 if t->>'type'='visit' and t->>'status'='back' and t->>'meeting' is distinct from 'appointment' then return false; end if;
 if t->>'type'='payment' and nullif(t->>'status','') is not null and t->>'status' not in ('soon','today','overdue','received','refunded') then return false; end if;
 -- meeting: calls have their own automations. Without it, visits only, as before.
 if t->>'type'='visit' and nullif(t->>'meeting','') is not null and t->>'meeting' not in ('visit','call','appointment') then return false; end if;
 -- Always one moment: a paper reminder and news about a step never share a message.
 if t->>'type'='later' and not coalesce(t->>'status' in ('after','quiet','date','before') and jsonb_typeof(t->'wait')='number' and t->>'wait' ~ '^[0-9]{1,3}$' and case t->>'status' when 'before' then (t->>'wait')::integer<=60 when 'date' then (t->>'wait')::integer<=60 and exists(select from public.lead_fields k where k.tenant_id=w and k.id::text=t->>'field' and k.kind='date' and not k.archived) else (t->>'wait')::integer between 1 and 730 end,false) then return false; end if;
 if t->>'type'='membership' and not coalesce(t->>'status' in ('started','month','half','soon','last','ended'),false) then return false; end if;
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
   when 'booking' then if not coalesce(s->>'lang' in ('en','hi'),false) then return false; end if;
   when 'handoff' then null;
   else return false; end case;
 end loop;
 return true;
end $function$;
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
 if why is null then select 'order_'||o.state into why from public.order_events v join public.orders o on o.tenant_id=v.tenant_id and o.id=v.order_id where v.tenant_id=w and v.id=x.event_id and o.state in ('cancelled','returned') and v.detail<>o.state and v.return_id is null; end if;
 if why is null then select 'return_changed' into why from public.order_events v join crm_fake.returns r on r.tenant_id=v.tenant_id and r.id=v.return_id where v.tenant_id=w and v.id=x.event_id and v.detail<>crm_fake.return_news(r); end if;
 -- A visit that was moved, cancelled or has started: the day and time in this message are no longer news.
 if why is null then select 'visit_changed' into why from crm_fake.visit_events v join crm_fake.visits a on a.tenant_id=v.tenant_id and a.id=v.visit_id where v.tenant_id=w and v.id=x.event_id
   and (v.kind in ('booked','moved','soon') and (a.state<>'planned' or a.starts<>v.starts or a.starts<=clock_timestamp()) or v.kind in ('done','missed','cancelled') and a.state<>v.kind or v.kind='back' and (not crm_fake.wanted_back(a) or not crm_fake.section_on(w,'visits'))); end if;
 if why is null and crm_fake.payment_over(w,x.event_id) then why:='payment_changed'; end if;
 if why is null and crm_fake.record_over(w,x.event_id) then why:='entry_changed'; end if;
 if why is null and crm_fake.application_over(w,x.event_id) then why:='application_changed'; end if;
 if why is null and crm_fake.pass_over(w,x.event_id) then why:='membership_changed'; end if;
 if why is null and crm_fake.later_over(w,x.event_id,lead.id) then why:=case when (select e2.body like 'before:%' from crm_fake.automation_events e2 where e2.tenant_id=w and e2.id=x.event_id) then 'booking_changed' else 'came_back' end; end if;
 if why is not null then return why; end if;
 select * into t from public.templates where tenant_id=w and id=(s->>'template')::uuid;
 msg:=crm_fake.template_message(t,crm_fake.fill_order(w,x.event_id,s->'mapping',t.language),lead);
 if msg is null then return case when exists(select from jsonb_each(s->'mapping') m where m.value->>'from'='order' and m.value->>'part' ~ '^coupon:' and crm_fake.order_part(w,x.event_id,m.value->>'part',t.language) is null) then 'coupon_over' else 'missing_data' end; elsif length(msg)>1024 then return 'too_long'; end if;
 perform pg_advisory_xact_lock(7021,hashtext('outbound'));
 -- Two leads can share a number, and merging leads joins their runs. One person gets this template once a day.
 -- Order updates are different news each time, and one change of an order starts an automation once.
 if not exists(select from public.order_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.visit_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.payment_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.record_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.application_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.pass_events v where v.tenant_id=w and v.id=x.event_id) and exists(select from crm_fake.outbound_intents o join crm_fake.runs r on r.tenant_id=o.tenant_id and r.id=o.run_id
   where o.tenant_id=w and o.phone=lead.phone and o.template_id=t.id and o.state<>'cancelled' and r.id<>x.id and r.workflow_id=x.workflow_id
   and o.created_at>clock_timestamp()-interval '24 hours') then return 'same_phone'; end if;
 -- As campaigns, leave a fifth of the daily limit so people can still reply.
 if crm_fake.campaign_units(w)<1 or crm_fake.reserve(w,'outbound',e,1)<>'reserved' then return 'limit'; end if;
 insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body,run_id,template_id,lead_id,phone) values(w,e,chat,msg,x.id,t.id,lead.id,lead.phone);
 -- The run now belongs to that conversation, so a person's reply there stops it.
 update crm_fake.runs set thread_id=coalesce(chat,thread_id) where tenant_id=w and id=x.id;
 return 'queued';
end $function$;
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
     when 'order' then coalesce(rule->>'part','') in ('number','items','total','state','tracking','courier','pickup','refund','refund_by','link','day','time','place','address','map','with','service','fee','bring','back','payment','amount','left','date','upi','entry','step','section','student','course','batch','papers','plan','starts','ends','price','company','what') or coalesce(rule->>'part','') ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       or exists(select from crm_fake.offers o where o.tenant_id=w and o.code is not null and 'coupon:'||o.id=rule->>'part')
     when 'field' then exists(select from public.lead_fields f where f.tenant_id=w and f.id::text=rule->>'field') end,false) then return false; end if;
 end loop;
 return true;
end $function$;
create or replace function crm_fake.require_order_start(graph jsonb) returns void language plpgsql immutable set search_path='' as $$
begin
 if exists(select from jsonb_array_elements(graph->'steps') s cross join jsonb_each(case when s->>'type'='template' then s->'mapping' else '{}' end) m where m.value->>'from'='order'
   and not case graph->'trigger'->>'type' when 'order' then m.value->>'part' in ('number','items','total','state','tracking','courier','pickup','refund','refund_by') when 'cart' then m.value->>'part' in ('items','total','link') or m.value->>'part' ~ '^coupon:' when 'visit' then m.value->>'part' in ('day','time','place','address','map','with','service','fee','bring','back') when 'payment' then m.value->>'part' in ('payment','amount','left','date','upi') when 'application' then m.value->>'part' in ('student','course','batch','papers') when 'membership' then m.value->>'part' in ('plan','starts','ends','price','company','number') when 'own' then m.value->>'part' in ('entry','step','section') or m.value->>'part' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' when 'later' then graph->'trigger'->>'status'='before' and m.value->>'part' in ('what','day','time','place') else false end) then raise invalid_parameter_value; end if;
end $$;
create or replace function crm_fake.order_part(w uuid,event uuid,part text,lang text) returns text language sql stable set search_path='' as $$
 select coalesce((select case part when 'number' then o.number::text when 'items' then coalesce(crm_fake.return_text(w,e.return_id),crm_fake.line_text(w,o.id)) when 'total' then crm_fake.rupees(o.total) when 'state' then coalesce(crm_fake.kitchen_words(w,e.detail,o.pickup,lang),crm_fake.state_words(e.detail,lang)) when 'tracking' then o.tracking when 'courier' then nullif(o.courier,'')
   when 'pickup' then crm_fake.day_words(r.pickup_on,lang) when 'refund' then case when r.refund>0 then crm_fake.rupees(r.refund) end when 'refund_by' then crm_fake.day_words(r.refund_by,lang) end
   from public.order_events e join public.orders o on o.tenant_id=e.tenant_id and o.id=e.order_id left join crm_fake.returns r on r.tenant_id=e.tenant_id and r.id=e.return_id where e.tenant_id=w and e.id=event),
  (select case part when 'items' then crm_fake.cart_text(c.items) when 'total' then crm_fake.rupees(c.total) when 'link' then c.link else crm_fake.coupon_line(c,part,lang) end from crm_fake.carts c where c.tenant_id=w and c.id=event),
  (select crm_fake.visit_part(v,part,lang) from crm_fake.visit_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.payment_part(v,part,lang) from crm_fake.payment_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.record_part(v,part,lang) from crm_fake.record_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.application_part(v,part) from crm_fake.application_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.pass_part(v,part,lang) from crm_fake.pass_events v where v.tenant_id=w and v.id=event),
  crm_fake.before_part(w,event,part,lang))
$$;
-- Functions of 100, 101 and 103 with the video link: it takes the place of the map.
create or replace function crm_fake.visit_row(a crm_fake.visits) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'version',a.version,'lead_id',a.lead_id,'lead_name',l.name,'project',a.item_id,'place',coalesce(p.name,a.place),'map',case when a.kind='appointment' then (crm_fake.visit_rules(a.tenant_id)).map_link else p.details->>'map' end,'host',a.host,'mine',a.host=auth.uid(),
  -- As everywhere, agents see what a colleague does and not the address.
  'host_name',case when a.kind='appointment' then coalesce(d.name,a.with_name) when exists(select from public.memberships v where v.tenant_id=a.tenant_id and v.user_id=auth.uid() and v.active and v.role in ('owner','manager')) or a.host=auth.uid() then u.email else coalesce(m.role,'former member') end,
  'host_active',case when a.kind='appointment' then d.id is not null else coalesce(m.active,false) end,'starts',a.starts,'ends',a.ends,'note',a.note,'state',a.state,'kind',a.kind,'phone',case when a.kind='call' and crm_fake.shop_member(a.tenant_id) then l.phone end,'service',a.service,'service_id',a.service_id,'fee',a.fee,'again',a.again,'back_on',a.back_on,'video',a.video_link,'due',f.due,'can_ask',a.kind='appointment' and a.state in ('planned','done') and coalesce(a.fee>=100,false) and f.due is null and crm_fake.section_on(a.tenant_id,'payments') and exists(select from crm_fake.payment_accounts x where x.tenant_id=a.tenant_id and x.enabled))
 from public.leads l left join crm_fake.items p on p.tenant_id=a.tenant_id and p.id=a.item_id left join auth.users u on u.id=a.host left join public.memberships m on m.tenant_id=a.tenant_id and m.user_id=a.host
 left join crm_fake.people d on d.tenant_id=a.tenant_id and d.id=a.host and a.kind='appointment'
 left join lateral (select crm_fake.due_row(z) as due from crm_fake.dues z where z.tenant_id=a.tenant_id and z.visit_id=a.id and z.kind='collect' and z.cancelled_at is null) f on true
 where l.tenant_id=a.tenant_id and l.id=a.lead_id
$$;
create or replace function crm_fake.visits_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('kind',a.kind,'place',a.place,'starts',a.starts,'ends',a.ends,'state',a.state,'note',a.note,'with',a.with_name,'service',a.service,'fee',a.fee,'back_on',a.back_on,'video_link',a.video_link) order by a.starts,a.id),'[]') from crm_fake.visits a where a.tenant_id=w and a.lead_id=lead
$$;
create or replace function crm_fake.visit_part(v crm_fake.visit_events,part text,lang text) returns text language sql stable set search_path='' as $$
 select case case when part='back' then 'day' else part end
  when 'day' then case when lang like 'hi%' then (array['सोमवार','मंगलवार','बुधवार','गुरुवार','शुक्रवार','शनिवार','रविवार'])[extract(isodow from t.at)::integer]||', '||extract(day from t.at)||' '||(array['जनवरी','फ़रवरी','मार्च','अप्रैल','मई','जून','जुलाई','अगस्त','सितंबर','अक्टूबर','नवंबर','दिसंबर'])[extract(month from t.at)::integer]
   else (array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'])[extract(isodow from t.at)::integer]||', '||extract(day from t.at)||' '||(array['January','February','March','April','May','June','July','August','September','October','November','December'])[extract(month from t.at)::integer] end
  when 'time' then to_char(t.at,'FMHH12:MI')||case when extract(hour from t.at)<12 then ' am' else ' pm' end
  when 'place' then case when a.kind='appointment' and a.video_link is not null then case when lang like 'hi%' then 'वीडियो कॉल' else 'Video call' end when a.kind='call' and lang like 'hi%' then 'फ़ोन कॉल' else coalesce(p.name,a.place) end when 'address' then case when a.video_link is null then coalesce(p.details->>'address',p.details->>'area') end when 'map' then case when a.video_link is not null then a.video_link when a.kind='appointment' then (crm_fake.visit_rules(a.tenant_id)).map_link else p.details->>'map' end
  when 'with' then a.with_name when 'service' then a.service when 'fee' then crm_fake.rupees(a.fee) when 'bring' then (select s.details->>'bring' from crm_fake.items s where s.tenant_id=a.tenant_id and s.id=a.service_id) end
 from crm_fake.visits a join lateral (select case when part='back' then a.back_on::timestamp else v.starts at time zone z.time_zone end as at from public.tenants z where z.id=a.tenant_id) t on true left join crm_fake.items p on p.tenant_id=a.tenant_id and p.id=a.item_id
 where a.tenant_id=v.tenant_id and a.id=v.visit_id
$$;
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
 body:=case when a.kind='call' then 'We will call you: '||crm_fake.visit_part(e,'day','en')||', '||crm_fake.visit_part(e,'time','en')||'. Reply here if you need another time.' when a.kind='appointment' then concat_ws(E'\n','Your appointment with '||a.with_name,a.service,crm_fake.visit_part(e,'day','en')||', '||crm_fake.visit_part(e,'time','en'),crm_fake.visit_part(e,'place','en'),crm_fake.visit_part(e,'map','en'),'Fee: '||crm_fake.rupees(a.fee),'Please bring: '||crm_fake.visit_part(e,'bring','en'),'Reply here if you need another time.')
  else concat_ws(E'\n','Your visit: '||a.place,crm_fake.visit_part(e,'day','en')||', '||crm_fake.visit_part(e,'time','en'),case when a.video_link is not null then 'Video call' end,crm_fake.visit_part(e,'address','en'),crm_fake.visit_part(e,'map','en')) end;
 return public.demo_reply(workspace,thread,request,body);
end $$;
revoke all on function public.set_video(uuid,uuid,integer,text) from public,anon; grant execute on function public.set_video(uuid,uuid,integer,text) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
