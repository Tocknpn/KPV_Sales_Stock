-- Read-only preflight for the approved baseline reset. This migration NEVER
-- deletes or updates business data; it identifies exactly what a later,
-- separately approved reset transaction would use as each case's opening.
create or replace function reset_baseline_preflight()
returns table (
  desk_id text, branch_id text, source_date date, source_status text,
  sku_id text, baseline_qty int, issue text
)
language sql
security definer
set search_path = public
as $$
  with active_desks as (
    select d.desk_id, d.branch_id from desks d where d.active
  ), latest_done as (
    select a.desk_id, a.branch_id,
           (select dd.ledger_date from desk_days dd where dd.desk_id = a.desk_id and dd.status = 'done' order by dd.ledger_date desc limit 1) as source_date
    from active_desks a
  )
  select ld.desk_id, ld.branch_id, ld.source_date, dd.status, l.sku_id,
         greatest(0, coalesce(l.counted_qty, l.closing_qty)) as baseline_qty,
         case when ld.source_date is null then 'NO_DONE_DAY'
              when l.closing_qty < 0 then 'NEGATIVE_CLOSING'
              else null end as issue
  from latest_done ld
  left join desk_days dd on dd.desk_id = ld.desk_id and dd.ledger_date = ld.source_date
  left join daily_stock_ledger l on l.desk_id = ld.desk_id and l.ledger_date = ld.source_date and not l.excluded
  order by ld.branch_id, ld.desk_id, l.sku_id
$$;

revoke all on function reset_baseline_preflight() from public, anon, authenticated;
grant execute on function reset_baseline_preflight() to service_role;
