# Roadmap — actual execution checkpoints

Order is dependency-driven, not one giant build prompt or guaranteed public date. Local P1 can proceed while P0 external checks are pending; no real account/customer launch without P0 and applicable gates. Estimates roughly 5–7 months at 4–6h/day, subject to available time and reviews.

| ID | Goal | Gate/exit |
|---|---|---|
| P0 | Official provider and infra evidence | Tech Provider/embedded signup/current permissions, direct customer liability, INR/UPI eligibility, template library/coexistence, Lead Ads, Apple/Google policy/fees, VPS/free quotas. Owner approves real/test/spend actions. |
| P1A | Repo and reproducible foundation | Pinned compatible tools, shared packages, Expo+web+worker minimal shells, mock adapter + actual local check, CI plan/scripts, synthetic setup. Verify second-machine reproducibility. |
| P1B | Tenancy and auth | M001 + RLS/grants, auth/demo/approval, native/web route and two-tenant security tests. |
| P1C | Durable mock messaging and usage | M002/M004/M005 targeted, signed fake events, leases, intents/atomic quota, unknown outcome, basic shared Inbox/Usage, restore drill. |
| P2 | Official connection and messaging | P0 permissions, approved test asset and charge acknowledgment, verified inbound/outbound, templates and provider observations/quote, native push/auth, reconnect and crash tests. |
| P3 | CRM/consent/team | M003, pipelines/custom fields/assigned scopes/import/export, consent/suppression, web/native daily work. |
| P4 | Campaigns/automation/bots | M006, consent and immutable quote/snapshot, bounded bulk, workflow versions and simulator/steps, human takeover, quota fairness. |
| P5 | Integrations and reporting | M007/M008, approved Lead Ads/CSV/API/hooks, cost evidence/usage, privacy, analytics, account health. |
| P6 | Full launch | private pilot headroom, backup restore, approved operational/security/privacy/store/distribution, Android+iOS real devices, all initial standard modules. |
| P7 | Later AI | M009, business support only customer-owned documented model, privacy and token guard, human suggestions/FAQ handoff, no platform costs. |
| P8 | Enterprise later | measured cost, capacity, separate contracts/review and approved funding, no removal of free standard features. |

See docs/BUILD_BRIEF.md sections 18–21 for detailed acceptance gates. Track statuses in PROGRESS, not by rewriting the roadmap. Each task has testable vertical functionality, failure states, permission and docs.

## Plan ahead

The owner's order, agreed on 25 December 2026. Each part is finished, tested and shown to the owner before the next. Features for each kind of business: [FEATURE_OPTIONS](docs/FEATURE_OPTIONS.md). What they share: [CATEGORIES](docs/CATEGORIES.md).

| Step | What | State |
|---|---|---|
| C0 | Kinds of business, own menu, + page | Done, PR 74 |
| C1 | Real estate: Properties | Done, PR 75 |
| C1 | Real estate: site visits, with the shared calendar | Calendar and visit booking passed PR 77 |
| C1 | Real estate: bookings, UPI payments in practice, offers, brochure files, visit-to-booking report | Bookings done, PR 79. Practice payments done, PR 80. Payment reminders done, PR 81. Offers done, PR 82. Visit report done, PR 83. Left for later: uploaded brochure files |
| C2 | Build your own section | Fields, steps, customer, private (PR 84). Automations (PR 85). Next: reports, import, calendar and payments on it |
| C3 | Education | Courses and batches (PR 86). Applications (PR 87). Papers (PR 88). Paper reminders (PR 89). Calls and visits (PR 90). Giving leads (PR 91). Admissions report (PR 92). Fees (PR 93). Student and parent (PR 94). All Musts built |
| C4 | D2C and boutique | Sizes and colours (PR 95). Coupons (PR 96). UPI for orders (PR 97). Order messages (PR 98). Returns, exchanges and refunds (PR 99). Sales report on `feature/c4-sales-report` (migration 098). All Musts built |
| C5 | Clinics, then salon and gym | People, timings, leave and services (PR 101). Appointments (PR 102). Follow-up days (PR 103). Self-booking in the chat (PR 104). Fee by UPI and report (PR 105). Memberships, renewals and their report (PR 106), the last Must of C5. C6: quotes (PR 107), jobs (PR 108), which complete the Musts of services. Packages (PR 109). Rooms (PR 110). Trip and event bookings with their report (PR 111). Vehicles, test drives and services (PR 112). Menu, food orders and tables (PR 113). Company applications, policies and renewals (PR 114). Dealers, price by quantity and goods in parts (PR 115), the last Musts of C6 |
| C6 | The other seven kinds | |
| + | The + features, in shared groups | Order and state in [PLUS_FEATURES](docs/PLUS_FEATURES.md). The owner asked for them on 26 December 2026. Ready-made sections (PR 116). Messages some time later (PR 117). Receipts, monthly parts and the money report (PR 118). Alerts, yesterday's summary and chat links (PR 119). Points and refer a friend (PR 120). Gift cards and dealer schemes (PR 121). Waiting list, queue number and running late (PR 122). Class timetable (PR 123). Reminders before a booking and video visits (PR 124). Collections, sold out for today and back in stock (PR 125). Dealer price list, credit limit and extras (PR 126). Branches and a home page for each role on `feature/c7-branches` (migration 125) |
| C7 | Going live: Meta, hosting, reviews, stores | Only with the owner's yes. Open points in [SECURITY](SECURITY.md) |

## Current position

P1, P3, P4 and P5 are usable locally with made-up data. P0 and P2 wait for Meta. See PROGRESS.md for status, HANDOFF.md for the next task and docs/BUILD_LOG.md for what was built and how. The original P1A-01 issue is complete except for a second-machine and real-device check.
