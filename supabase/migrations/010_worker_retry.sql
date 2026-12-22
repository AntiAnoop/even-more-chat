alter table crm_fake.jobs
 add column retry_at timestamptz not null default now(),
 add column failed_at timestamptz,
 add column failure text check(failure in ('lease_expired','processing_error')),
 add constraint failed_idle check(failed_at is null or (claim is null and finished_at is null));

create function crm_fake.renew(workspace uuid,job uuid,token uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 update crm_fake.jobs set leased_until=clock_timestamp()+interval '30 seconds'
 where tenant_id=workspace and inbound_id=job and claim=token and leased_until>clock_timestamp();
 return found;
end $$;

create function crm_fake.fail_job(workspace uuid,job uuid,token uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 update crm_fake.jobs set claim=null,leased_until=null,failure='processing_error',
 retry_at=clock_timestamp()+make_interval(secs=>power(2,least(attempts,5))),
 failed_at=case when attempts>=5 then clock_timestamp() end
 where tenant_id=workspace and inbound_id=job and claim=token and leased_until>clock_timestamp();
 return found;
end $$;
revoke all on function crm_fake.renew(uuid,uuid,uuid),crm_fake.fail_job(uuid,uuid,uuid) from public,anon,authenticated;

create or replace function crm_fake.claim_next()
returns table(workspace uuid,job uuid,token uuid)
language plpgsql security definer set search_path='' as $$
begin
 with stale as (
   select tenant_id,inbound_id from crm_fake.jobs where attempts>=5 and finished_at is null
    and failed_at is null and (leased_until is null or leased_until<=clock_timestamp())
    order by priority,queued_at,inbound_id for update skip locked limit 50
 )
 update crm_fake.jobs j set claim=null,leased_until=null,failure='lease_expired',failed_at=clock_timestamp()
 from stale s where j.tenant_id=s.tenant_id and j.inbound_id=s.inbound_id;
 return query
 with candidate as (
   select tenant_id,inbound_id from crm_fake.jobs
   where finished_at is null and failed_at is null and attempts<5 and retry_at<=clock_timestamp()
   and (leased_until is null or leased_until<=clock_timestamp())
   order by priority,queued_at,inbound_id for update skip locked limit 1
 )
 update crm_fake.jobs j set claim=gen_random_uuid(),leased_until=clock_timestamp()+interval '30 seconds',attempts=attempts+1
 from candidate c where j.tenant_id=c.tenant_id and j.inbound_id=c.inbound_id
 returning j.tenant_id,j.inbound_id,j.claim;
end $$;