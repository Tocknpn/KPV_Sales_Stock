-- ============================================================================
-- ONE-TIME PRODUCTION RESET — approved 2026-12-10
--
-- Keeps ONLY Morning Market cases ຕູ້ 1 through ຕູ້ 7 (spaces in their names
-- are ignored). It removes every other case in every branch, clears operational
-- documents/transfers/daily history, then starts the seven retained cases on
-- 2026-12-10 in `opening` with their latest active SKU list and zero balances.
--
-- Before any change it archives every affected operational table in
-- `kpv_reset_20261210_cases_1_7`. It refuses to run twice, if the seven cases
-- cannot be identified exactly, or if a transfer is still in transit.
--
-- Run this whole file once in the Supabase SQL Editor as the project owner.
-- Do not run during normal Worker deployment.
-- ============================================================================
begin;

do $$
declare
  v_backup constant text := 'kpv_reset_20261210_cases_1_7';
  v_expected constant text[] := array['ຕູ້1', 'ຕູ້2', 'ຕູ້3', 'ຕູ້4', 'ຕູ້5', 'ຕູ້6', 'ຕູ້7'];
  v_count int;
  v_bad text;
  v_table text;
begin
  -- Name matching intentionally ignores whitespace, so both "ຕູ້1" and
  -- "ຕູ້ 1" mean the same selected case.
  create temporary table kpv_keep_cases on commit drop as
    select d.*,
           array_position(v_expected, replace(d.display_name, ' ', '')) as desired_order
      from desks d
     where d.branch_id = 'B-MM'
       and replace(d.display_name, ' ', '') = any (v_expected);

  select count(*) into v_count from kpv_keep_cases;
  if v_count <> 7 then
    raise exception 'RESET_CASES_NOT_EXACT: expected exactly seven Morning Market cases ຕູ້ 1–ຕູ້ 7, found %', v_count;
  end if;
  if exists (
    select 1 from (
      select desired_order, count(*) from kpv_keep_cases group by desired_order having count(*) <> 1
    ) duplicates
  ) then
    raise exception 'RESET_CASES_DUPLICATE: each of ຕູ້ 1–ຕູ້ 7 must exist exactly once';
  end if;
  if exists (select 1 from transfers where status = 'in_transit') then
    raise exception 'RESET_IN_TRANSIT: receive or cancel every in-transit transfer first';
  end if;
  if exists (select 1 from pg_namespace where nspname = v_backup) then
    raise exception 'RESET_ALREADY_APPLIED: backup schema % already exists', v_backup;
  end if;

  -- Capture only the SKU roster of each retained case's most recent recorded
  -- day. Quantities are deliberately discarded: staff must count them today.
  create temporary table kpv_keep_skus on commit drop as
    with latest as (
      select k.desk_id,
             (select max(l.ledger_date) from daily_stock_ledger l where l.desk_id = k.desk_id) as ledger_date
        from kpv_keep_cases k
    )
    select distinct l.desk_id, l.sku_id
      from latest x
      join daily_stock_ledger l on l.desk_id = x.desk_id and l.ledger_date = x.ledger_date
     where not l.excluded;

  execute format('create schema %I', v_backup);
  foreach v_table in array array['document_rows', 'documents', 'transfers', 'daily_stock_ledger', 'desk_days', 'staff_main_case', 'desk_assignment', 'desks'] loop
    execute format('create table %I.%I as table public.%I', v_backup, v_table, v_table);
  end loop;
  execute format('create table %I.manifest (table_name text primary key, row_count bigint not null)', v_backup);
  foreach v_table in array array['document_rows', 'documents', 'transfers', 'daily_stock_ledger', 'desk_days', 'staff_main_case', 'desk_assignment', 'desks'] loop
    execute format('insert into %I.manifest select %L, count(*) from public.%I', v_backup, v_table, v_table);
  end loop;

  -- The project-owner SQL reset is the one deliberate maintenance exception to
  -- daily locks, role guards and row-by-row audit triggers. Everything remains
  -- atomic; a failure rolls back both data and trigger state.
  alter table document_rows disable trigger user;
  alter table documents disable trigger user;
  alter table transfers disable trigger user;
  alter table daily_stock_ledger disable trigger user;
  alter table desk_days disable trigger user;
  alter table staff_main_case disable trigger user;
  alter table desk_assignment disable trigger user;
  alter table desks disable trigger user;

  delete from document_rows;
  delete from documents;
  delete from transfers;
  delete from daily_stock_ledger;
  delete from desk_days;
  delete from staff_main_case;
  delete from desk_assignment;
  delete from desks where desk_id not in (select desk_id from kpv_keep_cases);

  -- A retained case becomes a fresh case for this launch: latest SKU list,
  -- zero immutable origin total, active, and sorted ຕູ້ 1 … ຕູ້ 7.
  update desks d
     set active = true,
         sort_order = k.desired_order,
         initial_stock = jsonb_build_object(
           'skus', coalesce((select jsonb_object_agg(s.sku_id, 0) from kpv_keep_skus s where s.desk_id = d.desk_id), '{}'::jsonb),
           'total_pcs', 0,
           'total_baht', 0
         )
    from kpv_keep_cases k
   where d.desk_id = k.desk_id;

  alter table document_rows enable trigger user;
  alter table documents enable trigger user;
  alter table transfers enable trigger user;
  alter table daily_stock_ledger enable trigger user;
  alter table desk_days enable trigger user;
  alter table staff_main_case enable trigger user;
  alter table desk_assignment enable trigger user;
  alter table desks enable trigger user;

  insert into desk_days (desk_id, ledger_date, branch_id, status, checked_in_by)
  select desk_id, date '2026-12-10', branch_id, 'opening', null from kpv_keep_cases;
  insert into daily_stock_ledger (ledger_date, desk_id, branch_id, sku_id, opening_qty, performed_by)
  select date '2026-12-10', k.desk_id, k.branch_id, s.sku_id, 0, null
    from kpv_keep_cases k join kpv_keep_skus s on s.desk_id = k.desk_id;

  select string_agg(desk_id, ', ' order by desired_order) into v_bad from kpv_keep_cases;
  if (select count(*) from desks) <> 7 then raise exception 'RESET_CHECK: expected 7 retained cases'; end if;
  if (select count(*) from desk_days where ledger_date = date '2026-12-10' and status = 'opening') <> 7 then raise exception 'RESET_CHECK: expected 7 opening days'; end if;
  if exists (select 1 from daily_stock_ledger where ledger_date = date '2026-12-10' and opening_qty <> 0) then raise exception 'RESET_CHECK: non-zero opening balance'; end if;

  insert into audit_log (actor_name, action, target, detail)
  values ('production-reset', 'baseline.reset', '2026-12-10',
    jsonb_build_object('backup_schema', v_backup, 'retained_cases', v_bad,
                       'source', 'latest_active_case_skus', 'opening_balance', 0));
end $$;

commit;

-- Post-reset verification (all should show exactly the seven opening cases).
select d.desk_id, d.display_name, d.sort_order, count(l.sku_id) as sku_count,
       coalesce(sum(l.opening_qty), 0) as opening_pcs
  from desks d
  left join daily_stock_ledger l on l.desk_id = d.desk_id and l.ledger_date = date '2026-12-10'
 group by d.desk_id, d.display_name, d.sort_order
 order by d.sort_order;
