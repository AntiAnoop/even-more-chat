-- Deleting your own account, and a read-only database role for backups.
-- Notes and history keep a random ID that no longer leads to a person. An owner closes the workspace first, so that no
-- workspace is left without anybody who can open it.
create function public.delete_my_account(typed text) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); address text; w uuid;
begin
 if me is null or not public.verified_member() then raise insufficient_privilege; end if;
 -- The usual order: an automation holds the phone line while it gives somebody a lead.
 perform 1 from crm_fake.numbers n where n.tenant_id in (select m.tenant_id from public.memberships m where m.user_id=me) order by n.tenant_id,n.phone for update;
 select lower(u.email) into address from auth.users u where u.id=me for update;
 if address is null or lower(btrim(coalesce(typed,'')))<>address then raise invalid_parameter_value; end if;
 if exists(select from crm_fake.operators o where o.user_id=me) then raise exception 'operator_account'; end if;
 if exists(select from public.memberships m where m.user_id=me and m.role='owner') then raise exception 'close_workspace_first'; end if;
 for w in select m.tenant_id from public.memberships m where m.user_id=me order by m.tenant_id loop
   update public.tenants set paused_members=array_remove(paused_members,me) where id=w and me=any(paused_members);
   update public.memberships set active=false where tenant_id=w and user_id=me and active;
   update public.leads set assigned=null where tenant_id=w and assigned=me;
 end loop;
 delete from public.agent_invites i where i.issuer=me or lower(i.email)=address;
 delete from public.memberships m where m.user_id=me;
 -- Sessions, sign-in methods and recovery codes go with it.
 delete from auth.users u where u.id=me;
end $$;
revoke all on function public.delete_my_account(text) from public,anon;
grant execute on function public.delete_my_account(text) to authenticated;

-- Can read everything and change nothing except the time of the last backup. Cannot sign in until it gets a password.
do $$ begin
 if not exists(select from pg_catalog.pg_roles where rolname='crm_backup') then create role crm_backup nologin bypassrls; end if;
end $$;
grant pg_read_all_data to crm_backup;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
grant execute on function crm_fake.report_service(text,text) to crm_backup;
