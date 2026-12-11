import { beforeEach, describe, expect, it } from "vitest";
import { LABELS, renderDailyStockPrint } from "../src/print/dailyStock";
import type { Labels } from "../src/print/dailyStock";
import { asAdmin, asStaff, call, freshApp, TODAY } from "./helpers";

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
    expect(response.text).toContain('class="stock-board dynamic"');
    expect(response.text).toContain('class="board-cell opening"');
    expect(response.text).toContain('class="board-cell stock-in"');
    expect(response.text).toContain('class="board-cell closing"');
    expect(response.text).toContain('class="download-pdf no-print"');
    expect(response.text).toContain("Download PDF");
    expect(response.text).toContain("Choose Save as PDF in the print dialog");
    expect(response.text).toContain("display: table-header-group");
    expect(response.text).toContain('class="print-group"');
    expect(response.text).toContain("pcs ·");
    expect(response.text).toContain('download-pdf');
  });

  // The sheet is printed, not screenshotted, so its pagination has to be real:
  // a row must never be cut in half and the headings must come back on every
  // page. These are the rules that make that true.
  it("prints as a paginated A4 sheet: rows never split, headings repeat", async () => {
    const staff = await asStaff("B-MM");
    const { text } = await call(staff, "GET", `/stock/desk/MM-D01/print?date=${TODAY}`);

    // A4 landscape in millimetres — the geometry the print engine paginates to.
    expect(text).toMatch(/@page\s*\{\s*size:\s*A4 landscape/);
    // The per-page number lives in the @page footer band, not the header: the
    // header is one element the print engine repeats, so a number there would be
    // identical on every page.
    expect(text).toContain("counter(page)");
    expect(text).toContain("counter(pages)");
    // Headings repeat on every page.
    expect(text).toContain("display: table-header-group");
    // The summary is the table's last row group, so it shares the final page
    // instead of being stranded on a nearly blank sheet of its own.
    expect(text).toContain('class="summary-row"');
    expect(text).not.toContain("<tfoot>");
    // No row and no cell may break across a page.
    expect(text).toContain("break-inside: avoid");
    expect(text).toContain("page-break-inside: avoid");
    // A group heading never strands at the foot of a page.
    expect(text).toContain("break-after: avoid");
    // Nothing inside a row may be a flex box: that is what let cells tear.
    expect(text).not.toMatch(/\.board-cell\s*\{[^}]*display:\s*flex/);
    expect(text).not.toMatch(/\.sku-cell\s*\{[^}]*display:\s*flex/);
    // No border-spacing rule: its sub-pixel rounding pushed rows onto the next page.
    expect(text).not.toMatch(/border-spacing\s*:/);
    // Screen actions never land on paper.
    expect(text).toContain("no-print");
    expect(text).toContain("@media print");
    expect(text).toMatch(/\.no-print\s*\{\s*display:\s*none\s*!important/);
  });

  it("repeats the case identity on every page", async () => {
    const staff = await asStaff("B-MM");
    const { text } = await call(staff, "GET", `/stock/desk/MM-D01/print?date=${TODAY}`);

    // The strip lives inside <thead>, so the browser repeats it per page.
    const thead = text.slice(text.indexOf("<thead>"), text.indexOf("</thead>"));
    expect(thead).toContain('class="strip"');
    expect(thead).toContain('class="strip-case"');
    expect(thead).toContain("Desk 01");
    expect(thead).toContain(TODAY);
    expect(thead).toContain("Morning Market");
    // The column headings are in the same repeated header block.
    expect(thead).toContain('<th class="sku">SKU</th>');
    expect(thead).toContain('<th class="close">Closing</th>');
    // The page number is NOT in the header — it is in the @page footer band.
    expect(thead).not.toContain("page-no");
    expect(text).toMatch(/@bottom-right\s*\{[^}]*counter\(page\)[^}]*counter\(pages\)/);
    // The footer also names the case, so a loose page can be re-filed.
    expect(text).toMatch(/@bottom-left\s*\{[^}]*Desk 01/);
  });

  // The SKU cell holds the product on one line and its size on the next, each
  // clamped with an ellipsis and the full text kept in title — a long Lao name
  // can neither push its numbers onto a second line nor be lost.
  it("fits a SKU name and its size in a fixed-width cell", async () => {
    const staff = await asStaff("B-MM");
    const { text } = await call(staff, "GET", `/stock/desk/MM-D01/print?date=${TODAY}`);

    expect(text).toContain('class="sku-name"');
    expect(text).toContain('class="sku-size"');
    expect(text).toContain("text-overflow: ellipsis");
    // Numbers are right-aligned and can never wrap onto a second line.
    expect(text).toMatch(/\.board-cell\s*\{[^}]*white-space:\s*nowrap/);
    expect(text).toContain("font-variant-numeric: tabular-nums");
    // A name that already ends in its size does not repeat it.
    expect(text).not.toContain(">ຄຳແທ່ງ 1 ບາດ<");
  });

  it("lays both stock-out modes out to fill the A4 content box exactly", async () => {
    const staff = await asStaff("B-MM");
    const dynamic = await call(staff, "GET", `/stock/desk/MM-D01/print?date=${TODAY}`);
    // dynamic: 76 (SKU) + 27x6 + 45 (Closing) = 283 mm
    expect(dynamic.text).toContain(".stock-board.dynamic .c-close { width: 45mm; }");
    expect((dynamic.text.match(/<col class="c-num">/g) ?? []).length).toBe(6);

    await call(await asAdmin(), "POST", "/settings/config", { stockOutMode: "single" });
    await call(staff, "POST", "/stock/desk/MM-D02/checkin", { date: TODAY });
    const single = await call(staff, "GET", `/stock/desk/MM-D02/print?date=${TODAY}`);
    // single: 76 (SKU) + 27x2 + 153 (Stock out + Closing) = 283 mm
    expect(single.text).toContain('class="stock-board single"');
    expect(single.text).toContain(".stock-board.single .c-close { width: 153mm; }");
    expect((single.text.match(/<col class="c-num">/g) ?? []).length).toBe(2);
  });

  it("puts the case name in the page footer without HTML entities", () => {
    // The footer text goes through CSS `content`, which is not HTML: escaping it
    // with the HTML escaper would print "&amp;" on every sheet of that case.
    const labels: Labels = LABELS.en;
    const sheet = renderDailyStockPrint({
      display_name: 'Desk A & B "Gold"',
      date: "2026-12-11",
      branch_name: "Morning Market",
      status: "check_in",
      lastActorName: "KookKik",
      stock_out_mode: "dynamic",
      rows: [],
      totals: { pcs: 0, baht: 0, gram: 0 },
    } as never);
    const footer = sheet.slice(sheet.indexOf("@bottom-left"), sheet.indexOf("@bottom-right"));
    expect(footer).toContain("Desk A & B");
    expect(footer).not.toContain("&amp;");
    expect(footer).not.toContain("&quot;");
    expect(labels.page).toBe("Page");
  });

  it("renders Lao report labels when the app language is Lao", async () => {
    const staff = await asStaff("B-MM");
    const response = await call(staff, "GET", `/stock/desk/MM-D01/print?date=${TODAY}&lang=lo`);

    expect(response.status).toBe(200);
    expect(response.text).toContain("ສະຕັອກປະຈຳວັນ");
    expect(response.text).toContain("ຍອດເປີດ");
    expect(response.text).toContain("ຍອດປິດ");
    expect(response.text).toContain("ໜ້າ");
    expect(response.text).toContain("ລາຍເຊັນ");
    expect(response.text).toContain("ດາວໂຫຼດ PDF");
  });
});
