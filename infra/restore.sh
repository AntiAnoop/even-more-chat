#!/bin/sh
# Puts a backup into a new, empty Supabase project. Refuses a database that already holds the CRM.
# restore.sh <backup file> <file with the private key>. Needs room for the opened backup next to it. The connection comes from PGHOST, PGUSER (the administrator) and so on.
set -euo pipefail
umask 077
run() { psql -qXAt -v ON_ERROR_STOP=1 -c "$1"; }
[ -n "${PGPASSWORD_FILE:-}" ] && export PGPASSWORD="$(cat "$PGPASSWORD_FILE")"
empty=$(run "select to_regclass('public.tenants') is null and (select count(*) from auth.users)=0") || { echo 'No connection to the new database. Nothing was changed.'; exit 1; }
[ "$empty" = t ] || { echo 'This database is not empty. Nothing was changed.'; exit 1; }
work=$(mktemp -d "$(dirname "$1")/open.XXXXXX"); trap 'rm -rf "$work"' EXIT
[ ! -f "$1.sha256" ] || (cd "$(dirname "$1")" && sha256sum -c "$(basename "$1").sha256" > /dev/null) || { echo 'The backup file is damaged.'; exit 1; }
age -d -i "$2" -o "$work/dump" "$1"
pg_restore -l "$work/dump" > "$work/list"
run "create schema crm_restore_incomplete; do \$\$ declare r text; begin foreach r in array array['crm_worker','crm_backup'] loop
  if not exists(select from pg_roles where rolname=r) then execute format('create role %I nologin bypassrls',r); end if; end loop; end \$\$;
  grant pg_read_all_data to crm_backup; create schema if not exists supabase_migrations;
  alter default privileges in schema public revoke all on tables from anon,authenticated,service_role;
  alter default privileges in schema public revoke all on functions from anon,authenticated,service_role;
  alter default privileges in schema public revoke all on sequences from anon,authenticated,service_role"
# The backup names every right that was given. A new project must not add its own on top, so those are off (above).
# People first, then the CRM, which points at them. Supabase has made the tables for people itself.
for table in users identities mfa_factors; do
  grep -E "TABLE DATA auth $table " "$work/list" > "$work/part"
  pg_restore -d "$PGDATABASE" --exit-on-error --single-transaction --data-only -L "$work/part" "$work/dump"
done
grep -vE ' auth | SCHEMA - | (ACL|COMMENT) - SCHEMA |DEFAULT ACL ' "$work/list" > "$work/part"
echo 'create schema crm_fake' | psql -qX -v ON_ERROR_STOP=1
pg_restore -d "$PGDATABASE" --exit-on-error --single-transaction --no-owner -L "$work/part" "$work/dump"
run "grant usage on schema public,crm_fake to crm_worker; grant usage on schema crm_fake to crm_backup;
  alter default privileges in schema public,crm_fake grant select,insert,update,delete on tables to crm_worker;
  alter default privileges in schema crm_fake grant execute on functions to crm_worker;
  alter default privileges in schema public,crm_fake grant usage on sequences to crm_worker;
  delete from crm_fake.service;
  do \$\$ begin if exists(select from pg_publication where pubname='supabase_realtime') then alter publication supabase_realtime add table public.access_signals; end if; end \$\$;
  alter schema crm_restore_incomplete rename to crm_restore_hold;
  notify pgrst,'reload schema'"
echo "Restored $(run 'select count(*) from public.tenants') workspaces and $(run 'select count(*) from auth.users') accounts."
echo 'Worker paused for restore review. Follow docs/LAUNCH.md before starting the worker.'
echo 'Changes made after this backup are missing, also STOP requests and sent messages. See docs/LAUNCH.md before anybody continues.'
