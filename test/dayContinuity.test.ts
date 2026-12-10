// A case cannot skip an operating date: the next date must not start until
// the earliest missing required date has been fully completed.
import { beforeEach, describe, expect, it } from "vitest";
import { TODAY, YESTERDAY, asStaff, call, freshApp } from "./helpers";
import { getStore } from "../src/store";

const DESK = "MM-D02";

beforeEach(freshApp);

function removeDay(date: string) {
  const db = (getStore({ DEMO_DATE: TODAY } as any) as any).db;
  db.deskDays = db.deskDays.filter((d: any) => !(d.desk_id === DESK && d.ledger_date === date));
  db.ledger = db.ledger.filter((r: any) => !(r.desk_id === DESK && r.ledger_date === date));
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
});
