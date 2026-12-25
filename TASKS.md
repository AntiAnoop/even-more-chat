# Even more Chat work queue

Start with [HANDOFF](HANDOFF.md). This queue sets priorities for both Claude and Codex. [PROGRESS](PROGRESS.md) records phase evidence, [KNOWN_ISSUES](KNOWN_ISSUES.md) tracks individual risks and [BUILD_LOG](docs/BUILD_LOG.md) records changes. Use the task IDs in branches, PR descriptions and handoffs. Practice mode is the current target.

## Verified baseline

Through [PR 66](https://github.com/AntiAnoop/even-more-chat/pull/66), practice accounts, inbox, campaigns, CRM, reports, ad leads, shop tools and a practice assistant are available. Android emulator evidence and mobile bundle checks are distinct from physical-device testing. No live provider has been verified.

## Who is working on what

Claim a row before editing. Rules in [AGENTS](AGENTS.md), "Cross-agent handoff". Remove the row when the work is merged.

| Tool | Task and branch | Main files | Migrations | Database functions replaced |
|---|---|---|---|---|
| Claude | C1 real estate, site visits · `feature/c1-visits` | `shared/Properties.tsx`, `shared/Units.tsx`, `shared/LeadUnits.tsx`, `shared/packs.ts`, `shared/Sections.tsx`, new files for visits, bookings and payments | 076 to 084 | 076 replaces `section_list`, `section_use`, `lead_file`, `valid_graph`, `next_event`, `order_part`, `require_order_start`, `valid_template_step`, `template_refusal`, `queue_template` and `end_event_runs`. Earlier: 074 replaced `section_list`, `section_on`, `section_use` and `lead_file`; 075 `finish_attempt` and `finish_recipient` |
| Codex | Free. Suggested next: D3, then D4, D5. They touch other files than C1 | `server/fake-provider.ts`, `shared/Ads.tsx`, `server/assistant.ts` | 085 to 094 | Fill in when claiming |

## Work that can proceed without accounts

| Priority | Task | Status | Completion evidence needed |
|---|---|---|---|
| 1 | R1 · Pause the worker on restore (K-036) | Passed PR 67 | Both restore markers stop work, worker cannot clear them, isolated restore returns 503 until admin release and then recovers |
| 2 | R2 · Reconcile restored data (K-036, K-041) | Inventory passed PR 68. Evidence review passed PR 70. Synthetic replay passed PR 71. PR 69 is a separate draft pending owner decision | Simulate post-backup STOPs, erasures, late ad events, accepted replies and campaigns. Reapply suppressions and deletions. Keep uncertain sends held. Prove repeat recovery never duplicates sends or recreates erased contacts |
| 3 | D1 · Complete workspace exports | Passed PR 72 | Include unlinked chats, paginate, test owner-only access, cross-tenant denial and export before closing. Preserve compatibility with existing readers |
| 4 | D2 · Demonstrate volume and failures (K-032) | In review | Bring the volume demo into the current signed-in app, cover outage and slow delivery, check small screens. Measure the actual queue separately across five synthetic workspaces |
| 5 | D3 · Practice onboarding and integrations (K-003, K-045) | Ready | Exercise fake connection, permission denial, revocation, reconnection, ad and shop replay with duplicate IDs. No external traffic |
| 6 | D4 · Improve practice assistant (K-042 to K-044) | Ready | Compare against recorded question sets, test urgent handoff, bound PDF processing and check no unsafe auto-replies |
| 7 | D5 · Finish practice UX (K-018, K-023, K-030, K-031) | Ready | Exercise interrupted edits, version compatibility and scheduling limits. Document Hindi review needs and remaining device checks |
| Now | C0 · Categories and sections | Passed PR 74. See [CATEGORIES](docs/CATEGORIES.md) and [ADR 014](docs/adr/014-categories.md) | Category saved, menu follows it, + page, existing workspaces keep everything, hidden sections refuse new records on the server |
| Now | C1 · Real estate | Claude · feature/c1-properties. Properties (projects, towers, flats, holds) built and tested local. Next: site visits, bookings, payments in practice, offers, brochure files and the visit-to-booking report | Works end to end with made-up data on phone and computer, in both languages, and is shown to the owner piece by piece |
| After C1 | C2 to C6 · Own sections, education, D2C, clinics and salon, the rest | Not started. One at a time, in this order | Each category works end to end with made-up data and is shown to the owner |

## External gates

| Gate | Responsible | Evidence before release |
|---|---|---|
| P0 and P2 (K-001 to K-003) | Owner and provider | Confirm client-owned versus multi-business path, permissions, billing, test asset and approval for any real API calls. Then test onboarding, template sync, receipts and revocation |
| Hosting (K-004, K-035 to K-038) | Owner and operations | Choose name, domain and hosting, measure resources, verify vault, independent backup restore, alerting and load on approved host |
| Privacy and security (K-007, K-012, K-020, K-035) | Owner and independent reviewers | Review retention, consent, deletion, recovery, incident response and tenant security before a customer pilot |
| Distribution (K-005, K-011, K-028) | Owner and testers | Physical Android, push, offline and reconnect evidence. iPhone work deferred. Check distribution rules before store release |
| Optional external shop and AI (K-009, K-045) | Owner | Choose vendors and approve privacy, cost and quality checks separately |

## Switching tools

1. Fetch develop and check open PRs, active branches and local edits. Continue the active task first. Keep one writer per task.
2. Update this table in place. Name the branch, base, checks, failures and next action in HANDOFF. Record new risks and update the phase evidence in the same PR as the change.
3. Push the branch and link its PR. Check the current GitHub run before marking reviewed work complete. Record deferred checks explicitly. Keep credentials, private messages and real customer records out of documentation.
