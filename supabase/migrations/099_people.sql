-- Services with their fees, and the people who give them: doctors of a clinic, staff of a salon (ADR 014, clinics and salons).
-- They are not sign-ins. Their weekly timings and leave are what appointments will be made from.
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('courses',true,1),('applications',true,2),('people',true,3),('services',true,4),('visits',true,5),('payments',true,6),('offers',true,7),('products',true,8),('orders',true,9),('ads',false,10),('assistant',false,11)
$$;
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','courses','applications','people','services','visits','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,k.key,true,k.place from public.tenants t cross join (values('people',0),('services',1),('payments',2)) k(key,place) where t.closed_at is null and t.category in ('clinic','salon') on conflict do nothing;
alter table crm_fake.items drop constraint items_kind_check, add constraint items_kind_check check(kind in ('project','tower','unit','course','batch','service'));
alter table crm_fake.items drop constraint items_top, add constraint items_top check((kind in ('project','course','service'))=(parent_id is null));
create trigger section_open_services before insert on crm_fake.items for each row when (new.kind='service') execute function crm_fake.refuse_hidden('services');
create table crm_fake.people(
 tenant_id uuid not null references public.tenants(id), id uuid not null,
 name text not null check(length(name) between 1 and 80 and name=btrim(name) and name !~ '[[:cntrl:]]'),
 details jsonb not null default '{}' check(jsonb_typeof(details)='object' and pg_column_size(details)<=3000),
 -- hours: [{day 1 to 7, opens, closes, place}], minutes after midnight in quarters. away: [{first, last}], whole days.
 hours jsonb not null default '[]' check(jsonb_typeof(hours)='array'), away jsonb not null default '[]' check(jsonb_typeof(away)='array'),
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create unique index people_named on crm_fake.people(tenant_id,lower(name));
create table crm_fake.person_services(tenant_id uuid not null, person_id uuid not null, service_id uuid not null, primary key(tenant_id,person_id,service_id),
 foreign key(tenant_id,person_id) references crm_fake.people(tenant_id,id) on delete cascade, foreign key(tenant_id,service_id) references crm_fake.items(tenant_id,id) on delete cascade);
create index person_services_of on crm_fake.person_services(tenant_id,service_id);
do $$ declare t text; begin
 foreach t in array array['people','person_services'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create trigger section_open before insert on crm_fake.people for each row execute function crm_fake.refuse_hidden('people');

-- The weekly timings in one order. Two timings of a day must not overlap, also in two places.
create function crm_fake.clean_hours(given jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare h jsonb; all_of jsonb:='[]'; o integer; c integer; d integer;
begin
 if given is null or jsonb_typeof(given)<>'array' or jsonb_array_length(given)>42 then raise invalid_parameter_value; end if;
 for h in select x from jsonb_array_elements(given) x loop
  if jsonb_typeof(h)<>'object' or coalesce(h->>'day','') !~ '^[1-7]$' or coalesce(h->>'opens','') !~ '^[0-9]{1,4}$' or coalesce(h->>'closes','') !~ '^[0-9]{1,4}$' then raise invalid_parameter_value; end if;
  d:=(h->>'day')::integer; o:=(h->>'opens')::integer; c:=(h->>'closes')::integer;
  if o%15<>0 or c%15<>0 or o>=c or c>1440 or exists(select from jsonb_array_elements(all_of) y where (y->>'day')::integer=d and (y->>'opens')::integer<c and (y->>'closes')::integer>o) then raise invalid_parameter_value; end if;
  all_of:=all_of||jsonb_strip_nulls(jsonb_build_object('day',d,'opens',o,'closes',c,'place',crm_fake.fact(h,'place',80)));
 end loop;
 return (select coalesce(jsonb_agg(y order by (y->>'day')::integer,(y->>'opens')::integer),'[]') from jsonb_array_elements(all_of) y);
end $$;
create function crm_fake.clean_away(given jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare a jsonb; all_of jsonb:='[]'; f text; l text;
begin
 if given is null or jsonb_typeof(given)<>'array' or jsonb_array_length(given)>50 then raise invalid_parameter_value; end if;
 for a in select x from jsonb_array_elements(given) x loop
  if jsonb_typeof(a)<>'object' then raise invalid_parameter_value; end if;
  f:=crm_fake.fact_day(a,'first'); l:=crm_fake.fact_day(a,'last');
  if f is null or l is null or l<f then raise invalid_parameter_value; end if;
  all_of:=all_of||jsonb_build_object('first',f,'last',l);
 end loop;
 return (select coalesce(jsonb_agg(y order by y->>'first',y->>'last'),'[]') from (select distinct y from jsonb_array_elements(all_of) y) z);
end $$;

create function public.list_people(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return jsonb_build_object('today',crm_fake.today(workspace),
  'people',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'version',p.version,'name',p.name,'details',p.details,'hours',p.hours,'away',p.away,
    'services',(select coalesce(jsonb_agg(s.service_id order by s.service_id),'[]') from crm_fake.person_services s where s.tenant_id=workspace and s.person_id=p.id)) order by lower(p.name),p.id),'[]') from crm_fake.people p where p.tenant_id=workspace),
  'services',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) order by lower(s.name),s.id),'[]') from crm_fake.items s where s.tenant_id=workspace and s.kind='service'));
end $$;
create function public.save_person(workspace uuid,specialist uuid,expected integer,called text,facts jsonb,hours jsonb,away jsonb,does uuid[]) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.people; clean text:=btrim(called); d jsonb; h jsonb; a jsonb;
begin
 perform public.require_lead_manager(workspace);
 if specialist is null or clean is null or clean='' or not crm_fake.plain(clean,80) or facts is null or jsonb_typeof(facts)<>'object' or does is null or cardinality(does)>200 or array_position(does,null) is not null then raise invalid_parameter_value; end if;
 d:=jsonb_strip_nulls(jsonb_build_object('skill',crm_fake.fact(facts,'skill',80),'languages',crm_fake.fact(facts,'languages',80),'about',crm_fake.fact(facts,'about',400,true)));
 h:=crm_fake.clean_hours(hours); a:=crm_fake.clean_away(away);
 perform pg_advisory_xact_lock(7074,hashtext(workspace::text));
 select * into old from crm_fake.people p where p.tenant_id=workspace and p.id=specialist for update;
 if expected is null then
  -- The same new person sent again after a lost answer.
  if old.id is not null then
   if old.version=0 and old.created_by=auth.uid() and old.name=clean and old.details=d and old.hours=h and old.away=a then return; end if;
   raise invalid_parameter_value;
  end if;
  if (select count(*) from crm_fake.people p where p.tenant_id=workspace)>=200 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.people(tenant_id,id,name,details,hours,away,created_by) values(workspace,specialist,clean,d,h,a,auth.uid());
 else
  if old.id is null or old.version<>expected then raise exception 'refresh_required'; end if;
  update crm_fake.people p set name=clean,details=d,hours=h,away=a,version=p.version+1 where p.tenant_id=workspace and p.id=specialist;
 end if;
 delete from crm_fake.person_services s where s.tenant_id=workspace and s.person_id=specialist;
 -- A service that was deleted in the meantime.
 if exists(select from unnest(does) x where not exists(select from crm_fake.items i where i.tenant_id=workspace and i.id=x and i.kind='service')) then raise exception 'refresh_required'; end if;
 insert into crm_fake.person_services(tenant_id,person_id,service_id) select distinct workspace,specialist,x from unnest(does) x;
end $$;
create function public.remove_person(workspace uuid,specialist uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 perform pg_advisory_xact_lock(7074,hashtext(workspace::text));
 delete from crm_fake.people p where p.tenant_id=workspace and p.id=specialist and p.version=expected;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'person removed');
end $$;
create function public.list_services(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'version',s.version,'name',s.name,'fee',s.price,'details',s.details,
   'people',(select coalesce(jsonb_agg(p.name order by lower(p.name)),'[]') from crm_fake.person_services x join crm_fake.people p on p.tenant_id=x.tenant_id and p.id=x.person_id where x.tenant_id=workspace and x.service_id=s.id)) order by lower(s.name),s.id),'[]')
  from crm_fake.items s where s.tenant_id=workspace and s.kind='service');
end $$;
-- again_fee: what a follow-up visit costs. minutes: how long it takes.
create function public.save_service(workspace uuid,service uuid,expected integer,title text,fee bigint,facts jsonb) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.items; clean text:=btrim(title); d jsonb;
begin
 perform public.require_lead_manager(workspace);
 if service is null or clean is null or clean='' or not crm_fake.plain(clean,80) or fee not between 0 and 1000000000000 or facts is null or jsonb_typeof(facts)<>'object'
  or coalesce(jsonb_typeof(facts->'again_fee'),'null') not in ('null','number') or coalesce(facts->>'again_fee','0') !~ '^[0-9]{1,13}$' or coalesce(facts->>'again_fee','0')::bigint>1000000000000
  or coalesce(facts->>'minutes','30') not in ('15','30','45','60','90','120','180','240') then raise invalid_parameter_value; end if;
 d:=jsonb_strip_nulls(jsonb_build_object('minutes',coalesce(facts->>'minutes','30')::integer,'again_fee',(facts->>'again_fee')::bigint,'about',crm_fake.fact(facts,'about',400,true),'bring',crm_fake.fact(facts,'bring',200)));
 perform pg_advisory_xact_lock(7074,hashtext(workspace::text));
 select * into old from crm_fake.items x where x.tenant_id=workspace and x.id=service for update;
 if expected is null then
  if old.id is not null then
   if old.kind='service' and old.version=0 and old.created_by=auth.uid() and old.name=clean and old.price is not distinct from fee and old.details=d then return; end if;
   raise invalid_parameter_value;
  end if;
  if (select count(*) from crm_fake.items x where x.tenant_id=workspace and x.kind='service')>=200 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.items(tenant_id,id,kind,name,price,details,created_by) values(workspace,service,'service',clean,fee,d,auth.uid());
 else
  if old.id is null or old.kind<>'service' or old.version<>expected then raise exception 'refresh_required'; end if;
  update crm_fake.items x set name=clean,price=fee,details=d,version=x.version+1 where x.tenant_id=workspace and x.id=service;
 end if;
end $$;
-- An ordinary reply in an open chat, as send_course.
create function public.send_service(workspace uuid,thread uuid,request uuid,service uuid) returns text language plpgsql security definer set search_path='' as $$
declare s crm_fake.items; sent text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or service is null then raise invalid_parameter_value; end if;
 select * into s from crm_fake.items x where x.tenant_id=workspace and x.id=service and x.kind='service';
 if s.id is null then raise exception 'refresh_required'; end if;
 select i.body into sent from crm_fake.outbound_intents i where i.tenant_id=workspace and i.id=request;
 if found then return case when strpos(sent,s.name)=1 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if not crm_fake.section_on(workspace,'services') then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n',s.name,s.details->>'about','Fee: '||crm_fake.rupees(s.price),'Follow-up fee: '||crm_fake.rupees((s.details->>'again_fee')::bigint),'Takes about '||(s.details->>'minutes')||' minutes',
  case when crm_fake.section_on(workspace,'people') then 'With: '||(select string_agg(concat_ws(', ',p.name,p.details->>'skill'),'; ' order by lower(p.name)) from (select p.* from crm_fake.person_services x join crm_fake.people p on p.tenant_id=x.tenant_id and p.id=x.person_id where x.tenant_id=workspace and x.service_id=service order by lower(p.name) limit 5) p) end,
  'Please bring: '||(s.details->>'bring')));
end $$;
-- As in 084, with services.
create or replace function public.remove_item(workspace uuid,item uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.items; ids uuid[];
begin
 perform public.require_lead_manager(workspace);
 perform pg_advisory_xact_lock(7074,hashtext(workspace::text));
 select * into old from crm_fake.items x where x.tenant_id=workspace and x.id=item for update;
 if not found or expected is null or old.version<>expected then raise exception 'refresh_required'; end if;
 select array_agg(x.id) into ids from crm_fake.items x where x.tenant_id=workspace and (x.id=item or x.parent_id=item or x.parent_id in (select t.id from crm_fake.items t where t.tenant_id=workspace and t.parent_id=item));
 perform 1 from crm_fake.items x where x.tenant_id=workspace and x.id=any(ids) order by x.id for update;
 if exists(select from unnest(ids) i cross join lateral crm_fake.live_claim(workspace,i) c where c.id is not null) then raise exception 'taken' using errcode='IT001'; end if;
 delete from crm_fake.item_claims c where c.tenant_id=workspace and c.item_id=any(ids);
 delete from crm_fake.items x where x.tenant_id=workspace and x.id=any(ids);
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),case old.kind when 'project' then 'project removed' when 'tower' then 'tower removed' when 'course' then 'course removed' when 'batch' then 'batch removed' when 'service' then 'service removed' else 'property removed' end);
end $$;
-- As in 093, with people and services.
create or replace function public.section_use(workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return jsonb_build_object('products',(select count(*) from public.products p where p.tenant_id=workspace and p.parent_id is null),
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
  'application_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='application'),
  'offers',(select count(*) from crm_fake.offers o where o.tenant_id=workspace and o.stopped_at is null and o.ends_on>=crm_fake.today(workspace)),
  'applications',(select count(*) from crm_fake.applications a where a.tenant_id=workspace and a.state in ('applied','documents','offered')),
  'courses',(select count(*) from crm_fake.items c where c.tenant_id=workspace and c.kind='course'),
  'services',(select count(*) from crm_fake.items c where c.tenant_id=workspace and c.kind='service'),
  'people',(select count(*) from crm_fake.people p where p.tenant_id=workspace),
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
end $$;
do $$ declare f text; begin
 foreach f in array array['list_people(uuid)','save_person(uuid,uuid,integer,text,jsonb,jsonb,jsonb,uuid[])','remove_person(uuid,uuid,integer)','list_services(uuid)','save_service(uuid,uuid,integer,text,bigint,jsonb)','send_service(uuid,uuid,uuid,uuid)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
