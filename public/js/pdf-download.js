import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";

// Generates a local PDF without opening the browser print dialog. The report is
// rendered in an off-screen iframe so the current case page stays interactive.
export async function downloadReportPdf(html, filename) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-20000px;top:0;width:1120px;height:10000px;border:0;visibility:hidden";
  document.body.append(frame);
  try {
    frame.srcdoc = html;
    await new Promise((resolve, reject) => {
      frame.onload = resolve;
      frame.onerror = reject;
    });
    await frame.contentDocument.fonts?.ready;
    const canvas = await html2canvas(frame.contentDocument.querySelector(".report"), { backgroundColor: "#fff7f5", scale: 2, useCORS: true });
    const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    const margin = 8;
    const pageWidth = 297 - margin * 2;
    const pageHeight = 210 - margin * 2;
    const pixelsPerPage = Math.floor((pageHeight / pageWidth) * canvas.width);
    for (let top = 0, page = 0; top < canvas.height; top += pixelsPerPage, page++) {
      const height = Math.min(pixelsPerPage, canvas.height - top);
      const slice = document.createElement("canvas");
      slice.width = canvas.width;
      slice.height = height;
      slice.getContext("2d").drawImage(canvas, 0, top, canvas.width, height, 0, 0, canvas.width, height);
      if (page) pdf.addPage();
      pdf.addImage(slice.toDataURL("image/png"), "PNG", margin, margin, pageWidth, (height / canvas.width) * pageWidth);
    }
    pdf.save(filename);
  } finally {
    frame.remove();
  }
}
