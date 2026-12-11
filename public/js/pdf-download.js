// Printing / saving a report as PDF.
//
// This used to screenshot the report with html2canvas at 2x and embed each
// page-wide strip as a PNG at print resolution. That produced ~30 MB per case
// per day and — worse — the strips were cut at arbitrary pixel offsets, so a
// row could be sliced in half and no page repeated the column headings. The
// report page is now built in millimetres against a real `@page` box
// (src/print/dailyStock.ts), so the browser's own print engine paginates it:
// vector text, a repeated <thead>, rows that never split, and a file measured
// in tens of kilobytes instead of tens of megabytes.
//
// The sheet is loaded into a hidden same-origin iframe (so the case screen stays
// interactive) and printed through that frame. The frame's document.title is the
// filename, which is what Chrome/Edge offer as the default "Save as PDF" name.
// Invisible but still laid out (1x1, transparent): some browsers refuse to print
// a frame that is display:none or visibility:hidden.
const FRAME_STYLE = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
// Gives up after this long if the browser never reports the print panel closing
// (some embedded browsers do not), so the hidden frame is always cleaned up.
const PRINT_PANEL_TIMEOUT = 60000;

// Resolves once the frame's document is ready to paginate.
function loaded(frame) {
  return new Promise((resolve, reject) => {
    if (frame.contentDocument?.readyState === "complete") return resolve();
    frame.addEventListener("load", () => resolve(), { once: true });
    frame.addEventListener("error", () => reject(new Error("print frame failed to load")), { once: true });
  });
}

/**
 * Prints a generated report, so the browser can print it or save it as a PDF.
 * Keeps the report's file name (via document.title) and its A4 pagination.
 *
 * @param {string} html      the printable document (self-contained)
 * @param {string} filename  the name the PDF should be saved as
 * @param {{ openTab?: () => void }} [opts]  fallback used when a browser refuses
 *        to print a hidden frame: it opens the report in a print tab instead
 */
export async function printReportPdf(html, filename, { openTab } = {}) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("title", filename);
  frame.style.cssText = FRAME_STYLE;
  document.body.append(frame);
  try {
    frame.srcdoc = html;
    await loaded(frame);
    const win = frame.contentWindow;
    const doc = frame.contentDocument;
    await doc.fonts?.ready;
    // Names the saved file; set after load so the report's own <title> (shown on
    // screen) does not override it.
    doc.title = filename;
    // Some browsers skip printing a frame that is not rendered at all, so it
    // stays in the layout at 1x1 and merely transparent.
    win.focus();
    const closed = new Promise((resolve) => window.addEventListener("focus", resolve, { once: true }));
    win.print();
    // The window regaining focus means the print panel closed; the timeout is
    // the guard for browsers that never fire it.
    await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, PRINT_PANEL_TIMEOUT))]);
  } catch (err) {
    if (!openTab) throw err;
    openTab();
  } finally {
    // Give the print engine a moment to copy the document before the frame (and
    // its styles) disappear.
    setTimeout(() => frame.remove(), 1500);
  }
}
