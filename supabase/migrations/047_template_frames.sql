-- A template in a chat is shown whole: its heading or picture, footer and buttons. Not when the template changed since.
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
 select (select count(*) from page),coalesce(jsonb_agg(to_jsonb(s)||jsonb_build_object('frame',(select jsonb_build_object('header',crm_fake.template_header(t),'footer',t.footer,'buttons',t.buttons) from crm_fake.outbound_intents o
   join public.templates t on t.tenant_id=o.tenant_id and t.id=o.template_id where s.direction='out' and o.tenant_id=workspace and o.id=s.id and o.body not in ('[removed]','[erased]')
   and (o.template_digest is null or o.template_digest=crm_fake.template_digest(t))),'file',(select jsonb_build_object('type',f.type,'name',f.name,'size',octet_length(f.bytes))
   from crm_fake.chat_files f where f.tenant_id=workspace and f.thread_id=thread and f.id=s.id)) order by s.at,s.id),'[]') into n,items from shown s;
 -- Notes from this page's oldest message up to the previous page's oldest. The last page takes everything earlier.
 since:=case when n>50 then (items->0->>'at')::timestamptz end;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'body',x.body,'at',x.at,'author',case when x.author=auth.uid() then 'You' else coalesce(case when v.role='owner' then u.email::text else (select case p.role when 'agent' then 'Teammate' else initcap(p.role) end from public.memberships p where p.tenant_id=x.tenant_id and p.user_id=x.author) end,'Former teammate') end,
   'can_remove',x.author=auth.uid() or v.role in ('owner','manager')) order by x.at,x.id),'[]') into notes
 from crm_fake.thread_notes x join public.memberships v on v.tenant_id=x.tenant_id and v.user_id=auth.uid() and v.active left join auth.users u on u.id=x.author
 where x.tenant_id=workspace and x.thread_id=thread and x.body is not null and (since is null or x.at>=since) and (before is null or x.at<before);
 return jsonb_build_object('reply',reply,'items',items,'notes',notes,'more',n>50,'can_settle',exists(select from public.memberships v
   where v.tenant_id=workspace and v.user_id=auth.uid() and v.active and v.role in ('owner','manager')));
end $$;
-- Only the picture of a template that was sent in this chat, for people who may open the chat.
create function public.read_frame(workspace uuid,thread uuid,message uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('type',i.type,'data',translate(encode(i.bytes,'base64'),E'\n','')) from crm_fake.outbound_intents o
  join public.templates t on t.tenant_id=o.tenant_id and t.id=o.template_id join crm_fake.images i on i.tenant_id=t.tenant_id and i.id=t.header_image
  where o.tenant_id=workspace and o.thread_id=read_frame.thread and o.id=message and o.body not in ('[removed]','[erased]') and (o.template_digest is null or o.template_digest=crm_fake.template_digest(t)));
end $$;
revoke all on function public.read_frame(uuid,uuid,uuid) from public,anon;
grant execute on function public.read_frame(uuid,uuid,uuid) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
