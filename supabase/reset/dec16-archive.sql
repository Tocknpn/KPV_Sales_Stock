-- Database owner only, same session as the reviewed preview. Never include account data.
begin;
do $$begin
 if current_user not in ('postgres','supabase_admin') then raise exception 'OWNER_REQUIRED'; end if;
 if exists(select 1 from kpv_plan where decision='REVIEW') then raise exception 'REVIEW_AMBIGUOUS'; end if;
end$$;
create temporary table kpv_archive_name as select 'kpv_dec16_'||to_char(clock_timestamp(),'YYYYMMDD_HH24MISS_US') as ns;
create function pg_temp.inventory_hash(ns text,t text) returns text language plpgsql as $$
declare result text;
begin
 execute format('select md5(coalesce(string_agg(d,'''' order by d),'''')) from (select md5(to_jsonb(r)::text) d from %I.%I r) z',ns,t) into result;
 return result;
end $$;
do $$
declare n text:=(select ns from kpv_archive_name); t text; a bigint; b bigint; h text;
begin
 execute format('create schema %I',n);
 execute format('revoke all on schema %I from public,anon,authenticated,service_role',n);
 execute format('create table %I.manifest(t text primary key, rows bigint, checksum text)',n);
 execute format('create table %I.reviewed_plan as table kpv_plan',n);
 execute format('create table %I.reviewed_source as table kpv_source',n);
 foreach t in array array['desks','desk_assignment','staff_main_case','sku_unit','sku_type','sku_weight','master_sku','branch_sku','replenishment_rule','system_config','desk_days','daily_stock_ledger','transfers','documents','document_rows'] loop
   execute format('lock table public.%I in share mode',t);
   execute format('create table %I.%I as table public.%I',n,t,t);
   execute format('select count(*) from public.%I',t) into a;
   execute format('select count(*) from %I.%I',n,t) into b;
   h:=pg_temp.inventory_hash('public',t);
   if a<>b or h<>pg_temp.inventory_hash(n,t) then raise exception 'ARCHIVE_MISMATCH %',t; end if;
   execute format('insert into %I.manifest values ($1,$2,$3)',n) using t,a,h;
 end loop;
 execute format('revoke all on all tables in schema %I from public,anon,authenticated,service_role',n);
end $$;
commit;
select ns as schema_to_export from kpv_archive_name;