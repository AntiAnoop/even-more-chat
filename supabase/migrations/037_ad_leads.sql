-- Leads from Meta ad forms, in practice mode. Nothing here calls Meta; a real connection needs P0.
create table crm_fake.ad_forms(
 tenant_id uuid not null references public.tenants(id), id uuid not null,
 name text not null check(length(name) between 1 and 80 and name=btrim(name) and name !~ '[[:cntrl:]]'),
 assignee uuid, enabled boolean not null default true, version integer not null default 0,
 created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
-- One row for each submission Meta reports, with the IDs it gave. No name, phone or answers are kept here.
create table crm_fake.ad_leads(
 tenant_id uuid not null, leadgen text not null check(length(leadgen) between 1 and 100), form_id uuid not null, form_version integer not null, lead_id uuid,
 campaign_id text, campaign text check(length(campaign)<=200), adset_id text, adset text check(length(adset)<=200), ad_id text, ad text check(length(ad)<=200),
 state text not null check(state in ('created','matched','refused')), reason text check(reason in ('form_off','invalid_details','agent_unavailable')),
 submitted_at timestamptz not null, received_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,leadgen), foreign key(tenant_id,form_id) references crm_fake.ad_forms(tenant_id,id),
 foreign key(tenant_id,lead_id) references public.leads(tenant_id,id));
create index ad_leads_lead on crm_fake.ad_leads(tenant_id,lead_id);
create index ad_leads_recent on crm_fake.ad_leads(tenant_id,received_at desc);
alter table crm_fake.ad_forms enable row level security;
alter table crm_fake.ad_leads enable row level security;
revoke all on crm_fake.ad_forms,crm_fake.ad_leads from public,anon,authenticated;
create trigger open_only before insert on crm_fake.ad_forms for each row execute function public.refuse_closed();
create trigger open_only before insert on crm_fake.ad_leads for each row execute function public.refuse_closed();

-- Merging moves the ad history to the kept lead. Erasing unlinks it, and the submission ID stays so a replay cannot bring the person back.
create function crm_fake.release_ad_leads() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update crm_fake.ad_leads set lead_id=nullif(current_setting('crm.merging',true),'')::uuid where tenant_id=old.tenant_id and lead_id=old.id;
 return old;
end $$;
create trigger release_ad_leads before delete on public.leads for each row execute function crm_fake.release_ad_leads();

-- The one way in for a submission. Safe to repeat. It never records marketing permission.
create function crm_fake.receive_ad_lead(w uuid,form uuid,submission text,person text,number text,at timestamptz,origin jsonb) returns text
language plpgsql set search_path='' as $$
declare f crm_fake.ad_forms; target uuid; result text; why text; agent uuid; clean text:=btrim(person); dial text:=nullif(btrim(number),'');
begin
 -- Shared with the lead API, so two arrivals cannot add the same phone twice.
 perform pg_advisory_xact_lock(hashtextextended(w::text,914));
 if exists(select from crm_fake.ad_leads a where a.tenant_id=w and a.leadgen=submission) then return 'exists'; end if;
 select * into f from crm_fake.ad_forms where tenant_id=w and id=form;
 if not found then return 'unknown_form'; end if;
 if not f.enabled then result:='refused'; why:='form_off';
 elsif clean is null or length(clean) not between 1 and 100 or clean ~ '[[:cntrl:]]' or dial !~ '^[+][1-9][0-9]{7,14}$' then result:='refused'; why:='invalid_details';
 else
   select l.id into target from public.leads l where l.tenant_id=w and l.phone=dial order by l.created_at,l.id limit 1;
   if found then
     result:='matched';
     insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,target,'details','Filled in an ad form: '||f.name);
   else
     result:='created'; target:=public.stable_id(w::text||':ad:'||submission);
     if f.assignee is not null then
       select m.user_id into agent from public.memberships m where m.tenant_id=w and m.user_id=f.assignee and m.role='agent' and m.active for share;
       if not found then why:='agent_unavailable'; end if;
     end if;
     insert into public.leads(tenant_id,id,name,phone,source,assigned) values(w,target,clean,dial,'Meta ad',agent);
   end if;
 end if;
 insert into crm_fake.ad_leads(tenant_id,leadgen,form_id,form_version,lead_id,campaign_id,campaign,adset_id,adset,ad_id,ad,state,reason,submitted_at)
 values(w,submission,form,f.version,target,origin->>'campaign_id',left(origin->>'campaign',200),origin->>'adset_id',left(origin->>'adset',200),origin->>'ad_id',left(origin->>'ad',200),result,why,at);
 return result;
end $$;

create function crm_fake.ads_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('at',a.submitted_at,'form',f.name,'campaign',a.campaign,'adset',a.adset,'ad',a.ad) order by a.submitted_at desc,a.leadgen),'[]')
 from crm_fake.ad_leads a join crm_fake.ad_forms f on f.tenant_id=a.tenant_id and f.id=a.form_id where a.tenant_id=w and a.lead_id=lead
$$;
create function public.lead_ads(workspace uuid,lead uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare agent uuid;
begin
 select l.assigned into agent from public.leads l where l.tenant_id=workspace and l.id=lead;
 if not found or not public.verified_member() or not public.visible_lead(workspace,agent) then raise insufficient_privilege; end if;
 return crm_fake.ads_of(workspace,lead);
end $$;

create function public.save_ad_form(workspace uuid,form uuid,label text,agent uuid,active boolean,expected integer) returns void
language plpgsql security definer set search_path='' as $$
declare f crm_fake.ad_forms;
begin
 perform public.require_workspace_owner(workspace);
 if form is null or active is null or label is null or length(btrim(label)) not between 1 and 80 or label ~ '[[:cntrl:]]' then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7037,hashtext(workspace::text));
 select * into f from crm_fake.ad_forms where tenant_id=workspace and id=form for update;
 if agent is not null and agent is distinct from f.assignee then
   perform 1 from public.memberships m where m.tenant_id=workspace and m.user_id=agent and m.role='agent' and m.active for share;
   if not found then raise exception 'refresh_required'; end if;
 end if;
 if f.id is null then
   if expected is not null then raise exception 'refresh_required'; end if;
   if (select count(*) from crm_fake.ad_forms where tenant_id=workspace)>=20 then raise invalid_parameter_value; end if;
   insert into crm_fake.ad_forms(tenant_id,id,name,assignee,enabled,created_by) values(workspace,form,btrim(label),agent,active,auth.uid());
 else
   -- The same request sent twice is not a conflict.
   if f.name=btrim(label) and f.assignee is not distinct from agent and f.enabled=active then return; end if;
   if expected is null or f.version<>expected then raise exception 'refresh_required'; end if;
   update crm_fake.ad_forms set name=btrim(label),assignee=agent,enabled=active,version=version+1 where tenant_id=workspace and id=form;
 end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),form,'ad form saved');
end $$;
create function public.ad_overview(workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return jsonb_build_object(
  'forms',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'assignee',f.assignee,'enabled',f.enabled,'version',f.version,
    'leads',(select count(*) from crm_fake.ad_leads a where a.tenant_id=workspace and a.form_id=f.id and a.state<>'refused')) order by f.created_at,f.id),'[]') from crm_fake.ad_forms f where f.tenant_id=workspace),
  -- People, not submissions. Erased people are no longer counted.
  'campaigns',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select coalesce(a.campaign,'Not reported') as name,count(distinct l.id) as leads,count(distinct l.id) filter(where p.outcome='won') as won
    from crm_fake.ad_leads a join public.leads l on l.tenant_id=a.tenant_id and l.id=a.lead_id join public.pipeline_stages p on p.tenant_id=l.tenant_id and p.name=l.stage
    where a.tenant_id=workspace group by coalesce(a.campaign_id,a.campaign),1 order by 2 desc,1 limit 20) x),
  'recent',(select coalesce(jsonb_agg(to_jsonb(y)),'[]') from (select a.leadgen as id,f.name as form,l.name as lead,a.campaign,a.state,a.reason,a.received_at as at
    from crm_fake.ad_leads a join crm_fake.ad_forms f on f.tenant_id=a.tenant_id and f.id=a.form_id left join public.leads l on l.tenant_id=a.tenant_id and l.id=a.lead_id
    where a.tenant_id=workspace order by a.received_at desc,a.leadgen limit 20) y));
end $$;
-- Practice only: a made-up person fills in the form. A real connection replaces this and calls receive_ad_lead.
create function public.practice_ad_lead(workspace uuid,form uuid,request uuid) returns text
language plpgsql security definer set search_path='' as $$
declare n integer; pick integer; result text;
begin
 perform public.require_workspace_owner(workspace);
 if request is null or (select count(*) from crm_fake.ad_leads a where a.tenant_id=workspace and a.received_at>clock_timestamp()-interval '1 day')>=100 then raise invalid_parameter_value; end if;
 n:=(hashtextextended(request::text,37)&65535)::integer; pick:=n%3+1;
 result:=crm_fake.receive_ad_lead(workspace,form,'practice-'||request,(array['Anika','Rohan','Farah','Dev','Leela'])[n%5+1]||' Practice','+91900'||lpad(n::text,7,'0'),clock_timestamp(),
  jsonb_build_object('campaign_id','practice-c'||pick,'campaign',(array['Admissions 2027','Free campus visit','Scholarship test'])[pick],'adset_id','practice-s'||pick,'adset',(array['Pune, 17 to 21','Parents, 40 to 55','Mumbai, 17 to 21'])[pick],
   'ad_id','practice-a'||pick,'ad',(array['Video, students talking','Photo, main gate','Poster, last date'])[pick]));
 if result='unknown_form' then raise exception 'refresh_required'; end if;
 return result;
end $$;

-- As 034, with the ads a person came from.
create or replace function crm_fake.lead_file(workspace uuid,lead uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare l public.leads;
begin
 select * into l from public.leads where tenant_id=workspace and id=lead;
 if not found then raise insufficient_privilege; end if;
 return jsonb_build_object('exported_at',clock_timestamp(),
  'lead',jsonb_build_object('id',l.id,'name',l.name,'phone',l.phone,'source',l.source,'stage',l.stage,'tags',l.tags,'created_at',l.created_at,
    'details',(select coalesce(jsonb_object_agg(coalesce(f.label,d.key),d.value),'{}') from jsonb_each(l.details) d
      left join public.lead_fields f on f.tenant_id=workspace and f.id::text=d.key)),
  'consent',jsonb_build_object('now',public.consent_state(workspace,lead),'history',(select coalesce(jsonb_agg(jsonb_build_object('at',e.at,'action',e.action,'phone',e.phone,'evidence',e.evidence) order by e.seq),'[]')
    from public.consent_events e where e.tenant_id=workspace and e.lead_id=lead)),
  'activity',(select coalesce(jsonb_agg(jsonb_build_object('at',a.at,'kind',a.kind,'text',a.body) order by a.at,a.id),'[]') from public.lead_activity a where a.tenant_id=workspace and a.lead_id=lead),
  'follow_ups',(select coalesce(jsonb_agg(jsonb_build_object('title',t.title,'due_at',t.due_at,'done_at',t.done_at) order by t.due_at,t.id),'[]') from public.tasks t where t.tenant_id=workspace and t.lead_id=lead),
  'messages',(select coalesce(jsonb_agg(jsonb_build_object('at',m.at,'direction',m.direction,'state',m.state,'text',m.body) order by m.at,m.direction),'[]') from (
    select i.occurred_at as at,'in' as direction,null as state,i.body from crm_fake.threads h join crm_fake.inbound i on i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.body from crm_fake.threads h join crm_fake.outbound_intents o on o.tenant_id=h.tenant_id and o.thread_id=h.id
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.body from crm_fake.outbound_intents o where o.tenant_id=workspace and o.lead_id=lead and o.thread_id is null) m),
  'conversation_notes',(select coalesce(jsonb_agg(jsonb_build_object('at',x.at,'text',x.body) order by x.at,x.id),'[]') from crm_fake.threads h join crm_fake.thread_notes x on x.tenant_id=h.tenant_id and x.thread_id=h.id
    where h.tenant_id=workspace and h.lead_id=lead and x.body is not null),
  'campaigns',(select coalesce(jsonb_agg(jsonb_build_object('campaign',c.name,'at',c.scheduled_at,'state',r.state,'phone',r.phone,'header',crm_fake.template_header(t),'text',r.body,'footer',t.footer) order by c.scheduled_at,r.id),'[]')
    from crm_fake.recipients r join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id
    join public.templates t on t.tenant_id=c.tenant_id and t.id=c.template_id where r.tenant_id=workspace and r.lead_id=lead),
  'ads',crm_fake.ads_of(workspace,lead));
end $$;

revoke all on all functions in schema crm_fake from public,anon,authenticated;
revoke all on function public.lead_ads(uuid,uuid),public.save_ad_form(uuid,uuid,text,uuid,boolean,integer),public.ad_overview(uuid),public.practice_ad_lead(uuid,uuid,uuid) from public,anon;
grant execute on function public.lead_ads(uuid,uuid),public.save_ad_form(uuid,uuid,text,uuid,boolean,integer),public.ad_overview(uuid),public.practice_ad_lead(uuid,uuid,uuid) to authenticated;
