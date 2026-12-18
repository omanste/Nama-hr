// Leave balances (HR, Admin, Accounts, CEO, Chairman): per person accrued this year / taken / pending / available / over
// the cap / earning starts, a department filter, "Balance as of <date>" (a future date adds what will be earned by then),
// Excel and PDF. Before the switch to daily accrual, HR and Admin also see the switch-over card here.
import { api } from "../api.js";
import { t, nm } from "../i18n.js";
import { h, select, dmy, num, toast, errText, empty, pageHead, todayIso, balDays, daysOf } from "../ui.js";
import { saveXlsx } from "../xlsx-out.js";
import { pdfPreview } from "../pdf-preview.js";
import { letterPage, logoData, makePdf } from "../att-pdf.js";
import { switchCard } from "../accrual.js";

export async function render(el, _p, { me, query }) {
  if (!["hr", "admin", "accounts", "ceo", "chairman"].includes(me.user.role)) throw { status: 403 };
  const asOf = h("input", { type: "date", name: "as_of", value: query.get("as_of") || todayIso() });
  const [data0, settings] = await Promise.all([api.get(`/api/leave-balances?as_of=${asOf.value}`), api.get("/api/settings")]);
  let data = data0;
  const depts = [...new Map(data.items.filter((x) => x.employee.department_id).map((x) => [x.employee.department_id, nm(x.employee, "dept")])).entries()];
  const dept = select("dept", [["", t("cal_all_depts")], ...depts.map(([id, n]) => [String(id), n])], query.get("dept") || "");
  const tableBox = h("div");
  // "Over cap only": the people with days over the cap (display only — HR decides on the extra days)
  const overOnly = h("input", { type: "checkbox", name: "over", checked: query.get("over") === "1" });
  const daily = data.mode === "daily";
  const COLS = [
    ["emp_no", "f_emp_no", (x) => x.employee.emp_no], ["name", "employee", (x) => nm(x.employee)], ["dept", "f_department", (x) => nm(x.employee, "dept") || ""],
    ["accrued", "lb_accrued", (x) => balDays(x.accrued)], ["taken", "lb_taken", (x) => balDays(x.taken)], ["pending", "bal_pending", (x) => balDays(x.pending)],
    ["balance", "lb_balance", (x) => balDays(x.balance)], ["available", "bal_available", (x) => balDays(x.available)], ["over", "lb_over", (x) => (x.over > 1e-6 ? daysOf(x.over) : "")],
    ...(daily ? [["from", "lb_from", (x) => (x.from ? dmy(x.from) : t("acc_need_join"))]] : []),
  ];
  const rowsOf = () => data.items.filter((x) => (!dept.value || String(x.employee.department_id) === dept.value) && (!overOnly.checked || x.over > 1e-6));
  // the split behind "Over cap" (daily accrual): the days in the balance above the cap + the days held back by the cap
  const overTip = (x) => (x.over > 1e-6 ? t("lb_over_split", { a: num(daysOf(x.over_balance || 0)), b: num(daysOf(x.over_held || 0)) }) : null);
  const keepUrl = () => history.replaceState(history.state, "", `#/leave-balances?as_of=${asOf.value}${dept.value ? `&dept=${dept.value}` : ""}${overOnly.checked ? "&over=1" : ""}`);
  const title = () => t("lb_as_of", { d: dmy(data.as_of) });
  function draw() {
    const rows = rowsOf();
    tableBox.replaceChildren(rows.length ? h("div", { class: "table-wrap" }, h("table", { class: "lb-table" },
      h("thead", null, h("tr", null, COLS.map(([k, label]) => h("th", { class: ["emp_no", "name", "dept", "from"].includes(k) ? null : "num" }, t(label))))),
      h("tbody", null, rows.map((x) => h("tr", { class: x.available >= data.cap - 1e-6 ? "lb-cap" : x.available >= data.warn - 1e-6 ? "lb-warn" : null },
        COLS.map(([k, , f]) => h("td", { class: ["emp_no", "name", "dept", "from"].includes(k) ? null : "num", title: k === "over" && daily ? overTip(x) : null },
          k === "name" ? h("a", { href: `#/staff/${x.employee.id}` }, f(x)) : typeof f(x) === "number" ? num(f(x)) : f(x)))))))) : empty());
  }
  asOf.addEventListener("change", async () => {
    try { data = await api.get(`/api/leave-balances?as_of=${asOf.value}`); keepUrl(); draw(); } catch (e) { toast(errText(e), "bad"); }
  });
  dept.addEventListener("change", () => { keepUrl(); draw(); });
  overOnly.addEventListener("change", () => { keepUrl(); draw(); });

  const exportRows = () => ({ head: COLS.map(([, l]) => t(l)), rows: rowsOf().map((x) => COLS.map(([, , f]) => f(x))) });
  const fileName = (ext) => `nama-leave-balances-${data.as_of}.${ext}`;
  async function exportXlsx() {
    try { const X = exportRows(); await saveXlsx([{ name: t("lb_title").slice(0, 30), rows: [X.head, ...X.rows] }], fileName("xlsx")); } catch (e) { toast(errText(e), "bad"); }
  }
  function exportPdf() {
    pdfPreview({ title: t("lb_title"), make: async (onStep) => {
      const X = exportRows(), logo = await logoData(), PER = 22, pages = [];
      const head = { title: t("lb_title"), period: [title(), dept.value ? dept.selectedOptions[0].textContent : null, overOnly.checked ? t("lb_over_only") : null].filter(Boolean).join(" · "), range: "", generated: new Date().toISOString(), by: nm(me.employee) || me.user.username, note: t("pdf_confidential") };
      const css = h("style", null, ".rl td,.rl th{font-size:9px;padding:3px 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:22px}.rl th{white-space:normal;line-height:1.2;background:#eef3f2;color:#154540}.rl{width:100%;border-collapse:collapse}.rl tr:nth-child(even) td{background:#f7f9f8}");
      for (let i = 0; i < Math.max(1, X.rows.length); i += PER) {
        pages.push(letterPage(head, logo, [css.cloneNode(true), h("table", { class: "rl" }, h("thead", null, h("tr", null, X.head.map((x) => h("th", null, x)))),
          h("tbody", null, X.rows.slice(i, i + PER).map((r) => h("tr", null, r.map((c) => h("td", null, typeof c === "number" ? num(c) : String(c ?? "")))))))]));
      }
      return makePdf(pages, fileName("pdf"), onStep);
    } });
  }

  el.append(
    pageHead(t("lb_title"),
      h("button", { class: "btn", type: "button", onclick: exportXlsx }, "📊 ", t("ol_export_xlsx")),
      h("button", { class: "btn", type: "button", onclick: exportPdf }, "📄 ", t("ol_export_pdf"))),
    h("p", { class: "sub" }, daily ? t("lb_hint_daily", { n: num(balDays(data.cap)) }) : t("lb_hint_yearly")),
    h("div", { class: "filters row" }, h("label", { class: "row", style: { gap: "6px" } }, t("lb_as_of_label"), asOf), dept,
      h("label", { class: "row", style: { gap: "6px" } }, overOnly, t("lb_over_only"))),
    tableBox,
    ["hr", "admin"].includes(me.user.role) && !daily ? switchCard({ me, settings }) : null);
  draw();
}
