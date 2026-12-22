-- Only confirmed email identities can read CRM data or create a demo.
create function public.verified_member() returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select from auth.users where id=auth.uid() and email_confirmed_at is not null)
$$;
revoke all on function public.verified_member() from public, anon;
grant execute on function public.verified_member() to authenticated;
create policy verified on public.memberships as restrictive for select to authenticated
 using ((select public.verified_member()));
alter table public.tenants add column activation text not null default 'demo'
 check (activation in ('demo','requested'));
create function public.create_workspace(workspace_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  workspace uuid := gen_random_uuid();
begin
  if not public.verified_member() then raise insufficient_privilege; end if;
  if workspace_name is null or length(btrim(workspace_name)) not between 1 and 80
    or workspace_name ~ '[[:cntrl:]]' then raise invalid_parameter_value; end if;
  insert into public.tenants(id,name) values(workspace,btrim(workspace_name));
  insert into public.memberships(tenant_id,user_id,role) values(workspace,actor,'owner');
  return workspace;
end $$;
create function public.request_activation(workspace uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.verified_member() then raise insufficient_privilege; end if;
  perform 1 from public.memberships where tenant_id=workspace and user_id=auth.uid()
    and active and role='owner' for update;
  if not found then raise insufficient_privilege; end if;
  update public.tenants set activation='requested' where id=workspace;
end $$;
revoke all on function public.create_workspace(text),public.request_activation(uuid) from public, anon;
grant execute on function public.create_workspace(text),public.request_activation(uuid) to authenticated;