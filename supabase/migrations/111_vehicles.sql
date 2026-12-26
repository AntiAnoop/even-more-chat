-- Vehicles with an on-road price in parts, test drives and service appointments (ADR 014). One test car and one person are never in two places at once.
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','courses','applications','people','services','vehicles','packages','rooms','visits','drives','memberships','quotes','bookings','jobs','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,k.key,true,k.at from public.tenants t cross join (values('vehicles',0),('drives',1)) k(key,at) where t.closed_at is null and t.category='auto' on conflict do nothing;
create table crm_fake.vehicles(
 tenant_id uuid not null references public.tenants(id), id uuid not null, name text not null check(length(name) between 1 and 40 and name=btrim(name) and name !~ '[[:cntrl:]]'), variant text check(length(variant) between 1 and 40),
 colours text check(length(colours) between 1 and 200), about text check(length(about) between 1 and 300),
 -- The on-road price: each part with its name, in whole paise.
 parts jsonb not null check(jsonb_typeof(parts)='array'), test_cars integer not null default 0 check(test_cars between 0 and 20),
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create unique index vehicles_named on crm_fake.vehicles(tenant_id,lower(name),lower(coalesce(variant,'')));
create table crm_fake.drives(
 tenant_id uuid not null references public.tenants(id), id uuid not null, number bigint not null, lead_id uuid not null, kind text not null check(kind in ('drive','service')), vehicle_id uuid,
 title text not null check(length(title) between 1 and 90 and title=btrim(title) and title !~ '[[:cntrl:]]'), worker uuid, day date not null check(day between date '2020-01-01' and date '2100-01-01'), from_time time not null, till_time time not null,
 -- A service: the car is fetched and brought back. A test drive: the car comes to the customer.
 pickup boolean not null default false, address text check(length(address) between 1 and 200), note text check(length(note) between 1 and 300),
 state text not null default 'planned' check(state in ('planned','done','missed','cancelled')), version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), unique(tenant_id,number), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,vehicle_id) references crm_fake.vehicles(tenant_id,id) on delete set null (vehicle_id),
 check(till_time>from_time and extract(epoch from from_time)::integer%1800=0 and extract(epoch from till_time)::integer%1800=0), check(not pickup or address is not null));
create index drives_day on crm_fake.drives(tenant_id,day,id); create index drives_lead on crm_fake.drives(tenant_id,lead_id); create index drives_vehicle on crm_fake.drives(tenant_id,vehicle_id) where vehicle_id is not null;
do $$ declare t text; begin
 foreach t in array array['vehicles','drives'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
  execute format('create trigger section_open before insert on crm_fake.%I for each row execute function crm_fake.refuse_hidden(%L)',t,t);
 end loop;
end $$;
create function crm_fake.release_drives() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.drives set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else delete from crm_fake.drives where tenant_id=old.tenant_id and lead_id=old.id; end if;
 return old;
end $$;
create trigger release_drives before delete on public.leads for each row execute function crm_fake.release_drives();
create function crm_fake.vehicle_name(v crm_fake.vehicles) returns text language sql immutable set search_path='' as $$ select concat_ws(' ',v.name,v.variant) $$;
create function public.list_vehicles(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'version',v.version,'name',v.name,'variant',v.variant,'colours',v.colours,'about',v.about,'parts',v.parts,'test_cars',v.test_cars) order by lower(v.name),lower(v.variant) nulls first,v.id),'[]') from crm_fake.vehicles v where v.tenant_id=workspace);
end $$;
create function public.save_vehicle(workspace uuid,vehicle uuid,expected integer,model text,facts jsonb,price_parts jsonb,test_cars integer) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.vehicles; made crm_fake.vehicles;
begin
 perform public.require_lead_manager(workspace);
 made.name:=btrim(model); made.test_cars:=save_vehicle.test_cars;
 if vehicle is null or made.name is null or made.name='' or not crm_fake.plain(made.name,40) or made.test_cars is null or made.test_cars not between 0 and 20 or facts is null or jsonb_typeof(facts)<>'object' then raise invalid_parameter_value; end if;
 made.variant:=crm_fake.fact(facts,'variant',40); made.colours:=crm_fake.fact(facts,'colours',200); made.about:=crm_fake.fact(facts,'about',300,true); made.parts:=crm_fake.clean_lines(price_parts);
 if exists(select from jsonb_array_elements(made.parts) p where (p->>'quantity')::integer<>1) then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7112,hashtext(workspace::text));
 select * into old from crm_fake.vehicles x where x.tenant_id=workspace and x.id=vehicle for update;
 if expected is null then
  if old.id is not null then
   -- The same new vehicle sent again after a lost answer.
   if old.version=0 and old.created_by=auth.uid() and (old.name,old.variant,old.colours,old.about,old.parts,old.test_cars) is not distinct from (made.name,made.variant,made.colours,made.about,made.parts,made.test_cars) then return; end if;
   raise exception 'refresh_required';
  end if;
  if (select count(*) from crm_fake.vehicles x where x.tenant_id=workspace)>=300 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.vehicles(tenant_id,id,name,variant,colours,about,parts,test_cars,created_by) values(workspace,vehicle,made.name,made.variant,made.colours,made.about,made.parts,made.test_cars,auth.uid());
 else
  if old.id is null or old.version<>expected or not crm_fake.section_on(workspace,'vehicles') then raise exception 'refresh_required'; end if;
  update crm_fake.vehicles x set name=made.name,variant=made.variant,colours=made.colours,about=made.about,parts=made.parts,test_cars=made.test_cars,version=x.version+1 where x.tenant_id=workspace and x.id=vehicle;
 end if;
end $$;
-- Quotes and test drives keep its name.
create function public.remove_vehicle(workspace uuid,vehicle uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 perform pg_advisory_xact_lock(7112,hashtext(workspace::text));
 delete from crm_fake.vehicles x where x.tenant_id=workspace and x.id=vehicle and x.version=expected;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'vehicle removed');
end $$;
create function public.send_vehicle(workspace uuid,thread uuid,request uuid,vehicle uuid) returns text language plpgsql security definer set search_path='' as $$
declare v crm_fake.vehicles; sent text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or vehicle is null then raise invalid_parameter_value; end if;
 select * into v from crm_fake.vehicles x where x.tenant_id=workspace and x.id=vehicle;
 if v.id is null then raise exception 'refresh_required'; end if;
 select i.body into sent from crm_fake.outbound_intents i where i.tenant_id=workspace and i.id=request;
 if found then return case when strpos(sent,crm_fake.vehicle_name(v))=1 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if not crm_fake.section_on(workspace,'vehicles') then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n',crm_fake.vehicle_name(v),'Colours: '||v.colours,v.about,E'\n'||(select string_agg((p->>'name')||': '||crm_fake.rupees((p->>'price')::bigint),E'\n' order by i) from jsonb_array_elements(v.parts) with ordinality y(p,i)),
  'On-road price: '||crm_fake.rupees((select sum((p->>'price')::bigint)::bigint from jsonb_array_elements(v.parts) p)),case when v.test_cars>0 then E'\nReply here to book a test drive.' end));
end $$;
create function crm_fake.drive_row(d crm_fake.drives) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',d.id,'version',d.version,'number',d.number,'lead',d.lead_id,'lead_name',l.name,'phone',l.phone,'kind',d.kind,'vehicle',d.vehicle_id,'title',d.title,'worker',d.worker,'mine',coalesce(d.worker=auth.uid(),false),
  'worker_name',case when d.worker is null then null when d.worker=auth.uid() or me.role in ('owner','manager') then coalesce(u.email::text,'Former teammate') else coalesce(m.role,'Former teammate') end,'worker_ok',d.worker is null or crm_fake.may_host(d.tenant_id,d.lead_id,d.worker),
  'day',d.day,'from_time',to_char(d.from_time,'HH24:MI'),'till_time',to_char(d.till_time,'HH24:MI'),'pickup',d.pickup,'address',d.address,'note',d.note,'state',d.state,'today',crm_fake.today(d.tenant_id))
 from public.leads l left join public.memberships me on me.tenant_id=d.tenant_id and me.user_id=auth.uid() left join public.memberships m on m.tenant_id=d.tenant_id and m.user_id=d.worker and m.active left join auth.users u on u.id=m.user_id where l.tenant_id=d.tenant_id and l.id=d.lead_id
$$;
create function crm_fake.drives_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('number',d.number,'kind',d.kind,'title',d.title,'day',d.day,'from',to_char(d.from_time,'HH24:MI'),'till',to_char(d.till_time,'HH24:MI'),'pickup',d.pickup,'address',d.address,'note',d.note,'state',d.state) order by d.number),'[]') from crm_fake.drives d where d.tenant_id=w and d.lead_id=lead
$$;
create function public.list_drives(workspace uuid,drive_tab text,only_mine boolean,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date:=crm_fake.today(workspace);
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if drive_tab is null or drive_tab not in ('today','coming','open','past') or only_mine is null or skip is null or skip not between 0 and 100000 then raise invalid_parameter_value; end if;
 -- open: its day has passed, and nobody wrote what happened.
 return (with mine as materialized(select d as drive,d.id,d.day,d.from_time,case when d.state<>'planned' then 'past' when d.day=today then 'today' when d.day>today then 'coming' else 'open' end as part from crm_fake.drives d join public.leads l on l.tenant_id=d.tenant_id and l.id=d.lead_id and public.visible_lead(workspace,l.assigned) where d.tenant_id=workspace and (not only_mine or d.worker=auth.uid()))
  select jsonb_build_object('counts',jsonb_build_object('today',count(*) filter(where m.part='today'),'coming',count(*) filter(where m.part='coming'),'open',count(*) filter(where m.part='open'),'past',count(*) filter(where m.part='past')),
   'drives',(select coalesce(jsonb_agg(crm_fake.drive_row(t.drive) order by case when drive_tab='past' then t.day end desc,t.day,t.from_time,t.id),'[]') from (select z.* from mine z where z.part=drive_tab order by case when drive_tab='past' then z.day end desc,z.day,z.from_time,z.id offset skip limit 21) t)) from mine m);
end $$;
create function public.lead_drives(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.drive_row(d) order by d.day desc,d.id),'[]') from (select x.* from crm_fake.drives x where x.tenant_id=workspace and x.lead_id=lead order by x.day desc,x.id limit 100) d);
end $$;
-- The times of a day when a test car or a team member is taken. No names of customers.
create function public.drive_times(workspace uuid,vehicle uuid,drive_day date,drive uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if drive_day is null or drive_day not between date '2020-01-01' and date '2100-01-01' then raise invalid_parameter_value; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('from',to_char(d.from_time,'HH24:MI'),'till',to_char(d.till_time,'HH24:MI'),'car',d.kind='drive' and coalesce(d.vehicle_id=vehicle,false),'worker',d.worker) order by d.from_time,d.id),'[]') from crm_fake.drives d where d.tenant_id=workspace and d.day=drive_day and d.state='planned' and d.id is distinct from drive);
end $$;
-- Under the lock of the workspace: is the car, and is the person free?
create function crm_fake.check_drive(d crm_fake.drives) returns void language plpgsql stable set search_path='' as $$
declare cars integer;
begin
 if d.worker is not null and exists(select from crm_fake.drives o where o.tenant_id=d.tenant_id and o.worker=d.worker and o.day=d.day and o.id<>d.id and o.state='planned' and o.from_time<d.till_time and o.till_time>d.from_time) then raise exception 'person_busy' using errcode='DR002'; end if;
 if d.kind='drive' and d.vehicle_id is not null then
  select v.test_cars into cars from crm_fake.vehicles v where v.tenant_id=d.tenant_id and v.id=d.vehicle_id;
  if cars<=(select coalesce(max(z.used),0) from (select count(*) as used from generate_series(0,(extract(epoch from d.till_time-d.from_time)/1800)::integer-1) n join crm_fake.drives o on o.tenant_id=d.tenant_id and o.kind='drive' and o.vehicle_id=d.vehicle_id and o.day=d.day and o.id<>d.id and o.state='planned' and o.from_time<=d.from_time+n*interval '30 minutes' and o.till_time>d.from_time+n*interval '30 minutes' group by n) z) then raise exception 'car_busy' using errcode='DR001'; end if;
 end if;
end $$;
create function public.save_drive(workspace uuid,drive uuid,expected integer,lead uuid,drive_kind text,vehicle uuid,car_name text,worker uuid,drive_day date,from_time time,till_time time,pickup boolean,address text,note text) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.drives; made crm_fake.drives; v crm_fake.vehicles;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 perform public.require_lead_editor(workspace,lead);
 made.tenant_id:=workspace; made.id:=drive; made.lead_id:=lead; made.kind:=drive_kind; made.vehicle_id:=save_drive.vehicle; made.title:=btrim(car_name); made.worker:=save_drive.worker; made.day:=drive_day; made.from_time:=save_drive.from_time; made.till_time:=save_drive.till_time; made.pickup:=save_drive.pickup; made.address:=nullif(btrim(save_drive.address),''); made.note:=nullif(btrim(save_drive.note,E' \t\r\n'),''); made.state:='planned';
 if drive is null or drive_kind is null or drive_kind not in ('drive','service') or drive_kind='drive' and made.vehicle_id is null or drive_kind='service' and (made.vehicle_id is not null or made.title is null or made.title='' or not crm_fake.plain(made.title,90)) or drive_day is null or drive_day not between date '2020-01-01' and date '2100-01-01' or made.from_time is null or made.till_time is null or made.till_time<=made.from_time or made.till_time-made.from_time>interval '4 hours'
  or extract(epoch from made.from_time)::numeric%1800<>0 or extract(epoch from made.till_time)::numeric%1800<>0 or made.pickup is null or made.pickup and made.address is null or not crm_fake.plain(made.address,200) or length(made.note)>300 or made.note ~ '[\u0001-\u0009\u000B-\u001F\u007F]' then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7112,hashtext(workspace::text));
 select * into d from crm_fake.drives x where x.tenant_id=workspace and x.id=drive for update;
 if expected is null and d.id is not null then
  -- The same new one sent again after a lost answer.
  if d.version=0 and d.created_by=auth.uid() and (d.lead_id,d.kind,d.vehicle_id,d.worker,d.day,d.from_time,d.till_time,d.pickup,d.address,d.note) is not distinct from (made.lead_id,made.kind,made.vehicle_id,made.worker,made.day,made.from_time,made.till_time,made.pickup,made.address,made.note) and (d.kind='drive' or d.title=made.title) then return; end if;
  raise exception 'refresh_required';
 end if;
 if expected is not null and (d.id is null or d.version<>expected or d.lead_id<>lead or d.state<>'planned' or not crm_fake.section_on(workspace,'drives')) then raise exception 'refresh_required'; end if;
 if made.kind='drive' then
  select * into v from crm_fake.vehicles x where x.tenant_id=workspace and x.id=made.vehicle_id;
  if v.id is null then raise exception 'refresh_required'; end if;
  made.title:=crm_fake.vehicle_name(v);
 end if;
 if made.worker is not null and not crm_fake.may_host(workspace,lead,made.worker) then raise exception 'refresh_required'; end if;
 perform crm_fake.check_drive(made);
 if expected is null then
  if (select count(*) from crm_fake.drives x where x.tenant_id=workspace and x.lead_id=lead)>=200 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.drives(tenant_id,id,number,lead_id,kind,vehicle_id,title,worker,day,from_time,till_time,pickup,address,note,created_by) values(workspace,drive,(select coalesce(max(x.number),0)+1 from crm_fake.drives x where x.tenant_id=workspace),lead,made.kind,made.vehicle_id,made.title,made.worker,made.day,made.from_time,made.till_time,made.pickup,made.address,made.note,auth.uid());
 else
  update crm_fake.drives x set kind=made.kind,vehicle_id=made.vehicle_id,title=made.title,worker=made.worker,day=made.day,from_time=made.from_time,till_time=made.till_time,pickup=made.pickup,address=made.address,note=made.note,version=x.version+1 where x.tenant_id=workspace and x.id=drive;
 end if;
 if expected is null or (d.day,d.from_time) is distinct from (made.day,made.from_time) then
  insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details',case made.kind when 'drive' then 'Test drive planned: ' else 'Service planned: ' end||made.title||' · '||crm_fake.day_words(made.day,'en')||', '||to_char(made.from_time,'FMHH12:MI am'));
 end if;
end $$;
create function public.move_drive(workspace uuid,drive uuid,expected integer,drive_state text) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.drives; person uuid;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select x.lead_id into person from crm_fake.drives x where x.tenant_id=workspace and x.id=drive;
 if person is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(workspace,person);
 perform pg_advisory_xact_lock(7112,hashtext(workspace::text));
 select * into d from crm_fake.drives x where x.tenant_id=workspace and x.id=drive for update;
 if d.id is null or d.lead_id<>person or expected is null or d.version<>expected then raise exception 'refresh_required'; end if;
 if drive_state is null or drive_state not in ('planned','done','missed','cancelled') or (drive_state='planned')=(d.state='planned') or drive_state in ('done','missed') and d.day>crm_fake.today(workspace) then raise invalid_parameter_value; end if;
 if drive_state='planned' then perform crm_fake.check_drive(d); end if;
 update crm_fake.drives x set state=drive_state,version=x.version+1 where x.tenant_id=workspace and x.id=drive;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,person,auth.uid(),'details',case d.kind when 'drive' then case drive_state when 'done' then 'Test drive done: ' when 'missed' then 'Did not come for the test drive: ' when 'cancelled' then 'Test drive cancelled: ' else 'Test drive planned: ' end
  else case drive_state when 'done' then 'Service done: ' when 'missed' then 'Did not come for the service: ' when 'cancelled' then 'Service cancelled: ' else 'Service planned: ' end end||d.title);
end $$;
create function public.send_drive(workspace uuid,thread uuid,request uuid,drive uuid,expected integer) returns text language plpgsql security definer set search_path='' as $$
declare d crm_fake.drives; sent text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or drive is null then raise invalid_parameter_value; end if;
 select x.* into d from crm_fake.drives x join crm_fake.threads h on h.tenant_id=workspace and h.id=thread and h.lead_id=x.lead_id where x.tenant_id=workspace and x.id=drive;
 if d.id is null then raise exception 'refresh_required'; end if;
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when sent ~ ('^(Test drive|Service) #'||d.number||':') then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if expected is null or d.version<>expected or d.state<>'planned' or d.day<crm_fake.today(workspace) or not crm_fake.section_on(workspace,'drives') then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n',case d.kind when 'drive' then 'Test drive #' else 'Service #' end||d.number||': '||d.title,'Day: '||crm_fake.day_words(d.day,'en'),'Time: '||to_char(d.from_time,'FMHH12:MI am')||' to '||to_char(d.till_time,'FMHH12:MI am'),
  case when d.pickup then case d.kind when 'drive' then 'We bring the vehicle to: ' else 'We collect it from and bring it back to: ' end||d.address end,case d.kind when 'drive' then 'Please keep your driving licence with you.' end,'Reply here if you need another time.'));
end $$;
-- Test drives done in this period, and how many of those people bought: the lead is at a won step, or accepted a quote.
create function public.drive_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date:=crm_fake.today(workspace); boss boolean;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 boss:=exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.role in ('owner','manager'));
 return (with mine as materialized(select d.kind,d.state,d.lead_id,d.title,case when boss and d.worker is not null then coalesce(u.email::text,'Former teammate') end as who,
    exists(select from public.pipeline_stages s where s.tenant_id=l.tenant_id and s.name=l.stage and s.outcome='won') or exists(select from crm_fake.quotes q where q.tenant_id=l.tenant_id and q.lead_id=l.id and q.state='accepted') as bought
   from crm_fake.drives d join public.leads l on l.tenant_id=d.tenant_id and l.id=d.lead_id and public.visible_lead(workspace,l.assigned) left join public.memberships m on m.tenant_id=d.tenant_id and m.user_id=d.worker and m.active left join auth.users u on u.id=m.user_id where d.tenant_id=workspace and d.day between today-(days-1) and today),
  drove as (select * from mine m where m.kind='drive' and m.state='done'),
  sums as (select k.kind,k.name,count(distinct d.lead_id) as people,count(distinct d.lead_id) filter(where d.bought) as bought from drove d cross join lateral (values('models',d.title),('staff',d.who)) k(kind,name) where k.name is not null group by k.kind,k.name),
  ranked as (select s.*,row_number() over(partition by s.kind order by s.people desc,s.name) as at from sums s)
  select jsonb_build_object('people',(select count(distinct d.lead_id) from drove d),'bought',(select count(distinct d.lead_id) from drove d where d.bought),'missed',(select count(*) from mine m where m.kind='drive' and m.state='missed'),'services',(select count(*) from mine m where m.kind='service' and m.state='done'))
   ||(select jsonb_object_agg(g.kind,(select coalesce(jsonb_agg(jsonb_build_object('name',r.name,'people',r.people,'bought',r.bought) order by r.at),'[]') from ranked r where r.kind=g.kind and r.at<=20)) from (values('models'),('staff')) g(kind)));
end $$;
-- Functions of 110, with vehicles and drives added.
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('courses',true,1),('applications',true,2),('people',true,3),('services',true,4),('vehicles',true,5),('packages',true,6),('rooms',true,7),('visits',true,8),('drives',true,9),('memberships',true,10),('quotes',true,11),('bookings',true,12),('jobs',true,13),('payments',true,14),('offers',true,15),('products',true,16),('orders',true,17),('ads',false,18),('assistant',false,19)
$$;
create or replace function public.section_use(workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return jsonb_build_object('products',(select count(*) from public.products p where p.tenant_id=workspace and p.parent_id is null),
  'orders',(select count(*) from public.orders o where o.tenant_id=workspace and o.state not in ('delivered','cancelled','returned')),
  'carts',(select count(*) from crm_fake.carts c where c.tenant_id=workspace and c.state='open'),
  'automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type' in ('cart','order')),
  'forms',(select count(*) from crm_fake.ad_forms a where a.tenant_id=workspace and a.enabled),
  'answers',exists(select from crm_fake.assistant_settings a where a.tenant_id=workspace and a.mode<>'off'),
  'units',(select count(*) from crm_fake.items u where u.tenant_id=workspace and u.kind='unit'),
  'dues',(select count(*) from crm_fake.dues d where d.tenant_id=workspace and d.cancelled_at is null and crm_fake.due_paid(workspace,d.id)<d.amount),
  'visits',(select count(*) from crm_fake.visits a where a.tenant_id=workspace and a.state='planned' and a.ends>clock_timestamp()),
  'visit_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='visit'),
  'due_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='payment'),
  'application_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='application'),
  'offers',(select count(*) from crm_fake.offers o where o.tenant_id=workspace and o.stopped_at is null and o.ends_on>=crm_fake.today(workspace)),
  'applications',(select count(*) from crm_fake.applications a where a.tenant_id=workspace and a.state in ('applied','documents','offered')),
  'courses',(select count(*) from crm_fake.items c where c.tenant_id=workspace and c.kind='course'),
  'services',(select count(*) from crm_fake.items c where c.tenant_id=workspace and c.kind='service'),
  'vehicles',(select count(*) from crm_fake.vehicles v where v.tenant_id=workspace),
  'drives',(select count(*) from crm_fake.drives d where d.tenant_id=workspace and d.state='planned' and d.day>=crm_fake.today(workspace)),
  'bookings',(select count(*) from crm_fake.bookings b where b.tenant_id=workspace and (b.state in ('booked','running') or b.state='hold' and b.held_until>clock_timestamp())),
  'stays',(select count(*) from crm_fake.stays s where s.tenant_id=workspace and (s.state in ('booked','arrived') or s.state='hold' and s.held_until>clock_timestamp())),
  'packages',(select count(*) from crm_fake.packages p where p.tenant_id=workspace),
  'jobs',(select count(*) from crm_fake.site_jobs j where j.tenant_id=workspace and j.state in ('planned','on_way','working')),
  'quotes',(select count(*) from crm_fake.quotes q where q.tenant_id=workspace and q.state in ('draft','sent')),
  'memberships',(select count(*) from crm_fake.passes a where a.tenant_id=workspace and a.cancelled_at is null and a.ends_on>=crm_fake.today(workspace)),
  'membership_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='membership'),
  'people',(select count(*) from crm_fake.people p where p.tenant_id=workspace),
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
end $$;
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'jobs',crm_fake.jobs_of(workspace,lead),'stays',crm_fake.stays_of(workspace,lead),'bookings',crm_fake.bookings_of(workspace,lead),'drives',crm_fake.drives_of(workspace,lead),'payments',crm_fake.dues_of(workspace,lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
do $$ declare f text; begin
 foreach f in array array['list_vehicles(uuid)','save_vehicle(uuid,uuid,integer,text,jsonb,jsonb,integer)','remove_vehicle(uuid,uuid,integer)','send_vehicle(uuid,uuid,uuid,uuid)','list_drives(uuid,text,boolean,integer)','lead_drives(uuid,uuid)','drive_times(uuid,uuid,date,uuid)','save_drive(uuid,uuid,integer,uuid,text,uuid,text,uuid,date,time,time,boolean,text,text)','move_drive(uuid,uuid,integer,text)','send_drive(uuid,uuid,uuid,uuid,integer)','drive_report(uuid,integer)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
