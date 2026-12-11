// Measures the printed daily-stock sheet the way a user gets it: file size, page
// count, that the text is real (not a screenshot), and that the sheet repeats its
// case identity. Chrome's own print engine renders it — the same engine
// "Save as PDF" uses — so these are the numbers the user will see.
//
//   node scripts/stress-print.mjs && node scripts/print-pdf-check.mjs .wrangler/stress-print.html
//
// Expect roughly: 96 SKUs -> 5 pages, under 250 KB, 0 embedded images.
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const [, , htmlPath, outPath = "daily-stock-check.pdf"] = process.argv;
if (!htmlPath) {
  console.error("usage: node scripts/print-pdf-check.mjs <print.html> [out.pdf]");
  process.exit(1);
}

const html = readFileSync(htmlPath, "utf8");
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts?.ready);

  // A4 landscape, the sheet's own @page rules decide the geometry.
  const pdf = await page.pdf({ landscape: true, printBackground: true, preferCSSPageSize: true });
  writeFileSync(outPath, pdf);
  const raw = pdf.toString("latin1");

  // A real PDF has font objects and a table's text as text; an image PDF (the
  // old html2canvas pipeline) has exactly one image per page and no fonts.
  const images = (raw.match(/\/Subtype\s*\/Image/g) ?? []).length;
  const fonts = (raw.match(/\/FontFile\d?/g) ?? []).length;
  const pages = (raw.match(/\/Type\s*\/Page[^s]/g) ?? []).length;

  // Row layout as rendered on screen, one row per line of the sheet.
  const rows = await page.evaluate(() => {
    const texts = [...document.querySelectorAll("tbody tr")].map((tr) => ({
      text: tr.textContent.replace(/\s+/g, " ").trim().slice(0, 60),
      group: tr.classList.contains("print-group"),
    }));
    return {
      total: texts.length,
      data: texts.filter((t) => !t.group).length,
      groups: texts.filter((t) => t.group).length,
      // Every page's repeated header block is one <thead>; print repeats it.
      headers: document.querySelectorAll("thead .strip").length,
      columnHeadings: document.querySelectorAll("thead tr.cols th").length,
    };
  });

  const kb = (pdf.length / 1024).toFixed(1);
  console.log(`file:            ${outPath}`);
  console.log(`size:            ${kb} KB`);
  console.log(`pages:           ${pages}`);
  console.log(`SKU rows:        ${rows.data} (+ ${rows.groups} group headings)`);
  console.log(`embedded images: ${images}  <- 0 means real text, not a screenshot`);
  console.log(`embedded fonts:  ${fonts}`);
  console.log(`repeating head:  ${rows.headers ? "yes" : "NO"} (case/date/page strip in <thead>)`);
  console.log(`column headings: ${rows.columnHeadings} per page`);
} finally {
  await browser.close();
}

