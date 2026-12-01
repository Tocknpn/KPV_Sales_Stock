-- ===========================================================================
-- KPV · rescue ຕູ້6 (MM-D06) and ຕູ້5 (MM-D05) — 2026-12-01
--
-- The bug this repairs: tapping ① used to INSERT the day as `opening` at once
-- (fixed in the app on 2026-12-01: the day now exists only after ✓). A tap that
-- was never confirmed left an empty `opening` day on 1 Dec, which blocked both
-- directions: the earlier dates (LATER_DAY_EXISTS) and every later one
-- (EARLIER_DAY_OPEN). The reopen function only reopens a Done day, so there was
-- no way out from inside the app.
--
-- 30 Nov was never recorded at all. That is allowed: a day only has to be
-- created on the dates the case was worked, and the chain check only requires
-- every RECORDED earlier day to be Done (src/routes/stock.ts). After this script
-- you work 30 Nov, close it, then 1 Dec — in date order, as normal.
--
-- Safe to re-run. Every step is guarded: it aborts rather than touch a day that
-- holds numbers, and prints NOTICE lines saying what it did.
-- Run in Supabase → SQL Editor (as the project owner / service role).
-- ===========================================================================

-- (1) Look first: the days of both cases, newest last ------------------------
select desk_id, ledger_date, status, checked_in_by, created_at
  from desk_days
 where desk_id in ('MM-D05', 'MM-D06')
 order by desk_id, ledger_date;

-- (2) Is the 1 Dec day really empty? ----------------------------------------
--     rows                 = ledger rows on that day
--     movement_total       = every typed number, summed (must be 0)
--     counted              = physical counts typed (must be 0)
--     excluded_rows        = rows hidden with the ✕ button (must be 0)
select d.desk_id,
       count(l.*)                                            as rows,
       coalesce(sum(l.opening_qty + l.stock_in + l.transfer_in + l.retail_sale
                    + l.wholesale + l.transfer_out + l.destock + l.withdraw
                    + l.move + l.stock_out_single + l.move_qty), 0) as movement_total,
       count(l.counted_qty)                                   as counted,
       count(*) filter (where l.excluded)                     as excluded_rows
  from desk_days d
  left join daily_stock_ledger l
         on l.desk_id = d.desk_id and l.ledger_date = d.ledger_date
 where d.desk_id in ('MM-D05', 'MM-D06') and d.ledger_date = date '2026-12-01'
 group by d.desk_id;

-- (3) Remove the stray 1 Dec day --------------------------------------------
--     Only an `opening` day with nothing typed is removed. If anything was
--     typed, the script stops with an error naming the case and the totals —
--     in that case tell me and fill+close that day instead of deleting it.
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
  foreach v_desk in array array['MM-D05', 'MM-D06'] loop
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

    -- Ledger rows first: daily_stock_ledger (desk_id, ledger_date) references
    -- desk_days without ON DELETE CASCADE, so the day cannot go first.
    delete from daily_stock_ledger where desk_id = v_desk and ledger_date = v_date;
    delete from desk_days         where desk_id = v_desk and ledger_date = v_date;
    raise notice '% : removed the empty % day (% ledger rows)', v_desk, v_date, v_rows;
  end loop;
end $$;

-- (4) Verify: 27/28/29 Done, 30 Nov absent, 1 Dec absent ---------------------
select desk_id, ledger_date, status
  from desk_days
 where desk_id in ('MM-D05', 'MM-D06')
 order by desk_id, ledger_date;

-- ===========================================================================
-- After running this, in the app:
--   30 Nov → ຕູ້6 : ① ເຂົ້າວຽກ → ✓ ຢືນຢັນ → ② ປິດມື້      (same for ຕູ້5)
--   1 Dec  → ຕູ້6 : ① ເຂົ້າວຽກ → ✓ ຢືນຢັນ → ② ປິດມື້      (same for ຕູ້5)
-- 27 Nov stays Done; there is nothing to reopen any more.
-- ===========================================================================
