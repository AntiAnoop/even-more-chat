# 016: Name and logo

Status: decided by the owner, 25 December 2026. Closes K-008.

**Name.** Even more Chat, written like this. The repository is `even-more-chat`. "WhatsApp CRM" was a working title, and the names on the branch `feature/pakkachat-brand` were a proposal that was not chosen.

**Logo.** A white round chat bubble with a green tick on `#1CB355`. `brand/logo-512.png` is the owner's original. `shared/brand.ts` holds the same shape as lines, so it stays sharp at every size. `brand/render.ts` draws the phone and web icons from it and fails if the drawing drifts from the original.

**Colour.** The owner was offered a deep green (`#0B6B3F`), further from WhatsApp's, and chose the bright green on 25 December 2026. Do not change it back.

**Where it is used.** Phone app name and icon, browser tab, sign-in page. A build for a real server still takes its name from `VITE_APP_NAME` and `EXPO_PUBLIC_APP_NAME`.

**Unchanged.** The Android test app keeps its ID `app.crmtest.phone` and file name `crm-test.apk`, so testers can update it. The ID for the store is not chosen yet, and it can never change after publishing.

**Open risk (K-048).** The logo is a round white bubble on green, as WhatsApp's is, and the app's colours follow WhatsApp too (ADR 011). A store or Meta could object. Before the store: a trademark search for the name and logo. If it finds a problem, the deep green is the fallback: change `green` in `shared/brand.ts`, run `brand/render.ts`, and update `app.json` and `mobile/phone-test.mjs`.
