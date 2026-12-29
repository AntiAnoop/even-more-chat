-- A reminder made at the same moment as a change was missed when old news was stopped, so it could still go out (found by at-once.mjs).
-- Now both take the phone line first: a change waits for a reminder being written and then stops it, and a reminder skips a workspace that is busy until the next round.
create function crm_fake.take_line(w uuid) returns boolean language plpgsql set search_path='' as $$
declare held integer;
begin
 select count(*) into held from (select 1 from crm_fake.numbers n where n.tenant_id=w order by n.phone for update skip locked) x;
 return held=(select count(*) from crm_fake.numbers n where n.tenant_id=w);
end $$;
create or replace function crm_fake.paper_reminders(moment timestamptz default clock_timestamp()) returns integer language plpgsql set search_path='' as $$
declare c record; a crm_fake.applications; n integer:=0;
begin
 for c in select x.tenant_id,x.id,x.lead_id,x.version,x.waiting_since,s.turn from crm_fake.applications x join public.tenants t on t.id=x.tenant_id and t.closed_at is null
   cross join lateral (select (moment at time zone t.time_zone)::date-(x.waiting_since at time zone t.time_zone)::date as days,extract(hour from moment at time zone t.time_zone) as hour) z
   cross join lateral (select case when z.days between 3 and 6 then 1 when z.days between 7 and 13 then 2 else 0 end as turn) s
   where x.state in ('applied','documents') and x.waiting_since between moment-interval '15 days' and moment-interval '2 days' and z.hour between 9 and 19 and s.turn>x.reminded
   and crm_fake.section_on(x.tenant_id,'applications') and crm_fake.missing_papers(x) is not null order by x.waiting_since,x.id limit 100 loop
   continue when not crm_fake.take_line(c.tenant_id);
   perform 1 from public.leads l where l.tenant_id=c.tenant_id and l.id=c.lead_id for no key update skip locked;
   continue when not found;
   select * into a from crm_fake.applications x where x.tenant_id=c.tenant_id and x.id=c.id and x.lead_id=c.lead_id and x.version=c.version and x.waiting_since=c.waiting_since and x.reminded<c.turn for update skip locked;
   continue when not found;
   update crm_fake.applications x set reminded=c.turn where x.tenant_id=a.tenant_id and x.id=a.id;
   perform crm_fake.application_happened(a,'papers'); n:=n+1;
 end loop;
 return n;
end $$;
create or replace function crm_fake.payment_reminders(moment timestamptz default clock_timestamp()) returns integer language plpgsql set search_path='' as $$
declare c record; d crm_fake.dues; n integer:=0;
begin
 for c in select x.tenant_id,x.id,x.lead_id,z.today,s.stage from crm_fake.dues x join public.tenants t on t.id=x.tenant_id and t.closed_at is null
   cross join lateral (select (moment at time zone t.time_zone)::date as today,extract(hour from moment at time zone t.time_zone) as hour) z
   cross join lateral (select case when x.due_on=z.today then 'today' when x.due_on>z.today then 'soon' else 'overdue' end as stage,case when x.due_on=z.today then x.due_on when x.due_on>z.today then x.due_on-3 else x.due_on+1 end as begins) s
   where x.cancelled_at is null and x.kind='collect' and x.due_on between (moment at time zone 'UTC')::date-8 and (moment at time zone 'UTC')::date+4 and z.hour between 9 and 19 and z.today between s.begins and s.begins+6 and x.dated_on<s.begins
   and (x.told is distinct from s.stage or x.told_for is distinct from x.due_on) and crm_fake.due_paid(x.tenant_id,x.id)<x.amount and not crm_fake.due_claimed(x.tenant_id,x.id) and not crm_fake.fee_stopped(x.tenant_id,x.application_id) and not crm_fake.order_stopped(x.tenant_id,x.order_id)
   and crm_fake.section_on(x.tenant_id,'payments') and exists(select from crm_fake.payment_accounts a where a.tenant_id=x.tenant_id and a.enabled) order by x.due_on,x.id limit 100 loop
   continue when not crm_fake.take_line(c.tenant_id);
   perform 1 from public.leads l where l.tenant_id=c.tenant_id and l.id=c.lead_id for no key update skip locked;
   continue when not found;
   select * into d from crm_fake.dues x where x.tenant_id=c.tenant_id and x.id=c.id and x.lead_id=c.lead_id and x.cancelled_at is null and (x.told is distinct from c.stage or x.told_for is distinct from x.due_on) for update skip locked;
   continue when not found or c.stage<>case when d.due_on=c.today then 'today' when d.due_on>c.today then 'soon' else 'overdue' end or crm_fake.due_paid(d.tenant_id,d.id)>=d.amount or crm_fake.due_claimed(d.tenant_id,d.id);
   update crm_fake.dues x set told=c.stage,told_for=x.due_on where x.tenant_id=d.tenant_id and x.id=d.id;
   perform crm_fake.payment_happened(d,c.stage,null); n:=n+1;
 end loop;
 return n;
end $$;
create or replace function crm_fake.pass_reminders(moment timestamptz default clock_timestamp()) returns integer language plpgsql set search_path='' as $$
declare c record; p crm_fake.passes; n integer:=0;
begin
 for c in select x.tenant_id,x.id,x.lead_id,s.stage from crm_fake.passes x join public.tenants t on t.id=x.tenant_id and t.closed_at is null
   cross join lateral (select (moment at time zone t.time_zone)::date as today,extract(hour from moment at time zone t.time_zone) as hour) z
   cross join lateral (select case when x.ends_on=z.today then 'last' when x.ends_on>z.today then 'soon' else 'ended' end as stage,case when x.ends_on=z.today then x.ends_on when x.ends_on>z.today then x.ends_on-7 else x.ends_on+1 end as begins) s
   where x.cancelled_at is null and x.ends_on between (moment at time zone 'UTC')::date-8 and (moment at time zone 'UTC')::date+8 and z.hour between 9 and 19 and z.today between s.begins and s.begins+6
   and (x.created_at at time zone t.time_zone)::date<=s.begins and x.told is distinct from s.stage and not crm_fake.renewed(x) and crm_fake.section_on(x.tenant_id,'memberships') order by x.ends_on,x.id limit 100 loop
   continue when not crm_fake.take_line(c.tenant_id);
   perform 1 from public.leads l where l.tenant_id=c.tenant_id and l.id=c.lead_id for no key update skip locked;
   continue when not found;
   update crm_fake.passes x set told=c.stage where x.tenant_id=c.tenant_id and x.id=c.id and x.lead_id=c.lead_id and x.cancelled_at is null and x.told is distinct from c.stage and not crm_fake.renewed(x) returning * into p;
   continue when not found;
   perform crm_fake.pass_happened(p,c.stage); n:=n+1;
 end loop;
 return n;
end $$;
create or replace function crm_fake.visit_reminders() returns integer language plpgsql set search_path='' as $$
declare a crm_fake.visits; n integer:=0;
begin
 for a in select x.* from crm_fake.visits x join public.tenants t on t.id=x.tenant_id and t.closed_at is null where x.state='planned' and x.starts>clock_timestamp() and x.starts<=clock_timestamp()+interval '72 hours'
   and x.starts<=clock_timestamp()+make_interval(hours=>(crm_fake.visit_rules(x.tenant_id)).remind_hours) and x.reminded is distinct from x.starts order by x.starts,x.id limit 200 for update of x skip locked loop
   continue when not crm_fake.take_line(a.tenant_id);
   update crm_fake.visits x set reminded=x.starts where x.tenant_id=a.tenant_id and x.id=a.id;
   if a.set_at<a.starts-make_interval(hours=>(crm_fake.visit_rules(a.tenant_id)).remind_hours) then perform crm_fake.visit_happened(a,'soon'); n:=n+1; end if;
 end loop;
 return n;
end $$;
create or replace function crm_fake.comeback_reminders(moment timestamptz default clock_timestamp()) returns integer language plpgsql set search_path='' as $$
declare a crm_fake.visits; n integer:=0;
begin
 for a in select x.* from crm_fake.visits x join public.tenants t on t.id=x.tenant_id and t.closed_at is null cross join lateral (select moment at time zone t.time_zone as at) z
   where x.back_on between (moment at time zone 'UTC')::date-7 and (moment at time zone 'UTC')::date+1 and x.back_on between z.at::date-6 and z.at::date and extract(hour from z.at) between 9 and 19
   and x.back_told is distinct from x.back_on and crm_fake.wanted_back(x) and crm_fake.section_on(x.tenant_id,'visits') order by x.back_on,x.id limit 200 for update of x skip locked loop
   continue when not crm_fake.take_line(a.tenant_id);
   update crm_fake.visits x set back_told=x.back_on where x.tenant_id=a.tenant_id and x.id=a.id;
   perform crm_fake.visit_happened(a,'back'); n:=n+1;
 end loop;
 return n;
end $$;
create or replace function crm_fake.stop_application(w uuid,application uuid,only_papers boolean default false) returns void language plpgsql set search_path='' as $$
begin
 perform 1 from crm_fake.numbers n where n.tenant_id=w order by n.phone for update;
 perform crm_fake.end_event_runs(w,v.id,'application_changed') from (select x.id from crm_fake.application_events x where x.tenant_id=w and x.application_id=application and (x.kind='papers' or not only_papers) order by x.at,x.id) v;
end $$;
create or replace function crm_fake.stop_pass(w uuid,pass uuid) returns void language plpgsql set search_path='' as $$
begin
 perform 1 from crm_fake.numbers n where n.tenant_id=w order by n.phone for update;
 perform crm_fake.end_event_runs(w,v.id,'membership_changed') from (select x.id from crm_fake.pass_events x where x.tenant_id=w and x.pass_id=pass order by x.at,x.id) v;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
