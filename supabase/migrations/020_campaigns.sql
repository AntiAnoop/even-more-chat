-- Templates and simulated campaigns. Nothing here contacts a provider.
create table public.templates(
 tenant_id uuid not null references public.tenants(id), id uuid not null,
 name text not null check(name ~ '^[a-z0-9][a-z0-9_]{0,59}$'), language text not null check(language in ('en','hi','mr','ta','te','bn','gu','kn','ml','pa')),
 category text not null check(category in ('marketing','utility')),
 body text not null check(length(body) between 1 and 1024), samples jsonb not null default '{}',
 state text not null default 'draft' check(state in ('draft','pending','approved','rejected')),
 reason text, submitted_at timestamptz, created_by uuid not null, version integer not null default 0,
 created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create table public.campaigns(
 tenant_id uuid not null references public.tenants(id), id uuid not null,
 name text not null check(length(name) between 1 and 80 and name !~ '[[:cntrl:]]'),
 template_id uuid not null, stage_id uuid, tag text, mapping jsonb not null default '{}' check(jsonb_typeof(mapping)='object'),
 state text not null default 'draft' check(state in ('draft','scheduled','running','paused','completed','cancelled')),
 scheduled_at timestamptz, created_by uuid not null, version integer not null default 0,
 created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id),
 foreign key(tenant_id,template_id) references public.templates(tenant_id,id));
create index campaigns_recent on public.campaigns(tenant_id,created_at desc,id);
create index campaigns_due on public.campaigns(scheduled_at) where state in ('scheduled','running');
create table crm_fake.recipients(
 tenant_id uuid not null, id uuid not null default gen_random_uuid(), campaign_id uuid not null, lead_id uuid not null,
 phone text not null, body text not null, position integer not null,
 state text not null default 'pending' check(state in ('pending','sending','sent','rejected','unknown','skipped','cancelled')),
 reason text, attempt uuid unique, started_at timestamptz, primary key(tenant_id,id), unique(tenant_id,campaign_id,phone),
 check((attempt is null)=(started_at is null)),
 foreign key(tenant_id,campaign_id) references public.campaigns(tenant_id,id),
 foreign key(tenant_id,lead_id) references public.leads(tenant_id,id));
create index recipients_pending on crm_fake.recipients(tenant_id,campaign_id,position) where state='pending';
create index recipients_sending on crm_fake.recipients(started_at) where state='sending';
alter table public.templates enable row level security;
alter table public.campaigns enable row level security;
alter table crm_fake.recipients enable row level security;
revoke all on public.templates,public.campaigns,crm_fake.recipients from public,anon,authenticated;
alter table public.lead_activity drop constraint lead_activity_kind_check,
 add constraint lead_activity_kind_check check(kind in ('created','note','stage','assignment','details','task','consent','campaign'));

-- Owners and managers prepare marketing. Agents and analysts do not.
create function public.require_marketer(workspace uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 perform 1 from public.memberships where tenant_id=workspace and user_id=auth.uid() and active and role in ('owner','manager') for share;
 if not found then raise insufficient_privilege; end if;
end $$;
create function crm_fake.member_sees(w uuid,lead uuid,member uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.leads l join public.memberships v on v.tenant_id=l.tenant_id and v.user_id=member and v.active
   where l.tenant_id=w and l.id=lead and (v.role='owner' or (v.role='manager' and exists(select from public.memberships a
     where a.tenant_id=w and a.user_id=l.assigned and a.active and a.team=v.team))))
$$;

create function crm_fake.template_names(body text) returns text[]
language sql immutable set search_path='' as $$
 select coalesce(array_agg(distinct m[1]),'{}') from regexp_matches(body,'\{\{([a-z_]{1,30})\}\}','g') m
$$;
create function public.save_template(workspace uuid,template uuid,expected integer,template_name text,lang text,kind text,message text,examples jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 if template is null or message is null or btrim(message)='' or regexp_replace(message,'\{\{[a-z_]{1,30}\}\}','','g') ~ '\{\{|\}\}'
   or cardinality(crm_fake.template_names(message))>10 or examples is null or jsonb_typeof(examples)<>'object' or length(examples::text)>2000
 then raise invalid_parameter_value; end if;
 if expected is null then
   insert into public.templates(tenant_id,id,name,language,category,body,samples,created_by)
   values(workspace,template,template_name,lang,kind,btrim(message),examples,auth.uid()) on conflict do nothing;
   if not found and not exists(select from public.templates t where t.tenant_id=workspace and t.id=template and t.state='draft'
     and t.created_by=auth.uid() and t.body=btrim(message) and t.name=template_name) then raise exception 'refresh_required'; end if;
 else
   -- Submitted versions never change.
   update public.templates set name=template_name,language=lang,category=kind,body=btrim(message),samples=examples,version=version+1
   where tenant_id=workspace and id=template and version=expected and state='draft';
   if not found then raise exception 'refresh_required'; end if;
 end if;
end $$;
create function public.submit_template(workspace uuid,template uuid,expected integer) returns void
language plpgsql security definer set search_path='' as $$
declare t public.templates;
begin
 perform public.require_marketer(workspace);
 select * into t from public.templates where tenant_id=workspace and id=template for update;
 if not found or t.version<>expected or t.state<>'draft' then raise exception 'refresh_required'; end if;
 if exists(select from unnest(crm_fake.template_names(t.body)) n where coalesce(btrim(t.samples->>n),'')='') then raise invalid_parameter_value; end if;
 update public.templates set state='pending',submitted_at=clock_timestamp(),version=version+1 where tenant_id=workspace and id=template;
end $$;
create function public.list_templates(workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select t.id,t.name,t.language,t.category,t.body,t.samples,t.state,t.reason,t.version,
   crm_fake.template_names(t.body) as variables from public.templates t where t.tenant_id=workspace order by t.created_at desc,t.id limit 100) x);
end $$;

-- Builds the text in one pass, so a lead's own data can never act as a placeholder.
create function crm_fake.render(body text,mapping jsonb,lead public.leads) returns text
language plpgsql stable set search_path='' as $$
declare parts text[]:=regexp_split_to_array(body,'\{\{[a-z_]{1,30}\}\}'); names text[]; result text:=parts[1]; i integer; rule jsonb; v text;
begin
 select coalesce(array_agg(m[1] order by n),'{}') into names from regexp_matches(body,'\{\{([a-z_]{1,30})\}\}','g') with ordinality r(m,n);
 for i in 1..cardinality(names) loop
   rule:=mapping->names[i];
   v:=case rule->>'from' when 'name' then lead.name when 'text' then rule->>'text' when 'field' then
     case lead.details->>(rule->>'field') when 'true' then 'Yes' when 'false' then 'No' else lead.details->>(rule->>'field') end end;
   v:=btrim(regexp_replace(v,'[[:space:]]+',' ','g'));
   if coalesce(v,'')='' then return null; end if;
   result:=result||left(v,200)||parts[i+1];
 end loop;
 return result;
end $$;
-- One verdict per matching lead. Only 'ready' leads can ever become recipients.
create function crm_fake.audience(w uuid,campaign uuid) returns table(lead_id uuid,lead_name text,phone text,body text,verdict text)
language sql stable set search_path='' as $$
 with matching as (
   select l.id,l.name,l.phone,l.created_at,public.consent_state(l.tenant_id,l.id) as consent,crm_fake.render(t.body,c.mapping,l) as body
   from public.campaigns c join public.templates t on t.tenant_id=c.tenant_id and t.id=c.template_id
   join public.leads l on l.tenant_id=c.tenant_id
   where c.tenant_id=w and c.id=campaign and (c.tag is null or c.tag=any(l.tags))
   and (c.stage_id is null or l.stage=(select s.name from public.pipeline_stages s where s.tenant_id=w and s.id=c.stage_id))
   and crm_fake.member_sees(w,l.id,c.created_by)
 ), judged as (
   select *,case when consent='stopped' then 'opted_out' when phone is null then 'no_phone' when consent<>'granted' then 'no_consent'
     when body is null or length(body)>1024 then 'missing_data' else 'ready' end as first_verdict from matching
 )
 select id,name,phone,body,case when first_verdict='ready' and row_number() over(partition by first_verdict,phone order by created_at,id)>1
   then 'same_phone' else first_verdict end from judged order by created_at,id
$$;

create function public.save_campaign(workspace uuid,campaign uuid,expected integer,title text,template uuid,stage uuid,lead_tag text,variables jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare rule record; label text:=nullif(lower(btrim(lead_tag)),'');
begin
 perform public.require_marketer(workspace);
 if campaign is null or title is null or btrim(title)='' or variables is null or jsonb_typeof(variables)<>'object' or length(variables::text)>8000
   or not exists(select from public.templates t where t.tenant_id=workspace and t.id=template and t.state='approved')
   or (stage is not null and not exists(select from public.pipeline_stages s where s.tenant_id=workspace and s.id=stage))
 then raise invalid_parameter_value; end if;
 for rule in select key,value from jsonb_each(variables) loop
   if jsonb_typeof(rule.value)<>'object' or not coalesce(rule.value->>'from' in ('name','text','field'),false)
     or (rule.value->>'from'='field' and not exists(select from public.lead_fields f where f.tenant_id=workspace and f.id::text=rule.value->>'field'))
   then raise invalid_parameter_value; end if;
 end loop;
 if expected is null then
   insert into public.campaigns(tenant_id,id,name,template_id,stage_id,tag,mapping,created_by)
   values(workspace,campaign,btrim(title),template,stage,label,variables,auth.uid()) on conflict do nothing;
   if not found and not exists(select from public.campaigns c where c.tenant_id=workspace and c.id=campaign and c.created_by=auth.uid()
     and c.state='draft' and c.name=btrim(title) and c.template_id=template and c.mapping=variables
     and c.stage_id is not distinct from stage and c.tag is not distinct from label) then raise exception 'refresh_required'; end if;
 else
   update public.campaigns set name=btrim(title),template_id=template,stage_id=stage,tag=label,mapping=variables,version=version+1
   where tenant_id=workspace and id=campaign and version=expected and state='draft' and created_by=auth.uid();
   if not found then raise exception 'refresh_required'; end if;
 end if;
end $$;

-- A member manages campaigns they created. Owners manage all of them.
create function crm_fake.own_campaign(w uuid,campaign uuid) returns public.campaigns
language plpgsql security definer set search_path='' as $$
declare c public.campaigns;
begin
 perform public.require_marketer(w);
 select * into c from public.campaigns where tenant_id=w and id=campaign for update;
 if not found or (c.created_by<>auth.uid() and not exists(select from public.memberships m
   where m.tenant_id=w and m.user_id=auth.uid() and m.active and m.role='owner')) then raise insufficient_privilege; end if;
 return c;
end $$;
-- Campaigns stop while a fifth of the daily limit remains, so people can still reply.
create function crm_fake.campaign_units(w uuid) returns bigint
language sql stable security definer set search_path='' as $$
 select coalesce((select greatest(0,least(
   p.tenant_units-ceil(p.tenant_units*0.2)-coalesce((select sum(q.reserved+case when q.period=(clock_timestamp() at time zone 'UTC')::date then q.committed else 0 end)
     from crm_fake.quota_windows q where q.resource='outbound' and q.tenant_id=w),0),
   p.global_units-ceil(p.global_units*0.2)-coalesce((select sum(q.reserved+case when q.period=(clock_timestamp() at time zone 'UTC')::date then q.committed else 0 end)
     from crm_fake.quota_windows q where q.resource='outbound' and q.tenant_id is null),0)))::bigint
 from crm_fake.capacity_policy p where p.resource='outbound' and p.effective_at<=clock_timestamp() order by p.effective_at desc limit 1),0)
$$;
create function public.preview_campaign(workspace uuid,campaign uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.campaigns;
begin
 c:=crm_fake.own_campaign(workspace,campaign);
 if c.state<>'draft' then raise exception 'refresh_required'; end if;
 return (with a as materialized(select * from crm_fake.audience(workspace,campaign))
 select jsonb_build_object('version',c.version,'ready',(select count(*) from a where verdict='ready'),'units',crm_fake.campaign_units(workspace),
   'excluded',(select coalesce(jsonb_object_agg(verdict,n),'{}') from (select verdict,count(*) n from a where verdict<>'ready' group by verdict) x),
   'examples',(select coalesce(jsonb_agg(jsonb_build_object('name',lead_name,'body',body)),'[]') from (select * from a where verdict='ready' limit 3) y),
   'digest',(select md5(coalesce(string_agg(lead_id::text||phone||body,'|' order by lead_id),'')) from a where verdict='ready')));
end $$;
-- Confirms exactly the audience and text that were previewed.
create function public.confirm_campaign(workspace uuid,campaign uuid,expected integer,seen text,start_at timestamptz) returns void
language plpgsql security definer set search_path='' as $$
declare c public.campaigns; n integer; actual text;
begin
 c:=crm_fake.own_campaign(workspace,campaign);
 -- A repeated confirmation after a lost response is a success.
 if c.state in ('scheduled','running') and c.version=expected+1 then return; end if;
 if c.state<>'draft' or c.version<>expected or not exists(select from public.templates t
   where t.tenant_id=workspace and t.id=c.template_id and t.state='approved') then raise exception 'refresh_required'; end if;
 if start_at is not null and start_at not between clock_timestamp()-interval '10 minutes' and clock_timestamp()+interval '90 days'
 then raise invalid_parameter_value; end if;
 insert into crm_fake.recipients(tenant_id,campaign_id,lead_id,phone,body,position)
 select workspace,campaign,a.lead_id,a.phone,a.body,row_number() over() from crm_fake.audience(workspace,campaign) a where a.verdict='ready';
 get diagnostics n=row_count;
 if n not between 1 and 200 then raise invalid_parameter_value; end if;
 select md5(string_agg(r.lead_id::text||r.phone||r.body,'|' order by r.lead_id)) into actual
 from crm_fake.recipients r where r.tenant_id=workspace and r.campaign_id=campaign;
 if actual is distinct from seen then raise exception 'refresh_required'; end if;
 update public.campaigns set state='scheduled',scheduled_at=greatest(coalesce(start_at,clock_timestamp()),clock_timestamp()),version=version+1
 where tenant_id=workspace and id=campaign;
end $$;
create function public.control_campaign(workspace uuid,campaign uuid,expected integer,command text) returns void
language plpgsql security definer set search_path='' as $$
declare c public.campaigns:=crm_fake.own_campaign(workspace,campaign); next_state text;
begin
 if command is null or command not in ('pause','resume','cancel') then raise invalid_parameter_value; end if;
 next_state:=case when command='pause' and c.state in ('scheduled','running') then 'paused'
   when command='resume' and c.state='paused' then 'scheduled'
   when command='cancel' and c.state in ('draft','scheduled','running','paused') then 'cancelled' end;
 if next_state is null or c.version<>expected then raise exception 'refresh_required'; end if;
 update public.campaigns set state=next_state,version=version+1 where tenant_id=workspace and id=campaign;
 if command='cancel' then
   update crm_fake.recipients set state='cancelled',reason='campaign_cancelled' where tenant_id=workspace and campaign_id=campaign and state='pending';
 end if;
end $$;
create function public.list_campaigns(workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
   select c.id,c.name,c.state,c.version,c.scheduled_at,c.template_id,c.stage_id,c.tag,c.mapping,t.name as template_name,c.created_by=auth.uid() as mine,
   (select coalesce(jsonb_object_agg(s.state,s.n),'{}') from (select r.state,count(*) n from crm_fake.recipients r
     where r.tenant_id=c.tenant_id and r.campaign_id=c.id group by r.state) s) as counts,
   (select coalesce(jsonb_object_agg(s.reason,s.n),'{}') from (select r.reason,count(*) n from crm_fake.recipients r
     where r.tenant_id=c.tenant_id and r.campaign_id=c.id and r.state='skipped' group by r.reason) s) as skipped
   from public.campaigns c join public.templates t on t.tenant_id=c.tenant_id and t.id=c.template_id
   where c.tenant_id=workspace and (c.created_by=auth.uid() or exists(select from public.memberships m
     where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role='owner'))
   order by c.created_at desc,c.id limit 50) x);
end $$;

-- Trusted simulator only, from here on.
create function crm_fake.review_templates() returns integer
language plpgsql set search_path='' as $$
declare n integer;
begin
 update public.templates set state=case when body like '%/reject%' then 'rejected' else 'approved' end,
   reason=case when body like '%/reject%' then 'Simulated rejection. Copy it, change the text and submit again.' end,version=version+1
 where state='pending';
 get diagnostics n=row_count; return n;
end $$;
create function crm_fake.begin_recipient(w uuid,r uuid) returns table(token uuid,outcome text)
language plpgsql set search_path='' as $$
declare item crm_fake.recipients; c public.campaigns; problem text;
begin
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'capacity_requires_read_committed'; end if;
 -- Same lock as replies, so an opt-out being received is seen before this send.
 perform 1 from crm_fake.numbers where tenant_id=w and enabled order by phone for update;
 if not found then return query select null::uuid,'waiting'; return; end if;
 select p.* into c from public.campaigns p join crm_fake.recipients q on q.tenant_id=p.tenant_id and q.campaign_id=p.id
 where q.tenant_id=w and q.id=r for update of p;
 select * into item from crm_fake.recipients where tenant_id=w and id=r for update;
 if not found or item.state<>'pending' or c.state not in ('scheduled','running') or c.scheduled_at>clock_timestamp() then
   return query select null::uuid,'waiting'; return;
 end if;
 problem:=case when not exists(select from public.leads l where l.tenant_id=w and l.id=item.lead_id and l.phone=item.phone) then 'phone_changed'
   when public.consent_state(w,item.lead_id)='stopped' then 'opted_out'
   when public.consent_state(w,item.lead_id)<>'granted' then 'no_consent'
   when not crm_fake.member_sees(w,item.lead_id,c.created_by) then 'access_changed'
   when not exists(select from public.templates t where t.tenant_id=w and t.id=c.template_id and t.state='approved') then 'template_unavailable' end;
 if problem is not null then
   update crm_fake.recipients set state='skipped',reason=problem where tenant_id=w and id=r;
   return query select null::uuid,'skipped'; return;
 end if;
 perform pg_advisory_xact_lock(7021,hashtext('outbound'));
 if crm_fake.campaign_units(w)<1 or crm_fake.reserve(w,'outbound',r,1)<>'reserved' then
   return query select null::uuid,'limit'; return;
 end if;
 token:=gen_random_uuid(); outcome:='sending';
 update crm_fake.recipients set state='sending',attempt=token,started_at=clock_timestamp() where tenant_id=w and id=r;
 update public.campaigns set state='running' where tenant_id=w and id=c.id and state='scheduled';
 return next;
end $$;
create function crm_fake.finish_recipient(w uuid,r uuid,p_token uuid,result text) returns text
language plpgsql set search_path='' as $$
declare item crm_fake.recipients; resolution text;
begin
 if result is null or result not in ('sent','rejected','unknown') then raise invalid_parameter_value; end if;
 select * into item from crm_fake.recipients where tenant_id=w and id=r for update;
 if not found or p_token is null or p_token is distinct from item.attempt then return 'stale'; end if;
 if item.state=result then return result; end if;
 if item.state not in ('sending','unknown') then return 'conflict'; end if;
 resolution:=case result when 'sent' then 'settled' when 'rejected' then 'released' else 'unknown' end;
 if crm_fake.resolve_capacity(w,'outbound',r,resolution)<>resolution then raise exception 'reservation_mismatch'; end if;
 update crm_fake.recipients set state=result where tenant_id=w and id=r;
 if result='sent' then
   insert into public.lead_activity(tenant_id,lead_id,kind,body)
   select w,item.lead_id,'campaign','Campaign message accepted by simulator: '||name from public.campaigns where tenant_id=w and id=item.campaign_id;
 end if;
 return result;
end $$;
-- Interrupted sends are held as unknown and never sent again.
create function crm_fake.settle_campaigns() returns void
language plpgsql set search_path='' as $$
declare item crm_fake.recipients;
begin
 for item in select * from crm_fake.recipients where state='sending' and started_at<=clock_timestamp()-interval '5 minutes'
   order by started_at,id limit 100 for update skip locked loop
   perform crm_fake.finish_recipient(item.tenant_id,item.id,item.attempt,'unknown');
 end loop;
 update public.campaigns c set state='completed',version=version+1 where c.state in ('scheduled','running') and c.scheduled_at<=clock_timestamp()
 and not exists(select from crm_fake.recipients r where r.tenant_id=c.tenant_id and r.campaign_id=c.id and r.state in ('pending','sending'));
end $$;

revoke all on all functions in schema crm_fake from public,anon,authenticated;
revoke all on function public.require_marketer(uuid) from public,anon,authenticated;
revoke all on function public.save_template(uuid,uuid,integer,text,text,text,text,jsonb),public.submit_template(uuid,uuid,integer),public.list_templates(uuid),
 public.save_campaign(uuid,uuid,integer,text,uuid,uuid,text,jsonb),public.preview_campaign(uuid,uuid),public.confirm_campaign(uuid,uuid,integer,text,timestamptz),
 public.control_campaign(uuid,uuid,integer,text),public.list_campaigns(uuid) from public,anon;
grant execute on function public.save_template(uuid,uuid,integer,text,text,text,text,jsonb),public.submit_template(uuid,uuid,integer),public.list_templates(uuid),
 public.save_campaign(uuid,uuid,integer,text,uuid,uuid,text,jsonb),public.preview_campaign(uuid,uuid),public.confirm_campaign(uuid,uuid,integer,text,timestamptz),
 public.control_campaign(uuid,uuid,integer,text),public.list_campaigns(uuid) to authenticated;
