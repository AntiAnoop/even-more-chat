-- UPI payment for orders (ADR 014 and 015): one payment of 078 for the whole order, always with its exact total.
-- Practice only, as every payment here. An order becomes paid when somebody records the money, never because a customer says so.
alter table crm_fake.dues add column order_id uuid, add foreign key(tenant_id,order_id) references public.orders(tenant_id,id) on delete set null (order_id);
create unique index dues_order on crm_fake.dues(tenant_id,order_id) where order_id is not null and kind='collect' and cancelled_at is null;
create index dues_orders on crm_fake.dues(tenant_id,order_id) where order_id is not null;
create function crm_fake.order_stopped(w uuid,purchase uuid) returns boolean language sql stable set search_path='' as $$
 select purchase is not null and exists(select from public.orders o where o.tenant_id=w and o.id=purchase and o.state in ('cancelled','returned'))
$$;
-- Reminders about the payment of this order. Before the lead and the order are locked, as everywhere (075).
create function crm_fake.stop_order_due(w uuid,purchase uuid) returns void language plpgsql set search_path='' as $$
begin
 if not exists(select from crm_fake.dues d where d.tenant_id=w and d.order_id=purchase and d.cancelled_at is null) then return; end if;
 perform 1 from crm_fake.numbers n where n.tenant_id=w order by n.phone for update;
 perform crm_fake.end_event_runs(w,v.id,'payment_changed') from (select x.id from crm_fake.payment_events x join crm_fake.dues d on d.tenant_id=x.tenant_id and d.id=x.due_id where x.tenant_id=w and d.order_id=purchase and x.entry_id is null order by x.at,x.id) v;
end $$;
-- must: refuse when money is recorded. Otherwise that payment stays as it is.
create function crm_fake.drop_order_due(w uuid,purchase uuid,must boolean) returns void language plpgsql set search_path='' as $$
declare d crm_fake.dues;
begin
 select * into d from crm_fake.dues x where x.tenant_id=w and x.order_id=purchase and x.kind='collect' and x.cancelled_at is null for update;
 if d.id is null then return; end if;
 if crm_fake.due_paid(w,d.id)<>0 then if must then raise exception 'has_money' using errcode='PY003'; end if; return; end if;
 update crm_fake.dues x set cancelled_at=clock_timestamp(),version=x.version+1 where x.tenant_id=w and x.id=d.id;
 perform crm_fake.due_note(d,'Payment cancelled');
end $$;
-- The order says what the money says.
create function crm_fake.pay_order(w uuid,purchase uuid) returns void language plpgsql set search_path='' as $$
declare d crm_fake.dues; o public.orders; now_paid text;
begin
 select * into o from public.orders x where x.tenant_id=w and x.id=purchase for update;
 select * into d from crm_fake.dues x where x.tenant_id=w and x.order_id=purchase and x.kind='collect' and x.cancelled_at is null;
 if o.id is null or d.id is null then return; end if;
 now_paid:=case when crm_fake.due_paid(w,d.id)>=d.amount then 'paid' else 'unpaid' end;
 if o.paid=now_paid then return; end if;
 update public.orders x set paid=now_paid,version=x.version+1 where x.tenant_id=w and x.id=purchase;
 perform crm_fake.order_changed(w,purchase,'paid',auth.uid());
end $$;
create function crm_fake.fit_order_due(w uuid,purchase uuid) returns void language plpgsql set search_path='' as $$
declare d crm_fake.dues; due bigint;
begin
 select * into d from crm_fake.dues x where x.tenant_id=w and x.order_id=purchase and x.kind='collect' and x.cancelled_at is null for update;
 select o.total into due from public.orders o where o.tenant_id=w and o.id=purchase;
 if d.id is null or d.amount=due then return; end if;
 if crm_fake.due_paid(w,d.id)>due then raise exception 'has_money' using errcode='PY003'; end if;
 if due<100 then perform crm_fake.drop_order_due(w,purchase,true); return; end if;
 update crm_fake.dues x set amount=due,version=x.version+1 where x.tenant_id=w and x.id=d.id;
 perform crm_fake.pay_order(w,purchase);
end $$;
create function crm_fake.order_money() returns trigger language plpgsql security definer set search_path='' as $$
declare purchase uuid;
begin
 select d.order_id into purchase from crm_fake.dues d where d.tenant_id=new.tenant_id and d.id=new.due_id and d.kind='collect';
 if purchase is not null then perform crm_fake.pay_order(new.tenant_id,purchase); end if;
 return null;
end $$;
create trigger order_money after insert on crm_fake.payment_entries for each row execute function crm_fake.order_money();
-- The payment of an order: the one that is open, or a new one for today. Cash on delivery becomes UPI this way too.
create function public.order_due(workspace uuid,purchase uuid,expected integer,entry uuid,title text) returns uuid language plpgsql security definer set search_path='' as $$
declare o public.orders; there uuid;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select * into o from public.orders x where x.tenant_id=workspace and x.id=purchase;
 if o.id is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(workspace,o.lead_id);
 select d.id into there from crm_fake.dues d where d.tenant_id=workspace and d.order_id=purchase and d.kind='collect' and d.cancelled_at is null;
 if there is not null then return there; end if;
 o:=crm_fake.own_order(workspace,purchase,expected);
 if entry is null or o.state in ('cancelled','returned') or o.paid='paid' or o.total<100 or not exists(select from crm_fake.payment_accounts a where a.tenant_id=workspace and a.enabled) or exists(select from crm_fake.dues d where d.tenant_id=workspace and d.id=entry) then raise exception 'refresh_required'; end if;
 perform public.add_dues(workspace,o.lead_id,null,jsonb_build_array(jsonb_build_object('id',entry,'title',title,'amount',o.total,'due_on',crm_fake.today(workspace)::text)));
 update crm_fake.dues d set order_id=purchase where d.tenant_id=workspace and d.id=entry;
 perform crm_fake.pay_order(workspace,purchase);
 return entry;
end $$;
revoke all on function public.order_due(uuid,uuid,integer,uuid,text) from public,anon; grant execute on function public.order_due(uuid,uuid,integer,uuid,text) to authenticated;
-- As in 064, 079, 091 and 094, with the payment of an order.
create or replace function crm_fake.due_row(d crm_fake.dues) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',d.id,'version',d.version,'lead_id',d.lead_id,'lead_name',l.name,'kind',d.kind,'of_due',d.of_due,'deal',d.deal_id,'for',coalesce(b.title,(select a.student||' · '||c.name from crm_fake.applications a join crm_fake.items c on c.tenant_id=a.tenant_id and c.id=a.course_id where a.tenant_id=d.tenant_id and a.id=d.application_id)),'application',d.application_id,'order',d.order_id,'title',d.title,'amount',d.amount,'paid',p.paid,'due_on',d.due_on,
  'refunds',(select coalesce(sum(r.amount),0) from crm_fake.dues r where r.tenant_id=d.tenant_id and r.of_due=d.id and r.cancelled_at is null),
  'state',case when d.cancelled_at is not null then 'cancelled' when p.paid>=d.amount then 'paid' when d.due_on<crm_fake.today(d.tenant_id) then 'overdue' when p.paid>0 then 'part' else 'pending' end,
  'code',q.code,'sent_at',q.sent_at,'claimed',p.paid<d.amount and q.claimed_at is not null,'old_id',p.paid<d.amount and q.sent_at is not null and q.vpa is distinct from a.vpa)
 from public.leads l cross join lateral (select crm_fake.due_paid(d.tenant_id,d.id) as paid) p left join public.deals b on b.tenant_id=d.tenant_id and b.id=d.deal_id left join crm_fake.payment_accounts a on a.tenant_id=d.tenant_id
 left join lateral (select x.* from crm_fake.payment_requests x where x.tenant_id=d.tenant_id and x.due_id=d.id order by x.created_at desc,x.id limit 1) q on true
 where l.tenant_id=d.tenant_id and l.id=d.lead_id
$$;
create or replace function crm_fake.payment_over(w uuid,event uuid) returns boolean language sql stable set search_path='' as $$
 select coalesce((select case when v.entry_id is not null then exists(select from crm_fake.payment_entries u where u.tenant_id=w and u.undoes=v.entry_id)
   else d.cancelled_at is not null or d.due_on<>v.due_on or crm_fake.due_paid(w,d.id)>=d.amount or crm_fake.due_claimed(w,d.id) or crm_fake.fee_stopped(w,d.application_id) or crm_fake.order_stopped(w,d.order_id) or not crm_fake.section_on(w,'payments') or not exists(select from crm_fake.payment_accounts a where a.tenant_id=w and a.enabled) end
  from crm_fake.payment_events v join crm_fake.dues d on d.tenant_id=v.tenant_id and d.id=v.due_id where v.tenant_id=w and v.id=event),false)
$$;
create or replace function crm_fake.payment_reminders(moment timestamptz default clock_timestamp()) returns integer language plpgsql set search_path='' as $$
declare c record; d crm_fake.dues; n integer:=0;
begin
 for c in select x.tenant_id,x.id,x.lead_id,z.today,s.stage from crm_fake.dues x join public.tenants t on t.id=x.tenant_id and t.closed_at is null
   cross join lateral (select (moment at time zone t.time_zone)::date as today,extract(hour from moment at time zone t.time_zone) as hour) z
   cross join lateral (select case when x.due_on=z.today then 'today' when x.due_on>z.today then 'soon' else 'overdue' end as stage,case when x.due_on=z.today then x.due_on when x.due_on>z.today then x.due_on-3 else x.due_on+1 end as begins) s
   where x.cancelled_at is null and x.kind='collect' and x.due_on between (moment at time zone 'UTC')::date-8 and (moment at time zone 'UTC')::date+4 and z.hour between 9 and 19 and z.today between s.begins and s.begins+6 and x.dated_on<s.begins
   and (x.told is distinct from s.stage or x.told_for is distinct from x.due_on) and crm_fake.due_paid(x.tenant_id,x.id)<x.amount and not crm_fake.due_claimed(x.tenant_id,x.id) and not crm_fake.fee_stopped(x.tenant_id,x.application_id) and not crm_fake.order_stopped(x.tenant_id,x.order_id)
   and crm_fake.section_on(x.tenant_id,'payments') and exists(select from crm_fake.payment_accounts a where a.tenant_id=x.tenant_id and a.enabled) order by x.due_on,x.id limit 100 loop
   perform 1 from public.leads l where l.tenant_id=c.tenant_id and l.id=c.lead_id for no key update skip locked;
   continue when not found;
   select * into d from crm_fake.dues x where x.tenant_id=c.tenant_id and x.id=c.id and x.lead_id=c.lead_id and x.cancelled_at is null and (x.told is distinct from c.stage or x.told_for is distinct from x.due_on) for update skip locked;
   continue when not found or c.stage<>case when d.due_on=c.today then 'today' when d.due_on>c.today then 'soon' else 'overdue' end or crm_fake.due_paid(d.tenant_id,d.id)>=d.amount;
   update crm_fake.dues x set told=c.stage,told_for=x.due_on where x.tenant_id=d.tenant_id and x.id=d.id;
   perform crm_fake.payment_happened(d,c.stage,null); n:=n+1;
 end loop;
 return n;
end $$;
create or replace function public.change_due(workspace uuid,due uuid,expected integer,title text,amount bigint,due_on date) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues:=crm_fake.due_to_change(workspace,due); clean text:=btrim(title);
begin
 if expected is null or d.version<>expected or d.cancelled_at is not null then raise exception 'refresh_required'; end if;
 if d.kind='refund' or d.order_id is not null and amount is distinct from d.amount then raise invalid_parameter_value; end if;
 if clean is null or clean='' or not crm_fake.plain(clean,80) or amount is null or amount not between 100 and 1000000000000 or due_on is null or due_on not between date '2020-01-01' and date '2100-01-01' then raise invalid_parameter_value; end if;
 if amount<d.amount and amount<crm_fake.due_paid(workspace,due) then raise exception 'has_money' using errcode='PY003'; end if;
 update crm_fake.dues x set title=clean,amount=change_due.amount,due_on=change_due.due_on,version=x.version+1 where x.tenant_id=workspace and x.id=due returning * into d;
 perform crm_fake.due_note(d,'Payment changed');
end $$;
create or replace function public.mark_order_paid(workspace uuid,purchase uuid,expected integer,paid text) returns void language plpgsql security definer set search_path='' as $$
declare o public.orders;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 perform crm_fake.stop_order_due(workspace,purchase);
 o:=crm_fake.own_order(workspace,purchase,expected);
 if paid is null or paid not in ('unpaid','paid','cod') then raise invalid_parameter_value; end if;
 if exists(select from crm_fake.dues d where d.tenant_id=workspace and d.order_id=purchase and d.kind='collect' and d.cancelled_at is null) then
   -- Asked by UPI: only recorded money makes it paid.
   if paid='paid' then raise invalid_parameter_value; end if;
   perform crm_fake.drop_order_due(workspace,purchase,true);
 end if;
 if o.paid=mark_order_paid.paid then return; end if;
 update public.orders x set paid=mark_order_paid.paid,version=x.version+1 where x.tenant_id=workspace and x.id=purchase;
 perform crm_fake.order_changed(workspace,purchase,'paid',auth.uid());
end $$;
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
 -- Nobody pays for it any more. Money that came stays, to be sent back.
 if next_state in ('cancelled','returned') then perform crm_fake.drop_order_due(workspace,purchase,false); end if;
 perform crm_fake.order_changed(workspace,purchase,'state',auth.uid());
 return '{}';
end $$;
create or replace function public.save_order(workspace uuid,lead uuid,purchase uuid,expected integer,items jsonb,shipping bigint,discount bigint,address text,note text,agreed bigint,coupon text default null) returns void language plpgsql security definer set search_path='' as $$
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
  'address',o.address,'note',o.note,'courier',o.courier,'tracking',o.tracking,'external',o.external,'created_at',o.created_at,'moves',crm_fake.order_moves(o.state),
  'lines',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'product_id',x.product_id,'name',x.name,'code',x.code,'price',x.price,'quantity',x.quantity,'sum',x.price*x.quantity,'taken',x.taken>0) order by x.place),'[]') from public.order_lines x where x.tenant_id=workspace and x.order_id=o.id),
  'events',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'at',e.at,'kind',e.kind,'detail',e.detail,'by',case when e.actor=auth.uid() then 'You' when e.actor is not null then coalesce((select u.email::text from auth.users u where u.id=e.actor and exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role='owner')),'Teammate') end) order by e.seq desc),'[]')
    from (select * from public.order_events y where y.tenant_id=workspace and y.order_id=o.id order by y.seq desc limit 100) e));
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
