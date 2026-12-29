-- Coupon codes (ADR 014, D2C) on the offers of 080: an offer may have a code. An order has a code or a discount written by hand, never both.
-- A cancelled order gives its use back; a returned one does not.
alter table crm_fake.offers add column code text check(code ~ '^[A-Z0-9]{3,20}$'),add column percent integer check(percent between 1 and 100),add column amount bigint check(amount between 100 and 1000000000),
 add column minimum bigint not null default 0 check(minimum between 0 and 1000000000),add column most bigint check(most between 100 and 1000000000),add column uses integer check(uses between 1 and 1000000),add column once boolean not null default true,
 add check(case when code is null then percent is null and amount is null else (percent is null)<>(amount is null) end),add check(most is null or percent is not null);
create unique index offers_code on crm_fake.offers(tenant_id,code) where code is not null;
-- The code stays on the order when the offer is removed later.
alter table public.orders add column offer_id uuid,add column coupon text check(length(coupon)<=20),add foreign key(tenant_id,offer_id) references crm_fake.offers(tenant_id,id) on delete set null(offer_id);
create index orders_offer on public.orders(tenant_id,offer_id) where offer_id is not null;
create function crm_fake.coupon_used(o crm_fake.offers) returns integer language sql stable set search_path='' as $$
 select count(*)::integer from public.orders b where b.tenant_id=o.tenant_id and b.offer_id=o.id and b.state<>'cancelled'
$$;
create function crm_fake.coupon_words(o crm_fake.offers) returns text language sql stable set search_path='' as $$
 select 'Code '||o.code||': '||coalesce(o.percent||'%',crm_fake.rupees(o.amount))||' off'||coalesce(', up to '||crm_fake.rupees(o.most),'')||case when o.minimum>0 then ', on orders of '||crm_fake.rupees(o.minimum)||' or more' else '' end where o.code is not null
$$;
-- {code,percent or amount,minimum,most,uses,once}, or nothing.
create function crm_fake.coupon_of(c jsonb) returns table(code text,percent integer,amount bigint,minimum bigint,most bigint,uses integer,once boolean) language plpgsql immutable set search_path='' as $$
declare f text;
begin
 if c is null or jsonb_typeof(c)='null' then return query select null::text,null::integer,null::bigint,0::bigint,null::bigint,null::integer,true; return; end if;
 if jsonb_typeof(c)<>'object' or not coalesce(upper(btrim(c->>'code')) ~ '^[A-Z0-9]{3,20}$',false) or jsonb_typeof(c->'once') is distinct from 'boolean' then raise invalid_parameter_value; end if;
 foreach f in array array['percent','amount','minimum','most','uses'] loop if coalesce(jsonb_typeof(c->f),'null') not in ('number','null') or coalesce(c->>f,'0') !~ '^[0-9]{1,10}$' then raise invalid_parameter_value; end if; end loop;
 return query select upper(btrim(c->>'code')),(c->>'percent')::integer,(c->>'amount')::bigint,coalesce((c->>'minimum')::bigint,0),(c->>'most')::bigint,(c->>'uses')::integer,(c->>'once')::boolean;
 exception when numeric_value_out_of_range then raise invalid_parameter_value;
end $$;
-- What a code takes off, or why it cannot be used. An order that already has it keeps it after its last day.
create function crm_fake.coupon_for(w uuid,wanted text,goods numeric,person uuid,purchase uuid) returns table(offer uuid,less bigint,problem text,minimum bigint) language plpgsql stable set search_path='' as $$
declare o crm_fake.offers; why text;
begin
 select * into o from crm_fake.offers x where x.tenant_id=w and x.code=upper(btrim(wanted));
 if o.id is null then return query select null::uuid,0::bigint,'unknown',0::bigint; return; end if;
 if not exists(select from public.orders b where b.tenant_id=w and b.id=purchase and b.offer_id=o.id) then
   why:=case when crm_fake.offer_state(o)='soon' then 'soon' when crm_fake.offer_state(o)<>'live' or not crm_fake.section_on(w,'offers') then 'over' when crm_fake.coupon_used(o)>=o.uses then 'used_up'
    when o.once and exists(select from public.orders b where b.tenant_id=w and b.offer_id=o.id and b.lead_id=person and b.state<>'cancelled') then 'had_it' end;
 end if;
 if why is null and goods<o.minimum then why:='minimum'; end if;
 return query select o.id,case when why is null then least(coalesce(o.amount,floor(goods*o.percent/100)),coalesce(o.most,goods),goods)::bigint else 0::bigint end,why,o.minimum;
end $$;
-- The codes that run now, for the order form.
create function public.live_coupons(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(o.code order by o.ends_on,o.code),'[]') from crm_fake.offers o where o.tenant_id=workspace and o.code is not null and crm_fake.offer_state(o)='live' and crm_fake.section_on(workspace,'offers') and (o.uses is null or crm_fake.coupon_used(o)<o.uses));
end $$;
-- Shops that already work with this app see Offers from now on.
insert into crm_fake.workspace_sections(tenant_id,key,shown) select t.id,'offers',true from public.tenants t where t.closed_at is null and t.category='d2c' on conflict do nothing;
drop function public.save_offer(uuid,uuid,integer,text,text,date,date,uuid); drop function public.price_order(uuid,uuid,jsonb,bigint,bigint); drop function public.save_order(uuid,uuid,uuid,integer,jsonb,bigint,bigint,text,text,bigint);
-- As in 064 and 080, with a code.
create or replace function public.list_offers(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return jsonb_build_object('today',crm_fake.today(workspace),'offers',(select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'version',o.version,'title',o.title,'details',o.details,'starts_on',o.starts_on,'ends_on',o.ends_on,'project',o.item_id,'project_name',i.name,'state',crm_fake.offer_state(o),'coupon',case when o.code is not null then jsonb_build_object('code',o.code,'percent',o.percent,'amount',o.amount,'minimum',o.minimum,'most',o.most,'uses',o.uses,'once',o.once,'used',crm_fake.coupon_used(o),'given',(select coalesce(sum(b.discount),0) from public.orders b where b.tenant_id=o.tenant_id and b.offer_id=o.id and b.state not in ('cancelled','returned'))) end) order by array_position(array['live','soon','over','stopped'],crm_fake.offer_state(o)),o.ends_on,o.id),'[]')
  from (select * from crm_fake.offers x where x.tenant_id=workspace order by x.ends_on desc,x.id limit 200) o left join crm_fake.items i on i.tenant_id=o.tenant_id and i.id=o.item_id),
  'projects',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by lower(p.name),p.id),'[]') from crm_fake.items p where p.tenant_id=workspace and p.kind='project' and crm_fake.section_on(workspace,'properties')));
end $$;
create function public.save_offer(workspace uuid,offer uuid,expected integer,title text,details text,starts_on date,ends_on date,project uuid,coupon jsonb default null) returns void language plpgsql security definer set search_path='' as $$
declare o crm_fake.offers; name text:=btrim(title); words text:=btrim(replace(coalesce(details,''),E'\r','')); k record;
begin
 perform public.require_lead_manager(workspace);
 if offer is null or name is null or name='' or not crm_fake.plain(name,80) or length(words)>600 or replace(words,E'\n','') ~ '[[:cntrl:]]' or starts_on is null or ends_on is null or starts_on<date '2020-01-01' or starts_on>ends_on or ends_on>date '2100-01-01' or ends_on<crm_fake.today(workspace) then raise invalid_parameter_value; end if;
 if project is not null and not exists(select from crm_fake.items i where i.tenant_id=workspace and i.id=project and i.kind='project') then raise exception 'refresh_required'; end if;
 select * into k from crm_fake.coupon_of(coupon);
 select * into o from crm_fake.offers x where x.tenant_id=workspace and x.id=offer for update;
 if expected is null then
   if o.id is not null then
     if o.version=0 and o.created_by=auth.uid() and o.title=name and o.details=words and o.starts_on=save_offer.starts_on and o.ends_on=save_offer.ends_on and o.item_id is not distinct from project and (o.code,o.percent,o.amount,o.minimum,o.most,o.uses,o.once) is not distinct from (k.code,k.percent,k.amount,k.minimum,k.most,k.uses,k.once) then return; end if;
     raise exception 'refresh_required';
   end if;
   perform 1 from public.tenants t where t.id=workspace for no key update;
   if (select count(*) from crm_fake.offers x where x.tenant_id=workspace)>=200 then raise exception 'too_many' using errcode='54000'; end if;
   insert into crm_fake.offers(tenant_id,id,title,details,starts_on,ends_on,item_id,created_by,code,percent,amount,minimum,most,uses,once) values(workspace,offer,name,words,starts_on,ends_on,project,auth.uid(),k.code,k.percent,k.amount,k.minimum,k.most,k.uses,k.once);
 else
   if o.id is null or o.version<>expected then raise exception 'refresh_required'; end if;
   update crm_fake.offers x set title=name,details=words,starts_on=save_offer.starts_on,ends_on=save_offer.ends_on,item_id=project,code=k.code,percent=k.percent,amount=k.amount,minimum=k.minimum,most=k.most,uses=k.uses,once=k.once,stopped_at=null,version=x.version+1 where x.tenant_id=workspace and x.id=offer;
 end if;
end $$;
create or replace function public.send_offer(workspace uuid,thread uuid,request uuid,offer uuid) returns text language plpgsql security definer set search_path='' as $$
declare o crm_fake.offers; sent text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or offer is null then raise invalid_parameter_value; end if;
 select * into o from crm_fake.offers x where x.tenant_id=workspace and x.id=offer;
 if o.id is null then raise exception 'refresh_required'; end if;
 select i.body into sent from crm_fake.outbound_intents i where i.tenant_id=workspace and i.id=request;
 if found then return case when strpos(sent,o.title)=1 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if crm_fake.offer_state(o)<>'live' or crm_fake.coupon_used(o)>=o.uses or not crm_fake.section_on(workspace,'offers') then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n',o.title,nullif(o.details,''),crm_fake.coupon_words(o),(select 'For: '||i.name from crm_fake.items i where i.tenant_id=workspace and i.id=o.item_id),
  'Last date: '||extract(day from o.ends_on)||' '||(array['January','February','March','April','May','June','July','August','September','October','November','December'])[extract(month from o.ends_on)::integer]||' '||extract(year from o.ends_on)));
end $$;
create function public.price_order(workspace uuid,purchase uuid,items jsonb,shipping bigint,discount bigint,coupon text default null,lead uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare lines jsonb; subtotal numeric; c record;
begin
 if not crm_fake.shop_member(workspace) or (purchase is not null and not exists(select from public.orders o join public.leads l on l.tenant_id=o.tenant_id and l.id=o.lead_id
   where o.tenant_id=workspace and o.id=purchase and public.visible_lead(workspace,l.assigned))) then raise insufficient_privilege; end if;
 select jsonb_agg(jsonb_build_object('name',x.name,'price',x.price,'quantity',x.quantity,'sum',x.price*x.quantity) order by x.place),sum(x.price::numeric*x.quantity) into lines,subtotal from crm_fake.order_items(workspace,purchase,items) x;
 if nullif(btrim(coupon),'') is null then return jsonb_build_object('lines',lines,'subtotal',subtotal,'total',crm_fake.order_sum(subtotal,shipping,discount)); end if;
 if lead is not null and not crm_fake.own_seen(workspace,lead) then raise insufficient_privilege; end if;
 select * into c from crm_fake.coupon_for(workspace,coupon,subtotal,(select o.lead_id from public.orders o where o.tenant_id=workspace and o.id=purchase union all select price_order.lead limit 1),purchase);
 return jsonb_build_object('lines',lines,'subtotal',subtotal,'discount',c.less,'coupon_problem',c.problem,'minimum',c.minimum,'total',crm_fake.order_sum(subtotal,shipping,c.less));
end $$;
create function public.save_order(workspace uuid,lead uuid,purchase uuid,expected integer,items jsonb,shipping bigint,discount bigint,address text,note text,agreed bigint,coupon text default null) returns void language plpgsql security definer set search_path='' as $$
declare old public.orders; place text:=btrim(coalesce(address,''),E' \t\r\n'); words text:=btrim(coalesce(note,''),E' \t\r\n'); goods numeric; due bigint; lines jsonb; wanted text:=upper(nullif(btrim(coupon),'')); c record; used uuid; off bigint:=discount;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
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
   if (old.total,old.delivery,old.address,old.note)=(agreed,shipping,place,words) and old.coupon is not distinct from wanted and (wanted is not null or old.discount=save_order.discount) and jsonb_typeof(items)='array'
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
   insert into public.orders(tenant_id,id,number,lead_id,delivery,discount,subtotal,total,address,note,created_by,offer_id,coupon) values(workspace,purchase,crm_fake.next_order(workspace),lead,shipping,off,goods,due,place,words,auth.uid(),used,wanted);
 else
   update public.orders o set delivery=shipping,discount=off,offer_id=used,coupon=wanted,subtotal=goods,total=due,address=place,note=words,version=o.version+1 where o.tenant_id=workspace and o.id=purchase;
   delete from public.order_lines l where l.tenant_id=workspace and l.order_id=purchase;
 end if;
 insert into public.order_lines(tenant_id,order_id,place,product_id,name,code,price,quantity) select workspace,purchase,x.place,x.product_id,x.name,x.code,x.price,x.quantity
 from jsonb_to_recordset(lines) x(place integer,product_id uuid,name text,code text,price bigint,quantity integer);
 perform crm_fake.order_changed(workspace,purchase,case when expected is null then 'made' else 'edited' end,auth.uid());
end $$;
create or replace function public.get_order(workspace uuid,purchase uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o public.orders; l public.leads;
begin
 select * into o from public.orders x where x.tenant_id=workspace and x.id=purchase;
 select * into l from public.leads x where x.tenant_id=workspace and x.id=o.lead_id;
 if l.id is null or not public.visible_lead(workspace,l.assigned) then raise insufficient_privilege; end if;
 return jsonb_build_object('id',o.id,'number',o.number,'version',o.version,'lead_id',o.lead_id,'lead_name',l.name,'state',o.state,'paid',o.paid,'delivery',o.delivery,'discount',o.discount,'coupon',o.coupon,'subtotal',o.subtotal,'total',o.total,
  'address',o.address,'note',o.note,'courier',o.courier,'tracking',o.tracking,'external',o.external,'created_at',o.created_at,'moves',crm_fake.order_moves(o.state),
  'lines',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'product_id',x.product_id,'name',x.name,'code',x.code,'price',x.price,'quantity',x.quantity,'sum',x.price*x.quantity,'taken',x.taken>0) order by x.place),'[]') from public.order_lines x where x.tenant_id=workspace and x.order_id=o.id),
  'events',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'at',e.at,'kind',e.kind,'detail',e.detail,'by',case when e.actor=auth.uid() then 'You' when e.actor is not null then coalesce((select u.email::text from auth.users u where u.id=e.actor and exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role='owner')),'Teammate') end) order by e.seq desc),'[]')
    from (select * from public.order_events y where y.tenant_id=workspace and y.order_id=o.id order by y.seq desc limit 100) e));
end $$;
do $$ declare f text; begin
 foreach f in array array['live_coupons(uuid)','save_offer(uuid,uuid,integer,text,text,date,date,uuid,jsonb)','price_order(uuid,uuid,jsonb,bigint,bigint,text,uuid)','save_order(uuid,uuid,uuid,integer,jsonb,bigint,bigint,text,text,bigint,text)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
