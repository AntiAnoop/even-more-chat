-- First workspace creation establishes ownership. Require step-up for subsequent access.
create index memberships_active_owner on public.memberships(user_id) where active and role='owner';
create function public.owner_step_up() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(auth.jwt()->>'aal','') <> 'aal2'
 and exists(select from public.memberships where user_id=auth.uid() and active and role='owner')
$$;
revoke all on function public.owner_step_up() from public,anon;
grant execute on function public.owner_step_up() to authenticated;

create or replace function public.verified_member() returns boolean
language sql stable security definer set search_path='' as $$
 select not public.owner_step_up() and exists(
   select from auth.users where id=auth.uid() and email_confirmed_at is not null
 )
$$;