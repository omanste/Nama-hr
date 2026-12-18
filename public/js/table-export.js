// Excel and PDF of the tables on screen, with exactly the screen's columns: each table's heading row, then every row's
// cells as shown (a cell's small second line joined with " · "). A column with no heading (the buttons) is left out.
// Used by list tabs that have no export of their own (recruitment interviews and contracts…); it reads what is drawn,
// so the export always follows the tab and the filters on screen.
import { t, nm } from "./i18n.js";
import { h, num, toast, errText, todayIso } from "./ui.js";
import { saveXlsx } from "./xlsx-out.js";
import { pdfPreview } from "./pdf-preview.js";
import { letterPage, logoData, makePdf } from "./att-pdf.js";

const text = (c) => c.innerText.replace(/\s*\n+\s*/g, " · ").trim();
/** One table as { head, rows } — the columns that have a heading. */
export function tableData(table) {
  const ths = [...table.querySelectorAll("thead th")];
  const keep = ths.map((th, i) => (text(th) ? i : -1)).filter((i) => i >= 0);
  return { head: keep.map((i) => text(ths[i])), rows: [...table.querySelectorAll("tbody tr")].map((tr) => keep.map((i) => (tr.cells[i] ? text(tr.cells[i]) : ""))) };
}

/** The Excel / PDF buttons for `parts()` → [{ title, table }] (the tables drawn now), placed in `slot` (the page head). */
export function exportButtons(slot, { title, file, subtitle = () => "", me, parts }) {
  const data = () => parts().filter((p) => p.table && p.table.isConnected).map((p) => ({ title: p.title, ...tableData(p.table) }));
  const name = (ext) => `${file}-${todayIso()}.${ext}`;
  const xls = h("button", { class: "btn", type: "button", "data-act": "xlsx" }, "📊 ", t("ol_export_xlsx"));
  const pdf = h("button", { class: "btn", type: "button", "data-act": "pdf" }, "📄 ", t("ol_export_pdf"));
  xls.onclick = async () => {
    const D = data(); if (!D.length) { toast(t("rc_none")); return; }
    try { await saveXlsx(D.map((d) => ({ name: d.title.slice(0, 30), rows: [d.head, ...d.rows] })), name("xlsx")); } catch (e) { toast(errText(e), "bad"); }
  };
  pdf.onclick = () => {
    const D = data(); if (!D.length) { toast(t("rc_none")); return; }
    pdfPreview({ title, make: async (onStep) => {
      const logo = await logoData(), PER = 20, pages = [];
      const head = { title, period: subtitle(), range: "", generated: new Date().toISOString(), by: me ? nm(me.employee) || me.user.username : "", note: t("pdf_confidential") };
      const css = ".rl td,.rl th{font-size:9px;padding:3px 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:22px;max-width:220px}.rl th{white-space:normal;line-height:1.2;background:#eef3f2;color:#154540}.rl{width:100%;border-collapse:collapse}.rl tr:nth-child(even) td{background:#f7f9f8}h2{font-size:12px;margin:6px 0}";
      for (const d of D) for (let i = 0; i < Math.max(1, d.rows.length); i += PER) {
        pages.push(letterPage(head, logo, [h("style", null, css), h("h2", null, d.title, h("small", null, ` ${num(d.rows.length)}`)),
          h("table", { class: "rl" }, h("thead", null, h("tr", null, d.head.map((x) => h("th", null, x)))),
            h("tbody", null, d.rows.slice(i, i + PER).map((r) => h("tr", null, r.map((c) => h("td", null, c))))))]));
      }
      return makePdf(pages, name("pdf"), onStep);
    } });
  };
  slot.append(xls, pdf);
}
