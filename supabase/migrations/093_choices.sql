-- Sizes and colours (ADR 014, D2C). Each one is a product of its own under the main product, so orders, stock, putting back and outside shops work as before.
-- The main product is what customers see. With sizes or colours it has no stock itself, and an order names one of them.
alter table public.products add column parent_id uuid,add column size text check(length(size) between 1 and 20),add column colour text check(length(colour) between 1 and 20),add column place integer not null default 0,
 add foreign key(tenant_id,parent_id) references public.products(tenant_id,id) on delete cascade,add check(parent_id<>id),add check((parent_id is null)=(size is null and colour is null));
create unique index products_choice on public.products(tenant_id,parent_id,lower(coalesce(size,'')),lower(coalesce(colour,''))) where parent_id is not null;
-- The name, picture, link and whether it is shown always come from the main product.
create function crm_fake.product_family() returns trigger language plpgsql set search_path='' as $$
declare p public.products; tail text;
begin
 if new.parent_id is null then
   if tg_op='UPDATE' and new.stock is not null and exists(select from public.products c where c.tenant_id=new.tenant_id and c.parent_id=new.id) then new.stock:=null; end if;
   return new;
 end if;
 select * into p from public.products x where x.tenant_id=new.tenant_id and x.id=new.parent_id;
 tail:=' ('||concat_ws(', ',new.size,new.colour)||')';
 new.name:=left(p.name,100-length(tail))||tail; new.description:=''; new.link:=p.link; new.shown:=p.shown; new.photo:=p.photo;
 return new;
end $$;
create trigger product_family before insert or update on public.products for each row execute function crm_fake.product_family();
-- A price that was the same as the main one follows it. One with a price of its own keeps it.
create function crm_fake.product_follows() returns trigger language plpgsql set search_path='' as $$
begin
 perform 1 from public.products c where c.tenant_id=new.tenant_id and c.parent_id=new.id order by c.id for update;
 if not found then return null; end if;
 update public.products c set price=case when (c.price,c.sale) is not distinct from (old.price,old.sale) then new.price else c.price end,sale=case when (c.price,c.sale) is not distinct from (old.price,old.sale) then new.sale else c.sale end,
  version=c.version+1,updated_at=clock_timestamp() where c.tenant_id=new.tenant_id and c.parent_id=new.id;
 return null;
end $$;
create trigger product_follows after update of name,price,sale,link,shown,photo on public.products for each row
 when (new.parent_id is null and (new.name,new.price,new.sale,new.link,new.shown,new.photo) is distinct from (old.name,old.price,old.sale,old.link,old.shown,old.photo)) execute function crm_fake.product_follows();
-- What can be bought now, in words: "Sizes: S, M", "Colours: Red, Blue", or a line for each colour. Null without sizes and colours.
create function crm_fake.choice_text(w uuid,product uuid) returns text language sql stable set search_path='' as $$
 with c as (select x.size,x.colour,x.place from public.products x where x.tenant_id=w and x.parent_id=product and x.stock is distinct from 0)
 select case when not exists(select from public.products x where x.tenant_id=w and x.parent_id=product) then null when not exists(select from c) then 'Out of stock right now'
  when not exists(select from c where colour is not null) then (select 'Sizes: '||string_agg(size,', ' order by place) from c) when not exists(select from c where size is not null) then (select 'Colours: '||string_agg(colour,', ' order by place) from c)
  else (select string_agg(line,E'\n' order by first) from (select colour||': '||string_agg(size,', ' order by place) as line,min(place) as first from c group by colour) l) end
$$;
drop function public.list_products(uuid,text,text,integer);
create function crm_fake.product_rows(w uuid) returns table(id uuid,version integer,name text,code text,description text,price bigint,sale bigint,stock integer,link text,shown boolean,photo uuid,parent_id uuid,size text,colour text,place integer,choices integer,fewest integer,codes text)
language sql stable set search_path='' as $$
 select p.id,p.version,p.name,p.code,p.description,p.price,p.sale,case when k.n>0 then k.total else p.stock end,p.link,p.shown,p.photo,p.parent_id,p.size,p.colour,p.place,k.n,case when k.n>0 then k.fewest else p.stock end,coalesce(k.codes,'')
 from public.products p cross join lateral (select count(*)::integer as n,case when bool_and(c.stock is not null) then sum(c.stock)::integer end as total,min(c.stock) as fewest,string_agg(lower(c.code),' ') as codes from public.products c where c.tenant_id=p.tenant_id and c.parent_id=p.id) k where p.tenant_id=w
$$;
-- Sizes and colours are not in this list: a main product says how many it has, and counts as low or out when one of them is.
create function public.list_products(workspace uuid,search text,kind text,skip integer) returns table(id uuid,version integer,name text,code text,description text,price bigint,sale bigint,stock integer,link text,shown boolean,photo uuid,choices integer)
language plpgsql stable security definer set search_path='' as $$
declare wanted text:=lower(btrim(coalesce(search,'')));
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if length(wanted)>60 or skip is null or skip not between 0 and 10000 or coalesce(kind,'') not in ('','shown','in_stock','low','out','hidden') then raise invalid_parameter_value; end if;
 return query select p.id,p.version,p.name,p.code,p.description,p.price,p.sale,p.stock,p.link,p.shown,p.photo,p.choices from crm_fake.product_rows(workspace) p
 where p.parent_id is null and (wanted='' or strpos(lower(p.name),wanted)>0 or strpos(lower(coalesce(p.code,'')),wanted)>0 or strpos(p.codes,wanted)>0)
 and case coalesce(kind,'') when 'shown' then p.shown when 'in_stock' then p.stock is null or p.stock>0
  when 'low' then p.fewest between 1 and 5 or p.choices>0 and exists(select from public.products c where c.tenant_id=workspace and c.parent_id=p.id and c.stock between 1 and 5) when 'out' then p.fewest=0 when 'hidden' then not p.shown else true end
 order by lower(p.name),p.id offset skip limit 21;
end $$;
create function public.list_choices(workspace uuid,product uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'version',p.version,'name',p.name,'code',p.code,'description',p.description,'price',p.price,'sale',p.sale,'stock',p.stock,'link',p.link,'shown',p.shown,'photo',p.photo,'size',p.size,'colour',p.colour) order by p.place,p.id),'[]')
  from public.products p where p.tenant_id=workspace and p.parent_id=product);
end $$;
-- The whole list at once. One that is known has id and version: an order may have changed its stock since. price: empty for the price of the main product.
create function public.save_choices(workspace uuid,product uuid,expected integer,choices jsonb) returns void language plpgsql security definer set search_path='' as $$
declare p public.products; c jsonb; old public.products; n integer:=0; big text; tint text; sku text; cost bigint; have integer;
begin
 perform public.require_lead_manager(workspace);
 if product is null or choices is null or jsonb_typeof(choices)<>'array' or jsonb_array_length(choices)>60 or length(choices::text)>30000 then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7064,hashtext(workspace::text));
 select * into p from public.products x where x.tenant_id=workspace and x.id=product for update;
 if p.id is null or expected is null or p.version<>expected then raise exception 'refresh_required'; end if;
 if p.parent_id is not null then raise invalid_parameter_value; end if;
 perform 1 from public.products x where x.tenant_id=workspace and x.parent_id=product order by x.id for update;
 for c in select value from jsonb_array_elements(choices) loop
   if jsonb_typeof(c)<>'object' or coalesce(jsonb_typeof(c->'stock'),'null') not in ('number','null') or coalesce(jsonb_typeof(c->'price'),'null') not in ('number','null') or coalesce(c->>'stock','0') !~ '^[0-9]{1,7}$' or coalesce(c->>'price','0') !~ '^[0-9]{1,10}$'
     or c?'id' and not coalesce(c->>'id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' and c->>'version' ~ '^[0-9]{1,9}$',false) then raise invalid_parameter_value; end if;
 end loop;
 if exists(select from jsonb_array_elements(choices) v where v?'id' group by v->>'id' having count(*)>1) then raise invalid_parameter_value; end if;
 if exists(select from jsonb_array_elements(choices) v left join public.products x on x.tenant_id=workspace and x.parent_id=product and x.id=(v->>'id')::uuid where v?'id' and x.version is distinct from (v->>'version')::integer) then raise exception 'refresh_required'; end if;
 delete from public.products x where x.tenant_id=workspace and x.parent_id=product and x.id not in (select (v->>'id')::uuid from jsonb_array_elements(choices) v where v?'id');
 for c in select value from jsonb_array_elements(choices) loop
   n:=n+1; sku:=nullif(btrim(c->>'code'),''); have:=(c->>'stock')::integer; cost:=(c->>'price')::bigint;
   if length(sku)>40 or sku ~ '[[:cntrl:]]' or have>1000000 or cost>1000000000 then raise invalid_parameter_value; end if;
   if c?'id' then
     update public.products x set place=n,code=sku,stock=have,price=coalesce(cost,p.price),sale=case when cost is null then p.sale end,version=x.version+1,updated_at=clock_timestamp() where x.tenant_id=workspace and x.id=(c->>'id')::uuid;
   else
     big:=nullif(btrim(c->>'size'),''); tint:=nullif(btrim(c->>'colour'),'');
     if big is null and tint is null or length(big)>20 or length(tint)>20 or concat(big,tint) ~ '[[:cntrl:],]' then raise invalid_parameter_value; end if;
     -- The same one twice.
     if exists(select from public.products x where x.tenant_id=workspace and x.parent_id=product and lower(coalesce(x.size,''))=lower(coalesce(big,'')) and lower(coalesce(x.colour,''))=lower(coalesce(tint,''))) then raise invalid_parameter_value; end if;
     insert into public.products(tenant_id,id,name,code,price,sale,stock,created_by,parent_id,size,colour,place) values(workspace,gen_random_uuid(),p.name,sku,coalesce(cost,p.price),case when cost is null then p.sale end,have,auth.uid(),product,big,tint,n);
   end if;
 end loop;
 -- All have a size or none has, and the same for colours: otherwise a customer cannot choose.
 if (select count(distinct x.size is null)>1 or count(distinct x.colour is null)>1 from public.products x where x.tenant_id=workspace and x.parent_id=product) then raise invalid_parameter_value; end if;
 if (select count(*) from public.products x where x.tenant_id=workspace)>5000 then raise exception 'too_many' using errcode='54000'; end if;
 update public.products x set stock=case when n=0 then x.stock end,version=x.version+1,updated_at=clock_timestamp() where x.tenant_id=workspace and x.id=product;
end $$;
do $$ declare f text; begin
 foreach f in array array['list_products(uuid,text,text,integer)','list_choices(uuid,uuid)','save_choices(uuid,uuid,integer,jsonb)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
-- As in 064, 073 and 087, for products with sizes and colours.
create or replace function public.save_product(workspace uuid,product uuid,expected integer,product_name text,code text,about text,price bigint,sale bigint,stock integer,link text,shown boolean,photo text,clear_photo boolean)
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
 if old.parent_id is not null then raise invalid_parameter_value; end if;
 if expected is not null and (old.id is null or old.version<>expected) then raise exception 'refresh_required'; end if;
 if expected is null and (select count(*) from public.products p where p.tenant_id=workspace and p.parent_id is null)>=1000 then raise exception 'too_many' using errcode='54000'; end if;
 picture:=case when photo is not null then crm_fake.keep_photo(workspace,photo) when not clear_photo then old.photo end;
 if expected is null then
   insert into public.products(tenant_id,id,name,code,description,price,sale,stock,link,shown,photo,created_by) values(workspace,product,title,sku,words,price,sale,stock,site,shown,picture,auth.uid());
 else
   update public.products p set name=title,code=sku,description=words,price=save_product.price,sale=save_product.sale,stock=save_product.stock,link=site,shown=save_product.shown,photo=picture,version=p.version+1,updated_at=clock_timestamp()
   where p.tenant_id=workspace and p.id=product;
   if old.photo is distinct from picture then perform crm_fake.drop_photo(workspace,old.photo); end if;
 end if;
end $$;
create or replace function public.remove_product(workspace uuid,product uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare old public.products;
begin
 perform public.require_lead_manager(workspace);
 select * into old from public.products p where p.tenant_id=workspace and p.id=product for update;
 if not found or expected is null or old.version<>expected then raise exception 'refresh_required'; end if;
 perform 1 from public.products p where p.tenant_id=workspace and p.parent_id=product order by p.id for update;
 -- Orders keep their own copy of the name and price.
 delete from public.products p where p.tenant_id=workspace and p.id=product;
 perform crm_fake.drop_photo(workspace,old.photo);
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'product removed');
end $$;
create or replace function public.import_products(workspace uuid,request uuid,items jsonb,apply boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; verdict text; results jsonb:='[]'; seen text[]:='{}'; sku text; n public.products; had boolean; locked uuid[]; room integer; added integer:=0; updated integer:=0; prior public.import_batches; outcome jsonb;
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
   with named as (select p.id from public.products p where p.tenant_id=workspace and lower(p.code) in (select lower(btrim(v->>'code')) from jsonb_array_elements(items) v where jsonb_typeof(v)='object'))
   select array_agg(p.id) into locked from public.products p where p.tenant_id=workspace and (p.id in (select id from named) or p.parent_id in (select id from named));
   perform 1 from public.products p where p.tenant_id=workspace and p.id=any(locked) order by p.id for update;
 end if;
 select 1000-count(*) into room from public.products p where p.tenant_id=workspace and p.parent_id is null;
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
create or replace function public.send_product(workspace uuid,thread uuid,request uuid,product uuid,words text) returns text language plpgsql security definer set search_path='' as $$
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
 result:=public.demo_reply(workspace,thread,request,case when extra<>'' then extra||E'\n\n' else '' end||p.name||E'\n'||crm_fake.rupees(coalesce(p.sale,p.price))||case when p.sale is not null then ' (was '||crm_fake.rupees(p.price)||')' else '' end||coalesce(E'\n'||crm_fake.choice_text(workspace,product),'')||coalesce(E'\n'||p.link,''));
 if result='queued' then
   select x.version into held from public.products x where x.tenant_id=workspace and x.id=product for share;
   if held is distinct from p.version then raise exception 'refresh_required'; end if;
   insert into crm_fake.sent_products(tenant_id,id,thread_id,product_id,name,price,words,photo) values(workspace,request,thread,product,p.name,coalesce(p.sale,p.price),extra,p.photo);
 end if;
 return result;
end $$;
create or replace function crm_fake.order_items(w uuid,purchase uuid,items jsonb) returns table(place integer,product_id uuid,name text,code text,price bigint,quantity integer) language plpgsql stable set search_path='' as $$
declare i jsonb; n integer:=0;
begin
 if items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 50 or length(items::text)>10000 then raise invalid_parameter_value; end if;
 for i in select value from jsonb_array_elements(items) loop
   n:=n+1;
   if jsonb_typeof(i)<>'object' or not coalesce(jsonb_typeof(i->'quantity')='number' and i->>'quantity' ~ '^[1-9][0-9]{0,2}$',false) then raise invalid_parameter_value; end if;
   if i?'line' then return query select n,l.product_id,l.name,l.code,l.price,(i->>'quantity')::integer from public.order_lines l where l.tenant_id=w and l.order_id=purchase and l.id::text=i->>'line';
   else return query select n,p.id,p.name,p.code,coalesce(p.sale,p.price),(i->>'quantity')::integer from public.products p where p.tenant_id=w and p.id::text=i->>'product' and p.shown and not exists(select from public.products c where c.tenant_id=p.tenant_id and c.parent_id=p.id); end if;
   -- Removed or hidden since the person looked.
   if not found then raise exception 'refresh_required'; end if;
 end loop;
end $$;
create or replace function crm_fake.practice_items(w uuid,n integer) returns jsonb language sql stable set search_path='' as $$
 select coalesce((select jsonb_agg(jsonb_build_object('name',p.name,'code',p.code,'quantity',1,'price',coalesce(p.sale,p.price))) from (select * from public.products x where x.tenant_id=w and x.shown and x.stock is distinct from 0 and not exists(select from public.products c where c.tenant_id=x.tenant_id and c.parent_id=x.id) order by md5(x.id::text||n) limit 2) p),
  '[{"name":"Sample item","quantity":1,"price":49900}]')
$$;
create or replace function crm_fake.product_knowledge(w uuid) returns table(id uuid,title text,body text) language sql stable set search_path='' as $$
 select p.id,p.name,p.name||': '||crm_fake.rupees(coalesce(p.sale,p.price))||case when p.sale is not null then ' (was '||crm_fake.rupees(p.price)||')' else '' end
  ||'. '||case when p.stock=0 then 'Out of stock right now.' else 'Available.' end||coalesce(' '||replace(crm_fake.choice_text(w,p.id),E'\n','. ')||'.','')||case when btrim(p.description)<>'' then ' '||btrim(p.description) else '' end
 from public.products p where p.tenant_id=w and p.shown and p.parent_id is null and crm_fake.section_on(w,'products')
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
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
