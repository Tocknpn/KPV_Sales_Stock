import { describe, expect, it } from "vitest";
import { freshDb } from "./db";

describe("baseline reset opening count", () => {
  it("keeps each case's latest SKU list but starts every opening balance at zero", async () => {
    const db = await freshDb({ withBase: true });
    await db.exec(`
      insert into master_sku (sku_id,name_en,category) values ('S1','One','Test'),('S2','Two','Test');
      insert into desks (desk_id,branch_id,display_name) values ('D1','B-MM','One'),('D2','B-MM','Two');
      insert into desk_days (desk_id,ledger_date,branch_id,status) values
        ('D1','2026-12-07','B-MM','opening'), ('D2','2026-12-07','B-MM','opening');
      insert into daily_stock_ledger (ledger_date,desk_id,branch_id,sku_id,opening_qty) values
        ('2026-12-07','D1','B-MM','S1',9), ('2026-12-07','D2','B-MM','S2',4);
      update desk_days set status = 'done' where desk_id = 'D1';
      select reset_baseline_apply('2026-12-08', 'RESET BASELINE 2026-12-08');
    `);
    expect((await db.query(`select desk_id, ledger_date::text, status from desk_days order by desk_id`)).rows).toEqual([
      { desk_id: "D1", ledger_date: "2026-12-08", status: "opening" },
      { desk_id: "D2", ledger_date: "2026-12-08", status: "opening" },
    ]);
    expect((await db.query(`select desk_id, sku_id, opening_qty, closing_qty from daily_stock_ledger order by desk_id`)).rows).toEqual([
      { desk_id: "D1", sku_id: "S1", opening_qty: 0, closing_qty: 0 },
      { desk_id: "D2", sku_id: "S2", opening_qty: 0, closing_qty: 0 },
    ]);
  });
});
