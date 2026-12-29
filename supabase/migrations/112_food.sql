-- Restaurants and food (ADR 014): a menu with veg marks and pick-up orders on the shop of 064, table bookings by size and time, and what sells when.
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','courses','applications','people','services','vehicles','packages','rooms','visits','drives','tables','memberships','quotes','bookings','jobs','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,k.key,true,k.at from public.tenants t cross join (values('products',0),('orders',1),('tables',2),('payments',3)) k(key,at) where t.closed_at is null and t.category='food' on conflict do nothing;
alter table public.products add column food text check(food in ('veg','egg','nonveg'));
alter table public.orders add column pickup boolean not null default false;
create table crm_fake.table_kinds(
 tenant_id uuid not null references public.tenants(id), id uuid not null, name text not null check(length(name) between 1 and 40 and name=btrim(name) and name !~ '[[:cntrl:]]'), seats integer not null check(seats between 1 and 100), total integer not null check(total between 1 and 200),
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create unique index table_kinds_named on crm_fake.table_kinds(tenant_id,lower(name));
create table crm_fake.table_bookings(
 tenant_id uuid not null references public.tenants(id), id uuid not null, number bigint not null, lead_id uuid not null, kind_id uuid, kind_name text not null, count integer not null check(count between 1 and 20), guests integer not null check(guests between 1 and 500),
 day date not null check(day between date '2020-01-01' and date '2100-01-01'), from_time time not null, till_time time not null, note text check(length(note) between 1 and 300),
 state text not null default 'planned' check(state in ('planned','seated','done','missed','cancelled')), version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), unique(tenant_id,number), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,kind_id) references crm_fake.table_kinds(tenant_id,id) on delete set null (kind_id),
 check(till_time>from_time and extract(epoch from from_time)::integer%1800=0 and extract(epoch from till_time)::integer%1800=0));
create index table_bookings_day on crm_fake.table_bookings(tenant_id,day,id); create index table_bookings_lead on crm_fake.table_bookings(tenant_id,lead_id); create index table_bookings_kind on crm_fake.table_bookings(tenant_id,kind_id) where kind_id is not null;
do $$ declare t text; begin
 foreach t in array array['table_kinds','table_bookings'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
  execute format('create trigger section_open before insert on crm_fake.%I for each row execute function crm_fake.refuse_hidden(''tables'')',t);
 end loop;
end $$;
create function crm_fake.release_tables() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.table_bookings set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else delete from crm_fake.table_bookings where tenant_id=old.tenant_id and lead_id=old.id; end if;
 return old;
end $$;
create trigger release_tables before delete on public.leads for each row execute function crm_fake.release_tables();
-- How many tables of this kind are free in the fullest half hour of this time.
create function crm_fake.tables_free(w uuid,kind uuid,on_day date,from_at time,till_at time,except_booking uuid) returns integer language sql stable set search_path='' as $$
 select k.total-coalesce((select max(z.used) from (select sum(b.count) as used from generate_series(0,(extract(epoch from till_at-from_at)/1800)::integer-1) n join crm_fake.table_bookings b on b.tenant_id=w and b.kind_id=kind and b.day=on_day and b.state in ('planned','seated') and b.id is distinct from except_booking and b.from_time<=from_at+n*interval '30 minutes' and b.till_time>from_at+n*interval '30 minutes' group by n) z),0)::integer from crm_fake.table_kinds k where k.tenant_id=w and k.id=kind
$$;
create function crm_fake.table_row(b crm_fake.table_bookings) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',b.id,'version',b.version,'number',b.number,'lead',b.lead_id,'lead_name',l.name,'phone',l.phone,'kind',b.kind_id,'title',b.kind_name,'count',b.count,'guests',b.guests,'day',b.day,'from_time',to_char(b.from_time,'HH24:MI'),'till_time',to_char(b.till_time,'HH24:MI'),'note',b.note,'state',b.state,'today',crm_fake.today(b.tenant_id)) from public.leads l where l.tenant_id=b.tenant_id and l.id=b.lead_id
$$;
create function crm_fake.tables_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('number',b.number,'table',b.kind_name,'count',b.count,'guests',b.guests,'day',b.day,'from',to_char(b.from_time,'HH24:MI'),'till',to_char(b.till_time,'HH24:MI'),'note',b.note,'state',b.state) order by b.number),'[]') from crm_fake.table_bookings b where b.tenant_id=w and b.lead_id=lead
$$;
create function public.list_table_kinds(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',k.id,'version',k.version,'name',k.name,'seats',k.seats,'total',k.total) order by k.seats,lower(k.name),k.id),'[]') from crm_fake.table_kinds k where k.tenant_id=workspace);
end $$;
create function public.save_table_kind(workspace uuid,table_kind uuid,expected integer,kind_name text,kind_seats integer,kind_total integer) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.table_kinds; clean text:=btrim(kind_name);
begin
 perform public.require_lead_manager(workspace);
 if table_kind is null or clean is null or clean='' or not crm_fake.plain(clean,40) or kind_seats is null or kind_seats not between 1 and 100 or kind_total is null or kind_total not between 1 and 200 then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7113,hashtext(workspace::text));
 select * into old from crm_fake.table_kinds x where x.tenant_id=workspace and x.id=table_kind for update;
 if expected is null then
  if old.id is not null then
   if old.version=0 and old.created_by=auth.uid() and (old.name,old.seats,old.total)=(clean,kind_seats,kind_total) then return; end if;
   raise exception 'refresh_required';
  end if;
  if (select count(*) from crm_fake.table_kinds x where x.tenant_id=workspace)>=50 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.table_kinds(tenant_id,id,name,seats,total,created_by) values(workspace,table_kind,clean,kind_seats,kind_total,auth.uid());
 else
  if old.id is null or old.version<>expected or not crm_fake.section_on(workspace,'tables') then raise exception 'refresh_required'; end if;
  update crm_fake.table_kinds x set name=clean,seats=kind_seats,total=kind_total,version=x.version+1 where x.tenant_id=workspace and x.id=table_kind;
 end if;
end $$;
create function public.remove_table_kind(workspace uuid,table_kind uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 perform pg_advisory_xact_lock(7113,hashtext(workspace::text));
 if exists(select from crm_fake.table_bookings b where b.tenant_id=workspace and b.kind_id=table_kind and b.state in ('planned','seated') and b.day>=crm_fake.today(workspace)) then raise exception 'table_used' using errcode='TB003'; end if;
 delete from crm_fake.table_kinds x where x.tenant_id=workspace and x.id=table_kind and x.version=expected;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'table removed');
end $$;
create function public.free_tables(workspace uuid,table_day date,from_time time,till_time time,table_booking uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if table_day is null or table_day not between date '2020-01-01' and date '2100-01-01' or from_time is null or till_time is null or till_time<=from_time then raise invalid_parameter_value; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',k.id,'name',k.name,'seats',k.seats,'free',greatest(0,crm_fake.tables_free(workspace,k.id,table_day,free_tables.from_time,free_tables.till_time,table_booking))) order by k.seats,lower(k.name),k.id),'[]') from crm_fake.table_kinds k where k.tenant_id=workspace);
end $$;
create function public.list_table_bookings(workspace uuid,table_tab text,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date:=crm_fake.today(workspace);
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if table_tab is null or table_tab not in ('today','coming','past') or skip is null or skip not between 0 and 100000 then raise invalid_parameter_value; end if;
 return (with mine as materialized(select b as booking,b.id,b.day,b.from_time,case when b.state in ('done','missed','cancelled') or b.day<today then 'past' when b.day=today then 'today' else 'coming' end as part from crm_fake.table_bookings b join public.leads l on l.tenant_id=b.tenant_id and l.id=b.lead_id and public.visible_lead(workspace,l.assigned) where b.tenant_id=workspace)
  select jsonb_build_object('counts',jsonb_build_object('today',count(*) filter(where m.part='today'),'coming',count(*) filter(where m.part='coming'),'past',count(*) filter(where m.part='past')),
   'bookings',(select coalesce(jsonb_agg(crm_fake.table_row(t.booking) order by case when table_tab='past' then t.day end desc,t.day,t.from_time,t.id),'[]') from (select z.* from mine z where z.part=table_tab order by case when table_tab='past' then z.day end desc,z.day,z.from_time,z.id offset skip limit 21) t)) from mine m);
end $$;
create function public.lead_tables(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.table_row(b) order by b.day desc,b.id),'[]') from (select x.* from crm_fake.table_bookings x where x.tenant_id=workspace and x.lead_id=lead order by x.day desc,x.id limit 100) b);
end $$;
create function public.save_table_booking(workspace uuid,table_booking uuid,expected integer,lead uuid,table_kind uuid,table_count integer,party integer,table_day date,from_time time,till_time time,note text) returns void language plpgsql security definer set search_path='' as $$
declare b crm_fake.table_bookings; k crm_fake.table_kinds; words text:=nullif(btrim(note,E' \t\r\n'),'');
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 perform public.require_lead_editor(workspace,lead);
 if table_booking is null or table_kind is null or table_count is null or table_count not between 1 and 20 or party is null or party not between 1 and 500 or table_day is null or table_day not between date '2020-01-01' and date '2100-01-01' or save_table_booking.from_time is null or save_table_booking.till_time is null or save_table_booking.till_time<=save_table_booking.from_time or save_table_booking.till_time-save_table_booking.from_time>interval '6 hours'
  or extract(epoch from save_table_booking.from_time)::numeric%1800<>0 or extract(epoch from save_table_booking.till_time)::numeric%1800<>0 or length(words)>300 or words ~ '[\u0001-\u0009\u000B-\u001F\u007F]' then raise invalid_parameter_value; end if;
 -- One table goes to one party: everything that takes a table waits here.
 perform pg_advisory_xact_lock(7113,hashtext(workspace::text));
 select * into b from crm_fake.table_bookings x where x.tenant_id=workspace and x.id=table_booking for update;
 if expected is null and b.id is not null then
  if b.version=0 and b.created_by=auth.uid() and (b.lead_id,b.kind_id,b.count,b.guests,b.day,b.from_time,b.till_time,b.note) is not distinct from (lead,table_kind,table_count,party,table_day,save_table_booking.from_time,save_table_booking.till_time,words) then return; end if;
  raise exception 'refresh_required';
 end if;
 if expected is not null and (b.id is null or b.version<>expected or b.lead_id<>lead or b.state<>'planned' or not crm_fake.section_on(workspace,'tables')) then raise exception 'refresh_required'; end if;
 select * into k from crm_fake.table_kinds x where x.tenant_id=workspace and x.id=table_kind;
 if k.id is null then raise exception 'refresh_required'; end if;
 if party>k.seats*table_count then raise exception 'too_many_guests' using errcode='TB002'; end if;
 if crm_fake.tables_free(workspace,table_kind,table_day,save_table_booking.from_time,save_table_booking.till_time,table_booking)<table_count then raise exception 'no_table' using errcode='TB001'; end if;
 if expected is null then
  if (select count(*) from crm_fake.table_bookings x where x.tenant_id=workspace and x.lead_id=lead)>=500 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.table_bookings(tenant_id,id,number,lead_id,kind_id,kind_name,count,guests,day,from_time,till_time,note,created_by) values(workspace,table_booking,(select coalesce(max(x.number),0)+1 from crm_fake.table_bookings x where x.tenant_id=workspace),lead,table_kind,k.name,table_count,party,table_day,save_table_booking.from_time,save_table_booking.till_time,words,auth.uid());
 else
  update crm_fake.table_bookings x set kind_id=table_kind,kind_name=k.name,count=table_count,guests=party,day=table_day,from_time=save_table_booking.from_time,till_time=save_table_booking.till_time,note=words,version=x.version+1 where x.tenant_id=workspace and x.id=table_booking;
 end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details','Table booked: '||party||' · '||crm_fake.day_words(table_day,'en')||', '||to_char(save_table_booking.from_time,'FMHH12:MI am'));
end $$;
create function public.move_table_booking(workspace uuid,table_booking uuid,expected integer,table_state text) returns void language plpgsql security definer set search_path='' as $$
declare b crm_fake.table_bookings; person uuid; today date:=crm_fake.today(workspace);
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select x.lead_id into person from crm_fake.table_bookings x where x.tenant_id=workspace and x.id=table_booking;
 if person is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(workspace,person);
 perform pg_advisory_xact_lock(7113,hashtext(workspace::text));
 select * into b from crm_fake.table_bookings x where x.tenant_id=workspace and x.id=table_booking for update;
 if b.id is null or b.lead_id<>person or expected is null or b.version<>expected then raise exception 'refresh_required'; end if;
 if table_state is null or not (table_state='seated' and b.state='planned' and b.day<=today or table_state='done' and b.state in ('planned','seated') and b.day<=today or table_state='missed' and b.state='planned' and b.day<=today or table_state='cancelled' and b.state='planned' or table_state='planned' and b.state<>'planned') then raise invalid_parameter_value; end if;
 if table_state='planned' and b.state<>'seated' then
  if b.kind_id is null then raise exception 'refresh_required'; end if;
  if crm_fake.tables_free(workspace,b.kind_id,b.day,b.from_time,b.till_time,b.id)<b.count then raise exception 'no_table' using errcode='TB001'; end if;
 end if;
 update crm_fake.table_bookings x set state=table_state,version=x.version+1 where x.tenant_id=workspace and x.id=table_booking;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,person,auth.uid(),'details',case table_state when 'seated' then 'Guests seated: ' when 'done' then 'Guests left the table: ' when 'missed' then 'Did not come to the table: ' when 'cancelled' then 'Table cancelled: ' else 'Table booked: ' end||b.guests||' · '||crm_fake.day_words(b.day,'en'));
end $$;
create function public.send_table_booking(workspace uuid,thread uuid,request uuid,table_booking uuid,expected integer) returns text language plpgsql security definer set search_path='' as $$
declare b crm_fake.table_bookings; sent text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or table_booking is null then raise invalid_parameter_value; end if;
 select x.* into b from crm_fake.table_bookings x join crm_fake.threads h on h.tenant_id=workspace and h.id=thread and h.lead_id=x.lead_id where x.tenant_id=workspace and x.id=table_booking;
 if b.id is null then raise exception 'refresh_required'; end if;
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when sent ~ ('^Table booking #'||b.number||E'\n') then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if expected is null or b.version<>expected or b.state<>'planned' or b.day<crm_fake.today(workspace) or not crm_fake.section_on(workspace,'tables') then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n','Table booking #'||b.number,'Guests: '||b.guests,'Table: '||b.kind_name||case when b.count>1 then ' × '||b.count else '' end,'Day: '||crm_fake.day_words(b.day,'en'),'Time: '||to_char(b.from_time,'FMHH12:MI am')||' to '||to_char(b.till_time,'FMHH12:MI am'),'Reply here if you are late or your plan changes.'));
end $$;
-- The menu as one message: every shown dish with its price, veg first. At most 60 dishes.
create function public.send_menu(workspace uuid,thread uuid,request uuid) returns text language plpgsql security definer set search_path='' as $$
declare sent text; menu text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null then raise invalid_parameter_value; end if;
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when starts_with(sent,E'Our menu\n') then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if not crm_fake.section_on(workspace,'products') then raise exception 'refresh_required'; end if;
 select string_agg(z.part,'' order by z.rank) into menu from (select x.rank,E'\n'||case x.rank when 1 then E'Veg\n' when 2 then E'With egg\n' when 3 then E'Non-veg\n' else case when bool_or(x.marked) then E'Other\n' else '' end end||string_agg('• '||left(x.name,60)||': '||crm_fake.rupees(x.cost),E'\n' order by lower(x.name),x.id)||E'\n' as part
  from (select y.*,bool_or(y.food is not null) over() as marked from (select p.id,p.name,p.food,coalesce(p.sale,p.price) as cost,case p.food when 'veg' then 1 when 'egg' then 2 when 'nonveg' then 3 else 4 end as rank from public.products p where p.tenant_id=workspace and p.parent_id is null and p.shown and p.stock is distinct from 0 order by 5,lower(p.name),p.id limit 60) y) x group by x.rank) z;
 if menu is null then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,E'Our menu\n'||menu||E'\nReply with the dish and how many you want.');
end $$;
-- What sells and when. Cancelled orders are left out.
create function public.food_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since timestamptz; zone text;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 select t.time_zone,((clock_timestamp() at time zone t.time_zone)::date-(days-1))::timestamp at time zone t.time_zone into zone,since from public.tenants t where t.id=workspace;
 return (with mine as materialized(select o.id,o.pickup,o.created_at at time zone zone as at from public.orders o join public.leads l on l.tenant_id=o.tenant_id and l.id=o.lead_id and public.visible_lead(workspace,l.assigned) where o.tenant_id=workspace and o.created_at>=since and o.state<>'cancelled')
  select jsonb_build_object('orders',(select count(*) from mine),'pickup',(select count(*) from mine m where m.pickup),
   'dishes',(select coalesce(jsonb_agg(jsonb_build_object('name',x.name,'n',x.n,'worth',x.worth) order by x.n desc,x.name),'[]') from (select i.name,sum(i.quantity) as n,sum(i.price*i.quantity) as worth from mine m join public.order_lines i on i.tenant_id=workspace and i.order_id=m.id group by i.name order by 2 desc,1 limit 10) x),
   'hours',(select coalesce(jsonb_agg(jsonb_build_object('at',x.at,'n',x.n) order by x.at),'[]') from (select extract(hour from m.at)::integer as at,count(*) as n from mine m group by 1) x),
   'weekdays',(select coalesce(jsonb_agg(jsonb_build_object('at',x.at,'n',x.n) order by x.at),'[]') from (select extract(isodow from m.at)::integer as at,count(*) as n from mine m group by 1) x)));
end $$;
-- The state of a food order in the words of a kitchen. Null for every other business.
create function crm_fake.kitchen_words(w uuid,state text,pickup boolean,lang text) returns text language sql stable set search_path='' as $$
 select case when not exists(select from public.tenants t where t.id=w and t.category='food') then null
  when lang like 'hi%' then case state when 'confirmed' then 'मंज़ूर' when 'packed' then 'बन रहा है' when 'shipped' then case when pickup then 'तैयार है' else 'रास्ते में' end when 'delivered' then case when pickup then 'ले लिया गया' else 'पहुँच गया' end end
  else case state when 'confirmed' then 'accepted' when 'packed' then 'being cooked' when 'shipped' then case when pickup then 'ready to pick up' else 'on the way' end when 'delivered' then case when pickup then 'picked up' else 'delivered' end end end
$$;
-- Functions of 064, 093, 095, 097, 104 and 111, with food added.
drop function public.list_products(uuid,text,text,integer); drop function public.list_orders(uuid,text,text,integer); drop function public.save_product(uuid,uuid,integer,text,text,text,bigint,bigint,integer,text,boolean,text,boolean); drop function public.save_order(uuid,uuid,uuid,integer,jsonb,bigint,bigint,text,text,bigint,text);
create or replace function public.list_products(workspace uuid,search text,kind text,skip integer) returns table(id uuid,version integer,name text,code text,description text,price bigint,sale bigint,stock integer,link text,shown boolean,photo uuid,choices integer,food text)
language plpgsql stable security definer set search_path='' as $$
declare wanted text:=lower(btrim(coalesce(search,'')));
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if length(wanted)>60 or skip is null or skip not between 0 and 10000 or coalesce(kind,'') not in ('','shown','in_stock','low','out','hidden') then raise invalid_parameter_value; end if;
 return query select p.id,p.version,p.name,p.code,p.description,p.price,p.sale,p.stock,p.link,p.shown,p.photo,p.choices,(select x.food from public.products x where x.tenant_id=workspace and x.id=p.id) from crm_fake.product_rows(workspace) p
 where p.parent_id is null and (wanted='' or strpos(lower(p.name),wanted)>0 or strpos(lower(coalesce(p.code,'')),wanted)>0 or strpos(p.codes,wanted)>0)
 and case coalesce(kind,'') when 'shown' then p.shown when 'in_stock' then p.stock is null or p.stock>0
  when 'low' then p.fewest between 1 and 5 or p.choices>0 and exists(select from public.products c where c.tenant_id=workspace and c.parent_id=p.id and c.stock between 1 and 5) when 'out' then p.fewest=0 when 'hidden' then not p.shown else true end
 order by lower(p.name),p.id offset skip limit 21;
end $$;
create or replace function public.save_product(workspace uuid,product uuid,expected integer,product_name text,code text,about text,price bigint,sale bigint,stock integer,link text,shown boolean,photo text,clear_photo boolean,food text default 'keep')
returns void language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare old public.products; title text:=btrim(product_name); sku text:=nullif(btrim(code),''); words text:=btrim(coalesce(about,''),E' \t\r\n'); site text:=nullif(btrim(link),''); picture uuid;
begin
 perform public.require_lead_manager(workspace);
 if product is null or title is null or length(title) not between 1 and 100 or title ~ '[[:cntrl:]]' or length(sku)>40 or sku ~ '[[:cntrl:]]' or length(words)>1000 or words ~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F]'
   or price is null or price not between 0 and 1000000000 or sale<0 or sale>=price or stock not between 0 and 1000000 or not crm_fake.good_link(site,500) or shown is null or coalesce(food,'keep') not in ('keep','veg','egg','nonveg') or clear_photo is null
   or (photo is not null and (clear_photo or length(photo)>1398104)) then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7064,hashtext(workspace::text));
 select * into old from public.products p where p.tenant_id=workspace and p.id=product for update;
 if expected is null and found then
   -- The same new product sent again after a lost answer.
   if old.version=0 and old.created_by=auth.uid() and (old.name,old.code,old.description,old.price,old.sale,old.stock,old.link,old.shown) is not distinct from (title,sku,words,price,sale,stock,site,shown) and old.food is not distinct from nullif(save_product.food,'keep')
     and photo is not distinct from (select translate(encode(f.bytes,'base64'),E'\n','') from crm_fake.product_photos f where f.tenant_id=workspace and f.id=old.photo) then return; end if;
   raise invalid_parameter_value;
 end if;
 if old.parent_id is not null then raise invalid_parameter_value; end if;
 if expected is not null and (old.id is null or old.version<>expected) then raise exception 'refresh_required'; end if;
 if expected is null and (select count(*) from public.products p where p.tenant_id=workspace and p.parent_id is null)>=1000 then raise exception 'too_many' using errcode='54000'; end if;
 picture:=case when photo is not null then crm_fake.keep_photo(workspace,photo) when not clear_photo then old.photo end;
 if expected is null then
   insert into public.products(tenant_id,id,name,code,description,price,sale,stock,link,shown,photo,food,created_by) values(workspace,product,title,sku,words,price,sale,stock,site,shown,picture,nullif(save_product.food,'keep'),auth.uid());
 else
   update public.products p set name=title,code=sku,description=words,price=save_product.price,sale=save_product.sale,stock=save_product.stock,link=site,shown=save_product.shown,photo=picture,food=case when save_product.food='keep' then p.food else save_product.food end,version=p.version+1,updated_at=clock_timestamp()
   where p.tenant_id=workspace and p.id=product;
   if old.photo is distinct from picture then perform crm_fake.drop_photo(workspace,old.photo); end if;
 end if;
end $$;
create or replace function public.save_order(workspace uuid,lead uuid,purchase uuid,expected integer,items jsonb,shipping bigint,discount bigint,address text,note text,agreed bigint,coupon text default null,pickup boolean default null) returns void language plpgsql security definer set search_path='' as $$
declare old public.orders; place text:=btrim(coalesce(address,''),E' \t\r\n'); words text:=btrim(coalesce(note,''),E' \t\r\n'); goods numeric; due bigint; lines jsonb; wanted text:=upper(nullif(btrim(coupon),'')); c record; used uuid; off bigint:=discount;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 -- A new total: a reminder with the old one must not leave.
 if exists(select from public.orders o where o.tenant_id=workspace and o.id=purchase and o.total<>agreed) then perform crm_fake.stop_order_due(workspace,purchase); end if;
 -- Buying ends the reminders. Numbers and runs come before the lead, as everywhere.
 if expected is null then
   perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
   if not exists(select from public.orders o where o.tenant_id=workspace and o.id=purchase) then
     perform crm_fake.buy_carts(workspace,lead,(select l.phone from public.leads l where l.tenant_id=workspace and l.id=lead),clock_timestamp());
   end if;
 end if;
 perform public.require_lead_editor(workspace,lead);
 if purchase is null or length(place)>500 or length(words)>1000 or place||words ~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F]' or agreed is null then raise invalid_parameter_value; end if;
 select * into old from public.orders o where o.tenant_id=workspace and o.id=purchase for update;
 if expected is null and found then
   -- The same new order sent again after a lost answer.
   if old.lead_id<>lead or old.created_by is distinct from auth.uid() then raise invalid_parameter_value; end if;
   if (old.total,old.delivery,old.address,old.note)=(agreed,shipping,place,words) and old.pickup=coalesce(save_order.pickup,false) and old.coupon is not distinct from wanted and (wanted is not null or old.discount=save_order.discount) and jsonb_typeof(items)='array'
     and (select jsonb_agg(jsonb_build_object('product',l.product_id,'quantity',l.quantity) order by l.place) from public.order_lines l where l.tenant_id=workspace and l.order_id=purchase)=items then return; end if;
   -- Changed after the first try had arrived: not saved, and the person is told.
   raise exception 'order_exists' using errcode='23505';
 end if;
 if expected is not null then
   if old.id is null or old.lead_id<>lead then raise insufficient_privilege; end if;
   if old.version<>expected or old.state<>'new' then raise exception 'refresh_required'; end if;
 elsif (select count(*) from public.orders o where o.tenant_id=workspace and o.lead_id=lead)>=500 then raise exception 'too_many' using errcode='54000'; end if;
 -- Products before lines, always in the same order.
 perform 1 from public.products p where p.tenant_id=workspace and (p.id::text in (select v->>'product' from jsonb_array_elements(case when jsonb_typeof(items)='array' then items else '[]' end) v)
   or p.id in (select l.product_id from public.order_lines l where l.tenant_id=workspace and l.order_id=purchase)) order by p.id for share;
 select jsonb_agg(to_jsonb(x)),sum(x.price::numeric*x.quantity) into lines,goods from crm_fake.order_items(workspace,purchase,items) x;
 -- Counting its uses and adding one is one step.
 if wanted is not null then
   perform 1 from crm_fake.offers x where x.tenant_id=workspace and x.code=wanted for update;
   select * into c from crm_fake.coupon_for(workspace,wanted,goods,lead,purchase);
   if c.problem is not null then raise exception 'refresh_required'; end if;
   off:=c.less; used:=c.offer;
 end if;
 due:=crm_fake.order_sum(goods,shipping,off);
 if due<>agreed then raise exception 'refresh_required'; end if;
 if expected is null then
   insert into public.orders(tenant_id,id,number,lead_id,delivery,discount,subtotal,total,address,note,created_by,offer_id,coupon,pickup) values(workspace,purchase,crm_fake.next_order(workspace),lead,shipping,off,goods,due,place,words,auth.uid(),used,wanted,coalesce(save_order.pickup,false));
 else
   update public.orders o set delivery=shipping,discount=off,offer_id=used,coupon=wanted,subtotal=goods,total=due,address=place,note=words,pickup=coalesce(save_order.pickup,o.pickup),version=o.version+1 where o.tenant_id=workspace and o.id=purchase;
   delete from public.order_lines l where l.tenant_id=workspace and l.order_id=purchase;
 end if;
 insert into public.order_lines(tenant_id,order_id,place,product_id,name,code,price,quantity) select workspace,purchase,x.place,x.product_id,x.name,x.code,x.price,x.quantity
 from jsonb_to_recordset(lines) x(place integer,product_id uuid,name text,code text,price bigint,quantity integer);
 if expected is not null then perform crm_fake.fit_order_due(workspace,purchase); end if;
 perform crm_fake.order_changed(workspace,purchase,case when expected is null then 'made' else 'edited' end,auth.uid());
end $$;
create or replace function public.get_order(workspace uuid,purchase uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o public.orders; l public.leads;
begin
 select * into o from public.orders x where x.tenant_id=workspace and x.id=purchase;
 select * into l from public.leads x where x.tenant_id=workspace and x.id=o.lead_id;
 if l.id is null or not public.visible_lead(workspace,l.assigned) then raise insufficient_privilege; end if;
 return jsonb_build_object('id',o.id,'number',o.number,'version',o.version,'lead_id',o.lead_id,'lead_name',l.name,'state',o.state,'paid',o.paid,'delivery',o.delivery,'discount',o.discount,'coupon',o.coupon,'due',(select crm_fake.due_row(d) from crm_fake.dues d where d.tenant_id=workspace and d.order_id=o.id and d.kind='collect' and d.cancelled_at is null),
  'can_ask',o.state not in ('cancelled','returned') and o.paid<>'paid' and o.total>=100 and crm_fake.section_on(workspace,'payments') and exists(select from crm_fake.payment_accounts a where a.tenant_id=workspace and a.enabled),'subtotal',o.subtotal,'total',o.total,
  'pickup',o.pickup,'address',o.address,'note',o.note,'courier',o.courier,'tracking',o.tracking,'external',o.external,'created_at',o.created_at,'moves',crm_fake.order_moves(o.state),
  'lines',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'product_id',x.product_id,'name',x.name,'code',x.code,'price',x.price,'quantity',x.quantity,'sum',x.price*x.quantity,'taken',x.taken>0,'back',crm_fake.sent_back(workspace,x.id)) order by x.place),'[]') from public.order_lines x where x.tenant_id=workspace and x.order_id=o.id),
  'returns',(select coalesce(jsonb_agg(crm_fake.return_row(r) order by r.created_at desc,r.id),'[]') from crm_fake.returns r where r.tenant_id=workspace and r.order_id=o.id),
  'can_return',o.state='delivered' and exists(select from public.order_lines x where x.tenant_id=workspace and x.order_id=o.id and x.quantity>crm_fake.sent_back(workspace,x.id)),
  'events',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'at',e.at,'kind',e.kind,'detail',e.detail,'by',case when e.actor=auth.uid() then 'You' when e.actor is not null then coalesce((select u.email::text from auth.users u where u.id=e.actor and exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role='owner')),'Teammate') end) order by e.seq desc),'[]')
    from (select * from public.order_events y where y.tenant_id=workspace and y.order_id=o.id order by y.seq desc limit 100) e));
end $$;
create or replace function crm_fake.order_changed(w uuid,purchase uuid,what text,who uuid) returns void language plpgsql set search_path='' as $$
declare o public.orders; e uuid:=gen_random_uuid();
begin
 select * into o from public.orders x where x.tenant_id=w and x.id=purchase;
 insert into public.order_events(tenant_id,id,order_id,actor,kind,detail) values(w,e,purchase,who,what,case when what in ('made','state') then o.state when what='paid' then o.paid end);
 if what in ('edited','delivery') then return; end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(w,o.lead_id,who,'details',case when what='made' and who is null then 'Order from the shop' when what='made' then 'Order added'
   when what='paid' then case o.paid when 'paid' then 'Order paid' when 'cod' then 'Order is cash on delivery' else 'Order not paid' end when crm_fake.kitchen_words(w,o.state,o.pickup,'en') is not null then case o.state when 'confirmed' then 'Order accepted' when 'packed' then 'Order being cooked' when 'shipped' then case when o.pickup then 'Order ready to pick up' else 'Order on the way' end else case when o.pickup then 'Order picked up' else 'Order delivered' end end else case o.state when 'confirmed' then 'Order confirmed' when 'packed' then 'Order packed' when 'shipped' then 'Order shipped' when 'delivered' then 'Order delivered' when 'cancelled' then 'Order cancelled' else 'Order returned' end end||': #'||o.number);
 if what in ('made','state') then perform crm_fake.raise_event(w,e,'order',o.lead_id,o.state); end if;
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
  (select crm_fake.pass_part(v,part,lang) from crm_fake.pass_events v where v.tenant_id=w and v.id=event))
$$;
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('courses',true,1),('applications',true,2),('people',true,3),('services',true,4),('vehicles',true,5),('packages',true,6),('rooms',true,7),('visits',true,8),('drives',true,9),('tables',true,10),('memberships',true,11),('quotes',true,12),('bookings',true,13),('jobs',true,14),('payments',true,15),('offers',true,16),('products',true,17),('orders',true,18),('ads',false,19),('assistant',false,20)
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
  'tables',(select count(*) from crm_fake.table_bookings b where b.tenant_id=workspace and b.state in ('planned','seated') and b.day>=crm_fake.today(workspace)),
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'jobs',crm_fake.jobs_of(workspace,lead),'stays',crm_fake.stays_of(workspace,lead),'bookings',crm_fake.bookings_of(workspace,lead),'drives',crm_fake.drives_of(workspace,lead),'tables',crm_fake.tables_of(workspace,lead),'payments',crm_fake.dues_of(workspace,lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
create or replace function public.list_orders(workspace uuid,search text,in_state text,skip integer) returns table(id uuid,number bigint,lead_id uuid,lead_name text,state text,paid text,total bigint,items text,created_at timestamptz,pickup boolean)
language plpgsql stable security definer set search_path='' as $$
declare wanted text:=lower(btrim(coalesce(search,'')));
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if length(wanted)>60 or skip is null or skip not between 0 and 100000 or coalesce(in_state,'') not in ('','new','confirmed','packed','shipped','delivered','cancelled','returned') then raise invalid_parameter_value; end if;
 return query select o.id,o.number,o.lead_id,l.name,o.state,o.paid,o.total,left(crm_fake.line_text(workspace,o.id),200),o.created_at,o.pickup from public.orders o join public.leads l on l.tenant_id=o.tenant_id and l.id=o.lead_id
 where o.tenant_id=workspace and (coalesce(in_state,'')='' or o.state=in_state) and (l.tenant_id=any((select public.full_workspaces())::uuid[]) or l.tenant_id||':'||l.assigned=any((select public.seen_assignees())::text[]))
 and (wanted='' or o.number::text=ltrim(wanted,'#') or lower(o.external)=wanted or strpos(lower(l.name),wanted)>0 or strpos(coalesce(l.phone,''),wanted)>0)
 order by o.created_at desc,o.id offset skip limit 21;
end $$;
create or replace function public.lead_orders(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return jsonb_build_object('on',crm_fake.shop_on(workspace),'name',(select l.name from public.leads l where l.tenant_id=workspace and l.id=lead),'orders',(select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'lead_id',o.lead_id,'lead_name','','state',o.state,'paid',o.paid,'total',o.total,'items',left(crm_fake.line_text(workspace,o.id),200),'created_at',o.created_at,'pickup',o.pickup) order by o.created_at desc,o.id),'[]')
   from (select * from public.orders x where x.tenant_id=workspace and x.lead_id=lead order by x.created_at desc,x.id limit 50) o),
  'carts',(select coalesce(jsonb_agg(crm_fake.cart_row(c,'') order by c.left_at desc,c.id),'[]') from (select * from crm_fake.carts x where x.tenant_id=workspace and x.lead_id=lead and x.state='open' and x.left_at is not null order by x.left_at desc limit 20) c));
end $$;
do $$ declare f text; begin
 foreach f in array array['list_table_kinds(uuid)','save_table_kind(uuid,uuid,integer,text,integer,integer)','remove_table_kind(uuid,uuid,integer)','free_tables(uuid,date,time,time,uuid)','list_table_bookings(uuid,text,integer)','lead_tables(uuid,uuid)','save_table_booking(uuid,uuid,integer,uuid,uuid,integer,integer,date,time,time,text)','move_table_booking(uuid,uuid,integer,text)','send_table_booking(uuid,uuid,uuid,uuid,integer)','send_menu(uuid,uuid,uuid)','food_report(uuid,integer)','list_products(uuid,text,text,integer)','list_orders(uuid,text,text,integer)','save_product(uuid,uuid,integer,text,text,text,bigint,bigint,integer,text,boolean,text,boolean,text)','save_order(uuid,uuid,uuid,integer,jsonb,bigint,bigint,text,text,bigint,text,boolean)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
