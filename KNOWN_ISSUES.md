# Known issues and open gates

| ID | Severity | State | Resolution |
|---|---|---|---|
| K-001 | Critical | Open | Actual official Meta Tech Provider / App Review / Embedded Signup direct customer billing eligibility not proven; P0 evidence & owner-approved test |
| K-002 | High | Open | Indian Meta UPI and status/balance API account-specific not verified; no fallback invented; verify INR and rate version |
| K-003 | High | Open | Template library/coexistence/migration and Lead Ads actual permissions unverified |
| K-004 | Critical | Open | VPS existing capacity, security, backup route and free tier limits unmeasured; inventory/restore test/admission |
| K-005 | High | Open | Apple/Google distribution, external provider payment links and real OS device tests not confirmed; review before live |
| K-006 | Medium | Open | Responsive HTML demo visually not verified due missing browser runtime in previous environment; sample UX only, not native app |
| K-007 | High | Open | Privacy/legal review, terms, region, retention and store disclosures not completed |
| K-008 | Medium | Open | Brand name Relay is placeholder; owner to decide public identity later |
| K-009 | High | Deferred | AI provider actual account payment/UPI and WhatsApp/data terms; verify later; AI disabled |
| K-010 | High | Open | No Git repo, compatible tooling, source code, CI/deployment or provider credentials verified in this pack |

Append issues with reproduction, affected requirement, evidence, severity, owner, workaround, next action and status; no PII.

## Current checkpoint supersedes baseline
P1A local checks passed. P1B and P1C partial. SQLite supports synthetic inbox commands and PGlite tests separate Postgres policies without Docker. See HANDOFF.md and AUDIT.md for evidence and release blockers.
GitHub returned 403 for private branch protection. Manual PR review required. Mobile sessions are memory-only, local email is auto-confirmed, and the synthetic inbox is separate.
PR #2 supersedes local auto-confirm and memory-only native limitations. Device verification, realtime invalidation, invitation throttling and expanded roles remain open.
