-- Immediate rollback only, in the original maintenance session before accepting writes.
begin;
do $$
declare n text:=(select ns from kpv_archive_name); m record; cols text; t text;
begin
 if current_user not in ('postgres','supabase_admin') or current_setting('kpv.restore',true) is distinct from 'RESTORE '||n
    or n !~ '^kpv_dec16_[0-9_]+$' or n is null then raise exception 'RESTORE_CONFIRMATION_REQUIRED'; end if;
 lock table desks,desk_days,daily_stock_ledger,sku_unit,sku_weight,sku_type,master_sku,branch_sku,replenishment_rule,system_config,transfers,documents,document_rows,desk_assignment,staff_main_case in access exclusive mode;
 if not exists(select 1 from audit_log where action='baseline.reset' and detail->>'archive'=n)
    or exists(select 1 from desk_days where status<>'opening' or ledger_date<>'2026-12-16')
    or exists(select 1 from daily_stock_ledger where opening_qty<>closing_qty or stock_in<>0 or withdraw<>0 or stock_out_single<>0)
    or exists(select 1 from documents) or exists(select 1 from transfers)
    or exists(select 1 from audit_log where created_at>(select max(created_at) from audit_log where action='baseline.reset' and detail->>'archive'=n) and table_name in ('desks','desk_days','daily_stock_ledger','master_sku','sku_unit','sku_type','sku_weight','replenishment_rule','system_config'))
    then raise exception 'NEW_ACTIVITY: reconcile manually'; end if;
 -- Restore archived timestamps exactly. Hold exclusive locks and do not touch staff or permissions.
 foreach t in array array['daily_stock_ledger','desk_days','branch_sku','replenishment_rule','master_sku','sku_type','sku_weight','system_config','desks','transfers'] loop
   execute format('alter table public.%I disable trigger user',t);
   if t<>'desks' then execute format('delete from public.%I',t); end if;
 end loop;
 execute format('update public.desks d set display_name=a.display_name,created_at=a.created_at,created_by=a.created_by,initial_stock=a.initial_stock from %I.desks a where d.desk_id=a.desk_id',n);
 foreach t in array array['system_config','sku_weight','sku_type','master_sku','replenishment_rule','branch_sku','desk_days','daily_stock_ledger','transfers'] loop
   select string_agg(quote_ident(column_name),',' order by ordinal_position) into cols from information_schema.columns where table_schema='public' and table_name=t and is_generated='NEVER';
   execute format('insert into public.%I (%s) select %s from %I.%I',t,cols,cols,n,t);
   execute format('alter table public.%I enable trigger user',t);
 end loop;
 alter table desks enable trigger user;
 for m in execute format('select * from %I.manifest',n) loop
   if pg_temp.inventory_hash('public',m.t)<>m.checksum then raise exception 'ROLLBACK_MISMATCH %',m.t; end if;
 end loop;
 insert into audit_log(actor_name,action,target,detail) values(session_user,'baseline.restore','2026-12-16',jsonb_build_object('archive',n));
end $$;
commit;
reset kpv.restore;