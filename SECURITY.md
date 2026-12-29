# Security status

One page for the owner, Claude and Codex. Update it in the same pull request as any change to access, customer data, sending, money or secrets. Details and IDs are in [KNOWN_ISSUES](KNOWN_ISSUES.md). Last updated 25 December 2026.

**Where we stand:** practice mode only, with made-up data. Nothing is hosted, no real message can leave and no real money moves. The checks below are automated and written by the same tools as the app. **No independent security review has been done**, and one is needed before real customers (K-035).

## What protects the app

| Risk | Protection | Proof |
|---|---|---|
| One company sees another's data | Every table has a workspace ID and row rules. Writes go through database functions that check the person each time | `tests/isolation.test.ts` calls the functions with another company's real IDs |
| Staff see more than they should | One rule, `visible_lead`, decides who sees a lead. Everything about a lead, flats and visits included, asks it | `tests/isolation.test.ts`, `tests/properties.test.ts`. Attack tests for visits are not written yet (K-050) |
| Stolen sign-in | Owner two-step login, live session check, 15 idle minutes, sign-out everywhere after a new password | `tests/accounts.test.ts`, `tests/demo-away.mjs` |
| A message sent twice or after STOP | One attempt for each message, unclear results are held, STOP covers the phone number | `tests/audit.test.ts`, `tests/at-once.mjs` |
| Two people take the same thing | The database allows one buyer for each flat, one visit at a time for each member of staff, and never sells more than the stock | `tests/at-once.mjs` |
| Personal data stays after erasing | Erasing covers every table with lead data. A test searches all of them | `tests/privacy.test.ts` |
| Real sending switched on by accident | `server/meta.ts` is not imported anywhere, and a test fails if it is | See docs/meta-connection.md |
| Secret keys in the web page or phone app | `web/site.ts` refuses secret keys. Pages may only talk to the named server | `tests/accounts.test.ts` |

## Open before real customers

| ID | What | Who |
|---|---|---|
| K-035 | Independent security review and a load test on the real server | Owner chooses the reviewer |
| K-007 | Privacy and legal review, how long data is kept | Owner, lawyer |
| K-038 | Move webhook secrets out of the database into a vault | Coding tool, when hosting is chosen |
| K-037 | Copy backups to a second, independent place | Owner chooses the place |
| K-036, K-041 | After a restore, prove that nothing is sent twice and erased people stay erased | Coding tool |
| K-012 | Help for someone who lost password, authenticator and recovery codes | Owner decides the identity check |
| K-020 | Sign-in limits at Supabase | Coding tool, before going live |
| K-013 | GitHub does not enforce our checks on this plan. Merging only when green is a rule people must keep | Everyone |

## Rules for every change

1. A new table has `tenant_id` in its keys, row rules on, direct rights removed and the `open_only` trigger. Writes go through functions.
2. A table with lead data is added to `erase_lead`, `merge_leads`, the export and closing a workspace.
3. A new function is attacked in `tests/isolation.test.ts` with another company's IDs, a removed member and each role.
4. Actions that people can do at the same moment get a test in `tests/at-once.mjs`. Keep the lock order in HANDOFF.
5. Payments: money goes straight to the company's own UPI ID. A screenshot is never proof, only a person who checked the bank marks a payment as paid. See docs/adr/015-payments.md.
6. Never commit keys, passwords, real names or real phone numbers. A leaked key is replaced, not only deleted.

Found a weakness? Add it to KNOWN_ISSUES without a recipe for using it, and tell the owner.

D3 rehearsal controls are page-local and grant no privileges. Each call still requires server-side owner checks. Ad practice supplies no affirmative consent. No OAuth tokens, customer credentials or external calls are used.

C1 · Visiting hours require a verified owner or manager. The test harness supplies valid integer arrays to authorization tests. Invalid arrays are rejected before expansion and the schedule constraint uses widened arithmetic to avoid integer overflow.

C1 uses the existing lead scope and chat sender checks. Local tests cover cross-workspace denial, removal, analyst restrictions, merge, export, erasure, closure and cancellation of an obsolete queued template. No external messages or provider changes.

Migration 077 · lead_deals checks visible_lead for the workspace before returning unit versions. advance_booking requires lead editing access. Ordinary deal changes cannot bypass property confirmation. Existing mark_unit enforces the claim. Exports include steps and erasure removes the enquiry. No payment is taken.

During final deletion only, release_claims and release_places let delete_closed remove dependent records in foreign-key order when the transaction marker matches the workspace. Ordinary project deletion still refuses planned visits. The 30-day window and reservation checks remain in force.

Migration 078 · Practice payments. No money moves and no real UPI ID can be saved: the database accepts only `@practice`. Entries are append-only and a bank reference counts once. Recording needs owner, manager or an agent with the right; refunds need owner or manager; every read asks `visible_lead`. Erasing a person also erases their payments. Whether records must be kept longer needs legal advice before launch.

Migration 079 and 080 · Reminders and offers send only through the existing template and reply paths, so consent, STOP, the 24-hour window and limits apply. Only owners and managers write offers; analysts and other workspaces are refused. The repository is public since 25 December 2026: treat every push as published.

Migration 082 · Own sections: only the owner defines them, analysts have no access, a private section is refused to agents on the server and leaves nothing in the lead's history. No formulas and no code from users.

Migration 083 · An entry of a private section only starts automations written by an owner or manager. Messages use the existing template path, so consent, STOP and limits apply.

Migration 084 · Only owners and managers change courses; analysts and other workspaces are refused. A course is sent through the ordinary reply path.

Migration 085 · An application holds a student's and a parent's name and a parent's phone number. It follows who may see its lead, is erased with it, and is in the lead's download. Nothing is sent to the parent's number.

Migration 086 · Only names of papers are stored with an application, never the files. Files stay in the chat and follow its rules. Asking for papers uses the ordinary reply path and only the chat of that lead.

Migration 087 · Paper reminders use approved templates and the same checks as every automation: permission, STOP, limits. At most two for each step, daytime only.

Migration 088 · A planned call shows the lead's phone number to owners, managers and agents who may see that lead, not to analysts in the calendar.

Migration 089 · Only the owner reads or saves the rules that give new leads to agents. A rule can only name active agents of the same workspace, and every lead it gives is written in the access history.

Migration 090 · The admissions report counts only leads the reader may open. Numbers for each teammate are for owners and managers.

Migration 126 · Orders at the table. Anyone who takes orders can add dishes and make the bill. Marking it paid needs the payments right, and only an owner or manager takes that back or removes food that was ready. Nothing is open to guests yet.

Migration 091 · Fees follow the payment rules of 078: who may change the lead may ask, and only people with the payments right record money. Practice UPI only.

Migration 092 · A parent gets automatic messages only with permission recorded on their own lead. A linked application shows on the other person's page only to somebody who may open both. Erasing the parent removes their name and number from the application.

Migration 095 · An order asked by UPI becomes paid only through recorded money, so the right to record payments decides, not the order screen. Practice UPI IDs only.

Migration 097 · Only owners and managers approve a return, promise a refund or record one by hand. A refund is limited to what the customer paid and did not get back. The app sends no money.

Migration 099 · Doctors and staff are records, not sign-ins. Owners and managers edit them; agents read them; analysts do not. No medical details are stored.

Migration 100 · The database refuses two appointments of one person at one time, and times outside their timings or on leave. Only somebody who may edit the lead can book, move or cancel. The team note is free text: do not write medical details in it.

Migration 102 · In the chat a customer only sees and changes the appointments of the lead linked to that chat, and never why a time is taken. An answer is only accepted when it was offered, and the time is checked again when it is booked.

Migration 103 · Only somebody who may edit the lead can ask for the fee, and its amount comes from the database, not from the screen. The appointment report counts only leads the reader may see.

Migration 104 · Plans are changed by owners and managers only. Selling, renewing and cancelling need the right to edit that lead, and the price comes from the plan in the database. Lists and the renewal report count only leads the reader may see. Memberships are part of the lead's export and go when the lead is erased.

Migration 105 · Making, sending and deciding a quote need the right to edit that lead. A version that was sent cannot be changed or deleted by staff. Nothing the customer writes accepts a quote by itself: a person records it. Quotes are part of the lead's export and go when the lead is erased.

Migration 107 · Jobs hold a customer's address. Only people who may see the lead see its jobs, only editors change them, and jobs are exported and erased with the lead. The message to the customer never names the staff member.

Migration 109 · Only owners and managers change rooms and prices. Everyone on the team sees how many rooms are free, but only guests whose lead they may see. Stays are exported and erased with the lead, which also frees the room.

Migration 110 · Everyone on the team sees how many bookings a day has, but names only of leads they may see. Only owners and managers change the limit for a day, and only they see results by team member. Bookings are exported and erased with the lead.

Migration 111 · Only owners and managers change vehicles and prices. Everyone on the team sees which times are taken and by which team member, but never for which customer unless they may see that lead. Results by team member are only for owners and managers. Test drives and addresses are exported and erased with the lead.

Migration 112 · Only owners and managers change tables and dishes. Everyone on the team sees how many tables are free, but names only of leads they may see. The food report counts only orders of leads the person may see. Table bookings are exported and erased with the lead.

Migration 113 · Applications keep only ticks, states and the number a company gave. No document is stored, and the form and the message tell people not to share Aadhaar, PAN or account numbers; the app does not block them. Agents see only applications and policies of leads they may see. Both are exported and erased with the lead. Only owners and managers change plans.

Migration 114 · An agent sees a dealer company only through contacts they may see, or when it has none yet. Hidden contacts are shown as a number, and their orders and dues are not in the agent's sums. Sent goods are locked with the order, so two people cannot send more than was ordered. An order with sent goods cannot be cancelled.

Migration 115 · Later messages: nobody who said STOP or withdrew marketing permission is chosen, whatever category the template has. The author of the automation must be allowed to see the lead. No new public functions; the view and helpers are closed to signed-in users.

Migration 116 · A receipt needs the right to write in that chat, and the payment must belong to its lead or to the other person of the application. The money report counts only leads the person may see; names of who recorded money are for owners and managers.

Migration 117 · Only the owner changes alerts and the number in chat links. A warning about a chat goes only to people who may see that chat, never to analysts. The summary counts only leads the person may see.

Migration 118 · Only owners and managers set up points or give them by hand. Using points locks the customer, so the same points are never used twice. A friend's code says whether a customer exists, but shows the name only to people who may see that customer.

Migration 119 · Making and using gift cards needs the right to record money. Agents find a card only by its whole code of 12 signs; owners and managers see the list. Erasing the buyer removes every name from the card and keeps its balance. Only owners and managers change schemes; an agent sees only companies they may see.

Migration 120 · Queue numbers, delays and waiting lists follow the access to the lead; analysts see none. A member's place in the queue counts everybody before them, and never shows who. `refuse_closed` now lets an update pass only while `delete_closed` removes that same workspace. Before this, workspaces with appointments for a service stayed in the database after 30 days.

Migration 121 · Only owners and managers change classes. Agents see how many seats are taken, and names only of leads they may see. Analysts see nothing.

Migration 122 · Reminders before a booking follow the same permission and phone rules as other timed messages, and stop when the booking is changed or cancelled. A video link must start with https and is only typed by the team; the app never opens it by itself. It is part of the export of a lead.

Migration 123 · Only owners and managers change collections. Anyone who takes orders can mark a product sold out for today. The list of customers waiting for stock shows only leads the member may see, moves when leads are merged, goes when a lead is erased, and is in the export. The automatic message needs marketing permission.

Migration 124 · Only owners and managers set company prices, credit limits and extras. The server works out every price again when an order is saved. A member who may not see every contact of a company learns only that its limit is passed, not how much it owes. A price list goes only to a contact of that company.

Migration 125 · Only the owner sets up branches and sees who works where. A branch gives nobody access to more leads: that still follows the assigned person, the team and the rights. Numbers by branch and the money on Home are for owners and managers and count only leads they may open.
