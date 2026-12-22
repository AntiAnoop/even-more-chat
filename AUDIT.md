# v1.4 review and implementation audit

Historical review from the first P1 commits. For current status read PROGRESS.md and KNOWN_ISSUES.md.

Both briefs matched byte for byte (SHA-256 3FB5A93D76E4DF186435DD44BB7200E6E3E495C753B022BF38F91326926B2E82). The 19-file pack supplied planning, agent guidance and an older HTML prototype. It lacked executable application packages, migrations, CI and automated tests. Historical monetization conflicts with v1.4. No wallet, seat pricing or live provider code is included.

## Release blockers

1. Critical isolation gap. The demo is one unauthenticated local SQLite workspace, readable by local processes. Never load personal data. The independent PostgreSQL migration tests SELECT access for owner/agent roles against a simulated auth schema. It does not protect SQLite. Connect verified Supabase identity to tenant-scoped reads, then implement scoped write transactions and test with real JWTs and revoked memberships. Docker was unavailable.
2. High supply-chain risk. Initial full audit found a critical Vite advisory. Updating Vite and Zod cleared the critical finding. Final pnpm audit reported 26 high, 8 moderate and 1 low across the dependency tree. See docs/dependency-audit.json. Review transitive paths and migrate Expo dependencies as a compatible set before shared deployment. Audit counts do not measure exploitability.
3. High messaging risk. Fake replies are atomic local events. There is no webhook, verified consent, session window enforcement, lease queue, reconciliation or quota reservation. A timeout creates a held event and no automatic retry. A manual new command can duplicate content. Implement durable intents and recheck permissions, suppression and capacity at dispatch before any live adapter.
4. Commercial and operational feasibility remains open. Validate Meta onboarding, direct billing, regional payment methods, template permissions and store requirements with authorized evidence. Measure five-tenant traffic, egress, DB growth and independent restore against the INR 2,000–3,000 target. No budget fit or availability guarantee established.
5. Native export proves bundling only. Verify keyboard, small screens, secure storage, reconnect, accessibility and device networking on both platforms. No signed binary, browser interaction test, CI run, or publication.

## Scope

P1A local bootstrap and part of P1B/P1C implemented. Team invitations, full CRM, campaigns, bot flows, integrations, operator console, billing observations and release operations remain on the original roadmap. P0 remains open. P2–P8 are unimplemented. No external account changes or charges.

## P1B update, 22 December 2026

Supersedes the baseline dependency counts. Expo 58 with the SDK React and React Native versions, plus esbuild, minimatch and plist overrides, produced zero reported pnpm audit advisories on a clean install. Recheck overrides with each upgrade. Native exports passed, but Apple build tooling still requires verification. Review docs/dependency-audit.json. The separate Supabase client covers only local test accounts, demo workspace management and activation requests. It does not authorize the synthetic inbox. See HANDOFF.md.
