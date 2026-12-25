# ADR 015 — payments between a company and its customers

Date: 25 December 2026
Status: practice UPI built in migration 078. Reminders and everything with real money are not built.
Requirement and decision owner: on 25 December the owner asked for payments inside the app, UPI first, with a base ready for Razorpay and others.

## What changes

- Replaces the part of ADR 013 that says the app never collects money. The app may now **ask** a customer to pay the company's own account.
- ADR 002 and 003 stay. Money never passes through us. No platform wallet, commission or markup. This is not billing for our own CRM.

## Decision

One payments engine and small providers behind it. Orders, flat bookings, fees and appointments all use it.

| Table | Holds |
|---|---|
| `payment_accounts` | Provider, the company's UPI ID or gateway reference, name shown to customers, on or off. Owner only |
| `dues` | What is owed: amount in paise, due date, and the order, booking or application it is for |
| `payment_requests` | One request to pay a due: amount, unique reference, expiry, provider, state |
| `payment_entries` | Append-only money received or refunded, how it was confirmed, bank reference, who recorded it. A mistake is corrected with a second entry |

Request states: `made` → `sent` → `claimed` (the customer says paid) → `confirmed`, or `expired`, `cancelled`, `failed`. What is paid is always worked out from entries, never typed.

Provider contract: `create_request`, `read_status`, `refund`, `verify_event`, plus what it supports. `manual_upi` supports only the first.

### Stage 1: UPI

- The company saves its own UPI ID. The app makes a QR and a pay link with the amount and reference.
- **Plain UPI does not tell the app that money arrived.** Staff check the bank or UPI app, then record the UPI reference number. A customer's screenshot or message only moves a request to `claimed`.
- One bank reference is accepted once in a workspace.
- Changing the UPI ID needs the owner's two-step login, shows in History and tells other owners and managers. Requests already sent keep the old ID and are listed for cancelling.
- Refunds are sent by the company outside the app. The app records the amount, expected date and reference.
- Before going live, check that pay links open from WhatsApp on real phones, and the current UPI rules for business accounts and links.

### Stage 2: Razorpay

- Each company connects its own Razorpay account. Check first whether partner sign-in is possible, so that nobody types secret keys into the app.
- A signed server message confirms payment: check the signature, store it, ignore repeats, match reference, amount and currency, then add the entry. The customer's return page never confirms anything.
- A refund needs the right to refund and a second confirmation. An unclear answer is held and checked, never sent again blindly.
- Secrets live in a vault, never in ordinary tables, logs or exports.

### Stage 3: inside WhatsApp, and other gateways

Meta documents payments in India through UPI and through gateways including Razorpay and PayU. It needs the Meta connection (P0). Read the current pages before any work: <https://developers.facebook.com/documentation/business-messaging/whatsapp/payments/payments-in/overview>. It becomes another provider on the same contract.

## Practice mode

- A practice provider only. It can simulate paid, late, repeated, wrong amount, failed and refunded.
- Practice QR codes must not be payable: use an invalid address and print "Practice" across them.
- No real UPI ID, keys or gateway calls until the owner approves going live.

## Rules that must hold

- Two confirmations at once never count money twice, and part payments never exceed the amount without a visible "extra paid".
- Agents see payments only for leads they can see. Recording money and refunding are separate rights, given by the owner.
- Payment messages follow consent, STOP, reply window and limits like every other message. A paid or cancelled due stops its reminders.
- Erase, merge, export and closing cover the new tables. How long payment records must be kept after an erase request needs legal advice before launch.
- No card numbers, UPI PINs or bank passwords are ever asked for or stored.
- A receipt is not a tax invoice.

## Where it comes in the order

The engine and practice UPI are built with real estate, the first category that needs them. Orders move onto it in the D2C step. Real Razorpay waits for hosting, a vault, a security review and the owner's approval.

## Built in step 1 (migration 078)

- `crm_fake.dues` holds what is owed, and refunds as their own rows (`kind='refund'`, `of_due`). `payment_entries` cannot be updated; a mistake gets a second entry below zero. The state is always worked out in `due_row`, never stored.
- `payment_references` has the bank reference in its key, so counting one payment twice is impossible, also for two people at once. Taking an entry back frees the reference.
- `record_payment` answers PY001 (reference used) or PY002 (more than what is left, so the person must confirm extra money). `cancel_due` and `undo_payment` answer PY003 while money or a refund depends on it.
- `ask_payment` gives the same request while the amount left and the UPI ID stay the same. `send_due` sends the QR picture and text through the ordinary file path, so consent, STOP, window, limits and one attempt stay in one place.
- The UPI ID must end in `@practice`, checked by the database. Lifting that needs a new migration and the owner's yes.
- `shared/qr.ts` draws the QR code and picture without any package. Decoded with Apple's Vision for every size it can make.
- Owners and managers record money. An agent needs `memberships.may_collect`, given with `set_right`.
- Reminders (migration 079): `payment_reminders` raises `soon`, `today` and `overdue` once for each date, from 9 am to 8 pm in the workspace's time zone, and never for a date that was already near or past when it was written down. `due_to_change` ends waiting reminders before any change; `payment_over` checks again when the message is made. A part payment also ends a running reminder; the next moment still comes.
- Not built: a choice of how many days before, a customer's screenshot kept in the app (staff mark "Customer says paid"), receipts, orders on the same tables, and a notice to other managers when the UPI ID changes (it is in History).
- `upi://` links are not tappable in WhatsApp, so the message has the QR and no link. A pay page on our own domain is needed before going live.

## Cost and approval required

None for practice. Gateways charge the company their own fees. Real accounts, keys and any test with real money need the owner's approval.

## Rollback

Turn off payment accounts. Dues stay as a record.
