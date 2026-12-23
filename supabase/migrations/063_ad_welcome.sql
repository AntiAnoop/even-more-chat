-- Permission asked on an ad form, and a welcome template for the people who said yes. Practice mode still.
-- A decision made by a form has no person behind it. It says so, and keeps the moment the customer answered.
alter table public.consent_events alter column actor drop not null,
 add column source text not null default 'person' check(source in ('person','ad_form')), add column said_at timestamptz,
 add constraint consent_actor check(case source when 'person' then actor is not null and said_at is null else actor is null and said_at is not null end);

-- permission: {"question":"...","answers":["Yes"]}. welcome: the automation made from the Meta ads page, and the request that made it.
alter table crm_fake.ad_forms add column permission jsonb check(jsonb_typeof(permission->'question')='string' and jsonb_typeof(permission->'answers')='array'),
 add column welcome uuid, add column welcome_request uuid, add foreign key(tenant_id,welcome) references public.workflows(tenant_id,id);
-- What became of the answer. refused_by: a fingerprint of the number that gave another answer than yes, so that a yes from before cannot count later.
alter table crm_fake.ad_leads add column permission text check(permission in ('given','withdrawn','declined','unanswered','unclear','stopped','older','no_phone')), add column refused_by bytea;
create index ad_leads_refused on crm_fake.ad_leads(tenant_id,refused_by) where refused_by is not null;

-- As 037. Erasing also removes the fingerprint of the number.
create or replace function crm_fake.release_ad_leads() returns trigger language plpgsql security definer set search_path='' as $$
declare kept uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 update crm_fake.ad_leads set lead_id=kept where tenant_id=old.tenant_id and lead_id=old.id;
 -- A no belongs to the number. It stays while anybody else here has that number.
 if kept is null and old.phone is not null and not exists(select from public.leads l where l.tenant_id=old.tenant_id and l.phone=old.phone and l.id<>old.id) then
   update crm_fake.ad_leads set refused_by=null where tenant_id=old.tenant_id and refused_by=crm_fake.number_digest(old.tenant_id,old.phone);
 end if;
 return old;
end $$;

-- Capitals and outer spaces do not matter. Nothing else is overlooked.
create function crm_fake.plain_answer(words text) returns text language sql immutable set search_path='' as $$
 select lower(btrim(words,E' \t\r\n'||chr(160)))
$$;
-- yes, other, unanswered or unclear. Null when the form does not ask.
create function crm_fake.form_answer(asks jsonb,replies jsonb) returns text language plpgsql immutable set search_path='' as $$
declare said jsonb:=replies->(asks->>'question'); words text;
begin
 if asks is null then return null; end if;
 if said is null or said='null' then return 'unanswered'; end if;
 -- Several answers at once, or a long text, is not a clear answer.
 if jsonb_typeof(said)<>'string' or length(said#>>'{}')>200 then return 'unclear'; end if;
 words:=crm_fake.plain_answer(said#>>'{}');
 if words='' then return 'unanswered'; end if;
 return case when exists(select from jsonb_array_elements_text(asks->'answers') a where crm_fake.plain_answer(a)=words) then 'yes' else 'other' end;
end $$;
-- Checks and tidies what the owner wrote. Null when there is no question.
create function crm_fake.clean_permission(asks jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare question text; list jsonb;
begin
 if asks='{}' then return null; end if;
 if jsonb_typeof(asks)<>'object' or jsonb_typeof(asks->'question') is distinct from 'string' or jsonb_typeof(asks->'answers') is distinct from 'array' then raise invalid_parameter_value; end if;
 question:=btrim(asks->>'question');
 if length(question) not between 1 and 200 or question ~ '[[:cntrl:]]' or jsonb_array_length(asks->'answers') not between 1 and 5
   or exists(select from jsonb_array_elements(asks->'answers') a where jsonb_typeof(a)<>'string' or length(crm_fake.plain_answer(a#>>'{}')) not between 1 and 60 or btrim(a#>>'{}') ~ '[[:cntrl:]]' or length(btrim(a#>>'{}'))>60)
   or (select count(distinct crm_fake.plain_answer(a)) from jsonb_array_elements_text(asks->'answers') a)<>jsonb_array_length(asks->'answers') then raise invalid_parameter_value; end if;
 select jsonb_agg(btrim(a.v) order by a.n) into list from jsonb_array_elements_text(asks->'answers') with ordinality a(v,n);
 return jsonb_build_object('question',question,'answers',list);
end $$;
create function crm_fake.short(words text,most integer) returns text language sql immutable set search_path='' as $$
 select case when length(x)>most then left(x,most-1)||'…' else x end from (select btrim(regexp_replace(words,'[[:cntrl:]]+',' ','g')) x) y
$$;
-- Decides what one answer means for one phone number. The caller has locked everyone who has the number.
-- Only a listed answer is a yes. Any other clear answer takes away permission given earlier, whoever recorded it: not writing is always safe.
-- What counts is when the customer answered. An answer older than the latest decision, made by a form or by a person, changes nothing.
create function crm_fake.form_consent(w uuid,f crm_fake.ad_forms,lead uuid,dial text,submission text,replies jsonb,at timestamptz) returns text
language plpgsql set search_path='' as $$
declare answer text:=crm_fake.form_answer(f.permission,replies); said timestamptz:=least(at,clock_timestamp()); last record; proof text; given boolean:=answer='yes';
begin
 if answer is null or answer in ('unanswered','unclear') then return answer; end if;
 -- Without a phone number there is nobody to give permission for.
 if dial is null then return 'no_phone'; end if;
 if public.consent_state(w,lead)='stopped' then return 'stopped'; end if;
 -- The same rule as consent_state: the latest decision about this number.
 select e.action,coalesce(e.said_at,e.at) as decided into last from public.consent_events e
 where e.tenant_id=w and (e.phone=dial or (e.phone is null and e.lead_id=lead)) order by e.seq desc limit 1;
 if last.decided>said or (given and last.action='withdrawn' and last.decided=said) then return 'older'; end if;
 if given and exists(select from crm_fake.ad_leads a where a.tenant_id=w and a.refused_by=crm_fake.number_digest(w,dial) and least(a.submitted_at,a.received_at)>=said) then return 'older'; end if;
 if not given and last.action is distinct from 'granted' then return 'declined'; end if;
 proof:='Ad form “'||crm_fake.short(f.name,40)||'”: “'||crm_fake.short(f.permission->>'question',110)||'” Answer: “'||crm_fake.short(replies->>(f.permission->>'question'),60)||'”. Submission '||crm_fake.short(submission,45);
 insert into public.consent_events(tenant_id,id,lead_id,phone,action,evidence,source,said_at)
 values(w,public.stable_id(w::text||':ad-permission:'||submission),lead,dial,case when given then 'granted' else 'withdrawn' end,proof,'ad_form',said);
 insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,lead,'consent',case when given then 'Marketing consent recorded: ' else 'Marketing consent withdrawn: ' end||proof);
 return case when given then 'given' else 'withdrawn' end;
end $$;
create function crm_fake.form_event(w uuid,submission text) returns uuid language sql immutable set search_path='' as $$
 select public.stable_id(w::text||':ad-form:'||submission)
$$;

-- As 039, with the answer about permission, and a start for automations.
CREATE OR REPLACE FUNCTION crm_fake.receive_ad_lead(w uuid, form uuid, submission text, person text, number text, at timestamp with time zone, origin jsonb, replies jsonb DEFAULT '{}'::jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare f crm_fake.ad_forms; target uuid; result text; why text; agent uuid; clean text:=btrim(person); dial text:=nullif(btrim(number),''); extra jsonb:='{}'; lost boolean:=false; verdict text; asked uuid;
begin
 -- Shared with the lead API, so two arrivals cannot add the same phone twice.
 perform pg_advisory_xact_lock(hashtextextended(w::text,914));
 if exists(select from crm_fake.ad_leads a where a.tenant_id=w and a.leadgen=submission) then return 'exists'; end if;
 select * into f from crm_fake.ad_forms where tenant_id=w and id=form;
 if not found then return 'unknown_form'; end if;
 if not f.enabled then result:='refused'; why:='form_off';
 elsif clean is null or length(clean) not between 1 and 100 or clean ~ '[[:cntrl:]]' or dial !~ '^[+][1-9][0-9]{7,14}$' then result:='refused'; why:='invalid_details';
 else
   select r.details,r.lost into extra,lost from crm_fake.form_details(w,f.answers,replies) r;
   -- Everyone with this number, so a person recording a decision at this moment comes before or after, never in between.
   perform 1 from public.leads l where l.tenant_id=w and l.phone=dial order by l.id for update;
   select l.id into target from public.leads l where l.tenant_id=w and l.phone=dial order by l.created_at,l.id limit 1;
   if found then
     result:='matched';
     -- What the team already wrote wins over the form.
     update public.leads l set details=extra||l.details,version=l.version+1 where l.tenant_id=w and l.id=target and extra||l.details<>l.details;
     insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,target,'details','Filled in an ad form: '||f.name);
   else
     result:='created'; target:=public.stable_id(w::text||':ad:'||submission);
     if f.assignee is not null then
       select m.user_id into agent from public.memberships m where m.tenant_id=w and m.user_id=f.assignee and m.role='agent' and m.active for share;
       if not found then why:='agent_unavailable'; end if;
     end if;
     insert into public.leads(tenant_id,id,name,phone,source,assigned,details) values(w,target,clean,dial,'Meta ad',agent,extra);
   end if;
 end if;
 if lost and why is null then why:='answers_skipped'; end if;
 if result<>'refused' then verdict:=crm_fake.form_consent(w,f,target,dial,submission,replies,at);
 -- Nothing else of a refused submission counts, but a no for a real number always does. A yes never does.
 elsif dial ~ '^[+][1-9][0-9]{7,14}$' and crm_fake.form_answer(f.permission,replies)='other' then
   perform 1 from public.leads l where l.tenant_id=w and l.phone=dial order by l.id for update;
   select l.id into asked from public.leads l where l.tenant_id=w and l.phone=dial order by l.created_at,l.id limit 1;
   verdict:=case when found then crm_fake.form_consent(w,f,asked,dial,submission,replies,at) else 'declined' end;
 end if;
 insert into crm_fake.ad_leads(tenant_id,leadgen,form_id,form_version,lead_id,campaign_id,campaign,adset_id,adset,ad_id,ad,state,reason,submitted_at,permission,refused_by)
 values(w,submission,form,f.version,target,origin->>'campaign_id',left(origin->>'campaign',200),origin->>'adset_id',left(origin->>'adset',200),origin->>'ad_id',left(origin->>'ad',200),result,why,at,verdict,
  case when verdict<>'given' and crm_fake.form_answer(f.permission,replies)='other' then crm_fake.number_digest(w,dial) end);
 -- Last, so an automation that starts now finds the permission.
 if result<>'refused' then perform crm_fake.raise_event(w,crm_fake.form_event(w,submission),'form',target,form::text); end if;
 return result;
end $function$;

-- As 039, with the question about permission.
drop function public.save_ad_form(uuid,uuid,text,uuid,boolean,integer,jsonb);
create FUNCTION public.save_ad_form(workspace uuid, form uuid, label text, agent uuid, active boolean, expected integer, questions jsonb DEFAULT NULL::jsonb, permission jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f crm_fake.ad_forms; pairs jsonb; asks jsonb;
begin
 perform public.require_workspace_owner(workspace);
 if form is null or active is null or label is null or length(btrim(label)) not between 1 and 80 or label ~ '[[:cntrl:]]' then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7037,hashtext(workspace::text));
 select * into f from crm_fake.ad_forms where tenant_id=workspace and id=form for update;
 if agent is not null and agent is distinct from f.assignee then
   perform 1 from public.memberships m where m.tenant_id=workspace and m.user_id=agent and m.role='agent' and m.active for share;
   if not found then raise exception 'refresh_required'; end if;
 end if;
 -- Left out means unchanged, except that fields removed since then are dropped.
 pairs:=coalesce(questions,(select jsonb_object_agg(e.key,e.value) from jsonb_each(f.answers) e join public.lead_fields d on d.tenant_id=workspace and d.id::text=e.key and not d.archived),'{}');
 if jsonb_typeof(pairs)<>'object' or exists(select from jsonb_each(pairs) e where jsonb_typeof(e.value)<>'string' or length(btrim(e.value#>>'{}')) not between 1 and 200
   or not exists(select from public.lead_fields d where d.tenant_id=workspace and d.id::text=e.key and not d.archived)) then raise invalid_parameter_value; end if;
 -- Left out means unchanged here too. An empty object takes the question away.
 asks:=case when permission is null then f.permission else crm_fake.clean_permission(permission) end;
 if f.id is null then
   if expected is not null then raise exception 'refresh_required'; end if;
   if (select count(*) from crm_fake.ad_forms where tenant_id=workspace)>=20 then raise invalid_parameter_value; end if;
   insert into crm_fake.ad_forms(tenant_id,id,name,assignee,enabled,created_by,answers,permission) values(workspace,form,btrim(label),agent,active,auth.uid(),pairs,asks);
 else
   -- The same request sent twice is not a conflict.
   if f.name=btrim(label) and f.assignee is not distinct from agent and f.enabled=active and f.answers=pairs and f.permission is not distinct from asks then return; end if;
   if expected is null or f.version<>expected then raise exception 'refresh_required'; end if;
   update crm_fake.ad_forms set name=btrim(label),assignee=agent,enabled=active,answers=pairs,permission=asks,version=version+1 where tenant_id=workspace and id=form;
 end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),form,'ad form saved');
end $function$;

-- As 039. said: how the made-up person answers the question about permission. Older apps leave it out, which is no answer.
drop function public.practice_ad_lead(uuid,uuid,uuid);
create FUNCTION public.practice_ad_lead(workspace uuid, form uuid, request uuid, said text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n integer; pick integer; result text;
begin
 perform public.require_workspace_owner(workspace);
 if request is null or (select count(*) from crm_fake.ad_leads a where a.tenant_id=workspace and a.received_at>clock_timestamp()-interval '1 day')>=100 then raise invalid_parameter_value; end if;
 if said is not null and said not in ('yes','no','nothing') then raise invalid_parameter_value; end if;
 n:=(hashtextextended(request::text,37)&65535)::integer; pick:=n%3+1;
 result:=crm_fake.receive_ad_lead(workspace,form,'practice-'||request,(array['Anika','Rohan','Farah','Dev','Leela'])[n%5+1]||' Practice','+91900'||lpad(n::text,7,'0'),clock_timestamp(),
  jsonb_build_object('campaign_id','practice-c'||pick,'campaign',(array['Admissions 2027','Free campus visit','Scholarship test'])[pick],'adset_id','practice-s'||pick,'adset',(array['Pune, 17 to 21','Parents, 40 to 55','Mumbai, 17 to 21'])[pick],
   'ad_id','practice-a'||pick,'ad',(array['Video, students talking','Photo, main gate','Poster, last date'])[pick]),
  (select coalesce(jsonb_object_agg(e.value#>>'{}',case d.kind when 'number' then '25' when 'checkbox' then 'yes' when 'date' then to_char(current_date,'YYYY-MM-DD') when 'select' then d.options[1] when 'link' then 'https://example.com' else 'Practice answer' end),'{}')
   from crm_fake.ad_forms f cross join jsonb_each(f.answers) e join public.lead_fields d on d.tenant_id=workspace and d.id::text=e.key where f.tenant_id=workspace and f.id=form)
  ||coalesce((select jsonb_build_object(f.permission->>'question',case said when 'yes' then f.permission->'answers'->>0 else 'No, thank you' end)
   from crm_fake.ad_forms f where f.tenant_id=workspace and f.id=form and f.permission is not null and said in ('yes','no')),'{}'));
 if result='unknown_form' then raise exception 'refresh_required'; end if;
 return result;
end $function$;

-- As 039, with the permission, the welcome and what became of each.
CREATE OR REPLACE FUNCTION public.ad_overview(workspace uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 perform public.require_workspace_owner(workspace);
 return jsonb_build_object(
  'forms',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'assignee',f.assignee,'enabled',f.enabled,'version',f.version,'answers',f.answers,'permission',f.permission,'welcome',crm_fake.welcome_of(workspace,f),
    'leads',(select count(*) from crm_fake.ad_leads a where a.tenant_id=workspace and a.form_id=f.id and a.state<>'refused')) order by f.created_at,f.id),'[]') from crm_fake.ad_forms f where f.tenant_id=workspace),
  -- People, not submissions. Erased people are no longer counted.
  'campaigns',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select coalesce(a.campaign,'Not reported') as name,count(distinct l.id) as leads,count(distinct l.id) filter(where p.outcome='won') as won
    from crm_fake.ad_leads a join public.leads l on l.tenant_id=a.tenant_id and l.id=a.lead_id join public.pipeline_stages p on p.tenant_id=l.tenant_id and p.name=l.stage
    where a.tenant_id=workspace group by coalesce(a.campaign_id,a.campaign),1 order by 2 desc,1 limit 20) x),
  'recent',(select coalesce(jsonb_agg(to_jsonb(y)),'[]') from (select a.leadgen as id,coalesce(f.name,'WhatsApp chat') as form,l.name as lead,a.campaign,a.state,a.reason,a.received_at as at,a.permission,
     case when a.form_id is not null and a.lead_id is not null then crm_fake.welcome_result(workspace,a,f.welcome) end as welcome
    from crm_fake.ad_leads a left join crm_fake.ad_forms f on f.tenant_id=a.tenant_id and f.id=a.form_id left join public.leads l on l.tenant_id=a.tenant_id and l.id=a.lead_id
    where a.tenant_id=workspace order by a.received_at desc,a.leadgen limit 20) y));
end $function$;

-- The automation that next_event would choose for this form: the oldest one that is on. Only one starts for each submission.
create function crm_fake.form_taker(w uuid,form uuid) returns uuid language sql stable set search_path='' as $$
 select x.id from public.workflows x join public.workflow_versions v on v.tenant_id=x.tenant_id and v.workflow_id=x.id and v.number=x.published
 where x.tenant_id=w and x.enabled and v.graph->'trigger'->>'type'='form' and coalesce(nullif(v.graph->'trigger'->>'form',''),form::text)=form::text
 order by x.created_at,x.id limit 1
$$;
-- True while the automation is still what the Meta ads page made: this form, one template, nothing more.
create function crm_fake.plain_welcome(form uuid,graph jsonb) returns boolean language sql immutable set search_path='' as $$
 select coalesce(graph->'trigger'->>'type'='form' and graph->'trigger'->>'form'=form::text and jsonb_array_length(graph->'steps')=1 and graph->'steps'->0->>'type'='template',false)
$$;
-- state: on, off, changed (edited in Automations), unapproved or outdated (its template). blocked: another automation that takes this form first.
create function crm_fake.welcome_of(w uuid,f crm_fake.ad_forms) returns jsonb language plpgsql stable set search_path='' as $$
declare x public.workflows; v public.workflow_versions; s jsonb; t public.templates; taker uuid:=crm_fake.form_taker(w,f.id); other text;
begin
 select y.name into other from public.workflows y where y.tenant_id=w and y.id=taker and taker is distinct from f.welcome;
 if f.welcome is null then return jsonb_build_object('state','none','other',other); end if;
 select * into x from public.workflows y where y.tenant_id=w and y.id=f.welcome;
 select * into v from public.workflow_versions y where y.tenant_id=w and y.workflow_id=x.id and y.number=x.published;
 select z into s from jsonb_array_elements(v.graph->'steps') z where z->>'type'='template' limit 1;
 select * into t from public.templates y where y.tenant_id=w and y.id::text=s->>'template';
 return jsonb_build_object('id',x.id,'version',x.version,'name',x.name,'enabled',x.enabled,'template',t.id,'template_name',t.name,'mapping',s->'mapping','other',other,
  'state',case when not crm_fake.plain_welcome(f.id,v.graph) or x.draft is distinct from v.graph then 'changed' when t.state is distinct from 'approved' then 'unapproved'
   when crm_fake.template_digest(t) is distinct from v.templates->>t.id::text then 'outdated' when x.enabled then 'on' else 'off' end);
end $$;
-- What happened to the welcome for one arrival. automation: named only when it was not the welcome of this form.
create function crm_fake.welcome_result(w uuid,a crm_fake.ad_leads,welcome uuid) returns jsonb language plpgsql stable set search_path='' as $$
declare event uuid:=crm_fake.form_event(w,a.leadgen); r crm_fake.runs; o crm_fake.outbound_intents;
begin
 select * into r from crm_fake.runs x where x.tenant_id=w and x.lead_id=a.lead_id and x.event_id=event limit 1;
 if not found then return jsonb_build_object('run',case when exists(select from crm_fake.automation_events e where e.tenant_id=w and e.id=event and e.done_at is null) then 'ready' else 'none' end); end if;
 select * into o from crm_fake.outbound_intents x where x.tenant_id=w and x.lead_id=a.lead_id and x.run_id=r.id and x.template_id is not null order by x.created_at,x.id limit 1;
 return jsonb_build_object('run',r.state,'reason',r.reason,'message',o.state,'progress',o.progress,
  'note',(select g.detail from crm_fake.run_log g where g.tenant_id=w and g.run_id=r.id and g.detail like 'Template not sent: %' order by g.seq desc limit 1),
  'automation',(select y.name from public.workflows y where y.tenant_id=w and y.id=r.workflow_id and y.id is distinct from welcome));
end $$;

-- Makes the welcome of a form and turns it on, all or nothing, through the same functions as the Automations page. The same request twice counts once.
create function public.start_ad_welcome(workspace uuid,form uuid,request uuid,expected integer,message_template uuid,variables jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare f crm_fake.ad_forms; x public.workflows; made jsonb;
begin
 perform public.require_workspace_owner(workspace);
 perform public.require_marketer(workspace);
 if form is null or request is null or message_template is null or variables is null or jsonb_typeof(variables)<>'object' then raise invalid_parameter_value; end if;
 -- Before the automation, as everywhere: turning one off also takes back what waits to be sent.
 perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
 perform pg_advisory_xact_lock(7037,hashtext(workspace::text));
 select * into f from crm_fake.ad_forms where tenant_id=workspace and id=form for update;
 if not found then raise exception 'refresh_required'; end if;
 made:=jsonb_build_object('trigger',jsonb_build_object('type','form','form',form),'steps',jsonb_build_array(jsonb_build_object('id','s1','type','template','template',message_template,'mapping',variables)));
 if f.welcome is not null then select * into x from public.workflows y where y.tenant_id=workspace and y.id=f.welcome for update; end if;
 if f.welcome_request=request then
   if x.draft=made then return; end if;
   raise exception 'refresh_required';
 end if;
 if expected is null or f.version<>expected then raise exception 'refresh_required'; end if;
 -- The same automation goes on when it is still a plain welcome. What somebody built further is kept, turned off.
 if x.created_by=auth.uid() and crm_fake.plain_welcome(form,x.draft) then
   perform public.save_workflow(workspace,x.id,x.version,x.name,made);
   perform public.publish_workflow(workspace,x.id,x.version+1);
 else
   if x.enabled then perform public.switch_workflow(workspace,x.id,x.version,false); end if;
   perform public.save_workflow(workspace,request,null,btrim(left('Welcome: '||f.name,80)),made);
   perform public.publish_workflow(workspace,request,0);
   x.id:=request;
 end if;
 update crm_fake.ad_forms set welcome=x.id,welcome_request=request,version=version+1 where tenant_id=workspace and id=form;
end $$;
-- For whoever writes automations: only what is needed to choose a form.
create function public.ad_form_names(workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 return (select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name) order by f.created_at,f.id),'[]') from crm_fake.ad_forms f where f.tenant_id=workspace);
end $$;

revoke all on function public.save_ad_form(uuid,uuid,text,uuid,boolean,integer,jsonb,jsonb),public.practice_ad_lead(uuid,uuid,uuid,text),public.start_ad_welcome(uuid,uuid,uuid,integer,uuid,jsonb),public.ad_form_names(uuid) from public,anon;
grant execute on function public.save_ad_form(uuid,uuid,text,uuid,boolean,integer,jsonb,jsonb),public.practice_ad_lead(uuid,uuid,uuid,text),public.start_ad_welcome(uuid,uuid,uuid,integer,uuid,jsonb),public.ad_form_names(uuid) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
