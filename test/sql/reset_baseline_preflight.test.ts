import { beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { freshDb } from './db';

let db: PGlite;
beforeEach(async () => {
  db = await freshDb({ withBase: true });
  await db.exec(`
    insert into master_sku (sku_id,name_en,category) values ('S1','Stock','Test');
    insert into desks (desk_id,branch_id,display_name) values ('D1','B-MM','Case 1'),('D2','B-MM','Case 2');
    insert into desk_days (desk_id,ledger_date,branch_id,status) values ('D1','2026-12-01','B-MM','opening');
    insert into daily_stock_ledger (ledger_date,desk_id,branch_id,sku_id,opening_qty,stock_in,counted_qty) values ('2026-12-01','D1','B-MM','S1',0,4,3);
    update desk_days set status='done' where desk_id='D1';
  `);
}, 90_000);

describe('reset baseline preflight', () => {
  it('lists each case’s latest SKU but deliberately resets every opening to zero', async () => {
    const rows = (await db.query<any>('select * from reset_baseline_preflight()')).rows;
    expect(rows.find((r: any) => r.desk_id === 'D1')).toMatchObject({ sku_id: 'S1', baseline_qty: 0, issue: null });
    expect(rows.find((r: any) => r.desk_id === 'D2')).toMatchObject({ sku_id: null, baseline_qty: 0, issue: null });
  });
});
