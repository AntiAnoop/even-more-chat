-- How many visits turn into bookings (ADR 014). A person counts once in each group: they came (the visit is marked done), and they booked if
-- a flat was booked for them after that visit and still is. A visit to a project counts only bookings in that project.
create function crm_fake.project_of(w uuid,item uuid) returns uuid language sql stable set search_path='' as $$
 with recursive up as (select i.id,i.parent_id,i.kind from crm_fake.items i where i.tenant_id=w and i.id=item union all select p.id,p.parent_id,p.kind from up join crm_fake.items p on p.tenant_id=w and p.id=up.parent_id) select up.id from up where up.kind='project'
$$;
create index item_claims_buyer on crm_fake.item_claims(tenant_id,lead_id) where lead_id is not null and state in ('booked','sold');
create or replace function public.end_visit(workspace uuid,visit uuid,expected integer,next_state text) returns void language plpgsql security definer set search_path='' as $$
declare b public.deals; a crm_fake.visits:=crm_fake.own_visit(workspace,visit,expected);
begin
 if next_state is null or not (next_state='cancelled' and a.state='planned' or next_state in ('done','missed') and a.state in ('planned','done','missed') and a.state<>next_state and a.starts<=clock_timestamp()) then raise invalid_parameter_value; end if;
 delete from crm_fake.visit_times t where t.tenant_id=workspace and t.visit_id=visit;
 update crm_fake.visits x set state=next_state,version=x.version+1 where x.tenant_id=workspace and x.id=visit returning * into a;
 perform crm_fake.visit_happened(a,next_state);
 -- The enquiry for a flat in this project moves on by itself (K-051). Moving the visit back does not move it back.
 if next_state='done' and a.item_id is not null then
   for b in update public.deals x set step='visited',version=x.version+1 where x.tenant_id=workspace and x.lead_id=a.lead_id and x.kind='booking' and x.state='open' and x.step='enquiry' and crm_fake.project_of(workspace,x.item_id)=a.item_id returning x.* loop
     insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,a.lead_id,auth.uid(),'deal','Booking visited: '||b.title);
   end loop;
 end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,a.lead_id,auth.uid(),'details',case next_state when 'done' then 'Visit done: ' when 'missed' then 'Visit missed: ' else 'Visit cancelled: ' end||a.place);
end $$;
create function public.visit_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since timestamptz; boss boolean;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 select ((clock_timestamp() at time zone t.time_zone)::date-(days-1))::timestamp at time zone t.time_zone into since from public.tenants t where t.id=workspace;
 -- As in the lead report: numbers for each teammate are for owners and managers.
 boss:=exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.role in ('owner','manager'));
 return (with mine as materialized(select v.lead_id,v.state,v.starts,v.item_id,coalesce(p.name,v.place) as place,coalesce(nullif(l.source,''),'Not set') as source,coalesce(u.email::text,'Former teammate') as host
   from crm_fake.visits v join public.leads l on l.tenant_id=v.tenant_id and l.id=v.lead_id and public.visible_lead(workspace,l.assigned) left join crm_fake.items p on p.tenant_id=v.tenant_id and p.id=v.item_id
   left join public.memberships m on m.tenant_id=v.tenant_id and m.user_id=v.host and m.active left join auth.users u on u.id=m.user_id
   where v.tenant_id=workspace and v.starts>=since and v.starts<=clock_timestamp() and v.state in ('done','missed')),
  -- The first time each flat was booked for this person, if it still is theirs.
  bought as materialized(select c.lead_id,crm_fake.project_of(workspace,c.item_id) as project,min(c.created_at) as at from crm_fake.item_claims c
   where c.tenant_id=workspace and c.state in ('booked','sold') and c.lead_id in (select x.lead_id from mine x) group by c.lead_id,c.item_id having bool_or(c.ended_at is null)),
  came as materialized(select x.*,exists(select from bought b where b.lead_id=x.lead_id and b.at>=x.starts and (x.item_id is null or b.project=x.item_id)) as booked from mine x where x.state='done'),
  sums as (select k.kind,k.name,count(distinct c.lead_id) as came,count(distinct c.lead_id) filter(where c.booked) as booked from came c cross join lateral (values('places',c.place),('hosts',case when boss then c.host end),('sources',c.source)) k(kind,name) where k.name is not null group by k.kind,k.name),
  ranked as (select s.*,row_number() over(partition by s.kind order by s.came desc,s.name) as n from sums s)
  select jsonb_build_object('came',(select count(distinct c.lead_id) from came c),'booked',(select count(distinct c.lead_id) from came c where c.booked),'missed',(select count(*) from mine x where x.state='missed'))
   ||(select jsonb_object_agg(g.kind,(select coalesce(jsonb_agg(jsonb_build_object('name',r.name,'came',r.came,'booked',r.booked) order by r.n),'[]') from ranked r where r.kind=g.kind and r.n<=20)) from (values('places'),('hosts'),('sources')) g(kind)));
end $$;
revoke all on function public.visit_report(uuid,integer) from public,anon; grant execute on function public.visit_report(uuid,integer) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
