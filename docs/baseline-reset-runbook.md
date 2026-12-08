# Baseline reset runbook

This is a one-time, destructive operational action. It is deliberately not an
API button and must not be run during a normal Worker deployment.

1. Clone the Supabase project or take a dashboard backup, then run migrations
   25–30 in a test project first.
2. Review `select * from reset_baseline_preflight();` to confirm that each
   case has the expected SKU list. Receive/cancel every in-transit transfer.
3. In production, use a quiet maintenance window and run:

   ```sql
   select reset_baseline_apply('2026-12-08', 'RESET BASELINE 2026-12-08');
   ```

4. Record the returned `kpv_reset_YYYYMMDD` schema name. Its `manifest` holds
   archived table row counts; its tables hold the archived operational history.
5. Open two cases. Their reset day must be `opening`, movements zero, and
   every Opening Balance must be `0`. Staff count the real stock, type each
   Opening Balance, remove empty SKUs if needed, then confirm the normal
   `opening → check_in → final_stock → done` flow.

The function refuses a second reset for the same date, a future date, and
unresolved transfers. It does not touch logins/passwords,
SKU/minimum data, branches, rules, gold prices, cases, or assignments.

## Follow-up workflow change (8 December 2026)

Do not run the baseline reset again for the revised Opening Balance workflow.
After migrations 25–30, run migration 31 once before deploying its Worker
code. It adds separate pre-start Stock In while preserving each day's closing.
The complete release order and staff acceptance checks are in
[2026-12-08-handoff.md](2026-12-08-handoff.md).
