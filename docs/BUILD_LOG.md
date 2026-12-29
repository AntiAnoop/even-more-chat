# What was built, and how

A plain record for the owner and for anyone who continues the work. Status lives in PROGRESS.md, the next task in HANDOFF.md, and exact changes in the linked pull requests. Everything below runs on made-up data. Nothing is live.

## In one minute
- **Product:** a free CRM for small businesses that talk to customers on WhatsApp. Web, Android and iPhone share one codebase.
- **Built:** accounts and teams, chats, leads, tasks, campaigns, chatbots, reports, ad leads, privacy tools, customer approvals.
- **Not built or not done:** a live Meta connection, hosting, real phone tests, privacy review, app stores.
- **Tools used:** Codex built pull requests 1 to 19. Claude Code built 21 onwards. GitHub is the shared memory. Since 25 December 2026 both may work at the same time, see AGENTS.md.

## How it is put together
| Part | What it does | Where |
|---|---|---|
| Screens | One set of React Native screens for phones and web | `shared/`, started from `web/` and `mobile/` |
| Rules and data | PostgreSQL decides who may see or change what. Screens only ask | `supabase/migrations/`, numbered, never edited after merging |
| Background work | Receives messages, runs bots, sends replies and campaigns, cleans up | `server/automation.ts` and the files it calls |
| Practice WhatsApp | Stands in for Meta: accepts, rejects, loses or delays messages on purpose | `server/fake-provider.ts`, schema `crm_fake` |
| Real WhatsApp | Meta's formats, written and tested with made-up calls, **switched off** | `server/meta.ts`, `docs/meta-connection.md` |
| Demo | The whole app with sample people, no Docker | `npm run demo` |

### Rules that shaped the code
1. **Never send twice.** Each message gets one attempt. If the answer is lost it is held as "not confirmed" until a delivery report or a person settles it.
2. **STOP always wins**, for every lead with that number, even after merging or erasing. Unknown permission never counts as yes.
3. **The database is the guard.** Every table has a workspace ID and access rules, so a changed app cannot read another customer's data.
4. **Save first, then answer.** Incoming events are stored before success is reported, and repeats are ignored.
5. **Limits are fair use, not payment.** Each workspace has daily room, and campaigns leave some for replies.

## What was built, in order
| Pull requests | What | How |
|---|---|---|
| 1 to 9 | Sign-in, workspaces, roles, invitations, two-step login | Supabase accounts, access rules on every table, owner needs an authenticator |
| 10 to 19 | Practice message queue, limits, restore drill | Signed test webhook, leased jobs, fair turns, one attempt per reply |
| 21, 22 | Notes cleaned up, replies from the signed-in Inbox | Access checked when queued and again when sent |
| 23 | Phone-first design and one-command demo | Shared kit in `shared/ui.tsx`, real SQL running in memory |
| 24, 25 | Pipeline, custom fields, notes, follow-ups, permission records, CSV | Versioned edits, so two people cannot overwrite each other |
| 26, 27 | Templates, campaigns, chatbot builder | Audience frozen when confirmed; bots can only move forward |
| 28, 29 | Reports, API keys, webhooks, export and erase, finished chats | Keys stored as fingerprints, erasing covers every table |
| 31 to 33 | Duplicate merging, clean-up, closing a workspace, template buttons, files on phones | Merging moves everything, deletion waits 30 days |
| 34, 38 | WhatsApp-style look, light and dark | WhatsApp's colours, our own artwork, no Meta logo (ADR 011) |
| 35 | Team notes in chats, template pictures, template step in automations | Notes have their own table, so they can never be sent |
| 36 | Customer approvals, account recovery | Five places; sign-in level is read live |
| 39 | Leads from Meta ad forms (practice) | One entry point, once per submission |
| 40 | Unfinished work survives leaving the app; clearer import | The page stays covered in memory and access is checked again |
| 41 | Delivered and read ticks, chats from ads, extra form answers, settling unconfirmed messages, cleaned pictures, Android dark mode, switched-off Meta connection | Migrations 038 to 040, `shared/picture.ts`, `server/meta.ts` |
| 43 | Drag-and-drop chatbot page and lead board | `shared/canvas.ts` holds the drawing rules, the database checks them again |
| 44 | Saved replies, templates and assigning in chats, Home page, higher limits on request, more automation steps, pictures and PDFs in chats | Migrations 041, 042, 044 and 045. Two parts built side by side in separate copies, then reviewed and tested together |
| 45 | Every conversation can be reached | Search and paging moved into the database (migration 046). Before, the app only knew the latest 50 |
| 46 | Whole templates in chats, several deals per person, notifications inside the app | Migrations 047 to 049. Amounts are a record only, nothing is paid in the app |
| 47 | Every screen tidied on phone and desktop | One header per page, a + menu in chats, grouped More menu, compact lists, chatbot steps in a toolbox. No database change |
| 48 | Hindi for the daily screens | Exact phrases in `shared/hindi.ts`, English for anything missing. Names, messages, stages and tags are never translated |
| 49 | Stage colours, business types, tags in chats, custom fields in search and campaigns, automations for due follow-ups | Migration 050. `start_workspace` creates the workspace, its stages and time zone in one step |
| 51 | Security review and heavy-use check | Migration 051. Every callable function is attacked with another customer's real IDs, by a removed member and by an analyst: nothing leaked or changed. With 5,000 leads: Home 370 to 46 ms, board 389 to 5 ms, chat list 518 to 170 ms, one export page 274 to 21 ms. Web pages now have a content security policy |
| 52 | Hindi for every settings page | `shared/hindi-settings.ts`. A label before a colon is translated and its value left alone, so names and numbers stay as written |
| 53 | Automations on chosen days | Migration 052. `schedule_events` adds one event per lead, automation and day in the workspace's time zone, so restarts and changed hours never repeat a lead |
| 54 | Rights for one person | Migration 053. Three columns on `memberships`, checked in the five places that decide who sees a lead. A trigger resets them on a new role or leaving, and each change is in History |
| 55 | Report filters and copies | Migration 054. `lead_report` takes a person and a source; `workspace_report` stays for older apps. Copies are new drafts, so nothing sends until it is confirmed again |
| 56 | Drafts | `shared/drafts.ts`, in memory only. Holds the person's own words and the ID of an unconfirmed send, so a retry cannot send twice. Customer data still disappears offline |
| 57 | GitHub checks in three jobs | The screen tests moved out of `verify` into `screens`, because together they passed the 10-minute limit. The same tests run |
| 58 | Waiting chats and Hindi dates | Migration 055 counts chats without a lead for people who see every lead, never erased ones. All dates go through `when` and `fill` in `shared/say.ts`; a test refuses direct formatting |
| 59 | Lowering a raised limit | Migration 056, `lower_limit`, operators only, never below the standard limit, recorded in the workspace's history |
| 60 | Android test app | `.github/workflows/phone.yml` builds it on branches named `phone/…` and tries it on an emulator (`tests/phone.mjs`). `npm run demo:phone` lets phones on the same Wi-Fi reach the demo |
| 61 | Many people at once, attacks and a restore drill | `tests/at-once.mjs` runs the real migrations on a real PostgreSQL server with 16 people and 3 workers. It found that six functions locked records in different orders, so the database sometimes cancelled one: fixed in migration 057. It also cuts connections half way, closes a busy workspace, and in CI restores a backup taken meanwhile. `tests/isolation.test.ts` sends hostile input to every argument of every function |
| 62 | The demo inside the Android test app | The same SQL and practice workers run on the phone in a hidden page (`mobile/inside/`), so a tester needs no computer. Photos over 1 MB are made smaller on the device |
| 63 | Four audits and a package for a real server | Four separate test agents attacked access, checked every calculation, used every screen and read the Android code. Their proofs became `tests/audit.test.ts` and `tests/audit-logic.test.ts`. `infra/` holds the web pages, worker and encrypted backups as containers, and `tests/launch/rehearsal.mjs` launches, breaks and restores them in CI. Nothing is deployed |

## Ad welcome, shop and practice assistant (PR 65)
The plan came first: `docs/PLAN_SHOP_AI.md`, with ADR 012 and 013. A shared base (migration 062) was written, then three agents built one part each in their own copy, side by side. The parts were joined with `tests/shop-ai-joined.test.ts` for the places where they meet.
Three other agents then tried to break the result. What they found, all fixed with tests:
- **Permission:** a no was lost when the form was off or another field was wrong, when one of two leads with the number was erased, and when a shop repeated an old tick.
- **Shop:** customers who had bought still got a cart reminder, updates showed the wrong state, and typed details could vanish.
- **Assistant:** 16 of 143 test messages got a confidently wrong answer, an old price could be sent, and a 2 KB PDF could take 2 GB of memory. Now no wrong answer in those 143, at the price of more handovers.
- **Many at once:** the test on a real PostgreSQL found two workers blocking each other on one automation template (migration 068).

## R1 · Restore review
The restore script creates a marker before importing CRM data. An updated worker checks for both the incomplete and completed markers before processing each round. The rehearsal expects HTTP 503 before administrator release and healthy service afterwards. See TASKS.md for the remaining reconciliation work.

## R2 · Restored queue inventory
The restore administrator can inspect counts by workspace, queue and state during the hold. The report has no message bodies, phone numbers or release action. Missing post-backup events must still be reconciled independently.

## R2 · Delivery evidence rehearsal

The test snapshots a queued reply and campaign, lets the synthetic source finish, and compares its results with the held restored copy. The planner matches workspace, message kind, item and any existing attempt. Duplicate evidence is idempotent. Conflicting or missing evidence keeps messages on hold. The report does not change queue rows or authorize release. A real independent source and safe settlement remain outstanding.

## R2 · Repeated recovery in disposable databases

The source database survives in these tests. Its accepted attempt IDs, erasure records and STOP fingerprints are read after the backup. Missing delivery evidence rolls back settlement. Two passes with complete evidence preserve quota totals and the original attempt IDs. Two subsequent worker rounds produce no repeated sends. Separate privacy checks cover failed role authorization, incomplete imports and a duplicate contact in another workspace. No production replay code or external journal was added.

## Made for each kind of business
| Pull requests | What | How |
|---|---|---|
| 73 | Practice volume | A simulator on the Usage page and a separate measurement of the queue with five workspaces |
| 74 | Kinds of business and sections (C0) | Migration 073. 12 kinds and Start blank are data in `shared/packs.ts`. The menu follows the saved sections, and a hidden section refuses new records in the database |
| 75 | Properties for real estate (C1, first part) | Migration 074. Unique things are `items`, who has them is `item_claims`, and an index allows one buyer for each flat. Holds end by themselves |
| 76 | Name, logo and shared notes | Even more Chat everywhere through `shared/brand.ts`, bright green logo from `brand/`, SECURITY.md, this log, and rules for two tools working at once (ADR 016) |

GitHub's sign-up test caught that a new owner could not create a first workspace in 74, fixed before merging. Screenshots caught plots without a price shown as ₹1,000 Cr in 75.

## How it was tested
Every pull request had to pass all GitHub checks before merging: types, database tests, browser tests at phone and desktop size, both phone bundles, real Supabase sign-in and a parallel limit test. Safety rules were also broken on purpose to see a test fail. **Never tested:** a physical phone, Meta's live service, a hosted server, real load.

## What is left
| Step | Who | Note |
|---|---|---|
| Meta business account, test number | Owner | Then the switched-off code can be tried with a test number |
| Connect it: match numbers and message IDs, store Meta's events, sync templates, sign-up screen | Coding tool | After the step above. List in `docs/meta-connection.md` |
| Hosting, secrets vault, backups, alerts | Owner approves, coding tool sets up | |
| Android phone test | Owner | iPhone work waits, at the owner's request |
| Privacy and legal review, trademark search | Owner | The name is Even more Chat (ADR 016) |
| Pilot with a few customers, then stores | Both | |
| A real AI service for the assistant | Owner decides, then coding tool | The practice one only quotes. Needs an account, a cost limit and a privacy review |
| A real online shop connection | Owner names the shop, then coding tool | Practice carts and orders only today |

### D1 · Unlinked chats

Migration 072 checks owner access on each page of 20 threads and records export activity. Existing lead JSON stays compatible. TypeScript, workspace and unlinked database tests, English and Hindi browser suites passed locally. Browser coverage checks the two downloads against the same fixture.

### D2 practice volume and queue measurements

The Usage simulator scales a fixed example. Separately, one local PGlite run per size on Windows measured enqueue and drain times in milliseconds. 100 jobs took 18 and 135, 1,000 took 156 and 1,503, and 10,000 took 1,360 and 41,414. All five workspaces received equal turns in the first batch and equal totals. Processing time per job rose with backlog. Investigate before estimating capacity. K-032 remains open for chat list performance.

D3 · PR 78 · Shared local connection exercise in Ads and Orders. Stable request IDs across reconnection. TypeScript and all 7 focused tests passed locally including owner-only RPC checks and duplicate counts. Live permissions remain unverified.

C1 · PR 77 · Took over site visits, removed the one-time start note and reproduced six failures. Fixed the array fixture and section order assertion. Fixed real empty, multidimensional and integer overflow input cases in unmerged 076. 17 focused tests passed.

C1 PR 77 adds the weekly calendar, hours, lead and chat booking, simulated details, status changes, Hindi and tests. Nonexistent local times and visits spanning a daylight saving jump are excluded from offered slots. Local browser checks passed. D3 PR 78 passed all four GitHub checks and merged into develop at 6795772.

PR 77 merged into develop (ec58c06). All four checks passed on 9f13c43. GitHub run 51808738153 confirmed the simultaneous host reservation test. C1 continues with booking stages in 077.

PR 79 · Migration 077 and Deals controls add one open enquiry per flat, explicit buyer confirmation, withdrawal, property grid synchronization, Hindi and export coverage. Local npm run check passed 261 tests. Follow-up TypeScript and six focused checks passed. PostgreSQL concurrency awaits CI.

PR 79 follow-up · Practice schedule testing exposed a workspace_closed error when deletion tried to anonymize a booked claim. Final cleanup now defers claims and visits to the existing foreign-key retry loop. All 18 focused tests passed locally.

C1 payments · Migration 078, `shared/due.ts`, `shared/DueLine.tsx`, `shared/LeadDues.tsx`, `shared/SendDue.tsx`, `shared/Payments.tsx`, `shared/qr.ts`. Taken over from Codex after its claim. See docs/adr/015-payments.md.

C1 payment reminders · PR 81, migration 079. Events `soon`, `today`, `overdue`, `received`, `refunded` start automations; recording money cancels a waiting reminder.

C1 offers · PR 82, migration 080, `shared/offer.ts`, `shared/Offers.tsx`, `shared/SendOffer.tsx`. The database checks the dates again when an offer is sent.

C1 visit-to-booking report · PR 83, migration 081, `shared/VisitReport.tsx`. Each person counts once; a booking counts only after the visit, in the same project, while it stands.

C2 own sections · PR 84, migration 082. Definitions and values are JSON checked by the database on every save. Erasing a lead deletes its entries, joining moves them, the export names them.

C2 own-section automations · PR 85, migration 083, trigger `own` in `shared/automation.ts`. An event is kept per step; the sender checks again that the entry is still on it.

C3 courses · PR 86, migration 084, `shared/Courses.tsx`, `shared/SendCourse.tsx`. Courses and batches reuse the catalogue table of properties. A sent course leaves out batches that closed.

C3 applications · PR 87, migration 085, `shared/Applications.tsx`. The last seat is given once, also when two people press at the same moment. Erasing a lead deletes its applications, joining moves them, the export names them.

C3 papers · PR 88, migration 086, `shared/AskPapers.tsx`. The course holds the list, the application only the names that came, so a changed list applies at once.

C3 paper reminders · PR 89, migration 087. An application starts automations like a payment does. Whoever changes it first stops its old messages.

C3 calls and visits · PR 90, migration 088. A call takes its time in the same table as a visit, so one person is never booked twice.

C3 giving leads · PR 91, migration 089. The worker gives a new lead by the first rule that fits, whole words only, to the agent with the fewest open leads.

C3 admissions report · PR 92, migration 090. Counts the people who came in the chosen time once in each group, and the seat they still have.

C3 fees · PR 93, migration 091. A fee is an ordinary payment with a link to its application, so UPI codes, reminders, refunds and the bank check work as they did.

C3 student and parent · PR 94, migration 092. The other person is a lead of their own, so permission, opt-out and the chat are theirs. Changing who gets messages stops the ones that wait.

C4 sizes and colours · PR 95, migration 093. A size is a product row under the main one, so orders, stock, restocking, files and outside shops work as before.

C4 coupon codes · PR 96, migration 094. A code is part of an offer. The database works out the discount and counts uses under a lock; a cancelled order gives its use back.

C4 UPI for orders · PR 97, migration 095. One payment for each order, always its total. Practice only.

C4 order messages · PR 98, migration 096. Ready messages for each order step, the courier name, and a coupon in cart reminders that is checked again before each message.

C4 returns · PR 99, migration 097. Asked, approved, picked up, received, then refunded or exchanged. Stock goes back once, and a refund is never more than what was paid.

C4 sales report · PR 100, migration 098. Sales by product and coupon, refunds and return reasons, counted as the totals of Orders.

C5 people and services · PR 101, migration 099. Doctors and staff with timings, branches and leave, and services with a fee and a follow-up fee, sent in a chat.

C5 appointments · PR 102, migration 100. Booked by the team from a lead or chat, only at free times. Leave shows how many planned appointments need another time.

C5 follow-up days · PR 103, migration 101. The reminder starts on the chosen day, not when a newer appointment with the same person exists. Also fixes `valid_template_step`, which refused the appointment parts of 100.

C5 self-booking · PR 104, migration 102. One automation step that asks for service, person, day and time with numbered answers. It offers times at least one hour ahead within 14 days, at most three planned appointments for a lead, and hands over when it cannot help.

C5 fee by UPI and bookings report · PR 105, migration 103. One payment for an appointment, due on its day, cancelled with the appointment unless money was recorded. The report counts appointments whose time has come.

C5 memberships · PR 106, migration 104. A sold membership keeps its plan name, price and last day. A renewal points at the one it follows, so it can happen once and starts the day after. Reminders a week before, on the last day and the day after stop when it is renewed or cancelled.

C6 quotes · PR 107, migration 105. A sent version is frozen by the database, and a change makes the next version. The total is counted on the server and must equal what the person saw. Payment parts of an accepted quote must add up to its total.

Reminder timing · PR 107, migration 106. GitHub's concurrency test caught a paper reminder that survived the paper arriving at that instant. Reminders now take the phone line lock before anything else, as changes do.

C6 jobs · PR 108, migration 107. One record for a first look and for the work. The person who goes must be allowed to see the lead. Two jobs of one person at overlapping times are pointed out, not refused, because arrival times are only a window.

C6 packages · PR 109, migration 108. One list for travel and events. A quote copies the package when it starts, so changing or deleting a package never changes a quote.

C6 rooms · PR 110, migration 109. Rooms are counted per night, so a guest who leaves in the morning frees that night. Holds end by the clock, without a worker. The price is counted by the database and must equal what the person saw.

C6 bookings · PR 111, migration 110. One table for trips and events. A date is confirmed only on an accepted quote, or without a quote. Quotes got a place, so the report can say which one sells.

C6 vehicles · PR 112, migration 111. A model says how many cars it has for test drives. The fullest half hour decides if one is free, and the phone uses the same rule to grey out times. Test drives and services share one table, because both need a person, a day and a time.

C6 food · PR 113, migration 112. The menu and food orders are the products and orders of the shop, with a veg mark, pick-up and kitchen words, so UPI, stock, coupons and automations work as they did. Tables are counted by size: the fullest half hour decides how many are free, as for test cars.

C6 finance · PR 114, migration 113. Policies are the memberships of 104 with a company, a policy number and their own price, so renewals, UPI and automations are shared. Reminders now also come 30 and 15 days before the end, for gyms too. New are applications that go to several companies, with a paper checklist.

C6 wholesale · PR 115, migration 114. Products get a pack, a smallest order and up to five prices by quantity, worked out in `order_items`. An accepted quote becomes one order at the quoted price. An order can leave in parts; the last part ships it. New are dealer companies with several contacts, and sales and overdue money by dealer and area.

+ ready-made sections · PR 116, no migration. Examples for each business in `shared/ready.ts` are copied into a section of the company's own (082), so access, automations and the lead page work as before. A test adds every one in English and in Hindi.

+ messages some time later · PR 117, migration 115. One new start for automations covers review requests, buy again, "we miss you" and birthdays. The view `crm_fake.finished` says what is over in every kind of business. Checked again when the message is written: a return, a new visit or a new order stops it.

+ money · PR 118, migration 116. A receipt is written from the recorded entry while the payment is locked, so an entry that is being taken back gets none. The report counts what is left of each payment, and skips entries that were taken back.

+ for the owner · PR 119, migration 117. A chat nobody answered is worked out from the messages when the list is asked for, so an answer ends the warning by itself. Chat links are plain wa.me addresses made on the device.

+ points and refer a friend · PR 120, migration 118. Points hang on the payment entry, so taking an entry back or refunding it takes the points too, whatever the settings are by then.

+ gift cards and dealer schemes · PR 121, migration 119. A card is locked while it is used, so its balance cannot go below nothing. Scheme progress is worked out from the orders of a company's people, so a cancelled order leaves it at once.

+ waiting list, queue number and running late · PR 122, migration 120. Numbers are given with the doctor's row locked. Also fixed: a closed workspace with an appointment for a service was never deleted after 30 days, because clearing the link counted as a change.

+ class timetable with seats · PR 123, migration 121. Weekly classes in Memberships. A change that would take booked people away is refused (CL001), a full class too (CL002).

+ reminders before a booking, and video visits · PR 124, migration 122. A fourth timed start, read from one view of everything planned; the message can name what, day, time and place. A video link takes the place of the map.

+ collections, sold out for today, back in stock · PR 125, migration 123. Sold out counts for one day only, so nothing has to switch it back. Those who asked are told by hand in an open chat, or by a fifth timed start with a template.

+ dealer price list, credit limit, extras · PR 126, migration 124. A company price is used by the server when an order is added up, never above the usual or bulk price. The credit limit only warns. Extras are kept on the order line with their price of that day.

+ branches, a home page for each role · Migration 125. The owner sets up branches with their areas and staff. A lead gets its branch by hand or by area words, and an agent there gets it. Reports count by branch. Home shows money first to owners and managers and today's work first to staff.

Dine-in step 1: tables, one bill for each table, GST · Migration 126, on `feature/dine-in`. Its own tables, because an order of the shop always needs a lead (ADR 017). One function lets orders in, for staff now and guests later. The bill fixes its sums and number when it is made.

GitHub now has five checks: the unit tests run as `verify` and `verify-2`, half of the files each, because together they passed the 10-minute limit. The same tests run, and a merge needs all five.
