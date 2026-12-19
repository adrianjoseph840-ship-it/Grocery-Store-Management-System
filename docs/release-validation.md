# Release verification

Verified locally on 2026-12-19 using Node.js 24.18.0, PostgreSQL 18, and Microsoft Edge.

- Clean `npm ci`: passed; dependency audit reported zero vulnerabilities.
- `npm run verify:release`: passed.
- Syntax: all 31 JavaScript files passed.
- Automated tests: 15 passed; none skipped with TEST_DATABASE_URL configured.
- Browser tests: desktop and phone-sized layouts both passed.
- Database recovery: SQLite-to-PostgreSQL migration, repeat migration, credential
  preservation, linked history, pg_dump and pg_restore were checked in isolated schemas.
- Browser workflows: login, required password change, people, slips, collections,
  report download, buyer statement, guard lookup, admin corrections, service worker,
  manifest/icons, and retry after a committed request loses its response.
- Production guards: missing database configuration and unverified TLS are rejected;
  browser-facing database access is denied through row-level security without policies.

Deployment configuration is in render.yaml; setup steps and required secrets are in
deployment.md. No external service was deployed during verification. Phone-sized browser
emulation was used; installing on a physical phone requires the deployed HTTPS address.
