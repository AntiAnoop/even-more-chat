-- Only trusted fixtures can link a conversation to a lead.
alter table crm_fake.threads add column lead_id uuid,
 add foreign key(tenant_id,lead_id) references public.leads(tenant_id,id);
create index inbox_recent on crm_fake.threads(tenant_id,last_inbound desc,id);
create index inbox_messages on crm_fake.messages(tenant_id,thread_id);

create function public.demo_inbox(workspace uuid)
returns table(thread_id uuid,lead_name text,last_inbound timestamptz,opted_out boolean,preview text)
language sql stable security definer set search_path='' as $$
 select h.id,l.name,h.last_inbound,h.opted_out or exists(
   select from crm_fake.inbound i where i.tenant_id=h.tenant_id and i.phone=h.phone
   and i.contact=h.contact and i.kind='opt_out'),latest.preview
 from crm_fake.threads h
 join public.memberships v on v.tenant_id=h.tenant_id and v.user_id=auth.uid() and v.active
 left join public.leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id
 left join lateral (
   select left(i.body,160) as preview from crm_fake.messages m
   join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
   where m.tenant_id=h.tenant_id and m.thread_id=h.id and i.phone=h.phone and i.contact=h.contact
   order by least(i.occurred_at,i.received_at) desc,i.id limit 1
 ) latest on true
 where h.tenant_id=workspace and v.role in ('owner','manager','agent')
 and public.visible_lead(h.tenant_id,l.assigned)
 order by h.last_inbound desc,h.id limit 50
$$;
revoke all on function public.demo_inbox(uuid) from public,anon;
grant execute on function public.demo_inbox(uuid) to authenticated;

create function public.demo_usage(workspace uuid)
returns table(resource text,committed bigint,held bigint)
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(
   select from public.memberships where tenant_id=workspace and user_id=auth.uid()
   and active and role='owner'
 ) then raise insufficient_privilege; end if;
 return query select q.resource,
   coalesce(sum(q.committed) filter(where q.period=(now() at time zone 'UTC')::date),0)::bigint,
   sum(q.reserved)::bigint
 from crm_fake.quota_windows q where q.tenant_id=workspace group by q.resource order by q.resource;
end $$;
revoke all on function public.demo_usage(uuid) from public,anon;
grant execute on function public.demo_usage(uuid) to authenticated;
