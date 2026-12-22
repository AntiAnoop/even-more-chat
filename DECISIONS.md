# Architecture and product decision index

Canonical summary and decision meaning in docs/BUILD_BRIEF.md. Decisions are founder directions or recommended defaults; any material change must be recorded and reviewed as indicated.

| ADR | Status | Decision |
|---|---|---|
| 001 | Confirmed direction | Universal WhatsApp CRM India-first, native Android/iOS plus responsive web, owner-first onboarding |
| 002 | Confirmed direction | All standard features free; fair use based on measured resources; enterprise later |
| 003 | Confirmed direction | Customer owns/pays Meta; optional direct customer-funded AI; no platform wallet/markup/paid feature packs |
| 004 | Recommended architecture adopted | Supabase + existing VPS workers, shared TypeScript monorepo; queue Postgres first |
| 005 | Mandatory reliability/security | Tenant RLS + assigned scopes, durable ACK/dedup/leases, unknown send holds; no blind resend |
| 006 | Recommended defaults pending measurement | Five initial approved customers, conservative capacity settings & free-tier controls, INR 2–3k budget ceiling no auto spend |
| 007 | Confirmed direction | Public demo/manual live business approval, official Meta connection, templates eligible approved/import or custom review |
| 008 | Confirmed direction | Deterministic automation launch, optional protected business FAQ AI later, no general-purpose AI |
| 009 | Recommended process | GitHub private durable memory, AGENTS/CLAUDE shared instructions, local mocks + proven gates before live |

For a new ADR create docs/adr/NNN-short-title.md from template.md, state supersession and update canonical spec if necessary. No unreviewed business-model/ownership/security/cost change; implementation defaults can adapt based on tests.

## Current checkpoint supersedes baseline
P1A local checks passed. P1B and P1C partial. SQLite supports synthetic inbox commands and PGlite tests separate Postgres policies without Docker. See HANDOFF.md and AUDIT.md for evidence and release blockers.
P1B uses opt-in loopback Supabase public keys and no persistent login. Expo 58 bundled versions and pinned overrides resolve the baseline audit. Re-evaluate plist, esbuild and minimatch overrides on upgrades. Do not use local auto-confirm on hosted systems.
PR #2 uses local Mailpit for confirmations, manual agent codes bound to the confirmed address, Expo SecureStore for native refresh tokens and memory-only web sessions.
Local pilot assumption: one normalized team identifier per membership and 20 invitations per issuer per rolling ten minutes. Cancellation counts toward the burst limit. Neither is a commercial entitlement.
