import { describe, expect, it } from "vitest";
// @ts-expect-error plain browser ES module without types
import { changesForFields, restoreStoredRows } from "../public/js/views/day/changes.js";

const stored = new Map([
  ["GB-001", { sku_id: "GB-001", stock_in: 1, retail_sale: 2, wholesale: 0, opening_qty: 10 }],
  ["GB-002", { sku_id: "GB-002", stock_in: 0, retail_sale: 0, wholesale: 1, opening_qty: 5 }],
]);

describe("day draft changes", () => {
  it("builds compare-and-set changes only for edited Close Day grid fields", () => {
    const rows = [
      { ...stored.get("GB-001"), stock_in: 4, retail_sale: 2, opening_qty: 99 },
      { ...stored.get("GB-002"), wholesale: 3 },
    ];

    expect(changesForFields(rows, stored, ["stock_in", "retail_sale", "wholesale"])).toEqual([
      { sku_id: "GB-001", field: "stock_in", from: 1, to: 4 },
      { sku_id: "GB-002", field: "wholesale", from: 1, to: 3 },
    ]);
  });

  it("restores fresh row copies from the server snapshot when draft changes are discarded", () => {
    const rows = [{ ...stored.get("GB-001"), stock_in: 7 }, { ...stored.get("GB-002"), retail_sale: 8 }];

    const restored = restoreStoredRows(rows, stored);

    expect(restored).toEqual([...stored.values()]);
    expect(restored[0]).not.toBe(stored.get("GB-001"));
  });
});
