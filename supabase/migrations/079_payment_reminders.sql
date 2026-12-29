-- Payment messages: before the due date, on it, the day after, and when money was recorded (ADR 015).
-- A reminder never leaves once the money is recorded, the payment changed, or the customer says it is paid.
create table crm_fake.payment_events(
 tenant_id uuid not null, id uuid not null default gen_random_uuid(), due_id uuid not null, kind text not null check(kind in ('soon','today','overdue','received','refunded')),
 due_on date not null, entry_id uuid, at timestamptz not null default clock_timestamp(), primary key(tenant_id,id),
 foreign key(tenant_id,due_id) references crm_fake.dues(tenant_id,id) on delete cascade, foreign key(tenant_id,entry_id) references crm_fake.payment_entries(tenant_id,id) on delete cascade, check((kind in ('received','refunded'))=(entry_id is not null)));
create index payment_events_of on crm_fake.payment_events(tenant_id,due_id); create index payment_events_entry on crm_fake.payment_events(tenant_id,entry_id) where entry_id is not null;
alter table crm_fake.payment_events enable row level security; revoke all on crm_fake.payment_events from public,anon,authenticated;
create trigger open_only before insert or update on crm_fake.payment_events for each row execute function public.refuse_closed();
alter table crm_fake.automation_events drop constraint automation_events_kind_check;
alter table crm_fake.automation_events add constraint automation_events_kind_check check(kind in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit','payment'));
-- dated_on: the day this due date was written down. A date that was already near or past then starts nothing, so an imported old list never floods customers.
alter table crm_fake.dues add column dated_on date, add column told text, add column told_for date;
update crm_fake.dues d set dated_on=crm_fake.today(d.tenant_id) from public.tenants t where t.id=d.tenant_id and t.closed_at is null;
update crm_fake.dues set dated_on=current_date where dated_on is null and not exists(select from public.tenants t where t.id=tenant_id and t.closed_at is not null);
create function crm_fake.date_due() returns trigger language plpgsql set search_path='' as $$begin new.dated_on:=crm_fake.today(new.tenant_id); return new; end $$;
create trigger date_due before insert on crm_fake.dues for each row execute function crm_fake.date_due();
create trigger date_due_again before update of due_on on crm_fake.dues for each row when (old.due_on is distinct from new.due_on) execute function crm_fake.date_due();

create function crm_fake.payment_happened(d crm_fake.dues,what text,entry uuid) returns void language plpgsql set search_path='' as $$
declare e uuid:=gen_random_uuid();
begin
 insert into crm_fake.payment_events(tenant_id,id,due_id,kind,due_on,entry_id) values(d.tenant_id,e,d.id,what,d.due_on,entry);
 perform crm_fake.raise_event(d.tenant_id,e,'payment',d.lead_id,what);
end $$;
create function crm_fake.due_claimed(w uuid,due uuid) returns boolean language sql stable set search_path='' as $$
 select coalesce((select q.claimed_at is not null from crm_fake.payment_requests q where q.tenant_id=w and q.due_id=due order by q.created_at desc,q.id limit 1),false)
$$;
-- True when the news of this event is no longer true.
create function crm_fake.payment_over(w uuid,event uuid) returns boolean language sql stable set search_path='' as $$
 select coalesce((select case when v.entry_id is not null then exists(select from crm_fake.payment_entries u where u.tenant_id=w and u.undoes=v.entry_id)
   else d.cancelled_at is not null or d.due_on<>v.due_on or crm_fake.due_paid(w,d.id)>=d.amount or crm_fake.due_claimed(w,d.id) or not crm_fake.section_on(w,'payments') or not exists(select from crm_fake.payment_accounts a where a.tenant_id=w and a.enabled) end
  from crm_fake.payment_events v join crm_fake.dues d on d.tenant_id=v.tenant_id and d.id=v.due_id where v.tenant_id=w and v.id=event),false)
$$;
-- Words for a message. A reminder names what is left at the moment it is sent.
create function crm_fake.payment_part(v crm_fake.payment_events,part text,lang text) returns text language sql stable set search_path='' as $$
 select case part when 'payment' then d.title
  when 'amount' then crm_fake.rupees(coalesce(e.amount,greatest(0,d.amount-crm_fake.due_paid(d.tenant_id,d.id))))
  when 'left' then crm_fake.rupees(greatest(0,d.amount-crm_fake.due_paid(d.tenant_id,d.id)))
  when 'date' then extract(day from t.day)||' '||(case when lang like 'hi%' then array['जनवरी','फ़रवरी','मार्च','अप्रैल','मई','जून','जुलाई','अगस्त','सितंबर','अक्टूबर','नवंबर','दिसंबर'] else array['January','February','March','April','May','June','July','August','September','October','November','December'] end)[extract(month from t.day)::integer]||' '||extract(year from t.day)
  when 'upi' then (select a.vpa from crm_fake.payment_accounts a where a.tenant_id=d.tenant_id and a.enabled) end
 from crm_fake.dues d left join crm_fake.payment_entries e on e.tenant_id=d.tenant_id and e.id=v.entry_id cross join lateral (select coalesce(e.received_on,v.due_on) as day) t
 where d.tenant_id=v.tenant_id and d.id=v.due_id
$$;
-- Once for each payment, date and moment: three days before, on the day, the day after. Only from 9 to 20 o'clock in the workspace's time zone.
-- Never waits for a lead or a payment somebody is working on: the next round takes it.
create function crm_fake.payment_reminders(moment timestamptz default clock_timestamp()) returns integer language plpgsql set search_path='' as $$
declare c record; d crm_fake.dues; n integer:=0;
begin
 for c in select x.tenant_id,x.id,x.lead_id,z.today,s.stage from crm_fake.dues x join public.tenants t on t.id=x.tenant_id and t.closed_at is null
   cross join lateral (select (moment at time zone t.time_zone)::date as today,extract(hour from moment at time zone t.time_zone) as hour) z
   cross join lateral (select case when x.due_on=z.today then 'today' when x.due_on>z.today then 'soon' else 'overdue' end as stage,case when x.due_on=z.today then x.due_on when x.due_on>z.today then x.due_on-3 else x.due_on+1 end as begins) s
   where x.cancelled_at is null and x.kind='collect' and x.due_on between (moment at time zone 'UTC')::date-8 and (moment at time zone 'UTC')::date+4 and z.hour between 9 and 19 and z.today between s.begins and s.begins+6 and x.dated_on<s.begins
   and (x.told is distinct from s.stage or x.told_for is distinct from x.due_on) and crm_fake.due_paid(x.tenant_id,x.id)<x.amount and not crm_fake.due_claimed(x.tenant_id,x.id)
   and crm_fake.section_on(x.tenant_id,'payments') and exists(select from crm_fake.payment_accounts a where a.tenant_id=x.tenant_id and a.enabled) order by x.due_on,x.id limit 100 loop
   perform 1 from public.leads l where l.tenant_id=c.tenant_id and l.id=c.lead_id for no key update skip locked;
   continue when not found;
   select * into d from crm_fake.dues x where x.tenant_id=c.tenant_id and x.id=c.id and x.lead_id=c.lead_id and x.cancelled_at is null and (x.told is distinct from c.stage or x.told_for is distinct from x.due_on) for update skip locked;
   continue when not found or c.stage<>case when d.due_on=c.today then 'today' when d.due_on>c.today then 'soon' else 'overdue' end or crm_fake.due_paid(d.tenant_id,d.id)>=d.amount;
   update crm_fake.dues x set told=c.stage,told_for=x.due_on where x.tenant_id=d.tenant_id and x.id=d.id;
   perform crm_fake.payment_happened(d,c.stage,null); n:=n+1;
 end loop;
 return n;
end $$;
-- Phone line, then runs and messages, then the lead and the payment: the same order as everywhere (075).
create function crm_fake.due_to_change(w uuid,due uuid,entry uuid default null) returns crm_fake.dues language plpgsql security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(w) then raise insufficient_privilege; end if;
 perform 1 from crm_fake.numbers n where n.tenant_id=w order by n.phone for update;
 perform crm_fake.end_event_runs(w,v.id,'payment_changed') from (select x.id from crm_fake.payment_events x where x.tenant_id=w and x.due_id=due and (x.entry_id is null or x.entry_id=entry) order by x.at,x.id) v;
 return crm_fake.own_due(w,due);
end $$;

-- From here: functions of 078. Whoever changes a payment first stops its reminders.
create or replace function public.change_due(workspace uuid,due uuid,expected integer,title text,amount bigint,due_on date) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues:=crm_fake.due_to_change(workspace,due); clean text:=btrim(title);
begin
 if expected is null or d.version<>expected or d.cancelled_at is not null then raise exception 'refresh_required'; end if;
 if d.kind='refund' then raise invalid_parameter_value; end if;
 if clean is null or clean='' or not crm_fake.plain(clean,80) or amount is null or amount not between 100 and 1000000000000 or due_on is null or due_on not between date '2020-01-01' and date '2100-01-01' then raise invalid_parameter_value; end if;
 if amount<d.amount and amount<crm_fake.due_paid(workspace,due) then raise exception 'has_money' using errcode='PY003'; end if;
 update crm_fake.dues x set title=clean,amount=change_due.amount,due_on=change_due.due_on,version=x.version+1 where x.tenant_id=workspace and x.id=due returning * into d;
 perform crm_fake.due_note(d,'Payment changed');
end $$;
create or replace function public.cancel_due(workspace uuid,due uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues:=crm_fake.due_to_change(workspace,due);
begin
 if d.kind='refund' then perform public.require_lead_manager(workspace); end if;
 if expected is null or d.version<>expected or d.cancelled_at is not null then raise exception 'refresh_required'; end if;
 -- Money that was received is taken back or refunded first, so it can never disappear.
 if crm_fake.due_paid(workspace,due)<>0 then raise exception 'has_money' using errcode='PY003'; end if;
 update crm_fake.dues x set cancelled_at=clock_timestamp(),version=x.version+1 where x.tenant_id=workspace and x.id=due returning * into d;
 perform crm_fake.due_note(d,case d.kind when 'refund' then 'Refund cancelled' else 'Payment cancelled' end);
end $$;
create or replace function public.claim_payment(workspace uuid,due uuid,claimed boolean) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues:=crm_fake.due_to_change(workspace,due); q uuid;
begin
 if claimed is null then raise invalid_parameter_value; end if;
 select x.id into q from crm_fake.payment_requests x where x.tenant_id=workspace and x.due_id=due order by x.created_at desc,x.id limit 1;
 if q is null or d.cancelled_at is not null or crm_fake.due_paid(workspace,due)>=d.amount then raise exception 'refresh_required'; end if;
 update crm_fake.payment_requests x set claimed_at=case when claimed then coalesce(x.claimed_at,clock_timestamp()) end where x.tenant_id=workspace and x.id=q;
end $$;
create or replace function public.record_payment(workspace uuid,entry uuid,due uuid,amount bigint,method text,reference text,received_on date,extra boolean) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues; e crm_fake.payment_entries; paid bigint; ref text:=nullif(upper(regexp_replace(coalesce(reference,''),'\s','','g')),'');
begin
 if not crm_fake.may_record(workspace) then raise insufficient_privilege; end if;
 d:=crm_fake.due_to_change(workspace,due);
 -- Once more, now that the membership is locked: the right may just have been taken away.
 if not crm_fake.may_record(workspace) then raise insufficient_privilege; end if;
 if d.kind='refund' then perform public.require_lead_manager(workspace); end if;
 if entry is null or extra is null or amount is null or amount not between 100 and 1000000000000 or method is null or method not in ('upi','cash','bank','cheque','card') or received_on is null or received_on not between date '2020-01-01' and crm_fake.today(workspace)
  or ref !~ '^[A-Z0-9/-]{4,40}$' or ref is null and method<>'cash' then raise invalid_parameter_value; end if;
 select * into e from crm_fake.payment_entries x where x.tenant_id=workspace and x.id=entry;
 if found then
   if e.due_id=due and e.actor=auth.uid() and e.amount=record_payment.amount and e.method=record_payment.method and e.reference is not distinct from ref and e.received_on=record_payment.received_on then return; end if;
   raise exception 'refresh_required';
 end if;
 if d.cancelled_at is not null then raise exception 'refresh_required'; end if;
 paid:=crm_fake.due_paid(workspace,due);
 if paid+amount>d.amount and (d.kind='refund' or not extra) then raise exception 'more_than_due' using errcode='PY002'; end if;
 insert into crm_fake.payment_entries(tenant_id,id,due_id,amount,method,reference,received_on,actor) values(workspace,entry,due,amount,method,ref,received_on,auth.uid());
 if ref is not null then
   insert into crm_fake.payment_references values(workspace,ref,entry) on conflict do nothing;
   if not found then raise exception 'reference_used' using errcode='PY001'; end if;
 end if;
 update crm_fake.payment_requests q set claimed_at=null where q.tenant_id=workspace and q.due_id=due and q.claimed_at is not null;
 perform crm_fake.due_note(d,case d.kind when 'refund' then 'Refund sent, ' else 'Payment received, ' end||crm_fake.rupees(amount));
 perform crm_fake.payment_happened(d,case d.kind when 'refund' then 'refunded' else 'received' end,entry);
end $$;
create or replace function public.undo_payment(workspace uuid,entry uuid) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues; e crm_fake.payment_entries;
begin
 if not crm_fake.may_record(workspace) then raise insufficient_privilege; end if;
 select * into e from crm_fake.payment_entries x where x.tenant_id=workspace and x.id=entry;
 d:=crm_fake.due_to_change(workspace,e.due_id,entry);
 if not crm_fake.may_record(workspace) then raise insufficient_privilege; end if;
 if d.kind='refund' then perform public.require_lead_manager(workspace); end if;
 if e.undoes is not null then raise invalid_parameter_value; end if;
 if exists(select from crm_fake.payment_entries x where x.tenant_id=workspace and x.undoes=entry) then return; end if;
 -- What was promised or sent back must stay covered by what was received.
 if d.kind='collect' and crm_fake.due_paid(workspace,d.id)-e.amount<(select coalesce(sum(r.amount),0) from crm_fake.dues r where r.tenant_id=workspace and r.of_due=d.id and r.cancelled_at is null) then raise exception 'has_money' using errcode='PY003'; end if;
 insert into crm_fake.payment_entries(tenant_id,id,due_id,amount,method,reference,received_on,undoes,actor) values(workspace,gen_random_uuid(),d.id,-e.amount,e.method,e.reference,crm_fake.today(workspace),entry,auth.uid());
 delete from crm_fake.payment_references r where r.tenant_id=workspace and r.entry_id=entry;
 perform crm_fake.due_note(d,'Payment entry taken back, '||crm_fake.rupees(e.amount));
end $$;
-- Functions of 076, each with payments added.
create or replace function crm_fake.valid_graph(w uuid, graph jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit','payment'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 if t->>'type'='tag' and not coalesce(length(btrim(t->>'tag')) between 1 and 30 and t->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
 if t->>'type'='form' and nullif(t->>'form','') is not null and not exists(select from crm_fake.ad_forms f where f.tenant_id=w and f.id::text=t->>'form') then return false; end if;
 if t->>'type'='order' and nullif(t->>'status','') is not null and t->>'status' not in ('new','confirmed','packed','shipped','delivered','cancelled','returned') then return false; end if;
 if t->>'type'='visit' and nullif(t->>'status','') is not null and t->>'status' not in ('booked','moved','soon','done','missed','cancelled') then return false; end if;
 if t->>'type'='payment' and nullif(t->>'status','') is not null and t->>'status' not in ('soon','today','overdue','received','refunded') then return false; end if;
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
   when 'assign' then if not coalesce(jsonb_typeof(s->'free')='boolean' and (s->>'agent'='least' or exists(select from public.memberships m where m.tenant_id=w and m.user_id::text=s->>'agent' and m.active and m.role='agent')),false) then return false; end if;
   when 'handoff' then null;
   else return false; end case;
 end loop;
 return true;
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
   and (e.kind not in ('order','visit','payment') or nullif(v.graph->'trigger'->>'status','') is null or v.graph->'trigger'->>'status'=e.body)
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
create or replace function crm_fake.order_part(w uuid,event uuid,part text,lang text) returns text language sql stable set search_path='' as $$
 select coalesce((select case part when 'number' then o.number::text when 'items' then crm_fake.line_text(w,o.id) when 'total' then crm_fake.rupees(o.total) when 'state' then crm_fake.state_words(e.detail,lang) when 'tracking' then o.tracking end
   from public.order_events e join public.orders o on o.tenant_id=e.tenant_id and o.id=e.order_id where e.tenant_id=w and e.id=event),
  (select case part when 'items' then crm_fake.cart_text(c.items) when 'total' then crm_fake.rupees(c.total) when 'link' then c.link end from crm_fake.carts c where c.tenant_id=w and c.id=event),
  (select crm_fake.visit_part(v,part,lang) from crm_fake.visit_events v where v.tenant_id=w and v.id=event),
  (select crm_fake.payment_part(v,part,lang) from crm_fake.payment_events v where v.tenant_id=w and v.id=event))
$$;
create or replace function crm_fake.require_order_start(graph jsonb) returns void language plpgsql immutable set search_path='' as $$
begin
 if exists(select from jsonb_array_elements(graph->'steps') s cross join jsonb_each(case when s->>'type'='template' then s->'mapping' else '{}' end) m where m.value->>'from'='order'
   and not case graph->'trigger'->>'type' when 'order' then m.value->>'part' in ('number','items','total','state','tracking') when 'cart' then m.value->>'part' in ('items','total','link') when 'visit' then m.value->>'part' in ('day','time','place','address','map') when 'payment' then m.value->>'part' in ('payment','amount','left','date','upi') else false end) then raise invalid_parameter_value; end if;
end $$;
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
     when 'order' then coalesce(rule->>'part','') in ('number','items','total','state','tracking','link','day','time','place','address','map','payment','amount','left','date','upi')
     when 'field' then exists(select from public.lead_fields f where f.tenant_id=w and f.id::text=rule->>'field') end,false) then return false; end if;
 end loop;
 return true;
end $function$;
create or replace function crm_fake.template_refusal(why text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select 'Template not sent: '||case why when 'turned_off' then 'the automation was turned off' when 'no_lead' then 'this conversation is not linked to a lead'
  when 'opted_out' then 'the customer opted out' when 'no_phone' then 'the lead has no phone number' when 'phone_changed' then 'the phone number changed'
  when 'no_consent' then 'no marketing permission is recorded' when 'access_changed' then 'the author lost access to this lead'
  when 'template_unavailable' then 'the template is no longer approved' when 'template_changed' then 'the template changed after publishing. Publish again to use it'
  when 'human_replied' then 'a person replied' when 'number_off' then 'no WhatsApp number is turned on' when 'chat_busy' then 'another automation is active in this chat'
  when 'missing_data' then 'the lead has no value for part of the message' when 'same_phone' then 'this automation already sent it to this phone number today' when 'too_long' then 'the message is too long with this lead''s details'
  when 'bought' then 'the customer already bought' when 'cart_emptied' then 'the cart was emptied' when 'order_cancelled' then 'the order was cancelled' when 'order_returned' then 'the order was returned'
  when 'visit_changed' then 'the visit was changed, cancelled or is over'
  when 'payment_changed' then 'the payment was made, changed or cancelled'
  when 'paused' then 'sending is paused for this workspace' when 'closed' then 'this workspace is closed'
  else 'daily limit reached' end
$function$;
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
 if why is null then select 'order_'||o.state into why from public.order_events v join public.orders o on o.tenant_id=v.tenant_id and o.id=v.order_id where v.tenant_id=w and v.id=x.event_id and o.state in ('cancelled','returned') and v.detail<>o.state; end if;
 -- A visit that was moved, cancelled or has started: the day and time in this message are no longer news.
 if why is null then select 'visit_changed' into why from crm_fake.visit_events v join crm_fake.visits a on a.tenant_id=v.tenant_id and a.id=v.visit_id where v.tenant_id=w and v.id=x.event_id
   and (v.kind in ('booked','moved','soon') and (a.state<>'planned' or a.starts<>v.starts or a.starts<=clock_timestamp()) or v.kind in ('done','missed','cancelled') and a.state<>v.kind); end if;
 if why is null and crm_fake.payment_over(w,x.event_id) then why:='payment_changed'; end if;
 if why is not null then return why; end if;
 select * into t from public.templates where tenant_id=w and id=(s->>'template')::uuid;
 msg:=crm_fake.template_message(t,crm_fake.fill_order(w,x.event_id,s->'mapping',t.language),lead);
 if msg is null then return 'missing_data'; elsif length(msg)>1024 then return 'too_long'; end if;
 perform pg_advisory_xact_lock(7021,hashtext('outbound'));
 -- Two leads can share a number, and merging leads joins their runs. One person gets this template once a day.
 -- Order updates are different news each time, and one change of an order starts an automation once.
 if not exists(select from public.order_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.visit_events v where v.tenant_id=w and v.id=x.event_id) and not exists(select from crm_fake.payment_events v where v.tenant_id=w and v.id=x.event_id) and exists(select from crm_fake.outbound_intents o join crm_fake.runs r on r.tenant_id=o.tenant_id and r.id=o.run_id
   where o.tenant_id=w and o.phone=lead.phone and o.template_id=t.id and o.state<>'cancelled' and r.id<>x.id and r.workflow_id=x.workflow_id
   and o.created_at>clock_timestamp()-interval '24 hours') then return 'same_phone'; end if;
 -- As campaigns, leave a fifth of the daily limit so people can still reply.
 if crm_fake.campaign_units(w)<1 or crm_fake.reserve(w,'outbound',e,1)<>'reserved' then return 'limit'; end if;
 insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body,run_id,template_id,lead_id,phone) values(w,e,chat,msg,x.id,t.id,lead.id,lead.phone);
 -- The run now belongs to that conversation, so a person's reply there stops it.
 update crm_fake.runs set thread_id=coalesce(chat,thread_id) where tenant_id=w and id=x.id;
 return 'queued';
end $function$;
create or replace function crm_fake.end_event_runs(w uuid,event uuid,why text) returns void language plpgsql set search_path='' as $$
declare r record; item record;
begin
 -- Runs, messages and people first, because giving units back locks the shared limit, which is always last (075).
 perform 1 from crm_fake.runs x where x.tenant_id=w and x.event_id=event order by x.id for update;
 perform 1 from public.leads l where l.tenant_id=w and l.id in (select x.lead_id from crm_fake.runs x where x.tenant_id=w and x.event_id=event) order by l.id for update;
 update crm_fake.automation_events e set done_at=clock_timestamp() where e.tenant_id=w and e.id=event and e.done_at is null;
 for r in select x.id from crm_fake.runs x where x.tenant_id=w and x.event_id=event and x.state in ('ready','waiting','asking') order by x.id for update loop
   perform crm_fake.end_run(w,r.id,'stopped',why);
   insert into crm_fake.run_log(tenant_id,run_id,detail) values(w,r.id,case why when 'bought' then 'The customer already bought' when 'cart_emptied' then 'The cart was emptied' when 'order_cancelled' then 'The order was cancelled' when 'visit_changed' then 'The visit was changed' when 'payment_changed' then 'The payment was made or changed' else 'The order was returned' end);
 end loop;
 -- A message locked by the sender is already leaving.
 for item in select o.id,o.run_id from crm_fake.outbound_intents o join crm_fake.runs x on x.tenant_id=o.tenant_id and x.id=o.run_id where o.tenant_id=w and x.event_id=event and o.state='queued' order by o.id for update of o skip locked loop
   if crm_fake.resolve_capacity(w,'outbound',item.id,'released')<>'released' then raise exception 'reservation_mismatch'; end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=w and id=item.id;
   insert into crm_fake.run_log(tenant_id,run_id,detail) values(w,item.run_id,case why when 'bought' then 'Message not sent: the customer already bought' when 'cart_emptied' then 'Message not sent: the cart was emptied'
     when 'order_cancelled' then 'Message not sent: the order was cancelled' when 'visit_changed' then 'Message not sent: the visit was changed' when 'payment_changed' then 'Message not sent: the payment was made or changed' else 'Message not sent: the order was returned' end);
 end loop;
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
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
