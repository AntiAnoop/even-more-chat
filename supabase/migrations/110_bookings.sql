-- Bookings by date for trips and events (ADR 014): from an accepted quote to a finished trip or event. A hold ends by itself, and a workspace may allow only so many on one day.
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','courses','applications','people','services','packages','rooms','visits','memberships','quotes','bookings','jobs','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,'bookings',true,2 from public.tenants t where t.closed_at is null and t.category in ('travel','events') on conflict do nothing;
alter table crm_fake.quotes add column place text check(length(place) between 1 and 60);
create table crm_fake.booking_rules(tenant_id uuid primary key references public.tenants(id), per_day integer check(per_day between 1 and 50));
create table crm_fake.bookings(
 tenant_id uuid not null references public.tenants(id), id uuid not null, number bigint not null, lead_id uuid not null, quote_id uuid, title text not null check(length(title) between 1 and 60 and title=btrim(title) and title !~ '[[:cntrl:]]'), place text check(length(place) between 1 and 60),
 first_day date not null, last_day date not null, people integer check(people between 1 and 100000), note text check(length(note) between 1 and 300),
 state text not null check(state in ('hold','booked','running','done','cancelled')), held_until timestamptz, version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), unique(tenant_id,number), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,quote_id) references crm_fake.quotes(tenant_id,id) on delete set null (quote_id),
 check(last_day between first_day and first_day+60 and first_day>=date '2020-01-01' and last_day<=date '2100-01-01'), check((state='hold')=(held_until is not null)));
create index bookings_when on crm_fake.bookings(tenant_id,first_day,id); create index bookings_lead on crm_fake.bookings(tenant_id,lead_id); create unique index bookings_quote on crm_fake.bookings(tenant_id,quote_id) where quote_id is not null and state<>'cancelled';
do $$ declare t text; begin
 foreach t in array array['booking_rules','bookings'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create trigger section_open before insert on crm_fake.bookings for each row execute function crm_fake.refuse_hidden('bookings');
create function crm_fake.release_bookings() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.bookings set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else delete from crm_fake.bookings where tenant_id=old.tenant_id and lead_id=old.id; end if;
 return old;
end $$;
create trigger release_bookings before delete on public.leads for each row execute function crm_fake.release_bookings();
-- Null: any number. A company for events starts with one a day.
create function crm_fake.day_limit(w uuid) returns integer language sql stable set search_path='' as $$
 select case when exists(select from crm_fake.booking_rules r where r.tenant_id=w) then (select r.per_day from crm_fake.booking_rules r where r.tenant_id=w) else (select case when t.category='events' then 1 end from public.tenants t where t.id=w) end
$$;
-- The fullest of these days.
create function crm_fake.day_used(w uuid,first date,until date,except_booking uuid) returns integer language sql stable set search_path='' as $$
 select coalesce(max(z.used),0)::integer from (select count(*) as used from generate_series(0,until-first) n join crm_fake.bookings b on b.tenant_id=w and first+n between b.first_day and b.last_day and (b.state in ('booked','running','done') or b.state='hold' and b.held_until>clock_timestamp()) and b.id is distinct from except_booking group by n) z
$$;
create function crm_fake.booking_row(b crm_fake.bookings) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',b.id,'version',b.version,'number',b.number,'lead',b.lead_id,'lead_name',l.name,'title',b.title,'place',b.place,'first_day',b.first_day,'last_day',b.last_day,'people',b.people,'note',b.note,'state',b.state,'held_until',b.held_until,'hold_over',coalesce(b.held_until<=clock_timestamp(),false),'today',crm_fake.today(b.tenant_id),'quote',b.quote_id,'quote_number',q.number)
 from public.leads l left join crm_fake.quotes q on q.tenant_id=b.tenant_id and q.id=b.quote_id where l.tenant_id=b.tenant_id and l.id=b.lead_id
$$;
create function crm_fake.bookings_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('number',b.number,'title',b.title,'place',b.place,'first_day',b.first_day,'last_day',b.last_day,'people',b.people,'note',b.note,'state',b.state) order by b.number),'[]') from crm_fake.bookings b where b.tenant_id=w and b.lead_id=lead
$$;
create function public.list_bookings(workspace uuid,booking_tab text,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date:=crm_fake.today(workspace);
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if booking_tab is null or booking_tab not in ('held','coming','now','past') or skip is null or skip not between 0 and 100000 then raise invalid_parameter_value; end if;
 return (with mine as materialized(select b as booking,b.id,b.first_day,case when b.state in ('done','cancelled') or b.state='hold' and b.held_until<=clock_timestamp() then 'past' when b.state='hold' then 'held' when b.state='running' or b.first_day<=today then 'now' else 'coming' end as part from crm_fake.bookings b join public.leads l on l.tenant_id=b.tenant_id and l.id=b.lead_id and public.visible_lead(workspace,l.assigned) where b.tenant_id=workspace)
  select jsonb_build_object('per_day',crm_fake.day_limit(workspace),'today',today,'counts',jsonb_build_object('held',count(*) filter(where m.part='held'),'coming',count(*) filter(where m.part='coming'),'now',count(*) filter(where m.part='now'),'past',count(*) filter(where m.part='past')),
   'bookings',(select coalesce(jsonb_agg(crm_fake.booking_row(t.booking) order by case when booking_tab='past' then t.first_day end desc,t.first_day,t.id),'[]') from (select z.* from mine z where z.part=booking_tab order by case when booking_tab='past' then z.first_day end desc,z.first_day,z.id offset skip limit 21) t)) from mine m);
end $$;
create function public.lead_bookings(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.booking_row(b) order by b.first_day desc,b.id),'[]') from (select x.* from crm_fake.bookings x where x.tenant_id=workspace and x.lead_id=lead order by x.first_day desc,x.id limit 100) b);
end $$;
-- How full each day of a month is. Only numbers, so everybody on the team may see them.
create function public.booking_days(workspace uuid,month_of date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare first date;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if month_of is null or month_of not between date '2020-01-01' and date '2099-12-31' then raise invalid_parameter_value; end if;
 first:=date_trunc('month',month_of)::date;
 return jsonb_build_object('per_day',crm_fake.day_limit(workspace),'today',crm_fake.today(workspace),'days',(select jsonb_agg(jsonb_build_object('day',d.day,'booked',(select count(*) from crm_fake.bookings b where b.tenant_id=workspace and d.day between b.first_day and b.last_day and b.state in ('booked','running','done')),
  'held',(select count(*) from crm_fake.bookings b where b.tenant_id=workspace and d.day between b.first_day and b.last_day and b.state='hold' and b.held_until>clock_timestamp())) order by d.day) from (select first+n as day from generate_series(0,(first+interval '1 month')::date-first-1) n) d));
end $$;
create function public.set_day_limit(workspace uuid,per_day integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 if per_day not between 1 and 50 then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7111,hashtext(workspace::text));
 insert into crm_fake.booking_rules(tenant_id,per_day) values(workspace,set_day_limit.per_day) on conflict(tenant_id) do update set per_day=excluded.per_day;
end $$;
-- hold_hours: null confirms it at once. Everything that takes a day waits for the same lock, so one day goes to one customer.
create function public.save_booking(workspace uuid,booking uuid,expected integer,lead uuid,title text,booking_place text,first_day date,last_day date,people_count integer,for_quote uuid,hold_hours integer,note text) returns void language plpgsql security definer set search_path='' as $$
declare b crm_fake.bookings; q crm_fake.quotes; clean text:=btrim(title); spot text:=nullif(btrim(booking_place),''); words text:=nullif(btrim(note,E' \t\r\n'),''); next_number bigint;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 perform public.require_lead_editor(workspace,lead);
 if booking is null or clean is null or clean='' or not crm_fake.plain(clean,60) or not crm_fake.plain(spot,60) or first_day is null or last_day is null or first_day<date '2020-01-01' or last_day>date '2100-01-01' or last_day<first_day or last_day>first_day+60 or people_count not between 1 and 100000 or hold_hours not in (2,24,72,168) or length(words)>300 or words ~ '[\u0001-\u0009\u000B-\u001F\u007F]' then raise invalid_parameter_value; end if;
 if for_quote is not null then select * into q from crm_fake.quotes x where x.tenant_id=workspace and x.id=for_quote and x.lead_id=lead for update; end if;
 perform pg_advisory_xact_lock(7111,hashtext(workspace::text));
 select * into b from crm_fake.bookings x where x.tenant_id=workspace and x.id=booking for update;
 if expected is null and b.id is not null then
  -- The same new booking sent again after a lost answer.
  if b.version=0 and b.created_by=auth.uid() and b.lead_id=lead and b.title=clean and b.place is not distinct from spot and b.first_day=save_booking.first_day and b.last_day=save_booking.last_day and b.people is not distinct from people_count and b.quote_id is not distinct from for_quote and (b.state='hold')=(hold_hours is not null) and b.note is not distinct from words then return; end if;
  raise exception 'refresh_required';
 end if;
 if expected is not null and (b.id is null or b.version<>expected or b.lead_id<>lead or b.state not in ('hold','booked') or not crm_fake.section_on(workspace,'bookings')) then raise exception 'refresh_required'; end if;
 -- A date can be held while the customer thinks. It is confirmed only on an accepted quote, or without one.
 if for_quote is not null and (q.id is null or q.state='refused' or hold_hours is null and q.state<>'accepted') then raise exception 'quote_open' using errcode='BK002'; end if;
 if for_quote is not null and exists(select from crm_fake.bookings x where x.tenant_id=workspace and x.quote_id=for_quote and x.state<>'cancelled' and x.id<>booking) then raise exception 'quote_used' using errcode='BK003'; end if;
 if crm_fake.day_used(workspace,save_booking.first_day,save_booking.last_day,booking)>=crm_fake.day_limit(workspace) then raise exception 'day_taken' using errcode='BK001'; end if;
 if expected is null then
  if (select count(*) from crm_fake.bookings x where x.tenant_id=workspace and x.lead_id=lead)>=200 then raise exception 'too_many' using errcode='54000'; end if;
  select coalesce(max(x.number),0)+1 into next_number from crm_fake.bookings x where x.tenant_id=workspace;
  insert into crm_fake.bookings(tenant_id,id,number,lead_id,quote_id,title,place,first_day,last_day,people,note,state,held_until,created_by) values(workspace,booking,next_number,lead,for_quote,clean,spot,save_booking.first_day,save_booking.last_day,people_count,words,case when hold_hours is null then 'booked' else 'hold' end,clock_timestamp()+make_interval(hours=>hold_hours),auth.uid());
 else
  update crm_fake.bookings x set quote_id=for_quote,title=clean,place=spot,first_day=save_booking.first_day,last_day=save_booking.last_day,people=people_count,note=words,state=case when hold_hours is null then 'booked' else 'hold' end,held_until=clock_timestamp()+make_interval(hours=>hold_hours),version=x.version+1 where x.tenant_id=workspace and x.id=booking;
 end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details',case when hold_hours is null then 'Booking confirmed: ' else 'Date held: ' end||clean||' · '||crm_fake.day_words(save_booking.first_day,'en'));
end $$;
create function public.move_booking(workspace uuid,booking uuid,expected integer,booking_state text) returns void language plpgsql security definer set search_path='' as $$
declare b crm_fake.bookings; person uuid; asked uuid; today date:=crm_fake.today(workspace);
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select x.lead_id,x.quote_id into person,asked from crm_fake.bookings x where x.tenant_id=workspace and x.id=booking;
 if person is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(workspace,person);
 if asked is not null then perform 1 from crm_fake.quotes q where q.tenant_id=workspace and q.id=asked for update; end if;
 perform pg_advisory_xact_lock(7111,hashtext(workspace::text));
 select * into b from crm_fake.bookings x where x.tenant_id=workspace and x.id=booking for update;
 if b.id is null or b.lead_id<>person or b.quote_id is distinct from asked or expected is null or b.version<>expected then raise exception 'refresh_required'; end if;
 if booking_state is null or not (booking_state='booked' and b.state in ('hold','cancelled','running') or booking_state='running' and b.state in ('booked','done') and b.first_day<=today or booking_state='done' and b.state in ('booked','running') and b.first_day<=today or booking_state='cancelled' and b.state in ('hold','booked')) then raise invalid_parameter_value; end if;
 if booking_state='booked' and b.state in ('hold','cancelled') then
  if asked is not null and not exists(select from crm_fake.quotes q where q.tenant_id=workspace and q.id=asked and q.state='accepted') then raise exception 'quote_open' using errcode='BK002'; end if;
  if asked is not null and exists(select from crm_fake.bookings x where x.tenant_id=workspace and x.quote_id=asked and x.state<>'cancelled' and x.id<>booking) then raise exception 'quote_used' using errcode='BK003'; end if;
  if crm_fake.day_used(workspace,b.first_day,b.last_day,booking)>=crm_fake.day_limit(workspace) then raise exception 'day_taken' using errcode='BK001'; end if;
 end if;
 update crm_fake.bookings x set state=booking_state,held_until=null,version=x.version+1 where x.tenant_id=workspace and x.id=booking;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,person,auth.uid(),'details',case booking_state when 'booked' then 'Booking confirmed: ' when 'running' then 'Booking started: ' when 'done' then 'Booking finished: ' else 'Booking cancelled: ' end||b.title);
end $$;
create function public.send_booking(workspace uuid,thread uuid,request uuid,booking uuid,expected integer) returns text language plpgsql security definer set search_path='' as $$
declare b crm_fake.bookings; sent text; zone text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or booking is null then raise invalid_parameter_value; end if;
 select x.* into b from crm_fake.bookings x join crm_fake.threads h on h.tenant_id=workspace and h.id=thread and h.lead_id=x.lead_id where x.tenant_id=workspace and x.id=booking;
 if b.id is null then raise exception 'refresh_required'; end if;
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when sent ~ ('^Booking #'||b.number||':') then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if expected is null or b.version<>expected or b.state not in ('hold','booked','running') or b.held_until<=clock_timestamp() or b.last_day<crm_fake.today(workspace) or not crm_fake.section_on(workspace,'bookings') then raise exception 'refresh_required'; end if;
 select t.time_zone into zone from public.tenants t where t.id=workspace;
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n','Booking #'||b.number||': '||b.title,'Place: '||b.place,case when b.first_day=b.last_day then 'Date: '||crm_fake.day_words(b.first_day,'en') else 'From '||crm_fake.day_words(b.first_day,'en')||' to '||crm_fake.day_words(b.last_day,'en') end,'People: '||b.people,
  (select E'\n'||string_agg('Day '||i||': '||d,E'\n' order by i)||E'\n' from crm_fake.quotes q join crm_fake.quote_versions v on v.tenant_id=q.tenant_id and v.quote_id=q.id and v.n=q.n and v.sent_at is not null cross join lateral jsonb_array_elements_text(v.day_plan) with ordinality y(d,i) where q.tenant_id=workspace and q.id=b.quote_id),
  case when b.state='hold' then 'We are holding this date for you until '||crm_fake.day_words((b.held_until at time zone zone)::date,'en')||', '||to_char(b.held_until at time zone zone,'FMHH12:MI am')||'. Reply here to confirm it.' else 'Your booking is confirmed. Reply here if anything changes.' end));
end $$;
-- Quotes first sent in this period, and how many became a booking: by place, by month and by who made the quote (owners and managers only).
create function public.booking_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since timestamptz; boss boolean;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 select ((clock_timestamp() at time zone t.time_zone)::date-(days-1))::timestamp at time zone t.time_zone into since from public.tenants t where t.id=workspace;
 boss:=exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.role in ('owner','manager'));
 return (with mine as materialized(select coalesce(b.place,q.place) as place,coalesce(u.email::text,'Former teammate') as maker,to_char(f.at at time zone t.time_zone,'YYYY-MM') as month,coalesce(b.state in ('booked','running','done'),false) as booked,v.total
   from crm_fake.quotes q join public.tenants t on t.id=q.tenant_id join crm_fake.quote_versions v on v.tenant_id=q.tenant_id and v.quote_id=q.id and v.n=q.n join public.leads l on l.tenant_id=q.tenant_id and l.id=q.lead_id and public.visible_lead(workspace,l.assigned)
   cross join lateral (select min(x.sent_at) as at from crm_fake.quote_versions x where x.tenant_id=q.tenant_id and x.quote_id=q.id) f left join crm_fake.bookings b on b.tenant_id=q.tenant_id and b.quote_id=q.id and b.state<>'cancelled'
   left join public.memberships m on m.tenant_id=q.tenant_id and m.user_id=q.created_by and m.active left join auth.users u on u.id=m.user_id where q.tenant_id=workspace and f.at>=since),
  sums as (select k.kind,k.name,count(*) as sent,count(*) filter(where m.booked) as booked from mine m cross join lateral (values('places',m.place),('makers',case when boss then m.maker end),('months',m.month)) k(kind,name) where k.name is not null group by k.kind,k.name),
  ranked as (select s.*,row_number() over(partition by s.kind order by case when s.kind='months' then s.name end desc,s.sent desc,s.name) as at from sums s)
  select jsonb_build_object('sent',(select count(*) from mine),'booked',(select count(*) from mine m where m.booked),'worth',(select coalesce(sum(m.total) filter(where m.booked),0) from mine m))
   ||(select jsonb_object_agg(g.kind,(select coalesce(jsonb_agg(jsonb_build_object('name',r.name,'sent',r.sent,'booked',r.booked) order by r.at),'[]') from ranked r where r.kind=g.kind and r.at<=20)) from (values('places'),('makers'),('months')) g(kind)));
end $$;
-- Quotes get a place, so a report can say which one sells. Functions of 105 and 109, with that and with bookings added.
drop function public.save_quote(uuid,uuid,integer,uuid,text,jsonb,bigint,text,jsonb,date,bigint);
create or replace function public.save_quote(workspace uuid,quote uuid,expected integer,lead uuid,title text,quote_lines jsonb,discount bigint,note text,day_plan jsonb,valid_until date,agreed bigint,quote_place text default null) returns void language plpgsql security definer set search_path='' as $$
declare q crm_fake.quotes; v crm_fake.quote_versions; clean text:=btrim(title); spot text:=nullif(btrim(quote_place),''); words text:=nullif(btrim(note,E' \t\r\n'),''); rows jsonb; plan jsonb; goods numeric; next_number bigint;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 rows:=crm_fake.clean_lines(quote_lines); plan:=crm_fake.clean_days(day_plan);
 select sum((x->>'price')::numeric*(x->>'quantity')::integer) into goods from jsonb_array_elements(rows) x;
 if quote is null or clean is null or clean='' or not crm_fake.plain(clean,60) or not crm_fake.plain(spot,60) or length(words)>300 or words ~ '[\u0001-\u0009\u000B-\u001F\u007F]' or discount is null or discount<0 or discount>goods or goods-discount>1000000000000 or agreed is distinct from goods-discount
   or valid_until is not null and valid_until not between date '2020-01-01' and date '2100-01-01' then raise invalid_parameter_value; end if;
 if expected is null then
  perform public.require_lead_editor(workspace,lead);
  select * into q from crm_fake.quotes x where x.tenant_id=workspace and x.id=quote;
  -- The same new quote sent again after a lost answer.
  if q.id is not null then
   select * into v from crm_fake.quote_versions x where x.tenant_id=workspace and x.quote_id=quote and x.n=1;
   if q.version=0 and q.lead_id=lead and q.title=clean and q.place is not distinct from spot and q.created_by=auth.uid() and v.lines=rows and v.discount=save_quote.discount and v.note is not distinct from words and v.day_plan=plan and v.valid_until is not distinct from save_quote.valid_until then return; end if;
   raise exception 'refresh_required';
  end if;
  if (select count(*) from crm_fake.quotes x where x.tenant_id=workspace and x.lead_id=lead)>=100 then raise exception 'too_many' using errcode='54000'; end if;
  perform pg_advisory_xact_lock(7105,hashtext(workspace::text));
  select coalesce(max(x.number),0)+1 into next_number from crm_fake.quotes x where x.tenant_id=workspace;
  insert into crm_fake.quotes(tenant_id,id,number,lead_id,title,place,created_by) values(workspace,quote,next_number,lead,clean,spot,auth.uid());
  insert into crm_fake.quote_versions(tenant_id,quote_id,n,lines,discount,total,note,day_plan,valid_until) values(workspace,quote,1,rows,save_quote.discount,agreed,words,plan,save_quote.valid_until);
  insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'deal','Quote made: '||clean||' · '||crm_fake.rupees(agreed));
  return;
 end if;
 q:=crm_fake.own_quote(workspace,quote,expected);
 if q.lead_id is distinct from lead or q.state='accepted' or not crm_fake.section_on(workspace,'quotes') then raise exception 'refresh_required'; end if;
 select * into v from crm_fake.quote_versions x where x.tenant_id=workspace and x.quote_id=quote and x.n=q.n;
 if v.sent_at is null then
  update crm_fake.quote_versions x set lines=rows,discount=save_quote.discount,total=agreed,note=words,day_plan=plan,valid_until=save_quote.valid_until where x.tenant_id=workspace and x.quote_id=quote and x.n=q.n;
 else
  if q.n>=50 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.quote_versions(tenant_id,quote_id,n,lines,discount,total,note,day_plan,valid_until) values(workspace,quote,q.n+1,rows,save_quote.discount,agreed,words,plan,save_quote.valid_until);
  insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'deal','Quote changed: '||clean||' · '||crm_fake.rupees(agreed));
 end if;
 update crm_fake.quotes x set title=clean,place=spot,n=case when v.sent_at is null then x.n else x.n+1 end,state='draft',reason=null,decided_at=null,version=x.version+1 where x.tenant_id=workspace and x.id=quote;
end $$;
create or replace function crm_fake.quote_row(q crm_fake.quotes) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',q.id,'version',q.version,'number',q.number,'lead',q.lead_id,'lead_name',l.name,'title',q.title,'place',q.place,'state',q.state,'reason',q.reason,'n',q.n,'lines',v.lines,'discount',v.discount,'total',v.total,'note',v.note,'day_plan',v.day_plan,'valid_until',v.valid_until,
  'late',q.state in ('draft','sent') and coalesce(v.valid_until<crm_fake.today(q.tenant_id),false),'today',crm_fake.today(q.tenant_id),
  'older',(select coalesce(jsonb_agg(jsonb_build_object('n',o.n,'total',o.total,'sent_at',o.sent_at) order by o.n desc),'[]') from crm_fake.quote_versions o where o.tenant_id=q.tenant_id and o.quote_id=q.id and o.n<q.n),
  'dues',d.dues,'can_ask',q.state='accepted' and v.total>=100 and d.dues='[]' and crm_fake.section_on(q.tenant_id,'payments') and exists(select from crm_fake.payment_accounts x where x.tenant_id=q.tenant_id and x.enabled))
 from crm_fake.quote_versions v join public.leads l on l.tenant_id=q.tenant_id and l.id=q.lead_id
 cross join lateral (select coalesce(jsonb_agg(crm_fake.due_row(z) order by z.due_on,z.id),'[]') as dues from crm_fake.dues z where z.tenant_id=q.tenant_id and z.quote_id=q.id and z.kind='collect' and z.cancelled_at is null) d
 where v.tenant_id=q.tenant_id and v.quote_id=q.id and v.n=q.n
$$;
create or replace function crm_fake.quotes_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('number',q.number,'title',q.title,'place',q.place,'state',q.state,'reason',q.reason,'version',v.n,'lines',v.lines,'discount_paise',v.discount,'total_paise',v.total,'currency','INR','note',v.note,'day_plan',v.day_plan,'valid_until',v.valid_until,'sent_at',v.sent_at) order by q.number,v.n),'[]') from crm_fake.quotes q join crm_fake.quote_versions v on v.tenant_id=q.tenant_id and v.quote_id=q.id where q.tenant_id=w and q.lead_id=lead
$$;
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('courses',true,1),('applications',true,2),('people',true,3),('services',true,4),('packages',true,5),('rooms',true,6),('visits',true,7),('memberships',true,8),('quotes',true,9),('bookings',true,10),('jobs',true,11),('payments',true,12),('offers',true,13),('products',true,14),('orders',true,15),('ads',false,16),('assistant',false,17)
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'jobs',crm_fake.jobs_of(workspace,lead),'stays',crm_fake.stays_of(workspace,lead),'bookings',crm_fake.bookings_of(workspace,lead),'payments',crm_fake.dues_of(workspace,lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
do $$ declare f text; begin
 foreach f in array array['list_bookings(uuid,text,integer)','lead_bookings(uuid,uuid)','booking_days(uuid,date)','set_day_limit(uuid,integer)','save_booking(uuid,uuid,integer,uuid,text,text,date,date,integer,uuid,integer,text)','move_booking(uuid,uuid,integer,text)','send_booking(uuid,uuid,uuid,uuid,integer)','booking_report(uuid,integer)','save_quote(uuid,uuid,integer,uuid,text,jsonb,bigint,text,jsonb,date,bigint,text)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
