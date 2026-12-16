-- Verify the file read back from disk, including duplicate rows and zeroes.
do $$
begin
 if not exists(select 1 from kpv_export where relation_name='manifest')
    or exists(table kpv_export except all table kpv_reloaded)
    or exists(table kpv_reloaded except all table kpv_export) then raise exception 'EXPORT_MISMATCH'; end if;
 perform set_config('kpv.verified_export',(select ns from kpv_archive_name),false);
end $$;