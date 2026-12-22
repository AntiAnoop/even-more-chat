alter table crm_fake.jobs
 add column claim uuid,
 add column leased_until timestamptz,
 add column attempts int not null default 0,
 add column finished_at timestamptz,
 add constraint lease_pair check ((claim is null)=(leased_until is null));
create index pending_jobs on crm_fake.jobs(priority,queued_at,inbound_id) where finished_at is null;
create table crm_fake.threads(
 tenant_id uuid not null, id uuid not null default gen_random_uuid(),
 phone uuid not null, contact uuid not null,
 last_inbound timestamptz not null, opted_out boolean not null default false,
 primary key(tenant_id,id), unique(tenant_id,phone,contact),
 foreign key(tenant_id,phone) references crm_fake.numbers(tenant_id,phone)
);
create table crm_fake.messages(
 tenant_id uuid not null, thread_id uuid not null, inbound_id uuid not null,
 primary key(tenant_id,inbound_id),
 foreign key(tenant_id,thread_id) references crm_fake.threads(tenant_id,id),
 foreign key(tenant_id,inbound_id) references crm_fake.inbound(tenant_id,id)
);
alter table crm_fake.threads enable row level security;
alter table crm_fake.messages enable row level security;
revoke all on crm_fake.threads,crm_fake.messages from public,anon,authenticated;

create function crm_fake.claim_next()
returns table(workspace uuid,job uuid,token uuid)
language sql security definer set search_path='' as $$
 with candidate as (
 select tenant_id,inbound_id from crm_fake.jobs
 where finished_at is null and (leased_until is null or leased_until<=clock_timestamp())
 order by priority,queued_at,inbound_id for update skip locked limit 1
 )
 update crm_fake.jobs j set claim=gen_random_uuid(),leased_until=clock_timestamp()+interval '30 seconds',attempts=attempts+1
 from candidate c where j.tenant_id=c.tenant_id and j.inbound_id=c.inbound_id
 returning j.tenant_id,j.inbound_id,j.claim
$$;
create function crm_fake.finish(workspace uuid,job uuid,token uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare e crm_fake.inbound; conversation uuid;
begin
 perform 1 from crm_fake.jobs where tenant_id=workspace and inbound_id=job and claim=token
 and leased_until>clock_timestamp() and finished_at is null for update;
 if not found then return false; end if;
 select * into strict e from crm_fake.inbound where tenant_id=workspace and id=job;
 insert into crm_fake.threads as t(tenant_id,phone,contact,last_inbound,opted_out)
 values(workspace,e.phone,e.contact,least(e.occurred_at,e.received_at),e.kind='opt_out')
 on conflict(tenant_id,phone,contact) do update set
 last_inbound=greatest(t.last_inbound,excluded.last_inbound),
 opted_out=t.opted_out or excluded.opted_out returning id into conversation;
 insert into crm_fake.messages(tenant_id,thread_id,inbound_id) values(workspace,conversation,job);
 update crm_fake.jobs set finished_at=clock_timestamp(),claim=null,leased_until=null
 where tenant_id=workspace and inbound_id=job and claim=token and leased_until>clock_timestamp();
 if not found then raise exception 'lease_expired'; end if;
 return true;
end $$;
revoke all on function crm_fake.claim_next(),crm_fake.finish(uuid,uuid,uuid) from public,anon,authenticated;