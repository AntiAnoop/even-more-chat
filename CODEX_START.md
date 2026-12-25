# Codex: start here

One-time message, written by Claude for the owner on 25 December 2026. Read it all, check that you understood, delete this file in your first commit, then start working. Everything lasting is also in the notes named below, so nothing is lost when you delete it.

## 1. What we are building

**Even more Chat**: a WhatsApp CRM made for each kind of business. It should feel as easy as WhatsApp and look professional. A company picks its kind of business when it creates a workspace, sees only the few sections it needs, adds more with **+**, and later can build its own. Most kinds share the same parts (catalogue, calendar, steps, payments), built once.

You now own all further work. Claude has stopped and holds no task.

## 2. Read first, in this order

1. `AGENTS.md`: the rules. They always apply.
2. `docs/PRODUCT_DIRECTION.md`: what the owner decided.
3. `HANDOFF.md`, "Lanes", part "Codex": the exact state and the to-do list.
4. `TASKS.md` and `ROADMAP.md` ("Plan ahead"): the order of work.
5. `docs/adr/014-categories.md` (shared parts), `docs/adr/015-payments.md` (payments), `docs/adr/016-name-and-logo.md`.
6. `docs/FEATURE_OPTIONS.md`: the 308 features the owner chose. `docs/CATEGORIES.md`: every kind of business.
7. `SECURITY.md`, `KNOWN_ISSUES.md`, `TESTING.md`.

## 3. How to work with the owner

- The owner is a solo founder and does not code. Write short messages in simple words, with one recommendation and its trade-off. Hindi or Hinglish is fine.
- Decide ordinary technical things yourself. Ask only when it is really the owner's choice.
- Say honestly what works, what was tested and what was not.
- Show each finished piece in the practice app before you start the next.
- Keep GitHub updated with every piece of work: build log, security status, plan and handoff.

**Ask the owner first, every time:** spending money, new accounts, real messages, connecting Meta, publishing or deploying, deleting anything that is not yours, merging PR 69.

**Already decided, do not ask again:** made-up data only for now, no Meta account, iPhone later, the name, the bright green logo, UPI first, builders before brokers.

**Merging:** the owner let Claude merge its own pull requests into `develop` once all four GitHub checks passed. Ask the owner once whether the same applies to you.

## 4. Where things stand

In `develop`: kinds of business and sections (PR 74), Properties for real estate (PR 75), name, logo and shared notes (PR 76).

On `feature/c1-visits`, **unfinished, do not merge yet**: site visits. No pull request is open.

| Part | State |
|---|---|
| Calendar in the database, `supabase/migrations/076_visits.sql` | Works in a first test: book, repeat, move, cancel, no double booking |
| Automations that start from a visit, two templates, sample visits | Written and compiles. No test of its own, not looked at on screen |
| `shared/VisitTime.tsx`, the form to book or move | Compiles. Not used anywhere, never opened, Hindi missing |
| `shared/Visits.tsx`, `shared/LeadVisits.tsx`, `shared/SendVisit.tsx` | Empty. To be built |
| Unit tests | 244 of 250 pass |
| Attack, race and browser tests for visits | Not written |

## 5. What to do now

Finish site visits on `feature/c1-visits`, in the order listed in `HANDOFF.md`:

1. Fix the six failing tests. Five are security tests in `tests/isolation.test.ts`. The cause looks like the test's own input for a list of numbers, but that is not confirmed. Prove that a stranger, a removed member and an analyst are refused. Never weaken a test to make it pass.
2. Build the calendar page with visiting hours.
3. Build booking from a lead and from a chat.
4. Add the Hindi.
5. Write the attack, reminder, race and browser tests, then run everything.
6. Update the notes, open a pull request into `develop`, wait for all four checks, and show the owner.

Then, one piece at a time: flat bookings (steps from enquiry to booked), UPI payments in practice mode, offers, brochure files, and the report from visit to booking. After real estate: build your own section, education, D2C and boutique, clinics then salon and gym, the other kinds. Going live comes last and only with the owner's yes.

## 6. Payments, when you get there

Each company adds its own UPI ID. The app makes a QR or pay link with the exact amount, and the money goes straight to the company, never through us. Plain UPI does not tell the app that money came, so staff check the bank and mark it received. A screenshot is not proof. Keep a common base so Razorpay and others can be added later. Practice mode only, no real money.

## 7. Traps that cost time before

- **Lock order** in the database: phone line, event or run, message, lead, chat, items and visits, and the shared limit (advisory lock 7021) last. A wrong order blocks others under load.
- Every new table needs: `tenant_id` in its keys, row security with all direct access revoked, the `open_only` and `section_open` triggers, and cover in erase, merge, export and closing. `074_properties.sql` and `076_visits.sql` are good examples.
- Never edit a migration that is in `develop`. 076 is not, so it may still be edited. 077 to 094 are free, 071 belongs to PR 69.
- Every visible phrase needs Hindi. `tests/say.test.ts` fails on a phrase that is unused or in two lists, and `tests/demo-hindi-words.mjs` on English left on a page.
- Check 360 px width, dark mode, and all four roles: owner, manager, agent, analyst.
- `tests/at-once.mjs` needs a real Postgres. It runs in GitHub's checks.
- `feature/pakkachat-brand` holds an older name and logo. Do not merge it as it is.
- Work in your own clone or worktree. Never switch branches or stash in a folder another tool uses.

## 8. Commands

- Install the pinned packages: `npx -y pnpm@10.28.0 install --frozen-lockfile --ignore-scripts`
- Practice app: `npm run demo`, then open http://127.0.0.1:5173 and sign in as `owner@demo.test` with any password. Green Park Homes is the real estate sample.
- Types, unit tests and web build: `npm run check`
- One browser test: `node tests/demo-properties.mjs` (set `CHROME_PATH` if Chrome is not found)

## 9. Before you start

Tell the owner in a few simple lines what you understood and what you will do first. Then delete this file, commit, push, and begin.
