-- Prices of one dealer company, a credit limit that warns before a new order, and extras of a product such as cheese or gift wrap.
create table crm_fake.dealer_prices(
 tenant_id uuid not null, dealer_id uuid not null, product_id uuid not null, price bigint not null check(price between 0 and 1000000000), created_by uuid not null, primary key(tenant_id,dealer_id,product_id),
 foreign key(tenant_id,dealer_id) references crm_fake.dealers(tenant_id,id) on delete cascade, foreign key(tenant_id,product_id) references public.products(tenant_id,id) on delete cascade);
create index dealer_prices_product on crm_fake.dealer_prices(tenant_id,product_id);
alter table crm_fake.dealers add column credit bigint check(credit between 0 and 1000000000000);
-- list: [{name,price}]. A size or colour has the extras of the product it belongs to.
create table crm_fake.product_extras(
 tenant_id uuid not null, product_id uuid not null, list jsonb not null check(jsonb_typeof(list)='array' and jsonb_array_length(list) between 1 and 12), version integer not null default 0, created_by uuid not null, primary key(tenant_id,product_id), foreign key(tenant_id,product_id) references public.products(tenant_id,id) on delete cascade);
do $$ declare t text; begin
 foreach t in array array['dealer_prices','product_extras'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create trigger section_open before insert on crm_fake.dealer_prices for each row execute function crm_fake.refuse_hidden('dealers'); create trigger section_open before insert on crm_fake.product_extras for each row execute function crm_fake.refuse_hidden('products');
-- What was chosen is kept on the line, with its price then. The name of the line says it too, for the kitchen, the customer and every report.
alter table public.order_lines add column extras jsonb not null default '[]' check(jsonb_typeof(extras)='array' and jsonb_array_length(extras)<=6), drop constraint order_lines_name_check, add constraint order_lines_name_check check(length(name) between 1 and 300);
-- The company price, unless the usual price or the price by quantity is lower.
create function crm_fake.price_for(p public.products,quantity integer,buyer uuid) returns bigint language sql stable set search_path='' as $$
 select least(crm_fake.trade_price(p,quantity),(select x.price from crm_fake.dealer_people d join crm_fake.dealer_prices x on x.tenant_id=d.tenant_id and x.dealer_id=d.dealer_id and x.product_id=p.id where d.tenant_id=p.tenant_id and d.lead_id=buyer and crm_fake.section_on(p.tenant_id,'dealers'))) $$;
-- What one customer still has to pay: orders, and payments asked for apart from an order. An order from a quote with its own payments is counted there.
create function crm_fake.to_pay(w uuid,person uuid,leave_out uuid default null) returns bigint language sql stable set search_path='' as $$
 select (coalesce((select sum(greatest(0,o.total-coalesce((select sum(crm_fake.due_paid(w,d.id)) from crm_fake.dues d where d.tenant_id=w and d.order_id=o.id and d.kind='collect' and d.cancelled_at is null),0))) from public.orders o where o.tenant_id=w and o.lead_id=person and o.id is distinct from leave_out and o.state not in ('cancelled','returned') and o.paid<>'paid'
   and not exists(select from crm_fake.dues q where q.tenant_id=w and q.quote_id=o.quote_id and q.cancelled_at is null)),0)
  +coalesce((select sum(greatest(0,d.amount-crm_fake.due_paid(w,d.id))) from crm_fake.dues d where d.tenant_id=w and d.lead_id=person and d.kind='collect' and d.order_id is null and d.cancelled_at is null),0))::bigint $$;
-- used is left out when the company has a contact this member may not see.
create function crm_fake.credit_of(w uuid,buyer uuid,purchase uuid,extra bigint) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('credit',jsonb_build_object('limit',d.credit,'over',z.used+extra>d.credit,'used',case when z.seen then z.used end)) from crm_fake.dealer_people p join crm_fake.dealers d on d.tenant_id=w and d.id=p.dealer_id
  cross join lateral (select sum(crm_fake.to_pay(w,m.lead_id,purchase))::bigint as used,bool_and(public.visible_lead(w,l.assigned)) as seen from crm_fake.dealer_people m join public.leads l on l.tenant_id=w and l.id=m.lead_id where m.tenant_id=w and m.dealer_id=d.id) z
 where p.tenant_id=w and p.lead_id=buyer and d.credit is not null and crm_fake.section_on(w,'dealers') $$;
create function public.set_credit(workspace uuid,dealer uuid,expected integer,credit_limit bigint) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 if credit_limit not between 0 and 1000000000000 then raise invalid_parameter_value; end if;
 update crm_fake.dealers d set credit=credit_limit,version=d.version+1 where d.tenant_id=workspace and d.id=dealer and d.version=expected and crm_fake.section_on(workspace,'dealers');
 if not found then raise exception 'refresh_required'; end if;
end $$;
create function public.dealer_prices(workspace uuid,dealer uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sees_dealer(workspace,dealer) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('product',p.id,'name',p.name,'usual',coalesce(p.sale,p.price),'price',x.price) order by lower(p.name),p.id),'[]') from crm_fake.dealer_prices x join public.products p on p.tenant_id=workspace and p.id=x.product_id where x.tenant_id=workspace and x.dealer_id=dealer);
end $$;
-- No price: back to the usual one.
create function public.set_dealer_price(workspace uuid,dealer uuid,product uuid,price bigint) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 if price not between 0 and 1000000000 then raise invalid_parameter_value; end if;
 perform 1 from crm_fake.dealers d where d.tenant_id=workspace and d.id=dealer for update; if not found then raise exception 'refresh_required'; end if;
 if price is null then delete from crm_fake.dealer_prices x where x.tenant_id=workspace and x.dealer_id=dealer and x.product_id=product; return; end if;
 perform 1 from public.products p where p.tenant_id=workspace and p.id=product and not exists(select from public.products c where c.tenant_id=workspace and c.parent_id=p.id) for share of p; if not found then raise exception 'refresh_required'; end if;
 if (select count(*) from crm_fake.dealer_prices x where x.tenant_id=workspace and x.dealer_id=dealer and x.product_id<>product)>=500 then raise exception 'too_many' using errcode='54000'; end if;
 insert into crm_fake.dealer_prices(tenant_id,dealer_id,product_id,price,created_by) values(workspace,dealer,product,set_dealer_price.price,auth.uid()) on conflict(tenant_id,dealer_id,product_id) do update set price=excluded.price,created_by=excluded.created_by;
end $$;
create function public.send_prices(workspace uuid,request uuid,lead uuid) returns text language plpgsql security definer set search_path='' as $$
declare company uuid; chat uuid; done text; list text; n integer;
begin
 perform public.require_lead_editor(workspace,lead);
 if request is null then raise invalid_parameter_value; end if;
 done:=crm_fake.again(workspace,request,E'Your price list\n'); if done is not null then return done; end if;
 select p.dealer_id into company from crm_fake.dealer_people p where p.tenant_id=workspace and p.lead_id=lead;
 select string_agg('• '||left(z.name,60)||': '||crm_fake.rupees(z.cost),E'\n' order by z.n) filter(where z.n<=40),count(*) into list,n
  from (select p.name,crm_fake.price_for(p,1,lead) as cost,row_number() over(order by lower(p.name),p.id) as n from crm_fake.dealer_prices x join public.products p on p.tenant_id=workspace and p.id=x.product_id and p.shown where x.tenant_id=workspace and x.dealer_id=company and crm_fake.section_on(workspace,'dealers')) z;
 if list is null then raise exception 'refresh_required'; end if;
 chat:=crm_fake.chat_of(workspace,lead); if chat is null then return 'no_chat'; end if;
 return public.demo_reply(workspace,chat,request,E'Your price list\n\n'||list||case when n>40 then E'\n\nAsk us for the prices of our other products.' else '' end||E'\n\nReply with what you need and how many.');
end $$;
create function crm_fake.extras_for(w uuid,product uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce((select e.list from public.products p join crm_fake.product_extras e on e.tenant_id=w and e.product_id=coalesce(p.parent_id,p.id) where p.tenant_id=w and p.id=product),'[]') $$;
-- The chosen ones, in the order of the list. Null when one of them is not offered.
create function crm_fake.pick_extras(w uuid,product uuid,names jsonb) returns jsonb language plpgsql stable set search_path='' as $$
declare found jsonb;
begin
 if names is null then return '[]'; end if;
 if jsonb_typeof(names)<>'array' or jsonb_array_length(names)>6 or exists(select from jsonb_array_elements(names) v where jsonb_typeof(v)<>'string') then raise invalid_parameter_value; end if;
 select coalesce(jsonb_agg(x.v order by x.n),'[]') into found from jsonb_array_elements(crm_fake.extras_for(w,product)) with ordinality x(v,n) where names?(x.v->>'name');
 return case when jsonb_array_length(found)=jsonb_array_length(names) then found end;
end $$;
create function crm_fake.extras_sum(list jsonb) returns bigint language sql immutable set search_path='' as $$select coalesce(sum((v->>'price')::bigint),0)::bigint from jsonb_array_elements(list) v$$;
create function crm_fake.with_extras(title text,list jsonb) returns text language sql immutable set search_path='' as $$select title||coalesce(' ('||(select string_agg(v->>'name',', ' order by n) from jsonb_array_elements(list) with ordinality x(v,n))||')','')$$;
create function public.save_extras(workspace uuid,product uuid,expected integer,add_ons jsonb) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.product_extras; clean jsonb;
begin
 perform public.require_lead_manager(workspace);
 if add_ons is null or jsonb_typeof(add_ons)<>'array' or jsonb_array_length(add_ons)>12 then raise invalid_parameter_value; end if;
 if exists(select from jsonb_array_elements(add_ons) v where jsonb_typeof(v)<>'object' or not coalesce(btrim(v->>'name')<>'' and crm_fake.plain(btrim(v->>'name'),30) and v->>'price' ~ '^[0-9]{1,9}$',false)) then raise invalid_parameter_value; end if;
 select coalesce(jsonb_agg(jsonb_build_object('name',btrim(v->>'name'),'price',(v->>'price')::bigint) order by n),'[]') into clean from jsonb_array_elements(add_ons) with ordinality x(v,n);
 if (select count(distinct lower(v->>'name')) from jsonb_array_elements(clean) v)<>jsonb_array_length(clean) then raise invalid_parameter_value; end if;
 perform 1 from public.products p where p.tenant_id=workspace and p.id=product and p.parent_id is null for update; if not found then raise exception 'refresh_required'; end if;
 select * into old from crm_fake.product_extras e where e.tenant_id=workspace and e.product_id=product;
 if old.list is not distinct from nullif(clean,'[]') then return; end if;
 if old.version is distinct from expected then raise exception 'refresh_required'; end if;
 if clean='[]' then delete from crm_fake.product_extras e where e.tenant_id=workspace and e.product_id=product;
 else insert into crm_fake.product_extras(tenant_id,product_id,list,created_by) values(workspace,product,clean,auth.uid()) on conflict(tenant_id,product_id) do update set list=excluded.list,version=product_extras.version+1,created_by=excluded.created_by; end if;
end $$;
drop function crm_fake.order_items(uuid,uuid,jsonb);
-- Functions of 094, 112, 114 and 123 with the price of the company, the credit limit and extras.
create or replace function crm_fake.order_items(w uuid,purchase uuid,items jsonb,buyer uuid) returns table(place integer,product_id uuid,name text,code text,price bigint,quantity integer,extras jsonb) language plpgsql stable set search_path='' as $$
declare i jsonb; n integer:=0;
begin
 if items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 50 or length(items::text)>10000 then raise invalid_parameter_value; end if;
 for i in select value from jsonb_array_elements(items) loop
   n:=n+1;
   if jsonb_typeof(i)<>'object' or not coalesce(jsonb_typeof(i->'quantity')='number' and i->>'quantity' ~ '^[1-9][0-9]{0,4}$',false) then raise invalid_parameter_value; end if;
   if i?'line' then return query select n,l.product_id,l.name,l.code,
     -- The agreed price stays, unless the number changed and the price goes by number. A quoted price always stays.
     case when l.quantity=(i->>'quantity')::integer or o.quote_id is not null then l.price else coalesce((select crm_fake.price_for(p,(i->>'quantity')::integer,buyer)+crm_fake.extras_sum(l.extras) from public.products p left join public.products m on m.tenant_id=w and m.id=p.parent_id where p.tenant_id=w and p.id=l.product_id and coalesce(m.tiers,p.tiers)<>'[]'),l.price) end,
     (i->>'quantity')::integer,l.extras from public.order_lines l join public.orders o on o.tenant_id=w and o.id=l.order_id where l.tenant_id=w and l.order_id=purchase and l.id::text=i->>'line';
   else return query select n,p.id,crm_fake.with_extras(p.name,z.picked),p.code,crm_fake.price_for(p,(i->>'quantity')::integer,buyer)+crm_fake.extras_sum(z.picked),(i->>'quantity')::integer,z.picked from public.products p cross join lateral (select crm_fake.pick_extras(w,p.id,i->'extras') as picked) z where z.picked is not null and p.tenant_id=w and p.id::text=i->>'product' and p.shown and not crm_fake.sold_today(w,p.id) and not exists(select from public.products c where c.tenant_id=p.tenant_id and c.parent_id=p.id); end if;
   -- Removed or hidden since the person looked.
   if not found then raise exception 'refresh_required'; end if;
 end loop;
end $$;
create or replace function public.price_order(workspace uuid,purchase uuid,items jsonb,shipping bigint,discount bigint,coupon text default null,lead uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare lines jsonb; subtotal numeric; c record; buyer uuid; bill bigint;
begin
 if not crm_fake.shop_member(workspace) or (purchase is not null and not exists(select from public.orders o join public.leads l on l.tenant_id=o.tenant_id and l.id=o.lead_id
   where o.tenant_id=workspace and o.id=purchase and public.visible_lead(workspace,l.assigned))) then raise insufficient_privilege; end if;
 if lead is not null and not crm_fake.own_seen(workspace,lead) then raise insufficient_privilege; end if;
 buyer:=coalesce((select o.lead_id from public.orders o where o.tenant_id=workspace and o.id=purchase),lead);
 select jsonb_agg(jsonb_build_object('name',x.name,'price',x.price,'quantity',x.quantity,'sum',x.price*x.quantity) order by x.place),sum(x.price::numeric*x.quantity) into lines,subtotal from crm_fake.order_items(workspace,purchase,items,buyer) x;
 if nullif(btrim(coupon),'') is null then bill:=crm_fake.order_sum(subtotal,shipping,discount); return jsonb_build_object('lines',lines,'subtotal',subtotal,'total',bill)||coalesce(crm_fake.credit_of(workspace,buyer,purchase,bill),'{}'); end if;
 select * into c from crm_fake.coupon_for(workspace,coupon,subtotal,buyer,purchase);
 bill:=crm_fake.order_sum(subtotal,shipping,c.less);
 return coalesce(crm_fake.credit_of(workspace,buyer,purchase,bill),'{}')||jsonb_build_object('lines',lines,'subtotal',subtotal,'discount',c.less,'coupon_problem',c.problem,'minimum',c.minimum,'total',bill);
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
     and (select jsonb_agg(jsonb_build_object('product',l.product_id,'quantity',l.quantity)||case when l.extras='[]' then '{}' else jsonb_build_object('extras',(select jsonb_agg(v->'name' order by n) from jsonb_array_elements(l.extras) with ordinality e(v,n))) end order by l.place) from public.order_lines l where l.tenant_id=workspace and l.order_id=purchase)=items then return; end if;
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
 select jsonb_agg(to_jsonb(x)),sum(x.price::numeric*x.quantity) into lines,goods from crm_fake.order_items(workspace,purchase,items,lead) x;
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
 insert into public.order_lines(tenant_id,order_id,place,product_id,name,code,price,quantity,extras) select workspace,purchase,x.place,x.product_id,x.name,x.code,x.price,x.quantity,x.extras
 from jsonb_to_recordset(lines) x(place integer,product_id uuid,name text,code text,price bigint,quantity integer,extras jsonb);
 if expected is not null then perform crm_fake.fit_order_due(workspace,purchase); end if;
 perform crm_fake.order_changed(workspace,purchase,case when expected is null then 'made' else 'edited' end,auth.uid());
end $$;
create or replace function crm_fake.dealer_row(d crm_fake.dealers) returns jsonb language sql stable security definer set search_path='' as $$
 with mine as materialized(select l.id,l.name,l.phone,p.part,public.visible_lead(d.tenant_id,l.assigned) as seen from crm_fake.dealer_people p join public.leads l on l.tenant_id=p.tenant_id and l.id=p.lead_id where p.tenant_id=d.tenant_id and p.dealer_id=d.id)
 select jsonb_build_object('id',d.id,'version',d.version,'name',d.name,'area',d.area,'note',d.note,'credit',d.credit,'used',(select coalesce(sum(crm_fake.to_pay(d.tenant_id,m.id)),0) from mine m where m.seen),'hidden',(select count(*) from mine m where not m.seen),
  'people',(select coalesce(jsonb_agg(jsonb_build_object('lead',m.id,'name',m.name,'phone',m.phone,'part',m.part) order by array_position(array['owner','buyer','accounts','other'],m.part),lower(m.name),m.id),'[]') from mine m where m.seen),
  'sold',(select coalesce(sum(o.total),0) from public.orders o join mine m on m.id=o.lead_id and m.seen where o.tenant_id=d.tenant_id and o.state not in ('cancelled','returned')),'owes',(select coalesce(sum(crm_fake.owes(d.tenant_id,m.id)),0) from mine m where m.seen))
$$;
create or replace function public.shelf(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return jsonb_build_object('extras',(select coalesce(jsonb_object_agg(e.product_id,jsonb_build_object('version',e.version,'list',e.list)),'{}') from crm_fake.product_extras e where e.tenant_id=workspace),'sold_out',(select coalesce(jsonb_agg(s.product_id),'[]') from crm_fake.sold_out s where s.tenant_id=workspace and s.day=crm_fake.today(workspace)),
  'collections',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'version',c.version,'name',c.name,'products',(select coalesce(jsonb_agg(i.product_id),'[]') from crm_fake.collection_items i where i.tenant_id=workspace and i.collection_id=c.id)) order by lower(c.name)),'[]') from crm_fake.collections c where c.tenant_id=workspace),
  'asks',(select coalesce(jsonb_agg(to_jsonb(z) order by z.ready desc,z.told_at nulls first,z.asked_at,z.lead),'[]') from (select l.id as lead,l.name,p.id as product,p.name as product_name,crm_fake.on_shelf(workspace,p.id) as ready,a.told_at,a.asked_at
   from crm_fake.stock_asks a join public.products p on p.tenant_id=workspace and p.id=a.product_id join public.leads l on l.tenant_id=workspace and l.id=a.lead_id and public.visible_lead(workspace,l.assigned) where a.tenant_id=workspace order by 5 desc,6 nulls first,7,1 limit 100) z));
end $$;
create or replace function crm_fake.product_knowledge(w uuid) returns table(id uuid,title text,body text) language sql stable set search_path='' as $$
 select p.id,p.name,p.name||': '||crm_fake.rupees(coalesce(p.sale,p.price))||case when p.sale is not null then ' (was '||crm_fake.rupees(p.price)||')' else '' end
  ||'. '||case when crm_fake.sold_today(w,p.id) then 'Sold out for today.' when p.stock=0 then 'Out of stock right now.' else 'Available.' end||coalesce(' '||replace(crm_fake.choice_text(w,p.id),E'\n','. ')||'.','')||coalesce(' Extras: '||(select string_agg((v->>'name')||case when (v->>'price')::bigint>0 then ' '||crm_fake.rupees((v->>'price')::bigint) else '' end,', ' order by n) from jsonb_array_elements(crm_fake.extras_for(w,p.id)) with ordinality x(v,n))||'.','')||case when btrim(p.description)<>'' then ' '||btrim(p.description) else '' end
 from public.products p where p.tenant_id=w and p.shown and p.parent_id is null and crm_fake.section_on(w,'products')
$$;
do $$ declare f text; begin
 foreach f in array array['set_credit(uuid,uuid,integer,bigint)','dealer_prices(uuid,uuid)','set_dealer_price(uuid,uuid,uuid,bigint)','send_prices(uuid,uuid,uuid)','save_extras(uuid,uuid,integer,jsonb)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
