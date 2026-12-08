-- Stock received before selling starts is distinct from stock received later
-- in the day.  Keeping both values makes the check-in screen and the close-day
-- screen truthful without changing the closing balance.
alter table daily_stock_ledger
  add column if not exists before_start_stock_in int not null default 0
  check (before_start_stock_in >= 0);

-- Preserve any amount typed in an already-open day under the old UI: it was
-- entered before confirmation, so it belongs to the before-start bucket.
update daily_stock_ledger l
set before_start_stock_in = l.stock_in,
    stock_in = 0
from desk_days d
where d.desk_id = l.desk_id
  and d.ledger_date = l.ledger_date
  and d.status = 'opening'
  and l.before_start_stock_in = 0
  and l.stock_in <> 0;

-- ledger_latest depends on closing_qty, so rebuild it just as migration 11
-- did when it extended the closing formula.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'daily_stock_ledger'
      and column_name = 'closing_qty' and generation_expression like '%before_start_stock_in%'
  ) then
    drop view if exists ledger_latest;
    alter table daily_stock_ledger drop column closing_qty;
    alter table daily_stock_ledger add column closing_qty int generated always as
      (opening_qty + before_start_stock_in + stock_in + transfer_in
       - retail_sale - wholesale - transfer_out - destock - withdraw - move + move_qty - stock_out_single) stored;
  end if;
end $$;

create or replace view ledger_latest as
  select l.* from daily_stock_ledger l
  join desk_latest_day d on d.desk_id = l.desk_id and d.ledger_date = l.ledger_date;
alter view ledger_latest set (security_invoker = true);

create or replace function ledger_guard_negative() returns trigger
language plpgsql as $$
declare v int;
begin
  v := new.opening_qty + new.before_start_stock_in + new.stock_in + new.transfer_in
       - new.transfer_out - new.move - new.retail_sale - new.wholesale - new.destock
       - new.withdraw - new.stock_out_single + new.move_qty;
  if v < 0 and (tg_op = 'INSERT' or v < old.closing_qty) then
    raise exception 'NEGATIVE_CLOSING: available %', case when tg_op = 'INSERT' then 0 else old.closing_qty end using errcode = 'P0001';
  end if;
  return new;
end $$;

create or replace function ledger_apply(p_date date, p_desk text, p_sku text, p_changes jsonb)
returns jsonb
language plpgsql as $$
declare c jsonb; v_row daily_stock_ledger%rowtype; v_field text; v_stored text; v_sets text[] := '{}';
  v_int text[] := array['opening_qty','before_start_stock_in','stock_in','retail_sale','wholesale','destock','withdraw','stock_out_single','move_qty','counted_qty'];
  v_txt text[] := array['destock_note','counted_note'];
begin
  if jsonb_typeof(p_changes) is distinct from 'array' then raise exception 'ledger_apply: changes must be an array'; end if;
  for c in select * from jsonb_array_elements(p_changes) loop
    v_field := c->>'field';
    if v_field is null or not (v_field = any (v_int) or v_field = any (v_txt)) then
      raise exception 'ledger_apply: field % not allowed', coalesce(v_field, '(none)');
    end if;
  end loop;
  select * into v_row from daily_stock_ledger where ledger_date=p_date and desk_id=p_desk and sku_id=p_sku for update;
  if not found then return jsonb_build_object('ok',false,'code','ROW_NOT_FOUND'); end if;
  for c in select * from jsonb_array_elements(p_changes) loop
    v_field := c->>'field'; v_stored := to_jsonb(v_row)->>v_field;
    if c ? 'from' and v_stored is distinct from (c->>'from') and v_stored is distinct from (c->>'to') then
      return jsonb_build_object('ok',false,'code','ROW_CHANGED','row',to_jsonb(v_row));
    end if;
  end loop;
  for c in select * from jsonb_array_elements(p_changes) loop
    v_field := c->>'field'; v_sets := v_sets || format('%I = %L::%s', v_field, c->>'to', case when v_field = any (v_int) then 'int' else 'text' end);
  end loop;
  if cardinality(v_sets)>0 then
    execute format('update daily_stock_ledger set %s, performed_by=coalesce(kpv_actor_id(),performed_by) where ledger_date=$1 and desk_id=$2 and sku_id=$3',array_to_string(v_sets,', ')) using p_date,p_desk,p_sku;
  end if;
  select * into v_row from daily_stock_ledger where ledger_date=p_date and desk_id=p_desk and sku_id=p_sku;
  return jsonb_build_object('ok',true,'row',to_jsonb(v_row));
end $$;

-- Pre-start deliveries mean the SKU was stocked that day, so they count in
-- the replenishment velocity denominator just like ordinary Stock In.
create or replace function branch_velocity(p_branch text, p_to date, p_days int)
returns table (sku_id text, sold int, in_stock_days int, velocity numeric)
language sql stable as $$
  with per_day as (
    select l.ledger_date, l.sku_id,
           sum(l.opening_qty + l.before_start_stock_in + l.stock_in + l.transfer_in + greatest(l.move_qty, 0)) as stocked,
           sum(l.retail_sale + l.wholesale + l.withdraw + l.stock_out_single) as sold
      from daily_stock_ledger l
      join desk_days dd on dd.desk_id = l.desk_id and dd.ledger_date = l.ledger_date
     where l.branch_id = p_branch and dd.branch_id = p_branch and dd.status = 'done' and not l.excluded
       and l.ledger_date >= p_to - p_days and l.ledger_date <= p_to - 1
       and not exists (select 1 from branch_closed_day c where c.branch_id = p_branch and c.closed_date = l.ledger_date)
     group by l.ledger_date, l.sku_id
  ), agg as (
    select d.sku_id, sum(d.sold)::int as sold,
           (count(*) filter (where d.stocked > 0))::int as in_stock_days
      from per_day d group by d.sku_id
  )
  select a.sku_id, a.sold, a.in_stock_days,
         case when a.in_stock_days >= 7 then round(a.sold::numeric / a.in_stock_days, 3) end
    from agg a
$$;
revoke execute on function branch_velocity(text, date, int) from public, anon, authenticated;
grant execute on function branch_velocity(text, date, int) to service_role;
