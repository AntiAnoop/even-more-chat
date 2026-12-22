-- Older messages, and a person's decision on a reply that was never confirmed.
-- The new arguments have defaults, so installed apps keep working.
drop function public.demo_thread(uuid,uuid);
create function public.demo_thread(workspace uuid,thread uuid,before timestamptz default null,before_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare h crm_fake.threads; reply text; items jsonb; n integer;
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
 return jsonb_build_object('reply',reply,'items',items,'more',n>50,'can_settle',exists(select from public.memberships v
   where v.tenant_id=workspace and v.user_id=auth.uid() and v.active and v.role in ('owner','manager')));
end $$;
-- Records what a person found out. It never sends anything, and a provider result always wins.
create function public.settle_reply(workspace uuid,thread uuid,reply uuid,was_sent boolean) returns void
language plpgsql security definer set search_path='' as $$
declare item crm_fake.outbound_intents; result text:=case when was_sent then 'sent' else 'cancelled' end;
begin
 perform public.require_marketer(workspace);
 if not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if was_sent is null then raise invalid_parameter_value; end if;
 select * into item from crm_fake.outbound_intents where tenant_id=workspace and id=reply and thread_id=thread for update;
 if not found then raise insufficient_privilege; end if;
 if item.state=result then return; end if;
 if item.state<>'unknown' or exists(select from crm_fake.receipts r where r.tenant_id=workspace and r.intent_id=reply and r.attempt=item.attempt)
 then raise exception 'refresh_required'; end if;
 if crm_fake.finish_attempt(workspace,reply,item.attempt,result)<>result then raise exception 'refresh_required'; end if;
 insert into public.access_history(tenant_id,actor,subject,event)
 values(workspace,auth.uid(),reply,case when was_sent then 'unconfirmed reply marked sent' else 'unconfirmed reply marked not sent' end);
end $$;
revoke all on function public.demo_thread(uuid,uuid,timestamptz,uuid),public.settle_reply(uuid,uuid,uuid,boolean) from public,anon;
grant execute on function public.demo_thread(uuid,uuid,timestamptz,uuid),public.settle_reply(uuid,uuid,uuid,boolean) to authenticated;
