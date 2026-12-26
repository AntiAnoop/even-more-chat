-- The fee of an appointment by UPI, and the report of appointments (ADR 014 and 015, clinics and salons). Practice only, as every payment here.
alter table crm_fake.dues add column visit_id uuid, add foreign key(tenant_id,visit_id) references crm_fake.visits(tenant_id,id) on delete set null (visit_id);
create unique index dues_visit on crm_fake.dues(tenant_id,visit_id) where visit_id is not null and kind='collect' and cancelled_at is null;
create index dues_visits on crm_fake.dues(tenant_id,visit_id) where visit_id is not null;
-- The payment for this appointment: the one that is open, or a new one for its day.
create function public.visit_due(workspace uuid,visit uuid,expected integer,entry uuid,title text) returns uuid language plpgsql security definer set search_path='' as $$
declare a crm_fake.visits; person uuid; there uuid;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select x.lead_id into person from crm_fake.visits x where x.tenant_id=workspace and x.id=visit;
 if person is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(workspace,person);
 select * into a from crm_fake.visits x where x.tenant_id=workspace and x.id=visit for update;
 if a.id is null or a.lead_id<>person then raise exception 'refresh_required'; end if;
 select d.id into there from crm_fake.dues d where d.tenant_id=workspace and d.visit_id=visit and d.kind='collect' and d.cancelled_at is null;
 if there is not null then return there; end if;
 if expected is null or a.version<>expected or entry is null or a.kind<>'appointment' or a.state not in ('planned','done') or coalesce(a.fee,0)<100 or not exists(select from crm_fake.payment_accounts p where p.tenant_id=workspace and p.enabled) or exists(select from crm_fake.dues d where d.tenant_id=workspace and d.id=entry) then raise exception 'refresh_required'; end if;
 perform public.add_dues(workspace,person,null,jsonb_build_array(jsonb_build_object('id',entry,'title',title,'amount',a.fee,'due_on',greatest(crm_fake.today(workspace),(select (a.starts at time zone t.time_zone)::date from public.tenants t where t.id=workspace))::text)));
 update crm_fake.dues d set visit_id=visit where d.tenant_id=workspace and d.id=entry;
 return entry;
end $$;
-- Cancelled by the team or the customer: nothing is asked any more. Recorded money stays, for the team to send back.
create function crm_fake.drop_visit_due() returns trigger language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues;
begin
 select * into d from crm_fake.dues x where x.tenant_id=new.tenant_id and x.visit_id=new.id and x.kind='collect' and x.cancelled_at is null for update;
 if d.id is null or crm_fake.due_paid(d.tenant_id,d.id)<>0 then return null; end if;
 update crm_fake.dues x set cancelled_at=clock_timestamp(),version=x.version+1 where x.tenant_id=d.tenant_id and x.id=d.id;
 perform crm_fake.due_note(d,'Payment cancelled');
 return null;
end $$;
create trigger drop_visit_due after update of state on crm_fake.visits for each row when (new.state='cancelled' and old.state<>'cancelled') execute function crm_fake.drop_visit_due();
create or replace function crm_fake.visit_row(a crm_fake.visits) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'version',a.version,'lead_id',a.lead_id,'lead_name',l.name,'project',a.item_id,'place',coalesce(p.name,a.place),'map',case when a.kind='appointment' then (crm_fake.visit_rules(a.tenant_id)).map_link else p.details->>'map' end,'host',a.host,'mine',a.host=auth.uid(),
  -- As everywhere, agents see what a colleague does and not the address.
  'host_name',case when a.kind='appointment' then coalesce(d.name,a.with_name) when exists(select from public.memberships v where v.tenant_id=a.tenant_id and v.user_id=auth.uid() and v.active and v.role in ('owner','manager')) or a.host=auth.uid() then u.email else coalesce(m.role,'former member') end,
  'host_active',case when a.kind='appointment' then d.id is not null else coalesce(m.active,false) end,'starts',a.starts,'ends',a.ends,'note',a.note,'state',a.state,'kind',a.kind,'phone',case when a.kind='call' and crm_fake.shop_member(a.tenant_id) then l.phone end,'service',a.service,'service_id',a.service_id,'fee',a.fee,'again',a.again,'back_on',a.back_on,'due',f.due,'can_ask',a.kind='appointment' and a.state in ('planned','done') and coalesce(a.fee>=100,false) and f.due is null and crm_fake.section_on(a.tenant_id,'payments') and exists(select from crm_fake.payment_accounts x where x.tenant_id=a.tenant_id and x.enabled))
 from public.leads l left join crm_fake.items p on p.tenant_id=a.tenant_id and p.id=a.item_id left join auth.users u on u.id=a.host left join public.memberships m on m.tenant_id=a.tenant_id and m.user_id=a.host
 left join crm_fake.people d on d.tenant_id=a.tenant_id and d.id=a.host and a.kind='appointment'
 left join lateral (select crm_fake.due_row(z) as due from crm_fake.dues z where z.tenant_id=a.tenant_id and z.visit_id=a.id and z.kind='collect' and z.cancelled_at is null) f on true
 where l.tenant_id=a.tenant_id and l.id=a.lead_id
$$;
-- Appointments whose time has come in this period, and what is ahead. Everybody counts the leads they may see.
create function public.appointment_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since timestamptz; zone text;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 select t.time_zone,((clock_timestamp() at time zone t.time_zone)::date-(days-1))::timestamp at time zone t.time_zone into zone,since from public.tenants t where t.id=workspace;
 return (with seen as materialized(select v.* from crm_fake.visits v join public.leads l on l.tenant_id=v.tenant_id and l.id=v.lead_id and public.visible_lead(workspace,l.assigned) where v.tenant_id=workspace and v.kind='appointment'),
  mine as materialized(select v.state,v.fee,coalesce(p.name,v.with_name) as person,coalesce(s.name,v.service) as service,extract(isodow from v.starts at time zone zone)::integer as day
   from seen v left join crm_fake.people p on p.tenant_id=v.tenant_id and p.id=v.host left join crm_fake.items s on s.tenant_id=v.tenant_id and s.id=v.service_id where v.starts>=since and v.starts<=clock_timestamp()),
  sums as (select k.kind,k.name,count(*) as booked,count(*) filter(where m.state='done') as came,count(*) filter(where m.state='missed') as missed,count(*) filter(where m.state='cancelled') as cancelled
   from mine m cross join lateral (values('people',m.person),('services',m.service),('days',m.day::text)) k(kind,name) where k.name is not null group by k.kind,k.name),
  ranked as (select s.*,row_number() over(partition by s.kind order by case when s.kind='days' then s.name end,s.booked desc,s.name) as n from sums s)
  select jsonb_build_object('booked',(select count(*) from mine),'came',(select count(*) from mine m where m.state='done'),'missed',(select count(*) from mine m where m.state='missed'),'cancelled',(select count(*) from mine m where m.state='cancelled'),'unmarked',(select count(*) from mine m where m.state='planned'),
    'fees',(select coalesce(sum(m.fee),0) from mine m where m.state='done'),'ahead',(select count(*) from seen v where v.state='planned' and v.starts>clock_timestamp()),
    -- Their follow-up day has come and nothing newer is booked.
    'due_back',(select count(*) from seen v where v.back_on between crm_fake.today(workspace)-90 and crm_fake.today(workspace) and crm_fake.wanted_back(v::crm_fake.visits)))
   ||(select jsonb_object_agg(g.kind,(select coalesce(jsonb_agg(jsonb_build_object('name',r.name,'booked',r.booked,'came',r.came,'missed',r.missed,'cancelled',r.cancelled) order by r.n),'[]') from ranked r where r.kind=g.kind and r.n<=20)) from (values('people'),('services'),('days')) g(kind)));
end $$;
do $$ declare f text; begin
 foreach f in array array['visit_due(uuid,uuid,integer,uuid,text)','appointment_report(uuid,integer)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
