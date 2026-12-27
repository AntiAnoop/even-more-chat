# What is built

State on 27 December 2026, develop after PR 127 (migrations up to 125). This is the short list for a new chat. Details: [HANDOFF](../HANDOFF.md), [build log](BUILD_LOG.md), [+ features](PLUS_FEATURES.md), [every option](FEATURE_OPTIONS.md).

**Everything runs on made-up data.** No real WhatsApp message, payment, AI provider or Meta account is connected, and nothing is deployed.

## For every business
- **Chats:** inbox, replies, files, team notes, saved replies, STOP handling, 24-hour rule, chat link with QR code.
- **Leads:** own stages and fields, tags, follow-ups, deals, duplicate merge, import and export, giving leads to the right agent.
- **Sending:** message templates, campaigns, automations and chatbots, Meta ad leads (practice).
- **Team:** owner, manager, agent and analyst, permissions, branches with their own staff, leads and numbers.
- **Home and reports:** money first for owners and managers, today's work first for staff, daily summary, warning when nobody replied, reports for each kind of work.
- **Payments:** ask by UPI, plans in parts, record what came, receipts, reminders, overdue list, collection report. Staff check the bank; a screenshot is no proof.
- **Own sections:** build your own list with fields and steps, or add one of 54 ready-made ones with +.
- **Other:** AI assistant (practice), API keys, webhooks, usage limits, history, data export and closing, English and Hindi, light and dark, web and Android test app.

## For each kind of business
| Business | What it starts with. More can be added with + |
|---|---|
| Real estate | Projects and flats, site visits, payments, offers |
| Education | Courses and batches, applications with papers, calls and campus visits, payments, admissions report |
| D2C, boutique, retail | Products, orders, offers and coupons, left carts, returns, order messages |
| Doctors and clinics | Doctors with timings and leave, services, appointments, payments |
| Salon, spa, fitness | Staff, services, appointments, memberships, class timetable, payments |
| Travel and hotels | Packages, rooms, quotes, bookings with holds, payments |
| Restaurant and food | Menu, food orders through the kitchen, table bookings, payments |
| Automobile | Vehicles, test drives and service, quotes, payments |
| Insurance, loans, finance | Applications to companies with papers, policies and renewals, payments |
| Home and professional services | Services, quotes, jobs, payments |
| Events and weddings | Packages, quotes, bookings by date, payments |
| Wholesale and manufacturing | Dealers, quotes, products with bulk prices, orders in parts, payments |
| Start blank | Nothing chosen; the owner adds what is needed |

## The + features
1. 54 ready-made sections.
2. Messages some time later: ask for a review, buy again, we miss you, birthday or yearly date.
3. Money: receipts, plans in monthly parts, collection report.
4. For the owner: daily summary, no-reply warning, chat link and QR code.
5. Rewards: points, refer a friend, gift cards, dealer schemes.
6. Calendar: waiting list, queue number, running late, class timetable, video visits, reminders before a booking.
7. Catalogue: collections, sold out for today, back in stock, dealer prices, credit limit, extras.
8. Company: branches, a home page for each role.

## Known gaps
- Leads: no branch filter in the list. All branches share products, prices and stock.
- Catalogue: a collection goes out as text without photos; the menu message holds at most 60 dishes; vehicles have no photos.
- Bookings: customers cannot book a class in the chat; waiting-list times are booked by staff; video links are made by hand.
- Rewards: points and gift cards do not change the bill by themselves; points do not expire; dealers get no message about scheme progress.
- Files: no brochure upload; customer payment screenshots are not kept.
- Payments: UPI links cannot be tapped in every place, and Razorpay is not built. Payment reminders always go 3 days before.
- Own sections: at most 10, without sums, photos or reminders of their own.
- Alerts show only inside the app.
- Open risks are in [KNOWN_ISSUES](../KNOWN_ISSUES.md).

## Not done, and needs the owner's yes
- Testing on a real phone (the app passed only on a virtual phone), and an iPhone version.
- Going live: Meta account, real WhatsApp, real payments, server, app stores, legal and privacy review, an outside security review.
- Medical records and prescriptions: only after legal advice.
- PR 69 (late ad leads) is on hold.
- Decisions: what is free, who pays for AI, trademark check.
- Make the GitHub repository private again when the build is complete.

## Phone test app
[Android app of 27 December 2026](https://github.com/AntiAnoop/even-more-chat/raw/phone-app/4719cf0fda10/crm-test.apk). It holds everything above. Any made-up password works with the sample accounts listed when the practice app starts.

## Starting a new chat
Say: "Read docs/WHAT_IS_BUILT.md in the whatsapp-crm project. Discussion only, write no code." For building, read [AGENTS](../AGENTS.md) and [HANDOFF](../HANDOFF.md) as well. The next free migration number is 126.
