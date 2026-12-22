create table crm_fake.queue_lanes(
 tenant_id uuid not null references public.tenants(id),
 priority smallint not null,
 last_turn bigint not null default 0,
 primary key(tenant_id,priority)
);
alter table crm_fake.queue_lanes enable row level security;
create sequence crm_fake.turn_counter;
revoke all on crm_fake.queue_lanes from public,anon,authenticated;
revoke all on sequence crm_fake.turn_counter from public,anon,authenticated;
create index lane_candidates on crm_fake.jobs(tenant_id,priority,queued_at,inbound_id)
 where finished_at is null and failed_at is null and attempts<5;

create function crm_fake.ensure_lane() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into crm_fake.queue_lanes(tenant_id,priority) values(new.tenant_id,new.priority) on conflict do nothing;
 return new;
end $$;
revoke all on function crm_fake.ensure_lane() from public,anon,authenticated;
create trigger register_lane after insert on crm_fake.jobs for each row execute function crm_fake.ensure_lane();
insert into crm_fake.queue_lanes(tenant_id,priority)
 select distinct tenant_id,priority from crm_fake.jobs on conflict do nothing;

create or replace function crm_fake.claim_next()
returns table(workspace uuid,job uuid,token uuid)
language plpgsql security definer set search_path='' as $$
declare lane record;
begin
 with stale as (
   select tenant_id,inbound_id from crm_fake.jobs where attempts>=5 and finished_at is null
    and failed_at is null and (leased_until is null or leased_until<=clock_timestamp())
    order by priority,queued_at,inbound_id for update skip locked limit 50
 )
 update crm_fake.jobs j set claim=null,leased_until=null,failure='lease_expired',failed_at=clock_timestamp()
 from stale s where j.tenant_id=s.tenant_id and j.inbound_id=s.inbound_id;

 for lane in select l.tenant_id,l.priority from crm_fake.queue_lanes l
   where exists(select from crm_fake.jobs j where j.tenant_id=l.tenant_id and j.priority=l.priority
     and j.finished_at is null and j.failed_at is null and j.attempts<5 and j.retry_at<=statement_timestamp()
     and (j.leased_until is null or j.leased_until<=statement_timestamp()))
   order by l.priority,l.last_turn,l.tenant_id for update of l skip locked
 loop
   return query
   with candidate as (
     select j.inbound_id from crm_fake.jobs j
     where j.tenant_id=lane.tenant_id and j.priority=lane.priority
      and j.finished_at is null and j.failed_at is null and j.attempts<5 and j.retry_at<=statement_timestamp()
      and (j.leased_until is null or j.leased_until<=statement_timestamp())
     order by j.queued_at,j.inbound_id for update skip locked limit 1
   )
   update crm_fake.jobs j set claim=gen_random_uuid(),leased_until=clock_timestamp()+interval '30 seconds',attempts=attempts+1
   from candidate c where j.tenant_id=lane.tenant_id and j.inbound_id=c.inbound_id
   returning j.tenant_id,j.inbound_id,j.claim;
   if found then
     update crm_fake.queue_lanes set last_turn=nextval('crm_fake.turn_counter')
      where tenant_id=lane.tenant_id and priority=lane.priority;
     return;
   end if;
 end loop;
end $$;