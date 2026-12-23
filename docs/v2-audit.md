# Imported audit provenance

This document came from the V2 archive. Its verification results describe the
author's earlier environment, not this implementation session. Phase 2 testing
is deferred; use [phase2-integrity.md](phase2-integrity.md) for current changes.

# Canteen Ledger 2.0 — baseline implementation audit

Baseline: uploaded tracked-source archive, original Git commit `eb7ee68912eb27ab25fc90b648f8639a0a73022d`. An isolated Git working copy was initialized from the archive; it is not a clone of the remote repository. This audit reflects the input version before v2 changes, not proof that every v2 feature has shipped.

## File-by-file decisions

| File | Decision | Existing function / v2 action |
|---|---|---|
| `.env.example` | Retain | Documents production DB URL, admin bootstrap password and optional verified database CA; never place secrets in source. |
| `.github/workflows/verify.yml` | Retain | Ubuntu 24.04 CI, PostgreSQL 16 service and matching client tools, syntax, tests and browser suite. |
| `.gitignore` | Retain | Excludes local databases, backups, dependencies, secrets and test outputs. |
| `.node-version` | Retain | Node 24.24.0 runtime pin. |
| `README.md` | Extend | Existing start/deploy/account/paper workflows; document approved v2 capabilities once verified. |
| `docs/active-database.md` | Retain | Local account database instructions. |
| `docs/architecture.md` | Retain | Earlier hybrid POS conceptual architecture; distinguish from live paper implementation. Avoid mistaking this design document for implemented schema. |
| `docs/deployment.md` | Extend | Secure deployment, migration and backup/restore guidance; add v2 release/migration notes if needed, preserving Render/Supabase. |
| `docs/development.md` | Extend | Runtime map and development checks; explain new modules if introduced. |
| `docs/implementation-roadmap.md` | Retain | Historical release checklist. |
| `docs/paper-workflow.md` | Extend | Document optional description field, weekly period and as-of balances; update obsolete note that dashboard omits debt card. |
| `docs/release-validation.md` | Extend | Prior baseline report, dated 2026-12-19; record new verification separately, never inherit old results for v2. |
| `docs/schema.sql` | Retain | Illustrative legacy POS model, not live schema initializer. |
| `e2e/release.spec.js` | Extend | Desktop/mobile role workflow, lost-response retry, CSV, buyer/guard, corrections, PWA; add v2 assertions while preserving existing behavior. |
| `package-lock.json` | Retain | Dependency lock; no new libraries needed. |
| `package.json` | Retain | Existing scripts and dependencies (pg, Playwright, Prettier), Node compatibility. |
| `playwright.config.js` | Retain | Two browser projects, isolated web server. Use existing config as release gate. |
| `render.yaml` | Retain | Free service, npm ci production build, npm start, health check, secret prompts. |
| `scripts/backup.js` | Retain | Read-only SQLite connection, consistent VACUUM INTO backup. PostgreSQL requires documented pg_dump. |
| `scripts/browser-test-server.js` | Retain | Disposable local data/schema; imports pg at module load even without TEST_DATABASE_URL. Never use production database. |
| `scripts/check.js` | Retain | Syntax checks all JS under src/web/scripts/test/e2e. |
| `scripts/create-account.js` | Retain | Local SQLite provisioning, scrypt and initial password rotation. |
| `scripts/list-accounts.js` | Retain | Local SQLite read-only account listing, without hashes. |
| `scripts/migrate-to-postgres.js` | Extend | Transactional, repeat-safe copying with identity remapping; retain description metadata and handle older SQLite schema if a column is added. |
| `scripts/release-check.js` | Retain | Refuses release verification without TEST_DATABASE_URL; then syntax, API/finance/migration and browser checks. |
| `scripts/reset-password.js` | Retain | Local username/password reset with session revocation and audit; not an instruction for hosted recovery. |
| `scripts/seed-demo.js` | Retain | Optional local accounts/menu fixtures, does not replace users. |
| `src/database-config.js` | Retain | Sanitizes URL SSL options, uses verified TLS in production with optional custom CA, connection limits/timeouts. |
| `src/finance.js` | Retain | Integer centavo ledger, tender split, allocation and drawer/report math (legacy local POS). |
| `src/http-utils.js` | Retain | JSON size/type validation, security headers, login throttling and bounded text validation. |
| `src/paper.js` | Extend | SQLite people/fields, slips, atomic batches, idempotent write helpers, collections, buyer statements and as-of reports; preserve financial semantics and extend metadata only. |
| `src/postgres-schema.js` | Extend | Transactional schema bootstrap/advisory lock, RLS enabled, existing indexes; use additive nullable/default metadata migration, no destructive DDL. |
| `src/server-postgres.js` | Extend | Production auth, roles, financial transactions, owner scoping, paper API, reports, correction history, static allowlist; preserve auth/amounts and extend relevant metadata/read contracts. |
| `src/server.js` | Extend only if required | SQLite auth, equivalent paper routes, legacy POS, static allowlist; preserve local mode and only make changes necessary for parity or static assets. |
| `src/start.js` | Retain | Selects backend by DATABASE_URL; refuses production SQLite. |
| `test/api.test.js` | Extend | API/legacy financial posting and authorization checks on disposable SQLite; add regression assertions where needed. |
| `test/browser-api.test.js` | Retain | Empty/invalid JSON, no connection, static preview/login errors. |
| `test/deployment.test.js` | Retain | Production DB requirement, TLS URL override rejection, malformed/oversized JSON. |
| `test/finance.test.js` | Retain | Cash vs debt, tender limits, partial payment, prepaid and drawer/report reconciliation. |
| `test/migration.test.js` | Extend | SQLite to PostgreSQL identity/history, repeat migration, backup/restore; verify descriptions survive import and older data still migrates. |
| `test/paper.test.js` | Extend | SQLite linked statements, partial collections, corrections; add amount-only and optional item-description round trips and period carry-forward cases. |
| `test/postgres.test.js` | Extend | Hosted API disposable schema, concurrency, idempotency, role checks, balance and reports; assertion coverage for new metadata. |
| `web/api.js` | Retain | Browser HTTP boundary, generated idempotency key unless provided, JSON error handling. |
| `web/app-icon-192.png` | Retain | Installable PWA 192px icon. |
| `web/app-icon-512.png` | Retain | Installable PWA 512px icon. |
| `web/app-icon.svg` | Retain | Application/favicon artwork. |
| `web/app.js` | Refactor | Role-driven navigation, login, session, profile, forced password change, buyer/guard/accounts/audit; improve nav and layout while preserving routes and security. Legacy POS screens remain outside hosted paper workflow. |
| `web/index.html` | Refactor | Login and application shell; redesign accessibility, responsiveness and branding. |
| `web/manifest.webmanifest` | Retain | Standalone installation, scope, icons. |
| `web/paper-ui.js` | Refactor/extend | Dashboard, directory, debt monitor, collections, reports, corrections; week-first dashboard, period presets, collection filtering, employee workflows, safe rendering. |
| `web/paper.css` | Refactor | Paper sheet, metric cards, department charts, responsive directory; retain bounded table overflow. |
| `web/service-worker.js` | Extend | Network-first shell; API requests excluded. Bump cache version for v2, register new local assets if any, preserve offline restriction for financial writes. |
| `web/slip-sheet.js` | Extend | Existing batch encoding, prefilled employee rows, optional blank row, totals and stable lost-response retry key; add optional item descriptions and polish input ergonomics without inventing line totals. |
| `web/style.css` | Refactor | Core layout, forms, buttons, tables and responsive styling. |
| `web/theme.css` | Refactor | Login visual design and authenticated presentation. |

No replacement is needed. The existing active paper ledger remains the source of truth; legacy POS is retained without broadening hosted scope.

## Existing workflow and technical findings

- People are records managed within an owner's scope and assigned to existing `paper_fields` (credit departments plus a separate Cash field). These are distinct from system login roles and user sections. Buyer accounts can be permanently linked to a person by an authorized administrator.
- Existing batch sheet chooses one field, prefills worker rows, allows blank/unnamed entries, validates positive integer centavo amounts and persists the full batch in a transaction. Preserve same stable idempotency key on retry after a committed response is lost. PostgreSQL protects request payload reuse; collection writes lock the original slip before verifying remaining amount.
- Collections are recorded against an original credit slip (cash or payroll). Preserve per-slip full/partial settlement, confirmation, no overpayments, no duplicate balance rows.
- `/api/paper/report?from=YYYY-MM-DD&to=YYYY-MM-DD` already computes **period** sales/collected/cash/payroll and **as-of end date** outstanding (including earlier unpaid slips and dated reversals). Weekly and other presets can reuse this route; do not persist carry-over as new debt. Cash slips already contribute to both sales and immediately collected cash.
- `/api/paper/people`, `/api/paper/slips`, `/api/paper/report` scope data to authenticated staff owner even for ADMIN. Do not silently broaden access or label owner-scoped figures as entire-company totals. Buyer statements use linked identity and guard sees a limited status, not the full ledger.
- Baseline does not store explicit purchased-item text independent of paper reference. v2 should accept optional descriptions, retain exact slip amount unchanged, preserve old records and ensure escaping in browser output. No product catalog needed.
- Corrections are reversals rather than modifications; original record and correction date/reason remain in history. Reverse collections before reversing a paid slip.
- Server serves an explicit static-file allowlist in both backend variants; adding JS or CSS requires registering it there and in PWA shell when applicable. Avoid using third-party CDN fonts/assets (CSP, offline and budget). Existing API no-store headers and SW API bypass must remain.
- Department totals and settlements are not all-time sales when a period is selected. Label as-of balances and period flows differently. Use Asia/Manila business date and calendar-safe presets; over-year/month boundaries and leap dates are acceptance cases.
- The old dashboard selects today through five days ahead; default this week-to-date is more consistent with weekly collection. Existing exact date range is inclusive.
- Proposed defaults are Monday-start week, not confirmed by product owner. Retain existing Monday convention pending choice; payment collection day/cutoff remains a business requirement.
- The existing E2E selectors depend on exact navigation text, IDs and classes such as `#addPaperPerson`, `#sheetFixedField`, `.sheet-amount`, `#saveSheet`, `[data-collect]`, `#collectForm`, `#exportReport`, `#lookup`. Preserve or explicitly update tests when UI changes.

## Baseline verification (current isolated environment, before v2)

On a separate extraction of the baseline commit, Node v24.24.0:

- `npm run check` passed: 31 JavaScript files.
- `node --test test/api.test.js test/browser-api.test.js test/deployment.test.js test/finance.test.js test/paper.test.js` passed: 13/13 tests, 0 failed.
- Full dependency install not available: `npm ci --offline` reports ENOTCACHED for xtend; `pg` and Playwright dependencies are absent. No PostgreSQL client binaries/service configured, no Playwright browser cache. The system Chromium wrapper exists, but its executable target is missing. Actual browser rendering cannot be tested here.
- Full PostgreSQL/migration/restore, Playwright browser projects, GitHub Actions and hosted deployment are **not verified for this v2 sprint**. Prior version's documented results cannot substitute.
- Do not use the hosted production database to run tests.

## Release gates

| Gate | Required evidence |
|---|---|
| Static | Syntax checks for all JS and no accidental secrets/data/dependencies in delivered source. |
| Financial | Existing 13 dependency-free tests still pass. Amount-only slips remain compatible; optional text round-trips and doesn't change amount; atomic batch and stable retry; full/partial/overpayment protection; dated corrections and carryover reconcile; owner/role authorization remains unchanged. |
| PostgreSQL parity | Clean dependency install, additive migration on both empty and existing disposable schema, PostgreSQL 16 integration/concurrency and migration/backup/restore tests. |
| Reporting | Day/week/month/year/custom, inclusive range, date rollover, previous-week debt, report/CSV totals and correction date match authoritative backend. |
| Browser/PWA | Login/rotation, cashier/admin workflow, guard/buyer restrictions, item descriptions, date filters, error/empty/loading states, no body overflow at small widths, accessible controls, fresh service worker/static assets, API not cached. |
| Release | Backup verified, diff and CI reviewed, product-owner approval; no remote push/merge/deployment or production data changes before approval. |

If dependencies or backend integration cannot be exercised, label the result a **local candidate**, not a production-ready release. Remaining release gates should be executed in the user's development environment or GitHub Actions before merging.


## Candidate HTTP/API smoke verification

An independent smoke test started the v2 source with a fresh temporary SQLite database, isolated local admin credentials and a random loopback port. The test removed its temporary database afterward. Six groups passed:

1. Startup and HTTP fetches: login shell, CSS, linked JS modules including date-ranges.js, manifest/icons, service worker version 2 and API-cache exclusion.
2. Admin authentication and employee registration.
3. Two-slip batch containing one amount-only purchase and one optional description; exact stored description, unchanged slip totals and idempotent retry.
4. Day/week/month/year/custom report ranges and prior-week carry-forward: ₱100 prior slip + ₱25 current purchase = ₱125 outstanding.
5. Partial payment of ₱30 toward the prior slip; week sales ₱25, week collections ₱30 and closing outstanding ₱95; overpayment rejected.
6. New cashier account sees no admin-owned people, slips or balances and cannot read admin history; admin totals remain available, logged-out financial reads denied.

This was a real backend HTTP test, **not a browser rendering test**. It does not establish desktop/mobile layout, PWA installation, PostgreSQL parity or full release readiness. No remote service was contacted.
