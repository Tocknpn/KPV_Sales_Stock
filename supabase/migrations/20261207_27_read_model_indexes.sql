-- Read paths used by the stock cards and one case detail page.  These are
-- intentionally narrow, additive indexes: they are safe to apply online and
-- match the filters/order used by the Worker.  Verify with EXPLAIN ANALYZE in
-- the staging project before removing any older index.
create index if not exists idx_desk_days_desk_date_desc
  on desk_days (desk_id, ledger_date desc);

create index if not exists idx_desk_days_branch_status_date
  on desk_days (branch_id, status, ledger_date);

create index if not exists idx_ledger_desk_date_sku
  on daily_stock_ledger (desk_id, ledger_date, sku_id);

create index if not exists idx_transfers_to_status_sent
  on transfers (to_desk_id, status, sent_date);

create index if not exists idx_transfers_from_status_sent
  on transfers (from_desk_id, status, sent_date);
