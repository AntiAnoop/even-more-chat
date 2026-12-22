# Current handoff

Replace this page at the end of every session. Do not append. Git history keeps earlier versions.

- **Updated:** 22 December 2026, Claude Code
- **Based on:** develop e324f91 (PR 19 merged)
- **Phase:** P1C, durable mock messaging. P1A and P1B are usable locally. Nothing is live.

## What works now
- Local Supabase accounts with confirmed email, owner two-step login, workspaces, roles (owner, manager, agent, analyst), invitations, revocation and lead assignment.
- Synthetic inbound messages: signed webhook, deduplication, leased queue with retries, opt-out priority and fair turns between workspaces.
- Synthetic outbound SQL: atomic quota, 24-hour window and opt-out checks, one attempt per reply, uncertain results held.
- Read-only Inbox and owner Usage screens in the signed-in app.

## Known limits
- The signed-in Inbox cannot reply yet. Replies work only in the separate SQLite demo.
- No physical phone test. Mobile evidence is JavaScript export only.
- No Meta connection, no hosted environment, no real customer data.

## Next task
Let an authorized member reply from the signed-in Inbox and see queued, sending, accepted, uncertain or cancelled.

## Checks
See TESTING.md.
