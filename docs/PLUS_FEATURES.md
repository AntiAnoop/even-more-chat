# The + features: what is shared and in which order

Every + line of [FEATURE_OPTIONS](FEATURE_OPTIONS.md) belongs to one group below. Each group is one shared part that many businesses use, so it is built once. Before building a line, check what the app already does, because some are partly there.

| Step | Group | What it covers | State |
|---|---|---|---|
| P1 | Ready-made sections | Lists with fields and steps: visa steps, stitching, measurements, claims, vendors, samples, handover, commission notes and about 45 more | Merged, PR 116 |
| P2 | Messages some time after something | Review request, buy again, service due, birthday, "we miss you", yearly check, trip reminders | Merged, PR 117, migration 115. Still open: reminders before a trip, a job or a table |
| P3 | Money | Receipt message, instalment plans, who may mark money received, collection report | Merged, PR 118, migration 116. Who may mark money received was there already (Team, permissions). Commission is only a ready-made section |
| P4 | For the owner | Daily summary, warning when nobody replied, reply outside hours, chat link and QR code | Merged, PR 119, migration 117. The reply outside hours was there already (Automations, After hours) |
| P5 | Rewards | Loyalty points, gift cards, refer a friend, dealer schemes | Points and refer a friend merged, PR 120, migration 118. Gift cards and dealer schemes merged, PR 121, migration 119 |
| P6 | Calendar | Waiting list that fills free times, class timetable, queue number, doctor is late, video visits | Waiting list, queue number and running late merged, PR 122, migration 120. Class timetable merged, PR 123, migration 121. Video visits and reminders before a booking merged, PR 124, migration 122 |
| P7 | Catalogue | Collections, sold out for today, extras, own price list for a dealer, credit limit, back in stock | Collections, sold out for today and back in stock merged, PR 125, migration 123. Dealer price list, credit limit and extras on `feature/c7-dealer-prices`, migration 124. Next: P8 |
| P8 | Company set-up | Branches, a home page for each role | Last, because it touches every screen |

Limits of P1, on purpose: it is a list with steps. It sends no reminder by itself (the owner can add an automation to it), adds up no money, has no photos and never asks for ID numbers, medical results or uploaded documents. A line that needs more than a list stays open in its own group.

P2 is one start for automations, "Some time later", with three choices: days after a purchase or visit, days without coming back, or every year on a date field. It reads what is over from orders, visits, drives, tables, jobs, stays and bookings (view `crm_fake.finished`), so a new kind of work only needs one more line there. People who withdrew marketing permission get none of them.

Waiting for a Meta account (C7): forms inside chat, payment inside WhatsApp.
