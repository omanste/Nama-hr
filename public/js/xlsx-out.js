// One Excel workbook from plain rows: each sheet with its header row frozen, filters on, column widths fitted, text not
// wrapped, right-to-left when the portal is in Arabic. Used by the Staff list and the HR system updates exports.
import { getLang } from "./i18n.js";
import { saveBlob, loadScript } from "./att-pdf.js";

/** Display width of a text in Excel "characters" (Arabic letters are a little wider than the default). */
const widthOf = (v) => { const s = String(v ?? ""); return [...s].reduce((n, ch) => n + (/[؀-ۿ]/.test(ch) ? 1.15 : 1), 0); };

/** sheets: [{ name, rows: [[header…], [row…], …], widths?: [wch…], center?: [column index…], head?, tints? }] → saves `file`.
 * Every cell is vertically centred; the `center` columns are also centred across. `head`: how many rows (a title block)
 * stand above the table's header row — the pane is frozen and the filters set from that row. `tints`: { row index: "RRGGBB" }
 * gives a whole row a light background (the reason is always written in the row too). */
export async function saveXlsx(sheets, file) {
  await loadScript("/vendor/xlsx.full.min.js", () => !!window.XLSX);
  await loadScript("/vendor/jszip.min.js", () => !!window.JSZip);
  const X = window.XLSX, wb = X.utils.book_new();
  for (const sh of sheets) {
    const ws = X.utils.aoa_to_sheet(sh.rows);
    const cols = Math.max(...sh.rows.map((r) => r.length));
    ws["!cols"] = Array.from({ length: cols }, (_, c) => ({ wch: sh.widths && sh.widths[c] ? sh.widths[c] : Math.min(80, Math.max(8, ...sh.rows.map((r) => widthOf(r[c]) + 2))) }));
    const top = sh.head || 0;
    if (top) ws["!cols"] = Array.from({ length: cols }, (_, c) => ({ wch: sh.widths && sh.widths[c] ? sh.widths[c] : Math.min(80, Math.max(8, ...sh.rows.slice(top).map((r) => widthOf(r[c]) + 2))) }));
    ws["!autofilter"] = { ref: X.utils.encode_range({ s: { r: top, c: 0 }, e: { r: Math.max(top + 1, sh.rows.length - 1), c: cols - 1 } }) };
    X.utils.book_append_sheet(wb, ws, String(sh.name).replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
  }
  if (getLang() === "ar") wb.Workbook = { Views: [{ RTL: true }] };
  const raw = X.write(wb, { bookType: "xlsx", type: "array" });
  // the header row stays in view while scrolling: a frozen pane in each sheet (the library doesn't write one itself)
  const zip = await window.JSZip.loadAsync(raw);
  // two cell styles: 1 = centred, 2 = start-aligned (both vertically centred, never wrapped); then the same two for each
  // row tint (3, 4 for the first colour, 5, 6 for the second…)
  const st = zip.file("xl/styles.xml");
  const colours = [...new Set(sheets.flatMap((sh) => Object.values(sh.tints || {})))];
  let styled = false;
  if (st) {
    let sx = await st.async("string");
    const m = /<cellXfs count="(\d+)">([\s\S]*?)<\/cellXfs>/.exec(sx), f = /<fills count="(\d+)">([\s\S]*?)<\/fills>/.exec(sx);
    if (m && m[1] === "1" && (!colours.length || f)) {
      const xf = (fill, centre) => `<xf numFmtId="0" fontId="0" fillId="${fill}" borderId="0" xfId="0" applyAlignment="1"${fill ? ' applyFill="1"' : ""}><alignment ${centre ? 'horizontal="center" ' : ""}vertical="center"/></xf>`;
      const base = f ? Number(f[1]) : 0;
      if (colours.length) sx = sx.replace(f[0], `<fills count="${base + colours.length}">${f[2]}${colours.map((c) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`).join("")}</fills>`);
      sx = sx.replace(m[0], `<cellXfs count="${3 + colours.length * 2}">${m[2]}${xf(0, true)}${xf(0, false)}${colours.map((_, i) => xf(base + i, true) + xf(base + i, false)).join("")}</cellXfs>`);
      zip.file("xl/styles.xml", sx); styled = true;
    }
  }
  const colNo = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  for (const name of Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))) {
    let xml = await zip.file(name).async("string");
    const sh = sheets[Number(/sheet(\d+)\.xml$/.exec(name)[1]) - 1] || {};
    if (styled) xml = xml.replace(/<c r="([A-Z]+)(\d+)"(?![^>]*\ss=)/g, (all, col, row) => {
      const tint = (sh.tints || {})[Number(row) - 1], k = tint ? 3 + colours.indexOf(tint) * 2 : 1;
      return `${all} s="${(sh.center || []).includes(colNo(col)) ? k : k + 1}"`;
    });
    const fr = (sh.head || 0) + 2;
    const pane = `<pane ySplit="${fr - 1}" topLeftCell="A${fr}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${fr}" sqref="A${fr}"/>`;
    xml = /<sheetView\b[^>]*\/>/.test(xml) ? xml.replace(/<sheetView\b([^>]*)\/>/, `<sheetView$1>${pane}</sheetView>`)
      : /<sheetView\b[^>]*>/.test(xml) ? xml.replace(/(<sheetView\b[^>]*>)/, `$1${pane}`)
      : xml.replace(/(<sheetFormatPr|<cols|<sheetData)/, `<sheetViews><sheetView workbookViewId="0"${getLang() === "ar" ? ' rightToLeft="1"' : ""}>${pane}</sheetView></sheetViews>$1`);
    zip.file(name, xml);
  }
  const blob = await zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  saveBlob(blob, file);
  return blob;
}
