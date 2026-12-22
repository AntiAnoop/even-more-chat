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

# Ten approvals at the same moment fill five places and no more.
export operator="$(db 'select gen_random_uuid()')"
db "insert into auth.users(id,email,email_confirmed_at) values('$operator','operator-ci@example.com',now());
    insert into crm_fake.operators(user_id) values('$operator')"
[[ $(db "select crm_fake.places_left()") == 5 ]]
waiting=$(db "insert into public.tenants(id,name,activation) select gen_random_uuid(),'Synthetic approval '||n,'requested' from generate_series(1,10) n returning id")
approve() { db "select set_config('request.jwt.claims','{\"sub\":\"$operator\",\"aal\":\"aal2\"}',true); select public.decide_workspace('$1','approve',null,0)" > /dev/null 2>&1 || true; }
export -f approve
xargs -P 10 -I{} bash -c 'approve {}' <<< "$waiting"
[[ $(db "select count(*) from public.tenants where activation='approved'") == 5 ]]
[[ $(db "select crm_fake.places_left()") == 0 ]]
