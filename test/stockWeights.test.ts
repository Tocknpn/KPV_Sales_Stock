import { expect, it } from "vitest";
// @ts-expect-error plain browser ES module without types
import { fmtBaht, fmtGram } from "../public/js/util.js";

it("keeps meaningful Baht decimals without padding", () => {
  expect(fmtBaht(90, 3)).toBe("90");
  expect(fmtBaht(536.25, 3)).toBe("536.25");
  expect(fmtBaht(328.125, 3)).toBe("328.125");
});

it("rounds gram totals to at most one decimal", () => {
  expect(fmtGram(5820)).toBe("5,820");
  expect(fmtGram(4921.875)).toBe("4,921.9");
  expect(fmtGram(1886.25)).toBe("1,886.3");
  expect(fmtGram(8043.72)).toBe("8,043.7");
});