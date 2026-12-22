-- Configurable pipeline, custom fields, lead details, tasks and activity.
-- Clients read through row policies and write only through these functions.
alter table public.tenants add column crm_version integer not null default 0;
create table public.pipeline_stages(
 tenant_id uuid not null references public.tenants(id), id uuid not null default gen_random_uuid(),
 name text not null check(length(name) between 1 and 40 and name=btrim(name) and name !~ '[[:cntrl:]]'),
 outcome text not null default 'open' check(outcome in ('open','won','lost')),
 position integer not null, primary key(tenant_id,id), unique(tenant_id,name));
create table public.lead_fields(
 tenant_id uuid not null references public.tenants(id), id uuid not null default gen_random_uuid(),
 label text not null check(length(label) between 1 and 40 and label=btrim(label) and label !~ '[[:cntrl:]]'),
 kind text not null check(kind in ('text','number','date','select','checkbox','link')),
 options text[] not null default '{}', position integer not null, archived boolean not null default false,
 primary key(tenant_id,id), unique(tenant_id,label), check((kind='select')=(cardinality(options)>0)));

create function public.seed_stages() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.pipeline_stages(tenant_id,name,outcome,position)
 values(new.id,'New','open',0),(new.id,'Contacted','open',1),(new.id,'Qualified','open',2),(new.id,'Closed','won',3);
 return new;
end $$;
insert into public.pipeline_stages(tenant_id,name,outcome,position)
 select t.id,s.name,s.outcome,s.position from public.tenants t
 cross join (values('New','open',0),('Contacted','open',1),('Qualified','open',2),('Closed','won',3)) s(name,outcome,position);
create trigger tenant_stages after insert on public.tenants for each row execute function public.seed_stages();

alter table public.leads drop constraint leads_stage_check, alter column stage drop default,
 add foreign key(tenant_id,stage) references public.pipeline_stages(tenant_id,name) on update cascade,
 add column phone text check(phone ~ '^[+][1-9][0-9]{7,14}$'),
 add column source text check(length(source) between 1 and 60),
 add column tags text[] not null default '{}' check(cardinality(tags)<=20),
 add column details jsonb not null default '{}' check(jsonb_typeof(details)='object'),
 add column created_at timestamptz not null default clock_timestamp();
create index leads_recent on public.leads(tenant_id,created_at desc,id);
create index leads_phone on public.leads(tenant_id,phone) where phone is not null;
create function public.first_stage() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.stage is null then
   select name into new.stage from public.pipeline_stages where tenant_id=new.tenant_id order by position,id limit 1;
 end if;
 return new;
end $$;
create trigger lead_stage before insert on public.leads for each row execute function public.first_stage();

create table public.lead_activity(
 tenant_id uuid not null, id uuid not null default gen_random_uuid(), lead_id uuid not null,
 at timestamptz not null default clock_timestamp(), actor uuid,
 kind text not null check(kind in ('created','note','stage','assignment','details','task')),
 body text not null check(length(body) between 1 and 2000),
 primary key(tenant_id,id), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id));
create index activity_recent on public.lead_activity(tenant_id,lead_id,at desc,id);
create table public.tasks(
 tenant_id uuid not null, id uuid not null, lead_id uuid not null,
 title text not null check(length(title) between 1 and 200 and title !~ '[[:cntrl:]]'),
 due_at timestamptz not null, done_at timestamptz, created_by uuid not null, version integer not null default 0,
 primary key(tenant_id,id), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id));
create index tasks_open on public.tasks(tenant_id,due_at,id) where done_at is null;
create index tasks_lead on public.tasks(tenant_id,lead_id);

alter table public.pipeline_stages enable row level security;
alter table public.lead_fields enable row level security;
alter table public.lead_activity enable row level security;
alter table public.tasks enable row level security;
revoke all on public.pipeline_stages,public.lead_fields,public.lead_activity,public.tasks from public,anon,authenticated;
grant select on public.pipeline_stages,public.lead_fields,public.lead_activity,public.tasks to authenticated;
create policy member on public.pipeline_stages for select to authenticated using(
 exists(select from public.memberships m where m.tenant_id=pipeline_stages.tenant_id and m.user_id=auth.uid() and m.active));
create policy member on public.lead_fields for select to authenticated using(
 exists(select from public.memberships m where m.tenant_id=lead_fields.tenant_id and m.user_id=auth.uid() and m.active));
-- The lead's own policy decides who can see its activity and tasks.
create policy lead_scope on public.lead_activity for select to authenticated using(
 exists(select from public.leads l where l.tenant_id=lead_activity.tenant_id and l.id=lead_activity.lead_id));
create policy lead_scope on public.tasks for select to authenticated using(
 exists(select from public.leads l where l.tenant_id=tasks.tenant_id and l.id=tasks.lead_id));

-- Locks membership and assignment, then applies the same scope as move_lead.
create function public.require_lead_editor(workspace uuid,lead uuid) returns void
language plpgsql security definer set search_path='' as $$
declare actor_role text; agent uuid;
begin
 select role into actor_role from public.memberships where tenant_id=workspace and user_id=auth.uid() and active for share;
 if not found or actor_role='analyst' then raise insufficient_privilege; end if;
 select assigned into agent from public.leads where tenant_id=workspace and id=lead for update;
 if not found then raise insufficient_privilege; end if;
 perform 1 from public.memberships where tenant_id=workspace and user_id=agent for share;
 if not public.visible_lead(workspace,agent) then raise insufficient_privilege; end if;
end $$;

create or replace function public.move_lead(workspace uuid,lead_id uuid,expected integer,next_stage text) returns void
language plpgsql security definer set search_path='' as $$
declare previous text;
begin
 perform public.require_lead_editor(workspace,lead_id);
 if not exists(select from public.pipeline_stages s where s.tenant_id=workspace and s.name=next_stage)
 then raise invalid_parameter_value; end if;
 select stage into previous from public.leads where tenant_id=workspace and id=lead_id;
 update public.leads set stage=next_stage,version=version+1 where tenant_id=workspace and id=lead_id and version=expected;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead_id,auth.uid(),'stage',previous||' → '||next_stage);
end $$;

create function public.log_lead() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(new.tenant_id,new.id,auth.uid(),
  case when tg_op='INSERT' then 'created' else 'assignment' end,
  case when tg_op='INSERT' then 'Lead created' when new.assigned is null then 'Lead unassigned' else 'Lead reassigned' end);
 return new;
end $$;
create trigger lead_created after insert on public.leads for each row execute function public.log_lead();
create trigger lead_reassigned after update of assigned on public.leads for each row
 when(old.assigned is distinct from new.assigned) execute function public.log_lead();

create function public.crm_config(workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.memberships m
   where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 return jsonb_build_object('version',(select crm_version from public.tenants where id=workspace),
 'stages',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'outcome',outcome) order by position,id),'[]')
   from public.pipeline_stages where tenant_id=workspace),
 'fields',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'label',label,'kind',kind,'options',options) order by position,id),'[]')
   from public.lead_fields where tenant_id=workspace and not archived));
end $$;

create function public.bump_config(workspace uuid,expected integer) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 update public.tenants set crm_version=crm_version+1 where id=workspace and crm_version=expected;
 if not found then raise exception 'refresh_required'; end if;
end $$;

-- Replaces the whole stage list. Leads in a removed stage move only to an explicit replacement.
create function public.save_pipeline(workspace uuid,expected integer,stages jsonb,replacement text) returns void
language plpgsql security definer set search_path='' as $$
declare s jsonb; place integer:=0; stage_id uuid; kept uuid[]:='{}'; target text:=nullif(btrim(replacement),'');
begin
 perform public.bump_config(workspace,expected);
 if stages is null or jsonb_typeof(stages)<>'array' or jsonb_array_length(stages) not between 1 and 12
 then raise invalid_parameter_value; end if;
 for s in select value from jsonb_array_elements(stages) loop
   stage_id:=(s->>'id')::uuid;
   if stage_id is null then
     insert into public.pipeline_stages(tenant_id,name,outcome,position)
     values(workspace,btrim(s->>'name'),s->>'outcome',place)
     on conflict(tenant_id,name) do update set outcome=excluded.outcome,position=excluded.position returning id into stage_id;
   else
     update public.pipeline_stages set name=btrim(s->>'name'),outcome=s->>'outcome',position=place
     where tenant_id=workspace and id=stage_id;
     if not found then raise invalid_parameter_value; end if;
   end if;
   if stage_id=any(kept) then raise invalid_parameter_value; end if;
   kept:=kept||stage_id; place:=place+1;
 end loop;
 if target is not null and not exists(select from public.pipeline_stages p where p.tenant_id=workspace and p.name=target and p.id=any(kept))
 then raise invalid_parameter_value; end if;
 if target is not null then
   with moved as (
     update public.leads l set stage=target,version=version+1 from public.pipeline_stages p
     where l.tenant_id=workspace and p.tenant_id=workspace and p.name=l.stage and not p.id=any(kept) returning l.id)
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body)
   select workspace,id,auth.uid(),'stage','Pipeline changed → '||target from moved;
 elsif exists(select from public.leads l join public.pipeline_stages p on p.tenant_id=l.tenant_id and p.name=l.stage
   where l.tenant_id=workspace and not p.id=any(kept)) then raise exception 'stage_in_use' using errcode='23503';
 end if;
 delete from public.pipeline_stages where tenant_id=workspace and not id=any(kept);
end $$;

-- Removed fields are archived with their values. Adding the same label and kind restores them.
create function public.save_fields(workspace uuid,expected integer,fields jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare f jsonb; place integer:=0; field_id uuid; kept uuid[]:='{}'; choices text[];
begin
 perform public.bump_config(workspace,expected);
 if fields is null or jsonb_typeof(fields)<>'array' or jsonb_array_length(fields)>30 then raise invalid_parameter_value; end if;
 for f in select value from jsonb_array_elements(fields) loop
   select coalesce(array_agg(distinct btrim(o)),'{}') into choices from jsonb_array_elements_text(coalesce(f->'options','[]')) o where btrim(o)<>'';
   if cardinality(choices)>30 or exists(select from unnest(choices) o where length(o)>60) then raise invalid_parameter_value; end if;
   if f->>'id' is null then
     insert into public.lead_fields(tenant_id,label,kind,options,position) values(workspace,btrim(f->>'label'),f->>'kind',choices,place)
     on conflict(tenant_id,label) do update set archived=false,options=excluded.options,position=excluded.position
       where lead_fields.kind=excluded.kind returning id into field_id;
   else
     update public.lead_fields set label=btrim(f->>'label'),options=choices,position=place,archived=false
     where tenant_id=workspace and id=(f->>'id')::uuid and kind=f->>'kind' returning id into field_id;
   end if;
   if field_id is null or field_id=any(kept) then raise invalid_parameter_value; end if;
   kept:=kept||field_id; place:=place+1;
 end loop;
 update public.lead_fields set archived=true where tenant_id=workspace and not id=any(kept) and not archived;
end $$;

-- Values are keyed by field ID. Unknown, archived or wrongly typed values are refused.
create function public.valid_details(workspace uuid,details jsonb) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare entry record; f public.lead_fields; v text;
begin
 if details is null or jsonb_typeof(details)<>'object' then return false; end if;
 for entry in select key,value from jsonb_each(details) loop
   select * into f from public.lead_fields where tenant_id=workspace and id::text=entry.key and not archived;
   if not found then return false; end if;
   if f.kind='checkbox' then
     if jsonb_typeof(entry.value)<>'boolean' then return false; end if;
   elsif f.kind='number' then
     if jsonb_typeof(entry.value)<>'number' then return false; end if;
   else
     if jsonb_typeof(entry.value)<>'string' then return false; end if;
     v:=entry.value#>>'{}';
     if length(v) not between 1 and 500 then return false; end if;
     if f.kind='select' and not v=any(f.options) then return false; end if;
     if f.kind='link' and v !~ '^https?://[^[:space:]]+$' then return false; end if;
     if f.kind='date' then
       if v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
       begin perform v::date; exception when others then return false; end;
     end if;
   end if;
 end loop;
 return true;
end $$;

-- The request ID is the lead ID, so a retry cannot create a second lead.
create function public.capture_lead(workspace uuid,request uuid,lead_name text,lead_phone text,lead_source text,assignee uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare v public.memberships; target uuid:=assignee;
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 select * into v from public.memberships where tenant_id=workspace and user_id=auth.uid() and active for share;
 if not found or v.role='analyst' then raise insufficient_privilege; end if;
 if v.role='agent' then target:=v.user_id; end if;
 if target is null and v.role<>'owner' then raise insufficient_privilege; end if;
 if target is not null then
   perform 1 from public.memberships where tenant_id=workspace and user_id=target and role='agent' and active
     and (v.role<>'manager' or team=v.team) for share;
   if not found then raise insufficient_privilege; end if;
 end if;
 if request is null or lead_name is null or length(btrim(lead_name)) not between 1 and 100 or lead_name ~ '[[:cntrl:]]'
 then raise invalid_parameter_value; end if;
 insert into public.leads(tenant_id,id,name,phone,source,assigned)
 values(workspace,request,btrim(lead_name),nullif(btrim(lead_phone),''),nullif(btrim(lead_source),''),target) on conflict do nothing;
 if not found and not exists(select from public.leads l where l.tenant_id=workspace and l.id=request
   and l.name=btrim(lead_name) and public.visible_lead(workspace,l.assigned)) then raise invalid_parameter_value; end if;
 return request;
end $$;

create function public.update_lead(workspace uuid,lead uuid,expected integer,lead_name text,lead_phone text,lead_source text,lead_tags text[],lead_details jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare clean text[];
begin
 perform public.require_lead_editor(workspace,lead);
 select coalesce(array_agg(distinct lower(btrim(t))),'{}') into clean from unnest(lead_tags) t where btrim(t)<>'';
 if lead_name is null or length(btrim(lead_name)) not between 1 and 100 or lead_name ~ '[[:cntrl:]]'
   or exists(select from unnest(clean) t where length(t)>30 or t ~ '[[:cntrl:]]')
   or not public.valid_details(workspace,lead_details) then raise invalid_parameter_value; end if;
 -- Values of archived fields stay on the lead.
 update public.leads l set name=btrim(lead_name),phone=nullif(btrim(lead_phone),''),source=nullif(btrim(lead_source),''),tags=clean,version=version+1,
   details=lead_details||coalesce((select jsonb_object_agg(d.key,d.value) from jsonb_each(l.details) d
     join public.lead_fields f on f.tenant_id=workspace and f.id::text=d.key and f.archived),'{}')
 where l.tenant_id=workspace and l.id=lead and l.version=expected;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details','Details updated');
end $$;

create function public.add_note(workspace uuid,lead uuid,request uuid,note text) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_editor(workspace,lead);
 if request is null or note is null or length(btrim(note)) not between 1 and 2000 then raise invalid_parameter_value; end if;
 insert into public.lead_activity(tenant_id,id,lead_id,actor,kind,body) values(workspace,request,lead,auth.uid(),'note',btrim(note)) on conflict do nothing;
 if not found and not exists(select from public.lead_activity a where a.tenant_id=workspace and a.id=request and a.lead_id=lead
   and a.actor=auth.uid() and a.kind='note' and a.body=btrim(note)) then raise invalid_parameter_value; end if;
end $$;

create function public.add_task(workspace uuid,lead uuid,request uuid,task_title text,due timestamptz) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_editor(workspace,lead);
 if request is null or task_title is null or length(btrim(task_title)) not between 1 and 200 or due is null
   or due not between clock_timestamp()-interval '1 day' and clock_timestamp()+interval '2 years' then raise invalid_parameter_value; end if;
 insert into public.tasks(tenant_id,id,lead_id,title,due_at,created_by) values(workspace,request,lead,btrim(task_title),due,auth.uid()) on conflict do nothing;
 if found then
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'task','Task added: '||btrim(task_title));
 elsif not exists(select from public.tasks t where t.tenant_id=workspace and t.id=request and t.lead_id=lead
   and t.created_by=auth.uid() and t.title=btrim(task_title)) then raise invalid_parameter_value; end if;
end $$;
create function public.finish_task(workspace uuid,task uuid,expected integer,done boolean) returns void
language plpgsql security definer set search_path='' as $$
declare target uuid; label text;
begin
 select lead_id,title into target,label from public.tasks where tenant_id=workspace and id=task;
 if not found or done is null then raise insufficient_privilege; end if;
 perform public.require_lead_editor(workspace,target);
 update public.tasks set done_at=case when done then clock_timestamp() end,version=version+1
 where tenant_id=workspace and id=task and version=expected and (done_at is null)=done;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body)
 values(workspace,target,auth.uid(),'task',case when done then 'Task done: ' else 'Task reopened: ' end||label);
end $$;

-- These three run as the caller, so row policies decide what is returned.
create function public.find_leads(workspace uuid,search text,in_stage text,skip integer)
returns table(id uuid,name text,stage text,version integer,phone text,assigned uuid,tags text[],next_due timestamptz)
language sql stable security invoker set search_path='' as $$
 select l.id,l.name,l.stage,l.version,l.phone,l.assigned,l.tags,
  (select min(t.due_at) from public.tasks t where t.tenant_id=l.tenant_id and t.lead_id=l.id and t.done_at is null)
 from public.leads l where l.tenant_id=workspace and (in_stage is null or l.stage=in_stage)
 and (coalesce(btrim(search),'')='' or strpos(lower(l.name),lower(btrim(search)))>0
   or strpos(l.phone,btrim(search))>0 or lower(btrim(search))=any(l.tags))
 order by l.created_at desc,l.id limit 21 offset least(greatest(skip,0),10000)
$$;
create function public.lead_detail(workspace uuid,lead uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',l.id,'name',l.name,'stage',l.stage,'version',l.version,'phone',l.phone,'source',l.source,
  'assigned',l.assigned,'tags',l.tags,'details',l.details,'created_at',l.created_at,
  'tasks',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select t.id,t.title,t.due_at,t.done_at,t.version from public.tasks t
    where t.tenant_id=workspace and t.lead_id=lead order by t.done_at nulls first,t.due_at,t.id limit 50) x),
  'activity',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select a.id,a.at,a.kind,a.body,a.actor=auth.uid() as mine from public.lead_activity a
    where a.tenant_id=workspace and a.lead_id=lead order by a.at desc,a.id limit 50) x))
 from public.leads l where l.tenant_id=workspace and l.id=lead
$$;
create function public.open_tasks(workspace uuid)
returns table(id uuid,title text,due_at timestamptz,version integer,lead_id uuid,lead_name text)
language sql stable security invoker set search_path='' as $$
 select t.id,t.title,t.due_at,t.version,l.id,l.name from public.tasks t
 join public.leads l on l.tenant_id=t.tenant_id and l.id=t.lead_id
 where t.tenant_id=workspace and t.done_at is null order by t.due_at,t.id limit 100
$$;

revoke all on function public.seed_stages(),public.first_stage(),public.log_lead(),public.require_lead_editor(uuid,uuid),
 public.bump_config(uuid,integer),public.valid_details(uuid,jsonb) from public,anon,authenticated;
revoke all on function public.crm_config(uuid),public.save_pipeline(uuid,integer,jsonb,text),public.save_fields(uuid,integer,jsonb),
 public.capture_lead(uuid,uuid,text,text,text,uuid),public.update_lead(uuid,uuid,integer,text,text,text,text[],jsonb),
 public.add_note(uuid,uuid,uuid,text),public.add_task(uuid,uuid,uuid,text,timestamptz),public.finish_task(uuid,uuid,integer,boolean),
 public.find_leads(uuid,text,text,integer),public.lead_detail(uuid,uuid),public.open_tasks(uuid) from public,anon;
grant execute on function public.crm_config(uuid),public.save_pipeline(uuid,integer,jsonb,text),public.save_fields(uuid,integer,jsonb),
 public.capture_lead(uuid,uuid,text,text,text,uuid),public.update_lead(uuid,uuid,integer,text,text,text,text[],jsonb),
 public.add_note(uuid,uuid,uuid,text),public.add_task(uuid,uuid,uuid,text,timestamptz),public.finish_task(uuid,uuid,integer,boolean),
 public.find_leads(uuid,text,text,integer),public.lead_detail(uuid,uuid),public.open_tasks(uuid) to authenticated;
