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
