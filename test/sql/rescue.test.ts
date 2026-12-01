// supabase/rescue_2026-12-01.sql: the repair for the empty `opening` day a
// mis-tapped ① left behind (the 2026-12-01 dead loop). It must remove exactly
// that day and refuse anything that holds work. Runs against the real schema;
// test/sql/rescue_2026-12-01.sql is the same script with these desk codes.
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, asActor } from "./db";

let db: PGlite;
const D27 = "2026-11-27";
const D28 = "2026-11-28";
const D29 = "2026-11-29";
const D01 = "2026-12-01";
const ACTOR = "11111111-1111-1111-1111-111111111111";
const rescueSql = () => readFileSync(join(process.cwd(), "test", "sql", "rescue_2026-12-01.sql"), "utf8");

async function openDay(desk: string, date: string, status: string, opening = 5) {
  // Inserted as `opening` then moved on: the schema's DAY_LOCKED trigger refuses
  // ledger writes on a day that is already Done.
  await db.query(`insert into desk_days (desk_id, ledger_date, branch_id, status) values ($1,$2,'B-MM','opening')`, [desk, date]);
  await db.query(`insert into daily_stock_ledger (ledger_date, desk_id, branch_id, sku_id, opening_qty) values ($1,$2,'B-MM','S1',$3)`, [date, desk, opening]);
  if (status !== "opening") await db.query(`update desk_days set status = $3 where desk_id = $1 and ledger_date = $2`, [desk, date, status]);
}
const days = async (desk: string) =>
  (await db.query<any>(`select ledger_date::text as ledger_date, status from desk_days where desk_id = $1 order by ledger_date`, [desk])).rows;
const rows = async (desk: string, date: string) =>
  (await db.query<any>(`select count(*)::int as n from daily_stock_ledger where desk_id = $1 and ledger_date = $2`, [desk, date])).rows[0].n;

beforeEach(async () => {
  db = await freshDb({ withBase: true });
  await db.exec(`insert into master_sku (sku_id, name_en, category) values ('S1','Test','Rings')`);
  await db.query(`insert into staff_accounts (id, display_name, pin_hash, role) values ($1,'Tester','x','admin')`, [ACTOR]);
  await asActor(db, ACTOR);
  await db.exec(`insert into desks (desk_id, branch_id, display_name) values ('MM-D01','B-MM','x'), ('MM-D02','B-MM','y')`);
});

describe("rescue: the stray empty opening day on 1 Dec", () => {
  it("removes it on both cases, and the 27/28/29 history is untouched", async () => {
    for (const desk of ["MM-D01", "MM-D02"]) {
      for (const d of [D27, D28, D29]) await openDay(desk, d, "done");
      await openDay(desk, D01, "opening", 0); // the mis-tap: zero, nothing typed
    }
    await db.exec(rescueSql());
    for (const desk of ["MM-D01", "MM-D02"]) {
      expect(await days(desk)).toEqual([
        { ledger_date: D27, status: "done" },
        { ledger_date: D28, status: "done" },
        { ledger_date: D29, status: "done" },
      ]);
      expect(await rows(desk, D01)).toBe(0);
    }
  });

  it("is safe to run twice", async () => {
    await openDay("MM-D01", D01, "opening", 0);
    await db.exec(rescueSql());
    await db.exec(rescueSql());
    expect(await days("MM-D01")).toEqual([]);
  });

  it("refuses a day that has a typed number, and changes nothing", async () => {
    await openDay("MM-D01", D01, "opening", 0);
    await db.query(`update daily_stock_ledger set stock_in = 2 where desk_id = 'MM-D01' and ledger_date = $1`, [D01]);
    await expect(db.exec(rescueSql())).rejects.toThrow(/typed numbers/);
    expect((await days("MM-D01")).map((d) => [d.ledger_date, d.status])).toEqual([[D01, "opening"]]);
    expect(await rows("MM-D01", D01)).toBe(1);
  });

  it("refuses a day that is no longer opening", async () => {
    await openDay("MM-D01", D01, "done");
    await expect(db.exec(rescueSql())).rejects.toThrow(/not opening/);
    expect(await rows("MM-D01", D01)).toBe(1);
  });
});
