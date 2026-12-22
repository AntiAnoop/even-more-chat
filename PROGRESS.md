# Progress ledger — update after each work session

Baseline 22 Dec 2026. Documentation handoff pack created; repository code, provider setup, test infrastructure and production deployment not yet created/verified by this pack.

| Phase/task | State | Evidence / blocker |
|---|---|---|
| Product decisions v1.4 | Documented | docs/BUILD_BRIEF.md consolidates superseding decisions |
| Responsive demo v1.3 | Prototype only | docs/historical/v1.3-demo.html; prior mock DOM tests/syntax passed; visual/browser and physical native not verified |
| P0 external feasibility | Not verified | actual permission/account proof, UPI/INR status, VPS inventory/store tests missing |
| P1A | Not started | Next safe task; inspect actual Git repo and version/tool compatibility |
| P1B, P1C | Not started | Blocked on local foundation |
| P2–P8 | Not started | See ROADMAP; no real sends, native builds, provider payments or launch |

Statuses: not started / in progress / implemented-unverified / tested-local / verified-staging / approved-live / blocked. A mock UI is not a production feature. Record actual validation.

## Append after each session

Date / agent / task / branch:
- Changes and requirement:
- Actual validation command + outcome, evidence path:
- Failed/not run and why:
- Remaining risk / needed approval:
- Next task:

## Current checkpoint supersedes baseline
P1A local checks passed. P1B and P1C partial. SQLite supports synthetic inbox commands and PGlite tests separate Postgres policies without Docker. See HANDOFF.md and AUDIT.md for evidence and release blockers.
P1B partial. Run 51071271336 passed all checks including local Supabase sign-up, sign-in, tenant isolation and owner-only requests. No live credentials or devices used.
P1B team slice. PR #2. GitHub run 51073663150 passed isolated Mailpit confirmation, sign-in, session renewal, invitation concurrency and revocation. Shared client interaction testing remains open.
P1B access slice adds owner, agent, manager and analyst scopes, stage concurrency and team audit tests. See HANDOFF.md.
Owner reassignment UI and migration 005 tested on embedded PostgreSQL. See HANDOFF.md and PR checks.
P1B owner TOTP step-up implemented for local Supabase. See HANDOFF.md for limits and CI evidence.
P1B revision-based grant invalidation implemented. See HANDOFF.md for the isolated Realtime test.
P1B foreground subscription lifecycle and isolated browser tests for revocation and returning owner verification. Check PR evidence.
P1B session safety implemented. See HANDOFF.md and PR checks for verification limits.
P1B native session restore tests passed locally for rate limits, network errors, locked storage, rotation and expired credentials. Proceed to safe P1C work after CI.
P1C fake inbound receipt and durable queue insertion implemented locally. Processing, quota, restore and authenticated inbox integration remain pending.
P1C local worker passed lease recovery, stale token denial, transaction rollback and out-of-order opt-out tests.
P1C local worker now isolates processing errors, limits retries and reports unresolved opt-outs. See tests/retry.test.ts.
P1C migration 011 rotates eligible workspaces within priority classes. tests/fair.test.ts verifies five tenants across two rounds, opt-out preemption, delayed jobs and lease recovery.
P1C synthetic restore drill passed locally. Hosted data, media, secret recovery and offsite backup verification remain pending.
P1C quota tests passed locally for 100 serialized requests, limits, duplicate keys, ambiguous outcomes, settlement, release and restricted access. Separate PostgreSQL session test pending CI.
P1C quota concurrency passed in CI with 100 requests and exactly 10 reservations. Local synthetic reply tests cover atomic rollback, duplicate keys, opt-outs, crash holds and late confirmation. No live adapter.
P1C fake provider passed local lost confirmation, rejection, timeout, database restore and repeat invocation checks.
P1C shared screens passed mock browser checks. Database tests cover pending opt-outs, tenant separation, MFA, assignment changes, team boundaries and revocation. Physical device checks outstanding.
Inbox and Usage passed PR18 CI. Populated fixture verifies synthetic previews and held units locally. Authenticated Chrome checks pending.
