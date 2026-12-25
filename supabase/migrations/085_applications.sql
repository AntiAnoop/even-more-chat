-- Applications: one student for one course, step by step, with the other person of the family (ADR 014, education).
-- A seat is taken when it is offered or the student is enrolled. The database refuses one seat too many.
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('courses',true,1),('applications',true,2),('visits',true,3),('payments',true,4),('offers',true,5),('products',true,6),('orders',true,7),('ads',false,8),('assistant',false,9)
$$;
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','courses','applications','visits','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,'applications',true,1 from public.tenants t where t.closed_at is null and t.category='education' on conflict do nothing;
create table crm_fake.applications(
 tenant_id uuid not null, id uuid not null, lead_id uuid not null, course_id uuid not null, batch_id uuid,
 student text not null check(length(student) between 1 and 80 and student=btrim(student) and student !~ '[[:cntrl:]]'),
 -- The other person: the parent when the lead is the student, or nobody. The lead itself is who the chat is with.
 parent text check(length(parent) between 1 and 80 and parent !~ '[[:cntrl:]]'), parent_phone text check(parent_phone ~ '^[+][1-9][0-9]{7,14}$'),
 state text not null default 'applied' check(state in ('applied','documents','offered','enrolled','refused','withdrawn')),
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), changed_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,course_id) references crm_fake.items(tenant_id,id), foreign key(tenant_id,batch_id) references crm_fake.items(tenant_id,id));
create index applications_when on crm_fake.applications(tenant_id,state,changed_at desc,id); create index applications_lead on crm_fake.applications(tenant_id,lead_id);
create index applications_course on crm_fake.applications(tenant_id,course_id); create index applications_batch on crm_fake.applications(tenant_id,batch_id) where batch_id is not null;
alter table crm_fake.applications enable row level security; revoke all on crm_fake.applications from public,anon,authenticated;
create trigger open_only before insert or update on crm_fake.applications for each row execute function public.refuse_closed();
create trigger section_open before insert on crm_fake.applications for each row execute function crm_fake.refuse_hidden('applications');
-- An erased lead takes its applications along. A joined lead passes them on.
create function crm_fake.release_applications() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.applications set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else delete from crm_fake.applications where tenant_id=old.tenant_id and lead_id=old.id; end if;
 return old;
end $$;
create trigger release_applications before delete on public.leads for each row execute function crm_fake.release_applications();
create function crm_fake.keep_applied() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if exists(select from crm_fake.applications a where a.tenant_id=old.tenant_id and (a.course_id=old.id or a.batch_id=old.id)) then raise exception 'has_applications' using errcode='AP002'; end if;
 return old;
end $$;
create trigger keep_applied before delete on crm_fake.items for each row when (old.kind in ('course','batch')) execute function crm_fake.keep_applied();
create function crm_fake.seats_taken(w uuid,batch uuid) returns integer language sql stable set search_path='' as $$
 select count(*)::integer from crm_fake.applications a where a.tenant_id=w and a.batch_id=batch and a.state in ('offered','enrolled')
$$;
create function crm_fake.application_row(a crm_fake.applications) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'version',a.version,'lead',a.lead_id,'lead_name',l.name,'course',a.course_id,'course_name',c.name,'batch',a.batch_id,'batch_name',b.name,'student',a.student,'parent',a.parent,'parent_phone',a.parent_phone,'state',a.state,'changed_at',a.changed_at)
 from public.leads l join crm_fake.items c on c.tenant_id=a.tenant_id and c.id=a.course_id left join crm_fake.items b on b.tenant_id=a.tenant_id and b.id=a.batch_id where l.tenant_id=a.tenant_id and l.id=a.lead_id
$$;
create function public.list_applications(workspace uuid,in_state text,search text,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare words text:=lower(btrim(coalesce(search,'')));
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if skip is null or skip not between 0 and 100000 or length(words)>60 or in_state is not null and in_state not in ('applied','documents','offered','enrolled','refused','withdrawn') then raise invalid_parameter_value; end if;
 return (with mine as materialized(select a as a from crm_fake.applications a join public.leads l on l.tenant_id=a.tenant_id and l.id=a.lead_id join crm_fake.items c on c.tenant_id=a.tenant_id and c.id=a.course_id
   where a.tenant_id=workspace and public.visible_lead(workspace,l.assigned) and (words='' or strpos(lower(concat_ws(' ',a.student,a.parent,a.parent_phone,l.name,c.name)),words)>0))
  select jsonb_build_object('states',(select coalesce(jsonb_object_agg(x.state,x.n),'{}') from (select (m.a).state as state,count(*) n from mine m group by 1) x),
   'applications',(select coalesce(jsonb_agg(crm_fake.application_row(p.a) order by (p.a).changed_at desc,(p.a).id),'[]') from (select m.a from mine m where in_state is null or (m.a).state=in_state order by (m.a).changed_at desc,(m.a).id offset skip limit 21) p)));
end $$;
create function public.lead_applications(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or lead is null or not crm_fake.own_seen(workspace,lead) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.application_row(a) order by a.changed_at desc,a.id),'[]') from crm_fake.applications a where a.tenant_id=workspace and a.lead_id=lead);
end $$;
-- Locks the batch, so two people cannot give the last seat at once. mine: the application itself does not count against its own seat.
create function crm_fake.need_seat(w uuid,batch uuid,mine uuid) returns void language plpgsql set search_path='' as $$
declare seats integer;
begin
 if batch is null then return; end if;
 select (b.details->>'seats')::integer into seats from crm_fake.items b where b.tenant_id=w and b.id=batch for update;
 if (select count(*) from crm_fake.applications a where a.tenant_id=w and a.batch_id=batch and a.state in ('offered','enrolled') and a.id<>mine)>=seats then raise exception 'batch_full' using errcode='AP001'; end if;
end $$;
-- One student applies for a course once, unless the earlier application is over. The lead is locked, so this cannot be passed twice at once.
create function crm_fake.applied_twice(w uuid,lead uuid,course uuid,who text,mine uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from crm_fake.applications a where a.tenant_id=w and a.lead_id=lead and a.course_id=course and lower(a.student)=lower(who) and a.id<>mine and a.state not in ('refused','withdrawn'))
$$;
create function crm_fake.application_note(a crm_fake.applications) returns void language sql set search_path='' as $$
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(a.tenant_id,a.lead_id,auth.uid(),'details',case a.state when 'applied' then 'Application started' when 'documents' then 'Application waits for documents' when 'offered' then 'Seat offered' when 'enrolled' then 'Student enrolled' when 'refused' then 'Application refused' else 'Application withdrawn' end||': '||(select c.name from crm_fake.items c where c.tenant_id=a.tenant_id and c.id=a.course_id))
$$;
create function public.save_application(workspace uuid,application uuid,expected integer,lead uuid,course uuid,batch uuid,student text,parent text,parent_phone text) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.applications; who text:=btrim(student); other text:=nullif(btrim(parent),''); phone text:=nullif(btrim(parent_phone),'');
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if application is null or lead is null or course is null or who is null or who='' or not crm_fake.plain(who,80) or not crm_fake.plain(other,80) or phone !~ '^[+][1-9][0-9]{7,14}$' then raise invalid_parameter_value; end if;
 perform public.require_lead_editor(workspace,lead);
 perform 1 from crm_fake.items c where c.tenant_id=workspace and c.id=course and c.kind='course' for share; if not found then raise exception 'refresh_required'; end if;
 if batch is not null then perform 1 from crm_fake.items b where b.tenant_id=workspace and b.id=batch and b.parent_id=course for update; if not found then raise exception 'refresh_required'; end if; end if;
 select * into old from crm_fake.applications x where x.tenant_id=workspace and x.id=application for update;
 if expected is null then
   if old.id is not null then
     -- The same new application sent again after a lost answer.
     if old.version=0 and old.created_by=auth.uid() and old.lead_id=lead and old.course_id=course and old.batch_id is not distinct from batch and old.student=who and old.parent is not distinct from other and old.parent_phone is not distinct from phone then return; end if;
     raise exception 'refresh_required';
   end if;
   if crm_fake.applied_twice(workspace,lead,course,who,application) then raise exception 'applied_already' using errcode='AP003'; end if;
   if (select count(*) from crm_fake.applications x where x.tenant_id=workspace and x.lead_id=lead)>=50 then raise exception 'too_many' using errcode='54000'; end if;
   insert into crm_fake.applications(tenant_id,id,lead_id,course_id,batch_id,student,parent,parent_phone,created_by) values(workspace,application,lead,course,batch,who,other,phone,auth.uid()) returning * into old;
   perform crm_fake.application_note(old);
 else
   -- An application stays with its lead.
   if old.id is null or old.version<>expected or old.lead_id<>lead then raise exception 'refresh_required'; end if;
   if old.state not in ('refused','withdrawn') and crm_fake.applied_twice(workspace,lead,course,who,application) then raise exception 'applied_already' using errcode='AP003'; end if;
   if old.state in ('offered','enrolled') and old.batch_id is distinct from batch then perform crm_fake.need_seat(workspace,batch,application); end if;
   update crm_fake.applications x set course_id=course,batch_id=batch,student=who,parent=other,parent_phone=phone,version=x.version+1,changed_at=clock_timestamp() where x.tenant_id=workspace and x.id=application;
 end if;
end $$;
create function public.move_application(workspace uuid,application uuid,expected integer,to_state text) returns void language plpgsql security definer set search_path='' as $$
declare seen crm_fake.applications; a crm_fake.applications;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if application is null or to_state is null or to_state not in ('applied','documents','offered','enrolled','refused','withdrawn') then raise invalid_parameter_value; end if;
 select * into seen from crm_fake.applications x where x.tenant_id=workspace and x.id=application;
 if seen.id is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(workspace,seen.lead_id);
 if to_state in ('offered','enrolled') then perform crm_fake.need_seat(workspace,seen.batch_id,application); end if;
 select * into a from crm_fake.applications x where x.tenant_id=workspace and x.id=application for update;
 if a.id is null or expected is null or a.version<>expected or a.lead_id<>seen.lead_id or a.batch_id is distinct from seen.batch_id then raise exception 'refresh_required'; end if;
 if a.state=to_state then return; end if;
 if a.state in ('refused','withdrawn') and to_state not in ('refused','withdrawn') and crm_fake.applied_twice(workspace,a.lead_id,a.course_id,a.student,a.id) then raise exception 'applied_already' using errcode='AP003'; end if;
 update crm_fake.applications x set state=to_state,version=x.version+1,changed_at=clock_timestamp() where x.tenant_id=workspace and x.id=application returning * into a;
 perform crm_fake.application_note(a);
end $$;
create function crm_fake.applications_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('course',c.name,'batch',b.name,'student',a.student,'parent',a.parent,'parent_phone',a.parent_phone,'state',a.state,'created_at',a.created_at,'changed_at',a.changed_at) order by a.created_at,a.id),'[]')
 from crm_fake.applications a join crm_fake.items c on c.tenant_id=a.tenant_id and c.id=a.course_id left join crm_fake.items b on b.tenant_id=a.tenant_id and b.id=a.batch_id where a.tenant_id=w and a.lead_id=lead
$$;
-- As in 084, with the seats that are taken.
create or replace function public.list_courses(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return jsonb_build_object('today',crm_fake.today(workspace),'courses',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'version',c.version,'name',c.name,'fee',c.price,'details',c.details,
   'batches',(select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'version',b.version,'name',b.name,'details',b.details,'taken',crm_fake.seats_taken(workspace,b.id)) order by b.details->>'starts_on',lower(b.name),b.id),'[]') from crm_fake.items b where b.tenant_id=workspace and b.parent_id=c.id)) order by lower(c.name),c.id),'[]')
  from crm_fake.items c where c.tenant_id=workspace and c.kind='course'));
end $$;
create or replace function public.section_use(workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return jsonb_build_object('products',(select count(*) from public.products p where p.tenant_id=workspace),
  'orders',(select count(*) from public.orders o where o.tenant_id=workspace and o.state not in ('delivered','cancelled','returned')),
  'carts',(select count(*) from crm_fake.carts c where c.tenant_id=workspace and c.state='open'),
  'automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type' in ('cart','order')),
  'forms',(select count(*) from crm_fake.ad_forms a where a.tenant_id=workspace and a.enabled),
  'answers',exists(select from crm_fake.assistant_settings a where a.tenant_id=workspace and a.mode<>'off'),
  'units',(select count(*) from crm_fake.items u where u.tenant_id=workspace and u.kind='unit'),
  'dues',(select count(*) from crm_fake.dues d where d.tenant_id=workspace and d.cancelled_at is null and crm_fake.due_paid(workspace,d.id)<d.amount),
  'visits',(select count(*) from crm_fake.visits a where a.tenant_id=workspace and a.state='planned' and a.ends>clock_timestamp()),
  'visit_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='visit'),
  'due_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='payment'),
  'offers',(select count(*) from crm_fake.offers o where o.tenant_id=workspace and o.stopped_at is null and o.ends_on>=crm_fake.today(workspace)),
  'applications',(select count(*) from crm_fake.applications a where a.tenant_id=workspace and a.state in ('applied','documents','offered')),
  'courses',(select count(*) from crm_fake.items c where c.tenant_id=workspace and c.kind='course'),
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
end $$;
-- As in 082, with applications.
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'payments',crm_fake.dues_of(workspace,lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
do $$ declare f text; begin
 foreach f in array array['list_applications(uuid,text,text,integer)','lead_applications(uuid,uuid)','save_application(uuid,uuid,integer,uuid,uuid,uuid,text,text,text)','move_application(uuid,uuid,integer,text)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
