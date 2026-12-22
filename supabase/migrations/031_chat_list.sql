-- What a chat list needs: unread messages per person, and the latest message from either side.
create table crm_fake.thread_reads(tenant_id uuid not null,thread_id uuid not null,user_id uuid not null,seen_at timestamptz not null,
 primary key(tenant_id,thread_id,user_id),
 foreign key(tenant_id,thread_id) references crm_fake.threads(tenant_id,id) on delete cascade,
 foreign key(tenant_id,user_id) references public.memberships(tenant_id,user_id) on delete cascade);
alter table crm_fake.thread_reads enable row level security;
revoke all on crm_fake.thread_reads from public,anon,authenticated;

create function public.mark_seen(workspace uuid,thread uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 insert into crm_fake.thread_reads(tenant_id,thread_id,user_id,seen_at) values(workspace,thread,auth.uid(),clock_timestamp())
 on conflict(tenant_id,thread_id,user_id) do update set seen_at=excluded.seen_at;
end $$;

-- As 025, with the lead, unread count and latest message. last_inbound stays, because finishing a conversation checks it.
drop function public.demo_inbox(uuid);
create function public.demo_inbox(workspace uuid)
returns table(thread_id uuid,lead_name text,last_inbound timestamptz,opted_out boolean,preview text,done boolean,lead_id uuid,unread integer,last_at timestamptz,mine boolean,bot boolean,state text)
language sql stable security definer set search_path='' as $$
 select h.id,l.name,h.last_inbound,h.opted_out or exists(
   select from crm_fake.inbound i where i.tenant_id=h.tenant_id and i.phone=h.phone
   and i.contact=h.contact and i.kind='opt_out'),latest.preview,h.done_at is not null,
   l.id,fresh.n,coalesce(latest.at,h.last_inbound),coalesce(latest.mine,false),coalesce(latest.bot,false),latest.state
 from crm_fake.threads h
 join public.memberships v on v.tenant_id=h.tenant_id and v.user_id=auth.uid() and v.active
 left join public.leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id
 left join lateral (
   select * from (
     (select i.id,left(i.body,160) as preview,least(i.occurred_at,i.received_at) as at,false as mine,false as bot,null::text as state from crm_fake.messages m
      join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
      where m.tenant_id=h.tenant_id and m.thread_id=h.id and i.phone=h.phone and i.contact=h.contact
      order by least(i.occurred_at,i.received_at) desc,i.id desc limit 1)
     union all
     (select o.id,left(o.body,160),o.created_at,true,o.run_id is not null,o.state from crm_fake.outbound_intents o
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
revoke all on function public.mark_seen(uuid,uuid),public.demo_inbox(uuid) from public,anon;
grant execute on function public.mark_seen(uuid,uuid),public.demo_inbox(uuid) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
