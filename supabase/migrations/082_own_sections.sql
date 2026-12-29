-- Sections a company builds itself (ADR 014, part 9): a name, typed fields and steps. No formulas and no code. An entry may belong to a lead,
-- and then follows who may see that lead. A private section is for owners and managers only.
create table crm_fake.custom_sections(
 tenant_id uuid not null references public.tenants(id), id uuid not null, name text not null check(length(name) between 1 and 30 and name=btrim(name) and name !~ '[[:cntrl:]]'),
 icon text not null check(icon ~ '^[a-zA-Z]{1,20}$'), fields jsonb not null, steps jsonb not null, private boolean not null, shown boolean not null default true, version integer not null default 0,
 created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create unique index custom_sections_named on crm_fake.custom_sections(tenant_id,lower(name));
create table crm_fake.custom_records(
 tenant_id uuid not null, id uuid not null, section_id uuid not null, lead_id uuid, title text not null check(length(title) between 1 and 100 and title=btrim(title) and title !~ '[[:cntrl:]]'),
 -- The step now, when the section has steps. details holds values by field, also of a field that was removed.
 step uuid, details jsonb not null, version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), changed_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,section_id) references crm_fake.custom_sections(tenant_id,id) on delete cascade, foreign key(tenant_id,lead_id) references public.leads(tenant_id,id));
create index custom_records_in on crm_fake.custom_records(tenant_id,section_id,changed_at desc,id); create index custom_records_lead on crm_fake.custom_records(tenant_id,lead_id) where lead_id is not null;
do $$ declare t text; begin
 foreach t in array array['custom_sections','custom_records'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
-- An erased lead takes its entries along, because they say something about that person. A joined lead passes them on.
create function crm_fake.release_records() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.custom_records set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else delete from crm_fake.custom_records where tenant_id=old.tenant_id and lead_id=old.id; end if;
 return old;
end $$;
create trigger release_records before delete on public.leads for each row execute function crm_fake.release_records();

create function crm_fake.own_boss(w uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.memberships m where m.tenant_id=w and m.user_id=auth.uid() and m.active and m.role in ('owner','manager'))
$$;
-- The section, if this person may use it now.
create function crm_fake.own_section(w uuid,section uuid) returns crm_fake.custom_sections language plpgsql stable security definer set search_path='' as $$
declare s crm_fake.custom_sections;
begin
 if not crm_fake.shop_member(w) then raise insufficient_privilege; end if;
 select * into s from crm_fake.custom_sections x where x.tenant_id=w and x.id=section;
 if s.id is null or s.private and not crm_fake.own_boss(w) then raise insufficient_privilege; end if;
 return s;
end $$;
create function crm_fake.own_seen(w uuid,lead uuid) returns boolean language sql stable security definer set search_path='' as $$
 select lead is null or exists(select from public.leads l where l.tenant_id=w and l.id=lead and public.visible_lead(w,l.assigned))
$$;
create function crm_fake.own_fields_ok(fields jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare f jsonb;
begin
 if fields is null or jsonb_typeof(fields)<>'array' or jsonb_array_length(fields)>20 then return false; end if;
 for f in select value from jsonb_array_elements(fields) loop
   if jsonb_typeof(f)<>'object' or (select count(*) from jsonb_object_keys(f))<>4 or jsonb_typeof(f->'label') is distinct from 'string' or coalesce(f->>'id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
     or f->>'label'<>btrim(f->>'label') or length(f->>'label') not between 1 and 40 or f->>'label' ~ '[[:cntrl:]]' or coalesce(f->>'kind','') not in ('text','number','money','date','select','checkbox','link') or jsonb_typeof(f->'options') is distinct from 'array' then return false; end if;
   if jsonb_array_length(f->'options')>30 or (f->>'kind'='select')<>(jsonb_array_length(f->'options')>0)
     or exists(select from jsonb_array_elements(f->'options') o where jsonb_typeof(o)<>'string' or length(o#>>'{}') not between 1 and 60 or o#>>'{}' ~ '[[:cntrl:]]') then return false; end if;
 end loop;
 return (select count(distinct x->>'id')=count(*) and count(distinct lower(x->>'label'))=count(*) from jsonb_array_elements(fields) x);
end $$;
create function crm_fake.own_steps_ok(steps jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare s jsonb;
begin
 if steps is null or jsonb_typeof(steps)<>'array' or jsonb_array_length(steps)>10 or jsonb_array_length(steps)=1 then return false; end if;
 for s in select value from jsonb_array_elements(steps) loop
   if jsonb_typeof(s)<>'object' or (select count(*) from jsonb_object_keys(s))<>3 or coalesce(s->>'id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' or jsonb_typeof(s->'name') is distinct from 'string'
     or s->>'name'<>btrim(s->>'name') or length(s->>'name') not between 1 and 40 or s->>'name' ~ '[[:cntrl:]]' or jsonb_typeof(s->'done') is distinct from 'boolean' then return false; end if;
 end loop;
 return (select count(distinct x->>'id')=count(*) and count(distinct lower(x->>'name'))=count(*) from jsonb_array_elements(steps) x);
end $$;
create function crm_fake.own_values_ok(fields jsonb,details jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare e record; f jsonb; v text;
begin
 if details is null or jsonb_typeof(details)<>'object' then return false; end if;
 for e in select key,value from jsonb_each(details) loop
   select x into f from jsonb_array_elements(fields) x where x->>'id'=e.key;
   if f is null then return false; end if;
   v:=e.value#>>'{}';
   case f->>'kind'
    when 'checkbox' then if jsonb_typeof(e.value)<>'boolean' then return false; end if;
    when 'number' then if jsonb_typeof(e.value)<>'number' or length(v)>30 then return false; end if;
    when 'money' then if jsonb_typeof(e.value)<>'number' or length(v)>30 or v::numeric not between 0 and 1000000000 or v::numeric<>round(v::numeric,2) then return false; end if;
    else
     if jsonb_typeof(e.value)<>'string' or length(v) not between 1 and 500 or v ~ '[[:cntrl:]]' then return false; end if;
     if f->>'kind'='select' and not (f->'options') ? v or f->>'kind'='link' and v !~ '^https?://[^[:space:]]+$' then return false; end if;
     if f->>'kind'='date' then
       if v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
       begin perform make_date(left(v,4)::integer,substr(v,6,2)::integer,right(v,2)::integer); exception when others then return false; end;
     end if;
   end case;
 end loop;
 return true;
end $$;

-- An analyst has none. Hidden ones are listed for the owner, who can show them again.
create function public.own_sections(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare boss boolean:=crm_fake.own_boss(workspace);
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if not crm_fake.shop_member(workspace) then return '[]'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'icon',s.icon,'fields',s.fields,'steps',s.steps,'private',s.private,'shown',s.shown,'version',s.version) order by s.created_at,s.id),'[]')
  from crm_fake.custom_sections s where s.tenant_id=workspace and (boss or not s.private) and (boss or s.shown));
end $$;
create function public.save_own_section(workspace uuid,section uuid,expected integer,name text,icon text,fields jsonb,steps jsonb,private boolean) returns void language plpgsql security definer set search_path='' as $$
declare s crm_fake.custom_sections; called text:=btrim(name);
begin
 perform public.require_workspace_owner(workspace);
 if section is null or called is null or called='' or not crm_fake.plain(called,30) or icon is null or icon !~ '^[a-zA-Z]{1,20}$' or private is null or not crm_fake.own_fields_ok(fields) or not crm_fake.own_steps_ok(steps) then raise invalid_parameter_value; end if;
 perform 1 from public.tenants t where t.id=workspace for no key update;
 select * into s from crm_fake.custom_sections x where x.tenant_id=workspace and x.id=section for update;
 if expected is null and s.id is not null then
   if s.version=0 and s.created_by=auth.uid() and s.name=called and s.fields=save_own_section.fields and s.steps=save_own_section.steps and s.private=save_own_section.private then return; end if;
   raise exception 'refresh_required';
 end if;
 if expected is not null and (s.id is null or s.version<>expected) then raise exception 'refresh_required'; end if;
 if exists(select from crm_fake.custom_sections x where x.tenant_id=workspace and x.id<>section and lower(x.name)=lower(called)) or exists(select from crm_fake.workspace_sections x where x.tenant_id=workspace and lower(x.name)=lower(called)) then raise exception 'name_taken' using errcode='CS001'; end if;
 if s.id is null then
   if (select count(*) from crm_fake.custom_sections x where x.tenant_id=workspace)>=10 then raise exception 'too_many' using errcode='54000'; end if;
   insert into crm_fake.custom_sections(tenant_id,id,name,icon,fields,steps,private,created_by) values(workspace,section,called,icon,fields,steps,private,auth.uid());
 else
   -- What was typed stays readable, so a field keeps its type.
   if exists(select from jsonb_array_elements(s.fields) a join jsonb_array_elements(save_own_section.fields) b on a->>'id'=b->>'id' where a->>'kind'<>b->>'kind') then raise invalid_parameter_value; end if;
   update crm_fake.custom_sections x set name=called,icon=save_own_section.icon,fields=save_own_section.fields,steps=save_own_section.steps,private=save_own_section.private,version=x.version+1 where x.tenant_id=workspace and x.id=section;
   -- An entry on a step that is gone goes to the first one.
   update crm_fake.custom_records r set step=(save_own_section.steps->0->>'id')::uuid,version=r.version+1 where r.tenant_id=workspace and r.section_id=section
     and r.step is distinct from (save_own_section.steps->0->>'id')::uuid and not exists(select from jsonb_array_elements(save_own_section.steps) x where (x->>'id')::uuid=r.step);
 end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),section,case when s.id is null then 'own section added' else 'own section changed' end);
end $$;
create function public.show_own_section(workspace uuid,section uuid,expected integer,shown boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 if shown is null then raise invalid_parameter_value; end if;
 update crm_fake.custom_sections x set shown=show_own_section.shown,version=x.version+1 where x.tenant_id=workspace and x.id=section and x.version=expected;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),section,'own section changed');
end $$;
-- Only an empty section can be deleted, so nobody loses entries by a tap.
create function public.delete_own_section(workspace uuid,section uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare s crm_fake.custom_sections;
begin
 perform public.require_workspace_owner(workspace);
 select * into s from crm_fake.custom_sections x where x.tenant_id=workspace and x.id=section for update;
 if s.id is null or expected is null or s.version<>expected then raise exception 'refresh_required'; end if;
 if exists(select from crm_fake.custom_records r where r.tenant_id=workspace and r.section_id=section) then raise exception 'has_entries' using errcode='CS002'; end if;
 delete from crm_fake.custom_sections x where x.tenant_id=workspace and x.id=section;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),section,'own section deleted');
end $$;

create function crm_fake.own_row(r crm_fake.custom_records,person text) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('id',r.id,'section',r.section_id,'title',r.title,'step',r.step,'details',r.details,'lead',r.lead_id,'lead_name',person,'version',r.version,'changed_at',r.changed_at)
$$;
create function public.own_records(workspace uuid,section uuid,at_step uuid,search text,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare s crm_fake.custom_sections:=crm_fake.own_section(workspace,section); words text:=lower(btrim(coalesce(search,'')));
begin
 if skip is null or skip not between 0 and 100000 or length(words)>60 then raise invalid_parameter_value; end if;
 return (with mine as materialized(select r as r,l.name as person from crm_fake.custom_records r left join public.leads l on l.tenant_id=r.tenant_id and l.id=r.lead_id
    where r.tenant_id=workspace and r.section_id=section and (r.lead_id is null or public.visible_lead(workspace,l.assigned))
     and (words='' or strpos(lower(r.title),words)>0 or strpos(lower(coalesce(l.name,'')),words)>0 or exists(select from jsonb_array_elements(s.fields) f where strpos(lower(r.details->>(f->>'id')),words)>0)))
  select jsonb_build_object('total',(select count(*) from mine),'steps',(select coalesce(jsonb_object_agg(x.step,x.n),'{}') from (select (m.r).step as step,count(*) as n from mine m where (m.r).step is not null group by 1) x),
   'records',(select coalesce(jsonb_agg(crm_fake.own_row(y.r,y.person) order by (y.r).changed_at desc,(y.r).id),'[]') from (select * from mine m where at_step is null or (m.r).step=at_step order by (m.r).changed_at desc,(m.r).id limit 21 offset skip) y)));
end $$;
create function public.lead_records(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or lead is null or not crm_fake.own_seen(workspace,lead) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.own_row(x.r,null) order by (x.r).changed_at desc,(x.r).id),'[]') from (select r as r from crm_fake.custom_records r join crm_fake.custom_sections s on s.tenant_id=r.tenant_id and s.id=r.section_id
  where r.tenant_id=workspace and r.lead_id=lead and s.shown and (not s.private or crm_fake.own_boss(workspace)) order by r.changed_at desc,r.id limit 50) x);
end $$;
-- Locks: the lead, then the section, then the entry.
create function public.save_record(workspace uuid,section uuid,record uuid,expected integer,lead uuid,title text,step uuid,details jsonb) returns void language plpgsql security definer set search_path='' as $$
declare s crm_fake.custom_sections; r crm_fake.custom_records; clean text:=btrim(title); target uuid:=step; was uuid; person uuid;
begin
 perform crm_fake.own_section(workspace,section);
 select x.lead_id into was from crm_fake.custom_records x where x.tenant_id=workspace and x.id=record;
 -- Always in the same order, so two people exchanging leads do not wait for each other.
 for person in select distinct x from unnest(array[lead,was]) x where x is not null order by x loop perform public.require_lead_editor(workspace,person); end loop;
 select * into s from crm_fake.custom_sections x where x.tenant_id=workspace and x.id=section for share;
 perform crm_fake.own_section(workspace,section);
 select * into r from crm_fake.custom_records x where x.tenant_id=workspace and x.id=record for update;
 if r.lead_id is distinct from was then raise exception 'refresh_required'; end if;
 if record is null or clean is null or clean='' or not crm_fake.plain(clean,100) or not crm_fake.own_values_ok(s.fields,details) then raise invalid_parameter_value; end if;
 if target is null then target:=(s.steps->0->>'id')::uuid; elsif not exists(select from jsonb_array_elements(s.steps) x where (x->>'id')::uuid=target) then raise exception 'refresh_required'; end if;
 if expected is null then
   if r.id is not null then
     if r.version=0 and r.created_by=auth.uid() and r.section_id=section and r.title=clean and r.details=save_record.details and r.lead_id is not distinct from lead then return; end if;
     raise exception 'refresh_required';
   end if;
   if not s.shown then raise exception 'section_hidden' using errcode='SC001'; end if;
   if (select count(*) from crm_fake.custom_records x where x.tenant_id=workspace and x.section_id=section)>=5000 then raise exception 'too_many' using errcode='54000'; end if;
   insert into crm_fake.custom_records(tenant_id,id,section_id,lead_id,title,step,details,created_by) values(workspace,record,section,lead,clean,target,details,auth.uid());
 else
   if r.id is null or r.section_id<>section or r.version<>expected then raise exception 'refresh_required'; end if;
   -- Values of removed fields stay.
   update crm_fake.custom_records x set lead_id=save_record.lead,title=clean,step=target,version=x.version+1,changed_at=clock_timestamp(),
     details=save_record.details||coalesce((select jsonb_object_agg(d.key,d.value) from jsonb_each(r.details) d where not exists(select from jsonb_array_elements(s.fields) f where f->>'id'=d.key)),'{}') where x.tenant_id=workspace and x.id=record;
 end if;
 -- A private section leaves no trace on the lead, where the whole team reads.
 if lead is not null and not s.private and (r.id is null or r.step is distinct from target or r.lead_id is distinct from lead) then
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details',s.name||': '||clean||coalesce(' → '||(select x->>'name' from jsonb_array_elements(s.steps) x where (x->>'id')::uuid=target),''));
 end if;
end $$;
create function public.delete_record(workspace uuid,record uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare r crm_fake.custom_records;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.own_boss(workspace) then raise insufficient_privilege; end if;
 select * into r from crm_fake.custom_records x where x.tenant_id=workspace and x.id=record;
 if r.id is null then raise exception 'refresh_required'; end if;
 if r.lead_id is not null then perform public.require_lead_editor(workspace,r.lead_id); end if;
 delete from crm_fake.custom_records x where x.tenant_id=workspace and x.id=record and x.version=expected and x.lead_id is not distinct from r.lead_id;
 if not found then raise exception 'refresh_required'; end if;
end $$;
create function crm_fake.own_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('section',s.name,'title',r.title,'step',(select x->>'name' from jsonb_array_elements(s.steps) x where (x->>'id')::uuid=r.step),'created_at',r.created_at,
  'details',(select coalesce(jsonb_object_agg(coalesce((select f->>'label' from jsonb_array_elements(s.fields) f where f->>'id'=d.key),d.key),d.value),'{}') from jsonb_each(r.details) d)) order by r.created_at,r.id),'[]')
 from crm_fake.custom_records r join crm_fake.custom_sections s on s.tenant_id=r.tenant_id and s.id=r.section_id where r.tenant_id=w and r.lead_id=lead
$$;
-- As before, and now also covering own sections.
create or replace function crm_fake.lead_file(workspace uuid, lead uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  'deals',(select coalesce(jsonb_agg(jsonb_build_object('title',d.title,'kind',d.kind,'step',d.step,'unit',d.item_id,'amount',d.amount,'currency','INR','state',d.state,'expected',d.expected,'created_at',d.created_at,'closed_at',d.closed_at) order by d.created_at,d.id),'[]') from public.deals d where d.tenant_id=workspace and d.lead_id=lead),
  'follow_ups',(select coalesce(jsonb_agg(jsonb_build_object('title',t.title,'due_at',t.due_at,'done_at',t.done_at) order by t.due_at,t.id),'[]') from public.tasks t where t.tenant_id=workspace and t.lead_id=lead),
  'messages',(select coalesce(jsonb_agg(jsonb_build_object('at',m.at,'direction',m.direction,'state',m.state,'delivery',m.progress,'text',m.body) order by m.at,m.direction),'[]') from (
    select i.occurred_at as at,'in' as direction,null as state,null as progress,i.body from crm_fake.threads h join crm_fake.inbound i on i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.progress,o.body from crm_fake.threads h join crm_fake.outbound_intents o on o.tenant_id=h.tenant_id and o.thread_id=h.id
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.progress,o.body from crm_fake.outbound_intents o where o.tenant_id=workspace and o.lead_id=lead and o.thread_id is null) m),
  'conversation_notes',(select coalesce(jsonb_agg(jsonb_build_object('at',x.at,'text',x.body) order by x.at,x.id),'[]') from crm_fake.threads h join crm_fake.thread_notes x on x.tenant_id=h.tenant_id and x.thread_id=h.id
    where h.tenant_id=workspace and h.lead_id=lead and x.body is not null),
  'files',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'at',f.created_at,'name',f.name,'type',f.type,'size',octet_length(f.bytes)) order by f.created_at,f.id),'[]') from crm_fake.threads h join crm_fake.chat_files f on f.tenant_id=h.tenant_id and f.thread_id=h.id
    where h.tenant_id=workspace and h.lead_id=lead),
  'campaigns',(select coalesce(jsonb_agg(jsonb_build_object('campaign',c.name,'at',c.scheduled_at,'state',r.state,'delivery',r.progress,'phone',r.phone,'header',crm_fake.template_header(t),'text',r.body,'footer',t.footer) order by c.scheduled_at,r.id),'[]')
    from crm_fake.recipients r join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id
    join public.templates t on t.tenant_id=c.tenant_id and t.id=c.template_id where r.tenant_id=workspace and r.lead_id=lead),
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'payments',crm_fake.dues_of(workspace,lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
do $$ declare f text; begin
 foreach f in array array['own_sections(uuid)','save_own_section(uuid,uuid,integer,text,text,jsonb,jsonb,boolean)','show_own_section(uuid,uuid,integer,boolean)','delete_own_section(uuid,uuid,integer)','own_records(uuid,uuid,uuid,text,integer)','lead_records(uuid,uuid)','save_record(uuid,uuid,uuid,integer,uuid,text,uuid,jsonb)','delete_record(uuid,uuid,integer)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
