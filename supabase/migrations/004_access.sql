alter table public.memberships drop constraint memberships_role_check;
alter table public.memberships add constraint memberships_role_check check(role in ('owner','agent','manager','analyst'));
alter table public.memberships add column team text check(team is null or team ~ '^[a-z0-9][a-z0-9_-]{0,39}$');
alter table public.memberships add constraint scoped_team check(role not in ('manager','analyst') or team is not null);

create table public.access_history(
 tenant_id uuid not null references public.tenants(id), id uuid not null default gen_random_uuid(),
 occurred_at timestamptz not null default clock_timestamp(), actor uuid not null,
 subject uuid not null, event text not null, previous_role text, assigned_role text,
 previous_team text, assigned_team text, primary key(tenant_id,id)
);
create index history_time on public.access_history(tenant_id,occurred_at desc);
alter table public.access_history enable row level security;
revoke all on public.access_history from public,anon,authenticated;
grant select on public.access_history to authenticated;
create policy owner_history on public.access_history for select to authenticated using(
 exists(select from public.memberships m where m.tenant_id=access_history.tenant_id and m.user_id=auth.uid() and m.active and m.role='owner'));

alter table public.agent_invites add column created_at timestamptz not null default now();
create index invite_frequency on public.agent_invites(issuer,created_at);
create function public.limit_invites() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(new.issuer::text,911));
 if (select count(*) from public.agent_invites where issuer=new.issuer and created_at>clock_timestamp()-interval '10 minutes')>=20
 then raise exception 'invite_rate_limited' using errcode='P0001'; end if;
 return new;
end $$;
create trigger invitation_limit before insert on public.agent_invites for each row execute function public.limit_invites();

create function public.log_access() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='memberships' then
  insert into public.access_history(tenant_id,actor,subject,event,previous_role,assigned_role,previous_team,assigned_team)
  values(new.tenant_id,auth.uid(),new.user_id,case when not new.active then 'access revoked'
   when tg_op='INSERT' or not old.active then 'access granted' else 'scope changed' end,
   old.role,new.role,old.team,new.team);
 elsif tg_table_name='tenants' then
  insert into public.access_history(tenant_id,actor,subject,event) values(new.id,auth.uid(),new.id,'review requested');
 else
  insert into public.access_history(tenant_id,actor,subject,event) values(new.tenant_id,auth.uid(),new.id,
    case when tg_op='INSERT' then 'invitation created' when new.cancelled_at is not null then 'invitation cancelled' else 'invitation accepted' end);
 end if;
 return new;
end $$;
create trigger membership_log after insert or update of role,team,active on public.memberships for each row execute function public.log_access();
create trigger invitation_log after insert or update of consumed_at,cancelled_at on public.agent_invites for each row execute function public.log_access();
create trigger request_log after update of activation on public.tenants for each row when(old.activation is distinct from new.activation) execute function public.log_access();
revoke all on function public.log_access(),public.limit_invites() from public,anon,authenticated;

create function public.set_access(workspace uuid,target uuid,new_role text,team_name text) returns void
language plpgsql security definer set search_path='' as $$
declare scope text:=nullif(lower(btrim(team_name)),'');
begin
 perform public.require_workspace_owner(workspace);
 if new_role is null or new_role not in ('agent','manager','analyst') or (scope is null and new_role<>'agent')
 then raise invalid_parameter_value; end if;
 update public.memberships set role=new_role,team=scope where tenant_id=workspace and user_id=target and active and role<>'owner';
 if not found then raise insufficient_privilege; end if;
end $$;

create function public.member_scopes(workspace uuid)
returns table(member_id uuid,address text,member_role text,team_name text)
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return query select m.user_id,u.email::text,m.role,m.team from public.memberships m join auth.users u on u.id=m.user_id
 where m.tenant_id=workspace and m.active and m.role<>'owner' order by u.email;
end $$;

-- Revocation always resets old roles and team grants before any future rejoin.
create or replace function public.remove_agent(workspace uuid,target uuid,pending boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 if pending then
   update public.agent_invites set cancelled_at=now() where tenant_id=workspace and id=target
    and cancelled_at is null and consumed_at is null;
 else
   update public.memberships set active=false,role='agent',team=null where tenant_id=workspace and user_id=target and role<>'owner' and active;
 end if;
 if not found then raise insufficient_privilege; end if;
 if not pending then update public.leads set assigned=null where tenant_id=workspace and assigned=target; end if;
end $$;

create function public.visible_lead(workspace uuid,assignee uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select public.verified_member() and exists(
 select from public.memberships viewer
 where viewer.user_id=auth.uid() and viewer.active and viewer.tenant_id=workspace and
 (viewer.role='owner' or (viewer.role='agent' and viewer.user_id=assignee)
 or (viewer.role in ('manager','analyst') and exists(
 select from public.memberships ass where ass.tenant_id=workspace and ass.user_id=assignee and ass.active and ass.team=viewer.team))))
$$;
drop policy scoped on public.leads;
create policy scoped on public.leads for select to authenticated using(public.visible_lead(tenant_id,assigned));
create index leads_scope on public.leads(tenant_id,assigned);
revoke all on function public.set_access(uuid,uuid,text,text),public.member_scopes(uuid),public.visible_lead(uuid,uuid) from public,anon;
grant execute on function public.set_access(uuid,uuid,text,text),public.member_scopes(uuid),public.visible_lead(uuid,uuid) to authenticated;
alter table public.leads add column stage text not null default 'New' check(stage in ('New','Contacted','Qualified','Closed'));
alter table public.leads add column version integer not null default 0;
create function public.create_lead(workspace uuid,lead_name text,assignee uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare lead_id uuid:=gen_random_uuid();
begin
 perform public.require_workspace_owner(workspace);
 if lead_name is null or length(btrim(lead_name)) not between 1 and 100 or lead_name ~ '[[:cntrl:]]'
 then raise invalid_parameter_value; end if;
 perform 1 from public.memberships where tenant_id=workspace and user_id=assignee and role='agent' and active for share;
 if not found then raise insufficient_privilege; end if;
 insert into public.leads(tenant_id,id,name,assigned) values(workspace,lead_id,btrim(lead_name),assignee);
 return lead_id;
end $$;
create function public.move_lead(workspace uuid,lead_id uuid,expected integer,next_stage text) returns void
language plpgsql security definer set search_path='' as $$
declare agent uuid; actor_role text;
begin
 select role into actor_role from public.memberships where tenant_id=workspace and user_id=auth.uid() and active for share;
 if not found or actor_role='analyst' then raise insufficient_privilege; end if;
 select assigned into agent from public.leads where tenant_id=workspace and id=lead_id;
 if not found then raise insufficient_privilege; end if;
 perform 1 from public.memberships where tenant_id=workspace and user_id=agent for share;
 if not public.visible_lead(workspace,agent) then raise insufficient_privilege; end if;
 update public.leads set stage=next_stage,version=version+1 where tenant_id=workspace and id=lead_id and version=expected and assigned is not distinct from agent;
 if not found then raise exception 'refresh_required'; end if;
end $$;
revoke all on function public.create_lead(uuid,text,uuid),public.move_lead(uuid,uuid,integer,text) from public,anon;
grant execute on function public.create_lead(uuid,text,uuid),public.move_lead(uuid,uuid,integer,text) to authenticated;
