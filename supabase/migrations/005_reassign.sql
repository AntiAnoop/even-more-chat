-- Owner-only transfer. Keep the old and new identifiers out of public lead responses.
alter table public.access_history add column from_member uuid, add column to_member uuid;

create function public.record_transfer() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 new.version:=old.version+1;
 insert into public.access_history(tenant_id,actor,subject,event,from_member,to_member)
 values(new.tenant_id,auth.uid(),new.id,
 case when new.assigned is null then 'lead unassigned' else 'lead assigned' end,old.assigned,new.assigned);
 return new;
end $$;
revoke all on function public.record_transfer() from public,anon,authenticated;
create trigger lead_transfer before update of assigned on public.leads
 for each row when(old.assigned is distinct from new.assigned) execute function public.record_transfer();

create function public.assign_lead(workspace uuid,lead_id uuid,expected integer,assignee uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 if assignee is not null then
   perform 1 from public.memberships where tenant_id=workspace and user_id=assignee and active and role='agent' for share;
   if not found then raise insufficient_privilege; end if;
 end if;
 update public.leads set assigned=assignee where tenant_id=workspace and id=lead_id
   and version=expected and assigned is distinct from assignee;
 if not found then raise exception 'refresh_required'; end if;
end $$;
revoke all on function public.assign_lead(uuid,uuid,integer,uuid) from public,anon;
grant execute on function public.assign_lead(uuid,uuid,integer,uuid) to authenticated;