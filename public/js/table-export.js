// Excel and PDF of the tables on screen, with exactly the screen's columns: each table's heading row, then every row's
// cells as shown (a cell's small second line joined with " · "). A column with no heading (the buttons) is left out.
// Used by list tabs that have no export of their own (recruitment interviews and contracts…); it reads what is drawn,
// so the export always follows the tab and the filters on screen.
import { t, nm } from "./i18n.js";
import { h, num, toast, errText, todayIso } from "./ui.js";
import { saveXlsx } from "./xlsx-out.js";
import { pdfPreview } from "./pdf-preview.js";
import { letterPage, logoData, makePdf } from "./att-pdf.js";

// a cell with fields (the set-up tables edited in place) exports what the fields hold: the typed value, the option
// chosen, ✓ / ✗ for a tick box; buttons are left out
const val = (n) => {
  if (n.nodeType === 3) return n.nodeValue;
  if (n.nodeType !== 1 || n.hidden || /^(BUTTON|STYLE|SCRIPT|TEMPLATE)$/.test(n.tagName)) return "";
  if (n.tagName === "INPUT") return n.type === "checkbox" || n.type === "radio" ? (n.checked ? "✓" : "✗") : /^(hidden|file)$/.test(n.type) ? "" : n.value;
  if (n.tagName === "SELECT") return n.selectedOptions[0]?.textContent || "";
  if (n.tagName === "TEXTAREA") return n.value;
  const s = [...n.childNodes].map(val).join("");
  return /^(DIV|P|BR|LI|UL|OL)$/.test(n.tagName) ? `\n${s}\n` : s;
};
const text = (c) => (c.querySelector("input,select,textarea,button") ? val(c) : c.innerText)
  .replace(/\s*\n+\s*/g, "\n").trim().replace(/\n/g, " · ");
/** One table as { head, rows }: the columns that have a heading, plus a heading-less column that holds text
 *  (a row's own label); a heading-less column of buttons or tick boxes is left out. */
export function tableData(table) {
  const ths = [...table.querySelectorAll("thead th")];
  const trs = [...table.querySelectorAll("tbody tr")].filter((tr) => !tr.classList.contains("lt-more"));
  const keep = ths.map((th, i) => (text(th) || trs.some((tr) => tr.cells[i] && !tr.cells[i].querySelector("input[type=checkbox]") && text(tr.cells[i])) ? i : -1)).filter((i) => i >= 0);
  return { head: keep.map((i) => text(ths[i])), rows: trs.map((tr) => keep.map((i) => (tr.cells[i] ? text(tr.cells[i]) : ""))) };
}

/** The Excel / PDF buttons for `parts()` → [{ title, table }] (the tables drawn now), placed in `slot` (the page head). */
export function exportButtons(slot, { title: T0, file, subtitle = () => "", me, parts, small = false }) {
  const T = T0;
  const data = () => parts().filter((p) => p.table && p.table.isConnected).map((p) => ({ title: p.title, ...tableData(p.table) }));
  const name = (ext) => `${file}-${todayIso()}.${ext}`;
  const cls = small ? "btn small" : "btn";
  const xls = h("button", { class: cls, type: "button", "data-act": "xlsx" }, "📊 ", t("ol_export_xlsx"));
  const pdf = h("button", { class: cls, type: "button", "data-act": "pdf" }, "📄 ", t("ol_export_pdf"));
  xls.onclick = async () => {
    const D = data(); if (!D.length) { toast(t("rc_none")); return; }
    const used = new Set(), sheet = (x) => { const b = x.replace(/[:\\/?*[\]]/g, " ").trim().slice(0, 28) || "Sheet"; let n = b, k = 2; while (used.has(n)) n = `${b} ${k++}`; used.add(n); return n; };
    try { await saveXlsx(D.map((d) => ({ name: sheet(d.title), rows: [d.head, ...d.rows] })), name("xlsx")); } catch (e) { toast(errText(e), "bad"); }
  };
  pdf.onclick = () => {
    const D = data(); if (!D.length) { toast(t("rc_none")); return; }
    const title = typeof T === "function" ? T() : T;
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

// Set-up cards (departments, job titles, the Settings tables, backup history, import…): a card marked
// data-export="<file name>" gets Excel and PDF of the tables inside it, at the top of the card. Called after every
// change on the page (app.js), so a card that redraws itself gets its buttons back. Each table is titled by the
// heading above it (h3), else the card's own heading.
const headText = (x) => { if (!x) return ""; const c = x.cloneNode(true); c.querySelectorAll(".badge,button").forEach((b) => b.remove()); return c.textContent.replace(/\s+/g, " ").trim(); };
export function cardExports(root, me) {
  if (!root) return;
  for (const card of root.querySelectorAll("[data-export]")) {
    if (card.querySelector(":scope > .card-exp")) continue;
    const title = () => card.dataset.exportTitle || headText(card.querySelector("h2")) || document.title;
    const parts = () => {
      const out = []; let sub = "";
      for (const x of card.querySelectorAll("h3, table")) {
        if (x.closest("dialog, [data-no-export]")) continue;
        if (x.tagName === "H3") { sub = headText(x); continue; }
        if (x.closest("table") !== x || !x.querySelector("tbody tr")) continue;
        out.push({ title: sub || title(), table: x });
      }
      return out;
    };
    const slot = h("div", { class: "card-exp" });
    exportButtons(slot, { title, file: card.dataset.export, me, parts, small: true });
    card.prepend(slot);
  }
}
