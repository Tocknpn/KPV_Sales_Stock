import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { freshDb } from "./db";

const resetSql = readFileSync(join(process.cwd(), "supabase/reset/20261210_keep_mm_cases_1_7_baseline.sql"), "utf8");

describe("10 December retain-cases baseline reset", () => {
  it("keeps only ຕູ້ 1–7, carries their latest SKU lists, and opens every balance at zero", async () => {
    const db = await freshDb({ withBase: true });
    await db.exec(`
      insert into master_sku (sku_id,name_en,category) values ('S1','One','Test'),('S2','Two','Test'),('S3','Three','Test');
      insert into desks (desk_id,branch_id,display_name) values
        ('D1','B-MM','ຕູ້ 1'),('D2','B-MM','ຕູ້ 2'),('D3','B-MM','ຕູ້ 3'),('D4','B-MM','ຕູ້ 4'),
        ('D5','B-MM','ຕູ້ 5'),('D6','B-MM','ຕູ້ 6'),('D7','B-MM','ຕູ້ 7'),('DROP','B-VTC','Other');
      insert into desk_days (desk_id,ledger_date,branch_id,status) values
        ('D1','2026-12-08','B-MM','opening'),('D1','2026-12-09','B-MM','opening'),
        ('D2','2026-12-09','B-MM','opening'),('D3','2026-12-09','B-MM','opening'),('D4','2026-12-09','B-MM','opening'),
        ('D5','2026-12-09','B-MM','opening'),('D6','2026-12-09','B-MM','opening'),('D7','2026-12-09','B-MM','opening'),
        ('DROP','2026-12-09','B-VTC','opening');
      insert into daily_stock_ledger (ledger_date,desk_id,branch_id,sku_id,opening_qty) values
        ('2026-12-08','D1','B-MM','S1',9),('2026-12-09','D1','B-MM','S2',4),
        ('2026-12-09','D2','B-MM','S1',2),('2026-12-09','D3','B-MM','S1',2),('2026-12-09','D4','B-MM','S1',2),
        ('2026-12-09','D5','B-MM','S1',2),('2026-12-09','D6','B-MM','S1',2),('2026-12-09','D7','B-MM','S1',2),
        ('2026-12-09','DROP','B-VTC','S3',8);
    `);
    await db.exec(resetSql);
    expect((await db.query(`select desk_id, display_name, sort_order from desks order by sort_order`)).rows).toHaveLength(7);
    expect((await db.query(`select count(*)::int as count from desks where desk_id = 'DROP'`)).rows[0]).toEqual({ count: 0 });
    expect((await db.query(`select desk_id, ledger_date::text, status from desk_days order by desk_id`)).rows).toHaveLength(7);
    expect((await db.query(`select desk_id, sku_id, opening_qty from daily_stock_ledger order by desk_id, sku_id`)).rows).toEqual([
      { desk_id: "D1", sku_id: "S2", opening_qty: 0 },
      { desk_id: "D2", sku_id: "S1", opening_qty: 0 }, { desk_id: "D3", sku_id: "S1", opening_qty: 0 },
      { desk_id: "D4", sku_id: "S1", opening_qty: 0 }, { desk_id: "D5", sku_id: "S1", opening_qty: 0 },
      { desk_id: "D6", sku_id: "S1", opening_qty: 0 }, { desk_id: "D7", sku_id: "S1", opening_qty: 0 },
    ]);
  });
});
