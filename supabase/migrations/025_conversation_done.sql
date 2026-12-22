-- A conversation can be marked done. Any new customer message opens it again.
alter table crm_fake.threads add column done_at timestamptz;
create function crm_fake.reopen_thread() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update crm_fake.threads set done_at=null where tenant_id=new.tenant_id and id=new.thread_id and done_at is not null;
 return new;
end $$;
create trigger message_reopens after insert on crm_fake.messages for each row execute function crm_fake.reopen_thread();

-- seen is the latest message time the member was looking at, so an unread message is never marked done.
create function public.finish_conversation(workspace uuid,thread uuid,seen timestamptz,done boolean) returns void
language plpgsql security definer set search_path='' as $$
declare latest timestamptz;
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if done is null or seen is null then raise invalid_parameter_value; end if;
 select last_inbound into latest from crm_fake.threads where tenant_id=workspace and id=thread for update;
 if done and latest<>seen then raise exception 'refresh_required'; end if;
 update crm_fake.threads set done_at=case when done then coalesce(done_at,clock_timestamp()) end where tenant_id=workspace and id=thread;
end $$;

-- As 016, with the status, and open conversations first.
drop function public.demo_inbox(uuid);
create function public.demo_inbox(workspace uuid)
returns table(thread_id uuid,lead_name text,last_inbound timestamptz,opted_out boolean,preview text,done boolean)
language sql stable security definer set search_path='' as $$
 select h.id,l.name,h.last_inbound,h.opted_out or exists(
   select from crm_fake.inbound i where i.tenant_id=h.tenant_id and i.phone=h.phone
   and i.contact=h.contact and i.kind='opt_out'),latest.preview,h.done_at is not null
 from crm_fake.threads h
 join public.memberships v on v.tenant_id=h.tenant_id and v.user_id=auth.uid() and v.active
 left join public.leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id
 left join lateral (
   select left(i.body,160) as preview from crm_fake.messages m
   join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
   where m.tenant_id=h.tenant_id and m.thread_id=h.id and i.phone=h.phone and i.contact=h.contact
   order by least(i.occurred_at,i.received_at) desc,i.id limit 1
 ) latest on true
 where h.tenant_id=workspace and v.role in ('owner','manager','agent')
 and public.visible_lead(h.tenant_id,l.assigned)
 order by (h.done_at is not null),h.last_inbound desc,h.id limit 50
$$;
-- As 022, but a conversation marked done is not waiting for a reply.
create or replace function public.workspace_report(workspace uuid,days integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v public.memberships; since timestamptz; first_day date;
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 select * into v from public.memberships where tenant_id=workspace and user_id=auth.uid() and active;
 if not found then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 first_day:=(clock_timestamp() at time zone 'Asia/Kolkata')::date-(days-1);
 since:=first_day::timestamp at time zone 'Asia/Kolkata';
 return (with seen as materialized(
   select l.id,l.source,l.assigned,l.created_at,l.stage,p.outcome from public.leads l
   join public.pipeline_stages p on p.tenant_id=l.tenant_id and p.name=l.stage
   where l.tenant_id=workspace and public.visible_lead(l.tenant_id,l.assigned)
 ), fresh as (select * from seen where created_at>=since)
 , chats as materialized(
   select h.id,h.last_inbound,h.opted_out,h.done_at from crm_fake.threads h join seen s on s.id=h.lead_id where h.tenant_id=workspace
 ), human as materialized(
   select o.thread_id,o.created_by,o.created_at as at,lag(o.created_at) over(partition by o.thread_id order by o.created_at) as previous
   from crm_fake.outbound_intents o join chats c on c.id=o.thread_id
   where o.tenant_id=workspace and o.created_by is not null and o.state<>'cancelled'
 ), incoming as materialized(
   select m.thread_id,least(i.occurred_at,i.received_at) as at from crm_fake.messages m join chats c on c.id=m.thread_id
   join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id where m.tenant_id=workspace and i.kind='text'
 ), answered as (
   -- From the first unanswered customer message to the next reply by a person.
   select extract(epoch from h.at-(select min(i.at) from incoming i where i.thread_id=h.thread_id and i.at<=h.at and (h.previous is null or i.at>h.previous)))/60 as minutes
   from human h where h.at>=since)
 select jsonb_build_object(
  'added',(select count(*) from fresh),'won',(select count(*) from fresh where outcome='won'),'total',(select count(*) from seen),
  'daily',(select jsonb_agg(jsonb_build_object('day',d::date,'n',(select count(*) from fresh f where (f.created_at at time zone 'Asia/Kolkata')::date=d::date)) order by d)
    from generate_series(first_day::timestamp,(first_day+days-1)::timestamp,interval '1 day') d),
  'stages',(select coalesce(jsonb_agg(jsonb_build_object('name',p.name,'n',(select count(*) from seen s where s.stage=p.name)) order by p.position,p.id),'[]') from public.pipeline_stages p where p.tenant_id=workspace),
  'sources',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select coalesce(source,'Not set') as name,count(*) as n,count(*) filter(where outcome='won') as won from fresh group by 1 order by 2 desc,1 limit 10) x),
  'replies',(select count(*) from human where at>=since),'median_minutes',(select round(percentile_cont(0.5) within group(order by minutes)::numeric,1) from answered where minutes is not null),
  'unanswered',(select count(*) from chats c where not c.opted_out and c.done_at is null and exists(select from incoming i where i.thread_id=c.id
    and i.at>coalesce((select max(h.at) from human h where h.thread_id=c.id),'-infinity'))),
  'overdue',(select count(*) from public.tasks t join seen s on s.id=t.lead_id where t.tenant_id=workspace and t.done_at is null and t.due_at<clock_timestamp()),
  'members',case when v.role in ('owner','manager') then (select coalesce(jsonb_agg(to_jsonb(y) order by y.name),'[]') from (
    select u.email::text as name,(select count(*) from seen s where s.assigned=m.user_id) as leads,(select count(*) from human h where h.created_by=m.user_id and h.at>=since) as replies,
     (select count(*) from fresh s where s.assigned=m.user_id and s.outcome='won') as won
    from public.memberships m join auth.users u on u.id=m.user_id where m.tenant_id=workspace and m.active and m.role='agent' and (v.role='owner' or m.team=v.team) limit 100) y) end,
  'campaigns',case when v.role in ('owner','manager') then (select coalesce(jsonb_object_agg(state,n),'{}') from (select r.state,count(*) n from crm_fake.recipients r
    join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id where r.tenant_id=workspace and c.scheduled_at>=since and (v.role='owner' or c.created_by=v.user_id) group by r.state) z) end,
  'automations',case when v.role in ('owner','manager') then (select coalesce(jsonb_object_agg(state,n),'{}') from (select r.state,count(*) n from crm_fake.runs r
    join public.workflows f on f.tenant_id=r.tenant_id and f.id=r.workflow_id where r.tenant_id=workspace and r.started_at>=since and (v.role='owner' or f.created_by=v.user_id) group by r.state) z) end));
end $$;

revoke all on function crm_fake.reopen_thread() from public,anon,authenticated;
revoke all on function public.finish_conversation(uuid,uuid,timestamptz,boolean),public.demo_inbox(uuid) from public,anon;
grant execute on function public.finish_conversation(uuid,uuid,timestamptz,boolean),public.demo_inbox(uuid) to authenticated;
