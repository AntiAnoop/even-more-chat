# P1B local identity · 22 Dec 2026

Private repository AntiAnoop/whatsapp-crm. PR #1 from feature/p1b-identity into develop, based on 87c0163. Check GitHub for the current check status and commit. Keep main unchanged until release review. Branch protection is unavailable on the current private plan.

- shared/Root.tsx, web/main.tsx and mobile/index.tsx add opt-in local Supabase accounts, demo workspace listing/creation, review requests and sign-out. See README for public local keys. No real messaging.
- supabase/config.toml auto-confirms local synthetic identities. Never apply to hosted accounts. 002_workspace.sql adds confirmed-user read checks, atomic creation and owner-only activation requests. No live approval transition. Use a new forward migration for changes. Omit public keys to return to the standalone demo.
- tests/workspace.test.ts covers SQL privileges with PGlite. tests/local-auth.mjs checks two distinct synthetic Auth sessions against a loopback-only Supabase stack. Docker and Podman absent on local Windows host. GitHub Actions provides the integration environment.
- Fresh pnpm frozen install, npm run check (five tests, typecheck and web build), pnpm audit (zero reported advisories) and Expo Android/iOS exports passed locally. Metro failed when old modules were reused. A clean install fixed it. Initial Actions setup-node cache failure addressed in workflow. Native binaries, accessibility and browser/device interactions remain unverified.

Next P1B work: test real confirmation links in isolated mail capture, introduce workspace switching and secure session renewal, and enforce invitation and team grants before moving any inbox data behind Auth. Recheck permissions on revocation and clear client state. The independent SQLite demo must remain synthetic.GitHub Actions run 51071271336 passed on eb0b15e including the isolated Auth and PostgREST test for two synthetic users.
