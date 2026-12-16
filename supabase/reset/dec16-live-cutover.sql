-- Owner-controlled 16 December cutover. One application statement, so its guard,
-- private backups, DELETE and import either all commit or all roll back.
-- Imported by the connected database client only after a fresh preview and approval.
do $cutover$
declare
  ns   text := 'kpv_precutover_' || to_char(clock_timestamp() at time zone 'UTC', 'YYYYMMDD_HH24MISS_US');
  rs   text;

  t text;
  a bigint;
  b bigint;
  diff boolean;
  n7 bigint;
  p double precision;
  bq text := 'gAAAAABr';
begin
  if not exists (select 1 from public.staff_accounts where id = kpv_actor_id() and active and role = 'admin') then
    raise exception 'ROLE_DENIED';
  end if;

  -- Fresh private copies of every affected table. Accounts and audit stay untouched.
  execute format('create schema %I', ns);
  execute format('revoke all on schema %I from public, anon, authenticated, service_role', ns);
  execute format('create table %I.manifest (relation_name text primary key, n bigint, fingerprint text)', ns);
  foreach t in array array[
    'desks', 'desk_assignment', 'staff_main_case', 'sku_unit', 'sku_type', 'sku_weight',
    'master_sku', 'branch_sku', 'replenishment_rule', 'system_config',
    'desk_days', 'daily_stock_ledger', 'transfers', 'documents', 'document_rows'
  ] loop
    execute format('lock table public.%I in share mode', t);
    execute format('create table %I.%I as table public.%I', ns, t, t);
    execute format('select count(*) from public.%I', t) into a;
    execute format('select count(*) from %I.%I', ns, t) into b;
    execute format('select exists(select to_jsonb(s) from public.%I s except all select to_jsonb(c) from %I.%I c)', t, ns, t) into diff;
    if a <> b or diff then raise exception 'BACKUP_MISMATCH %', t; end if;
    execute format(
      'insert into %I.manifest select $1, count(*), md5(coalesce(string_agg(d, '''' order by d), '''')) from (select md5(to_jsonb(r)::text) d from %I.%I r) z',
      ns, ns, t) using t;
  end loop;
  execute format('revoke all on all tables in schema %I from public, anon, authenticated, service_role', ns);

  -- The live December 16 rows are the 7 staff-entered rows whose names and
  -- quantities are exactly this approved Case 7 list (old SKU codes differ).
  select count(*) into n7
  from public.daily_stock_ledger l
  join public.master_sku s using (sku_id)
  where l.desk_id = 'MM-D07' and l.ledger_date = '2026-12-16'
    and (s.name_lo, l.opening_qty) in (/*CASE7_PAIRS*/);
  if n7 <> 7
     or (select count(*) from public.daily_stock_ledger where desk_id = 'MM-D07' and ledger_date = '2026-12-16') <> 7
     or exists(select 1 from public.daily_stock_ledger
               where desk_id = 'MM-D07' and ledger_date = '2026-12-16'
                 and (stock_in <> 0 or retail_sale <> 0 or wholesale <> 0 or destock <> 0
                   or withdraw <> 0 or stock_out_single <> 0 or counted_qty is not null
                   or transfer_in <> 0 or transfer_out <> 0 or move <> 0))
     or exists(select 1 from public.desk_days
               where desk_id = 'MM-D07' and ledger_date = '2026-12-16' and status <> 'check_in') then
    raise exception 'RECONCILIATION_MISMATCH';
  end if;
  rs := 'kpv_reconcile_' || substr(ns, 15);
  execute format('create schema %I', rs);
  execute format('revoke all on schema %I from public, anon, authenticated, service_role', rs);
  execute format('create table %I.ledger as select * from public.daily_stock_ledger where desk_id = ''MM-D07'' and ledger_date = ''2026-12-16''', rs);
  execute format('create table %I.day as select * from public.desk_days where desk_id = ''MM-D07'' and ledger_date = ''2026-12-16''', rs);
  execute format('revoke all on all tables in schema %I from public, anon, authenticated, service_role', rs);

  -- Exact contents of the audited temporary workspace. It is never borrowed from
  -- another session, so a client cannot substitute a different plan.
  create temporary table kpv_ts(
    kind text, desk text, sku text, name text, category text, rank int,
    part jsonb, grams numeric, qty int, minimum int, lead numeric, note text
  ) on commit drop;
  insert into kpv_ts
  select 'T1', desk, sku, name, category, rank, part, grams, qty, minimum, lead, note from kpv_source;
  insert into kpv_ts
  select 'R1', null, sku, null, null, null, null, null, null, minimum, lead, null from kpv_final;
  insert into kpv_ts
  select 'P1', null, null, null, null, null, null, null, null, null, null, jsonb_build_object('n', count(*) #>> '{}') ;
  raise exception 'WORKSPACE_TABLE_UNMATCHED' where not exists (select 1 from kpv_ts where kind = 'p1');
end $cutover$;
