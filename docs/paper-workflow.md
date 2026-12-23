# Paper slip workflow

## Daily use

1. In **Paper slips**, enter one slip per spreadsheet row: field, optional name,
   amount, and date. Add as many rows as needed and review the running total before
   clicking **Save all slips**. The whole batch saves together.
2. Use **People & departments** when you want a separate person directory or an additional
   field. The built-in fields are Guards, Admin, Operation, Extra, Agency, Driver,
   and Cash. Cash slips are collected immediately; names are optional in every field.
3. When payroll actually deducts a slip, use **Weekly settlement** to enter the amount,
   date, and payroll reference. A cash payment toward a credit slip uses the Cash
   payment option. Multiple partial collections may be recorded, up to the slip total.
4. In **Reports**, choose Week, Last week, or any From/To dates to report
   only part of a week.

## Calculations

All amounts are stored in centavos, never floating point.

- **Slip sales:** sum of slips dated inside the selected period.
- **Collected:** Cash slips in the period plus payroll deductions and cash payments
  recorded in the period.
- **Outstanding as of end date:** all credit slips dated on/before the end date minus
  their collections dated on/before that date.
- **Field totals:** each slip keeps its field, so multiple guards accumulate under
  Guards. A typed name is saved with the slip when provided.

The dashboard defaults to Monday through today in Asia/Manila and shows net period
purchases, collections, and the full outstanding balance as of the end date.
Dashboard and Financial reports support Day, Week, Last week, Month, Year and Custom.
Weekly settlement shows current balances, not historical snapshots.

Registered employee purchases use the persistent employee ID. Names are display
metadata; identical names, renames, and department changes do not reassign history.
Free-text credit slips stay explicitly unassigned. Item descriptions are optional
and retain their original whitespace (maximum 500 characters; NUL is rejected).
Historical purchase departments remain attached to their original slips.

Weekly settlement filters recompute visible slip counts and remaining amounts.
Earlier, current-week and future-dated purchases have separate subtotals. Employee
overall balances are explicitly separate from filtered subtotals. Fully paid and
partially paid active slips can be selected; reversals remain in correction history.

For uncertain submissions and migration limitations, see [Phase 2 engineering notes](phase2-integrity.md).

Sales and collections are intentionally separate. Entering a credit slip increases
sales and outstanding debt; it does not mean the money has been collected. Cash slips
increase both sales and collected immediately.

## Existing records

This workflow adds `paper_fields`, `paper_people`, `paper_slips`, and
`paper_collections` tables to the same local SQLite database. It leaves the earlier
menu POS tables and records untouched. The paper dashboard reports only the paper
tables; any historical migration must be reviewed to avoid duplicate sales.

For the current Resolve save status flow, batch keyboard entry, employee history and retained compatibility restrictions, see [Phase 3 operations](phase3-operations.md).
