import {it,expect} from 'vitest';
import {freshDb,asActor} from './db';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
const preview=join(process.cwd(),'.wrangler','dec16-preview.sql');
const sql=(name:string)=>readFileSync(join(process.cwd(),'supabase','reset',`dec16-${name}.sql`),'utf8');
it.runIf(existsSync(preview))('rehearses private workbook with verified archive and protected apply',async()=>{
 const db=await freshDb({withBase:true,withRoles:true});
 try {
 await db.exec(`insert into desks(desk_id,branch_id,display_name) select 'MM-D0'||i,'B-MM','case'||i from generate_series(1,7) i;
 update sku_unit set gram_value=case unit when 'ບາດ' then 15 when 'ສະຫຼຶງ' then 3.75 when 'ຫຸນ' then 0.375 else gram_value end;
 insert into staff_accounts(id,display_name,role,pin_hash) values('00000000-0000-4000-8000-000000000001','test','admin','test');
 insert into staff_accounts(display_name,role,branch_id,pin_hash) values('cashier','staff','B-MM','test');
 insert into staff_main_case(staff_id,desk_id) select id,'MM-D01' from staff_accounts where role='staff';`);
 await db.exec(readFileSync(preview,'utf8'));
 await db.exec(`insert into sku_type(type_id,name_en,name_lo) select 'OLD',category,category from kpv_source where desk='MM-D01' and line=20;
 insert into sku_weight(weight_id,name_en,unit,qty,gram_value) values('OLD','0.5 ບາດ','ບາດ',0.5,7.622);
 insert into master_sku(sku_id,name_en,category,type_id,weight_id) select x,name,category,'OLD','OLD' from kpv_source cross join unnest(array['A','B']) x where desk='MM-D01' and line=20;
 insert into replenishment_rule(scope,scope_key,branch_id,min_qty) values('sku','A','B-MM',0),('sku','B','B-MM',20);
 insert into desk_days(desk_id,branch_id,ledger_date,status) values('MM-D01','B-MM','2026-12-15','opening');
 insert into daily_stock_ledger(desk_id,branch_id,ledger_date,sku_id,opening_qty) values('MM-D01','B-MM','2026-12-15','A',8);
 update desk_days set status='done',done_at=now();
 delete from kpv_review; insert into kpv_review select * from kpv_matches;`);
 await expect(db.exec(sql('archive'))).rejects.toThrow(/REVIEW_AMBIGUOUS/);
 await db.exec(`rollback; insert into kpv_resolution(sku,chosen_id) select sku,'A' from kpv_review where candidates>1`);
 await db.exec(sql('archive'));
 await db.exec(sql('export'));
 await expect(db.exec(sql('verify'))).rejects.toThrow(/EXPORT_MISMATCH/);
 await db.exec(`insert into kpv_reloaded select * from kpv_export`);
 await db.exec(sql('verify'));
 await expect(db.exec(sql('apply'))).rejects.toThrow(/CONFIRMATION_REQUIRED/);
 await db.exec(`rollback; set kpv.confirm='RESET BASELINE 2026-12-16';`);
 await db.exec(`update kpv_resolution set chosen_id='B'`);
 await expect(db.exec(sql('apply'))).rejects.toThrow(/STALE_PREVIEW/);
 await db.exec(`rollback; update kpv_resolution set chosen_id='A'`);
 await db.exec(sql('apply'));
 expect((await db.query(`select count(*)::int n,sum(opening_qty)::int pcs from daily_stock_ledger`)).rows).toEqual([{n:216,pcs:5077}]);
 expect((await db.query('select * from staff_main_case')).rows).toHaveLength(1);
 expect((await db.query(`select min_qty from replenishment_rule where scope_key=(select sku from kpv_source where desk='MM-D01' and line=20)`)).rows).toEqual([{min_qty:0}]);
 expect((await db.query(`select count(*)::int n from replenishment_rule where min_qty=1`)).rows).toEqual([{n:214}]);
 await db.exec('begin');
 await asActor(db,'00000000-0000-4000-8000-000000000001');
 const res=await db.query<{v:string}>(`select kpv_conversion(16,4,10,null,null)->>'version' v`);
 await db.query(`select kpv_conversion(16,4,10,$1,'UPDATE WEIGHT CONVERSION')`,[res.rows[0].v]);
 expect((await db.query(`select gram_value::float as g from sku_unit where unit='ຫຸນ'`)).rows).toEqual([{g:0.4}]);
 await db.exec(`rollback; select set_config('kpv.restore','RESTORE '||ns,false) from kpv_archive_name`);
 await db.exec(sql('restore'));
 expect((await db.query('select sku_id,closing_qty from daily_stock_ledger')).rows).toEqual([{sku_id:'A',closing_qty:8}]);
 expect((await db.query('select * from staff_main_case')).rows).toHaveLength(1);
 } finally {await db.close()}
},90000);
it('supports company days, permits separate withdraw, and rejects legacy entry', async()=>{
 const db=await freshDb({withBase:true});
 try {
 await db.exec(`update system_config set stock_out_mode='company';
 insert into desks(desk_id,branch_id,display_name) values('K','B-MM','K');
 insert into master_sku(sku_id,name_en,category) values('Q','Q','test');
 insert into desk_days(desk_id,branch_id,ledger_date,status) values('K','B-MM','2026-12-16','opening');
 insert into daily_stock_ledger(desk_id,branch_id,sku_id,ledger_date,opening_qty,stock_in,stock_out_single,withdraw) values('K','B-MM','Q','2026-12-16',10,5,3,2);`);
 expect((await db.query('select closing_qty from daily_stock_ledger')).rows).toEqual([{closing_qty:10}]);
 await expect(db.exec('update daily_stock_ledger set retail_sale=1')).rejects.toThrow(/COMPANY_FIELDS/);
 } finally {await db.close()}
},60000);