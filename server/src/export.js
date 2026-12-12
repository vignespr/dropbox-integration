const ExcelJS = require("exceljs");

// Workbook layout kept from the original app:
//   "Image Links": Style Code | Image Link 1 | Image Link 2 | …
//   "Summary":     Style Code | Total Images | Links Fetched | Status
function buildImageLinksWorkbook(styles) {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date();

  const maxImages = Math.max(0, ...styles.map((s) => s.files.length));
  const links = wb.addWorksheet("Image Links", { views: [{ state: "frozen", ySplit: 1 }] });
  links.columns = [
    { header: "Style Code", key: "code", width: 20 },
    ...Array.from({ length: maxImages }, (_, i) => ({ header: `Image Link ${i + 1}`, key: `l${i}`, width: 80 })),
  ];
  for (const style of styles) {
    links.addRow([style.code, ...style.files.map((f) => f.url || "")]);
  }
  links.getRow(1).font = { bold: true };

  const summary = wb.addWorksheet("Summary", { views: [{ state: "frozen", ySplit: 1 }] });
  summary.columns = [
    { header: "Style Code", key: "code", width: 20 },
    { header: "Total Images", key: "total", width: 14 },
    { header: "Links Fetched", key: "fetched", width: 14 },
    { header: "Status", key: "status", width: 14 },
  ];
  for (const style of styles) {
    const total = style.files.length;
    const fetched = style.files.filter((f) => f.url).length;
    const status = total > 0 && fetched === total ? "Complete" : fetched > 0 ? "Partial" : "Not fetched";
    summary.addRow({ code: style.code, total, fetched, status });
  }
  summary.getRow(1).font = { bold: true };

  return wb;
}

module.exports = { buildImageLinksWorkbook };
