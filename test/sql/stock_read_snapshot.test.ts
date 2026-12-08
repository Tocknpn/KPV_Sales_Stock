import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb } from "./db";

let db: PGlite;
beforeEach(async () => { db = await freshDb({ withBase: true }); }, 90_000);

describe("stock read snapshot RPC", () => {
  it("returns a single screen payload with cards and detail inputs", async () => {
    const row = (await db.query<{ stock_read_snapshot: any }>(`
      select stock_read_snapshot('cards', 'B-MM', null, '2026-12-08', '2026-12-08', null)
    `)).rows[0].stock_read_snapshot;
    expect(row).toMatchObject({
      desks: expect.any(Array), skus: expect.any(Array), days: expect.any(Array),
      ledgerRows: expect.any(Array), transfers: expect.any(Array), closedDays: expect.any(Array),
    });
  });
});
