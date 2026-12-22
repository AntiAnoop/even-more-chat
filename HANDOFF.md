# P1B · Confirmed accounts and agent access

Private AntiAnoop/whatsapp-crm PR #2 from feature/p1b-team to develop. Base 572062e. Check the PR for current CI and merge status. No production or provider actions.

- Local Supabase now requires email confirmation. Mailpit at 127.0.0.1:54324 intercepts synthetic confirmations. tests/local-auth.mjs exercises unconfirmed denial, link confirmation, sign-in, token refresh, role scopes, concurrent acceptance and revocation. Docker unavailable on Windows here. Run this integration in GitHub Actions.
- supabase/migrations/003_team.sql adds email-bound agent codes stored as digests, owner roster and cancellation/revocation. No self-service promotion. SQL policies tested in PGlite. Use forward migrations. Reverting the clients does not undo memberships.
- shared/Root.tsx and mobile/index.tsx add active workspace selection, team controls, in-memory web sessions and native SecureStore refresh tokens. Sign-out, selection and foreground transitions clear cached team data. Revocation rejects subsequent server requests. No realtime invalidation yet.
- Local npm run check passed with six tests, native Android/iOS JS exports succeeded and pnpm audit reported zero advisories. No interactive device or browser validation. The SQLite inbox is still a standalone synthetic demo.
- Next work: add team-scoped manager and analyst policies, invitation rate limits, immutable access audit events, verified device session and revocation tests. Require MFA before live owner operations. Keep inbox integration behind these checks.Chrome smoke test passed at 360px with a mocked API. Real device interactions still need verification. Isolated Supabase integration passed in run 51073663150.

## P1B access slice, based on 60a93fb

Feature branch feature/p1b-access. Check GitHub for PR status. Migration 004_access.sql adds role and team scoping, client-read-only owner audit history, invitation burst control and lead creation and versioned stage updates. shared/Access.tsx and shared/Root.tsx expose these tools in both clients. SQL and browser tests extended. Local npm run check passed seven tests and the web build. node tests/browser.cjs passed at 360px with mock responses. Check PR CI for native exports and Supabase integration. Deploy migration before clients in isolated development only. Older clients cannot parse new roles. Avoid downgrading while manager or analyst memberships exist.

Remaining: step-up MFA for owner access, realtime invalidation, stable cursor pagination, unassigned lead reassignment, more granular team permissions, and durable authenticated messaging. The demo inbox remains separate. Use forward migrations. No customer data or paid resources.

## P1B lead transfer, based on 81d37eb

Feature branch feature/p1b-reassign. Migration 005_reassign.sql allows owners to assign, transfer and unassign leads. A trigger increments the version and writes history for transfers, including revocation. shared/Access.tsx includes the editor. tests/access.test.ts verifies old and new access, stale edits, revoked agents and audit rows. tests/browser.cjs checks the narrow-screen editor with mock data. tests/local-auth.mjs checks unassignment, denied reads and version conflicts on Supabase. Seven tests and web build passed locally. Chrome smoke passed after clarifying action labels. Verify CI before merging. Apply 005 before enabling the new controls.

Next P1B: implement owner MFA enrollment and step-up in the isolated Supabase stack. Keep work scoped to P1B. No production or live messaging. For scheduled sessions log start and result in ../work/p1b-runs.log before ending the run. If local Docker is unavailable use GitHub Actions for disposable integration testing.

## P1B owner verification, based on defd9fb

Scheduled run started 2026-12-22 14:31 UTC. Branch feature/p1b-mfa. Local stack uses TOTP in supabase/config.toml. Migration 006 checks the signed assurance claim for accounts owning an active workspace. The first demo creation is allowed after email confirmation. Subsequent CRM access requires aal2 for the owner account across all memberships. shared/StepUp.tsx and shared/Root.tsx present setup and verification. The key is displayed during setup and must stay private. No factor reset or recovery workflow yet. Only synthetic accounts.

Seven local tests, Chrome mock and web build passed. tests/access.test.ts denies missing assurance. tests/local-auth.mjs checks enrollment and verification with a synthetic authenticator in CI. See PR status before merging. Next work: test returning-owner challenges, clear stale data on grant changes, add private invalidations. Stay in P1B.

## P1B access changes, based on b928ee0

Scheduled run started 2026-12-22 14:37 UTC. Branch feature/p1b-revoke. Migration 007 updates a per-user random revision when workspace access changes or a lead leaves an assignment. RLS restricts it to its subject. Only user ID and revision are published. Existing authorization checks remain authoritative. shared/signals.ts and Root.tsx clear stale views on revision changes and recheck on reconnect and once a minute. Manual refresh restores authorized views. Use migration before clients. CI now starts local Realtime. Local npm run check passed 8 tests and web build. Mock Chrome smoke passed. Verify isolated Realtime delivery in the PR.

Next P1B work: verify returning-owner MFA in a new session, test stale views in a browser against the isolated stack, and bound background activity across tabs. Avoid deploying to hosted environments.
Initial CI 51084910379 observed a changed SQL revision without a websocket event. Use postgres_changes_options.wait so SUBSCRIBED indicates replication readiness before the test revokes access.

## P1B returning sessions, based on 23b2733

Scheduled run started 2026-12-22 14:48 UTC. Branch feature/p1b-session-tests. shared/Root.tsx pauses access subscriptions and revision checks in hidden tabs and background apps. tests/session-browser.mjs uses disposable local identities from tests/local-auth.mjs in separate Chrome contexts. It exercises a visible lead disappearing on revocation and returning owner verification using an existing factor, then checks sign-out. Credentials and generated codes remain in memory. Requires local Supabase, Chrome, and port 5173 available. npm run check (8 tests and web), syntax checks and mock Chrome passed locally. Check PR CI for integration evidence.

Next: test MFA challenge failure handling, idle cleanup and offline resume. Add explicit recovery guidance for local test users. Do not enable hosted enrollment or live provider actions.

## P1B session safety, based on 102637b

Scheduled run 2026-12-22 14:54 UTC on feature/p1b-session-safety. shared/Root.tsx clears visible workspace state after 15 inactive minutes, pauses access watchers on browser offline and refreshes on reconnect. shared/StepUp.tsx hides the setup secret after two minutes, on submitting or leaving the foreground. A pending challenge can still be completed after switching to an authenticator. The idle shield does not invalidate the session. tests/browser.cjs passes a simulated clock jump and Chrome offline/online cycle. tests/session-browser.mjs injects one failed verification response then retries through local Supabase. Local npm run check passed 8 tests and web build. Check PR CI for integration and native exports.

Next P1B: protect native refresh-token restoration from transient network errors and test recoverable session transitions. Native device testing and account recovery still outstanding. No live activation.

## P1B native restore, based on 73dae97

Scheduled run resumed 2026-12-22 15:15 UTC. User directed continued development beyond Phase 1 with one-minute progress updates. This supersedes previous P1B-only instructions. Keep existing safety and live approval gates.

shared/restore.ts, shared/Root.tsx and tests/restore.test.ts preserve the native saved session on transient failures and expose explicit retry. Known invalid refresh credentials are removed. Local npm run check passed ten tests. Chrome smoke passed. Physical device and secure storage failure paths still need device verification. Check PR #9 before proceeding. After merge start P1C with signed synthetic webhook ingestion, durable deduplication and ten-replay tests. No live provider actions. Continue other feasible work when external gates remain.
PR9 merged c1e64ab. P1C feature/p1c-ingest underway. Migration 008, server/fake-hook.ts and tests/ingest.test.ts pass focused replay and rollback checks. Next wire bounded loopback HTTP endpoint with isolated local storage and run npm run check before PR.
P1C loopback files in feature/p1c-ingest. npm run fake:ingest replays one signed event ten times on 127.0.0.1:4782 and persists under ignored local-data/fake-messages. Next add HTTP failure tests, README and PR.
P1C feature/p1c-ingest ready for CI. All 12 tests and web build passed. tests/hook-http.test.ts verifies chunked size limits, invalid signatures, host and origin checks, malformed JSON, failure and retry. Next verify PR then add lease tokens, expired claim recovery and durable idempotent processing for queued text and opt-outs. Keep fake-only.

## P1C local worker, based on a9c8d62

PR10 passed and merged. Branch feature/p1c-worker. Migration 009, server/drain.ts, server/local-hook.ts and tests/worker.test.ts implement synthetic claim and finish with 30-second leases and priority opt-outs. npm run fake:worker processed two persisted events on the first run and zero on the second. Both reported two messages, zero pending. npm run check passed 13 tests and web build. Check PR before merging. Next: bounded retries, lease renewal, failed-job visibility and fair tenant scheduling. No live workloads.
PR11 merged at 2ef19b7. Branch feature/p1c-retry integrates migration 010, drain.ts and tests/retry.test.ts. Next check ../retrycheck.log, run fake:worker against the persisted queue, document failures and submit PR.
P1C retry verification passed 15 tests and the web build. Persisted fake worker reopened two messages with zero pending, failed or expired. Next verify PR and add tenant fairness within priority classes. Preserve opt-out priority, including downstream suppression while quarantined.
PR12 merged bd331f1. P1C fairness draft on feature/p1c-fairness. Verify npm run check and fake:worker then submit PR. Isolated PGlite dump and restore probe passed for a single test row. A real queue restore drill is still pending.
Fair scheduling passed all 16 tests and web build. Existing database upgraded via fake:worker, two messages preserved, zero pending or failed. Verify PR and next add an isolated restore drill for completed, queued and leased jobs while retaining opt-outs and deduplication. Multi-process lock contention still needs validation.
PR13 merged fe892c9. P1C feature/p1c-restore includes server/snapshot.ts, tests/queue-restore.test.ts and docs/queue-recovery.md. Local check passed 17 tests and web build. This is a trusted embedded queue drill only. Next verify CI and implement atomic tenant/global quota windows, reservation idempotency and a 100-request capacity test before synthetic outbound dispatch. Keep unresolved opt-outs blocking.
PR14 merged 8c64014. P1C feature/p1c-capacity adds migration 012 for synthetic UTC quotas, idempotent reservations and unknown holds. Requires READ COMMITTED. Local check passed 18 tests and web build. Verify tests/capacity-ci.sh on isolated PostgreSQL in Actions before merge. Next add durable outbound intents with atomic reservation and opt-out checks. No external sends.
PR15 merged dc0ec70 after PostgreSQL contention passed. P1C feature/p1c-replies adds trusted synthetic SQL only (013 and 014). Local check passed 20 tests and web build. Verify CI before merge. Next integrate fake provider worker with durable attempts and reconcile unknown outcomes. Client authorization, revocation checks, inbox and usage UI remain pending. Keep client access disabled.
PR16 merged 4778f95. P1C feature/p1c-provider adds local synthetic receipt reconciliation and npm run fake:reply. Local check passed 21 tests and web build. Verified ingest and two replies across processes. Verify CI before merge. Next implement authenticated read access for Inbox and Usage with tenant, assignment and revocation tests. Keep outbound client access blocked.
PR17 merged 00c69c2. P1C feature/p1c-inbox adds migration 016 and shared read-only Inbox and owner Usage. Local check passed 21 tests, web build and 360px browser. Verify CI including PostgREST and mobile exports. Next add a synthetic authenticated fixture for populated UI checks. Client sending remains disabled.
PR18 merged 31761a8. P1C feature/p1c-demo-fixture adds populated isolated Auth/browser coverage. Fixture SQL passed embedded tests. Verify CI before merge. Prioritize a demonstrable offline simulator and bounded synthetic volumes per user. Keep client credentials, live Meta, onboarding and spending disabled. Track P0 and live P2 gates separately.
