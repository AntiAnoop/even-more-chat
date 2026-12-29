# Known issues and open gates

| ID | Severity | State | Resolution |
|---|---|---|---|
| K-001 | Critical | Open | Actual official Meta Tech Provider / App Review / Embedded Signup direct customer billing eligibility not proven; P0 evidence & owner-approved test |
| K-002 | High | Open | Indian Meta UPI and status/balance API account-specific not verified; no fallback invented; verify INR and rate version |
| K-003 | High | Open | Template library/coexistence/migration and Lead Ads actual permissions unverified |
| K-004 | Critical | Open | VPS existing capacity, security, backup route and free tier limits unmeasured; inventory/restore test/admission |
| K-005 | High | Open | Apple/Google distribution, external provider payment links and real OS device tests not confirmed; review before live |
| K-006 | Low | Closed | v1.3 HTML demo is historical; current screens are browser-tested at 360px |
| K-007 | High | Open | Privacy/legal review, terms, region, retention and store disclosures not completed |
| K-008 | Medium | Closed | The owner chose Even more Chat and its logo on 25 December 2026 (ADR 016) |
| K-009 | High | Deferred | AI provider actual account payment/UPI and WhatsApp/data terms; verify later; AI disabled |
| K-010 | High | Closed | Repository, tooling, source and CI exist since PR 1 |
| K-011 | High | Open | No physical Android or iOS test of login, secure storage, keyboard or reconnect. Android sign-in, keyboard and returning to the app pass on an emulator (`tests/phone.mjs`) |
| K-012 | High | Open | Lost authenticator: recovery codes work (migration 036). There is no manual identity check for someone without their password, or without both authenticator and recovery code |
| K-013 | Medium | Open | GitHub returned 403 for branch protection on this private plan. Review and green CI before merge are manual rules |
| K-014 | Medium | Open | The original demo inbox is a separate unauthenticated SQLite store. Never load personal data |
| K-015 | Low | Closed | The app removes place, time, camera and comments from template pictures and refuses damaged files (`shared/picture.ts`). A direct API call skips this, but only the uploader's own picture is affected |
| K-016 | Medium | Closed | The owner settles unconfirmed campaign messages and templates without a chat on the Usage page (migration 040). Nothing is sent |
| K-017 | Low | Closed | One automation sends the same template to a phone number at most once in 24 hours, even with duplicate or merged leads |
| K-018 | Low | Open | Apps without the newest version cannot open Automations once a template step exists. The builder lists the 100 newest templates |
| K-019 | Low | Closed | Turning an automation off now cancels its queued messages |
| K-020 | Medium | Open | Supabase's own reset endpoint can answer differently for real accounts when asked too often. The app hides it, direct calls do not. Review Auth rate limits before live |
| K-021 | Low | Closed | A conversation holds at most 500 team notes (migration 040) |
| K-023 | Low | Open | Losing the connection keeps unsent replies and team notes, but still removes other unfinished work, such as a half-made campaign, because access cannot be confirmed offline |
| K-022 | Low | Open | White text on WhatsApp's green is about 3:1, below WCAG AA. Owner's choice, see ADR 011 |
| K-024 | Low | Closed | Two agents picking up a chat at the same instant: tested on a real PostgreSQL server in `tests/at-once.mjs`, one always wins |
| K-034 | Medium | Closed | Receiving a message, replying, merging, erasing, closing and automation events locked records in different orders, so under load the database sometimes cancelled one (`40P01`). Nothing was lost or sent twice. One order since migration 057 |
| K-035 | High | Open | The security checks are automated and were written by the same tools as the app. Before real customers: an independent review or penetration test, and a repeat of the load test on the real host |
| K-025 | Low | Closed | Template buttons, pictures and footers are drawn in chat bubbles (migration 047) |
| K-027 | Low | Open | PDF files keep their own document details, such as the author. Photos are cleaned |
| K-028 | Medium | Open | No phone push notifications: they need the hosted app and a push service. Notifications inside the app work (migration 049) |
| K-029 | High | Closed | Usage, Meta ads and unconfirmed messages failed on real Supabase: the functions were marked stable but take a row lock, and PostgREST runs those read-only. Fixed in migration 045. The demo and all database tests now apply the same rule |
| K-030 | Medium | Open | Hindi was written by an AI and not checked by a native speaker. It covers every page and date except the operator's approval pages, the public web pages and example texts that become the owner's own |
| K-031 | Low | Open | A scheduled automation covers at most 200 leads a day, newest first, and is skipped if the worker is down for more than three hours. Rights per person cover seeing every lead, export and campaigns; everything else follows the role |
| K-032 | Low | Open | The chat list reads every chat of a workspace each time: about 0.2 s with 5,000 chats and 0.8 s with 20,000, measured on the embedded database. Keep running totals per chat before a workspace grows past that. D2 measures ingestion and worker processing separately from list rendering |
| K-033 | Medium | Closed | A build for a real server writes its own address into the content security policy (`web/site.ts`), and Caddy sends `frame-ancestors 'none'` as a header |
| K-036 | High | Partial | R1 pauses the updated worker on scripted restores. R2 inventories held replies and campaign recipients. Tests rehearse confirmed delivery, STOP and erasure replay using a surviving synthetic database. Independent records of later sends, STOPs and erasures and safe replay are still required. Keep live sending disabled until reconciliation and duplicate prevention pass. |
| K-037 | Medium | Open | Backups stay on the server until somebody copies them. An automatic copy to an independent place needs the owner's choice of place |
| K-038 | Low | Open | Webhook secrets are readable for whoever can read the private schema, so also in a backup. Move them to a vault before live use |
| K-039 | Low | Open | If several automations start from one ad form, only the oldest runs. The page warns about it |
| K-040 | Low | Open | Any answer on an ad form that is not listed as yes, even "maybe", takes earlier permission away. This is on purpose |
| K-041 | Low | Open | After a lead is erased, an older ad submission that arrives late adds the person again, with the permission it holds |
| K-042 | Medium | Open | The practice assistant matches words and quotes. It does not understand rephrased questions and hands most of them over: 31 answered rightly, 0 wrongly and 112 handed over out of 143 test messages |
| K-043 | Medium | Open | Sensitive topics are recognised by word lists, which found only 22 to 26 of 100 newly written complaints and similar messages. The rest are still handed over, because nothing taught matches them, but without an urgent label |
| K-044 | Low | Open | Documents for the assistant: the first 50 pages and 100,000 letters, no text from pictures. In the phone demo a very heavy PDF can hold up the demo |
| K-045 | Low | Open | D3 simulates access locally. No online shop is connected. Later changes to an order in an outside shop are not copied. An order without its cart number does not stop a reminder for a cart that arrives after it |
| K-046 | Low | Open | Shop limits: rupees only, one picture per product, 1,000 products and 60 MB of pictures per workspace. Tracking and cart links have at most 200 characters |

| K-047 | Low | Open | D1 owner downloads assemble pages in memory. Linking chats between downloads can omit a chat. Export during a quiet period. File contents excluded. CRM team to evaluate streaming from one snapshot. |

| K-048 | Medium | Open | The logo is a white round bubble on green, close to WhatsApp's, and no trademark search was done. Before the store: search the name and logo. The owner chose this green knowingly (ADR 016) |
| K-049 | Medium | Closed | Finishing a template or campaign send while somebody changed the same lead could block both until the database cancelled one (`40P01`). Older than C1, found by GitHub's test with everybody at work. The person is now locked before the shared limit (migration 075) |
| K-052 | High | Closed, PR 79 | Final deletion could fail for a closed workspace with booked flats or planned project visits. Migration 077 defers dependent deletion to the existing workspace cleanup loop. Verify CI before merge. |
| K-051 | Low | Closed | A visit marked done moves the enquiry for a flat in that project to visited (migration 081). The report reads the calendar and property bookings, not the manual step. |
| K-050 | High | Closed | All six inherited failures fixed. PR 77 passed the simultaneous PostgreSQL booking test. Hours are shared per workspace. Single-day results cap at 500, waiting outcomes and lead history at 50 each |


Append issues with reproduction, severity, owner, workaround and next action. No personal data. Close or edit rows in place.

Student and parent (092): joining two duplicate leads at the same instant as a step of their application can make one of the two fail with an error. Nothing is half saved; trying again works.
