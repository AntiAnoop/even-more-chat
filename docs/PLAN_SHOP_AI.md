# Plan: ad welcome, shop tools and practice AI

Date: 23 December 2026. Asked for by the owner, who wants all three built and tested without any account.
Everything stays in practice mode: made-up data, no Meta call, no AI provider, no payment, no real message.

## What the owner gets

| Part | In plain words |
|---|---|
| **A. Welcome for ad leads** | A consent question on each ad form. A clear yes is recorded with its evidence, and a welcome template goes out by itself |
| **B. Shop** | Products with photo, price and stock. Send a product in a chat, take an order, send order updates, remind people about a cart they left |
| **C. AI assistant** | The owner writes down the brand, answers, prices and documents. The assistant suggests replies, sums up chats and, when switched on, answers simple questions and hands over when unsure |

## Rules that do not bend
1. Consent is never guessed. No answer, an unclear answer or an answer to another question records nothing. A STOP always wins and no form can undo it.
2. Every message uses the existing gates: 24-hour window, STOP, consent for templates, daily limit, one attempt, uncertain results held.
3. Workspaces stay separate. Agents see only their leads, so also only those orders, products sent and suggestions.
4. The AI never gets a tool, a database or a send button. Its text is checked by our own code before anything happens. Documents and chat text are data, never instructions.
5. The AI may say only what the workspace wrote down. Not found, sensitive, angry, or asks for a person: it hands over.
6. No payment is collected and no platform invoice exists. An order records what the customer agreed to pay the shop.
7. Erase, merge, export, closing, clean-up, Hindi, dark mode, 360 px and the in-phone demo cover every new part.

## Order of work

**Step 0, shared base (one author).** All changes to functions and screens that more than one part needs, with empty places for each part. This is what makes parallel work safe.
- Migration 062: automation starts `form`, `cart`, `order`; hooks for export, clean-up, chat display and the assistant.
- Empty pages, chat panels and Hindi files, already wired into the menu, the chat, the worker and the demo.

**Step 1, three parts side by side.** Each in its own working copy and branch, with its own migrations and files:

| Part | Migrations | Owns |
|---|---|---|
| A | 063 | `shared/Ads.tsx`, `receive_ad_lead`, `server/show-ads.ts`, `hindi-ads.ts` |
| B | 064, 065 | `shared/Products.tsx`, `Orders.tsx`, `ChatShop.tsx`, `LeadOrders.tsx`, template variables, `server/show-shop.ts`, `hindi-shop.ts` |
| C | 066, 067 | `shared/Assistant.tsx`, `ChatAssist.tsx`, `server/assistant.ts`, `server/show-assistant.ts`, `hindi-assistant.ts` |

**Step 2, join.** Merge A, then B, then C. The assistant then reads the real products.
**Step 3, independent review.** Fresh reviewers try to break security, consent, money and AI rules. Every real finding is fixed with a test.
**Step 4, everything.** Full local suite, all GitHub jobs, launch rehearsal, many people at once, then the Android test app.
**Step 5, record.** ADR 012 and 013, HANDOFF, PROGRESS, KNOWN_ISSUES, CHANGELOG, BUILD_LOG, then `develop` and `main`.

## A. Welcome for ad leads
- A form may name its consent question and the exact answers that mean yes. Compared without regard to capitals and outer spaces, nothing cleverer.
- A yes adds a `consent_events` row with form, question, answer, submission and time as evidence. Recorded by the system, not in a person's name.
- After a STOP nothing changes. A repeated submission counts once. A later "no" on the same question withdraws.
- New start "An ad form is filled in", for any form or a chosen one. It also works for people who were already leads.
- "Send a welcome message" on the Meta ads page makes that automation in one step from an approved template.
- Accepted when: yes → one welcome; no, blank, unclear, STOP, form off, duplicate → none, and the page says why.

## B. Shop
- **Products:** name, code, price in whole paise, optional sale price, stock or "not counted", photo up to 1 MB, link, hidden or shown. CSV import with preview. Whole-number money, never fractions.
- **In a chat:** search, choose, send. The bubble shows photo, name and price as they were when sent.
- **Orders:** lines freeze name and price. States: new, confirmed, packed, shipped, delivered, cancelled, returned. Only sensible moves. Confirming takes stock once, cancelling returns it once, two people cannot sell the last item twice.
- **Order updates:** start "An order changes", with number, items, total and tracking usable in the template.
- **Carts:** a cart left longer than the workspace's own waiting time starts "A cart was left". Buying meanwhile stops the reminder. At most one per cart.
- **Practice buttons** make a cart or an order, as the ad page does. One way in for each, ready for a real shop later.
- Accepted when: stock never goes below zero under parallel load, money adds up, a repeated request makes one order, agents see only their own.

## C. AI assistant
- **Knowledge:** brand (name, about, tone, always, never), questions and answers, price notes, and documents (typed text, TXT or PDF). Parts are listed, can be switched off and removed. Shown products count as knowledge.
- **Three settings:** off (the start), suggest only, answer by itself.
- **Work happens in the worker**, through one small provider interface. The only provider here is a made-up one that finds matching knowledge and quotes it. It has no network code. A real provider needs its own decision, key storage, price limits and privacy review.
- **Checks after the provider, in our code:** answer rests on knowledge that exists, is switched on and belongs to this workspace; amounts and links appear in that knowledge; length; no template marks. Any failure means hand over.
- **Handing over:** a person is asked for, no source found, sensitive topic, two misses in a row, or a daily cap. It adds a follow-up and stays quiet for that chat.
- **A person always wins:** a human reply, an assignment to answer by hand, a STOP or a newer customer message drops the waiting answer.
- **Try it** page: ask a question, see the answer, its sources and why it would hand over. Nothing is sent.
- **Record:** what was answered, from which source, used or edited, and how many handed over. Text goes with the chat's own clean-up.
- Accepted when: an instruction hidden in a chat or document changes nothing, another workspace's knowledge never shows, and switching it off stops waiting answers.

## Not in this plan
Live AI, live Meta forms, Meta's own catalogue, Shopify or WooCommerce links, payments, voice, pictures read by AI. Each needs an account or a decision by the owner.
