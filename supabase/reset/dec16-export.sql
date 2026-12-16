-- Export as UTF-8 CSV with psql's client-side copy. No credentials or account table.
create temp table kpv_export (relation_name text not null, payload jsonb not null);
do $$
declare n text:=(select ns from kpv_archive_name); t text;
begin
 for t in execute format('select t from %I.manifest union all select unnest(array[''manifest'',''reviewed_source'',''reviewed_plan''])',n) loop
   execute format('insert into kpv_export select $1,to_jsonb(r) from %I.%I r',n,t) using t;
 end loop;
end $$;
create temp table kpv_reloaded (like kpv_export);