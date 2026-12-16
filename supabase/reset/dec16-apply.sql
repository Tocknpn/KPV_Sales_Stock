-- Owner-only. Requires the same session as preview/archive, a verified external dump,
-- and a separate manual confirmation. This file is NOT an automatic migration.
begin;
do $$
declare n text:=(select ns from kpv_archive_name); m record; t text;
begin
 if current_user not in ('postgres','supabase_admin') or current_setting('kpv.confirm',true) is distinct from 'RESET BASELINE 2026-12-16'
    or current_setting('kpv.verified_export',true) is distinct from n or n is null then raise exception 'CONFIRMATION_REQUIRED'; end if;
 if n !~ '^kpv_dec16_[0-9_]+$' or (select count(*) from kpv_reloaded where relation_name='manifest')<>15
    or exists(table kpv_export except all table kpv_reloaded) or exists(table kpv_reloaded except all table kpv_export)
    then raise exception 'EXPORT_MISMATCH'; end if;
 for m in execute format('select * from %I.manifest order by t',n) loop
   execute format('lock table public.%I in share row exclusive mode',m.t);
   if pg_temp.inventory_hash('public',m.t)<>m.checksum or pg_temp.inventory_hash(n,m.t)<>m.checksum then raise exception 'STALE_BACKUP %',m.t; end if;
 end loop;
 if (select count(*) from desks)<>7 or exists(select 1 from desks where branch_id<>'B-MM' or not active or desk_id !~ '^MM-D0[1-7]$')
    or exists(select 1 from desk_days where ledger_date>='2026-12-16' or branch_id<>'B-MM') or exists(select 1 from documents)
    or exists(select 1 from transfers where status='in_transit') or exists(select 1 from branch_sku where branch_id<>'B-MM')
    or exists(select 1 from replenishment_rule where branch_id is distinct from 'B-MM' or scope<>'sku')
    or (select count(*) from sku_unit where active and (unit,gram_value) in (('ບາດ',15),('ຫຸນ',0.375),('ສະຫຼຶງ',3.75),('ກລາມ',1)))<>4
    then raise exception 'UNEXPECTED_LIVE_STATE'; end if;
 if (select count(*) from kpv_review)<>215 or exists(select * from kpv_matches except select * from kpv_review)
    or exists(select * from kpv_review except select * from kpv_matches) or exists(select 1 from kpv_plan where decision='REVIEW')
    or pg_temp.inventory_hash('pg_temp','kpv_plan')<>pg_temp.inventory_hash(n,'reviewed_plan')
    or pg_temp.inventory_hash('pg_temp','kpv_source')<>pg_temp.inventory_hash(n,'reviewed_source')
    then raise exception 'STALE_PREVIEW'; end if;
 create temporary table kpv_final on commit drop as table kpv_plan;
 update desk_days set status='opening',done_at=null,done_by=null where status='done';
 delete from transfers; delete from daily_stock_ledger; delete from desk_days;
 delete from replenishment_rule; delete from branch_sku; delete from master_sku; delete from sku_weight; delete from sku_type;
 insert into sku_type(type_id,name_en,name_lo,sort_order) select distinct tid,category,category,rank from kpv_source;
 insert into sku_weight(weight_id,name_en,qty,unit,parts,gram_value,sort_order)
 select wid,(part->>'qty')||' '||(part->>'unit'),(part->>'qty')::numeric,part->>'unit',jsonb_build_array(jsonb_build_object('unit',part->>'unit','qty',(part->>'qty')::numeric)),grams,dense_rank() over(order by grams)
 from (select distinct wid,part,grams from kpv_source where wid is not null) w;
 insert into master_sku(sku_id,name_lo,name_en,category,type_id,weight_id,std_gram_weight,baht_weight,detail)
 select distinct sku,name,name,category,tid,wid,grams,coalesce(grams/15,0),note from kpv_source;
 insert into branch_sku(branch_id,sku_id,carried) select 'B-MM',sku,true from kpv_review;
 insert into replenishment_rule(scope,scope_key,branch_id,min_qty,lead_time_days)
 select 'sku',sku,'B-MM',minimum,lead from kpv_final where minimum is not null or lead is not null;
 update system_config set stock_out_mode='company' where id=1;
 alter table desks disable trigger trg_desk_origin_immutable;
 update desks d set display_name='ຕູ້ '||right(d.desk_id,1),created_at='2026-12-16 08:00:00+07',created_by=null,
 initial_stock=(select jsonb_build_object('skus',jsonb_object_agg(sku,qty),'total_pcs',sum(qty),'total_baht',sum(qty*grams)/15) from kpv_source where desk=d.desk_id);
 alter table desks enable trigger trg_desk_origin_immutable;
 insert into desk_days(desk_id,branch_id,ledger_date,status) select desk_id,branch_id,'2026-12-16','opening' from desks;
 insert into daily_stock_ledger(desk_id,branch_id,ledger_date,sku_id,opening_qty) select desk,'B-MM','2026-12-16',sku,qty from kpv_source;
 if (select count(*) from daily_stock_ledger)<>216 or (select sum(opening_qty) from daily_stock_ledger)<>5077
    or (select count(*) from daily_stock_ledger where opening_qty=0)<>51
    or (select count(*) from desk_days where stock_out_mode='company')<>7
    or exists(select sku,minimum,lead from kpv_final where minimum is not null or lead is not null except select scope_key,min_qty,lead_time_days from replenishment_rule where branch_id='B-MM' and scope='sku')
    or (select sum(opening_qty*std_gram_weight) from daily_stock_ledger join master_sku using(sku_id)) is distinct from 54145.125
    or exists(select desk,sku,qty from kpv_source except select desk_id,sku_id,closing_qty from daily_stock_ledger)
    then raise exception 'IMPORT_MISMATCH'; end if;
 insert into audit_log(actor_name,action,target,detail) values(session_user,'baseline.reset','2026-12-16',jsonb_build_object('archive',n,'source','16-12-2026.xlsx','rows',216));
end $$;
commit;
reset kpv.confirm;
reset kpv.verified_export;