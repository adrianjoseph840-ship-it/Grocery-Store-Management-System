# Phase 3 architect handoff

## A. Executive summary

Implemented a local release candidate on feature/canteen-v2, continuing the accepted
Phase 2 working tree. Cancellation now durably fences an unresolved identity under
the writer lock, or returns the existing committed result. The UI provides recovery,
clear employee identities/history, practical batch/settlement controls, mobile
navigation and personal statements. This is not a verified release for store use.

Source integration: 28 Phase 3 files (23 existing, 5 new). Before copying, every
existing destination matched its captured Phase 2 SHA-256 and every new destination
was absent. No unrelated edits were overwritten. No commit/push/merge/deployment,
production connection, database initialization/import or financial-record mutation
was performed. No runtime, migration, browser or regression tests were run.

Actual checks: syntax-only checker passed for all 38 JavaScript files; the 22 changed
JavaScript/HTML/CSS files passed Prettier checks; Git diff --check passed. Syntax was
checked using local Node v24.18.0; the existing .node-version pin remains 24.24.0.
Pinned-runtime compatibility, rendering, contrast, timings and financial behavior
remain unverified. No implementation task is blocked; release gates below remain.

## B. Requirement traceability

All statuses mean implemented/source-reviewed, not runtime-verified.

| Task | Status / implementation | Files | Remaining limitations |
| --- | --- | --- | --- |
| P3-01 | Implemented: durable cancelled identity, receipt-first resolution, writer/canceller lock serialization, original result, audit, delayed replay rejection and reload UI. | src/paper-contract.js, src/paper.js, src/server.js, src/server-postgres.js, src/postgres-schema.js, scripts/migrate-to-postgres.js, web/submission-recovery.js, web/app.js, web/slip-sheet.js, web/paper-ui.js; recovery/PG/migration/browser specs | Network outage remains unresolved until server responds. Known receipt-free legacy ledger conflicts require manual reconciliation, not an unsafe reset. Race/restore behavior untested. |
| P3-02 | Preserved: global SQLite employee-code constraint deferred; production guard restrictions unchanged; no automatic historical attribution; Manila Monday reporting and any-day payments retained. | operations/developer/workflow docs; existing backend identity/date policies | Global SQLite codes remain stricter. Existing unresolved ownership/legacy ambiguities need explicit review if encountered. |
| P3-03 | Implemented: white/neutral surfaces, deep green, quiet login, numeric figures, focus/skip link, bounded tables and mobile menu; no dependencies. | web/index.html, web/style.css, web/theme.css, web/paper.css, web/app.js | Contrast, 200% zoom, actual mobile overflow and accessibility need browser review. |
| P3-04 | Retained/refined: authoritative period purchases/collections/payroll, complete end-date balance, department breakdown and quick actions; current week and all presets. | web/paper-ui.js, web/style.css, web/paper.css | Existing backend financial formulas retained; selected-period semantics need independent reconciliation later. No invented metrics. |
| P3-05 | Implemented: directory search/filter/count, registration, code/permanent ID, balance, direct ledger, inline edit and existing authorized permanent buyer link. | web/paper-ui.js, backend employee-history routes, style files | IDs can be long; wrapped display uses exact ID rather than ambiguous short ID. No historical reassignment mechanism. |
| P3-06 | Implemented: search-based large-roster entry, original date then amount, optional exact descriptions, Enter/Tab focus, live totals, batch review/confirmation, row errors, unsaved/pending/recovery states. | web/slip-sheet.js, web/paper.css, web/submission-recovery.js, e2e specs | >40 roster defaults to targeted entry; picker caps 100 matches; save cap remains 100 populated slips. Native Web Locks/storage required. Keyboard/browser behavior untested. |
| P3-07 | Implemented: consistent visible rows/counts/subtotals, overall balance distinction, current employee code/name search, paid/partial/open filters, full remaining shortcut, one-slip collection confirmation and recovery. | web/paper-ui.js, backend slip metadata, web/paper.css | Current balances, not historical snapshots; future purchases remain separately labeled. No bulk settlement. |
| P3-08 | Implemented: original purchases, collections/reversals and original department shown in scoped employee history; readable mobile buyer statement; guard status-only flow retained. | src/paper.js, src/server.js, src/server-postgres.js, web/paper-ui.js, web/app.js, CSS | History endpoint is unpaginated and reuses owner balance query; large-history behavior needs measurement. No new guard financial access. |
| P3-09 | Implemented: connection/page/ledger retries, loading/focus/busy states, action navigation guard, parallel personal reads, fewer initial ledger-list requests, static-only PWA cache v2-p3 and SQLite static revalidation. | web/app.js, web/api.js, web/paper-ui.js, web/service-worker.js, src/server.js, browser specs | No measured speed claim. Failed definitive writes are not auto-replayed; unresolved financial saves keep their identity. |

## C. File-by-file implementation report

Ranges refer to the final local source, including formatting. All paths are exact.

| Path | Relevant lines | Components; previous → updated behavior |
| --- | --- | --- |
| C:/Users/ASUS/Canteen/src/paper-contract.js | 37–42 | cancellationReason: new shared non-empty trimmed reason (<=500, no NUL); previously no cancellation contract. Existing identity/description contracts retained. |
| C:/Users/ASUS/Canteen/src/paper.js | 12–15; 312–448; 761–781 | createPaperService/listSlips/financialRequest/submissionStatus/cancelSubmission/employeeLedger. Add durable cancellation fence; check it before work in the same transaction; expose CANCELLED status and owner-scoped original history. Preserve original receipt/result, amounts, employee IDs and prior protections. Add current employee metadata to slip reads without changing historical fields. |
| C:/Users/ASUS/Canteen/src/postgres-schema.js | 19; 49–53 | initializeSchema adds financial_cancellations with FK to users and enables RLS. Previously no terminal cancelled state. Existing columns/receipts untouched. |
| C:/Users/ASUS/Canteen/src/server.js | 281–292; 1109–1111 | api adds ADMIN/CASHIER self-namespace cancellation and own-employee ledger routes. Static responses now revalidate via no-cache. Existing auth, forced password rotation, no-store API and roles remain. |
| C:/Users/ASUS/Canteen/src/server-postgres.js | 70–113; 202–220; 425–554 | financialRequest/listPeople/listSlips/api: same identity advisory lock for writer/resolver; receipts win, otherwise cancellation + audit commit together. New scoped history uses repeatable-read snapshot. Current employee metadata is additive; production guard restrictions and original collection row locks retained. |
| C:/Users/ASUS/Canteen/scripts/migrate-to-postgres.js | 295–427 | Receipt/cancellation import: validate source namespaces, lock mapped identities, reject contradictory target receipts/tombstones or legacy financial rows, preserve cancelled reason/date and map actor namespaces. Previously tombstones were not imported. Existing audit provenance retained. |
| C:/Users/ASUS/Canteen/web/submission-recovery.js | 77–103; 104–194 | send/recoveryGate: previously unresolved reload could only remain blocked. Now authorized check/explicit cancellation returns original result or durable cancellation; marker clears only on definitive response. Display status/reason form; handle lost cancellation responses, cancelled-key replay and detached views. Browser storage remains opaque identifiers only. |
| C:/Users/ASUS/Canteen/web/app.js | 43–243; 509–542; 641–664; 713–754 | boot/showApp/render/account/verify/audit: connection retry, mobile menu, aria-current/busy/focus, safe read retry, recovery event, parallel personal reads, readable buyer statement, status-only guard messaging and visible resolution audit details. Existing role menus/security remain. |
| C:/Users/ASUS/Canteen/web/api.js | 1–56 | request error copy no longer tells a potentially committed saver to refresh/re-enter. Existing fetch/JSON/status/idempotency behavior retained. |
| C:/Users/ASUS/Canteen/web/index.html | 1–112 | Login/workspace shell: remove illustrative fake overview graphic, add connection retry, skip link, mobile menu toggle and workspace focus target. Existing local assets, forms and role containers retained. |
| C:/Users/ASUS/Canteen/web/style.css | 503–703 | Foundation: neutral/white surfaces, deep-green primary/focus, numeric money, bounded tables, wrapped identities, buyer statements/recovery layout and compact mobile menu. Existing base forms/POS rules retained. Layout/contrast not browser-tested. |
| C:/Users/ASUS/Canteen/web/theme.css | 1–305 | Login and existing workspace shell: remove excessive gradient/decorative preview styles; compact responsive login and retain sidebar/tablet/mobile shell. No frontend rewrite/framework. |
| C:/Users/ASUS/Canteen/web/paper.css | 1–381 | Paper/settlement styling formatted and extended: bounded sticky entry table, roster toolbar, batch review, touch targets, wrap-safe settlement and narrow-screen KPI/menu rules. Existing departmental visuals and totals styling retained. |
| C:/Users/ASUS/Canteen/web/paper-ui.js | 26–147; 194–786; 845–896 | renderPaperPage/peoplePage/debtMonitorPage/editEmployee/employeeLedgerPage/collectionsPage: busy navigation guard, directory counts/identities/balances/direct ledger, inline employee edit, one-employee original transaction timeline, current-name/code search, full/partial collection confirmation and direct recovery. Shared date controls use one Manila date snapshot for settlement. Corrections display descriptions; existing report math/CSV retained. |
| C:/Users/ASUS/Canteen/web/slip-sheet.js | 25–402 | sheetPage: searchable identified employee picker, <=40 fixed-roster default, larger roster targeted entry, date-before-amount order, Enter/Tab focus, review/confirmation, inline row validation, direct recovery, pending controls and safe cancelled-state reset. Preserve stable payload/key/atomic batch and exact optional descriptions. Avoid constructing roster options for each fixed employee row. |
| C:/Users/ASUS/Canteen/web/service-worker.js | 1 | CACHE changes to canteen-shell-v2-p3. Static allowlist, network-first shell and API bypass retained. No financial response caching. |
| C:/Users/ASUS/Canteen/test/phase3-recovery.test.js | 1–223 | New deferred SQLite specifications: cancelled slip/batch/collection keys reject, idempotent cancellation audit, committed result wins, staff isolation, reason validation, original/reversed history, legacy ambiguity. Not executed. |
| C:/Users/ASUS/Canteen/test/postgres.test.js | 1–411 | Existing integration assertions retained; add deferred cancellation-versus-post races for all three operations, terminal replay checks, original-result recovery, scoped history and guard denials. Not executed. |
| C:/Users/ASUS/Canteen/test/migration.test.js | 1–219 | Existing migration/restore assertions retained; add source tombstone and mapped actor/key/reason/receipt-count expectations across repeat import and restore. Not executed. |
| C:/Users/ASUS/Canteen/test/browser-api.test.js | 20–27 | Connection-message assertion updated to require both unavailable connection and Resolve save status guidance; previous literal copy replaced, error behavior assertion retained. Not executed. |
| C:/Users/ASUS/Canteen/e2e/release.spec.js | 1–241 | Existing desktop/mobile workflow assertions retained; navigate through collapsible menu, accept explicit financial confirmations, select correct collection submit control, expect friendly Purchase label/new error text. Not executed. |
| C:/Users/ASUS/Canteen/e2e/recovery.spec.js | 1–149 | New deferred browser specifications: lost unposted batch, opaque storage, lost cancellation response/reload, delayed POST rejection and new-key success; committed lost response reload retrieves exact receipt without repost. Uses browser-context API cookies. Not executed. |
| C:/Users/ASUS/Canteen/docs/development.md | 1–76 | Link current operational notes and deferred verification; runtime map retained. |
| C:/Users/ASUS/Canteen/docs/paper-workflow.md | 1–58 | Align existing screen names with People & departments/Weekly settlement/Reports and link current recovery/batch/identity notes. |
| C:/Users/ASUS/Canteen/docs/phase2-integrity.md | 1–2 | Mark old unresolved-save limitation as historical and superseded by Phase 3; do not rewrite the original Phase 2 handoff. |
| C:/Users/ASUS/Canteen/docs/phase3-operations.md | 1–111 | New operating guide: identity/cancellation, keyboard entry, settlement, constraints, migration/audit provenance and old-writer rollback incompatibility. |
| C:/Users/ASUS/Canteen/docs/phase3-verification-plan.md | 1–131 | New exact commands and scenario matrix for later approved disposable SQLite/PostgreSQL/migration/browser verification. Not execution instructions for this phase. |
| C:/Users/ASUS/Canteen/docs/phase3-report.md | Entire document | New mandatory A–J architect handoff, current evidence, screen/API inventory and literal cumulative Git outputs. |

Other cumulative Git changes are inherited unchanged from Phases 1/2: src/database-config.js,
test/deployment.test.js, test/paper.test.js, test/date-ranges.test.js,
test/phase2-integrity.test.js, web/date-ranges.js, docs/v2-audit.md,
docs/v2-release-candidate.md and docs/phase2-report.md. This phase did not alter them.

## D. UI/UX screen inventory

A=ADMIN; C=CASHIER; B=BUYER; G=GUARD. APIs remain the permission boundary.
Global changes: collapsible two-column mobile menu, desktop sidebar, aria-current,
skip link/focus, white surfaces/deep-green actions, bounded tables and wrapping text.
Responsive outcomes have not been visually verified.

| Screen | Roles | Controls / data | Navigation / responsive behavior |
| --- | --- | --- | --- |
| Login | Unauthenticated | Existing credentials; checking/error state; Retry connection. No financial data. | Compact single-column mobile login; decorative fake chart removed. |
| Required password change | Temporary-password account | Existing current/new/confirm password form. | Menu hidden; only existing rotation/logout path. |
| Dashboard | A,C | Day/Week/Last week/Month/Year/Custom; period purchases/collections/payroll, full outstanding as of end date, department figures. | Week-to-date default; purchase/settlement quick actions; responsive KPI cards. |
| Paper slip sheet | A,C | Department, employee search/picker, small fixed roster, unassigned/cash rows, original date, total, optional description, add/remove, review/confirm and recovery. | Keyboard Enter field progression, normal Tab, focus on errors; bounded sticky-header entry region; 100-slip save cap. |
| People & departments | A,C; department mutations/buyer linking A only | Registration, search/code/department filter and count, current department, exact ID, outstanding, inline edit, guarded delete, permanent buyer link. | Direct ledger; wrapped IDs/actions; optional quick balance lookup retained. |
| Employee ledger list | A,C | Search name/code/current department, authoritative balances, View ledger and Edit. | Loads people+fields rather than all slips; one employee history on demand. |
| Individual employee ledger | A,C; owner scoped | Original purchase dates/departments/descriptions, collections/methods/references, dated reversals/reasons; server current balance. | Back to parent employees/list; labeled scrollable table; no name matching. |
| Weekly settlement | A,C | Earlier/current/future unpaid; filtered current total, paid/partial/open, employee/code/department/date filters, overall vs filtered employee balance. | Optional purchase-date filter defaults off; one-slip editor, full/partial cash/payroll, confirmation and recovery. |
| Reports | A,C | Existing authoritative date ranges, department purchases/collections/end-date outstanding; CSV. | Existing inclusive report contract; responsive bounded table. |
| Corrections | A | Existing original slips/collections, reason/date/confirmation and reversal status; description now shown. | Reversals retain originals; no edit/delete of financial history. |
| Accounts and sections / account edit | A | Existing creation, roles, account flags, password reset and sections. | Existing controls retained; global responsive/focus styling applies. |
| Audit log | A | Existing audit actions/subjects/time; resolution outcome/reason metadata now visible. | Wrapped references; dates formatted in Manila; empty state. |
| My profile | A,C,B,G | Existing own profile/password/photo controls. No new ledger access. | Existing role menu and global responsive styles. |
| Personal account / statement | B (own identity); existing authorized staff account view retained | Own server balance, dated purchases/payments/corrections, descriptions/references. | Parallel account/statement reads; vertically readable mobile entries. Buyer gets no write controls. |
| Buyer verification | G (A/C existing API access retained) | Existing username lookup; authorized clear/debt/restriction status only. | Small form, disabled pending check, retryable error; no statement amount/details added. |
| Resolve a pending save | A,C; original actor namespace only | Check status, original result details, explicit cancellation reason/confirmation, Continue after terminal state. | Reload or Resolve save status from uncertain form; no browser-only reset. Other read tabs remain usable. |

Legacy overview/POS/buyers/menu/sales/period-report functions remain in web/app.js
and corresponding backend policies are preserved, but current hosted role menus
do not link them. This phase did not expand their availability or replace their
financial logic. They receive global CSS/error-copy changes only.

## E. Financial recovery report

Identity = authenticated actor + operation route + original key; collection receipt
namespace retains the existing extra actor prefix. Key/payload equivalence rules
from Phase 2 remain unchanged. Browser metadata is only {operation,key}, namespaced
by account ID. No amount, name, description, financial payload, credential or
resolution reason is persisted there. Same-origin Web Locks serialize tab posting.

| State / event | Server action and browser result |
| --- | --- |
| Draft → submitting | Persist opaque identity before POST. Original payload stays in memory; posting locks controls. |
| Posting commits | Original rows, audit and receipt commit atomically. UI acknowledges original result and removes only matching marker. |
| First definitive validation rejection | Valid 400/404/422 response before any uncertainty allows correction; no receipt/financial commit. Later failures cannot disprove a prior uncertain commit. |
| Lost/malformed/error response | Keep original payload/key if page survives, and durable marker. Retry same key or open recovery; reload does not invent a replacement. |
| Status lookup | CONFIRMED returns original result; CANCELLED returns resolvedAt; missing receipt/fence is UNRESOLVED, never proof of failure. |
| Originating A/C explicitly resolves | POST reason/op/key; server revalidates session/role and derives actor. Under posting lock, receipt wins and original result returns with CONFIRMED audit. |
| No receipt, valid unresolved identity | Check legacy financial rows first. If none, insert durable cancellation and CANCELLED audit in the same transaction; return CANCELLED. |
| Delayed/repeated original POST | Existing receipt replays established result; otherwise cancellation fence rejects 409 before work. Repeated cancellation returns original resolvedAt without overwriting reason/history. |
| Lost cancellation response | Keep marker; status check/reload recovers the durable terminal result. No local timeout/reset. |
| Definitive CONFIRMED/CANCELLED | Show outcome, clear matching marker, enable Continue; replacement allowed only if cancelled or otherwise definitively rejected, never because of mere receipt absence. |

SQLite uses the same BEGIN IMMEDIATE transaction wrapper as financial writes.
PostgreSQL takes pg_advisory_xact_lock on the exact same receipt namespace as the
writer; collection row locks and overpayment timeline checks remain. Whichever
transaction obtains the lock first establishes the outcome. Cancellation audit
action is RESOLVE_FINANCIAL_SUBMISSION, subject is the scoped identity, details
contain operation/outcome/reason, with existing actor/timestamp fields. Cancellation
and audit failure roll back together. GET lookup is read-only and does not create
another resolution audit. No receipt or financial row is removed.

Known legacy matching ledger rows without a receipt return 409 and retain recovery;
their original payload cannot be invented. Original staff only can resolve its
namespace; no administrator override/delegation to another staff account was added.
Network outages and lost browser references remain limitations; server fences
survive browser-data loss. Old writers that ignore fences must never run after
cancellation is enabled. These are source-level safeguards, not tested race results.

## F. Database and API changes

Only new table in both initializers:

`financial_cancellations(request_key TEXT PRIMARY KEY, actor_id TEXT NOT NULL
REFERENCES users(id), reason TEXT NOT NULL, created_at TEXT NOT NULL)`.

Existence is the terminal cancelled state; no existing receipt status/column is
reinterpreted. PostgreSQL enables RLS; no public policies added. No existing table,
column, index or constraint dropped/changed. The key PK supports exact lookups;
created_at/resolvedAt is the existing UTC ISO timestamp convention. No DDL was run.

Migration copies mapped fences and original reason/date, validates source key
namespaces, serializes mapped receipt/fence import and aborts contradictory
receipt/fence/legacy history rather than replacing it. Old source DBs without the
table remain readable. Existing resolution audit subjects retain original source
namespace for provenance; audit actors map as before. Full migration/restore and
old-schema behavior remain untested. Preserve fences/receipts on rollback; rollback
must retain a fence-aware writer or stop writes, not blindly restore old code.

| API | Authorization/request | Response / validation / compatibility |
| --- | --- | --- |
| POST /api/paper/submission-cancel (new) | Authenticated non-temporary A/C. Body {operation:SLIP/BATCH/COLLECTION,key,reason}; actor comes only from session. Body key is original identity; extra Idempotency-Key header is not required for this resolver. | 200 {status:CONFIRMED,result:originalResult} or {status:CANCELLED,resolvedAt}. Key 8–180, trimmed reason 1–500/no NUL. 400 validation, normal 401/403, 409 legacy ambiguity; server/lock errors preserve uncertainty. Idempotent terminal cancellation. No deletion/reversal. |
| GET /api/paper/submission-status (extended) | Existing A/C self namespace; operation/key query. | Adds {status:CANCELLED,resolvedAt} to existing CONFIRMED/result and UNRESOLVED. No payload exposed; no-store retained. |
| POST /api/paper/slips, /slips/batch, /collections (extended) | Existing A/C roles, body/key/validation/owner scope unchanged. | Existing 201 cached results/409 mismatches retained; a cancelled identity now also rejects 409 before work. Same financial atomicity and bounds. |
| GET /api/paper/people/:id/ledger (new) | A/C only, person owned by current actor; no caller-supplied owner. | 200 {person,slips,collections}. person includes existing directory/current balance fields. Slips retain original ID/person/field/amount/date/reference/description and field_name; collections retain ID/slip/amount/method/date/reference. Both include nullable void_date/void_reason. Other-owner/missing person 404; normal 401/403. Snapshot reads; no new balance formula. |
| GET /api/paper/slips (additive metadata) | Existing A/C owner-scoped read. | Adds current_person_name, employee_code, current_field_id for display/search. Original person_id/name/field_id/date/amount and collected_minor stay unchanged. |

Employee-history reads serialize a SQLite snapshot using the existing transaction
wrapper and use a PostgreSQL repeatable-read read-only transaction. No new guard
permission: SQLite's pre-existing guard directory access and PostgreSQL's stricter
paper-route denial remain. Report, buyer, guard, authentication and financial
calculation contracts otherwise remain as in Phase 2. SQLite static files gain
Cache-Control:no-cache, matching PostgreSQL revalidation; APIs remain no-store.

## G. Performance and security

- Reuse original financial/report functions and balances; no pricing, inventory,
  framework, dependency, paid service or hosting change.
- Account+statement reads run in parallel. Employee list no longer downloads all
  slips; targeted history is fetched on demand. Fixed roster rows no longer build
  the full employee options list for each employee. Large-roster search reduces
  initial row rendering. No latency/memory/throughput measurements were taken.
- Static shell cache bumped to canteen-shell-v2-p3. Only allowlisted same-origin
  static GETs enter Cache Storage; /api and sensitive responses remain excluded.
- Existing TLS verification, cookie/session/role/owner checks, password rotation,
  security headers, escaping, parameterized SQL and API no-store retained. Browser
  recovery metadata remains minimal; exact server cancellation is the safety fence.
- Visible controls/focus, bounded overflow and stale-view guards are source changes,
  not proof of accessibility or responsiveness. Large directory/history reads are
  still unpaginated; SQLite history uses a write-reserving snapshot transaction.
  Contention/scale, intended mobile browsers and storage policy need verification.

## H. Remaining release blockers

1. Architect approval for final testing; all runtime/SQL/browser/concurrency,
   financial regression, authorization and restore gates remain unexecuted.
2. Validate on the pinned Node 24.24.0 plus PostgreSQL 16 and matching client tools;
   actual syntax checks used v24.18.0, within engines but not the exact pin.
3. Prove both cancellation/post orders and lost-response/reload paths on both DBs,
   including audit rollback, delayed writes, multi-tab/account isolation and import.
4. Verify actual mobile layout, keyboard/focus, contrast, 200% zoom, large rosters,
   live totals, independent financial expectations, CSV and service-worker upgrade.
5. Confirm intended browsers support HTTPS/localhost Web Locks and writable storage.
   No unsupported-browser fallback silently drops financial recovery guarantees.
6. Review any real unresolved legacy receipt/owner ambiguity before replacement
   transactions. Global SQLite employee-code uniqueness remains intentionally
   deferred, as approved; no automatic identity reconciliation exists.
7. Before eventual deployment/import, approved backup/restore and quiesced rollout
   must ensure every writer honors fences. Old-writer rollback is unsafe. No
   production action or store-use approval is implied by this implementation.

## I. Git status

Baseline HEAD remains eb7ee68912eb27ab25fc90b648f8639a0a73022d. Outputs are cumulative
Phases 1–3; git diff --stat omits untracked file contents. Nothing is staged or
committed by this work.

### git branch --show-current

```text
feature/canteen-v2
```

### git status --short

```text
 M docs/development.md
 M docs/paper-workflow.md
 M e2e/release.spec.js
 M scripts/migrate-to-postgres.js
 M src/database-config.js
 M src/paper.js
 M src/postgres-schema.js
 M src/server-postgres.js
 M src/server.js
 M test/browser-api.test.js
 M test/deployment.test.js
 M test/migration.test.js
 M test/paper.test.js
 M test/postgres.test.js
 M web/api.js
 M web/app.js
 M web/index.html
 M web/paper-ui.js
 M web/paper.css
 M web/service-worker.js
 M web/slip-sheet.js
 M web/style.css
 M web/theme.css
?? docs/phase2-integrity.md
?? docs/phase2-report.md
?? docs/phase3-operations.md
?? docs/phase3-report.md
?? docs/phase3-verification-plan.md
?? docs/v2-audit.md
?? docs/v2-release-candidate.md
?? e2e/recovery.spec.js
?? src/paper-contract.js
?? test/date-ranges.test.js
?? test/phase2-integrity.test.js
?? test/phase3-recovery.test.js
?? web/date-ranges.js
?? web/submission-recovery.js
```

### git diff --stat

```text
 docs/development.md            |   6 +
 docs/paper-workflow.md         |  27 +-
 e2e/release.spec.js            | 100 +++++-
 scripts/migrate-to-postgres.js | 270 ++++++++++++++-
 src/database-config.js         |   8 +-
 src/paper.js                   | 218 ++++++++++--
 src/postgres-schema.js         |   6 +-
 src/server-postgres.js         | 184 +++++++++-
 src/server.js                  |  40 ++-
 test/browser-api.test.js       |   2 +-
 test/deployment.test.js        |  11 +
 test/migration.test.js         |  36 ++
 test/paper.test.js             | 106 ++++++
 test/postgres.test.js          | 150 +++++++++
 web/api.js                     |   4 +-
 web/app.js                     | 115 ++++++-
 web/index.html                 |  52 +--
 web/paper-ui.js                | 738 +++++++++++++++++++++++++++++------------
 web/paper.css                  | 176 ++++++++++
 web/service-worker.js          |  25 +-
 web/slip-sheet.js              | 442 +++++++++++++++++++-----
 web/style.css                  | 202 +++++++++++
 web/theme.css                  | 442 ++++++++++++------------
 23 files changed, 2737 insertions(+), 623 deletions(-)
```

## J. Recommended final verification plan — NOT STARTED

Exact commands, disposable-target safeguards and expanded scenarios are in
docs/phase3-verification-plan.md. After architect approval, use a fresh PowerShell
terminal and an expendable local PostgreSQL database; never use production URLs.

```powershell
Set-Location 'C:\Users\ASUS\Canteen'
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
$testUrlSecret = Read-Host 'Disposable LOCAL PostgreSQL test URL only' -AsSecureString
$env:TEST_DATABASE_URL = [System.Net.NetworkCredential]::new('', $testUrlSecret).Password
$env:PG_BIN = 'C:\Program Files\PostgreSQL\16\bin'
node --test test/postgres.test.js test/migration.test.js
npx playwright install chromium
$env:BROWSER_CHANNEL = 'chromium'
Remove-Item Env:TEST_DATABASE_URL -ErrorAction SilentlyContinue
npm run test:browser
# Repeat browsers with the already-reviewed disposable local URL.
$env:TEST_DATABASE_URL = [System.Net.NetworkCredential]::new('', $testUrlSecret).Password
npm run test:browser
npm run verify:release
git diff --check
git status --short
```

Required scenarios: SQLite two-connection/process posting versus cancellation;
PostgreSQL all-operation races in both orders; committed-result replay and 409 for
delayed cancelled identities; lost post/cancel responses across reload; audit
atomicity; account/owner/guard/buyer restrictions; old/new/repeat migration and
conflict rollback; backup/restore retains fences; exact centavo/partial/full/
overpayment/correction/carry-forward math; Manila inclusive date boundaries and
CSV; desktop/mobile/keyboard/zoom/storage/offline/multi-tab/cache checks; large
roster usability and actual runtime measurements. Existing browser device presets
use Chromium and do not prove real Safari support. Add deterministic contention
harnesses where the prepared tests only specify manual concurrency scenarios.

Stop after recording actual results for architect review. Do not commit, push,
merge, deploy or connect to production as part of this plan without further approval.
Phase 3 is stopped for architect review; final testing has not begun.
