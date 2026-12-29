-- Hotel rooms (ADR 014): kinds of room, how many there are, a price for each night by season, and stays that never take more rooms than there are.
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','courses','applications','people','services','packages','rooms','visits','memberships','quotes','jobs','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,'rooms',true,1 from public.tenants t where t.closed_at is null and t.category='travel' on conflict do nothing;
create table crm_fake.rooms(
 tenant_id uuid not null references public.tenants(id), id uuid not null, name text not null check(length(name) between 1 and 60 and name=btrim(name) and name !~ '[[:cntrl:]]'),
 total integer not null check(total between 1 and 999), guests integer not null check(guests between 1 and 20), price bigint not null check(price between 0 and 10000000000), about text check(length(about) between 1 and 300),
 -- [{name,from,to,price}]: both days are included, and seasons never overlap. Any other night costs price.
 seasons jsonb not null default '[]' check(jsonb_typeof(seasons)='array'), version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create unique index rooms_named on crm_fake.rooms(tenant_id,lower(name));
create table crm_fake.stays(
 tenant_id uuid not null references public.tenants(id), id uuid not null, number bigint not null, lead_id uuid not null, room_id uuid, room_name text not null check(length(room_name) between 1 and 60),
 -- The last night is the one before leaves.
 arrives date not null, leaves date not null, count integer not null check(count between 1 and 50), guests integer not null check(guests between 1 and 500), total bigint not null check(total between 0 and 1000000000000), note text check(length(note) between 1 and 300),
 state text not null check(state in ('hold','booked','arrived','left','cancelled')), held_until timestamptz, version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), unique(tenant_id,number), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,room_id) references crm_fake.rooms(tenant_id,id) on delete set null (room_id),
 check(leaves>arrives and leaves<=arrives+60 and arrives>=date '2020-01-01' and leaves<=date '2100-01-01'), check((state='hold')=(held_until is not null)));
create index stays_room on crm_fake.stays(tenant_id,room_id,arrives) where state in ('hold','booked','arrived'); create index stays_lead on crm_fake.stays(tenant_id,lead_id); create index stays_when on crm_fake.stays(tenant_id,arrives,id);
do $$ declare t text; begin
 foreach t in array array['rooms','stays'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
  execute format('create trigger section_open before insert on crm_fake.%I for each row execute function crm_fake.refuse_hidden(''rooms'')',t);
 end loop;
end $$;
alter table crm_fake.dues add column stay_id uuid, add foreign key(tenant_id,stay_id) references crm_fake.stays(tenant_id,id) on delete set null (stay_id);
create index dues_stays on crm_fake.dues(tenant_id,stay_id) where stay_id is not null;
create function crm_fake.release_stays() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.stays set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else delete from crm_fake.stays where tenant_id=old.tenant_id and lead_id=old.id; end if;
 return old;
end $$;
create trigger release_stays before delete on public.leads for each row execute function crm_fake.release_stays();
create function crm_fake.nights_price(r crm_fake.rooms,first date,until date) returns bigint language sql immutable set search_path='' as $$
 select sum(coalesce((select (s->>'price')::bigint from jsonb_array_elements(r.seasons) s where first+n between (s->>'from')::date and (s->>'to')::date limit 1),r.price))::bigint from generate_series(0,until-first-1) n
$$;
-- The fewest rooms free on any of these nights. A hold counts until it ends by itself.
create function crm_fake.rooms_free(r crm_fake.rooms,first date,until date,except_stay uuid) returns integer language sql stable set search_path='' as $$
 select greatest(0,r.total-coalesce(max(z.used),0))::integer from (select sum(s.count) as used from generate_series(0,until-first-1) n join crm_fake.stays s on s.tenant_id=r.tenant_id and s.room_id=r.id and first+n>=s.arrives and first+n<s.leaves
  and (s.state in ('booked','arrived') or s.state='hold' and s.held_until>clock_timestamp()) and s.id is distinct from except_stay group by n) z
$$;
create function crm_fake.stay_row(s crm_fake.stays) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',s.id,'version',s.version,'number',s.number,'lead',s.lead_id,'lead_name',l.name,'room',s.room_id,'title',s.room_name,'arrives',s.arrives,'leaves',s.leaves,'nights',s.leaves-s.arrives,'count',s.count,'guests',s.guests,'total',s.total,'note',s.note,'state',s.state,'held_until',s.held_until,'hold_over',coalesce(s.held_until<=clock_timestamp(),false),'today',crm_fake.today(s.tenant_id),
  'dues',d.dues,'can_ask',s.state in ('booked','arrived') and s.total>=100 and d.dues='[]' and crm_fake.section_on(s.tenant_id,'payments') and exists(select from crm_fake.payment_accounts x where x.tenant_id=s.tenant_id and x.enabled))
 from public.leads l cross join lateral (select coalesce(jsonb_agg(crm_fake.due_row(z) order by z.due_on,z.id),'[]') as dues from crm_fake.dues z where z.tenant_id=s.tenant_id and z.stay_id=s.id and z.kind='collect' and z.cancelled_at is null) d
 where l.tenant_id=s.tenant_id and l.id=s.lead_id
$$;
create function crm_fake.stays_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('number',s.number,'room',s.room_name,'arrives',s.arrives,'leaves',s.leaves,'rooms',s.count,'guests',s.guests,'total_paise',s.total,'currency','INR','note',s.note,'state',s.state) order by s.number),'[]') from crm_fake.stays s where s.tenant_id=w and s.lead_id=lead
$$;
create function public.list_rooms(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'version',r.version,'name',r.name,'total',r.total,'guests',r.guests,'price',r.price,'about',r.about,'seasons',r.seasons,'free_today',crm_fake.rooms_free(r,crm_fake.today(workspace),crm_fake.today(workspace)+1,null)) order by lower(r.name),r.id),'[]') from crm_fake.rooms r where r.tenant_id=workspace);
end $$;
create function public.save_room(workspace uuid,room uuid,expected integer,title text,room_total integer,room_guests integer,night_price bigint,about text,seasons jsonb) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.rooms; clean text:=btrim(title); words text:=nullif(btrim(about,E' \t\r\n'),''); x jsonb; all_of jsonb:='[]'; called text; first date; until date;
begin
 perform public.require_lead_manager(workspace);
 if room is null or clean is null or clean='' or not crm_fake.plain(clean,60) or room_total is null or room_total not between 1 and 999 or room_guests is null or room_guests not between 1 and 20 or night_price is null or night_price not between 0 and 10000000000 or length(words)>300 or words ~ '[\u0001-\u0009\u000B-\u001F\u007F]'
  or seasons is null or jsonb_typeof(seasons)<>'array' or jsonb_array_length(seasons)>12 then raise invalid_parameter_value; end if;
 for x in select v from jsonb_array_elements(seasons) v loop
  if jsonb_typeof(x)<>'object' or coalesce(x->>'from','') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' or coalesce(x->>'to','') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' or jsonb_typeof(x->'price') is distinct from 'number' or x->>'price' !~ '^[0-9]{1,10}$' then raise invalid_parameter_value; end if;
  begin first:=(x->>'from')::date; until:=(x->>'to')::date; exception when datetime_field_overflow then raise invalid_parameter_value; end;
  called:=btrim(coalesce(x->>'name',''));
  if called='' or not crm_fake.plain(called,40) or until<first or exists(select from jsonb_array_elements(all_of) o where (o->>'from')::date<=until and (o->>'to')::date>=first) then raise invalid_parameter_value; end if;
  all_of:=all_of||jsonb_build_object('name',called,'from',first,'to',until,'price',(x->>'price')::bigint);
 end loop;
 select coalesce(jsonb_agg(o order by o->>'from'),'[]') into all_of from jsonb_array_elements(all_of) o;
 perform pg_advisory_xact_lock(7109,hashtext(workspace::text));
 select * into old from crm_fake.rooms r where r.tenant_id=workspace and r.id=room for update;
 if expected is null then
  if old.id is not null then
   if old.version=0 and old.created_by=auth.uid() and (old.name,old.total,old.guests,old.price,old.about,old.seasons) is not distinct from (clean,room_total,room_guests,night_price,words,all_of) then return; end if;
   raise exception 'refresh_required';
  end if;
  if (select count(*) from crm_fake.rooms r where r.tenant_id=workspace)>=50 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.rooms(tenant_id,id,name,total,guests,price,about,seasons,created_by) values(workspace,room,clean,room_total,room_guests,night_price,words,all_of,auth.uid());
 else
  if old.id is null or old.version<>expected or not crm_fake.section_on(workspace,'rooms') then raise exception 'refresh_required'; end if;
  update crm_fake.rooms r set name=clean,total=room_total,guests=room_guests,price=night_price,about=words,seasons=all_of,version=r.version+1 where r.tenant_id=workspace and r.id=room;
 end if;
end $$;
create function public.remove_room(workspace uuid,room uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare r crm_fake.rooms;
begin
 perform public.require_lead_manager(workspace);
 select * into r from crm_fake.rooms x where x.tenant_id=workspace and x.id=room for update;
 if r.id is null or expected is null or r.version<>expected then raise exception 'refresh_required'; end if;
 if exists(select from crm_fake.stays s where s.tenant_id=workspace and s.room_id=room and s.leaves>=crm_fake.today(workspace) and (s.state in ('booked','arrived') or s.state='hold' and s.held_until>clock_timestamp())) then raise exception 'room_in_use' using errcode='RM002'; end if;
 delete from crm_fake.rooms x where x.tenant_id=workspace and x.id=room;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'room removed');
end $$;
create function public.free_rooms(workspace uuid,arrives date,leaves date,stay uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if arrives is null or leaves is null or arrives<date '2020-01-01' or leaves>date '2100-01-01' or leaves<=arrives or leaves>arrives+60 then raise invalid_parameter_value; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'guests',r.guests,'free',crm_fake.rooms_free(r,free_rooms.arrives,free_rooms.leaves,stay),'price',crm_fake.nights_price(r,free_rooms.arrives,free_rooms.leaves)) order by lower(r.name),r.id),'[]') from crm_fake.rooms r where r.tenant_id=workspace);
end $$;
create function public.list_stays(workspace uuid,stay_tab text,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date:=crm_fake.today(workspace);
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if stay_tab is null or stay_tab not in ('today','coming','here','past') or skip is null or skip not between 0 and 100000 then raise invalid_parameter_value; end if;
 return (with mine as materialized(select s as stay,s.id,s.arrives,case when s.state='arrived' then 'here' when s.state in ('left','cancelled') or s.state='hold' and s.held_until<=clock_timestamp() then 'past' when s.arrives<=today then 'today' else 'coming' end as part from crm_fake.stays s join public.leads l on l.tenant_id=s.tenant_id and l.id=s.lead_id and public.visible_lead(workspace,l.assigned) where s.tenant_id=workspace)
  select jsonb_build_object('counts',jsonb_build_object('today',count(*) filter(where m.part='today'),'coming',count(*) filter(where m.part='coming'),'here',count(*) filter(where m.part='here'),'past',count(*) filter(where m.part='past')),
   'stays',(select coalesce(jsonb_agg(crm_fake.stay_row(t.stay) order by case when stay_tab='past' then t.arrives end desc,t.arrives,t.id),'[]') from (select z.* from mine z where z.part=stay_tab order by case when stay_tab='past' then z.arrives end desc,z.arrives,z.id offset skip limit 21) t)) from mine m);
end $$;
create function public.lead_stays(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.stay_row(s) order by s.arrives desc,s.id),'[]') from (select x.* from crm_fake.stays x where x.tenant_id=workspace and x.lead_id=lead order by x.arrives desc,x.id limit 100) s);
end $$;
create function crm_fake.own_stay(w uuid,stay uuid,expected integer,other_room uuid default null) returns crm_fake.stays language plpgsql security definer set search_path='' as $$
declare s crm_fake.stays; person uuid; kind uuid;
begin
 if not crm_fake.shop_member(w) then raise insufficient_privilege; end if;
 select x.lead_id,x.room_id into person,kind from crm_fake.stays x where x.tenant_id=w and x.id=stay;
 if person is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(w,person);
 -- Always in the same order, so two people who exchange rooms never block each other.
 perform 1 from crm_fake.rooms r where r.tenant_id=w and r.id in (kind,other_room) order by r.id for update;
 select * into s from crm_fake.stays x where x.tenant_id=w and x.id=stay for update;
 if s.id is null or s.lead_id<>person or s.room_id is distinct from kind or expected is null or s.version<>expected then raise exception 'refresh_required'; end if;
 return s;
end $$;
-- agreed: the price the person saw. hold_hours: null books it at once. Everything that takes a room locks its row first, so the last one goes to one guest.
create function public.save_stay(workspace uuid,stay uuid,expected integer,lead uuid,room uuid,arrives date,leaves date,room_count integer,guest_count integer,hold_hours integer,agreed bigint,note text) returns void language plpgsql security definer set search_path='' as $$
declare s crm_fake.stays; r crm_fake.rooms; words text:=nullif(btrim(note,E' \t\r\n'),''); next_number bigint;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if stay is null or room is null or arrives is null or leaves is null or arrives<date '2020-01-01' or leaves>date '2100-01-01' or leaves<=arrives or leaves>arrives+60 or room_count is null or room_count not between 1 and 50 or guest_count is null or guest_count not between 1 and 500 or hold_hours not in (2,24,48,72) or agreed is null or length(words)>300 or words ~ '[\u0001-\u0009\u000B-\u001F\u007F]' then raise invalid_parameter_value; end if;
 if expected is null then perform public.require_lead_editor(workspace,lead);
 else
  s:=crm_fake.own_stay(workspace,stay,expected,room);
  if s.lead_id is distinct from lead or s.state not in ('hold','booked') or not crm_fake.section_on(workspace,'rooms') then raise exception 'refresh_required'; end if;
  -- What was asked by UPI follows the old price: that is settled first.
  if exists(select from crm_fake.dues d where d.tenant_id=workspace and d.stay_id=stay and d.cancelled_at is null) then raise exception 'has_money' using errcode='PY003'; end if;
 end if;
 select * into r from crm_fake.rooms x where x.tenant_id=workspace and x.id=room for update;
 if expected is null then
  select * into s from crm_fake.stays x where x.tenant_id=workspace and x.id=stay;
  if s.id is not null then
   if s.version=0 and s.created_by=auth.uid() and s.lead_id=lead and s.room_id=room and s.arrives=save_stay.arrives and s.leaves=save_stay.leaves and s.count=room_count and s.guests=guest_count and s.total=agreed and (s.state='hold')=(hold_hours is not null) and s.note is not distinct from words then return; end if;
   raise exception 'refresh_required';
  end if;
  if save_stay.arrives<crm_fake.today(workspace) then raise invalid_parameter_value; end if;
 end if;
 if r.id is null then raise exception 'refresh_required'; end if;
 if agreed<>crm_fake.nights_price(r,save_stay.arrives,save_stay.leaves)*room_count then raise exception 'refresh_required'; end if;
 if guest_count>r.guests*room_count then raise exception 'too_many_guests' using errcode='RM003'; end if;
 if crm_fake.rooms_free(r,save_stay.arrives,save_stay.leaves,stay)<room_count then raise exception 'rooms_full' using errcode='RM001'; end if;
 if expected is null then
  if (select count(*) from crm_fake.stays x where x.tenant_id=workspace and x.lead_id=lead)>=200 then raise exception 'too_many' using errcode='54000'; end if;
  perform pg_advisory_xact_lock(7110,hashtext(workspace::text));
  select coalesce(max(x.number),0)+1 into next_number from crm_fake.stays x where x.tenant_id=workspace;
  insert into crm_fake.stays(tenant_id,id,number,lead_id,room_id,room_name,arrives,leaves,count,guests,total,note,state,held_until,created_by) values(workspace,stay,next_number,lead,room,r.name,save_stay.arrives,save_stay.leaves,room_count,guest_count,agreed,words,case when hold_hours is null then 'booked' else 'hold' end,clock_timestamp()+make_interval(hours=>hold_hours),auth.uid());
 else
  update crm_fake.stays x set room_id=save_stay.room,room_name=r.name,arrives=save_stay.arrives,leaves=save_stay.leaves,count=room_count,guests=guest_count,total=agreed,note=words,state=case when hold_hours is null then 'booked' else 'hold' end,held_until=clock_timestamp()+make_interval(hours=>hold_hours),version=x.version+1 where x.tenant_id=workspace and x.id=stay;
 end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details',case when hold_hours is null then 'Room booked: ' else 'Room held: ' end||r.name||' · '||crm_fake.day_words(save_stay.arrives,'en'));
end $$;
create function public.move_stay(workspace uuid,stay uuid,expected integer,stay_state text) returns void language plpgsql security definer set search_path='' as $$
declare s crm_fake.stays:=crm_fake.own_stay(workspace,stay,expected); r crm_fake.rooms; today date:=crm_fake.today(workspace);
begin
 if stay_state is null or not (stay_state='booked' and s.state in ('hold','cancelled','arrived') or stay_state='arrived' and s.state in ('booked','left') and s.arrives<=today or stay_state='left' and s.state='arrived' or stay_state='cancelled' and s.state in ('hold','booked')) then raise invalid_parameter_value; end if;
 if stay_state='cancelled' and exists(select from crm_fake.dues d where d.tenant_id=workspace and d.stay_id=stay and d.cancelled_at is null) then raise exception 'has_money' using errcode='PY003'; end if;
 -- Coming back into a room needs one that is still free.
 if stay_state in ('booked','arrived') and s.state in ('hold','cancelled','left') then
  select * into r from crm_fake.rooms x where x.tenant_id=workspace and x.id=s.room_id;
  if r.id is null then raise exception 'refresh_required'; end if;
  if crm_fake.rooms_free(r,s.arrives,s.leaves,stay)<s.count then raise exception 'rooms_full' using errcode='RM001'; end if;
 end if;
 update crm_fake.stays x set state=stay_state,held_until=null,version=x.version+1 where x.tenant_id=workspace and x.id=stay;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,s.lead_id,auth.uid(),'details',case stay_state when 'booked' then 'Room booked: ' when 'arrived' then 'Guest arrived: ' when 'left' then 'Guest left: ' else 'Room booking cancelled: ' end||s.room_name);
end $$;
create function public.stay_dues(workspace uuid,stay uuid,expected integer,due_parts jsonb) returns void language plpgsql security definer set search_path='' as $$
declare s crm_fake.stays:=crm_fake.own_stay(workspace,stay,expected); due bigint;
begin
 if due_parts is null or jsonb_typeof(due_parts)<>'array' or jsonb_array_length(due_parts) not between 1 and 12 then raise invalid_parameter_value; end if;
 if exists(select from jsonb_array_elements(due_parts) x join crm_fake.dues d on d.tenant_id=workspace and d.id::text=x->>'id' and d.stay_id=stay) then perform public.add_dues(workspace,s.lead_id,null,due_parts); return; end if;
 if s.state not in ('booked','arrived') or not exists(select from crm_fake.payment_accounts a where a.tenant_id=workspace and a.enabled) or exists(select from crm_fake.dues d where d.tenant_id=workspace and d.stay_id=stay and d.cancelled_at is null) then raise exception 'refresh_required'; end if;
 perform public.add_dues(workspace,s.lead_id,null,due_parts);
 select sum(d.amount) into due from crm_fake.dues d where d.tenant_id=workspace and d.id in (select (x->>'id')::uuid from jsonb_array_elements(due_parts) x);
 if due is distinct from s.total then raise invalid_parameter_value; end if;
 update crm_fake.dues d set stay_id=stay where d.tenant_id=workspace and d.id in (select (x->>'id')::uuid from jsonb_array_elements(due_parts) x);
end $$;
create function public.send_stay(workspace uuid,thread uuid,request uuid,stay uuid,expected integer) returns text language plpgsql security definer set search_path='' as $$
declare s crm_fake.stays; sent text; zone text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or stay is null then raise invalid_parameter_value; end if;
 select x.* into s from crm_fake.stays x join crm_fake.threads h on h.tenant_id=workspace and h.id=thread and h.lead_id=x.lead_id where x.tenant_id=workspace and x.id=stay;
 if s.id is null then raise exception 'refresh_required'; end if;
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when sent ~ ('^Stay #'||s.number||':') then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if expected is null or s.version<>expected or s.state not in ('hold','booked') or s.held_until<=clock_timestamp() or s.leaves<=crm_fake.today(workspace) or not crm_fake.section_on(workspace,'rooms') then raise exception 'refresh_required'; end if;
 select t.time_zone into zone from public.tenants t where t.id=workspace;
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n','Stay #'||s.number||': '||s.room_name||case when s.count>1 then ' x '||s.count else '' end,'Arrive: '||crm_fake.day_words(s.arrives,'en'),'Leave: '||crm_fake.day_words(s.leaves,'en')||' ('||(s.leaves-s.arrives)||case when s.leaves-s.arrives=1 then ' night)' else ' nights)' end,'Guests: '||s.guests,'Total: '||crm_fake.rupees(s.total),
  case when s.state='hold' then 'We are holding this for you until '||crm_fake.day_words((s.held_until at time zone zone)::date,'en')||', '||to_char(s.held_until at time zone zone,'FMHH12:MI am')||'. Reply here to book it.' else 'Your room is booked. Reply here if anything changes.' end));
end $$;
-- Functions of 107 and 108, with rooms added.
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('courses',true,1),('applications',true,2),('people',true,3),('services',true,4),('packages',true,5),('rooms',true,6),('visits',true,7),('memberships',true,8),('quotes',true,9),('jobs',true,10),('payments',true,11),('offers',true,12),('products',true,13),('orders',true,14),('ads',false,15),('assistant',false,16)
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'jobs',crm_fake.jobs_of(workspace,lead),'stays',crm_fake.stays_of(workspace,lead),'payments',crm_fake.dues_of(workspace,lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
do $$ declare f text; begin
 foreach f in array array['list_rooms(uuid)','save_room(uuid,uuid,integer,text,integer,integer,bigint,text,jsonb)','remove_room(uuid,uuid,integer)','free_rooms(uuid,date,date,uuid)','list_stays(uuid,text,integer)','lead_stays(uuid,uuid)','save_stay(uuid,uuid,integer,uuid,uuid,date,date,integer,integer,integer,bigint,text)','move_stay(uuid,uuid,integer,text)','stay_dues(uuid,uuid,integer,jsonb)','send_stay(uuid,uuid,uuid,uuid,integer)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
