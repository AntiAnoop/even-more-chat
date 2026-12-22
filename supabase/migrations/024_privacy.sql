-- Export or erase everything held about one lead. Owner only.
-- A tombstone holds IDs only, so a restored backup can be cleaned again.
create table crm_fake.erased_leads(
 tenant_id uuid not null references public.tenants(id), lead_id uuid not null, actor uuid not null,
 at timestamptz not null default clock_timestamp(), primary key(tenant_id,lead_id));
-- A customer's STOP must outlive the erased record. Only a fingerprint of the number is kept.
-- Phone numbers can be guessed, so treat this table as personal data.
create table crm_fake.stopped_numbers(
 tenant_id uuid not null references public.tenants(id), digest bytea not null, primary key(tenant_id,digest));
alter table crm_fake.erased_leads enable row level security;
alter table crm_fake.stopped_numbers enable row level security;
revoke all on crm_fake.erased_leads,crm_fake.stopped_numbers from public,anon,authenticated;
create function crm_fake.number_digest(workspace uuid,number text) returns bytea language sql immutable set search_path='' as $$
 select sha256(convert_to(workspace::text||':'||number,'UTF8'))
$$;

-- As 019, plus numbers whose STOP was kept after an erasure.
create or replace function public.consent_state(workspace uuid,lead uuid) returns text
language sql stable security definer set search_path='' as $$
 select case when exists(
   select from crm_fake.threads h join public.leads o on o.tenant_id=h.tenant_id and o.id=h.lead_id
   where h.tenant_id=l.tenant_id and (o.id=l.id or o.phone=l.phone) and (h.opted_out or exists(
     select from crm_fake.inbound i where i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact and i.kind='opt_out'))
 ) or exists(select from crm_fake.stopped_numbers s where s.tenant_id=l.tenant_id and s.digest=crm_fake.number_digest(l.tenant_id,l.phone))
 then 'stopped' else coalesce((
   select e.action from public.consent_events e where e.tenant_id=l.tenant_id
   and (e.phone=l.phone or (e.phone is null and e.lead_id=l.id)) order by e.seq desc limit 1),'unknown') end
 from public.leads l where l.tenant_id=workspace and l.id=lead
$$;

-- Consent evidence stays immutable, except while erase_lead removes that one lead.
create function public.keep_consent() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' and current_setting('crm.erasing',true)=old.lead_id::text then return old; end if;
 raise exception 'history_is_immutable' using errcode='42501';
end $$;
drop trigger consent_immutable on public.consent_events;
create trigger consent_immutable before update or delete on public.consent_events for each row execute function public.keep_consent();
-- A repeated request or import must not bring an erased lead back.
create function public.refuse_erased() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from crm_fake.erased_leads e where e.tenant_id=new.tenant_id and e.lead_id=new.id) then
   raise exception 'lead_was_erased' using errcode='22023'; end if;
 return new;
end $$;
create trigger lead_not_erased before insert on public.leads for each row execute function public.refuse_erased();

create function public.export_lead(workspace uuid,lead uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare l public.leads;
begin
 perform public.require_workspace_owner(workspace);
 select * into l from public.leads where tenant_id=workspace and id=lead;
 if not found then raise insufficient_privilege; end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),lead,'lead data exported');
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
  'campaigns',(select coalesce(jsonb_agg(jsonb_build_object('campaign',c.name,'at',c.scheduled_at,'state',r.state,'phone',r.phone,'text',r.body) order by c.scheduled_at,r.id),'[]')
    from crm_fake.recipients r join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id where r.tenant_id=workspace and r.lead_id=lead));
end $$;

create function public.erase_lead(workspace uuid,lead uuid,expected integer) returns void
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
revoke all on function public.keep_consent(),public.refuse_erased() from public,anon,authenticated;
revoke all on function public.export_lead(uuid,uuid),public.erase_lead(uuid,uuid,integer) from public,anon;
grant execute on function public.export_lead(uuid,uuid),public.erase_lead(uuid,uuid,integer) to authenticated;
