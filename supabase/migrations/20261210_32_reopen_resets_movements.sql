-- A reopen starts the affected day chain from its carried opening balances.
-- Audit triggers preserve the old movements before this reset.
create or replace function desk_reopen_from(p_desk text, p_date date)
returns setof date
language plpgsql as $$
declare v_dates date[]; v_status text;
begin
  select status into v_status from desk_days where desk_id = p_desk and ledger_date = p_date for update;
  if v_status is distinct from 'done' then return; end if;
  update desk_days set status = 'opening', done_by = null, done_at = null
    where desk_id = p_desk and ledger_date >= p_date;
  select coalesce(array_agg(ledger_date order by ledger_date), '{}') into v_dates
    from desk_days where desk_id = p_desk and ledger_date >= p_date;
  update daily_stock_ledger
     set before_start_stock_in = 0, stock_in = 0, retail_sale = 0, wholesale = 0,
         destock = 0, destock_note = null, withdraw = 0, stock_out_single = 0,
         counted_qty = null, counted_note = null
   where desk_id = p_desk and ledger_date = any (v_dates);
  return query select unnest(v_dates) order by 1;
end $$;

-- Missing-date repair uses the same reset semantics but can start from an
-- invalid day that is already open or checked in.
create or replace function desk_reset_from(p_desk text, p_date date)
returns setof date
language plpgsql as $$
declare v_dates date[];
begin
  if not exists (select 1 from desk_days where desk_id = p_desk and ledger_date = p_date for update) then return; end if;
  update desk_days set status = 'opening', done_by = null, done_at = null
    where desk_id = p_desk and ledger_date >= p_date;
  select coalesce(array_agg(ledger_date order by ledger_date), '{}') into v_dates
    from desk_days where desk_id = p_desk and ledger_date >= p_date;
  update daily_stock_ledger
     set before_start_stock_in = 0, stock_in = 0, retail_sale = 0, wholesale = 0,
         destock = 0, destock_note = null, withdraw = 0, stock_out_single = 0,
         counted_qty = null, counted_note = null
   where desk_id = p_desk and ledger_date = any (v_dates);
  return query select unnest(v_dates) order by 1;
end $$;
revoke execute on function desk_reset_from(text, date) from public, anon, authenticated;
grant execute on function desk_reset_from(text, date) to service_role;
