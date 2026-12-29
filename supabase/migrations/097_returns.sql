-- Returns and exchanges (ADR 014, shops): asked, approved, picked up, received, then refunded or exchanged.
-- The company sends the money itself. The app keeps the amount, the promised date and who recorded it.
create table crm_fake.returns(
 tenant_id uuid not null references public.tenants(id), id uuid not null, order_id uuid not null, kind text not null check(kind in ('refund','exchange')),
 reason text not null check(reason in ('size','damaged','wrong','quality','mind','other')), note text not null default '' check(length(note)<=500),
 state text not null default 'asked' check(state in ('asked','approved','picked','received','done','refused','closed')), pickup_on date, refund bigint not null default 0 check(refund>=0), refund_by date,
 -- The refund among the payments, when the order was paid there. Otherwise how it was sent.
 due_id uuid, method text check(method in ('upi','cash','bank','cheque','card')), reference text check(reference ~ '^[A-Z0-9/-]{4,40}$'),
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,order_id) references public.orders(tenant_id,id) on delete cascade, foreign key(tenant_id,due_id) references crm_fake.dues(tenant_id,id) on delete set null (due_id));
create index returns_order on crm_fake.returns(tenant_id,order_id); create index returns_due on crm_fake.returns(tenant_id,due_id) where due_id is not null;
create index returns_open on crm_fake.returns(tenant_id,created_at desc,id) where state in ('asked','approved','picked','received');
create table crm_fake.return_lines(
 tenant_id uuid not null, return_id uuid not null, line_id uuid not null, quantity integer not null check(quantity between 1 and 999), swap_id uuid, swap_name text,
 primary key(tenant_id,return_id,line_id), foreign key(tenant_id,return_id) references crm_fake.returns(tenant_id,id) on delete cascade, foreign key(tenant_id,line_id) references public.order_lines(tenant_id,id) on delete cascade,
 foreign key(tenant_id,swap_id) references public.products(tenant_id,id) on delete set null (swap_id));
create index return_lines_line on crm_fake.return_lines(tenant_id,line_id); create index return_lines_swap on crm_fake.return_lines(tenant_id,swap_id) where swap_id is not null;
do $$ declare t text; begin
 foreach t in array array['returns','return_lines'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
alter table public.order_events drop constraint order_events_kind_check, add constraint order_events_kind_check check(kind in ('made','state','paid','edited','delivery','return')), add column return_id uuid,
 add foreign key(tenant_id,return_id) references crm_fake.returns(tenant_id,id) on delete cascade;
create index order_events_return on public.order_events(tenant_id,return_id) where return_id is not null;
-- How many of a line are on their way back or came back.
create function crm_fake.sent_back(w uuid,line uuid) returns integer language sql stable set search_path='' as $$
 select coalesce(sum(b.quantity),0)::integer from crm_fake.return_lines b join crm_fake.returns r on r.tenant_id=b.tenant_id and r.id=b.return_id where b.tenant_id=w and b.line_id=line and r.state not in ('refused','closed')
$$;
create function crm_fake.return_text(w uuid,item uuid) returns text language sql stable set search_path='' as $$
 select string_agg(l.name||case when b.quantity>1 then ' x '||b.quantity else '' end,', ' order by l.place) from crm_fake.return_lines b join public.order_lines l on l.tenant_id=b.tenant_id and l.id=b.line_id where b.tenant_id=w and b.return_id=item
$$;
create function crm_fake.return_news(r crm_fake.returns) returns text language sql immutable set search_path='' as $$
 select 'return_'||case when r.state='done' then case r.kind when 'refund' then 'refunded' else 'exchanged' end else r.state end
$$;
-- The most that can still be sent back: what was paid, less what other returns or refunds took.
create function crm_fake.return_most(r crm_fake.returns) returns bigint language sql stable set search_path='' as $$
 select greatest(0,case when d.id is not null then crm_fake.due_paid(d.tenant_id,d.id)-(select coalesce(sum(x.amount),0) from crm_fake.dues x where x.tenant_id=d.tenant_id and x.of_due=d.id and x.cancelled_at is null and x.id is distinct from r.due_id)
   -(select coalesce(sum(x.refund),0) from crm_fake.returns x where x.tenant_id=r.tenant_id and x.order_id=r.order_id and x.id<>r.id and x.state in ('approved','picked'))
  when o.paid='unpaid' then 0 else o.total-(select coalesce(sum(x.refund),0) from crm_fake.returns x where x.tenant_id=r.tenant_id and x.order_id=r.order_id and x.id<>r.id and x.state in ('approved','picked','received','done')) end)::bigint
 from public.orders o left join crm_fake.dues d on d.tenant_id=o.tenant_id and d.order_id=o.id and d.kind='collect' and d.cancelled_at is null where o.tenant_id=r.tenant_id and o.id=r.order_id
$$;
-- by_hand: nothing among the payments will finish it, so somebody writes down that the money was sent.
create function crm_fake.return_row(r crm_fake.returns) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',r.id,'version',r.version,'kind',r.kind,'reason',r.reason,'note',r.note,'state',r.state,'pickup_on',r.pickup_on,'refund',r.refund,'refund_by',r.refund_by,'method',r.method,'reference',r.reference,'created_at',r.created_at,'most',m.most,
  'suggest',least(m.most,(select floor(sum(l.price*b.quantity)::numeric*(o.subtotal-least(o.discount,o.subtotal))/greatest(o.subtotal,1)) from crm_fake.return_lines b join public.order_lines l on l.tenant_id=b.tenant_id and l.id=b.line_id where b.tenant_id=r.tenant_id and b.return_id=r.id)),
  'by_hand',not exists(select from crm_fake.dues d where d.tenant_id=r.tenant_id and d.id=r.due_id and d.cancelled_at is null),'boss',exists(select from public.memberships m where m.tenant_id=r.tenant_id and m.user_id=auth.uid() and m.active and m.role in ('owner','manager')),
  'today',crm_fake.today(r.tenant_id),'lines',(select jsonb_agg(jsonb_build_object('name',l.name,'quantity',b.quantity,'swap',b.swap_name) order by l.place) from crm_fake.return_lines b join public.order_lines l on l.tenant_id=b.tenant_id and l.id=b.line_id where b.tenant_id=r.tenant_id and b.return_id=r.id))
 from public.orders o cross join lateral (select crm_fake.return_most(r) as most) m where o.tenant_id=r.tenant_id and o.id=r.order_id
$$;
create function crm_fake.return_happened(r crm_fake.returns) returns void language plpgsql set search_path='' as $$
declare e uuid:=gen_random_uuid(); o public.orders; what text:=crm_fake.return_news(r);
begin
 select * into o from public.orders x where x.tenant_id=r.tenant_id and x.id=r.order_id;
 insert into public.order_events(tenant_id,id,order_id,actor,kind,detail,return_id) values(r.tenant_id,e,r.order_id,auth.uid(),'return',what,r.id);
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(r.tenant_id,o.lead_id,auth.uid(),'details','Order '||case r.state when 'closed' then 'return closed' else crm_fake.state_words(what,'en') end||': #'||o.number);
 -- A return the customer took back is no news for them.
 if r.state<>'closed' then perform crm_fake.raise_event(r.tenant_id,e,'order',o.lead_id,what); end if;
end $$;
-- goods: [{line,quantity,swap}]. swap is the product sent instead, for an exchange.
create function public.ask_return(workspace uuid,purchase uuid,expected integer,back uuid,outcome text,reason text,words text,goods jsonb) returns void language plpgsql security definer set search_path='' as $$
declare o public.orders; r crm_fake.returns; clean text:=btrim(coalesce(words,''),E' \t\r\n');
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 o:=crm_fake.own_order(workspace,purchase,expected);
 if back is null or outcome is null or outcome not in ('refund','exchange') or reason is null or reason not in ('size','damaged','wrong','quality','mind','other') or length(clean)>500 or clean ~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F]'
  or goods is null or jsonb_typeof(goods)<>'array' or jsonb_array_length(goods) not between 1 and 100 then raise invalid_parameter_value; end if;
 if exists(select from jsonb_array_elements(goods) g where jsonb_typeof(g)<>'object' or coalesce(g->>'line','') !~ '^[0-9a-f-]{36}$' or coalesce(g->>'quantity','') !~ '^[1-9][0-9]{0,2}$' or coalesce(g->>'swap','00000000-0000-0000-0000-000000000000') !~ '^[0-9a-f-]{36}$' or (g->>'swap' is null)<>(outcome='refund')) then raise invalid_parameter_value; end if;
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
-- One step. Answers with the products there is not enough of; then nothing changed.
create function public.move_return(workspace uuid,back uuid,expected integer,next_state text,pickup_on date,amount bigint,due_on date,restock boolean,method text,reference text) returns text[] language plpgsql security definer set search_path='' as $$
declare r crm_fake.returns; o public.orders; d crm_fake.dues; person uuid; short text[]; ref text:=nullif(upper(regexp_replace(coalesce(reference,''),'\s','','g')),''); owed uuid;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select x.lead_id into person from public.orders x join crm_fake.returns b on b.tenant_id=x.tenant_id and b.order_id=x.id where x.tenant_id=workspace and b.id=back;
 perform public.require_lead_editor(workspace,person);
 select x.* into o from public.orders x join crm_fake.returns b on b.tenant_id=x.tenant_id and b.order_id=x.id where x.tenant_id=workspace and b.id=back for update of x;
 select * into r from crm_fake.returns x where x.tenant_id=workspace and x.id=back for update;
 if r.id is null or o.lead_id<>person or expected is null or r.version<>expected then raise exception 'refresh_required'; end if;
 if next_state is null or not next_state=any(case r.state when 'asked' then array['approved','refused','closed'] when 'approved' then array['approved','picked','received','closed'] when 'picked' then array['approved','received'] when 'received' then array['done'] else '{}'::text[] end) then raise invalid_parameter_value; end if;
 if next_state in ('approved','refused') then
   -- Money is promised here, so an owner or manager decides.
   perform public.require_lead_manager(workspace);
   if next_state='approved' then
     if move_return.pickup_on not between crm_fake.today(workspace)-30 and date '2100-01-01' then raise invalid_parameter_value; end if;
     if r.kind='refund' then
       if amount is null or amount<>0 and amount<100 or amount>0 and (due_on is null or due_on not between crm_fake.today(workspace) and date '2100-01-01') then raise invalid_parameter_value; end if;
       if amount>crm_fake.return_most(r) then raise exception 'more_than_due' using errcode='PY002'; end if;
     end if;
     update crm_fake.returns x set pickup_on=move_return.pickup_on,refund=case when r.kind='refund' then amount else 0 end,refund_by=case when r.kind='refund' and amount>0 then due_on end where x.tenant_id=workspace and x.id=back;
   end if;
 elsif next_state='received' then
   if restock is null then raise invalid_parameter_value; end if;
   if restock then
     perform 1 from public.products p where p.tenant_id=workspace and p.id in (select l.product_id from crm_fake.return_lines b join public.order_lines l on l.tenant_id=b.tenant_id and l.id=b.line_id where b.tenant_id=workspace and b.return_id=back) order by p.id for update;
     update public.products p set stock=least(p.stock+x.n,1000000),version=p.version+1,updated_at=clock_timestamp() from (select l.product_id,sum(least(b.quantity,l.taken)) as n from crm_fake.return_lines b join public.order_lines l on l.tenant_id=b.tenant_id and l.id=b.line_id where b.tenant_id=workspace and b.return_id=back group by 1) x
     where p.tenant_id=workspace and p.id=x.product_id and p.stock is not null and x.n>0;
   end if;
   -- Counted once, whether it went back on the shelf or was thrown away.
   update public.order_lines l set taken=l.taken-least(b.quantity,l.taken) from crm_fake.return_lines b where b.tenant_id=workspace and b.return_id=back and l.tenant_id=workspace and l.id=b.line_id;
   if r.refund>0 then
     select * into d from crm_fake.dues x where x.tenant_id=workspace and x.order_id=o.id and x.kind='collect' and x.cancelled_at is null for update;
     if d.id is not null then
       if r.refund>crm_fake.return_most(r) then raise exception 'more_than_due' using errcode='PY002'; end if;
       insert into crm_fake.dues(tenant_id,id,lead_id,kind,of_due,order_id,title,amount,due_on,created_by) values(workspace,gen_random_uuid(),o.lead_id,'refund',d.id,o.id,d.title,r.refund,r.refund_by,auth.uid()) returning id into owed;
       update crm_fake.returns x set due_id=owed where x.tenant_id=workspace and x.id=back;
     end if;
   end if;
 elsif next_state='done' then
   if r.kind='refund' then
     perform public.require_lead_manager(workspace);
     if not crm_fake.may_record(workspace) then raise insufficient_privilege; end if;
     -- Recorded among the payments instead, which finishes this return by itself.
     if exists(select from crm_fake.dues x where x.tenant_id=workspace and x.id=r.due_id and x.cancelled_at is null) then raise invalid_parameter_value; end if;
     if r.refund>0 and (method is null or method not in ('upi','cash','bank','cheque','card') or ref !~ '^[A-Z0-9/-]{4,40}$' or ref is null and method<>'cash') then raise invalid_parameter_value; end if;
     if r.refund>0 then update crm_fake.returns x set method=move_return.method,reference=ref where x.tenant_id=workspace and x.id=back; end if;
   else
     perform 1 from public.products p where p.tenant_id=workspace and p.id in (select b.swap_id from crm_fake.return_lines b where b.tenant_id=workspace and b.return_id=back) order by p.id for update;
     select array_agg(p.name order by p.name) into short from public.products p join (select b.swap_id,sum(b.quantity) as n from crm_fake.return_lines b where b.tenant_id=workspace and b.return_id=back group by 1) x on x.swap_id=p.id where p.tenant_id=workspace and p.stock<x.n;
     if short is not null then return short; end if;
     update public.products p set stock=p.stock-x.n,version=p.version+1,updated_at=clock_timestamp() from (select b.swap_id,sum(b.quantity) as n from crm_fake.return_lines b where b.tenant_id=workspace and b.return_id=back group by 1) x where p.tenant_id=workspace and p.id=x.swap_id and p.stock is not null;
   end if;
 end if;
 update crm_fake.returns x set state=next_state,version=x.version+1 where x.tenant_id=workspace and x.id=back returning * into r;
 -- Everything came back for money: the order no longer counts as a sale. The return already told the customer, so no second message starts.
 if next_state='received' and o.state='delivered' and not exists(select from public.order_lines l where l.tenant_id=workspace and l.order_id=o.id and l.quantity>(select coalesce(sum(b.quantity),0) from crm_fake.return_lines b join crm_fake.returns x on x.tenant_id=b.tenant_id and x.id=b.return_id where b.tenant_id=workspace and b.line_id=l.id and x.kind='refund' and x.state in ('received','done'))) then
   update public.orders x set state='returned',version=x.version+1 where x.tenant_id=workspace and x.id=o.id;
   insert into public.order_events(tenant_id,order_id,actor,kind,detail) values(workspace,o.id,auth.uid(),'state','returned');
   perform crm_fake.drop_order_due(workspace,o.id,false);
 end if;
 perform crm_fake.return_happened(r);
 return '{}';
end $$;
-- Returns that wait for somebody, over all orders.
create function public.list_returns(workspace uuid,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if skip is null or skip not between 0 and 100000 then raise invalid_parameter_value; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'order',x.order_id,'number',x.number,'lead_name',x.name,'kind',x.kind,'state',x.state,'items',left(crm_fake.return_text(workspace,x.id),200),'refund',x.refund,'refund_by',x.refund_by,'late',x.refund_by<crm_fake.today(workspace)) order by x.created_at desc,x.id),'[]')
  from (select r.*,o.number,l.name from crm_fake.returns r join public.orders o on o.tenant_id=r.tenant_id and o.id=r.order_id join public.leads l on l.tenant_id=o.tenant_id and l.id=o.lead_id where r.tenant_id=workspace and r.state in ('asked','approved','picked','received') and public.visible_lead(workspace,l.assigned) order by r.created_at desc,r.id offset skip limit 21) x);
end $$;
do $$ declare f text; begin
 foreach f in array array['ask_return(uuid,uuid,integer,uuid,text,text,text,jsonb)','move_return(uuid,uuid,integer,text,date,bigint,date,boolean,text,text)','list_returns(uuid,integer)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
-- As in 095. A refund that was recorded finishes its return, and one that was taken back opens it again.
create or replace function crm_fake.order_money() returns trigger language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues; r crm_fake.returns; sent boolean;
begin
 select * into d from crm_fake.dues x where x.tenant_id=new.tenant_id and x.id=new.due_id;
 if d.order_id is null then return null; end if;
 if d.kind='collect' then perform crm_fake.pay_order(new.tenant_id,d.order_id); return null; end if;
 sent:=crm_fake.due_paid(d.tenant_id,d.id)>=d.amount;
 update crm_fake.returns x set state=case when sent then 'done' else 'received' end,version=x.version+1 where x.tenant_id=d.tenant_id and x.due_id=d.id and x.state=case when sent then 'received' else 'done' end returning * into r;
 if r.id is not null and sent then perform crm_fake.return_happened(r); end if;
 return null;
end $$;
-- As in 064, 065, 088, 095 and 096, with returns.
create or replace function crm_fake.state_words(state text,lang text) returns text language sql immutable set search_path='' as $$
 select case when state like 'return\_%' then case when lang like 'hi%' then case state when 'return_asked' then 'वापसी के लिए दर्ज' when 'return_approved' then 'वापसी के लिए मंज़ूर' when 'return_picked' then 'वापसी के लिए उठाया गया' when 'return_received' then 'हमारे पास वापस आ गया' when 'return_refused' then 'वापसी के लिए मंज़ूर नहीं' when 'return_exchanged' then 'बदलकर भेजा गया' else 'रिफ़ंड किया गया' end
   else case state when 'return_asked' then 'noted for return' when 'return_approved' then 'approved for return' when 'return_picked' then 'picked up for return' when 'return_received' then 'back with us' when 'return_refused' then 'not accepted for return' when 'return_exchanged' then 'exchanged' else 'refunded' end end
  when lang like 'hi%' then case state when 'new' then 'मिल गया' when 'confirmed' then 'पक्का' when 'packed' then 'पैक हुआ' when 'shipped' then 'भेजा गया' when 'delivered' then 'पहुँच गया' when 'cancelled' then 'रद्द' else 'वापस आया' end
  else case state when 'new' then 'received' else state end end
$$;
create or replace function crm_fake.order_part(w uuid,event uuid,part text,lang text) returns text language sql stable set search_path='' as $$
 select coalesce((select case part when 'number' then o.number::text when 'items' then coalesce(crm_fake.return_text(w,e.return_id),crm_fake.line_text(w,o.id)) when 'total' then crm_fake.rupees(o.total) when 'state' then crm_fake.state_words(e.detail,lang) when 'tracking' then o.tracking when 'courier' then nullif(o.courier,'')
   when 'pickup' then crm_fake.day_words(r.pickup_on,lang) when 'refund' then case when r.refund>0 then crm_fake.rupees(r.refund) end when 'refund_by' then crm_fake.day_words(r.refund_by,lang) end
   from public.order_events e join public.orders o on o.tenant_id=e.tenant_id and o.id=e.order_id left join crm_fake.returns r on r.tenant_id=e.tenant_id and r.id=e.return_id where e.tenant_id=w and e.id=event),
  (select case part when 'items' then crm_fake.cart_text(c.items) when 'total' then crm_fake.rupees(c.total) when 'link' then c.link else crm_fake.coupon_line(c,part,lang) end from crm_fake.carts c where c.tenant_id=w and c.id=event),
  (select crm_fake.visit_part(v,part,lang) from crm_fake.visit_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.payment_part(v,part,lang) from crm_fake.payment_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.record_part(v,part,lang) from crm_fake.record_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.application_part(v,part) from crm_fake.application_events v where v.tenant_id=w and v.id=event))
$$;
create or replace function crm_fake.require_order_start(graph jsonb) returns void language plpgsql immutable set search_path='' as $$
begin
 if exists(select from jsonb_array_elements(graph->'steps') s cross join jsonb_each(case when s->>'type'='template' then s->'mapping' else '{}' end) m where m.value->>'from'='order'
   and not case graph->'trigger'->>'type' when 'order' then m.value->>'part' in ('number','items','total','state','tracking','courier','pickup','refund','refund_by') when 'cart' then m.value->>'part' in ('items','total','link') or m.value->>'part' ~ '^coupon:' when 'visit' then m.value->>'part' in ('day','time','place','address','map') when 'payment' then m.value->>'part' in ('payment','amount','left','date','upi') when 'application' then m.value->>'part' in ('student','course','batch','papers') when 'own' then m.value->>'part' in ('entry','step','section') or m.value->>'part' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' else false end) then raise invalid_parameter_value; end if;
end $$;
create or replace function crm_fake.valid_template_step(w uuid, s jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare t public.templates; rule jsonb;
begin
 select * into t from public.templates p where p.tenant_id=w and p.id::text=s->>'template' and p.state='approved';
 if not found or jsonb_typeof(s->'mapping') is distinct from 'object' or length((s->'mapping')::text)>8000
   or exists(select from unnest(crm_fake.template_variables(t)) n where not s->'mapping'?n) then return false; end if;
 for rule in select value from jsonb_each(s->'mapping') loop
   if jsonb_typeof(rule)<>'object' or not coalesce(case rule->>'from' when 'name' then true
     when 'text' then jsonb_typeof(rule->'text')='string' and length(btrim(rule->>'text')) between 1 and 200
     when 'order' then coalesce(rule->>'part','') in ('number','items','total','state','tracking','courier','pickup','refund','refund_by','link','day','time','place','address','map','payment','amount','left','date','upi','entry','step','section','student','course','batch','papers') or coalesce(rule->>'part','') ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       or exists(select from crm_fake.offers o where o.tenant_id=w and o.code is not null and 'coupon:'||o.id=rule->>'part')
     when 'field' then exists(select from public.lead_fields f where f.tenant_id=w and f.id::text=rule->>'field') end,false) then return false; end if;
 end loop;
 return true;
end $function$;
create or replace function crm_fake.template_refusal(why text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select 'Template not sent: '||case why when 'turned_off' then 'the automation was turned off' when 'no_lead' then 'this conversation is not linked to a lead'
  when 'opted_out' then 'the customer opted out' when 'no_phone' then 'the lead has no phone number' when 'phone_changed' then 'the phone number changed'
  when 'no_consent' then 'no marketing permission is recorded' when 'access_changed' then 'the author lost access to this lead'
  when 'template_unavailable' then 'the template is no longer approved' when 'template_changed' then 'the template changed after publishing. Publish again to use it'
  when 'human_replied' then 'a person replied' when 'number_off' then 'no WhatsApp number is turned on' when 'chat_busy' then 'another automation is active in this chat'
  when 'missing_data' then 'the lead has no value for part of the message' when 'same_phone' then 'this automation already sent it to this phone number today' when 'too_long' then 'the message is too long with this lead''s details'
  when 'bought' then 'the customer already bought' when 'cart_emptied' then 'the cart was emptied' when 'order_cancelled' then 'the order was cancelled' when 'order_returned' then 'the order was returned'
  when 'visit_changed' then 'the visit was changed, cancelled or is over'
  when 'payment_changed' then 'the payment was made, changed or cancelled'
  when 'entry_changed' then 'the entry was moved or changed'
  when 'application_changed' then 'the application moved on or changed'
  when 'coupon_over' then 'the coupon ended or cannot be used for this cart'
  when 'return_changed' then 'the return moved on'
  when 'paused' then 'sending is paused for this workspace' when 'closed' then 'this workspace is closed'
  else 'daily limit reached' end
$function$;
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
   and (v.kind in ('booked','moved','soon') and (a.state<>'planned' or a.starts<>v.starts or a.starts<=clock_timestamp()) or v.kind in ('done','missed','cancelled') and a.state<>v.kind); end if;
 if why is null and crm_fake.payment_over(w,x.event_id) then why:='payment_changed'; end if;
 if why is null and crm_fake.record_over(w,x.event_id) then why:='entry_changed'; end if;
 if why is null and crm_fake.application_over(w,x.event_id) then why:='application_changed'; end if;
 if why is not null then return why; end if;
 select * into t from public.templates where tenant_id=w and id=(s->>'template')::uuid;
 msg:=crm_fake.template_message(t,crm_fake.fill_order(w,x.event_id,s->'mapping',t.language),lead);
 if msg is null then return case when exists(select from jsonb_each(s->'mapping') m where m.value->>'from'='order' and m.value->>'part' ~ '^coupon:' and crm_fake.order_part(w,x.event_id,m.value->>'part',t.language) is null) then 'coupon_over' else 'missing_data' end; elsif length(msg)>1024 then return 'too_long'; end if;
 perform pg_advisory_xact_lock(7021,hashtext('outbound'));
 -- Two leads can share a number, and merging leads joins their runs. One person gets this template once a day.
 -- Order updates are different news each time, and one change of an order starts an automation once.
 if not exists(select from public.order_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.visit_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.payment_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.record_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.application_events v where v.tenant_id=w and v.id=x.event_id) and exists(select from crm_fake.outbound_intents o join crm_fake.runs r on r.tenant_id=o.tenant_id and r.id=o.run_id
   where o.tenant_id=w and o.phone=lead.phone and o.template_id=t.id and o.state<>'cancelled' and r.id<>x.id and r.workflow_id=x.workflow_id
   and o.created_at>clock_timestamp()-interval '24 hours') then return 'same_phone'; end if;
 -- As campaigns, leave a fifth of the daily limit so people can still reply.
 if crm_fake.campaign_units(w)<1 or crm_fake.reserve(w,'outbound',e,1)<>'reserved' then return 'limit'; end if;
 insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body,run_id,template_id,lead_id,phone) values(w,e,chat,msg,x.id,t.id,lead.id,lead.phone);
 -- The run now belongs to that conversation, so a person's reply there stops it.
 update crm_fake.runs set thread_id=coalesce(chat,thread_id) where tenant_id=w and id=x.id;
 return 'queued';
end $function$;
create or replace function crm_fake.valid_graph(w uuid, graph jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit','payment','own','application'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 if t->>'type'='tag' and not coalesce(length(btrim(t->>'tag')) between 1 and 30 and t->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
 if t->>'type'='form' and nullif(t->>'form','') is not null and not exists(select from crm_fake.ad_forms f where f.tenant_id=w and f.id::text=t->>'form') then return false; end if;
 if t->>'type'='order' and nullif(t->>'status','') is not null and t->>'status' not in ('new','confirmed','packed','shipped','delivered','cancelled','returned','return_asked','return_approved','return_picked','return_received','return_refunded','return_exchanged','return_refused') then return false; end if;
 if t->>'type'='visit' and nullif(t->>'status','') is not null and t->>'status' not in ('booked','moved','soon','done','missed','cancelled') then return false; end if;
 if t->>'type'='payment' and nullif(t->>'status','') is not null and t->>'status' not in ('soon','today','overdue','received','refunded') then return false; end if;
 -- meeting: calls have their own automations. Without it, visits only, as before.
 if t->>'type'='visit' and nullif(t->>'meeting','') is not null and t->>'meeting' not in ('visit','call') then return false; end if;
 -- Always one moment: a paper reminder and news about a step never share a message.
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
   when 'handoff' then null;
   else return false; end case;
 end loop;
 return true;
end $function$;
create or replace function public.get_order(workspace uuid,purchase uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o public.orders; l public.leads;
begin
 select * into o from public.orders x where x.tenant_id=workspace and x.id=purchase;
 select * into l from public.leads x where x.tenant_id=workspace and x.id=o.lead_id;
 if l.id is null or not public.visible_lead(workspace,l.assigned) then raise insufficient_privilege; end if;
 return jsonb_build_object('id',o.id,'number',o.number,'version',o.version,'lead_id',o.lead_id,'lead_name',l.name,'state',o.state,'paid',o.paid,'delivery',o.delivery,'discount',o.discount,'coupon',o.coupon,'due',(select crm_fake.due_row(d) from crm_fake.dues d where d.tenant_id=workspace and d.order_id=o.id and d.kind='collect' and d.cancelled_at is null),
  'can_ask',o.state not in ('cancelled','returned') and o.paid<>'paid' and o.total>=100 and crm_fake.section_on(workspace,'payments') and exists(select from crm_fake.payment_accounts a where a.tenant_id=workspace and a.enabled),'subtotal',o.subtotal,'total',o.total,
  'address',o.address,'note',o.note,'courier',o.courier,'tracking',o.tracking,'external',o.external,'created_at',o.created_at,'moves',crm_fake.order_moves(o.state),
  'lines',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'product_id',x.product_id,'name',x.name,'code',x.code,'price',x.price,'quantity',x.quantity,'sum',x.price*x.quantity,'taken',x.taken>0,'back',crm_fake.sent_back(workspace,x.id)) order by x.place),'[]') from public.order_lines x where x.tenant_id=workspace and x.order_id=o.id),
  'returns',(select coalesce(jsonb_agg(crm_fake.return_row(r) order by r.created_at desc,r.id),'[]') from crm_fake.returns r where r.tenant_id=workspace and r.order_id=o.id),
  'can_return',o.state='delivered' and exists(select from public.order_lines x where x.tenant_id=workspace and x.order_id=o.id and x.quantity>crm_fake.sent_back(workspace,x.id)),
  'events',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'at',e.at,'kind',e.kind,'detail',e.detail,'by',case when e.actor=auth.uid() then 'You' when e.actor is not null then coalesce((select u.email::text from auth.users u where u.id=e.actor and exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role='owner')),'Teammate') end) order by e.seq desc),'[]')
    from (select * from public.order_events y where y.tenant_id=workspace and y.order_id=o.id order by y.seq desc limit 100) e));
end $$;
create or replace function crm_fake.orders_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce((select jsonb_agg(jsonb_build_object('number',o.number,'state',o.state,'paid',o.paid,'items',crm_fake.line_text(w,o.id),'delivery',crm_fake.rupees(o.delivery),'discount',crm_fake.rupees(o.discount),'total',crm_fake.rupees(o.total),
   'address',o.address,'note',o.note,'courier',o.courier,'tracking',o.tracking,'returns',(select coalesce(jsonb_agg(jsonb_build_object('items',crm_fake.return_text(w,r.id),'wanted',r.kind,'reason',r.reason,'note',r.note,'state',r.state,'pick_up',r.pickup_on,'refund',crm_fake.rupees(r.refund),'refund_by',r.refund_by,'reference',r.reference,'created_at',r.created_at) order by r.created_at,r.id),'[]') from crm_fake.returns r where r.tenant_id=w and r.order_id=o.id),'created_at',o.created_at) order by o.number) from public.orders o where o.tenant_id=w and o.lead_id=lead),'[]')
 ||coalesce((select jsonb_agg(jsonb_build_object('cart',crm_fake.cart_text(c.items),'state',c.state,'total',crm_fake.rupees(c.total),'link',c.link,'created_at',c.touched_at) order by c.touched_at,c.id) from crm_fake.carts c where c.tenant_id=w and c.lead_id=lead),'[]')
$$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
