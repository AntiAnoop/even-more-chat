-- Campaign messages, and automation templates without a chat, that nobody could confirm. The owner records what happened. Nothing is sent.
create function public.list_unconfirmed(workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
  select 'campaign' as kind,r.id,l.name as person,r.phone,c.name as source,r.started_at as at from crm_fake.recipients r join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id
   left join public.leads l on l.tenant_id=r.tenant_id and l.id=r.lead_id where r.tenant_id=workspace and r.state='unknown'
  union all select 'message',o.id,l.name,o.phone,coalesce(t.name,'Automation'),o.created_at from crm_fake.outbound_intents o left join public.templates t on t.tenant_id=o.tenant_id and t.id=o.template_id
   left join public.leads l on l.tenant_id=o.tenant_id and l.id=o.lead_id where o.tenant_id=workspace and o.state='unknown' and o.thread_id is null
  order by at,id limit 50) x);
end $$;
create function public.settle_unconfirmed(workspace uuid,kind text,item uuid,was_sent boolean) returns void
language plpgsql security definer set search_path='' as $$
declare now_state text; token uuid; result text; done text;
begin
 perform public.require_workspace_owner(workspace);
 if was_sent is null or kind is null or kind not in ('campaign','message') then raise invalid_parameter_value; end if;
 result:=case when was_sent then 'sent' when kind='campaign' then 'rejected' else 'cancelled' end;
 if kind='campaign' then select state,attempt into now_state,token from crm_fake.recipients where tenant_id=workspace and id=item for update;
 else select o.state,o.attempt into now_state,token from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=item and o.thread_id is null for update; end if;
 if now_state is null then raise insufficient_privilege; end if;
 if now_state=result then return; end if;
 -- A receipt from the provider wins over a person's answer.
 if now_state<>'unknown' or exists(select from crm_fake.receipts r where r.tenant_id=workspace and r.intent_id=item and r.attempt=token) then raise exception 'refresh_required'; end if;
 if kind='campaign' then done:=crm_fake.finish_recipient(workspace,item,token,result); else done:=crm_fake.finish_attempt(workspace,item,token,result); end if;
 if done<>result then raise exception 'refresh_required'; end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),item,case when was_sent then 'unconfirmed message marked sent' else 'unconfirmed message marked not sent' end);
end $$;
-- A repeated request is not a new note, so it passes.
create function crm_fake.limit_notes() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform 1 from crm_fake.threads where tenant_id=new.tenant_id and id=new.thread_id for update;
 if (select count(*) from crm_fake.thread_notes where tenant_id=new.tenant_id and thread_id=new.thread_id)>=500
  and not exists(select from crm_fake.thread_notes where tenant_id=new.tenant_id and id=new.id) then raise exception 'note_limit' using errcode='54000'; end if;
 return new;
end $$;
create trigger limit_notes before insert on crm_fake.thread_notes for each row execute function crm_fake.limit_notes();
revoke all on function public.list_unconfirmed(uuid),public.settle_unconfirmed(uuid,text,uuid,boolean) from public,anon;
grant execute on function public.list_unconfirmed(uuid),public.settle_unconfirmed(uuid,text,uuid,boolean) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
