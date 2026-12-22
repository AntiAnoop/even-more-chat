#!/usr/bin/env bash
set -euo pipefail
[[ "$GITHUB_ACTIONS" == true ]]
db() {
  docker exec supabase_db_crm-local psql -XAtq -U postgres -d postgres -v ON_ERROR_STOP=1 -c "$1"
}
export -f db
export tenant="$(db 'select gen_random_uuid()')"
db "insert into public.tenants(id,name) values('$tenant','Synthetic capacity test');
    insert into crm_fake.capacity_policy values('automation',now(),10,10)"
request() { db "select crm_fake.reserve('$tenant','automation',gen_random_uuid(),1)"; }
export -f request
results=$(seq 100 | xargs -P 10 -n 1 bash -c request)
[[ $(grep -cx reserved <<< "$results") == 10 ]]
[[ $(grep -cx global_limit <<< "$results") == 90 ]]
[[ $(db "select count(*) from crm_fake.reservations where tenant_id='$tenant'") == 10 ]]
[[ $(db "select count(*) from crm_fake.quota_windows where resource='automation' and reserved=10 and (tenant_id is null or tenant_id='$tenant')") == 2 ]]
