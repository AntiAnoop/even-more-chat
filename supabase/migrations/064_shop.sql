-- The shop: products, orders and carts. Money is whole paise, INR only. Nothing here collects a payment.
create table crm_fake.product_photos(
 tenant_id uuid not null references public.tenants(id), id uuid not null default gen_random_uuid(), type text not null check(type in ('image/jpeg','image/png')),
 bytes bytea not null check(octet_length(bytes) between 1 and 1048576), created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create table public.products(
 tenant_id uuid not null references public.tenants(id), id uuid not null, name text not null check(length(name) between 1 and 100), code text check(length(code) between 1 and 40),
 description text not null default '' check(length(description)<=1000), price bigint not null check(price between 0 and 1000000000), sale bigint check(sale>=0 and sale<price),
 stock integer check(stock between 0 and 1000000), link text check(length(link)<=500), shown boolean not null default true, photo uuid,
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,photo) references crm_fake.product_photos(tenant_id,id));
create unique index products_code on public.products(tenant_id,lower(code)) where code is not null;
create index products_name on public.products(tenant_id,lower(name),id);
create index products_photo on public.products(tenant_id,photo) where photo is not null;
-- What a customer was sent, as it was then. The ID is the ID of the message.
create table crm_fake.sent_products(
 tenant_id uuid not null references public.tenants(id), id uuid not null, thread_id uuid not null, product_id uuid not null, name text not null, price bigint not null, words text not null default '', photo uuid,
 primary key(tenant_id,id), foreign key(tenant_id,id) references crm_fake.outbound_intents(tenant_id,id), foreign key(tenant_id,photo) references crm_fake.product_photos(tenant_id,id));
create index sent_products_photo on crm_fake.sent_products(tenant_id,photo) where photo is not null;

create table crm_fake.shop_settings(
 tenant_id uuid primary key references public.tenants(id), cart_minutes integer not null default 60 check(cart_minutes between 15 and 4320), last_order bigint not null default 1000);
-- Which carts and orders of an outside shop already arrived. Holds nothing about a person, so it may outlive them.
create table crm_fake.shop_seen(tenant_id uuid not null references public.tenants(id), id uuid not null, at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create table crm_fake.carts(
 tenant_id uuid not null references public.tenants(id), id uuid not null, lead_id uuid not null, external text not null check(length(external) between 1 and 100),
 items jsonb not null, total bigint not null check(total between 0 and 100000000000), link text check(length(link)<=200), state text not null default 'open' check(state in ('open','emptied','ordered')),
 touched_at timestamptz not null, left_at timestamptz, reminded boolean not null default false, ordered_at timestamptz, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), unique(tenant_id,external), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id));
create index carts_waiting on crm_fake.carts(touched_at) where state='open' and left_at is null;
create index carts_lead on crm_fake.carts(tenant_id,lead_id);
create index carts_left on crm_fake.carts(tenant_id,left_at desc,id) where left_at is not null;
create table public.orders(
 tenant_id uuid not null references public.tenants(id), id uuid not null, number bigint not null, lead_id uuid not null, state text not null default 'new' check(state in ('new','confirmed','packed','shipped','delivered','cancelled','returned')),
 paid text not null default 'unpaid' check(paid in ('unpaid','paid','cod')), delivery bigint not null default 0 check(delivery between 0 and 1000000000), discount bigint not null default 0 check(discount>=0),
 subtotal bigint not null check(subtotal>=0), total bigint not null check(total between 0 and 100000000000 and total=subtotal+delivery-discount),
 address text not null default '' check(length(address)<=500), note text not null default '' check(length(note)<=1000), courier text not null default '' check(length(courier)<=60), tracking text check(length(tracking)<=200),
 external text check(length(external) between 1 and 100), cart_id uuid, version integer not null default 0, created_by uuid, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), unique(tenant_id,number), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id));
create index orders_recent on public.orders(tenant_id,created_at desc,id);
create index orders_lead on public.orders(tenant_id,lead_id);
-- A line keeps what was agreed. taken: how many left the stock for it, so the same number can go back once.
create table public.order_lines(
 tenant_id uuid not null references public.tenants(id), id uuid not null default gen_random_uuid(), order_id uuid not null, place integer not null, product_id uuid, name text not null check(length(name) between 1 and 100), code text,
 price bigint not null check(price between 0 and 1000000000), quantity integer not null check(quantity between 1 and 999), taken integer not null default 0 check(taken between 0 and quantity),
 primary key(tenant_id,id), foreign key(tenant_id,order_id) references public.orders(tenant_id,id) on delete cascade, foreign key(tenant_id,product_id) references public.products(tenant_id,id) on delete set null(product_id));
create index order_lines_order on public.order_lines(tenant_id,order_id,place);
create index order_lines_product on public.order_lines(tenant_id,product_id) where product_id is not null;
-- The history of an order. A change of state has the same ID as the event that starts automations.
create table public.order_events(
 tenant_id uuid not null references public.tenants(id), id uuid not null default gen_random_uuid(), order_id uuid not null, seq bigint generated always as identity, at timestamptz not null default clock_timestamp(), actor uuid,
 kind text not null check(kind in ('made','state','paid','edited','delivery')), detail text, primary key(tenant_id,id), foreign key(tenant_id,order_id) references public.orders(tenant_id,id) on delete cascade);
create index order_events_order on public.order_events(tenant_id,order_id,seq);

do $$ declare t text; begin
 foreach t in array array['public.products','public.orders','public.order_lines','public.order_events','crm_fake.product_photos','crm_fake.sent_products','crm_fake.shop_settings','crm_fake.shop_seen','crm_fake.carts'] loop
   execute format('alter table %s enable row level security',t); execute format('revoke all on %s from public,anon,authenticated',t);
   execute format('create trigger open_only before insert on %s for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
-- An outside shop records consent by itself: then no member did it.
-- As 063 for ad forms: a decision passed on by the shop has no person behind it, and keeps the moment the customer decided.
alter table public.consent_events drop constraint consent_events_source_check, add constraint consent_events_source_check check(source in ('person','ad_form','shop'));

-- ₹1,29,900 or ₹1,299.50, as written in India.
create function crm_fake.rupees(paise bigint) returns text language sql immutable set search_path='' as $$
 select '₹'||case when length(w)>3 then reverse(regexp_replace(reverse(left(w,-3)),'(\d{2})(?=\d)','\1,','g'))||','||right(w,3) else w end||case when paise%100>0 then '.'||lpad((paise%100)::text,2,'0') else '' end
 from (select (paise/100)::text as w) x
$$;
create function crm_fake.good_link(link text,most integer) returns boolean language sql immutable set search_path='' as $$
 select link is null or (length(link)<=most and link ~ '^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(:[0-9]{1,5})?([/?#][^[:space:][:cntrl:]<>"\\]*)?$')
$$;
-- The one list of allowed moves. The buttons use it too.
create function crm_fake.order_moves(state text) returns text[] language sql immutable set search_path='' as $$
 select case state when 'new' then array['confirmed','cancelled'] when 'confirmed' then array['packed','shipped','delivered','cancelled'] when 'packed' then array['shipped','delivered','cancelled']
  when 'shipped' then array['delivered','returned'] when 'delivered' then array['returned'] else '{}'::text[] end
$$;
create function crm_fake.shop_member(w uuid) returns boolean language sql stable security definer set search_path='' as $$
 select public.verified_member() and exists(select from public.memberships m where m.tenant_id=w and m.user_id=auth.uid() and m.active and m.role in ('owner','manager','agent'))
$$;
create or replace function crm_fake.shop_on(w uuid) returns boolean language sql stable set search_path='' as $$select exists(select from public.products p where p.tenant_id=w and p.shown)$$;

-- Products
create function crm_fake.keep_photo(w uuid,data text) returns uuid language plpgsql set search_path='' as $$
declare content bytea; kind text; made uuid;
begin
 -- The length is checked first, so an oversized upload is never decoded.
 if length(data)>1398104 or length(data)%4<>0 or data !~ '^[A-Za-z0-9+/]+={0,2}$' then raise invalid_parameter_value; end if;
 content:=decode(data,'base64');
 kind:=case when substring(content from 1 for 3)='\xffd8ff'::bytea then 'image/jpeg' when substring(content from 1 for 8)='\x89504e470d0a1a0a'::bytea then 'image/png' end;
 if kind is null or octet_length(content)>1048576 then raise invalid_parameter_value; end if;
 if (select coalesce(sum(octet_length(bytes)),0) from crm_fake.product_photos where tenant_id=w)+octet_length(content)>62914560 then raise exception 'photo_space_full' using errcode='54000'; end if;
 insert into crm_fake.product_photos(tenant_id,type,bytes) values(w,kind,content) returning id into made;
 return made;
end $$;
create function crm_fake.drop_photo(w uuid,old uuid) returns void language sql set search_path='' as $$
 delete from crm_fake.product_photos f where f.tenant_id=w and f.id=old and not exists(select from public.products p where p.tenant_id=w and p.photo=old) and not exists(select from crm_fake.sent_products s where s.tenant_id=w and s.photo=old)
$$;
create function public.list_products(workspace uuid,search text,kind text,skip integer) returns table(id uuid,version integer,name text,code text,description text,price bigint,sale bigint,stock integer,link text,shown boolean,photo uuid)
language plpgsql stable security definer set search_path='' as $$
declare wanted text:=lower(btrim(coalesce(search,'')));
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if length(wanted)>60 or skip is null or skip not between 0 and 10000 or coalesce(kind,'') not in ('','shown','in_stock','low','out','hidden') then raise invalid_parameter_value; end if;
 return query select p.id,p.version,p.name,p.code,p.description,p.price,p.sale,p.stock,p.link,p.shown,p.photo from public.products p
 where p.tenant_id=workspace and (wanted='' or strpos(lower(p.name),wanted)>0 or strpos(lower(coalesce(p.code,'')),wanted)>0)
 and case coalesce(kind,'') when 'shown' then p.shown when 'in_stock' then p.stock is null or p.stock>0 when 'low' then p.stock between 1 and 5 when 'out' then p.stock=0 when 'hidden' then not p.shown else true end
 order by lower(p.name),p.id offset skip limit 21;
end $$;
create function public.product_photo(workspace uuid,product uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('type',f.type,'data',translate(encode(f.bytes,'base64'),E'\n','')) from public.products p join crm_fake.product_photos f on f.tenant_id=p.tenant_id and f.id=p.photo where p.tenant_id=workspace and p.id=product);
end $$;
-- photo: a new picture, or empty to keep the present one. clear_photo takes it away.
create function public.save_product(workspace uuid,product uuid,expected integer,product_name text,code text,about text,price bigint,sale bigint,stock integer,link text,shown boolean,photo text,clear_photo boolean)
returns void language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare old public.products; title text:=btrim(product_name); sku text:=nullif(btrim(code),''); words text:=btrim(coalesce(about,''),E' \t\r\n'); site text:=nullif(btrim(link),''); picture uuid;
begin
 perform public.require_lead_manager(workspace);
 if product is null or title is null or length(title) not between 1 and 100 or title ~ '[[:cntrl:]]' or length(sku)>40 or sku ~ '[[:cntrl:]]' or length(words)>1000 or words ~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F]'
   or price is null or price not between 0 and 1000000000 or sale<0 or sale>=price or stock not between 0 and 1000000 or not crm_fake.good_link(site,500) or shown is null or clear_photo is null
   or (photo is not null and (clear_photo or length(photo)>1398104)) then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7064,hashtext(workspace::text));
 select * into old from public.products p where p.tenant_id=workspace and p.id=product for update;
 if expected is null and found then
   -- The same new product sent again after a lost answer.
   if old.version=0 and old.created_by=auth.uid() and (old.name,old.code,old.description,old.price,old.sale,old.stock,old.link,old.shown) is not distinct from (title,sku,words,price,sale,stock,site,shown)
     and photo is not distinct from (select translate(encode(f.bytes,'base64'),E'\n','') from crm_fake.product_photos f where f.tenant_id=workspace and f.id=old.photo) then return; end if;
   raise invalid_parameter_value;
 end if;
 if expected is not null and (old.id is null or old.version<>expected) then raise exception 'refresh_required'; end if;
 if expected is null and (select count(*) from public.products p where p.tenant_id=workspace)>=1000 then raise exception 'too_many' using errcode='54000'; end if;
 picture:=case when photo is not null then crm_fake.keep_photo(workspace,photo) when not clear_photo then old.photo end;
 if expected is null then
   insert into public.products(tenant_id,id,name,code,description,price,sale,stock,link,shown,photo,created_by) values(workspace,product,title,sku,words,price,sale,stock,site,shown,picture,auth.uid());
 else
   update public.products p set name=title,code=sku,description=words,price=save_product.price,sale=save_product.sale,stock=save_product.stock,link=site,shown=save_product.shown,photo=picture,version=p.version+1,updated_at=clock_timestamp()
   where p.tenant_id=workspace and p.id=product;
   if old.photo is distinct from picture then perform crm_fake.drop_photo(workspace,old.photo); end if;
 end if;
end $$;
create function public.remove_product(workspace uuid,product uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare old public.products;
begin
 perform public.require_lead_manager(workspace);
 select * into old from public.products p where p.tenant_id=workspace and p.id=product for update;
 if not found or expected is null or old.version<>expected then raise exception 'refresh_required'; end if;
 -- Orders keep their own copy of the name and price.
 delete from public.products p where p.tenant_id=workspace and p.id=product;
 perform crm_fake.drop_photo(workspace,old.photo);
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'product removed');
end $$;
-- Rows are matched by code. A column that is not in the file keeps its present value. Nothing is ever deleted.
create function public.import_products(workspace uuid,request uuid,items jsonb,apply boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; verdict text; results jsonb:='[]'; seen text[]:='{}'; sku text; n public.products; had boolean; room integer; added integer:=0; updated integer:=0; prior public.import_batches; outcome jsonb;
 hash bytea:=sha256(convert_to('products:'||coalesce(items::text,''),'UTF8'));
begin
 perform public.require_lead_manager(workspace);
 if request is null or apply is null or items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 500 or length(items::text)>2000000 then raise invalid_parameter_value; end if;
 if apply then
   perform pg_advisory_xact_lock(7064,hashtext(workspace::text));
   select * into prior from public.import_batches b where b.tenant_id=workspace and b.id=request;
   if found then
     if prior.digest<>hash then raise invalid_parameter_value; end if;
     return prior.result;
   end if;
   perform 1 from public.products p where p.tenant_id=workspace and lower(p.code) in (select lower(btrim(v->>'code')) from jsonb_array_elements(items) v where jsonb_typeof(v)='object') order by p.id for update;
 end if;
 select 1000-count(*) into room from public.products p where p.tenant_id=workspace;
 for r in select value from jsonb_array_elements(items) loop
   if jsonb_typeof(r)<>'object' then raise invalid_parameter_value; end if;
   sku:=nullif(btrim(r->>'code'),''); n:=null;
   select * into n from public.products p where p.tenant_id=workspace and lower(p.code)=lower(sku); had:=found;
   if not had then n.shown:=true; n.description:=''; end if;
   -- A price, stock or yes/no that could not be read arrives as text.
   verdict:=case when sku is null or length(sku)>40 or sku ~ '[[:cntrl:]]' then 'bad_code' when lower(sku)=any(seen) then 'repeated'
     when jsonb_typeof(r->'price')='string' or jsonb_typeof(r->'sale')='string' then 'bad_price' when jsonb_typeof(r->'stock')='string' then 'bad_stock' when jsonb_typeof(r->'shown')='string' then 'bad_shown' end;
   if verdict is null and exists(select from unnest(array['price','sale','stock']) k where jsonb_typeof(r->k)='number' and r->>k !~ '^[0-9]{1,12}$') then verdict:='bad_price'; end if;
   if verdict is null then
     if r?'name' then n.name:=btrim(r->>'name'); end if;
     if r?'description' then n.description:=btrim(coalesce(r->>'description',''),E' \t\r\n'); end if;
     if r?'link' then n.link:=nullif(btrim(r->>'link'),''); end if;
     if jsonb_typeof(r->'shown')='boolean' then n.shown:=(r->>'shown')::boolean; end if;
     if (r->>'price')::bigint>1000000000 or (r->>'sale')::bigint>1000000000 then verdict:='bad_price'; elsif (r->>'stock')::bigint>1000000 then verdict:='bad_stock';
     else
       if r?'price' then n.price:=(r->>'price')::bigint; end if;
       if r?'sale' then n.sale:=(r->>'sale')::bigint; end if;
       if r?'stock' then n.stock:=(r->>'stock')::integer; end if;
     end if;
     verdict:=coalesce(verdict,case when n.name is null or length(n.name) not between 1 and 100 or n.name ~ '[[:cntrl:]]' then 'bad_name' when n.price is null then 'bad_price' when n.sale>=n.price then 'bad_sale'
       when length(n.description)>1000 or n.description ~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F]' then 'bad_description' when not crm_fake.good_link(n.link,500) then 'bad_link' when not had and room<1 then 'full' when had then 'update' else 'add' end);
   end if;
   if verdict in ('add','update') then
     seen:=seen||lower(sku);
     if had then updated:=updated+1; else added:=added+1; room:=room-1; end if;
     if apply and had then
       update public.products p set name=n.name,description=n.description,price=n.price,sale=n.sale,stock=n.stock,link=n.link,shown=n.shown,version=p.version+1,updated_at=clock_timestamp() where p.tenant_id=workspace and p.id=n.id;
     elsif apply then
       insert into public.products(tenant_id,id,name,code,description,price,sale,stock,link,shown,created_by) values(workspace,gen_random_uuid(),n.name,sku,n.description,n.price,n.sale,n.stock,n.link,n.shown,auth.uid());
     end if;
   end if;
   results:=results||to_jsonb(verdict);
 end loop;
 outcome:=jsonb_build_object('added',added,'updated',updated,'rows',results);
 if apply then
   insert into public.import_batches(tenant_id,id,actor,digest,result) values(workspace,request,auth.uid(),hash,outcome);
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'products imported: '||added+updated);
 end if;
 return outcome;
end $$;

-- A product in a chat is an ordinary reply. Its words are complete without the card.
create function public.send_product(workspace uuid,thread uuid,request uuid,product uuid,words text) returns text language plpgsql security definer set search_path='' as $$
declare p public.products; s crm_fake.sent_products; extra text:=btrim(coalesce(words,''),E' \t\r\n'); result text; held integer;
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) or not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if request is null or product is null or length(extra)>1000 then raise invalid_parameter_value; end if;
 if exists(select from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request) then
   select * into s from crm_fake.sent_products x where x.tenant_id=workspace and x.id=request;
   if not found or s.thread_id<>thread or s.product_id<>product or s.words<>extra then return 'conflict'; end if;
   -- The same words as the first time, even if the price changed since.
   return public.demo_reply(workspace,thread,request,(select o.body from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request));
 end if;
 select * into p from public.products x where x.tenant_id=workspace and x.id=product and x.shown;
 if not found then raise exception 'refresh_required'; end if;
 result:=public.demo_reply(workspace,thread,request,case when extra<>'' then extra||E'\n\n' else '' end||p.name||E'\n'||crm_fake.rupees(coalesce(p.sale,p.price))||case when p.sale is not null then ' (was '||crm_fake.rupees(p.price)||')' else '' end||coalesce(E'\n'||p.link,''));
 if result='queued' then
   select x.version into held from public.products x where x.tenant_id=workspace and x.id=product for share;
   if held is distinct from p.version then raise exception 'refresh_required'; end if;
   insert into crm_fake.sent_products(tenant_id,id,thread_id,product_id,name,price,words,photo) values(workspace,request,thread,product,p.name,coalesce(p.sale,p.price),extra,p.photo);
 end if;
 return result;
end $$;
create or replace function crm_fake.product_frame(w uuid,message uuid) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',s.product_id,'name',s.name,'price',s.price,'image',s.photo is not null) from crm_fake.sent_products s where s.tenant_id=w and s.id=message
$$;
create function public.sent_product_photo(workspace uuid,thread uuid,message uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('type',f.type,'data',translate(encode(f.bytes,'base64'),E'\n','')) from crm_fake.sent_products s join crm_fake.product_photos f on f.tenant_id=s.tenant_id and f.id=s.photo
   join crm_fake.outbound_intents o on o.tenant_id=s.tenant_id and o.id=s.id where s.tenant_id=workspace and s.thread_id=thread and s.id=message and o.body not in ('[removed]','[erased]'));
end $$;

-- Orders
-- An item is {product,quantity}, priced now, or {line,quantity}, which keeps the price of a line this order already has.
create function crm_fake.order_items(w uuid,purchase uuid,items jsonb) returns table(place integer,product_id uuid,name text,code text,price bigint,quantity integer) language plpgsql stable set search_path='' as $$
declare i jsonb; n integer:=0;
begin
 if items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 50 or length(items::text)>10000 then raise invalid_parameter_value; end if;
 for i in select value from jsonb_array_elements(items) loop
   n:=n+1;
   if jsonb_typeof(i)<>'object' or not coalesce(jsonb_typeof(i->'quantity')='number' and i->>'quantity' ~ '^[1-9][0-9]{0,2}$',false) then raise invalid_parameter_value; end if;
   if i?'line' then return query select n,l.product_id,l.name,l.code,l.price,(i->>'quantity')::integer from public.order_lines l where l.tenant_id=w and l.order_id=purchase and l.id::text=i->>'line';
   else return query select n,p.id,p.name,p.code,coalesce(p.sale,p.price),(i->>'quantity')::integer from public.products p where p.tenant_id=w and p.id::text=i->>'product' and p.shown; end if;
   -- Removed or hidden since the person looked.
   if not found then raise exception 'refresh_required'; end if;
 end loop;
end $$;
create function crm_fake.order_sum(subtotal numeric,delivery bigint,discount bigint) returns bigint language plpgsql immutable set search_path='' as $$
begin
 if delivery is null or discount is null or delivery not between 0 and 1000000000 or discount<0 or discount>subtotal+delivery or subtotal+delivery-discount>100000000000 then raise invalid_parameter_value; end if;
 return subtotal+delivery-discount;
end $$;
-- What an order would come to. The screen never adds money up by itself.
create function public.price_order(workspace uuid,purchase uuid,items jsonb,shipping bigint,discount bigint) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare lines jsonb; subtotal numeric;
begin
 if not crm_fake.shop_member(workspace) or (purchase is not null and not exists(select from public.orders o join public.leads l on l.tenant_id=o.tenant_id and l.id=o.lead_id
   where o.tenant_id=workspace and o.id=purchase and public.visible_lead(workspace,l.assigned))) then raise insufficient_privilege; end if;
 select jsonb_agg(jsonb_build_object('name',x.name,'price',x.price,'quantity',x.quantity,'sum',x.price*x.quantity) order by x.place),sum(x.price::numeric*x.quantity) into lines,subtotal from crm_fake.order_items(workspace,purchase,items) x;
 return jsonb_build_object('lines',lines,'subtotal',subtotal,'total',crm_fake.order_sum(subtotal,shipping,discount));
end $$;
create function crm_fake.next_order(w uuid) returns bigint language plpgsql set search_path='' as $$
declare n bigint;
begin
 insert into crm_fake.shop_settings(tenant_id) values(w) on conflict do nothing;
 update crm_fake.shop_settings set last_order=last_order+1 where tenant_id=w returning last_order into n;
 return n;
end $$;
-- One change of state: the history, one line for the lead, and the start for automations.
create function crm_fake.order_changed(w uuid,purchase uuid,what text,who uuid) returns void language plpgsql set search_path='' as $$
declare o public.orders; e uuid:=gen_random_uuid();
begin
 select * into o from public.orders x where x.tenant_id=w and x.id=purchase;
 insert into public.order_events(tenant_id,id,order_id,actor,kind,detail) values(w,e,purchase,who,what,case when what in ('made','state') then o.state when what='paid' then o.paid end);
 if what in ('edited','delivery') then return; end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(w,o.lead_id,who,'details',case when what='made' and who is null then 'Order from the shop' when what='made' then 'Order added'
   when what='paid' then case o.paid when 'paid' then 'Order paid' when 'cod' then 'Order is cash on delivery' else 'Order not paid' end else case o.state when 'confirmed' then 'Order confirmed' when 'packed' then 'Order packed' when 'shipped' then 'Order shipped' when 'delivered' then 'Order delivered' when 'cancelled' then 'Order cancelled' else 'Order returned' end end||': #'||o.number);
 if what in ('made','state') then perform crm_fake.raise_event(w,e,'order',o.lead_id,o.state); end if;
end $$;
-- agreed: the total the person saw. If a price changed meanwhile, nothing is saved.
create function public.save_order(workspace uuid,lead uuid,purchase uuid,expected integer,items jsonb,shipping bigint,discount bigint,address text,note text,agreed bigint) returns void language plpgsql security definer set search_path='' as $$
declare old public.orders; place text:=btrim(coalesce(address,''),E' \t\r\n'); words text:=btrim(coalesce(note,''),E' \t\r\n'); goods numeric; due bigint; lines jsonb;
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
   if (old.total,old.delivery,old.discount,old.address,old.note)=(agreed,shipping,save_order.discount,place,words) and jsonb_typeof(items)='array'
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
 due:=crm_fake.order_sum(goods,shipping,discount);
 if due<>agreed then raise exception 'refresh_required'; end if;
 if expected is null then
   insert into public.orders(tenant_id,id,number,lead_id,delivery,discount,subtotal,total,address,note,created_by) values(workspace,purchase,crm_fake.next_order(workspace),lead,shipping,discount,goods,due,place,words,auth.uid());
 else
   update public.orders o set delivery=shipping,discount=save_order.discount,subtotal=goods,total=due,address=place,note=words,version=o.version+1 where o.tenant_id=workspace and o.id=purchase;
   delete from public.order_lines l where l.tenant_id=workspace and l.order_id=purchase;
 end if;
 insert into public.order_lines(tenant_id,order_id,place,product_id,name,code,price,quantity) select workspace,purchase,x.place,x.product_id,x.name,x.code,x.price,x.quantity
 from jsonb_to_recordset(lines) x(place integer,product_id uuid,name text,code text,price bigint,quantity integer);
 perform crm_fake.order_changed(workspace,purchase,case when expected is null then 'made' else 'edited' end,auth.uid());
end $$;
-- The order, locked after its lead, for somebody who may change that lead.
create function crm_fake.own_order(w uuid,purchase uuid,expected integer) returns public.orders language plpgsql security definer set search_path='' as $$
declare o public.orders; person uuid;
begin
 select x.lead_id into person from public.orders x where x.tenant_id=w and x.id=purchase;
 perform public.require_lead_editor(w,person);
 select * into o from public.orders x where x.tenant_id=w and x.id=purchase for update;
 if o.id is null or expected is null or o.version<>expected or o.lead_id<>person then raise exception 'refresh_required'; end if;
 return o;
end $$;
-- Returns the products there is not enough of. Then nothing changed.
create function public.move_order(workspace uuid,purchase uuid,expected integer,next_state text,restock boolean) returns text[] language plpgsql security definer set search_path='' as $$
declare o public.orders; short text[];
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 -- What earlier states started is no longer true. Before the order and its lead are locked, because runs come first.
 if next_state in ('cancelled','returned') then
   perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
   perform crm_fake.end_event_runs(workspace,e.id,'order_'||next_state) from (select v.id from public.order_events v where v.tenant_id=workspace and v.order_id=purchase and v.kind in ('made','state') order by v.id) e;
 end if;
 o:=crm_fake.own_order(workspace,purchase,expected);
 if next_state is null or restock is null or not next_state=any(crm_fake.order_moves(o.state)) then raise invalid_parameter_value; end if;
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
 perform crm_fake.order_changed(workspace,purchase,'state',auth.uid());
 return '{}';
end $$;
-- Written down by hand. This app takes no money.
create function public.mark_order_paid(workspace uuid,purchase uuid,expected integer,paid text) returns void language plpgsql security definer set search_path='' as $$
declare o public.orders:=crm_fake.own_order(workspace,purchase,expected);
begin
 if paid is null or paid not in ('unpaid','paid','cod') then raise invalid_parameter_value; end if;
 if o.paid=mark_order_paid.paid then return; end if;
 update public.orders x set paid=mark_order_paid.paid,version=x.version+1 where x.tenant_id=workspace and x.id=purchase;
 perform crm_fake.order_changed(workspace,purchase,'paid',auth.uid());
end $$;
create function public.save_delivery(workspace uuid,purchase uuid,expected integer,address text,note text,courier text,tracking text) returns void language plpgsql security definer set search_path='' as $$
declare o public.orders:=crm_fake.own_order(workspace,purchase,expected); place text:=btrim(coalesce(address,''),E' \t\r\n'); words text:=btrim(coalesce(note,''),E' \t\r\n'); by_whom text:=btrim(coalesce(courier,'')); site text:=nullif(btrim(tracking),'');
begin
 if length(place)>500 or length(words)>1000 or place||words ~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F]' or length(by_whom)>60 or by_whom ~ '[[:cntrl:]]' or not crm_fake.good_link(site,200) then raise invalid_parameter_value; end if;
 if (o.address,o.note,o.courier,o.tracking) is not distinct from (place,words,by_whom,site) then return; end if;
 update public.orders x set address=place,note=words,courier=by_whom,tracking=site,version=x.version+1 where x.tenant_id=workspace and x.id=purchase;
 perform crm_fake.order_changed(workspace,purchase,'delivery',auth.uid());
end $$;
create function public.get_order(workspace uuid,purchase uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o public.orders; l public.leads;
begin
 select * into o from public.orders x where x.tenant_id=workspace and x.id=purchase;
 select * into l from public.leads x where x.tenant_id=workspace and x.id=o.lead_id;
 if l.id is null or not public.visible_lead(workspace,l.assigned) then raise insufficient_privilege; end if;
 return jsonb_build_object('id',o.id,'number',o.number,'version',o.version,'lead_id',o.lead_id,'lead_name',l.name,'state',o.state,'paid',o.paid,'delivery',o.delivery,'discount',o.discount,'subtotal',o.subtotal,'total',o.total,
  'address',o.address,'note',o.note,'courier',o.courier,'tracking',o.tracking,'external',o.external,'created_at',o.created_at,'moves',crm_fake.order_moves(o.state),
  'lines',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'product_id',x.product_id,'name',x.name,'code',x.code,'price',x.price,'quantity',x.quantity,'sum',x.price*x.quantity,'taken',x.taken>0) order by x.place),'[]') from public.order_lines x where x.tenant_id=workspace and x.order_id=o.id),
  'events',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'at',e.at,'kind',e.kind,'detail',e.detail,'by',case when e.actor=auth.uid() then 'You' when e.actor is not null then coalesce((select u.email::text from auth.users u where u.id=e.actor and exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role='owner')),'Teammate') end) order by e.seq desc),'[]')
    from (select * from public.order_events y where y.tenant_id=workspace and y.order_id=o.id order by y.seq desc limit 100) e));
end $$;
-- Whom an order from this chat is for.
create function public.chat_buyer(workspace uuid,thread uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('id',l.id,'name',l.name) from crm_fake.threads h join public.leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id where h.tenant_id=workspace and h.id=thread);
end $$;
create function crm_fake.line_text(w uuid,purchase uuid) returns text language sql stable set search_path='' as $$
 select string_agg(l.name||case when l.quantity>1 then ' x '||l.quantity else '' end,', ' order by l.place) from public.order_lines l where l.tenant_id=w and l.order_id=purchase
$$;
create function public.list_orders(workspace uuid,search text,in_state text,skip integer) returns table(id uuid,number bigint,lead_id uuid,lead_name text,state text,paid text,total bigint,items text,created_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare wanted text:=lower(btrim(coalesce(search,'')));
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if length(wanted)>60 or skip is null or skip not between 0 and 100000 or coalesce(in_state,'') not in ('','new','confirmed','packed','shipped','delivered','cancelled','returned') then raise invalid_parameter_value; end if;
 return query select o.id,o.number,o.lead_id,l.name,o.state,o.paid,o.total,left(crm_fake.line_text(workspace,o.id),200),o.created_at from public.orders o join public.leads l on l.tenant_id=o.tenant_id and l.id=o.lead_id
 where o.tenant_id=workspace and (coalesce(in_state,'')='' or o.state=in_state) and (l.tenant_id=any((select public.full_workspaces())::uuid[]) or l.tenant_id||':'||l.assigned=any((select public.seen_assignees())::text[]))
 and (wanted='' or o.number::text=ltrim(wanted,'#') or lower(o.external)=wanted or strpos(lower(l.name),wanted)>0 or strpos(coalesce(l.phone,''),wanted)>0)
 order by o.created_at desc,o.id offset skip limit 21;
end $$;
create function public.lead_orders(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return jsonb_build_object('on',crm_fake.shop_on(workspace),'name',(select l.name from public.leads l where l.tenant_id=workspace and l.id=lead),'orders',(select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'lead_id',o.lead_id,'lead_name','','state',o.state,'paid',o.paid,'total',o.total,'items',left(crm_fake.line_text(workspace,o.id),200),'created_at',o.created_at) order by o.created_at desc,o.id),'[]')
   from (select * from public.orders x where x.tenant_id=workspace and x.lead_id=lead order by x.created_at desc,x.id limit 50) o),
  'carts',(select coalesce(jsonb_agg(crm_fake.cart_row(c,'') order by c.left_at desc,c.id),'[]') from (select * from crm_fake.carts x where x.tenant_id=workspace and x.lead_id=lead and x.state='open' and x.left_at is not null order by x.left_at desc limit 20) c));
end $$;
create function crm_fake.cart_reminded(w uuid,cart uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from crm_fake.runs r join crm_fake.outbound_intents o on o.tenant_id=r.tenant_id and o.run_id=r.id where r.tenant_id=w and r.event_id=cart and o.state='sent')
$$;
create function crm_fake.cart_text(items jsonb) returns text language sql immutable set search_path='' as $$
 select string_agg(i->>'name'||case when (i->>'quantity')::integer>1 then ' x '||(i->>'quantity') else '' end,', ' order by n) from jsonb_array_elements(items) with ordinality x(i,n)
$$;
create function crm_fake.cart_row(c crm_fake.carts,person text) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',c.id,'lead_id',c.lead_id,'lead_name',person,'items',left(crm_fake.cart_text(c.items),200),'total',c.total,'link',c.link,'at',c.touched_at,'reminded',crm_fake.cart_reminded(c.tenant_id,c.id))
$$;
create function public.list_carts(workspace uuid,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if skip is null or skip not between 0 and 100000 then raise invalid_parameter_value; end if;
 return (select coalesce(jsonb_agg(crm_fake.cart_row(x.c,x.name) order by (x.c).left_at desc,(x.c).id),'[]') from (select c,l.name from crm_fake.carts c join public.leads l on l.tenant_id=c.tenant_id and l.id=c.lead_id
  where c.tenant_id=workspace and c.state='open' and c.left_at is not null and (l.tenant_id=any((select public.full_workspaces())::uuid[]) or l.tenant_id||':'||l.assigned=any((select public.seen_assignees())::text[]))
  order by c.left_at desc,c.id offset skip limit 21) x);
end $$;
create function public.shop_summary(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since timestamptz; seen uuid[];
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (1,7,30,90) then raise invalid_parameter_value; end if;
 -- Whole days in the workspace's own time zone, today included.
 select (date_trunc('day',clock_timestamp() at time zone t.time_zone)-make_interval(days=>days-1)) at time zone t.time_zone into since from public.tenants t where t.id=workspace;
 return (with mine as materialized(select l.id from public.leads l where l.tenant_id=workspace and (l.tenant_id=any((select public.full_workspaces())::uuid[]) or l.tenant_id||':'||l.assigned=any((select public.seen_assignees())::text[])))
  select jsonb_build_object('orders',(select count(*) from public.orders o join mine on mine.id=o.lead_id where o.tenant_id=workspace and o.created_at>=since),
  'revenue',(select coalesce(sum(o.total),0) from public.orders o join mine on mine.id=o.lead_id where o.tenant_id=workspace and o.created_at>=since and o.state not in ('cancelled','returned')),
  'left',(select count(*) from crm_fake.carts c join mine on mine.id=c.lead_id where c.tenant_id=workspace and c.left_at>=since),
  'won',(select count(*) from crm_fake.carts c join mine on mine.id=c.lead_id where c.tenant_id=workspace and c.left_at>=since and c.state='ordered' and c.reminded)));
end $$;
create function public.shop_settings(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return jsonb_build_object('minutes',coalesce((select s.cart_minutes from crm_fake.shop_settings s where s.tenant_id=workspace),60),'on',crm_fake.shop_on(workspace),
  'may_export',exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.may_export));
end $$;
create function public.save_shop_settings(workspace uuid,minutes integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 if minutes is null or minutes not between 15 and 4320 then raise invalid_parameter_value; end if;
 insert into crm_fake.shop_settings(tenant_id,cart_minutes) values(workspace,minutes) on conflict(tenant_id) do update set cart_minutes=minutes;
end $$;
create function public.export_orders(workspace uuid,after uuid) returns table(id uuid,number bigint,created_at text,state text,paid text,lead_name text,phone text,items text,subtotal bigint,delivery bigint,discount bigint,total bigint,address text,note text,courier text,tracking text)
language plpgsql security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role<>'analyst' and m.may_export) then raise insufficient_privilege; end if;
 if after is null or not exists(select from public.access_history h where h.tenant_id=workspace and h.actor=auth.uid() and h.event='orders exported' and h.occurred_at>clock_timestamp()-interval '1 hour') then
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'orders exported');
 end if;
 return query select o.id,o.number,to_char(o.created_at at time zone (select t.time_zone from public.tenants t where t.id=workspace),'YYYY-MM-DD HH24:MI'),o.state,o.paid,l.name,l.phone,crm_fake.line_text(workspace,o.id),o.subtotal,o.delivery,o.discount,o.total,o.address,o.note,o.courier,o.tracking
 from public.orders o join public.leads l on l.tenant_id=o.tenant_id and l.id=o.lead_id where o.tenant_id=workspace and (after is null or o.id>after) and public.visible_lead(workspace,l.assigned) order by o.id limit 500;
end $$;

-- What an outside shop sends. Items are {name,code,quantity,price}. Null: something in it is not valid.
create function crm_fake.shop_items(items jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare i jsonb; clean jsonb:='[]';
begin
 if items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items)>50 or length(items::text)>50000 then return null; end if;
 for i in select value from jsonb_array_elements(items) loop
   if jsonb_typeof(i)<>'object' or not coalesce(length(btrim(i->>'name')) between 1 and 100 and i->>'name' !~ '[[:cntrl:]]' and i->>'quantity' ~ '^[1-9][0-9]{0,2}$' and i->>'price' ~ '^[0-9]{1,10}$',false) then return null; end if;
   if (i->>'price')::bigint>1000000000 or length(i->>'code')>40 then return null; end if;
   clean:=clean||jsonb_build_object('name',btrim(i->>'name'),'code',nullif(btrim(i->>'code'),''),'quantity',(i->>'quantity')::integer,'price',(i->>'price')::bigint);
 end loop;
 return clean;
end $$;
create function crm_fake.shop_total(items jsonb) returns numeric language sql immutable set search_path='' as $$select coalesce(sum((i->>'price')::numeric*(i->>'quantity')::numeric),0) from jsonb_array_elements(items) i$$;
-- The person behind a cart or order: the lead with this phone, or a new one. Permission only when the shop says so and shows how.
create function crm_fake.shop_person(w uuid,source uuid,person text,dial text,at timestamptz,updates boolean,evidence text) returns uuid language plpgsql set search_path='' as $$
declare target uuid; proof text:=btrim(coalesce(evidence,''));
begin
 -- Everyone with this number, so a person recording a decision at this moment comes before or after, never in between.
 perform 1 from public.leads l where l.tenant_id=w and l.phone=dial order by l.id for update;
 select l.id into target from public.leads l where l.tenant_id=w and l.phone=dial order by l.created_at,l.id limit 1;
 if not found then target:=public.stable_id(source::text||':person'); insert into public.leads(tenant_id,id,name,phone,source) values(w,target,btrim(person),dial,'Online shop'); end if;
 -- A shop repeats its old tick with every order, so it can only fill in what nobody has decided yet. It never undoes a no.
 if updates and length(proof) between 3 and 300 and public.consent_state(w,target)='unknown'
   and not exists(select from crm_fake.ad_leads a where a.tenant_id=w and a.refused_by=crm_fake.number_digest(w,dial)) then
   insert into public.consent_events(tenant_id,id,lead_id,phone,action,evidence,source,said_at) values(w,public.stable_id(source::text||':consent'),target,dial,'granted',proof,'shop',least(shop_person.at,clock_timestamp())) on conflict do nothing;
   if found then insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,target,'consent','Marketing consent recorded: '||proof); end if;
 end if;
 return target;
end $$;
create function crm_fake.shop_details_ok(external text,person text,dial text,at timestamptz) returns boolean language sql stable set search_path='' as $$
 select coalesce(length(external) between 1 and 100 and external !~ '[[:cntrl:]]' and length(btrim(person)) between 1 and 100 and person !~ '[[:cntrl:]]' and dial ~ '^[+][1-9][0-9]{7,14}$' and at between clock_timestamp()-interval '90 days' and clock_timestamp()+interval '5 minutes',false)
$$;
-- Ends what a cart or a state of an order started. Called with the workspace's numbers locked, so no new run can begin meanwhile.
create function crm_fake.end_event_runs(w uuid,event uuid,why text) returns void language plpgsql set search_path='' as $$
declare r record; item record;
begin
 update crm_fake.automation_events e set done_at=clock_timestamp() where e.tenant_id=w and e.id=event and e.done_at is null;
 for r in select x.id from crm_fake.runs x where x.tenant_id=w and x.event_id=event and x.state in ('ready','waiting','asking') order by x.id for update loop
   perform crm_fake.end_run(w,r.id,'stopped',why);
   insert into crm_fake.run_log(tenant_id,run_id,detail) values(w,r.id,case why when 'bought' then 'The customer already bought' when 'cart_emptied' then 'The cart was emptied' when 'order_cancelled' then 'The order was cancelled' else 'The order was returned' end);
 end loop;
 -- A message locked by the sender is already leaving.
 for item in select o.id,o.run_id from crm_fake.outbound_intents o join crm_fake.runs x on x.tenant_id=o.tenant_id and x.id=o.run_id where o.tenant_id=w and x.event_id=event and o.state='queued' order by o.id for update of o skip locked loop
   if crm_fake.resolve_capacity(w,'outbound',item.id,'released')<>'released' then raise exception 'reservation_mismatch'; end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=w and id=item.id;
   insert into crm_fake.run_log(tenant_id,run_id,detail) values(w,item.run_id,case why when 'bought' then 'Message not sent: the customer already bought' when 'cart_emptied' then 'Message not sent: the cart was emptied'
     when 'order_cancelled' then 'Message not sent: the order was cancelled' else 'Message not sent: the order was returned' end);
 end loop;
end $$;
create function crm_fake.end_cart_runs(w uuid,cart uuid,why text) returns void language sql set search_path='' as $$select crm_fake.end_event_runs(w,cart,why)$$;
-- Somebody bought: every cart they left before that is done, also under another lead with the same phone.
-- Called with the workspace's numbers locked and before any lead is.
create function crm_fake.buy_carts(w uuid,person uuid,dial text,bought timestamptz) returns void language plpgsql set search_path='' as $$
declare c record;
begin
 for c in select x.id from crm_fake.carts x where x.tenant_id=w and x.state='open' and x.touched_at<=bought and x.lead_id in (select l.id from public.leads l where l.tenant_id=w and (l.id=person or l.phone=dial)) order by x.id for update loop
   perform crm_fake.end_cart_runs(w,c.id,'bought');
   update crm_fake.carts x set state='ordered',ordered_at=clock_timestamp(),reminded=crm_fake.cart_reminded(w,x.id) where x.tenant_id=w and x.id=c.id;
 end loop;
end $$;
-- The one way in for a cart. The same cart again brings its latest contents. An empty list means it was emptied.
create function crm_fake.receive_cart(w uuid,external text,person text,number text,at timestamptz,items jsonb,link text default null,updates boolean default false,evidence text default null) returns text language plpgsql set search_path='' as $$
declare key uuid:=public.stable_id(w::text||':cart:'||external); dial text:=nullif(btrim(number),''); clean jsonb:=crm_fake.shop_items(items); c crm_fake.carts; target uuid; sum numeric; site text:=nullif(btrim(link),'');
begin
 -- Shared with the lead API, so two arrivals cannot add the same phone twice. Then numbers, as everywhere.
 perform pg_advisory_xact_lock(hashtextextended(w::text,914));
 perform 1 from crm_fake.numbers n where n.tenant_id=w order by n.phone for update;
 if not crm_fake.shop_details_ok(external,person,dial,at) or clean is null or not crm_fake.good_link(site,200) then return 'refused'; end if;
 sum:=crm_fake.shop_total(clean); if sum>100000000000 then return 'refused'; end if;
 select * into c from crm_fake.carts x where x.tenant_id=w and x.id=key;
 -- Bought, erased or cleaned up before, or older than what is known.
 if c.id is null and exists(select from crm_fake.shop_seen s where s.tenant_id=w and s.id=key) or c.state='ordered' or c.touched_at>=at then return 'exists'; end if;
 if c.id is null then
   if clean='[]' then return 'refused'; end if;
   target:=crm_fake.shop_person(w,key,person,dial,at,updates,evidence);
   insert into crm_fake.shop_seen(tenant_id,id) values(w,key);
   insert into crm_fake.carts(tenant_id,id,lead_id,external,items,total,link,touched_at) values(w,key,target,external,clean,sum,site,at);
   return 'created';
 end if;
 if clean='[]' then perform crm_fake.end_cart_runs(w,key,'cart_emptied'); end if;
 -- Still about the first person of this cart. Permission may arrive later than the cart.
 if updates and exists(select from public.leads l where l.tenant_id=w and l.id=c.lead_id and l.phone=dial) then perform crm_fake.shop_person(w,key,person,dial,at,updates,evidence); end if;
 update crm_fake.carts x set items=clean,total=sum,link=coalesce(site,x.link),touched_at=at,state=case when clean='[]' then 'emptied' else 'open' end where x.tenant_id=w and x.id=key;
 return 'updated';
end $$;
-- The one way in for an order. details: delivery, discount, address, note, paid. cart: the shop's ID of the cart it came from.
create function crm_fake.receive_order(w uuid,external text,person text,number text,at timestamptz,items jsonb,details jsonb default '{}',cart text default null,updates boolean default false,evidence text default null) returns text language plpgsql set search_path='' as $$
declare key uuid:=public.stable_id(w::text||':order:'||external); basket uuid:=case when length(cart) between 1 and 100 then public.stable_id(w::text||':cart:'||cart) end; dial text:=nullif(btrim(number),''); clean jsonb:=crm_fake.shop_items(items);
 target uuid; known boolean; subtotal numeric; send bigint; less bigint; place text:=btrim(coalesce(details->>'address','')); words text:=btrim(coalesce(details->>'note','')); money text:=coalesce(details->>'paid','unpaid');
begin
 perform pg_advisory_xact_lock(hashtextextended(w::text,914));
 perform 1 from crm_fake.numbers n where n.tenant_id=w order by n.phone for update;
 if exists(select from crm_fake.shop_seen s where s.tenant_id=w and s.id=key) then return 'exists'; end if;
 if not crm_fake.shop_details_ok(external,person,dial,at) or clean is null or clean='[]' or jsonb_typeof(details) is distinct from 'object' or coalesce(details->>'delivery','0') !~ '^[0-9]{1,10}$' or coalesce(details->>'discount','0') !~ '^[0-9]{1,12}$'
   or length(place)>500 or length(words)>1000 or place||words ~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F]' or money not in ('unpaid','paid','cod') then return 'refused'; end if;
 subtotal:=crm_fake.shop_total(clean); send:=coalesce(details->>'delivery','0')::bigint; less:=coalesce(details->>'discount','0')::bigint;
 if send>1000000000 or less>subtotal+send or subtotal+send-less>100000000000 then return 'refused'; end if;
 if basket is not null then
   perform crm_fake.end_cart_runs(w,basket,'bought');
   update crm_fake.carts c set state='ordered',ordered_at=clock_timestamp(),reminded=crm_fake.cart_reminded(w,c.id) where c.tenant_id=w and c.id=basket and c.state<>'ordered';
 end if;
 perform crm_fake.buy_carts(w,null,dial,at);
 known:=exists(select from public.leads l where l.tenant_id=w and l.phone=dial);
 target:=crm_fake.shop_person(w,key,person,dial,at,updates,evidence);
 insert into crm_fake.shop_seen(tenant_id,id) values(w,key);
 if basket is not null then
   -- The order may come before its cart: the cart will then be too late to remind anybody.
   insert into crm_fake.shop_seen(tenant_id,id) values(w,basket) on conflict do nothing;
 end if;
 -- Products before lines, always in the same order.
 perform 1 from public.products p where p.tenant_id=w and lower(p.code) in (select lower(i->>'code') from jsonb_array_elements(clean) i) order by p.id for share;
 insert into public.orders(tenant_id,id,number,lead_id,paid,delivery,discount,subtotal,total,address,note,external,cart_id) values(w,key,crm_fake.next_order(w),target,money,send,less,subtotal,subtotal+send-less,place,words,external,basket);
 -- The shop's own words and prices stay. A known code links the line to the product, for the stock.
 insert into public.order_lines(tenant_id,order_id,place,product_id,name,code,price,quantity)
 select w,key,n,(select p.id from public.products p where p.tenant_id=w and lower(p.code)=lower(i->>'code')),i->>'name',i->>'code',(i->>'price')::bigint,(i->>'quantity')::integer from jsonb_array_elements(clean) with ordinality x(i,n);
 perform crm_fake.order_changed(w,key,'made',null);
 return case when known then 'matched' else 'created' end;
end $$;
-- Once per cart: it waited long enough and nobody bought. Older than seven days is too late to be polite.
create or replace function crm_fake.cart_events() returns integer language plpgsql set search_path='' as $$
declare place record; c record; n integer:=0;
begin
 for place in select x.tenant_id as id,coalesce(max(s.cart_minutes),60) as minutes from crm_fake.carts x join public.tenants t on t.id=x.tenant_id left join crm_fake.shop_settings s on s.tenant_id=x.tenant_id
   where x.state='open' and x.left_at is null and t.closed_at is null and x.touched_at>clock_timestamp()-interval '7 days' and x.touched_at<=clock_timestamp()-make_interval(mins=>coalesce(s.cart_minutes,60)) group by x.tenant_id order by x.tenant_id loop
   exit when n>=200;
   -- Numbers first, as an arriving cart or order does, so neither waits for the other.
   perform 1 from crm_fake.numbers x where x.tenant_id=place.id order by x.phone for update;
   for c in select x.id,x.lead_id from crm_fake.carts x where x.tenant_id=place.id and x.state='open' and x.left_at is null and x.touched_at>clock_timestamp()-interval '7 days' and x.touched_at<=clock_timestamp()-make_interval(mins=>place.minutes)
     order by x.id limit 200-n for update skip locked loop
     update crm_fake.carts x set left_at=clock_timestamp() where x.tenant_id=place.id and x.id=c.id;
     if public.consent_state(place.id,c.lead_id)<>'stopped' then perform crm_fake.raise_event(place.id,c.id,'cart',c.lead_id,null); end if;
     n:=n+1;
   end loop;
 end loop;
 return n;
end $$;

-- Made-up arrivals to try it with. The cart is already old enough to count as left.
create function crm_fake.practice_items(w uuid,n integer) returns jsonb language sql stable set search_path='' as $$
 select coalesce((select jsonb_agg(jsonb_build_object('name',p.name,'code',p.code,'quantity',1,'price',coalesce(p.sale,p.price))) from (select * from public.products x where x.tenant_id=w and x.shown and x.stock is distinct from 0 order by md5(x.id::text||n) limit 2) p),
  '[{"name":"Sample item","quantity":1,"price":49900}]')
$$;
create function crm_fake.require_practice(w uuid,request uuid) returns integer language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(w);
 if request is null or (select count(*) from crm_fake.shop_seen s where s.tenant_id=w and s.at>clock_timestamp()-interval '1 day')>=100 then raise invalid_parameter_value; end if;
 return (hashtextextended(request::text,64)&65535)::integer;
end $$;
create function public.practice_cart(workspace uuid,request uuid) returns text language plpgsql security definer set search_path='' as $$
declare n integer:=crm_fake.require_practice(workspace,request);
begin
 if exists(select from crm_fake.shop_seen s where s.tenant_id=workspace and s.id=public.stable_id(workspace::text||':cart:practice-'||request)) then return 'exists'; end if;
 return crm_fake.receive_cart(workspace,'practice-'||request,(array['Anika','Rohan','Farah','Dev','Leela'])[n%5+1]||' Practice','+91901'||lpad(n::text,7,'0'),
  clock_timestamp()-make_interval(mins=>coalesce((select s.cart_minutes from crm_fake.shop_settings s where s.tenant_id=workspace),60)+1),crm_fake.practice_items(workspace,n),'https://example.com/cart/'||n,true,'Practice: agreed to updates in the shop');
end $$;
-- Buys the latest practice cart if one is waiting, so the end of its reminder can be seen.
create function public.practice_order(workspace uuid,request uuid) returns text language plpgsql security definer set search_path='' as $$
declare n integer:=crm_fake.require_practice(workspace,request); c crm_fake.carts; l public.leads;
begin
 if not exists(select from crm_fake.shop_seen s where s.tenant_id=workspace and s.id=public.stable_id(workspace::text||':order:practice-'||request)) then
   select * into c from crm_fake.carts x where x.tenant_id=workspace and x.state='open' and x.external like 'practice-%' order by x.created_at desc,x.id limit 1;
   select * into l from public.leads x where x.tenant_id=workspace and x.id=c.lead_id;
 end if;
 return crm_fake.receive_order(workspace,'practice-'||request,coalesce(l.name,(array['Kabir','Meera','Zoya','Arjun','Tara'])[n%5+1]||' Practice'),coalesce(l.phone,'+91902'||lpad(n::text,7,'0')),clock_timestamp(),
  coalesce(c.items,crm_fake.practice_items(workspace,n)),jsonb_build_object('delivery',4900,'address','12 Example Road, Pune 411001','paid',case n%2 when 0 then 'paid' else 'cod' end),c.external,true,'Practice: agreed to updates in the shop');
end $$;

-- Privacy and clean-up
create or replace function crm_fake.orders_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce((select jsonb_agg(jsonb_build_object('number',o.number,'state',o.state,'paid',o.paid,'items',crm_fake.line_text(w,o.id),'delivery',crm_fake.rupees(o.delivery),'discount',crm_fake.rupees(o.discount),'total',crm_fake.rupees(o.total),
   'address',o.address,'note',o.note,'courier',o.courier,'tracking',o.tracking,'created_at',o.created_at) order by o.number) from public.orders o where o.tenant_id=w and o.lead_id=lead),'[]')
 ||coalesce((select jsonb_agg(jsonb_build_object('cart',crm_fake.cart_text(c.items),'state',c.state,'total',crm_fake.rupees(c.total),'link',c.link,'created_at',c.touched_at) order by c.touched_at,c.id) from crm_fake.carts c where c.tenant_id=w and c.lead_id=lead),'[]')
$$;
-- Merging moves them to the lead that stays. Erasing removes them; shop_seen stops the shop from bringing them back.
create function crm_fake.release_orders() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if keep is not null then
   update public.orders set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
   update crm_fake.carts set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else
   delete from public.orders where tenant_id=old.tenant_id and lead_id=old.id;
   delete from crm_fake.carts where tenant_id=old.tenant_id and lead_id=old.id;
   -- The words of their messages are already gone. What was shown with them goes too.
   delete from crm_fake.sent_products s using crm_fake.outbound_intents o where s.tenant_id=old.tenant_id and o.tenant_id=s.tenant_id and o.id=s.id and o.body='[erased]';
 end if;
 return old;
end $$;
create trigger release_orders before delete on public.leads for each row execute function crm_fake.release_orders();
create or replace function crm_fake.tidy_shop() returns integer language plpgsql set search_path='' as $$
declare n integer; more integer;
begin
 delete from crm_fake.sent_products s using crm_fake.outbound_intents o where o.tenant_id=s.tenant_id and o.id=s.id and o.body in ('[removed]','[erased]');
 get diagnostics n=row_count;
 delete from crm_fake.carts c where (c.tenant_id,c.id) in (select x.tenant_id,x.id from crm_fake.carts x where x.touched_at<clock_timestamp()-interval '90 days' order by x.tenant_id,x.id for update skip locked);
 get diagnostics more=row_count; n:=n+more;
 delete from crm_fake.product_photos f where not exists(select from public.products p where p.tenant_id=f.tenant_id and p.photo=f.id) and not exists(select from crm_fake.sent_products s where s.tenant_id=f.tenant_id and s.photo=f.id);
 get diagnostics more=row_count;
 return n+more;
end $$;

do $$ declare f text; begin
 foreach f in array array['list_products(uuid,text,text,integer)','product_photo(uuid,uuid)','save_product(uuid,uuid,integer,text,text,text,bigint,bigint,integer,text,boolean,text,boolean)','remove_product(uuid,uuid,integer)','import_products(uuid,uuid,jsonb,boolean)',
  'send_product(uuid,uuid,uuid,uuid,text)','sent_product_photo(uuid,uuid,uuid)','price_order(uuid,uuid,jsonb,bigint,bigint)','save_order(uuid,uuid,uuid,integer,jsonb,bigint,bigint,text,text,bigint)','move_order(uuid,uuid,integer,text,boolean)','mark_order_paid(uuid,uuid,integer,text)',
  'save_delivery(uuid,uuid,integer,text,text,text,text)','get_order(uuid,uuid)','chat_buyer(uuid,uuid)','list_orders(uuid,text,text,integer)','lead_orders(uuid,uuid)','list_carts(uuid,integer)','shop_summary(uuid,integer)','shop_settings(uuid)','save_shop_settings(uuid,integer)','export_orders(uuid,uuid)','practice_cart(uuid,uuid)','practice_order(uuid,uuid)'] loop
   execute format('revoke all on function public.%s from public,anon',f); execute format('grant execute on function public.%s to authenticated',f);
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
