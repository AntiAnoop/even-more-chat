# WhatsApp CRM · Local admissions demo

Use synthetic data only. No Meta connection or login. Read [audit](AUDIT.md) before development. The original specification is in docs/BUILD_BRIEF.md.

## Run locally

Use Node 26.13.1 as tested. In PowerShell from the extracted folder run

    npx.cmd -y pnpm@10.28.0 install --frozen-lockfile --ignore-scripts
    npm.cmd run check
    npm.cmd run api

Keep the API running. In a second terminal in that folder run

    npm.cmd run dev

Open http://127.0.0.1:5173 and select Mira. Change the stage, add a private note and reply. Try /timeout or /reject as the entire reply to simulate uncertain or rejected outcomes. Simulate STOP disables replies for that contact. Refresh to see changes from another client. No external messages are sent. Stop both processes with Ctrl+C. With the API stopped, rename demo.sqlite to retain an old session and start fresh.

On macOS use npm and npx without .cmd. For Expo use npm run mobile -- --localhost with a compatible development client. Loopback requires a host simulator or Android adb reverse tcp:4781 tcp:4781. Native HTTP configuration and device behavior remain untested. Do not expose ports publicly.

## Checks

npm run check performs strict type checking, Node tests and web build. Native export uses npx expo export --platform android --platform ios. Review pnpm audit before any shared use. Do not apply the experimental SQL to a live project.

## P1B local workspace mode

Use only disposable local credentials. With Docker running, run `npx supabase@3.7.0 start` from a clean checkout. The stack uses loopback port 54321, with confirmation messages captured by local Mailpit at http://127.0.0.1:54324. Do not deploy this config. Set only the local public publishable or anon key in the following ignored files, then restart both clients.

- web/.env.local with VITE_SUPABASE_PUBLISHABLE_KEY
- .env.local in the project root with EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY

Never use an admin or service key. Without a key each client opens the original demo. Android emulator usage also needs `adb reverse tcp:54321 tcp:54321`. Sign up, open the Mailpit confirmation link, sign in, create a workspace, request review, sign out, and verify that a second user cannot see it. The review request changes a database field only. The SQLite inbox remains separate and unauthenticated. Sessions renew automatically. Web sessions stay in memory. Native restores the refresh token from Expo SecureStore and verifies the account before fetching memberships.

For the integration test set LOCAL_ANON_KEY to the local public key in the test process and run `node tests/local-auth.mjs`. This creates two disposable accounts and a workspace. Stop the isolated stack with `npx supabase@3.7.0 stop`. For Expo 58 start from a fresh lockfile install. Reusing SDK 54 modules can break Metro.

## Git workflow

Use a feature branch from develop and open a pull request into develop. Inspect the diff and require a successful CRM checks run before manual merge. Release through a separate pull request to main. GitHub returned 403 for branch protection on this private plan, so these are team conventions. Avoid direct pushes. Workflow permissions are read-only. No deployment step runs.

### Team access walkthrough

Use two confirmed synthetic accounts. As the owner, open a workspace and create an agent invitation for the other email. Copy the code before leaving the screen. Codes expire in 24 hours and only the newest code for that address and workspace remains valid. Invitations are manual and never sent by the application.

Sign in as the intended agent, paste the code into Join as agent, then use Switch workspace to return to the list. The agent cannot list the team, invite users or request activation. As the owner, cancel pending codes or revoke access from the roster. Server checks apply on the next request. Refresh or resume the agent client to clear stale views. This slice supports owner and agent roles only. Use synthetic addresses and keep Mailpit private.
