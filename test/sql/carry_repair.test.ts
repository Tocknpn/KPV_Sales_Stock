import { beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { freshDb } from './db';

let db: PGlite;

beforeEach(async () => {
  db = await freshDb({ withBase: true });
  await db.exec(`
    insert into master_sku (sku_id, name_en, category) values ('S1','Stock','Test');
    insert into desks (desk_id, branch_id, display_name) values ('D1','B-MM','Case');
    insert into desk_days (desk_id, ledger_date, branch_id, status) values
      ('D1','2026-12-01','B-MM','opening'), ('D1','2026-12-02','B-MM','opening');
    insert into daily_stock_ledger (ledger_date, desk_id, branch_id, sku_id, opening_qty, stock_in) values
      ('2026-12-01','D1','B-MM','S1',0,19), ('2026-12-02','D1','B-MM','S1',0,19);
    update desk_days set status = 'done' where desk_id = 'D1' and ledger_date = '2026-12-01';
  `);
});

describe('duplicate carry repair', () => {
  it('reports first, then changes only the exact duplicated carry row', async () => {
    const report = await db.query<any>(`select * from carry_duplicate_stock_in(false)`);
    expect(report.rows[0]).toMatchObject({ desk_id: 'D1', sku_id: 'S1', previous_closing: 19, applied: false });
    expect(new Date(report.rows[0].ledger_date).toISOString().slice(0, 10)).toBe('2026-12-02');
    await db.query(`select * from carry_duplicate_stock_in(true)`);
    const row = (await db.query<any>(`select opening_qty, stock_in from daily_stock_ledger where desk_id = 'D1' and ledger_date = '2026-12-02'`)).rows[0];
    expect(row).toEqual({ opening_qty: 19, stock_in: 0 });
  });
});
