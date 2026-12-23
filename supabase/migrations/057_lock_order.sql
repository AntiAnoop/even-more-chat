-- One order for every action that touches a chat: phone line, event or run, message, lead, chat.
-- Most of these took a later record first, so two actions at the same moment could block each other until the
-- database cancelled one of them. Nothing was lost or sent twice, but a person could see an error.
CREATE OR REPLACE FUNCTION crm_fake.finish(workspace uuid, job uuid, token uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare e crm_fake.inbound; conversation uuid;
begin
 perform 1 from crm_fake.jobs where tenant_id=workspace and inbound_id=job and claim=token
 and leased_until>clock_timestamp() and finished_at is null for update;
 if not found then return false; end if;
 select * into strict e from crm_fake.inbound where tenant_id=workspace and id=job;
 perform 1 from crm_fake.numbers where tenant_id=workspace and phone=e.phone for update;
 insert into crm_fake.threads as t(tenant_id,phone,contact,last_inbound,opted_out)
 values(workspace,e.phone,e.contact,least(e.occurred_at,e.received_at),e.kind='opt_out')
 on conflict(tenant_id,phone,contact) do update set
 last_inbound=greatest(t.last_inbound,excluded.last_inbound),
 opted_out=t.opted_out or excluded.opted_out returning id into conversation;
 insert into crm_fake.messages(tenant_id,thread_id,inbound_id) values(workspace,conversation,job);
 update crm_fake.jobs set finished_at=clock_timestamp(),claim=null,leased_until=null
 where tenant_id=workspace and inbound_id=job and claim=token and leased_until>clock_timestamp();
 if not found then raise exception 'lease_expired'; end if;
 return true;
end $function$;
CREATE OR REPLACE FUNCTION crm_fake.begin_attempt(w uuid, e uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare item crm_fake.outbound_intents; token uuid; why text;
begin
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'capacity_requires_read_committed'; end if;
 select * into item from crm_fake.outbound_intents where tenant_id=w and id=e;
 -- An opt-out being received is seen first.
 perform 1 from crm_fake.numbers where tenant_id=w order by phone for update;
 if item.template_id is not null then
   perform 1 from crm_fake.runs where tenant_id=w and id=item.run_id for update;
 end if;
 select * into item from crm_fake.outbound_intents where tenant_id=w and id=e for update;
 if not found or item.state<>'queued' then return null; end if;
 if item.template_id is not null then
   why:=crm_fake.template_block(w,item.run_id,item.lead_id,item.template_id,item.thread_id,item.phone,item.created_at,item.created_by,item.template_digest);
   -- A run that stopped at a later step does not take back a template it already queued. A person's reply does.
   if why is null and exists(select from crm_fake.runs r where r.tenant_id=w and r.id=item.run_id and r.state='stopped' and r.reason='human_replied') then why:='human_replied'; end if;
   if why is not null then
     insert into crm_fake.run_log(tenant_id,run_id,detail) select w,r.id,crm_fake.template_refusal(why) from crm_fake.runs r where r.tenant_id=w and r.id=item.run_id;
     if item.run_id is null and item.lead_id is not null then insert into public.lead_activity(tenant_id,lead_id,kind,body) values(w,item.lead_id,'campaign',crm_fake.template_refusal(why)); end if;
   end if;
 end if;
 if why is not null or (item.template_id is null and (not crm_fake.reply_allowed(w,item.thread_id)
   or (item.created_by is not null and not crm_fake.sender_allowed(w,item.thread_id,item.created_by))
   or (item.run_id is not null and exists(select from crm_fake.runs r where r.tenant_id=w and r.id=item.run_id and r.state='stopped')))) then
   if crm_fake.resolve_capacity(w,'outbound',e,'released')<>'released' then
     raise exception 'reservation_mismatch';
   end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=w and id=e;
   return null;
 end if;
 perform 1 from crm_fake.reservations where tenant_id=w and event_id=e and resource='outbound'
   and state='reserved' and units=1 for update;
 if not found then raise exception 'reservation_mismatch'; end if;
 token:=gen_random_uuid();
 update crm_fake.outbound_intents set state='sending',attempt=token,started_at=clock_timestamp()
 where tenant_id=w and id=e;
 return token;
end $function$;
CREATE OR REPLACE FUNCTION crm_fake.next_event()
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare e crm_fake.automation_events; h crm_fake.threads; current_run uuid; f record; new_run uuid; verdict text;
begin
 select * into e from crm_fake.automation_events where done_at is null order by at,id limit 1;
 if not found then return null; end if;
 perform 1 from crm_fake.numbers where tenant_id=e.tenant_id order by phone for update;
 -- Another worker may have taken it while this one waited.
 select * into e from crm_fake.automation_events where tenant_id=e.tenant_id and id=e.id and done_at is null for update skip locked;
 if not found then return 'taken'; end if;
 update crm_fake.automation_events set done_at=clock_timestamp() where tenant_id=e.tenant_id and id=e.id;
 if e.thread_id is not null then
   select * into h from crm_fake.threads where tenant_id=e.tenant_id and id=e.thread_id;
   select id into current_run from crm_fake.runs where tenant_id=e.tenant_id and thread_id=e.thread_id and state in ('ready','waiting','asking') limit 1;
 end if;
 if e.kind='inbound' then
   if current_run is not null then return crm_fake.advance_run(e.tenant_id,current_run,e.body); end if;
   if h.human_at>clock_timestamp()-interval '24 hours' then return 'human'; end if;
 end if;
 for f in select w.id,w.published,w.created_by,nullif(lower(btrim(v.graph->'trigger'->>'keyword')),'') as keyword from public.workflows w
   join public.workflow_versions v on v.tenant_id=w.tenant_id and v.workflow_id=w.id and v.number=w.published
   where w.tenant_id=e.tenant_id and w.enabled and v.graph->'trigger'->>'type'=e.kind and (e.workflow_id is null or w.id=e.workflow_id)
   and (e.kind<>'stage' or v.graph->'trigger'->>'stage'=(select p.id::text from public.pipeline_stages p join public.leads l on l.tenant_id=p.tenant_id and l.stage=p.name where l.tenant_id=e.tenant_id and l.id=e.lead_id))
   and (e.kind<>'tag' or lower(btrim(v.graph->'trigger'->>'tag'))=e.body)
   and (e.kind<>'inbound' or nullif(btrim(v.graph->'trigger'->>'keyword'),'') is null or strpos(lower(e.body),lower(btrim(v.graph->'trigger'->>'keyword')))>0)
   and (e.lead_id is null or crm_fake.member_sees(e.tenant_id,e.lead_id,w.created_by))
   and (e.lead_id is not null or exists(select from public.memberships m where m.tenant_id=e.tenant_id and m.user_id=w.created_by and m.active and m.role='owner'))
   order by (nullif(btrim(v.graph->'trigger'->>'keyword'),'') is null),w.created_at,w.id loop
   -- A general welcome runs once a day for each conversation.
   continue when e.kind='inbound' and f.keyword is null and exists(select from crm_fake.runs r where r.tenant_id=e.tenant_id
     and r.workflow_id=f.id and r.thread_id=e.thread_id and r.started_at>clock_timestamp()-interval '24 hours');
   new_run:=gen_random_uuid();
   verdict:=crm_fake.reserve(e.tenant_id,'automation',new_run,1);
   if verdict='reserved' then perform crm_fake.resolve_capacity(e.tenant_id,'automation',new_run,'settled'); end if;
   -- A second automation never talks over one already running in the conversation.
   insert into crm_fake.runs(tenant_id,id,workflow_id,number,event_id,lead_id,thread_id,state,reason)
   values(e.tenant_id,new_run,f.id,f.published,e.id,e.lead_id,case when current_run is null then e.thread_id end,
     case when verdict='reserved' then 'ready' else 'stopped' end,case when verdict<>'reserved' then 'limit' end);
   return case when verdict='reserved' then 'started' else 'limit' end;
 end loop;
 return 'ignored';
end $function$;
CREATE OR REPLACE FUNCTION public.merge_leads(workspace uuid, keep uuid, versions jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare kept public.leads; other public.leads; ids uuid[]; differs text;
begin
 perform public.require_workspace_owner(workspace);
 perform 1 from crm_fake.numbers where tenant_id=workspace order by phone for update;
 if keep is null or versions is null or jsonb_typeof(versions)<>'object' or not versions?keep::text then raise invalid_parameter_value; end if;
 select array_agg(k::uuid order by k::uuid) into ids from jsonb_object_keys(versions) k;
 if cardinality(ids) not between 2 and 20 then raise invalid_parameter_value; end if;
 perform 1 from public.leads where tenant_id=workspace and id=any(ids) order by id for update;
 if (select count(*) from public.leads l where l.tenant_id=workspace and l.id=any(ids) and l.version::text=versions->>l.id::text)<>cardinality(ids)
 then raise exception 'refresh_required'; end if;
 select * into kept from public.leads where tenant_id=workspace and id=keep;
 if kept.phone is null or exists(select from public.leads l where l.tenant_id=workspace and l.id=any(ids) and l.phone is distinct from kept.phone)
 then raise invalid_parameter_value; end if;
 perform set_config('crm.merging',keep::text,true);
 for other in select * from public.leads where tenant_id=workspace and id=any(ids) and id<>keep order by created_at,id loop
   update public.lead_activity set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update public.deals set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update public.tasks set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update public.consent_events set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.threads set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.recipients set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.runs set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.outbound_intents set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.automation_events set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   -- The kept lead's own values win and empty ones are filled in. Values that differ are written to its activity.
   select concat_ws('; ',case when other.stage<>l.stage then 'Stage: '||other.stage end,case when other.source<>l.source then 'Source: '||other.source end,
     (select string_agg(f.label||': '||case other.details->>f.id::text when 'true' then 'Yes' when 'false' then 'No' else other.details->>f.id::text end,'; ' order by f.position,f.id)
      from public.lead_fields f where f.tenant_id=workspace and other.details->>f.id::text<>'' and l.details->>f.id::text<>'' and other.details->f.id::text<>l.details->f.id::text))
   into differs from public.leads l where l.tenant_id=workspace and l.id=keep;
   update public.leads l set source=coalesce(l.source,other.source),details=other.details||(select coalesce(jsonb_object_agg(d.key,d.value),'{}') from jsonb_each(l.details) d where d.value not in ('null','""')),
     tags=(select coalesce(array_agg(t order by t),'{}') from (select distinct t from unnest(l.tags||other.tags) t limit 20) x)
   where l.tenant_id=workspace and l.id=keep;
   delete from public.leads where tenant_id=workspace and id=other.id;
   -- Stops an old request from bringing the merged record back.
   insert into crm_fake.erased_leads(tenant_id,lead_id,actor) values(workspace,other.id,auth.uid());
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,keep,auth.uid(),'details',left('Merged with duplicate: '||other.name||case when differs<>'' then E'\nIt also had: '||differs else '' end,2000));
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),keep,'duplicate lead merged');
 end loop;
 update public.leads set version=version+1 where tenant_id=workspace and id=keep;
 perform set_config('crm.merging','',true);
end $function$;
CREATE OR REPLACE FUNCTION public.erase_lead(workspace uuid, lead uuid, expected integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l public.leads;
begin
 perform public.require_workspace_owner(workspace);
 perform 1 from crm_fake.numbers where tenant_id=workspace order by phone for update;
 if exists(select from crm_fake.erased_leads e where e.tenant_id=workspace and e.lead_id=lead) then return; end if;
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
 delete from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead;
 delete from crm_fake.webhook_deliveries d where d.tenant_id=workspace and d.payload->'data'->>'lead_id'=lead::text;
 delete from public.consent_events e where e.tenant_id=workspace and e.lead_id=lead;
 delete from public.deals d where d.tenant_id=workspace and d.lead_id=lead;
 delete from public.tasks t where t.tenant_id=workspace and t.lead_id=lead;
 delete from public.lead_activity a where a.tenant_id=workspace and a.lead_id=lead;
 delete from public.leads x where x.tenant_id=workspace and x.id=lead;
 perform set_config('crm.erasing','',true);
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),lead,'lead erased');
end $function$;
-- A weaker lock on the workspace row: others may still finish writing records that point to it.
CREATE OR REPLACE FUNCTION public.close_workspace(workspace uuid, typed text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.tenants; item record;
begin
 perform public.require_workspace_owner(workspace);
 perform 1 from crm_fake.numbers where tenant_id=workspace order by phone for update;
 select * into t from public.tenants where id=workspace for no key update;
 if t.closed_at is not null then return; end if;
 if typed is null or btrim(typed)<>btrim(t.name) then raise invalid_parameter_value; end if;
 update public.workflows set enabled=false,version=version+1 where tenant_id=workspace and enabled;
 update crm_fake.runs set state='stopped',reason='workspace_closed' where tenant_id=workspace and state in ('ready','waiting','asking');
 update public.campaigns set state='cancelled',version=version+1 where tenant_id=workspace and state in ('scheduled','running','paused');
 update crm_fake.recipients set state='cancelled',reason='workspace_closed' where tenant_id=workspace and state='pending';
 update crm_fake.webhooks set enabled=false where tenant_id=workspace;
 update public.api_keys set revoked_at=clock_timestamp() where tenant_id=workspace and revoked_at is null;
 update public.agent_invites set cancelled_at=clock_timestamp() where tenant_id=workspace and consumed_at is null and cancelled_at is null;
 for item in select id from crm_fake.outbound_intents where tenant_id=workspace and state='queued' order by id for update loop
   if crm_fake.resolve_capacity(workspace,'outbound',item.id,'released')<>'released' then raise exception 'reservation_mismatch'; end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=workspace and id=item.id;
 end loop;
 update public.tenants set closed_at=clock_timestamp(),paused_members=(select coalesce(array_agg(m.user_id),'{}') from public.memberships m
   where m.tenant_id=workspace and m.active and m.role<>'owner') where id=workspace;
 update public.memberships set active=false where tenant_id=workspace and active and role<>'owner';
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'workspace closed');
end $function$;
-- A campaign confirmed in the same moment as the closing never starts.
CREATE OR REPLACE FUNCTION crm_fake.begin_recipient(w uuid, r uuid)
 RETURNS TABLE(token uuid, outcome text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare item crm_fake.recipients; c public.campaigns; problem text;
begin
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'capacity_requires_read_committed'; end if;
 -- Same lock as replies, so an opt-out being received is seen before this send.
 perform 1 from crm_fake.numbers where tenant_id=w and enabled order by phone for update;
 if not found or exists(select from public.tenants t where t.id=w and t.closed_at is not null) then return query select null::uuid,'waiting'; return; end if;
 select p.* into c from public.campaigns p join crm_fake.recipients q on q.tenant_id=p.tenant_id and q.campaign_id=p.id
 where q.tenant_id=w and q.id=r for update of p;
 select * into item from crm_fake.recipients where tenant_id=w and id=r for update;
 if not found or item.state<>'pending' or c.state not in ('scheduled','running') or c.scheduled_at>clock_timestamp() then
   return query select null::uuid,'waiting'; return;
 end if;
 problem:=case when not exists(select from public.leads l where l.tenant_id=w and l.id=item.lead_id and l.phone=item.phone) then 'phone_changed'
   when public.consent_state(w,item.lead_id)='stopped' then 'opted_out'
   when public.consent_state(w,item.lead_id)<>'granted' then 'no_consent'
   when not crm_fake.member_sees(w,item.lead_id,c.created_by) then 'access_changed'
   when not exists(select from public.templates t where t.tenant_id=w and t.id=c.template_id and t.state='approved') then 'template_unavailable' end;
 if problem is not null then
   update crm_fake.recipients set state='skipped',reason=problem where tenant_id=w and id=r;
   return query select null::uuid,'skipped'; return;
 end if;
 perform pg_advisory_xact_lock(7021,hashtext('outbound'));
 if crm_fake.campaign_units(w)<1 or crm_fake.reserve(w,'outbound',r,1)<>'reserved' then
   return query select null::uuid,'limit'; return;
 end if;
 token:=gen_random_uuid(); outcome:='sending';
 update crm_fake.recipients set state='sending',attempt=token,started_at=clock_timestamp() where tenant_id=w and id=r;
 update public.campaigns set state='running' where tenant_id=w and id=c.id and state='scheduled';
 return next;
end $function$;
-- Erasing looks up every automation of a chat. Renaming a stage and the board look up every lead of a stage.
create index runs_chat on crm_fake.runs(tenant_id,thread_id) where thread_id is not null;
create index leads_stage on public.leads(tenant_id,stage);
revoke all on all functions in schema crm_fake from public,anon,authenticated;
