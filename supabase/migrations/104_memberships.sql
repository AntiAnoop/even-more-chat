-- Memberships of a gym, salon or spa (ADR 014): plans with a price and a length, who has one, until when, and renewals.
-- A membership keeps the name and price it was sold with. Its payment is one of 078, practice only.
-- "passes" in the code, because public.memberships are the people of a workspace.
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','courses','applications','people','services','visits','memberships','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,'memberships',true,3 from public.tenants t where t.closed_at is null and t.category='salon' on conflict do nothing;
create table crm_fake.plans(
 tenant_id uuid not null references public.tenants(id), id uuid not null, name text not null check(length(name) between 1 and 60 and name=btrim(name) and name !~ '[[:cntrl:]]'),
 price bigint not null check(price between 0 and 1000000000000), months integer not null check(months between 1 and 60), about text check(length(about) between 1 and 400),
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create unique index plans_named on crm_fake.plans(tenant_id,lower(name));
create table crm_fake.passes(
 tenant_id uuid not null, id uuid not null, lead_id uuid not null, plan_id uuid, plan text not null, price bigint not null,
 -- ends_on is the last day that still counts. renews: the membership this one follows.
 starts_on date not null, ends_on date not null check(ends_on>=starts_on), renews uuid, cancelled_at timestamptz, told text,
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id),
 foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,plan_id) references crm_fake.plans(tenant_id,id) on delete set null (plan_id),
 foreign key(tenant_id,renews) references crm_fake.passes(tenant_id,id) on delete set null (renews));
create index passes_lead on crm_fake.passes(tenant_id,lead_id); create index passes_plan on crm_fake.passes(tenant_id,plan_id); create index passes_end on crm_fake.passes(ends_on) where cancelled_at is null;
create unique index passes_once on crm_fake.passes(tenant_id,renews) where renews is not null and cancelled_at is null;
create table crm_fake.pass_events(
 tenant_id uuid not null, id uuid not null default gen_random_uuid(), pass_id uuid not null, kind text not null check(kind in ('started','soon','last','ended')),
 at timestamptz not null default clock_timestamp(), primary key(tenant_id,id), foreign key(tenant_id,pass_id) references crm_fake.passes(tenant_id,id) on delete cascade);
create index pass_events_of on crm_fake.pass_events(tenant_id,pass_id);
do $$ declare t text; begin
 foreach t in array array['plans','passes','pass_events'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create trigger section_open before insert on crm_fake.plans for each row execute function crm_fake.refuse_hidden('memberships');
create trigger section_open before insert on crm_fake.passes for each row execute function crm_fake.refuse_hidden('memberships');
alter table crm_fake.automation_events drop constraint automation_events_kind_check, add constraint automation_events_kind_check check(kind in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit','payment','own','application','membership'));
alter table crm_fake.dues add column pass_id uuid, add foreign key(tenant_id,pass_id) references crm_fake.passes(tenant_id,id) on delete set null (pass_id);
create unique index dues_pass on crm_fake.dues(tenant_id,pass_id) where pass_id is not null and kind='collect' and cancelled_at is null;
create index dues_passes on crm_fake.dues(tenant_id,pass_id) where pass_id is not null;
-- An erased lead takes its memberships along. A joined lead passes them on.
create function crm_fake.release_passes() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.passes set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else delete from crm_fake.passes where tenant_id=old.tenant_id and lead_id=old.id; end if;
 return old;
end $$;
create trigger release_passes before delete on public.leads for each row execute function crm_fake.release_passes();

create function crm_fake.renewed(p crm_fake.passes) returns boolean language sql stable set search_path='' as $$
 select exists(select from crm_fake.passes n where n.tenant_id=p.tenant_id and n.renews=p.id and n.cancelled_at is null)
$$;
create function crm_fake.pass_happened(p crm_fake.passes,what text) returns void language plpgsql set search_path='' as $$
declare e uuid:=gen_random_uuid();
begin
 if not exists(select from public.workflows f where f.tenant_id=p.tenant_id and f.enabled) then return; end if;
 insert into crm_fake.pass_events(tenant_id,id,pass_id,kind) values(p.tenant_id,e,p.id,what);
 perform crm_fake.raise_event(p.tenant_id,e,'membership',p.lead_id,what);
end $$;
-- True when the news of this event is no longer true.
create function crm_fake.pass_over(w uuid,event uuid) returns boolean language sql stable set search_path='' as $$
 select coalesce((select p.cancelled_at is not null or not crm_fake.section_on(w,'memberships') or v.kind<>'started' and crm_fake.renewed(p)
   or v.kind='soon' and p.ends_on<=crm_fake.today(w) or v.kind='last' and p.ends_on<>crm_fake.today(w)
  from crm_fake.pass_events v join crm_fake.passes p on p.tenant_id=v.tenant_id and p.id=v.pass_id where v.tenant_id=w and v.id=event),false)
$$;
create function crm_fake.pass_part(v crm_fake.pass_events,part text,lang text) returns text language sql stable set search_path='' as $$
 select case part when 'plan' then p.plan when 'starts' then crm_fake.day_words(p.starts_on,lang) when 'ends' then crm_fake.day_words(p.ends_on,lang) when 'price' then crm_fake.rupees(coalesce(n.price,p.price)) end
 from crm_fake.passes p left join crm_fake.plans n on n.tenant_id=p.tenant_id and n.id=p.plan_id and v.kind<>'started' where p.tenant_id=v.tenant_id and p.id=v.pass_id
$$;
-- Messages about this membership. Before the lead is locked, as everywhere (075).
create function crm_fake.stop_pass(w uuid,pass uuid) returns void language plpgsql set search_path='' as $$
begin
 if not exists(select from crm_fake.pass_events x where x.tenant_id=w and x.pass_id=pass) then return; end if;
 perform 1 from crm_fake.numbers n where n.tenant_id=w order by n.phone for update;
 perform crm_fake.end_event_runs(w,v.id,'membership_changed') from (select x.id from crm_fake.pass_events x where x.tenant_id=w and x.pass_id=pass order by x.at,x.id) v;
end $$;
-- A week before the end, on the last day and the day after, from 9 to 20 o'clock. Each once, and never for a membership written down later than that.
create function crm_fake.pass_reminders(moment timestamptz default clock_timestamp()) returns integer language plpgsql set search_path='' as $$
declare c record; p crm_fake.passes; n integer:=0;
begin
 for c in select x.tenant_id,x.id,x.lead_id,s.stage from crm_fake.passes x join public.tenants t on t.id=x.tenant_id and t.closed_at is null
   cross join lateral (select (moment at time zone t.time_zone)::date as today,extract(hour from moment at time zone t.time_zone) as hour) z
   cross join lateral (select case when x.ends_on=z.today then 'last' when x.ends_on>z.today then 'soon' else 'ended' end as stage,case when x.ends_on=z.today then x.ends_on when x.ends_on>z.today then x.ends_on-7 else x.ends_on+1 end as begins) s
   where x.cancelled_at is null and x.ends_on between (moment at time zone 'UTC')::date-8 and (moment at time zone 'UTC')::date+8 and z.hour between 9 and 19 and z.today between s.begins and s.begins+6
   and (x.created_at at time zone t.time_zone)::date<=s.begins and x.told is distinct from s.stage and not crm_fake.renewed(x) and crm_fake.section_on(x.tenant_id,'memberships') order by x.ends_on,x.id limit 100 loop
   perform 1 from public.leads l where l.tenant_id=c.tenant_id and l.id=c.lead_id for no key update skip locked;
   continue when not found;
   update crm_fake.passes x set told=c.stage where x.tenant_id=c.tenant_id and x.id=c.id and x.lead_id=c.lead_id and x.cancelled_at is null and x.told is distinct from c.stage returning * into p;
   continue when not found;
   perform crm_fake.pass_happened(p,c.stage); n:=n+1;
 end loop;
 return n;
end $$;
create function crm_fake.pass_row(p crm_fake.passes) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',p.id,'version',p.version,'lead',p.lead_id,'lead_name',l.name,'plan_id',p.plan_id,'plan',p.plan,'price',p.price,'starts_on',p.starts_on,'ends_on',p.ends_on,'days_left',p.ends_on-d.today,'renewed',crm_fake.renewed(p),
  'state',case when p.cancelled_at is not null then 'cancelled' when p.starts_on>d.today then 'ahead' when p.ends_on<d.today then 'ended' when p.ends_on<=d.today+7 then 'ending' else 'running' end,
  'due',f.due,'can_ask',p.cancelled_at is null and p.price>=100 and f.due is null and crm_fake.section_on(p.tenant_id,'payments') and exists(select from crm_fake.payment_accounts x where x.tenant_id=p.tenant_id and x.enabled))
 from public.leads l cross join lateral (select crm_fake.today(p.tenant_id) as today) d
 left join lateral (select crm_fake.due_row(z) as due from crm_fake.dues z where z.tenant_id=p.tenant_id and z.pass_id=p.id and z.kind='collect' and z.cancelled_at is null) f on true
 where l.tenant_id=p.tenant_id and l.id=p.lead_id
$$;
create function crm_fake.passes_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('plan',p.plan,'price_paise',p.price,'currency','INR','starts_on',p.starts_on,'ends_on',p.ends_on,'cancelled_at',p.cancelled_at) order by p.starts_on,p.id),'[]') from crm_fake.passes p where p.tenant_id=w and p.lead_id=lead
$$;
create function public.list_plans(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'version',p.version,'name',p.name,'price',p.price,'months',p.months,'about',p.about) order by p.months,lower(p.name),p.id),'[]') from crm_fake.plans p where p.tenant_id=workspace);
end $$;
create function public.save_plan(workspace uuid,plan_id uuid,expected integer,called text,price bigint,months integer,about text) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.plans; clean text:=btrim(called); words text:=nullif(btrim(about),'');
begin
 perform public.require_lead_manager(workspace);
 if plan_id is null or clean is null or clean='' or not crm_fake.plain(clean,60) or price is null or price not between 0 and 1000000000000 or months is null or months not between 1 and 60 or length(words)>400 or words ~ '[\x01-\x09\x0b-\x1f\x7f]' then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7074,hashtext(workspace::text));
 select * into old from crm_fake.plans p where p.tenant_id=workspace and p.id=plan_id for update;
 if expected is null then
  -- The same new plan sent again after a lost answer.
  if old.id is not null then if old.version=0 and old.name=clean and old.price=save_plan.price and old.months=save_plan.months and old.about is not distinct from words then return; end if; raise exception 'refresh_required'; end if;
  if (select count(*) from crm_fake.plans p where p.tenant_id=workspace)>=100 then raise program_limit_exceeded; end if;
  insert into crm_fake.plans(tenant_id,id,name,price,months,about,created_by) values(workspace,plan_id,clean,save_plan.price,save_plan.months,words,auth.uid());
 else
  if old.id is null or old.version<>expected then raise exception 'refresh_required'; end if;
  update crm_fake.plans p set name=clean,price=save_plan.price,months=save_plan.months,about=words,version=p.version+1 where p.tenant_id=workspace and p.id=plan_id;
 end if;
end $$;
-- Memberships already sold keep their name, price and last day.
create function public.remove_plan(workspace uuid,plan_id uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 delete from crm_fake.plans p where p.tenant_id=workspace and p.id=plan_id and p.version=expected;
 if not found then raise exception 'refresh_required'; end if;
end $$;
-- pass_tab: ending (the next 30 days), running, ended (the last 90 days and not renewed).
create function public.list_passes(workspace uuid,pass_tab text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare day date;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if pass_tab is null or pass_tab not in ('ending','running','ended') then raise invalid_parameter_value; end if;
 day:=crm_fake.today(workspace);
 return (with mine as materialized(select p as pass,p.ends_on,p.id,p.starts_on,crm_fake.renewed(p) as again from crm_fake.passes p join public.leads l on l.tenant_id=p.tenant_id and l.id=p.lead_id and public.visible_lead(workspace,l.assigned) where p.tenant_id=workspace and p.cancelled_at is null and p.ends_on>=day-90),
  sorted as (select m.*,x.part from mine m cross join lateral (values('ending',m.ends_on between day and day+30 and not m.again),('running',m.ends_on>=day),('ended',m.ends_on<day and not m.again)) x(part,fits) where x.fits)
  select jsonb_build_object('counts',jsonb_build_object('ending',count(*) filter(where s.part='ending'),'running',count(*) filter(where s.part='running'),'ended',count(*) filter(where s.part='ended')),
   'passes',(select coalesce(jsonb_agg(crm_fake.pass_row(t.pass) order by t.ends_on,t.id),'[]') from (select z.* from sorted z where z.part=pass_tab order by z.ends_on,z.id limit 200) t)) from sorted s);
end $$;
create function public.lead_passes(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.pass_row(p) order by p.ends_on desc,p.id),'[]') from (select x.* from crm_fake.passes x where x.tenant_id=workspace and x.lead_id=lead order by x.ends_on desc,x.id limit 100) p);
end $$;
-- after_pass: the one it renews. Then it starts on the day after that one ends, or on begins when that is later.
create function public.start_pass(workspace uuid,pass uuid,lead uuid,plan_id uuid,after_pass uuid,begins date) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.passes; before crm_fake.passes; n crm_fake.plans; day date; made crm_fake.passes;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if after_pass is not null and exists(select from crm_fake.passes x where x.tenant_id=workspace and x.id=after_pass and x.lead_id=lead) then perform crm_fake.stop_pass(workspace,after_pass); end if;
 perform public.require_lead_editor(workspace,lead);
 if pass is null or begins is null or begins not between crm_fake.today(workspace)-1830 and crm_fake.today(workspace)+366 then raise invalid_parameter_value; end if;
 select * into old from crm_fake.passes x where x.tenant_id=workspace and x.id=pass;
 if old.id is not null then if old.lead_id=lead and old.plan_id is not distinct from start_pass.plan_id and old.renews is not distinct from after_pass and old.created_by=auth.uid() then return; end if; raise exception 'refresh_required'; end if;
 select * into n from crm_fake.plans x where x.tenant_id=workspace and x.id=start_pass.plan_id for share;
 if n.id is null then raise exception 'refresh_required'; end if;
 day:=begins;
 if after_pass is not null then
  select * into before from crm_fake.passes x where x.tenant_id=workspace and x.id=after_pass and x.lead_id=lead for update;
  if before.id is null or before.cancelled_at is not null or crm_fake.renewed(before) then raise exception 'refresh_required'; end if;
  day:=greatest(begins,before.ends_on+1);
 end if;
 if (select count(*) from crm_fake.passes x where x.tenant_id=workspace and x.lead_id=lead)>=100 then raise program_limit_exceeded; end if;
 insert into crm_fake.passes(tenant_id,id,lead_id,plan_id,plan,price,starts_on,ends_on,renews,created_by) values(workspace,pass,lead,n.id,n.name,n.price,day,(day+make_interval(months=>n.months))::date-1,after_pass,auth.uid()) returning * into made;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details',case when after_pass is null then 'Membership started: ' else 'Membership renewed: ' end||n.name);
 -- One from the past is only written down. It starts no message.
 if made.ends_on>=crm_fake.today(workspace) then perform crm_fake.pass_happened(made,'started'); end if;
end $$;
create function public.cancel_pass(workspace uuid,pass uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare p crm_fake.passes; person uuid; d crm_fake.dues;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select x.lead_id into person from crm_fake.passes x where x.tenant_id=workspace and x.id=pass;
 if person is null then raise exception 'refresh_required'; end if;
 perform crm_fake.stop_pass(workspace,pass);
 perform public.require_lead_editor(workspace,person);
 select * into p from crm_fake.passes x where x.tenant_id=workspace and x.id=pass for update;
 if p.id is null or p.lead_id<>person or expected is null or p.version<>expected or p.cancelled_at is not null then raise exception 'refresh_required'; end if;
 update crm_fake.passes x set cancelled_at=clock_timestamp(),version=x.version+1 where x.tenant_id=workspace and x.id=pass;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,person,auth.uid(),'details','Membership cancelled: '||p.plan);
 -- Nothing is asked any more. Recorded money stays, for the team to send back.
 select * into d from crm_fake.dues x where x.tenant_id=workspace and x.pass_id=pass and x.kind='collect' and x.cancelled_at is null for update;
 if d.id is not null and crm_fake.due_paid(workspace,d.id)=0 then
  update crm_fake.dues x set cancelled_at=clock_timestamp(),version=x.version+1 where x.tenant_id=workspace and x.id=d.id;
  perform crm_fake.due_note(d,'Payment cancelled');
 end if;
end $$;
create function public.pass_due(workspace uuid,pass uuid,expected integer,entry uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare p crm_fake.passes; person uuid; there uuid;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select x.lead_id into person from crm_fake.passes x where x.tenant_id=workspace and x.id=pass;
 if person is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(workspace,person);
 select * into p from crm_fake.passes x where x.tenant_id=workspace and x.id=pass for update;
 if p.id is null or p.lead_id<>person then raise exception 'refresh_required'; end if;
 select d.id into there from crm_fake.dues d where d.tenant_id=workspace and d.pass_id=pass and d.kind='collect' and d.cancelled_at is null;
 if there is not null then return there; end if;
 if expected is null or p.version<>expected or entry is null or p.cancelled_at is not null or p.price<100 or not exists(select from crm_fake.payment_accounts a where a.tenant_id=workspace and a.enabled) or exists(select from crm_fake.dues d where d.tenant_id=workspace and d.id=entry) then raise exception 'refresh_required'; end if;
 perform public.add_dues(workspace,person,null,jsonb_build_array(jsonb_build_object('id',entry,'title',p.plan,'amount',p.price,'due_on',greatest(crm_fake.today(workspace),p.starts_on)::text)));
 update crm_fake.dues d set pass_id=pass where d.tenant_id=workspace and d.id=entry;
 return entry;
end $$;
-- Memberships that ended in this period and how many were renewed, and customers who stopped coming. Everybody counts the leads they may see.
create function public.renewal_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare day date;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 day:=crm_fake.today(workspace);
 return (with mine as materialized(select p.*,crm_fake.renewed(p) as again from crm_fake.passes p join public.leads l on l.tenant_id=p.tenant_id and l.id=p.lead_id and public.visible_lead(workspace,l.assigned) where p.tenant_id=workspace and p.cancelled_at is null),
  over as materialized(select m.plan,m.again from mine m where m.ends_on between day-days and day-1),
  plans as (select o.plan as name,count(*) as ended,count(*) filter(where o.again) as renewed from over o group by o.plan order by count(*) desc,o.plan limit 20),
  -- Came once, last more than 60 days ago, nothing planned and no membership running.
  quiet as materialized(select l.id,l.name,max(v.starts) as last from crm_fake.visits v join public.leads l on l.tenant_id=v.tenant_id and l.id=v.lead_id and public.visible_lead(workspace,l.assigned)
   where v.tenant_id=workspace and v.kind='appointment' and v.state='done' group by l.id,l.name having max(v.starts) between clock_timestamp()-interval '365 days' and clock_timestamp()-interval '60 days'
   and not exists(select from crm_fake.visits n where n.tenant_id=workspace and n.lead_id=l.id and n.kind='appointment' and n.state='planned' and n.starts>clock_timestamp()) and not exists(select from mine m where m.lead_id=l.id and m.ends_on>=day))
  select jsonb_build_object('running',(select count(*) from mine m where day between m.starts_on and m.ends_on),'ending',(select count(*) from mine m where m.ends_on between day and day+30 and not m.again),
   'started',(select count(*) from mine m where m.starts_on between day-days+1 and day and m.renews is null),'ended',(select count(*) from over),'renewed',(select count(*) from over o where o.again),
   'plans',(select coalesce(jsonb_agg(jsonb_build_object('name',p.name,'ended',p.ended,'renewed',p.renewed) order by p.ended desc,p.name),'[]') from plans p),
   'quiet',(select count(*) from quiet),'quiet_list',(select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'name',q.name,'last',q.last) order by q.last desc,q.id),'[]') from (select * from quiet x order by x.last desc,x.id limit 20) q)));
end $$;
-- Functions of 087 to 102, each with memberships added.
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('courses',true,1),('applications',true,2),('people',true,3),('services',true,4),('visits',true,5),('memberships',true,6),('payments',true,7),('offers',true,8),('products',true,9),('orders',true,10),('ads',false,11),('assistant',false,12)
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
  'memberships',(select count(*) from crm_fake.passes a where a.tenant_id=workspace and a.cancelled_at is null and a.ends_on>=crm_fake.today(workspace)),
  'membership_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='membership'),
  'people',(select count(*) from crm_fake.people p where p.tenant_id=workspace),
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
end $$;
create or replace function crm_fake.end_event_runs(w uuid,event uuid,why text) returns void language plpgsql set search_path='' as $$
declare r record; item record;
begin
 -- Runs, messages and people first, because giving units back locks the shared limit, which is always last (075).
 perform 1 from crm_fake.runs x where x.tenant_id=w and x.event_id=event order by x.id for update;
 perform 1 from public.leads l where l.tenant_id=w and l.id in (select x.lead_id from crm_fake.runs x where x.tenant_id=w and x.event_id=event) order by l.id for update;
 update crm_fake.automation_events e set done_at=clock_timestamp() where e.tenant_id=w and e.id=event and e.done_at is null;
 for r in select x.id from crm_fake.runs x where x.tenant_id=w and x.event_id=event and x.state in ('ready','waiting','asking') order by x.id for update loop
   perform crm_fake.end_run(w,r.id,'stopped',why);
   insert into crm_fake.run_log(tenant_id,run_id,detail) values(w,r.id,case why when 'bought' then 'The customer already bought' when 'cart_emptied' then 'The cart was emptied' when 'order_cancelled' then 'The order was cancelled' when 'visit_changed' then 'The visit was changed' when 'payment_changed' then 'The payment was made or changed' when 'entry_changed' then 'The entry was moved or changed' when 'application_changed' then 'The application moved on or changed' when 'membership_changed' then 'The membership was renewed or changed' else 'The order was returned' end);
 end loop;
 -- A message locked by the sender is already leaving.
 for item in select o.id,o.run_id from crm_fake.outbound_intents o join crm_fake.runs x on x.tenant_id=o.tenant_id and x.id=o.run_id where o.tenant_id=w and x.event_id=event and o.state='queued' order by o.id for update of o skip locked loop
   if crm_fake.resolve_capacity(w,'outbound',item.id,'released')<>'released' then raise exception 'reservation_mismatch'; end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=w and id=item.id;
   insert into crm_fake.run_log(tenant_id,run_id,detail) values(w,item.run_id,case why when 'bought' then 'Message not sent: the customer already bought' when 'cart_emptied' then 'Message not sent: the cart was emptied'
     when 'order_cancelled' then 'Message not sent: the order was cancelled' when 'visit_changed' then 'Message not sent: the visit was changed' when 'payment_changed' then 'Message not sent: the payment was made or changed' when 'entry_changed' then 'Message not sent: the entry was moved or changed' when 'application_changed' then 'Message not sent: the application moved on or changed' when 'membership_changed' then 'Message not sent: the membership was renewed or changed' else 'Message not sent: the order was returned' end);
 end loop;
end $$;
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'payments',crm_fake.dues_of(workspace,lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
create or replace function crm_fake.next_event()
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare e crm_fake.automation_events; h crm_fake.threads; current_run uuid; f record; new_run uuid; verdict text;
begin
 select * into e from crm_fake.automation_events where done_at is null order by at,id limit 1;
 if not found then return null; end if;
 perform 1 from crm_fake.numbers where tenant_id=e.tenant_id order by phone for update;
 -- Another worker may have taken it while this one waited.
 select * into e from crm_fake.automation_events where tenant_id=e.tenant_id and id=e.id and done_at is null for update skip locked;
 if not found then return 'taken'; end if;
 update crm_fake.automation_events set done_at=clock_timestamp() where tenant_id=e.tenant_id and id=e.id;
 if e.thread_id is not null then
   select * into h from crm_fake.threads where tenant_id=e.tenant_id and id=e.thread_id;
   select id into current_run from crm_fake.runs where tenant_id=e.tenant_id and thread_id=e.thread_id and state in ('ready','waiting','asking') limit 1;
   if e.kind='inbound' and exists(select from crm_fake.runs r join public.workflows w on w.tenant_id=r.tenant_id and w.id=r.workflow_id where r.tenant_id=e.tenant_id and r.id=current_run and not w.enabled) then
     perform crm_fake.end_run(e.tenant_id,current_run,'stopped','turned_off'); current_run:=null;
   end if;
 end if;
 if e.kind='inbound' then
   if current_run is not null then return crm_fake.advance_run(e.tenant_id,current_run,e.body); end if;
   if h.human_at>clock_timestamp()-interval '24 hours' then return 'human'; end if;
 end if;
 for f in select w.id,w.published,w.created_by,nullif(lower(btrim(v.graph->'trigger'->>'keyword')),'') as keyword from public.workflows w
   join public.workflow_versions v on v.tenant_id=w.tenant_id and v.workflow_id=w.id and v.number=w.published
   where w.tenant_id=e.tenant_id and w.enabled and v.graph->'trigger'->>'type'=e.kind and (e.workflow_id is null or w.id=e.workflow_id)
   and (e.kind<>'stage' or v.graph->'trigger'->>'stage'=coalesce(e.body,(select p.id::text from public.pipeline_stages p join public.leads l on l.tenant_id=p.tenant_id and l.stage=p.name where l.tenant_id=e.tenant_id and l.id=e.lead_id)))
   and (e.kind<>'tag' or lower(btrim(v.graph->'trigger'->>'tag'))=e.body)
   and (e.kind<>'form' or nullif(v.graph->'trigger'->>'form','') is null or v.graph->'trigger'->>'form'=e.body)
   and (e.kind not in ('order','visit','payment','application','membership') or nullif(v.graph->'trigger'->>'status','') is null or v.graph->'trigger'->>'status'=e.body)
   and (e.kind<>'visit' or coalesce(nullif(v.graph->'trigger'->>'meeting',''),'visit')=(select a.kind from crm_fake.visit_events n join crm_fake.visits a on a.tenant_id=n.tenant_id and a.id=n.visit_id where n.tenant_id=e.tenant_id and n.id=e.id))
   and (e.kind<>'own' or v.graph->'trigger'->>'section'=split_part(e.body,':',1) and (nullif(v.graph->'trigger'->>'status','') is null or v.graph->'trigger'->>'status'=split_part(e.body,':',2))
     -- News of a private section only goes to automations of people who may see it.
     and exists(select from crm_fake.custom_sections c join public.memberships m on m.tenant_id=c.tenant_id and m.user_id=w.created_by and m.active where c.tenant_id=e.tenant_id and c.id::text=split_part(e.body,':',1) and (not c.private or m.role in ('owner','manager'))))
   and (e.kind<>'inbound' or nullif(btrim(v.graph->'trigger'->>'keyword'),'') is null or strpos(lower(e.body),lower(btrim(v.graph->'trigger'->>'keyword')))>0)
   and (e.lead_id is null or crm_fake.member_sees(e.tenant_id,e.lead_id,w.created_by))
   and (e.lead_id is not null or exists(select from public.memberships m where m.tenant_id=e.tenant_id and m.user_id=w.created_by and m.active and m.role='owner'))
   order by (nullif(btrim(v.graph->'trigger'->>'keyword'),'') is null),w.created_at,w.id loop
   -- A general welcome runs once a day for each conversation.
   continue when e.kind='inbound' and f.keyword is null and exists(select from crm_fake.runs r where r.tenant_id=e.tenant_id
     and r.workflow_id=f.id and r.thread_id=e.thread_id and r.started_at>clock_timestamp()-interval '24 hours');
   new_run:=gen_random_uuid();
   verdict:=crm_fake.reserve(e.tenant_id,'automation',new_run,1);
   if verdict='reserved' then perform crm_fake.resolve_capacity(e.tenant_id,'automation',new_run,'settled'); end if;
   -- A second automation never talks over one already running in the conversation.
   insert into crm_fake.runs(tenant_id,id,workflow_id,number,event_id,lead_id,thread_id,state,reason)
   values(e.tenant_id,new_run,f.id,f.published,e.id,e.lead_id,case when current_run is null then e.thread_id end,
     case when verdict='reserved' then 'ready' else 'stopped' end,case when verdict<>'reserved' then 'limit' end);
   return case when verdict='reserved' then 'started' else 'limit' end;
 end loop;
 -- No automation took the message, so the assistant may.
 if e.kind='inbound' then perform crm_fake.offer_assistant(e.tenant_id,e.id,e.thread_id); end if;
 return 'ignored';
end $function$;
create or replace function crm_fake.valid_graph(w uuid, graph jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit','payment','own','application','membership'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 if t->>'type'='tag' and not coalesce(length(btrim(t->>'tag')) between 1 and 30 and t->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
 if t->>'type'='form' and nullif(t->>'form','') is not null and not exists(select from crm_fake.ad_forms f where f.tenant_id=w and f.id::text=t->>'form') then return false; end if;
 if t->>'type'='order' and nullif(t->>'status','') is not null and t->>'status' not in ('new','confirmed','packed','shipped','delivered','cancelled','returned','return_asked','return_approved','return_picked','return_received','return_refunded','return_exchanged','return_refused') then return false; end if;
 if t->>'type'='visit' and nullif(t->>'status','') is not null and t->>'status' not in ('booked','moved','soon','done','missed','cancelled','back') then return false; end if;
 if t->>'type'='visit' and t->>'status'='back' and t->>'meeting' is distinct from 'appointment' then return false; end if;
 if t->>'type'='payment' and nullif(t->>'status','') is not null and t->>'status' not in ('soon','today','overdue','received','refunded') then return false; end if;
 -- meeting: calls have their own automations. Without it, visits only, as before.
 if t->>'type'='visit' and nullif(t->>'meeting','') is not null and t->>'meeting' not in ('visit','call','appointment') then return false; end if;
 -- Always one moment: a paper reminder and news about a step never share a message.
 if t->>'type'='membership' and not coalesce(t->>'status' in ('started','soon','last','ended'),false) then return false; end if;
 if t->>'type'='application' and not coalesce(t->>'status' in ('papers','applied','documents','offered','enrolled','refused','withdrawn'),false) then return false; end if;
 -- section: one the company built. status: the step an entry reaches, or empty for any.
 if t->>'type'='own' and not exists(select from crm_fake.custom_sections c where c.tenant_id=w and c.id::text=t->>'section' and (nullif(t->>'status','') is null or exists(select from jsonb_array_elements(c.steps) p where p->>'id'=t->>'status'))) then return false; end if;
 if t->>'type'='schedule' then
   if jsonb_typeof(t->'days') is distinct from 'array' or not coalesce(jsonb_typeof(t->'hour')='number' and t->>'hour' ~ '^([0-9]|1[0-9]|2[0-3])$',false) then return false; end if;
   if jsonb_array_length(t->'days') not between 1 and 7 or exists(select from jsonb_array_elements(t->'days') d where jsonb_typeof(d)<>'number' or d#>>'{}' !~ '^[1-7]$')
     or (select count(distinct d) from jsonb_array_elements(t->'days') d)<>jsonb_array_length(t->'days') then return false; end if;
   if t->>'stage' is not null and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
   if t->>'tag' is not null and (length(t->>'tag')>30 or t->>'tag' ~ '[[:cntrl:]]') then return false; end if;
 end if;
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
     -- A field used in the message must be in that section.
     if t->>'type'='own' and exists(select from jsonb_each(s->'mapping') m where m.value->>'from'='order' and m.value->>'part' not in ('entry','step','section') and not exists(select from crm_fake.custom_sections c cross join jsonb_array_elements(c.fields) f where c.tenant_id=w and c.id::text=t->>'section' and f->>'id'=m.value->>'part')) then return false; end if;
   when 'assign' then if not coalesce(jsonb_typeof(s->'free')='boolean' and (s->>'agent'='least' or exists(select from public.memberships m where m.tenant_id=w and m.user_id::text=s->>'agent' and m.active and m.role='agent')),false) then return false; end if;
   when 'booking' then if not coalesce(s->>'lang' in ('en','hi'),false) then return false; end if;
   when 'handoff' then null;
   else return false; end case;
 end loop;
 return true;
end $function$;
create or replace function crm_fake.valid_template_step(w uuid, s jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare t public.templates; rule jsonb;
begin
 select * into t from public.templates p where p.tenant_id=w and p.id::text=s->>'template' and p.state='approved';
 if not found or jsonb_typeof(s->'mapping') is distinct from 'object' or length((s->'mapping')::text)>8000
   or exists(select from unnest(crm_fake.template_variables(t)) n where not s->'mapping'?n) then return false; end if;
 for rule in select value from jsonb_each(s->'mapping') loop
   if jsonb_typeof(rule)<>'object' or not coalesce(case rule->>'from' when 'name' then true
     when 'text' then jsonb_typeof(rule->'text')='string' and length(btrim(rule->>'text')) between 1 and 200
     when 'order' then coalesce(rule->>'part','') in ('number','items','total','state','tracking','courier','pickup','refund','refund_by','link','day','time','place','address','map','with','service','fee','bring','back','payment','amount','left','date','upi','entry','step','section','student','course','batch','papers','plan','starts','ends','price') or coalesce(rule->>'part','') ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       or exists(select from crm_fake.offers o where o.tenant_id=w and o.code is not null and 'coupon:'||o.id=rule->>'part')
     when 'field' then exists(select from public.lead_fields f where f.tenant_id=w and f.id::text=rule->>'field') end,false) then return false; end if;
 end loop;
 return true;
end $function$;
create or replace function crm_fake.require_order_start(graph jsonb) returns void language plpgsql immutable set search_path='' as $$
begin
 if exists(select from jsonb_array_elements(graph->'steps') s cross join jsonb_each(case when s->>'type'='template' then s->'mapping' else '{}' end) m where m.value->>'from'='order'
   and not case graph->'trigger'->>'type' when 'order' then m.value->>'part' in ('number','items','total','state','tracking','courier','pickup','refund','refund_by') when 'cart' then m.value->>'part' in ('items','total','link') or m.value->>'part' ~ '^coupon:' when 'visit' then m.value->>'part' in ('day','time','place','address','map','with','service','fee','bring','back') when 'payment' then m.value->>'part' in ('payment','amount','left','date','upi') when 'application' then m.value->>'part' in ('student','course','batch','papers') when 'membership' then m.value->>'part' in ('plan','starts','ends','price') when 'own' then m.value->>'part' in ('entry','step','section') or m.value->>'part' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' else false end) then raise invalid_parameter_value; end if;
end $$;
create or replace function crm_fake.queue_template(w uuid, x crm_fake.runs, s jsonb, lead leads)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare t public.templates; chat uuid; why text; msg text; e uuid:=public.stable_id(x.id::text||':'||x.step||':'||x.misses);
begin
 -- The run may be older than the conversation, so look for one now.
 select h.id into chat from crm_fake.threads h join crm_fake.numbers n on n.tenant_id=h.tenant_id and n.phone=h.phone and n.enabled
 where h.tenant_id=w and h.lead_id=lead.id order by coalesce(h.id=x.thread_id,false) desc,h.last_inbound desc,h.id limit 1;
 why:=crm_fake.template_block(w,x.id,lead.id,(s->>'template')::uuid,chat,lead.phone,x.started_at);
 if why is null and chat is distinct from x.thread_id and exists(select from crm_fake.runs r where r.tenant_id=w and r.thread_id=chat and r.id<>x.id
   and r.state in ('ready','waiting','asking')) then why:='chat_busy'; end if;
 if why is null then select case c.state when 'ordered' then 'bought' when 'emptied' then 'cart_emptied' end into why from crm_fake.carts c where c.tenant_id=w and c.id=x.event_id; end if;
 -- Cancelled or returned since: earlier news about this order is no longer true.
 if why is null then select 'order_'||o.state into why from public.order_events v join public.orders o on o.tenant_id=v.tenant_id and o.id=v.order_id where v.tenant_id=w and v.id=x.event_id and o.state in ('cancelled','returned') and v.detail<>o.state and v.return_id is null; end if;
 if why is null then select 'return_changed' into why from public.order_events v join crm_fake.returns r on r.tenant_id=v.tenant_id and r.id=v.return_id where v.tenant_id=w and v.id=x.event_id and v.detail<>crm_fake.return_news(r); end if;
 -- A visit that was moved, cancelled or has started: the day and time in this message are no longer news.
 if why is null then select 'visit_changed' into why from crm_fake.visit_events v join crm_fake.visits a on a.tenant_id=v.tenant_id and a.id=v.visit_id where v.tenant_id=w and v.id=x.event_id
   and (v.kind in ('booked','moved','soon') and (a.state<>'planned' or a.starts<>v.starts or a.starts<=clock_timestamp()) or v.kind in ('done','missed','cancelled') and a.state<>v.kind or v.kind='back' and (not crm_fake.wanted_back(a) or not crm_fake.section_on(w,'visits'))); end if;
 if why is null and crm_fake.payment_over(w,x.event_id) then why:='payment_changed'; end if;
 if why is null and crm_fake.record_over(w,x.event_id) then why:='entry_changed'; end if;
 if why is null and crm_fake.application_over(w,x.event_id) then why:='application_changed'; end if;
 if why is null and crm_fake.pass_over(w,x.event_id) then why:='membership_changed'; end if;
 if why is not null then return why; end if;
 select * into t from public.templates where tenant_id=w and id=(s->>'template')::uuid;
 msg:=crm_fake.template_message(t,crm_fake.fill_order(w,x.event_id,s->'mapping',t.language),lead);
 if msg is null then return case when exists(select from jsonb_each(s->'mapping') m where m.value->>'from'='order' and m.value->>'part' ~ '^coupon:' and crm_fake.order_part(w,x.event_id,m.value->>'part',t.language) is null) then 'coupon_over' else 'missing_data' end; elsif length(msg)>1024 then return 'too_long'; end if;
 perform pg_advisory_xact_lock(7021,hashtext('outbound'));
 -- Two leads can share a number, and merging leads joins their runs. One person gets this template once a day.
 -- Order updates are different news each time, and one change of an order starts an automation once.
 if not exists(select from public.order_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.visit_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.payment_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.record_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.application_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.pass_events v where v.tenant_id=w and v.id=x.event_id) and exists(select from crm_fake.outbound_intents o join crm_fake.runs r on r.tenant_id=o.tenant_id and r.id=o.run_id
   where o.tenant_id=w and o.phone=lead.phone and o.template_id=t.id and o.state<>'cancelled' and r.id<>x.id and r.workflow_id=x.workflow_id
   and o.created_at>clock_timestamp()-interval '24 hours') then return 'same_phone'; end if;
 -- As campaigns, leave a fifth of the daily limit so people can still reply.
 if crm_fake.campaign_units(w)<1 or crm_fake.reserve(w,'outbound',e,1)<>'reserved' then return 'limit'; end if;
 insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body,run_id,template_id,lead_id,phone) values(w,e,chat,msg,x.id,t.id,lead.id,lead.phone);
 -- The run now belongs to that conversation, so a person's reply there stops it.
 update crm_fake.runs set thread_id=coalesce(chat,thread_id) where tenant_id=w and id=x.id;
 return 'queued';
end $function$;
create or replace function crm_fake.order_part(w uuid,event uuid,part text,lang text) returns text language sql stable set search_path='' as $$
 select coalesce((select case part when 'number' then o.number::text when 'items' then coalesce(crm_fake.return_text(w,e.return_id),crm_fake.line_text(w,o.id)) when 'total' then crm_fake.rupees(o.total) when 'state' then crm_fake.state_words(e.detail,lang) when 'tracking' then o.tracking when 'courier' then nullif(o.courier,'')
   when 'pickup' then crm_fake.day_words(r.pickup_on,lang) when 'refund' then case when r.refund>0 then crm_fake.rupees(r.refund) end when 'refund_by' then crm_fake.day_words(r.refund_by,lang) end
   from public.order_events e join public.orders o on o.tenant_id=e.tenant_id and o.id=e.order_id left join crm_fake.returns r on r.tenant_id=e.tenant_id and r.id=e.return_id where e.tenant_id=w and e.id=event),
  (select case part when 'items' then crm_fake.cart_text(c.items) when 'total' then crm_fake.rupees(c.total) when 'link' then c.link else crm_fake.coupon_line(c,part,lang) end from crm_fake.carts c where c.tenant_id=w and c.id=event),
  (select crm_fake.visit_part(v,part,lang) from crm_fake.visit_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.payment_part(v,part,lang) from crm_fake.payment_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.record_part(v,part,lang) from crm_fake.record_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.application_part(v,part) from crm_fake.application_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.pass_part(v,part,lang) from crm_fake.pass_events v where v.tenant_id=w and v.id=event))
$$;
do $$ declare f text; begin
 foreach f in array array['list_plans(uuid)','save_plan(uuid,uuid,integer,text,bigint,integer,text)','remove_plan(uuid,uuid,integer)','list_passes(uuid,text)','lead_passes(uuid,uuid)','start_pass(uuid,uuid,uuid,uuid,uuid,date)','cancel_pass(uuid,uuid,integer)','pass_due(uuid,uuid,integer,uuid)','renewal_report(uuid,integer)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
