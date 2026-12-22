-- Every conversation can be reached: filters, search and paging happen here. demo_inbox stays for older apps.
-- The rows of demo_inbox without its limit. Only called by chat_list, which checks nothing more than this does.
create function crm_fake.chat_rows(workspace uuid)
returns table(thread_id uuid,lead_name text,last_inbound timestamptz,opted_out boolean,preview text,done boolean,lead_id uuid,unread integer,last_at timestamptz,mine boolean,bot boolean,state text,progress text)
language sql stable set search_path='' as $$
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
$$;
-- `chosen` and `person` are returned even when the filter or the page leaves them out.
create function public.chat_list(workspace uuid,show text,words text,amount integer,chosen uuid,person uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare wanted text:=lower(btrim(coalesce(words,''))); digits text:=regexp_replace(coalesce(words,''),'[^0-9]','','g');
begin
 if not public.verified_member() or not exists(select from public.memberships v where v.tenant_id=workspace and v.user_id=auth.uid() and v.active and v.role in ('owner','manager','agent')) then raise insufficient_privilege; end if;
 if show is null or show not in ('open','unread','done') or amount is null or amount not between 1 and 500 or length(wanted)>100 then raise invalid_parameter_value; end if;
 return (with mine as materialized (select r.* from crm_fake.chat_rows(workspace) r),
  hits as (select m.* from mine m where m.done=(show='done') and (show<>'unread' or m.unread>0) and (wanted='' or position(wanted in lower(coalesce(m.lead_name,'')))>0
    or (length(digits)>=4 and exists(select from public.leads l where l.tenant_id=workspace and l.id=m.lead_id and position(digits in l.phone)>0))
    or exists(select from crm_fake.messages x join crm_fake.inbound i on i.tenant_id=x.tenant_id and i.id=x.inbound_id where x.tenant_id=workspace and x.thread_id=m.thread_id and position(wanted in lower(i.body))>0)
    or exists(select from crm_fake.outbound_intents o where o.tenant_id=workspace and o.thread_id=m.thread_id and position(wanted in lower(o.body))>0))),
  page as (select h.* from hits h order by h.last_at desc,h.thread_id limit amount)
  select jsonb_build_object('any',exists(select from mine),'unread',(select count(*) from mine m where m.unread>0 and not m.done),'more',(select count(*) from hits)>amount,
   'chats',(select coalesce(jsonb_agg(to_jsonb(p) order by p.last_at desc,p.thread_id),'[]') from page p),
   'chosen',(select to_jsonb(m) from mine m where m.thread_id=chosen),
   'found',(select m.thread_id from mine m where m.lead_id=person order by m.last_at desc,m.thread_id limit 1)));
end $$;
revoke all on function public.chat_list(uuid,text,text,integer,uuid,uuid) from public,anon;
grant execute on function public.chat_list(uuid,text,text,integer,uuid,uuid) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
