-- Automations that start some time later: days after a purchase or visit, when nobody came back, or every year on a date.
-- As with chosen days (052), each event belongs to one automation, because every automation has its own number of days.
alter table crm_fake.automation_events drop constraint automation_events_kind_check, add constraint automation_events_kind_check check(kind in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit','payment','own','application','membership','later'));
alter table crm_fake.automation_events drop constraint automation_events_schedule, add constraint automation_events_schedule check((kind in ('schedule','later'))=(workflow_id is not null));

-- What a customer got from the business, and the local day it was over. Nothing with a return counts.
create view crm_fake.finished as
 select o.tenant_id,o.lead_id,(max(v.at) at time zone t.time_zone)::date as day from public.orders o join public.order_events v on v.tenant_id=o.tenant_id and v.order_id=o.id and v.kind='state' and v.detail='delivered' join public.tenants t on t.id=o.tenant_id
  where o.state='delivered' and not exists(select from crm_fake.returns r where r.tenant_id=o.tenant_id and r.order_id=o.id and r.state<>'refused') group by o.tenant_id,o.id,o.lead_id,t.time_zone
 union all select a.tenant_id,a.lead_id,(a.starts at time zone t.time_zone)::date from crm_fake.visits a join public.tenants t on t.id=a.tenant_id where a.state='done' and a.kind<>'call'
 union all select d.tenant_id,d.lead_id,d.day from crm_fake.drives d where d.state='done'
 union all select b.tenant_id,b.lead_id,b.day from crm_fake.table_bookings b where b.state='done'
 union all select j.tenant_id,j.lead_id,(j.done_at at time zone t.time_zone)::date from crm_fake.site_jobs j join public.tenants t on t.id=j.tenant_id where j.state='done' and j.kind='work'
 union all select s.tenant_id,s.lead_id,s.leaves from crm_fake.stays s where s.state='left'
 union all select b.tenant_id,b.lead_id,b.last_day from crm_fake.bookings b where b.state='done';
revoke all on crm_fake.finished from public,anon,authenticated;
-- Something is on its way or the customer just wrote, so "we have not seen you" would be wrong.
create function crm_fake.still_with_us(w uuid,lead uuid,today date) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.orders o where o.tenant_id=w and o.lead_id=lead and o.state in ('new','confirmed','packed','shipped') and o.created_at>clock_timestamp()-interval '60 days')
  or exists(select from crm_fake.visits a where a.tenant_id=w and a.lead_id=lead and a.state='planned' and a.ends>clock_timestamp())
  or exists(select from crm_fake.drives d where d.tenant_id=w and d.lead_id=lead and d.state='planned' and d.day>=today)
  or exists(select from crm_fake.table_bookings b where b.tenant_id=w and b.lead_id=lead and b.state in ('planned','seated') and b.day>=today)
  or exists(select from crm_fake.site_jobs j where j.tenant_id=w and j.lead_id=lead and j.state in ('planned','on_way','working') and j.day>=today-60)
  or exists(select from crm_fake.stays s where s.tenant_id=w and s.lead_id=lead and s.state in ('hold','booked','arrived') and s.leaves>=today)
  or exists(select from crm_fake.bookings b where b.tenant_id=w and b.lead_id=lead and b.state in ('hold','booked','running') and b.last_day>=today)
  or exists(select from crm_fake.threads h where h.tenant_id=w and h.lead_id=lead and h.last_inbound>clock_timestamp()-interval '3 days')
$$;
-- Whoever took back the permission for marketing gets none of these, whatever the template is called.
-- Once an hour for each automation, between 9 am and 8 pm. Up to two days late is fine after a restart, never for a yearly date.
create function crm_fake.later_events(moment timestamptz default clock_timestamp()) returns integer language plpgsql set search_path='' as $$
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
   from (select l.id as lead_id,(f.t->>'status')||':'||d.day as body,public.stable_id(f.id::text||':'||(f.t->>'status')||':'||l.id||':'||d.day) as event from (
      select distinct x.lead_id,x.day from crm_fake.finished x where f.t->>'status'='after' and x.tenant_id=f.tenant_id and x.day between today-wait-2 and today-wait
      union all select q.lead_id,q.day from (select x.lead_id,max(x.day) as day from crm_fake.finished x where f.t->>'status'='quiet' and x.tenant_id=f.tenant_id group by x.lead_id) q
        where q.day between today-wait-2 and today-wait and not crm_fake.still_with_us(f.tenant_id,q.lead_id,today)
      -- 29 February is kept on the 28th in other years.
      union all select y.lead_id,today+wait from (select p.id as lead_id,(p.details->>(f.t->>'field'))::date as born from public.leads p join public.lead_fields k on k.tenant_id=p.tenant_id and k.id::text=f.t->>'field' and k.kind='date' and not k.archived
          where f.t->>'status'='date' and p.tenant_id=f.tenant_id and nullif(p.details->>(f.t->>'field'),'') is not null) y
        where y.born<=today+wait and (y.born+make_interval(years=>extract(year from today+wait)::integer-extract(year from y.born)::integer))::date=today+wait
     ) d join public.leads l on l.tenant_id=f.tenant_id and l.id=d.lead_id
     where crm_fake.member_sees(f.tenant_id,l.id,f.created_by) and public.consent_state(f.tenant_id,l.id) not in ('stopped','withdrawn')) c
   where not exists(select from crm_fake.automation_events e where e.tenant_id=f.tenant_id and e.id=c.event) order by c.lead_id limit 200 on conflict do nothing;
   get diagnostics added=row_count; n:=n+added;
 end loop;
 return n;
end $$;
-- True when the reason for the message is gone: the goods came back, or the customer did.
create function crm_fake.later_over(w uuid,event uuid,lead uuid) returns boolean language sql stable set search_path='' as $$
 select coalesce((select case split_part(e.body,':',1)
   when 'after' then not exists(select from crm_fake.finished x where x.tenant_id=w and x.lead_id=lead and x.day=split_part(e.body,':',2)::date)
   when 'quiet' then (select max(x.day) from crm_fake.finished x where x.tenant_id=w and x.lead_id=lead) is distinct from split_part(e.body,':',2)::date or crm_fake.still_with_us(w,lead,crm_fake.today(w)) else false end
  from crm_fake.automation_events e where e.tenant_id=w and e.id=event and e.kind='later'),false)
$$;
-- Functions of 104 and 113, each with the new start added.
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
 if t->>'type'='later' and not coalesce(t->>'status' in ('after','quiet','date') and jsonb_typeof(t->'wait')='number' and t->>'wait' ~ '^[0-9]{1,3}$' and case t->>'status' when 'date' then (t->>'wait')::integer<=60 and exists(select from public.lead_fields k where k.tenant_id=w and k.id::text=t->>'field' and k.kind='date' and not k.archived) else (t->>'wait')::integer between 1 and 730 end,false) then return false; end if;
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
 if why is null and crm_fake.later_over(w,x.event_id,lead.id) then why:='came_back'; end if;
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
revoke all on all functions in schema crm_fake from public,anon,authenticated;
