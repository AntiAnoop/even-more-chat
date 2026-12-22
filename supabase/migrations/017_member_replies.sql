-- Signed-in members may queue synthetic replies. Tables stay closed to clients.
alter table crm_fake.outbound_intents add column created_by uuid;
create index intents_thread on crm_fake.outbound_intents(tenant_id,thread_id,created_at desc,id);
create index intents_queued on crm_fake.outbound_intents(created_at,id) where state='queued';

-- Same scope as demo_inbox, for an explicit member so dispatch can recheck it.
create function crm_fake.sender_allowed(w uuid,t uuid,member uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(
   select from crm_fake.threads h
   join public.memberships v on v.tenant_id=h.tenant_id and v.user_id=member and v.active
   left join public.leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id
   where h.tenant_id=w and h.id=t and (v.role='owner'
     or (v.role='agent' and l.assigned=member)
     or (v.role='manager' and exists(select from public.memberships a
       where a.tenant_id=w and a.user_id=l.assigned and a.active and a.team=v.team))))
$$;
revoke all on function crm_fake.sender_allowed(uuid,uuid,uuid) from public,anon,authenticated;

-- Display only. queue_reply and begin_attempt remain authoritative.
create function public.demo_thread(workspace uuid,thread uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare h crm_fake.threads; reply text; items jsonb;
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid())
 then raise insufficient_privilege; end if;
 select * into strict h from crm_fake.threads where tenant_id=workspace and id=thread;
 reply:=case
   when h.opted_out or exists(select from crm_fake.inbound i where i.tenant_id=workspace
     and i.phone=h.phone and i.contact=h.contact and i.kind='opt_out') then 'opted_out'
   when not exists(select from crm_fake.numbers n where n.tenant_id=workspace
     and n.phone=h.phone and n.enabled) then 'disabled'
   when h.last_inbound<=clock_timestamp()-interval '24 hours' then 'window_closed'
   else 'open' end;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.at,x.id),'[]') into items from (
   select * from (
     select i.id,'in' as direction,i.body,least(i.occurred_at,i.received_at) as at,null::text as state
     from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
     where m.tenant_id=workspace and m.thread_id=thread
     union all
     select o.id,'out',o.body,o.created_at,o.state from crm_fake.outbound_intents o
     where o.tenant_id=workspace and o.thread_id=thread
   ) every_item order by at desc,id desc limit 50
 ) x;
 return jsonb_build_object('reply',reply,'items',items);
end $$;
revoke all on function public.demo_thread(uuid,uuid) from public,anon;
grant execute on function public.demo_thread(uuid,uuid) to authenticated;

-- The request ID makes a retry after a lost response safe.
create function public.demo_reply(workspace uuid,thread uuid,request uuid,message text) returns text
language plpgsql security definer set search_path='' as $$
declare result text; author uuid; member uuid:=auth.uid();
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,member)
 then raise insufficient_privilege; end if;
 select created_by into author from crm_fake.outbound_intents where tenant_id=workspace and id=request;
 if found and author is distinct from member then return 'conflict'; end if;
 result:=crm_fake.queue_reply(workspace,thread,request,message);
 if result='queued' then
   update crm_fake.outbound_intents set created_by=member
   where tenant_id=workspace and id=request and created_by is null;
 end if;
 return result;
end $$;
revoke all on function public.demo_reply(uuid,uuid,uuid,text) from public,anon;
grant execute on function public.demo_reply(uuid,uuid,uuid,text) to authenticated;

-- As 014, plus a recheck that the author still has access when the reply is sent.
create or replace function crm_fake.begin_attempt(w uuid,e uuid) returns uuid
language plpgsql set search_path='' as $$
declare item crm_fake.outbound_intents; token uuid;
begin
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'capacity_requires_read_committed'; end if;
 select * into item from crm_fake.outbound_intents where tenant_id=w and id=e for update;
 if not found or item.state<>'queued' then return null; end if;
 if not crm_fake.reply_allowed(w,item.thread_id)
   or (item.created_by is not null and not crm_fake.sender_allowed(w,item.thread_id,item.created_by)) then
   if crm_fake.resolve_capacity(w,'outbound',e,'released')<>'released' then
     raise exception 'reservation_mismatch';
   end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=w and id=e;
   return null;
 end if;
 perform 1 from crm_fake.reservations where tenant_id=w and event_id=e and resource='outbound'
   and state='reserved' and units=1 for update;
 if not found then raise exception 'reservation_mismatch'; end if;
 token:=gen_random_uuid();
 update crm_fake.outbound_intents set state='sending',attempt=token,started_at=clock_timestamp()
 where tenant_id=w and id=e;
 return token;
end $$;
revoke all on function crm_fake.begin_attempt(uuid,uuid) from public,anon,authenticated;
