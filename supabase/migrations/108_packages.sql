-- Packages for travel and events (ADR 014): days, price, what is included, and the plan of each day. A quote can start from one and then stands alone.
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','courses','applications','people','services','packages','visits','memberships','quotes','jobs','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,'packages',true,0 from public.tenants t where t.closed_at is null and t.category in ('travel','events') on conflict do nothing;
create table crm_fake.packages(
 tenant_id uuid not null references public.tenants(id), id uuid not null, name text not null check(length(name) between 1 and 60 and name=btrim(name) and name !~ '[[:cntrl:]]'), place text check(length(place) between 1 and 60),
 -- Whole paise. Null: ask us.
 price bigint check(price between 0 and 1000000000000), per text not null check(per in ('person','group')), days integer check(days between 1 and 60),
 included text check(length(included) between 1 and 300), excluded text check(length(excluded) between 1 and 300), day_plan jsonb not null default '[]' check(jsonb_typeof(day_plan)='array'),
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create unique index packages_named on crm_fake.packages(tenant_id,lower(name));
alter table crm_fake.packages enable row level security; revoke all on crm_fake.packages from public,anon,authenticated;
create trigger open_only before insert or update on crm_fake.packages for each row execute function public.refuse_closed();
create trigger section_open before insert on crm_fake.packages for each row execute function crm_fake.refuse_hidden('packages');
create function public.list_packages(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'version',p.version,'name',p.name,'place',p.place,'price',p.price,'per',p.per,'days',p.days,'included',p.included,'excluded',p.excluded,'day_plan',p.day_plan) order by lower(p.name),p.id),'[]') from crm_fake.packages p where p.tenant_id=workspace);
end $$;
create function public.save_package(workspace uuid,package uuid,expected integer,title text,price bigint,facts jsonb,day_plan jsonb) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.packages; made crm_fake.packages;
begin
 perform public.require_lead_manager(workspace);
 made.name:=btrim(title); made.price:=save_package.price;
 if package is null or made.name is null or made.name='' or not crm_fake.plain(made.name,60) or made.price not between 0 and 1000000000000 or facts is null or jsonb_typeof(facts)<>'object' or coalesce(facts->>'per','') not in ('person','group') or coalesce(facts->>'days','1') !~ '^([1-9]|[1-5][0-9]|60)$' then raise invalid_parameter_value; end if;
 made.per:=facts->>'per'; made.days:=(facts->>'days')::integer; made.place:=crm_fake.fact(facts,'place',60); made.included:=crm_fake.fact(facts,'included',300,true); made.excluded:=crm_fake.fact(facts,'excluded',300,true); made.day_plan:=crm_fake.clean_days(day_plan);
 perform pg_advisory_xact_lock(7108,hashtext(workspace::text));
 select * into old from crm_fake.packages x where x.tenant_id=workspace and x.id=package for update;
 if expected is null then
  if old.id is not null then
   -- The same new package sent again after a lost answer.
   if old.version=0 and old.created_by=auth.uid() and (old.name,old.price,old.per,old.days,old.place,old.included,old.excluded,old.day_plan) is not distinct from (made.name,made.price,made.per,made.days,made.place,made.included,made.excluded,made.day_plan) then return; end if;
   raise exception 'refresh_required';
  end if;
  if (select count(*) from crm_fake.packages x where x.tenant_id=workspace)>=200 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.packages(tenant_id,id,name,place,price,per,days,included,excluded,day_plan,created_by) values(workspace,package,made.name,made.place,made.price,made.per,made.days,made.included,made.excluded,made.day_plan,auth.uid());
 else
  if old.id is null or old.version<>expected or not crm_fake.section_on(workspace,'packages') then raise exception 'refresh_required'; end if;
  update crm_fake.packages x set name=made.name,place=made.place,price=made.price,per=made.per,days=made.days,included=made.included,excluded=made.excluded,day_plan=made.day_plan,version=x.version+1 where x.tenant_id=workspace and x.id=package;
 end if;
end $$;
-- Quotes keep their own copy, so a package can always go.
create function public.remove_package(workspace uuid,package uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 delete from crm_fake.packages x where x.tenant_id=workspace and x.id=package and x.version=expected;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'package removed');
end $$;
create function public.send_package(workspace uuid,thread uuid,request uuid,package uuid) returns text language plpgsql security definer set search_path='' as $$
declare p crm_fake.packages; sent text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or package is null then raise invalid_parameter_value; end if;
 select * into p from crm_fake.packages x where x.tenant_id=workspace and x.id=package;
 if p.id is null then raise exception 'refresh_required'; end if;
 select i.body into sent from crm_fake.outbound_intents i where i.tenant_id=workspace and i.id=request;
 if found then return case when strpos(sent,p.name)=1 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if not crm_fake.section_on(workspace,'packages') then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n',p.name,nullif(concat_ws(', ',p.place,p.days||case when p.days=1 then ' day' else ' days' end),''),'Price: '||crm_fake.rupees(p.price)||case p.per when 'person' then ' per person' else ' for the group' end,
  (select E'\n'||string_agg('Day '||i||': '||d,E'\n' order by i) from jsonb_array_elements_text(p.day_plan) with ordinality y(d,i)),E'\nIncluded: '||p.included,'Not included: '||p.excluded));
end $$;
-- Functions of 107, with packages added.
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('courses',true,1),('applications',true,2),('people',true,3),('services',true,4),('packages',true,5),('visits',true,6),('memberships',true,7),('quotes',true,8),('jobs',true,9),('payments',true,10),('offers',true,11),('products',true,12),('orders',true,13),('ads',false,14),('assistant',false,15)
$$;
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
  'packages',(select count(*) from crm_fake.packages p where p.tenant_id=workspace),
  'jobs',(select count(*) from crm_fake.site_jobs j where j.tenant_id=workspace and j.state in ('planned','on_way','working')),
  'quotes',(select count(*) from crm_fake.quotes q where q.tenant_id=workspace and q.state in ('draft','sent')),
  'memberships',(select count(*) from crm_fake.passes a where a.tenant_id=workspace and a.cancelled_at is null and a.ends_on>=crm_fake.today(workspace)),
  'membership_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='membership'),
  'people',(select count(*) from crm_fake.people p where p.tenant_id=workspace),
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
end $$;
do $$ declare f text; begin
 foreach f in array array['list_packages(uuid)','save_package(uuid,uuid,integer,text,bigint,jsonb,jsonb)','remove_package(uuid,uuid,integer)','send_package(uuid,uuid,uuid,uuid)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
