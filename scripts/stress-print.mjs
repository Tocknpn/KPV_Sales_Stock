// Builds a realistic heavy case (many SKUs, long Lao names, escaped case name)
// with the REAL renderer, so the printed sheet can be measured instead of
// guessed at. Bundles the renderer itself, so there is no stale build to trip on.
//
//   node scripts/stress-print.mjs [lo] > stress-print.html
import { build } from "esbuild";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const OUT = ".wrangler/dailyStock.mjs";
// Bundled through esbuild's API (no child process, no shell, no npx): the
// renderer is TypeScript and this script is not.
await build({ entryPoints: ["src/print/dailyStock.ts"], outfile: OUT, bundle: true, platform: "node", format: "esm", logLevel: "error" });
const { renderDailyStockPrint } = await import(pathToFileURL(OUT).href);

const TYPES = ["ທອງຄຳແທ່ງ", "ສາຍຄໍ", "ສາຍແຂນ", "ແຫວນ", "ກ່ອງເອັດຕັນ", "ຕຸ້ມຫູ", "ສະຫຼັກ"];
const NAMES = ["ທອງຄຳແທ່ງ", "ສາຍຄໍມັງກອນ", "ສາຍແຂນລາຍລອຍ", "ແຫວນສະຫຼັກຊະໂລ", "ກ່ອງເອັດຕັນໜັກ", "ຕຸ້ມຫູໄຂ່ມຸກ", "ສະຫຼັກພະພຸດທະຮູບ", "ສາຍຄໍຫົວໃຈ"];
const SIZES = ["0.25 ບາດ", "0.5 ບາດ", "1 ບາດ", "2 ສະຫຼຶງ", "1 ຫຸນ", "3.75 ກລາມ", "1 ບາດ 2 ສະຫຼຶງ"];

const rows = [];
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 1000) / 1000;
for (let i = 0; i < 96; i++) {
  const opening = Math.floor(rnd() * 60);
  const stockIn = Math.floor(rnd() * 12);
  const retail = Math.floor(rnd() * 9);
  const wholesale = Math.floor(rnd() * 4);
  const destock = Math.floor(rnd() * 2);
  const closing = opening + stockIn - retail - wholesale - destock;
  rows.push({
    sku_id: `SKU-${String(i + 1).padStart(3, "0")}`,
    name_en: "Gold item",
    name_lo: NAMES[i % NAMES.length],
    weight_name: SIZES[i % SIZES.length],
    type_label: TYPES[i % TYPES.length],
    opening_qty: opening,
    before_start_stock_in: 0,
    stock_in: stockIn,
    retail_sale: retail,
    wholesale,
    destock,
    withdraw: 0,
    closing_qty: closing,
    closing_baht: closing * 0.25,
  });
}

const detail = {
  display_name: process.env.PRINT_NAME || "ຕູ້ 1 · 11th Dec",
  date: "2026-12-11",
  branch_name: "ຕະຫຼາດເຊົ້າ · Morning Market",
  status: "check_in",
  lastActorName: "KookKik",
  stock_out_mode: process.env.PRINT_MODE === "single" ? "single" : "dynamic",
  rows,
  totals: {
    pcs: rows.reduce((s, r) => s + r.closing_qty, 0),
    baht: rows.reduce((s, r) => s + r.closing_baht, 0),
    gram: rows.reduce((s, r) => s + r.closing_qty * 3.8, 0),
  },
  lang: process.argv[2] === "lo" ? "lo" : "en",
};

writeFileSync(".wrangler/stress-print.html", renderDailyStockPrint(detail), "utf8");
console.log(`wrote .wrangler/stress-print.html — ${rows.length} rows, ${new Set(rows.map((r) => r.type_label)).size} groups`);

