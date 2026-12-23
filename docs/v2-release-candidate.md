# Verification provenance

The verification claims below were supplied with the upgrade archive. They have not
been reproduced in this workspace and do not validate the Phase 2 changes. Runtime,
browser, regression and migration testing remain deferred by instruction. See
[phase2-integrity.md](phase2-integrity.md).

# Canteen Ledger 2.0 release candidate

Baseline: archive of main commit eb7ee68912eb27ab25fc90b648f8639a0a73022d. All implementation was done in an isolated local git working copy, no remote changes. See v2-audit.md for original file-by-file decisions.

## Workflow
1. Register employees under People & departments; add department classifications as administrator.
2. Use Paper slips: select a department, encode the exact handwritten date and total (PHP), optionally enter item names/descriptions exactly as supplied. An additional row can select an existing employee or use a handwritten/unnamed record. No inventory or item pricing calculations.
3. Save the whole batch; confirmed database writes are atomic and use the existing idempotency API. If the response is uncertain, retry the same batch, do not re-enter it.
4. Use Weekly settlement: current unpaid amounts grouped by registered employee, with earlier/week-to-date totals and search/department filter. Collect individually against original slips (full or partial; cash or payroll). Do not copy carry-forward balances into new purchases.
5. Use Employee ledgers to see active dated slips and balances; linked buyers see their posted statement (including dates, descriptions, collections and reversals).
6. Dashboard/Reports provide Day, Week, Last week, Month, Year and Custom date filters. Week means Monday through today's Manila business date; historical last week is Monday–Sunday. A collection day was not specified, so no collection deadline is enforced. Reports show net dated flows and outstanding as of period end; weekly settlement displays current balances, not historical snapshots.

Existing staff owner scope, permanent buyer links, authorization, verified TLS and corrections are retained. Item description is a nullable text column (500 characters max) in both DBs, added automatically by the schema initialization; no destructive migration. Existing objects stay intact. No recurring new charges or new dependencies.

## Preview locally on Windows (do not use production connection string)
Extract this archive in a new directory. Open a PowerShell terminal there.
```powershell
node --version
npm ci
npm run check
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
$env:NODE_ENV = "development"
$env:CANTEEN_DATA_DIR = (Join-Path (Get-Location) "data-v2-preview")
$env:PORT = "3100"
$env:CANTEEN_ADMIN_PASSWORD = Read-Host "Choose a temporary local admin password (12+ chars)"
npm start
```
Open http://127.0.0.1:3100 and use username admin and the temporary local password. Stop with Ctrl+C. This is a fresh local test database. Do not import production records for preview. Keep the preview folder outside the existing repo so it cannot be accidentally committed.

## Release gates
- Install dependencies successfully with npm ci.
- Run npm run check and npm test; for full verification set TEST_DATABASE_URL to an isolated PostgreSQL test DB (not Supabase production) and run npm run verify:release with matching pg_dump/pg_restore and browser installed. Existing CI is unchanged and uses PostgreSQL 16 on Ubuntu 24.04.
- Run npx playwright install chromium and npm run test:browser or the project's full verification command. On Windows the existing playwright config defaults to Edge; set BROWSER_CHANNEL=chromium only if the environment supports it, otherwise use Edge as configured.
- Review desktop/mobile UI and financial workflow with dummy entries; test lost response retries, corrections, buyer/guard permissions and exact report totals.
- Make and verify a production backup; confirm current GitHub main is still the baseline or reconcile changes.
- Apply patch in a feature branch, review diff, open PR and wait for CI. Merge/deploy only after owner approval.

## Verification in isolated environment
16 dependency-free automated tests passed and syntax check passed. Independent HTTP smoke covered startup/assets, registration, optional descriptions, batch retry, date filter/weekly carry-forward, collections, overpayment, account isolation. PostgreSQL and Playwright checks cannot run here because dependency package downloads and browser executables are unavailable. Do not treat this candidate as production-ready until the full checks pass. Visual layout was not verified in a real browser here.
