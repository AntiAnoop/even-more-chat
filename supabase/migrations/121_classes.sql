-- The weekly classes of a gym, studio or salon, inside Memberships: seats for each day, who came, and a day without class.
create table crm_fake.classes(
 tenant_id uuid not null references public.tenants(id), id uuid not null, name text not null check(length(name) between 1 and 60 and name=btrim(name) and name !~ '[[:cntrl:]]'), teacher text not null default '' check(length(teacher)<=60 and teacher !~ '[[:cntrl:]]'),
 days integer[] not null check(cardinality(days) between 1 and 7 and days<@array[1,2,3,4,5,6,7]), opens integer not null check(opens between 0 and 1425 and opens%15=0), minutes integer not null check(minutes in (15,30,45,60,90,120,180,240)), seats integer not null check(seats between 1 and 500),
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create table crm_fake.class_seats(
 tenant_id uuid not null, class_id uuid not null, day date not null, lead_id uuid not null, came boolean, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,class_id,day,lead_id),
 foreign key(tenant_id,class_id) references crm_fake.classes(tenant_id,id) on delete cascade, foreign key(tenant_id,lead_id) references public.leads(tenant_id,id));
create index class_seats_lead on crm_fake.class_seats(tenant_id,lead_id);
create table crm_fake.class_breaks(
 tenant_id uuid not null, class_id uuid not null, day date not null, created_by uuid not null, primary key(tenant_id,class_id,day), foreign key(tenant_id,class_id) references crm_fake.classes(tenant_id,id) on delete cascade);
do $$ declare t text; begin
 foreach t in array array['classes','class_seats','class_breaks'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create trigger section_open before insert on crm_fake.classes for each row execute function crm_fake.refuse_hidden('memberships');
create trigger section_open before insert on crm_fake.class_seats for each row execute function crm_fake.refuse_hidden('memberships');
create function crm_fake.release_seats() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.class_seats s set lead_id=keep where s.tenant_id=old.tenant_id and s.lead_id=old.id and not exists(select from crm_fake.class_seats k where k.tenant_id=s.tenant_id and k.class_id=s.class_id and k.day=s.day and k.lead_id=keep); end if;
 delete from crm_fake.class_seats s where s.tenant_id=old.tenant_id and s.lead_id=old.id; return old;
end $$;
create trigger release_seats before delete on public.leads for each row execute function crm_fake.release_seats();
-- member: whether they have a membership on that day. Only told to the staff, a guest may still come.
create function public.list_classes(workspace uuid,on_day date) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if on_day is null or on_day not between date '2020-01-01' and date '2100-01-01' then raise invalid_parameter_value; end if;
 return jsonb_build_object('today',crm_fake.today(workspace),'classes',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'version',c.version,'name',c.name,'teacher',c.teacher,'days',c.days,'opens',c.opens,'minutes',c.minutes,'seats',c.seats,
   'off',exists(select from crm_fake.class_breaks b where b.tenant_id=workspace and b.class_id=c.id and b.day=on_day),'taken',(select count(*) from crm_fake.class_seats s where s.tenant_id=workspace and s.class_id=c.id and s.day=on_day),
   'people',(select coalesce(jsonb_agg(jsonb_build_object('lead',l.id,'name',l.name,'came',s.came,'member',exists(select from crm_fake.passes p where p.tenant_id=workspace and p.lead_id=l.id and p.cancelled_at is null and on_day between p.starts_on and p.ends_on)) order by lower(l.name),l.id),'[]')
     from crm_fake.class_seats s join public.leads l on l.tenant_id=workspace and l.id=s.lead_id and public.visible_lead(workspace,l.assigned) where s.tenant_id=workspace and s.class_id=c.id and s.day=on_day)) order by c.opens,lower(c.name),c.id),'[]')
  from crm_fake.classes c where c.tenant_id=workspace));
end $$;
-- CL001: people are booked on days this change would take away. CL002: no seat left.
create function public.save_class(workspace uuid,class_id uuid,expected integer,called text,teacher text,weekdays integer[],opens integer,minutes integer,seats integer) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.classes; clean integer[]; n text:=btrim(coalesce(called,'')); who text:=btrim(coalesce(teacher,''));
begin
 perform public.require_lead_manager(workspace);
 select array_agg(distinct d order by d) into clean from unnest(weekdays) d;
 if class_id is null or n='' or clean is null or opens is null or minutes is null or seats is null or opens::bigint+minutes>1440 then raise invalid_parameter_value; end if;
 if expected is null then
  if (select count(*) from crm_fake.classes c where c.tenant_id=workspace and c.id<>class_id)>=100 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.classes(tenant_id,id,name,teacher,days,opens,minutes,seats,created_by) values(workspace,class_id,n,who,clean,save_class.opens,save_class.minutes,save_class.seats,auth.uid()) on conflict do nothing;
  if found then return; end if;
  select * into old from crm_fake.classes c where c.tenant_id=workspace and c.id=class_id;
  if (old.name,old.teacher,old.days,old.opens,old.minutes,old.seats) is distinct from (n,who,clean,save_class.opens,save_class.minutes,save_class.seats) then raise exception 'refresh_required'; end if;
  return;
 end if;
 select * into old from crm_fake.classes c where c.tenant_id=workspace and c.id=class_id and c.version=expected for update;
 if not found then raise exception 'refresh_required'; end if;
 if exists(select from crm_fake.class_seats s where s.tenant_id=workspace and s.class_id=save_class.class_id and s.day>=crm_fake.today(workspace) and (old.opens<>save_class.opens or not extract(isodow from s.day)::integer=any(clean)))
  or exists(select from crm_fake.class_seats s where s.tenant_id=workspace and s.class_id=save_class.class_id and s.day>=crm_fake.today(workspace) group by s.day having count(*)>save_class.seats) then raise exception 'people_booked' using errcode='CL001'; end if;
 update crm_fake.classes c set name=n,teacher=who,days=clean,opens=save_class.opens,minutes=save_class.minutes,seats=save_class.seats,version=c.version+1 where c.tenant_id=workspace and c.id=class_id;
end $$;
create function public.remove_class(workspace uuid,class_id uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 perform 1 from crm_fake.classes c where c.tenant_id=workspace and c.id=class_id and c.version=expected for update;
 if not found then if exists(select from crm_fake.classes c where c.tenant_id=workspace and c.id=class_id) then raise exception 'refresh_required'; end if; return; end if;
 if exists(select from crm_fake.class_seats s where s.tenant_id=workspace and s.class_id=remove_class.class_id and s.day>=crm_fake.today(workspace)) then raise exception 'people_booked' using errcode='CL001'; end if;
 delete from crm_fake.classes c where c.tenant_id=workspace and c.id=class_id;
end $$;
create function public.class_break(workspace uuid,class_id uuid,on_day date,closed_day boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 if on_day is null or closed_day is null or on_day<crm_fake.today(workspace) or on_day>crm_fake.today(workspace)+366 then raise invalid_parameter_value; end if;
 perform 1 from crm_fake.classes c where c.tenant_id=workspace and c.id=class_id and extract(isodow from on_day)::integer=any(c.days) for update;
 if not found then raise exception 'refresh_required'; end if;
 if closed_day then insert into crm_fake.class_breaks(tenant_id,class_id,day,created_by) values(workspace,class_id,on_day,auth.uid()) on conflict do nothing;
 else delete from crm_fake.class_breaks b where b.tenant_id=workspace and b.class_id=class_break.class_id and b.day=on_day; end if;
end $$;
create function public.book_seat(workspace uuid,class_id uuid,on_day date,lead uuid) returns void language plpgsql security definer set search_path='' as $$
declare c crm_fake.classes;
begin
 perform public.require_lead_editor(workspace,lead);
 if on_day is null or on_day<crm_fake.today(workspace) or on_day>crm_fake.today(workspace)+366 then raise invalid_parameter_value; end if;
 -- The class is locked, so the last seat is given once.
 select * into c from crm_fake.classes x where x.tenant_id=workspace and x.id=class_id for update;
 if not found or not extract(isodow from on_day)::integer=any(c.days) or exists(select from crm_fake.class_breaks b where b.tenant_id=workspace and b.class_id=c.id and b.day=on_day) then raise exception 'refresh_required'; end if;
 if exists(select from crm_fake.class_seats s where s.tenant_id=workspace and s.class_id=c.id and s.day=on_day and s.lead_id=lead) then return; end if;
 if (select count(*) from crm_fake.class_seats s where s.tenant_id=workspace and s.class_id=c.id and s.day=on_day)>=c.seats then raise exception 'class_full' using errcode='CL002'; end if;
 insert into crm_fake.class_seats(tenant_id,class_id,day,lead_id,created_by) values(workspace,c.id,on_day,lead,auth.uid());
end $$;
create function public.leave_seat(workspace uuid,class_id uuid,on_day date,lead uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_editor(workspace,lead);
 delete from crm_fake.class_seats s where s.tenant_id=workspace and s.class_id=leave_seat.class_id and s.day=on_day and s.lead_id=lead;
end $$;
create function public.mark_seat(workspace uuid,class_id uuid,on_day date,lead uuid,came_in boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_editor(workspace,lead);
 if on_day is null or on_day>crm_fake.today(workspace) then raise invalid_parameter_value; end if;
 update crm_fake.class_seats s set came=came_in where s.tenant_id=workspace and s.class_id=mark_seat.class_id and s.day=on_day and s.lead_id=lead;
 if not found then raise exception 'refresh_required'; end if;
end $$;
-- Tells the seat, or that there is no class that day.
create function public.tell_seat(workspace uuid,request uuid,class_id uuid,on_day date,lead uuid) returns text language plpgsql security definer set search_path='' as $$
declare c crm_fake.classes; chat uuid; done text; off boolean;
begin
 perform public.require_lead_editor(workspace,lead);
 if request is null or on_day is null then raise invalid_parameter_value; end if;
 select x.* into c from crm_fake.classes x join crm_fake.class_seats s on s.tenant_id=x.tenant_id and s.class_id=x.id and s.day=on_day and s.lead_id=lead where x.tenant_id=workspace and x.id=tell_seat.class_id;
 if c.id is null then raise exception 'refresh_required'; end if;
 off:=exists(select from crm_fake.class_breaks b where b.tenant_id=workspace and b.class_id=c.id and b.day=on_day);
 done:=crm_fake.again(workspace,request,case when off then 'No class: ' else 'Your seat: ' end||c.name||E'\n'); if done is not null then return done; end if;
 if on_day<crm_fake.today(workspace) then raise exception 'refresh_required'; end if;
 chat:=crm_fake.chat_of(workspace,lead); if chat is null then return 'no_chat'; end if;
 return public.demo_reply(workspace,chat,request,concat_ws(E'\n',case when off then 'No class: ' else 'Your seat: ' end||c.name,crm_fake.whole_day(on_day,'en')||', '||crm_fake.time_words(on_day::timestamp+make_interval(mins=>c.opens)),case when not off and c.teacher<>'' then 'With: '||c.teacher end,case when off then 'Sorry, this class does not take place that day.' else 'Reply here if you cannot come.' end));
end $$;
-- As in 120, with class seats added.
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'jobs',crm_fake.jobs_of(workspace,lead),'stays',crm_fake.stays_of(workspace,lead),'bookings',crm_fake.bookings_of(workspace,lead),'drives',crm_fake.drives_of(workspace,lead),'tables',crm_fake.tables_of(workspace,lead),'filings',crm_fake.filings_of(workspace,lead),'company',(select jsonb_build_object('name',d.name,'area',d.area,'part',p.part) from crm_fake.dealer_people p join crm_fake.dealers d on d.tenant_id=p.tenant_id and d.id=p.dealer_id where p.tenant_id=workspace and p.lead_id=lead),'sent_goods',(select coalesce(jsonb_agg(jsonb_build_object('order',o.number,'goods',crm_fake.part_text(p),'carrier',p.carrier,'reference',p.reference,'left_on',p.left_on,'undone',p.undone) order by o.number,p.n),'[]') from crm_fake.order_parts p join public.orders o on o.tenant_id=p.tenant_id and o.id=p.order_id where p.tenant_id=workspace and o.lead_id=lead),'payments',crm_fake.dues_of(workspace,lead),'rewards',crm_fake.rewards_of(workspace,lead),'gift_cards',crm_fake.gifts_of(workspace,lead),'classes',(select coalesce(jsonb_agg(jsonb_build_object('class',c.name,'day',s.day,'came',s.came) order by s.day,c.name),'[]') from crm_fake.class_seats s join crm_fake.classes c on c.tenant_id=s.tenant_id and c.id=s.class_id where s.tenant_id=workspace and s.lead_id=lead),'waiting_for',(select jsonb_build_object('service',i.name,'with',p.name,'first_day',x.first_day,'last_day',x.last_day,'note',x.note) from crm_fake.visit_waits x left join crm_fake.items i on i.tenant_id=workspace and i.id=x.service_id left join crm_fake.people p on p.tenant_id=workspace and p.id=x.person_id where x.tenant_id=workspace and x.lead_id=lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
do $$ declare f text; begin
 foreach f in array array['list_classes(uuid,date)','save_class(uuid,uuid,integer,text,text,integer[],integer,integer,integer)','remove_class(uuid,uuid,integer)','class_break(uuid,uuid,date,boolean)','book_seat(uuid,uuid,date,uuid)','leave_seat(uuid,uuid,date,uuid)','mark_seat(uuid,uuid,date,uuid,boolean)','tell_seat(uuid,uuid,uuid,date,uuid)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
