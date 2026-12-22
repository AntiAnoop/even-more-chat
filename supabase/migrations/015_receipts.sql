-- Local provider simulator only. No client access or message bodies.
alter table crm_fake.outbound_intents add unique (tenant_id,id,attempt);
create table crm_fake.receipts(
 tenant_id uuid not null, intent_id uuid not null, attempt uuid primary key,
 outcome text not null check(outcome in ('sent','cancelled')),
 recorded_at timestamptz not null default clock_timestamp(),
 foreign key(tenant_id,intent_id,attempt) references crm_fake.outbound_intents(tenant_id,id,attempt)
);
alter table crm_fake.receipts enable row level security;
revoke all on crm_fake.receipts from public,anon,authenticated;
