# Release checklist

The release centers on paper slips, collections, staff-owned records, buyer statements,
guard status lookup and date-range reporting. The older menu POS is local-only.

Implemented: SQLite and PostgreSQL paper workflows, explicit permanent buyer links,
role checks, first-login password changes, atomic batches, duplicate-submission locks,
collection balance locks, admin reversal history, CSV reports, PWA shell, SQLite
snapshot backups and PostgreSQL backup/restore instructions.

Validation: `npm run verify:release` with TEST_DATABASE_URL runs syntax checks, 15 automated tests and two desktop/mobile browser scenarios. Coverage includes financial totals, concurrent collections, lost-response retries, role privacy, linked buyer statements, dated reversals, migration, and PostgreSQL backup/restore.

Before deployment:

1. Read deployment.md and configure database TLS and application secrets.
2. Back up existing records; reconcile legacy POS debt before migration.
3. Deploy to staging and test desktop and phone workflows, including installation.
4. Create separate staff accounts. Staff records remain private to their owner.
5. Link buyer identities carefully and verify statements against paper records.
6. Restore a backup into a separate database and compare totals.
7. Run a small pilot and reconcile daily before broad rollout.

Self-service password recovery, cross-staff financial corrections, offline financial
writes and automatic payroll integration are outside this release. Account recovery
uses an administrator. Financial writes require a network connection.
