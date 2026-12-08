-- One scoped read for stock cards/detail.  The Worker authorizes first and
-- performs all stock calculations; this function only packages the data those
-- calculations need, avoiding a fan-out of independent PostgREST requests.
create or replace function stock_read_snapshot(
  p_kind text, p_branch text, p_desk text, p_date date, p_today date, p_staff uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_branch text;
begin
  if p_kind not in ('cards', 'detail') then raise exception 'BAD_READ_MODEL'; end if;
  select coalesce(p_branch, d.branch_id) into v_branch from desks d where d.desk_id = p_desk;
  v_branch := coalesce(v_branch, p_branch);
  return jsonb_build_object(
    'desks', coalesce((select jsonb_agg(to_jsonb(d) order by d.sort_order, d.desk_id) from desks d where v_branch is null or d.branch_id = v_branch or p_kind = 'detail'), '[]'::jsonb),
    'branches', coalesce((select jsonb_agg(to_jsonb(b) order by b.sort_order) from branches b where v_branch is null or b.branch_id = v_branch), '[]'::jsonb),
    'skus', coalesce((select jsonb_agg(to_jsonb(s) order by s.sku_id) from master_sku s), '[]'::jsonb),
    -- The read model only needs an actor's display name.  Do not move account
    -- credentials into a stock-page snapshot, even though this RPC is server-only.
    'staffAccounts', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'display_name', a.display_name)) from staff_accounts a), '[]'::jsonb),
    'weights', coalesce((select jsonb_agg(to_jsonb(w) order by w.sort_order) from sku_weight w), '[]'::jsonb),
    'types', coalesce((select jsonb_agg(to_jsonb(t) order by t.sort_order) from sku_type t), '[]'::jsonb),
    'config', coalesce((select to_jsonb(c) from system_config c limit 1), '{}'::jsonb),
    'goldRow', (select to_jsonb(g) from gold_prices g where g.id = 1),
    'goldHistory', coalesce((select jsonb_agg(jsonb_build_object('price_date', h.price_date, 'price_baht_sell', h.price_baht_sell) order by h.price_date) from gold_price_history h where h.price_date <= p_date), '[]'::jsonb),
    'rules', coalesce((select jsonb_agg(to_jsonb(r)) from replenishment_rule r where v_branch is null or r.branch_id = v_branch), '[]'::jsonb),
    'mainCases', coalesce((select jsonb_agg(to_jsonb(m)) from staff_main_case m where m.staff_id = p_staff), '[]'::jsonb),
    'branchSkus', coalesce((select jsonb_agg(to_jsonb(bs)) from branch_sku bs where v_branch is null or bs.branch_id = v_branch), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(to_jsonb(dd)) from desk_days dd where (p_kind = 'detail' and dd.desk_id = p_desk) or (p_kind = 'cards' and (v_branch is null or dd.branch_id = v_branch))), '[]'::jsonb),
    'ledgerRows', coalesce((select jsonb_agg(to_jsonb(l)) from daily_stock_ledger l where (p_kind = 'detail' and l.desk_id = p_desk) or (p_kind = 'cards' and (v_branch is null or l.branch_id = v_branch))), '[]'::jsonb),
    'transfers', coalesce((select jsonb_agg(to_jsonb(x)) from transfers x where (p_kind = 'detail' and (x.from_desk_id = p_desk or x.to_desk_id = p_desk)) or (p_kind = 'cards' and (v_branch is null or x.from_branch_id = v_branch or x.to_branch_id = v_branch))), '[]'::jsonb),
    'documents', coalesce((select jsonb_agg(to_jsonb(d) || jsonb_build_object('rows', coalesce((select jsonb_agg(to_jsonb(dr) order by dr.sort_order) from document_rows dr where dr.document_id = d.id), '[]'::jsonb))) from documents d where v_branch is null or d.branch_id = v_branch), '[]'::jsonb),
    'closedDays', coalesce((select jsonb_agg(to_jsonb(cd)) from branch_closed_day cd where v_branch is null or cd.branch_id = v_branch), '[]'::jsonb)
  );
end $$;

revoke all on function stock_read_snapshot(text, text, text, date, date, uuid) from public, anon, authenticated;
grant execute on function stock_read_snapshot(text, text, text, date, date, uuid) to service_role;
