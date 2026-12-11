import { beforeEach, describe, expect, it } from "vitest";
import { asStaff, call, freshApp, TODAY } from "./helpers";

beforeEach(freshApp);

describe("daily stock print", () => {
  it("renders a case snapshot with its grid and physical-stock summary", async () => {
    const staff = await asStaff("B-MM");
    const response = await call(staff, "GET", `/stock/desk/MM-D01/print?date=${TODAY}`);

    expect(response.status).toBe(200);
    expect(response.text).toContain("Daily Stock");
    expect(response.text).toContain("Desk 01");
    expect(response.text).toContain(TODAY);
    expect(response.text).toContain("Opening");
    expect(response.text).toContain("Stock-in");
    expect(response.text).toContain("Summary");
    expect(response.text).toContain("Total SKUs");
    expect(response.text).toContain("Total grams");
    expect(response.text).toContain("Total Baht weight");
    expect(response.text).toContain('class="stock-board"');
    expect(response.text).toContain('class="board-cell opening"');
    expect(response.text).toContain('class="board-cell stock-in"');
    expect(response.text).toContain('class="board-cell closing"');
    expect(response.text).toContain("display:table-header-group");
    expect(response.text).toContain('class="print-group"');
    expect(response.text).toContain("pcs ·");
  });

  it("renders Lao report labels when the app language is Lao", async () => {
    const staff = await asStaff("B-MM");
    const response = await call(staff, "GET", `/stock/desk/MM-D01/print?date=${TODAY}&lang=lo`);

    expect(response.status).toBe(200);
    expect(response.text).toContain("ສະຕັອກປະຈຳວັນ");
    expect(response.text).toContain("ຍອດເປີດ");
    expect(response.text).toContain("ຍອດປິດ");
  });
});
