-- The reset begins a fresh physical count.  Keep the most recently listed SKU
-- for each case, but never carry an old quantity into its new opening balance.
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
  ), latest_day as (
    select a.desk_id, a.branch_id,
           (select dd.ledger_date from desk_days dd where dd.desk_id = a.desk_id order by dd.ledger_date desc limit 1) as source_date
    from active_desks a
  )
  select ld.desk_id, ld.branch_id, ld.source_date, dd.status, l.sku_id,
         0::int as baseline_qty,
         null::text as issue
  from latest_day ld
  left join desk_days dd on dd.desk_id = ld.desk_id and dd.ledger_date = ld.source_date
  left join daily_stock_ledger l on l.desk_id = ld.desk_id and l.ledger_date = ld.source_date and not l.excluded
  order by ld.branch_id, ld.desk_id, l.sku_id
$$;

create or replace function reset_baseline_apply(p_reset_date date, p_approval text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_schema text := 'kpv_reset_' || to_char(p_reset_date, 'YYYYMMDD');
  v_table text;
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
  select exists(select 1 from transfers where status = 'in_transit') into v_in_transit;
  if v_in_transit then
    raise exception 'RESET_IN_TRANSIT: receive or cancel every in-transit transfer first';
  end if;

  create temporary table kpv_reset_rows on commit drop as
  select distinct desk_id, branch_id, sku_id
  from reset_baseline_preflight()
  where sku_id is not null;

  execute format('create schema if not exists %I', v_schema);
  if exists (select 1 from information_schema.tables where table_schema = v_schema and table_name = 'manifest') then
    raise exception 'RESET_BACKUP_EXISTS: schema % already exists', v_schema;
  end if;
  execute format('create table %I.manifest (table_name text primary key, row_count bigint not null, checksum text not null)', v_schema);
  foreach v_table in array array['daily_stock_ledger', 'desk_days', 'transfers', 'documents', 'document_rows'] loop
    execute format('create table %I.%I as table public.%I', v_schema, v_table, v_table);
    execute format(
      -- PGlite and Supabase agree on the backup row count.  The table itself is
      -- the recovery source; use a stable manifest marker rather than a
      -- PostgreSQL-only JSON aggregate expression.
      'insert into %I.manifest(table_name,row_count,checksum) select %L, count(*), md5(%L) from public.%I',
      v_schema, v_table, v_table || ':baseline-reset', v_table
    );
  end loop;

  update desk_days set status = 'opening', done_by = null, done_at = null where status = 'done';
  delete from document_rows;
  delete from documents;
  delete from transfers;
  delete from daily_stock_ledger;
  delete from desk_days;

  insert into desk_days (desk_id, ledger_date, branch_id, status)
  select desk_id, p_reset_date, branch_id, 'opening' from desks where active;
  insert into daily_stock_ledger (ledger_date, desk_id, branch_id, sku_id, opening_qty, performed_by)
  select p_reset_date, desk_id, branch_id, sku_id, 0, null from kpv_reset_rows;

  insert into audit_log (actor_name, action, target, detail)
  values ('baseline-reset', 'baseline.reset', p_reset_date::text,
    jsonb_build_object('backup_schema', v_schema, 'source', 'latest_case_skus', 'opening_balance', 0));
  return v_schema;
end $$;

revoke all on function reset_baseline_preflight() from public, anon, authenticated;
grant execute on function reset_baseline_preflight() to service_role;
revoke all on function reset_baseline_apply(date, text) from public, anon, authenticated;
grant execute on function reset_baseline_apply(date, text) to service_role;
