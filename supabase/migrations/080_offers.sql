-- Offers with a last date (ADR 014, part 6). The date is checked again when it is sent, so an old offer never leaves.
-- Codes, limits and use on orders come with the D2C step, on this table.
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('visits',true,1),('payments',true,2),('offers',true,3),('products',true,4),('orders',true,5),('ads',false,6),('assistant',false,7)
$$;
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','visits','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,'offers',true,3 from public.tenants t where t.closed_at is null and t.category='realestate' on conflict do nothing;

create table crm_fake.offers(
 tenant_id uuid not null references public.tenants(id), id uuid not null, title text not null check(length(title) between 1 and 80 and title=btrim(title) and title !~ '[[:cntrl:]]'),
 details text not null check(length(details)<=600 and replace(details,E'\n','') !~ '[[:cntrl:]]'),
 starts_on date not null, ends_on date not null, item_id uuid, stopped_at timestamptz, version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,item_id) references crm_fake.items(tenant_id,id) on delete set null (item_id), check(starts_on between date '2020-01-01' and ends_on and ends_on<=date '2100-01-01'));
create index offers_when on crm_fake.offers(tenant_id,ends_on desc); create index offers_of on crm_fake.offers(tenant_id,item_id) where item_id is not null;
alter table crm_fake.offers enable row level security; revoke all on crm_fake.offers from public,anon,authenticated;
create trigger open_only before insert or update on crm_fake.offers for each row execute function public.refuse_closed();
create trigger section_open before insert on crm_fake.offers for each row execute function crm_fake.refuse_hidden('offers');

create function crm_fake.offer_state(o crm_fake.offers) returns text language sql stable set search_path='' as $$
 select case when o.stopped_at is not null then 'stopped' when o.ends_on<crm_fake.today(o.tenant_id) then 'over' when o.starts_on>crm_fake.today(o.tenant_id) then 'soon' else 'live' end
$$;
create function public.list_offers(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return jsonb_build_object('today',crm_fake.today(workspace),'offers',(select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'version',o.version,'title',o.title,'details',o.details,'starts_on',o.starts_on,'ends_on',o.ends_on,'project',o.item_id,'project_name',i.name,'state',crm_fake.offer_state(o)) order by array_position(array['live','soon','over','stopped'],crm_fake.offer_state(o)),o.ends_on,o.id),'[]')
  from (select * from crm_fake.offers x where x.tenant_id=workspace order by x.ends_on desc,x.id limit 200) o left join crm_fake.items i on i.tenant_id=o.tenant_id and i.id=o.item_id),
  'projects',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by lower(p.name),p.id),'[]') from crm_fake.items p where p.tenant_id=workspace and p.kind='project' and crm_fake.section_on(workspace,'properties')));
end $$;
create function public.save_offer(workspace uuid,offer uuid,expected integer,title text,details text,starts_on date,ends_on date,project uuid) returns void language plpgsql security definer set search_path='' as $$
declare o crm_fake.offers; name text:=btrim(title); words text:=btrim(replace(coalesce(details,''),E'\r',''));
begin
 perform public.require_lead_manager(workspace);
 if offer is null or name is null or name='' or not crm_fake.plain(name,80) or length(words)>600 or replace(words,E'\n','') ~ '[[:cntrl:]]' or starts_on is null or ends_on is null or starts_on<date '2020-01-01' or starts_on>ends_on or ends_on>date '2100-01-01' or ends_on<crm_fake.today(workspace) then raise invalid_parameter_value; end if;
 if project is not null and not exists(select from crm_fake.items i where i.tenant_id=workspace and i.id=project and i.kind='project') then raise exception 'refresh_required'; end if;
 select * into o from crm_fake.offers x where x.tenant_id=workspace and x.id=offer for update;
 if expected is null then
   if o.id is not null then
     if o.version=0 and o.created_by=auth.uid() and o.title=name and o.details=words and o.starts_on=save_offer.starts_on and o.ends_on=save_offer.ends_on and o.item_id is not distinct from project then return; end if;
     raise exception 'refresh_required';
   end if;
   perform 1 from public.tenants t where t.id=workspace for no key update;
   if (select count(*) from crm_fake.offers x where x.tenant_id=workspace)>=200 then raise exception 'too_many' using errcode='54000'; end if;
   insert into crm_fake.offers(tenant_id,id,title,details,starts_on,ends_on,item_id,created_by) values(workspace,offer,name,words,starts_on,ends_on,project,auth.uid());
 else
   if o.id is null or o.version<>expected then raise exception 'refresh_required'; end if;
   update crm_fake.offers x set title=name,details=words,starts_on=save_offer.starts_on,ends_on=save_offer.ends_on,item_id=project,stopped_at=null,version=x.version+1 where x.tenant_id=workspace and x.id=offer;
 end if;
end $$;
-- Stops at once. An offer that ran is kept, because customers have it; one that is over can be removed.
create function public.stop_offer(workspace uuid,offer uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare o crm_fake.offers;
begin
 perform public.require_lead_manager(workspace);
 select * into o from crm_fake.offers x where x.tenant_id=workspace and x.id=offer for update;
 if o.id is null or expected is null or o.version<>expected then raise exception 'refresh_required'; end if;
 if crm_fake.offer_state(o) in ('over','stopped') then delete from crm_fake.offers x where x.tenant_id=workspace and x.id=offer;
 else update crm_fake.offers x set stopped_at=clock_timestamp(),version=x.version+1 where x.tenant_id=workspace and x.id=offer; end if;
end $$;
-- An ordinary reply in an open chat, so the 24 hours, STOP and limits are checked where they always are.
create function public.send_offer(workspace uuid,thread uuid,request uuid,offer uuid) returns text language plpgsql security definer set search_path='' as $$
declare o crm_fake.offers; sent text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or offer is null then raise invalid_parameter_value; end if;
 select * into o from crm_fake.offers x where x.tenant_id=workspace and x.id=offer;
 if o.id is null then raise exception 'refresh_required'; end if;
 select i.body into sent from crm_fake.outbound_intents i where i.tenant_id=workspace and i.id=request;
 if found then return case when strpos(sent,o.title)=1 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if crm_fake.offer_state(o)<>'live' or not crm_fake.section_on(workspace,'offers') then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n',o.title,nullif(o.details,''),(select 'For: '||i.name from crm_fake.items i where i.tenant_id=workspace and i.id=o.item_id),
  'Last date: '||extract(day from o.ends_on)||' '||(array['January','February','March','April','May','June','July','August','September','October','November','December'])[extract(month from o.ends_on)::integer]||' '||extract(year from o.ends_on)));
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
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
end $$;
do $$ declare f text; begin
 foreach f in array array['list_offers(uuid)','save_offer(uuid,uuid,integer,text,text,date,date,uuid)','stop_offer(uuid,uuid,integer)','send_offer(uuid,uuid,uuid,uuid)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
