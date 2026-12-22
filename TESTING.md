# Testing and release evidence

No application tests yet, except prior simulated HTML prototype logic checks. Establish actual test commands in P1A, then record environment and outcomes. Never claim an unrun test passed. Canonical criteria in docs/BUILD_BRIEF.md section 18.

| Test | Required evidence before related release |
|---|---|
| SEC-01/02/03 | two tenants and different counsellor assignments: ID guessing/search/export/storage/realtime/job denial; role/invite/revoke and claim race |
| SEC-04/05 | signatures/replay, callback state, malicious file, SSRF, secrets/log/build checks |
| MSG-01..05 | duplicate inbound, commit failure no ack, out-of-order status, worker kill/lease theft/unknown send, opt-out/window/template/token race |
| CRM-01/02 | consent not invented, CSV mapping/dedupe and invalids, custom field/pipeline migration/assignment concurrency |
| CMP-01/02 | snapshot/quote, critical/human lanes during large mock bulk, cancel/opt-out before dispatch, no blind retries |
| AUT/BOT-01 | graph bounds, immutable versions, dedup step and delayed resume, human takeover/serialized session |
| CAP-01/02 | 100 concurrent intents 10 remaining max 10; commit/release/unknown across windows, signup burst waitlist, quota/forecast no monetary gate/auto-upgrade |
| COST-01 | provider observations distinct from accepted unit, unknown balance/currency/rates and quote expiry, owner check not verified payment; no platform wallet |
| INT-01/02 | Lead Ads dedup and verified scope/mapping, consent, scoped tokens/hooks/SSRF |
| MOB-01..04 | Android and iOS real devices, secure auth/revoke, offline retry, app foreground, push/deep links, accessibility, external billing link policy/deletion |
| OPS-01..03 | DB/VPS failure and queue alert, isolated encrypted restore, deletion tombstone/media/credential recovery, reconcile external side effects |
| AI-01+ (later) | injection, tenant isolation, grounded FAQ, human handoff, cost/limit/failure, no platform paid fallback |

## Planned command groups (commands not created yet)
- root deterministic lint/typecheck/unit/contract tests, build web and native typecheck.
- local Supabase migration/seed/RLS SQL tests with explicit local environment guard.
- fake Meta signature/status/timeout/retry/capacity integration and load/crash test.
- Web Playwright, native Maestro + physical device tests; CI no live credentials.
- Backup/restore in isolated synthetic environment with verification.
- Approved live provider test only after explicit authorization, no broadcast campaigns.

After P1A replace proposed commands with exact root script names and prerequisites. Log evidence in PROGRESS and relevant docs/evidence (sanitized). Include environment/date, agent, commit, command/exit/result, failed/skipped/not run, related test IDs. Do not disable failing tests.

## Current checkpoint supersedes baseline
P1A local checks passed. P1B and P1C partial. SQLite supports synthetic inbox commands and PGlite tests separate Postgres policies without Docker. See HANDOFF.md and AUDIT.md for evidence and release blockers.
Evidence: https://github.com/AntiAnoop/whatsapp-crm/actions/runs/51071271336 passed. See README for local test commands.
PR #2 integration evidence https://github.com/AntiAnoop/whatsapp-crm/actions/runs/51073663150. See README for manual owner and agent checks.
Run node tests/browser.cjs with Chrome installed and port 5173 free. The isolated 360px owner smoke test uses mocked API responses. CI separately verifies real local Auth and SQL.
tests/access.test.ts applies the full migration chain. tests/local-auth.mjs verifies role changes on an existing account. Browser smoke covers lead, team and history tabs.
The local-auth.mjs integration also starts Vite on 127.0.0.1:5173 and headless Chrome. Close any existing development server on that port before the isolated test. No real credentials are required.
Chrome smoke tests advance the clock and toggle network state. Isolated session tests simulate a rejected MFA response and retry with Supabase.
P1C run npm run fake:ingest twice. Two runs produced two committed events and two jobs from 20 signed requests. npm run check covers replay, queue rollback, conflicting payloads and HTTP failures.
See docs/queue-recovery.md for trusted isolated PGlite restore, duplicate replay, damaged archives, missing scheduler records and opt-out integrity checks.
