import { describe, expect, it } from "vitest";
// @ts-expect-error plain browser ES module without types
import { isSeparatePrintTab } from "../public/js/api.js";

describe("print tab safety", () => {
  it("refuses the current app window as a print target", () => {
    const current = {};
    expect(isSeparatePrintTab(current, current)).toBe(false);
    expect(isSeparatePrintTab(null, current)).toBe(false);
    expect(isSeparatePrintTab({ closed: true }, current)).toBe(false);
    expect(isSeparatePrintTab({ closed: false }, current)).toBe(true);
  });
});
