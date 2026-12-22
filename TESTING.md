# Testing and release evidence

Never claim an unrun test passed. Canonical criteria are in docs/BUILD_BRIEF.md section 18.

## Commands

| Command | Covers | Needs |
|---|---|---|
| `npm run check` | Types, all Node tests including SQL policies on embedded PostgreSQL, web build | Node, installed packages |
| `node tests/browser.cjs` | Signed-in screens at 360px with a mocked API | Chrome or CHROME_PATH, port 5173 free |
| `node tests/demo-browser.mjs` | Real app and real SQL together as agent, owner and analyst, phone and desktop | Chrome or CHROME_PATH, ports 5173 and 54321 free |
| `npm run demo` | Try the signed-in app by hand with made-up accounts. No Docker | Ports 5173 and 54321 free |
| `npx expo export --platform android --platform ios` | Mobile bundles only, not a device test | Installed packages |
| `node tests/local-auth.mjs` | Real local Supabase login, roles, inbox and revocation | Docker and LOCAL_ANON_KEY; runs in CI |
| `bash tests/capacity-ci.sh` | Quota under parallel PostgreSQL sessions | CI only |
| `npm run fake:ingest`, `fake:worker`, `fake:reply` | Command-line simulator | Port 4782 free |
| `npm run fake:dispatch` | Simulated sending for signed-in replies | Local Supabase stack running |

The CRM checks workflow runs these on every pull request, apart from the simulator commands. See docs/queue-recovery.md for the restore drill.

## Required evidence before release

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
