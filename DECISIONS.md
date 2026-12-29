# Architecture and product decision index

Canonical summary and decision meaning in docs/BUILD_BRIEF.md. Decisions are founder directions or recommended defaults; any material change must be recorded and reviewed as indicated.

| ADR | Status | Decision |
|---|---|---|
| 001 | Confirmed direction | Universal WhatsApp CRM India-first, native Android/iOS plus responsive web, owner-first onboarding |
| 002 | Confirmed direction | All standard features free; fair use based on measured resources; enterprise later |
| 003 | Confirmed direction | Customer owns/pays Meta; optional direct customer-funded AI; no platform wallet/markup/paid feature packs |
| 004 | Recommended architecture adopted | Supabase + existing VPS workers, shared TypeScript monorepo; queue Postgres first |
| 005 | Mandatory reliability/security | Tenant RLS + assigned scopes, durable ACK/dedup/leases, unknown send holds; no blind resend |
| 006 | Recommended defaults pending measurement | Five initial approved customers, conservative capacity settings & free-tier controls, INR 2–3k budget ceiling no auto spend |
| 007 | Confirmed direction | Public demo/manual live business approval, official Meta connection, templates eligible approved/import or custom review |
| 008 | Confirmed direction | Deterministic automation launch, optional protected business FAQ AI later, no general-purpose AI |
| 009 | Recommended process | GitHub private durable memory, AGENTS/CLAUDE shared instructions, local mocks + proven gates before live |
| 010 | As built, owner review pending | Single root package instead of the apps/ and packages/ workspace. See docs/adr/010-single-package.md |
| 011 | Owner request, 23 Dec 2026 | Screens follow the look and habits of WhatsApp. No Meta logo, artwork or icon files. See docs/adr/011-familiar-chat-design.md |
| 012 | Owner request, 23 Dec 2026 | AI assistant built early in practice only. A real AI service needs a new decision. See docs/adr/012-practice-assistant.md |
| 013 | Owner request, 23 Dec 2026 | Products, orders and carts belong to the customer's shop. The app collects no money. See docs/adr/013-customer-shop.md |
| 014 | Accepted by the owner 25 Dec 2026 | Fully vertical categories on shared engines, sections added with +, and own sections. See docs/adr/014-categories.md and docs/CATEGORIES.md |
| 016 | Owner decision, 25 Dec 2026 | The app, company product and repository are named Even more Chat, with the owner's logo. See docs/adr/016-name-and-logo.md |
| 017 | Owner decision, 29 Dec 2026 | Guests order at the table on a web page, WhatsApp is for what comes after. One bill per table, paid at the counter. See docs/adr/017-dine-in.md |
| 015 | Direction from the owner, details proposed | Customers pay the company's own account: UPI first, then Razorpay. Replaces the "collects no money" part of ADR 013. See docs/adr/015-payments.md |

For a new ADR create docs/adr/NNN-short-title.md from template.md, state supersession and update canonical spec if necessary. No unreviewed business-model/ownership/security/cost change; implementation defaults can adapt based on tests.

## Working defaults
- Local confirmations use Mailpit. Agent codes are bound to the confirmed address. Web sessions stay in memory and native refresh tokens use SecureStore.
- One team identifier per membership. 20 invitations per issuer per rolling ten minutes, including cancelled ones. This is abuse protection, not a commercial limit.
- Re-check the css-select, css-what, domutils, plist, esbuild and minimatch overrides on every upgrade.
- Team notes in a chat have their own table and response list, so sending, limits, bots and reports cannot pick them up. Removed notes keep an empty row to block retries.
- Template pictures stay in a private Postgres table and can move to Supabase Storage later. Exports name them by ID.
- Messages without a chat share the outbound queue. No conversation is invented for them.
- Workspace data requires a password sign-in. Session level is read from Auth on every check.
- The drag-and-drop page and the step list edit the same saved steps. No drawing library was added.
- Templates sent by a person use `template_block`, including consent for every category, and count as replies in the daily limit.
- Workspace limits live in `crm_fake.workspace_limits`, are read only through `tenant_units`, are capped by the shared limit and are always free.
- Chat files stay in a private Postgres table for now, with their message's ID. They can move to Supabase Storage before hosting.
- Deals are separate from the lead's pipeline stage and are open, won or lost. This keeps the pipeline simple; a second pipeline for deals can be added later.
- Notices store no names or text, so erasing a person leaves nothing behind in them.
