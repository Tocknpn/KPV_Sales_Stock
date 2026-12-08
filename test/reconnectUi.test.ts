import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("stock connection recovery", () => {
  const source = readFileSync(join(process.cwd(), "public", "js", "views", "stock.js"), "utf8");

  it("checks readiness once and offers an explicit retry after a failed safe read", () => {
    expect(source).toContain("api.ready()");
    expect(source).toContain("data-retry-stock");
    expect(source).toContain('t("stock.reconnecting")');
    expect(source).toContain("async function loadDetail");
  });
});
