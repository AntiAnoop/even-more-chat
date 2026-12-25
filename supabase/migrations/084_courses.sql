-- Courses and their batches, in the catalogue of 074 (ADR 014, education). A batch is a start: a date, a time and seats.
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('courses',true,1),('visits',true,2),('payments',true,3),('offers',true,4),('products',true,5),('orders',true,6),('ads',false,7),('assistant',false,8)
$$;
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','courses','visits','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,k.key,true,k.place from public.tenants t cross join (values('courses',0),('payments',1)) k(key,place) where t.closed_at is null and t.category='education' on conflict do nothing;
alter table crm_fake.items drop constraint items_kind_check, add constraint items_kind_check check(kind in ('project','tower','unit','course','batch'));
do $$ declare c text; begin
 -- The rule that only a project stands alone. Its name was given by the database.
 select conname into strict c from pg_constraint where conrelid='crm_fake.items'::regclass and contype='c' and pg_get_constraintdef(oid) like '%parent_id IS NULL%';
 execute format('alter table crm_fake.items drop constraint %I',c);
end $$;
alter table crm_fake.items add constraint items_top check((kind in ('project','course'))=(parent_id is null));
create trigger section_open_courses before insert on crm_fake.items for each row when (new.kind in ('course','batch')) execute function crm_fake.refuse_hidden('courses');

-- Text without control characters, except new lines where they are allowed. Null when empty.
create function crm_fake.fact(facts jsonb,key text,most integer,lines boolean default false) returns text language plpgsql immutable set search_path='' as $$
declare v text:=btrim(replace(facts->>key,E'\r',''),E' \t\n');
begin
 if facts->key is null or jsonb_typeof(facts->key)='null' then return null; end if;
 if jsonb_typeof(facts->key)<>'string' or length(v)>most or (case when lines then replace(v,E'\n','') else v end) ~ '[[:cntrl:]]' then raise invalid_parameter_value; end if;
 return nullif(v,'');
end $$;
create function crm_fake.fact_day(facts jsonb,key text) returns text language plpgsql immutable set search_path='' as $$
declare v text:=crm_fake.fact(facts,key,10); d date;
begin
 if v is null then return null; end if;
 if v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise invalid_parameter_value; end if;
 begin d:=v::date; exception when others then raise invalid_parameter_value; end;
 if d not between date '2020-01-01' and date '2100-01-01' then raise invalid_parameter_value; end if;
 return v;
end $$;
create function public.list_courses(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return jsonb_build_object('today',crm_fake.today(workspace),'courses',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'version',c.version,'name',c.name,'fee',c.price,'details',c.details,
   'batches',(select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'version',b.version,'name',b.name,'details',b.details) order by b.details->>'starts_on',lower(b.name),b.id),'[]') from crm_fake.items b where b.tenant_id=workspace and b.parent_id=c.id)) order by lower(c.name),c.id),'[]')
  from crm_fake.items c where c.tenant_id=workspace and c.kind='course'));
end $$;
create function public.save_course(workspace uuid,course uuid,expected integer,title text,fee bigint,facts jsonb) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.items; clean text:=btrim(title); d jsonb; apply_fee numeric;
begin
 perform public.require_lead_manager(workspace);
 if course is null or clean is null or clean='' or not crm_fake.plain(clean,80) or fee not between 0 and 1000000000000 or facts is null or jsonb_typeof(facts)<>'object' or coalesce(facts->>'mode','class') not in ('class','online','both') then raise invalid_parameter_value; end if;
 if jsonb_typeof(facts->'application_fee')='number' then apply_fee:=(facts->>'application_fee')::numeric; if apply_fee<>trunc(apply_fee) or apply_fee not between 0 and 1000000000000 then raise invalid_parameter_value; end if;
 elsif coalesce(jsonb_typeof(facts->'application_fee'),'null')<>'null' then raise invalid_parameter_value; end if;
 d:=jsonb_strip_nulls(jsonb_build_object('mode',facts->>'mode','length',crm_fake.fact(facts,'length',40),'who',crm_fake.fact(facts,'who',200),'about',crm_fake.fact(facts,'about',400,true),'link',crm_fake.fact(facts,'link',500),'application_fee',apply_fee::bigint));
 if not crm_fake.good_link(d->>'link',500) then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7074,hashtext(workspace::text));
 select * into old from crm_fake.items x where x.tenant_id=workspace and x.id=course for update;
 if expected is null then
   if old.id is not null then
     -- The same new course sent again after a lost answer.
     if old.kind='course' and old.version=0 and old.created_by=auth.uid() and old.name=clean and old.price is not distinct from fee and old.details=d then return; end if;
     raise invalid_parameter_value;
   end if;
   if (select count(*) from crm_fake.items x where x.tenant_id=workspace and x.kind='course')>=200 then raise exception 'too_many' using errcode='54000'; end if;
   insert into crm_fake.items(tenant_id,id,kind,name,price,details,created_by) values(workspace,course,'course',clean,fee,d,auth.uid());
 else
   if old.id is null or old.kind<>'course' or old.version<>expected then raise exception 'refresh_required'; end if;
   update crm_fake.items x set name=clean,price=fee,details=d,version=x.version+1 where x.tenant_id=workspace and x.id=course;
 end if;
end $$;
create function public.save_batch(workspace uuid,course uuid,batch uuid,expected integer,title text,facts jsonb) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.items; clean text:=btrim(title); d jsonb;
begin
 perform public.require_lead_manager(workspace);
 if batch is null or clean is null or clean='' or not crm_fake.plain(clean,80) or facts is null or jsonb_typeof(facts)<>'object' or coalesce(jsonb_typeof(facts->'seats'),'null') not in ('null','number') or coalesce(facts->>'seats','1') !~ '^[1-9][0-9]{0,4}$' then raise invalid_parameter_value; end if;
 d:=jsonb_strip_nulls(jsonb_build_object('starts_on',crm_fake.fact_day(facts,'starts_on'),'timing',crm_fake.fact(facts,'timing',80),'seats',(facts->>'seats')::integer,'last_on',crm_fake.fact_day(facts,'last_on')));
 perform pg_advisory_xact_lock(7074,hashtext(workspace::text));
 perform 1 from crm_fake.items x where x.tenant_id=workspace and x.id=course and x.kind='course';
 if not found then raise exception 'refresh_required'; end if;
 select * into old from crm_fake.items x where x.tenant_id=workspace and x.id=batch for update;
 if expected is null then
   if old.id is not null then
     if old.kind='batch' and old.parent_id=course and old.version=0 and old.created_by=auth.uid() and old.name=clean and old.details=d then return; end if;
     raise invalid_parameter_value;
   end if;
   if (select count(*) from crm_fake.items x where x.tenant_id=workspace and x.parent_id=course)>=30 then raise exception 'too_many' using errcode='54000'; end if;
   insert into crm_fake.items(tenant_id,id,kind,parent_id,name,details,created_by) values(workspace,batch,'batch',course,clean,d,auth.uid());
 else
   if old.id is null or old.kind<>'batch' or old.parent_id<>course or old.version<>expected then raise exception 'refresh_required'; end if;
   update crm_fake.items x set name=clean,details=d,version=x.version+1 where x.tenant_id=workspace and x.id=batch;
 end if;
end $$;
-- An ordinary reply in an open chat, so the 24 hours, STOP and limits are checked where they always are. Batches that began or closed are left out.
create function public.send_course(workspace uuid,thread uuid,request uuid,course uuid) returns text language plpgsql security definer set search_path='' as $$
declare c crm_fake.items; sent text; today date;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or course is null then raise invalid_parameter_value; end if;
 select * into c from crm_fake.items x where x.tenant_id=workspace and x.id=course and x.kind='course';
 if c.id is null then raise exception 'refresh_required'; end if;
 select i.body into sent from crm_fake.outbound_intents i where i.tenant_id=workspace and i.id=request;
 if found then return case when strpos(sent,c.name)=1 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if not crm_fake.section_on(workspace,'courses') then raise exception 'refresh_required'; end if;
 today:=crm_fake.today(workspace);
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n',c.name,nullif(concat_ws(', ',c.details->>'length',case c.details->>'mode' when 'class' then 'in class' when 'online' then 'online' when 'both' then 'in class or online' end),''),c.details->>'about',
  'Fee: '||crm_fake.rupees(c.price),'Application fee: '||crm_fake.rupees((c.details->>'application_fee')::bigint),'Who can join: '||(c.details->>'who'),
  (select string_agg('Batch: '||concat_ws(', ',b.name,'starts '||crm_fake.day_words((b.details->>'starts_on')::date,'en'),b.details->>'timing','apply by '||crm_fake.day_words((b.details->>'last_on')::date,'en')),E'\n' order by b.details->>'starts_on',b.name)
   from (select * from crm_fake.items x where x.tenant_id=workspace and x.parent_id=course and coalesce((x.details->>'last_on')::date,(x.details->>'starts_on')::date,today)>=today order by x.details->>'starts_on',x.name limit 5) b),c.details->>'link'));
end $$;
-- As in 074, naming courses and batches in the history.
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
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),case old.kind when 'project' then 'project removed' when 'tower' then 'tower removed' when 'course' then 'course removed' when 'batch' then 'batch removed' else 'property removed' end);
end $$;
-- As in 080, with courses.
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
  'courses',(select count(*) from crm_fake.items c where c.tenant_id=workspace and c.kind='course'),
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
end $$;
do $$ declare f text; begin
 foreach f in array array['list_courses(uuid)','save_course(uuid,uuid,integer,text,bigint,jsonb)','save_batch(uuid,uuid,uuid,integer,text,jsonb)','send_course(uuid,uuid,uuid,uuid)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
