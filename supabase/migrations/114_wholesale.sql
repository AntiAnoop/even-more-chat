-- Wholesale (ADR 014): companies with several contacts, packs, minimum orders and price by quantity, an order made from a quote, and orders that leave in parts.
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','courses','applications','people','dealers','services','vehicles','packages','rooms','visits','drives','tables','filings','memberships','quotes','bookings','jobs','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,'dealers',true,coalesce((select max(s.position)+1 from crm_fake.workspace_sections s where s.tenant_id=t.id),0) from public.tenants t where t.closed_at is null and t.category='wholesale' on conflict do nothing;
-- minimum: the smallest usual order. tiers: [{from,price}], the price of one from this many. Both guide the team.
alter table public.products add column pack text check(length(pack) between 1 and 40 and pack !~ '[[:cntrl:]]'), add column minimum integer check(minimum between 1 and 99999), add column tiers jsonb not null default '[]' check(jsonb_typeof(tiers)='array' and jsonb_array_length(tiers)<=5);
alter table public.order_lines drop constraint order_lines_quantity_check, add constraint order_lines_quantity_check check(quantity between 1 and 99999);
alter table crm_fake.return_lines drop constraint return_lines_quantity_check, add constraint return_lines_quantity_check check(quantity between 1 and 99999);
alter table public.orders add column quote_id uuid;
create unique index orders_quote on public.orders(tenant_id,quote_id) where quote_id is not null and state<>'cancelled';
alter table public.order_events drop constraint order_events_kind_check;
do $$ declare c text; begin select pg_get_constraintdef(oid) into c from pg_constraint where conrelid='public.order_events'::regclass and contype='c' and conname like '%kind%'; if c is not null then raise exception 'order_events has another rule: %',c; end if; end $$;
alter table public.order_events add constraint order_events_kind_check check(kind in ('made','state','paid','edited','delivery','return','part','unpart'));
create table crm_fake.order_parts(
 tenant_id uuid not null, id uuid not null, order_id uuid not null, n integer not null, lines jsonb not null check(jsonb_typeof(lines)='array'), carrier text check(length(carrier) between 1 and 60), reference text check(length(reference) between 1 and 60),
 left_on date not null, undone boolean not null default false, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), unique(tenant_id,order_id,n), foreign key(tenant_id,order_id) references public.orders(tenant_id,id) on delete cascade);
create table crm_fake.dealers(
 tenant_id uuid not null references public.tenants(id), id uuid not null, name text not null check(length(name) between 1 and 80 and name=btrim(name) and name !~ '[[:cntrl:]]'), area text check(length(area) between 1 and 60 and area !~ '[[:cntrl:]]'), note text check(length(note) between 1 and 300),
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create unique index dealers_named on crm_fake.dealers(tenant_id,lower(name),lower(coalesce(area,'')));
create table crm_fake.dealer_people(
 tenant_id uuid not null, lead_id uuid not null, dealer_id uuid not null, part text not null check(part in ('owner','buyer','accounts','other')), primary key(tenant_id,lead_id),
 foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,dealer_id) references crm_fake.dealers(tenant_id,id) on delete cascade);
create index dealer_people_of on crm_fake.dealer_people(tenant_id,dealer_id);
do $$ declare t text; begin
 foreach t in array array['order_parts','dealers','dealer_people'] loop
  execute format('alter table crm_fake.%I enable row level security; revoke all on crm_fake.%I from public,anon,authenticated; create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t,t,t);
 end loop;
end $$;
create trigger section_open before insert on crm_fake.dealers for each row execute function crm_fake.refuse_hidden('dealers');
create function crm_fake.release_dealer_people() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 -- A merged person keeps the company they had.
 if keep is not null then insert into crm_fake.dealer_people(tenant_id,lead_id,dealer_id,part) select p.tenant_id,keep,p.dealer_id,p.part from crm_fake.dealer_people p where p.tenant_id=old.tenant_id and p.lead_id=old.id on conflict do nothing; end if;
 delete from crm_fake.dealer_people where tenant_id=old.tenant_id and lead_id=old.id;
 return old;
end $$;
create trigger release_dealer_people before delete on public.leads for each row execute function crm_fake.release_dealer_people();
-- What one costs when somebody buys this many: never more than the usual price. A size or colour follows the product it belongs to.
create function crm_fake.trade_price(p public.products,quantity integer) returns bigint language sql stable set search_path='' as $$
 select least(coalesce(p.sale,p.price),(select (t->>'price')::bigint from jsonb_array_elements(case when p.parent_id is null then p.tiers else (select x.tiers from public.products x where x.tenant_id=p.tenant_id and x.id=p.parent_id) end) t where (t->>'from')::integer<=quantity order by (t->>'from')::integer desc limit 1))
$$;
create function crm_fake.clean_tiers(given jsonb,price bigint) returns jsonb language plpgsql immutable set search_path='' as $$
declare x jsonb; before integer:=1; cost bigint:=price; out_of jsonb:='[]';
begin
 if given is null or jsonb_typeof(given)<>'array' or jsonb_array_length(given)>5 then raise invalid_parameter_value; end if;
 for x in select v from jsonb_array_elements(given) v loop
  if jsonb_typeof(x)<>'object' or coalesce(x->>'from','') !~ '^[1-9][0-9]{0,4}$' or coalesce(x->>'price','') !~ '^[0-9]{1,10}$' or (x->>'from')::integer<=before or (x->>'price')::bigint>=cost then raise invalid_parameter_value; end if;
  before:=(x->>'from')::integer; cost:=(x->>'price')::bigint; out_of:=out_of||jsonb_build_object('from',before,'price',cost);
 end loop;
 return out_of;
end $$;
-- How many of one line have left so far.
create function crm_fake.sent_out(w uuid,purchase uuid,line uuid) returns integer language sql stable set search_path='' as $$
 select coalesce(sum((x->>'quantity')::integer),0)::integer from crm_fake.order_parts p,jsonb_array_elements(p.lines) x where p.tenant_id=w and p.order_id=purchase and not p.undone and x->>'line'=line::text
$$;
create function crm_fake.part_text(p crm_fake.order_parts) returns text language sql stable set search_path='' as $$
 select string_agg((x.v->>'name')||' x '||(x.v->>'quantity'),', ' order by x.n) from jsonb_array_elements(p.lines) with ordinality x(v,n)
$$;
-- Some of the goods leave. The last part makes the order shipped, which starts the usual messages.
create function public.send_part(workspace uuid,purchase uuid,expected integer,part_id uuid,goods jsonb,carrier text,reference text,left_on date) returns void language plpgsql security definer set search_path='' as $$
declare o public.orders; p crm_fake.order_parts; firm text:=nullif(btrim(carrier),''); bill text:=nullif(btrim(reference),''); rows jsonb;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select x.* into p from crm_fake.order_parts x where x.tenant_id=workspace and x.id=part_id;
 o:=crm_fake.own_order(workspace,purchase,case when p.order_id=purchase and p.created_by=auth.uid() then (select x.version from public.orders x where x.tenant_id=workspace and x.id=purchase) else expected end);
 if part_id is null or goods is null or jsonb_typeof(goods)<>'array' or jsonb_array_length(goods) not between 1 and 50 or firm is not null and not crm_fake.plain(firm,60) or bill is not null and not crm_fake.plain(bill,60)
   or left_on is null or left_on not between crm_fake.today(workspace)-366 and crm_fake.today(workspace)+1
   or exists(select from jsonb_array_elements(goods) g where jsonb_typeof(g)<>'object' or coalesce(g->>'quantity','') !~ '^[1-9][0-9]{0,4}$') or (select count(distinct g->>'line') from jsonb_array_elements(goods) g)<>jsonb_array_length(goods) then raise invalid_parameter_value; end if;
 select jsonb_agg(jsonb_build_object('line',l.id,'name',l.name,'quantity',(g.v->>'quantity')::integer) order by l.place) into rows from jsonb_array_elements(goods) g(v) join public.order_lines l on l.tenant_id=workspace and l.order_id=purchase and l.id::text=g.v->>'line';
 if p.id is not null then
  -- The same part sent again after a lost answer.
  if p.order_id=purchase and p.created_by=auth.uid() and not p.undone and (p.lines,p.carrier,p.reference,p.left_on) is not distinct from (rows,firm,bill,send_part.left_on) then return; end if;
  raise exception 'refresh_required';
 end if;
 if o.state not in ('confirmed','packed') or rows is null or jsonb_array_length(rows)<>jsonb_array_length(goods)
   or exists(select from jsonb_array_elements(rows) r join public.order_lines l on l.tenant_id=workspace and l.id::text=r->>'line' where crm_fake.sent_out(workspace,purchase,l.id)+(r->>'quantity')::integer>l.quantity) then raise exception 'refresh_required'; end if;
 if (select count(*) from crm_fake.order_parts x where x.tenant_id=workspace and x.order_id=purchase)>=50 then raise exception 'too_many' using errcode='54000'; end if;
 insert into crm_fake.order_parts(tenant_id,id,order_id,n,lines,carrier,reference,left_on,created_by) values(workspace,part_id,purchase,(select count(*)+1 from crm_fake.order_parts x where x.tenant_id=workspace and x.order_id=purchase),rows,firm,bill,send_part.left_on,auth.uid()) returning * into p;
 insert into public.order_events(tenant_id,order_id,actor,kind,detail) values(workspace,purchase,auth.uid(),'part',crm_fake.part_text(p));
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,o.lead_id,auth.uid(),'details','Goods sent: #'||o.number||' · '||left(crm_fake.part_text(p),300));
 if exists(select from public.order_lines l where l.tenant_id=workspace and l.order_id=purchase and crm_fake.sent_out(workspace,purchase,l.id)<l.quantity) then
  update public.orders x set version=x.version+1 where x.tenant_id=workspace and x.id=purchase;
 else
  update public.orders x set state='shipped',courier=coalesce(nullif(x.courier,''),firm,''),version=x.version+1 where x.tenant_id=workspace and x.id=purchase;
  perform crm_fake.order_changed(workspace,purchase,'state',auth.uid());
 end if;
end $$;
-- A part written down by mistake, while the order is not complete.
create function public.undo_part(workspace uuid,purchase uuid,expected integer,part_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare o public.orders; p crm_fake.order_parts;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 o:=crm_fake.own_order(workspace,purchase,expected);
 update crm_fake.order_parts x set undone=true where x.tenant_id=workspace and x.order_id=purchase and x.id=part_id and not x.undone and o.state in ('confirmed','packed') returning * into p;
 if p.id is null then raise exception 'refresh_required'; end if;
 insert into public.order_events(tenant_id,order_id,actor,kind,detail) values(workspace,purchase,auth.uid(),'unpart',crm_fake.part_text(p));
 update public.orders x set version=x.version+1 where x.tenant_id=workspace and x.id=purchase;
end $$;
-- An accepted quote becomes an order at the quoted prices. A line with the name of one product takes that product, so its stock counts.
create function public.order_quote(workspace uuid,quote uuid,expected integer,purchase uuid) returns void language plpgsql security definer set search_path='' as $$
declare q crm_fake.quotes; v crm_fake.quote_versions; goods numeric;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 q:=crm_fake.own_quote(workspace,quote,expected);
 if purchase is null then raise invalid_parameter_value; end if;
 if exists(select from public.orders o where o.tenant_id=workspace and o.id=purchase and o.quote_id=q.id and o.created_by=auth.uid()) then return; end if;
 if q.state<>'accepted' or not crm_fake.section_on(workspace,'orders') or exists(select from public.orders o where o.tenant_id=workspace and (o.id=purchase or o.quote_id=q.id and o.state<>'cancelled')) then raise exception 'refresh_required'; end if;
 if (select count(*) from public.orders o where o.tenant_id=workspace and o.lead_id=q.lead_id)>=500 then raise exception 'too_many' using errcode='54000'; end if;
 select * into v from crm_fake.quote_versions x where x.tenant_id=workspace and x.quote_id=q.id and x.n=q.n;
 select sum((x->>'price')::numeric*(x->>'quantity')::integer) into goods from jsonb_array_elements(v.lines) x;
 if goods-v.discount>100000000000 or exists(select from jsonb_array_elements(v.lines) x where (x->>'price')::bigint>1000000000) then raise invalid_parameter_value; end if;
 insert into public.orders(tenant_id,id,number,lead_id,discount,subtotal,total,note,created_by,quote_id) values(workspace,purchase,crm_fake.next_order(workspace),q.lead_id,v.discount,goods,goods-v.discount,'',auth.uid(),q.id);
 insert into public.order_lines(tenant_id,order_id,place,product_id,name,code,price,quantity)
  select workspace,purchase,x.n,case when m.n=1 then m.ids[1] end,x.v->>'name',case when m.n=1 then m.codes[1] end,(x.v->>'price')::bigint,(x.v->>'quantity')::integer from jsonb_array_elements(v.lines) with ordinality x(v,n)
  cross join lateral (select count(*) as n,array_agg(p.id) as ids,array_agg(p.code) as codes from public.products p where p.tenant_id=workspace and p.shown and lower(btrim(left(p.name,60)))=lower(x.v->>'name') and not exists(select from public.products c where c.tenant_id=workspace and c.parent_id=p.id)) m;
 perform crm_fake.order_changed(workspace,purchase,'made',auth.uid());
end $$;
-- What this lead still owes past its day.
create function crm_fake.owes(w uuid,lead uuid) returns bigint language sql stable set search_path='' as $$
 select coalesce(sum(greatest(d.amount-crm_fake.due_paid(w,d.id),0)),0)::bigint from crm_fake.dues d where d.tenant_id=w and d.lead_id=lead and d.kind='collect' and d.cancelled_at is null and d.due_on<crm_fake.today(w)
$$;
-- A person who may not see every contact sees how many are left out, never who they are or what they bought.
create function crm_fake.dealer_row(d crm_fake.dealers) returns jsonb language sql stable security definer set search_path='' as $$
 with mine as materialized(select l.id,l.name,l.phone,p.part,public.visible_lead(d.tenant_id,l.assigned) as seen from crm_fake.dealer_people p join public.leads l on l.tenant_id=p.tenant_id and l.id=p.lead_id where p.tenant_id=d.tenant_id and p.dealer_id=d.id)
 select jsonb_build_object('id',d.id,'version',d.version,'name',d.name,'area',d.area,'note',d.note,'hidden',(select count(*) from mine m where not m.seen),
  'people',(select coalesce(jsonb_agg(jsonb_build_object('lead',m.id,'name',m.name,'phone',m.phone,'part',m.part) order by array_position(array['owner','buyer','accounts','other'],m.part),lower(m.name),m.id),'[]') from mine m where m.seen),
  'sold',(select coalesce(sum(o.total),0) from public.orders o join mine m on m.id=o.lead_id and m.seen where o.tenant_id=d.tenant_id and o.state not in ('cancelled','returned')),'owes',(select coalesce(sum(crm_fake.owes(d.tenant_id,m.id)),0) from mine m where m.seen))
$$;
-- A manager sees every company. An agent sees those with a contact they may see, and those without any contact.
create function crm_fake.sees_dealer(w uuid,dealer uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from crm_fake.dealers d where d.tenant_id=w and d.id=dealer) and (exists(select from public.memberships m where m.tenant_id=w and m.user_id=auth.uid() and m.active and m.role in ('owner','manager')) or not exists(select from crm_fake.dealer_people p where p.tenant_id=w and p.dealer_id=dealer)
  or exists(select from crm_fake.dealer_people p join public.leads l on l.tenant_id=p.tenant_id and l.id=p.lead_id where p.tenant_id=w and p.dealer_id=dealer and public.visible_lead(w,l.assigned)))
$$;
create function public.list_dealers(workspace uuid,search text,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare words text:=lower(btrim(coalesce(search,'')));
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if skip is null or skip not between 0 and 100000 or length(words)>60 then raise invalid_parameter_value; end if;
 return (select coalesce(jsonb_agg(crm_fake.dealer_row(d) order by lower(d.name),d.id),'[]') from (select x.* from crm_fake.dealers x where x.tenant_id=workspace and crm_fake.sees_dealer(workspace,x.id)
  and (words='' or strpos(lower(concat_ws(' ',x.name,x.area)),words)>0 or exists(select from crm_fake.dealer_people p join public.leads l on l.tenant_id=p.tenant_id and l.id=p.lead_id where p.tenant_id=workspace and p.dealer_id=x.id and public.visible_lead(workspace,l.assigned) and strpos(lower(concat_ws(' ',l.name,l.phone)),words)>0))
  order by lower(x.name),x.id offset skip limit 21) d);
end $$;
create function public.lead_dealer(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select crm_fake.dealer_row(d) from crm_fake.dealer_people p join crm_fake.dealers d on d.tenant_id=p.tenant_id and d.id=p.dealer_id where p.tenant_id=workspace and p.lead_id=lead);
end $$;
create function public.save_dealer(workspace uuid,dealer uuid,expected integer,dealer_name text,area text,note text) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.dealers; clean text:=btrim(dealer_name); spot text:=nullif(btrim(area),''); words text:=nullif(btrim(note,E' \t\r\n'),'');
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if dealer is null or clean is null or clean='' or not crm_fake.plain(clean,80) or spot is not null and not crm_fake.plain(spot,60) or length(words)>300 or words ~ '[\u0001-\u0009\u000B-\u001F\u007F]' then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7115,hashtext(workspace::text));
 select * into d from crm_fake.dealers x where x.tenant_id=workspace and x.id=dealer for update;
 if expected is null then
  if d.id is not null then
   if d.version=0 and d.created_by=auth.uid() and (d.name,d.area,d.note) is not distinct from (clean,spot,words) then return; end if;
   raise exception 'refresh_required';
  end if;
  if (select count(*) from crm_fake.dealers x where x.tenant_id=workspace)>=5000 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.dealers(tenant_id,id,name,area,note,created_by) values(workspace,dealer,clean,spot,words,auth.uid());
 else
  if d.id is null or d.version<>expected or not crm_fake.sees_dealer(workspace,dealer) or not crm_fake.section_on(workspace,'dealers') then raise exception 'refresh_required'; end if;
  update crm_fake.dealers x set name=clean,area=spot,note=words,version=x.version+1 where x.tenant_id=workspace and x.id=dealer;
 end if;
end $$;
create function public.remove_dealer(workspace uuid,dealer uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 delete from crm_fake.dealers x where x.tenant_id=workspace and x.id=dealer and x.version=expected;
 if not found then raise exception 'refresh_required'; end if;
end $$;
-- One person belongs to one company. No part: the person leaves it.
create function public.link_dealer(workspace uuid,lead uuid,dealer uuid,contact_part text) returns void language plpgsql security definer set search_path='' as $$
declare title text; had uuid;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 perform public.require_lead_editor(workspace,lead);
 if contact_part is not null and contact_part not in ('owner','buyer','accounts','other') then raise invalid_parameter_value; end if;
 if dealer is null or not crm_fake.sees_dealer(workspace,dealer) or not crm_fake.section_on(workspace,'dealers') then raise exception 'refresh_required'; end if;
 select x.name into title from crm_fake.dealers x where x.tenant_id=workspace and x.id=dealer for share;
 if title is null then raise exception 'refresh_required'; end if;
 select p.dealer_id into had from crm_fake.dealer_people p where p.tenant_id=workspace and p.lead_id=lead for update;
 if contact_part is null then
  delete from crm_fake.dealer_people p where p.tenant_id=workspace and p.lead_id=lead and p.dealer_id=dealer;
  if not found then raise exception 'refresh_required'; end if;
 else
  if had is distinct from dealer and (select count(*) from crm_fake.dealer_people p where p.tenant_id=workspace and p.dealer_id=dealer)>=50 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.dealer_people(tenant_id,lead_id,dealer_id,part) values(workspace,lead,dealer,contact_part) on conflict(tenant_id,lead_id) do update set dealer_id=excluded.dealer_id,part=excluded.part;
  if had is not distinct from dealer then return; end if;
 end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details',case when contact_part is null then 'Left the company: ' else 'Contact of the company: ' end||title);
end $$;
create function public.dealer_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since timestamptz;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 since:=(crm_fake.today(workspace)-(days-1))::timestamp at time zone 'Asia/Kolkata';
 return (with sales as materialized(select o.lead_id,count(*) as n,sum(o.total) as sold from public.orders o where o.tenant_id=workspace and o.state not in ('cancelled','returned') and o.created_at>=since group by 1),
  late as materialized(select x.lead_id,crm_fake.owes(workspace,x.lead_id) as owed from (select distinct d.lead_id from crm_fake.dues d where d.tenant_id=workspace and d.kind='collect' and d.cancelled_at is null and d.due_on<crm_fake.today(workspace)) x),
  mine as materialized(select d.id,d.name,d.area,coalesce(s.n,0) as n,coalesce(s.sold,0) as sold,coalesce(t.owed,0) as owed from public.leads l left join sales s on s.lead_id=l.id left join late t on t.lead_id=l.id left join crm_fake.dealer_people p on p.tenant_id=workspace and p.lead_id=l.id left join crm_fake.dealers d on d.tenant_id=workspace and d.id=p.dealer_id
   where l.tenant_id=workspace and public.visible_lead(workspace,l.assigned) and (s.n>0 or t.owed>0))
  select jsonb_build_object('others',(select jsonb_build_object('orders',coalesce(sum(m.n),0),'sold',coalesce(sum(m.sold),0),'owed',coalesce(sum(m.owed),0)) from mine m where m.id is null),
   'areas',(select coalesce(jsonb_agg(jsonb_build_object('name',x.area,'orders',x.n,'sold',x.sold,'owed',x.owed) order by x.sold desc,x.owed desc,x.area),'[]') from (select min(m.area) as area,sum(m.n) as n,sum(m.sold) as sold,sum(m.owed) as owed from mine m where m.id is not null group by lower(m.area) order by 3 desc,4 desc,1 limit 20) x),
   'dealers',(select coalesce(jsonb_agg(jsonb_build_object('name',x.name,'area',x.area,'orders',x.n,'sold',x.sold,'owed',x.owed) order by x.owed desc,x.sold desc,x.name),'[]') from (select m.id,m.name,m.area,sum(m.n) as n,sum(m.sold) as sold,sum(m.owed) as owed from mine m where m.id is not null group by 1,2,3 order by 6 desc,5 desc,2 limit 20) x)));
end $$;
-- Functions of earlier migrations, with the parts above added.
drop function public.list_products(uuid,text,text,integer); drop function public.save_product(uuid,uuid,integer,text,text,text,bigint,bigint,integer,text,boolean,text,boolean,text);
create or replace function public.list_products(workspace uuid,search text,kind text,skip integer) returns table(id uuid,version integer,name text,code text,description text,price bigint,sale bigint,stock integer,link text,shown boolean,photo uuid,choices integer,food text,pack text,minimum integer,tiers jsonb)
language plpgsql stable security definer set search_path='' as $$
declare wanted text:=lower(btrim(coalesce(search,'')));
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if length(wanted)>60 or skip is null or skip not between 0 and 10000 or coalesce(kind,'') not in ('','shown','in_stock','low','out','hidden') then raise invalid_parameter_value; end if;
 return query select p.id,p.version,p.name,p.code,p.description,p.price,p.sale,p.stock,p.link,p.shown,p.photo,p.choices,t.food,t.pack,t.minimum,t.tiers from crm_fake.product_rows(workspace) p join public.products t on t.tenant_id=workspace and t.id=p.id
 where p.parent_id is null and (wanted='' or strpos(lower(p.name),wanted)>0 or strpos(lower(coalesce(p.code,'')),wanted)>0 or strpos(p.codes,wanted)>0)
 and case coalesce(kind,'') when 'shown' then p.shown when 'in_stock' then p.stock is null or p.stock>0
  when 'low' then p.fewest between 1 and 5 or p.choices>0 and exists(select from public.products c where c.tenant_id=workspace and c.parent_id=p.id and c.stock between 1 and 5) when 'out' then p.fewest=0 when 'hidden' then not p.shown else true end
 order by lower(p.name),p.id offset skip limit 21;
end $$;
create or replace function public.save_product(workspace uuid,product uuid,expected integer,product_name text,code text,about text,price bigint,sale bigint,stock integer,link text,shown boolean,photo text,clear_photo boolean,food text default 'keep',trade jsonb default null)
returns void language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare old public.products; title text:=btrim(product_name); sku text:=nullif(btrim(code),''); words text:=btrim(coalesce(about,''),E' \t\r\n'); site text:=nullif(btrim(link),''); picture uuid; packed text; fewest integer; steps jsonb;
begin
 perform public.require_lead_manager(workspace);
 if product is null or title is null or length(title) not between 1 and 100 or title ~ '[[:cntrl:]]' or length(sku)>40 or sku ~ '[[:cntrl:]]' or length(words)>1000 or words ~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F]'
   or price is null or price not between 0 and 1000000000 or sale<0 or sale>=price or stock not between 0 and 1000000 or not crm_fake.good_link(site,500) or shown is null or coalesce(food,'keep') not in ('keep','veg','egg','nonveg') or clear_photo is null
   or (photo is not null and (clear_photo or length(photo)>1398104)) then raise invalid_parameter_value; end if;
 -- Older apps do not know about packs: what is there stays.
 if trade is not null then
  if jsonb_typeof(trade)<>'object' or coalesce(trade->>'minimum','1') !~ '^[1-9][0-9]{0,4}$' then raise invalid_parameter_value; end if;
  packed:=nullif(btrim(trade->>'pack'),''); fewest:=(trade->>'minimum')::integer; steps:=crm_fake.clean_tiers(coalesce(nullif(trade->'tiers','null'),'[]'),coalesce(sale,price));
  if packed is not null and not crm_fake.plain(packed,40) then raise invalid_parameter_value; end if;
 end if;
 perform pg_advisory_xact_lock(7064,hashtext(workspace::text));
 select * into old from public.products p where p.tenant_id=workspace and p.id=product for update;
 if expected is null and found then
   -- The same new product sent again after a lost answer.
   if old.version=0 and old.created_by=auth.uid() and (old.name,old.code,old.description,old.price,old.sale,old.stock,old.link,old.shown) is not distinct from (title,sku,words,price,sale,stock,site,shown) and old.food is not distinct from nullif(save_product.food,'keep') and (old.pack,old.minimum,old.tiers) is not distinct from (packed,fewest,coalesce(steps,'[]'))
     and photo is not distinct from (select translate(encode(f.bytes,'base64'),E'\n','') from crm_fake.product_photos f where f.tenant_id=workspace and f.id=old.photo) then return; end if;
   raise invalid_parameter_value;
 end if;
 if old.parent_id is not null then raise invalid_parameter_value; end if;
 if expected is not null and (old.id is null or old.version<>expected) then raise exception 'refresh_required'; end if;
 if expected is null and (select count(*) from public.products p where p.tenant_id=workspace and p.parent_id is null)>=1000 then raise exception 'too_many' using errcode='54000'; end if;
 picture:=case when photo is not null then crm_fake.keep_photo(workspace,photo) when not clear_photo then old.photo end;
 if expected is null then
   insert into public.products(tenant_id,id,name,code,description,price,sale,stock,link,shown,photo,food,pack,minimum,tiers,created_by) values(workspace,product,title,sku,words,price,sale,stock,site,shown,picture,nullif(save_product.food,'keep'),packed,fewest,coalesce(steps,'[]'),auth.uid());
 else
   update public.products p set name=title,code=sku,description=words,price=save_product.price,sale=save_product.sale,stock=save_product.stock,link=site,shown=save_product.shown,photo=picture,food=case when save_product.food='keep' then p.food else save_product.food end,pack=case when trade is null then p.pack else packed end,minimum=case when trade is null then p.minimum else fewest end,tiers=coalesce(steps,p.tiers),version=p.version+1,updated_at=clock_timestamp()
   where p.tenant_id=workspace and p.id=product;
   if old.photo is distinct from picture then perform crm_fake.drop_photo(workspace,old.photo); end if;
 end if;
end $$;
create or replace function crm_fake.order_items(w uuid,purchase uuid,items jsonb) returns table(place integer,product_id uuid,name text,code text,price bigint,quantity integer) language plpgsql stable set search_path='' as $$
declare i jsonb; n integer:=0;
begin
 if items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 50 or length(items::text)>10000 then raise invalid_parameter_value; end if;
 for i in select value from jsonb_array_elements(items) loop
   n:=n+1;
   if jsonb_typeof(i)<>'object' or not coalesce(jsonb_typeof(i->'quantity')='number' and i->>'quantity' ~ '^[1-9][0-9]{0,4}$',false) then raise invalid_parameter_value; end if;
   if i?'line' then return query select n,l.product_id,l.name,l.code,
     -- The agreed price stays, unless the number changed and the price goes by number. A quoted price always stays.
     case when l.quantity=(i->>'quantity')::integer or o.quote_id is not null then l.price else coalesce((select crm_fake.trade_price(p,(i->>'quantity')::integer) from public.products p left join public.products m on m.tenant_id=w and m.id=p.parent_id where p.tenant_id=w and p.id=l.product_id and coalesce(m.tiers,p.tiers)<>'[]'),l.price) end,
     (i->>'quantity')::integer from public.order_lines l join public.orders o on o.tenant_id=w and o.id=l.order_id where l.tenant_id=w and l.order_id=purchase and l.id::text=i->>'line';
   else return query select n,p.id,p.name,p.code,crm_fake.trade_price(p,(i->>'quantity')::integer),(i->>'quantity')::integer from public.products p where p.tenant_id=w and p.id::text=i->>'product' and p.shown and not exists(select from public.products c where c.tenant_id=p.tenant_id and c.parent_id=p.id); end if;
   -- Removed or hidden since the person looked.
   if not found then raise exception 'refresh_required'; end if;
 end loop;
end $$;
create or replace function public.ask_return(workspace uuid,purchase uuid,expected integer,back uuid,outcome text,reason text,words text,goods jsonb) returns void language plpgsql security definer set search_path='' as $$
declare o public.orders; r crm_fake.returns; clean text:=btrim(coalesce(words,''),E' \t\r\n');
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 o:=crm_fake.own_order(workspace,purchase,expected);
 if back is null or outcome is null or outcome not in ('refund','exchange') or reason is null or reason not in ('size','damaged','wrong','quality','mind','other') or length(clean)>500 or clean ~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F]'
  or goods is null or jsonb_typeof(goods)<>'array' or jsonb_array_length(goods) not between 1 and 100 then raise invalid_parameter_value; end if;
 if exists(select from jsonb_array_elements(goods) g where jsonb_typeof(g)<>'object' or coalesce(g->>'line','') !~ '^[0-9a-f-]{36}$' or coalesce(g->>'quantity','') !~ '^[1-9][0-9]{0,4}$' or coalesce(g->>'swap','00000000-0000-0000-0000-000000000000') !~ '^[0-9a-f-]{36}$' or (g->>'swap' is null)<>(outcome='refund')) then raise invalid_parameter_value; end if;
 select * into r from crm_fake.returns x where x.tenant_id=workspace and x.id=back;
 -- The same request sent again after a lost answer.
 if r.id is not null then if r.order_id=purchase and r.created_by=auth.uid() and r.kind=outcome then return; end if; raise exception 'refresh_required'; end if;
 if o.state<>'delivered' or (select count(distinct g->>'line') from jsonb_array_elements(goods) g)<>jsonb_array_length(goods)
  or exists(select from jsonb_to_recordset(goods) g(line uuid,quantity integer) left join public.order_lines l on l.tenant_id=workspace and l.order_id=purchase and l.id=g.line where l.id is null or g.quantity+crm_fake.sent_back(workspace,l.id)>l.quantity)
  or exists(select from jsonb_to_recordset(goods) g(swap uuid) left join public.products p on p.tenant_id=workspace and p.id=g.swap where g.swap is not null and p.id is null) then raise exception 'refresh_required'; end if;
 insert into crm_fake.returns(tenant_id,id,order_id,kind,reason,note,created_by) values(workspace,back,purchase,outcome,ask_return.reason,clean,auth.uid()) returning * into r;
 insert into crm_fake.return_lines(tenant_id,return_id,line_id,quantity,swap_id,swap_name) select workspace,back,g.line,g.quantity,g.swap,p.name||coalesce(' ('||nullif(concat_ws(', ',p.size,p.colour),'')||')','') from jsonb_to_recordset(goods) g(line uuid,quantity integer,swap uuid) left join public.products p on p.tenant_id=workspace and p.id=g.swap;
 perform crm_fake.return_happened(r);
exception when invalid_text_representation then raise invalid_parameter_value;
end $$;
create or replace function public.get_order(workspace uuid,purchase uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o public.orders; l public.leads;
begin
 select * into o from public.orders x where x.tenant_id=workspace and x.id=purchase;
 select * into l from public.leads x where x.tenant_id=workspace and x.id=o.lead_id;
 if l.id is null or not public.visible_lead(workspace,l.assigned) then raise insufficient_privilege; end if;
 return jsonb_build_object('id',o.id,'number',o.number,'version',o.version,'lead_id',o.lead_id,'lead_name',l.name,'state',o.state,'paid',o.paid,'delivery',o.delivery,'discount',o.discount,'coupon',o.coupon,'due',(select crm_fake.due_row(d) from crm_fake.dues d where d.tenant_id=workspace and d.order_id=o.id and d.kind='collect' and d.cancelled_at is null),
  'can_ask',not exists(select from crm_fake.dues z where z.tenant_id=workspace and z.quote_id=o.quote_id and z.cancelled_at is null) and o.state not in ('cancelled','returned') and o.paid<>'paid' and o.total>=100 and crm_fake.section_on(workspace,'payments') and exists(select from crm_fake.payment_accounts a where a.tenant_id=workspace and a.enabled),'subtotal',o.subtotal,'total',o.total,
  'pickup',o.pickup,'address',o.address,'note',o.note,'courier',o.courier,'tracking',o.tracking,'external',o.external,'created_at',o.created_at,'moves',crm_fake.open_moves(workspace,o),
  'lines',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'product_id',x.product_id,'name',x.name,'code',x.code,'price',x.price,'quantity',x.quantity,'sum',x.price*x.quantity,'taken',x.taken>0,'sent',crm_fake.sent_out(workspace,o.id,x.id),'back',crm_fake.sent_back(workspace,x.id)) order by x.place),'[]') from public.order_lines x where x.tenant_id=workspace and x.order_id=o.id),
  'quoted',o.quote_id is not null,'parts',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'n',p.n,'goods',crm_fake.part_text(p),'carrier',p.carrier,'reference',p.reference,'left_on',p.left_on,'undone',p.undone) order by p.n),'[]') from crm_fake.order_parts p where p.tenant_id=workspace and p.order_id=o.id),
  'returns',(select coalesce(jsonb_agg(crm_fake.return_row(r) order by r.created_at desc,r.id),'[]') from crm_fake.returns r where r.tenant_id=workspace and r.order_id=o.id),
  'can_return',o.state='delivered' and exists(select from public.order_lines x where x.tenant_id=workspace and x.order_id=o.id and x.quantity>crm_fake.sent_back(workspace,x.id)),
  'events',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'at',e.at,'kind',e.kind,'detail',e.detail,'by',case when e.actor=auth.uid() then 'You' when e.actor is not null then coalesce((select u.email::text from auth.users u where u.id=e.actor and exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role='owner')),'Teammate') end) order by e.seq desc),'[]')
    from (select * from public.order_events y where y.tenant_id=workspace and y.order_id=o.id order by y.seq desc limit 100) e));
end $$;
-- Goods that left cannot be cancelled away, and an order that left in parts is shipped by its last part.
create function crm_fake.open_moves(w uuid,o public.orders) returns text[] language sql stable set search_path='' as $$
 select case when o.state in ('confirmed','packed') and exists(select from crm_fake.order_parts p where p.tenant_id=w and p.order_id=o.id and not p.undone) then array_remove(array_remove(array_remove(crm_fake.order_moves(o.state),'cancelled'),'shipped'),'delivered') else crm_fake.order_moves(o.state) end
$$;
create or replace function public.move_order(workspace uuid,purchase uuid,expected integer,next_state text,restock boolean) returns text[] language plpgsql security definer set search_path='' as $$
declare o public.orders; short text[];
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 -- What earlier states started is no longer true. Before the order and its lead are locked, because runs come first.
 if next_state in ('cancelled','returned') then
   perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
   perform crm_fake.stop_order_due(workspace,purchase);
   perform crm_fake.end_event_runs(workspace,e.id,'order_'||next_state) from (select v.id from public.order_events v where v.tenant_id=workspace and v.order_id=purchase and v.kind in ('made','state') order by v.id) e;
 end if;
 o:=crm_fake.own_order(workspace,purchase,expected);
 if next_state is null or restock is null or not next_state=any(crm_fake.open_moves(workspace,o)) then raise invalid_parameter_value; end if;
 perform 1 from public.products p where p.tenant_id=workspace and p.id in (select l.product_id from public.order_lines l where l.tenant_id=workspace and l.order_id=purchase) order by p.id for update;
 if next_state='confirmed' then
   select array_agg(p.name order by p.name) into short from public.products p join (select l.product_id,sum(l.quantity) as n from public.order_lines l where l.tenant_id=workspace and l.order_id=purchase group by 1) x on x.product_id=p.id
   where p.tenant_id=workspace and p.stock<x.n;
   if short is not null then return short; end if;
   update public.order_lines l set taken=l.quantity from public.products p where l.tenant_id=workspace and l.order_id=purchase and p.tenant_id=workspace and p.id=l.product_id and p.stock is not null;
   update public.products p set stock=p.stock-x.n,version=p.version+1,updated_at=clock_timestamp() from (select l.product_id,sum(l.taken) as n from public.order_lines l where l.tenant_id=workspace and l.order_id=purchase and l.taken>0 group by 1) x
   where p.tenant_id=workspace and p.id=x.product_id;
 elsif next_state in ('cancelled','returned') and restock then
   update public.products p set stock=least(p.stock+x.n,1000000),version=p.version+1,updated_at=clock_timestamp() from (select l.product_id,sum(l.taken) as n from public.order_lines l where l.tenant_id=workspace and l.order_id=purchase and l.taken>0 group by 1) x
   where p.tenant_id=workspace and p.id=x.product_id and p.stock is not null;
   update public.order_lines l set taken=0 where l.tenant_id=workspace and l.order_id=purchase and l.taken>0;
 end if;
 update public.orders x set state=next_state,version=x.version+1 where x.tenant_id=workspace and x.id=purchase;
 -- Nobody pays for it any more. Money that came stays, to be sent back.
 if next_state in ('cancelled','returned') then perform crm_fake.drop_order_due(workspace,purchase,false); end if;
 perform crm_fake.order_changed(workspace,purchase,'state',auth.uid());
 return '{}';
end $$;
create or replace function crm_fake.quote_row(q crm_fake.quotes) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',q.id,'version',q.version,'number',q.number,'lead',q.lead_id,'lead_name',l.name,'title',q.title,'place',q.place,'state',q.state,'reason',q.reason,'n',q.n,'lines',v.lines,'discount',v.discount,'total',v.total,'note',v.note,'day_plan',v.day_plan,'valid_until',v.valid_until,
  'late',q.state in ('draft','sent') and coalesce(v.valid_until<crm_fake.today(q.tenant_id),false),'today',crm_fake.today(q.tenant_id),
  'older',(select coalesce(jsonb_agg(jsonb_build_object('n',o.n,'total',o.total,'sent_at',o.sent_at) order by o.n desc),'[]') from crm_fake.quote_versions o where o.tenant_id=q.tenant_id and o.quote_id=q.id and o.n<q.n),
  'order',(select jsonb_build_object('id',o.id,'number',o.number) from public.orders o where o.tenant_id=q.tenant_id and o.quote_id=q.id and o.state<>'cancelled'),'dues',d.dues,'can_ask',not exists(select from public.orders o where o.tenant_id=q.tenant_id and o.quote_id=q.id and o.state<>'cancelled') and q.state='accepted' and v.total>=100 and d.dues='[]' and crm_fake.section_on(q.tenant_id,'payments') and exists(select from crm_fake.payment_accounts x where x.tenant_id=q.tenant_id and x.enabled))
 from crm_fake.quote_versions v join public.leads l on l.tenant_id=q.tenant_id and l.id=q.lead_id
 cross join lateral (select coalesce(jsonb_agg(crm_fake.due_row(z) order by z.due_on,z.id),'[]') as dues from crm_fake.dues z where z.tenant_id=q.tenant_id and z.quote_id=q.id and z.kind='collect' and z.cancelled_at is null) d
 where v.tenant_id=q.tenant_id and v.quote_id=q.id and v.n=q.n
$$;
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('courses',true,1),('applications',true,2),('people',true,3),('dealers',true,4),('services',true,5),('vehicles',true,6),('packages',true,7),('rooms',true,8),('visits',true,9),('drives',true,10),('tables',true,11),('filings',true,12),('memberships',true,13),('quotes',true,14),('bookings',true,15),('jobs',true,16),('payments',true,17),('offers',true,18),('products',true,19),('orders',true,20),('ads',false,21),('assistant',false,22)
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
  'dealers',(select count(*) from crm_fake.dealers d where d.tenant_id=workspace),
  'filings',(select count(*) from crm_fake.filings f where f.tenant_id=workspace and f.state='open'),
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'jobs',crm_fake.jobs_of(workspace,lead),'stays',crm_fake.stays_of(workspace,lead),'bookings',crm_fake.bookings_of(workspace,lead),'drives',crm_fake.drives_of(workspace,lead),'tables',crm_fake.tables_of(workspace,lead),'filings',crm_fake.filings_of(workspace,lead),'company',(select jsonb_build_object('name',d.name,'area',d.area,'part',p.part) from crm_fake.dealer_people p join crm_fake.dealers d on d.tenant_id=p.tenant_id and d.id=p.dealer_id where p.tenant_id=workspace and p.lead_id=lead),'sent_goods',(select coalesce(jsonb_agg(jsonb_build_object('order',o.number,'goods',crm_fake.part_text(p),'carrier',p.carrier,'reference',p.reference,'left_on',p.left_on,'undone',p.undone) order by o.number,p.n),'[]') from crm_fake.order_parts p join public.orders o on o.tenant_id=p.tenant_id and o.id=p.order_id where p.tenant_id=workspace and o.lead_id=lead),'payments',crm_fake.dues_of(workspace,lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
do $$ declare f text; begin
 foreach f in array array['send_part(uuid,uuid,integer,uuid,jsonb,text,text,date)','undo_part(uuid,uuid,integer,uuid)','order_quote(uuid,uuid,integer,uuid)','list_dealers(uuid,text,integer)','lead_dealer(uuid,uuid)','save_dealer(uuid,uuid,integer,text,text,text)','remove_dealer(uuid,uuid,integer)','link_dealer(uuid,uuid,uuid,text)','dealer_report(uuid,integer)','list_products(uuid,text,text,integer)','save_product(uuid,uuid,integer,text,text,text,bigint,bigint,integer,text,boolean,text,boolean,text,jsonb)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
