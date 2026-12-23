> Historical Phase 2 notes: [Phase 3 operations](phase3-operations.md) supersede the unresolved-save limitation with durable server cancellation. No Phase 3 runtime testing has been performed.

# Phase 2 financial integrity notes

Status: local implementation candidate. Runtime, browser, migration and regression
testing have not been run for Phase 2. Syntax inspection does not establish
financial correctness. Imported V2 audit test claims are not current evidence.

## Identity and history

Registered purchases and balances join only `paper_slips.person_id` to the stable
employee ID, scoped to the recording staff owner. Names are display snapshots.
Two identical names do not merge credit. Renaming or moving an employee changes
directory metadata only; purchase department IDs and permanent buyer links stay
unchanged. Historical handwritten slips retain null person IDs and remain in
owner-scoped slips, settlement and reports. No automatic reconciliation exists.

If an old SQLite database lacks employee owner metadata, initialization adds the
nullable column but no longer guesses an administrator/first-user owner. Migration
refuses unresolved owners. Previously guessed owners are not automatically undone;
they require review. An explicit reconciliation workflow would need authorized
selection by record ID, before/after audit entries and a separate approved design.

## Idempotency contract

The three paper financial POST operations retain their routes and bodies. Keys are
8–180 characters, namespaced by actor and operation. Collections preserve the
existing PostgreSQL receipt namespace. New SQLite receipts store JSON payload and
result in `financial_requests`, atomically with the ledger writes and audit. A
structurally identical JSON payload (object property order ignored; array order and
string content significant) returns the first established result. A different
payload returns 409. SQLite now enforces the PostgreSQL positive signed-32-bit
centavo limit, collection reference bounds, exact descriptions and actor-scoped
collection keys. No balance, authentication or TLS protection is relaxed.

Keys from records created before receipt tracking have no authoritative original
payload. They fail closed with 409 instead of assuming equivalence or reposting.
Receipts survive corrections: a retry returns the original acknowledged result;
it does not undo a later reversal. Staff should inspect current ledger state.

Legacy SQLite employee-code UNIQUE constraints are global, while PostgreSQL uses
owner-scoped uniqueness. This pre-existing stricter SQLite limitation remains;
removing its inline constraint needs a separately reviewed migration. No people
or financial table is rebuilt in this phase. Response metadata on successful
SQLite and PostgreSQL financial POSTs remains backend-specific; `id` is common.

## Lost response and reload recovery

Before a batch or collection is sent, the browser durably stores only
`{operation,key}` under a localStorage namespace containing the authenticated
account ID. No credential, name, amount, purchase description, date or payload is
stored there. A browser Web Lock serializes submissions across same-origin tabs.
Posting fails without sending if recovery storage cannot be written or Web Locks
are unavailable (use HTTPS/localhost with a supported modern browser).

While the page survives, the immutable original payload remains in memory, and
retry uses the same key. A valid first-attempt 400/404/422 rejection is considered
confirmed failure and allows correction. Network errors, malformed responses,
409, authentication errors and server errors remain uncertain. A subsequent
failure cannot disprove an earlier uncertain commit.

After reload, Dashboard, Paper slips and Weekly settlement check pending metadata
before opening financial forms. The authorized, no-store endpoint is:

`GET /api/paper/submission-status?operation=SLIP|BATCH|COLLECTION&key=...`

ADMIN/CASHIER only; actor comes exclusively from the current session. It returns
`{status:"CONFIRMED",result:...}` for a committed matching receipt, otherwise
`{status:"UNRESOLVED"}`. Invalid operation/key returns 400; normal 401/403 protections
apply. No request payload or another account's receipt is returned. PostgreSQL
uses the same transaction advisory lock as the writer; a missing receipt is
never interpreted as definitive failure.

Confirmed results clear the marker and require explicit Continue; the UI warns
against re-entering the transaction. Unresolved markers block replacement posts.
Read-only ledgers/reports and administrator correction history remain accessible
after reload. No automatic retry with a new identity or automatic marker expiry
exists. Logout does not clear recovery metadata.

Limitations: an uncommitted/failed original request whose payload was lost cannot
be resent after reload using these identifiers alone. The UI explicitly requests
authorized reconciliation and provides no unsafe clear button. An audited
resolution endpoint is not implemented. Browser-storage deletion, device changes,
private browsing eviction and origin changes lose this pointer; server receipts
remain. Legacy API clients still must retain their own keys. The browser journal
covers batch and collection screens, not older legacy POS screens.

## Dates and settlement

Business dates use Asia/Manila. Monday begins the reporting week; Last week is
Monday–Sunday. Current Week is Monday through today. Dashboard and report presets
support Day/Week/Last week/Month/Year/Custom with inclusive boundaries. Settlement
reuses the presets with an optional purchase-date filter, disabled by default so
older debt remains visible. Editing inputs requires Apply dates. No mandatory
payment cutoff or duplicate carry-forward charges exist.

Settlement derives remaining amounts from server-owned slip amounts and net
collections. All filters recalculate visible counts, payment statuses, weekly
subtotals and employee filtered subtotals together. Overall employee balances
ignore those filters and are labeled separately. Future-dated outstanding is
separate and included in the displayed current total. Fully paid/partially paid
active records are selectable; reversed history remains in Corrections.
These are current balances, including posted future-dated entries. Historical
as-of balances use the existing server report calculation, not period sales minus
period collections. No changes were made to financial reporting arithmetic.

## Schema, migration and rollback

SQLite adds `financial_requests(request_key TEXT PRIMARY KEY, payload TEXT NOT
NULL, result TEXT NOT NULL)` only. Optional `item_description TEXT` from Phase 1
remains additive. PostgreSQL reuses its existing JSONB receipt table and adds
`person_name TEXT IF NOT EXISTS` for older compatible layouts. No constraint is
dropped; no historical financial rows are deleted or rewritten.

Migration copies descriptions without normalization, preserves ledger request
keys, and maps receipt actor namespaces and department IDs with the existing ID
maps. Receipt collisions with different payload/results abort. It also checks
that conflicting employee/slip/collection IDs describe the same source history,
instead of silently accepting ON CONFLICT skips. Run only during a separately
approved, quiesced migration window after recovery reconciliation and backup.
No migration or database connection was executed in this phase.

Rollback should retain the additive columns and receipt table. Do not drop
receipts or downgrade a writer while submissions are pending: older SQLite code
does not enforce the new receipt contract and uses different collection key
scoping. Preserve backups and reconcile pending operations before switching
versions. PostgreSQL schema initialization commits additive DDL separately from
the import transaction, as before; an aborted import can leave these empty schema
additions but should not commit copied financial records.

## Deferred verification

New regression specifications cover same-named identities, rename/department
history, exact descriptions, changed-payload conflicts, receipts, rollback,
partial/full payments and carry-forward. Existing description expectations were
updated to require original whitespace, following the approved contract. They
have not been executed. PostgreSQL concurrency, migration collisions/restore,
lost responses, cross-tab locks, storage errors and desktop/mobile behavior still
require later runtime verification. No production-ready claim is made.
