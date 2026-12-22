# Current handoff

Replace this page at the end of every session. Do not append. Git history keeps earlier versions.

- **Updated:** 22 December 2026, Claude Code
- **Based on:** develop, then feature/p3-crm (PR 24), then feature/p3-consent
- **Phase:** P3, CRM. P1A to P1C are usable locally. Nothing is live.

## What works now
- Local Supabase accounts with confirmed email, owner two-step login, workspaces, roles (owner, manager, agent, analyst), invitations, revocation and lead assignment.
- Synthetic inbound messages: signed webhook, deduplication, leased queue with retries, opt-out priority and fair turns between workspaces.
- Synthetic outbound SQL: atomic quota, 24-hour window and opt-out checks, one attempt per reply, uncertain results held.
- Signed-in Inbox: owners, team managers and assigned agents open a conversation and reply. States shown: queued, sending, accepted by simulator, not confirmed, not sent. Owner Usage screen.
- Migration 017 adds `demo_thread` and `demo_reply`. Access is checked when queueing and again at dispatch. `npm run fake:dispatch` simulates sending for the local Supabase stack.

- New design: `shared/ui.tsx` (colours and controls), `shared/Shell.tsx` (bottom tabs on phones, sidebar from 900px), screens in `Inbox`, `Leads`, `Team` and `Access`. Reuse these for every new screen.
- `npm run demo` runs the signed-in app with made-up accounts and the real migrations in memory. It needs no Docker and is not an auth server.

- CRM (migration 018): owner-configured stages with industry examples, typed custom fields, phone, source, tags, server-side search, private notes, follow-ups with a Tasks tab, and an activity timeline. Row policies decide reads; all writes go through SQL functions. Removing a stage in use needs a replacement. Removed fields keep their values.

- Consent (migration 019): evidence per phone number, append-only. Unknown is never treated as yes, imports never grant it, and a customer's STOP covers every lead with that number and cannot be undone by staff. `consent_state` is the one place to ask.
- CSV import (owner, 500 rows, preview, per-row reasons, one batch per request) and scoped export recorded in History.

## Verified for this change
- macOS: `npm run check` (25 tests), `tests/browser.cjs` and `tests/demo-browser.mjs` in headless Chromium.
- The Supabase integration runs only in CI. Require it to be green before merging.

## Known limits
- Accepted means the simulator took the reply. Delivered and read states do not exist yet.
- A reply left uncertain stays held. There is no operator screen to resolve it.
- A conversation shows its latest 50 messages. No paging.
- No physical phone test. Mobile evidence is JavaScript export only.
- No Meta connection, no hosted environment, no real customer data.

## Next task
P4: message templates with simulated approval, then campaigns that send only to leads whose `consent_state` is granted, with a confirmed snapshot, pause and cancel. Then the automation and chatbot builder. Follow docs/BUILD_BRIEF.md sections 9 to 11.

## Checks
See TESTING.md.
