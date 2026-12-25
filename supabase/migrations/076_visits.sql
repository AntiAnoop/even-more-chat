-- The shared calendar (ADR 014). First use: site visits. Appointments of clinics and salons come later on the same tables.
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('visits',true,1),('products',true,2),('orders',true,3),('ads',false,4),('assistant',false,5)
$$;
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','visits','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,'visits',true,1 from public.tenants t where t.closed_at is null and t.category='realestate' on conflict do nothing;

create table crm_fake.visit_settings(
 tenant_id uuid primary key references public.tenants(id), days integer[] not null check(cardinality(days) between 1 and 7 and days<@array[1,2,3,4,5,6,7]),
 opens integer not null check(opens between 0 and 1425 and opens%15=0), closes integer not null check(closes between 15 and 1440 and closes%15=0), minutes integer not null check(minutes in (15,30,45,60,90,120,180,240)),
 remind_hours integer not null check(remind_hours between 1 and 72), check(opens::bigint+minutes<=closes));
create table crm_fake.visits(
 tenant_id uuid not null references public.tenants(id), id uuid not null, lead_id uuid not null,
 -- The project, when there is one. place keeps its name, also after the project was removed.
 item_id uuid, place text not null check(length(place) between 1 and 80 and place=btrim(place) and place !~ '[[:cntrl:]]'),
 host uuid not null, starts timestamptz not null, ends timestamptz not null, note text not null default '' check(length(note)<=500),
 state text not null default 'planned' check(state in ('planned','done','missed','cancelled')),
 set_at timestamptz not null default clock_timestamp(), reminded timestamptz, version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,item_id) references crm_fake.items(tenant_id,id),
 check(ends>starts and ends<=starts+interval '4 hours' and extract(epoch from starts)::bigint%900=0 and extract(epoch from ends)::bigint%900=0));
create index visits_when on crm_fake.visits(tenant_id,starts); create index visits_lead on crm_fake.visits(tenant_id,lead_id); create index visits_item on crm_fake.visits(tenant_id,item_id) where item_id is not null;
create index visits_soon on crm_fake.visits(starts) where state='planned';
-- Each quarter of an hour of a planned visit. The key is what makes a double booking impossible: one person, one quarter, one visit.
create table crm_fake.visit_times(
 tenant_id uuid not null, host uuid not null, at timestamptz not null, visit_id uuid not null, primary key(tenant_id,host,at),
 foreign key(tenant_id,visit_id) references crm_fake.visits(tenant_id,id) on delete cascade);
create index visit_times_of on crm_fake.visit_times(tenant_id,visit_id);
-- What happened, and what an automation can start from. starts: the time that was true then.
create table crm_fake.visit_events(
 tenant_id uuid not null, id uuid not null default gen_random_uuid(), visit_id uuid not null, kind text not null check(kind in ('booked','moved','soon','done','missed','cancelled')),
 starts timestamptz not null, at timestamptz not null default clock_timestamp(), primary key(tenant_id,id), foreign key(tenant_id,visit_id) references crm_fake.visits(tenant_id,id) on delete cascade);
create index visit_events_of on crm_fake.visit_events(tenant_id,visit_id);
do $$ declare t text; begin
 foreach t in array array['visit_settings','visits','visit_times','visit_events'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create trigger section_open before insert on crm_fake.visits for each row execute function crm_fake.refuse_hidden('visits');
alter table crm_fake.automation_events drop constraint automation_events_kind_check;
alter table crm_fake.automation_events add constraint automation_events_kind_check check(kind in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit'));

-- Merging moves the visits to the lead that stays. Erasing removes them.
create function crm_fake.release_visits() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if keep is not null then update crm_fake.visits set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else delete from crm_fake.visits where tenant_id=old.tenant_id and lead_id=old.id; end if;
 return old;
end $$;
create trigger release_visits before delete on public.leads for each row execute function crm_fake.release_visits();
-- A project with planned visits stays. Otherwise its past visits keep only its name.
create function crm_fake.release_places() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from crm_fake.visits a where a.tenant_id=old.tenant_id and a.item_id=old.id and a.state='planned' and a.ends>clock_timestamp()) then raise exception 'visits_planned' using errcode='VS002'; end if;
 update crm_fake.visits set item_id=null where tenant_id=old.tenant_id and item_id=old.id;
 return old;
end $$;
create trigger release_places before delete on crm_fake.items for each row when (old.kind='project') execute function crm_fake.release_places();

-- A person of the team who can see this lead, by the same rule as visible_lead.
create function crm_fake.may_host(w uuid,lead uuid,member uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.leads l join public.memberships m on m.tenant_id=w and m.user_id=member and m.active and m.role in ('owner','manager','agent') where l.tenant_id=w and l.id=lead
  and (m.role='owner' or m.sees_all or m.role='agent' and l.assigned=member or m.role='manager' and exists(select from public.memberships a where a.tenant_id=w and a.user_id=l.assigned and a.active and a.team=m.team)))
$$;
create function crm_fake.visit_rules(w uuid) returns crm_fake.visit_settings language sql stable set search_path='' as $$
 select coalesce((select s from crm_fake.visit_settings s where s.tenant_id=w),row(w,array[1,2,3,4,5,6,7],600,1080,60,24)::crm_fake.visit_settings)
$$;
create function crm_fake.visit_row(a crm_fake.visits) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'version',a.version,'lead_id',a.lead_id,'lead_name',l.name,'project',a.item_id,'place',coalesce(p.name,a.place),'map',p.details->>'map','host',a.host,'mine',a.host=auth.uid(),
  -- As everywhere, agents see what a colleague does and not the address.
  'host_name',case when exists(select from public.memberships v where v.tenant_id=a.tenant_id and v.user_id=auth.uid() and v.active and v.role in ('owner','manager')) or a.host=auth.uid() then u.email else coalesce(m.role,'former member') end,
  'host_active',coalesce(m.active,false),'starts',a.starts,'ends',a.ends,'note',a.note,'state',a.state)
 from public.leads l left join crm_fake.items p on p.tenant_id=a.tenant_id and p.id=a.item_id left join auth.users u on u.id=a.host left join public.memberships m on m.tenant_id=a.tenant_id and m.user_id=a.host
 where l.tenant_id=a.tenant_id and l.id=a.lead_id
$$;
create function crm_fake.visits_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('place',a.place,'starts',a.starts,'ends',a.ends,'state',a.state,'note',a.note) order by a.starts,a.id),'[]') from crm_fake.visits a where a.tenant_id=w and a.lead_id=lead
$$;
-- Words for a message: the day and time that were true when the event happened, in the workspace's time zone.
create function crm_fake.visit_part(v crm_fake.visit_events,part text,lang text) returns text language sql stable set search_path='' as $$
 select case part
  when 'day' then case when lang like 'hi%' then (array['सोमवार','मंगलवार','बुधवार','गुरुवार','शुक्रवार','शनिवार','रविवार'])[extract(isodow from t.at)::integer]||', '||extract(day from t.at)||' '||(array['जनवरी','फ़रवरी','मार्च','अप्रैल','मई','जून','जुलाई','अगस्त','सितंबर','अक्टूबर','नवंबर','दिसंबर'])[extract(month from t.at)::integer]
   else (array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'])[extract(isodow from t.at)::integer]||', '||extract(day from t.at)||' '||(array['January','February','March','April','May','June','July','August','September','October','November','December'])[extract(month from t.at)::integer] end
  when 'time' then to_char(t.at,'FMHH12:MI')||case when extract(hour from t.at)<12 then ' am' else ' pm' end
  when 'place' then coalesce(p.name,a.place) when 'address' then coalesce(p.details->>'address',p.details->>'area') when 'map' then p.details->>'map' end
 from crm_fake.visits a join lateral (select v.starts at time zone z.time_zone as at from public.tenants z where z.id=a.tenant_id) t on true left join crm_fake.items p on p.tenant_id=a.tenant_id and p.id=a.item_id
 where a.tenant_id=v.tenant_id and a.id=v.visit_id
$$;
create function crm_fake.visit_happened(a crm_fake.visits,what text) returns void language plpgsql set search_path='' as $$
declare e uuid:=gen_random_uuid();
begin
 insert into crm_fake.visit_events(tenant_id,id,visit_id,kind,starts) values(a.tenant_id,e,a.id,what,a.starts);
 perform crm_fake.raise_event(a.tenant_id,e,'visit',a.lead_id,what);
end $$;
create function crm_fake.take_times(a crm_fake.visits) returns void language plpgsql set search_path='' as $$
begin
 insert into crm_fake.visit_times(tenant_id,host,at,visit_id) select a.tenant_id,a.host,q,a.id from generate_series(a.starts,a.ends-interval '15 minutes',interval '15 minutes') q order by q;
exception when unique_violation then raise exception 'time_taken' using errcode='VS001';
end $$;
create function crm_fake.visit_time_ok(starts timestamptz,minutes integer) returns boolean language sql stable set search_path='' as $$
 select coalesce(isfinite(starts) and minutes in (15,30,45,60,90,120,180,240) and starts>clock_timestamp() and starts<clock_timestamp()+interval '1 year' and extract(epoch from starts)%900=0,false)
$$;
-- Once for each visit and time, when it comes near. Not for one that was made later than that: its confirmation has just gone.
create function crm_fake.visit_reminders() returns integer language plpgsql set search_path='' as $$
declare a crm_fake.visits; n integer:=0;
begin
 for a in select x.* from crm_fake.visits x join public.tenants t on t.id=x.tenant_id and t.closed_at is null where x.state='planned' and x.starts>clock_timestamp() and x.starts<=clock_timestamp()+interval '72 hours'
   and x.starts<=clock_timestamp()+make_interval(hours=>(crm_fake.visit_rules(x.tenant_id)).remind_hours) and x.reminded is distinct from x.starts order by x.starts,x.id limit 200 for update of x skip locked loop
   update crm_fake.visits x set reminded=x.starts where x.tenant_id=a.tenant_id and x.id=a.id;
   if a.set_at<a.starts-make_interval(hours=>(crm_fake.visit_rules(a.tenant_id)).remind_hours) then perform crm_fake.visit_happened(a,'soon'); n:=n+1; end if;
 end loop;
 return n;
end $$;

create function public.visit_setup(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('days',s.days,'opens',s.opens,'closes',s.closes,'minutes',s.minutes,'remind_hours',s.remind_hours,'time_zone',t.time_zone) from public.tenants t cross join lateral crm_fake.visit_rules(t.id) s where t.id=workspace);
end $$;
-- opens and closes in minutes after midnight.
create function public.save_visit_setup(workspace uuid,days integer[],opens integer,closes integer,minutes integer,remind_hours integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 if days is null or cardinality(days) not between 1 and 7 or array_ndims(days)<>1 then raise invalid_parameter_value; end if;
 if opens is null or closes is null or minutes is null or remind_hours is null or array_position(days,null) is not null or (select count(distinct d)<>count(*) from unnest(days) d) then raise invalid_parameter_value; end if;
 insert into crm_fake.visit_settings as s values(workspace,(select array_agg(d order by d) from unnest(days) d),opens,closes,minutes,remind_hours)
 on conflict(tenant_id) do update set days=excluded.days,opens=excluded.opens,closes=excluded.closes,minutes=excluded.minutes,remind_hours=excluded.remind_hours;
exception when check_violation then raise invalid_parameter_value;
end $$;
-- Who can take this visit. The lead's own agent comes first.
create function public.visit_hosts(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare boss boolean;
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 select m.role in ('owner','manager') into boss from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid();
 return (select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',case when boss or m.user_id=auth.uid() then u.email else m.role end,'mine',m.user_id=auth.uid()) order by (m.user_id=l.assigned) desc nulls last,m.user_id=auth.uid() desc,u.email),'[]')
  from public.leads l join public.memberships m on m.tenant_id=workspace join auth.users u on u.id=m.user_id where l.tenant_id=workspace and l.id=lead and crm_fake.may_host(workspace,lead,m.user_id));
end $$;
-- Free times of one person on one day, within visiting hours. moving: a visit whose own time counts as free.
create function public.visit_slots(workspace uuid,lead uuid,host uuid,day date,moving uuid) returns timestamptz[] language plpgsql stable security definer set search_path='' as $$
declare s crm_fake.visit_settings; zone text;
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) or not crm_fake.may_host(workspace,lead,host) then raise insufficient_privilege; end if;
 if day is null or day not between current_date-1 and current_date+366 then raise invalid_parameter_value; end if;
 s:=crm_fake.visit_rules(workspace); select t.time_zone into zone from public.tenants t where t.id=workspace;
 if not extract(isodow from day)::integer=any(s.days) then return '{}'; end if;
 return (select coalesce(array_agg(x.at order by x.at),'{}') from (select day::timestamp+make_interval(mins=>q) as local_start,(day::timestamp+make_interval(mins=>q)) at time zone zone as at from generate_series(s.opens,s.closes-s.minutes,least(s.minutes,30)) q) x
  where x.at at time zone zone=x.local_start
    and (x.at+make_interval(mins=>s.minutes)) at time zone zone=x.local_start+make_interval(mins=>s.minutes)
    and crm_fake.visit_time_ok(x.at,s.minutes) and not exists(select from crm_fake.visit_times b where b.tenant_id=workspace and b.host=visit_slots.host and b.at>=x.at and b.at<x.at+make_interval(mins=>s.minutes) and b.visit_id is distinct from moving));
end $$;
-- Visits of leads this person may see. waiting: over, and nobody said how it went.
create function public.list_visits(workspace uuid,first_day date,day_count integer,only_mine boolean) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare zone text; low timestamptz; high timestamptz;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if first_day is null or day_count is null or day_count not between 1 and 42 or only_mine is null or first_day not between date '2020-01-01' and date '2100-01-01' then raise invalid_parameter_value; end if;
 select t.time_zone into zone from public.tenants t where t.id=workspace;
 low:=first_day::timestamp at time zone zone; high:=(first_day+day_count)::timestamp at time zone zone;
 return jsonb_build_object('time_zone',zone,
  'visits',(select coalesce(jsonb_agg(crm_fake.visit_row(a) order by a.starts,a.id),'[]') from (select x.* from crm_fake.visits x join public.leads l on l.tenant_id=workspace and l.id=x.lead_id
    where x.tenant_id=workspace and x.starts>=low and x.starts<high and (not only_mine or x.host=auth.uid()) and public.visible_lead(workspace,l.assigned) order by x.starts,x.id limit 500) a),
  'waiting',(select coalesce(jsonb_agg(crm_fake.visit_row(a) order by a.starts desc,a.id),'[]') from (select x.* from crm_fake.visits x join public.leads l on l.tenant_id=workspace and l.id=x.lead_id
    where x.tenant_id=workspace and x.state='planned' and x.ends<=clock_timestamp() and (not only_mine or x.host=auth.uid()) and public.visible_lead(workspace,l.assigned) order by x.starts desc,x.id limit 50) a));
end $$;
create function public.lead_visits(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.visit_row(a) order by a.starts desc,a.id),'[]') from (select x.* from crm_fake.visits x where x.tenant_id=workspace and x.lead_id=lead order by x.starts desc,x.id limit 50) a);
end $$;

create function public.book_visit(workspace uuid,visit uuid,lead uuid,project uuid,place text,host uuid,starts timestamptz,minutes integer,note text) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits; spot text:=nullif(btrim(place),''); words text:=btrim(coalesce(note,''),E' \t\r\n');
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 perform public.require_lead_editor(workspace,lead);
 select * into a from crm_fake.visits x where x.tenant_id=workspace and x.id=visit;
 -- Sent again after a lost answer.
 if found then
   if a.lead_id=lead and a.created_by=auth.uid() and a.version=0 and a.host=book_visit.host and a.starts=book_visit.starts and a.item_id is not distinct from project then return; end if;
   raise exception 'refresh_required';
 end if;
 if visit is null or not crm_fake.visit_time_ok(starts,minutes) or length(words)>500 or not crm_fake.plain(spot,80) then raise invalid_parameter_value; end if;
 if not crm_fake.may_host(workspace,lead,host) then raise exception 'refresh_required'; end if;
 if project is not null then
   select i.name into spot from crm_fake.items i where i.tenant_id=workspace and i.id=project and i.kind='project' for share;
   if not found then raise exception 'refresh_required'; end if;
 end if;
 if spot is null then raise invalid_parameter_value; end if;
 insert into crm_fake.visits(tenant_id,id,lead_id,item_id,place,host,starts,ends,note,created_by) values(workspace,visit,lead,project,spot,host,starts,starts+make_interval(mins=>minutes),words,auth.uid()) returning * into a;
 perform crm_fake.take_times(a); perform crm_fake.visit_happened(a,'booked');
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details','Visit booked: '||spot);
end $$;
-- The visit, locked after everything its messages need. Whatever was still waiting to be sent about the old time is taken back.
create function crm_fake.own_visit(w uuid,visit uuid,expected integer) returns crm_fake.visits language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits; person uuid;
begin
 if not crm_fake.shop_member(w) then raise insufficient_privilege; end if;
 perform 1 from crm_fake.numbers n where n.tenant_id=w order by n.phone for update;
 perform crm_fake.end_event_runs(w,e.id,'visit_changed') from (select v.id from crm_fake.visit_events v where v.tenant_id=w and v.visit_id=visit order by v.at,v.id) e;
 select x.lead_id into person from crm_fake.visits x where x.tenant_id=w and x.id=visit;
 perform public.require_lead_editor(w,person);
 select * into a from crm_fake.visits x where x.tenant_id=w and x.id=visit for update;
 if a.id is null or expected is null or a.version<>expected or a.lead_id<>person then raise exception 'refresh_required'; end if;
 return a;
end $$;
create function public.move_visit(workspace uuid,visit uuid,expected integer,host uuid,starts timestamptz,minutes integer) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits:=crm_fake.own_visit(workspace,visit,expected);
begin
 if a.state<>'planned' or not crm_fake.visit_time_ok(starts,minutes) then raise invalid_parameter_value; end if;
 if not crm_fake.may_host(workspace,a.lead_id,host) then raise exception 'refresh_required'; end if;
 delete from crm_fake.visit_times t where t.tenant_id=workspace and t.visit_id=visit;
 update crm_fake.visits x set host=move_visit.host,starts=move_visit.starts,ends=move_visit.starts+make_interval(mins=>minutes),set_at=clock_timestamp(),version=x.version+1 where x.tenant_id=workspace and x.id=visit returning * into a;
 perform crm_fake.take_times(a); perform crm_fake.visit_happened(a,'moved');
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,a.lead_id,auth.uid(),'details','Visit moved: '||a.place);
end $$;
-- done and missed only once it has started. A wrong tap can be corrected between those two.
create function public.end_visit(workspace uuid,visit uuid,expected integer,next_state text) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits:=crm_fake.own_visit(workspace,visit,expected);
begin
 if next_state is null or not (next_state='cancelled' and a.state='planned' or next_state in ('done','missed') and a.state in ('planned','done','missed') and a.state<>next_state and a.starts<=clock_timestamp()) then raise invalid_parameter_value; end if;
 delete from crm_fake.visit_times t where t.tenant_id=workspace and t.visit_id=visit;
 update crm_fake.visits x set state=next_state,version=x.version+1 where x.tenant_id=workspace and x.id=visit returning * into a;
 perform crm_fake.visit_happened(a,next_state);
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,a.lead_id,auth.uid(),'details',case next_state when 'done' then 'Visit done: ' when 'missed' then 'Visit missed: ' else 'Visit cancelled: ' end||a.place);
end $$;
-- The day, time and way to a planned visit, as an ordinary reply in the chat of that lead.
create function public.send_visit(workspace uuid,thread uuid,request uuid,visit uuid) returns text language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits; body text; sent text; e crm_fake.visit_events;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or visit is null then raise invalid_parameter_value; end if;
 select x.* into a from crm_fake.visits x join crm_fake.threads h on h.tenant_id=workspace and h.id=thread and h.lead_id=x.lead_id where x.tenant_id=workspace and x.id=visit;
 if a.id is null then raise exception 'refresh_required'; end if;
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when strpos(sent,'Your visit: '||a.place)=1 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if a.state<>'planned' or a.starts<=clock_timestamp() then raise exception 'refresh_required'; end if;
 e.tenant_id:=workspace; e.visit_id:=visit; e.starts:=a.starts;
 body:=concat_ws(E'\n','Your visit: '||a.place,crm_fake.visit_part(e,'day','en')||', '||crm_fake.visit_part(e,'time','en'),crm_fake.visit_part(e,'address','en'),crm_fake.visit_part(e,'map','en'));
 return public.demo_reply(workspace,thread,request,body);
end $$;

-- From here: functions from before, each with visits added.
create or replace function crm_fake.valid_graph(w uuid, graph jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 if t->>'type'='tag' and not coalesce(length(btrim(t->>'tag')) between 1 and 30 and t->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
 if t->>'type'='form' and nullif(t->>'form','') is not null and not exists(select from crm_fake.ad_forms f where f.tenant_id=w and f.id::text=t->>'form') then return false; end if;
 if t->>'type'='order' and nullif(t->>'status','') is not null and t->>'status' not in ('new','confirmed','packed','shipped','delivered','cancelled','returned') then return false; end if;
 if t->>'type'='visit' and nullif(t->>'status','') is not null and t->>'status' not in ('booked','moved','soon','done','missed','cancelled') then return false; end if;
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
   and (e.kind not in ('order','visit') or nullif(v.graph->'trigger'->>'status','') is null or v.graph->'trigger'->>'status'=e.body)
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
create or replace function crm_fake.order_part(w uuid,event uuid,part text,lang text) returns text language sql stable set search_path='' as $$
 select coalesce((select case part when 'number' then o.number::text when 'items' then crm_fake.line_text(w,o.id) when 'total' then crm_fake.rupees(o.total) when 'state' then crm_fake.state_words(e.detail,lang) when 'tracking' then o.tracking end
   from public.order_events e join public.orders o on o.tenant_id=e.tenant_id and o.id=e.order_id where e.tenant_id=w and e.id=event),
  (select case part when 'items' then crm_fake.cart_text(c.items) when 'total' then crm_fake.rupees(c.total) when 'link' then c.link end from crm_fake.carts c where c.tenant_id=w and c.id=event),
  (select crm_fake.visit_part(v,part,lang) from crm_fake.visit_events v where v.tenant_id=w and v.id=event))
$$;
create or replace function crm_fake.require_order_start(graph jsonb) returns void language plpgsql immutable set search_path='' as $$
begin
 if exists(select from jsonb_array_elements(graph->'steps') s cross join jsonb_each(case when s->>'type'='template' then s->'mapping' else '{}' end) m where m.value->>'from'='order'
   and not case graph->'trigger'->>'type' when 'order' then m.value->>'part' in ('number','items','total','state','tracking') when 'cart' then m.value->>'part' in ('items','total','link') when 'visit' then m.value->>'part' in ('day','time','place','address','map') else false end) then raise invalid_parameter_value; end if;
end $$;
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
     when 'order' then coalesce(rule->>'part','') in ('number','items','total','state','tracking','link','day','time','place','address','map')
     when 'field' then exists(select from public.lead_fields f where f.tenant_id=w and f.id::text=rule->>'field') end,false) then return false; end if;
 end loop;
 return true;
end $function$;
create or replace function crm_fake.template_refusal(why text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select 'Template not sent: '||case why when 'turned_off' then 'the automation was turned off' when 'no_lead' then 'this conversation is not linked to a lead'
  when 'opted_out' then 'the customer opted out' when 'no_phone' then 'the lead has no phone number' when 'phone_changed' then 'the phone number changed'
  when 'no_consent' then 'no marketing permission is recorded' when 'access_changed' then 'the author lost access to this lead'
  when 'template_unavailable' then 'the template is no longer approved' when 'template_changed' then 'the template changed after publishing. Publish again to use it'
  when 'human_replied' then 'a person replied' when 'number_off' then 'no WhatsApp number is turned on' when 'chat_busy' then 'another automation is active in this chat'
  when 'missing_data' then 'the lead has no value for part of the message' when 'same_phone' then 'this automation already sent it to this phone number today' when 'too_long' then 'the message is too long with this lead''s details'
  when 'bought' then 'the customer already bought' when 'cart_emptied' then 'the cart was emptied' when 'order_cancelled' then 'the order was cancelled' when 'order_returned' then 'the order was returned'
  when 'visit_changed' then 'the visit was changed, cancelled or is over'
  when 'paused' then 'sending is paused for this workspace' when 'closed' then 'this workspace is closed'
  else 'daily limit reached' end
$function$;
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
 if why is null then select 'order_'||o.state into why from public.order_events v join public.orders o on o.tenant_id=v.tenant_id and o.id=v.order_id where v.tenant_id=w and v.id=x.event_id and o.state in ('cancelled','returned') and v.detail<>o.state; end if;
 -- A visit that was moved, cancelled or has started: the day and time in this message are no longer news.
 if why is null then select 'visit_changed' into why from crm_fake.visit_events v join crm_fake.visits a on a.tenant_id=v.tenant_id and a.id=v.visit_id where v.tenant_id=w and v.id=x.event_id
   and (v.kind in ('booked','moved','soon') and (a.state<>'planned' or a.starts<>v.starts or a.starts<=clock_timestamp()) or v.kind in ('done','missed','cancelled') and a.state<>v.kind); end if;
 if why is not null then return why; end if;
 select * into t from public.templates where tenant_id=w and id=(s->>'template')::uuid;
 msg:=crm_fake.template_message(t,crm_fake.fill_order(w,x.event_id,s->'mapping',t.language),lead);
 if msg is null then return 'missing_data'; elsif length(msg)>1024 then return 'too_long'; end if;
 perform pg_advisory_xact_lock(7021,hashtext('outbound'));
 -- Two leads can share a number, and merging leads joins their runs. One person gets this template once a day.
 -- Order updates are different news each time, and one change of an order starts an automation once.
 if not exists(select from public.order_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.visit_events v where v.tenant_id=w and v.id=x.event_id) and exists(select from crm_fake.outbound_intents o join crm_fake.runs r on r.tenant_id=o.tenant_id and r.id=o.run_id
   where o.tenant_id=w and o.phone=lead.phone and o.template_id=t.id and o.state<>'cancelled' and r.id<>x.id and r.workflow_id=x.workflow_id
   and o.created_at>clock_timestamp()-interval '24 hours') then return 'same_phone'; end if;
 -- As campaigns, leave a fifth of the daily limit so people can still reply.
 if crm_fake.campaign_units(w)<1 or crm_fake.reserve(w,'outbound',e,1)<>'reserved' then return 'limit'; end if;
 insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body,run_id,template_id,lead_id,phone) values(w,e,chat,msg,x.id,t.id,lead.id,lead.phone);
 -- The run now belongs to that conversation, so a person's reply there stops it.
 update crm_fake.runs set thread_id=coalesce(chat,thread_id) where tenant_id=w and id=x.id;
 return 'queued';
end $function$;
create or replace function crm_fake.end_event_runs(w uuid,event uuid,why text) returns void language plpgsql set search_path='' as $$
declare r record; item record;
begin
 -- Runs, messages and people first, because giving units back locks the shared limit, which is always last (075).
 perform 1 from crm_fake.runs x where x.tenant_id=w and x.event_id=event order by x.id for update;
 perform 1 from public.leads l where l.tenant_id=w and l.id in (select x.lead_id from crm_fake.runs x where x.tenant_id=w and x.event_id=event) order by l.id for update;
 update crm_fake.automation_events e set done_at=clock_timestamp() where e.tenant_id=w and e.id=event and e.done_at is null;
 for r in select x.id from crm_fake.runs x where x.tenant_id=w and x.event_id=event and x.state in ('ready','waiting','asking') order by x.id for update loop
   perform crm_fake.end_run(w,r.id,'stopped',why);
   insert into crm_fake.run_log(tenant_id,run_id,detail) values(w,r.id,case why when 'bought' then 'The customer already bought' when 'cart_emptied' then 'The cart was emptied' when 'order_cancelled' then 'The order was cancelled' when 'visit_changed' then 'The visit was changed' else 'The order was returned' end);
 end loop;
 -- A message locked by the sender is already leaving.
 for item in select o.id,o.run_id from crm_fake.outbound_intents o join crm_fake.runs x on x.tenant_id=o.tenant_id and x.id=o.run_id where o.tenant_id=w and x.event_id=event and o.state='queued' order by o.id for update of o skip locked loop
   if crm_fake.resolve_capacity(w,'outbound',item.id,'released')<>'released' then raise exception 'reservation_mismatch'; end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=w and id=item.id;
   insert into crm_fake.run_log(tenant_id,run_id,detail) values(w,item.run_id,case why when 'bought' then 'Message not sent: the customer already bought' when 'cart_emptied' then 'Message not sent: the cart was emptied'
     when 'order_cancelled' then 'Message not sent: the order was cancelled' when 'visit_changed' then 'Message not sent: the visit was changed' else 'Message not sent: the order was returned' end);
 end loop;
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead));
end $function$;
create or replace function public.section_use(workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return jsonb_build_object('products',(select count(*) from public.products p where p.tenant_id=workspace),
  'orders',(select count(*) from public.orders o where o.tenant_id=workspace and o.state not in ('delivered','cancelled','returned')),
  'carts',(select count(*) from crm_fake.carts c where c.tenant_id=workspace and c.state='open'),
  'automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type' in ('cart','order')),
  'forms',(select count(*) from crm_fake.ad_forms a where a.tenant_id=workspace and a.enabled),
  'answers',exists(select from crm_fake.assistant_settings a where a.tenant_id=workspace and a.mode<>'off'),
  'units',(select count(*) from crm_fake.items u where u.tenant_id=workspace and u.kind='unit'),
  'visits',(select count(*) from crm_fake.visits a where a.tenant_id=workspace and a.state='planned' and a.ends>clock_timestamp()),
  'visit_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='visit'),
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
end $$;

do $$ declare f text; begin
 foreach f in array array['visit_setup(uuid)','save_visit_setup(uuid,integer[],integer,integer,integer,integer)','visit_hosts(uuid,uuid)','visit_slots(uuid,uuid,uuid,date,uuid)','list_visits(uuid,date,integer,boolean)','lead_visits(uuid,uuid)',
  'book_visit(uuid,uuid,uuid,uuid,text,uuid,timestamptz,integer,text)','move_visit(uuid,uuid,integer,uuid,timestamptz,integer)','end_visit(uuid,uuid,integer,text)','send_visit(uuid,uuid,uuid,uuid)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
