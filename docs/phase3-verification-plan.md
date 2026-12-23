# Proposed final verification — requires architect approval

These commands and scenarios are a plan, not executed results. Use only disposable
local databases and schemas. Never set DATABASE_URL or TEST_DATABASE_URL to the
production Supabase connection. Run from C:\Users\ASUS\Canteen on feature/canteen-v2.

## 1. Environment and SQLite

Start a new PowerShell terminal to avoid inheriting a production connection. Verify
environment names/targets locally without printing connection-string credentials.

```powershell
git branch --show-current
git status --short
node --version
npm ci
npm run check
npm run format:check
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
Remove-Item Env:TEST_DATABASE_URL -ErrorAction SilentlyContinue
$env:NODE_ENV = 'test'
node --test test/finance.test.js test/paper.test.js test/phase2-integrity.test.js test/phase3-recovery.test.js test/date-ranges.test.js test/api.test.js test/browser-api.test.js test/deployment.test.js
```

The documented runtime pin must be available; confirm .node-version and supported
engines rather than silently changing them. Any formatting failures in untouched
inherited files should be assessed separately, not repaired by mass formatting.

## 2. Local PostgreSQL 16, migration and backup/restore

Install matching PostgreSQL 16 server/client tools, create an expendable database
and use a local-only connection string. Enter the URL privately at the prompt;
do not paste a production URL. The SQL tests create/drop random disposable schemas.

```powershell
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
$testUrlSecret = Read-Host 'Disposable LOCAL PostgreSQL test URL only' -AsSecureString
$env:TEST_DATABASE_URL = [System.Net.NetworkCredential]::new('', $testUrlSecret).Password
$env:PG_BIN = 'C:\Program Files\PostgreSQL\16\bin'
node --test test/postgres.test.js test/migration.test.js
```

Never execute the normal migration CLI against a real database for testing. The
migration test supplies isolated source files and a disposable target schema.
Verify pg_dump/pg_restore binaries and prove the chosen target is expendable before
running tests. Existing tests can drop their own generated schemas during restore.

Required scenarios:

- Empty and pre-upgrade schemas: additive receipt/description/cancellation tables,
  nullable metadata, RLS and indexes; no financial amount/date/identity changes.
- Repeat import: descriptions, linked buyer IDs, original slip departments,
  financial receipts and mapped cancellation identities remain stable.
- Import aborts on unknown ownership, conflicting financial IDs, cash/credit kind
  mismatch, inconsistent reversals, incompatible receipts or cancelled/committed
  identity collisions. Verify copied financial rows roll back; additive initializer
  DDL may remain because it commits separately.
- Export/restore retains cancellation fences and audit provenance. Confirm a delayed
  request still receives 409 after restore, including when staff IDs were mapped.
- Two independent SQLite connections/processes contend on the same cancellation
  versus posting identity: one definitive terminal result, no partial batches.
- PostgreSQL overlapping POST/cancellation for SLIP, BATCH and COLLECTION. Exercise
  both explicit orders and repeated simultaneous attempts; exactly one terminal
  state, unchanged result on retry, no delayed writes after cancellation. Include
  failed/cancelled audits and lock timeout/rollback behavior.

## 3. Browser checks

The existing Playwright server creates disposable local data (or a random test
PostgreSQL schema if TEST_DATABASE_URL is set). Do not run a production-configured
app in parallel on its port. Windows config uses Edge by default; Chromium is an
explicit alternative when installed.

```powershell
npx playwright install chromium
$env:BROWSER_CHANNEL = 'chromium'
Remove-Item Env:TEST_DATABASE_URL -ErrorAction SilentlyContinue
npm run test:browser
```

Then repeat the browser command with the approved disposable local
TEST_DATABASE_URL set to exercise the PostgreSQL backend. Existing desktop and
iPhone 13 viewport projects both use Chromium; they do not establish real Safari
support. Test actual intended staff browsers, Web Locks and storage policy too.

- Unposted batch network abort → reload → explicit cancellation → lost cancellation
  response → reload → CANCELLED → delayed original POST rejected → fresh key works.
- Posted batch/collection with lost response → reload returns original receipt;
  no re-entry, mutation or duplicate financial row. Collection screen must support
  same-key retry and Resolve save status. Repeat cancellation after terminal states.
- Same-user concurrent tabs, independent accounts, logout/login, session expiry,
  storage denial/quota and missing Web Locks: preserve isolation and fail safely.
  Inspect only opaque metadata in localStorage, never names/amounts/payloads.
- Source cancellation against known receipt-free legacy records must fail 409 and
  retain the marker rather than claiming they never committed.
- Same-named employees, renamed/moved employee, retained buyer link, original
  department, unassigned historical slips and read-only chronological reversals.
- Large roster (>40), picker cap (>100), extra slips per employee, date→amount→item
  Enter flow, normal Tab, remove/add rows, row validation focus, exact descriptions,
  review totals, confirmation dialogs and unsaved-change guards.
- Settlement status/employee/department/date combinations: rows/counts/totals agree,
  overall balances remain distinct, partial/full cash/payroll payment against the
  original slip only, future dates separated, all-time debt not recreated.
- Manila midnight, Monday/Sunday, year/month/leap-day boundaries, inclusive custom
  ranges; independent expected period flows versus complete end-date balances,
  including dated reversals and earlier debt. Reconcile CSV with visible report.
- Mobile menu expansion/collapse, skip link, keyboard focus, screen reader labels,
  white/green contrast, 320/375/768/1280 widths and 200% zoom. Document scroll must
  fit viewport; wide entry/history tables scroll only inside their labeled region.
- Buyer self-only statement and guard status-only lookup: no other buyer's data,
  no employee-history/cancellation access. ADMIN/CASHIER resolve own namespace only;
  account resets/session revocation, forced password change and owner isolation hold.
- Offline/login failure read retries; no accidental financial re-entry suggestion.
  Service-worker upgrade to canteen-shell-v2-p3; only allowlisted static assets in
  Cache Storage; no /api response, statement, profile, receipt or payload cached.

## 4. Full release gate, only after the above pass

```powershell
# Use the already-reviewed disposable LOCAL test database URL, never production.
$testUrlSecret = Read-Host 'Disposable LOCAL PostgreSQL test URL only' -AsSecureString
$env:TEST_DATABASE_URL = [System.Net.NetworkCredential]::new('', $testUrlSecret).Password
npm run verify:release
git diff --check
git status --short
```

Record actual command output, versions, passed/failed/skipped checks and residual
risks. Inspect SQL concurrency outcomes and rendered screenshots; syntax success
is insufficient. Separate performance measurements from assumptions. Do not push,
commit, merge, deploy or connect to production without subsequent explicit approval.
