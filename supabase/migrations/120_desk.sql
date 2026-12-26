-- Clinics and salons: a waiting list for a time that becomes free, queue numbers of the day, and a doctor who runs late.
-- One wish per customer. It ends when they get an appointment that fits.
create table crm_fake.visit_waits(
 tenant_id uuid not null references public.tenants(id), lead_id uuid not null, service_id uuid, person_id uuid, first_day date not null, last_day date not null, note text not null default '' check(length(note)<=200 and note !~ '[[:cntrl:]]'),
 told_at timestamptz, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,lead_id), check(first_day between date '2020-01-01' and last_day and last_day<=date '2100-01-01'),
 foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,service_id) references crm_fake.items(tenant_id,id) on delete set null (service_id), foreign key(tenant_id,person_id) references crm_fake.people(tenant_id,id) on delete set null (person_id));
create index visit_waits_service on crm_fake.visit_waits(tenant_id,service_id) where service_id is not null; create index visit_waits_person on crm_fake.visit_waits(tenant_id,person_id) where person_id is not null;
create table crm_fake.visit_queue(
 tenant_id uuid not null, visit_id uuid not null, host uuid not null, day date not null, number integer not null check(number between 1 and 9999), arrived_at timestamptz not null default clock_timestamp(), called_at timestamptz,
 primary key(tenant_id,visit_id), unique(tenant_id,host,day,number), foreign key(tenant_id,visit_id) references crm_fake.visits(tenant_id,id) on delete cascade);
create table crm_fake.person_late(
 tenant_id uuid not null, person_id uuid not null, day date not null, minutes integer not null check(minutes between 5 and 240), actor uuid not null, primary key(tenant_id,person_id),
 foreign key(tenant_id,person_id) references crm_fake.people(tenant_id,id) on delete cascade);
do $$ declare t text; begin
 foreach t in array array['visit_waits','visit_queue','person_late'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create trigger section_open before insert on crm_fake.visit_waits for each row execute function crm_fake.refuse_hidden('visits');
create function crm_fake.release_waits() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if keep is not null then update crm_fake.visit_waits x set lead_id=keep where x.tenant_id=old.tenant_id and x.lead_id=old.id and not exists(select from crm_fake.visit_waits y where y.tenant_id=old.tenant_id and y.lead_id=keep); end if;
 delete from crm_fake.visit_waits x where x.tenant_id=old.tenant_id and x.lead_id=old.id; return old;
end $$;
create trigger release_waits before delete on public.leads for each row execute function crm_fake.release_waits();
create function crm_fake.fits_wait(x crm_fake.visit_waits,a crm_fake.visits) returns boolean language sql stable set search_path='' as $$
 select a.kind='appointment' and (x.service_id is null or x.service_id=a.service_id) and (x.person_id is null or x.person_id=a.host) and (a.starts at time zone t.time_zone)::date between x.first_day and x.last_day from public.tenants t where t.id=a.tenant_id $$;
-- An appointment that fits ends the wait. One that moved to another time or person loses its number.
create function crm_fake.visit_placed() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and (old.starts,old.host) is distinct from (new.starts,new.host) then delete from crm_fake.visit_queue q where q.tenant_id=new.tenant_id and q.visit_id=new.id; end if;
 if new.kind='appointment' and new.state='planned' then delete from crm_fake.visit_waits x where x.tenant_id=new.tenant_id and x.lead_id=new.lead_id and crm_fake.fits_wait(x,new); end if;
 return null;
end $$;
create trigger visit_placed after insert or update of starts,host,lead_id on crm_fake.visits for each row execute function crm_fake.visit_placed();

create function public.save_wait(workspace uuid,lead uuid,service uuid,specialist uuid,first_day date,last_day date,note text) returns void language plpgsql security definer set search_path='' as $$
declare clean text:=btrim(coalesce(note,''));
begin
 perform public.require_lead_editor(workspace,lead);
 if first_day is null or last_day is null or first_day>last_day or last_day<crm_fake.today(workspace) or last_day>crm_fake.today(workspace)+366 or length(clean)>200 then raise invalid_parameter_value; end if;
 if service is not null and not exists(select from crm_fake.items i where i.tenant_id=workspace and i.id=service and i.kind='service') or specialist is not null and not exists(select from crm_fake.people p where p.tenant_id=workspace and p.id=specialist) then raise exception 'refresh_required'; end if;
 insert into crm_fake.visit_waits(tenant_id,lead_id,service_id,person_id,first_day,last_day,note,created_by) values(workspace,lead,service,specialist,save_wait.first_day,save_wait.last_day,clean,auth.uid())
  on conflict(tenant_id,lead_id) do update set service_id=excluded.service_id,person_id=excluded.person_id,first_day=excluded.first_day,last_day=excluded.last_day,note=excluded.note,told_at=null;
end $$;
create function public.remove_wait(workspace uuid,lead uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_editor(workspace,lead); delete from crm_fake.visit_waits x where x.tenant_id=workspace and x.lead_id=lead;
end $$;
create function crm_fake.wait_row(x crm_fake.visit_waits) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('lead',l.id,'name',l.name,'service',x.service_id,'service_name',i.name,'person',x.person_id,'person_name',p.name,'first_day',x.first_day,'last_day',x.last_day,'note',x.note,'told_at',x.told_at)
 from public.leads l left join crm_fake.items i on i.tenant_id=x.tenant_id and i.id=x.service_id left join crm_fake.people p on p.tenant_id=x.tenant_id and p.id=x.person_id where l.tenant_id=x.tenant_id and l.id=x.lead_id $$;
create function public.lead_wait(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select crm_fake.wait_row(x) from crm_fake.visit_waits x where x.tenant_id=workspace and x.lead_id=lead);
end $$;
-- Everything a day at the desk needs: numbers, who is late, who waits, and which cancelled times somebody could take.
create function public.day_desk(workspace uuid,day date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare now_day date:=crm_fake.today(workspace); zone text;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if day is null or day not between date '2020-01-01' and date '2100-01-01' then raise invalid_parameter_value; end if;
 select t.time_zone into zone from public.tenants t where t.id=workspace;
 return jsonb_build_object('today',now_day,
  'late',(select coalesce(jsonb_agg(jsonb_build_object('person',p.person_id,'minutes',p.minutes)),'[]') from crm_fake.person_late p where p.tenant_id=workspace and p.day=day_desk.day),
  'queue',(select coalesce(jsonb_agg(jsonb_build_object('visit',q.visit_id,'number',q.number,'called',q.called_at is not null,'before',crm_fake.queue_before(q)) order by q.number,q.visit_id),'[]') from crm_fake.visit_queue q join crm_fake.visits a on a.tenant_id=workspace and a.id=q.visit_id join public.leads l on l.tenant_id=workspace and l.id=a.lead_id and public.visible_lead(workspace,l.assigned) where q.tenant_id=workspace and q.day=day_desk.day),
  'waits',(select coalesce(jsonb_agg(crm_fake.wait_row(x) order by x.created_at,x.lead_id),'[]') from (select w.* from crm_fake.visit_waits w join public.leads l on l.tenant_id=workspace and l.id=w.lead_id and public.visible_lead(workspace,l.assigned) where w.tenant_id=workspace and w.last_day>=now_day order by w.created_at,w.lead_id limit 50) x),
  'free',(select coalesce(jsonb_agg(jsonb_build_object('visit',z.id,'leads',z.leads)),'[]') from (select a.id,(select jsonb_agg(w.lead_id order by w.created_at,w.lead_id) from crm_fake.visit_waits w join public.leads l on l.tenant_id=workspace and l.id=w.lead_id and public.visible_lead(workspace,l.assigned) where w.tenant_id=workspace and w.lead_id<>a.lead_id and crm_fake.fits_wait(w,a)) as leads
    from crm_fake.visits a where a.tenant_id=workspace and a.kind='appointment' and a.state='cancelled' and a.starts>clock_timestamp() and a.starts>=day_desk.day::timestamp at time zone zone and a.starts<(day_desk.day+1)::timestamp at time zone zone and crm_fake.time_free(a) order by a.starts,a.id limit 100) z where z.leads is not null));
end $$;
create function crm_fake.queue_before(q crm_fake.visit_queue) returns integer language sql stable set search_path='' as $$
 select count(*)::integer from crm_fake.visit_queue o join crm_fake.visits a on a.tenant_id=o.tenant_id and a.id=o.visit_id where o.tenant_id=q.tenant_id and o.host=q.host and o.day=q.day and o.number<q.number and o.called_at is null and a.state='planned' $$;
-- Whether the time of a cancelled appointment can still be given to somebody else.
create function crm_fake.time_free(a crm_fake.visits) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.tenants t cross join lateral crm_fake.open_times(a.tenant_id,a.service_id,a.host,(a.starts at time zone t.time_zone)::date,null) o where t.id=a.tenant_id and o.at=a.starts) $$;
create function public.arrive(workspace uuid,visit uuid,expected integer,here boolean) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits:=crm_fake.own_visit(workspace,visit,expected); on_day date;
begin
 if here is null or a.kind<>'appointment' then raise invalid_parameter_value; end if;
 if not here then delete from crm_fake.visit_queue q where q.tenant_id=workspace and q.visit_id=visit; return; end if;
 select (a.starts at time zone t.time_zone)::date into on_day from public.tenants t where t.id=workspace;
 if a.state<>'planned' or on_day<>crm_fake.today(workspace) then raise exception 'refresh_required'; end if;
 -- One at a time for each doctor, so two people at the desk never give the same number.
 perform 1 from crm_fake.people p where p.tenant_id=workspace and p.id=a.host for update;
 if not found then raise exception 'refresh_required'; end if;
 insert into crm_fake.visit_queue(tenant_id,visit_id,host,day,number) select workspace,visit,a.host,on_day,coalesce(max(q.number),0)+1 from crm_fake.visit_queue q where q.tenant_id=workspace and q.host=a.host and q.day=on_day on conflict(tenant_id,visit_id) do nothing;
end $$;
create function public.call_in(workspace uuid,visit uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits:=crm_fake.own_visit(workspace,visit,expected);
begin
 if a.state<>'planned' then raise exception 'refresh_required'; end if;
 update crm_fake.visit_queue q set called_at=coalesce(q.called_at,clock_timestamp()) where q.tenant_id=workspace and q.visit_id=visit;
 if not found then raise exception 'refresh_required'; end if;
end $$;
create function public.set_late(workspace uuid,specialist uuid,late_minutes integer) returns void language plpgsql security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not exists(select from crm_fake.people p where p.tenant_id=workspace and p.id=specialist) then raise insufficient_privilege; end if;
 if late_minutes is null or late_minutes<>0 and late_minutes not between 5 and 240 then raise invalid_parameter_value; end if;
 if late_minutes=0 then delete from crm_fake.person_late x where x.tenant_id=workspace and x.person_id=specialist; return; end if;
 insert into crm_fake.person_late(tenant_id,person_id,day,minutes,actor) values(workspace,specialist,crm_fake.today(workspace),late_minutes,auth.uid()) on conflict(tenant_id,person_id) do update set day=excluded.day,minutes=excluded.minutes,actor=excluded.actor;
end $$;
-- The newest chat of a customer that this member may write in.
create function crm_fake.chat_of(w uuid,person uuid) returns uuid language sql stable set search_path='' as $$
 select h.id from crm_fake.threads h where h.tenant_id=w and h.lead_id=person and crm_fake.sender_allowed(w,h.id,auth.uid()) order by h.last_inbound desc nulls last,h.id limit 1 $$;
-- Sends the same request again without a second message. opening: how a message of this kind begins.
create function crm_fake.again(w uuid,request uuid,opening text) returns text language plpgsql security definer set search_path='' as $$
declare o record;
begin
 select x.thread_id,x.body into o from crm_fake.outbound_intents x where x.tenant_id=w and x.id=request;
 if not found then return null; end if;
 if strpos(o.body,opening)<>1 then return 'conflict'; end if;
 return public.demo_reply(w,o.thread_id,request,o.body);
end $$;
-- about: number tells the place in the queue, late tells the new time.
create function public.tell_visit(workspace uuid,request uuid,visit uuid,about text) returns text language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits; q crm_fake.visit_queue; chat uuid; wait integer; done text; zone text; opening text; before integer;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if request is null or visit is null or about is null or about not in ('number','late') then raise invalid_parameter_value; end if;
 select x.* into a from crm_fake.visits x join public.leads l on l.tenant_id=workspace and l.id=x.lead_id and public.visible_lead(workspace,l.assigned) where x.tenant_id=workspace and x.id=visit and x.kind='appointment';
 if a.id is null then raise insufficient_privilege; end if;
 opening:=case about when 'number' then 'Your number with '||a.with_name||': ' else a.with_name||' is running about ' end;
 done:=crm_fake.again(workspace,request,opening); if done is not null then return done; end if;
 select t.time_zone into zone from public.tenants t where t.id=workspace;
 if a.state<>'planned' or (a.starts at time zone zone)::date<>crm_fake.today(workspace) then raise exception 'refresh_required'; end if;
 select * into q from crm_fake.visit_queue x where x.tenant_id=workspace and x.visit_id=visit;
 if about='number' then
  if q.visit_id is null then raise exception 'refresh_required'; end if;
  before:=crm_fake.queue_before(q);
  opening:=opening||q.number||E'\n'||case when q.called_at is not null then 'It is your turn. Please come in.' when before=0 then 'You are next.' when before=1 then '1 person is before you.' else before||' people are before you.' end;
 else
  select x.minutes into wait from crm_fake.person_late x where x.tenant_id=workspace and x.person_id=a.host and x.day=crm_fake.today(workspace);
  if wait is null or q.called_at is not null then raise exception 'refresh_required'; end if;
  opening:=opening||wait||E' minutes late today.\nYour appointment at '||crm_fake.time_words(a.starts at time zone zone)||' will start around '||crm_fake.time_words((a.starts+make_interval(mins=>wait)) at time zone zone)||'. Sorry for the wait.';
 end if;
 chat:=crm_fake.chat_of(workspace,a.lead_id); if chat is null then return 'no_chat'; end if;
 return public.demo_reply(workspace,chat,request,opening);
end $$;
-- Offers the time of a cancelled appointment to somebody on the waiting list. Nothing is booked by this.
create function public.offer_time(workspace uuid,request uuid,visit uuid,lead uuid) returns text language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits; x crm_fake.visit_waits; e crm_fake.visit_events; chat uuid; done text;
begin
 perform public.require_lead_editor(workspace,lead);
 if request is null or visit is null then raise invalid_parameter_value; end if;
 done:=crm_fake.again(workspace,request,'A time is free with '); if done is not null then return done; end if;
 select * into a from crm_fake.visits v where v.tenant_id=workspace and v.id=visit;
 select * into x from crm_fake.visit_waits w where w.tenant_id=workspace and w.lead_id=lead for update;
 if a.id is null or x.lead_id is null or a.state<>'cancelled' or a.starts<=clock_timestamp() or not crm_fake.fits_wait(x,a) or not crm_fake.time_free(a) then raise exception 'refresh_required'; end if;
 chat:=crm_fake.chat_of(workspace,lead); if chat is null then return 'no_chat'; end if;
 e.tenant_id:=workspace; e.visit_id:=visit; e.starts:=a.starts;
 done:=public.demo_reply(workspace,chat,request,concat_ws(E'\n','A time is free with '||a.with_name,a.service,crm_fake.visit_part(e,'day','en')||', '||crm_fake.visit_part(e,'time','en'),'Reply here if you want it. It is not booked yet.'));
 if done='queued' then update crm_fake.visit_waits w set told_at=clock_timestamp() where w.tenant_id=workspace and w.lead_id=lead; end if;
 return done;
end $$;
-- Deleting a closed workspace clears links between its own rows (on delete set null). That is not a change by a member, so it is allowed; before, a workspace with an appointment for a service was never deleted.
create or replace function public.refuse_closed() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and current_setting('crm.deleting',true)=new.tenant_id::text then return new; end if;
 if exists(select from public.tenants t where t.id=new.tenant_id and t.closed_at is not null) then
   raise exception 'workspace_closed' using errcode='55000'; end if;
 return new;
end $$;
-- As in 119, with the waiting list added.
create or replace function crm_fake.lead_file(workspace uuid, lead uuid)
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
  'deals',(select coalesce(jsonb_agg(jsonb_build_object('title',d.title,'kind',d.kind,'step',d.step,'unit',d.item_id,'amount',d.amount,'currency','INR','state',d.state,'expected',d.expected,'created_at',d.created_at,'closed_at',d.closed_at) order by d.created_at,d.id),'[]') from public.deals d where d.tenant_id=workspace and d.lead_id=lead),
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'jobs',crm_fake.jobs_of(workspace,lead),'stays',crm_fake.stays_of(workspace,lead),'bookings',crm_fake.bookings_of(workspace,lead),'drives',crm_fake.drives_of(workspace,lead),'tables',crm_fake.tables_of(workspace,lead),'filings',crm_fake.filings_of(workspace,lead),'company',(select jsonb_build_object('name',d.name,'area',d.area,'part',p.part) from crm_fake.dealer_people p join crm_fake.dealers d on d.tenant_id=p.tenant_id and d.id=p.dealer_id where p.tenant_id=workspace and p.lead_id=lead),'sent_goods',(select coalesce(jsonb_agg(jsonb_build_object('order',o.number,'goods',crm_fake.part_text(p),'carrier',p.carrier,'reference',p.reference,'left_on',p.left_on,'undone',p.undone) order by o.number,p.n),'[]') from crm_fake.order_parts p join public.orders o on o.tenant_id=p.tenant_id and o.id=p.order_id where p.tenant_id=workspace and o.lead_id=lead),'payments',crm_fake.dues_of(workspace,lead),'rewards',crm_fake.rewards_of(workspace,lead),'gift_cards',crm_fake.gifts_of(workspace,lead),'waiting_for',(select jsonb_build_object('service',i.name,'with',p.name,'first_day',x.first_day,'last_day',x.last_day,'note',x.note) from crm_fake.visit_waits x left join crm_fake.items i on i.tenant_id=workspace and i.id=x.service_id left join crm_fake.people p on p.tenant_id=workspace and p.id=x.person_id where x.tenant_id=workspace and x.lead_id=lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
do $$ declare f text; begin
 foreach f in array array['save_wait(uuid,uuid,uuid,uuid,date,date,text)','remove_wait(uuid,uuid)','lead_wait(uuid,uuid)','day_desk(uuid,date)','arrive(uuid,uuid,integer,boolean)','call_in(uuid,uuid,integer)','set_late(uuid,uuid,integer)','tell_visit(uuid,uuid,uuid,text)','offer_time(uuid,uuid,uuid,uuid)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
