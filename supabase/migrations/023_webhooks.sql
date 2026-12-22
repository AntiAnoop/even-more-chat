-- Outgoing webhooks. Payloads carry IDs only, never names, phone numbers or messages.
-- The signing secret must be readable by the sender, so it stays in the private schema. Move it to a vault before hosting.
create table crm_fake.webhooks(
 tenant_id uuid not null references public.tenants(id), id uuid not null default gen_random_uuid(),
 url text not null, events text[] not null check(cardinality(events)>0 and events<@array['lead.created','lead.stage_changed']),
 secret text not null, old_secret text, old_until timestamptz, enabled boolean not null default true, removed_at timestamptz,
 failures integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create table crm_fake.webhook_deliveries(
 tenant_id uuid not null, id uuid not null default gen_random_uuid(), webhook_id uuid not null, event text not null, payload jsonb not null,
 state text not null default 'pending' check(state in ('pending','sending','delivered','failed')), attempts integer not null default 0,
 next_at timestamptz not null default clock_timestamp(), token uuid, status integer, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,webhook_id) references crm_fake.webhooks(tenant_id,id));
create index webhook_due on crm_fake.webhook_deliveries(next_at) where state in ('pending','sending');
create index webhook_recent on crm_fake.webhook_deliveries(tenant_id,webhook_id,created_at desc);
alter table crm_fake.webhooks enable row level security;
alter table crm_fake.webhook_deliveries enable row level security;
revoke all on crm_fake.webhooks,crm_fake.webhook_deliveries from public,anon,authenticated;

create function crm_fake.capture_webhook() returns trigger language plpgsql security definer set search_path='' as $$
declare name text:=case new.kind when 'created' then 'lead.created' else 'lead.stage_changed' end;
begin
 insert into crm_fake.webhook_deliveries(tenant_id,webhook_id,event,payload)
 select w.tenant_id,w.id,name,jsonb_build_object('type',name,'timestamp',new.at,'data',jsonb_build_object('lead_id',new.lead_id,
   'stage',(select l.stage from public.leads l where l.tenant_id=new.tenant_id and l.id=new.lead_id)))
 from crm_fake.webhooks w where w.tenant_id=new.tenant_id and w.enabled and w.removed_at is null and name=any(w.events);
 return new;
end $$;
create trigger activity_webhook after insert on public.lead_activity for each row when(new.kind in ('created','stage')) execute function crm_fake.capture_webhook();

create function crm_fake.new_webhook_secret() returns text language sql volatile set search_path='' as $$
 select 'whsec_'||encode(sha256(convert_to(gen_random_uuid()::text||gen_random_uuid()::text,'UTF8')),'base64')
$$;
create function public.create_webhook(workspace uuid,address text,wanted text[]) returns text
language plpgsql security definer set search_path='' as $$
declare made text:=crm_fake.new_webhook_secret(); host text:=lower(substring(address from '^https://([^/?#]+)'));
begin
 perform public.require_workspace_owner(workspace);
 -- A first filter only. The sender checks the real network address on every attempt.
 if address is null or length(address)>500 or address ~ '[[:space:][:cntrl:]#\\]' or host is null
   or host !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$' or host ~ '\.(local|localhost|internal|lan|home|arpa)$' or wanted is null
   or (select count(*) from crm_fake.webhooks where tenant_id=workspace and removed_at is null)>=5 then raise invalid_parameter_value; end if;
 insert into crm_fake.webhooks(tenant_id,url,events,secret,created_by) values(workspace,address,wanted,made,auth.uid());
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'webhook created');
 return made;
end $$;
create function public.list_webhooks(workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return (select coalesce(jsonb_agg(jsonb_build_object('id',w.id,'url',w.url,'events',w.events,'enabled',w.enabled,'recent',
   (select coalesce(jsonb_agg(to_jsonb(d)),'[]') from (select x.id,x.event,x.state,x.attempts,x.status,x.created_at from crm_fake.webhook_deliveries x
     where x.tenant_id=w.tenant_id and x.webhook_id=w.id order by x.created_at desc,x.id limit 5) d)) order by w.created_at,w.id),'[]')
  from crm_fake.webhooks w where w.tenant_id=workspace and w.removed_at is null);
end $$;
-- change: on, off or remove. Removing keeps the delivery log but stops everything still waiting.
create function public.change_webhook(workspace uuid,webhook uuid,change text) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 if change is null or change not in ('on','off','remove') then raise invalid_parameter_value; end if;
 update crm_fake.webhooks set enabled=(change='on'),failures=0,removed_at=case when change='remove' then clock_timestamp() end
 where tenant_id=workspace and id=webhook and removed_at is null;
 if not found then raise exception 'refresh_required'; end if;
 if change='remove' then update crm_fake.webhook_deliveries set state='failed',token=null where tenant_id=workspace and webhook_id=webhook and state in ('pending','sending'); end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),webhook,'webhook '||case change when 'remove' then 'removed' else 'turned '||change end);
end $$;
-- Both secrets sign for a day, so the receiver can switch without missing anything.
create function public.rotate_webhook(workspace uuid,webhook uuid) returns text
language plpgsql security definer set search_path='' as $$
declare made text:=crm_fake.new_webhook_secret();
begin
 perform public.require_workspace_owner(workspace);
 update crm_fake.webhooks set old_secret=secret,old_until=clock_timestamp()+interval '24 hours',secret=made where tenant_id=workspace and id=webhook and removed_at is null;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),webhook,'webhook secret changed');
 return made;
end $$;
create function public.retry_webhook(workspace uuid,delivery uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 update crm_fake.webhook_deliveries d set state='pending',attempts=0,next_at=clock_timestamp() from crm_fake.webhooks w
 where d.tenant_id=workspace and d.id=delivery and d.state='failed' and w.tenant_id=d.tenant_id and w.id=d.webhook_id and w.removed_at is null;
 if not found then raise exception 'refresh_required'; end if;
end $$;

-- A lost worker's delivery is retried after two minutes with the same ID, so receivers can ignore repeats.
create function crm_fake.claim_webhook() returns table(workspace uuid,id uuid,token uuid,url text,payload jsonb,secrets text[])
language plpgsql security definer set search_path='' as $$
declare d crm_fake.webhook_deliveries; w crm_fake.webhooks;
begin
 select x.* into d from crm_fake.webhook_deliveries x join crm_fake.webhooks h on h.tenant_id=x.tenant_id and h.id=x.webhook_id
 where x.state in ('pending','sending') and x.next_at<=clock_timestamp() and h.enabled and h.removed_at is null
 order by x.next_at,x.id limit 1 for update of x skip locked;
 if not found then return; end if;
 update crm_fake.webhook_deliveries x set state='sending',attempts=x.attempts+1,token=gen_random_uuid(),next_at=clock_timestamp()+interval '2 minutes'
 where x.tenant_id=d.tenant_id and x.id=d.id returning x.* into d;
 select * into w from crm_fake.webhooks h where h.tenant_id=d.tenant_id and h.id=d.webhook_id;
 return query select d.tenant_id,d.id,d.token,w.url,d.payload,array_remove(array[w.secret,case when w.old_until>clock_timestamp() then w.old_secret end],null);
end $$;
-- result is the HTTP status, or null when there was no usable answer.
create function crm_fake.finish_webhook(workspace uuid,delivery uuid,claim uuid,result integer) returns boolean
language plpgsql security definer set search_path='' as $$
declare d crm_fake.webhook_deliveries; good boolean:=coalesce(result between 200 and 299,false);
begin
 select * into d from crm_fake.webhook_deliveries where tenant_id=workspace and id=delivery and token=claim and state='sending' for update;
 if not found then return false; end if;
 update crm_fake.webhook_deliveries set status=result,token=null,state=case when good then 'delivered' when d.attempts>=6 or result=410 then 'failed' else 'pending' end,
  next_at=clock_timestamp()+(array[interval '1 minute','5 minutes','30 minutes','2 hours','12 hours','12 hours'])[least(d.attempts,6)]
 where tenant_id=workspace and id=delivery;
 -- 410 means the receiver is gone. Twenty failures in a row also turn the webhook off.
 update crm_fake.webhooks set failures=case when good then 0 else failures+1 end,enabled=enabled and (good or (result is distinct from 410 and failures<19))
 where tenant_id=workspace and id=d.webhook_id;
 return true;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
revoke all on function public.create_webhook(uuid,text,text[]),public.list_webhooks(uuid),public.change_webhook(uuid,uuid,text),public.rotate_webhook(uuid,uuid),public.retry_webhook(uuid,uuid) from public,anon;
grant execute on function public.create_webhook(uuid,text,text[]),public.list_webhooks(uuid),public.change_webhook(uuid,uuid,text),public.rotate_webhook(uuid,uuid),public.retry_webhook(uuid,uuid) to authenticated;
