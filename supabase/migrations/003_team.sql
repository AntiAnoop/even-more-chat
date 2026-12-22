create table public.agent_invites(
 tenant_id uuid not null references public.tenants(id),
 id uuid not null default gen_random_uuid(),
 issuer uuid not null, email text not null, digest bytea not null unique,
 expires_at timestamptz not null default now()+interval '24 hours',
 consumed_at timestamptz, cancelled_at timestamptz,
 primary key(tenant_id,id),
 foreign key(tenant_id,issuer) references public.memberships(tenant_id,user_id)
);
alter table public.agent_invites enable row level security;
revoke all on public.agent_invites from public,anon,authenticated;

create function public.require_workspace_owner(workspace uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 perform 1 from public.memberships where tenant_id=workspace and user_id=auth.uid()
   and role='owner' and active for update;
 if not found then raise insufficient_privilege; end if;
end $$;
revoke all on function public.require_workspace_owner(uuid) from public,anon,authenticated;

create function public.invite_agent(workspace uuid, recipient text) returns text
language plpgsql security definer set search_path='' as $$
declare
 target text:=lower(btrim(recipient));
 code text:=gen_random_uuid()::text;
begin
 perform public.require_workspace_owner(workspace);
 if target is null or length(target)>254 or target !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
 then raise invalid_parameter_value; end if;
 if exists(select from public.memberships m join auth.users u on u.id=m.user_id
   where m.tenant_id=workspace and m.active and lower(u.email)=target)
 then raise invalid_parameter_value; end if;
 update public.agent_invites set cancelled_at=now() where tenant_id=workspace and email=target
   and consumed_at is null and cancelled_at is null;
 insert into public.agent_invites(tenant_id,issuer,email,digest)
 values(workspace,auth.uid(),target,sha256(convert_to(code,'UTF8')));
 return code;
end $$;

create function public.join_workspace(code text) returns uuid
language plpgsql security definer set search_path='' as $$
declare
 invitation public.agent_invites;
 actor uuid:=auth.uid();
begin
 select * into invitation from public.agent_invites i where i.digest=sha256(convert_to(code,'UTF8'))
   and i.consumed_at is null and i.cancelled_at is null
   and exists(select from auth.users u where u.id=actor and u.email_confirmed_at is not null and lower(u.email)=i.email)
   for update;
 if not found or invitation.expires_at<=clock_timestamp() then raise insufficient_privilege; end if;
 perform 1 from public.memberships where tenant_id=invitation.tenant_id and user_id=invitation.issuer
   and role='owner' and active for share nowait;
 if not found then raise insufficient_privilege; end if;
 insert into public.memberships(tenant_id,user_id,role) values(invitation.tenant_id,actor,'agent')
 on conflict(tenant_id,user_id) do update set active=true
 where memberships.role='agent' and not memberships.active;
 if not found then raise insufficient_privilege; end if;
 update public.agent_invites set consumed_at=now() where digest=invitation.digest;
 return invitation.tenant_id;
end $$;

create function public.team_roster(workspace uuid)
returns table(member_id uuid,address text,pending boolean)
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return query select m.user_id,u.email::text,false from public.memberships m join auth.users u on u.id=m.user_id
 where m.tenant_id=workspace and m.active and m.role='agent'
 union all select i.id,i.email,true from public.agent_invites i where i.tenant_id=workspace
 and i.cancelled_at is null and i.consumed_at is null and i.expires_at>now();
end $$;

create function public.remove_agent(workspace uuid, target uuid, pending boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 if pending then
   update public.agent_invites set cancelled_at=now() where tenant_id=workspace and id=target
    and cancelled_at is null and consumed_at is null;
 else
   update public.memberships set active=false where tenant_id=workspace and user_id=target and role='agent' and active;
 end if;
 if not found then raise insufficient_privilege; end if;
end $$;
revoke all on function public.invite_agent(uuid,text), public.join_workspace(text), public.team_roster(uuid), public.remove_agent(uuid,uuid,boolean) from public,anon;
grant execute on function public.invite_agent(uuid,text), public.join_workspace(text), public.team_roster(uuid), public.remove_agent(uuid,uuid,boolean) to authenticated;