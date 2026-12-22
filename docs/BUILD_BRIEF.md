# WhatsApp CRM — Codex / Claude Code master build brief
**Project owner:** Anoop Natraj  
**Planning baseline:** 22 December 2026  
**Revision:** v1.4 — unified implementation and AI handoff  
**Status:** Approved product direction; detailed architecture recommended; local prototype only. No live provider account, commercial release, native binary or production deployment has been verified.  
**Repository name:** whatsapp-crm (suggested; final public product name/domain undecided)

> **Instruction to coding agent:** Read this entire document and the repository instructions before changing code. You are the principal implementation engineer, not merely a UI generator. Build the product A–Z in verified vertical slices. Maintain one shared codebase and persistent documentation so another agent or another computer can resume safely. Make ordinary reversible engineering decisions independently, record them, and ask the owner only for material scope/risk, external permissions, spending, legal/business decisions or irreversible actions. Never claim unverified implementation, test, provider approval or deployment success.

## 0. Immediate instructions — begin here

You are working for a solo founder who will use Codex and Claude Code interchangeably, sometimes on different computers. The end product is a serious, mobile-first WhatsApp CRM and marketing automation SaaS in the category of WATI, AiSensy and Interakt. Create original branding, UI, code and flows; do not copy their proprietary interfaces or assets.

1. Inspect the actual working directory, Git status/branch/remotes, existing AGENTS.md and nested instructions, tracked files, commit history, HANDOFF.md and PROGRESS.md. Do not initialize a nested repo or overwrite existing code/changes. If repository is empty, initialize local foundation using the owner's chosen private repository when available.
2. Treat this document as authoritative over prior planning v1.0–v1.3 where conflicting. The earlier specs are historical; their technical details can inform implementation only if compatible. In particular, older credits, prepaid platform plans, seat caps and paid feature assumptions are explicitly superseded. Do not accidentally resurrect them.
3. Create or update repository memory files, first technical plan, ADRs, requirement mapping, security/cost risk log, environment examples and local bootstrap instructions. Establish a private Git workflow and test commands that a non-developer founder can follow.
4. Start P0 read-only feasibility research and P1 local development with synthetic data and a fake Meta provider. Local work may proceed while external provider approvals are pending. Do not enable live customer onboarding or real sends until P0 and the relevant P2 approvals/gates are met.
5. Implement one coherent testable slice at a time. For each slice inspect dependencies, implement database/API/shared domain/native/web/tests, run and record actual checks, repair failures, then update handoff. Never substitute mock screens for completed real functionality; label simulated capabilities visibly.
6. Work through the phased roadmap without repeatedly asking subjective questions. Do not spend money, create paid resources, accept terms on owner's behalf, connect real customer accounts, send external messages, change production or publish apps without explicit owner approval. Do not create multiple free accounts to evade vendor restrictions. Do not request credentials in a chat or commit them.
7. Deliver working code and docs, not just advice. If a dependency, environment or permission blocks the task, record the exact blocker, attempt an approved local/mock alternative, continue independent safe work, and tell the owner what is needed. Do not pretend complete A–Z is possible in a single session.
8. At the end of every session document exact files, tests and outcomes, remaining risks, next small task, Git state and relevant commits. Commit/push only under the owner's authorization and repository policy. No destructive Git or automatic deployment.

## 1. Product mandate and decisions

### 1.1 Product vision
A founder should be able to register, immediately explore a demo, request live activation, connect a customer-owned WhatsApp number through official guided onboarding, see approved templates, create custom templates, reply to conversations, manage leads, invite counsellors/agents, send compliant campaigns and build automatic follow-ups without writing code. It must be equally practical on native Android/iOS and desktop web. Design for Indian small businesses first, global-ready locale, currencies and time zones; do not restrict the data model to admissions. Start with education/admissions as pilot preset because founder knows that workflow.

### 1.2 Binding decisions
- All standard CRM, inbox, contacts, pipelines, custom fields, template studio, campaigns, integrations, team, reporting, automation and deterministic chatbot capabilities are free forever subject to fair-use capacity, safety and provider rules. No mandatory monthly subscription, per-seat/per-bot/per-definition commercial paywall, feature packs or platform message markup.
- Unlimited means no commercial count-based seat/bot/workflow cap, not unbounded CPU, bytes, simultaneous users or live admission. Resource limits are measured, versioned, visible and requestable at no charge subject to headroom. No false claim of unlimited messages or zero provider fees.
- Customer owns business portfolio, WhatsApp assets, Messaging account and payment arrangement; pays Meta directly. Optional AI provider separately paid by customer. No platform wallet, gateway checkout, credit packs, funds custody, shared credit line, upfront Meta liability or platform-funded paid inference. Enterprise monetization later (contracted higher service capacity/support/SLA if supported, custom services) and only after separate review.
- Public signup, verified identity, manual approval of live businesses initially, safe synthetic demo for unapproved users. Guided official Meta Embedded Signup / Tech Provider flow, only supported permitted APIs. Coexistence/migration where eligible; no unofficial WhatsApp Web bridge, scraping or bypass.
- First complete public release includes full standard modules, deterministic bots/automation and integrations within validated scope. AI reply suggestions/grounded automation, enterprise, omnichannel, telephony, arbitrary code, agency white-label and advanced warehouse analytics later. Do not silently remove promised modules to ship.
- Native Android and iOS mandatory, React Native with Expo native builds, not a WebView wrapper or desktop-first site ported later. Responsive web dashboard with same API and semantics. One tenant database and central policy.
- Initial ordinary infrastructure budget INR 2,000–3,000 per month maximum target, existing VPS available for workers, legitimate free-tier services first. No automatic paid upgrades, additional spend, registration fees or charges without founder approval; domain, Apple/Google enrollment, taxes and third-party costs need separate confirmation. Five live pilot workspaces initially. Grow only with measured capacity and revenue/approved budget. Waitlist instead of unsafe scaling.
- Founder retains project ownership, provider/business credentials, brand and product decisions; AI agents implement and test, not act as financial or legal authority.
- Earlier plan examples of platform paid credits, paid extra seats/numbers, refunds, invoices, payment gateways and fixed commercial bot caps are rejected. Provider payment/direct external fees and later separate enterprise contracts remain allowed as specified.

### 1.3 User journeys and success metrics
Owner: create verified account, create workspace, select industry/language/timezone, sample inbox and CRM, review status, official connect, account/billing check, template sync, authorized test, invite team. Demo exploration within ~2 minutes and user-controlled connection steps ~5 minutes are usability goals, excluding external delays. Never promise timelines or approval. Agent: sign in, see authorized assigned/unassigned records according to grants, claim, reply, notes, lead stage, task, resolve or transfer; manager oversees assigned team scope. Operator: approval queue, safe metadata support, restriction reasons, quota/capacity, queue health, incidents and restore, no default access to customer chats. Measure activation time, correct connection, first successful send, template submission, weekly active workspace, successful deliveries, user task completion, platform resource consumption and support burden. Collect real metrics; no fabricated conversion rates.

## 2. Architecture — one modular monolith, mobile and web in every slice

Use TypeScript strict mode, pnpm workspace (choose pinned compatible Node LTS, pnpm, Expo SDK/React Native, React, Vite, Supabase CLI, Zod/runtime validators, TanStack Query versions from current official compatibility docs; record why). Avoid unnecessary microservices, Kafka, Redis, Kubernetes or separate data warehouses initially. Local Docker Supabase for development, separate test/staging and production when allowed. Use GitHub private repo, CI and documented environments. PostgreSQL is transactional source of truth. Version API contracts and schema migrations; shared domain rules are not security enforcement by themselves — server must enforce.

Proposed repo:

    whatsapp-crm/
      AGENTS.md / CLAUDE.md / README.md / PROJECT.md / ROADMAP.md
      PROGRESS.md / HANDOFF.md / DECISIONS.md / TESTING.md / KNOWN_ISSUES.md
      CHANGELOG.md / .env.example / .gitignore
      apps/
        mobile/           Expo Router / React Native Android+iOS
        web/              React + Vite responsive dashboard, owner/operator routes
        worker/           Node.js persistent worker(s), adapters, queues, backups
      packages/
        contracts/        shared validated API/event schemas + errors + versions
        domain/           pure state transitions, validation, policy calculations
        api-client/       auth adapter, cursor, retry, idempotent commands
        ui-tokens/        accessible typography/color/spacing/icon tokens
        db-types/         generated schema types
      supabase/
        migrations/       versioned non-destructive SQL, RLS, constraints, functions
        functions/        short authenticated APIs and signed provider webhooks
        seed.sql          strictly synthetic fixtures
      infra/              compose, deployment config, health checks, backup scripts
      scripts/            local bootstrap, check, migrate, seed, smoke, restore
      tests/              unit, contract, pgTAP/RLS, integration, e2e, load/fault
      docs/               requirements, ADR, runbooks, security, evidence
      .github/            CI, pull request checklist

### 2.1 Responsibility boundaries
- Static web on approved free static hosting (Cloudflare Pages candidate). No secrets or service role in bundles; build-time public config only. Protect API responses from unauthorized cache; private media not publicly cached.
- Expo Router native screens, native dev builds, OS-secure session storage, scoped cache, push, attachments, verified deep links, system browser for OAuth. Mobile-first information hierarchy, tablet/responsive adaptations.
- Supabase Auth (verified email, password or approved OAuth, current Apple/Google authentication rules, MFA for owners/operators), Postgres, Storage, Realtime, Vault or verified server-only secret solution. Separate user authorization from service credentials. Auth user profile never grants role via untrusted metadata.
- Edge Functions/short server route handlers: validation, identity, tenant/membership/role, short SQL transaction, webhooks, authorized OAuth callbacks, signed object grants. Not persistent tasks.
- Existing VPS (Docker Compose, pinned Node image, bounded DB TLS connection pool): background jobs, provider sends, media, integrations, schedules, bulk work, reports, notifications, maintenance/backup. Stateless workers, durable DB queues and restart safe. No long job running on mobile/browser or a free sleep-prone function.
- Provider adapters: Meta official Graph/Cloud API with versioned identifiers and payload mapping; fake deterministic Meta adapter; push (Expo to FCM/APNs); mail; private storage; approved AI provider later. Capability interfaces make unsupported endpoints explicit. No generic proxy accepting arbitrary provider URL or exposing credentials.
- Realtime private authorized channels for invalidation only (opaque IDs/cursors, not message payloads). Client fetches canonical fresh data with authorization; resumable cursor/pagination after reconnect. Use bounded refetch and device/tab coordination, no polling storm.
- Independent encrypted backup destination and monitoring heartbeat; choose only after terms/cost/region/restore test.
- Mobile/web import contracts/domain/client/UI tokens only; never import secret/server-only modules or service credentials. Validate any platform-shared code in both targets, platform-specific components where useful.

### 2.2 Local/staging/production
Create reproducible local mock setup first. Separate fake provider settings from real: real adapter flags fail closed, not selectable by nonoperator. Test data never copies real production data. Separate auth callback, storage, DB roles and keys; no shared live secrets across environments. Preview deployments use isolated synthetic staging and never production data. Production secrets stored by authorized owner in secret manager/CI/VPS, not Git, prompt, logs, screenshots, build artifacts or sample .env. Git-ignored .env and credential files. Developer installs use lockfile reproducibility; support Windows and Linux/macOS with platform-appropriate commands (PowerShell/Git Bash/WSL as applicable); no automatic execution of unknown scripts. Do not assume selected machine can build iOS locally; use actual supported Mac/Xcode or approved cloud building and real device testing.

## 3. Tenancy, roles and security — launch blockers

Workspace is tenant boundary. Every tenant-owned record carries tenant_id and composite unique (tenant_id,id); parent refs include tenant_id to prevent cross-tenant joins; use UUID ids. All exposed tables and storage have RLS deny by default. Access never inferred from a client-supplied workspace_id/JWT claim alone; check active membership, role, assignment/team grant and record's tenant at operation time. Worker uses constrained service access/capability SQL functions; don't expose broad service role to clients. Use fixed search_path, qualified references, explicit grants and minimal security-definer functions, avoid accidental public execute. Check views/functions/subscriptions/search/export/backups/worker operations as well as tables.

| Role | Allowed |
|---|---|
| Owner | Own workspace config, verified connections/billing status, team/roles, all authorized records, workflows/campaigns, privacy/export and review |
| Manager | Team scoped records, assignment, tasks, reporting, permitted campaign/flow management; no owner transfer/provider secrets |
| Agent/counsellor | Assigned contacts/leads/conversations (unassigned only if explicit rule), permitted replies, notes/tasks/stages; cannot see other agents' restricted records via views/filters/export |
| Analyst/read-only | Scoped reports/records only; explicit export privilege |
| Platform operator | Separate protected control plane, metadata-first support, approve/restrict/capacity/jobs; customer content access exceptional, time-limited, approved/audited, no global plaintext secrets |

Use permission matrix/grants (member.invite, contact.read/write, conversation.read/assign/send, template.manage, campaign.create/send, workflow.publish, export, integration.manage, billing.view, workspace.manage). Server checks granular privileges and row scope. Revocation invalidates streams/caches and pending dispatch rechecks. Invitations one-time hashed, expire, intended identity verified and chosen role validated, no self escalation, owner transfer protected. Prevent orphan owner or unauthorized deletion.

Threat model: malicious tenant, coworker, stolen token, compromised provider credentials, forged/replayed hooks, malicious attachment, SSRF, SQL injection, XSS/CSRF, hostile admin, leaking logs/backup, supply chain, runaway bot/campaign. Raw webhook HMAC signature and bounded input before parse; verify provider challenge per current docs, no JWT needed for provider hooks. Protect callbacks with single-use state, nonce/PKCE where appropriate, bound expiry/redirect. Authorized media signed URLs scoped and short-lived, MIME actual bytes, size/hash/quarantine, no public storage. Rate limit invitation/signup/auth, API keys and exports; generic errors avoid existence leakage; log correlation IDs and sanitized codes only. Audit owner/admin/security mutations and access. No secrets or raw PII in telemetry. OAuth/AI tokens encrypted at rest, accessed only with scoped server job purpose, rotate, revoke, test restore/reconnect. For outbound generic webhooks, protect SSRF against private/loopback/link-local/cloud metadata IPs, unsafe schemes/ports, DNS rebinding and redirects; signed events, scoped retries, redacted logs. Audit dependencies, pin versions, scan Git; never assume certifications. Legal/privacy and provider/store compliance require review before live/public use.

## 4. Canonical schema and migrations

Do not generate all final SQL in one unreviewed migration. Incremental migration packages, real database constraints (unique/exclusion/check/FK) and RLS tests for each. Use timestamptz UTC, localized presentation; ISO country/currency; E.164 phone normalization with region fallback and explicit invalid errors; provider identifiers strings. Use optimistic versioning, stable dedup keys, opaque cursor based on stable indexed ordering. Avoid soft deletes that leak deleted records; consistent retention/archival and tombstones. Each table group below is required unless explicitly deferred.

| Migration | Logical groups and essential invariants |
|---|---|
| M001 | tenants, profiles, memberships, roles, permissions, role_grants, teams, team_members, invitations, workspace_approval. Unique tenant+user, inviter/role guard, RLS, lifecycle. |
| M002 | wa_accounts, messaging_accounts where applicable, wa_numbers, connections, provider_integrations, provider_billing_observations. Separate WABA/Messaging/phone IDs, verified asset mapping, globally unique active mapping per phone, scoped Vault ref, status + last evidence. |
| M003 | contacts, contact_identities, consent_events, suppressions, pipelines, stages, deals, stage_events, custom_field_defs/values, tags/join tables, notes, tasks, external_source refs. Tenant+normalized identity unique, assigned scope, immutable activity/consent history, bounded custom data, versioned imports. |
| M004 | conversations, assignments/history, member_read_states, messages, message_status_events, attachments, templates/versions, quick_replies, inbound_events, outbound_intents, provider_send_attempts, jobs, job_attempts, dead_letters. Tenant+number+contact conversation unique; provider+number+external message unique; stable raw dedup; intent unique; immutable template snapshots; lease token and attempt marker. |
| M005 | capacity_policies, quota_windows, quota_reservations, usage_events, resource_usage_snapshots, capacity_requests, admission_queue, restrictions. Integer resource units only; atomic per tenant/global check; reserve/settle/release/unknown, version effective date, unique business event, no monetary ledger. |
| M006 | campaigns, campaign_recipients, audience snapshot/mapping, workflows/versions/runs/steps, chatbot_flows/versions/sessions. Immutable publish version, one unique recipient, trigger+version and step iteration dedup, takeover generation, pause/cancel flags. |
| M007 | lead_form_mappings, external_leads, api_keys (hash only), webhook_endpoints/deliveries, imports/exports, daily_metrics, audit_logs, devices, device_workspace_preferences, notifications, notification_deliveries, deletion_requests/tombstones. Token scopes, source attribution, unique leadgen/event, privacy and push. |
| M008 | pricing_rate_versions, provider_cost_observations, estimated_cost_quotes, customer_spend_guards. Store category, market, version/effective date, amount nullable, precise decimal for sub-paisa rates, ISO currency, rounding/source timestamp/assumptions. Provider observations are not funds or invoices. Owner's app spending guard only applies to our own actions. |
| M009 (later) | ai_connections, knowledge_sources/versions, ai_policies, ai_suggestions/runs, token/cost reservations, minimal trace and human handoff. Tenant Vault key; no platform-paid fallback. |

Migration order is a dependency map, not a mandate to block local mock vertical slices on every table. M001–M008 before public full functionality; M009 later. Keep canonical SQL owner, add tests and generated types. Index (tenant_id,id), memberships(user_id,tenant_id,status), normalized identities, conversation(tenant_id,assignee,status,last_activity_at DESC,id), messages(tenant_id,conversation_id,occurred_at DESC,id), provider message uniqueness, pending jobs lane/state/run_at, partial expired lease, campaign recipients status, consent/suppression, FKs. Measure query plans, cardinality and real bytes; no indiscriminate indexes/trigram/warehouse.

**Forbidden launch tables/routes/deps:** monetary platform credit_accounts/credit_transactions/credit_postings/credit_reservations, payment_orders/payment_events/refunds/invoices/SKU price catalog or paid standard entitlements, platform topup/checkout/refund/webhooks, auto-recharge on our account. Capacity reservation is NOT a currency credit. Keep historical plans clearly marked obsolete.

## 5. API and event contracts

Version base /v1. JSON runtime schema on both clients/server, JWT verified plus tenant ID and current server grants; no client-trusted role/price/quota. Default page 50 max 100 initially, bounded payloads and cursor; keyset paging. Structured request_id; error {code,message,retryable,field_errors?}, no raw provider response/token/PII. Side effects require idempotency key scoped to tenant/actor/operation with request digest; replay same returns original result; changed payload 409. Expected version on concurrent edit. 202 queued is not delivered. UTC timestamps; money estimate precision. Public docs and generated schemas checked against implementation.

| Route family | Required operations |
|---|---|
| /workspaces, /invitations, /onboarding | create/list, status/resume, invitation/role with scope, approve/restrict via operator |
| /connections | start/complete with verified OAuth state, health, authorized test, disconnect, safe recheck |
| /contacts, /deals, /pipelines, /tasks, /notes | search/paged lists, create/edit/version, scoped assignment and timeline |
| /imports, /exports | staged upload, map/preview/dedupe/confirm, bounded async job, status, scoped signed retrieval |
| /conversations, /messages, /assignments | list/filter/read, claim/versioned transfer, note/resolve, authorized outbound intent, send state |
| /templates | sync, list, create draft, submit, status/reconcile, version, preview/test |
| /campaigns | draft, consent-eligible audience, preview/quote, confirm snapshot, schedule/pause/resume/cancel/report |
| /workflows, /chatbots | draft/validate/simulate/publish immutable version/pause/runs, human handoff |
| /integrations, /api-keys | authorized provider connect/mapping/revoke, scoped key creation/revocation, signed webhooks |
| /reports | scoped date/filter and aggregate analytics |
| /usage, /capacity-policy, /capacity-requests | current committed/reserved/remaining/reset, starts/steps/bytes, request and approval queue |
| /provider-billing/:provider (owner) | GET safe status, timestamp/source/currency and nullable balance; POST refresh documented check and owner-check (ack only) |
| /cost-quotes, /spend-guards/:provider | quote immutable snapshot and assumptions/range/expiry, owner policy version/app-only estimate limit |
| /privacy, /devices, /notifications, /app-config | verified export/deletion, device register/revoke/update, scoped opaque push, API/client compatibility |
| /admin | operator approval, capacity, incident, safe job reconciliation, audit |
| /webhooks/meta | provider verification/read challenge + signed payload, durable success only after transaction commit |
| /ai (later) | encrypted server-only provider config, policy/FAQ/suggestions/handoff and token/cost guard |

Codes: INVALID_INPUT, AUTH_REQUIRED, FORBIDDEN, NOT_FOUND, STALE_VERSION/CONFLICT, APPROVAL_REQUIRED, CAPACITY_LIMIT, RATE_LIMIT, PROVIDER_BILLING_REQUIRED, PROVIDER_STATUS_UNKNOWN, PROVIDER_RESTRICTED, CONSENT_REQUIRED, TEMPLATE_NOT_APPROVED, WINDOW_CLOSED, STALE_QUOTE, SPEND_GUARD_LIMIT, SEND_OUTCOME_UNKNOWN, PROVIDER_UNAVAILABLE. 400 validation, 401 auth, 403/404 scope, 409 state, 429 rate with bounded Retry-After, 503 outage; don't imply paying us to unlock via 402. Internal event envelope event_id/schema_version/tenant/type/source/occurred_at/correlation/resource/payload_ref; stable keys derived from provider event identity, not random per retry. Quarantine unknown types; app versions backward compatible.

## 6. Official Meta connection and activation

Lifecycle: workspace demo -> pending_review -> approved active -> restricted/suspended -> closing/deleted. Connection draft -> authorizing -> verifying_assets -> payment/health_check -> webhook_check -> template_sync -> test -> active -> degraded/reconnect_required -> disconnected. Persist progress/allowed next steps independent of client. Approval does not imply provider permission. Use approved official Embedded Signup with verified assets and relevant granted scopes; callback server-side, state/nonce replay protection, exchange server-only. Use correct API version, current Meta entity model (WhatsApp/Messaging account, phone, business distinctions). Validate unique number assignment and account ownership/permission; confirm direct customer liability/no partner credit. Offer guided authorized manual fallback only if supported, verify coexistence/migration and effects with owner. Never ask normal owner to copy Meta tokens, export browser cookies, scan unofficial QR or share a password. Token expiry/revocation, reconnect and permissions downgrade supported.

Account health screen: separate provider approval/number status, quality/rate restriction, billing/currency, template status sync, webhook and last observed time. Support owner review on partial failure. Demo content marked sample; approved templates sample only in fake mode. Real test destination verified/consented, clear fee possibility, explicit authorization. Inbound/outbound test proof, not self-reported. On disconnect disable future outbound, preserve lawful records/exports, revoke token/subscriptions using official flow and update mapping after safely draining/reconciling.

P0: verify actual Meta App Review/Tech Provider/direct billing permission path, test/sandbox account setup, supported Embedded Signup callback and account IDs, approved template library availability, coexistence/migration requirements, pricing/status/usage APIs, Lead Ads scopes, app distribution rules. Record URLs, checked date/API version, evidence not assumptions, permission owner. No live launch if not legally/technically supported; keep fake path local. Third-party documentation is corroboration, not proof.

## 7. Messaging engine — transactional durability and safety

### 7.1 Inbound
1. Receive bounded raw webhook body. Verify signature, challenge where appropriate, classify and resolve authorized account/phone mapping. Reject invalid; quarantine unsupported but authenticated events safely.
2. In one transaction insert raw minimal event/dedup identity and durable processing job. Duplicate event returns success only if prior commit exists. If DB unavailable/commit fails return retryable non-success and alert. Never acknowledge then lose content.
3. Worker claims with SQL FOR UPDATE SKIP LOCKED, records lease_owner/token/until and commits before work. Maintain bounded concurrency, renew by token only. Canonical processing idempotent; normalize message/event/consent/status, capture first inbound service window, create/find contact + conversation, update message status safely (late/duplicate status cannot regress; store unmatched status and reconcile). A raw status event can precede canonical message.
4. Commit canonical row(s), event and next job together as needed. Realtime invalidation after commit; push is best effort and opaque; data fetched with auth. Prioritize opt-out and human tasks. Process incoming independent of paid/voluntary send quota. If actual durability exhausted acknowledge only durable events, return failure otherwise. No intentional invisible inbound drop or claiming guaranteed free-tier uptime.
5. Media fetch independently via authorized provider URL, bounds/MIME/hash/scan/private upload; if unavailable label explicit placeholder while preserving metadata.

### 7.2 Outbound
Server creates authorized immutable intent with idempotency. Validate approval, membership/assignment, consent/purpose and suppression, window/template version/variables, provider number quality/rate and billing configuration, account health, quota/owner spend guard/campaign snapshot. Consent check at creation AND dispatch. Atomically reserve capacity and optional estimated external guard plus intent and durable job; no race. Reserve applies to unique accepted intent; provider price separate delivered charge.
Worker obtains lease, rereads conditions/cancellation/opt-out/human generation/template/quote/role/provider state and actual quota. Save durable attempt marker before external network call. Only one eligible send attempt; no retry merely because our request timed out. Classify:
- Definite provider accepted: store provider ID, accepted status; settle one unit even if later delivery fails. Actual delivery status observed separately.
- Definite rejection: release or requeue safely under documented not-accepted conditions, classified backoff/rechecks, no double reserve.
- Network/crash/timeout after possible send: UNKNOWN, retain reservation and attempt marker, reconcile via supported provider metadata/status, operator review if no correlation; never blindly resend.
- Late delivery/read/failure: update transitions idempotently, pricing metadata observations; not duplicate debit.
A worker that loses lease must stop; use durable attempt state and reconcile rather than assume external exactly-once. Unknown events never purged to improve metrics. Cancel stops unsent work; in-flight outcomes explicit. Pause account for auth/template/payment failure, respect retry-after and rate restrictions.

### 7.3 Queue worker and fairness
Initial lanes: webhook/inbound/opt-out critical, human interactive, bot/automation, campaigns bulk, media, reports/export/maintenance. Reserve critical and interactive capacity, per-tenant concurrency/rate fair scheduling, initial 4–6 worker slots only as hypothesis. Bounded DB pool, active polling and idle backoff, leased jobs queued/running/retry_wait/completed/dead/cancelled/unknown, unique dedup, run_at, attempts, lease token, payload version. Backoff e.g. 5s/30s/2m/10m/30m plus jitter only safe retry classification; honor provider rate, circuit breaker and dead letter. Worker restart safe and no hidden in-memory source of truth. Bulk sorted bounded batches must not starve critical/human. Sanitize diagnostics, retain raw data short (7 days example), attempt details 14 days, dedup longer based on actual replay horizon plus margin (30 days proposed), preserve pending/unknown. Use verified deletion/retention/config.

## 8. CRM, universal industry modules and inbox

Shared inbox by selected number/workspace, unread per user, assigned/unassigned permitted views, search/pagination, text/supported attachments/approved templates, quick replies, internal notes not sent externally, assignment, claim concurrency, resolve/reopen, tags, contact/deal context, tasks, incoming service window status, send state with queued/accepted/delivered/read/failure/unknown; not every provider emits all statuses. Human takeover wins. Optionally show collision warning, but concurrent version checked server side. Generic push says activity, no customer name/body/phone; membership and record grant checked when opening.

CRM: contact vs deal distinguish multiple leads per contact if needed; dedupe identities and lead sources with explicit merge review, never combine cross-tenants. Owner/counsellor/team scopes. Configurable pipeline, stage/color/order, fields typed text/number/date/select/checkbox/link, validation, tags, tasks, follow-up time, notes, sources, consent/activity timeline. No hardcoded admissions fields; presets create configurable stages:
- Education: Inquiry -> Counselling -> Application -> Registered -> Admitted.
- Real estate: Inquiry -> Visit -> Negotiation -> Booked.
- Retail: Inquiry -> Order -> Shipped -> Delivered.
- Services: Inquiry -> Quote -> Booked -> Complete.
- General: New -> Qualified -> Won/Lost.
- Healthcare: appointment coordination only initially, no clinical data/compliance promises.
Owner can change industry/customize without data loss, field migration impact and explicit archive/migrate confirmation; version config. Agent sees/exports only authorized assigned records, not "all rows with a filter". Import CSV map headers/preview invalid phones/dup/source, staged file scan/size and chunking, per-row result; no automatic sends to imported contacts. Lead Ads capture not necessarily opt-in. Export authorized scope asynchronously with signed download and deletion. Date filters timezone-aware, preserve attribution with actual source evidence.

## 9. Template Studio — easiest possible approved templates

Three clearly distinct sources:
1. Existing approved templates synced from customer's authorized WhatsApp assets.
2. Official Meta template library entries when verified accessible for that account/API/language/category and eligible; don't treat every library item as automatically approved or universally usable.
3. Original industry/custom starter drafts; not submitted / needs review. AI drafts later remain drafts. Do not represent starter copy as preapproved.

Editor template name/language/category, text/body, optional media/header/footer/buttons supported by API, semantic variable labels and samples, category validation, test preview, missing/invalid variable checks, immutable submitted/published versions. Status local_draft -> submitting -> pending -> approved/rejected; other provider states paused/disabled/deleted/reclassified/unknown; store provider ID, language/category, status/reason, submitted request digest, evidence time. Before send ensure status current, version and components valid; provider category authoritative, no utility category disguise for promotion. Ambiguous submission reconcile by documented name/version/ID before resubmitting. Update via webhook plus rate-limited authorized sync. Template sync/availability can fail; actionable guidance. Within permitted customer window allow supported free-form response; outside use approved template; outbound does not reopen window by itself. Service window is message eligibility, not automatic zero charge. Test send only authorized consented destination.

## 10. Campaigns and ethical marketing

Create draft -> pick approved template and immutable version -> select/filter consent-eligible audience -> map variables -> preview dedupe/exclusions/eligibility and category-market price assumptions -> quote platform accepted-send units + estimated provider cost (or unavailable) -> explicit confirmation -> schedule UTC + display localized -> run bounded batches -> pause/resume/cancel -> status report. Never use purchased/scraped lists or attempt provider policy bypass. Consent must match context/channel/purpose. Exclude supressed/invalid/missing data; track reason, never log full content. Provider quality per-number limits and rate control. Snapshot campaign audience/template variables to avoid surprise changes; recheck suppression/current approval/owner quote/permission/provider status at dispatch. Free capacity max 200 recipients per campaign pilot, not universal production limit; no recurrence loophole. Do not blindly retry accepted/unknown. Report accepted/delivered/read/failed/unknown/skipped/cancelled and cost observation separately. Distinguish population estimate vs actual and show missing metrics. Owner pause/cancel and opt-out override pending sends. Human/critical lane not starved. Billing failure pauses affected lane; revalidate before resume.

## 11. Deterministic automation and chatbot

Free no commercial count gate on definitions. Author/manager permissions. No-code mobile step builder + larger desktop visual graph, both use same versioned validated graph. Triggers incoming, new consented lead, stage change, task/appointment, tag updates, schedule. Conditions include matching fields/office hours/branch; actions assign, tag, stage/task, permitted message/template, delay, human handoff. Chatbot text/button/list types as supported by Meta, explicit fallback, variables and branching, opt-out and human handoff. Recipes: new inbound welcome, after-hours, counselling assignment/appointment reminder, requested follow-up, stop once converted/opted out. Avoid blanket contact-upload auto-blast.
Use immutable publish versions; drafts no execution; safe simulate with sample data and show trace before publish. Enforce allowed graph nodes, branch validation, max graph size/steps/session TTL, bounded loops and delay; no arbitrary code or model access. Trigger stable identity + workflow version, run step iteration unique, serialized bot session for tenant/phone/contact, durable delay queue, bounded retries. Track actual starts and executed steps; revisions do not reset costs. Recheck eligibility/opt-out/provider spend/consent and human takeover generation just before outgoing action. Human sends/claims can supersede bots; queued bot generation invalidation prevents stale reply. Loop detection, max recursive trigger depth, per-tenant fairness, pause and replay only safe step, clear logs and pause reason. If capacity exhausted fallback to human/deterministic behavior subject to messaging gate. No model required for rule engine.

## 12. Integrations and analytics

Meta Lead Ads approved permissions only: owner grants supported account/page/form scope, webhook subscriptions; durable leadgen_id dedup, mapping version, authorized fetch minimal fields, preserve real form/ad/adset/campaign IDs and consent source where actually available. Map counsellor source (e.g. configured campaign-to-owner rule, not string hacks trusted blindly), dedupe and assigned permissions. Do not treat lead form submission as marketing opt-in unless evidence supports. Retry/revoke/expired token and mapping errors visible. CSV import/export and generic scoped REST/signed webhook available. Webhook endpoints destination validation, signing/rotation, retries/backoff/idempotency, owner logs. API tokens hashed, reveal once, scoped expiry/revoke, rate cap. n8n-compatible documented integration possible with signed authorized requests; no untrusted arbitrary scripts.
Reports: activity/inbox response times, lead funnel and conversions by source/team/stage/time, campaign delivery and read where available, automation runs and outcomes, quota usage, observed estimated provider charges (not invoices). Respect scope, privacy and date/currency/timezone; bounded reports/cache or asynchronous exports; keep Postgres indexed and aggregate daily; no large warehouse until measured. Never invent attributable outcomes or delivery/read status. Basic CRM integrations/webhooks must work on both clients with owner config.

## 13. Free forever, fair use and operational resource policy

Proposed pilot values, NOT hard-coded public commitments or vendor limits:
| Meter | Initial proposed allocation |
|---|---|
| live admission | 5 manually approved workspaces; 1 verified active phone each, expand at no charge only with headroom |
| outbound accepted platform sends | 300 per UTC calendar month/tenant initially, target 1,000 only after load evaluation |
| campaign | up to 200 recipients/confirmation in pilot, lower trust/account safety limits possible |
| workflow/bot starts and executed steps | 1,000 combined starts/month; 20,000 steps/month; 30 steps/run or bounded loop; max graph 100 nodes proposed |
| members/definition counts | no commercial count cap; invitations (20/day starting abuse safeguard), configuration byte budget ~10 MB, per-graph complexity |
| contacts | no commercial count cap; ~10 MB metadata starting resource budget, max 500 rows/import batch |
| media/history | 50 MB retained media and 90-day chat history initially, clear disclosure/export/retention and private deletion |
| concurrent Realtime | target 10 socket/workspace, global 120, actual measurement and provider quotas determine; fallback scoped refetch |
| API/report | 60 requests/min/workspace provisional, bounded burst, 1 heavy report/export job per tenant, separate protected webhook lane |

Versioned capacity policy effective time, owner/tenant override approved at zero charge if feasible, global emergency limit. quota_windows committed/reserved/limit period keys plus reservation state and unique business event. Reserve atomic with intent, locks ordered across window/global pool, at most actual capacity; release definite nonaccept and hold unknown; settle once per unique accepted send not retries. Outstanding previous period reservations handled explicitly. Runtime quota separate from created definitions; record unique run/step. No billing money in these tables. Track internal attempts separately for cost/abuse. Preserve incoming/opt-out/auth, authorized read/export/delete even when voluntary capacity exhausted; real outage handled explicitly. Show reset, use committed/reserved and remaining, request capacity, reason and status; never "pay to continue" standard features.

Shared capacity policy: every vendor/org and project DB bytes (incl indexes, raw/job overhead), storage, egress + cached traffic, Realtime messages/fanout/sockets/events, invocations, auth MAU, SMTP, VPS CPU/RAM/disk/pool, backup bytes, queue age. Forecast and actual samples with timestamps. Green under 60% considered for cautious expansion; yellow at 60% review; orange at 80% pause admission/large bulk and tune; red at 90% or loss of durable capacity stop voluntary work/AI/large exports/loads while preserve critical, retryable webhook failure if durability unavailable, incident and funding review. Forecast and critical reserve matter more than total quota alone. Free tier documented in Dec 2026 planning snapshot (e.g. 500 MB DB, 1 GB storage, 5 GB egress, etc.) is not entitlement guarantee; verify official account terms, organization quotas, inactivity, backup etc in P0. Measure pilot each week and admit small cohort only if all dimensions safe. Never auto-enable paid plan/overages or evade limits; report no-funding waitlist. Don't promise "unlimited" usage or uptime.

## 14. Direct Meta and AI provider costs — UPI-friendly without our wallet

One Usage & payments page native/web shows 3 independent cards. CRM ₹0, transparent resource usage. WhatsApp: customer pays Meta directly; owner authorized to see status/currency/version, usage breakdown, category/market delivery estimate, timestamp, balance only if supported authorized API otherwise unavailable; official billing hub/help. Optional AI: later customer-owned API provider and its own billing account; separate potential delivery costs; model/provider setup and owner app-side limits. Do not charge per platform feature/seat/bot or collect UPI/card/PIN. Do not use commerce payments for platform message billing.

December 22, 2026 source snapshot (must recheck current official docs before production, not permanent hard-coded pricing):
- Meta per delivered business-to-user messages by category/recipient market. Documented Oct 1, 2026 standard first 1,000 delivered service messages/month per business phone number free then paid; exceptions/free entry-point conditions. Utility not assumed free inside 24h service window. Service count and timezone provider-side vs our accepted intent monthly workspace meter. Documented eligible India Sold-To non-INR accounts require INR migration by Dec 31, 2026 for continuity Jan 1, 2027. Use current eligible account state and rate source, not fixed assumptions.
- Third-party direct integration guides report eligible prepaid Meta INR UPI via Billing Hub. Official prepaid page was inaccessible in earlier research. Therefore P0 verifies actual direct customer liability, prepaid status, UPI and status/balance API; no universal UPI claim or in-app topup until supported and approved. If UPI unavailable, customer uses actual eligible direct provider method or chargeable send paused. Never collect or screenshot sensitive details.
- Google Cloud supports UPI for qualified India INR billing accounts. Gemini API has account-dependent prepay/postpay and minimums; actual AI Studio UPI may vary. Verify customer model/data processing terms, account, billing and allowed use for later AI feature. API costs separate from consumer app subscription. Use provider link only subject to native store/provider rules; no external purchase mechanism violating store policies.
Store provider status unknown/setup_required/ready_observed/restricted/disconnected, evidence source/time/expiry, method and balance optional, no false zero, no "verified paid" after browser return/owner check. Manual check only acknowledgment. Provider billing/invoice authoritative. If known setup blocked/unverified pause chargeable messages; if authorized billing setup verified but balance unavailable, disclose reliance on provider rejection. Rate-versioned category/market/assumptions and recipient quote expiry, unknown price explicit range/unavailable; owner confirms; material cost change requires reconfirm. Owner app-side estimated cost guard for own dispatch only (not universal provider invoice cap, other apps/tax/delayed reporting may vary). Precise decimal, source version/currency. Accepted quota != delivered billed, AI inference may cost even when send fails. No platform monetary wallet/payments, no checkout gateway, no automated provider funding or markup, no wallet UI.

Reference list (verify live during P0, date and access):
- https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
- https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/prepaid-billing (previously inaccessible)
- https://business.facebook.com/latest/billing_hub/
- https://docs.cloud.google.com/billing/docs/resources/upi-payment-india
- https://aistudio.google.com/docs/billing
- https://www.whatsapp.com/legal/business-solution-terms/
- https://supabase.com/pricing
- https://supabase.com/docs/guides/realtime/limits
- https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/
- https://docs.expo.dev/
Provider's current terms/approval determine reality; do not implement guessed endpoints.

## 15. AI replies later (not initial public release blocker)

Business-specific customer support ancillary feature, not general-purpose AI assistant. Verify applicable WhatsApp terms, model privacy/data-processing tier and tenant opt-in; no live AI before quality, cost, security and policy gates. Start with human-reviewed suggestions based on tenant-approved FAQ/snippets, then template drafts awaiting Meta review, then constrained FAQ automated responses (only within normal permitted send rules), then bounded lead qualification/appointment intent subject to verified integration and human. No unsupported commitments or advice (sensitive industries handoff). Tenant-owned provider secret in scoped server vault, optional approved local inference after measured affordable; no paid fallback platform key. Per-tenant model allowlist, context/token/output/runtime caps, conservative estimated usage reservation, record actual model tokens/cost and failed inference independently. User's app cap not provider hard guarantee. No free-account quota evasion. Keep minimal approved knowledge, permission scoped retrieval; treat uploaded text/chat as untrusted, instruction injection isolation, no arbitrary tools/database/send method/secrets directly to model, no exfiltration. Grounding/evaluate result, uncertainty -> human handoff, refusal/opt-out respected; human takeover generation invalidates queued AI reply. Same consent/window/template/number/provider/quota/quote dispatch gate for AI. No arbitrary generated outbound outside allowed window. Clear kill switches, reviewers/logs, data retention, tests prompt injection, tenant isolation, wrong unsupported answer, cost exhaustion/inference billed without delivery. AI provider fees directly customer; standard platform UI free.

## 16. UX, accessibility and native distribution

Design original calm business tool, not proprietary clone. White/neutral surfaces, deep slate text and subtle teal as provisional palette; functional status color plus word, readable hierarchy, 44–48 target touch sizes, keyboard accessible and screen reader labels, large text, localization (English at launch, Hindi/other language ready), safe area/keyboard, no unnecessary text. Mobile bottom Inbox, Leads, Campaigns, More; Home/setup until ready; More includes templates, automation, integrations, usage, team and settings. Web responsive sidebar and desktop split panes, complex visual workflow editor; mobile step editing and same actions; no required desktop for daily operations. Provider- mandated secure browser flows with verified return route if needed; no WebView wrappers. Every screen loading, no data, stale, permission denied, offline, partial/error/retry/unknown/success and destructive confirmation. Color not only indicator. Demo state highly visible. Main screens:
| Surface | Required interactions |
|---|---|
| Signup / setup | registration, verification, workspace industry/locale, synthetic demo, approval, connect/reconnect, billing, sync, authorized test, resume |
| Home | setup checklist, relevant leads/tasks, account health, usage headroom |
| Inbox | search/filter, conversation list, chat composer, template picker, attachments, internal notes, lead details, claim/reassign/resolve |
| Leads | list/board touch-friendly, profile, custom fields, assignments, source, activity/tasks, import/export mapping path |
| Templates | actual sync/library/draft separation, editor with variables and preview, submit/pending/reject/approved/disabled |
| Campaigns | draft, audience, quote/exclusions, approval confirmation, schedule, pause/cancel, reports |
| Automation/bots | recipes and custom graph/steps, validate simulated trace, publish/pause/version/logs/handoff |
| Team/integrations | scoped membership invites/grants, Lead Ads/mappings/CSV/tokens/webhooks |
| Usage/settings | tenant resource meters/requests, verified provider status, external direct payment help, privacy export/delete, workspace switch |
| AI later | disabled by default, approved knowledge, suggestions and model/cap/handoff controls |
| Operator web | approval/admission, capacity/health/queue/incident and audited minimal metadata access |

Native offline: memory-only recent views and local draft initially; no persistent plaintext content, no auto-send old drafts when network returns. Use secure encrypted OS session storage, cache keys user+tenant+grant, clear on switch/logout/revoke. Reconnect refetch cursor, explicit retry with same intent ID only if safe; authoritative send status. Push payload opaque notification ID, current grant before fetching; quiet hours/preferences/token rotation, remove revoked/invalid, app foreground catchup. Don't request contacts/background permission by default. Device OS background job unreliable; server queue owns jobs. Secure deep links validate origin, auth state, workspace membership; app killed/resumed tested. Current+previous app API versions supported until migration; staged update, no risky forcing unless necessary, OTA only compatible JS per Expo policy; native changes rebuild. Both Android/iOS actual devices tested, release bundle signing, app icon/screenshots, privacy/data safety, account deletion, review test workspace, auth and external provider payment link policies, fees/requirements checked and approved. No store account creation/purchase/publication automatically. If native required feature unavailable, explicitly flag founder decision to delay or accept scoped alternative. Don't announce mobile release with responsive HTML mock.

## 17. Reliability, privacy, data lifecycle and ops

Free infrastructure risk: inactivity pause, limited DB/egress/Realtime, single VPS, provider outage, network/billing revocations. Don't misrepresent as guaranteed reliability; monitor and control admission. Targets for beta, not SLA: durable webhook p95 <2s at admitted load, interactive queue p95 <5s healthy and pause bulk if >30s, inbound processed p95 <10s with alert >60s, worker heartbeat warning >60s then escalate at >3 min, no accepted-event loss in local crash test, no unexplained duplicate send. Track queue lag/errors/retry/unknown/DLQ, CPU/RAM/disk, DB pool/latency/bytes, application resource forecast, backup age, stale account/provider status, notifications and security events. Sanitized logs/no phone/body/access token, correlation IDs; independent heartbeat outside VPS. Alerts severity/owner and cooldown, incident status. Operator kill switches per account/tenant/campaign/AI/global voluntary work, not opt-outs.

Privacy: minimal necessary personal data and purpose/consent, applicable privacy/legal/store review (India DPDP and other markets as relevant; do not claim legal compliance before review), processor/subprocessor terms and region, clear terms/privacy/retention/help and deletion URL. Verified access/export/correct/delete/disconnect. Suppress future sends immediately per lawful opt-out; retain only necessary suppression and legal records with minimized evidence. Workspace closure stop outbound, revoke access/credentials after safe disconnect, export before disclosed deletion, terminal status; don't promise instant purge all backups. Store deletion tombstones separately and reapply after restore; backups expiration verified. Never use real customer data with AI coding tools or synthetic demos.

Backup/recovery: proposed DB logical export every 6h, media incremental daily, offsite encrypted independently controlled destination with checksum/manifest/schema version and secret keys secure separately. Supabase plan backup availability verified; DB does not automatically imply media copy. Target beta RPO <=6h DB, <=24h media and RTO <=8h only if validated, no SLA. Frequent retention seven days plus four weekly copies if measured affordable. Restore into isolated project, verify Auth/Vault recoverability (otherwise reconnect), DB rows/constraints/RLS/media hashes, reapply deletion tombstones, detect partially accepted external effects after restore and reconcile before enabling sends. No blind replay external sends/unknown. Inspect provider hooks/account and test authorized flow; gradual critical then human then bulk. Test local backup/restore early; drill monthly in nonproduction, record actual RPO/RTO and costs. Backups missing/failed alert; admission pause if not sustainable. Real incident runbook: freeze voluntary writes/jobs as needed, preserve evidence, communicate affected scope, rotate credentials and legal notification review, isolated restore, validated stepwise resume.

## 18. Tests, CI and engineering standards

Use actual commands established in repo (pnpm check/typecheck/lint/test, local Supabase db reset only explicitly local and synthetic, integration, web build, native typecheck + development build, Playwright web, Maestro/native device scripts, pgTAP/SQL RLS, fault tests). Exact versions/setup determined P1; don't claim these scripts exist before creating them. One root command for reproducible checks, environment guard preventing production test/reset/seeds. CI on PR/push, lockfile install, secret scan, typecheck/lint, pure tests, SQL/RLS/contract, web build, optional actual native build dev budget, critical integration fake provider. Use conditional CI limits; no paid runners/unapproved external actions. Keep unit deterministic where possible, fake provider models acceptance/rejection/unknown, forged hooks, duplicate/replay, late status, provider failure and quota/billing. Test sample fixtures never include real credentials/content. Fail on security/test failures: no test disabled, skipped, fabricated or weakened to get green. Mark skipped with reason and owner action. Use migration expand/contract, version compatibility, staged deploy and rollback prior to irreversible changes.

Acceptance minimum (track evidence and severity):
- SEC: tenant A cannot query B by guessed UUID, joins, search, export, files, realtime, API or worker job; malicious role/client metadata cannot escalate. Agent only assigned scope including exports. Revoked/invite expired, simultaneous claims and OAuth replay. Invalid webhook signature/oversize/SSRF/private IP and no secrets in logs/build.
- MSG: 10 identical inbound calls -> one canonical message/trigger. Provider status before/after original, duplicates/out of order, commit failure non-ACK, worker failure before and after actual provider call, unknown held not auto-retried, lease stolen, media missing explicitly. Session window expires, opt-out arrives, template disabled, role revoked while queued stops dispatch.
- CRM: CSV duplicate/invalid/mapping, scoped roles, concurrent update and claim, imported contact not auto-marked consent, custom schema migration no silent data loss.
- CAM: recipient snapshot and quote expiry, provider billing restricted, campaign cancellation mid-send, opt-out after snapshot, in-flight status visible; 10k synthetic mock recipient stress across tenants never bypass tested caps, no starvation. Honor message/provider rate.
- AUT/BOT: graph invalid/unbounded loop rejected, immutable publish, delayed durable resume, step retry dedup, multiple inbound events serialized, human priority/pause/session opt-out; no per-definition fee, runtime quota bounded.
- CAP: 100 concurrent reservations with 10 available -> at most 10, idempotent commit/release and unknown across reset; tenant global/each resource cap; 500 sample registration burst waitlist, legitimate inbound protected, forecast warning and no automatic paid upgrades; no wallet tables or checkout.
- PAY-OBS: accepted vs delivered/service allowance separate, provider rate/market unknown returns unavailable, expired quote/currency issue, UPI missing, owner screenshot/browser cancel doesn't verify funds, no platform recharge. App budget guard not authoritative provider charge.
- INT: Lead Ads replay/dedupe and field mapping revision/source evidence, no consent invention, scoped token revoke, signed webhooks retry/SSRF.
- MOB: Android and iOS device auth/session first load, secure storage/cache, workspace switching, revoked push tap doesn't expose, offline no duplicate, attachment permissions/keyboard/safe area/narrow 360–390px/larger text/screen reader, deep link interrupted signup, store external links/deletion. Real native build/review required.
- OPS: DB unavailable and VPS crash fail safe, queue delayed triggers alert, critical ingest priority, backup restore auth/secret/media/tombstone, reconcile external prior sends, no lost accepted events in test, transparent outage.
- AI later: tenant leakage/injection defense, grounded FAQ/handoff, token actual incl rejected reply, no paid fallback, caps, generation check before send, provider privacy controls.

Load baseline 5 independent tenants, bursts of duplicated events, synthetic concurrent clients, queue starvation and 100 quota requests. Measure real bytes/indexes, DB latency/p95, storage/egress/fanout forecast, actual VPS resource margin, backup time, policy limits. Increase admission after measured evidence not MAU marketing. Keep CI evidence paths and actual command/exit outcome.

## 19. Build order: executable A–Z roadmap

This is estimated sequence over weeks/months (planning ~5–7 months at part-time-to-consistent 4–6h/day, may shift materially for external approvals/test results). Do not claim "done" without tests. Each issue has owner/requirements, prerequisites, files, acceptance criteria, rollback/flags and docs. P0 read-only external verification and P1 safe local development may run in parallel sequentially as available, external approval gates cannot be skipped.

| ID | Slice | Requirements and exit |
|---|---|---|
| P0 | Feasibility | Document source/date/API permission, customer direct billing/UPI eligibility, INR, Meta template library/coexistence/Lead Ads, native store, AI later data policy, VPS actual resources and legitimate free tiers. Get explicit authorization for accounts/cost/test send. Unverified production paths disabled. |
| P1A | Repository bootstrap | private Git owner setup, clean/pinned tooling, shared packages, local config, .gitignore, documentation, CI/test harness, synthetic provider; reproducible from second computer. |
| P1B | Auth and tenants | local Supabase, M001, RLS/table tests, native+web auth/navigation, approval/demo, role grants and scoped seed, telemetry without PII. |
| P1C | Reliable foundations | M002/M004/M005 slices, adapter interfaces, raw signed fake hook, durable lease/idempotency, atomic quota and fake send, UI shows queued vs accepted. Native and web basic inbox/usage. Local restore drill. |
| P2 | Live connection and messaging | P0 approvals, official authorized test asset, OAuth callback/asset check/reconnect, actual signed hook, reliable text/media/template sync/create/status, billing status/quotes, scoped push. Test no duplicate/unknown, owner test approval, real Android/iOS basic device. No production customers until pass. |
| P3 | CRM and team | M003, assignment/pipeline/fields/notes/tasks, consent/suppressions, CSV; role separation, dual UI/full tests. Pilot invitation limited after core safeguards and backup. |
| P4 | Marketing & bot | M006, campaign quote and scheduling, safe bulk/pause/cancel, deterministic recipe builder and chatbot touch editor, sessions/publish/run logs, human override; no starvation or unconsented send. |
| P5 | Integrations, observability, provider costs | M007/M008, Lead Ads approved else documented pending founder scope decision, scoped API/hooks, reporting, usage/payment cards, account health/limits, privacy requests, no platform paid routes. |
| P6 | Complete release readiness | five private pilot workspaces, actual measured capacity and restoration, privacy/security review, docs/help/incident runbook, original brand, Android/iOS actual build/review and distribution, verified current policies, safe deploy/rollback owner consent. All standard modules in public release, no paywalls; no silent unapproved descope. |
| P7 | Later AI | M009, customer-owned approved provider, FAQ data and human suggestions, cost/safety quality gates then constrained automation. No platform-funded inference. |
| P8 | Enterprise/scaling | actual costs, larger dedicated capacity, support and contractual review; revenue or owner funding approval. Do not remove free standard features. |

P1 must start with testable small slice rather than scaffolding hundreds of empty files. Suggested first session: initialize docs and minimal native/web/workspace structure, select compatible pinned dependencies from current docs, add working local fake-provider/domain test and one health/navigation route, verify root test command. Next implement M001 + RLS and workspace vertical route. Reuse prototype for interaction ideas, not production HTML. End with exact progress and blocker if no environment/network. Do not fabricate installed dependencies. When real provider gate blockers remain, work on fake/local modules rather than invent credentials or endpoints.

## 20. GitHub and seamless AI context management

Private repository the durable source of truth; chat histories/local memories are not reliable project state. Root AGENTS.md instructions for Codex, CLAUDE.md small reference to same rules (do not maintain divergent duplicates). PROJECT.md product summary, this build brief canonical requirements; ROADMAP.md stable phased issue IDs; ADRs version decisions; PROGRESS.md per requirement/phase actual status; HANDOFF.md compact current branch/task/last commit/tests/affected files/blockers/exact next action; DECISIONS.md index; TESTING.md command matrix/evidence; KNOWN_ISSUES.md severity/repro/owner; CHANGELOG.md significant changes. Docs tracked alongside code. Do not copy secrets or production data to context. Keep docs concise at entry, load focused sections when needed, not all history automatically. Historical files explicitly non-authoritative.

Owner creates private GitHub repo or selects existing one and authenticates GitHub through approved UI/CLI. No personal access tokens in chat. Check git status, git branch --show-current, git remote -v (redact credential URLs), git log -5 before edit. If empty clone, add documentation pack contents to repo root, never replace existing code. Set default main protected when available, PR/review and CI checks. Avoid force push, reset --hard or destructive rebases/shared branch deletion without owner approval. Work branch feature/P1-identity etc, fix/...; small coherent commit with issue IDs and tests, PR summary/known limitations. Commit docs and code together so next agent sees progress. If GitHub features unavailable on free private account, enforce review discipline/manual checks; don't buy upgrade automatically. Use separate branches/worktrees for concurrent agents, isolated DB project/local ports and synthetic fixtures; coordinate which files/migrations before work, never simultaneously modify same checkout or migration sequence without review. Merge via PR after tests and conflicts resolved, rerun combined tests. Do not rely on same Codex account to sync uncommitted changes or local env. Every new machine clone approved source, checkout intended branch, inspect clean state, fetch and fast-forward only if safe. If dirty/ahead/diverged report and preserve edits; no automatic stash/reset. Provide setup .env.example keys only, owner manually configures local secrets through approved channel. Each local stack separate, lockfile versions, migration hashes and consistent seed. No production DB shared as development sandbox.

Start every session:
- read AGENTS/PROJECT/current phase/HANDOFF and relevant spec; inspect repository, latest commits/diffs/tests.
- if no repo or unresolved dirty changes, explain safely; don't guess state.
- plan scope/acceptance in PROGRESS or issue; implement independently if local reversible and authorized.
- run focused and core tests, record evidence/results, failed and not-run explicitly.
- update HANDOFF/PROGRESS/KNOWN_ISSUES/ADR if meaningful, propose next slice. Commit/push via approved repo workflow; a handoff is not durable on another computer until Git is actually synchronized. Confirm pushed branch/commit if authorized, else mark local only. Ask owner before deployment, secrets, accounts, paid spend or actual messages; don't wait to progress unrelated mock work.

Handoff template:
    Date / agent / machine-local or cloud (no sensitive path)
    Branch / base commit / last changed commit if known / dirty status
    Current requirement + phase: not started / in progress / tested / blocked
    Changes (files + rationale)
    Actual commands and outcomes, skipped/not verified
    Migration/API compatibility and rollback guidance
    Known issues and approvals needed (no secrets)
    Next concrete task and acceptance checks

## 21. Definition of done and final operating agreement

Feature "done" means working complete vertical path, actual server authorization, DB schema/migrations, tests and error/empty/loading states, usable native AND web, documented configuration, failure/retry semantics, observed test evidence and known limitations. Simulated endpoints labeled and never declared live. "Production-ready" means external approval, customer billing responsibility, store policies, privacy/security and data handling reviewed, actual restore and pilot load, monitored costs and operational support, owner's explicit deployment consent. "Public release" full initial confirmed modules and both native platforms; no silent descope or external workaround. No claim of full parity with mature competitors or guaranteed uptime.
If any decision changes: create ADR context, alternatives, rationale, effect on schema/API/UX/mobile compatibility/security/resource cost, rollback/test, owner involvement if material; update highest-precedence canonical requirements once, don't leave contradictions. Use migration compatible expand->deploy->contract after older clients retire. User is not expected to answer repetitive questions or rewrite code. Keep project reversible and modular.
Founder approves material spending, live infrastructure, enrollment/terms, branding/public identity, customer activation/real sends, security/privacy/legal risk, enterprise terms and scope change. Routine local implementation and test, docs, dependency choices and small refactor are delegated, but respect existing repo controls. Do not paste secret values, real identifiers, real customer data or billing screenshots into Git/chat. No unverified claims. If you cannot safely complete all work during session, finish a verified checkpoint and preserve exact next steps.

**Begin now**: inspect repository and run a read-only preflight, then create a clear P1A task/checklist and implement the first safe local foundation slice. Report exactly what has been done, what passed and what remains. Continue P0 evidence collection without signing up or spending, and keep live functionality disabled until approved. Continue the roadmap through verified deliverables rather than generating an untested giant codebase.
