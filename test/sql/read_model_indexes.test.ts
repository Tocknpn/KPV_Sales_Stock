import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb } from "./db";

let db: PGlite;
// The full suite creates several PGlite databases concurrently on Windows.
// Loading all historic migrations can legitimately exceed Vitest's 30 s hook
// default under that contention, while the migration itself is quick.
beforeEach(async () => { db = await freshDb({ withBase: true }); }, 90_000);

describe("stock read indexes", () => {
  it("installs the composite indexes used by case/date and transfer filters", async () => {
    const rows = (await db.query<{ indexname: string }>(`
      select indexname from pg_indexes
      where schemaname = 'public' and indexname in (
        'idx_desk_days_desk_date_desc', 'idx_desk_days_branch_status_date',
        'idx_ledger_desk_date_sku', 'idx_transfers_to_status_sent',
        'idx_transfers_from_status_sent'
      )
    `)).rows.map((r) => r.indexname).sort();
    expect(rows).toEqual([
      'idx_desk_days_branch_status_date', 'idx_desk_days_desk_date_desc',
      'idx_ledger_desk_date_sku', 'idx_transfers_from_status_sent',
      'idx_transfers_to_status_sent',
    ]);
  });
});
