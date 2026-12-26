-- A receipt for recorded money, sent in the chat, and a report of what came in and what is still to come.
create function public.send_receipt(workspace uuid,thread uuid,request uuid,entry uuid) returns text language plpgsql security definer set search_path='' as $$
declare e crm_fake.payment_entries; d crm_fake.dues; sent text; remaining bigint;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or entry is null then raise invalid_parameter_value; end if;
 perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
 select x.* into e from crm_fake.payment_entries x where x.tenant_id=workspace and x.id=entry;
 -- Locks the payment, so an entry cannot be taken back while its receipt is written.
 d:=crm_fake.own_due(workspace,e.due_id);
 if not exists(select from crm_fake.threads h where h.tenant_id=workspace and h.id=thread and (h.lead_id=d.lead_id or h.lead_id=(select a.partner_id from crm_fake.applications a where a.tenant_id=workspace and a.id=d.application_id))) then raise exception 'refresh_required'; end if;
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when strpos(sent,'Payment received: '||crm_fake.rupees(e.amount)||E'\nFor: '||d.title||E'\n')=1 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if d.kind<>'collect' or e.amount<=0 or exists(select from crm_fake.payment_entries u where u.tenant_id=workspace and u.undoes=entry) or not crm_fake.section_on(workspace,'payments') then raise exception 'refresh_required'; end if;
 remaining:=greatest(0,d.amount-crm_fake.due_paid(workspace,d.id));
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n','Payment received: '||crm_fake.rupees(e.amount),'For: '||d.title,
  'Received on: '||extract(day from e.received_on)||' '||(array['January','February','March','April','May','June','July','August','September','October','November','December'])[extract(month from e.received_on)::integer]||' '||extract(year from e.received_on),
  'Paid by: '||case e.method when 'upi' then 'UPI' when 'bank' then 'Bank transfer' when 'cash' then 'Cash' when 'cheque' then 'Cheque' else 'Card' end,'Reference: '||e.reference,
  case when d.cancelled_at is null then 'Still to pay for this: '||case when remaining=0 then 'nothing' else crm_fake.rupees(remaining) end end,'Thank you. This is a receipt, not a tax invoice.'));
end $$;
-- Only payments of leads the person may see. An entry that was taken back counts nowhere.
create function public.collection_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date; boss boolean;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 today:=crm_fake.today(workspace); boss:=exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role in ('owner','manager'));
 return (with mine as materialized(select d.id,d.kind,d.amount,d.due_on,d.cancelled_at from crm_fake.dues d join public.leads l on l.tenant_id=d.tenant_id and l.id=d.lead_id where d.tenant_id=workspace and public.visible_lead(workspace,l.assigned)),
  kept as materialized(select m.kind,e.amount,e.method,e.received_on,e.actor from mine m join crm_fake.payment_entries e on e.tenant_id=workspace and e.due_id=m.id where e.amount>0 and e.received_on between today-(days-1) and today
   and not exists(select from crm_fake.payment_entries u where u.tenant_id=workspace and u.undoes=e.id)),
  paid as materialized(select e.due_id,sum(e.amount) as n from crm_fake.payment_entries e where e.tenant_id=workspace group by 1),
  open as materialized(select m.due_on,m.amount-coalesce(p.n,0) as remaining from mine m left join paid p on p.due_id=m.id where m.kind='collect' and m.cancelled_at is null and m.amount>coalesce(p.n,0))
  select jsonb_build_object('received',(select coalesce(sum(k.amount),0) from kept k where k.kind='collect'),'count',(select count(*) from kept k where k.kind='collect'),'refunded',(select coalesce(sum(k.amount),0) from kept k where k.kind='refund'),
   'late',(select jsonb_build_object('week',coalesce(sum(o.remaining) filter(where o.due_on>=today-7),0),'month',coalesce(sum(o.remaining) filter(where o.due_on<today-7 and o.due_on>=today-30),0),'older',coalesce(sum(o.remaining) filter(where o.due_on<today-30),0)) from open o where o.due_on<today),
   'soon',(select jsonb_build_object('week',coalesce(sum(o.remaining) filter(where o.due_on<=today+7),0),'month',coalesce(sum(o.remaining) filter(where o.due_on>today+7 and o.due_on<=today+30),0),'later',coalesce(sum(o.remaining) filter(where o.due_on>today+30),0)) from open o where o.due_on>=today),
   'daily',(select jsonb_agg(jsonb_build_object('day',g.day::date,'n',(select coalesce(sum(k.amount),0) from kept k where k.kind='collect' and k.received_on=g.day::date)) order by g.day) from generate_series((today-(days-1))::timestamp,today::timestamp,interval '1 day') g(day)),
   'methods',(select coalesce(jsonb_agg(jsonb_build_object('id',x.method,'n',x.n) order by x.n desc,x.method),'[]') from (select k.method,sum(k.amount) as n from kept k where k.kind='collect' group by 1) x),
   'people',case when boss then (select coalesce(jsonb_agg(jsonb_build_object('name',x.email,'count',x.c,'n',x.n) order by x.n desc,x.email),'[]') from (select u.email,count(*) as c,sum(k.amount) as n from kept k left join auth.users u on u.id=k.actor where k.kind='collect' group by 1 order by 3 desc limit 20) x) end));
end $$;
revoke all on function public.send_receipt(uuid,uuid,uuid,uuid),public.collection_report(uuid,integer) from public,anon; grant execute on function public.send_receipt(uuid,uuid,uuid,uuid),public.collection_report(uuid,integer) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
