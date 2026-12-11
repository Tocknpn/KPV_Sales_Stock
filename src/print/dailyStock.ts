type PrintedRow = { sku_id: string; name_en: string; name_lo: string | null; weight_name: string | null; type_label?: string; type_order?: number | ""; closing_baht?: number; opening_qty: number; before_start_stock_in?: number; stock_in: number; retail_sale: number; wholesale: number; destock: number; withdraw: number; stock_out_single?: number; closing_qty: number };
type DailyStockPrint = { display_name: string; date: string; branch_name: string; status: string; lastActorName: string | null; stock_out_mode: "dynamic" | "single"; rows: PrintedRow[]; totals: { pcs: number; baht: number; gram: number }; lang?: "lo" | "en" };

const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const qty = (value: number | undefined) => Number(value ?? 0).toLocaleString("en-US", { maximumFractionDigits: 3 });
const statusLabel = (status: string) => ({ opening: "Opening balance", check_in: "Check-in", final_stock: "Final stock", done: "Done", not_started: "Not started" })[status] ?? status;
const cell = (tone: string, value: number | undefined) => `<td><div class="board-cell ${tone}">${qty(value)}</div></td>`;

export function renderDailyStockPrint(detail: DailyStockPrint): string {
  const lo = detail.lang === "lo";
  const L = lo
    ? { title: "ສະຕັອກປະຈຳວັນ", case: "ຕູ້", date: "ວັນທີ", branch: "ສາຂາ", status: "ສະຖານະ", staff: "ພະນັກງານ", sku: "ລາຍການ", opening: "ຍອດເປີດ", stockIn: "ເຂົ້າ", retail: "ຂາຍຍ່ອຍ", wholesale: "ຂາຍສົ່ງ", returned: "ສົ່ງຄືນ", withdraw: "ຖອນ", closing: "ຍອດປິດ", summary: "ສະຫຼຸບປະຈຳວັນ", totalSkus: "ຈຳນວນ SKU", groupPieces: "ຊິ້ນ", pieces: "ຍອດປິດ (ຊິ້ນ)", grams: "ນ້ຳໜັກ (ກຣາມ)", baht: "ນ້ຳໜັກ (ບາດ)" }
    : { title: "Daily Stock", case: "Case", date: "Date", branch: "Branch", status: "Status", staff: "Staff", sku: "SKU", opening: "Opening", stockIn: "Stock-in", retail: "Retail", wholesale: "Wholesale", returned: "Return", withdraw: "Withdraw", closing: "Closing", summary: "Daily Summary", totalSkus: "Total SKUs", groupPieces: "pcs", pieces: "Closing pieces", grams: "Total grams", baht: "Total Baht weight" };
  const dynamic = detail.stock_out_mode !== "single";
  const headers = dynamic
    ? `<th>${L.stockIn}</th><th class="out">${L.retail}</th><th class="out">${L.wholesale}</th><th class="out">${L.returned}</th><th class="out">${L.withdraw}</th>`
    : `<th>${L.stockIn}</th><th class="out">Stock out</th>`;
  const rowHtml = (row: PrintedRow) => {
    const stockIn = (row.before_start_stock_in ?? 0) + row.stock_in;
    const movement = dynamic
      ? `${cell("stock-in", stockIn)}${cell("out", row.retail_sale)}${cell("out", row.wholesale)}${cell("out", row.destock)}${cell("out", row.withdraw)}`
      : `${cell("stock-in", stockIn)}${cell("out", row.stock_out_single)}`;
    return `<tr><td><div class="sku-cell"><strong>${escape(row.name_lo || row.name_en || row.sku_id)}</strong><small>${escape(row.weight_name || row.sku_id)}</small></div></td>${cell("opening", row.opening_qty)}${movement}${cell("closing", row.closing_qty)}</tr>`;
  };
  const groupRows = new Map<string, PrintedRow[]>();
  for (const row of detail.rows) {
    const key = row.type_label || "Other";
    if (!groupRows.has(key)) groupRows.set(key, []);
    groupRows.get(key)!.push(row);
  }
  const columns = dynamic ? 8 : 5;
  const rows = [...groupRows.entries()].map(([label, grouped]) => {
    const pcs = grouped.reduce((total, row) => total + row.closing_qty, 0);
    const baht = grouped.reduce((total, row) => total + Number(row.closing_baht ?? 0), 0);
    return `<tr class="print-group"><td colspan="${columns}"><strong>${escape(label)}</strong><span>${qty(pcs)} ${L.groupPieces} · ${qty(baht)} Baht</span></td></tr>${grouped.map(rowHtml).join("")}`;
  }).join("");
  const sum = (field: keyof PrintedRow) => detail.rows.reduce((total, row) => total + Number(row[field] ?? 0), 0);
  const summary: [string, number][] = dynamic
    ? [[L.opening, sum("opening_qty")], [L.stockIn, sum("stock_in") + sum("before_start_stock_in")], [L.retail, sum("retail_sale")], [L.wholesale, sum("wholesale")], [L.returned, sum("destock")], [L.withdraw, sum("withdraw")]]
    : [[L.opening, sum("opening_qty")], [L.stockIn, sum("stock_in") + sum("before_start_stock_in")], ["Stock out", sum("stock_out_single")]];
  summary.push([L.pieces, detail.totals.pcs], [L.grams, detail.totals.gram], [L.baht, detail.totals.baht]);
  return `<!doctype html><html lang="${lo ? "lo" : "en"}"><head><meta charset="utf-8"><title>${L.title} - ${escape(detail.display_name)} - ${escape(detail.date)}</title><style>
    @page { size:A4 landscape; margin:9mm; } * { box-sizing:border-box; } body { margin:0; background:#fff7f5; color:#172033; font:12px "Noto Sans Lao","Leelawadee UI",Arial,sans-serif; -webkit-print-color-adjust:exact; print-color-adjust:exact; } .actions { margin:0 0 10px; } button { border:0; border-radius:10px; background:#a40000; color:white; padding:9px 14px; font-weight:700; } .report { max-width:1060px; margin:0 auto; background:#fff7f5; } .report-head { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; margin:0 0 10px; padding:12px 14px; border:1px solid #f2d9d3; border-radius:16px; background:#fff; box-shadow:0 2px 5px rgba(74,30,22,.06); } h1 { margin:0 0 4px; font-size:20px; line-height:1.1; } .case { margin:0; color:#9f1d16; font-size:13px; font-weight:800; } .meta { display:grid; grid-template-columns:auto auto; gap:4px 14px; margin:0; font-size:10px; } .meta div:nth-child(odd) { color:#6b7280; font-weight:700; } .meta div:nth-child(even) { text-align:right; font-weight:800; } .stock-board { width:100%; border-collapse:separate; border-spacing:5px 5px; table-layout:fixed; } thead { display:table-header-group; } th { padding:1px 4px 3px; color:#586174; font-size:9px; font-weight:800; text-align:center; white-space:nowrap; } th:first-child { width:27%; text-align:left; padding-left:8px; } th.out { color:#c33b19; } tr { break-inside:avoid; page-break-inside:avoid; } td { padding:0; vertical-align:middle; } .print-group td { padding:6px 7px 1px; color:#1f2937; text-align:left; } .print-group strong { font-size:12px; } .print-group span { margin-left:7px; color:#6b7280; font-weight:700; } .sku-cell,.board-cell { min-height:43px; border:1px solid #e2e5ea; border-radius:11px; background:#fff; } .sku-cell { display:flex; flex-direction:column; justify-content:center; padding:6px 9px; } .sku-cell strong { font-size:12px; line-height:1.1; } .sku-cell small { margin-top:2px; color:#6b7280; font-size:9px; } .board-cell { display:flex; align-items:center; justify-content:center; padding:5px 3px; background:#f3f4f6; color:#1f2937; font-size:16px; font-weight:800; font-variant-numeric:tabular-nums; } .board-cell.opening { color:#3f4a5b; background:#f7f7f8; } .board-cell.stock-in { color:#047857; } .board-cell.out { color:#c63617; } .board-cell.closing { border-color:#f4c9c2; background:#fff0ed; color:#9f1410; } .summary { break-inside:avoid; page-break-inside:avoid; width:300px; margin:14px 0 0 auto; border:1px solid #f0d5cf; border-radius:15px; overflow:hidden; background:#fff; box-shadow:0 2px 5px rgba(74,30,22,.06); } .summary h2 { margin:0; padding:9px 12px; background:#fff0ed; color:#9f1d16; font-size:13px; } .summary dl { display:grid; grid-template-columns:1fr auto; gap:0; margin:0; padding:4px 12px; } .summary dt,.summary dd { margin:0; padding:5px 0; border-bottom:1px solid #f1e6e3; } .summary dt { color:#5d6675; } .summary dd { font-weight:800; font-variant-numeric:tabular-nums; text-align:right; } .summary dt:last-of-type,.summary dd:last-child { border-bottom:0; } @media print { .actions { display:none; } }
  </style></head><body><main class="report"><header class="report-head"><div><h1>${L.title}</h1><p class="case">${L.case}: ${escape(detail.display_name)}</p></div><div class="meta"><div>${L.date}</div><div>${escape(detail.date)}</div><div>${L.branch}</div><div>${escape(detail.branch_name)}</div><div>${L.status}</div><div>${escape(statusLabel(detail.status))}</div><div>${L.staff}</div><div>${escape(detail.lastActorName || "-")}</div></div></header><table class="stock-board"><thead><tr><th>${L.sku}</th><th>${L.opening}</th>${headers}<th>${L.closing}</th></tr></thead><tbody>${rows}</tbody></table><section class="summary"><h2>${L.summary}</h2><dl><dt>${L.totalSkus}</dt><dd>${qty(detail.rows.length)}</dd>${summary.map(([label, value]) => `<dt>${escape(label)}</dt><dd>${qty(value)}</dd>`).join("")}</dl></section></main></body></html>`;
}
