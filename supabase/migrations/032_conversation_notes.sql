-- Notes inside a conversation, for the team only. They live apart from messages, so nothing that sends,
-- counts or reports messages can pick one up. They belong to the conversation, so they follow it when leads merge.
create table crm_fake.thread_notes(
 tenant_id uuid not null, id uuid not null, thread_id uuid not null, author uuid not null,
 at timestamptz not null default clock_timestamp(),
 -- Empty once removed or erased. The row stays, so a late retry cannot bring the note back.
 body text check(length(body) between 1 and 2000),
 primary key(tenant_id,id), foreign key(tenant_id,thread_id) references crm_fake.threads(tenant_id,id));
create index notes_thread on crm_fake.thread_notes(tenant_id,thread_id,at,id);
alter table crm_fake.thread_notes enable row level security;
revoke all on crm_fake.thread_notes from public,anon,authenticated;
create trigger open_only before insert on crm_fake.thread_notes for each row execute function public.refuse_closed();

-- add_note already belongs to leads and takes the same argument types, so these have their own names.
create function public.add_conversation_note(workspace uuid,thread uuid,request uuid,note text) returns void
language plpgsql security definer set search_path='' as $$
begin
 -- Waits for an erasure or merge in progress, so access is checked against its result.
 perform 1 from crm_fake.threads where tenant_id=workspace and id=thread for share;
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 -- A conversation without a lead is left out of erasing and exporting, so nothing personal may be added to it.
 if request is null or note is null or length(btrim(note)) not between 1 and 2000 or note !~ '\S'
   or not exists(select from crm_fake.threads h where h.tenant_id=workspace and h.id=thread and h.lead_id is not null) then raise invalid_parameter_value; end if;
 insert into crm_fake.thread_notes(tenant_id,id,thread_id,author,body) values(workspace,request,thread,auth.uid(),btrim(note)) on conflict do nothing;
 if found then
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),request,'conversation note added');
 elsif not exists(select from crm_fake.thread_notes x where x.tenant_id=workspace and x.id=request and x.thread_id=thread
   and x.author=auth.uid() and (x.body is null or x.body=btrim(note))) then raise invalid_parameter_value; end if;
end $$;
create function public.remove_conversation_note(workspace uuid,thread uuid,note uuid) returns void
language plpgsql security definer set search_path='' as $$
declare x crm_fake.thread_notes;
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 select * into x from crm_fake.thread_notes where tenant_id=workspace and id=note and thread_id=thread for update;
 if not found or (x.author<>auth.uid() and not exists(select from public.memberships v
   where v.tenant_id=workspace and v.user_id=auth.uid() and v.active and v.role in ('owner','manager'))) then raise insufficient_privilege; end if;
 if x.body is null then return; end if;
 update crm_fake.thread_notes set body=null where tenant_id=workspace and id=note;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),note,'conversation note removed');
end $$;

-- As 028, with the notes written during each page's time span in a list of their own.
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
   select i.id,'in' as direction,i.body,least(i.occurred_at,i.received_at) as at,null::text as state,false as bot
   from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
   where m.tenant_id=workspace and m.thread_id=thread
   union all
   select o.id,'out',o.body,o.created_at,o.state,o.run_id is not null from crm_fake.outbound_intents o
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

-- As 027, with conversation notes.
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
  'messages',(select coalesce(jsonb_agg(jsonb_build_object('at',m.at,'direction',m.direction,'state',m.state,'text',m.body) order by m.at,m.direction),'[]') from (
    select i.occurred_at as at,'in' as direction,null as state,i.body from crm_fake.threads h join crm_fake.inbound i on i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.body from crm_fake.threads h join crm_fake.outbound_intents o on o.tenant_id=h.tenant_id and o.thread_id=h.id
      where h.tenant_id=workspace and h.lead_id=lead) m),
  'conversation_notes',(select coalesce(jsonb_agg(jsonb_build_object('at',x.at,'text',x.body) order by x.at,x.id),'[]') from crm_fake.threads h join crm_fake.thread_notes x on x.tenant_id=h.tenant_id and x.thread_id=h.id
    where h.tenant_id=workspace and h.lead_id=lead and x.body is not null),
  'campaigns',(select coalesce(jsonb_agg(jsonb_build_object('campaign',c.name,'at',c.scheduled_at,'state',r.state,'phone',r.phone,'text',r.body) order by c.scheduled_at,r.id),'[]')
    from crm_fake.recipients r join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id where r.tenant_id=workspace and r.lead_id=lead));
end $$;

-- As 024, with conversation notes.
create or replace function public.erase_lead(workspace uuid,lead uuid,expected integer) returns void
language plpgsql security definer set search_path='' as $$
declare l public.leads;
begin
 perform public.require_workspace_owner(workspace);
 if exists(select from crm_fake.erased_leads e where e.tenant_id=workspace and e.lead_id=lead) then return; end if;
 select * into l from public.leads where tenant_id=workspace and id=lead for update;
 if not found then raise insufficient_privilege; end if;
 if expected is null or l.version<>expected then raise exception 'refresh_required'; end if;
 perform 1 from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead order by h.id for update;
 perform 1 from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead order by r.id for update;
 -- Wait for a message that may be leaving right now. Uncertain ones never go out again, so they do not block.
 if exists(select from crm_fake.outbound_intents o join crm_fake.threads h on h.tenant_id=o.tenant_id and h.id=o.thread_id
     where h.tenant_id=workspace and h.lead_id=lead and o.state in ('queued','sending'))
   or exists(select from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead and r.state='sending')
 then raise exception 'still_sending' using errcode='55006'; end if;
 if l.phone is not null and public.consent_state(workspace,lead)='stopped' then
   insert into crm_fake.stopped_numbers(tenant_id,digest) values(workspace,crm_fake.number_digest(workspace,l.phone)) on conflict do nothing;
 end if;
 insert into crm_fake.erased_leads(tenant_id,lead_id,actor) values(workspace,lead,auth.uid());
 perform set_config('crm.erasing',lead::text,true);

 -- Message rows keep their IDs and states for limits and duplicate checks. Their text goes.
 update crm_fake.inbound i set body='[erased]' from crm_fake.threads h
 where h.tenant_id=workspace and h.lead_id=lead and i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact;
 update crm_fake.outbound_intents o set body='[erased]' from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead and o.tenant_id=h.tenant_id and o.thread_id=h.id;
 update crm_fake.thread_notes x set body=null from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead and x.tenant_id=h.tenant_id and x.thread_id=h.id;
 delete from crm_fake.run_log g using crm_fake.runs r where r.tenant_id=workspace and g.tenant_id=r.tenant_id and g.run_id=r.id
  and (r.lead_id=lead or r.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 delete from crm_fake.runs r where r.tenant_id=workspace
  and (r.lead_id=lead or r.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 delete from crm_fake.automation_events e where e.tenant_id=workspace
  and (e.lead_id=lead or e.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 -- The conversation keeps its opt-out but no longer points to a person.
 update crm_fake.threads h set lead_id=null where h.tenant_id=workspace and h.lead_id=lead;
 delete from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead;
 delete from crm_fake.webhook_deliveries d where d.tenant_id=workspace and d.payload->'data'->>'lead_id'=lead::text;
 delete from public.consent_events e where e.tenant_id=workspace and e.lead_id=lead;
 delete from public.tasks t where t.tenant_id=workspace and t.lead_id=lead;
 delete from public.lead_activity a where a.tenant_id=workspace and a.lead_id=lead;
 delete from public.leads x where x.tenant_id=workspace and x.id=lead;
 perform set_config('crm.erasing','',true);
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),lead,'lead erased');
end $$;

revoke all on all functions in schema crm_fake from public,anon,authenticated;
revoke all on function public.add_conversation_note(uuid,uuid,uuid,text),public.remove_conversation_note(uuid,uuid,uuid) from public,anon;
grant execute on function public.add_conversation_note(uuid,uuid,uuid,text),public.remove_conversation_note(uuid,uuid,uuid) to authenticated;
