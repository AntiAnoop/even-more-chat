# Coding agent instructions — WhatsApp CRM

[Shared task queue for Claude and Codex](TASKS.md) · [Current handoff](HANDOFF.md)

## Read order before editing
1. This file, PROJECT.md, ROADMAP.md, HANDOFF.md and PROGRESS.md.
2. Relevant sections of docs/BUILD_BRIEF.md (canonical detailed requirements v1.4).
3. Relevant ADRs in DECISIONS.md and docs/adr, TESTING.md, KNOWN_ISSUES.md, current code/tests and any more-specific agent instructions.
4. Inspect Git status/branch/recent commits/remotes without leaking credentials; preserve existing edits. No assumption local context comes from prior AI session.

If docs or code disagree, clarify the conflict and record an ADR; confirmed product rules in the canonical build brief supersede older historical plans. docs/historical is context only and may contain obsolete assumptions. Read targeted sections, not all history every session.

## Non-negotiables
- Original mobile-first WhatsApp CRM. Real Expo/React Native Android+iOS and responsive React/Vite web, shared contracts/API/policy, Supabase + existing VPS worker, modular monolith.
- All standard features free forever; no commercial per-agent/seat/bot/flow fee; measurable fair-use limits. Customer pays Meta directly and optionally their own AI provider later. No platform wallet, currency credits/payment gateway/markup, funded Meta/AI, or standard feature paywalls.
- Public demo + manual approval before customer live activation. Only official approved Meta APIs, real provider eligibility/consent; no unofficial WhatsApp Web, scraping, evasion, false approvals or real messages without authorization.
- Tenant-scoped authorization on server + RLS + composite FK across records, storage, realtime/search/export/worker. Agents restricted to authorized assigned scope. Never weaken tests or security, expose service role/provider secrets, trust client roles/quota or use production data in development.
- Signed raw webhook durable commit before success; dedup; transactional job/intent/unit reservation; safe leased workers with critical inbound/opt-out lane. Ambiguous outbound send: HOLD and reconcile, never blindly resend; queued/accepted/delivered separately observed.
- Supabase Free and approved free services, existing VPS; INR 2–3k ordinary monthly infra ceiling, no automatic spend/upgrades/additional accounts to bypass quotas. Admission starts five approved workspaces with conservative limits. Preserve critical inbound/opt-outs/read/export; transparent degraded states and independent backup restore.
- No production resets/unsafe migrations, deleting data, force push, destructive Git, credentials in files/chat, external enrollment/terms, account action/spend, actual sends, store release or deployment without owner permission. Keep live adapter disabled in local/mock.
- AI features later, customer-owned API and allowed business-specific FAQ only after policy/privacy/cost/quality review; no platform paid fallback.
- No claims of tests or complete implementation without observable evidence.

## Execution rules
Work vertical feature slices under the current phase; ordinary reversible local development delegated. Read code and tests, identify impacted API/domain/DB/native/web/security, write/maintain actual tests, implement and validate. Use pinned compatible tooling + runtime schemas; distinguish mock and real. Don't generate untested huge scaffolds; keep minimal viable modules and no hidden provider behavior. Verify current official docs for changed API/store/provider terms; record evidence/date and no guesses. Local P1 may progress with fake provider while P0 live approvals pending.
Follow established format/typecheck/test commands when available; record failures and not-run honestly. CI and migration guards should fail closed. No disabling tests to pass CI. New migrations additive/backward-compatible for installed native versions; never rewrite deployed migration. Add comments only where helpful.

## Cross-agent handoff and Git
One tool at a time: do not start while another agent has an unfinished branch or scheduled run. Start each task branch from the latest develop. A task is finished only when code and notes are pushed.
Before editing: clean status or preserve dirty changes; isolate task branch/worktree if concurrent, no simultaneous conflicting edits. Review and approve PR with tested changes as owner/repo policy specifies. Never commit secrets or .env. Use scoped commits, update docs with code, commit/push only when authorized. Different machines require actual saved/pushed changes; don't assume account session sync.
After each task:
- PROGRESS.md mark current requirement and state; add actual command, exit status, evidence.
- HANDOFF.md replace the whole page, never append: base commit, unpushed state, what works, limits, next task.
- PROGRESS.md edit the phase table in place. Do not add "supersedes" notes below outdated text; fix the outdated text.
- KNOWN_ISSUES.md for unresolved bugs/risks; DECISIONS.md + docs/adr for material decisions; CHANGELOG.md for user-visible changes.
- Report owner: concise done/verified/not verified/next/approval needed. No hallucinated deployment, native build or provider status.

Start from the next task in HANDOFF.md, using the synthetic provider only. P0 read-only feasibility may run alongside. Stop live path on missing provider/owner approval; continue safe unrelated local development.
