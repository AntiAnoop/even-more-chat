# P1B · Confirmed accounts and agent access

Private AntiAnoop/whatsapp-crm PR #2 from feature/p1b-team to develop. Base 572062e. Check the PR for current CI and merge status. No production or provider actions.

- Local Supabase now requires email confirmation. Mailpit at 127.0.0.1:54324 intercepts synthetic confirmations. tests/local-auth.mjs exercises unconfirmed denial, link confirmation, sign-in, token refresh, role scopes, concurrent acceptance and revocation. Docker unavailable on Windows here. Run this integration in GitHub Actions.
- supabase/migrations/003_team.sql adds email-bound agent codes stored as digests, owner roster and cancellation/revocation. No self-service promotion. SQL policies tested in PGlite. Use forward migrations. Reverting the clients does not undo memberships.
- shared/Root.tsx and mobile/index.tsx add active workspace selection, team controls, in-memory web sessions and native SecureStore refresh tokens. Sign-out, selection and foreground transitions clear cached team data. Revocation rejects subsequent server requests. No realtime invalidation yet.
- Local npm run check passed with six tests, native Android/iOS JS exports succeeded and pnpm audit reported zero advisories. No interactive device or browser validation. The SQLite inbox is still a standalone synthetic demo.
- Next work: add team-scoped manager and analyst policies, invitation rate limits, immutable access audit events, verified device session and revocation tests. Require MFA before live owner operations. Keep inbox integration behind these checks.Chrome smoke test passed at 360px with a mocked API. Real device interactions still need verification. Isolated Supabase integration passed in run 51073663150.

## P1B access slice, based on 60a93fb

Feature branch feature/p1b-access. Check GitHub for PR status. Migration 004_access.sql adds role and team scoping, client-read-only owner audit history, invitation burst control and lead creation and versioned stage updates. shared/Access.tsx and shared/Root.tsx expose these tools in both clients. SQL and browser tests extended. Local npm run check passed seven tests and the web build. node tests/browser.cjs passed at 360px with mock responses. Check PR CI for native exports and Supabase integration. Deploy migration before clients in isolated development only. Older clients cannot parse new roles. Avoid downgrading while manager or analyst memberships exist.

Remaining: step-up MFA for owner access, realtime invalidation, stable cursor pagination, unassigned lead reassignment, more granular team permissions, and durable authenticated messaging. The demo inbox remains separate. Use forward migrations. No customer data or paid resources.
