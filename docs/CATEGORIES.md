# Categories: what each business gets

Status: draft of 25 December 2026, waiting for the owner's approval. Do not build from it yet.
Every possible feature is in [FEATURE_OPTIONS](FEATURE_OPTIONS.md); the owner is choosing from it. The technical side is in [ADR 014](adr/014-categories.md) and [ADR 015](adr/015-payments.md).

## What the owner decided

1. Fully vertical, as deep as possible for each category.
2. The category is chosen when a workspace is created.
3. Only the top few sections show at first. The rest are added by tapping **+**.
4. A company can build its own section when nothing ready-made fits.
5. List everything, find what can share the same base, then build one category at a time.
6. Order: real estate, education, D2C, then others.
7. Payments inside the app: UPI first, with a base ready for Razorpay and others.

Everything else here is a proposal. Practice mode and made-up data still apply.

## How it works for a company

1. **Choose a category**, then a type inside it (Real estate → Builder). "Start blank" is always there.
2. **The menu shows about four special sections** next to Chats, Leads, Tasks and More.
3. **Tap + to add a section.** It lists the rest of this category first, then sections from other categories, then "Build your own". A clinic that sells creams can add Products.
4. **Rename, reorder or hide** any special section. Hiding never deletes anything.
5. **Everything follows the category:** words, lead stages, fields, templates, chatbots, reports, home page and sample data.
6. **Changing category later** changes what is suggested. It keeps all records and everything the owner edited.

Owners change sections. Staff see only what their role allows.

## Same for everyone

Chats, leads, tasks, notes, tags, saved replies, templates, campaigns, automations, Meta ad leads, assistant, reports, team and roles, consent and STOP, import and export, notifications, Hindi, API and webhooks. All of these exist in practice mode.

## The categories

"First" shows on day one. "+" is ready-made and one tap away.

### 1. Real estate
Types: builder, broker or agency, rentals and PG, plots, commercial, interior and construction.

- **First:** Properties, Site visits, Bookings, Payments due
- **+:** Brokers and commission, Documents, Offers, Brochures and price lists, Home loan help, Construction updates, Possession and handover, Complaints after handover, Resale and rental listings, Owners and landlords, Rent due
- **Journey:** New → Contacted → Qualified → Visit planned → Visited → Negotiation → Booked → Lost
- **Deep parts:** project → tower → floor → flat. Colour grid of available, on hold, booked, sold. A hold ends by itself. Price sheet with floor rise, parking and other charges. Match buyers to flats by budget, size and area. Payment plan by date or construction stage. The same buyer brought by two brokers is flagged.
- **Messages:** brochure, visit confirmed, visit reminder with map, thanks after visit, price quote, hold ending, booking confirmed, payment due, construction update
- **Reports:** visits by source, visit to booking, unsold flats, broker results, overdue payments

### 2. Education and admissions
Types: coaching, college, school, study abroad, online courses, skill training.

- **First:** Courses, Applications, Counselling and visits, Fees due
- **+:** Batches and seats, Documents, Scholarships and offers, Entrance tests, Demo classes, Agents and referrals, Hostel and transport, Attendance messages, Results, Certificates, Parents, Visa steps, Universities
- **Journey:** Enquiry → Contacted → Counselled → Applied → Documents → Offer → Fee paid → Enrolled → Lost
- **Deep parts:** student and parent linked together. Eligibility check. Seats left in each batch. Document checklist with missing items. Fee plan in instalments. Intake or session year. Separate steps for each country in study abroad.
- **Messages:** course details, fee structure, counselling booked, demo reminder, document pending, application status, offer, instalment due, last date
- **Reports:** enquiry to admission by course, counsellor results, seats left, fees overdue, sources

### 3. D2C, boutique and retail
Types: online brand, boutique, jewellery, beauty, electronics, home decor, grocery.

- **First:** Products, Orders, Left carts, Coupons
- **+:** Returns and exchange, Refunds, Delivery tracking, Cash-on-delivery check, Sizes and colours, Collections, Reviews, Restock alerts, Repeat-order reminders, Loyalty points, Custom stitching and measurements, Trial appointments, Gift cards, Wholesale prices, Suppliers
- **Journey:** New → Interested → Cart → Ordered → Repeat customer → Lost
- **Deep parts:** size and colour each with own stock. Coupon rules: amount or percent, dates, minimum order, use limit. Return → approved → received → refunded, with the expected refund date. Reminder timing by product. Boutique: measurements, trial date, ready date.
- **Messages:** order confirmed, COD check, packed, shipped, delivered, delay, coupon, left cart, return approved, refund expected on date, refund done, back in stock, review
- **Reports:** sales by product, carts recovered, coupon results, return reasons, repeat buyers

### 4. Doctors and clinics
Types: single doctor, clinic, dental, skin and hair, eye, physiotherapy, diagnostic lab, vet.

- **First:** Doctors, Appointments, Services and fees, Follow-up visits
- **+:** Specialisations, Branches, Waiting list, Queue number, Packages and sessions, Fees due, Lab bookings, Report ready notice, Home visits, Video consultation, Insurance desk, Reviews, Family members
- **Journey:** Enquiry → Booked → Visited → Follow-up → Regular → Lost
- **Deep parts:** each doctor's days, hours, leave, visit length and fee. New and follow-up fees differ. No double booking. No-show tracking. Session counts in packages. Several branches.
- **Messages:** booking confirmed, reminder, directions, rescheduled, doctor on leave, follow-up due, report ready to collect
- **Reports:** bookings by doctor, no-shows, free slots, returning patients
- **Left out:** diagnosis, prescriptions, test results and medical files, until the owner approves a legal and security review.

### 5. Salon, spa and fitness
Types: salon, spa, gym, yoga, tattoo, make-up artist.

- **First:** Services, Appointments, Staff, Memberships
- **+:** Packages, Class timetable, Trial sessions, Renewals, Products, Loyalty points, Bridal bookings, Home service, Offers, Birthday wishes
- **Journey:** Enquiry → Trial or first visit → Member → Renewal due → Inactive
- **Deep parts:** book by staff member, sessions left, freeze a membership, class capacity
- **Reports:** renewals due, staff bookings, inactive customers

### 6. Travel and hotels
Types: tour operator, hotel or homestay, visa help, taxi and rentals.

- **First:** Packages or rooms, Quotes, Bookings, Payments due
- **+:** Itineraries, Travellers, Documents, Visa status, Departures and seats, Vehicles and drivers, Hotels and suppliers, Offers, Reviews
- **Journey:** Enquiry → Quote sent → Changes → Booked → Travelling → Completed → Lost
- **Deep parts:** quote versions, room availability by date, group departures, day-by-day plan
- **Reports:** quote to booking, room use, season demand

### 7. Restaurant and food
Types: restaurant, cloud kitchen, bakery, caterer, tiffin service.

- **First:** Menu, Orders, Table bookings, Offers
- **+:** Cake and custom orders, Catering quotes, Meal plans, Delivery areas, Feedback, Loyalty points, Branches
- **Journey:** New → Ordered → Regular → Inactive
- **Deep parts:** item on or off by time, choices and extras, tables by size and time, pause or skip a tiffin day
- **Reports:** top dishes, busy hours, repeat orders

### 8. Automobile
Types: car or bike dealer, used vehicles, service centre, rentals, spare parts.

- **First:** Vehicles, Test drives, Bookings, Service appointments
- **+:** Quotes, Exchange valuation, Finance help, Insurance renewal, Delivery checklist, Service reminders, Job status, Spare parts, Accessories
- **Journey:** Enquiry → Test drive → Quote → Booked → Delivered → Service customer → Lost
- **Deep parts:** model → variant → colour, each used vehicle as one unit, service due by date
- **Reports:** test drive to sale, stock age, service due

### 9. Insurance, loans and finance
Types: insurance agent, loan agent, accountant or tax adviser, investment distributor.

- **First:** Plans or products, Applications, Documents, Renewals
- **+:** Quotes, Claims help, Instalment reminders, Commission, Partner companies, Meetings, Family members, Tax dates
- **Journey:** Enquiry → Need understood → Quote → Documents → Submitted → Approved → Renewal → Lost
- **Deep parts:** renewal calendar, missing documents, status with each partner company
- **Care needed:** ID, bank and policy papers are sensitive. File collection waits for a security review. A checklist without files comes first.

### 10. Professional and home services
Types: repair, cleaning, pest control, interior, legal, agency, freelancer, photographer.

- **First:** Services, Quotes, Jobs, Appointments
- **+:** Staff on site, Yearly contracts, Payments due, Before and after photos, Complaints, Materials, Service areas, Projects and stages, Reviews
- **Journey:** Enquiry → Site check → Quote → Approved → In progress → Done → Lost
- **Deep parts:** quote with lines and versions, job given to a field person, repeat visits under a contract
- **Reports:** quotes won, jobs late, contracts ending

### 11. Events and weddings
Types: planner, venue, decorator, caterer, photographer, ticketed events.

- **First:** Packages, Event dates, Quotes, Payments due
- **+:** Venues, Vendors, Guest list and replies, Checklists, Tickets and seats, Functions, Moodboards
- **Journey:** Enquiry → Meeting → Quote → Date held → Booked → Completed → Lost
- **Deep parts:** a date can be held and released, several functions in one event, guest replies in chat
- **Reports:** busy dates, quote to booking

### 12. Wholesale and manufacturing
Types: distributor, wholesaler, manufacturer, exporter.

- **First:** Products, Quotes, Orders, Payments due
- **+:** Dealer price lists, Samples, Minimum order, Dispatch, Credit limit, Repeat orders, Dealers and territories, Complaints
- **Journey:** Enquiry → Sample → Quote → Negotiation → Order → Repeat → Lost
- **Deep parts:** price by quantity and dealer, part dispatch, company with several contacts
- **Reports:** dealer sales, quotes won, overdue payments

### 13. Start blank
Chats, leads and tasks only. Add any section from above, or build one.

## Build your own section

1. Name it and choose an icon, for example "Warranty claims".
2. Add fields: text, number, money, date, choice, tick, link, person, or a link to another section.
3. Add steps if it moves, for example New → Checking → Approved → Closed.
4. Switch on what it needs: calendar, payments due, document checklist.
5. Choose who can see and change it.
6. Use it in templates, automations, reports, import and export.

A section can also start as a copy of a ready-made one. First version limits: no formulas, no own code, and a fair limit on sections and fields.

## What shares the same base

Nine shared parts do most of the work.

| Shared part | What it does | Used as |
|---|---|---|
| 1. Catalogue | Things on offer, in groups | Flats, courses, products, doctors' services, rooms, vehicles, menu |
| 2. Calendar | Slots, people, no double booking | Site visits, counselling, appointments, test drives, tables, event dates |
| 3. Journey | A record moving through steps | Flat booking, application, order, quote, job, claim |
| 4. Payments | Amounts, dates, UPI request, received, refund due | Booking amounts, orders, fees, rent, refunds. Money goes straight to the company |
| 5. Documents | Checklist: needed, received, checked | Admission, loan, visa, flat booking |
| 6. Offers | Codes, dates, limits | Coupons, scholarships, festival offers |
| 7. People and partners | People who are not staff logins | Doctors, brokers, agents, vendors, parents, drivers |
| 8. Renewals and reminders | Something due again | Membership, policy, service, follow-up visit, repeat order |
| 9. Section builder | Fields, steps and screens | Every "build your own" section |

● main part, ○ added with +

| Category | Catalogue | Calendar | Journey | Payments | Documents | Offers | People | Renewals |
|---|---|---|---|---|---|---|---|---|
| Real estate | ● | ● | ● | ● | ○ | ○ | ○ | ○ |
| Education | ● | ● | ● | ● | ○ | ○ | ○ | ○ |
| D2C | ● | ○ | ● | ○ | | ● | ○ | ○ |
| Clinics | ● | ● | ○ | ○ | | ○ | ● | ● |
| Salon and fitness | ● | ● | ○ | ○ | | ○ | ● | ● |
| Travel and hotels | ● | ● | ● | ● | ○ | ○ | ○ | |
| Restaurant | ● | ● | ● | ○ | | ● | | ○ |
| Automobile | ● | ● | ● | ○ | ○ | ○ | ○ | ○ |
| Finance | ● | ○ | ● | ○ | ● | | ○ | ● |
| Services | ● | ● | ● | ○ | | ○ | ○ | ○ |
| Events | ● | ● | ● | ● | ○ | | ○ | |
| Wholesale | ● | | ● | ● | | ○ | ○ | ○ |

**Groups that are nearly the same inside**

- **Visit then book:** real estate, education, automobile, events, travel
- **Sell and deliver:** D2C, restaurant, wholesale
- **Appointments that repeat:** clinics, salon and fitness
- **Quote, then work or paperwork:** services, finance

**What stays special to one category:** the flat grid and price sheet, seats and eligibility, sizes and return flow, doctor timings and leave, quote versions, room dates.

## Build order

Each step is finished, tested and shown to the owner before the next.

| Step | What | Shared parts made |
|---|---|---|
| 0 | Category saved, sections on and off, the **+** page, rename, category words and templates. Products and Orders disappear where they do not fit | Section list |
| 1 | Real estate | Catalogue, Calendar, Journey, Payments with practice UPI, Partners |
| 2 | Build your own section | Section builder |
| 3 | Education | Documents, batches, instalments |
| 4 | D2C and boutique | Offers, returns, refunds, sizes |
| 5 | Clinics, then salon and fitness | Doctor timings, renewals, packages |
| 6 | Automobile, services, travel, events, restaurant, wholesale, finance | Mostly setup, plus each special part |

Until its step is done, a category uses only finished sections. Unfinished ones are never shown as if they worked.

## Left out for now

Real WhatsApp, Meta, shop, courier, AI and payment connections until the owner approves going live. Money passing through us. Medical records. Tax invoices and accounting. iPhone.

## Questions for the owner

1. Which features from the list for each category? Choices come first, then the final shared base and build order.
2. Builders or brokers first? Proposal: builders, with brokers as partners. Broker listings come right after.
3. Is any category missing, or not wanted?
4. Are the four "First" sections right for each category?
5. Free or paid? The project rules say all standard features are free with no charge per staff member. A plan with a staff limit was suggested in chat and never agreed. The free rule stays until the owner changes it.
