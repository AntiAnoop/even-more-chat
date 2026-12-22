-- The people who run this CRM approve new workspaces. They see names and counts, never what is inside.
-- Both tables are in the private schema, so no app user can reach them. Operators are added by direct SQL only, see docs/api.md.
create table crm_fake.operators(user_id uuid primary key references auth.users(id) on delete cascade,added_at timestamptz not null default clock_timestamp());
create table crm_fake.operator_log(
 tenant_id uuid not null references public.tenants(id), seq bigint generated always as identity, actor uuid not null,
 decision text not null check(decision in ('approve','decline','restrict','lift')), reason text check(length(reason)<=300),
 at timestamptz not null default clock_timestamp(), primary key(tenant_id,seq), check((decision in ('decline','restrict'))=(reason is not null)));
create index operator_log_recent on crm_fake.operator_log(at desc);
alter table crm_fake.operators enable row level security;
alter table crm_fake.operator_log enable row level security;
revoke all on crm_fake.operators,crm_fake.operator_log from public,anon,authenticated;
create trigger operator_log_immutable before update or delete on crm_fake.operator_log for each row execute function public.keep_history();

alter table public.tenants drop constraint tenants_activation_check,
 add constraint tenants_activation_check check(activation in ('demo','requested','approved','declined','restricted')),
 add column requested_at timestamptz, add column review integer not null default 0;
-- Earlier requests have no recorded time. Their history entry does.
update public.tenants t set requested_at=coalesce((select max(h.occurred_at) from public.access_history h where h.tenant_id=t.id and h.event='review requested'),clock_timestamp()) where t.activation='requested';
-- Decisions write their own history entry, with the reason.
drop trigger request_log on public.tenants;
create trigger request_log after update of activation on public.tenants for each row when(old.activation is distinct from new.activation and new.activation='requested') execute function public.log_access();

-- As 006, and operators need two-step verification too, even without a workspace of their own.
create or replace function public.owner_step_up() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(auth.jwt()->>'aal','') <> 'aal2'
 and (exists(select from public.memberships where user_id=auth.uid() and active and role='owner')
   or exists(select from crm_fake.operators where user_id=auth.uid()))
$$;
create function public.is_operator() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(auth.jwt()->>'aal','')='aal2' and exists(select from crm_fake.operators o join auth.users u on u.id=o.user_id
   where o.user_id=auth.uid() and u.email_confirmed_at is not null)
$$;
-- A paused workspace keeps its place, and so does a closed one until it is deleted, because it can be reopened.
create function crm_fake.places_left() returns integer language sql stable set search_path='' as $$
 select greatest(0,5-count(*))::integer from public.tenants where activation in ('approved','restricted')
$$;

-- As 002. A declined workspace can ask again. A repeated request changes nothing.
create or replace function public.request_activation(workspace uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.verified_member() then raise insufficient_privilege; end if;
  perform 1 from public.memberships where tenant_id=workspace and user_id=auth.uid()
    and active and role='owner' for update;
  if not found then raise insufficient_privilege; end if;
  update public.tenants set activation='requested',requested_at=clock_timestamp(),review=review+1 where id=workspace and activation in ('demo','declined');
  if not found and not exists(select from public.tenants where id=workspace and activation='requested') then raise exception 'refresh_required'; end if;
end $$;
-- The owner's view of the latest decision.
create function public.workspace_review(workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return (select jsonb_build_object('state',t.activation,'reason',case when t.activation in ('declined','restricted') then
   (select g.reason from crm_fake.operator_log g where g.tenant_id=t.id order by g.seq desc limit 1) end) from public.tenants t where t.id=workspace);
end $$;

-- Counts only. Never customer names, numbers, message text or the e-mail address of a member.
create function public.operator_queue() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_operator() then raise insufficient_privilege; end if;
 return jsonb_build_object('places',crm_fake.places_left(),
  'items',(select coalesce(jsonb_agg(to_jsonb(x) order by x.state<>'requested',x.requested_at,x.id),'[]') from (
    select t.id,t.name,t.activation as state,t.review as version,t.requested_at,t.closed_at is not null as closed,
     (select count(*) from public.memberships m where m.tenant_id=t.id and m.active) as members,
     (select count(*) from public.leads l where l.tenant_id=t.id) as leads,
     (select count(*) from crm_fake.inbound i where i.tenant_id=t.id)+(select count(*) from crm_fake.outbound_intents o where o.tenant_id=t.id)
       +(select count(*) from crm_fake.recipients r where r.tenant_id=t.id and r.attempt is not null) as messages,
     (select count(*) from crm_fake.outbound_intents o where o.tenant_id=t.id and o.state='unknown')
       +(select count(*) from crm_fake.recipients r where r.tenant_id=t.id and r.state='unknown') as held,
     (select count(*) from crm_fake.jobs j where j.tenant_id=t.id and j.finished_at is null and (j.failed_at is not null or j.queued_at<clock_timestamp()-interval '5 minutes')) as stuck
    from public.tenants t where t.activation in ('approved','restricted')
      -- Many requests must never hide a workspace that may need a pause.
      or t.id in (select q.id from public.tenants q where q.activation='requested' order by q.requested_at,q.id limit 100)) x),
  'recent',(select coalesce(jsonb_agg(to_jsonb(y) order by y.at desc),'[]') from (
    select t.id||'-'||g.seq as id,t.name,g.decision,g.reason,g.at,g.actor=auth.uid() as mine
    from crm_fake.operator_log g join public.tenants t on t.id=g.tenant_id order by g.at desc limit 20) y));
end $$;

-- Lock order: operators' lock, numbers, campaigns, automations, workspace, then waiting replies.
create function public.decide_workspace(workspace uuid,decision text,reason text,expected integer) returns void
language plpgsql security definer set search_path='' as $$
declare t public.tenants; item record; why text:=nullif(btrim(reason),''); goal text; needs text;
begin
 if not public.is_operator() then raise insufficient_privilege; end if;
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'capacity_requires_read_committed'; end if;
 needs:=case decision when 'approve' then 'requested' when 'decline' then 'requested' when 'restrict' then 'approved' when 'lift' then 'restricted' end;
 goal:=case decision when 'approve' then 'approved' when 'decline' then 'declined' when 'restrict' then 'restricted' when 'lift' then 'approved' end;
 if goal is null or expected is null or (decision in ('decline','restrict') and (why is null or length(why)>300 or why ~ '[[:cntrl:]]')) then raise invalid_parameter_value; end if;
 if decision in ('approve','lift') then why:=null; end if;
 -- One decision at a time, so two operators can never fill the same place.
 perform pg_advisory_xact_lock(7035,0);
 if decision='restrict' then
   -- Waits for a message that is leaving right now. Every later one sees the new state.
   perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
   perform 1 from public.campaigns c where c.tenant_id=workspace and c.state in ('scheduled','running') order by c.id for update;
   perform 1 from public.workflows f where f.tenant_id=workspace and f.enabled order by f.id for update;
 end if;
 select * into t from public.tenants x where x.id=workspace for no key update;
 if not found then raise insufficient_privilege; end if;
 -- A repeated decision after a lost response is a success.
 if t.activation=goal and t.review=expected+1 and exists(select from (select g.actor,g.decision as made,g.reason as said from crm_fake.operator_log g where g.tenant_id=workspace order by g.seq desc limit 1) g
   where g.actor=auth.uid() and g.made=decide_workspace.decision and g.said is not distinct from why) then return; end if;
 if t.activation<>needs or t.review<>expected then raise exception 'refresh_required'; end if;
 if decision='approve' then
   if t.closed_at is not null then raise exception 'workspace_closed' using errcode='55000'; end if;
   if crm_fake.places_left()<1 then raise exception 'no_places_left' using errcode='RS002'; end if;
 end if;
 if decision='restrict' then
   -- Nothing waiting now may leave later. The owner starts campaigns and automations again after the pause.
   update public.campaigns set state='paused',version=version+1 where tenant_id=workspace and state in ('scheduled','running');
   update public.workflows set enabled=false,version=version+1 where tenant_id=workspace and enabled;
   update crm_fake.runs set state='stopped',reason='workspace_restricted' where tenant_id=workspace and state in ('ready','waiting','asking');
   update crm_fake.automation_events e set done_at=clock_timestamp() where (e.tenant_id,e.id) in (
     select v.tenant_id,v.id from crm_fake.automation_events v where v.tenant_id=workspace and v.done_at is null for update skip locked);
   -- A reply locked by the sender is waiting for the number above. It is cancelled there.
   for item in select o.id from crm_fake.outbound_intents o where o.tenant_id=workspace and o.state='queued' order by o.id for update skip locked loop
     if crm_fake.resolve_capacity(workspace,'outbound',item.id,'released')<>'released' then raise exception 'reservation_mismatch'; end if;
     update crm_fake.outbound_intents set state='cancelled' where tenant_id=workspace and id=item.id;
   end loop;
 end if;
 update public.tenants set activation=goal,review=review+1 where id=workspace;
 insert into crm_fake.operator_log(tenant_id,actor,decision,reason) values(workspace,auth.uid(),decision,why);
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),workspace,
  case decision when 'approve' then 'workspace approved' when 'decline' then 'approval declined: '||why when 'restrict' then 'sending paused by operator: '||why else 'sending allowed again by operator' end);
end $$;

-- As 013, and nothing leaves a restricted workspace. Used when a reply is queued and again when it is sent.
create or replace function crm_fake.reply_allowed(w uuid,t uuid) returns boolean
language plpgsql set search_path='' as $$
declare target crm_fake.threads;
begin
 perform 1 from crm_fake.numbers n join crm_fake.threads h using(tenant_id,phone)
 where n.tenant_id=w and h.id=t and n.enabled for update of n;
 if not found then return false; end if;
 if exists(select from public.tenants x where x.id=w and x.activation='restricted') then return false; end if;
 select * into target from crm_fake.threads where tenant_id=w and id=t for share;
 if not found or target.opted_out or target.last_inbound<=clock_timestamp()-interval '24 hours'
   or target.last_inbound>clock_timestamp() then return false; end if;
 return not exists(select from crm_fake.inbound where tenant_id=w and phone=target.phone
   and contact=target.contact and kind='opt_out');
end $$;
-- The lock makes a change that started just before a restriction finish first, so the restriction stops it too.
create function public.refuse_restricted() returns trigger language plpgsql security definer set search_path='' as $$
declare state text;
begin
 select t.activation into state from public.tenants t where t.id=new.tenant_id for share;
 if state='restricted' then raise exception 'workspace_restricted' using errcode='RS001'; end if;
 return new;
end $$;
create trigger unrestricted_only before insert on crm_fake.outbound_intents for each row execute function public.refuse_restricted();
create trigger unrestricted_only before insert or update of state on public.campaigns for each row when(new.state in ('draft','scheduled')) execute function public.refuse_restricted();
create trigger unrestricted_only before insert or update of enabled on public.workflows for each row when(new.enabled) execute function public.refuse_restricted();

revoke all on all functions in schema crm_fake from public,anon,authenticated;
revoke all on function public.refuse_restricted() from public,anon,authenticated;
revoke all on function public.is_operator(),public.operator_queue(),public.decide_workspace(uuid,text,text,integer),public.workspace_review(uuid) from public,anon;
grant execute on function public.is_operator(),public.operator_queue(),public.decide_workspace(uuid,text,text,integer),public.workspace_review(uuid) to authenticated;
