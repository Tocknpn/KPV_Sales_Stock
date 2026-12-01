-- ===========================================================================
-- TEST FIXTURE (copied from supabase/rescue_2026-12-01.sql, only the desk codes
-- differ: MM-D01 / MM-D02). The SQL test runs supabase/rescue_2026-12-01.sql
-- against the real schema; if that file changes, change this one the same way.
-- ===========================================================================
do $$
declare
  v_desk     text;
  v_date     date := date '2026-12-01';
  v_status   text;
  v_rows     int;
  v_movement numeric;
  v_counted  int;
  v_hidden   int;
begin
  foreach v_desk in array array['MM-D01', 'MM-D02'] loop
    select status into v_status
      from desk_days
     where desk_id = v_desk and ledger_date = v_date;

    if v_status is null then
      raise notice '% : no % day, nothing to do', v_desk, v_date;
      continue;
    end if;
    if v_status <> 'opening' then
      raise exception '% % is %, not opening — refusing to touch it', v_desk, v_date, v_status;
    end if;

    select count(*),
           coalesce(sum(opening_qty + stock_in + transfer_in + retail_sale
                        + wholesale + transfer_out + destock + withdraw
                        + move + stock_out_single + move_qty), 0),
           count(counted_qty),
           count(*) filter (where excluded)
      into v_rows, v_movement, v_counted, v_hidden
      from daily_stock_ledger
     where desk_id = v_desk and ledger_date = v_date;

    if v_rows > 0 and (v_movement <> 0 or v_counted > 0 or v_hidden > 0) then
      raise exception '% % has typed numbers (movement %, counted %, hidden rows %) — fill and close that day instead',
        v_desk, v_date, v_movement, v_counted, v_hidden;
    end if;

    delete from daily_stock_ledger where desk_id = v_desk and ledger_date = v_date;
    delete from desk_days         where desk_id = v_desk and ledger_date = v_date;
    raise notice '% : removed the empty % day (% ledger rows)', v_desk, v_date, v_rows;
  end loop;
end $$;
