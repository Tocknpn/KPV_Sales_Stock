-- Installing this migration does not switch any existing day or change stock.
alter table system_config drop constraint if exists system_config_stock_out_mode_check;
alter table system_config add constraint system_config_stock_out_mode_check check(stock_out_mode in ('dynamic','single','company'));
alter table desk_days drop constraint if exists desk_days_stock_out_mode_check;
alter table desk_days add constraint desk_days_stock_out_mode_check check(stock_out_mode in ('dynamic','single','company'));

create or replace function kpv_company_fields() returns trigger language plpgsql as $$
begin
  if (new.retail_sale<>0 or new.wholesale<>0 or new.destock<>0 or new.destock_note is not null)
     and exists(select 1 from desk_days where desk_id=new.desk_id and ledger_date=new.ledger_date and stock_out_mode='company') then
    raise exception 'COMPANY_FIELDS: use stock_out_single and withdraw';
  end if;
  return new;
end $$;
drop trigger if exists company_fields on daily_stock_ledger;
create trigger company_fields before insert or update on daily_stock_ledger for each row execute function kpv_company_fields();

-- Preview and apply run the same calculation. The version protects against stale edits.
create or replace function kpv_conversion(p_g numeric,p_s integer,p_h integer,p_version text,p_confirmation text)
returns jsonb language plpgsql set search_path=public,pg_temp as $$
declare
  previous jsonb; rates jsonb; version text; result jsonb; sizes integer; items integer; oldg numeric; newg numeric; oldb numeric; newb numeric;
begin
  if not exists(select 1 from staff_accounts where id=kpv_actor_id() and active and role='admin') then raise exception 'ROLE_DENIED'; end if;
  if p_g is null or p_s is null or p_h is null or not(p_g between 0.0001 and 10000 and p_s between 1 and 1000 and p_h between 1 and 1000)
     or round(p_g,4)<>p_g or round(p_g/p_s/p_h,4)*p_s*p_h<>p_g then raise exception 'BAD_UNIT: unsupported precision'; end if;
  if p_confirmation is not null then
    if p_confirmation <> 'UPDATE WEIGHT CONVERSION' then raise exception 'CONFIRMATION_REQUIRED'; end if;
    lock table sku_unit,sku_weight,master_sku,daily_stock_ledger,desk_days in share row exclusive mode;
  end if;
  select jsonb_object_agg(unit,gram_value) into previous from sku_unit where unit in ('ບາດ','ສະຫຼຶງ','ຫຸນ') and active;
  rates:=jsonb_build_object('ບາດ',p_g,'ສະຫຼຶງ',round(p_g/p_s,4),'ຫຸນ',round(p_g/p_s/p_h,4));
  if previous is null or not(previous ?& array['ບາດ','ສະຫຼຶງ','ຫຸນ']) then raise exception 'MISSING_UNIT'; end if;
  create temporary table kpv_sizes on commit drop as
    select w.weight_id,case when count(p.value)=0 then w.gram_value
      when count(u.unit)=count(p.value) then round(sum((p.value->>'qty')::numeric * coalesce((rates->>u.unit)::numeric,u.gram_value)),4) end grams
    from sku_weight w left join lateral jsonb_array_elements(coalesce(w.parts,case when w.unit is not null then jsonb_build_array(jsonb_build_object('unit',w.unit,'qty',w.qty)) else '[]'::jsonb end)) p on true
    left join sku_unit u on u.unit=p.value->>'unit' group by w.weight_id;
  if exists(select 1 from kpv_sizes where grams is null or grams<=0 or grams<>round(grams,3)) then raise exception 'BAD_UNIT: size not representable'; end if;
  select count(*) into sizes from kpv_sizes k join sku_weight w using(weight_id) where k.grams<>w.gram_value;
  select count(*) into items from master_sku m join kpv_sizes k using(weight_id) where (m.std_gram_weight,m.baht_weight) is distinct from (k.grams,round(k.grams/p_g,4));
  select coalesce(sum(l.closing_qty*m.std_gram_weight),0),coalesce(sum(l.closing_qty*k.grams),0),coalesce(sum(l.closing_qty*m.baht_weight),0),coalesce(sum(l.closing_qty*round(k.grams/p_g,4)),0)
  into oldg,newg,oldb,newb from ledger_latest l join master_sku m using(sku_id) join kpv_sizes k using(weight_id) where not l.excluded;
  result:=jsonb_build_object('before',previous,'after',rates,'sizes',sizes,'items',items,'oldGrams',oldg,'grams',newg,'oldBaht',oldb,'baht',newb);
  version:=md5(result::text);
  if p_confirmation is not null then
    if p_version is distinct from version then raise exception 'STALE_PREVIEW'; end if;
    update sku_unit set gram_value=(rates->>unit)::numeric where rates ? unit;
    update sku_weight w set gram_value=k.grams from kpv_sizes k where k.weight_id=w.weight_id and k.grams<>w.gram_value;
    update master_sku m set std_gram_weight=k.grams,baht_weight=round(k.grams/p_g,4) from kpv_sizes k where k.weight_id=m.weight_id and (m.std_gram_weight,m.baht_weight) is distinct from (k.grams,round(k.grams/p_g,4));
    insert into audit_log(actor_id,actor_name,action,target,detail) select id,display_name,'conversion.update','sku_unit',result from staff_accounts where id=kpv_actor_id();
  end if;
  drop table pg_temp.kpv_sizes;
  return result || jsonb_build_object('version',version);
end $$;
revoke all on function kpv_conversion(numeric,integer,integer,text,text) from public,anon,authenticated;
grant execute on function kpv_conversion(numeric,integer,integer,text,text) to service_role;