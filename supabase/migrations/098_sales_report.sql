-- Sales, products, coupons and returns (ADR 014, shops). As the totals of Orders: cancelled and wholly returned orders are no sale.
-- Everybody sees the orders of the leads they may see.
create function public.sales_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since timestamptz;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 select ((clock_timestamp() at time zone t.time_zone)::date-(days-1))::timestamp at time zone t.time_zone into since from public.tenants t where t.id=workspace;
 return (with made as materialized(select o.id,o.total,o.discount,o.coupon,o.state in ('cancelled','returned') as lost from public.orders o join public.leads l on l.tenant_id=o.tenant_id and l.id=o.lead_id where o.tenant_id=workspace and o.created_at>=since and public.visible_lead(workspace,l.assigned)),
  sold as materialized(select * from made where not lost),
  backs as materialized(select r.id,r.order_id,r.reason,r.kind,r.state,r.refund,m.lost from crm_fake.returns r join made m on m.id=r.order_id where r.tenant_id=workspace and r.state not in ('refused','closed')),
  -- What came back for money is not sold any more.
  goods as (select coalesce(p.parent_id,p.id) as product,coalesce(a.name,p.name,x.name) as name,x.price,x.quantity-coalesce((select sum(b.quantity) from crm_fake.return_lines b join backs r on r.id=b.return_id where b.tenant_id=workspace and b.line_id=x.id and r.kind='refund' and r.state in ('received','done')),0) as n
   from public.order_lines x join sold s on s.id=x.order_id left join public.products p on p.tenant_id=workspace and p.id=x.product_id left join public.products a on a.tenant_id=workspace and a.id=p.parent_id where x.tenant_id=workspace),
  items as (select g.name,sum(g.n)::bigint as pieces,sum(g.n*g.price)::bigint as money from goods g group by g.product,g.name having sum(g.n)>0 order by 3 desc,1 limit 20)
  select jsonb_build_object('orders',(select count(*) from made),'counted',(select count(*) from sold),'sales',(select coalesce(sum(total),0) from sold),'discount',(select coalesce(sum(discount),0) from sold),
   'refunds',(select coalesce(sum(refund),0) from backs where not lost and state in ('received','done')),
   'products',(select coalesce(jsonb_agg(jsonb_build_object('name',i.name,'pieces',i.pieces,'money',i.money) order by i.money desc,i.name),'[]') from items i),
   'coupons',(select coalesce(jsonb_agg(jsonb_build_object('code',c.coupon,'orders',c.n,'given',c.given,'sales',c.sales) order by c.sales desc,c.coupon),'[]') from (select s.coupon,count(*) as n,sum(s.discount) as given,sum(s.total) as sales from sold s where s.coupon is not null group by 1 order by 4 desc,1 limit 20) c),
   'reasons',(select coalesce(jsonb_agg(jsonb_build_object('reason',b.reason,'returns',b.n) order by b.n desc,b.reason),'[]') from (select reason,count(*) as n from backs group by 1) b)));
end $$;
revoke all on function public.sales_report(uuid,integer) from public,anon; grant execute on function public.sales_report(uuid,integer) to authenticated;
