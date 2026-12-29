-- R2. Administrator-only report for an isolated practice restore.
-- No phone numbers or message bodies. A zero count never authorizes release.
begin transaction isolation level repeatable read read only;
do $$
begin
 if not exists(select from pg_catalog.pg_namespace where nspname='crm_restore_hold' and nspowner=current_user::regrole)
   or exists(select from pg_catalog.pg_namespace where nspname='crm_restore_incomplete')
 then raise exception 'completed_restore_hold_required'; end if;
end $$;
with pending as (
 select tenant_id,'reply' as kind,state from crm_fake.outbound_intents
 where state in ('queued','sending','unknown')
 union all
 select tenant_id,'campaign',state from crm_fake.recipients
 where state in ('pending','sending','unknown')
)
select tenant_id,kind,state,count(*) as items from pending
group by tenant_id,kind,state order by tenant_id,kind,state;
commit;
