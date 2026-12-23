-- An operator can bring a raised daily limit down again, never below the standard one.
create function crm_fake.raised_limits() returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.name,x.workspace,x.resource),'[]') from (
  select t.id as workspace,t.name,l.resource,crm_fake.tenant_units(t.id,p.policy) as "limit",(p.policy).tenant_units as standard
  from crm_fake.workspace_limits l join public.tenants t on t.id=l.tenant_id and t.closed_at is null
  cross join lateral (select c as policy from crm_fake.capacity_policy c where c.resource=l.resource and c.effective_at<=clock_timestamp() order by c.effective_at desc limit 1) p
  where crm_fake.tenant_units(t.id,p.policy)>(p.policy).tenant_units order by t.name,t.id,l.resource limit 100) x
$$;
-- "was" is the limit the operator saw. What is already used or on hold today stays counted.
create function public.lower_limit(workspace uuid,meter text,units integer,was integer) returns void
language plpgsql security definer set search_path='' as $$
declare p crm_fake.capacity_policy; current_units bigint;
begin
 if not public.is_operator() then raise insufficient_privilege; end if;
 perform 1 from public.tenants x where x.id=workspace for share;
 if not found then raise insufficient_privilege; end if;
 if units is null or was is null or units>=was then raise invalid_parameter_value; end if;
 perform 1 from crm_fake.workspace_limits l where l.tenant_id=workspace and l.resource=meter for update;
 select * into p from crm_fake.capacity_policy c where c.resource=meter and c.effective_at<=clock_timestamp() order by c.effective_at desc limit 1;
 if not found or units<p.tenant_units then raise invalid_parameter_value; end if;
 current_units:=crm_fake.tenant_units(workspace,p);
 -- A repeat after a lost response is a success.
 if current_units=units then return; end if;
 if current_units<>was then raise exception 'refresh_required'; end if;
 update crm_fake.workspace_limits l set units=lower_limit.units,set_at=clock_timestamp() where l.tenant_id=workspace and l.resource=meter;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),workspace,
  'daily '||case meter when 'outbound' then 'message' else 'automation' end||' limit lowered to '||units||' by operator');
end $$;
-- As 042, with the limits that can be lowered.
create or replace function public.operator_queue() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_operator() then raise insufficient_privilege; end if;
 return jsonb_build_object('places',crm_fake.places_left(),'health',crm_fake.health(),'limits',crm_fake.open_limits(),'raised',crm_fake.raised_limits(),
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
revoke all on function public.lower_limit(uuid,text,integer,integer) from public,anon;
grant execute on function public.lower_limit(uuid,text,integer,integer) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
