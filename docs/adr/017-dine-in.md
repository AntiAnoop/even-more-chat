# 017: Dine-in orders and one bill per table

Date: 29 December 2026
Status: accepted. The flow was decided by the owner on 29 December 2026. The data model was chosen while building.

**Context.** A guest at a table orders several times, may never give a number, and pays once. An order of the shop (064) always belongs to a lead, has an address, a courier, returns and its own payment.

**Decision.**
- Guests order on our web page. WhatsApp carries only what comes later: alerts, the bill, thanks, birthday and offers. Earlier versions with ordering inside the chat were dropped by the owner.
- Dine-in has its own tables: `dine_tables`, `table_bills`, `table_orders`, `table_lines`. `public.orders` keeps its rule that every order has a lead.
- At most one live bill for each table, enforced by a unique index, not only by code.
- Dish names and prices are copied to the line when it is ordered. Prices come from `crm_fake.order_items`, the same place as other orders.
- GST is chosen by the owner and is off until then, because a small café may not be registered. It is fixed on the bill when the bill is made, in two equal halves, in whole paise.
- A bill gets its number when it is made, not when the table opens, so cancelled tables leave no gaps. Reopening keeps the number.
- Money is recorded by hand, as everywhere in the app (ADR 015).

**Alternatives.** Making the lead optional on `public.orders` would touch permissions, returns, payments, automations, exports and reports for every business. A made-up "walk-in" lead for each table would fill the customer list with people who do not exist.

**Tradeoffs.** Two kinds of food order. The food report must add up both (step 3).

**Rollback.** The migration only adds. Hiding Table bookings under Sections stops new bills, and what is there stays.
