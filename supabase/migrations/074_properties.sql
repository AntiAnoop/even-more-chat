-- The catalogue of unique things (ADR 014). First use: projects, towers and flats. A thing that is counted is a product (064).
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('products',true,1),('orders',true,2),('ads',false,3),('assistant',false,4)
$$;
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','products','orders','ads','assistant'));
-- A workspace without a category comes from an older app. It keeps the shop it always had, but gets no newer section by itself.
create or replace function crm_fake.section_on(w uuid,section text) returns boolean language sql stable set search_path='' as $$
 select coalesce((select s.shown from crm_fake.workspace_sections s where s.tenant_id=w and s.key=section),
  (select not l.extra or t.category is null and l.key in ('products','orders') from crm_fake.section_list() l join public.tenants t on t.id=w where l.key=section),false)
$$;
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,'properties',true,0 from public.tenants t where t.closed_at is null and t.category='realestate';

create table crm_fake.items(
 tenant_id uuid not null references public.tenants(id), id uuid not null, kind text not null check(kind in ('project','tower','unit')), parent_id uuid,
 name text not null check(length(name) between 1 and 80 and name=btrim(name) and name !~ '[[:cntrl:]]'),
 -- Whole paise. Null: ask us. Up to 1,000 crore rupees.
 price bigint check(price between 0 and 1000000000000), position integer not null default 0,
 -- What only this kind has. project: area, address, map, brochure, prices. unit: type, size (square feet), facing, floor.
 details jsonb not null default '{}' check(jsonb_typeof(details)='object' and pg_column_size(details)<=4000),
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,parent_id) references crm_fake.items(tenant_id,id), check((kind='project')=(parent_id is null)));
create unique index items_named on crm_fake.items(tenant_id,coalesce(parent_id,tenant_id),lower(name));
create index items_inside on crm_fake.items(tenant_id,parent_id,position,id);
-- Who has a thing: on hold until a time, booked or sold. The one row that has not ended is the state of the thing. None: it is available.
create table crm_fake.item_claims(
 tenant_id uuid not null, id uuid not null default gen_random_uuid(), item_id uuid not null, state text not null check(state in ('hold','booked','sold')),
 -- Null: sold before this app was used, or the person was erased.
 lead_id uuid, until timestamptz, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), ended_at timestamptz,
 primary key(tenant_id,id), foreign key(tenant_id,item_id) references crm_fake.items(tenant_id,id), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id),
 check((state='hold')=(until is not null)), check(state<>'hold' or lead_id is not null));
-- The database itself refuses a second hold or booking of one flat.
create unique index item_claims_live on crm_fake.item_claims(tenant_id,item_id) where ended_at is null;
create index item_claims_of on crm_fake.item_claims(tenant_id,item_id,created_at desc);
create index item_claims_lead on crm_fake.item_claims(tenant_id,lead_id) where lead_id is not null;
create index item_claims_until on crm_fake.item_claims(until) where ended_at is null and state='hold';
do $$ declare t text; begin
 foreach t in array array['items','item_claims'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create trigger section_open before insert on crm_fake.items for each row when (new.kind in ('project','tower','unit')) execute function crm_fake.refuse_hidden('properties');

create function crm_fake.plain(words text,most integer) returns boolean language sql immutable set search_path='' as $$select words is null or length(words)<=most and words !~ '[[:cntrl:]]'$$;
create function crm_fake.unit_name(w uuid,unit uuid) returns text language sql stable set search_path='' as $$
 select t.name||', '||u.name||' · '||p.name from crm_fake.items u join crm_fake.items t on t.tenant_id=w and t.id=u.parent_id join crm_fake.items p on p.tenant_id=w and p.id=t.parent_id where u.tenant_id=w and u.id=unit
$$;
-- The state now. A hold whose time is over counts as available at once, also before the clean-up ends it.
create function crm_fake.live_claim(w uuid,item uuid) returns crm_fake.item_claims language sql stable set search_path='' as $$
 select c from crm_fake.item_claims c where c.tenant_id=w and c.item_id=item and c.ended_at is null and (c.until is null or c.until>clock_timestamp())
$$;
-- One flat as the app shows it. The name of a lead only for those who may see that lead.
create function crm_fake.unit_row(u crm_fake.items) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',u.id,'version',u.version,'tower',u.parent_id,'name',u.name,'price',u.price,'type',u.details->>'type','size',(u.details->>'size')::integer,'facing',u.details->>'facing','floor',(u.details->>'floor')::integer,
  'state',coalesce(c.state,'open'),'until',c.until,'lead_id',case when seen.ok then c.lead_id end,'lead_name',case when seen.ok then l.name end)
 from (select 1) one left join lateral crm_fake.live_claim(u.tenant_id,u.id) c on true left join public.leads l on l.tenant_id=u.tenant_id and l.id=c.lead_id
 left join lateral (select l.id is not null and public.visible_lead(u.tenant_id,l.assigned) as ok) seen on true
$$;

create function public.list_projects(workspace uuid,search text,skip integer) returns table(id uuid,name text,area text,available bigint,held bigint,booked bigint,sold bigint,from_price bigint,brochure boolean)
language plpgsql stable security definer set search_path='' as $$
#variable_conflict use_column
declare wanted text:=lower(btrim(coalesce(search,'')));
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if length(wanted)>60 or skip is null or skip not between 0 and 10000 then raise invalid_parameter_value; end if;
 return query select p.id,p.name,p.details->>'area',n.a,n.h,n.b,n.s,n.low,p.details?'brochure' from (select * from crm_fake.items x where x.tenant_id=workspace and x.kind='project'
   and (wanted='' or strpos(lower(x.name),wanted)>0 or strpos(lower(coalesce(x.details->>'area','')),wanted)>0) order by lower(x.name),x.id offset skip limit 21) p
 cross join lateral (select count(*) filter(where c.state is null) a,count(*) filter(where c.state='hold') h,count(*) filter(where c.state='booked') b,count(*) filter(where c.state='sold') s,min(u.price) filter(where c.state is null) low
   from crm_fake.items t join crm_fake.items u on u.tenant_id=workspace and u.parent_id=t.id
   left join crm_fake.item_claims c on c.tenant_id=workspace and c.item_id=u.id and c.ended_at is null and (c.until is null or c.until>clock_timestamp()) where t.tenant_id=workspace and t.parent_id=p.id) n
 order by lower(p.name),p.id;
end $$;
create function public.get_project(workspace uuid,project uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('id',p.id,'version',p.version,'name',p.name,'area',p.details->>'area','address',p.details->>'address','map',p.details->>'map','brochure',p.details->>'brochure','prices',p.details->>'prices',
  'towers',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'version',t.version,'name',t.name) order by t.position,lower(t.name),t.id),'[]') from crm_fake.items t where t.tenant_id=workspace and t.parent_id=p.id),
  'units',(select coalesce(jsonb_agg(crm_fake.unit_row(u) order by u.position,u.id),'[]') from crm_fake.items t join crm_fake.items u on u.tenant_id=workspace and u.parent_id=t.id where t.tenant_id=workspace and t.parent_id=p.id))
 from crm_fake.items p where p.tenant_id=workspace and p.id=project and p.kind='project');
end $$;
create function public.save_project(workspace uuid,project uuid,expected integer,project_name text,area text,address text,map text,brochure text,prices text) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.items; title text:=btrim(project_name); facts jsonb;
begin
 perform public.require_lead_manager(workspace);
 if project is null or title is null or length(title) not between 1 and 80 or title ~ '[[:cntrl:]]' or not crm_fake.plain(area,60) or not crm_fake.plain(address,300)
   or not crm_fake.good_link(nullif(btrim(map),''),500) or not crm_fake.good_link(nullif(btrim(brochure),''),500) or not crm_fake.good_link(nullif(btrim(prices),''),500) then raise invalid_parameter_value; end if;
 facts:=jsonb_strip_nulls(jsonb_build_object('area',nullif(btrim(area),''),'address',nullif(btrim(address),''),'map',nullif(btrim(map),''),'brochure',nullif(btrim(brochure),''),'prices',nullif(btrim(prices),'')));
 perform pg_advisory_xact_lock(7074,hashtext(workspace::text));
 select * into old from crm_fake.items x where x.tenant_id=workspace and x.id=project for update;
 if expected is null then
   if old.id is not null then
     -- The same new project sent again after a lost answer.
     if old.kind='project' and old.version=0 and old.created_by=auth.uid() and old.name=title and old.details=facts then return; end if;
     raise invalid_parameter_value;
   end if;
   if (select count(*) from crm_fake.items x where x.tenant_id=workspace and x.kind='project')>=200 then raise exception 'too_many' using errcode='54000'; end if;
   insert into crm_fake.items(tenant_id,id,kind,name,details,created_by) values(workspace,project,'project',title,facts,auth.uid());
 else
   if old.id is null or old.kind<>'project' or old.version<>expected then raise exception 'refresh_required'; end if;
   update crm_fake.items x set name=title,details=facts,version=x.version+1 where x.tenant_id=workspace and x.id=project;
 end if;
end $$;
-- Many flats at once. plan: one line for each flat of a floor, the same on every floor. rise: how much each higher floor costs more.
-- Without first_floor these are plots or villas: last_floor of them, numbered from 1, all like the first line of the plan.
-- A flat that is already there stays as it is, so repeating this, or asking for more floors later, is safe.
create function public.add_units(workspace uuid,project uuid,tower_name text,first_floor integer,last_floor integer,plan jsonb,rise bigint) returns jsonb language plpgsql security definer set search_path='' as $$
declare block uuid; title text:=btrim(tower_name); wanted integer; made integer;
begin
 perform public.require_lead_manager(workspace);
 if title is null or length(title) not between 1 and 40 or title ~ '[[:cntrl:]]' or last_floor is null or rise is null or rise not between 0 and 1000000000 or plan is null or jsonb_typeof(plan)<>'array' or jsonb_array_length(plan) not between 1 and 20
   or first_floor is null and (last_floor not between 1 and 500 or jsonb_array_length(plan)<>1) or first_floor is not null and (first_floor<-5 or last_floor>150 or last_floor<first_floor or (last_floor-first_floor+1)*jsonb_array_length(plan)>500)
   or exists(select from jsonb_array_elements(plan) x where jsonb_typeof(x)<>'object' or not crm_fake.unit_ok(x)) then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7074,hashtext(workspace::text));
 perform 1 from crm_fake.items p where p.tenant_id=workspace and p.id=project and p.kind='project' for update;
 if not found then raise exception 'refresh_required'; end if;
 wanted:=case when first_floor is null then last_floor else (last_floor-first_floor+1)*jsonb_array_length(plan) end;
 select t.id into block from crm_fake.items t where t.tenant_id=workspace and t.parent_id=project and lower(t.name)=lower(title);
 if (select count(*) from crm_fake.items u where u.tenant_id=workspace and u.kind='unit')+wanted>5000 or (select count(*) from crm_fake.items t join crm_fake.items u on u.tenant_id=workspace and u.parent_id=t.id where t.tenant_id=workspace and t.parent_id=project)+wanted>1500
   or block is null and (select count(*) from crm_fake.items t where t.tenant_id=workspace and t.parent_id=project)>=50 then raise exception 'too_many' using errcode='54000'; end if;
 if block is null then
   block:=gen_random_uuid();
   insert into crm_fake.items(tenant_id,id,kind,parent_id,name,position,created_by) values(workspace,block,'tower',project,title,(select count(*) from crm_fake.items t where t.tenant_id=workspace and t.parent_id=project),auth.uid());
 end if;
 insert into crm_fake.items(tenant_id,id,kind,parent_id,name,price,position,details,created_by)
 select workspace,gen_random_uuid(),'unit',block,case when first_floor is null then n.floor::text when n.floor=0 then 'G'||lpad(x.ordinality::text,2,'0') when n.floor<0 then 'B'||abs(n.floor)||lpad(x.ordinality::text,2,'0') else n.floor||lpad(x.ordinality::text,2,'0') end,
  -- least() skips a null, so no price has to stay no price here.
  case when x.value->>'price' is not null then least((x.value->>'price')::bigint+case when first_floor is null then 0 else rise*(n.floor-first_floor) end,1000000000000) end,case when first_floor is null then n.floor else n.floor*100+x.ordinality end,
  jsonb_strip_nulls(jsonb_build_object('type',nullif(btrim(x.value->>'type'),''),'size',x.value->'size','facing',nullif(btrim(x.value->>'facing'),''),'floor',case when first_floor is null then null else n.floor end)),auth.uid()
 from generate_series(coalesce(first_floor,1),last_floor) n(floor) cross join jsonb_array_elements(plan) with ordinality x
 on conflict do nothing;
 get diagnostics made=row_count;
 return jsonb_build_object('added',made,'there',wanted-made);
end $$;
create function crm_fake.unit_ok(x jsonb) returns boolean language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(x->'type'),'null') in ('null','string') and crm_fake.plain(x->>'type',40) and coalesce(jsonb_typeof(x->'facing'),'null') in ('null','string') and crm_fake.plain(x->>'facing',20)
  and case when coalesce(jsonb_typeof(x->'size'),'null')='null' then true when jsonb_typeof(x->'size')<>'number' then false else (x->>'size')::numeric between 1 and 10000000 and (x->>'size')::numeric%1=0 end
  and case when coalesce(jsonb_typeof(x->'price'),'null')='null' then true when jsonb_typeof(x->'price')<>'number' then false else (x->>'price')::numeric between 0 and 1000000000000 and (x->>'price')::numeric%1=0 end
$$;
create function public.save_unit(workspace uuid,unit uuid,expected integer,unit_name text,facts jsonb) returns void language plpgsql security definer set search_path='' as $$
declare title text:=btrim(unit_name);
begin
 perform public.require_lead_manager(workspace);
 if expected is null or title is null or length(title) not between 1 and 20 or title ~ '[[:cntrl:]]' or facts is null or jsonb_typeof(facts)<>'object' or not crm_fake.unit_ok(facts) then raise invalid_parameter_value; end if;
 update crm_fake.items u set name=title,price=(facts->>'price')::bigint,version=u.version+1,
  details=jsonb_strip_nulls(u.details||jsonb_build_object('type',nullif(btrim(facts->>'type'),''),'size',facts->'size','facing',nullif(btrim(facts->>'facing'),'')))
 where u.tenant_id=workspace and u.id=unit and u.kind='unit' and u.version=expected;
 if not found then raise exception 'refresh_required'; end if;
end $$;
-- A project, a tower or one flat, with everything inside it. Not while something in it is on hold, booked or sold.
create function public.remove_item(workspace uuid,item uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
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
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),case old.kind when 'project' then 'project removed' when 'tower' then 'tower removed' else 'property removed' end);
end $$;
-- Hold, book, sell or open again. Leads are locked before the flat, as everywhere (057).
create function public.mark_unit(workspace uuid,unit uuid,expected integer,next_state text,lead uuid,hold_hours integer) returns void language plpgsql security definer set search_path='' as $$
declare boss boolean; before crm_fake.item_claims; now_live crm_fake.item_claims; old crm_fake.items; buyer uuid:=lead; other uuid; label text;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select m.role in ('owner','manager') into boss from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active for share;
 if expected is null or next_state is null or next_state not in ('open','hold','booked','sold') or (next_state='hold')<>(hold_hours is not null) or hold_hours not between 1 and 720 or next_state in ('hold','booked') and lead is null or next_state='open' and lead is not null then raise invalid_parameter_value; end if;
 if next_state='sold' and not boss then raise insufficient_privilege; end if;
 select * into before from crm_fake.item_claims c where c.tenant_id=workspace and c.item_id=unit and c.ended_at is null;
 if next_state='sold' and buyer is null and (before.until is null or before.until>clock_timestamp()) then buyer:=before.lead_id; end if;
 for other in select x from unnest(array[buyer,before.lead_id]) x where x is not null group by x order by x loop
   if other=lead then perform public.require_lead_editor(workspace,other); else perform 1 from public.leads l where l.tenant_id=workspace and l.id=other for update; end if;
 end loop;
 select * into old from crm_fake.items u where u.tenant_id=workspace and u.id=unit and u.kind='unit' for update;
 if not found then raise exception 'refresh_required'; end if;
 select * into now_live from crm_fake.item_claims c where c.tenant_id=workspace and c.item_id=unit and c.ended_at is null for update;
 if (now_live.id,now_live.lead_id) is distinct from (before.id,before.lead_id) then raise exception 'refresh_required'; end if;
 label:=crm_fake.unit_name(workspace,unit);
 -- A hold whose time is over goes first.
 if now_live.until<=clock_timestamp() then perform crm_fake.end_hold(now_live,label); now_live:=null; end if;
 -- Sent again after a lost answer.
 if old.version-1=expected and coalesce(now_live.state,'open')=next_state and now_live.lead_id is not distinct from buyer and (now_live.id is null or now_live.created_by=auth.uid()) then return; end if;
 if old.version<>expected then raise exception 'refresh_required'; end if;
 if next_state='open' then
   if now_live.id is null then return; end if;
   if not boss and (now_live.state<>'hold' or not exists(select from public.leads l where l.tenant_id=workspace and l.id=now_live.lead_id and public.visible_lead(workspace,l.assigned))) then raise insufficient_privilege; end if;
 else
   if now_live.lead_id is distinct from buyer and now_live.id is not null then raise exception 'taken' using errcode='IT001'; end if;
   if now_live.state='sold' or now_live.state='booked' and next_state='hold' or now_live.state='booked' and next_state='booked' then raise invalid_parameter_value; end if;
   if now_live.id is null and not crm_fake.section_on(workspace,'properties') then raise exception 'section_hidden' using errcode='SC001'; end if;
 end if;
 update crm_fake.item_claims c set ended_at=clock_timestamp() where c.tenant_id=workspace and c.id=now_live.id;
 if next_state<>'open' then
   insert into crm_fake.item_claims(tenant_id,item_id,state,lead_id,until,created_by) values(workspace,unit,next_state,buyer,clock_timestamp()+make_interval(hours=>hold_hours),auth.uid());
 end if;
 update crm_fake.items u set version=u.version+1 where u.tenant_id=workspace and u.id=unit;
 if coalesce(buyer,now_live.lead_id) is not null then
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,coalesce(buyer,now_live.lead_id),auth.uid(),'details',case next_state when 'hold' then 'Property held' when 'booked' then 'Property booked' when 'sold' then 'Property sold' else 'Property opened again' end||': '||label);
 end if;
end $$;
create function crm_fake.end_hold(c crm_fake.item_claims,label text) returns void language sql set search_path='' as $$
 update crm_fake.item_claims x set ended_at=x.until where x.tenant_id=c.tenant_id and x.id=c.id;
 insert into public.lead_activity(tenant_id,lead_id,kind,body) values(c.tenant_id,c.lead_id,'details','Hold is over: '||label);
$$;
-- From the clean-up. Whatever somebody is changing right now waits for the next round.
create function crm_fake.end_holds() returns integer language plpgsql set search_path='' as $$
declare spot crm_fake.item_claims; c crm_fake.item_claims; n integer:=0;
begin
 for spot in select x.* from crm_fake.item_claims x join public.tenants t on t.id=x.tenant_id and t.closed_at is null where x.ended_at is null and x.state='hold' and x.until<=clock_timestamp() order by x.until limit 200 loop
   perform 1 from public.leads l where l.tenant_id=spot.tenant_id and l.id=spot.lead_id for update skip locked; continue when not found;
   perform 1 from crm_fake.items u where u.tenant_id=spot.tenant_id and u.id=spot.item_id for update skip locked; continue when not found;
   select * into c from crm_fake.item_claims x where x.tenant_id=spot.tenant_id and x.id=spot.id and x.lead_id=spot.lead_id and x.ended_at is null for update; continue when not found;
   perform crm_fake.end_hold(c,crm_fake.unit_name(c.tenant_id,c.item_id)); n:=n+1;
 end loop;
 return n;
end $$;
-- What happened to one flat, newest first. Another team's lead stays unnamed.
create function public.unit_past(workspace uuid,unit uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'state',c.state,'at',c.created_at,'ended',coalesce(c.ended_at,case when c.until<=clock_timestamp() then c.until end),'lead_name',case when public.visible_lead(workspace,l.assigned) then l.name end) order by c.created_at desc,c.id),'[]')
  from (select * from crm_fake.item_claims x where x.tenant_id=workspace and x.item_id=unit order by x.created_at desc,x.id limit 20) c left join public.leads l on l.tenant_id=workspace and l.id=c.lead_id);
end $$;
-- Available flats that suit somebody. budget: the most they want to pay, in paise.
create function public.find_units(workspace uuid,search text,unit_type text,budget bigint,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare wanted text:=lower(btrim(coalesce(search,''))); sort_of text:=lower(btrim(coalesce(unit_type,'')));
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if length(wanted)>60 or length(sort_of)>40 or budget<0 or skip is null or skip not between 0 and 10000 then raise invalid_parameter_value; end if;
 if not crm_fake.section_on(workspace,'properties') then return jsonb_build_object('types','[]'::jsonb,'units','[]'::jsonb); end if;
 return jsonb_build_object('types',(select coalesce(jsonb_agg(x.type order by x.type),'[]') from (select distinct u.details->>'type' as type from crm_fake.items u where u.tenant_id=workspace and u.kind='unit' and u.details?'type' limit 30) x),
  'units',(select coalesce(jsonb_agg(x.unit order by x.price nulls last,x.id),'[]') from (
   select u.id,u.price,crm_fake.unit_row(u)||jsonb_build_object('project',p.name,'tower_name',t.name,'area',p.details->>'area') as unit
   from crm_fake.items u join crm_fake.items t on t.tenant_id=workspace and t.id=u.parent_id join crm_fake.items p on p.tenant_id=workspace and p.id=t.parent_id
   where u.tenant_id=workspace and u.kind='unit' and (sort_of='' or lower(u.details->>'type')=sort_of) and (budget is null or u.price<=budget)
    and (wanted='' or strpos(lower(p.name||' '||coalesce(p.details->>'area','')||' '||t.name||' '||u.name),wanted)>0)
    and not exists(select from crm_fake.item_claims c where c.tenant_id=workspace and c.item_id=u.id and c.ended_at is null and (c.until is null or c.until>clock_timestamp()))
   order by u.price nulls last,u.id offset skip limit 21) x));
end $$;
create function public.lead_units(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.unit_row(u)||jsonb_build_object('project',p.name,'tower_name',t.name,'area',p.details->>'area') order by c.created_at desc,c.id),'[]') from crm_fake.item_claims c
  join crm_fake.items u on u.tenant_id=workspace and u.id=c.item_id join crm_fake.items t on t.tenant_id=workspace and t.id=u.parent_id join crm_fake.items p on p.tenant_id=workspace and p.id=t.parent_id
  where c.tenant_id=workspace and c.lead_id=lead and c.ended_at is null and (c.until is null or c.until>clock_timestamp()));
end $$;
-- One message about a flat, or the brochure or price list of a project. The words are made here, so the price is the one of now.
create function public.send_property(workspace uuid,thread uuid,request uuid,item uuid,what text,words text) returns text language plpgsql security definer set search_path='' as $$
declare x crm_fake.items; extra text:=btrim(coalesce(words,''),E' \t\r\n'); body text; sent text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or item is null or what is null or what not in ('unit','brochure','prices') or length(extra)>1000 then raise invalid_parameter_value; end if;
 select * into x from crm_fake.items i where i.tenant_id=workspace and i.id=item and i.kind=case what when 'unit' then 'unit' else 'project' end;
 -- Sent again after a lost answer: the same words as the first time, even if a price changed since.
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then
   if x.id is null or strpos(sent,case what when 'unit' then ', '||x.name when 'prices' then x.name||': price list' else 'Brochure: ' end)=0 or strpos(sent,x.name)=0 or extra<>'' and strpos(sent,extra)<>1 then return 'conflict'; end if;
   return public.demo_reply(workspace,thread,request,sent);
 end if;
 if x.id is null or not crm_fake.section_on(workspace,'properties') then raise exception 'refresh_required'; end if;
 if what='unit' then
   if (crm_fake.live_claim(workspace,item)).state in ('booked','sold') then raise exception 'refresh_required'; end if;
   select concat_ws(E'\n',p.name||': '||t.name||', '||x.name,nullif(concat_ws(', ',x.details->>'type',(x.details->>'size')||' sq ft',(x.details->>'facing')||' facing'),''),crm_fake.rupees(x.price),coalesce(p.details->>'address',p.details->>'area'),p.details->>'map') into body
   from crm_fake.items t join crm_fake.items p on p.tenant_id=workspace and p.id=t.parent_id where t.tenant_id=workspace and t.id=x.parent_id;
 elsif what='brochure' then
   if x.details->>'brochure' is null then raise exception 'refresh_required'; end if;
   body:=concat_ws(E'\n',x.name,x.details->>'area','Brochure: '||(x.details->>'brochure'),x.details->>'map');
 else
   select concat_ws(E'\n',x.name||': price list',string_agg(g.type||': from '||crm_fake.rupees(g.low)||', '||g.n||' available',E'\n' order by g.low,g.type),x.details->>'prices') into body
   from (select coalesce(u.details->>'type','Other') as type,min(u.price) low,count(*) n from crm_fake.items t join crm_fake.items u on u.tenant_id=workspace and u.parent_id=t.id where t.tenant_id=workspace and t.parent_id=item and u.price is not null
     and (crm_fake.live_claim(workspace,u.id)).id is null group by 1 order by 2 limit 20) g;
   if body is null or strpos(body,E'\n')=0 then raise exception 'refresh_required'; end if;
 end if;
 return public.demo_reply(workspace,thread,request,case when extra<>'' then extra||E'\n\n' else '' end||body);
end $$;

-- Erasing a person opens what they held. A flat they bought stays sold, without a name. Merging moves everything.
create function crm_fake.release_claims() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if keep is not null then update crm_fake.item_claims set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else
   delete from crm_fake.item_claims where tenant_id=old.tenant_id and lead_id=old.id and (ended_at is not null or state='hold');
   update crm_fake.item_claims set lead_id=null where tenant_id=old.tenant_id and lead_id=old.id;
 end if;
 return old;
end $$;
create trigger release_claims before delete on public.leads for each row execute function crm_fake.release_claims();
create function crm_fake.properties_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('property',crm_fake.unit_name(w,c.item_id),'state',c.state,'at',c.created_at,'until',c.until,'ended_at',c.ended_at) order by c.created_at,c.id),'[]') from crm_fake.item_claims c where c.tenant_id=w and c.lead_id=lead
$$;
-- Both downloads, of one lead and of the whole workspace, are made of this.
CREATE OR REPLACE FUNCTION crm_fake.lead_file(workspace uuid, lead uuid)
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
  'deals',(select coalesce(jsonb_agg(jsonb_build_object('title',d.title,'amount',d.amount,'currency','INR','state',d.state,'expected',d.expected,'created_at',d.created_at,'closed_at',d.closed_at) order by d.created_at,d.id),'[]') from public.deals d where d.tenant_id=workspace and d.lead_id=lead),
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead));
end $function$;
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
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
end $$;

do $$ declare f text; begin
 foreach f in array array['list_projects(uuid,text,integer)','get_project(uuid,uuid)','save_project(uuid,uuid,integer,text,text,text,text,text,text)','add_units(uuid,uuid,text,integer,integer,jsonb,bigint)','save_unit(uuid,uuid,integer,text,jsonb)',
  'remove_item(uuid,uuid,integer)','mark_unit(uuid,uuid,integer,text,uuid,integer)','unit_past(uuid,uuid)','find_units(uuid,text,text,bigint,integer)','lead_units(uuid,uuid)','send_property(uuid,uuid,uuid,uuid,text,text)'] loop
   execute format('revoke all on function public.%s from public,anon',f); execute format('grant execute on function public.%s to authenticated',f);
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
