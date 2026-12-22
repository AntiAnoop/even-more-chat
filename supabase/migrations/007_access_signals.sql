-- A user's own opaque revision stays readable after membership removal.
create table public.access_signals(
 user_id uuid primary key references auth.users(id) on delete cascade,
 revision uuid not null default gen_random_uuid()
);
alter table public.access_signals enable row level security;
revoke all on public.access_signals from public,anon,authenticated;
grant select on public.access_signals to authenticated;
create policy own_signal on public.access_signals for select to authenticated
 using(user_id=(select auth.uid()));
insert into public.access_signals(user_id) select distinct user_id from public.memberships;

create function public.signal_access_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 who uuid;
 old_team text;
 new_team text;
begin
 if tg_table_name='memberships' then
   who:=new.user_id;
   old_team:=old.team;
   new_team:=new.team;
 else
   who:=old.assigned;
   select team into old_team from public.memberships where tenant_id=old.tenant_id and user_id=who;
 end if;
 -- Only users who could lose visibility require immediate invalidation.
 insert into public.access_signals(user_id)
 select distinct m.user_id from public.memberships m
 where m.tenant_id=new.tenant_id and
 (m.user_id=who or (m.active and m.role in ('analyst','manager') and m.team in (old_team,new_team)))
 order by m.user_id
 on conflict(user_id) do update set revision=gen_random_uuid();
 return new;
end $$;
revoke all on function public.signal_access_change() from public,anon,authenticated;
create trigger membership_signal after insert or update of active,role,team on public.memberships
 for each row execute function public.signal_access_change();
create trigger assignment_signal after update of assigned on public.leads
 for each row when(old.assigned is distinct from new.assigned and old.assigned is not null)
 execute function public.signal_access_change();

do $$
begin
 if exists(select from pg_publication where pubname='supabase_realtime') then
   alter publication supabase_realtime add table public.access_signals;
 end if;
end $$;