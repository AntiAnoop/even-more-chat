-- Fees of an application (ADR 014, education): the application fee and the course fee, at once or in instalments. They are payments as any other (078).
alter table crm_fake.dues add column application_id uuid, add foreign key(tenant_id,application_id) references crm_fake.applications(tenant_id,id) on delete set null (application_id);
create index dues_application on crm_fake.dues(tenant_id,application_id) where application_id is not null;
-- Somebody who was refused or withdrew is not reminded to pay. What to do with the open fee, people decide.
create function crm_fake.fee_stopped(w uuid,application uuid) returns boolean language sql stable set search_path='' as $$
 select application is not null and exists(select from crm_fake.applications a where a.tenant_id=w and a.id=application and a.state in ('refused','withdrawn'))
$$;
-- What was asked, what came and stayed, and what the course page says, to start from.
create function crm_fake.fees_of(a crm_fake.applications) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('asked',coalesce(sum(d.amount),0),'paid',coalesce(sum(p.paid),0)-coalesce(sum(p.back),0),'left',coalesce(sum(greatest(0,d.amount-p.paid)),0),'late',coalesce(bool_or(d.due_on<crm_fake.today(a.tenant_id) and p.paid<d.amount),false),
  'apply',(select (c.details->>'application_fee')::bigint from crm_fake.items c where c.tenant_id=a.tenant_id and c.id=a.course_id),'course',(select c.price from crm_fake.items c where c.tenant_id=a.tenant_id and c.id=a.course_id))
 from crm_fake.dues d cross join lateral (select crm_fake.due_paid(d.tenant_id,d.id) as paid,(select coalesce(sum(crm_fake.due_paid(r.tenant_id,r.id)),0) from crm_fake.dues r where r.tenant_id=d.tenant_id and r.of_due=d.id and r.cancelled_at is null) as back) p
 where d.tenant_id=a.tenant_id and d.application_id=a.id and d.kind='collect' and d.cancelled_at is null
$$;
create function public.add_fees(workspace uuid,application uuid,plan jsonb) returns void language plpgsql security definer set search_path='' as $$
declare person uuid; a crm_fake.applications;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select x.lead_id into person from crm_fake.applications x where x.tenant_id=workspace and x.id=application;
 if person is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(workspace,person);
 select * into a from crm_fake.applications x where x.tenant_id=workspace and x.id=application for share;
 if a.id is null or a.lead_id<>person or a.state in ('refused','withdrawn') then raise exception 'refresh_required'; end if;
 -- Checks the plan, and accepts the same plan sent again after a lost answer.
 perform public.add_dues(workspace,person,null,plan);
 if exists(select from jsonb_to_recordset(plan) x(id uuid) join crm_fake.dues d on d.tenant_id=workspace and d.id=x.id where d.application_id<>application) then raise exception 'refresh_required'; end if;
 update crm_fake.dues d set application_id=application from jsonb_to_recordset(plan) x(id uuid) where d.tenant_id=workspace and d.id=x.id and d.application_id is null;
end $$;
revoke all on function public.add_fees(uuid,uuid,jsonb) from public,anon; grant execute on function public.add_fees(uuid,uuid,jsonb) to authenticated;
-- As in 078, 079 and 086, with the application.
create or replace function crm_fake.due_row(d crm_fake.dues) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',d.id,'version',d.version,'lead_id',d.lead_id,'lead_name',l.name,'kind',d.kind,'of_due',d.of_due,'deal',d.deal_id,'for',coalesce(b.title,(select a.student||' · '||c.name from crm_fake.applications a join crm_fake.items c on c.tenant_id=a.tenant_id and c.id=a.course_id where a.tenant_id=d.tenant_id and a.id=d.application_id)),'application',d.application_id,'title',d.title,'amount',d.amount,'paid',p.paid,'due_on',d.due_on,
  'refunds',(select coalesce(sum(r.amount),0) from crm_fake.dues r where r.tenant_id=d.tenant_id and r.of_due=d.id and r.cancelled_at is null),
  'state',case when d.cancelled_at is not null then 'cancelled' when p.paid>=d.amount then 'paid' when d.due_on<crm_fake.today(d.tenant_id) then 'overdue' when p.paid>0 then 'part' else 'pending' end,
  'code',q.code,'sent_at',q.sent_at,'claimed',p.paid<d.amount and q.claimed_at is not null,'old_id',p.paid<d.amount and q.sent_at is not null and q.vpa is distinct from a.vpa)
 from public.leads l cross join lateral (select crm_fake.due_paid(d.tenant_id,d.id) as paid) p left join public.deals b on b.tenant_id=d.tenant_id and b.id=d.deal_id left join crm_fake.payment_accounts a on a.tenant_id=d.tenant_id
 left join lateral (select x.* from crm_fake.payment_requests x where x.tenant_id=d.tenant_id and x.due_id=d.id order by x.created_at desc,x.id limit 1) q on true
 where l.tenant_id=d.tenant_id and l.id=d.lead_id
$$;
create or replace function crm_fake.application_row(a crm_fake.applications) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'version',a.version,'lead',a.lead_id,'lead_name',l.name,'course',a.course_id,'course_name',c.name,'batch',a.batch_id,'batch_name',b.name,'student',a.student,'parent',a.parent,'parent_phone',a.parent_phone,'state',a.state,'papers',crm_fake.papers_of(a),'fees',crm_fake.fees_of(a),'changed_at',a.changed_at)
 from public.leads l join crm_fake.items c on c.tenant_id=a.tenant_id and c.id=a.course_id left join crm_fake.items b on b.tenant_id=a.tenant_id and b.id=a.batch_id where l.tenant_id=a.tenant_id and l.id=a.lead_id
$$;
create or replace function crm_fake.payment_over(w uuid,event uuid) returns boolean language sql stable set search_path='' as $$
 select coalesce((select case when v.entry_id is not null then exists(select from crm_fake.payment_entries u where u.tenant_id=w and u.undoes=v.entry_id)
   else d.cancelled_at is not null or d.due_on<>v.due_on or crm_fake.due_paid(w,d.id)>=d.amount or crm_fake.due_claimed(w,d.id) or crm_fake.fee_stopped(w,d.application_id) or not crm_fake.section_on(w,'payments') or not exists(select from crm_fake.payment_accounts a where a.tenant_id=w and a.enabled) end
  from crm_fake.payment_events v join crm_fake.dues d on d.tenant_id=v.tenant_id and d.id=v.due_id where v.tenant_id=w and v.id=event),false)
$$;
create or replace function crm_fake.payment_reminders(moment timestamptz default clock_timestamp()) returns integer language plpgsql set search_path='' as $$
declare c record; d crm_fake.dues; n integer:=0;
begin
 for c in select x.tenant_id,x.id,x.lead_id,z.today,s.stage from crm_fake.dues x join public.tenants t on t.id=x.tenant_id and t.closed_at is null
   cross join lateral (select (moment at time zone t.time_zone)::date as today,extract(hour from moment at time zone t.time_zone) as hour) z
   cross join lateral (select case when x.due_on=z.today then 'today' when x.due_on>z.today then 'soon' else 'overdue' end as stage,case when x.due_on=z.today then x.due_on when x.due_on>z.today then x.due_on-3 else x.due_on+1 end as begins) s
   where x.cancelled_at is null and x.kind='collect' and x.due_on between (moment at time zone 'UTC')::date-8 and (moment at time zone 'UTC')::date+4 and z.hour between 9 and 19 and z.today between s.begins and s.begins+6 and x.dated_on<s.begins
   and (x.told is distinct from s.stage or x.told_for is distinct from x.due_on) and crm_fake.due_paid(x.tenant_id,x.id)<x.amount and not crm_fake.due_claimed(x.tenant_id,x.id) and not crm_fake.fee_stopped(x.tenant_id,x.application_id)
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
revoke all on all functions in schema crm_fake from public,anon,authenticated;
