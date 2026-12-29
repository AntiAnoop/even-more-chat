# Even more Chat

<img src="brand/logo.svg" width="96" alt="Even more Chat">

A CRM for businesses that talk to customers on WhatsApp, made for each kind of business. In development, with made-up data only. Work happens on the `develop` branch.

| Read this | For |
|---|---|
| [TASKS](TASKS.md) | Who is working on what, and what is next |
| [HANDOFF](HANDOFF.md) | How to continue |
| [Build log](docs/BUILD_LOG.md) | What was built, and how |
| [SECURITY](SECURITY.md) | What protects the app and what is still open |
| [Plan ahead](ROADMAP.md#plan-ahead) | The next steps |
| [AGENTS](AGENTS.md) | Rules for Claude and Codex |

Not affiliated with WhatsApp or Meta.

[Shared task queue for Claude and Codex](TASKS.md) · [Current handoff](HANDOFF.md)

Use synthetic data only. No Meta connection. Two local modes exist: a no-login demo (below) and signed-in workspaces that need Docker (P1B section). Read [audit](AUDIT.md) before development. The original specification is in docs/BUILD_BRIEF.md.

New here? [What was built, and how](docs/BUILD_LOG.md). To look around, run `npm run demo` and open http://127.0.0.1:5173.

On an Android phone: install `crm-test.apk` from the newest `phone-app/…` branch and tap Start. The whole demo runs on the phone, without a computer or the internet. To use the demo on your computer instead, run `npm run demo:phone` on the same Wi-Fi and type the address it prints. Made-up data only.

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

Sign in as the intended agent, paste the code into Join as agent, then use Switch workspace to return to the list. The agent cannot list the team, invite users or request activation. As the owner, cancel pending codes or revoke access from the roster. Server checks apply on the next request. Refresh or resume the agent client to clear stale views. Roles are owner, manager, agent and analyst. Use synthetic addresses and keep Mailpit private.

### Team and lead permissions

Owners create synthetic leads and assign them to active agents. Under Team, enter a shared team identifier using 1 to 40 letters, numbers, underscores or hyphens, starting with a letter or number. Assign a manager or analyst to that same team and save. Agents see their own leads. Managers can change stages across their team. Analysts can only read their team leads. Access checks run on every database request. Revocation removes assignments. Roles and teams do not carry over when someone rejoins.

History shows successful membership, invitation and activation request events recorded since migration 004. Only owners can read these events. Client roles cannot alter them. The log excludes email addresses, invitation codes and lead content. Owners can issue up to 20 invitations per rolling 10 minutes across workspaces. Expiration and cancellation do not refund that allowance. No commercial seat limit applies.
Owners can open Change assignment on any lead to transfer it to another active agent or return it to Unassigned. Save assignment checks for concurrent changes. Refresh before trying again if another user changed the lead.
After creating the first local workspace, owners must select Continue verification and enter the displayed setup key into a disposable TOTP authenticator. Verify a six-digit code. Returning owners use the existing factor. Keep the key private. Only use test accounts since recovery is not yet implemented.
Membership changes and lead transfers update a private access revision. The app clears affected views when that revision changes. Use Refresh to load the current scope. Disconnected clients may display stale data until the next successful check or failed verification. Server-side role checks remain mandatory.

### Local session safety

Inactive workspaces clear from view after 15 minutes. Reload the list to check current permissions. On shared devices sign out explicitly because the idle screen keeps the session. Browser offline mode hides the workspace and reconnect reloads it without resending commands. The authenticator setup key disappears after two minutes or when the app leaves the foreground. Add it to the authenticator before switching away. If a code fails, check the device clock and enter the next code. If a disposable local account loses its authenticator, use a fresh synthetic test identity and workspace. Do not disable MFA or change stored assurance claims. Production recovery is unimplemented.

## P1C local inbound smoke test

Run `npm run fake:ingest` with port 4782 free. The command starts a temporary loopback listener, generates a process-only signing key, submits the same synthetic text ten times, then closes the listener. Each run uses a fresh event ID. Cumulative event and queue counts should each rise by one. Local PGlite state is under ignored local-data/fake-messages. Keep this database separate from Supabase and the demo inbox. No real WhatsApp accounts or credentials are needed.

Only mapped synthetic numbers can enqueue events. The application rejects unsigned requests, browser origins, unexpected fields and bodies over 16 KiB. Repeated IDs with changed payloads fail. Opt-out jobs have priority but processing is still pending.
Run npm run fake:worker after ingestion to process up to 50 pending synthetic jobs. An interrupted claim becomes eligible after 30 seconds. The worker retains completed jobs for deduplication. Opt-outs remain effective when older text arrives. The worker only processes synthetic local data.
The synthetic worker delays processing retries by 2, 4, 8 and 16 seconds. After five failed or expired claims the job stays available for inspection without automatic retry. A later worker run is needed for delayed work. failed_opt_outs counts unresolved opt-outs separately. Keep outbound disabled until suppression is verified.
The local worker prioritizes eligible opt-outs, then rotates among ready workspaces within each priority. Delayed retries and active leases do not consume turns.

### Simulate a lost reply confirmation

Run `npm run fake:ingest`, then `npm run fake:reply` twice. The reply command processes up to 50 inbound jobs and targets the latest synthetic conversation. It initializes a ten-unit daily local quota if no outbound policy exists. The first run simulates a lost confirmation and recovers the result from a stored receipt. Repeating the command for that conversation returns the existing state. An attempt without a receipt remains on hold. The simulator has no external provider connection.

### Reply from the signed-in Inbox

With the local Supabase stack running, a conversation linked to a lead and an outbound capacity policy in place, open Inbox and choose a conversation. Run `npm run fake:dispatch` in another terminal to process queued replies. Send `/reject`, `/timeout` or `/lost` as the whole reply to simulate a rejection, an uncertain result or a lost confirmation. Nothing is sent to WhatsApp.
