-- More for automations: give a lead to an agent, check a field, and start when a tag is added.
alter table crm_fake.automation_events drop constraint automation_events_kind_check;
alter table crm_fake.automation_events add constraint automation_events_kind_check check(kind in ('inbound','stage','created','tag'));
create or replace function crm_fake.valid_graph(w uuid,graph jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created','tag'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 if t->>'type'='tag' and not coalesce(length(btrim(t->>'tag')) between 1 and 30 and t->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
 for s in select value from jsonb_array_elements(graph->'steps') loop
   n:=n+1;
   if jsonb_typeof(s)<>'object' or not coalesce(s->>'id' ~ '^[a-z0-9]{1,20}$',false) or s->>'id' in ('next','end') or s->>'id'=any(ids) then return false; end if;
   ids:=ids||(s->>'id');
   -- Where a step goes next, and where it sits on the drag-and-drop page. Both are optional.
   if s ? 'go' and (jsonb_typeof(s->'go')<>'string' or crm_fake.jump(graph,n,s->>'go')=0) then return false; end if;
   if (s ? 'x' or s ? 'y') and not coalesce(jsonb_typeof(s->'x')='number' and jsonb_typeof(s->'y')='number'
     and (s->>'x')::numeric between 0 and 20000 and (s->>'y')::numeric between 0 and 20000,false) then return false; end if;
   case s->>'type'
   when 'message','ask' then
     if not coalesce(length(btrim(s->>'text')) between 1 and 1000,false) or regexp_replace(s->>'text','\{\{name\}\}','','g') ~ '\{\{|\}\}' then return false; end if;
     if s->>'type'='ask' then
       if jsonb_typeof(s->'options') is distinct from 'array' or jsonb_array_length(s->'options') not between 1 and 10 then return false; end if;
       labels:='{}';
       for o in select value from jsonb_array_elements(s->'options') loop
         if not coalesce(length(btrim(o->>'label')) between 1 and 24,false) or lower(btrim(o->>'label'))=any(labels) or crm_fake.jump(graph,n,o->>'go')=0 then return false; end if;
         labels:=labels||lower(btrim(o->>'label'));
       end loop;
     end if;
   when 'condition' then
     if crm_fake.jump(graph,n,s->>'yes')=0 or crm_fake.jump(graph,n,s->>'no')=0 or not coalesce(case s->>'test'
       when 'stage' then exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=s->>'value')
       when 'field' then length(s->>'value')<=200 and exists(select from public.lead_fields f where f.tenant_id=w and f.id::text=s->>'field' and not f.archived)
       when 'tag' then length(btrim(s->>'value')) between 1 and 30
       when 'hours' then s->>'value' ~ '^([01]?[0-9]|2[0-3])-([01]?[0-9]|2[0-4])$' end,false) then return false; end if;
   when 'wait' then if not coalesce(s->>'minutes' ~ '^[0-9]{1,5}$' and (s->>'minutes')::integer between 1 and 43200,false) then return false; end if;
   when 'tag' then if not coalesce(length(btrim(s->>'tag')) between 1 and 30 and s->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
   when 'stage' then if not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=s->>'stage') then return false; end if;
   when 'task' then if not coalesce(length(btrim(s->>'title')) between 1 and 200 and s->>'title' !~ '[[:cntrl:]]' and s->>'days' ~ '^[0-9]{1,2}$' and (s->>'days')::integer<=30,false) then return false; end if;
   when 'template' then if not crm_fake.valid_template_step(w,s) then return false; end if;
   when 'assign' then if not coalesce(jsonb_typeof(s->'free')='boolean' and (s->>'agent'='least' or exists(select from public.memberships m where m.tenant_id=w and m.user_id::text=s->>'agent' and m.active and m.role='agent')),false) then return false; end if;
   when 'handoff' then null;
   else return false; end case;
 end loop;
 return true;
end $$;
drop function crm_fake.next_step(jsonb,integer,uuid,text[],integer,text);
create function crm_fake.next_step(graph jsonb,here integer,stage uuid,tags text[],hour integer,answer text,details jsonb) returns integer
language plpgsql immutable set search_path='' as $$
declare s jsonb:=graph->'steps'->(here-1); o jsonb; pass boolean; a integer; b integer;
begin
 if s->>'type'='ask' then
   select v into o from jsonb_array_elements(s->'options') with ordinality x(v,n)
   where lower(btrim(v->>'label'))=lower(btrim(answer)) or n::text=btrim(answer) order by n limit 1;
   return case when o is null then null else crm_fake.jump(graph,here,o->>'go') end;
 elsif s->>'type'='condition' then
   if s->>'test'='hours' then
     a:=split_part(s->>'value','-',1)::integer; b:=split_part(s->>'value','-',2)::integer;
     pass:=case when a<=b then hour>=a and hour<b else hour>=a or hour<b end;
   elsif s->>'test'='field' then
     -- An empty value asks whether the field is filled in.
     pass:=coalesce(btrim(details->>(s->>'field')),'')<>'' and (btrim(s->>'value')='' or lower(btrim(details->>(s->>'field')))=lower(btrim(s->>'value')));
   else pass:=case s->>'test' when 'stage' then stage::text=s->>'value' else lower(btrim(s->>'value'))=any(tags) end; end if;
   return crm_fake.jump(graph,here,case when coalesce(pass,false) then s->>'yes' else s->>'no' end);
 end if;
 return crm_fake.jump(graph,here,s->>'go');
end $$;
-- Only owners assign leads by hand, so only their automations may.
create function crm_fake.require_assigner(w uuid,graph jsonb) returns void
language plpgsql set search_path='' as $$
begin
 if exists(select from jsonb_array_elements(graph->'steps') s where s->>'type'='assign') then perform public.require_workspace_owner(w); end if;
end $$;
-- History needs a person. For an automation that is its owner, named by assign_by_rule. A signed-in person always comes first.
create or replace function public.record_transfer() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 new.version:=old.version+1;
 insert into public.access_history(tenant_id,actor,subject,event,from_member,to_member)
 values(new.tenant_id,coalesce(auth.uid(),nullif(current_setting('crm.automation_owner',true),'')::uuid),new.id,
 case when new.assigned is null then 'lead unassigned' else 'lead assigned' end,old.assigned,new.assigned);
 return new;
end $$;
create function crm_fake.assign_by_rule(w uuid,lead uuid,s jsonb,author uuid) returns text
language plpgsql set search_path='' as $$
declare now_with uuid; chosen uuid;
begin
 if lead is null or not exists(select from public.memberships m where m.tenant_id=w and m.user_id=author and m.active and m.role='owner') then return 'none'; end if;
 -- One at a time per workspace, so leads arriving together are shared out evenly.
 perform pg_advisory_xact_lock(7044,hashtext(w::text));
 select l.assigned into now_with from public.leads l where l.tenant_id=w and l.id=lead;
 if now_with is not null and (s->>'free')::boolean then return 'kept'; end if;
 -- "Least" counts the leads each agent has in stages that are still open.
 select m.user_id into chosen from public.memberships m where m.tenant_id=w and m.active and m.role='agent' and (s->>'agent'='least' or m.user_id::text=s->>'agent')
   order by (select count(*) from public.leads l join public.pipeline_stages p on p.tenant_id=l.tenant_id and p.name=l.stage and p.outcome='open' where l.tenant_id=w and l.assigned=m.user_id and l.id<>lead),m.user_id limit 1 for share;
 if chosen is null then return 'none'; end if;
 if chosen=now_with then return 'kept'; end if;
 perform set_config('crm.automation_owner',author::text,true);
 update public.leads l set assigned=chosen where l.tenant_id=w and l.id=lead;
 perform set_config('crm.automation_owner','',true);
 return 'assigned';
end $$;
create or replace function crm_fake.advance_run(w uuid,r uuid,answer text) returns text
language plpgsql set search_path='' as $$
declare x crm_fake.runs; f public.workflows; g jsonb; s jsonb; lead public.leads; stage uuid; following integer; result text; local_hour integer; taking boolean:=answer is not null;
begin
 perform 1 from crm_fake.numbers where tenant_id=w order by phone for update;
 select * into x from crm_fake.runs where tenant_id=w and id=r for update;
 if not found or x.state not in ('ready','waiting','asking') or (x.state='asking' and answer is null and x.run_at>clock_timestamp())
   or (x.state='waiting' and x.run_at>clock_timestamp()) then return 'waiting'; end if;
 select * into f from public.workflows where tenant_id=w and id=x.workflow_id;
 if not f.enabled then return 'paused'; end if;
 if x.state='asking' and answer is null then perform crm_fake.end_run(w,r,'stopped','no_answer'); return 'stopped'; end if;
 select graph into g from public.workflow_versions where tenant_id=w and workflow_id=x.workflow_id and number=x.number;
 loop
   if x.step>jsonb_array_length(g->'steps') then perform crm_fake.end_run(w,r,'done',null); return 'done'; end if;
   select * into lead from public.leads where tenant_id=w and id=x.lead_id for update;
   if (x.lead_id is not null and not crm_fake.member_sees(w,x.lead_id,f.created_by)) or not exists(select from public.memberships m
     where m.tenant_id=w and m.user_id=f.created_by and m.active and (m.role='owner' or (m.role='manager' and x.lead_id is not null)))
   then perform crm_fake.end_run(w,r,'stopped','access_changed'); return 'stopped'; end if;
   if x.lead_id is not null and public.consent_state(w,x.lead_id)='stopped' then perform crm_fake.end_run(w,r,'stopped','opted_out'); return 'stopped'; end if;
   s:=g->'steps'->(x.step-1); following:=null;
   case s->>'type'
   when 'message','ask' then
     if not taking then
       result:=case when x.thread_id is null then 'blocked' else crm_fake.queue_reply(w,x.thread_id,public.stable_id(r::text||':'||x.step||':'||x.misses),crm_fake.step_text(s,lead.name)) end;
       if result<>'queued' then
         insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,case when result='blocked' then 'Message not sent: the reply window is closed or the customer opted out' else 'Message not sent: daily limit reached' end);
         perform crm_fake.end_run(w,r,case when result='blocked' then 'stopped' else 'handed_off' end,case when result='blocked' then 'reply_not_allowed' else 'limit' end);
         return 'stopped';
       end if;
       update crm_fake.outbound_intents set run_id=r where tenant_id=w and id=public.stable_id(r::text||':'||x.step||':'||x.misses);
       insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,case when s->>'type'='ask' then 'Asked a question' else 'Sent a message' end);
       if s->>'type'='ask' then
         update crm_fake.runs set state='asking',step=x.step,misses=x.misses,run_at=clock_timestamp()+interval '23 hours' where tenant_id=w and id=r; return 'asking';
       end if;
     end if;
   when 'template' then
     taking:=false; answer:=null;
     result:=crm_fake.queue_template(w,x,s,lead);
     if result<>'queued' then
       insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,crm_fake.template_refusal(result));
       perform crm_fake.end_run(w,r,case when result='limit' then 'handed_off' else 'stopped' end,result);
       return 'stopped';
     end if;
     insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Template waiting to send');
     -- The chat may have started after this run. The next message belongs there.
     select z.thread_id into x.thread_id from crm_fake.runs z where z.tenant_id=w and z.id=r;
   when 'wait' then
     if x.state<>'waiting' then
       insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Waiting');
       update crm_fake.runs set state='waiting',step=x.step,misses=0,run_at=clock_timestamp()+make_interval(mins=>(s->>'minutes')::integer) where tenant_id=w and id=r;
       return 'waiting';
     end if;
     x.state:='ready';
   when 'tag' then
     if lead.id is not null and cardinality(lead.tags)<20 and not lower(btrim(s->>'tag'))=any(lead.tags) then
       update public.leads set tags=tags||lower(btrim(s->>'tag')),version=version+1 where tenant_id=w and id=lead.id;
     end if;
     insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Tag: '||btrim(s->>'tag'));
   when 'stage' then
     select name into result from public.pipeline_stages where tenant_id=w and id::text=s->>'stage';
     if lead.id is not null and result is not null and result<>lead.stage then
       update public.leads l set stage=result,version=version+1 where l.tenant_id=w and l.id=lead.id;
       insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,lead.id,'stage',lead.stage||' → '||result);
     end if;
     insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Stage: '||coalesce(result,'no longer exists'));
   when 'assign' then
     result:=crm_fake.assign_by_rule(w,x.lead_id,s,f.created_by);
     insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,case result when 'assigned' then 'Given to an agent' when 'kept' then 'Already has an agent' else 'No agent could take it' end);
   when 'task' then
     if lead.id is not null then
       insert into public.tasks(tenant_id,id,lead_id,title,due_at,created_by) values(w,public.stable_id(r::text||':'||x.step),lead.id,btrim(s->>'title'),clock_timestamp()+make_interval(days=>(s->>'days')::integer),f.created_by) on conflict do nothing;
       insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,lead.id,'task','Task added: '||btrim(s->>'title'));
     end if;
     insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Follow-up: '||btrim(s->>'title'));
   when 'handoff' then
     insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Handed to a person');
     perform crm_fake.end_run(w,r,'handed_off',null); return 'handed_off';
   else null; end case;
     local_hour:=extract(hour from clock_timestamp() at time zone (select t.time_zone from public.tenants t where t.id=w))::integer;
   select p.id into stage from public.pipeline_stages p join public.leads l on l.tenant_id=p.tenant_id and l.stage=p.name where l.tenant_id=w and l.id=x.lead_id;
   select l.tags into lead.tags from public.leads l where l.tenant_id=w and l.id=x.lead_id;
   following:=crm_fake.next_step(g,x.step,stage,coalesce(lead.tags,'{}'),local_hour,answer,coalesce((select l.details from public.leads l where l.tenant_id=w and l.id=x.lead_id),'{}'));
   if s->>'type'='condition' then insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,case when following=crm_fake.jump(g,x.step,s->>'yes') then 'Check: yes' else 'Check: no' end); end if;
   if taking then
     taking:=false; answer:=null;
     if following is null then
       x.misses:=x.misses+1;
       insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Answer did not match an option');
       if x.misses>=2 then perform crm_fake.end_run(w,r,'handed_off','answer_not_understood'); return 'handed_off'; end if;
       following:=x.step;
     else
       x.misses:=0;
       insert into crm_fake.run_log(tenant_id,run_id,step,detail) values(w,r,x.step,'Answer matched an option');
     end if;
   end if;
   x.step:=following;
   update crm_fake.runs set step=x.step,misses=x.misses,state='ready' where tenant_id=w and id=r; x.state:='ready';
 end loop;
end $$;
create or replace function crm_fake.next_event() returns text
language plpgsql set search_path='' as $$
declare e crm_fake.automation_events; h crm_fake.threads; current_run uuid; f record; new_run uuid; verdict text;
begin
 select * into e from crm_fake.automation_events where done_at is null order by at,id limit 1 for update skip locked;
 if not found then return null; end if;
 update crm_fake.automation_events set done_at=clock_timestamp() where tenant_id=e.tenant_id and id=e.id;
 perform 1 from crm_fake.numbers where tenant_id=e.tenant_id order by phone for update;
 if e.thread_id is not null then
   select * into h from crm_fake.threads where tenant_id=e.tenant_id and id=e.thread_id;
   select id into current_run from crm_fake.runs where tenant_id=e.tenant_id and thread_id=e.thread_id and state in ('ready','waiting','asking') limit 1;
 end if;
 if e.kind='inbound' then
   if current_run is not null then return crm_fake.advance_run(e.tenant_id,current_run,e.body); end if;
   if h.human_at>clock_timestamp()-interval '24 hours' then return 'human'; end if;
 end if;
 for f in select w.id,w.published,w.created_by,nullif(lower(btrim(v.graph->'trigger'->>'keyword')),'') as keyword from public.workflows w
   join public.workflow_versions v on v.tenant_id=w.tenant_id and v.workflow_id=w.id and v.number=w.published
   where w.tenant_id=e.tenant_id and w.enabled and v.graph->'trigger'->>'type'=e.kind
   and (e.kind<>'stage' or v.graph->'trigger'->>'stage'=(select p.id::text from public.pipeline_stages p join public.leads l on l.tenant_id=p.tenant_id and l.stage=p.name where l.tenant_id=e.tenant_id and l.id=e.lead_id))
   and (e.kind<>'tag' or lower(btrim(v.graph->'trigger'->>'tag'))=e.body)
   and (e.kind<>'inbound' or nullif(btrim(v.graph->'trigger'->>'keyword'),'') is null or strpos(lower(e.body),lower(btrim(v.graph->'trigger'->>'keyword')))>0)
   and (e.lead_id is null or crm_fake.member_sees(e.tenant_id,e.lead_id,w.created_by))
   and (e.lead_id is not null or exists(select from public.memberships m where m.tenant_id=e.tenant_id and m.user_id=w.created_by and m.active and m.role='owner'))
   order by (nullif(btrim(v.graph->'trigger'->>'keyword'),'') is null),w.created_at,w.id loop
   -- A general welcome runs once a day for each conversation.
   continue when e.kind='inbound' and f.keyword is null and exists(select from crm_fake.runs r where r.tenant_id=e.tenant_id
     and r.workflow_id=f.id and r.thread_id=e.thread_id and r.started_at>clock_timestamp()-interval '24 hours');
   new_run:=gen_random_uuid();
   verdict:=crm_fake.reserve(e.tenant_id,'automation',new_run,1);
   if verdict='reserved' then perform crm_fake.resolve_capacity(e.tenant_id,'automation',new_run,'settled'); end if;
   -- A second automation never talks over one already running in the conversation.
   insert into crm_fake.runs(tenant_id,id,workflow_id,number,event_id,lead_id,thread_id,state,reason)
   values(e.tenant_id,new_run,f.id,f.published,e.id,e.lead_id,case when current_run is null then e.thread_id end,
     case when verdict='reserved' then 'ready' else 'stopped' end,case when verdict<>'reserved' then 'limit' end);
   return case when verdict='reserved' then 'started' else 'limit' end;
 end loop;
 return 'ignored';
end $$;
create or replace function public.save_workflow(workspace uuid,workflow uuid,expected integer,title text,graph jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 if workflow is null or title is null or btrim(title)='' or not crm_fake.valid_graph(workspace,graph) then raise invalid_parameter_value; end if;
 perform crm_fake.require_assigner(workspace,graph);
 if expected is null then
   insert into public.workflows(tenant_id,id,name,draft,created_by) values(workspace,workflow,btrim(title),graph,auth.uid()) on conflict do nothing;
   if not found and not exists(select from public.workflows x where x.tenant_id=workspace and x.id=workflow and x.created_by=auth.uid()
     and x.version=0 and x.name=btrim(title) and x.draft=graph) then raise exception 'refresh_required'; end if;
 else
   update public.workflows set name=btrim(title),draft=graph,version=version+1 where tenant_id=workspace and id=workflow and version=expected and created_by=auth.uid();
   if not found then raise exception 'refresh_required'; end if;
 end if;
end $$;
create or replace function public.publish_workflow(workspace uuid,workflow uuid,expected integer) returns void
language plpgsql security definer set search_path='' as $$
declare x public.workflows:=crm_fake.own_workflow(workspace,workflow);
begin
 if x.version<>expected then raise exception 'refresh_required'; end if;
 if not crm_fake.valid_graph(workspace,x.draft) then raise invalid_parameter_value; end if;
 perform crm_fake.require_assigner(workspace,x.draft);
 insert into public.workflow_versions(tenant_id,workflow_id,number,graph,published_by,templates) values(workspace,workflow,x.published+1,x.draft,auth.uid(),
   (select coalesce(jsonb_object_agg(t.id,crm_fake.template_digest(t)),'{}') from public.templates t where t.tenant_id=workspace
     and t.id::text in (select v->>'template' from jsonb_array_elements(x.draft->'steps') v where v->>'type'='template')));
 update public.workflows set published=published+1,enabled=true,version=version+1 where tenant_id=workspace and id=workflow;
end $$;
create or replace function public.update_lead(workspace uuid,lead uuid,expected integer,lead_name text,lead_phone text,lead_source text,lead_tags text[],lead_details jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare clean text[]; before text[];
begin
 perform public.require_lead_editor(workspace,lead);
 select coalesce(array_agg(distinct lower(btrim(t))),'{}') into clean from unnest(lead_tags) t where btrim(t)<>'';
 if lead_name is null or length(btrim(lead_name)) not between 1 and 100 or lead_name ~ '[[:cntrl:]]'
   or exists(select from unnest(clean) t where length(t)>30 or t ~ '[[:cntrl:]]')
   or not public.valid_details(workspace,lead_details) then raise invalid_parameter_value; end if;
 select tags into before from public.leads where tenant_id=workspace and id=lead for update;
 -- Values of archived fields stay on the lead.
 update public.leads l set name=btrim(lead_name),phone=nullif(btrim(lead_phone),''),source=nullif(btrim(lead_source),''),tags=clean,version=version+1,
   details=lead_details||coalesce((select jsonb_object_agg(d.key,d.value) from jsonb_each(l.details) d
     join public.lead_fields f on f.tenant_id=workspace and f.id::text=d.key and f.archived),'{}')
 where l.tenant_id=workspace and l.id=lead and l.version=expected;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details','Details updated');
 -- Only tags a person adds here start automations. Imports, merges and automations do not.
 if exists(select from public.workflows f where f.tenant_id=workspace and f.enabled) then
   insert into crm_fake.automation_events(tenant_id,id,kind,lead_id,thread_id,body)
   select workspace,gen_random_uuid(),'tag',lead,(select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead order by h.last_inbound desc limit 1),t
   from unnest(clean) t where not t=any(before);
 end if;
end $$;
drop function public.simulate_workflow(uuid,jsonb,uuid,text[],integer,text[]);
create function public.simulate_workflow(workspace uuid,graph jsonb,stage uuid,tags text[],hour integer,answers text[],sample_details jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare i integer:=1; following integer; s jsonb; trace jsonb:='[]'; used integer:=0; misses integer:=0; answer text; sample public.leads;
begin
 perform public.require_marketer(workspace);
 if not crm_fake.valid_graph(workspace,graph) or hour is null or hour not between 0 and 23 or cardinality(answers)>30 or jsonb_typeof(sample_details)<>'object' or length(sample_details::text)>20000 then raise invalid_parameter_value; end if;
 sample.name:='Mira';
 while i<=jsonb_array_length(graph->'steps') loop
   s:=graph->'steps'->(i-1); answer:=null;
   if misses=0 then trace:=trace||jsonb_build_object('step',i,'type',s->>'type','text',case when s->>'type' in ('message','ask') then crm_fake.step_text(s,'Mira')
     when s->>'type'='template' then (select crm_fake.template_message(t,(select coalesce(jsonb_object_agg(key,case when value->>'from'='field' then jsonb_build_object('from','text','text',t.samples->>key) else value end),'{}')
       from jsonb_each(s->'mapping')),sample) from public.templates t where t.tenant_id=workspace and t.id::text=s->>'template') end); end if;
   if s->>'type'='handoff' then return jsonb_build_object('trace',trace,'end','handed_off'); end if;
   if s->>'type'='ask' then
     used:=used+1; answer:=answers[used];
     if answer is null then return jsonb_build_object('trace',trace,'end','asking'); end if;
     trace:=trace||jsonb_build_object('step',i,'type','answer','text',left(answer,100));
   end if;
   following:=crm_fake.next_step(graph,i,stage,coalesce(tags,'{}'),hour,answer,sample_details);
   if following is null then
     misses:=misses+1;
     if misses=2 then return jsonb_build_object('trace',trace,'end','handed_off'); end if;
     trace:=trace||jsonb_build_object('step',i,'type','retry','text',crm_fake.step_text(s,'Mira'));
   else i:=following; misses:=0; end if;
 end loop;
 return jsonb_build_object('trace',trace,'end','done');
end $$;
revoke all on function public.simulate_workflow(uuid,jsonb,uuid,text[],integer,text[],jsonb) from public,anon;
grant execute on function public.simulate_workflow(uuid,jsonb,uuid,text[],integer,text[],jsonb) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
