-- Stage colours, starter pipelines, tags in chats, custom fields in search and campaigns, and automations for follow-ups that are due.
alter table public.pipeline_stages add column color text check(color in ('grey','teal','blue','purple','amber','red','green'));
create or replace function public.crm_config(workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.memberships m
   where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 return jsonb_build_object('version',(select crm_version from public.tenants where id=workspace),
 'stages',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'outcome',outcome,'color',color) order by position,id),'[]')
   from public.pipeline_stages where tenant_id=workspace),
 'fields',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'label',label,'kind',kind,'options',options) order by position,id),'[]')
   from public.lead_fields where tenant_id=workspace and not archived));
end $$;
-- A stage sent without a colour, as older apps do, keeps the one it has.
create or replace function public.save_pipeline(workspace uuid,expected integer,stages jsonb,replacement text) returns void
language plpgsql security definer set search_path='' as $$
declare s jsonb; place integer:=0; stage_id uuid; kept uuid[]:='{}'; target text:=nullif(btrim(replacement),'');
begin
 perform public.bump_config(workspace,expected);
 if stages is null or jsonb_typeof(stages)<>'array' or jsonb_array_length(stages) not between 1 and 12
 then raise invalid_parameter_value; end if;
 for s in select value from jsonb_array_elements(stages) loop
   stage_id:=(s->>'id')::uuid;
   if stage_id is null then
     insert into public.pipeline_stages(tenant_id,name,outcome,position,color)
     values(workspace,btrim(s->>'name'),s->>'outcome',place,s->>'color')
     on conflict(tenant_id,name) do update set outcome=excluded.outcome,position=excluded.position,color=coalesce(excluded.color,pipeline_stages.color) returning id into stage_id;
   else
     update public.pipeline_stages set name=btrim(s->>'name'),outcome=s->>'outcome',position=place,color=case when s ? 'color' then s->>'color' else color end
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
-- Creates a workspace that already has the stages and time zone of its kind of business.
create function public.start_workspace(workspace_name text,stages jsonb,zone text) returns uuid
language plpgsql security definer set search_path='' as $$
declare w uuid;
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 if stages is null or jsonb_typeof(stages)<>'array' or jsonb_array_length(stages) not between 1 and 12 or zone is null
   or not exists(select from pg_catalog.pg_timezone_names z where z.name=zone) then raise invalid_parameter_value; end if;
 w:=public.create_workspace(workspace_name);
 delete from public.pipeline_stages p where p.tenant_id=w;
 insert into public.pipeline_stages(tenant_id,name,outcome,position,color)
 select w,btrim(s.value->>'name'),s.value->>'outcome',s.ordinality-1,s.value->>'color' from jsonb_array_elements(stages) with ordinality s;
 update public.tenants t set time_zone=zone where t.id=w;
 return w;
end $$;

-- What a person types in a lead search: part of a name, number or custom field, or a whole tag.
create function public.lead_matches(l public.leads,search text) returns boolean
language sql stable security invoker set search_path='' as $$
 select l.id is not null and (coalesce(btrim(search),'')='' or strpos(lower(l.name),lower(btrim(search)))>0 or coalesce(strpos(l.phone,btrim(search))>0,false) or lower(btrim(search))=any(l.tags)
  or exists(select from jsonb_each_text(l.details) d join public.lead_fields f on f.tenant_id=l.tenant_id and f.id::text=d.key
   where not f.archived and f.kind<>'checkbox' and strpos(lower(d.value),lower(btrim(search)))>0))
$$;
create or replace function public.find_leads(workspace uuid,search text,in_stage text,skip integer)
returns table(id uuid,name text,stage text,version integer,phone text,assigned uuid,tags text[],next_due timestamptz)
language sql stable security invoker set search_path='' as $$
 select l.id,l.name,l.stage,l.version,l.phone,l.assigned,l.tags,
  (select min(t.due_at) from public.tasks t where t.tenant_id=l.tenant_id and t.lead_id=l.id and t.done_at is null)
 from public.leads l where l.tenant_id=workspace and (in_stage is null or l.stage=in_stage)
 and public.lead_matches(l,search)
 order by l.created_at desc,l.id limit 21 offset least(greatest(skip,0),10000)
$$;
create or replace function public.lead_board(workspace uuid,search text) returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('stage',s.name,'outcome',s.outcome,'color',s.color,'total',c.total,'leads',c.leads) order by s.position,s.name),'[]')
 from public.pipeline_stages s cross join lateral (
  select count(*) as total,coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'stage',m.stage,'version',m.version,'phone',m.phone,
    'assigned',m.assigned,'tags',m.tags,'next_due',(select min(t.due_at) from public.tasks t where t.tenant_id=workspace and t.lead_id=m.id and t.done_at is null)) order by m.n) filter(where m.n<=20),'[]') as leads
  from (select l.*,row_number() over(order by l.created_at desc,l.id) as n from public.leads l where l.tenant_id=workspace and l.stage=s.name
   and public.lead_matches(l,search)) m) c
 where s.tenant_id=workspace
$$;
create or replace function public.chat_list(workspace uuid,show text,words text,amount integer,chosen uuid,person uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare wanted text:=lower(btrim(coalesce(words,''))); digits text:=regexp_replace(coalesce(words,''),'[^0-9]','','g');
begin
 if not public.verified_member() or not exists(select from public.memberships v where v.tenant_id=workspace and v.user_id=auth.uid() and v.active and v.role in ('owner','manager','agent')) then raise insufficient_privilege; end if;
 if show is null or show not in ('open','unread','done') or amount is null or amount not between 1 and 500 or length(wanted)>100 then raise invalid_parameter_value; end if;
 return (with mine as materialized (select r.* from crm_fake.chat_rows(workspace) r),
  hits as (select m.* from mine m where m.done=(show='done') and (show<>'unread' or m.unread>0) and (wanted='' or position(wanted in lower(coalesce(m.lead_name,'')))>0
    or exists(select from public.leads l where l.tenant_id=workspace and l.id=m.lead_id and wanted=any(l.tags))
    or (length(digits)>=4 and exists(select from public.leads l where l.tenant_id=workspace and l.id=m.lead_id and position(digits in l.phone)>0))
    or exists(select from crm_fake.messages x join crm_fake.inbound i on i.tenant_id=x.tenant_id and i.id=x.inbound_id where x.tenant_id=workspace and x.thread_id=m.thread_id and position(wanted in lower(i.body))>0)
    or exists(select from crm_fake.outbound_intents o where o.tenant_id=workspace and o.thread_id=m.thread_id and position(wanted in lower(o.body))>0))),
  page as (select h.* from hits h order by h.last_at desc,h.thread_id limit amount)
  select jsonb_build_object('any',exists(select from mine),'unread',(select count(*) from mine m where m.unread>0 and not m.done),'more',(select count(*) from hits)>amount,
   'chats',(select coalesce(jsonb_agg(to_jsonb(p) order by p.last_at desc,p.thread_id),'[]') from page p),
   'chosen',(select to_jsonb(m) from mine m where m.thread_id=chosen),
   'found',(select m.thread_id from mine m where m.lead_id=person order by m.last_at desc,m.thread_id limit 1)));
end $$;

-- Tags from inside a chat. They belong to the lead, so the same people may change them.
create function crm_fake.tag_events(w uuid,lead uuid,added text[]) returns void
language sql set search_path='' as $$
 insert into crm_fake.automation_events(tenant_id,id,kind,lead_id,thread_id,body)
 select w,gen_random_uuid(),'tag',lead,(select h.id from crm_fake.threads h where h.tenant_id=w and h.lead_id=lead order by h.last_inbound desc limit 1),t
 from unnest(added) t where exists(select from public.workflows f where f.tenant_id=w and f.enabled)
$$;
create function public.chat_tags(workspace uuid,thread uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare lead uuid;
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 select h.lead_id into lead from crm_fake.threads h where h.tenant_id=workspace and h.id=thread;
 if lead is null then return null; end if;
 return jsonb_build_object('tags',(select to_jsonb(l.tags) from public.leads l where l.tenant_id=workspace and l.id=lead),
  -- The most used tags on leads this person can open.
  'known',(select coalesce(jsonb_agg(x.t order by x.n desc,x.t),'[]') from (select t,count(*) n from public.leads l cross join unnest(l.tags) t
    where l.tenant_id=workspace and public.visible_lead(workspace,l.assigned) group by t order by count(*) desc,t limit 20) x));
end $$;
create function public.tag_chat(workspace uuid,thread uuid,tag text,put boolean) returns void
language plpgsql security definer set search_path='' as $$
declare lead uuid; word text:=lower(btrim(tag)); before text[];
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 select h.lead_id into lead from crm_fake.threads h where h.tenant_id=workspace and h.id=thread;
 if lead is null then raise insufficient_privilege; end if;
 perform public.require_lead_editor(workspace,lead);
 if put is null or word is null or length(word) not between 1 and 30 or word ~ '[[:cntrl:],]' then raise invalid_parameter_value; end if;
 select l.tags into before from public.leads l where l.tenant_id=workspace and l.id=lead;
 if put=(word=any(before)) then return; end if;
 if put and cardinality(before)>=20 then raise invalid_parameter_value; end if;
 update public.leads l set tags=case when put then before||word else array_remove(before,word) end,version=version+1 where l.tenant_id=workspace and l.id=lead;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details',case when put then 'Tag added: ' else 'Tag removed: ' end||word);
 if put then perform crm_fake.tag_events(workspace,lead,array[word]); end if;
end $$;

-- A campaign can also ask for one custom field. An empty value means the field is filled in.
alter table public.campaigns add column field_id uuid,add column field_value text check(length(field_value)<=200),add check((field_id is null)=(field_value is null));
create or replace function crm_fake.audience(w uuid,campaign uuid) returns table(lead_id uuid,lead_name text,phone text,body text,verdict text)
language sql stable set search_path='' as $$
 with matching as (
   select l.id,l.name,l.phone,l.created_at,public.consent_state(l.tenant_id,l.id) as consent,crm_fake.render(t.body,c.mapping,l) as body
   from public.campaigns c join public.templates t on t.tenant_id=c.tenant_id and t.id=c.template_id
   join public.leads l on l.tenant_id=c.tenant_id
   where c.tenant_id=w and c.id=campaign and (c.tag is null or c.tag=any(l.tags))
   and (c.stage_id is null or l.stage=(select s.name from public.pipeline_stages s where s.tenant_id=w and s.id=c.stage_id))
   and (c.field_id is null or coalesce(case when c.field_value='' then btrim(l.details->>c.field_id::text)<>'' else lower(btrim(l.details->>c.field_id::text))=lower(c.field_value) end,false))
   and crm_fake.member_sees(w,l.id,c.created_by)
 ), judged as (
   select *,case when consent='stopped' then 'opted_out' when phone is null then 'no_phone' when consent<>'granted' then 'no_consent'
     when body is null or length(body)>1024 then 'missing_data' else 'ready' end as first_verdict from matching
 )
 select id,name,phone,body,case when first_verdict='ready' and row_number() over(partition by first_verdict,phone order by created_at,id)>1
   then 'same_phone' else first_verdict end from judged order by created_at,id
$$;
create function public.save_campaign(workspace uuid,campaign uuid,expected integer,title text,template uuid,stage uuid,lead_tag text,variables jsonb,lead_field uuid,lead_value text) returns void
language plpgsql security definer set search_path='' as $$
declare again boolean; wanted text:=case when lead_field is not null then coalesce(btrim(lead_value),'') end;
begin
 perform public.require_marketer(workspace);
 if length(wanted)>200 or (lead_field is not null and not exists(select from public.lead_fields f where f.tenant_id=workspace and f.id=lead_field and not f.archived)) then raise invalid_parameter_value; end if;
 again:=expected is null and exists(select from public.campaigns c where c.tenant_id=workspace and c.id=campaign);
 perform public.save_campaign(workspace,campaign,expected,title,template,stage,lead_tag,variables);
 if again and exists(select from public.campaigns c where c.tenant_id=workspace and c.id=campaign and (c.field_id is distinct from lead_field or c.field_value is distinct from wanted)) then raise exception 'refresh_required'; end if;
 update public.campaigns c set field_id=lead_field,field_value=wanted where c.tenant_id=workspace and c.id=campaign;
end $$;
create or replace function public.list_campaigns(workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
   select c.id,c.name,c.state,c.version,c.scheduled_at,c.template_id,c.stage_id,c.tag,c.field_id,c.field_value,c.mapping,t.name as template_name,c.created_by=auth.uid() as mine,
   (select coalesce(jsonb_object_agg(s.state,s.n),'{}') from (select r.state,count(*) n from crm_fake.recipients r
     where r.tenant_id=c.tenant_id and r.campaign_id=c.id group by r.state) s) as counts,
   (select jsonb_build_object('delivered',count(*) filter(where r.progress in ('delivered','read')),'read',count(*) filter(where r.progress='read'),'failed',count(*) filter(where r.progress='failed'))
     from crm_fake.recipients r where r.tenant_id=c.tenant_id and r.campaign_id=c.id) as reach,
   (select coalesce(jsonb_object_agg(s.reason,s.n),'{}') from (select r.reason,count(*) n from crm_fake.recipients r
     where r.tenant_id=c.tenant_id and r.campaign_id=c.id and r.state='skipped' group by r.reason) s) as skipped
   from public.campaigns c join public.templates t on t.tenant_id=c.tenant_id and t.id=c.template_id
   where c.tenant_id=workspace and (c.created_by=auth.uid() or exists(select from public.memberships m
     where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role='owner'))
   order by c.created_at desc,c.id limit 50) x);
end $$;

-- Automations that start when a follow-up is due. Follow-ups an automation added never start one, so none can feed itself.
alter table public.tasks add column automated boolean not null default false;
create function crm_fake.mark_task() returns trigger language plpgsql security definer set search_path='' as $$
begin new.automated:=auth.uid() is null; return new; end $$;
create trigger made_by before insert on public.tasks for each row execute function crm_fake.mark_task();
alter table public.workflows add column enabled_at timestamptz;
create function crm_fake.mark_enabled() returns trigger language plpgsql security definer set search_path='' as $$
begin if new.enabled and (tg_op='INSERT' or not old.enabled) then new.enabled_at:=clock_timestamp(); end if; return new; end $$;
create trigger turned_on before insert or update of enabled on public.workflows for each row execute function crm_fake.mark_enabled();
alter table crm_fake.automation_events drop constraint automation_events_kind_check;
alter table crm_fake.automation_events add constraint automation_events_kind_check check(kind in ('inbound','stage','created','tag','due'));
create or replace function crm_fake.valid_graph(w uuid,graph jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created','tag','due'),false)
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
-- The event has the follow-up's own ID, so each one counts once. Those due before the automation was turned on are left alone.
create function crm_fake.due_events() returns integer
language plpgsql set search_path='' as $$
declare n integer;
begin
 insert into crm_fake.automation_events(tenant_id,id,kind,lead_id,thread_id)
 select t.tenant_id,t.id,'due',t.lead_id,(select h.id from crm_fake.threads h where h.tenant_id=t.tenant_id and h.lead_id=t.lead_id order by h.last_inbound desc limit 1)
 from public.tasks t where t.done_at is null and not t.automated and t.due_at<=clock_timestamp() and t.due_at>clock_timestamp()-interval '1 day'
 and not exists(select from crm_fake.automation_events e where e.tenant_id=t.tenant_id and e.id=t.id)
 and exists(select from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
   where f.tenant_id=t.tenant_id and f.enabled and f.enabled_at<=t.due_at and v.graph->'trigger'->>'type'='due') order by t.due_at,t.id limit 200 on conflict do nothing;
 get diagnostics n=row_count; return n;
end $$;

revoke all on function public.start_workspace(text,jsonb,text),public.lead_matches(public.leads,text),public.chat_tags(uuid,uuid),public.tag_chat(uuid,uuid,text,boolean),
 public.save_campaign(uuid,uuid,integer,text,uuid,uuid,text,jsonb,uuid,text) from public,anon;
grant execute on function public.start_workspace(text,jsonb,text),public.lead_matches(public.leads,text),public.chat_tags(uuid,uuid),public.tag_chat(uuid,uuid,text,boolean),
 public.save_campaign(uuid,uuid,integer,text,uuid,uuid,text,jsonb,uuid,text) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
