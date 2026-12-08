-- ONE-TIME OPERATIONS WORKFLOW — this function is installed by a migration but
-- is never called by application code.  An administrator must first review
-- reset_baseline_preflight(), then call it explicitly with the exact date.
-- It deliberately preserves staff accounts, SKUs, branch SKU/rule data,
-- branches, configuration, gold prices, desks and assignments.
create or replace function reset_baseline_apply(p_reset_date date, p_approval text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_schema text := 'kpv_reset_' || to_char(p_reset_date, 'YYYYMMDD');
  v_bad boolean;
  v_in_transit boolean;
begin
  if p_approval <> ('RESET BASELINE ' || p_reset_date::text) then
    raise exception 'RESET_APPROVAL_REQUIRED: pass RESET BASELINE %', p_reset_date;
  end if;
  if p_reset_date > current_date then
    raise exception 'RESET_BAD_DATE: reset date cannot be in the future';
  end if;
  if exists (select 1 from audit_log where action = 'baseline.reset' and target = p_reset_date::text) then
    raise exception 'RESET_ALREADY_APPLIED: %', p_reset_date;
  end if;

  select exists(select 1 from reset_baseline_preflight() where issue is not null) into v_bad;
  if v_bad then
    raise exception 'RESET_PREFLIGHT_FAILED: resolve NO_DONE_DAY or NEGATIVE_CLOSING first';
  end if;
  select exists(select 1 from transfers where status = 'in_transit') into v_in_transit;
  if v_in_transit then
    raise exception 'RESET_IN_TRANSIT: receive or cancel every in-transit transfer first';
  end if;

  -- Freeze the reviewed source inside this transaction.  The source days are
  -- intentionally deleted later, so reading reset_baseline_preflight() after
  -- that point would produce an empty/NO_DONE result.
  create temporary table kpv_reset_rows on commit drop as
  select desk_id, branch_id, sku_id, baseline_qty
  from reset_baseline_preflight()
  where issue is null and sku_id is not null;

  -- A reset date must be unique even if the audit log was manually inspected.
  execute format('create schema if not exists %I', v_schema);
  if exists (select 1 from information_schema.tables where table_schema = v_schema and table_name = 'manifest') then
    raise exception 'RESET_BACKUP_EXISTS: schema % already exists', v_schema;
  end if;
  execute format('create table %I.manifest (table_name text primary key, row_count bigint not null, checksum text not null)', v_schema);
  foreach v_schema in array array['daily_stock_ledger', 'desk_days', 'transfers', 'documents', 'document_rows'] loop
    execute format('create table %I.%I as table public.%I', 'kpv_reset_' || to_char(p_reset_date, 'YYYYMMDD'), v_schema, v_schema);
    execute format(
      'insert into %I.manifest(table_name,row_count,checksum) select %L, count(*), md5(coalesce(string_agg(md5(to_jsonb(t)::text), '''' order by md5(to_jsonb(t)::text)), '''') from public.%I t',
      'kpv_reset_' || to_char(p_reset_date, 'YYYYMMDD'), v_schema, v_schema
    );
  end loop;

  -- Done days protect their ledger rows.  Changing their status only inside
  -- this transaction permits archiving/removal; no caller sees an in-between
  -- state.  Audit history is append-only and records the reset below.
  update desk_days set status = 'opening', done_by = null, done_at = null where status = 'done';
  delete from document_rows;
  delete from documents;
  delete from transfers;
  delete from daily_stock_ledger;
  delete from desk_days;

  -- Every active case receives one reviewable opening day.  The preflight has
  -- already guaranteed a latest Done source for it.  Movement columns use
  -- defaults (zero); the opening is deliberately not marked Done.
  insert into desk_days (desk_id, ledger_date, branch_id, status)
  select desk_id, p_reset_date, branch_id, 'opening' from desks where active;
  insert into daily_stock_ledger (ledger_date, desk_id, branch_id, sku_id, opening_qty, performed_by)
  select p_reset_date, desk_id, branch_id, sku_id, baseline_qty, null
  from kpv_reset_rows;

  insert into audit_log (actor_name, action, target, detail)
  values ('baseline-reset', 'baseline.reset', p_reset_date::text,
    jsonb_build_object('backup_schema', 'kpv_reset_' || to_char(p_reset_date, 'YYYYMMDD'), 'source', 'latest_done'));
  return 'kpv_reset_' || to_char(p_reset_date, 'YYYYMMDD');
end $$;

revoke all on function reset_baseline_apply(date, text) from public, anon, authenticated;
grant execute on function reset_baseline_apply(date, text) to service_role;
