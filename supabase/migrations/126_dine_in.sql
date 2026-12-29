-- Dine-in (ADR 017, docs/DINE_IN.md): tables with a name, orders at the table and one bill for each table with GST. The app takes no money: paid is a note made by hand.
create table crm_fake.dine_settings(
 tenant_id uuid primary key references public.tenants(id), gst integer not null check(gst in (0,5,18)), gst_number text check(gst_number ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'), version integer not null default 0,
 -- Only a registered business may charge GST.
 check(gst=0 or gst_number is not null));
create table crm_fake.dine_tables(
 tenant_id uuid not null references public.tenants(id), id uuid not null default gen_random_uuid(), name text not null check(length(name) between 1 and 20 and name=btrim(name) and name !~ '[[:cntrl:]]'),
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create unique index dine_tables_named on crm_fake.dine_tables(tenant_id,lower(name));
-- open: guests order. billed: they pay at the counter. food, tax_half and total are fixed when the bill is made, in whole paise.
create table crm_fake.table_bills(
 tenant_id uuid not null references public.tenants(id), id uuid not null default gen_random_uuid(), table_id uuid, table_name text not null, number bigint, state text not null default 'open' check(state in ('open','billed','paid','cancelled')),
 gst integer check(gst in (0,5,18)), gst_number text, food bigint check(food>=0), tax_half bigint check(tax_half>=0), total bigint check(total=food+2*tax_half), paid_how text check(paid_how in ('cash','upi','card')),
 opened_at timestamptz not null default clock_timestamp(), billed_at timestamptz, paid_at timestamptz, paid_by uuid, version integer not null default 0, primary key(tenant_id,id), unique(tenant_id,number),
 foreign key(tenant_id,table_id) references crm_fake.dine_tables(tenant_id,id) on delete set null(table_id),
 check(state not in ('billed','paid') or number is not null and gst is not null and total is not null), check((state='paid')=(paid_at is not null and paid_how is not null)));
create unique index table_bills_live on crm_fake.table_bills(tenant_id,table_id) where state in ('open','billed');
create index table_bills_paid on crm_fake.table_bills(tenant_id,paid_at desc) where state='paid';
-- new: a guest sent it and staff have to accept. cooking, ready. cancelled: refused or taken back. guest: it came from the guest, not from staff.
create table crm_fake.table_orders(
 tenant_id uuid not null references public.tenants(id), id uuid not null, bill_id uuid not null, number bigint not null, state text not null check(state in ('new','cooking','ready','cancelled')), minutes integer check(minutes between 1 and 120), guest boolean not null,
 note text not null default '' check(length(note)<=120 and note !~ '[[:cntrl:]]'), created_by uuid, created_at timestamptz not null default clock_timestamp(), accepted_at timestamptz, ready_at timestamptz, ended_by uuid, version integer not null default 0,
 primary key(tenant_id,id), unique(tenant_id,number), foreign key(tenant_id,bill_id) references crm_fake.table_bills(tenant_id,id) on delete cascade, check(state<>'cooking' or minutes is not null));
create index table_orders_bill on crm_fake.table_orders(tenant_id,bill_id,number);
-- The name and price of that moment. taken: how many left the stock, so the same number can go back once.
create table crm_fake.table_lines(
 tenant_id uuid not null references public.tenants(id), id uuid not null default gen_random_uuid(), order_id uuid not null, place integer not null, product_id uuid, name text not null, price bigint not null check(price between 0 and 1000000000), quantity integer not null check(quantity between 1 and 99), taken integer not null default 0 check(taken between 0 and quantity),
 primary key(tenant_id,id), foreign key(tenant_id,order_id) references crm_fake.table_orders(tenant_id,id) on delete cascade, foreign key(tenant_id,product_id) references public.products(tenant_id,id) on delete set null(product_id));
create index table_lines_order on crm_fake.table_lines(tenant_id,order_id,place); create index table_lines_product on crm_fake.table_lines(tenant_id,product_id) where product_id is not null;
do $$ declare t text; begin
 foreach t in array array['dine_settings','dine_tables','table_bills','table_orders','table_lines'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
 foreach t in array array['dine_tables','table_bills'] loop
  execute format('create trigger section_open before insert on crm_fake.%I for each row execute function crm_fake.refuse_hidden(''tables'')',t);
 end loop;
end $$;

-- What a bill comes to. Both halves of GST are rounded alike, so they are always equal.
create function crm_fake.bill_sum(food bigint,gst integer) returns table(tax_half bigint,total bigint) language sql immutable set search_path='' as $$
 select h.half,food+2*h.half from (select round(food::numeric*gst/200)::bigint as half) h $$;
create function crm_fake.bill_food(w uuid,bill uuid) returns bigint language sql stable set search_path='' as $$
 select coalesce(sum(l.price*l.quantity),0)::bigint from crm_fake.table_orders o join crm_fake.table_lines l on l.tenant_id=w and l.order_id=o.id where o.tenant_id=w and o.bill_id=bill and o.state<>'cancelled' $$;
create function crm_fake.bill_row(b crm_fake.table_bills) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',b.id,'version',b.version,'table',b.table_id,'table_name',b.table_name,'number',b.number,'state',b.state,'gst',g.gst,'gst_number',g.code,'food',g.food,'tax_half',coalesce(b.tax_half,s.tax_half),'total',coalesce(b.total,s.total),'paid_how',b.paid_how,'opened_at',b.opened_at,'billed_at',b.billed_at,'paid_at',b.paid_at,
  'orders',(select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'version',o.version,'number',o.number,'state',o.state,'minutes',o.minutes,'guest',o.guest,'note',o.note,'created_at',o.created_at,'accepted_at',o.accepted_at,
    'lines',(select jsonb_agg(jsonb_build_object('name',l.name,'price',l.price,'quantity',l.quantity) order by l.place) from crm_fake.table_lines l where l.tenant_id=b.tenant_id and l.order_id=o.id)) order by o.number),'[]') from crm_fake.table_orders o where o.tenant_id=b.tenant_id and o.bill_id=b.id and o.state<>'cancelled'))
 from (select case when b.state='open' then coalesce(d.gst,0) else b.gst end as gst,case when b.state='open' then d.gst_number else b.gst_number end as code,case when b.state='open' then crm_fake.bill_food(b.tenant_id,b.id) else b.food end as food from (select 1) one left join crm_fake.dine_settings d on d.tenant_id=b.tenant_id) g
 cross join lateral crm_fake.bill_sum(g.food,g.gst) s $$;

-- The only way in for an order at a table, for staff now and for the guest page later. A guest's first order waits for staff, later ones go straight to the kitchen.
-- agreed: the sum the person saw, without GST. The same order sent again changes nothing.
create function crm_fake.place_table_order(w uuid,at_table uuid,request uuid,items jsonb,words text,agreed bigint,from_guest boolean,person uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare t crm_fake.dine_tables; b crm_fake.table_bills; old crm_fake.table_orders; last_minutes integer; clean text:=btrim(coalesce(words,'')); x record; sum_now numeric:=0; n integer:=0;
begin
 if request is null or at_table is null or agreed is null or length(clean)>120 or not crm_fake.plain(clean,120) then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7126,hashtext(w::text));
 select * into old from crm_fake.table_orders o where o.tenant_id=w and o.id=request;
 if found then
  if exists(select from crm_fake.table_bills z where z.tenant_id=w and z.id=old.bill_id and z.table_id=at_table) and old.guest=from_guest and old.created_by is not distinct from person then return old.bill_id; end if;
  raise exception 'refresh_required';
 end if;
 if not crm_fake.section_on(w,'tables') then raise exception 'section_hidden' using errcode='SC001'; end if;
 select * into t from crm_fake.dine_tables z where z.tenant_id=w and z.id=at_table; if not found then raise exception 'refresh_required'; end if;
 select * into b from crm_fake.table_bills z where z.tenant_id=w and z.table_id=at_table and z.state in ('open','billed');
 if b.state='billed' then raise exception 'bill_made' using errcode='TB005'; end if;
 if b.id is null then insert into crm_fake.table_bills(tenant_id,table_id,table_name) values(w,at_table,t.name) returning * into b;
 else update crm_fake.table_bills z set version=z.version+1 where z.tenant_id=w and z.id=b.id; end if;
 if (select count(*) from crm_fake.table_orders o where o.tenant_id=w and o.bill_id=b.id)>=50 then raise exception 'too_many' using errcode='54000'; end if;
 select o.minutes into last_minutes from crm_fake.table_orders o where o.tenant_id=w and o.bill_id=b.id and o.state in ('cooking','ready') order by o.number desc limit 1;
 insert into crm_fake.table_orders(tenant_id,id,bill_id,number,state,minutes,guest,note,created_by,accepted_at)
  select w,request,b.id,(select coalesce(max(o.number),0)+1 from crm_fake.table_orders o where o.tenant_id=w),case when waits then 'new' else 'cooking' end,case when not waits then coalesce(last_minutes,10) end,from_guest,clean,person,case when not waits then clock_timestamp() end from (select from_guest and last_minutes is null as waits) z;
 -- Products are taken in one order everywhere, so two orders never wait for each other.
 perform 1 from public.products p where p.tenant_id=w and p.id::text in (select i->>'product' from jsonb_array_elements(case when jsonb_typeof(items)='array' then items else '[]' end) i) order by p.id for update;
 for x in select * from crm_fake.order_items(w,null,items,null) loop
  if x.product_id is null or x.quantity>99 then raise invalid_parameter_value; end if;
  update public.products p set stock=p.stock-x.quantity,version=p.version+1,updated_at=clock_timestamp() where p.tenant_id=w and p.id=x.product_id and p.stock>=x.quantity;
  if found then n:=x.quantity; else n:=0; if (select p.stock is not null from public.products p where p.tenant_id=w and p.id=x.product_id) then raise exception 'not_enough' using errcode='TB004'; end if; end if;
  insert into crm_fake.table_lines(tenant_id,order_id,place,product_id,name,price,quantity,taken) values(w,request,x.place,x.product_id,left(x.name,300),x.price,x.quantity,n);
  sum_now:=sum_now+x.price::numeric*x.quantity;
 end loop;
 if sum_now<>agreed then raise exception 'refresh_required'; end if;
 return b.id;
end $$;

create function public.table_floor(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since timestamptz;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select crm_fake.today(workspace)::timestamp at time zone t.time_zone into since from public.tenants t where t.id=workspace;
 return jsonb_build_object('may_record',crm_fake.may_record(workspace),'gst',coalesce((select jsonb_build_object('rate',d.gst,'number',d.gst_number,'version',d.version) from crm_fake.dine_settings d where d.tenant_id=workspace),jsonb_build_object('rate',0,'number',null,'version',null)),
  'tables',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'version',t.version,'name',t.name,'bill',(select crm_fake.bill_row(b) from crm_fake.table_bills b where b.tenant_id=workspace and b.table_id=t.id and b.state in ('open','billed'))) order by case when t.name ~ '^[0-9]{1,9}$' then t.name::integer end nulls last,lower(t.name)),'[]') from crm_fake.dine_tables t where t.tenant_id=workspace),
  'today',(select jsonb_build_object('bills',count(*),'total',coalesce(sum(b.total),0)) from crm_fake.table_bills b where b.tenant_id=workspace and b.state='paid' and b.paid_at>=since),
  'paid',(select coalesce(jsonb_agg(crm_fake.bill_row(b) order by b.paid_at desc),'[]') from (select z.* from crm_fake.table_bills z where z.tenant_id=workspace and z.state='paid' order by z.paid_at desc limit 20) b));
end $$;
-- Adds those that are not there yet.
create function public.add_dine_tables(workspace uuid,names text[]) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 if names is null or cardinality(names) not between 1 and 100 or exists(select from unnest(names) n where n is null or btrim(n)='' or not crm_fake.plain(btrim(n),20)) then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7126,hashtext(workspace::text));
 insert into crm_fake.dine_tables(tenant_id,name,created_by) select workspace,btrim(n),auth.uid() from unnest(names) n on conflict do nothing;
 if (select count(*) from crm_fake.dine_tables t where t.tenant_id=workspace)>200 then raise exception 'too_many' using errcode='54000'; end if;
end $$;
create function public.rename_dine_table(workspace uuid,dine_table uuid,expected integer,new_name text) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 if new_name is null or btrim(new_name)='' or not crm_fake.plain(btrim(new_name),20) then raise invalid_parameter_value; end if;
 update crm_fake.dine_tables t set name=btrim(new_name),version=t.version+1 where t.tenant_id=workspace and t.id=dine_table and t.version=expected; if not found then raise exception 'refresh_required'; end if;
end $$;
create function public.remove_dine_table(workspace uuid,dine_table uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace); perform pg_advisory_xact_lock(7126,hashtext(workspace::text));
 if exists(select from crm_fake.table_bills b where b.tenant_id=workspace and b.table_id=dine_table and b.state in ('open','billed')) then raise exception 'table_open' using errcode='TB006'; end if;
 delete from crm_fake.dine_tables t where t.tenant_id=workspace and t.id=dine_table and t.version=expected; if not found then raise exception 'refresh_required'; end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'table removed');
end $$;
create function public.save_dine_settings(workspace uuid,expected integer,gst_rate integer,gst_code text) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.dine_settings; code text:=nullif(upper(regexp_replace(coalesce(gst_code,''),'\s','','g')),'');
begin
 perform public.require_lead_manager(workspace);
 if gst_rate is null or gst_rate not in (0,5,18) or gst_rate>0 and code is null then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7126,hashtext(workspace::text));
 select * into old from crm_fake.dine_settings d where d.tenant_id=workspace;
 if (old.gst,old.gst_number) is not distinct from (gst_rate,code) then return; end if;
 if old.version is distinct from expected then raise exception 'refresh_required'; end if;
 insert into crm_fake.dine_settings(tenant_id,gst,gst_number) values(workspace,gst_rate,code) on conflict(tenant_id) do update set gst=excluded.gst,gst_number=excluded.gst_number,version=dine_settings.version+1;
end $$;
create function public.add_table_order(workspace uuid,dine_table uuid,request uuid,items jsonb,note text,agreed bigint) returns uuid language plpgsql security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return crm_fake.place_table_order(workspace,dine_table,request,items,note,agreed,false,auth.uid());
end $$;
-- Practice only, until the guest page exists: a made-up guest orders the first two dishes.
create function public.practice_table_order(workspace uuid,dine_table uuid,request uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare picked jsonb; worth bigint;
begin
 perform public.require_lead_manager(workspace);
 select jsonb_agg(jsonb_build_object('product',z.id,'quantity',1)),sum(z.cost) into picked,worth from (select p.id,crm_fake.price_for(p,1,null) as cost from public.products p where p.tenant_id=workspace and p.shown and p.stock is distinct from 0 and not crm_fake.sold_today(workspace,p.id) and not exists(select from public.products c where c.tenant_id=workspace and c.parent_id=p.id) order by lower(p.name),p.id limit 2) z;
 if picked is null then raise exception 'no_dishes' using errcode='TB004'; end if;
 return crm_fake.place_table_order(workspace,dine_table,request,picked,'',worth,true,null);
end $$;
-- accept: new or cooking, with the minutes. ready. cancel: before the food is ready anybody who takes orders, after that an owner or manager.
create function public.move_table_order(workspace uuid,table_order uuid,expected integer,step text,in_minutes integer default null) returns void language plpgsql security definer set search_path='' as $$
declare o crm_fake.table_orders; b crm_fake.table_bills;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(7126,hashtext(workspace::text));
 select * into o from crm_fake.table_orders x where x.tenant_id=workspace and x.id=table_order;
 select * into b from crm_fake.table_bills x where x.tenant_id=workspace and x.id=o.bill_id;
 if o.id is null or expected is null or o.version<>expected or b.state not in ('open','billed') then raise exception 'refresh_required'; end if;
 if step='accept' and o.state in ('new','cooking') and in_minutes between 1 and 120 then update crm_fake.table_orders x set state='cooking',minutes=in_minutes,accepted_at=coalesce(x.accepted_at,clock_timestamp()),version=x.version+1 where x.tenant_id=workspace and x.id=table_order;
 elsif step='ready' and o.state='cooking' then update crm_fake.table_orders x set state='ready',ready_at=clock_timestamp(),version=x.version+1 where x.tenant_id=workspace and x.id=table_order;
 elsif step='cancel' and o.state<>'cancelled' then
  -- What is on a bill that was made stays: reopen the table first.
  if b.state='billed' then raise exception 'bill_made' using errcode='TB005'; end if;
  if o.state='ready' then perform public.require_lead_manager(workspace); end if;
  perform 1 from public.products p where p.tenant_id=workspace and p.id in (select l.product_id from crm_fake.table_lines l where l.tenant_id=workspace and l.order_id=table_order and l.taken>0) order by p.id for update;
  update public.products p set stock=least(1000000,p.stock+back.n),version=p.version+1,updated_at=clock_timestamp() from (select l.product_id,sum(l.taken)::integer as n from crm_fake.table_lines l where l.tenant_id=workspace and l.order_id=table_order and l.taken>0 group by 1) back where p.tenant_id=workspace and p.id=back.product_id and p.stock is not null;
  update crm_fake.table_lines l set taken=0 where l.tenant_id=workspace and l.order_id=table_order and l.taken>0;
  update crm_fake.table_orders x set state='cancelled',ended_by=auth.uid(),version=x.version+1 where x.tenant_id=workspace and x.id=table_order;
  -- Nothing left on the table: it is free again. A bill that already has a number stays, so no number goes missing.
  if b.number is null and not exists(select from crm_fake.table_orders x where x.tenant_id=workspace and x.bill_id=b.id and x.state<>'cancelled') then update crm_fake.table_bills x set state='cancelled' where x.tenant_id=workspace and x.id=b.id; end if;
 else raise invalid_parameter_value; end if;
 update crm_fake.table_bills x set version=x.version+1 where x.tenant_id=workspace and x.id=b.id;
end $$;
-- bill: ordering stops and the sums are fixed. reopen. paid. unpaid: an owner or manager takes back a wrong tap.
create function public.move_table_bill(workspace uuid,table_bill uuid,expected integer,step text,how text default null) returns void language plpgsql security definer set search_path='' as $$
declare b crm_fake.table_bills; d crm_fake.dine_settings; worth bigint;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(7126,hashtext(workspace::text));
 select * into b from crm_fake.table_bills x where x.tenant_id=workspace and x.id=table_bill;
 if b.id is null or expected is null or b.version<>expected then raise exception 'refresh_required'; end if;
 if step='bill' and b.state='open' then
  if exists(select from crm_fake.table_orders o where o.tenant_id=workspace and o.bill_id=b.id and o.state='new') or not exists(select from crm_fake.table_orders o where o.tenant_id=workspace and o.bill_id=b.id and o.state<>'cancelled') then raise exception 'not_accepted' using errcode='TB007'; end if;
  select * into d from crm_fake.dine_settings x where x.tenant_id=workspace; worth:=crm_fake.bill_food(workspace,b.id);
  update crm_fake.table_bills x set state='billed',gst=coalesce(d.gst,0),gst_number=case when d.gst>0 then d.gst_number end,food=worth,tax_half=s.tax_half,total=s.total,billed_at=clock_timestamp(),
   number=coalesce(x.number,(select coalesce(max(z.number),0)+1 from crm_fake.table_bills z where z.tenant_id=workspace)),version=x.version+1 from crm_fake.bill_sum(worth,coalesce(d.gst,0)) s where x.tenant_id=workspace and x.id=b.id;
 elsif step='reopen' and b.state='billed' then update crm_fake.table_bills x set state='open',gst=null,gst_number=null,food=null,tax_half=null,total=null,billed_at=null,version=x.version+1 where x.tenant_id=workspace and x.id=b.id;
 elsif step='paid' and b.state='billed' and how in ('cash','upi','card') then
  if not crm_fake.may_record(workspace) then raise insufficient_privilege; end if;
  update crm_fake.table_bills x set state='paid',paid_how=how,paid_at=clock_timestamp(),paid_by=auth.uid(),version=x.version+1 where x.tenant_id=workspace and x.id=b.id;
 elsif step='unpaid' and b.state='paid' then
  perform public.require_lead_manager(workspace);
  if b.table_id is null or exists(select from crm_fake.table_bills x where x.tenant_id=workspace and x.table_id=b.table_id and x.state in ('open','billed')) then raise exception 'table_open' using errcode='TB006'; end if;
  update crm_fake.table_bills x set state='billed',paid_how=null,paid_at=null,paid_by=null,version=x.version+1 where x.tenant_id=workspace and x.id=b.id;
 else raise invalid_parameter_value; end if;
end $$;
do $$ declare f text; begin
 foreach f in array array['table_floor(uuid)','add_dine_tables(uuid,text[])','rename_dine_table(uuid,uuid,integer,text)','remove_dine_table(uuid,uuid,integer)','save_dine_settings(uuid,integer,integer,text)','add_table_order(uuid,uuid,uuid,jsonb,text,bigint)','practice_table_order(uuid,uuid,uuid)','move_table_order(uuid,uuid,integer,text,integer)','move_table_bill(uuid,uuid,integer,text,text)'] loop
  execute format('revoke all on function public.%s from public,anon',f); execute format('grant execute on function public.%s to authenticated',f);
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
