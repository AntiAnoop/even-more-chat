-- Found by the review of 062-069.
-- As 060. The latest decision about a phone number stays while another lead has that number: erasing one of two must not bring back a permission the customer took away.
CREATE OR REPLACE FUNCTION public.erase_lead(workspace uuid, lead uuid, expected integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l public.leads; heir record;
begin
 perform public.require_workspace_owner(workspace);
 perform 1 from crm_fake.numbers where tenant_id=workspace order by phone for update;
 if exists(select from crm_fake.erased_leads e where e.tenant_id=workspace and e.lead_id=lead) then return; end if;
 -- Everyone with a number of this person, in the order of their IDs.
 perform 1 from public.leads x where x.tenant_id=workspace and (x.id=lead or x.phone=(select y.phone from public.leads y where y.tenant_id=workspace and y.id=lead)
   or x.phone in (select e.phone from public.consent_events e where e.tenant_id=workspace and e.lead_id=lead)) order by x.id for update;
 select * into l from public.leads where tenant_id=workspace and id=lead for update;
 if not found then raise insufficient_privilege; end if;
 if expected is null or l.version<>expected then raise exception 'refresh_required'; end if;
 perform 1 from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead order by h.id for update;
 perform 1 from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead order by r.id for update;
 -- Wait for a message that may be leaving right now. Uncertain ones never go out again, so they do not block.
 if exists(select from crm_fake.outbound_intents o join crm_fake.threads h on h.tenant_id=o.tenant_id and h.id=o.thread_id
     where h.tenant_id=workspace and h.lead_id=lead and o.state in ('queued','sending'))
   or exists(select from crm_fake.outbound_intents o where o.tenant_id=workspace and o.lead_id=lead and o.state in ('queued','sending'))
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
 update crm_fake.outbound_intents o set body='[erased]',lead_id=null,phone=null where o.tenant_id=workspace and o.lead_id=lead;
 update crm_fake.thread_notes x set body=null from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead and x.tenant_id=h.tenant_id and x.thread_id=h.id;
 delete from crm_fake.chat_files x using crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead and x.tenant_id=h.tenant_id and x.thread_id=h.id;
 delete from crm_fake.run_log g using crm_fake.runs r where r.tenant_id=workspace and g.tenant_id=r.tenant_id and g.run_id=r.id
  and (r.lead_id=lead or r.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 delete from crm_fake.runs r where r.tenant_id=workspace
  and (r.lead_id=lead or r.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 delete from crm_fake.automation_events e where e.tenant_id=workspace
  and (e.lead_id=lead or e.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 -- The conversation keeps its opt-out but no longer points to a person.
 update crm_fake.threads h set lead_id=null where h.tenant_id=workspace and h.lead_id=lead;
 perform crm_fake.resolve_capacity(workspace,'outbound',r.id,'settled') from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead and r.state='unknown';
 delete from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead;
 delete from crm_fake.webhook_deliveries d where d.tenant_id=workspace and d.payload->'data'->>'lead_id'=lead::text;
 for heir in select distinct on (e.phone) e.id,(select x.id from public.leads x where x.tenant_id=workspace and x.phone=e.phone and x.id<>lead order by x.created_at,x.id limit 1) as next,e.lead_id
   from public.consent_events e where e.tenant_id=workspace and e.phone in (select y.phone from public.consent_events y where y.tenant_id=workspace and y.lead_id=lead) order by e.phone,e.seq desc loop
   if heir.lead_id=lead and heir.next is not null then
     perform set_config('crm.merging',heir.next::text,true);
     update public.consent_events e set lead_id=heir.next where e.tenant_id=workspace and e.id=heir.id;
     perform set_config('crm.merging','',true);
   end if;
 end loop;
 delete from public.consent_events e where e.tenant_id=workspace and e.lead_id=lead;
 delete from public.deals d where d.tenant_id=workspace and d.lead_id=lead;
 delete from public.tasks t where t.tenant_id=workspace and t.lead_id=lead;
 delete from public.lead_activity a where a.tenant_id=workspace and a.lead_id=lead;
 delete from public.leads x where x.tenant_id=workspace and x.id=lead;
 perform set_config('crm.erasing','',true);
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),lead,'lead erased');
end $function$;
-- As before, with the leads locked in the order of their IDs.
CREATE OR REPLACE FUNCTION public.remove_agent(workspace uuid, target uuid, pending boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare paused boolean;
begin
 perform public.require_workspace_owner(workspace);
 if not pending then perform 1 from crm_fake.numbers where tenant_id=workspace order by phone for update; end if;
 if pending then
   update public.agent_invites set cancelled_at=now() where tenant_id=workspace and id=target
    and cancelled_at is null and consumed_at is null;
 else
   update public.tenants set paused_members=array_remove(paused_members,target) where id=workspace and closed_at is not null and target=any(paused_members);
   paused:=found;
   update public.memberships set active=false,role='agent',team=null,sees_all=false,may_export=true,may_campaign=true where tenant_id=workspace and user_id=target and role<>'owner' and (active or paused);
 end if;
 if not found then raise insufficient_privilege; end if;
 if not pending then perform 1 from public.leads x where x.tenant_id=workspace and x.assigned=target order by x.id for update; update public.leads set assigned=null where tenant_id=workspace and assigned=target; end if;
end $function$;
CREATE OR REPLACE FUNCTION public.save_pipeline(workspace uuid, expected integer, stages jsonb, replacement text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s jsonb; place integer:=0; stage_id uuid; kept uuid[]:='{}'; target text:=nullif(btrim(replacement),'');
begin
 perform public.bump_config(workspace,expected);
 if stages is null or jsonb_typeof(stages)<>'array' or jsonb_array_length(stages) not between 1 and 12
 then raise invalid_parameter_value; end if;
 for s in select value from jsonb_array_elements(stages) loop
   stage_id:=(s->>'id')::uuid;
   if stage_id is null then
     insert into public.pipeline_stages(tenant_id,name,outcome,position,color)
     values(workspace,btrim(s->>'name'),s->>'outcome',place,s->>'color')
     on conflict(tenant_id,name) do update set outcome=excluded.outcome,position=excluded.position,color=coalesce(excluded.color,pipeline_stages.color) returning id into stage_id;
   else
     update public.pipeline_stages set name=btrim(s->>'name'),outcome=s->>'outcome',position=place,color=case when s ? 'color' then s->>'color' else color end
     where tenant_id=workspace and id=stage_id;
     if not found then raise invalid_parameter_value; end if;
   end if;
   if stage_id=any(kept) then raise invalid_parameter_value; end if;
   kept:=kept||stage_id; place:=place+1;
 end loop;
 if target is not null and not exists(select from public.pipeline_stages p where p.tenant_id=workspace and p.name=target and p.id=any(kept))
 then raise invalid_parameter_value; end if;
 if target is not null then
   perform 1 from public.leads l join public.pipeline_stages p on p.tenant_id=l.tenant_id and p.name=l.stage where l.tenant_id=workspace and not p.id=any(kept) order by l.id for update of l;
   with moved as (
     update public.leads l set stage=target,version=version+1 from public.pipeline_stages p
     where l.tenant_id=workspace and p.tenant_id=workspace and p.name=l.stage and not p.id=any(kept) returning l.id)
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body)
   select workspace,id,auth.uid(),'stage','Pipeline changed → '||target from moved;
 elsif exists(select from public.leads l join public.pipeline_stages p on p.tenant_id=l.tenant_id and p.name=l.stage
   where l.tenant_id=workspace and not p.id=any(kept)) then raise exception 'stage_in_use' using errcode='23503';
 end if;
 delete from public.pipeline_stages where tenant_id=workspace and not id=any(kept);
end $function$;
-- A closed workspace changes nothing about products or what the assistant knows. Removing still works.
create trigger open_only_change before update of name,code,description,price,sale,link,shown,photo on public.products for each row execute function public.refuse_closed();
create trigger open_only_change before update of title,shown on crm_fake.assistant_entries for each row execute function public.refuse_closed();
create trigger open_only_change before update of brand on crm_fake.assistant_settings for each row execute function public.refuse_closed();
-- As 039, with what became of the answer about permission, so a person's file is complete.
create or replace function crm_fake.ads_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('at',a.submitted_at,'form',coalesce(f.name,'WhatsApp chat'),'campaign',a.campaign,'adset',a.adset,'ad',a.ad,'permission',a.permission) order by a.submitted_at desc,a.leadgen),'[]')
 from crm_fake.ad_leads a left join crm_fake.ad_forms f on f.tenant_id=a.tenant_id and f.id=a.form_id where a.tenant_id=w and a.lead_id=lead
$$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
