// "Opening status only happens when the user confirms" (decided 2026-12-01).
// Before: tapping ① on 1 Dec inserted an `opening` day at once. Leaving without
// ✓ left an empty day behind that blocked the earlier dates (LATER_DAY_EXISTS)
// and every later one (EARLIER_DAY_OPEN) — a dead loop with no way out.
//   MM-D02  done on the three days before today, not started today
//   VTC-D01 done, done, check_in: the shape a stray day leaves behind
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_STAFF } from "../src/demoData";
import { reopenPlan } from "../src/routes/stock";
import { getStore } from "../src/store";
import { TODAY, YESTERDAY, asStaff, call, freshApp } from "./helpers";
// @ts-expect-error plain browser ES module without types
import { detailDate } from "../public/js/views/stock.js";

beforeEach(freshApp);

const DESK = "MM-D02";
// The old rollback of checkInDesk: a day inserted with status `opening` and its
// rows carried from the previous day — what a mis-tapped ① left in the database.
// Its rows are then zeroed, as an untouched day really is (nothing typed, the
// stock still on the case). A test needs that shape to check the way out; the
// app itself no longer creates one.
function strayOpeningDay(deskId: string, date: string) {
  const store = getStore({ DEMO_DATE: TODAY } as any) as any;
  const template = store.db.deskDays.find((d: any) => d.desk_id === deskId);
  store.db.deskDays.push({ ...template, ledger_date: date, status: "opening", done_by: null, done_at: null });
  // Rows of an untouched day: every movement zero, no count, nothing hidden.
  for (const row of store.db.ledger.filter((r: any) => r.desk_id === deskId && r.ledger_date === date)) {
    Object.assign(row, { opening_qty: 0, stock_in: 0, transfer_in: 0, retail_sale: 0, wholesale: 0, transfer_out: 0, destock: 0, withdraw: 0, move: 0, stock_out_single: 0, move_qty: 0, stock_out: 0, closing_qty: 0, counted_qty: null, counted_note: null, excluded: false, performed_by: DEMO_STAFF["B-MM"] });
    if (!row.sku_id) Object.assign(row, { sku_id: "NK-011" });
  }
  return store;
}
const discard = (s: any, deskId: string, date: string) => call(s, "POST", `/stock/desk/${deskId}/discard`, { date });
const statusOn = async (s: any, deskId: string, date: string) => (await call(s, "GET", `/stock/desk/${deskId}?date=${date}`)).json.status;
const detailOf = async (s: any, date = TODAY) => (await call(s, "GET", `/stock/desk/${DESK}?date=${date}`)).json;
const draftOf = (s: any, date = TODAY) => call(s, "POST", `/stock/desk/${DESK}/checkin`, { date, draft: true });
const checkin = (s: any, date = TODAY) => call(s, "POST", `/stock/desk/${DESK}/checkin`, { date });

describe("① a draft writes nothing", () => {
  it("the untouched current day preview carries only yesterday's closing", async () => {
    const staff = await asStaff("B-MM");
    const yesterday = await detailOf(staff, YESTERDAY);
    const preview = await detailOf(staff, TODAY);

    expect(preview.status).toBe("not_started");
    for (const row of preview.rows) {
      const prior = yesterday.rows.find((item: any) => item.sku_id === row.sku_id);
      expect(row.opening_qty).toBe(prior.closing_qty);
      expect(row.stock_in + row.retail_sale + row.wholesale + row.destock + (row.withdraw ?? 0)).toBe(0);
      expect(row.closing_qty).toBe(row.opening_qty);
    }
    expect(await statusOn(staff, DESK, TODAY)).toBe("not_started");
  });

  it("uses the current date for an untouched current-day view but latest for an old date", () => {
    expect(detailDate({ status: "not_started" }, true, TODAY, TODAY)).toBe(TODAY);
    expect(detailDate({ status: "not_started" }, true, YESTERDAY, TODAY)).toBe("latest");
  });

  it("the draft is what the confirm would open, and no day is recorded", async () => {
    const staff = await asStaff("B-MM");
    const yesterday = await detailOf(staff, YESTERDAY);
    const res = await draftOf(staff);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ ok: true, draft: true });
    expect(res.json.alreadyCheckedIn).toBeUndefined();
    // Yesterday's closing, reviewed as today's opening: one draft row per SKU
    // that day carried (what the confirm will create).
    expect(res.json.detail.status).toBe("opening");
    const carried = yesterday.rows.filter((r: any) => !r.excluded).map((r: any) => r.sku_id).sort();
    expect(res.json.detail.rows.map((r: any) => r.sku_id).sort()).toEqual(carried);
    // A preview carries only yesterday's closing as today's opening. Yesterday's
    // movements must not appear as if staff typed them today.
    for (const row of res.json.detail.rows) {
      expect(row.before_start_stock_in ?? 0).toBe(0);
      expect(row.stock_in).toBe(0);
      expect(row.retail_sale + row.wholesale + row.destock + (row.withdraw ?? 0)).toBe(0);
      expect(row.closing_qty).toBe(row.opening_qty);
    }
    // Nothing was written: the date is still not started.
    expect(await statusOn(staff, DESK, TODAY)).toBe("not_started");
  });

  it("a draft is repeatable and never blocked by an earlier draft", async () => {
    const staff = await asStaff("B-MM");
    await draftOf(staff);
    const again = await draftOf(staff);
    expect(again.status).toBe(200);
    expect(again.json.draft).toBe(true);
  });

  it("a draft is still refused while an earlier day is not Done", async () => {
    // VTC-D01 left yesterday unfinished: its ① must explain, not open a draft.
    const staff = await asStaff("B-VTC");
    const res = await call(staff, "POST", "/stock/desk/VTC-D01/checkin", { date: TODAY, draft: true });
    expect(res.status).toBe(409);
    expect(res.json.code).toBe("EARLIER_DAY_OPEN");
    expect(res.json.openDate).toBe(YESTERDAY);
  });

  it("a draft, then ✓ confirm, is the only thing that creates the day", async () => {
    const staff = await asStaff("B-MM");
    await draftOf(staff);
    expect(await statusOn(staff, DESK, TODAY)).toBe("not_started");
    // ✓ on the draft screen: the real check-in, then the move to selling.
    expect((await checkin(staff)).status).toBe(200);
    expect((await call(staff, "POST", `/stock/desk/${DESK}/transition`, { date: TODAY, toStatus: "check_in" })).status).toBe(200);
    const detail = await detailOf(staff);
    expect(detail.status).toBe("check_in");
    expect(detail.rows.length).toBeGreaterThan(0);
  });
});

describe("the dead loop of 2026-12-01 cannot happen any more", () => {
  // VTC-D01 already sits on an unfinished day (check_in yesterday). A day for
  // today was also checked in by mistake, with nothing typed: the stray `opening`
  // day that used to make both the earlier and the later dates impossible.
  async function mistakenDay() {
    const staff = await asStaff("B-VTC");
    strayOpeningDay("VTC-D01", TODAY);
    expect(await statusOn(staff, "VTC-D01", TODAY)).toBe("opening");
    return staff;
  }

  it("an empty opening day can be discarded, and the date is free again", async () => {
    const staff = await mistakenDay();
    // The unfinished earlier day wins over the stray later record: no later
    // workflow may continue until the earlier day is finished.
    const blocked = await call(staff, "POST", "/stock/desk/VTC-D01/checkin", { date: TODAY });
    expect({ status: blocked.status, code: blocked.json?.code, openDate: blocked.json?.openDate }).toEqual({ status: 409, code: "EARLIER_DAY_OPEN", openDate: YESTERDAY });
    const res = await discard(staff, "VTC-D01", TODAY);
    expect({ status: res.status, body: res.json }).toEqual({ status: 200, body: { ok: true } });
    expect(await statusOn(staff, "VTC-D01", TODAY)).toBe("not_started");
    // The earlier day is what is left to finish — no stray day in the way.
    expect((await call(staff, "POST", "/stock/desk/VTC-D01/checkin", { date: TODAY })).json).toMatchObject({
      code: "EARLIER_DAY_OPEN",
      openDate: YESTERDAY,
    });
    expect(await statusOn(staff, "VTC-D01", YESTERDAY)).toBe("check_in");
  });

  it("a day with a typed number cannot be discarded — it must be finished", async () => {
    const staff = await mistakenDay();
    // First finish yesterday, so today is the day in progress.
    expect((await call(staff, "POST", "/stock/desk/VTC-D01/close", { date: YESTERDAY })).status).toBe(200);
    const typed = await call(staff, "POST", "/stock/desk/VTC-D01/entries", { date: TODAY, changes: [{ sku_id: "BR-021", field: "before_start_stock_in", to: 3 }] });
    expect({ status: typed.status, code: typed.json?.code }).toEqual({ status: 200, code: undefined });
    const res = await discard(staff, "VTC-D01", TODAY);
    expect(res.status).toBe(409);
    expect(res.json.code).toBe("DAY_HAS_ENTRIES");
    expect(await statusOn(staff, "VTC-D01", TODAY)).toBe("opening"); // untouched
  });

  it("discard on a date with no day answers NOT_FOUND", async () => {
    const staff = await asStaff("B-MM");
    const res = await discard(staff, DESK, TODAY);
    expect(res.status).toBe(404);
    expect(res.json.code).toBe("NOT_FOUND");
  });

  it("only an `opening` day can be discarded", async () => {
    // MM-D01 is in check_in today: it holds work and is not a stray draft.
    const staff = await asStaff("B-MM");
    const res = await discard(staff, "MM-D01", TODAY);
    expect(res.status).toBe(409);
    expect(res.json.code).toBe("BAD_TRANSITION");
  });
});

describe("which later days a reopen clears first (reopenPlan)", () => {
  it("an empty opening day is discarded; work and Done days are kept", () => {
    const plan = reopenPlan([
      { ledger_date: "2026-11-28", status: "opening" },
      { ledger_date: "2026-11-29", status: "check_in" },
      { ledger_date: "2026-11-30", status: "opening" },
      { ledger_date: "2026-12-01", status: "done" },
    ]);
    expect(plan).toEqual([
      { date: "2026-11-28", move: "discard" },
      { date: "2026-11-29", move: "keep" },
      { date: "2026-11-30", move: "discard" },
      { date: "2026-12-01", move: "keep" },
    ]);
  });
});
