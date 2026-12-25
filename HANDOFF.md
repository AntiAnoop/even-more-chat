# Current handoff

## Start here

- The app is named **Even more Chat** (ADR 016). [TASKS](TASKS.md) shows who works on what. Claude and Codex may work at the same time, see "Cross-agent handoff" in [AGENTS](AGENTS.md). Each edits only its own lane at the end of this page.
- R1 passed all GitHub checks. R2 inventory passed PR 68. Delivery review passed PR 70. Synthetic replay passed PR 71. Keep PR 69 separate and in draft pending the owner decision about unrelated delayed leads. Inspect CI before merge. Keep the restored database isolated and the worker paused. No live service or deployment is authorized.
- infra/restore-review.sql reports aggregate counts under the restore marker owner. See docs/LAUNCH.md. Scripted imports recreate both markers in sequence. An empty inventory is insufficient to release a hold.
- Older local prototype files are outside this branch. D1 passed PR 72. D2 is under More > Usage. See TESTING.md for separate five-workspace queue measurements.

## What works now
- Local Supabase accounts with confirmed email, owner two-step login, workspaces, roles (owner, manager, agent, analyst), invitations, revocation and lead assignment.
- Synthetic inbound messages: signed webhook, deduplication, leased queue with retries, opt-out priority and fair turns between workspaces.
- Synthetic outbound SQL: atomic quota, 24-hour window and opt-out checks, one attempt per reply, uncertain results held.
- Signed-in Inbox: owners, team managers and assigned agents open a conversation and reply. States shown: queued, sending, accepted by simulator, not confirmed, not sent. Owner Usage screen.
- Migration 017 adds `demo_thread` and `demo_reply`. Access is checked when queueing and again at dispatch. `npm run fake:dispatch` simulates sending for the local Supabase stack.

- Lock order (migration 057): phone line (`crm_fake.numbers` of the workspace), then event or run, message, lead, chat, and the shared limit (advisory lock 7021) last (migration 075). A function that changes chats, messages or runs must take the phone line first, or it can block others under load. `tests/at-once.mjs` finds mistakes.
- Design (ADR 011): follows the look and habits of WhatsApp, in light and dark. Kit in `shared/ui.tsx` (colours, `Item`, `IconTap`, `Badge`, `Search`), layout in `shared/Shell.tsx` (`Screen`, `Split`, `Fab`, `Chips`), own icons in `shared/icons.ts`. Tabs hide inside a page on phones; wide screens show list and page side by side. Ticks: one accepted, two delivered, two blue read (`shared/receipts.ts`), all simulated. No Meta logo, artwork or icon files.
- Colours and sizes match WhatsApp Web's published values. Change them only in `shared/ui.tsx`. Movement is in `shared/motion.tsx`, chat background drawings in `shared/doodles.ts`. A `Tap` with `selected` set is a filter chip, without it a button.
- Chat list (migration 031): unread count per person, latest message from either side, filters.
- `npm run demo` runs the signed-in app with made-up accounts and the real migrations in memory. It needs no Docker and is not an auth server.

- CRM (migration 018): owner-configured stages with industry examples, typed custom fields, phone, source, tags, server-side search, private notes, follow-ups with a Tasks tab, and an activity timeline. Row policies decide reads; all writes go through SQL functions. Removing a stage in use needs a replacement. Removed fields keep their values.

- Consent (migration 019): evidence per phone number, append-only. Unknown is never treated as yes, imports never grant it, and a customer's STOP covers every lead with that number and cannot be undone by staff. `consent_state` is the one place to ask.
- CSV import (owner, 500 rows, preview, per-row reasons, one batch per request) and scoped export recorded in History.

- Templates and campaigns (migration 020): owners and managers only. Submitted templates never change. Confirming stores the exact previewed audience and text. Consent, STOP, phone, access and template are checked again before each send. Campaigns use the outbound limit but leave a fifth for replies. Uncertain sends are held, never repeated.
- Automations (migration 021): steps only jump forward, at most 30. Published versions are immutable and runs keep the version they started on. `crm_fake.next_step` decides every path for both real runs and the tester. A person's reply stops the bot and cancels its queued message. Two unclear answers hand over and add a task. Changes made by automations never trigger others.
- Reports and API keys (migrations 022 and 054): `lead_report` (person and source filters; `workspace_report` calls it for older apps) counts only leads the caller can see, in India time. API keys are owner-only, stored as a fingerprint, shown once, scoped, revocable and limited to 60 calls a minute. See docs/api.md. SQL-made IDs must use `public.stable_id`; a raw md5 fails the app's UUID validation.
- Webhooks (migration 023): owner-only, IDs and stage only, six attempts, same ID on every retry. `simulatorRound` uses a simulated sender. `sendHttps` is written with private-network checks but is not connected, and its live request is untested. Secrets are stored readable in the private schema: move them to a vault before hosting.
- Privacy (migration 024): owner-only `export_lead` and `erase_lead`. Erasing removes every row about the lead and blanks message text. A tombstone with IDs stays for reapplying after a restore, and a STOP is kept as a number fingerprint that `consent_state` checks. `tests/privacy.test.ts` searches every table, so any new table holding lead data must be added to `erase_lead`. No legal review has been done.
- Conversations can be marked done (migration 025). Any new customer message reopens them. `chat_list` (migration 046) filters, searches names, numbers and message text, and pages up to 500. `demo_inbox` stays for older apps.
- Duplicates (migrations 026 and 030): owner-only `list_duplicates` and `merge_leads`, exact same phone only. Everything moves to the kept lead, values that differ are listed in its activity, and a tombstone blocks the old ID. A new table with `lead_id` must be added to `merge_leads` as well as `erase_lead`; the tests check both.
- Workspace data (migration 027): time zone for reports and automation hours, message text kept 30 to 365 days (default 90), full export, closing with 30 days to reopen, then permanent deletion of every row with that `tenant_id`. `tidy` in `server/automation.ts` does the clean-up and deletion, and a hosted worker must run it. It calls `settle_closed` first, because units held by unconfirmed messages also count in the limit shared by every workspace; `delete_closed` refuses to run while any are held. Triggers named `open_only` refuse new work in a closed workspace.
- Reply review (migration 028): older messages load 50 at a time. Owners and managers can record whether an unconfirmed reply arrived. It never sends, and a provider receipt wins.
- Template buttons (migration 029): up to three, quick replies and one https link. Stored on the template, so they freeze when it is submitted. Tapping a button is not simulated.
- Team notes in a chat (migration 032): own table and own response list, never among messages. They need a chat linked to a lead, so erasing and exporting reach them. Agents see a teammate's role, not e-mail.
- Template header, picture and footer (migration 033): pictures in a private table, 1 MB each and 10 MB per workspace. Unused ones go after a day.
- Send template step (migration 034): writes when the reply window is closed or no chat exists. `outbound_intents.thread_id` can now be null. A published automation pins a fingerprint of the template, so a new template column with a default stops it until it is published again. `crm_fake.template_block` holds every send rule.
- Customer approvals (migration 035): operators are added by direct SQL only, see docs/api.md. Five places. Pausing cancels waiting messages, pauses campaigns and turns automations off. In the demo: `operator@demo.test`.
- Account recovery (migration 036): password reset by e-mailed code, and one-time recovery codes for a lost authenticator. `session_level()` reads the live Auth session on every check, so signed-out devices lose access at once. A new sign-in method must be added there.
- Meta ad leads (migration 037): practice mode, owner page in `shared/Ads.tsx`. `crm_fake.receive_ad_lead` is the one way in: once per submission ID, same phone joins the existing lead, a rule on each form picks the agent, refusals stay listed, and it grants consent only for a listed yes to the form's own question (migration 063). Merging and erasing are handled by a trigger on `leads`. No Meta call exists. A live connection needs P0, then a signed webhook that stores each event first and calls the same function.
- Delivery (migration 038): `crm_fake.record_progress` is the one way in for reports. Only the furthest one counts, and a report settles an unconfirmed message as sent. `simulate_progress` moves practice messages. Text `/fail` or a number ending 8888 fails, `/unread` or 7777 is never read.
- Ad chats and answers (migration 039): `receive_ad_chat` adds the lead, stores the message and links the chat. A form maps its questions to custom fields; existing values win, and answers that do not fit are left out and reported. `ad_leads.form_id` is null for a chat.
- Unconfirmed (migration 040): owner-only list on the Usage page. Team notes stop at 500 per chat.
- Drag and drop (migration 043): a step may name the step after it (`go`) and its place (`x`, `y`). `next_step` follows `go`, so real runs and the tester agree. All drawing rules are in `shared/canvas.ts`: lines never lead back, and the list is kept in an order that runs forward. `shared/FlowCanvas.tsx` is web only and from 900 px; phones use the list. `shared/StepForm.tsx` holds the settings for both. The lead board (`shared/Board.tsx`, `lead_board`) moves leads by mouse or by the Move button.
- Chat tools (migration 041): shared saved replies, an approved template sent by a person (same `template_block` as automations, consent needed for every category, exact preview), assigning from a chat, and an owner setting, off by default, that lets agents pick up unassigned chats seeing only name and time.
- Home and limits (migration 042): `home_overview` for every role. `crm_fake.tenant_units` is the only place that decides a workspace's daily limit. Owners ask for more, operators decide, always free and never above the shared limit. `lower_limit` (migration 056) brings a raised one down.
- Automation steps (migration 044): give a lead to an agent (owners' automations only), check a lead field, start when a person adds a tag. `next_step` now takes the lead's fields. History names the automation's owner through `crm.automation_owner`.
- Files in chats (migration 045): JPEG, PNG and PDF, 1 MB each, 40 MB per workspace, in a private table. A file has its message's ID, so limits, STOP, one attempt and access stay with the message. Erasing and clean-up remove it; an export lists it without its content.
- Templates in chats are drawn whole (migration 047, `frame` in `demo_thread`, `read_frame` for the picture). Hidden once the template changed, by its digest.
- Deals (migration 048): `public.deals` under a lead, open, won or lost, whole rupees, at most 50. The lead keeps its own stage. Merge, erase and export cover them.
- Notifications (migration 049): `crm_fake.notices` stores only a kind and an ID; `my_notices` looks names up within the reader's access. Follow-ups that are due are derived, not stored. The app hides itself when its tab is hidden, so browser pop-ups need server push.
- PostgREST runs stable functions in a read-only transaction. A function that calls `require_workspace_owner` or `require_marketer` takes a lock, so it must be volatile. `server/demo.ts` enforces this in every local test.
- Page headers: a page inside `Screen` calls `useBar` in `shared/Shell.tsx` to set its title, back arrow and buttons. Do not draw a second header.
- Hindi: `shared/ui.tsx` and `Shell.tsx` pass their words through `say`, which looks up the exact English phrase in `shared/hindi.ts`. Mark customer or owner text with `raw` so it is never translated. Changing an English phrase needs the same change there; `tests/say.test.ts` finds leftovers. The choice stays on the device (`shared/prefs.ts`). Settings pages are in `shared/hindi-settings.ts`. In `Label: value` only the label is translated. Operator pages stay English. Format dates with `when`, and sentences around a date with `fill('Expected *',date)`.
- Extras (migration 050): `pipeline_stages.color` (a stage saved without a colour keeps its own); `start_workspace` for a business type; `chat_tags` and `tag_chat`; `lead_matches` is the one lead search rule, custom fields included; campaigns filter on one field through a second `save_campaign` with two more arguments, so older apps still work.
- Follow-up trigger: `crm_fake.due_events` runs at the start of `runAutomations`, which a hosted worker must call. The event has the follow-up's ID, so it counts once. `tasks.automated` marks follow-ups made by automations; they never start one, which prevents loops. `workflows.enabled_at` keeps older ones out.
- Access check (migration 051): the policy on `leads` and the big lists use `full_workspaces()` and `seen_assignees()`, worked out once per request. `visible_lead` is the same rule for one row. Change all three together; `tests/isolation.test.ts` compares them.
- Automations on chosen days (migration 052): `crm_fake.schedule_events` runs in every `runAutomations` round. One event per lead, automation and day, in the workspace's time zone, at most 200 leads, up to three hours late.
- Rights for one person (migration 053): `sees_all`, `may_export`, `may_campaign` on `memberships`, set only through `set_right`. Who sees a lead is decided in `visible_lead`, `full_workspaces`, `seen_assignees`, `sender_allowed` and `member_sees`: change them together. `require_marketer` means campaigns, templates and automations; other manager tools use `require_lead_manager`.
- `npm run demo` adds phone numbers, permissions, a template, saved replies and a PDF through `showcase`. Browser tests start without them.
- Demo without a computer: `server/demo-core.ts` holds everything the demo does, and must stay free of Node-only features. `server/demo.ts` serves it to browsers. `mobile/inside/` packs it with the migrations into one hidden page for the Android test app, and `mobile/Inside.tsx` passes the app's requests to that page as messages. The demo runs in a worker there, because Android web engines before Chrome 115 refuse to load database parts on the main thread. The page has no network access. `tests/demo-inside.mjs` runs it in Chromium. It is part of the test build only.
- Files over 1 MB: photos are made smaller on the device (`shared/files.ts` and `shared/files.native.ts`). PDFs are refused.
- Android test app: `mobile/Connect.tsx` exists only when built with `EXPO_PUBLIC_PHONE_TEST=1`. It accepts private home-network addresses only (`mobile/address.ts`). `mobile/phone-test.mjs` allows plain http for that build alone, and it is signed with Expo's public debug key: never publish it. `npm run demo:phone` opens the demo, which accepts any password, to the whole Wi-Fi, so keep it to made-up data.
- Real Meta formats are in `server/meta.ts`, switched off. A test fails if anything imports it. See docs/meta-connection.md for what is missing.
- Leaving the app: the open workspace stays in memory behind a cover (`Activity` in `shared/Root.tsx`), its timers stop, and access is checked again before it shows. So never write "is this still mounted" flags that an effect cleanup sets. Offline, 15 idle minutes, sign-out or lost access still remove everything, drafts included. `tests/demo-away.mjs` covers this.
- Drafts (`shared/drafts.ts`): only the person's own unsent words, in memory. Dropped on sign-out, workspace switch, 15 idle minutes or losing the workspace. Never store customer data there or write it to disk.
- `simulatorRound` in `server/automation.ts` runs automations, then replies, campaigns and webhooks. Numbers ending 0000 are rejected and 9999 are uncertain, for testing.

- Server package (`infra/`, docs/LAUNCH.md): web pages behind Caddy, the worker (`server/worker.ts`) and encrypted backups, each in a container. The worker signs in as `crm_worker`, the backup as `crm_backup`; both roles come from migrations 058 and 061 and have no password. A new table or function gets its worker rights from the default privileges. `/healthz` reports trouble in one word. Nothing is deployed.
- A build for a real server sets `VITE_SUPABASE_URL` (web/site.ts checks every setting, refuses secret keys and names with "WhatsApp"). Only such a build has the public pages of `web/pages.ts` and the wording through `about` in `shared/Root.tsx`.
- `tests/launch/rehearsal.mjs` runs the whole package in CI: sign-up through HTTPS, worker and database outages, backup, and a restore into an empty project. A new schema or role must be added to `infra/backup.sh` and `infra/restore.sh`.
- Ad welcome (migration 063): `crm_fake.form_consent` is the one place that decides what an answer on a form means. Any clear answer that is not a listed yes takes permission away, also when the rest of the form is refused. Such consent has `source='ad_form'`, no actor, and `said_at`. `ad_forms.welcome` points to an ordinary automation made by `start_ad_welcome`; only the oldest automation for a form runs. Everybody with the number is locked in ID order, after advisory lock 914.
- Consent from three sides (migrations 063, 064, 070): a person, a form or a shop. The latest decision counts. A shop repeats its tick with every order, so it only fills in `unknown` and never undoes a no. Erasing one of two leads with a number hands the latest decision to the other.
- Shop (migrations 064 and 065): products, orders, carts. Money is whole paise. `crm_fake.order_moves` is the only place that decides which state may follow. A future shop connection calls `crm_fake.receive_cart` and `receive_order` with the shop's own ID, and gives consent only with evidence. Any new order ends the person's older carts through `end_cart_runs`. Order updates use the state that started them, not the current one. The app takes no money: paid is a note made by hand.
- Practice assistant (migrations 066, 067, 069, ADR 012): `server/assistant.ts` holds the provider interface, the checks and the round; `server/practice-assistant.ts` is the only provider, and `ASSISTANT_PROVIDER` accepts nothing else. It quotes what the owner taught, or a shown product, and hands over whenever a meaningful word of the question is missing from the source. Sources are compared by their text when the answer is finished and again at sending. `crm_fake.known_parts` is the only place that decides what it may use. The word rules exist in SQL (`words_of`, `common_words`) and in TypeScript: change both, a test compares them. PDFs are read in a thread with a limit on unpacked bytes (`server/pdf-limit.ts`). A real AI service is the owner's decision and needs its own review.
- `finish_attempt` takes the run before the message (migration 068), as `begin_attempt` does.
- `crm_worker` runs `crm_fake` functions with its own rights. A function there that calls one in `public` needs that one granted (058). `tests/worker.test.ts` reads every function for this.
- Screens: `run` in `shared/Root.tsx` keeps the workspace open when no answer came back (`lost` in `shared/data.ts`) and closes it on any other refusal. Results of an action go in `Told` (`shared/Shell.tsx`). A form with typed work calls `useUnsaved` (`shared/leave.tsx`), so leaving asks first. Browser Back closes one page at a time (`shared/back.ts`).
- `tests/demo-hindi-words.mjs` opens pages and forms for all four roles in Hindi and fails on any English left. Names inside a phrase go through `fill` or `sayName`, a word that is also a stage name through `sayAs`, and history written by the database through `sayEvent`.
- `app.config.js` stops a phone build whose server settings are incomplete or wrong.
- Deleting an account (migration 061): `delete_my_account`. Refused for the owner of a workspace and for an operator.
- Audit fixes (migrations 059 and 060, `tests/audit.test.ts`, `tests/audit-logic.test.ts`): `sender_allowed` and the STOP checks go by phone number, also after the number is changed or in a second chat. Rights survive closing and reopening. A stage event stores its stage in `body`.

## Verification

R2 rehearses delivery settlement and privacy replay in tests only. Evidence is sampled from the surviving synthetic source. No real journal, account action or operational replay tool exists. Never use the fixture to clear a real hold.

The local restore rehearsal matched separate synthetic evidence for an accepted campaign and reply. The read-only planner in server/recovery.ts always requires a hold. Eight focused tests and types passed. Verify GitHub checks before merge.

The embedded R2 test covers two tenants, queued replies and pending campaigns, repeated reads, role denial, incomplete import and continued worker hold. The Docker rehearsal verifies the report during a real isolated restore. Check its run on this PR.

## Known limits
- Every tick is simulated. Nothing has been delivered to a real person.
- Download both workspace-data.json and unlinked-chats.json before closure. Migration 072 adds the second export. Pages are assembled in memory and concurrent edits can change results between pages.
- Daily limits still reset at midnight UTC, whatever the workspace time zone.
- Deleting a closed workspace leaves sign-in accounts. Each person deletes their own from the list of workspaces.
- No physical phone test. The Android test app passed on a GitHub emulator (Android 14): connect, sign in, one reply sent once, leads, tasks, reports and returning from the background. iPhone evidence is JavaScript export only.
- No Meta connection, no online shop, no AI service, no hosted environment, no real customer data.

## Next task

See Lanes below and TASKS.md.

## Lanes

### Codex

**The owner handed all further work to Codex on 25 December 2026. Claude has stopped and holds no task.** What the owner wants: [PRODUCT_DIRECTION](docs/PRODUCT_DIRECTION.md). Order of work: ROADMAP, "Plan ahead".

**Continue here: C1 site visits, branch `feature/c1-visits`. It is unfinished. Do not merge it yet.** No pull request is open.

Done on the branch:
- `supabase/migrations/076_visits.sql`: the shared calendar and all its functions. How it works: docs/adr/014-categories.md, "the calendar (migration 076)". `visit_reminders` runs in `server/automation.ts`. It is not in develop, so it may still be edited in place.
- `shared/visit.ts`: types, state words, and day and time helpers in the workspace's time zone.
- `tests/visits.test.ts`: book, repeat, refuse a double booking, move, cancel. Passes.
- Automations: the `visit` trigger, its parts (day, time, place, address, map), two examples, two templates, sample visits in `server/demo-core.ts`, Hindi in `shared/hindi-visit-auto.ts`. Compiles, but has no test of its own and was not looked at on screen.
- `shared/VisitTime.tsx`: form to book or move a visit. Compiles, but is not used anywhere and was never opened. Its Hindi is missing.
- The section, menu entry, lead page and chat menu are connected.

Still to do, in this order:
1. Six unit tests fail (244 of 250 pass). Five are in `tests/isolation.test.ts`: its generic attack lists do not know the `integer[]` value of `save_visit_setup` ("No odd values for integer[]", "invalid message format"). That is probably only the test's input, but it was not confirmed: prove that a stranger, a removed member and an analyst are refused. One is the sections test, which expects Products as the first missing section and now meets Site visits.
2. `shared/Visits.tsx` is an empty page with a title. Build: week strip, visits of the day, Mine or Everyone, "say how it went" from `waiting`, move, cancel, and visiting hours for owner and manager.
3. `shared/LeadVisits.tsx` and `shared/SendVisit.tsx` return nothing. Build the lead card and the chat panel (`chat_buyer` finds the chat's lead, `send_visit` sends the details). Use `VisitTime`.
4. Hindi in `shared/hindi-visits.ts` and `shared/hindi-visit-lead.ts`, both empty.
5. Tests: attack tests for all four roles and another workspace, merge, erase, export, closing, time zones with daylight saving; reminders once and only in time; a moved visit stops the old message; race tests in `tests/at-once.mjs`; browser tests `demo-visits.mjs` and `demo-visit-booking.mjs`; then `demo-sections`, `demo-hindi-words` and the rest.
6. Update CHANGELOG, SECURITY, PROGRESS, ROADMAP and BUILD_LOG (it has no rows yet for PR 73 to 76). Show the owner, then start flat bookings, then payments (docs/adr/015-payments.md, practice mode only).

Migrations 077 to 094 are free. 071 belongs to PR 69. Later tasks besides C1: D3, D4, D5 in TASKS.

Other branches: `feature/pakkachat-brand` holds an earlier name, store pictures and a landing page from another session. The name and logo there are out of date (ADR 016), so do not merge it as it is. `docs/category-plan` is already in develop.

### Claude

Stopped at the owner's request. C0 (PR 74), Properties (PR 75) and the name, logo and notes (PR 76) are in develop.
