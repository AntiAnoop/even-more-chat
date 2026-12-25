# Testing and release evidence

Never claim an unrun test passed. Canonical criteria are in docs/BUILD_BRIEF.md section 18.

## Commands

| Command | Covers | Needs |
|---|---|---|
| `npm run check` | Types, all Node tests including SQL policies on embedded PostgreSQL, web build | Node, installed packages |
| `node tests/browser.cjs` | Signed-in screens at 360px with a mocked API | Chrome or CHROME_PATH |
| `node --test tests/demo-*.mjs` | Real app and real SQL together, phone and desktop. One file per feature | Chrome or CHROME_PATH |
| `node tests/scale.mjs 5000` | Times the main screens with that many leads and 15 times as many messages. Run by hand after changing a list or report | Nothing |
| `npm run demo` | Try the signed-in app by hand with made-up accounts. No Docker | Ports 5173 and 54321 free |
| `npx expo export --platform android --platform ios` | Mobile bundles only, not a device test | Installed packages |
| `bash tests/phone.sh` | The Android test app on an emulator: first alone in airplane mode, including a large photo, then with the demo on a computer. GitHub runs it on `phone/…` branches | Android SDK on Linux and crm-test-all.apk |
| `node tests/local-auth.mjs` | Real local Supabase login, roles, inbox, revocation and account recovery | Docker and LOCAL_ANON_KEY; runs in CI |
| `node --test tests/at-once.mjs` | Many people and workers at the same moment, connections cut half way, a workspace closing, and in CI a backup taken meanwhile and restored | A PostgreSQL 17 server on this computer (`AT_ONCE_URL`); runs in CI. It makes and removes its own databases |
| `node tests/launch/rehearsal.mjs` | The server package on a throw-away machine: HTTPS sign-up, outages, encrypted backup, restore into an empty project | CI only |
| `bash tests/capacity-ci.sh` | Quota under parallel PostgreSQL sessions | CI only |
| `npm run fake:ingest`, `fake:worker`, `fake:reply` | Command-line simulator | Port 4782 free |
| `npm run fake:dispatch` | Simulated sending for signed-in replies | Local Supabase stack running |

The CRM checks workflow runs these on every pull request, apart from the simulator commands. See docs/queue-recovery.md for the restore drill.

Browser tests start through `tests/app.mjs`. They pick free ports, so they can run side by side and beside `npm run demo`. Add a new `tests/demo-<feature>.mjs` for each feature.

`tests/isolation.test.ts` finds every function a signed-in person can call and tries it as another customer, a removed member and an analyst. A new argument name needs a value in its `real` list. It also sends broken and hostile input to every argument; a new argument type needs values in `odd`.

The embedded database handles one request at a time. Anything about two people or workers at once belongs in `tests/at-once.mjs`.

`tests/meta.test.ts` uses made-up answers. It proves the format code, not a connection to Meta.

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

## D2 practice volume

Open More > Usage. Select 1,000,000 and Provider outage. Expect 900,000 queued, 50,000 blocked and 50,000 unconfirmed. Slow delivery shows 500,000 sent only. The model scales fixed counts per hundred, consumes no quota and generates no traffic. Run node --test tests/volume.test.ts for all 15 combinations.

Run node tests/queue-load.mjs 10000 from the repository root (also accepts 100 and 1000). It installs the full demo schema in memory, adds five synthetic workspaces, queues inbound events and drains batches of 100 with one worker. Assertions cover first-batch fairness, outstanding counts, processing errors and final distribution. Times include local checks and exclude database setup, networks, concurrent workers and UI rendering.

D3 · Run node --test --test-concurrency=2 tests/practice-link.test.ts tests/say.test.ts tests/demo-shop.mjs tests/demo-ad-welcome.mjs. In Orders or an enabled Meta ad form, deny, allow, simulate, revoke, allow and replay without leaving the screen. Expect one added item. Existing quick samples remain separate.

C1 visits · npm run check passed locally before the last two tests. Run node --test tests/visits.test.ts tests/shop-automation.test.ts tests/isolation.test.ts tests/sections.test.ts for scheduling, reminder suppression, stale confirmation cancellation, privacy and roles. Run node --test --test-concurrency=2 tests/demo-visit*.mjs tests/demo-sections.mjs tests/demo-hindi-words.mjs for calendar and booking, phone and desktop, dark theme, sections and language. GitHub runs tests/at-once.mjs against disposable PostgreSQL. Six simultaneous bookings must produce one winner and five VS001 refusals.

PR 79 · npm run check passed 261 tests and built the web app. After the buyer confirmation update, TypeScript and node --test --test-concurrency=2 tests/say.test.ts tests/demo-bookings.mjs tests/demo-properties.mjs passed. Use Leads > Mira Example > Track a flat booking in a practice workspace with available flats. Verify cancellation, negotiation, one booked unit, read-only analyst view and Hindi labels. PostgreSQL retries are checked separately in tests/at-once.mjs.

PR 79 cleanup regression · node --test --test-concurrency=2 tests/properties.test.ts tests/visits.test.ts tests/workspace-data.test.ts passed 18 tests. Covers normal refusal, closure grace period, booked inventory, planned visits and preservation of another workspace.
