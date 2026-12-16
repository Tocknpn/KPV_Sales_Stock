-- Single guarded production statement for the approved 16 December stock cutover.
-- One transaction: backup, validation, replacement and audit all commit, or none do.
-- This is a private cutover artifact, never an automatic schema migration.
do $cutover$
declare
  ns text := 'kpv_precutover_' || to_char(clock_timestamp() at time zone 'UTC', 'YYYYMMDD_HH24MISS_US');
  rs text;
  t text;
  a bigint;
  b bigint;
  diff boolean;
  live_rows bigint;
  live_pcs bigint;
  live_grams numeric;
  n7 bigint;
begin
  perform set_config('lock_timeout', '5s', true);
  -- The application identity must already be an active admin; accounts are never changed.
  if not exists (select 1 from public.staff_accounts where id = kpv_actor_id() and active and role = 'admin') then
    raise exception 'ROLE_DENIED';
  end if;

  -- Verified private copies of inventory data. Account credentials and audit are never copied.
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

  -- The only live December 16 activity is the seven staff-entered Case 7 rows.
  -- Their product names and quantities equal the workbook, although old SKU codes differ.
  rs := 'kpv_reconcile_' || substr(ns, 15);
  execute format('create schema %I', rs);
  execute format('revoke all on schema %I from public, anon, authenticated, service_role', rs);
  execute format('create table %I.ledger as select * from public.daily_stock_ledger where desk_id = ''MM-D07'' and ledger_date = ''2026-12-16''', rs);
  execute format('create table %I.day as select * from public.desk_days where desk_id = ''MM-D07'' and ledger_date = ''2026-12-16''', rs);
  execute format('revoke all on all tables in schema %I from public, anon, authenticated, service_role', rs);
  select count(*) into n7
  from public.daily_stock_ledger l
  join public.master_sku s using (sku_id)
  where l.desk_id = 'MM-D07' and l.ledger_date = '2026-12-16'
    and (s.name_lo, l.opening_qty) in (/*CASE7_PAIRS*/);
  if n7 <> 7 or (select count(*) from public.daily_stock_ledger where desk_id = 'MM-D07' and ledger_date = '2026-12-16') <> 7
    or exists(select 1 from public.daily_stock_ledger
              where desk_id = 'MM-D07' and ledger_date = '2026-12-16'
                and (stock_in <> 0 or retail_sale <> 0 or wholesale <> 0 or destock <> 0
                  or withdraw <> 0 or stock_out_single <> 0 or counted_qty is not null
  -- Exact workbook rows from the reviewed preview. Type order starts ສາຍຄໍ then ສາຍແຂນ.
  create temporary table kpv_src(
    desk text, line int, sku text, name text, category text, rank int,
    note text, part jsonb, grams numeric, qty int
  ) on commit drop;
  insert into kpv_src(desk, line, sku, name, category, rank, note, part, grams, qty) values
  /*SOURCE_ROWS*/;
  if (select count(*) from kpv_src) <> 216
    or (select count(distinct sku) from kpv_src) <> 215
    or (select sum(qty) from kpv_src) <> 5077
    or (select count(*) from kpv_src where qty = 0) <> 51
    or (select count(*) from kpv_src where part is null) <> 7
    or (select array_agg(category order by rank) from (select distinct on (rank) category, rank from kpv_src order by rank, category) z) <> ARRAY['ສາຍຄໍ','ສາຍແຂນ','ແຫວນ','ຕ້າງຫູ','ກີ້','ຄຳແທ່ງ','ຄຳແຜ່ນ']
  then raise exception 'WORKBOOK_MISMATCH';
  end if;

  -- The current inventory is replaced below. Account IDs, passwords, roles and permissions are untouched.
  update public.desk_days set status = 'opening', done_at = null, done_by = null where status = 'done';
  delete from public.daily_stock_ledger;
  delete from public.desk_days;
  delete from public.transfers;
  delete from public.branch_sku;
  delete from public.replenishment_rule;
  delete from public.master_sku;
  delete from public.sku_weight;
  delete from public.sku_type;

  insert into public.sku_type(type_id, name_en, name_lo, icon, active, sort_order)
  select distinct 'T_' || rank, category, category, 'ring', true, rank from kpv_src;
  insert into public.sku_weight(weight_id, name_en, qty, unit, parts, gram_value, active, sort_order)
  select 'W_' || md5(part::text), (part->>'qty') || ' ' || (part->>'unit'),
         (part->>'qty')::numeric, part->>'unit',
         jsonb_build_array(jsonb_build_object('unit', part->>'unit', 'qty', (part->>'qty')::numeric)),
         grams, true, dense_rank() over (order by grams)
  from (select distinct part, grams from kpv_src where part is not null) w;
  insert into public.master_sku(sku_id, name_lo, name_en, category, type_id, weight_id, std_gram_weight, baht_weight, detail, active, icon)
  select distinct sku, name, name, category, 'T_' || rank,
         case when part is null then null else 'W_' || md5(part::text) end,
         grams, coalesce(grams / 15, 0), note, true, 'ring'
  from kpv_src;
  insert into public.branch_sku(branch_id, sku_id, carried) select 'B-MM', sku, true from kpv_src;

  -- Exact unique name/type/size matches keep their existing minimum, including zero.
  -- Unmatched SKUs use one. The two approved duplicates are explicit:
  -- ກ້ອງແຂນ 2 ສະຫຼຶງ = 1, and ໂສ້ 11.25 g = 20.
  with old as (
    select s.sku_id,
      regexp_replace(lower(normalize(s.name_lo, NFC)), '[[:space:][:punct:]]+', '', 'g') n,
      regexp_replace(lower(normalize(coalesce(t.name_lo, t.name_en), NFC)), '[[:space:][:punct:]]+', '', 'g') c,
      (w.qty * u.gram_value) g, r.min_qty, r.lead_time_days
    from public.master_sku s join public.sku_type t using (type_id)
    left join public.sku_weight w using (weight_id)
    left join public.sku_unit u on u.unit = w.unit
    left join public.replenishment_rule r on r.scope = 'sku' and r.scope_key = s.sku_id and r.branch_id = 'B-MM'
    where w.weight_id is null or (w.qty > 0 and u.gram_value > 0)
  ), cat as (
    select distinct sku, name, category, grams from kpv_src
  ), matched as (
    select c.*, count(o.sku_id) n,
      max(o.min_qty) filter (where count(o.sku_id) = 1) one_min,
      max(o.lead_time_days) filter (where count(o.sku_id) = 1) one_lead
    from cat c left join old o
      on regexp_replace(lower(normalize(c.name, NFC)), '[[:space:][:punct:]]+', '', 'g') = o.n
     and regexp_replace(lower(normalize(c.category, NFC)), '[[:space:][:punct:]]+', '', 'g') = o.c
     and c.grams is not distinct from o.g
    group by c.sku, c.name, c.category, c.grams
  )
  insert into public.replenishment_rule(scope, scope_key, branch_id, min_qty, lead_time_days)
  select 'sku', sku, 'B-MM',
    case when sku = 'KPV-be4fb5269ee1a85b' then 1
         when sku = 'KPV-495d85c2aef7b88d' then 20
         when n = 1 then one_min else 1 end,
    case when sku = 'KPV-be4fb5269ee1a85b' or sku = 'KPV-495d85c2aef7b88d' then null
         when n = 1 then one_lead end
  from matched
  where sku in ('KPV-be4fb5269ee1a85b','KPV-495d85c2aef7b88d')
     or n = 0 or one_min is not null or one_lead is not null;
  if (select count(*) from public.replenishment_rule where branch_id = 'B-MM' and scope = 'sku') < 107
    or (select count(*) from public.replenishment_rule where branch_id = 'B-MM' and scope = 'sku'
           and (min_qty is not null or lead_time_days is not null)) <> (select count(*) from public.replenishment_rule where branch_id = 'B-MM' and scope = 'sku')
    or (select count(*) from public.replenishment_rule where scope_key = 'KPV-be4fb5269ee1a85b' and min_qty = 1) <> 1
    or (select count(*) from public.replenishment_rule where scope_key = 'KPV-495d85c2aef7b88d' and min_qty = 20) <> 1
  then raise exception 'MINIMUM_MISMATCH'; end if;

  alter table public.desks disable trigger trg_desk_origin_immutable;
  update public.desks d set display_name = 'ຕູ້ ' || right(d.desk_id, 1),
    initial_stock = (select jsonb_build_object('skus', jsonb_object_agg(sku, qty), 'total_pcs', sum(qty),
      'total_baht', sum(qty * coalesce(grams, 0)) / 15) from kpv_src where desk = d.desk_id);
  alter table public.desks enable trigger trg_desk_origin_immutable;
  update public.system_config set stock_out_mode = 'company' where id = 1;
  insert into public.desk_days(desk_id, branch_id, ledger_date, status, stock_out_mode)
  select desk, 'B-MM', '2026-12-16', 'opening', 'company' from kpv_src group by desk;
  insert into public.daily_stock_ledger(ledger_date, desk_id, branch_id, sku_id, opening_qty)
  select '2026-12-16', desk, 'B-MM', sku, qty from kpv_src;

  select count(*), sum(opening_qty), sum(opening_qty * std_gram_weight)
  into live_rows, live_pcs, live_grams
  from public.daily_stock_ledger join public.master_sku using (sku_id);
  if live_rows <> 216 or live_pcs <> 5077 or live_grams is distinct from 54145.125
     or (select count(*) from public.daily_stock_ledger where opening_qty = 0) <> 51
     or (select count(*) from public.daily_stock_ledger where std_gram_weight is null) <> 7
     or (select count(*) from public.desk_days where ledger_date = '2026-12-16' and status = 'opening' and stock_out_mode = 'company') <> 7
     or (select count(*) from public.desk_days) <> 7
     or exists(select desk, sku, qty from kpv_src except select desk_id, sku_id, opening_qty from public.daily_stock_ledger)
     or exists(select desk_id, sku_id, opening_qty from public.daily_stock_ledger except select desk, sku, qty from kpv_src)
  then raise exception 'IMPORT_MISMATCH'; end if;

  insert into public.audit_log(actor_id, actor_name, action, target, detail)
  select id, display_name, 'baseline.reset', '2026-12-16',
    jsonb_build_object('backup', ns, 'reconciliation', rs, 'reconciled_case7_rows', 7,
      'source', '16-12-2026.xlsx', 'rows', 216,
      'minimums', (select count(*) from public.replenishment_rule where branch_id = 'B-MM' and scope = 'sku'))
  from public.staff_accounts where id = kpv_actor_id();
end $cutover$;
select 'COMMITTED' as status;


                  or transfer_in <> 0 or transfer_out <> 0 or move <> 0 or excluded))
    or exists(select 1 from public.desk_days
              where desk_id = 'MM-D07' and ledger_date = '2026-12-16' and status <> 'check_in') then
    raise exception 'RECONCILIATION_MISMATCH';
  end if;
