# ADR 013 — products and orders belong to the customer's shop

Date: 23 December 2026
Status: accepted for practice mode
Requirement and decision owner: the owner asked for tools for brands that sell directly to buyers.
Context: BUILD_BRIEF.md forbids platform price lists, payment orders and invoices. That rule is about charging our own customers, who use the CRM free. It stays.
Decision: a workspace may keep its own products, orders and carts. Prices are whole paise in rupees. The app never collects money. "Paid" is a note made by a person. Orders are not tax invoices.
Alternatives and tradeoffs: Meta's own catalogue needs a Meta account, so products are sent as ordinary messages with a picture card in the app. Links to Shopify and others come later through the two entry functions for carts and orders.
Cost and approval required: none. Live shop links need the owner's accounts.
Rollback: hiding all products removes the shop tools from chats. Orders stay readable.
