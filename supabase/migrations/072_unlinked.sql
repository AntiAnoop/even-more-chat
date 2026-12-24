-- Separate export keeps existing lead-only JSON consumers compatible.
create index unlinked_export_cursor on crm_fake.threads(tenant_id,id) where lead_id is null;
create function public.export_unlinked_chats(workspace uuid,after uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 if after is null or not exists(select from public.access_history h where h.tenant_id=workspace and h.actor=auth.uid()
   and h.event='unlinked chats exported' and h.occurred_at>clock_timestamp()-interval '1 hour') then
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'unlinked chats exported');
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object(
   'thread_id',h.id,'opted_out',h.opted_out or exists(select from crm_fake.inbound i
      where i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact and i.kind='opt_out'),
   'messages',(select coalesce(jsonb_agg(jsonb_build_object('at',m.at,'direction',m.direction,'state',m.state,'delivery',m.progress,'text',m.body)
     order by m.at,m.direction,m.id),'[]') from (
       select i.id,i.occurred_at as at,'in' as direction,null as state,null as progress,i.body from crm_fake.inbound i
         where i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact
       union all select o.id,o.created_at,'out',o.state,o.progress,o.body from crm_fake.outbound_intents o
         where o.tenant_id=h.tenant_id and o.thread_id=h.id) m),
   'conversation_notes',(select coalesce(jsonb_agg(jsonb_build_object('at',n.at,'text',n.body) order by n.at,n.id),'[]')
      from crm_fake.thread_notes n where n.tenant_id=h.tenant_id and n.thread_id=h.id and n.body is not null),
   'files',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'at',f.created_at,'name',f.name,'type',f.type,'size',octet_length(f.bytes)) order by f.created_at,f.id),'[]')
      from crm_fake.chat_files f where f.tenant_id=h.tenant_id and f.thread_id=h.id)
 ) order by h.id),'[]') from (
   select * from crm_fake.threads t where t.tenant_id=workspace and t.lead_id is null
   and (after is null or t.id>after) order by t.id limit 20) h);
end $$;
revoke all on function public.export_unlinked_chats(uuid,uuid) from public,anon;
grant execute on function public.export_unlinked_chats(uuid,uuid) to authenticated;
