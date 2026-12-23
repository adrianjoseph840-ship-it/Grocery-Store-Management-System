# Phase 3 operational candidate

This is an untested local implementation candidate. No Phase 3 runtime, database,
migration, concurrency, regression or browser tests have been run. Earlier Phase 2
reports are historical handoffs; this document supersedes their unresolved-save
workflow. Do not use with real store records before approved final verification.

## Resolve a pending financial save

1. While a batch or collection is uncertain, retry the same submission or choose
   **Resolve save status**. Do not enter the purchase/payment a second time.
2. Reload also opens recovery for the originating signed-in staff account. The
   browser keeps only an operation and opaque key in an account-scoped namespace.
3. **Save confirmed** displays the original result under Submission reference.
   Continue without entering the transaction again.
4. **Save not confirmed** does not mean failure. Check again or supply a reason
   and select **Resolve and cancel if unposted**. Only ADMIN/CASHIER may resolve
   identities in their own authenticated account namespace.
5. The server locks against the writer. A committed receipt wins and is returned.
   Otherwise the identity is permanently cancelled with an audit entry. A delayed
   POST using that identity then fails 409. Only a definitive server response
   clears the marker; losing the cancellation response requires another status
   check or reload, not a local reset.
6. After **Submission cancelled**, Continue and create a new submission if needed.
   Cancellation does not reverse or delete a purchase or payment. Correct already
   posted mistakes through the existing authorized reversal workflow.

Legacy financial keys without a payload receipt are special: an existing matching
ledger row blocks cancellation with 409. Do not invent a receipt, delete the row,
clear a marker manually, or guess that the save failed. Reconcile that history
explicitly before any replacement. New financial operations use atomic receipts.

If the server is unavailable, no definitive resolution exists; the marker stays.
Writable localStorage and Web Locks on HTTPS/localhost remain required for the
financial UI. Origin changes, browser-data deletion and other devices can lose a
local reference; the durable server receipt/cancellation remains authoritative.
The journal covers the current batch and collection screens, not dormant legacy
POS screens. No credentials, amounts, employee details, payloads or cancellation
reasons are persisted by the browser journal.

## Employee identity and history

Employee directory rows show code or permanent record ID, current department and
authoritative current outstanding. Identical names remain separate. Ledger buttons
open one owner-scoped history containing original purchases, collections and dated
reversals; the current employee department is distinct from each purchase's stored
department. Editing a name/department preserves financial IDs and buyer links.

Unassigned handwritten records stay unassigned. Buyer linking remains permanent,
explicit and administrator-only. Guard access remains limited to existing checks;
no new guard ledger or cancellation permissions exist. SQLite's legacy employee
code uniqueness remains global; PostgreSQL scopes it by owner. That destructive
constraint change is deferred. Old unresolved ownership is never guessed.

## Daily encoding and collection

Choose department, employee/unassigned slip, original purchase date, exact total
and optional description. Small department rosters retain fixed rows. Above 40
employees the sheet starts with a blank row and a searchable employee picker;
picker results cap at 100 and request a narrower search. Extra slips for the same
employee are allowed. Enter moves date → amount → description → next row; Tab
uses normal control order. Native employee selects support keyboard selection.
Review the batch, then confirm count/total/department before atomic save (100
populated slips maximum). Descriptions preserve exact text and never set prices.

Settlement defaults to open slips and includes older debt without recreating it.
Filters update visible rows, status counts and all subtotals together. Overall
employee balance remains separate from the filtered subtotal. Purchase-date
filtering is opt-in so carry-forward is not silently hidden. The full remaining
amount is prefilled; Use full remaining amount restores it after editing. A smaller
amount records a partial payment. Confirm amount, method and date for one original
slip; no bulk settlement was introduced.

Dashboard/reports use Manila Day/Week/Last week/Month/Year/Custom ranges. Current
week is Monday through today, previous week Monday–Sunday. Payments may occur on
any day. Period flows and end-date outstanding use existing backend arithmetic.
Settlement shows current balances (future-dated purchases separately), not a
historical as-of snapshot. Reversed history is retained rather than hidden from
the employee ledger.

## Database and deployment compatibility

Both backends add only:

```sql
CREATE TABLE IF NOT EXISTS financial_cancellations (
  request_key TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);
```

PostgreSQL enables RLS on the new table consistently with existing server-owned
tables, with no public browser policies. Existing receipts/financial records and
constraints are unchanged. All financial writers must honor cancellation records
before this feature is used. Never switch to an older writer that ignores them.

Migration imports tombstones with mapped account namespaces, original reason/date
and existing audit entries. It rejects receipt-versus-cancellation conflicts,
incompatible tombstone history and matching committed legacy ledger rows. Original
resolution audit subject references remain in the source namespace for provenance;
their actor IDs are mapped as before. Perform imports only in a quiesced approved
window after backup. Existing source schemas without cancellations remain readable.

Rollback retains cancellation records and receipts. Reverting the UI alone does
not make an old writer safe; it must keep the cancellation fence or stop writes.
No deployment, schema initialization, import or rollback has been performed here.

See [final verification plan](phase3-verification-plan.md). Only syntax and source
checks are authorized in this phase; layout, accessibility and speed are unmeasured.
