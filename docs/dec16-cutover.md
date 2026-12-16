# KPV — 16 December 2026 stock cutover

Production is **not** changed by a Git commit. This is a one-time database-owner operation, not a browser endpoint. Use a dedicated direct Postgres session, never a transaction pool or separate SQL Editor tabs. Test on a disposable copy first. Do not run the older zero-opening reset. Do not commit the workbooks, generated SQL, dumps or logs.

1. From the repository root run `py scripts/dec16.py --sql` with openpyxl, then `npm test -- dec16`. Confirm the workbook fingerprint matches the pinned source. Review 216 rows, 215 unique items, 51 zero balances, seven unsized rows, 5,077 pieces and 54,145.125 grams. The 16 December baseline uses Laos time regardless of the execution date.
2. Before production changes, make a recoverable project backup and confirm a restore on a separate database. Pause inventory writes and have staff finish or export any browser drafts. Reject unexpected activity, including December 16 or later entries. Stop if the branch, seven desk IDs, rules, required units or data scope differ. Apply migration 33 only after review; it permits company mode but does not activate it.
3. In `psql` from the repository root, using a protected connection to the verified project as database owner, enable `\set ON_ERROR_STOP on` and `\encoding UTF8`. Run `\i .wrangler/dec16-preview.sql`. Inspect all results, especially `REVIEW`, `NO_RULE` and `DEFAULT_1`. Exact unique matches copy the branch minimum and lead (including zero); a matched blank stays blank. Unmatched items receive one. No type aliases or fuzzy matching are assumed. If a duplicate needs a decision, **ask the stock owner first**. Use the following interactive commands for each approved duplicate, entering an old ID or the word DEFAULT for minimum one:

```sql
\prompt 'Workbook SKU: ' new_sku
\prompt 'Approved old SKU or DEFAULT: ' choice
insert into kpv_resolution(sku,chosen_id,use_default)
 select sku,nullif(:'choice','DEFAULT'),:'choice'='DEFAULT' from kpv_review
 where sku=:'new_sku' and candidates>1 and (:'choice'='DEFAULT' or :'choice'=any(old_ids));
select * from kpv_plan order by decision,sku;
```

4. After reviewing the plan, archive and export. Use a **new, private, encrypted location** for the CSV, outside Git. Replace the path in both `\copy` lines with the same unused absolute path. No staff credentials are in this inventory archive. If verification fails, stop; never set the export marker manually.

```sql
\i supabase/reset/dec16-archive.sql
\i supabase/reset/dec16-export.sql
\copy kpv_export to 'C:/Private/KPV/kpv-dec16-backup.csv' with (format csv, header true)
\copy kpv_reloaded from 'C:/Private/KPV/kpv-dec16-backup.csv' with (format csv, header true)
\i supabase/reset/dec16-verify.sql
```

5. Record the archive schema and verify the external backup separately. **Stop for explicit authorization** of `RESET BASELINE 2026-12-16`. Only then enter the phrase at the prompt. Do not run this inside another transaction.

```sql
\prompt 'Approved reset phrase: ' approval
select set_config('kpv.confirm', :'approval',false);
\i supabase/reset/dec16-apply.sql
select desk_id,count(*),sum(opening_qty),sum(closing_qty),sum(opening_qty*std_gram_weight) from daily_stock_ledger join master_sku using(sku_id) group by desk_id order by desk_id;
```

6. Keep the session open, deploy the matching Worker under maintenance, invalidate old clients/caches and verify the seven opening cases, staff assignments, minimums and print previews before admitting writes. If verification fails **before new activity**, revert the Worker and run the following in the original session with the separately approved `RESTORE ` followed by the archive schema. Do not force rollback after writes or if the session is lost: restore to a separate project and reconcile with the inventory owner. The rollback retains the additive migration and audit trail.

```sql
\prompt 'Approved restore phrase: ' restore_phrase
select set_config('kpv.restore', :'restore_phrase',false);
\i supabase/reset/dec16-restore.sql
```