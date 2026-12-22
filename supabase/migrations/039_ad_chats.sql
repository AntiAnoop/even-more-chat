-- Practice mode still: extra form answers saved in the owner's own fields, and people who start a chat from an ad.
alter table crm_fake.ad_forms add column answers jsonb not null default '{}' check(jsonb_typeof(answers)='object');
-- A chat has no form.
alter table crm_fake.ad_leads alter column form_id drop not null, alter column form_version drop not null, add check((form_id is null)=(form_version is null)),
 drop constraint ad_leads_reason_check, add constraint ad_leads_reason_check check(reason in ('form_off','invalid_details','agent_unavailable','answers_skipped'));
-- Turns the words of a form into field values. An answer that does not fit its field is left out and reported, never guessed.
create function crm_fake.form_details(w uuid,wanted jsonb,replies jsonb,out details jsonb,out lost boolean)
language plpgsql stable set search_path='' as $$
declare q record; f public.lead_fields; raw text; v jsonb;
begin
 details:='{}'; lost:=false;
 for q in select key,value#>>'{}' as question from jsonb_each(wanted) loop
   select * into f from public.lead_fields where tenant_id=w and id::text=q.key and not archived;
   raw:=btrim(replies->>q.question);
   if f.id is null or raw is null or raw='' then continue; end if;
   v:=case f.kind when 'number' then case when raw ~ '^-?[0-9]{1,15}([.][0-9]{1,6})?$' then to_jsonb(raw::numeric) end
     when 'checkbox' then case when lower(raw) in ('yes','true','1') then 'true'::jsonb when lower(raw) in ('no','false','0') then 'false'::jsonb end
     -- Meta reports a choice as its key, such as next_year for Next year.
     when 'select' then (select to_jsonb(o) from unnest(f.options) o where lower(o)=lower(raw) or replace(lower(o),' ','_')=lower(raw) order by o limit 1)
     else to_jsonb(raw) end;
   if v is not null and public.valid_details(w,jsonb_build_object(q.key,v)) then details:=details||jsonb_build_object(q.key,v); else lost:=true; end if;
 end loop;
end $$;
drop function public.save_ad_form(uuid,uuid,text,uuid,boolean,integer);
create function public.save_ad_form(workspace uuid,form uuid,label text,agent uuid,active boolean,expected integer,questions jsonb default null) returns void
language plpgsql security definer set search_path='' as $$
declare f crm_fake.ad_forms; pairs jsonb;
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
 if f.id is null then
   if expected is not null then raise exception 'refresh_required'; end if;
   if (select count(*) from crm_fake.ad_forms where tenant_id=workspace)>=20 then raise invalid_parameter_value; end if;
   insert into crm_fake.ad_forms(tenant_id,id,name,assignee,enabled,created_by,answers) values(workspace,form,btrim(label),agent,active,auth.uid(),pairs);
 else
   -- The same request sent twice is not a conflict.
   if f.name=btrim(label) and f.assignee is not distinct from agent and f.enabled=active and f.answers=pairs then return; end if;
   if expected is null or f.version<>expected then raise exception 'refresh_required'; end if;
   update crm_fake.ad_forms set name=btrim(label),assignee=agent,enabled=active,answers=pairs,version=version+1 where tenant_id=workspace and id=form;
 end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),form,'ad form saved');
end $$;
drop function crm_fake.receive_ad_lead(uuid,uuid,text,text,text,timestamptz,jsonb);
create function crm_fake.receive_ad_lead(w uuid,form uuid,submission text,person text,number text,at timestamptz,origin jsonb,replies jsonb default '{}') returns text
language plpgsql set search_path='' as $$
declare f crm_fake.ad_forms; target uuid; result text; why text; agent uuid; clean text:=btrim(person); dial text:=nullif(btrim(number),''); extra jsonb:='{}'; lost boolean:=false;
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
 insert into crm_fake.ad_leads(tenant_id,leadgen,form_id,form_version,lead_id,campaign_id,campaign,adset_id,adset,ad_id,ad,state,reason,submitted_at)
 values(w,submission,form,f.version,target,origin->>'campaign_id',left(origin->>'campaign',200),origin->>'adset_id',left(origin->>'adset',200),origin->>'ad_id',left(origin->>'ad',200),result,why,at);
 return result;
end $$;
create or replace function crm_fake.ads_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('at',a.submitted_at,'form',coalesce(f.name,'WhatsApp chat'),'campaign',a.campaign,'adset',a.adset,'ad',a.ad) order by a.submitted_at desc,a.leadgen),'[]')
 from crm_fake.ad_leads a left join crm_fake.ad_forms f on f.tenant_id=a.tenant_id and f.id=a.form_id where a.tenant_id=w and a.lead_id=lead
$$;
create or replace function public.ad_overview(workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return jsonb_build_object(
  'forms',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'assignee',f.assignee,'enabled',f.enabled,'version',f.version,'answers',f.answers,
    'leads',(select count(*) from crm_fake.ad_leads a where a.tenant_id=workspace and a.form_id=f.id and a.state<>'refused')) order by f.created_at,f.id),'[]') from crm_fake.ad_forms f where f.tenant_id=workspace),
  -- People, not submissions. Erased people are no longer counted.
  'campaigns',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select coalesce(a.campaign,'Not reported') as name,count(distinct l.id) as leads,count(distinct l.id) filter(where p.outcome='won') as won
    from crm_fake.ad_leads a join public.leads l on l.tenant_id=a.tenant_id and l.id=a.lead_id join public.pipeline_stages p on p.tenant_id=l.tenant_id and p.name=l.stage
    where a.tenant_id=workspace group by coalesce(a.campaign_id,a.campaign),1 order by 2 desc,1 limit 20) x),
  'recent',(select coalesce(jsonb_agg(to_jsonb(y)),'[]') from (select a.leadgen as id,coalesce(f.name,'WhatsApp chat') as form,l.name as lead,a.campaign,a.state,a.reason,a.received_at as at
    from crm_fake.ad_leads a left join crm_fake.ad_forms f on f.tenant_id=a.tenant_id and f.id=a.form_id left join public.leads l on l.tenant_id=a.tenant_id and l.id=a.lead_id
    where a.tenant_id=workspace order by a.received_at desc,a.leadgen limit 20) y));
end $$;
create or replace function public.practice_ad_lead(workspace uuid,form uuid,request uuid) returns text
language plpgsql security definer set search_path='' as $$
declare n integer; pick integer; result text;
begin
 perform public.require_workspace_owner(workspace);
 if request is null or (select count(*) from crm_fake.ad_leads a where a.tenant_id=workspace and a.received_at>clock_timestamp()-interval '1 day')>=100 then raise invalid_parameter_value; end if;
 n:=(hashtextextended(request::text,37)&65535)::integer; pick:=n%3+1;
 result:=crm_fake.receive_ad_lead(workspace,form,'practice-'||request,(array['Anika','Rohan','Farah','Dev','Leela'])[n%5+1]||' Practice','+91900'||lpad(n::text,7,'0'),clock_timestamp(),
  jsonb_build_object('campaign_id','practice-c'||pick,'campaign',(array['Admissions 2027','Free campus visit','Scholarship test'])[pick],'adset_id','practice-s'||pick,'adset',(array['Pune, 17 to 21','Parents, 40 to 55','Mumbai, 17 to 21'])[pick],
   'ad_id','practice-a'||pick,'ad',(array['Video, students talking','Photo, main gate','Poster, last date'])[pick]),
  (select coalesce(jsonb_object_agg(e.value#>>'{}',case d.kind when 'number' then '25' when 'checkbox' then 'yes' when 'date' then to_char(current_date,'YYYY-MM-DD') when 'select' then d.options[1] when 'link' then 'https://example.com' else 'Practice answer' end),'{}')
   from crm_fake.ad_forms f cross join jsonb_each(f.answers) e join public.lead_fields d on d.tenant_id=workspace and d.id::text=e.key where f.tenant_id=workspace and f.id=form));
 if result='unknown_form' then raise exception 'refresh_required'; end if;
 return result;
end $$;
-- The first message of a chat that began at an ad. The person becomes a lead, and the chat opens in the Inbox. Writing first is not marketing permission.
create function crm_fake.receive_ad_chat(w uuid,line uuid,external uuid,person text,number text,message text,at timestamptz,origin jsonb) returns text
language plpgsql set search_path='' as $$
declare target uuid; result text:='created'; clean text:=btrim(person); dial text:=btrim(number); who uuid; came text; key text:='chat-'||external;
begin
 perform pg_advisory_xact_lock(hashtextextended(w::text,914));
 if exists(select from crm_fake.ad_leads a where a.tenant_id=w and a.leadgen=key) then return 'exists'; end if;
 if clean is null or length(clean) not between 1 and 100 or clean ~ '[[:cntrl:]]' or dial is null or dial !~ '^[+][1-9][0-9]{7,14}$'
   or not exists(select from crm_fake.numbers n where n.tenant_id=w and n.phone=line and n.enabled) then raise invalid_parameter_value; end if;
 select l.id into target from public.leads l where l.tenant_id=w and l.phone=dial order by l.created_at,l.id limit 1;
 if found then result:='matched'; insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,target,'details','Started a chat from an ad');
 else target:=public.stable_id(w::text||':ad:'||key); insert into public.leads(tenant_id,id,name,phone,source) values(w,target,clean,dial,'WhatsApp ad'); end if;
 who:=public.stable_id(w::text||':person:'||target);
 came:=crm_fake.ingest(line,external,who,'text',message,at);
 if came not in ('created','duplicate') then raise exception 'refresh_required'; end if;
 insert into crm_fake.threads as t(tenant_id,phone,contact,last_inbound,opted_out,lead_id) values(w,line,who,least(at,clock_timestamp()),false,target)
 on conflict(tenant_id,phone,contact) do update set lead_id=coalesce(t.lead_id,excluded.lead_id);
 insert into crm_fake.ad_leads(tenant_id,leadgen,lead_id,campaign_id,campaign,adset_id,adset,ad_id,ad,state,submitted_at)
 values(w,key,target,origin->>'campaign_id',left(origin->>'campaign',200),origin->>'adset_id',left(origin->>'adset',200),origin->>'ad_id',left(origin->>'ad',200),result,at);
 return result;
end $$;
create function public.practice_ad_chat(workspace uuid,request uuid) returns text
language plpgsql security definer set search_path='' as $$
declare n integer; pick integer; line uuid;
begin
 perform public.require_workspace_owner(workspace);
 if request is null or (select count(*) from crm_fake.ad_leads a where a.tenant_id=workspace and a.received_at>clock_timestamp()-interval '1 day')>=100 then raise invalid_parameter_value; end if;
 select x.phone into line from crm_fake.numbers x where x.tenant_id=workspace and x.enabled order by x.phone limit 1;
 if not found then raise exception 'refresh_required'; end if;
 n:=(hashtextextended(request::text,39)&65535)::integer; pick:=n%2+1;
 return crm_fake.receive_ad_chat(workspace,line,request,(array['Isha','Kiran','Meera','Omar','Tanvi'])[n%5+1]||' Practice','+91901'||lpad(n::text,7,'0'),'Hello, I saw your ad. Can you tell me more?',clock_timestamp(),
  jsonb_build_object('campaign_id','practice-w'||pick,'campaign',(array['Chat with admissions','Open day on WhatsApp'])[pick],'ad_id','practice-wa'||pick,'ad',(array['Chat with us','Ask about the open day'])[pick]));
end $$;
revoke all on function public.save_ad_form(uuid,uuid,text,uuid,boolean,integer,jsonb),public.practice_ad_chat(uuid,uuid) from public,anon;
grant execute on function public.save_ad_form(uuid,uuid,text,uuid,boolean,integer,jsonb),public.practice_ad_chat(uuid,uuid) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
