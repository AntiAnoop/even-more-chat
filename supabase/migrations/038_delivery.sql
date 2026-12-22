-- What happened after a message was accepted. Reports can be late, repeated or out of order, so only the furthest one counts.
alter table crm_fake.outbound_intents add column progress text check(progress in ('failed','delivered','read')), add column progress_at timestamptz;
alter table crm_fake.recipients add column progress text check(progress in ('failed','delivered','read')), add column progress_at timestamptz;
create index intents_moving on crm_fake.outbound_intents(created_at) where state='sent' and progress is distinct from 'read';
create index recipients_moving on crm_fake.recipients(started_at) where state='sent' and progress is distinct from 'read';
create function crm_fake.progress_rank(p text) returns integer language sql immutable set search_path='' as $$select coalesce(array_position(array['failed','delivered','read'],p),0)$$;
-- The one way in for a report. It never sends. A report also proves that an unconfirmed message was accepted.
create function crm_fake.record_progress(kind text,w uuid,item uuid,token uuid,result text,at timestamptz) returns text
language plpgsql set search_path='' as $$
declare now_state text; now_progress text; own uuid;
begin
 if result is null or crm_fake.progress_rank(result)=0 or at is null then raise invalid_parameter_value; end if;
 if kind='message' then select state,progress,attempt into now_state,now_progress,own from crm_fake.outbound_intents where tenant_id=w and id=item for update;
 elsif kind='campaign' then select state,progress,attempt into now_state,now_progress,own from crm_fake.recipients where tenant_id=w and id=item for update;
 else raise invalid_parameter_value; end if;
 if own is null or token is distinct from own then return 'stale'; end if;
 if now_state in ('sending','unknown') then
   if kind='message' then now_state:=crm_fake.finish_attempt(w,item,token,'sent'); else now_state:=crm_fake.finish_recipient(w,item,token,'sent'); end if;
 end if;
 if now_state<>'sent' then return 'conflict'; end if;
 if crm_fake.progress_rank(result)<=crm_fake.progress_rank(now_progress) then return 'kept'; end if;
 if kind='message' then update crm_fake.outbound_intents set progress=result,progress_at=at where tenant_id=w and id=item;
 else update crm_fake.recipients set progress=result,progress_at=at where tenant_id=w and id=item; end if;
 return result;
end $$;
-- Practice only: each call moves recent messages one step. Text /fail or a number ending 8888 fails, /unread or 7777 is delivered but never read.
create function crm_fake.simulate_progress(batch integer) returns integer
language plpgsql set search_path='' as $$
declare m record; n integer:=0;
begin
 for m in select * from (
   select 'message' as kind,tenant_id,id,attempt,progress,btrim(body)='/fail' or coalesce(phone,'') like '%8888' as fails,btrim(body)='/unread' or coalesce(phone,'') like '%7777' as unread,created_at as at
     from crm_fake.outbound_intents where state='sent' and attempt is not null and (progress is null or progress='delivered') and created_at>clock_timestamp()-interval '1 day'
   union all select 'campaign',tenant_id,id,attempt,progress,phone like '%8888',phone like '%7777',started_at
     from crm_fake.recipients where state='sent' and attempt is not null and (progress is null or progress='delivered') and started_at>clock_timestamp()-interval '1 day') x
   where x.progress is null or not x.unread order by x.at,x.id limit batch loop
   perform crm_fake.record_progress(m.kind,m.tenant_id,m.id,m.attempt,case when m.progress='delivered' then 'read' when m.fails then 'failed' else 'delivered' end,clock_timestamp());
   n:=n+1;
 end loop;
 return n;
end $$;

-- As before, with the report added.
create or replace function public.demo_thread(workspace uuid,thread uuid,before timestamptz default null,before_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare h crm_fake.threads; reply text; items jsonb; n integer; notes jsonb; since timestamptz;
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid())
 then raise insufficient_privilege; end if;
 if (before is null)<>(before_id is null) then raise invalid_parameter_value; end if;
 select * into strict h from crm_fake.threads where tenant_id=workspace and id=thread;
 reply:=case
   when h.opted_out or exists(select from crm_fake.inbound i where i.tenant_id=workspace
     and i.phone=h.phone and i.contact=h.contact and i.kind='opt_out') then 'opted_out'
   when not exists(select from crm_fake.numbers x where x.tenant_id=workspace
     and x.phone=h.phone and x.enabled) then 'disabled'
   when h.last_inbound<=clock_timestamp()-interval '24 hours' then 'window_closed'
   else 'open' end;
 -- One extra row shows whether anything older is left.
 with every_item as (
   select i.id,'in' as direction,i.body,least(i.occurred_at,i.received_at) as at,null::text as state,false as bot,null::text as progress
   from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
   where m.tenant_id=workspace and m.thread_id=thread
   union all
   select o.id,'out',o.body,o.created_at,o.state,o.run_id is not null,o.progress from crm_fake.outbound_intents o
   where o.tenant_id=workspace and o.thread_id=thread
 ), page as (
   select * from every_item e where before is null or (e.at,e.id)<(before,before_id) order by e.at desc,e.id desc limit 51
 ), shown as (select * from page order by at desc,id desc limit 50)
 select (select count(*) from page),coalesce(jsonb_agg(to_jsonb(s) order by s.at,s.id),'[]') into n,items from shown s;
 -- Notes from this page's oldest message up to the previous page's oldest. The last page takes everything earlier.
 since:=case when n>50 then (items->0->>'at')::timestamptz end;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'body',x.body,'at',x.at,'author',case when x.author=auth.uid() then 'You' else coalesce(case when v.role='owner' then u.email::text else (select case p.role when 'agent' then 'Teammate' else initcap(p.role) end from public.memberships p where p.tenant_id=x.tenant_id and p.user_id=x.author) end,'Former teammate') end,
   'can_remove',x.author=auth.uid() or v.role in ('owner','manager')) order by x.at,x.id),'[]') into notes
 from crm_fake.thread_notes x join public.memberships v on v.tenant_id=x.tenant_id and v.user_id=auth.uid() and v.active left join auth.users u on u.id=x.author
 where x.tenant_id=workspace and x.thread_id=thread and x.body is not null and (since is null or x.at>=since) and (before is null or x.at<before);
 return jsonb_build_object('reply',reply,'items',items,'notes',notes,'more',n>50,'can_settle',exists(select from public.memberships v
   where v.tenant_id=workspace and v.user_id=auth.uid() and v.active and v.role in ('owner','manager')));
end $$;
drop function public.demo_inbox(uuid);
create function public.demo_inbox(workspace uuid)
returns table(thread_id uuid,lead_name text,last_inbound timestamptz,opted_out boolean,preview text,done boolean,lead_id uuid,unread integer,last_at timestamptz,mine boolean,bot boolean,state text,progress text)
language sql stable security definer set search_path='' as $$
 select h.id,l.name,h.last_inbound,h.opted_out or exists(
   select from crm_fake.inbound i where i.tenant_id=h.tenant_id and i.phone=h.phone
   and i.contact=h.contact and i.kind='opt_out'),latest.preview,h.done_at is not null,
   l.id,fresh.n,coalesce(latest.at,h.last_inbound),coalesce(latest.mine,false),coalesce(latest.bot,false),latest.state,latest.progress
 from crm_fake.threads h
 join public.memberships v on v.tenant_id=h.tenant_id and v.user_id=auth.uid() and v.active
 left join public.leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id
 left join lateral (
   select * from (
     (select i.id,left(i.body,160) as preview,least(i.occurred_at,i.received_at) as at,false as mine,false as bot,null::text as state,null::text as progress from crm_fake.messages m
      join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
      where m.tenant_id=h.tenant_id and m.thread_id=h.id and i.phone=h.phone and i.contact=h.contact
      order by least(i.occurred_at,i.received_at) desc,i.id desc limit 1)
     union all
     (select o.id,left(o.body,160),o.created_at,true,o.run_id is not null,o.state,o.progress from crm_fake.outbound_intents o
      where o.tenant_id=h.tenant_id and o.thread_id=h.id order by o.created_at desc,o.id desc limit 1)) x
   order by x.at desc,x.id desc limit 1
 ) latest on true
 left join crm_fake.thread_reads r on r.tenant_id=h.tenant_id and r.thread_id=h.id and r.user_id=v.user_id
 cross join lateral (
   select count(*)::integer as n from (select from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
    where m.tenant_id=h.tenant_id and m.thread_id=h.id and i.received_at>coalesce(r.seen_at,'-infinity') limit 100) few
 ) fresh
 where h.tenant_id=workspace and v.role in ('owner','manager','agent')
 and public.visible_lead(h.tenant_id,l.assigned)
 order by (h.done_at is not null),coalesce(latest.at,h.last_inbound) desc,h.id limit 50
$$;
create or replace function public.list_campaigns(workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
   select c.id,c.name,c.state,c.version,c.scheduled_at,c.template_id,c.stage_id,c.tag,c.mapping,t.name as template_name,c.created_by=auth.uid() as mine,
   (select coalesce(jsonb_object_agg(s.state,s.n),'{}') from (select r.state,count(*) n from crm_fake.recipients r
     where r.tenant_id=c.tenant_id and r.campaign_id=c.id group by r.state) s) as counts,
   (select jsonb_build_object('delivered',count(*) filter(where r.progress in ('delivered','read')),'read',count(*) filter(where r.progress='read'),'failed',count(*) filter(where r.progress='failed'))
     from crm_fake.recipients r where r.tenant_id=c.tenant_id and r.campaign_id=c.id) as reach,
   (select coalesce(jsonb_object_agg(s.reason,s.n),'{}') from (select r.reason,count(*) n from crm_fake.recipients r
     where r.tenant_id=c.tenant_id and r.campaign_id=c.id and r.state='skipped' group by r.reason) s) as skipped
   from public.campaigns c join public.templates t on t.tenant_id=c.tenant_id and t.id=c.template_id
   where c.tenant_id=workspace and (c.created_by=auth.uid() or exists(select from public.memberships m
     where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role='owner'))
   order by c.created_at desc,c.id limit 50) x);
end $$;
create or replace function crm_fake.lead_file(workspace uuid,lead uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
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
  'follow_ups',(select coalesce(jsonb_agg(jsonb_build_object('title',t.title,'due_at',t.due_at,'done_at',t.done_at) order by t.due_at,t.id),'[]') from public.tasks t where t.tenant_id=workspace and t.lead_id=lead),
  'messages',(select coalesce(jsonb_agg(jsonb_build_object('at',m.at,'direction',m.direction,'state',m.state,'delivery',m.progress,'text',m.body) order by m.at,m.direction),'[]') from (
    select i.occurred_at as at,'in' as direction,null as state,null as progress,i.body from crm_fake.threads h join crm_fake.inbound i on i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.progress,o.body from crm_fake.threads h join crm_fake.outbound_intents o on o.tenant_id=h.tenant_id and o.thread_id=h.id
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.progress,o.body from crm_fake.outbound_intents o where o.tenant_id=workspace and o.lead_id=lead and o.thread_id is null) m),
  'conversation_notes',(select coalesce(jsonb_agg(jsonb_build_object('at',x.at,'text',x.body) order by x.at,x.id),'[]') from crm_fake.threads h join crm_fake.thread_notes x on x.tenant_id=h.tenant_id and x.thread_id=h.id
    where h.tenant_id=workspace and h.lead_id=lead and x.body is not null),
  'campaigns',(select coalesce(jsonb_agg(jsonb_build_object('campaign',c.name,'at',c.scheduled_at,'state',r.state,'delivery',r.progress,'phone',r.phone,'header',crm_fake.template_header(t),'text',r.body,'footer',t.footer) order by c.scheduled_at,r.id),'[]')
    from crm_fake.recipients r join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id
    join public.templates t on t.tenant_id=c.tenant_id and t.id=c.template_id where r.tenant_id=workspace and r.lead_id=lead),
  'ads',crm_fake.ads_of(workspace,lead));
end $$;
revoke all on function public.demo_inbox(uuid) from public,anon;
grant execute on function public.demo_inbox(uuid) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
