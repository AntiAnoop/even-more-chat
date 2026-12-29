# Dine-in: order at the table, stay in touch on WhatsApp

Plan agreed with the owner on 29 December 2026. It extends the restaurant category (ADR 014, migration 112). Decisions are in [ADR 017](adr/017-dine-in.md). Everything stays in practice mode until step 5.

**Goal.** Take the friction out of ordering at a table, and start a lasting relationship: the restaurant gets the guest's number and permission, so it can wish them on birthdays and send offers later. It must stay very simple for the owner.

**See it.** Open [demos/dine-in.html](demos/dine-in.html) in a browser: guest's phone and café screen side by side, made-up data, dish photos left out. The words and the order of the steps there were approved. The code is only a mock-up: do not copy it into the app.

## The flow

1. Each table has its own QR code. It opens our menu page with the table already known. No app, no sign-in.
2. The guest taps dishes, sees the total with GST and sends the order. It reaches the kitchen at once.
3. Then a pop-up asks for the WhatsApp number, for the food alert, the bill and the owner's gift. "Also send me offers" is a separate box and starts unticked. Skip is there unless the owner made the number necessary.
4. WhatsApp sends "Order received" with a Claim button. Tapping it proves the number, puts the gift on the bill and opens the 24-hour window.
5. The rest happens on the page: status, Order more (earlier dishes are locked), Get bill.
6. Staff accept only the first order of a table and choose 5, 10 or 20 minutes. Later orders go straight to the kitchen.
7. One bill for each table, from the first order until somebody asks for the bill. Then ordering stops. Staff can reopen it.
8. Payment is at the counter. Staff mark the bill as paid. The app takes no money (ADR 015).
9. WhatsApp sends the bill, a thank-you and a question for the birthday, day and month only.
10. The owner chooses the gift: none, a free dish or a discount, the smallest order for it, and whether the number can be skipped. No gift is on by default.
11. On the next visit the same phone is recognised: "Your usual?", and no number question.

## What exists and what is missing

| Part | State before this plan |
|---|---|
| Dishes, photos, veg marks, extras, sold out today | Built (064, 112, 123, 124) |
| Food orders for pick-up and delivery | Built (112). Each needs a lead, so they do not fit a guest without a number |
| Table bookings by size and time | Built (112). There is no "Table 5" |
| Leads, permission, STOP, birthday field, yearly message, campaigns | Built |
| Coupons with a smallest order | Built (094). A free dish is not possible |
| QR drawing | Built (`shared/qr.ts`) |
| Tables with a name, one bill per table, GST | Step 1 |
| Guest page, cart, number pop-up | Step 2 |
| Café screen in daily use, owner's gift, report | Step 3 |
| WhatsApp messages of this flow | Step 4 |
| Live sending | Step 5, owner approval needed |

## Steps

Each step is one branch and one pull request, shown to the owner before the next one starts.

### Step 1: tables, one bill per table, GST
Built, PR 128. The owner asked for it on main and in the test app on 30 December 2026. Branch `feature/dine-in`, migration 126.
- Owners and managers add tables by name, for example 1 to 12, and set GST (none, 5% or 18%, with the GST number).
- Staff add dishes to a table, accept a guest's order with its minutes, mark food ready, make the bill, mark it paid and reopen it.
- "Try a guest order" stands in for the guest page until step 2.
- The way in for a guest order is `crm_fake.place_table_order`. Step 2 must use it and add no second one.

How it is built: `place_table_order` puts an order on the live bill of its table, or opens one. `move_table_order` accepts, finishes and takes off. `move_table_bill` makes the bill, reopens it, marks it paid and takes that back. `table_floor` is the one read. Every change of a table waits on advisory lock 7126 of the workspace. Screens are in `shared/DineIn.tsx`, reached from Table bookings. Tests: `tests/dine-in.test.ts`, `tests/demo-dine-in.mjs`.

The same branch pins `node-forge` 1.5.0, an Expo build tool, because `pnpm audit` reported 1.4.5 on 29 December.

Not in step 1, on purpose: guests have no page, bills have no customer, the food report leaves dine-in out, and bills are not in an export.

Done when: two people cannot open two bills for one table, a repeated request adds nothing twice, the bill adds up to the paisa, other companies see nothing, and it works at 360 px in English and Hindi.

### Step 2: the guest page
- A secret code for each table in the address, `/t/<code>`, which the owner can replace. Print one QR code for each table with `shared/qr.ts`.
- Its own small Vite page, so a guest never downloads the CRM. Goal: usable within 2 seconds on a slow phone.
- Guests have no account. They reach only a few new functions that take the table's code, never a table of the database. Limit calls for each code and phone, cap items and quantities, and never return names, numbers, notes of the team or stock counts.
- A phone gets its own secret when it orders. It sees only its own orders. After a lost page, scanning again brings it back.
- Number pop-up: an existing lead with the same number is used, otherwise a new lead is made. A typed number is unproven until Claim. Permission for offers is stored with its evidence, and only for a ticked box.
- `table_bills` gets a guest. Then the bill must be covered by `merge_leads`, `erase_lead` and `lead_file` (see 112 for the pattern, tests/privacy.test.ts checks it).

### Step 3: the café screen and the owner's choices
- "Table orders" becomes the first thing staff see in a restaurant, with a sound for a new order.
- The gift: nothing, a free dish or a discount before tax, first visit only, once for each proven number. A line tells staff to serve it.
- A warning when a table has been open for long, so new guests never land on an old bill.
- Dine-in in the food report, tables that gave a number, and bills as a file for the accountant.

### Step 4: messages, in practice mode
- Order received with Claim, food is ready, bill, paid and thank you, birthday. About four for each table.
- Everything after Claim is an ordinary reply inside the 24-hour window. Only "Order received" needs an approved utility template.
- Today `crm_fake.template_block` wants marketing permission for every template. A message about a guest's own order must not need it, and STOP must still win. This changes a safety rule: write an ADR and ask the owner first.
- Reading a birthday typed in the chat, and "Your usual?" on the page.

### Step 5: live
Needs the owner: a server, a domain, a WhatsApp Business number, approved templates and the open points of [meta-connection](meta-connection.md). Then one real café, with staff who know it is a test. No owner is shown the demo as a promise before that.

## Open questions, with what we do until the owner decides

| Question | For now |
|---|---|
| Two friends at one table, two phones | Both order on the same bill. Each sees only their own orders |
| Who may ask for the bill | Any phone that ordered at this table. A phone that has not ordered cannot |
| Free dish and GST | The free dish is on the bill at ₹0. A discount comes off before tax |
| Is it a tax invoice? | It has a running number, GST number and the tax split, but an accountant has to check it before real use |
| Rounding to whole rupees | No rounding. The bill shows paise |
| Tips and service charge | Not included |

## Not now
Payment inside WhatsApp or by a gateway, printers, waiters' names on tables, splitting a bill, moving a table, reservations on the guest page and home delivery.
