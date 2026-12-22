# Current handoff

Replace this page at the end of every session. Do not append. Git history keeps earlier versions.

- **Updated:** 22 December 2026, Claude Code
- **Based on:** develop e324f91 (PR 19 merged), then branch docs/p1c-clean-handoff, then branch feature/p1c-member-replies
- **Phase:** P1C, durable mock messaging. P1A and P1B are usable locally. Nothing is live.

## What works now
- Local Supabase accounts with confirmed email, owner two-step login, workspaces, roles (owner, manager, agent, analyst), invitations, revocation and lead assignment.
- Synthetic inbound messages: signed webhook, deduplication, leased queue with retries, opt-out priority and fair turns between workspaces.
- Synthetic outbound SQL: atomic quota, 24-hour window and opt-out checks, one attempt per reply, uncertain results held.
- Signed-in Inbox: owners, team managers and assigned agents open a conversation and reply. States shown: queued, sending, accepted by simulator, not confirmed, not sent. Owner Usage screen.
- Migration 017 adds `demo_thread` and `demo_reply`. Access is checked when queueing and again at dispatch. `npm run fake:dispatch` simulates sending for the local Supabase stack.

## Verified for this change
- macOS: `npm run check` (22 tests), Android and iOS bundle export, package audit, and a manual 375px pass against the real SQL on embedded PostgreSQL.
- Not yet run: `tests/browser.cjs` (no Chrome on that Mac) and the Supabase integration in `tests/local-auth.mjs` (needs Docker). Both were extended. Require green CI before merging.

## Known limits
- Accepted means the simulator took the reply. Delivered and read states do not exist yet.
- A reply left uncertain stays held. There is no operator screen to resolve it.
- A conversation shows its latest 50 messages. No paging.
- No physical phone test. Mobile evidence is JavaScript export only.
- No Meta connection, no hosted environment, no real customer data.

## Next task
Get CI green on both branches and merge them in order. Then give the signed-in app a proper mobile-first design (bottom navigation, Inbox and Leads screens) using one shared set of colours and components. Keep all current permissions and states.

## Checks
See TESTING.md.
