-- Conservative repair for the historical carry bug: a next-day row sometimes
-- received yesterday's closing in stock_in instead of opening_qty. Calling the
-- function with false is a dry-run; true repairs only untouched open rows.
create or replace function carry_duplicate_stock_in(p_apply boolean default false)
returns table (desk_id text, ledger_date date, sku_id text, previous_closing int, applied boolean)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with candidates as (
    select cur.desk_id, cur.ledger_date, cur.sku_id, prev.closing_qty as previous_closing
    from daily_stock_ledger cur
    join desk_days current_day on current_day.desk_id = cur.desk_id and current_day.ledger_date = cur.ledger_date
    join lateral (
      select d.ledger_date
      from desk_days d
      where d.desk_id = cur.desk_id and d.ledger_date < cur.ledger_date
      order by d.ledger_date desc limit 1
    ) prior_day on true
    join desk_days previous_day on previous_day.desk_id = cur.desk_id and previous_day.ledger_date = prior_day.ledger_date and previous_day.status = 'done'
    join daily_stock_ledger prev on prev.desk_id = cur.desk_id and prev.ledger_date = prior_day.ledger_date and prev.sku_id = cur.sku_id
    where current_day.status <> 'done'
      and not cur.excluded
      and cur.opening_qty = 0 and cur.stock_in = prev.closing_qty and cur.stock_in > 0
      and cur.transfer_in = 0 and cur.retail_sale = 0 and cur.wholesale = 0
      and cur.transfer_out = 0 and cur.destock = 0 and coalesce(cur.withdraw, 0) = 0
      and cur.move = 0 and coalesce(cur.stock_out_single, 0) = 0 and coalesce(cur.move_qty, 0) = 0
      and cur.counted_qty is null and cur.counted_note is null and cur.destock_note is null
  ), repaired as (
    update daily_stock_ledger row
    set opening_qty = c.previous_closing, stock_in = 0
    from candidates c
    where p_apply and row.desk_id = c.desk_id and row.ledger_date = c.ledger_date and row.sku_id = c.sku_id
    returning row.desk_id, row.ledger_date, row.sku_id
  )
  select c.desk_id, c.ledger_date, c.sku_id, c.previous_closing,
         exists(select 1 from repaired r where r.desk_id = c.desk_id and r.ledger_date = c.ledger_date and r.sku_id = c.sku_id)
  from candidates c;
end $$;

revoke all on function carry_duplicate_stock_in(boolean) from public, anon, authenticated;
grant execute on function carry_duplicate_stock_in(boolean) to service_role;
