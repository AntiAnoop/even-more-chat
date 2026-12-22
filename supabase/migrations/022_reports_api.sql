-- Reports use the caller's own lead scope. Days follow India time until workspaces have a time zone.
create index leads_created on public.leads(tenant_id,created_at);
create function public.workspace_report(workspace uuid,days integer) returns jsonb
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
   select h.id,h.last_inbound,h.opted_out from crm_fake.threads h join seen s on s.id=h.lead_id where h.tenant_id=workspace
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
  'unanswered',(select count(*) from chats c where not c.opted_out and exists(select from incoming i where i.thread_id=c.id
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

-- Only a fingerprint of each key is stored. The key itself is returned once.
create table public.api_keys(
 tenant_id uuid not null references public.tenants(id), id uuid not null default gen_random_uuid(),
 name text not null check(length(name) between 1 and 60 and name !~ '[[:cntrl:]]'), hint text not null, digest bytea not null unique,
 scopes text[] not null check(cardinality(scopes)>0 and scopes<@array['leads:write','leads:read']),
 created_by uuid not null, created_at timestamptz not null default clock_timestamp(), expires_at timestamptz not null, revoked_at timestamptz,
 last_used_at timestamptz, minute timestamptz, calls integer not null default 0, primary key(tenant_id,id));
alter table public.api_keys enable row level security;
revoke all on public.api_keys from public,anon,authenticated;
create function public.create_api_key(workspace uuid,label text,allow text[],valid_days integer) returns text
language plpgsql security definer set search_path='' as $$
declare secret text:='crm_'||replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
begin
 perform public.require_workspace_owner(workspace);
 if label is null or btrim(label)='' or allow is null or valid_days is null or valid_days not between 1 and 365
   or (select count(*) from public.api_keys where tenant_id=workspace and revoked_at is null and expires_at>clock_timestamp())>=10 then raise invalid_parameter_value; end if;
 insert into public.api_keys(tenant_id,name,hint,digest,scopes,created_by,expires_at)
 values(workspace,btrim(label),right(secret,4),sha256(convert_to(secret,'UTF8')),allow,auth.uid(),clock_timestamp()+make_interval(days=>valid_days));
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'api key created');
 return secret;
end $$;
create function public.list_api_keys(workspace uuid)
returns table(id uuid,name text,hint text,scopes text[],expires_at timestamptz,revoked_at timestamptz,last_used_at timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return query select k.id,k.name,k.hint,k.scopes,k.expires_at,k.revoked_at,k.last_used_at from public.api_keys k where k.tenant_id=workspace order by k.created_at desc limit 50;
end $$;
create function public.revoke_api_key(workspace uuid,key_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 update public.api_keys set revoked_at=clock_timestamp() where tenant_id=workspace and id=key_id and revoked_at is null;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),key_id,'api key revoked');
end $$;
-- Errors are returned, not raised, so refused calls still count towards the limit of 60 a minute.
create function public.check_api_key(secret text,needed text,out workspace uuid,out problem text)
language plpgsql security definer set search_path='' as $$
declare k public.api_keys; now_minute timestamptz:=date_trunc('minute',clock_timestamp());
begin
 select * into k from public.api_keys where digest=sha256(convert_to(coalesce(secret,''),'UTF8')) for update;
 if not found or k.revoked_at is not null or k.expires_at<=clock_timestamp() or not exists(select from public.memberships m
   where m.tenant_id=k.tenant_id and m.user_id=k.created_by and m.active and m.role='owner') then problem:='invalid_key'; return; end if;
 if k.minute=now_minute and k.calls>=60 then problem:='rate_limited'; return; end if;
 update public.api_keys set minute=now_minute,calls=case when k.minute=now_minute then k.calls+1 else 1 end,last_used_at=clock_timestamp() where tenant_id=k.tenant_id and id=k.id;
 if not needed=any(k.scopes) then problem:='not_allowed'; return; end if;
 workspace:=k.tenant_id;
end $$;
-- The caller's own reference makes retries safe. New leads arrive unassigned, without consent.
create function public.api_add_lead(api_key text,reference text,lead_name text,lead_phone text,lead_source text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c record; lead uuid; number text:=nullif(btrim(lead_phone),''); origin text:=coalesce(nullif(btrim(lead_source),''),'API'); prior public.leads;
begin
 select * into c from public.check_api_key(api_key,'leads:write');
 if c.problem is not null then return jsonb_build_object('error',c.problem); end if;
 if reference is null or length(btrim(reference)) not between 1 and 100 or lead_name is null or length(btrim(lead_name)) not between 1 and 100 or lead_name ~ '[[:cntrl:]]'
   or length(origin)>60 or number !~ '^[+][1-9][0-9]{7,14}$' then return jsonb_build_object('error','invalid_input'); end if;
 perform pg_advisory_xact_lock(hashtextextended(c.workspace::text,914));
 lead:=public.stable_id(c.workspace::text||':api:'||btrim(reference));
 select * into prior from public.leads l where l.tenant_id=c.workspace and l.id=lead;
 if found then return jsonb_build_object('status','exists','id',lead); end if;
 if number is not null and exists(select from public.leads l where l.tenant_id=c.workspace and l.phone=number) then return jsonb_build_object('status','duplicate_phone'); end if;
 insert into public.leads(tenant_id,id,name,phone,source) values(c.workspace,lead,btrim(lead_name),number,origin);
 return jsonb_build_object('status','created','id',lead);
end $$;
create function public.api_list_leads(api_key text,after uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c record;
begin
 select * into c from public.check_api_key(api_key,'leads:read');
 if c.problem is not null then return jsonb_build_object('error',c.problem); end if;
 return jsonb_build_object('leads',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select l.id,l.name,l.phone,l.stage,l.source,l.tags,l.created_at,public.consent_state(l.tenant_id,l.id) as consent
   from public.leads l where l.tenant_id=c.workspace and (after is null or l.id>after) order by l.id limit 100) x));
end $$;
revoke all on function public.check_api_key(text,text) from public,anon,authenticated;
revoke all on function public.workspace_report(uuid,integer),public.create_api_key(uuid,text,text[],integer),public.list_api_keys(uuid),public.revoke_api_key(uuid,uuid),
 public.api_add_lead(text,text,text,text,text),public.api_list_leads(text,uuid) from public,anon;
grant execute on function public.workspace_report(uuid,integer),public.create_api_key(uuid,text,text[],integer),public.list_api_keys(uuid),public.revoke_api_key(uuid,uuid) to authenticated;
grant execute on function public.api_add_lead(text,text,text,text,text),public.api_list_leads(text,uuid) to anon,authenticated;
