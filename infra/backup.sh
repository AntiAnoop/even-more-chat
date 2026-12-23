#!/bin/sh
# An encrypted copy of the database every six hours. This server cannot open its own backups: the key is kept elsewhere.
# Signed-in sessions, one-time codes and sign-in logs are left out.
set -euo pipefail
umask 077
export PGPASSWORD="$(cat "${BACKUP_PASSWORD_FILE:-/run/secrets/backup_database_password}")"
case "$BACKUP_PUBLIC_KEY" in age1*) ;; *) echo 'BACKUP_PUBLIC_KEY must start with age1'; exit 1;; esac
every=${BACKUP_EVERY_SECONDS:-21600}
once() (
  set -e
  name="crm-$(date -u +%Y%m%dT%H%M%SZ).dump.age"
  rm -f /backups/*.part
  pg_dump -Fc -n public -n crm_fake -n auth -n supabase_migrations \
    --exclude-table-data='auth.(sessions|refresh_tokens|mfa_amr_claims|mfa_challenges|one_time_tokens|flow_state|audit_log_entries|saml_relay_states|oauth_*)' \
    | age -r "$BACKUP_PUBLIC_KEY" -o "/backups/$name.part"
  [ "$(wc -c < "/backups/$name.part")" -gt 10000 ]
  mv "/backups/$name.part" "/backups/$name"
  (cd /backups && sha256sum "$name" > "$name.sha256")
  psql -qX -v ON_ERROR_STOP=1 -c "select crm_fake.report_service('backup')" > /dev/null
  echo "backup finished: $name"
)
# Everything for seven days, then the first one of each Sunday until it is five weeks old.
tidy() {
  now=$(date -u +%s); kept=''
  for file in $(ls /backups/crm-*.dump.age 2>/dev/null | sort); do
    day=$(basename "$file" | cut -c5-12); age=$(( (now - $(date -u -D %Y%m%d -d "$day" +%s)) / 86400 ))
    [ "$age" -le 7 ] && continue
    if [ "$age" -le 35 ] && [ "$(date -u -D %Y%m%d -d "$day" +%u)" = 7 ] && [ "$day" != "$kept" ]; then kept=$day; continue; fi
    rm -f "$file" "$file.sha256"
  done
}
if [ "${1:-}" = once ]; then once; exit; fi
if [ "${1:-}" = tidy ]; then tidy; exit; fi
trap 'exit 0' TERM INT
while :; do
  # A new shell, because inside an "if" a function would carry on after an error.
  if sh "$0" once; then tidy; rest=$every; else echo 'backup failed, trying again in ten minutes'; rest=600; fi
  sleep "$rest" & wait $!
done
