# Progress ledger

[Shared task queue for Claude and Codex](TASKS.md) · [Current handoff](HANDOFF.md)

Edit this table in place after each task. Per-change detail is in Git history and pull requests.

| Phase/task | State | Evidence / what is missing |
|---|---|---|
| Product decisions v1.4 | Documented | docs/BUILD_BRIEF.md |
| P0 external feasibility | Not verified | Needs Meta permission and billing evidence, UPI/INR status, VPS inventory, store rules |
| P1A repository foundation | Tested local | PR 1. Checks also ran on macOS from a source ZIP. Real-device check missing |
| P1B accounts and tenancy | Tested local and CI | PRs 1 to 9. Account recovery and customer approvals (PR 36). Missing: physical-device session test |
| P1C mock messaging and usage | In progress | PRs 10 to 19. Inbound queue, quota, restore drill, simulated provider, Usage, and replies from the signed-in Inbox (PR 22, tested local and CI), mobile-first app shell with Inbox, Leads and More (tested local). Unconfirmed replies can be settled and older messages load (tested local). Delivered, read and not-delivered states from the simulator (tested local) |
| P2 live connection | Formats written, switched off | `server/meta.ts`, tested with made-up answers only, never with Meta. See docs/meta-connection.md. Blocked by P0 and owner approval |
| P3 CRM and team | Tested local | Pipelines, custom fields, search, notes, follow-ups, activity (PR 24), consent records, CSV import and export, conversations marked done, duplicate merging. Team notes in chats and file choosing on phones. Saved replies, templates, files, assigning and picking up in chats, Home page (tested local). Several deals per person (migration 048) and notifications inside the app (migration 049, tested local). Stage colours, business types at the start, tags in chats, custom fields in search (migration 050) and Hindi for the daily screens (tested local). Missing: phone push, physical-device check |
| P4 Campaigns and bots | Tested local | Templates with simulated review; campaigns with preview, snapshot, schedule, pause, cancel and quota; automation and chatbot builder with test runs, versions and human takeover. Template buttons and workspace time zone. Template pictures and template steps in automations. Drag-and-drop chatbot page and lead board on the website. Steps to assign leads and check fields, start from a tag |
| P5 Reports and integrations | In progress | Role-scoped reports, lead API keys and signed webhooks (simulated sending only), per-lead export and erasure, automatic clean-up, workspace export and closing (all tested local). Meta ad leads in practice mode, with source per lead and results by campaign, extra form answers in custom fields, and chats that start from an ad (tested local). Permission question on ad forms with an automatic welcome (migration 063, tested local and CI). Missing: live webhook test, live Meta Lead Ads (blocked on P0) |
| P6 Launch preparation | In progress | R1 scripted restore hold added. Windows Node 26, npm run check exited 0 (231 tests, types and web build). After adding the queued-reply assertion, node --test tests/worker.test.ts exited 0 (6 passed). All four checks passed PR 67 including Docker restore. R2 read-only inventory passed the embedded two-workspace test. PR 68 passed all four checks. R2 delivery evidence rehearsal passed 8 tests locally (delivery-evidence, recovery and restore-review), TypeScript exit 0. STOP and erasure replay still pending. Server package, backups with restore, account deletion, draft public pages and a rehearsal in CI (docs/LAUNCH.md). Missing: hosting, name, domain, legal and security review, all with the owner |
| P7 Industries: shop tools | In progress | Products with CSV import, orders, left-cart reminders and order updates in practice mode (migrations 064, 065, tested local and CI). Missing: a real shop connection, payments, other industries |
| P8 AI and extensions | In progress | Practice assistant that quotes what the owner taught, suggests, sums up and can answer by itself (migrations 066 to 069, tested local and CI). Missing: a real AI service, which needs the owner's decision and a privacy, cost and quality review |

Statuses: not started / in progress / implemented-unverified / tested-local / verified-staging / approved-live / blocked. A mock UI is not a production feature.
