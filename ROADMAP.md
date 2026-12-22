# Roadmap — actual execution checkpoints

Order is dependency-driven, not one giant build prompt or guaranteed public date. Local P1 can proceed while P0 external checks are pending; no real account/customer launch without P0 and applicable gates. Estimates roughly 5–7 months at 4–6h/day, subject to available time and reviews.

| ID | Goal | Gate/exit |
|---|---|---|
| P0 | Official provider and infra evidence | Tech Provider/embedded signup/current permissions, direct customer liability, INR/UPI eligibility, template library/coexistence, Lead Ads, Apple/Google policy/fees, VPS/free quotas. Owner approves real/test/spend actions. |
| P1A | Repo and reproducible foundation | Pinned compatible tools, shared packages, Expo+web+worker minimal shells, mock adapter + actual local check, CI plan/scripts, synthetic setup. Verify second-machine reproducibility. |
| P1B | Tenancy and auth | M001 + RLS/grants, auth/demo/approval, native/web route and two-tenant security tests. |
| P1C | Durable mock messaging and usage | M002/M004/M005 targeted, signed fake events, leases, intents/atomic quota, unknown outcome, basic shared Inbox/Usage, restore drill. |
| P2 | Official connection and messaging | P0 permissions, approved test asset and charge acknowledgment, verified inbound/outbound, templates and provider observations/quote, native push/auth, reconnect and crash tests. |
| P3 | CRM/consent/team | M003, pipelines/custom fields/assigned scopes/import/export, consent/suppression, web/native daily work. |
| P4 | Campaigns/automation/bots | M006, consent and immutable quote/snapshot, bounded bulk, workflow versions and simulator/steps, human takeover, quota fairness. |
| P5 | Integrations and reporting | M007/M008, approved Lead Ads/CSV/API/hooks, cost evidence/usage, privacy, analytics, account health. |
| P6 | Full launch | private pilot headroom, backup restore, approved operational/security/privacy/store/distribution, Android+iOS real devices, all initial standard modules. |
| P7 | Later AI | M009, business support only customer-owned documented model, privacy and token guard, human suggestions/FAQ handoff, no platform costs. |
| P8 | Enterprise later | measured cost, capacity, separate contracts/review and approved funding, no removal of free standard features. |

See docs/BUILD_BRIEF.md sections 18–21 for detailed acceptance gates. Track statuses in PROGRESS, not by rewriting the roadmap. Each task has testable vertical functionality, failure states, permission and docs.

## Concrete first issue: P1A-01
- Inspect and integrate starter docs with actual repo, don't overwrite existing changes.
- Check local tooling and current compatible versions, record ADR.
- Create minimal pnpm/TS workspace, native + responsive web + worker packages and shared contracts. Add honest health/shell and fake provider interface with test. Use Expo development-build path, not web wrapper.
- Establish local-only configuration, environment guard, synthetic fixture and one root check script, CI checks feasible on available free resources.
- Run actual install/check/build where available, record commands/missing tooling, no claims of install or native build until verified. Next issue P1B auth/RLS, then P1C durable.
