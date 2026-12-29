-- Jobs at the customer's place (ADR 014): who goes, where, on which day, in which arrival time, and how far it is.
-- A first look before a price (check) is the same record as the work itself.
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','courses','applications','people','services','visits','memberships','quotes','jobs','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,'jobs',true,1 from public.tenants t where t.closed_at is null and t.category='services' on conflict do nothing;
create table crm_fake.site_jobs(
 tenant_id uuid not null references public.tenants(id), id uuid not null, number bigint not null, lead_id uuid not null, quote_id uuid, kind text not null check(kind in ('check','work')),
 title text not null check(length(title) between 1 and 60 and title=btrim(title) and title !~ '[[:cntrl:]]'), area text check(length(area) between 1 and 60), address text check(length(address) between 1 and 200),
 worker uuid, day date not null check(day between date '2020-01-01' and date '2100-01-01'), from_time time, till_time time, note text check(length(note) between 1 and 300),
 state text not null default 'planned' check(state in ('planned','on_way','working','done','cancelled')), done_at timestamptz, version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), unique(tenant_id,number), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,quote_id) references crm_fake.quotes(tenant_id,id) on delete set null (quote_id),
 check((from_time is null)=(till_time is null) and coalesce(till_time>from_time,true)), check((state='done')=(done_at is not null)));
create index site_jobs_day on crm_fake.site_jobs(tenant_id,day,id); create index site_jobs_lead on crm_fake.site_jobs(tenant_id,lead_id); create index site_jobs_quote on crm_fake.site_jobs(tenant_id,quote_id) where quote_id is not null;
create index site_jobs_worker on crm_fake.site_jobs(tenant_id,worker,day) where state in ('planned','on_way','working');
alter table crm_fake.site_jobs enable row level security; revoke all on crm_fake.site_jobs from public,anon,authenticated;
create trigger open_only before insert or update on crm_fake.site_jobs for each row execute function public.refuse_closed();
create trigger section_open before insert on crm_fake.site_jobs for each row execute function crm_fake.refuse_hidden('jobs');
create function crm_fake.release_jobs() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.site_jobs set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else delete from crm_fake.site_jobs where tenant_id=old.tenant_id and lead_id=old.id; end if;
 return old;
end $$;
create trigger release_jobs before delete on public.leads for each row execute function crm_fake.release_jobs();
create function crm_fake.job_row(j crm_fake.site_jobs) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',j.id,'version',j.version,'number',j.number,'lead',j.lead_id,'lead_name',l.name,'phone',l.phone,'kind',j.kind,'title',j.title,'area',j.area,'address',j.address,'worker',j.worker,'mine',coalesce(j.worker=auth.uid(),false),
  'worker_name',case when j.worker is null then null when j.worker=auth.uid() or me.role in ('owner','manager') then coalesce(u.email::text,'Former teammate') else coalesce(m.role,'Former teammate') end,'worker_ok',j.worker is null or crm_fake.may_host(j.tenant_id,j.lead_id,j.worker),
  'day',j.day,'from_time',to_char(j.from_time,'HH24:MI'),'till_time',to_char(j.till_time,'HH24:MI'),'note',j.note,'state',j.state,'quote',j.quote_id,'quote_number',q.number,'today',crm_fake.today(j.tenant_id),
  'late',j.state in ('planned','on_way','working') and j.day<crm_fake.today(j.tenant_id),
  'clash',j.worker is not null and j.state in ('planned','on_way','working') and exists(select from crm_fake.site_jobs o where o.tenant_id=j.tenant_id and o.worker=j.worker and o.day=j.day and o.id<>j.id and o.state in ('planned','on_way','working') and o.from_time<j.till_time and o.till_time>j.from_time))
 from public.leads l left join public.memberships me on me.tenant_id=j.tenant_id and me.user_id=auth.uid() left join public.memberships m on m.tenant_id=j.tenant_id and m.user_id=j.worker and m.active left join auth.users u on u.id=m.user_id left join crm_fake.quotes q on q.tenant_id=j.tenant_id and q.id=j.quote_id
 where l.tenant_id=j.tenant_id and l.id=j.lead_id
$$;
create function crm_fake.jobs_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('number',j.number,'kind',j.kind,'title',j.title,'area',j.area,'address',j.address,'day',j.day,'from',to_char(j.from_time,'HH24:MI'),'till',to_char(j.till_time,'HH24:MI'),'note',j.note,'state',j.state,'done_at',j.done_at) order by j.number),'[]') from crm_fake.site_jobs j where j.tenant_id=w and j.lead_id=lead
$$;
create function public.list_jobs(workspace uuid,job_tab text,only_mine boolean,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date:=crm_fake.today(workspace);
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if job_tab is null or job_tab not in ('today','late','later','done') or only_mine is null or skip is null or skip not between 0 and 100000 then raise invalid_parameter_value; end if;
 return (with mine as materialized(select j as job,j.id,j.day,j.from_time,j.done_at,case when j.state='done' then 'done' when j.day<today then 'late' when j.day=today then 'today' else 'later' end as part from crm_fake.site_jobs j join public.leads l on l.tenant_id=j.tenant_id and l.id=j.lead_id and public.visible_lead(workspace,l.assigned) where j.tenant_id=workspace and j.state<>'cancelled' and (not only_mine or j.worker=auth.uid()))
  select jsonb_build_object('counts',jsonb_build_object('today',count(*) filter(where m.part='today'),'late',count(*) filter(where m.part='late'),'later',count(*) filter(where m.part='later'),'done',count(*) filter(where m.part='done')),
   'jobs',(select coalesce(jsonb_agg(crm_fake.job_row(t.job) order by t.done_at desc nulls last,t.day,t.from_time nulls last,t.id),'[]') from (select z.* from mine z where z.part=job_tab order by z.done_at desc nulls last,z.day,z.from_time nulls last,z.id offset skip limit 21) t)) from mine m);
end $$;
create function public.lead_jobs(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.job_row(j) order by j.day desc,j.id),'[]') from (select x.* from crm_fake.site_jobs x where x.tenant_id=workspace and x.lead_id=lead order by x.day desc,x.id limit 100) j);
end $$;
create function public.save_job(workspace uuid,job uuid,expected integer,lead uuid,job_kind text,title text,job_area text,job_address text,worker uuid,job_day date,from_time time,till_time time,for_quote uuid,note text) returns void language plpgsql security definer set search_path='' as $$
declare j crm_fake.site_jobs; clean text:=btrim(title); place text:=nullif(btrim(job_area),''); street text:=nullif(btrim(job_address),''); words text:=nullif(btrim(note,E' \t\r\n'),''); next_number bigint;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 perform public.require_lead_editor(workspace,lead);
 if job is null or job_kind is null or job_kind not in ('check','work') or clean is null or clean='' or not crm_fake.plain(clean,60) or not crm_fake.plain(place,60) or not crm_fake.plain(street,200) or length(words)>300 or words ~ '[\u0001-\u0009\u000B-\u001F\u007F]'
  or job_day is null or job_day not between date '2020-01-01' and date '2100-01-01' or (save_job.from_time is null)<>(save_job.till_time is null) or save_job.till_time<=save_job.from_time then raise invalid_parameter_value; end if;
 select * into j from crm_fake.site_jobs x where x.tenant_id=workspace and x.id=job for update;
 if expected is null and j.id is not null then
  -- The same new job sent again after a lost answer.
  if j.version=0 and j.lead_id=lead and j.created_by=auth.uid() and j.kind=job_kind and j.title=clean and j.area is not distinct from place and j.address is not distinct from street and j.worker is not distinct from save_job.worker and j.day=job_day and j.from_time is not distinct from save_job.from_time and j.till_time is not distinct from save_job.till_time and j.quote_id is not distinct from for_quote and j.note is not distinct from words then return; end if;
  raise exception 'refresh_required';
 end if;
 if expected is not null and (j.id is null or j.version<>expected or j.lead_id<>lead or j.state in ('done','cancelled') or not crm_fake.section_on(workspace,'jobs')) then raise exception 'refresh_required'; end if;
 -- Somebody who lost this lead stays on the job only until it is changed.
 if save_job.worker is not null and not crm_fake.may_host(workspace,lead,save_job.worker) then raise exception 'refresh_required'; end if;
 if for_quote is not null and for_quote is distinct from j.quote_id and not exists(select from crm_fake.quotes q where q.tenant_id=workspace and q.id=for_quote and q.lead_id=lead and q.state='accepted') then raise exception 'refresh_required'; end if;
 if expected is null then
  if (select count(*) from crm_fake.site_jobs x where x.tenant_id=workspace and x.lead_id=lead)>=200 then raise exception 'too_many' using errcode='54000'; end if;
  perform pg_advisory_xact_lock(7107,hashtext(workspace::text));
  select coalesce(max(x.number),0)+1 into next_number from crm_fake.site_jobs x where x.tenant_id=workspace;
  insert into crm_fake.site_jobs(tenant_id,id,number,lead_id,quote_id,kind,title,area,address,worker,day,from_time,till_time,note,created_by) values(workspace,job,next_number,lead,for_quote,job_kind,clean,place,street,save_job.worker,job_day,save_job.from_time,save_job.till_time,words,auth.uid());
  insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details','Job planned: '||clean||' · '||crm_fake.day_words(job_day,'en'));
 else
  update crm_fake.site_jobs x set quote_id=for_quote,kind=job_kind,title=clean,area=place,address=street,worker=save_job.worker,day=job_day,from_time=save_job.from_time,till_time=save_job.till_time,note=words,version=x.version+1 where x.tenant_id=workspace and x.id=job;
  if j.day<>job_day then insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details','Job moved: '||clean||' · '||crm_fake.day_words(job_day,'en')); end if;
 end if;
end $$;
create function public.move_job(workspace uuid,job uuid,expected integer,job_state text) returns void language plpgsql security definer set search_path='' as $$
declare j crm_fake.site_jobs; person uuid;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select x.lead_id into person from crm_fake.site_jobs x where x.tenant_id=workspace and x.id=job;
 if person is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(workspace,person);
 select * into j from crm_fake.site_jobs x where x.tenant_id=workspace and x.id=job for update;
 if j.id is null or j.lead_id<>person or expected is null or j.version<>expected then raise exception 'refresh_required'; end if;
 if job_state is null or job_state not in ('planned','on_way','working','done','cancelled') or job_state=j.state or j.state in ('done','cancelled') and job_state<>'planned' then raise invalid_parameter_value; end if;
 if job_state in ('on_way','working','done') and j.day>crm_fake.today(workspace) then raise invalid_parameter_value; end if;
 update crm_fake.site_jobs x set state=job_state,done_at=case when job_state='done' then clock_timestamp() end,version=x.version+1 where x.tenant_id=workspace and x.id=job;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,person,auth.uid(),'details',case job_state when 'done' then 'Job done: ' when 'cancelled' then 'Job cancelled: ' when 'on_way' then 'On the way: ' when 'working' then 'Work started: ' else 'Job planned again: ' end||j.title);
end $$;
create function public.send_job(workspace uuid,thread uuid,request uuid,job uuid,expected integer) returns text language plpgsql security definer set search_path='' as $$
declare j crm_fake.site_jobs; sent text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or job is null then raise invalid_parameter_value; end if;
 select x.* into j from crm_fake.site_jobs x join crm_fake.threads h on h.tenant_id=workspace and h.id=thread and h.lead_id=x.lead_id where x.tenant_id=workspace and x.id=job;
 if j.id is null then raise exception 'refresh_required'; end if;
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when sent ~ ('^Job #'||j.number||':') then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if expected is null or j.version<>expected or j.state in ('done','cancelled') or j.day<crm_fake.today(workspace) or not crm_fake.section_on(workspace,'jobs') then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n','Job #'||j.number||': '||j.title,'Day: '||crm_fake.day_words(j.day,'en'),'Our team arrives between '||to_char(j.from_time,'FMHH12:MI am')||' and '||to_char(j.till_time,'FMHH12:MI am'),'Address: '||nullif(concat_ws(', ',j.address,j.area),''),case j.state when 'on_way' then 'We are on the way.' when 'working' then 'The work has started.' end,'Reply here if you need another time.'));
end $$;
-- Jobs planned for the days of this period. Late: not done by the end of its day.
create function public.job_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date:=crm_fake.today(workspace); boss boolean;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 boss:=exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.role in ('owner','manager'));
 return (with mine as materialized(select j.state,j.worker is null as nobody,case when j.worker is not null then coalesce(u.email::text,'Former teammate') end as who,case when j.state='done' then (j.done_at at time zone t.time_zone)::date>j.day else j.state<>'cancelled' and j.day<today end as late
   from crm_fake.site_jobs j join public.tenants t on t.id=j.tenant_id join public.leads l on l.tenant_id=j.tenant_id and l.id=j.lead_id and public.visible_lead(workspace,l.assigned) left join public.memberships m on m.tenant_id=j.tenant_id and m.user_id=j.worker and m.active left join auth.users u on u.id=m.user_id
   where j.tenant_id=workspace and j.day between today-(days-1) and today)
  select jsonb_build_object('planned',count(*) filter(where m.state<>'cancelled'),'done',count(*) filter(where m.state='done'),'late',count(*) filter(where m.late),'cancelled',count(*) filter(where m.state='cancelled'),'nobody',count(*) filter(where m.nobody and m.state<>'cancelled'),
   'workers',case when boss then (select coalesce(jsonb_agg(jsonb_build_object('name',x.who,'planned',x.n,'done',x.done,'late',x.late) order by x.late desc,x.n desc,x.who),'[]') from (select z.who,count(*) as n,count(*) filter(where z.state='done') as done,count(*) filter(where z.late) as late from mine z where z.who is not null and z.state<>'cancelled' group by z.who order by 4 desc,2 desc,1 limit 20) x) else '[]' end) from mine m);
end $$;
-- Functions of 105, with jobs added.
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('courses',true,1),('applications',true,2),('people',true,3),('services',true,4),('visits',true,5),('memberships',true,6),('quotes',true,7),('jobs',true,8),('payments',true,9),('offers',true,10),('products',true,11),('orders',true,12),('ads',false,13),('assistant',false,14)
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
  'jobs',(select count(*) from crm_fake.site_jobs j where j.tenant_id=workspace and j.state in ('planned','on_way','working')),
  'quotes',(select count(*) from crm_fake.quotes q where q.tenant_id=workspace and q.state in ('draft','sent')),
  'memberships',(select count(*) from crm_fake.passes a where a.tenant_id=workspace and a.cancelled_at is null and a.ends_on>=crm_fake.today(workspace)),
  'membership_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='membership'),
  'people',(select count(*) from crm_fake.people p where p.tenant_id=workspace),
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'jobs',crm_fake.jobs_of(workspace,lead),'payments',crm_fake.dues_of(workspace,lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
do $$ declare f text; begin
 foreach f in array array['list_jobs(uuid,text,boolean,integer)','lead_jobs(uuid,uuid)','save_job(uuid,uuid,integer,uuid,text,text,text,text,uuid,date,time,time,uuid,text)','move_job(uuid,uuid,integer,text)','send_job(uuid,uuid,uuid,uuid,integer)','job_report(uuid,integer)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
