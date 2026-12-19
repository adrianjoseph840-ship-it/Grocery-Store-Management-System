# Deploy Canteen Ledger

The project includes `render.yaml` for Render and supports a hosted PostgreSQL
connection, including the Supabase session pooler. Production refuses to start
without DATABASE_URL, so a missing setting cannot create a temporary SQLite database.

## Deploy

1. Push this project, including package-lock.json and render.yaml, to your Git repository.
2. Create your Supabase project and copy its PostgreSQL **Session pooler** connection
   string from **Connect**. Replace the password placeholder; percent-encode special
   characters in the password.
3. In Render, create a **Blueprint** from your repository. Render reads render.yaml.
4. Supply the two secret values requested by the Blueprint:

   | Setting | Value |
   | --- | --- |
   | DATABASE_URL | Your PostgreSQL session-pooler connection string |
   | CANTEEN_ADMIN_PASSWORD | A unique password of 12 to 1024 characters |

5. Apply the Blueprint. It installs locked runtime dependencies with `npm ci --omit=dev`,
   starts with `npm start`, and checks `/api/health`. Node is pinned in `.node-version`.
6. Open the service's HTTPS address. Log in as **admin** with your administrator password.
   Create real staff and buyer accounts in **Accounts**. Each new user must replace
   their temporary password before accessing the app.

For a manually configured web service use the same build/start commands and health
path, with NODE_ENV=production and HOST=0.0.0.0. Render supplies PORT.

If your database certificate needs a private root, set DATABASE_CA to the PEM
certificate provided by your database host. Literal `\n` line breaks are supported.
Certificate verification is mandatory in production. Do not set DATABASE_SSL=0 on a
hosted deployment. Keep database credentials in hosting settings, never in Git.

Render and Supabase account limits and backup features depend on your selected plan;
check the provider dashboards. Store records in PostgreSQL, not the service filesystem.

## Existing local records

Stop the local server and run `npm run backup`. Use the same Node version as production.
Set DATABASE_URL (and DATABASE_CA if required) in your local environment, then run:

```powershell
npm.cmd run db:migrate:postgres
```

The migration initializes its target schema, preserves existing hosted account
credentials, maps account IDs, and copies people, slips, collections, reversals and
audit history in a transaction. It can be repeated without duplicating the same IDs.
Conflicting account roles cause a rollback. Existing legacy menu-POS ledger records
cause a rollback instead of silently omitting that debt. Reconcile legacy POS records
before migration; the hosted release is the paper-slip workflow.

Remove DATABASE_URL from your local environment when returning to SQLite development.

## Daily workflow

Staff see their own people, slips, collections and reports. In **People & departments**,
an administrator can use **Link buyer** to permanently connect a person to a buyer
account. Verify the username carefully: the person's existing and future named slips
and collections become visible in that buyer's statement. Free-text names are never
matched automatically. People with financial history are retained.

Use **Collections** for partial cash payments or payroll deductions. Cash slips are
collected immediately and cannot be collected again. Duplicate submission protection
and database locks prevent retries or simultaneous collections from overpaying a slip.

Admins use **Corrections** to reverse their own incorrect slips or collections with a
reason and correction date, then post a replacement. Reverse collections before the
underlying slip. Originals remain stored; reports include the reversal on its correction
date and preserve earlier period totals. Staff cannot correct another staff member's
records from this screen.

**Weekly report** supports date ranges and CSV downloads. Exported amounts are integer
centavos. Guard accounts see buyer status, and buyers see only their own statement.

## Backups and recovery

SQLite: `npm run backup` creates a consistent snapshot under backups/. An optional
argument chooses a different directory: `npm run backup -- D:\Backups\Canteen`.
To restore, stop the application, preserve the current database, replace
`data/canteen.sqlite` with the backup, and restart. Remove old WAL/SHM sidecars only
after the server has stopped and before opening the replacement database.

PostgreSQL: configure PostgreSQL client environment variables PGHOST, PGPORT, PGUSER,
PGDATABASE, PGPASSWORD and PGSSLMODE=verify-full, plus PGSSLROOTCERT if your host
requires its certificate. Use client tools compatible with the server version:

```powershell
pg_dump --format=custom --file=canteen-backup.dump
pg_restore --no-owner --no-privileges --exit-on-error --dbname=canteen_restore canteen-backup.dump
```

The restore target must be a separate empty database. Compare records and report totals
before switching the application to that database. Keep protected copies outside the
application host. Configure a regular backup schedule using your hosting environment.

## Verification

Install development dependencies with `npm ci`. Set TEST_DATABASE_URL to a disposable
local PostgreSQL database, then run:

```powershell
npm.cmd run verify:release
```

This checks every JavaScript file, runs financial/API and migration/restore tests, and
runs desktop and phone-sized browser tests. PostgreSQL client tools must be on PATH
(or set PG_BIN). Windows browser tests use installed Microsoft Edge; other platforms
use Chromium (`npx playwright install --with-deps chromium`). GitHub Actions runs the
same types of checks on pushes and pull requests.

Tests create isolated schemas and remove them afterward. Never use a production
connection for TEST_DATABASE_URL. Without this variable, ordinary `npm test` skips
PostgreSQL tests; `verify:release` refuses to skip them.

Android Chrome: browser menu > Install app. iPhone Safari: Share > Add to Home Screen.
The PWA caches the application shell; financial reads and writes require connectivity.

Provider references: [Render Blueprints](https://render.com/docs/blueprint-spec),
[Render Node versions](https://render.com/docs/node-version),
[Supabase connections](https://supabase.com/docs/guides/database/connecting-to-postgres).
