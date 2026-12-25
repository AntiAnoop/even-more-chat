# ADR 014 — categories, sections and shared engines

Date: 25 December 2026
Status: accepted by the owner on 25 December 2026. Step 0 is built in migration 073. See [CATEGORIES](../CATEGORIES.md).
Requirement and decision owner: the owner asked for a fully vertical product. The category is chosen when a workspace is created, a few sections show first, more are added with +, and a company can build its own.

## Context

- The business type is only a choice in the create form. `start_workspace` receives stages and a time zone and does not save the type.
- The menu is fixed per role in `shared/Access.tsx` (`extras`, `groups`). `crm_fake.shop_on` is true when a shown product exists. It is not a setting.
- `products`, `orders`, `order_lines`, `order_events` and `carts` exist and fit D2C. `deals` sit under a lead with open, won or lost, in whole rupees. The shop uses whole paise.
- `lead_fields` has typed fields for leads only.

## Decision

Two layers. **Packs** describe a category as data. **Engines** are shared tables and functions with real rules. A new category should be a pack plus its special parts, never a copy of an engine.

### 1. Category and sections

- Save `category` and `subtype` for each workspace. New table `workspace_sections`: tenant, section key, shown, position, own name (null means the pack's name), version.
- One registry in `shared/sections.ts` lists each section: key, icon, engine, roles, categories, what it depends on, and whether it is finished. Access, Home, the + page, search, reports, template placeholders and automation triggers all read it. No second list of sections anywhere.
- What a person sees = section shown **and** role allows it. Turning a section on never widens a role.
- Hidden is not deleted. Export, erase, merge and closing still cover hidden data. The server refuses new records in a hidden section, checked in one function, `section_on(workspace, key)`. Records in progress can still be finished.
- Before hiding, show what uses it: active automations, open bookings, unpaid dues. Never switch an automation off silently.
- Existing workspaces become `general`. Products and Orders stay shown where any product, order or cart exists, hidden included. `shop_on` then needs both the section and a shown product.
- Changing category adds suggestions only. It does not rename, remove or overwrite anything.

### 2. Packs

- `shared/packs/<category>.ts`: types, first sections, + sections, words, stages, fields, templates, automations, reports, home cards, sample data. Checked by a schema and by one test that runs over every pack.
- A pack is copied into the workspace once, at creation. Later pack changes never touch an existing workspace. The owner can add new suggestions.
- Pack words go through the Hindi lookup. Names typed by an owner are `raw`.
- Pack templates start as drafts. Nothing is submitted or sent by choosing a category.

### 3. Engines

| Engine | Proposal | Rule that must hold |
|---|---|---|
| Catalogue | New `items` with kind, parent, price in paise, capacity, state and typed values. Kinds: project, tower, unit, course, batch, service, room, vehicle | A unit has one live hold or booking at most. Capacity never goes below zero |
| Shop | Keep `products` and `orders`. Add variants, returns and coupons beside them | `order_moves` stays the only list of allowed order states |
| Calendar | `resources` (a person, room or place), `hours`, `time_off`, `bookings` with start, end and state | Overlap is refused by a database constraint, not by the screen |
| Journey | Extend `deals` with kind, item and its own steps. Old deals keep kind `deal` | One open booking for each unit. Old app versions still read deals |
| Payments | `dues`, requests and entries behind one provider contract, see [ADR 015](015-payments.md) | Money goes to the company's own account. Nothing counts as paid without an entry |
| Documents | `checklists` and `checklist_items`: needed, received, checked, refused | A checklist works without files. ID and medical files need a security review first |
| Offers | `offers` with code, value, dates, limits. `offer_uses` | The use limit holds when two people use a code at once |
| Partners | `partners`: broker, doctor, agent, vendor. No login | Not a membership and gives no access |
| Renewals | A due date on a record that raises an automation event | Once per record and date |
| Section builder | `custom_sections`, `custom_fields`, `custom_records`, optional steps | Typed values checked on the server. No formulas and no code from users |

**Which table?** Countable stock is a `product`. One unique thing or a number of seats is an `item`. A company's own idea is a `custom_record`. Do not build flats, orders or bookings on custom records: they need rules the builder cannot promise.

Deals are in whole rupees and everything new is in paise. Convert in one place and name columns so the unit is clear.

### 4. Events and messages

- Every engine reports through the existing automation events with a stable ID: `item`, `booking`, `journey`, `due`, `document`, `offer`, `renewal`, `custom`. Events hold IDs and state only.
- Placeholders come from the registry, such as `booking.time`, `unit.name`, `due.amount`. A template with a missing value is not sent.
- Consent, STOP, the reply window, approval, limits and one attempt stay in the current sending path. No engine sends by itself.
- A changed or cancelled booking cancels its waiting reminders.

## Rules for every new table

- `tenant_id` in the key and in every foreign key, row policies, the `open_only` trigger, writes only through functions.
- If it refers to a lead, access follows `visible_lead`. Add it to `erase_lead`, `merge_leads`, `export_lead`, workspace export and `delete_closed`. The privacy and isolation tests must fail without it.
- Lock order stays as migration 057. New locks on items and bookings come after lead and chat, and go into `tests/at-once.mjs`.
- Additive migrations only. Take the next free number after checking open branches: 071 is used by the open PR 69 branch.
- Hindi, dark mode, phone width and all four roles for each screen.

## Step 0: first piece of code after approval

1. Migration: category, `workspace_sections`, `section_on`, saving a new workspace with its category, and filling in existing workspaces.
2. `shared/sections.ts`, and the menu in `Access.tsx` read from it.
3. Create flow: category, type, preview of the first sections, or start blank.
4. The + page: add, rename, reorder, hide, with a warning about what is in use.
5. Packs for real estate, education, D2C and general, made only of parts that exist. Mixed examples in `shared/marketing.ts` and `shared/automation.ts` move into them.
6. Demo workspaces, one for each of the four.

Done when a new real-estate workspace shows no Products or Orders on web and Android in English and Hindi, an old workspace with orders loses nothing, a hidden section refuses new records on the server, and all GitHub checks pass.

### Built in step 0

- Migration 073: `tenants.category`, `subtype` and `sections_version`, `crm_fake.workspace_sections`, and `crm_fake.section_on(workspace,key)` as the only place that decides. Functions for the app: `start_business`, `workspace_setup`, `save_sections`, `section_use`, `save_business`.
- `category null` means a workspace made by an older app (`create_workspace` or `start_workspace`). It keeps every section.
- A new section needs a line in `crm_fake.section_list()` and the table's key check (new migration), in `shared/packs.ts` (`sections`), in `shared/pages.ts` and in `extras` in `shared/Access.tsx`, and a `section_open` trigger on each table that new records go into.
- Packs are in one file, `shared/packs.ts`. All 12 kinds of business and Start blank have stages, lead details and examples. Sections not built yet are in `coming` and are shown as still being built, never as buttons.
- `start_business` runs before a new owner has two-step sign-in, so it must not call anything that asks for it, such as `save_fields`. The demo always counts as two-step and hides this. `tests/sections.test.ts` checks it.
- Orders need Products. Meta ads and AI assistant can leave the menu, but their settings and incoming leads are not touched.

### Built in step 1: the catalogue (migration 074)

- `crm_fake.items` holds unique things: project, tower, unit. A course, doctor or room becomes another `kind` with its own `section_open` rule. Common columns are name, price in paise and position; what only one kind has is in `details`, checked by the functions.
- `crm_fake.item_claims` says who has a thing. The row without `ended_at` is its state (hold, booked, sold), and none means available. A unique index allows one such row for each thing. A hold past `until` counts as available at once; `crm_fake.end_holds`, called by `tidy`, closes it and writes to the lead.
- `mark_unit` is the only way to change a state. It locks leads, then the item, then the claim. Agents hold and book for leads they may see; owners and managers also sell and open again.
- Another team's lead is never named: `crm_fake.unit_row` asks `visible_lead`. Erasing a person opens a hold and takes the name off a booked or sold flat. Merging moves both.
- `add_units` leaves a flat that is already there alone, so a retry and adding floors later are the same call.
- New sections are hidden for a workspace without a category, so an old app gets nothing by surprise.
- Known gaps: brochures are links, not files; projects without a lead are not in the workspace download, as with products; no price change for many flats at once.

### Built in step 1: the calendar (migration 076)

- `crm_fake.visits` is one row for each site visit: lead, project or place, person, start, end and state. An appointment later becomes another kind on the same table.
- Overlap is refused by the primary key of `crm_fake.visit_times`: one row for each person and quarter of an hour of a planned visit. This replaces the planned `resources` table and exclusion constraint, because it needs no database extension. Rooms can use the same key later.
- Visiting hours are one row for each workspace (`visit_settings`). They decide which times are offered. Staff cannot yet have their own hours or days off, so that part of the plan is still to do before clinics.
- `visit_events` records booked, moved, soon, done, missed and cancelled, each with the time that was true then. Automations start from these, so a message always speaks of the time it was about. Moving, cancelling or ending a visit stops the messages still waiting for its older events, and the sender checks once more before queueing.
- `visit_reminders` runs in the worker and raises `soon` once for each visit and start time. Reminders are only sent when an automation for them is on, within the usual consent, STOP and limit rules.
- Changing a visit locks in the usual order: phone line, runs, messages, lead, visit, shared limit.

## Alternatives and tradeoffs

- **Separate product per category:** deepest freedom, but every fix is made many times. Rejected.
- **Everything on custom records:** quick to extend, but double bookings and stock rules become weak, and reports slow. Used only for own sections.
- **Templates only:** they cannot remember a booking or stop a flat being sold twice. Rejected.

The cost of this choice is more work before the first category looks deep, and care to keep engines general without making them vague. Build an engine only when the category in progress needs it.

## Cost and approval required

No new service or spending. Owner approval is needed for this plan, which covers the chosen [features](../FEATURE_OPTIONS.md), for collecting ID or medical files, and for any real connection. ADR 002 (free features) is unchanged.

## Rollback

Sections can all be shown again, which gives today's menu. New tables are additive and can stay unused.

### Flat bookings (077)

A booking is a deal linked to a unit. A partial unique index allows one open enquiry per unit. Enquiries and manually recorded visits leave availability unchanged. Confirmation uses mark_unit. The shared claim trigger closes the enquiry when the grid books or sells the flat, marking it withdrawn if a different buyer obtained it. Removing a unit with an open enquiry is blocked. Closed records retain the display name if a unit is later removed. No payment or automatic visit attribution is implied.
