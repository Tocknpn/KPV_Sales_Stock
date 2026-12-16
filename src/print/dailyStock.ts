// Printable daily stock sheet — one case, one day.
//
// This page exists to be PRINTED (Print / Save as PDF), not screenshotted. It is
// laid out in millimetres against a real `@page` box so the browser's own
// pagination does the work: a row can never be sliced in half, the column
// headings repeat on every page, and every page identifies its case, date and
// page number (a loose sheet can be read and re-filed on its own).
//
// Rules the layout keeps:
//   - no flex/grid INSIDE a table row (a flex child is what lets a cell tear
//     across a page break); cells are block boxes with a fixed line height
//   - no `border-spacing` and no rounded/shadowed cells — accumulated sub-pixel
//     rounding is what pushes a row onto the next page for nothing
//   - column widths are mm in a <colgroup> and add up to the page content box
//   - SKU name: product on line 1, size on line 2; both clamped with an
//     ellipsis and the full text kept in `title`; numbers never wrap
//   - the summary is a <tfoot> block that breaks only when it truly does not fit
type PrintedRow = { sku_id: string; name_en: string; name_lo: string | null; weight_name: string | null; type_label?: string; type_order?: number | ""; closing_baht?: number; opening_qty: number; before_start_stock_in?: number; stock_in: number; retail_sale: number; wholesale: number; destock: number; withdraw: number; stock_out_single?: number; closing_qty: number };
export type DailyStockPrint = { display_name: string; date: string; branch_name: string; status: string; lastActorName: string | null; stock_out_mode: "dynamic" | "single" | "company"; rows: (PrintedRow & {closing_gram?:number; baht_weight?:number|null; detail?:string|null})[]; totals: { pcs: number; baht: number; gram: number }; lang?: "lo" | "en" };

export type Labels = {
  title: string; case: string; date: string; branch: string; status: string; staff: string; sku: string; opening: string;
  stockIn: string; retail: string; wholesale: string; returned: string; withdraw: string; closing: string; summary: string;
  totalSkus: string; groupPieces: string; pieces: string; grams: string; baht: string; single: string; page: string; signature: string; print: string; downloadPdf: string; downloadHelp: string;
};

export const LABELS: Record<"lo" | "en", Labels> = {
  lo: { title: "ສະຕັອກປະຈຳວັນ", case: "ຕູ້", date: "ວັນທີ", branch: "ສາຂາ", status: "ສະຖານະ", staff: "ພະນັກງານ", sku: "ລາຍການ", opening: "ຍອດເປີດ", stockIn: "ເຂົ້າ", retail: "ຂາຍຍ່ອຍ", wholesale: "ຂາຍສົ່ງ", returned: "ສົ່ງຄືນ", withdraw: "ຖອນ", closing: "ຍອດປິດ", summary: "ສະຫຼຸບປະຈຳວັນ", totalSkus: "ຈຳນວນ SKU", groupPieces: "ຊິ້ນ", pieces: "ຍອດປິດ (ຊິ້ນ)", grams: "ນ້ຳໜັກ (ກຣາມ)", baht: "ນ້ຳໜັກ (ບາດ)", single: "ຂາຍອອກ", page: "ໜ້າ", signature: "ລາຍເຊັນ", print: "ພິມ", downloadPdf: "ດາວໂຫຼດ PDF", downloadHelp: "ເລືອກ Save as PDF ໃນໜ້າພິມ" },
  en: { title: "Daily Stock", case: "Case", date: "Date", branch: "Branch", status: "Status", staff: "Staff", sku: "SKU", opening: "Opening", stockIn: "Stock-in", retail: "Retail", wholesale: "Wholesale", returned: "Return", withdraw: "Withdraw", closing: "Closing", summary: "Daily Summary", totalSkus: "Total SKUs", groupPieces: "pcs", pieces: "Closing pieces", grams: "Total grams", baht: "Total Baht weight", single: "Stock out", page: "Page", signature: "Signature", print: "Print", downloadPdf: "Download PDF", downloadHelp: "Choose Save as PDF in the print dialog" },
};

const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const qty = (value: number | undefined) => Number(value ?? 0).toLocaleString("en-US", { maximumFractionDigits: 3 });
const statusLabel = (status: string) => ({ opening: "Opening balance", check_in: "Check-in", final_stock: "Final stock", done: "Done", not_started: "Not started" })[status] ?? status;
const cell = (tone: string, value: number | undefined) => `<td class="num"><span class="board-cell ${tone}">${qty(value)}</span></td>`;

// Text that goes into a CSS string (the @page footer) is not HTML: escaping it
// with `escape` would print "&amp;" on every sheet. CSS strings only need the
// backslash and the quote handled, plus newlines.
const css = (value: unknown) => String(value ?? "").replace(/[\\"]/g, (c) => `\\${c}`).replace(/\s+/g, " ");

// A trailing size typed into a name ("ຄຳແທ່ງ 1 ສະຫຼຶງ") is already on the size line,
// so it is dropped here. Mirrors stripWeight in src/skuName.ts.
const TRAILING_SIZE = /\s+[\d.,]+\s*(ບາດ|ສະຫຼຶງ|ສະຫລຶງ|ຫຸນ|ກຣາມ|ກລາມ|ກິໂລ|baht|salueng|hun|kg|g)\s*$/i;
const productOnly = (name: string) => {
  const trimmed = name.trim();
  return trimmed.replace(TRAILING_SIZE, "").trim() || trimmed;
};

export function renderDailyStockPrint(detail: DailyStockPrint): string {
  const lo = detail.lang === "lo";
  const L = LABELS[lo ? "lo" : "en"];
  const company = detail.stock_out_mode === 'company';
  const dynamic = detail.stock_out_mode === 'dynamic';
  const headings = company ? `<th class="out">${lo?'ອອກ':L.single}</th><th class="out">${L.withdraw}</th>` : dynamic
    ? `<th class="out">${L.retail}</th><th class="out">${L.wholesale}</th><th class="out">${L.returned}</th><th class="out">${L.withdraw}</th>`
    : `<th class="out">${L.single}</th>`;
  const columns = company ? 5 : dynamic ? 7 : 4;
  // Single mode stacks "Stock out" and "Closing" in the same wide last column,
  // so it uses 3 <col>s where dynamic mode uses 8 — each sums to 283 mm.
  const colgroup = company ? `<colgroup><col style="width:103mm"><col span="5" style="width:36mm"></colgroup>` : dynamic
    ? `<colgroup><col class="c-sku"><col class="c-num"><col class="c-num"><col class="c-num"><col class="c-num"><col class="c-num"><col class="c-num"><col class="c-close"></colgroup>`
    : `<colgroup><col class="c-sku"><col class="c-num"><col class="c-num"><col class="c-close"></colgroup>`;

  const rowHtml = (row: DailyStockPrint['rows'][number]) => {
    const stockIn = (row.before_start_stock_in ?? 0) + row.stock_in;
    const movement = company ? cell('out',row.stock_out_single)+cell('out',row.withdraw) : dynamic
      ? `${cell("out", row.retail_sale)}${cell("out", row.wholesale)}${cell("out", row.destock)}${cell("out", row.withdraw)}`
      : cell("out", row.stock_out_single);
    const full = row.name_lo || row.name_en || row.sku_id;
    const helper = row.weight_name && !/^[\d.]+\s*(ບາດ|baht)$/i.test(row.weight_name) && row.baht_weight ? ` (${qty(row.baht_weight)} ບາດ)` : '';
    const size = company ? [(row.weight_name || (lo?'ບໍ່ມີນ້ຳໜັກ':'No weight'))+helper,row.detail].filter(Boolean).join(' · ') : row.weight_name || row.sku_id;
    return `<tr><td class="sku"><span class="sku-name" title="${escape(full)}">${escape(productOnly(full))}</span><span class="sku-size" title="${escape(size)}">${escape(size)}</span></td>${cell("opening", row.opening_qty)}${cell("stock-in", stockIn)}${movement}${cell("closing", row.closing_qty)}</tr>`;
  };

  const grouped = new Map<string, DailyStockPrint['rows']>();
  for (const row of detail.rows) {
    const key = row.type_label || (lo ? "ອື່ນໆ" : "Other");
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(row);
  }
  const body = [...grouped.entries()]
    .map(([label, items]) => {
      const pcs = items.reduce((total, row) => total + row.closing_qty, 0);
      const baht = items.reduce((total, row) => total + Number(row.closing_baht ?? 0), 0);
      const grams = items.reduce((s,r)=>s+(r.closing_gram??0),0);
      return `<tr class="print-group"><td colspan="${columns + 1}"><strong>${escape(label)}</strong><span>${qty(pcs)} ${L.groupPieces} · ${qty(baht)} Baht${company?` · ${qty(grams)} g`:''}</span></td></tr>${items.map(rowHtml).join("")}`;
    })
    .join("");

  const sum = (field: keyof PrintedRow) => detail.rows.reduce((total, row) => total + Number(row[field] ?? 0), 0);
  const movements: [string, number][] = company ? [[L.opening,sum('opening_qty')],[L.stockIn,sum('stock_in')+sum('before_start_stock_in')],[lo?'ອອກ':L.single,sum('stock_out_single')],[L.withdraw,sum('withdraw')]] : dynamic
    ? [[L.opening, sum("opening_qty")], [L.stockIn, sum("stock_in") + sum("before_start_stock_in")], [L.retail, sum("retail_sale")], [L.wholesale, sum("wholesale")], [L.returned, sum("destock")], [L.withdraw, sum("withdraw")]]
    : [[L.opening, sum("opening_qty")], [L.stockIn, sum("stock_in") + sum("before_start_stock_in")], [L.single, sum("stock_out_single")]];
  const summary: [string, number][] = [[L.totalSkus, detail.rows.length], ...movements, [L.pieces, detail.totals.pcs], [L.grams, detail.totals.gram], [L.baht, detail.totals.baht]];

  // Every page opens with this, page 1 included: the sheet states which case,
  // which day, which branch and who settled it, so a loose page 6 can still be
  // read and re-filed on its own. The page NUMBER is not here: this block is one
  // element the print engine repeats, so a number in it would be identical on
  // every page. It lives in the @page footer band instead (printCss).
  const strip = `<div class="strip"><div class="strip-main"><b>${L.title}</b><i>·</i><span>${L.case}: <b class="strip-case">${escape(detail.display_name)}</b></span><i>·</i><span>${escape(detail.date)}</span><i>·</i><span>${escape(detail.branch_name)}</span></div><div class="strip-sub"><span>${L.status}: <b>${escape(statusLabel(detail.status))}</b></span><span>${L.staff}: <b>${escape(detail.lastActorName || "-")}</b></span><span class="strip-page">${L.sku}: <b>${qty(detail.rows.length)}</b></span></div></div>`;
  const filename = `${L.title} - ${detail.display_name} - ${detail.date}.pdf`;

  return `<!doctype html><html lang="${lo ? "lo" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${L.title} - ${escape(detail.display_name)} - ${escape(detail.date)}</title><style>
${printCss(L, detail)}
  </style></head><body>
  <div class="actions no-print"><button class="print-report no-print" onclick="window.print()">${L.print}</button><button class="download-pdf no-print" onclick="downloadPdf()">${L.downloadPdf}</button><span class="download-hint">${L.downloadHelp}</span></div>
  <main class="report">
    <table class="stock-board ${dynamic ? "dynamic" : "single"}">
      ${colgroup}
      <thead>
        <tr class="page-strip"><th colspan="${columns + 1}">${strip}</th></tr>
        <tr class="cols"><th class="sku">${L.sku}</th><th>${L.opening}</th><th class="in">${L.stockIn}</th>${headings}<th class="close">${L.closing}</th></tr>
      </thead>
      <tbody>${body}
        <tr class="summary-row"><td colspan="${columns + 1}"><section class="summary">
          <h2>${L.summary}</h2>
          <dl>${summary.map(([label, value]) => `<div><dt>${escape(label)}</dt><dd>${qty(value)}</dd></div>`).join("")}</dl>
          <p class="sign"><span>${L.case}: ${escape(detail.display_name)} · ${escape(detail.date)}</span><span class="sign-line">${L.signature} ..............................</span></p>
        </section></td></tr>
      </tbody>
    </table>
  </main>
  <script>document.title=${JSON.stringify(filename)}; function downloadPdf(){document.title=${JSON.stringify(filename)};window.print()}</script><script>${PAGE_NUMBER_SCRIPT}</script>
</body></html>`;
}

// Marks which printed page each row falls on. The page NUMBER itself lives in
// the @page footer band (printCss), because this header block is repeated by the
// print engine and would print one number on every page. What this annotation
// buys is the check tool's proof that no row was split and that the page budget
// (194 mm of rows per sheet) matches what the printer actually produced.
const PAGE_NUMBER_SCRIPT = `
(function () {
  var MM = 25.4 / 96;   // one CSS pixel in millimetres
  var PAGE_MM = 194;    // A4 landscape height minus the 7 mm + 9 mm margins
  function measure(el) { return el ? el.getBoundingClientRect().height : 0; }
  function numberPages() {
    var board = document.querySelector(".stock-board");
    if (!board) return 0;
    var limit = PAGE_MM / MM;
    var used = measure(board.querySelector("thead"));
    var page = 1;
    var counted = 0;
    var rows = board.querySelectorAll("tbody tr");
    for (var i = 0; i < rows.length; i++) {
      var h = measure(rows[i]);
      if (used + h > limit && counted > 0) { page++; used = 0; }
      used += h;
      counted++;
      rows[i].setAttribute("data-page", String(page));
    }
    return page;
  }
  window.addEventListener("load", numberPages);
  window.addEventListener("resize", numberPages);
  window.__sheetPages = numberPages;
})();
`;




// Sheet geometry: A4 landscape 297 x 210 mm. The bottom margin is a footer band
// (9 mm) holding the per-page number: only the paginator knows which sheet it is
// drawing, so that number must come from a @page margin box — a number written in
// the repeated <thead> would print the same value on every page. Content box is
// therefore 283 x 194 mm, and every column width below is mm.
// The stylesheet is a function of the sheet, because the @page footer band prints
// this case's name and date into the page margin.
const printCss = (L: Labels, detail: DailyStockPrint) => `
    @page {
      size: A4 landscape; margin: 7mm 7mm 9mm;
      @bottom-left { content: "${css(L.case)}: ${css(detail.display_name)} · ${css(detail.date)}"; font-size: 6.8pt; color: #5b6472; vertical-align: top; }
      @bottom-right { content: "${css(L.page)} " counter(page) " / " counter(pages); font-size: 7pt; font-weight: 700; color: #172033; vertical-align: top; }
    }
    * { box-sizing: border-box; }
    html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body {
      margin: 0; padding: 0 0 10mm; background: #eceaeb; color: #172033;
      font: 10pt/1.25 "Plus Jakarta Sans", "Noto Sans Lao", "Leelawadee UI", "Lao UI", Arial, sans-serif;
      font-variant-numeric: tabular-nums;
    }
    .report { width: 283mm; margin: 0 auto; background: #fff; }

    /* On-screen print / save controls only; never printed. */
    .actions { display: flex; justify-content: center; padding: 8mm 0 4mm; }
    .actions button { border: 0; border-radius: 8px; background: #990000; color: #fff; padding: 9px 16px; margin: 0 4px; font: inherit; font-weight: 700; cursor: pointer; }
    .actions .download-pdf { background: #176b45; }
    .download-hint { align-self: center; margin-left: 6px; color: #4a5361; font-size: 8pt; }

    /* Every page opens with the strip, so page 1 needs no separate cover block:
       one identity block, repeated, is what makes a loose sheet readable. */
    .page-strip th { padding: 0 0 1.4mm; text-align: left; font-weight: 400; }

    /* The board. Fixed layout, no border-spacing, no rounded or shadowed cells. */
    .stock-board { width: 283mm; table-layout: fixed; border-collapse: collapse; }
    /* The two modes use different <col> counts, so each one declares its own
       geometry — both add up to exactly 283 mm, the A4-landscape content box:
         dynamic  76 (SKU) + 27 x 6 (Opening, Stock-in, Retail, Wholesale,
                  Return, Withdraw) + 45 (Closing) = 283 mm
         single   76 (SKU) + 27 x 2 (Opening, Stock-in) + 153 (Stock out +
                  Closing) = 283 mm
       Fixed mm widths keep every row the same height, which is what makes
       "a row never splits across pages" hold instead of merely being hoped for. */
    .stock-board.dynamic .c-sku { width: 76mm; }
    .stock-board.dynamic .c-num { width: 27mm; }
    .stock-board.dynamic .c-close { width: 45mm; }
    .stock-board.single .c-sku { width: 76mm; }
    .stock-board.single .c-num { width: 27mm; }
    .stock-board.single .c-close { width: 153mm; }
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }
    tbody { display: table-row-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    td, th { padding: 0; vertical-align: middle; }
    .num { padding: 0 1.2mm 0 0.6mm; }
    .num:last-child { padding-right: 0; }

    /* Repeated on every page ahead of the column headings: which case, which
       day, and which page this sheet is out of. */
    .page-strip th { padding: 0 0 1.4mm; text-align: left; font-weight: 400; }
    .strip { border: 0.25mm solid #d6d9de; border-left: 1.2mm solid #990000; padding: 1.2mm 2.4mm; background: #fcfafa; }
    .strip-main { font-size: 9.5pt; font-weight: 800; line-height: 1.25; }
    .strip-case { color: #990000; }
    .strip-main i { font-style: normal; color: #98a0ad; margin: 0 1.2mm; font-weight: 400; }
    .strip-sub { margin-top: 0.3mm; font-size: 7.4pt; color: #5b6472; line-height: 1.3; }
    .strip-sub span { margin-right: 4mm; }
    .strip-sub b { color: #172033; }
    .strip-page { float: right; margin-right: 0 !important; }

    /* Column headings, repeated by the browser on every printed page. */
    tr.cols th { padding: 1.4mm 1.2mm; font-size: 8pt; font-weight: 800; text-align: right; color: #4a5361; border-bottom: 0.4mm solid #9aa1ac; white-space: nowrap; }
    tr.cols th.sku { text-align: left; padding-left: 2.4mm; }
    tr.cols th.in { color: #047857; }
    tr.cols th.out { color: #b3300f; }
    tr.cols th.close { color: #7a0000; }

    /* A group heading never strands at the foot of a page: the break rule goes
       on the ROW (a rule on <td> is ignored by the paginator). */
    tr.print-group { break-after: avoid; page-break-after: avoid; break-inside: avoid; }
    tr.print-group td { padding: 2.6mm 2.4mm 1mm; border-bottom: 0.25mm solid #e3e6ea; }
    tr.print-group strong { font-size: 9pt; }
    tr.print-group span { margin-left: 2mm; font-size: 7.4pt; color: #5b6472; font-weight: 700; }

    /* One SKU row: name and size are separate lines, each clamped with an
       ellipsis; the full text stays in title. */
    td.sku { padding: 0.7mm 1.4mm 0.7mm 0; }
    .sku-name { display: block; font-size: 8.6pt; font-weight: 800; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sku-size { display: block; font-size: 7.2pt; font-weight: 600; color: #5b6472; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .board-cell { display: block; padding: 1.15mm 1.6mm; border: 0.25mm solid #dfe2e7; text-align: right; font-size: 9.2pt; font-weight: 800; line-height: 1.15; white-space: nowrap; }
    .board-cell.opening { background: #f5f6f8; color: #3b4453; }
    .board-cell.stock-in { background: #f3faf6; color: #047857; }
    .board-cell.out { color: #b3300f; }
    .board-cell.closing { background: #fff2f1; color: #7a0000; border-color: #f0cdc8; }

    /* The summary rides with the last SKU rows. Keeping the whole row atomic is
       what lets the paginator move it up onto the final page of rows instead of
       isolating it on a sheet of its own (a nearly blank page 6). */
    tr.summary-row { break-inside: avoid; page-break-inside: avoid; break-before: avoid; page-break-before: avoid; }
    .summary-row td { padding: 0; }
    /* Sized to sit in the space a full page of rows leaves (~22px at 96dpi).
       Anything taller forces a nearly blank final sheet: measured, a 107px
       summary pushed a 5-page case to 6 pages with one row on the last one. */
    .summary { margin-top: 0; }
    .summary h2 { margin: 1.4mm 0 0.6mm; padding-top: 1.2mm; font-size: 8pt; line-height: 1; border-top: 0.5mm solid #990000; }
    .summary dl { display: flex; flex-wrap: nowrap; gap: 0; margin: 0; }
    .summary dl > div { flex: 1 1 0; min-width: 0; padding: 0 1.2mm; }
    .summary dt { font-size: 6pt; line-height: 1.1; font-weight: 700; color: #4a5361; white-space: nowrap; }
    .summary dd { margin: 0; font-size: 8pt; line-height: 1.1; font-weight: 800; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .sign { margin: 0.8mm 0 0; font-size: 6pt; line-height: 1.1; color: #5b6472; }
    .sign .sign-line { float: right; }

    @media print {
      body { background: #fff; padding: 0; }
      .report { width: auto; margin: 0; }
      .no-print { display: none !important; }
    }
    @media screen {
      .report { box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18); }
    }
`;
