-- Customers book, move and cancel their own appointment in the chat: one automation step that holds a short conversation (ADR 014, clinics and salons).
-- talk: where that conversation is. {at, turn, misses, page, options:[{label,value}], service, person, day, moving}
alter table crm_fake.runs add column talk jsonb;
create function crm_fake.whole_day(day date,lang text) returns text language sql immutable set search_path='' as $$
 select (case when lang='hi' then array['सोमवार','मंगलवार','बुधवार','गुरुवार','शुक्रवार','शनिवार','रविवार'] else array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'] end)[extract(isodow from day)::integer]||', '||regexp_replace(crm_fake.day_words(day,lang),' [0-9]{4}$','')
$$;
create function crm_fake.time_words(at timestamp) returns text language sql immutable set search_path='' as $$select to_char(at,'FMHH12:MI')||case when extract(hour from at)<12 then ' am' else ' pm' end$$;
create function crm_fake.bot_word(k text,lang text) returns text language sql immutable set search_path='' as $$
 select (case k
  when 'service' then array['Which service do you need?','आपको कौन सी सेवा चाहिए?']
  when 'person' then array['Who would you like to see?','आप किनसे मिलना चाहते हैं?']
  when 'anyone' then array['Whoever is free','जो भी उपलब्ध हों']
  when 'day' then array['Which day suits you?','कौन सा दिन ठीक रहेगा?']
  when 'time' then array['Which time suits you?','कौन सा समय ठीक रहेगा?']
  when 'more' then array['More','और दिखाएँ']
  when 'team' then array['Talk to our team','हमारी टीम से बात करें']
  when 'menu' then array['You already have an appointment. What would you like to do?','आपका अपॉइंटमेंट पहले से है। आप क्या करना चाहेंगे?']
  when 'new' then array['Book a new appointment','नया अपॉइंटमेंट बुक करें']
  when 'move' then array['Change time: ','समय बदलें: ']
  when 'cancel' then array['Cancel: ','रद्द करें: ']
  when 'sure' then array['Should we cancel this appointment?','क्या हम यह अपॉइंटमेंट रद्द कर दें?']
  when 'yes' then array['Yes, cancel it','हाँ, रद्द करें']
  when 'no' then array['No, keep it','नहीं, रहने दें']
  when 'taken' then array['That time was just taken. Please choose another one.','यह समय अभी किसी और ने ले लिया। कृपया दूसरा समय चुनें।']
  when 'none' then array['There is no free time to choose here right now. Our team will help you.','अभी यहाँ चुनने के लिए कोई समय खाली नहीं है। हमारी टीम आपकी मदद करेगी।']
  when 'helped' then array['Our team will reply to you soon.','हमारी टीम जल्द ही आपको जवाब देगी।']
  when 'unclear' then array['Please reply with one of these numbers.','कृपया इनमें से कोई एक नंबर भेजें।']
  when 'booked' then array['Your appointment is booked.','आपका अपॉइंटमेंट बुक हो गया है।']
  when 'moved' then array['Your appointment has a new time.','आपके अपॉइंटमेंट का समय बदल गया है।']
  when 'cancelled' then array['Your appointment is cancelled.','आपका अपॉइंटमेंट रद्द हो गया है।']
  when 'kept' then array['Your appointment stays as it is.','आपका अपॉइंटमेंट वैसा ही रहेगा।']
  when 'fee' then array['Fee: ','फ़ीस: ']
  when 'bring' then array['Please bring: ','कृपया साथ लाएँ: ']
 end)[case when lang='hi' then 2 else 1 end]
$$;
-- The free times of 100, for the team and for the bot.
create function crm_fake.open_times(w uuid,service uuid,specialist uuid,day date,moving uuid) returns table(at timestamptz,host uuid,place text) language plpgsql stable set search_path='' as $$
#variable_conflict use_column
declare zone text; long integer;
begin
 select t.time_zone into zone from public.tenants t where t.id=w; long:=crm_fake.appointment_minutes(w,open_times.service);
 return query select distinct on (s.at) s.at,p.id,s.place from crm_fake.people p
   cross join lateral (select count(*) as busy from crm_fake.visits a where a.tenant_id=w and a.host=p.id and a.state='planned' and a.id is distinct from moving and (a.starts at time zone zone)::date=open_times.day) b
   cross join lateral crm_fake.appointment_times(p,open_times.day,zone,long) s
   where p.tenant_id=w and (specialist is null or p.id=specialist) and (service is null or exists(select from crm_fake.person_services x where x.tenant_id=w and x.person_id=p.id and x.service_id=open_times.service))
    and not exists(select from crm_fake.visit_times t where t.tenant_id=w and t.host=p.id and t.at>=s.at and t.at<s.at+make_interval(mins=>long) and t.visit_id is distinct from moving)
   order by s.at,b.busy,lower(p.name);
end $$;
create or replace function public.free_appointments(workspace uuid,lead uuid,service uuid,specialist uuid,day date,moving uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 if day is null or day not between current_date-1 and current_date+366 then raise invalid_parameter_value; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('at',x.at,'host',x.host,'place',x.place) order by x.at),'[]') from crm_fake.open_times(workspace,service,specialist,day,moving) x);
end $$;
create function crm_fake.place_appointment(w uuid,visit uuid,lead uuid,service uuid,specialist uuid,starts timestamptz,again boolean,words text,author uuid,actor uuid) returns crm_fake.visits language plpgsql set search_path='' as $$
declare a crm_fake.visits; s crm_fake.items; spot text;
begin
 if service is not null then
  select * into s from crm_fake.items i where i.tenant_id=w and i.id=service and i.kind='service' for share;
  if not found then raise exception 'refresh_required'; end if;
 end if;
 spot:=crm_fake.appointment_place(w,specialist,service,starts);
 insert into crm_fake.visits(tenant_id,kind,id,lead_id,place,host,with_name,service_id,service,fee,again,starts,ends,note,created_by)
  select w,'appointment',visit,lead,spot,p.id,p.name,s.id,s.name,case when again then coalesce((s.details->>'again_fee')::bigint,s.price) else s.price end,again,starts,starts+make_interval(mins=>crm_fake.appointment_minutes(w,service)),words,author
  from crm_fake.people p where p.tenant_id=w and p.id=specialist returning * into a;
 perform crm_fake.take_times(a); perform crm_fake.visit_happened(a,'booked');
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(w,lead,actor,'details',case when actor is null then 'Customer booked an appointment: ' else 'Appointment booked: ' end||a.with_name);
 return a;
end $$;
create or replace function public.book_appointment(workspace uuid,visit uuid,lead uuid,service uuid,specialist uuid,starts timestamptz,again boolean,note text) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits; words text:=btrim(coalesce(note,''),E' \t\r\n');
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
 perform crm_fake.place_appointment(workspace,visit,lead,service,specialist,starts,again,words,auth.uid(),auth.uid());
end $$;
create function crm_fake.shift_appointment(a crm_fake.visits,specialist uuid,starts timestamptz,actor uuid) returns crm_fake.visits language plpgsql set search_path='' as $$
declare spot text;
begin
 spot:=crm_fake.appointment_place(a.tenant_id,specialist,a.service_id,starts);
 delete from crm_fake.visit_times t where t.tenant_id=a.tenant_id and t.visit_id=a.id;
 update crm_fake.visits x set host=p.id,with_name=p.name,place=spot,starts=shift_appointment.starts,ends=shift_appointment.starts+make_interval(mins=>crm_fake.appointment_minutes(a.tenant_id,a.service_id)),set_at=clock_timestamp(),version=x.version+1
  from crm_fake.people p where p.tenant_id=a.tenant_id and p.id=specialist and x.tenant_id=a.tenant_id and x.id=a.id returning x.* into a;
 perform crm_fake.take_times(a); perform crm_fake.visit_happened(a,'moved');
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(a.tenant_id,a.lead_id,actor,'details',case when actor is null then 'Customer moved the appointment: ' else 'Appointment moved: ' end||a.with_name);
 return a;
end $$;
create or replace function public.move_appointment(workspace uuid,visit uuid,expected integer,specialist uuid,starts timestamptz) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits:=crm_fake.own_visit(workspace,visit,expected);
begin
 if a.kind<>'appointment' or a.state<>'planned' then raise invalid_parameter_value; end if;
 perform crm_fake.shift_appointment(a,specialist,starts,auth.uid());
end $$;
-- The next question with its answers. A question with one answer is skipped. at='none': nothing to offer.
create function crm_fake.booking_ask(w uuid,person_lead uuid,talk jsonb,lang text) returns jsonb language plpgsql stable set search_path='' as $$
declare k jsonb:=talk; o jsonb; zone text; soonest timestamptz:=clock_timestamp()+interval '1 hour'; today date:=crm_fake.today(w); srv uuid; who uuid; moved uuid; n integer;
begin
 select t.time_zone into zone from public.tenants t where t.id=w;
 for n in 1..6 loop
  srv:=(k->>'service')::uuid; who:=(k->>'person')::uuid; moved:=(k->>'moving')::uuid; o:=null;
  case k->>'at'
  when 'start' then
   select jsonb_agg(jsonb_build_object('label',crm_fake.bot_word(c.what,lang)||v.with_name||', '||crm_fake.whole_day((v.starts at time zone zone)::date,lang)||', '||crm_fake.time_words(v.starts at time zone zone),'value',c.what||':'||v.id) order by v.starts,v.id,c.what desc)
     ||case when count(distinct v.id)<3 then jsonb_build_array(jsonb_build_object('label',crm_fake.bot_word('new',lang),'value','new')) else '[]' end into o
    from (select * from crm_fake.visits a where a.tenant_id=w and a.lead_id=person_lead and a.kind='appointment' and a.state='planned' and a.starts>clock_timestamp() order by a.starts,a.id limit 3) v cross join (values('move'),('cancel')) c(what);
   if o is null then k:=k||'{"at":"service"}'; continue; end if;
   k:=k||'{"at":"menu"}';
  when 'service' then
   select jsonb_agg(jsonb_build_object('label',s.name||coalesce(' · '||crm_fake.rupees(s.price),''),'value',s.id) order by lower(s.name),s.id) into o from crm_fake.items s where s.tenant_id=w and s.kind='service' and exists(select from crm_fake.person_services x where x.tenant_id=w and x.service_id=s.id);
   if o is null or jsonb_array_length(o)=1 then k:=k||jsonb_build_object('at','person','service',o->0->>'value'); continue; end if;
  when 'person' then
   select jsonb_agg(jsonb_build_object('label',p.name||coalesce(' · '||nullif(p.details->>'skill',''),''),'value',p.id) order by lower(p.name),p.id) into o from crm_fake.people p where p.tenant_id=w and (srv is null or exists(select from crm_fake.person_services x where x.tenant_id=w and x.person_id=p.id and x.service_id=srv));
   if o is null then return k||'{"at":"none"}'; end if;
   if jsonb_array_length(o)=1 then k:=k||jsonb_build_object('at','day','person',o->0->>'value'); continue; end if;
   o:=jsonb_build_array(jsonb_build_object('label',crm_fake.bot_word('anyone',lang),'value','any'))||o;
  when 'day' then
   select jsonb_agg(jsonb_build_object('label',crm_fake.whole_day(d.day,lang),'value',d.day) order by d.day) into o from (select today+g as day from generate_series(0,13) g) d where exists(select from crm_fake.open_times(w,srv,who,d.day,moved) t where t.at>soonest);
   if o is null then return k||'{"at":"none"}'; end if;
  when 'time' then
   select jsonb_agg(jsonb_build_object('label',crm_fake.time_words(t.at at time zone zone),'value',t.at||'|'||t.host) order by t.at) into o from crm_fake.open_times(w,srv,who,(k->>'day')::date,moved) t where t.at>soonest;
   if o is null then k:=k||'{"at":"day"}'; continue; end if;
  when 'sure' then o:=jsonb_build_array(jsonb_build_object('label',crm_fake.bot_word('yes',lang),'value','yes'),jsonb_build_object('label',crm_fake.bot_word('no',lang),'value','no'));
  else return k||'{"at":"none"}'; end case;
  return k||jsonb_build_object('options',o,'page',0);
 end loop;
 return k||'{"at":"none"}';
end $$;
-- Ten answers fit in a message. With more, the tenth is "More".
create function crm_fake.booking_page(talk jsonb,lang text) returns table(n integer,label text,value text) language sql stable set search_path='' as $$
 with p as (select (talk->>'page')::integer*9 as skip,jsonb_array_length(talk->'options') as total)
 select (x.i-p.skip)::integer,x.v->>'label',x.v->>'value' from p cross join jsonb_array_elements(talk->'options') with ordinality x(v,i) where x.i>p.skip and x.i<=p.skip+case when p.total-p.skip<=10 then 10 else 9 end
 union all select 10,crm_fake.bot_word('more',lang),'more' from p where p.total-p.skip>10
$$;
create function crm_fake.booking_say(w uuid,x crm_fake.runs,turn integer,msg text) returns text language plpgsql set search_path='' as $$
declare e uuid:=public.stable_id(x.id::text||':'||x.step||':talk:'||turn); result text;
begin
 if x.thread_id is null then return 'blocked'; end if;
 result:=crm_fake.queue_reply(w,x.thread_id,e,msg);
 if result='queued' then update crm_fake.outbound_intents set run_id=x.id where tenant_id=w and id=e; return 'done'; end if;
 return case when result='blocked' then 'blocked' else 'limit' end;
end $$;
-- One answer of the customer. Returns asking, done, blocked, limit, or why a person takes over: person, no_lead, no_times, answer_not_understood.
create function crm_fake.booking_turn(w uuid,x crm_fake.runs,s jsonb,lead public.leads,author uuid,answer text) returns text language plpgsql set search_path='' as $$
declare k jsonb:=x.talk; lang text:=s->>'lang'; turn integer:=coalesce((x.talk->>'turn')::integer,0)+1; v text; before text; said text; why text; a crm_fake.visits; e crm_fake.visit_events; picked uuid; who uuid;
begin
 if lead.id is null then return 'no_lead'; end if;
 if not crm_fake.section_on(w,'visits') or not crm_fake.section_on(w,'people') then k:='{"at":"none"}';
 elsif answer is null or k is null then k:=crm_fake.booking_ask(w,lead.id,'{"at":"start","misses":0}',lang);
 else
  if btrim(answer)='0' or lower(btrim(answer))=lower(crm_fake.bot_word('team',lang)) then said:=crm_fake.booking_say(w,x,turn,crm_fake.bot_word('helped',lang)); return case when said='done' then 'person' else said end; end if;
  select p.value into v from crm_fake.booking_page(k,lang) p where p.n::text=btrim(answer) or lower(btrim(p.label))=lower(btrim(answer)) order by p.n limit 1;
  if v is null then
   if (k->>'misses')::integer>=1 then said:=crm_fake.booking_say(w,x,turn,crm_fake.bot_word('helped',lang)); return case when said='done' then 'answer_not_understood' else said end; end if;
   k:=k||'{"misses":1}'; before:=crm_fake.bot_word('unclear',lang);
  elsif v='more' then k:=k||jsonb_build_object('misses',0,'page',(k->>'page')::integer+1);
  else
   k:=k||'{"misses":0}';
   if k->>'at'='menu' and v<>'new' or k->>'at' in ('sure','time') and k->>'moving' is not null then
    -- Their appointment, still as it was when the question went out. The team may have changed it since.
    picked:=case when k->>'at'='menu' then split_part(v,':',2)::uuid else (k->>'moving')::uuid end;
    select * into a from crm_fake.visits z where z.tenant_id=w and z.id=picked and z.lead_id=lead.id and z.kind='appointment' and z.state='planned' and z.starts>clock_timestamp() and (k->>'moving' is null or z.version=(k->>'version')::integer) for update;
    if a.id is null then k:=crm_fake.booking_ask(w,lead.id,'{"at":"start","misses":0}',lang); v:='again'; end if;
   end if;
   if v='again' then null;
   elsif k->>'at'='menu' then k:=crm_fake.booking_ask(w,lead.id,k||case when v='new' then '{"at":"service"}'::jsonb else jsonb_build_object('at',case when v like 'move:%' then 'day' else 'sure' end,'moving',a.id,'version',a.version,'service',a.service_id,'person',a.host) end,lang);
   elsif k->>'at'='service' then k:=crm_fake.booking_ask(w,lead.id,k||jsonb_build_object('at','person','service',v),lang);
   elsif k->>'at'='person' then k:=crm_fake.booking_ask(w,lead.id,k||jsonb_build_object('at','day','person',nullif(v,'any')),lang);
   elsif k->>'at'='day' then k:=crm_fake.booking_ask(w,lead.id,k||jsonb_build_object('at','time','day',v),lang);
   elsif v='no' then why:='kept';
   else
    -- News about the old time stops, but not this conversation, which may have started from it.
    if a.id is not null then perform crm_fake.end_event_runs(w,n.id,'visit_changed') from (select z.id from crm_fake.visit_events z where z.tenant_id=w and z.visit_id=a.id and z.id<>x.event_id order by z.at,z.id) n; end if;
    if v='yes' then
     delete from crm_fake.visit_times t where t.tenant_id=w and t.visit_id=a.id;
     update crm_fake.visits z set state='cancelled',version=z.version+1 where z.tenant_id=w and z.id=a.id returning z.* into a;
     perform crm_fake.visit_happened(a,'cancelled'); why:='cancelled';
     insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,lead.id,'details','Customer cancelled the appointment: '||a.with_name);
    else
     who:=split_part(v,'|',2)::uuid;
     begin
      if a.id is not null then a:=crm_fake.shift_appointment(a,who,split_part(v,'|',1)::timestamptz,null); why:='moved';
      -- The follow-up fee, when this person asked them to come back.
      else a:=crm_fake.place_appointment(w,public.stable_id(x.id::text||':'||x.step||':appointment'),lead.id,(k->>'service')::uuid,who,split_part(v,'|',1)::timestamptz,
        exists(select from crm_fake.visits z where z.tenant_id=w and z.lead_id=lead.id and z.host=who and crm_fake.wanted_back(z)),'',author,null); why:='booked'; end if;
     exception when sqlstate 'VS001' then before:=crm_fake.bot_word('taken',lang); k:=crm_fake.booking_ask(w,lead.id,k||'{"at":"time"}',lang);
      when raise_exception or invalid_parameter_value or sqlstate 'SC001' then k:='{"at":"none"}';
     end;
    end if;
   end if;
  end if;
 end if;
 if why is not null then
  insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,x.id,x.step,case why when 'booked' then 'Customer booked an appointment' when 'moved' then 'Customer moved the appointment' when 'cancelled' then 'Customer cancelled the appointment' else 'Customer kept the appointment' end);
  e.tenant_id:=w; e.visit_id:=a.id; e.starts:=a.starts;
  update crm_fake.runs set talk=null where tenant_id=w and id=x.id;
  return crm_fake.booking_say(w,x,turn,case when why in ('cancelled','kept') then crm_fake.bot_word(why,lang) else concat_ws(E'\n',crm_fake.bot_word(why,lang),a.with_name,a.service,crm_fake.visit_part(e,'day',lang)||', '||crm_fake.visit_part(e,'time',lang),a.place,crm_fake.visit_part(e,'map',lang),
   crm_fake.bot_word('fee',lang)||crm_fake.rupees(a.fee),crm_fake.bot_word('bring',lang)||crm_fake.visit_part(e,'bring',lang)) end);
 end if;
 if k->>'at'='none' then said:=crm_fake.booking_say(w,x,turn,crm_fake.bot_word('none',lang)); return case when said='done' then 'no_times' else said end; end if;
 said:=crm_fake.booking_say(w,x,turn,concat_ws(E'\n',before,crm_fake.bot_word(k->>'at',lang),(select string_agg(p.n||'. '||p.label,E'\n' order by p.n) from crm_fake.booking_page(k,lang) p),'0. '||crm_fake.bot_word('team',lang)));
 if said<>'done' then return said; end if;
 if answer is null then insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,x.id,x.step,'Asked about an appointment'); end if;
 update crm_fake.runs set talk=k||jsonb_build_object('turn',turn) where tenant_id=w and id=x.id;
 return 'asking';
end $$;
create or replace function crm_fake.advance_run(w uuid, r uuid, answer text)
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
   when 'booking' then
     -- A conversation inside one step (102). The run stays here until the customer has chosen.
     result:=crm_fake.booking_turn(w,x,s,lead,f.created_by,case when taking then answer end);
     taking:=false; answer:=null;
     if result='asking' then update crm_fake.runs set state='asking',step=x.step,misses=0,run_at=clock_timestamp()+interval '23 hours' where tenant_id=w and id=r; return 'asking'; end if;
     if result<>'done' then
       insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,case result when 'blocked' then 'Message not sent: the reply window is closed or the customer opted out' when 'limit' then 'Message not sent: daily limit reached' else 'Handed to a person' end);
       perform crm_fake.end_run(w,r,case when result='blocked' then 'stopped' else 'handed_off' end,case result when 'blocked' then 'reply_not_allowed' when 'person' then null else result end); return case when result='blocked' then 'stopped' else 'handed_off' end;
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
end $function$;
create or replace function crm_fake.end_run(w uuid,r uuid,final text,why text) returns void
language plpgsql set search_path='' as $$
declare x crm_fake.runs; author uuid;
begin
 update crm_fake.runs set state=final,reason=why,talk=null where tenant_id=w and id=r returning * into x;
 if final='handed_off' then
   if x.thread_id is not null then update crm_fake.threads set human_at=clock_timestamp() where tenant_id=w and id=x.thread_id; end if;
   if x.lead_id is not null then
     select created_by into author from public.workflows where tenant_id=w and id=x.workflow_id;
     insert into public.tasks(tenant_id,id,lead_id,title,due_at,created_by) values(w,x.id,x.lead_id,'Reply to this customer',clock_timestamp(),author) on conflict do nothing;
     insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,x.lead_id,'task','Automation asked a person to reply');
   end if;
 end if;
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
 if t->>'type'='visit' and nullif(t->>'status','') is not null and t->>'status' not in ('booked','moved','soon','done','missed','cancelled','back') then return false; end if;
 if t->>'type'='visit' and t->>'status'='back' and t->>'meeting' is distinct from 'appointment' then return false; end if;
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
   when 'booking' then if not coalesce(s->>'lang' in ('en','hi'),false) then return false; end if;
   when 'handoff' then null;
   else return false; end case;
 end loop;
 return true;
end $function$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
