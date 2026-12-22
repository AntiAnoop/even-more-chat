# Current handoff

Replace this page at the end of every session. Do not append. Git history keeps earlier versions.

- **Updated:** 23 December 2026, Claude Code
- **Based on:** develop, with everything through feature/template-buttons (PR 32). No other branch has unmerged work.
- **Phase:** P5, reports and integrations. P1, P3 and P4 are usable locally. Nothing is live.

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

- Templates and campaigns (migration 020): owners and managers only. Submitted templates never change. Confirming stores the exact previewed audience and text. Consent, STOP, phone, access and template are checked again before each send. Campaigns use the outbound limit but leave a fifth for replies. Uncertain sends are held, never repeated.
- Automations (migration 021): steps only jump forward, at most 30. Published versions are immutable and runs keep the version they started on. `crm_fake.next_step` decides every path for both real runs and the tester. A person's reply stops the bot and cancels its queued message. Two unclear answers hand over and add a task. Changes made by automations never trigger others.
- Reports and API keys (migration 022): `workspace_report` counts only leads the caller can see, in India time. API keys are owner-only, stored as a fingerprint, shown once, scoped, revocable and limited to 60 calls a minute. See docs/api.md. SQL-made IDs must use `public.stable_id`; a raw md5 fails the app's UUID validation.
- Webhooks (migration 023): owner-only, IDs and stage only, six attempts, same ID on every retry. `simulatorRound` uses a simulated sender. `sendHttps` is written with private-network checks but is not connected, and its live request is untested. Secrets are stored readable in the private schema: move them to a vault before hosting.
- Privacy (migration 024): owner-only `export_lead` and `erase_lead`. Erasing removes every row about the lead and blanks message text. A tombstone with IDs stays for reapplying after a restore, and a STOP is kept as a number fingerprint that `consent_state` checks. `tests/privacy.test.ts` searches every table, so any new table holding lead data must be added to `erase_lead`. No legal review has been done.
- Conversations can be marked done (migration 025). Any new customer message reopens them. Open ones come first in the latest 50.
- Duplicates (migrations 026 and 030): owner-only `list_duplicates` and `merge_leads`, exact same phone only. Everything moves to the kept lead, values that differ are listed in its activity, and a tombstone blocks the old ID. A new table with `lead_id` must be added to `merge_leads` as well as `erase_lead`; the tests check both.
- Workspace data (migration 027): time zone for reports and automation hours, message text kept 30 to 365 days (default 90), full export, closing with 30 days to reopen, then permanent deletion of every row with that `tenant_id`. `tidy` in `server/automation.ts` does the clean-up and deletion, and a hosted worker must run it. It calls `settle_closed` first, because units held by unconfirmed messages also count in the limit shared by every workspace; `delete_closed` refuses to run while any are held. Triggers named `open_only` refuse new work in a closed workspace.
- Reply review (migration 028): older messages load 50 at a time. Owners and managers can record whether an unconfirmed reply arrived. It never sends, and a provider receipt wins.
- Template buttons (migration 029): up to three, quick replies and one https link. Stored on the template, so they freeze when it is submitted. Tapping a button is not simulated.
- `simulatorRound` in `server/automation.ts` runs automations, then replies, campaigns and webhooks. Numbers ending 0000 are rejected and 9999 are uncertain, for testing.

## Verified for this change
- macOS: `npm run check` (41 tests), `tests/browser.cjs` and `tests/demo-browser.mjs` in headless Chromium, and Android and iOS bundle export.
- The Supabase integration runs only in CI. Require it to be green before merging.

## Known limits
- Accepted means the simulator took the reply. Delivered and read states do not exist yet.
- Uncertain campaign messages stay held. Only replies can be settled by hand.
- The workspace export leaves out conversations that are not linked to a lead.
- Daily limits still reset at midnight UTC, whatever the workspace time zone.
- Deleting a closed workspace leaves sign-in accounts, because a person can belong to other workspaces.
- No physical phone test. Mobile evidence is JavaScript export only.
- No Meta connection, no hosted environment, no real customer data.

## Next task
The local gaps left in PROGRESS.md: phone file picker, conversation notes, media in templates, template steps in automations, account recovery and the operator approval screen. Live work needs P0. Follow docs/BUILD_BRIEF.md section 12. Meta Lead Ads stays blocked on P0.

## Checks
See TESTING.md.
