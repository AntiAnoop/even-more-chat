-- Deterministic automations. Steps only move forward, so every run ends within 30 steps.
create table public.workflows(
 tenant_id uuid not null references public.tenants(id), id uuid not null,
 name text not null check(length(name) between 1 and 80 and name !~ '[[:cntrl:]]'),
 draft jsonb not null, enabled boolean not null default false, published integer not null default 0,
 created_by uuid not null, version integer not null default 0, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id));
create table public.workflow_versions(
 tenant_id uuid not null, workflow_id uuid not null, number integer not null, graph jsonb not null,
 published_by uuid not null, published_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,workflow_id,number), foreign key(tenant_id,workflow_id) references public.workflows(tenant_id,id));
create trigger workflow_versions_immutable before update or delete on public.workflow_versions for each row execute function public.keep_history();
create table crm_fake.automation_events(
 tenant_id uuid not null references public.tenants(id), id uuid not null, kind text not null check(kind in ('inbound','stage','created')),
 lead_id uuid, thread_id uuid, body text, at timestamptz not null default clock_timestamp(), done_at timestamptz, primary key(tenant_id,id));
create index events_waiting on crm_fake.automation_events(at,id) where done_at is null;
create table crm_fake.runs(
 tenant_id uuid not null, id uuid not null default gen_random_uuid(), workflow_id uuid not null, number integer not null, event_id uuid not null,
 lead_id uuid, thread_id uuid, state text not null check(state in ('ready','waiting','asking','done','handed_off','stopped')),
 step integer not null default 1, run_at timestamptz not null default clock_timestamp(), misses integer not null default 0, reason text,
 started_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id), unique(tenant_id,workflow_id,event_id),
 foreign key(tenant_id,workflow_id,number) references public.workflow_versions(tenant_id,workflow_id,number),
 foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,thread_id) references crm_fake.threads(tenant_id,id));
create index runs_due on crm_fake.runs(run_at) where state in ('ready','waiting','asking');
create index runs_thread on crm_fake.runs(tenant_id,thread_id) where state in ('ready','waiting','asking');
create index runs_recent on crm_fake.runs(tenant_id,workflow_id,started_at desc);
create table crm_fake.run_log(
 tenant_id uuid not null, run_id uuid not null, seq bigint generated always as identity, step integer, detail text not null,
 at timestamptz not null default clock_timestamp(), primary key(tenant_id,run_id,seq), foreign key(tenant_id,run_id) references crm_fake.runs(tenant_id,id));
alter table public.workflows enable row level security;
alter table public.workflow_versions enable row level security;
alter table crm_fake.automation_events enable row level security;
alter table crm_fake.runs enable row level security;
alter table crm_fake.run_log enable row level security;
revoke all on public.workflows,public.workflow_versions,crm_fake.automation_events,crm_fake.runs,crm_fake.run_log from public,anon,authenticated;
alter table crm_fake.threads add column human_at timestamptz;
alter table crm_fake.outbound_intents add column run_id uuid;

-- The same text always gives the same ID, in the standard format that clients validate.
create function public.stable_id(seed text) returns uuid language sql immutable set search_path='' as $$
 select overlay(overlay(md5(seed) placing '8' from 13 for 1) placing '8' from 17 for 1)::uuid
$$;
revoke all on function public.stable_id(text) from public,anon,authenticated;

-- 'next', 'end' or the ID of a later step. Returns 0 when the target is not allowed.
create function crm_fake.jump(graph jsonb,here integer,target text) returns integer
language sql immutable set search_path='' as $$
 select case when coalesce(target,'next')='next' then here+1 when target='end' then jsonb_array_length(graph->'steps')+1
   else coalesce((select n::integer from jsonb_array_elements(graph->'steps') with ordinality s(v,n) where v->>'id'=target and n>here limit 1),0) end
$$;
create function crm_fake.valid_graph(w uuid,graph jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 for s in select value from jsonb_array_elements(graph->'steps') loop
   n:=n+1;
   if jsonb_typeof(s)<>'object' or not coalesce(s->>'id' ~ '^[a-z0-9]{1,20}$',false) or s->>'id' in ('next','end') or s->>'id'=any(ids) then return false; end if;
   ids:=ids||(s->>'id');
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
       when 'tag' then length(btrim(s->>'value')) between 1 and 30
       when 'hours' then s->>'value' ~ '^([01]?[0-9]|2[0-3])-([01]?[0-9]|2[0-4])$' end,false) then return false; end if;
   when 'wait' then if not coalesce(s->>'minutes' ~ '^[0-9]{1,5}$' and (s->>'minutes')::integer between 1 and 43200,false) then return false; end if;
   when 'tag' then if not coalesce(length(btrim(s->>'tag')) between 1 and 30 and s->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
   when 'stage' then if not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=s->>'stage') then return false; end if;
   when 'task' then if not coalesce(length(btrim(s->>'title')) between 1 and 200 and s->>'title' !~ '[[:cntrl:]]' and s->>'days' ~ '^[0-9]{1,2}$' and (s->>'days')::integer<=30,false) then return false; end if;
   when 'handoff' then null;
   else return false; end case;
 end loop;
 return true;
end $$;
-- The one place that decides where a run goes. Used by real runs and by the simulator.
-- Returns null when an answer matches no option.
create function crm_fake.next_step(graph jsonb,here integer,stage uuid,tags text[],hour integer,answer text) returns integer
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
   else pass:=case s->>'test' when 'stage' then stage::text=s->>'value' else lower(btrim(s->>'value'))=any(tags) end; end if;
   return crm_fake.jump(graph,here,case when coalesce(pass,false) then s->>'yes' else s->>'no' end);
 end if;
 return here+1;
end $$;
create function crm_fake.step_text(s jsonb,lead_name text) returns text
language sql immutable set search_path='' as $$
 select array_to_string(regexp_split_to_array(btrim(s->>'text'),'\{\{name\}\}'),coalesce(nullif(btrim(regexp_replace(lead_name,'[[:space:]]+',' ','g')),''),'there'))
 ||case when s->>'type'='ask' then (select string_agg(E'\n'||n||'. '||btrim(v->>'label'),'' order by n) from jsonb_array_elements(s->'options') with ordinality x(v,n)) else '' end
$$;

create function public.save_workflow(workspace uuid,workflow uuid,expected integer,title text,graph jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 if workflow is null or title is null or btrim(title)='' or not crm_fake.valid_graph(workspace,graph) then raise invalid_parameter_value; end if;
 if expected is null then
   insert into public.workflows(tenant_id,id,name,draft,created_by) values(workspace,workflow,btrim(title),graph,auth.uid()) on conflict do nothing;
   if not found and not exists(select from public.workflows x where x.tenant_id=workspace and x.id=workflow and x.created_by=auth.uid()
     and x.version=0 and x.name=btrim(title) and x.draft=graph) then raise exception 'refresh_required'; end if;
 else
   update public.workflows set name=btrim(title),draft=graph,version=version+1 where tenant_id=workspace and id=workflow and version=expected and created_by=auth.uid();
   if not found then raise exception 'refresh_required'; end if;
 end if;
end $$;
create function crm_fake.own_workflow(w uuid,workflow uuid) returns public.workflows
language plpgsql security definer set search_path='' as $$
declare x public.workflows;
begin
 perform public.require_marketer(w);
 select * into x from public.workflows where tenant_id=w and id=workflow for update;
 if not found or (x.created_by<>auth.uid() and not exists(select from public.memberships m
   where m.tenant_id=w and m.user_id=auth.uid() and m.active and m.role='owner')) then raise insufficient_privilege; end if;
 return x;
end $$;
create function public.publish_workflow(workspace uuid,workflow uuid,expected integer) returns void
language plpgsql security definer set search_path='' as $$
declare x public.workflows:=crm_fake.own_workflow(workspace,workflow);
begin
 if x.version<>expected then raise exception 'refresh_required'; end if;
 if not crm_fake.valid_graph(workspace,x.draft) then raise invalid_parameter_value; end if;
 insert into public.workflow_versions(tenant_id,workflow_id,number,graph,published_by) values(workspace,workflow,x.published+1,x.draft,auth.uid());
 update public.workflows set published=published+1,enabled=true,version=version+1 where tenant_id=workspace and id=workflow;
end $$;
-- Turning a workflow off also holds its unfinished runs.
create function public.switch_workflow(workspace uuid,workflow uuid,expected integer,active boolean) returns void
language plpgsql security definer set search_path='' as $$
declare x public.workflows:=crm_fake.own_workflow(workspace,workflow);
begin
 if x.version<>expected or active is null or x.published=0 or x.enabled=active then raise exception 'refresh_required'; end if;
 update public.workflows set enabled=active,version=version+1 where tenant_id=workspace and id=workflow;
end $$;
create function public.list_workflows(workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
   select f.id,f.name,f.draft,f.enabled,f.published,f.version,f.created_by=auth.uid() as mine,
    f.published>0 and f.draft is distinct from (select v.graph from public.workflow_versions v where v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published) as changed,
    (select coalesce(jsonb_object_agg(s.state,s.n),'{}') from (select r.state,count(*) n from crm_fake.runs r where r.tenant_id=f.tenant_id and r.workflow_id=f.id group by r.state) s) as counts,
    (select coalesce(jsonb_agg(to_jsonb(y)),'[]') from (select r.id,r.state,r.reason,r.started_at,l.name as lead_name,
      (select coalesce(jsonb_agg(g.detail order by g.seq),'[]') from crm_fake.run_log g where g.tenant_id=r.tenant_id and g.run_id=r.id) as log
      from crm_fake.runs r left join public.leads l on l.tenant_id=r.tenant_id and l.id=r.lead_id
      where r.tenant_id=f.tenant_id and r.workflow_id=f.id and (r.lead_id is null or public.visible_lead(r.tenant_id,l.assigned)) order by r.started_at desc,r.id limit 5) y) as recent
   from public.workflows f where f.tenant_id=workspace and (f.created_by=auth.uid() or exists(select from public.memberships m
     where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role='owner'))
   order by f.created_at desc,f.id limit 50) x);
end $$;
-- Same decisions as a real run, with no writes, messages or usage.
create function public.simulate_workflow(workspace uuid,graph jsonb,stage uuid,tags text[],hour integer,answers text[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare i integer:=1; following integer; s jsonb; trace jsonb:='[]'; used integer:=0; misses integer:=0; answer text;
begin
 perform public.require_marketer(workspace);
 if not crm_fake.valid_graph(workspace,graph) or hour is null or hour not between 0 and 23 or cardinality(answers)>30 then raise invalid_parameter_value; end if;
 while i<=jsonb_array_length(graph->'steps') loop
   s:=graph->'steps'->(i-1); answer:=null;
   if misses=0 then trace:=trace||jsonb_build_object('step',i,'type',s->>'type','text',case when s->>'type' in ('message','ask') then crm_fake.step_text(s,'Mira') end); end if;
   if s->>'type'='handoff' then return jsonb_build_object('trace',trace,'end','handed_off'); end if;
   if s->>'type'='ask' then
     used:=used+1; answer:=answers[used];
     if answer is null then return jsonb_build_object('trace',trace,'end','asking'); end if;
     trace:=trace||jsonb_build_object('step',i,'type','answer','text',left(answer,100));
   end if;
   following:=crm_fake.next_step(graph,i,stage,coalesce(tags,'{}'),hour,answer);
   if following is null then
     misses:=misses+1;
     if misses=2 then return jsonb_build_object('trace',trace,'end','handed_off'); end if;
     trace:=trace||jsonb_build_object('step',i,'type','retry','text',crm_fake.step_text(s,'Mira'));
   else i:=following; misses:=0; end if;
 end loop;
 return jsonb_build_object('trace',trace,'end','done');
end $$;

-- Events are recorded only while a published automation is on, so enabling one never replays the past.
create function crm_fake.capture_event() returns trigger language plpgsql security definer set search_path='' as $$
declare wanted text; h crm_fake.threads; message crm_fake.inbound;
begin
 if tg_table_name='messages' then wanted:='inbound'; elsif new.kind='stage' and new.actor is null then return new; else wanted:=new.kind; end if;
 if not exists(select from public.workflows f where f.tenant_id=new.tenant_id and f.enabled) then return new; end if;
 if wanted='inbound' then
   select * into h from crm_fake.threads where tenant_id=new.tenant_id and id=new.thread_id;
   select * into message from crm_fake.inbound where tenant_id=new.tenant_id and id=new.inbound_id;
   if message.kind<>'text' then return new; end if;
   insert into crm_fake.automation_events(tenant_id,id,kind,lead_id,thread_id,body) values(new.tenant_id,new.inbound_id,'inbound',h.lead_id,h.id,message.body) on conflict do nothing;
 else
   insert into crm_fake.automation_events(tenant_id,id,kind,lead_id,thread_id) values(new.tenant_id,new.id,wanted,new.lead_id,
     (select t.id from crm_fake.threads t where t.tenant_id=new.tenant_id and t.lead_id=new.lead_id order by t.last_inbound desc limit 1)) on conflict do nothing;
 end if;
 return new;
end $$;
create trigger inbound_event after insert on crm_fake.messages for each row execute function crm_fake.capture_event();
-- Stage changes made by automations have no actor, so they cannot trigger more automations.
create trigger activity_event after insert on public.lead_activity for each row when(new.kind in ('created','stage')) execute function crm_fake.capture_event();

-- A reply written by a person ends every bot run in that conversation.
create function crm_fake.human_takes_over() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update crm_fake.threads set human_at=clock_timestamp() where tenant_id=new.tenant_id and id=new.thread_id;
 update crm_fake.runs set state='stopped',reason='human_replied' where tenant_id=new.tenant_id and thread_id=new.thread_id and state in ('ready','waiting','asking');
 return new;
end $$;
create trigger human_reply after update of created_by on crm_fake.outbound_intents for each row
 when(old.created_by is null and new.created_by is not null) execute function crm_fake.human_takes_over();

create function crm_fake.end_run(w uuid,r uuid,final text,why text) returns void
language plpgsql set search_path='' as $$
declare x crm_fake.runs; author uuid;
begin
 update crm_fake.runs set state=final,reason=why where tenant_id=w and id=r returning * into x;
 if final='handed_off' then
   if x.thread_id is not null then update crm_fake.threads set human_at=clock_timestamp() where tenant_id=w and id=x.thread_id; end if;
   if x.lead_id is not null then
     select created_by into author from public.workflows where tenant_id=w and id=x.workflow_id;
     insert into public.tasks(tenant_id,id,lead_id,title,due_at,created_by) values(w,x.id,x.lead_id,'Reply to this customer',clock_timestamp(),author) on conflict do nothing;
     insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,x.lead_id,'task','Automation asked a person to reply');
   end if;
 end if;
end $$;
-- Lock order everywhere: number, then run. A repeated call cannot repeat a step, because each call is one transaction.
create function crm_fake.advance_run(w uuid,r uuid,answer text) returns text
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
   -- Hours use India time until workspaces have their own time zone.
   local_hour:=extract(hour from clock_timestamp() at time zone 'Asia/Kolkata')::integer;
   select p.id into stage from public.pipeline_stages p join public.leads l on l.tenant_id=p.tenant_id and l.stage=p.name where l.tenant_id=w and l.id=x.lead_id;
   select l.tags into lead.tags from public.leads l where l.tenant_id=w and l.id=x.lead_id;
   following:=crm_fake.next_step(g,x.step,stage,coalesce(lead.tags,'{}'),local_hour,answer);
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
-- One event at a time: it answers a waiting question or starts at most one automation per kind of trigger.
create function crm_fake.next_event() returns text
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

-- As 017, and a bot message is cancelled if its run was stopped by a person or an opt-out.
create or replace function crm_fake.begin_attempt(w uuid,e uuid) returns uuid
language plpgsql set search_path='' as $$
declare item crm_fake.outbound_intents; token uuid;
begin
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'capacity_requires_read_committed'; end if;
 select * into item from crm_fake.outbound_intents where tenant_id=w and id=e for update;
 if not found or item.state<>'queued' then return null; end if;
 if not crm_fake.reply_allowed(w,item.thread_id)
   or (item.created_by is not null and not crm_fake.sender_allowed(w,item.thread_id,item.created_by))
   or (item.run_id is not null and exists(select from crm_fake.runs r where r.tenant_id=w and r.id=item.run_id and r.state='stopped')) then
   if crm_fake.resolve_capacity(w,'outbound',e,'released')<>'released' then
     raise exception 'reservation_mismatch';
   end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=w and id=e;
   return null;
 end if;
 perform 1 from crm_fake.reservations where tenant_id=w and event_id=e and resource='outbound'
   and state='reserved' and units=1 for update;
 if not found then raise exception 'reservation_mismatch'; end if;
 token:=gen_random_uuid();
 update crm_fake.outbound_intents set state='sending',attempt=token,started_at=clock_timestamp()
 where tenant_id=w and id=e;
 return token;
end $$;

-- As 017, and marks messages written by an automation.
create or replace function public.demo_thread(workspace uuid,thread uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare h crm_fake.threads; reply text; items jsonb;
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid())
 then raise insufficient_privilege; end if;
 select * into strict h from crm_fake.threads where tenant_id=workspace and id=thread;
 reply:=case
   when h.opted_out or exists(select from crm_fake.inbound i where i.tenant_id=workspace
     and i.phone=h.phone and i.contact=h.contact and i.kind='opt_out') then 'opted_out'
   when not exists(select from crm_fake.numbers n where n.tenant_id=workspace
     and n.phone=h.phone and n.enabled) then 'disabled'
   when h.last_inbound<=clock_timestamp()-interval '24 hours' then 'window_closed'
   else 'open' end;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.at,x.id),'[]') into items from (
   select * from (
     select i.id,'in' as direction,i.body,least(i.occurred_at,i.received_at) as at,null::text as state,false as bot
     from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
     where m.tenant_id=workspace and m.thread_id=thread
     union all
     select o.id,'out',o.body,o.created_at,o.state,o.run_id is not null from crm_fake.outbound_intents o
     where o.tenant_id=workspace and o.thread_id=thread
   ) every_item order by at desc,id desc limit 50
 ) x;
 return jsonb_build_object('reply',reply,'items',items);
end $$;

revoke all on all functions in schema crm_fake from public,anon,authenticated;
revoke all on function public.save_workflow(uuid,uuid,integer,text,jsonb),public.publish_workflow(uuid,uuid,integer),public.switch_workflow(uuid,uuid,integer,boolean),
 public.list_workflows(uuid),public.simulate_workflow(uuid,jsonb,uuid,text[],integer,text[]) from public,anon;
grant execute on function public.save_workflow(uuid,uuid,integer,text,jsonb),public.publish_workflow(uuid,uuid,integer),public.switch_workflow(uuid,uuid,integer,boolean),
 public.list_workflows(uuid),public.simulate_workflow(uuid,jsonb,uuid,text[],integer,text[]) to authenticated;
