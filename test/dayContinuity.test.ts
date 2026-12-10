// A case cannot skip an operating date: the next date must not start until
// the earliest missing required date has been fully completed.
import { beforeEach, describe, expect, it } from "vitest";
import { TODAY, YESTERDAY, asManager, asStaff, call, freshApp } from "./helpers";
import { getStore } from "../src/store";

const DESK = "MM-D02";

beforeEach(freshApp);

function removeDay(date: string) {
  const db = (getStore({ DEMO_DATE: TODAY } as any) as any).db;
  db.deskDays = db.deskDays.filter((d: any) => !(d.desk_id === DESK && d.ledger_date === date));
  db.ledger = db.ledger.filter((r: any) => !(r.desk_id === DESK && r.ledger_date === date));
}

function createInvalidToday() {
  const db = (getStore({ DEMO_DATE: TODAY } as any) as any).db;
  const prior = db.deskDays.find((d: any) => d.desk_id === DESK && d.ledger_date < TODAY);
  db.deskDays.push({ ...prior, ledger_date: TODAY, status: "check_in", done_at: null, done_by: null });
  for (const row of db.ledger.filter((r: any) => r.desk_id === DESK && r.ledger_date === prior.ledger_date)) {
    db.ledger.push({ ...row, id: `${row.id}-invalid`, ledger_date: TODAY, stock_in: 4, retail_sale: 2, closing_qty: row.opening_qty + 2 });
  }
}

describe("required daily continuity", () => {
  it("refuses today's check-in when yesterday is entirely missing", async () => {
    const staff = await asStaff("B-MM");
    removeDay(YESTERDAY);

    const res = await call(staff, "POST", `/stock/desk/${DESK}/checkin`, { date: TODAY });

    expect(res.status).toBe(409);
    expect(res.json).toMatchObject({ code: "MISSING_PRIOR_DAY", missingDate: YESTERDAY });
    const db = (getStore({ DEMO_DATE: TODAY } as any) as any).db;
    expect(db.deskDays.some((d: any) => d.desk_id === DESK && d.ledger_date === TODAY)).toBe(false);
  });

  it("manager repair opens the missing day and resets the invalid later day", async () => {
    removeDay(YESTERDAY);
    createInvalidToday();
    const manager = await asManager("B-MM");

    const res = await call(manager, "POST", `/stock/desk/${DESK}/repair-missing`, { date: TODAY, reason: "9 Dec was missed" });

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ ok: true, missingDate: YESTERDAY, resetDates: [TODAY] });
    const db = (getStore({ DEMO_DATE: TODAY } as any) as any).db;
    expect(db.deskDays.find((d: any) => d.desk_id === DESK && d.ledger_date === YESTERDAY)?.status).toBe("opening");
    expect(db.ledger.filter((r: any) => r.desk_id === DESK && r.ledger_date === TODAY).every((r: any) => r.stock_in === 0 && r.retail_sale === 0)).toBe(true);
  });
});
