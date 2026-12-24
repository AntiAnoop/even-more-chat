-- K-041. Protect future erasures from delayed ad submissions.
-- Privacy requires no phone fingerprint. Use the latest explicit erasure per workspace.
alter table crm_fake.erased_leads add column explicit_erasure boolean not null default false;
create index erased_workspace_time on crm_fake.erased_leads(tenant_id,at desc) where explicit_erasure;
CREATE OR REPLACE FUNCTION public.erase_lead(workspace uuid, lead uuid, expected integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l public.leads; heir record;
begin
 perform public.require_workspace_owner(workspace);
 -- Re-read committed erasures and arrivals after waiting for the workspace lock.
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'ad_erasure_requires_read_committed'; end if;
 perform pg_advisory_xact_lock(hashtextextended(workspace::text,914));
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
 insert into crm_fake.erased_leads(tenant_id,lead_id,actor,explicit_erasure) values(workspace,lead,auth.uid(),true);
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
CREATE OR REPLACE FUNCTION crm_fake.receive_ad_lead(w uuid, form uuid, submission text, person text, number text, at timestamp with time zone, origin jsonb, replies jsonb DEFAULT '{}'::jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare f crm_fake.ad_forms; target uuid; result text; why text; agent uuid; clean text:=btrim(person); dial text:=nullif(btrim(number),''); extra jsonb:='{}'; lost boolean:=false; verdict text; asked uuid;
begin
 -- Shared with the lead API, so two arrivals cannot add the same phone twice.
 -- Re-read committed erasures and arrivals after waiting for the workspace lock.
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'ad_erasure_requires_read_committed'; end if;
 perform pg_advisory_xact_lock(hashtextextended(w::text,914));
 if exists(select from crm_fake.ad_leads a where a.tenant_id=w and a.leadgen=submission) then return 'exists'; end if;
 select * into f from crm_fake.ad_forms where tenant_id=w and id=form;
 if not found then return 'unknown_form'; end if;
 if not f.enabled then result:='refused'; why:='form_off';
 elsif clean is null or length(clean) not between 1 and 100 or clean ~ '[[:cntrl:]]' or dial !~ '^[+][1-9][0-9]{7,14}$' then result:='refused'; why:='invalid_details';
 else
   select r.details,r.lost into extra,lost from crm_fake.form_details(w,f.answers,replies) r;
   -- Everyone with this number, so a person recording a decision at this moment comes before or after, never in between.
   perform 1 from public.leads l where l.tenant_id=w and l.phone=dial order by l.id for update;
   -- Do not restore a deleted identity or apply stale answers to a newly created one.
   -- Retain only the existing erasure timestamp. An unrelated late lead may need a fresh form.
   if exists(select from crm_fake.erased_leads e where e.tenant_id=w and e.explicit_erasure
      and e.at>=receive_ad_lead.at and not exists(select from public.leads l
         where l.tenant_id=w and l.phone=dial and l.created_at<=e.at)) then
     insert into crm_fake.ad_leads(tenant_id,leadgen,form_id,form_version,state,submitted_at,permission)
     values(w,submission,form,f.version,'refused',at,'older');
     return 'refused';
   end if;
   select l.id into target from public.leads l where l.tenant_id=w and l.phone=dial order by l.created_at,l.id limit 1;
   if found then
     result:='matched';
     -- What the team already wrote wins over the form.
     update public.leads l set details=extra||l.details,version=l.version+1 where l.tenant_id=w and l.id=target and extra||l.details<>l.details;
     insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,target,'details','Filled in an ad form: '||f.name);
   else
     result:='created'; target:=public.stable_id(w::text||':ad:'||submission);
     if f.assignee is not null then
       select m.user_id into agent from public.memberships m where m.tenant_id=w and m.user_id=f.assignee and m.role='agent' and m.active for share;
       if not found then why:='agent_unavailable'; end if;
     end if;
     insert into public.leads(tenant_id,id,name,phone,source,assigned,details) values(w,target,clean,dial,'Meta ad',agent,extra);
   end if;
 end if;
 if lost and why is null then why:='answers_skipped'; end if;
 if result<>'refused' then verdict:=crm_fake.form_consent(w,f,target,dial,submission,replies,at);
 -- Nothing else of a refused submission counts, but a no for a real number always does. A yes never does.
 elsif dial ~ '^[+][1-9][0-9]{7,14}$' and crm_fake.form_answer(f.permission,replies)='other' then
   perform 1 from public.leads l where l.tenant_id=w and l.phone=dial order by l.id for update;
   select l.id into asked from public.leads l where l.tenant_id=w and l.phone=dial order by l.created_at,l.id limit 1;
   verdict:=case when found then crm_fake.form_consent(w,f,asked,dial,submission,replies,at) else 'declined' end;
 end if;
 insert into crm_fake.ad_leads(tenant_id,leadgen,form_id,form_version,lead_id,campaign_id,campaign,adset_id,adset,ad_id,ad,state,reason,submitted_at,permission,refused_by)
 values(w,submission,form,f.version,target,origin->>'campaign_id',left(origin->>'campaign',200),origin->>'adset_id',left(origin->>'adset',200),origin->>'ad_id',left(origin->>'ad',200),result,why,at,verdict,
  case when verdict<>'given' and crm_fake.form_answer(f.permission,replies)='other' then crm_fake.number_digest(w,dial) end);
 -- Last, so an automation that starts now finds the permission.
 if result<>'refused' then perform crm_fake.raise_event(w,crm_fake.form_event(w,submission),'form',target,form::text); end if;
 return result;
end $function$;
