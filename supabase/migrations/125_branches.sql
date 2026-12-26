-- Branches: each with its own staff and numbers. A lead belongs to one branch, chosen by a person or by the area words. And what each role sees first on Home.
create table crm_fake.branches(
 tenant_id uuid not null references public.tenants(id), id uuid not null, name text not null check(length(name) between 1 and 40 and name=btrim(name) and name !~ '[[:cntrl:]]'), address text not null default '' check(length(address)<=200),
 -- Words and PIN codes of the places it serves.
 areas text[] not null default '{}' check(cardinality(areas)<=60), version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
create unique index branches_named on crm_fake.branches(tenant_id,lower(name));
-- One branch for each person.
create table crm_fake.branch_staff(tenant_id uuid not null, user_id uuid not null, branch_id uuid not null, primary key(tenant_id,user_id), foreign key(tenant_id,user_id) references public.memberships(tenant_id,user_id) on delete cascade, foreign key(tenant_id,branch_id) references crm_fake.branches(tenant_id,id) on delete cascade);
create index branch_staff_branch on crm_fake.branch_staff(tenant_id,branch_id);
create table crm_fake.branch_leads(tenant_id uuid not null, lead_id uuid not null, branch_id uuid not null, set_by uuid, set_at timestamptz not null default clock_timestamp(), primary key(tenant_id,lead_id), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,branch_id) references crm_fake.branches(tenant_id,id) on delete cascade);
create index branch_leads_branch on crm_fake.branch_leads(tenant_id,branch_id);
do $$ declare t text; begin
 foreach t in array array['branches','branch_staff','branch_leads'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create function crm_fake.release_branch() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.branch_leads b set lead_id=keep where b.tenant_id=old.tenant_id and b.lead_id=old.id and not exists(select from crm_fake.branch_leads k where k.tenant_id=b.tenant_id and k.lead_id=keep); end if;
 delete from crm_fake.branch_leads b where b.tenant_id=old.tenant_id and b.lead_id=old.id; return old;
end $$;
create trigger release_branch before delete on public.leads for each row execute function crm_fake.release_branch();
-- The branch whose longest area word is in the text, whole words only.
create function crm_fake.branch_for(w uuid,words text) returns uuid language sql stable set search_path='' as $$
 select b.id from crm_fake.branches b cross join unnest(b.areas) a where b.tenant_id=w and strpos(words,crm_fake.loose_words(a))>0 order by length(a) desc,lower(b.name) limit 1 $$;
-- Never changes a branch that is already set.
create function crm_fake.place_lead(w uuid,lead uuid,words text) returns void language plpgsql security definer set search_path='' as $$
declare found_one uuid;
begin
 if exists(select from crm_fake.branch_leads b where b.tenant_id=w and b.lead_id=lead) then return; end if;
 found_one:=crm_fake.branch_for(w,words); if found_one is null then return; end if;
 perform 1 from crm_fake.branches b where b.tenant_id=w and b.id=found_one for key share; if not found then return; end if;
 insert into crm_fake.branch_leads(tenant_id,lead_id,branch_id) values(w,lead,found_one) on conflict do nothing;
end $$;
create function crm_fake.place_by_details() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from crm_fake.branches b where b.tenant_id=new.tenant_id) then perform crm_fake.place_lead(new.tenant_id,new.id,(select string_agg(crm_fake.loose_words(d.value),'') from jsonb_each_text(new.details) d)); end if; return null;
end $$;
create function crm_fake.place_by_address() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.address<>'' and exists(select from crm_fake.branches b where b.tenant_id=new.tenant_id) then perform crm_fake.place_lead(new.tenant_id,new.lead_id,crm_fake.loose_words(new.address)); end if; return null;
end $$;
create trigger place_added after insert on public.leads for each row when(new.details<>'{}') execute function crm_fake.place_by_details();
create trigger place_changed after update of details on public.leads for each row when(new.details is distinct from old.details and new.details<>'{}') execute function crm_fake.place_by_details();
create trigger place_order after insert or update of address on public.orders for each row execute function crm_fake.place_by_address();

-- Everybody sees the names. Only the owner sees who works where.
create function public.list_branches(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare boss boolean;
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 select m.role='owner' into boss from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active; if not found then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'version',b.version,'name',b.name,'address',b.address,'areas',b.areas,'staff',case when boss then (select coalesce(jsonb_agg(s.user_id),'[]') from crm_fake.branch_staff s join public.memberships m on m.tenant_id=workspace and m.user_id=s.user_id and m.active where s.tenant_id=workspace and s.branch_id=b.id) else '[]' end) order by lower(b.name)),'[]') from crm_fake.branches b where b.tenant_id=workspace);
end $$;
create function public.save_branch(workspace uuid,branch uuid,expected integer,branch_name text,branch_address text,branch_areas text[],branch_people uuid[]) returns void language plpgsql security definer set search_path='' as $$
declare n text:=btrim(branch_name); clean text[];
begin
 perform public.require_workspace_owner(workspace);
 if branch is null or n is null or length(n) not between 1 and 40 or n ~ '[[:cntrl:]]' or branch_address is null or length(btrim(branch_address))>200 or branch_areas is null or branch_people is null or cardinality(branch_people)>200 then raise invalid_parameter_value; end if;
 select coalesce(array_agg(distinct btrim(a)),'{}') into clean from unnest(branch_areas) a where btrim(crm_fake.loose_words(a))<>'';
 if cardinality(clean)>60 or exists(select from unnest(clean) a where length(a) not between 2 and 40) then raise invalid_parameter_value; end if;
 if exists(select from unnest(branch_people) p where not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=p and m.active and m.role<>'owner')) then raise insufficient_privilege; end if;
 if expected is null then
  if (select count(*) from crm_fake.branches b where b.tenant_id=workspace)>=50 then raise exception 'too_many' using errcode='54000'; end if;
  if exists(select from crm_fake.branches b where b.tenant_id=workspace and b.id=branch) then raise exception 'refresh_required'; end if;
  insert into crm_fake.branches(tenant_id,id,name,address,areas,created_by) values(workspace,branch,n,btrim(branch_address),clean,auth.uid());
 else
  update crm_fake.branches b set name=n,address=btrim(branch_address),areas=clean,version=b.version+1 where b.tenant_id=workspace and b.id=branch and b.version=expected; if not found then raise exception 'refresh_required'; end if;
 end if;
 delete from crm_fake.branch_staff s where s.tenant_id=workspace and s.branch_id=branch and s.user_id<>all(branch_people);
 insert into crm_fake.branch_staff(tenant_id,user_id,branch_id) select distinct workspace,p,branch from unnest(branch_people) p on conflict(tenant_id,user_id) do update set branch_id=excluded.branch_id;
end $$;
create function public.remove_branch(workspace uuid,branch uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 delete from crm_fake.branches b where b.tenant_id=workspace and b.id=branch and b.version=expected; if not found then raise exception 'refresh_required'; end if;
end $$;
create function public.lead_branch(workspace uuid,lead uuid) returns uuid language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select b.branch_id from crm_fake.branch_leads b where b.tenant_id=workspace and b.lead_id=lead);
end $$;
create function public.set_lead_branch(workspace uuid,lead uuid,branch uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_editor(workspace,lead);
 if branch is null then delete from crm_fake.branch_leads b where b.tenant_id=workspace and b.lead_id=lead; return; end if;
 perform 1 from crm_fake.branches b where b.tenant_id=workspace and b.id=branch for key share; if not found then raise exception 'refresh_required'; end if;
 insert into crm_fake.branch_leads(tenant_id,lead_id,branch_id,set_by) values(workspace,lead,branch,auth.uid()) on conflict(tenant_id,lead_id) do update set branch_id=excluded.branch_id,set_by=excluded.set_by,set_at=clock_timestamp();
end $$;
-- A lead of a branch that nobody ever had goes to the agent of that branch with the fewest open leads. Runs before the rules in give_leads and takes the same lock.
create function crm_fake.give_by_branch() returns integer language plpgsql set search_path='' as $$
declare g record; c record; chosen uuid; n integer:=0;
begin
 for g in select t.id,(select m.user_id from public.memberships m where m.tenant_id=t.id and m.active and m.role='owner' order by m.user_id limit 1) as boss from public.tenants t where t.closed_at is null and exists(select from crm_fake.branch_staff s where s.tenant_id=t.id) order by t.id loop
  continue when g.boss is null or not pg_try_advisory_xact_lock(7044,hashtext(g.id::text));
  for c in select l.id,b.id as branch,b.name from crm_fake.branch_leads x join crm_fake.branches b on b.tenant_id=x.tenant_id and b.id=x.branch_id join public.leads l on l.tenant_id=x.tenant_id and l.id=x.lead_id and l.assigned is null join public.pipeline_stages p on p.tenant_id=l.tenant_id and p.name=l.stage and p.outcome='open'
    where x.tenant_id=g.id and exists(select from crm_fake.branch_staff s join public.memberships m on m.tenant_id=s.tenant_id and m.user_id=s.user_id and m.active and m.role='agent' where s.tenant_id=g.id and s.branch_id=b.id)
     and not exists(select from public.access_history h where h.tenant_id=l.tenant_id and h.subject=l.id and h.event in ('lead assigned','lead unassigned')) order by l.created_at,l.id limit 100 loop
   perform 1 from public.leads l where l.tenant_id=g.id and l.id=c.id and l.assigned is null for update skip locked; continue when not found;
   chosen:=crm_fake.least_busy(g.id,c.id,(select jsonb_agg(s.user_id::text) from crm_fake.branch_staff s where s.tenant_id=g.id and s.branch_id=c.branch)); continue when chosen is null;
   perform set_config('crm.automation_owner',g.boss::text,true);
   update public.leads l set assigned=chosen where l.tenant_id=g.id and l.id=c.id;
   perform set_config('crm.automation_owner','',true);
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(g.id,c.id,g.boss,'details','Given by branch: '||c.name); n:=n+1;
  end loop;
 end loop;
 return n;
end $$;
create function public.branch_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date; since timestamptz;
begin
 if not crm_fake.leads_team(workspace) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 today:=crm_fake.today(workspace); select (today-(days-1))::timestamp at time zone t.time_zone into since from public.tenants t where t.id=workspace;
 if not exists(select from crm_fake.branches b where b.tenant_id=workspace) then return '[]'; end if;
 return (with mine as materialized(select l.id,l.created_at,x.branch_id,p.outcome from public.leads l left join crm_fake.branch_leads x on x.tenant_id=workspace and x.lead_id=l.id left join public.pipeline_stages p on p.tenant_id=workspace and p.name=l.stage where l.tenant_id=workspace and public.visible_lead(workspace,l.assigned)),
  added as (select m.branch_id,count(*) as n,count(*) filter(where m.outcome='won') as won from mine m where m.created_at>=since group by 1),
  sold as (select m.branch_id,count(*) as n,sum(o.total) as total from public.orders o join mine m on m.id=o.lead_id where o.tenant_id=workspace and o.created_at>=since and o.state not in ('cancelled','returned') group by 1),
  kept as (select m.branch_id,sum(e.amount) as total from crm_fake.payment_entries e join crm_fake.dues d on d.tenant_id=workspace and d.id=e.due_id and d.kind='collect' join mine m on m.id=d.lead_id where e.tenant_id=workspace and e.amount>0 and e.received_on between today-(days-1) and today and not exists(select from crm_fake.payment_entries u where u.tenant_id=workspace and u.undoes=e.id) group by 1)
  select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'leads',coalesce(a.n,0),'won',coalesce(a.won,0),'orders',coalesce(s.n,0),'sold',coalesce(s.total,0),'received',coalesce(k.total,0)) order by b.id is null,lower(b.name))
   from (select b.id,b.name from crm_fake.branches b where b.tenant_id=workspace union all select null,null) b left join added a on a.branch_id is not distinct from b.id left join sold s on s.branch_id is not distinct from b.id left join kept k on k.branch_id is not distinct from b.id);
end $$;
-- What is on today, for the leads this person may open, and the money for owners and managers.
create function public.home_day(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date; since timestamptz; upto timestamptz; boss boolean:=crm_fake.leads_team(workspace); works boolean:=crm_fake.shop_member(workspace);
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 today:=crm_fake.today(workspace); select today::timestamp at time zone t.time_zone,(today+1)::timestamp at time zone t.time_zone into since,upto from public.tenants t where t.id=workspace;
 return (with mine as materialized(select l.id from public.leads l where l.tenant_id=workspace and works and public.visible_lead(workspace,l.assigned)),
  work as (select 1 as place,'visits' as key,(select count(*) from crm_fake.visits v join mine m on m.id=v.lead_id where v.tenant_id=workspace and v.state='planned' and v.starts>=since and v.starts<upto) as n
   union all select 2,'jobs',(select count(*) from crm_fake.site_jobs j join mine m on m.id=j.lead_id where j.tenant_id=workspace and j.state in ('planned','on_way','working') and j.day=today)
   union all select 3,'drives',(select count(*) from crm_fake.drives d join mine m on m.id=d.lead_id where d.tenant_id=workspace and d.state='planned' and d.day=today)
   union all select 4,'tables',(select count(*) from crm_fake.table_bookings b join mine m on m.id=b.lead_id where b.tenant_id=workspace and b.state in ('planned','seated') and b.day=today)
   union all select 5,'rooms',(select count(*) from crm_fake.stays s join mine m on m.id=s.lead_id where s.tenant_id=workspace and s.state in ('hold','booked') and s.arrives=today)
   union all select 6,'bookings',(select count(*) from crm_fake.bookings b join mine m on m.id=b.lead_id where b.tenant_id=workspace and b.state in ('booked','running') and today between b.first_day and b.last_day)
   union all select 7,'orders',(select count(*) from public.orders o join mine m on m.id=o.lead_id where o.tenant_id=workspace and o.state in ('new','confirmed','packed'))),
  open as (select d.amount-crm_fake.due_paid(workspace,d.id) as n from crm_fake.dues d join mine m on m.id=d.lead_id where boss and d.tenant_id=workspace and d.kind='collect' and d.cancelled_at is null and d.due_on<today),
  kept as (select e.amount,e.received_on from crm_fake.payment_entries e join crm_fake.dues d on d.tenant_id=workspace and d.id=e.due_id and d.kind='collect' join mine m on m.id=d.lead_id where boss and e.tenant_id=workspace and e.amount>0 and e.received_on between date_trunc('month',today::timestamp)::date and today and not exists(select from crm_fake.payment_entries u where u.tenant_id=workspace and u.undoes=e.id))
  select jsonb_build_object('work',case when works then (select coalesce(jsonb_agg(jsonb_build_object('key',w.key,'n',w.n) order by w.place),'[]') from work w where crm_fake.section_on(workspace,w.key)) else '[]' end,
   'money',case when boss and crm_fake.section_on(workspace,'payments') then jsonb_build_object('today',(select coalesce(sum(k.amount) filter(where k.received_on=today),0) from kept k),'month',(select coalesce(sum(k.amount),0) from kept k),'late',(select coalesce(sum(o.n),0) from open o where o.n>0)) end));
end $$;
do $$ declare f text; begin
 foreach f in array array['list_branches(uuid)','save_branch(uuid,uuid,integer,text,text,text[],uuid[])','remove_branch(uuid,uuid,integer)','lead_branch(uuid,uuid)','set_lead_branch(uuid,uuid,uuid)','branch_report(uuid,integer)','home_day(uuid)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
-- From 123, with the branch.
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'stock_asks',crm_fake.asks_of(workspace,lead),'branch',(select b.name from crm_fake.branch_leads x join crm_fake.branches b on b.tenant_id=x.tenant_id and b.id=x.branch_id where x.tenant_id=workspace and x.lead_id=lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'jobs',crm_fake.jobs_of(workspace,lead),'stays',crm_fake.stays_of(workspace,lead),'bookings',crm_fake.bookings_of(workspace,lead),'drives',crm_fake.drives_of(workspace,lead),'tables',crm_fake.tables_of(workspace,lead),'filings',crm_fake.filings_of(workspace,lead),'company',(select jsonb_build_object('name',d.name,'area',d.area,'part',p.part) from crm_fake.dealer_people p join crm_fake.dealers d on d.tenant_id=p.tenant_id and d.id=p.dealer_id where p.tenant_id=workspace and p.lead_id=lead),'sent_goods',(select coalesce(jsonb_agg(jsonb_build_object('order',o.number,'goods',crm_fake.part_text(p),'carrier',p.carrier,'reference',p.reference,'left_on',p.left_on,'undone',p.undone) order by o.number,p.n),'[]') from crm_fake.order_parts p join public.orders o on o.tenant_id=p.tenant_id and o.id=p.order_id where p.tenant_id=workspace and o.lead_id=lead),'payments',crm_fake.dues_of(workspace,lead),'rewards',crm_fake.rewards_of(workspace,lead),'gift_cards',crm_fake.gifts_of(workspace,lead),'classes',(select coalesce(jsonb_agg(jsonb_build_object('class',c.name,'day',s.day,'came',s.came) order by s.day,c.name),'[]') from crm_fake.class_seats s join crm_fake.classes c on c.tenant_id=s.tenant_id and c.id=s.class_id where s.tenant_id=workspace and s.lead_id=lead),'waiting_for',(select jsonb_build_object('service',i.name,'with',p.name,'first_day',x.first_day,'last_day',x.last_day,'note',x.note) from crm_fake.visit_waits x left join crm_fake.items i on i.tenant_id=workspace and i.id=x.service_id left join crm_fake.people p on p.tenant_id=workspace and p.id=x.person_id where x.tenant_id=workspace and x.lead_id=lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
