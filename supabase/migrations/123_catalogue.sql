-- Collections, a product that is sold out for today only, and people who asked for something that is out of stock.
create table crm_fake.collections(
 tenant_id uuid not null references public.tenants(id), id uuid not null, name text not null check(length(name) between 1 and 40 and name=btrim(name) and name !~ '[[:cntrl:]]'), version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create unique index collections_named on crm_fake.collections(tenant_id,lower(name));
create table crm_fake.collection_items(
 tenant_id uuid not null, collection_id uuid not null, product_id uuid not null, primary key(tenant_id,collection_id,product_id), foreign key(tenant_id,collection_id) references crm_fake.collections(tenant_id,id) on delete cascade, foreign key(tenant_id,product_id) references public.products(tenant_id,id) on delete cascade);
create index collection_items_product on crm_fake.collection_items(tenant_id,product_id);
-- Only counts on its day, so tomorrow it is back by itself.
create table crm_fake.sold_out(tenant_id uuid not null, product_id uuid not null, day date not null, created_by uuid not null, primary key(tenant_id,product_id), foreign key(tenant_id,product_id) references public.products(tenant_id,id) on delete cascade);
create table crm_fake.stock_asks(
 tenant_id uuid not null, lead_id uuid not null, product_id uuid not null, asked_at timestamptz not null default clock_timestamp(), told_at timestamptz, created_by uuid not null, primary key(tenant_id,lead_id,product_id),
 foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,product_id) references public.products(tenant_id,id) on delete cascade);
create index stock_asks_product on crm_fake.stock_asks(tenant_id,product_id) where told_at is null;
do $$ declare t text; begin
 foreach t in array array['collections','collection_items','sold_out','stock_asks'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
  execute format('create trigger section_open before insert on crm_fake.%I for each row execute function crm_fake.refuse_hidden(''products'')',t);
 end loop;
end $$;
create function crm_fake.release_asks() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.stock_asks s set lead_id=keep where s.tenant_id=old.tenant_id and s.lead_id=old.id and not exists(select from crm_fake.stock_asks k where k.tenant_id=s.tenant_id and k.product_id=s.product_id and k.lead_id=keep); end if;
 delete from crm_fake.stock_asks s where s.tenant_id=old.tenant_id and s.lead_id=old.id; return old;
end $$;
create trigger release_asks before delete on public.leads for each row execute function crm_fake.release_asks();
create function crm_fake.sold_today(w uuid,product uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from crm_fake.sold_out s join public.products p on p.tenant_id=w and p.id=product where s.tenant_id=w and s.product_id=coalesce(p.parent_id,p.id) and s.day=crm_fake.today(w)) $$;
-- Can a customer have it now? One size in stock is enough for a product with sizes.
create function crm_fake.on_shelf(w uuid,product uuid) returns boolean language sql stable set search_path='' as $$
 select coalesce((select p.shown and crm_fake.section_on(w,'products') and not crm_fake.sold_today(w,p.id) and case when exists(select from public.products c where c.tenant_id=w and c.parent_id=p.id) then exists(select from public.products c where c.tenant_id=w and c.parent_id=p.id and c.stock is distinct from 0) else p.stock is distinct from 0 end
  from public.products p where p.tenant_id=w and p.id=product),false) $$;
create function public.shelf(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return jsonb_build_object('sold_out',(select coalesce(jsonb_agg(s.product_id),'[]') from crm_fake.sold_out s where s.tenant_id=workspace and s.day=crm_fake.today(workspace)),
  'collections',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'version',c.version,'name',c.name,'products',(select coalesce(jsonb_agg(i.product_id),'[]') from crm_fake.collection_items i where i.tenant_id=workspace and i.collection_id=c.id)) order by lower(c.name)),'[]') from crm_fake.collections c where c.tenant_id=workspace),
  'asks',(select coalesce(jsonb_agg(to_jsonb(z) order by z.ready desc,z.told_at nulls first,z.asked_at,z.lead),'[]') from (select l.id as lead,l.name,p.id as product,p.name as product_name,crm_fake.on_shelf(workspace,p.id) as ready,a.told_at,a.asked_at
   from crm_fake.stock_asks a join public.products p on p.tenant_id=workspace and p.id=a.product_id join public.leads l on l.tenant_id=workspace and l.id=a.lead_id and public.visible_lead(workspace,l.assigned) where a.tenant_id=workspace order by 5 desc,6 nulls first,7,1 limit 100) z));
end $$;
create function public.save_collection(workspace uuid,collection uuid,expected integer,called text,picks uuid[]) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.collections; n text:=btrim(coalesce(called,'')); mine uuid[];
begin
 perform public.require_lead_manager(workspace);
 select coalesce(array_agg(distinct x),'{}') into mine from unnest(picks) x where x is not null;
 if collection is null or n='' or not crm_fake.plain(n,40) or cardinality(mine)>500 then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7064,hashtext(workspace::text));
 select * into old from crm_fake.collections c where c.tenant_id=workspace and c.id=collection for update;
 if expected is null then
  -- The same new collection sent again after a lost answer.
  if old.id is not null then if old.version=0 and old.name=n and old.created_by=auth.uid() then return; end if; raise invalid_parameter_value; end if;
  if (select count(*) from crm_fake.collections c where c.tenant_id=workspace)>=30 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.collections(tenant_id,id,name,created_by) values(workspace,collection,n,auth.uid());
 else
  if old.id is null or old.version<>expected then raise exception 'refresh_required'; end if;
  update crm_fake.collections c set name=n,version=c.version+1 where c.tenant_id=workspace and c.id=collection;
  delete from crm_fake.collection_items i where i.tenant_id=workspace and i.collection_id=collection and i.product_id<>all(mine);
 end if;
 insert into crm_fake.collection_items(tenant_id,collection_id,product_id) select workspace,collection,p.id from public.products p where p.tenant_id=workspace and p.id=any(mine) and p.parent_id is null order by p.id on conflict do nothing;
end $$;
create function public.remove_collection(workspace uuid,collection uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 delete from crm_fake.collections c where c.tenant_id=workspace and c.id=collection and c.version=expected;
 if not found then raise exception 'refresh_required'; end if;
end $$;
-- Anybody who takes orders can say that something is finished for today.
create function public.set_sold_out(workspace uuid,product uuid,finished boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if finished is null then raise invalid_parameter_value; end if;
 perform 1 from public.products p where p.tenant_id=workspace and p.id=product and p.parent_id is null for share;
 if not found then raise exception 'refresh_required'; end if;
 if finished then insert into crm_fake.sold_out(tenant_id,product_id,day,created_by) values(workspace,product,crm_fake.today(workspace),auth.uid()) on conflict(tenant_id,product_id) do update set day=excluded.day,created_by=excluded.created_by;
 else delete from crm_fake.sold_out s where s.tenant_id=workspace and s.product_id=product; end if;
end $$;
create function public.ask_stock(workspace uuid,lead uuid,product uuid,waits boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_editor(workspace,lead);
 if waits is null then raise invalid_parameter_value; end if;
 if not waits then delete from crm_fake.stock_asks a where a.tenant_id=workspace and a.lead_id=lead and a.product_id=product; return; end if;
 perform 1 from public.products p where p.tenant_id=workspace and p.id=product and p.shown for share;
 if not found or crm_fake.on_shelf(workspace,product) then raise exception 'refresh_required'; end if;
 insert into crm_fake.stock_asks(tenant_id,lead_id,product_id,created_by) values(workspace,lead,product,auth.uid())
 on conflict(tenant_id,lead_id,product_id) do update set asked_at=clock_timestamp(),told_at=null,created_by=excluded.created_by where stock_asks.told_at is not null;
end $$;
create function public.tell_stock(workspace uuid,request uuid,lead uuid,product uuid) returns text language plpgsql security definer set search_path='' as $$
declare p public.products; chat uuid; done text;
begin
 perform public.require_lead_editor(workspace,lead);
 if request is null then raise invalid_parameter_value; end if;
 done:=crm_fake.again(workspace,request,'Good news! '); if done is not null then return done; end if;
 perform 1 from crm_fake.stock_asks a where a.tenant_id=workspace and a.lead_id=lead and a.product_id=product for update;
 if not found or not crm_fake.on_shelf(workspace,product) then raise exception 'refresh_required'; end if;
 select * into p from public.products x where x.tenant_id=workspace and x.id=product;
 chat:=crm_fake.chat_of(workspace,lead); if chat is null then return 'no_chat'; end if;
 done:=public.demo_reply(workspace,chat,request,concat_ws(E'\n','Good news! '||p.name||' is back.',crm_fake.rupees(coalesce(p.sale,p.price)),p.link,'Reply here if you want it.'));
 if done='queued' then update crm_fake.stock_asks a set told_at=clock_timestamp() where a.tenant_id=workspace and a.lead_id=lead and a.product_id=product; end if;
 return done;
end $$;
create function public.send_collection(workspace uuid,thread uuid,request uuid,collection uuid) returns text language plpgsql security definer set search_path='' as $$
declare done text; c crm_fake.collections; list text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null then raise invalid_parameter_value; end if;
 done:=crm_fake.again(workspace,request,'From our collection '); if done is not null then return done; end if;
 select * into c from crm_fake.collections x where x.tenant_id=workspace and x.id=collection;
 select string_agg('• '||left(p.name,60)||': '||crm_fake.rupees(coalesce(p.sale,p.price)),E'\n' order by lower(p.name),p.id) into list
  from (select q.* from crm_fake.collection_items i join public.products q on q.tenant_id=workspace and q.id=i.product_id where i.tenant_id=workspace and i.collection_id=c.id and crm_fake.on_shelf(workspace,q.id) order by lower(q.name),q.id limit 40) p;
 if list is null then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,'From our collection '||c.name||E':\n\n'||list||E'\n\nReply with the one you like and we will send its photo.');
end $$;
create function crm_fake.asks_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('product',p.name,'asked_at',a.asked_at,'told_at',a.told_at) order by a.asked_at,p.id),'[]') from crm_fake.stock_asks a join public.products p on p.tenant_id=w and p.id=a.product_id where a.tenant_id=w and a.lead_id=lead $$;
-- The words for one who asked. The body of the event is stock:day:product.
create function crm_fake.stock_part(w uuid,event uuid,part text) returns text language sql stable set search_path='' as $$
 select case part when 'what' then p.name when 'total' then crm_fake.rupees(coalesce(p.sale,p.price)) when 'link' then p.link end
 from crm_fake.automation_events e join public.products p on p.tenant_id=e.tenant_id and p.id::text=split_part(e.body,':',3) where e.tenant_id=w and e.id=event and e.kind='later' and e.body like 'stock:%' $$;
-- Functions of 093, 112, 114, 121 and 122 with sold out for today, collections and the new start.
create or replace function public.list_products(workspace uuid,search text,kind text,skip integer) returns table(id uuid,version integer,name text,code text,description text,price bigint,sale bigint,stock integer,link text,shown boolean,photo uuid,choices integer,food text,pack text,minimum integer,tiers jsonb)
language plpgsql stable security definer set search_path='' as $$
declare wanted text:=lower(btrim(coalesce(search,'')));
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if length(wanted)>60 or skip is null or skip not between 0 and 10000 or coalesce(kind,'') not in ('','shown','in_stock','low','out','hidden') and kind !~ '^in:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then raise invalid_parameter_value; end if;
 return query select p.id,p.version,p.name,p.code,p.description,p.price,p.sale,p.stock,p.link,p.shown,p.photo,p.choices,t.food,t.pack,t.minimum,t.tiers from crm_fake.product_rows(workspace) p join public.products t on t.tenant_id=workspace and t.id=p.id
 where p.parent_id is null and (wanted='' or strpos(lower(p.name),wanted)>0 or strpos(lower(coalesce(p.code,'')),wanted)>0 or strpos(p.codes,wanted)>0)
 and case coalesce(kind,'') when 'shown' then p.shown when 'in_stock' then (p.stock is null or p.stock>0) and not crm_fake.sold_today(workspace,p.id)
  when 'low' then p.fewest between 1 and 5 or p.choices>0 and exists(select from public.products c where c.tenant_id=workspace and c.parent_id=p.id and c.stock between 1 and 5) when 'out' then p.fewest=0 or crm_fake.sold_today(workspace,p.id) when 'hidden' then not p.shown else coalesce(kind,'') not like 'in:%' or exists(select from crm_fake.collection_items i where i.tenant_id=workspace and i.product_id=p.id and i.collection_id=substr(kind,4)::uuid) end
 order by lower(p.name),p.id offset skip limit 21;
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
   else return query select n,p.id,p.name,p.code,crm_fake.trade_price(p,(i->>'quantity')::integer),(i->>'quantity')::integer from public.products p where p.tenant_id=w and p.id::text=i->>'product' and p.shown and not crm_fake.sold_today(w,p.id) and not exists(select from public.products c where c.tenant_id=p.tenant_id and c.parent_id=p.id); end if;
   -- Removed or hidden since the person looked.
   if not found then raise exception 'refresh_required'; end if;
 end loop;
end $$;
create or replace function public.send_menu(workspace uuid,thread uuid,request uuid) returns text language plpgsql security definer set search_path='' as $$
declare sent text; menu text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null then raise invalid_parameter_value; end if;
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when starts_with(sent,E'Our menu\n') then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if not crm_fake.section_on(workspace,'products') then raise exception 'refresh_required'; end if;
 select string_agg(z.part,'' order by z.rank) into menu from (select x.rank,E'\n'||case x.rank when 1 then E'Veg\n' when 2 then E'With egg\n' when 3 then E'Non-veg\n' else case when bool_or(x.marked) then E'Other\n' else '' end end||string_agg('• '||left(x.name,60)||': '||crm_fake.rupees(x.cost),E'\n' order by lower(x.name),x.id)||E'\n' as part
  from (select y.*,bool_or(y.food is not null) over() as marked from (select p.id,p.name,p.food,coalesce(p.sale,p.price) as cost,case p.food when 'veg' then 1 when 'egg' then 2 when 'nonveg' then 3 else 4 end as rank from public.products p where p.tenant_id=workspace and p.parent_id is null and crm_fake.on_shelf(workspace,p.id) order by 5,lower(p.name),p.id limit 60) y) x group by x.rank) z;
 if menu is null then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,E'Our menu\n'||menu||E'\nReply with the dish and how many you want.');
end $$;
create or replace function crm_fake.product_knowledge(w uuid) returns table(id uuid,title text,body text) language sql stable set search_path='' as $$
 select p.id,p.name,p.name||': '||crm_fake.rupees(coalesce(p.sale,p.price))||case when p.sale is not null then ' (was '||crm_fake.rupees(p.price)||')' else '' end
  ||'. '||case when crm_fake.sold_today(w,p.id) then 'Sold out for today.' when p.stock=0 then 'Out of stock right now.' else 'Available.' end||coalesce(' '||replace(crm_fake.choice_text(w,p.id),E'\n','. ')||'.','')||case when btrim(p.description)<>'' then ' '||btrim(p.description) else '' end
 from public.products p where p.tenant_id=w and p.shown and p.parent_id is null and crm_fake.section_on(w,'products')
$$;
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'stock_asks',crm_fake.asks_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'jobs',crm_fake.jobs_of(workspace,lead),'stays',crm_fake.stays_of(workspace,lead),'bookings',crm_fake.bookings_of(workspace,lead),'drives',crm_fake.drives_of(workspace,lead),'tables',crm_fake.tables_of(workspace,lead),'filings',crm_fake.filings_of(workspace,lead),'company',(select jsonb_build_object('name',d.name,'area',d.area,'part',p.part) from crm_fake.dealer_people p join crm_fake.dealers d on d.tenant_id=p.tenant_id and d.id=p.dealer_id where p.tenant_id=workspace and p.lead_id=lead),'sent_goods',(select coalesce(jsonb_agg(jsonb_build_object('order',o.number,'goods',crm_fake.part_text(p),'carrier',p.carrier,'reference',p.reference,'left_on',p.left_on,'undone',p.undone) order by o.number,p.n),'[]') from crm_fake.order_parts p join public.orders o on o.tenant_id=p.tenant_id and o.id=p.order_id where p.tenant_id=workspace and o.lead_id=lead),'payments',crm_fake.dues_of(workspace,lead),'rewards',crm_fake.rewards_of(workspace,lead),'gift_cards',crm_fake.gifts_of(workspace,lead),'classes',(select coalesce(jsonb_agg(jsonb_build_object('class',c.name,'day',s.day,'came',s.came) order by s.day,c.name),'[]') from crm_fake.class_seats s join crm_fake.classes c on c.tenant_id=s.tenant_id and c.id=s.class_id where s.tenant_id=workspace and s.lead_id=lead),'waiting_for',(select jsonb_build_object('service',i.name,'with',p.name,'first_day',x.first_day,'last_day',x.last_day,'note',x.note) from crm_fake.visit_waits x left join crm_fake.items i on i.tenant_id=workspace and i.id=x.service_id left join crm_fake.people p on p.tenant_id=workspace and p.id=x.person_id where x.tenant_id=workspace and x.lead_id=lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
create or replace function crm_fake.later_events(moment timestamptz default clock_timestamp()) returns integer language plpgsql set search_path='' as $$
declare f record; slot timestamptz:=date_trunc('hour',moment); here timestamp; today date; wait integer; n integer:=0; added integer;
begin
 for f in select w.tenant_id,w.id,w.created_by,w.last_slot,v.graph->'trigger' as t,x.time_zone as zone from public.workflows w
   join public.workflow_versions v on v.tenant_id=w.tenant_id and v.workflow_id=w.id and v.number=w.published join public.tenants x on x.id=w.tenant_id
   where w.enabled and x.closed_at is null and v.graph->'trigger'->>'type'='later' order by w.tenant_id,w.id for update of w skip locked loop
   here:=moment at time zone f.zone; today:=here::date; wait:=(f.t->>'wait')::integer;
   continue when extract(hour from here) not between 9 and 19 or slot<=coalesce(f.last_slot,'-infinity') or not crm_fake.take_line(f.tenant_id);
   update public.workflows set last_slot=slot where tenant_id=f.tenant_id and id=f.id;
   insert into crm_fake.automation_events(tenant_id,id,kind,lead_id,thread_id,body,workflow_id)
   select f.tenant_id,c.event,'later',c.lead_id,(select h.id from crm_fake.threads h where h.tenant_id=f.tenant_id and h.lead_id=c.lead_id order by h.last_inbound desc limit 1),c.body,f.id
   from (select l.id as lead_id,(f.t->>'status')||':'||d.day||coalesce(':'||d.ref,'') as body,public.stable_id(f.id::text||':'||(f.t->>'status')||':'||l.id||':'||d.day||coalesce(':'||d.ref,'')) as event from (
      select distinct x.lead_id,x.day,null::uuid as ref from crm_fake.finished x where f.t->>'status'='after' and x.tenant_id=f.tenant_id and x.day between today-wait-2 and today-wait
      -- Not on the day it was booked: they know it still. A time that has passed is no reminder.
      union all select u.lead_id,u.day,u.ref from crm_fake.upcoming u where f.t->>'status'='before' and u.tenant_id=f.tenant_id and u.day=today+wait and (u.created_at at time zone f.zone)::date<today and (u.at is null or u.day+u.at>here)
      union all select q.lead_id,q.day,null from (select x.lead_id,max(x.day) as day from crm_fake.finished x where f.t->>'status'='quiet' and x.tenant_id=f.tenant_id group by x.lead_id) q
        where q.day between today-wait-2 and today-wait and not crm_fake.still_with_us(f.tenant_id,q.lead_id,today)
      -- Asked for, and here again.
      union all select a.lead_id,(a.asked_at at time zone f.zone)::date,a.product_id from crm_fake.stock_asks a where f.t->>'status'='stock' and a.tenant_id=f.tenant_id and a.told_at is null and crm_fake.on_shelf(f.tenant_id,a.product_id)
      -- 29 February is kept on the 28th in other years.
      union all select y.lead_id,today+wait,null from (select p.id as lead_id,(p.details->>(f.t->>'field'))::date as born from public.leads p join public.lead_fields k on k.tenant_id=p.tenant_id and k.id::text=f.t->>'field' and k.kind='date' and not k.archived
          where f.t->>'status'='date' and p.tenant_id=f.tenant_id and nullif(p.details->>(f.t->>'field'),'') is not null) y
        where y.born<=today+wait and (y.born+make_interval(years=>extract(year from today+wait)::integer-extract(year from y.born)::integer))::date=today+wait
     ) d join public.leads l on l.tenant_id=f.tenant_id and l.id=d.lead_id
     where crm_fake.member_sees(f.tenant_id,l.id,f.created_by) and public.consent_state(f.tenant_id,l.id) not in ('stopped','withdrawn')) c
   where not exists(select from crm_fake.automation_events e where e.tenant_id=f.tenant_id and e.id=c.event) order by c.lead_id limit 200 on conflict do nothing;
   get diagnostics added=row_count; n:=n+added;
 end loop;
 return n;
end $$;
create or replace function crm_fake.later_over(w uuid,event uuid,lead uuid) returns boolean language sql stable set search_path='' as $$
 select coalesce((select case split_part(e.body,':',1)
   when 'after' then not exists(select from crm_fake.finished x where x.tenant_id=w and x.lead_id=lead and x.day=split_part(e.body,':',2)::date)
   when 'quiet' then (select max(x.day) from crm_fake.finished x where x.tenant_id=w and x.lead_id=lead) is distinct from split_part(e.body,':',2)::date or crm_fake.still_with_us(w,lead,crm_fake.today(w)) when 'stock' then not crm_fake.on_shelf(w,split_part(e.body,':',3)::uuid) or not exists(select from crm_fake.stock_asks a where a.tenant_id=w and a.lead_id=lead and a.product_id=split_part(e.body,':',3)::uuid) when 'before' then not exists(select from crm_fake.upcoming u join public.tenants z on z.id=w where u.tenant_id=w and u.lead_id=lead and u.ref::text=split_part(e.body,':',3) and u.day::text=split_part(e.body,':',2) and (case when u.at is null then u.day+1 else u.day+u.at end)>clock_timestamp() at time zone z.time_zone) else false end
  from crm_fake.automation_events e where e.tenant_id=w and e.id=event and e.kind='later'),false)
$$;
create or replace function crm_fake.valid_graph(w uuid, graph jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit','payment','own','application','membership','later'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 if t->>'type'='tag' and not coalesce(length(btrim(t->>'tag')) between 1 and 30 and t->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
 if t->>'type'='form' and nullif(t->>'form','') is not null and not exists(select from crm_fake.ad_forms f where f.tenant_id=w and f.id::text=t->>'form') then return false; end if;
 if t->>'type'='order' and nullif(t->>'status','') is not null and t->>'status' not in ('new','confirmed','packed','shipped','delivered','cancelled','returned','return_asked','return_approved','return_picked','return_received','return_refunded','return_exchanged','return_refused') then return false; end if;
 if t->>'type'='visit' and nullif(t->>'status','') is not null and t->>'status' not in ('booked','moved','soon','done','missed','cancelled','back') then return false; end if;
 if t->>'type'='visit' and t->>'status'='back' and t->>'meeting' is distinct from 'appointment' then return false; end if;
 if t->>'type'='payment' and nullif(t->>'status','') is not null and t->>'status' not in ('soon','today','overdue','received','refunded') then return false; end if;
 -- meeting: calls have their own automations. Without it, visits only, as before.
 if t->>'type'='visit' and nullif(t->>'meeting','') is not null and t->>'meeting' not in ('visit','call','appointment') then return false; end if;
 -- Always one moment: a paper reminder and news about a step never share a message.
 if t->>'type'='later' and not coalesce(t->>'status' in ('after','quiet','date','before','stock') and jsonb_typeof(t->'wait')='number' and t->>'wait' ~ '^[0-9]{1,3}$' and case t->>'status' when 'stock' then (t->>'wait')::integer=0 when 'before' then (t->>'wait')::integer<=60 when 'date' then (t->>'wait')::integer<=60 and exists(select from public.lead_fields k where k.tenant_id=w and k.id::text=t->>'field' and k.kind='date' and not k.archived) else (t->>'wait')::integer between 1 and 730 end,false) then return false; end if;
 if t->>'type'='membership' and not coalesce(t->>'status' in ('started','month','half','soon','last','ended'),false) then return false; end if;
 if t->>'type'='application' and not coalesce(t->>'status' in ('papers','applied','documents','offered','enrolled','refused','withdrawn'),false) then return false; end if;
 -- section: one the company built. status: the step an entry reaches, or empty for any.
 if t->>'type'='own' and not exists(select from crm_fake.custom_sections c where c.tenant_id=w and c.id::text=t->>'section' and (nullif(t->>'status','') is null or exists(select from jsonb_array_elements(c.steps) p where p->>'id'=t->>'status'))) then return false; end if;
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
     -- A field used in the message must be in that section.
     if t->>'type'='own' and exists(select from jsonb_each(s->'mapping') m where m.value->>'from'='order' and m.value->>'part' not in ('entry','step','section') and not exists(select from crm_fake.custom_sections c cross join jsonb_array_elements(c.fields) f where c.tenant_id=w and c.id::text=t->>'section' and f->>'id'=m.value->>'part')) then return false; end if;
   when 'assign' then if not coalesce(jsonb_typeof(s->'free')='boolean' and (s->>'agent'='least' or exists(select from public.memberships m where m.tenant_id=w and m.user_id::text=s->>'agent' and m.active and m.role='agent')),false) then return false; end if;
   when 'booking' then if not coalesce(s->>'lang' in ('en','hi'),false) then return false; end if;
   when 'handoff' then null;
   else return false; end case;
 end loop;
 return true;
end $function$;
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
 if why is null then select 'order_'||o.state into why from public.order_events v join public.orders o on o.tenant_id=v.tenant_id and o.id=v.order_id where v.tenant_id=w and v.id=x.event_id and o.state in ('cancelled','returned') and v.detail<>o.state and v.return_id is null; end if;
 if why is null then select 'return_changed' into why from public.order_events v join crm_fake.returns r on r.tenant_id=v.tenant_id and r.id=v.return_id where v.tenant_id=w and v.id=x.event_id and v.detail<>crm_fake.return_news(r); end if;
 -- A visit that was moved, cancelled or has started: the day and time in this message are no longer news.
 if why is null then select 'visit_changed' into why from crm_fake.visit_events v join crm_fake.visits a on a.tenant_id=v.tenant_id and a.id=v.visit_id where v.tenant_id=w and v.id=x.event_id
   and (v.kind in ('booked','moved','soon') and (a.state<>'planned' or a.starts<>v.starts or a.starts<=clock_timestamp()) or v.kind in ('done','missed','cancelled') and a.state<>v.kind or v.kind='back' and (not crm_fake.wanted_back(a) or not crm_fake.section_on(w,'visits'))); end if;
 if why is null and crm_fake.payment_over(w,x.event_id) then why:='payment_changed'; end if;
 if why is null and crm_fake.record_over(w,x.event_id) then why:='entry_changed'; end if;
 if why is null and crm_fake.application_over(w,x.event_id) then why:='application_changed'; end if;
 if why is null and crm_fake.pass_over(w,x.event_id) then why:='membership_changed'; end if;
 if why is null and crm_fake.later_over(w,x.event_id,lead.id) then why:=case (select split_part(e2.body,':',1) from crm_fake.automation_events e2 where e2.tenant_id=w and e2.id=x.event_id) when 'before' then 'booking_changed' when 'stock' then 'stock_gone' else 'came_back' end; end if;
 if why is not null then return why; end if;
 select * into t from public.templates where tenant_id=w and id=(s->>'template')::uuid;
 msg:=crm_fake.template_message(t,crm_fake.fill_order(w,x.event_id,s->'mapping',t.language),lead);
 if msg is null then return case when exists(select from jsonb_each(s->'mapping') m where m.value->>'from'='order' and m.value->>'part' ~ '^coupon:' and crm_fake.order_part(w,x.event_id,m.value->>'part',t.language) is null) then 'coupon_over' else 'missing_data' end; elsif length(msg)>1024 then return 'too_long'; end if;
 perform pg_advisory_xact_lock(7021,hashtext('outbound'));
 -- Two leads can share a number, and merging leads joins their runs. One person gets this template once a day.
 -- Order updates are different news each time, and one change of an order starts an automation once.
 if not exists(select from public.order_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.visit_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.payment_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.record_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.application_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.pass_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.automation_events v where v.tenant_id=w and v.id=x.event_id and v.kind='later' and split_part(v.body,':',1) in ('before','stock')) and exists(select from crm_fake.outbound_intents o join crm_fake.runs r on r.tenant_id=o.tenant_id and r.id=o.run_id
   where o.tenant_id=w and o.phone=lead.phone and o.template_id=t.id and o.state<>'cancelled' and r.id<>x.id and r.workflow_id=x.workflow_id
   and o.created_at>clock_timestamp()-interval '24 hours') then return 'same_phone'; end if;
 -- As campaigns, leave a fifth of the daily limit so people can still reply.
 if crm_fake.campaign_units(w)<1 or crm_fake.reserve(w,'outbound',e,1)<>'reserved' then return 'limit'; end if;
 insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body,run_id,template_id,lead_id,phone) values(w,e,chat,msg,x.id,t.id,lead.id,lead.phone);
 -- The run now belongs to that conversation, so a person's reply there stops it.
 update crm_fake.runs set thread_id=coalesce(chat,thread_id) where tenant_id=w and id=x.id;
 update crm_fake.stock_asks a set told_at=clock_timestamp() from crm_fake.automation_events v where v.tenant_id=w and v.id=x.event_id and v.kind='later' and v.body like 'stock:%' and a.tenant_id=w and a.lead_id=lead.id and a.product_id=split_part(v.body,':',3)::uuid and a.told_at is null;
 return 'queued';
end $function$;
create or replace function crm_fake.require_order_start(graph jsonb) returns void language plpgsql immutable set search_path='' as $$
begin
 if exists(select from jsonb_array_elements(graph->'steps') s cross join jsonb_each(case when s->>'type'='template' then s->'mapping' else '{}' end) m where m.value->>'from'='order'
   and not case graph->'trigger'->>'type' when 'order' then m.value->>'part' in ('number','items','total','state','tracking','courier','pickup','refund','refund_by') when 'cart' then m.value->>'part' in ('items','total','link') or m.value->>'part' ~ '^coupon:' when 'visit' then m.value->>'part' in ('day','time','place','address','map','with','service','fee','bring','back') when 'payment' then m.value->>'part' in ('payment','amount','left','date','upi') when 'application' then m.value->>'part' in ('student','course','batch','papers') when 'membership' then m.value->>'part' in ('plan','starts','ends','price','company','number') when 'own' then m.value->>'part' in ('entry','step','section') or m.value->>'part' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' when 'later' then case graph->'trigger'->>'status' when 'before' then m.value->>'part' in ('what','day','time','place') when 'stock' then m.value->>'part' in ('what','total','link') else false end else false end) then raise invalid_parameter_value; end if;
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
  (select crm_fake.pass_part(v,part,lang) from crm_fake.pass_events v where v.tenant_id=w and v.id=event),
  crm_fake.before_part(w,event,part,lang),crm_fake.stock_part(w,event,part))
$$;
do $$ declare f text; begin
 foreach f in array array['shelf(uuid)','save_collection(uuid,uuid,integer,text,uuid[])','remove_collection(uuid,uuid,integer)','set_sold_out(uuid,uuid,boolean)','ask_stock(uuid,uuid,uuid,boolean)','tell_stock(uuid,uuid,uuid,uuid)','send_collection(uuid,uuid,uuid,uuid)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
