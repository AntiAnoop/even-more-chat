-- From enquiry to admission (ADR 014, education): the leads who came in this time, and how far they got until now.
-- A person counts once in each group. A seat that was given up counts no more.
create function public.admission_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since timestamptz; boss boolean;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 select ((clock_timestamp() at time zone t.time_zone)::date-(days-1))::timestamp at time zone t.time_zone into since from public.tenants t where t.id=workspace;
 -- As in the lead report: numbers for each teammate are for owners and managers.
 boss:=exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.role in ('owner','manager'));
 return (with came as materialized(select l.id,coalesce(nullif(l.source,''),'Not set') as source,case when l.assigned is null then 'Nobody yet' else coalesce(u.email::text,'Former teammate') end as person
   from public.leads l left join public.memberships m on m.tenant_id=l.tenant_id and m.user_id=l.assigned and m.active left join auth.users u on u.id=m.user_id
   where l.tenant_id=workspace and l.created_at>=since and public.visible_lead(workspace,l.assigned)),
  asked as materialized(select a.lead_id,a.course_id,c.name as course,a.state in ('offered','enrolled') as seat,a.state='enrolled' as enrolled
   from crm_fake.applications a join came x on x.id=a.lead_id join crm_fake.items c on c.tenant_id=a.tenant_id and c.id=a.course_id where a.tenant_id=workspace),
  far as materialized(select x.*,exists(select from asked a where a.lead_id=x.id) as applied,exists(select from asked a where a.lead_id=x.id and a.seat) as seat,exists(select from asked a where a.lead_id=x.id and a.enrolled) as enrolled from came x),
  sums as (select k.kind,k.name,count(*) as came,count(*) filter(where f.applied) as applied,count(*) filter(where f.enrolled) as enrolled from far f cross join lateral (values('sources',f.source),('people',case when boss then f.person end)) k(kind,name) where k.name is not null group by k.kind,k.name
   -- Which course somebody asks about is known from the application on. Two courses may have one name.
   union all select 'courses',a.course,null,count(distinct a.lead_id),count(distinct a.lead_id) filter(where a.enrolled) from asked a group by a.course_id,a.course),
  ranked as (select s.*,row_number() over(partition by s.kind order by coalesce(s.came,s.applied) desc,s.name) as n from sums s)
  select (select jsonb_build_object('came',count(*),'applied',count(*) filter(where f.applied),'seat',count(*) filter(where f.seat),'enrolled',count(*) filter(where f.enrolled)) from far f)
   ||(select jsonb_object_agg(g.kind,(select coalesce(jsonb_agg(jsonb_build_object('name',r.name,'came',r.came,'applied',r.applied,'enrolled',r.enrolled) order by r.n),'[]') from ranked r where r.kind=g.kind and r.n<=20)) from (values('courses'),('sources'),('people')) g(kind)));
end $$;
revoke all on function public.admission_report(uuid,integer) from public,anon; grant execute on function public.admission_report(uuid,integer) to authenticated;
