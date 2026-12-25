-- The kind of business of a workspace, and which sections it uses (ADR 014).
-- category null: made by an app from before sections existed. Such a workspace keeps everything, as before.
alter table public.tenants add column category text, add column subtype text, add column sections_version integer not null default 0,
 add constraint tenants_category check(category in ('realestate','education','d2c','clinic','salon','travel','food','auto','finance','services','events','wholesale','general')),
 add constraint tenants_subtype check(subtype is null or category is not null and length(subtype) between 1 and 40 and subtype=btrim(subtype) and subtype !~ '[[:cntrl:]]');
create table crm_fake.workspace_sections(
 tenant_id uuid not null references public.tenants(id), key text not null check(key in ('products','orders','ads','assistant')), shown boolean not null,
 -- The owner's own name for it. Null means the usual one.
 name text check(length(name) between 1 and 30 and name=btrim(name) and name !~ '[[:cntrl:]]'), position integer not null, primary key(tenant_id,key));
alter table crm_fake.workspace_sections enable row level security;
revoke all on crm_fake.workspace_sections from public,anon,authenticated;
create trigger open_only before insert on crm_fake.workspace_sections for each row execute function public.refuse_closed();

-- Every section there is, in the usual order. extra: only some businesses need it.
create function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('products',true,1),('orders',true,2),('ads',false,3),('assistant',false,4)
$$;
-- The only place that decides whether a workspace uses a section.
create function crm_fake.section_on(w uuid,section text) returns boolean language sql stable set search_path='' as $$
 select coalesce((select s.shown from crm_fake.workspace_sections s where s.tenant_id=w and s.key=section),
  (select not l.extra or t.category is null from crm_fake.section_list() l join public.tenants t on t.id=w where l.key=section),false)
$$;
-- Hidden is not deleted: what exists can still be finished, exported and erased. Only new records are refused.
create function crm_fake.refuse_hidden() returns trigger language plpgsql set search_path='' as $$
begin
 if not crm_fake.section_on(new.tenant_id,tg_argv[0]) then raise exception 'section_hidden' using errcode='SC001'; end if;
 return new;
end $$;
create trigger section_open before insert on public.products for each row execute function crm_fake.refuse_hidden('products');
create trigger section_open before insert on public.orders for each row execute function crm_fake.refuse_hidden('orders');
create trigger section_open before insert on crm_fake.carts for each row execute function crm_fake.refuse_hidden('orders');

create or replace function crm_fake.shop_on(w uuid) returns boolean language sql stable set search_path='' as $$
 select crm_fake.section_on(w,'products') and exists(select from public.products p where p.tenant_id=w and p.shown)
$$;
create or replace function crm_fake.product_knowledge(w uuid) returns table(id uuid,title text,body text) language sql stable set search_path='' as $$
 select p.id,p.name,p.name||': '||crm_fake.rupees(coalesce(p.sale,p.price))||case when p.sale is not null then ' (was '||crm_fake.rupees(p.price)||')' else '' end
  ||'. '||case when p.stock=0 then 'Out of stock right now.' else 'Available.' end||case when btrim(p.description)<>'' then ' '||btrim(p.description) else '' end
 from public.products p where p.tenant_id=w and p.shown and crm_fake.section_on(w,'products')
$$;

create function public.workspace_setup(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('category',t.category,'subtype',t.subtype,'version',t.sections_version,'sections',
  (select jsonb_agg(jsonb_build_object('key',l.key,'shown',crm_fake.section_on(workspace,l.key),'name',s.name) order by coalesce(s.position,l.place),l.place)
   from crm_fake.section_list() l left join crm_fake.workspace_sections s on s.tenant_id=workspace and s.key=l.key)) from public.tenants t where t.id=workspace);
end $$;
create function public.bump_sections(w uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(w);
 if exists(select from public.tenants t where t.id=w and t.closed_at is not null) then raise exception 'workspace_closed' using errcode='55000'; end if;
 update public.tenants t set sections_version=t.sections_version+1 where t.id=w and t.sections_version=expected;
 if not found then raise exception 'refresh_required'; end if;
end $$;
-- layout: sections in the order of the menu. One that is left out, as an older app would, stays as it is.
create function public.save_sections(workspace uuid,expected integer,layout jsonb) returns void language plpgsql security definer set search_path='' as $$
declare names text[];
begin
 perform public.bump_sections(workspace,expected);
 if layout is null or jsonb_typeof(layout)<>'array' or jsonb_array_length(layout) not between 1 and 50 then raise invalid_parameter_value; end if;
 if exists(select from jsonb_array_elements(layout) x where jsonb_typeof(x)<>'object' or jsonb_typeof(x->'key') is distinct from 'string' or jsonb_typeof(x->'shown') is distinct from 'boolean'
    or coalesce(jsonb_typeof(x->'name'),'null') not in ('null','string') or not exists(select from crm_fake.section_list() l where l.key=x->>'key'))
   or (select count(distinct x->>'key')<>count(*) from jsonb_array_elements(layout) x) then raise invalid_parameter_value; end if;
 insert into crm_fake.workspace_sections as s(tenant_id,key,shown,name,position)
 select workspace,x.value->>'key',(x.value->>'shown')::boolean,nullif(btrim(x.value->>'name'),''),x.ordinality from jsonb_array_elements(layout) with ordinality x
 on conflict(tenant_id,key) do update set shown=excluded.shown,name=excluded.name,position=excluded.position;
 -- Two sections with one name could not be told apart. An order is made of products.
 select array_agg(lower(s.name)) into names from crm_fake.workspace_sections s where s.tenant_id=workspace and s.name is not null;
 if cardinality(names)<>(select count(distinct n) from unnest(names) n) or crm_fake.section_on(workspace,'orders') and not crm_fake.section_on(workspace,'products') then raise invalid_parameter_value; end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'sections changed');
end $$;
-- What still uses the sections, to show before one is hidden.
create function public.section_use(workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return jsonb_build_object('products',(select count(*) from public.products p where p.tenant_id=workspace),
  'orders',(select count(*) from public.orders o where o.tenant_id=workspace and o.state not in ('delivered','cancelled','returned')),
  'carts',(select count(*) from crm_fake.carts c where c.tenant_id=workspace and c.state='open'),
  'automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type' in ('cart','order')),
  'forms',(select count(*) from crm_fake.ad_forms a where a.tenant_id=workspace and a.enabled),
  'answers',exists(select from crm_fake.assistant_settings a where a.tenant_id=workspace and a.mode<>'off'));
end $$;
-- Changing the business only changes what is suggested. What is shown now stays exactly as it is.
create function public.save_business(workspace uuid,expected integer,business text,variant text) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.bump_sections(workspace,expected);
 if business is null then raise invalid_parameter_value; end if;
 insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select workspace,l.key,crm_fake.section_on(workspace,l.key),l.place from crm_fake.section_list() l on conflict do nothing;
 update public.tenants t set category=business,subtype=nullif(btrim(variant),'') where t.id=workspace;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'type of business changed');
end $$;
-- A new workspace for a kind of business. The app sends the starting stages, fields and sections, and they are the owner's from then on.
create function public.start_business(workspace_name text,business text,variant text,stages jsonb,fields jsonb,chosen text[],zone text) returns uuid language plpgsql security definer set search_path='' as $$
declare w uuid;
begin
 if business is null or chosen is null or cardinality(chosen)>50 or exists(select from unnest(chosen) c where c is null or not exists(select from crm_fake.section_list() l where l.key=c))
   or 'orders'=any(chosen) and not 'products'=any(chosen) or fields is null or jsonb_typeof(fields)<>'array' or jsonb_array_length(fields)>10
   or exists(select from jsonb_array_elements(fields) f where jsonb_typeof(f)<>'object' or jsonb_typeof(f->'label') is distinct from 'string' or jsonb_typeof(f->'kind') is distinct from 'string'
     or coalesce(jsonb_typeof(f->'options'),'array')<>'array')
   or (select count(distinct btrim(f->>'label'))<>count(*) from jsonb_array_elements(fields) f) then raise invalid_parameter_value; end if;
 w:=public.start_workspace(workspace_name,stages,zone);
 update public.tenants t set category=business,subtype=nullif(btrim(variant),'') where t.id=w;
 insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select w,l.key,not l.extra or l.key=any(chosen),l.place from crm_fake.section_list() l;
 -- Not through save_fields: it needs two-step sign-in, which a new owner sets up only after this.
 insert into public.lead_fields(tenant_id,label,kind,options,position)
 select w,btrim(f.value->>'label'),f.value->>'kind',array(select btrim(o.value) from jsonb_array_elements_text(coalesce(f.value->'options','[]')) with ordinality o where btrim(o.value)<>'' order by o.ordinality limit 30),f.ordinality-1 from jsonb_array_elements(fields) with ordinality f;
 return w;
end $$;
revoke all on function public.bump_sections(uuid,integer) from public,anon,authenticated;
revoke all on function public.workspace_setup(uuid),public.save_sections(uuid,integer,jsonb),public.section_use(uuid),public.save_business(uuid,integer,text,text),public.start_business(text,text,text,jsonb,jsonb,text[],text) from public,anon;
grant execute on function public.workspace_setup(uuid),public.save_sections(uuid,integer,jsonb),public.section_use(uuid),public.save_business(uuid,integer,text,text),public.start_business(text,text,text,jsonb,jsonb,text[],text) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;

-- Workspaces from before. The shop stays wherever anything was ever put in it, and leaves the menu everywhere else.
insert into crm_fake.workspace_sections(tenant_id,key,shown,position)
select t.id,l.key,not l.extra or exists(select from public.products p where p.tenant_id=t.id) or exists(select from public.orders o where o.tenant_id=t.id) or exists(select from crm_fake.carts c where c.tenant_id=t.id),l.place
from public.tenants t cross join crm_fake.section_list() l where t.closed_at is null;
update public.tenants set category='general' where closed_at is null;
