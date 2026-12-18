// The requests log (HR / Admin: everyone; a manager: their team) — three organised views instead of one long list:
//  · Awaiting action: what is waiting for my decision now, oldest first, how long it has waited (orange after a day, red
//    after two), with Approve / Reject / Return on each row (a comment is needed to reject or return);
//  · By status: tabs with counts (Pending · Approved · Rejected · Returned · All), filters, 25 one-line rows a page;
//  · By employee: a line per person with their totals; a tap opens their file at the "Requests" tab.
// The view is remembered per user; each view exports to Excel and PDF (with the preview).
import { keepQuery } from "../nav.js";
import { api } from "../api.js";
import { t, nm, getLang } from "../i18n.js";
import { h, clear, select, pageHead, empty, num, dmy, toast, errText, confirm, when, todayIso, dateTime } from "../ui.js";
import { decide } from "./request.js";
import { saveXlsx } from "../xlsx-out.js";
import { pdfPreview } from "../pdf-preview.js";
import { letterPage, logoData, makePdf } from "../att-pdf.js";

const STATUS_TABS = ["pending", "approved", "rejected", "returned", "all"];
const GROUPS = ["leave", "permission", "break", "mission", "trip", "remote", "overtime", "other"];
const VIEWS = ["awaiting", "status", "employee"];
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
const iso = (d) => d.toISOString().slice(0, 10);
const deptOf = (r) => (getLang() === "en" ? r.dept_en || r.dept_ar : r.dept_ar || r.dept_en) || "—";
const decidedName = (r) => nm({ name_ar: r.decided_ar, name_en: r.decided_en }) || r.decided_username || (r.first_ar || r.first_en ? nm({ name_ar: r.first_ar, name_en: r.first_en }) : "");
/** "Approved by manager · name · time" (sick leave: "by HR" — the one type HR decides); the manager's decision is final */
const decidedBy = (r) => {
  const name = decidedName(r);
  if (!name || !["approved", "rejected"].includes(r.status) || !r.decided_by) return name;
  const who = r.type === "sick" && r.first_approved_by && r.first_approved_by !== r.decided_by ? "hr" : "manager";
  return `${t(`rl_${r.status}_by_${who}`)} · ${name}${r.decided_at ? ` · ${dateTime(r.decided_at)}` : ""}`;
};
/** The one Status cell (the decision merged in): «Pending · 2 d 3 h», after the decision «Approved · name · 18/12».
 *  The status and the date are never cut; only the name may be (full text in the tooltip). */
const shortDay = (iso) => { const d = String(iso).slice(0, 10); return d.slice(0, 4) === new Date().toISOString().slice(0, 4) ? dmy(d).replace(/\/\d{4}$/, "") : dmy(d); };
function statusCell(r) {
  const b = h("span", { class: `badge b-${r.status}` }, t("rs_" + r.status));
  const name = decidedName(r);
  const tip = r.status === "pending" ? "" : decidedBy(r);
  const meta = r.status === "pending" ? (r.waiting_since || r.created_at ? [h("span", { class: "rl-nw" }, waitedText(r.waiting_since || r.created_at))] : [])
    : [name ? h("span", { class: "rl-dn" }, name) : null, r.decided_at ? h("span", { class: "rl-nw" }, name ? " · " : "", h("span", { dir: "ltr" }, shortDay(r.decided_at))) : null].filter(Boolean);
  return h("span", { class: "rl-st", title: tip || null }, b, meta.length ? h("span", { class: "rl-stm" }, " · ", ...meta) : null);
}
/** How long a request has been waiting: "5 h", "2 d 3 h" — orange after 24 h, red after 48 h. */
const waitedText = (since, now = Date.now()) => waited(since, now).textContent.replace(/^⏱\s*/, ""); // the same text in Excel / PDF
function waited(since, now = Date.now()) {
  const hrs = Math.max(0, Math.floor((now - Date.parse(since)) / 36e5));
  const text = hrs < 24 ? t("rl_h", { n: num(hrs) }) : t("rl_dh", { d: num(Math.floor(hrs / 24)), h: num(hrs % 24) });
  return h("span", { class: `badge ${hrs > 48 ? "b-rejected" : hrs > 24 ? "b-pending" : "b-cancelled"}`, title: dmy(since) }, "⏱ ", text);
}
/** The period's dates: this week (Sunday–Saturday), this month, last month, or the dates typed in. */
function periodDates(p, from, to) {
  const today = new Date(todayIso() + "T00:00:00Z"), y = today.getUTCFullYear(), m = today.getUTCMonth();
  if (p === "week") { const s = new Date(today); s.setUTCDate(s.getUTCDate() - s.getUTCDay()); const e = new Date(s); e.setUTCDate(e.getUTCDate() + 6); return [iso(s), iso(e)]; }
  if (p === "month") return [iso(new Date(Date.UTC(y, m, 1))), iso(new Date(Date.UTC(y, m + 1, 0)))];
  if (p === "last") return [iso(new Date(Date.UTC(y, m - 1, 1))), iso(new Date(Date.UTC(y, m, 0)))];
  if (p === "custom") return [from || "", to || ""];
  return ["", ""];
}

export async function render(el, _p, { me, can, opts, query }) {
  const KEY = `rl-view-${me.user.id}`;
  let view = query.get("view") || store.get(KEY) || "awaiting"; if (!VIEWS.includes(view)) view = "awaiting";
  let tab = query.get("status") || "pending", page = Math.max(1, Number(query.get("page")) || 1), awaiting = { items: [], count: 0 }, last = null;
  // filters
  const typeSel = select("group", [["", `${t("rl_type")}: ${t("all")}`], ...GROUPS.map((g) => [g, t("rg_" + g)])], query.get("group") || "");
  const perSel = select("period", [["", `${t("rl_period")}: ${t("per_any")}`], ["week", t("per_week")], ["month", t("per_month")], ["last", t("per_last")], ["custom", t("per_custom")]], query.get("period") || "");
  const custom0 = query.get("period") === "custom";
  const from = h("input", { type: "date", "aria-label": t("holiday_from"), hidden: !custom0, value: custom0 ? query.get("from") || "" : "" }), to = h("input", { type: "date", "aria-label": t("holiday_to"), hidden: !custom0, value: custom0 ? query.get("to") || "" : "" });
  const [depts, emps] = await Promise.all([api.get("/api/departments").catch(() => ({ items: [] })), api.get("/api/employees").catch(() => ({ items: [] }))]);
  const deptSel = select("dept", [["", `${t("f_department")}: ${t("all")}`], ...depts.items.filter((d) => d.active).map((d) => [d.id, nm(d)])], query.get("dept") || "");
  const empSel = select("employee", [["", `${t("employee")}: ${t("all")}`], ...emps.items.map((e) => [e.id, `${nm(e)} · ${e.emp_no}`])], query.get("employee") || "");
  const search = h("input", { type: "search", placeholder: t("rl_search"), "aria-label": t("rl_search"), value: query.get("q") || "" });
  const filterBar = h("div", { class: "toolbar rl-filters" }, typeSel, perSel, from, to, depts.items.length > 1 ? deptSel : null, emps.items.length > 1 ? empSel : null, search);
  const qs = (extra = {}) => {
    const p = new URLSearchParams();
    if (typeSel.value) p.set("group", typeSel.value);
    const [f, tt] = periodDates(perSel.value, from.value, to.value); if (f) p.set("from", f); if (tt) p.set("to", tt);
    if (deptSel.value) p.set("dept", deptSel.value); if (empSel.value) p.set("employee", empSel.value);
    if (search.value.trim()) p.set("q", search.value.trim());
    for (const [k, v] of Object.entries(extra)) if (v !== "" && v !== null && v !== undefined) p.set(k, v);
    return p.toString();
  };

  // the view switch (remembered for this user)
  const seg = h("div", { class: "seg rl-views", role: "tablist" });
  const drawSeg = () => seg.replaceChildren(...VIEWS.map((v) => h("button", { type: "button", role: "tab", class: `btn small${v === view ? " on" : ""}`, "aria-selected": String(v === view),
    onclick: () => { view = v; store.set(KEY, v); page = 1; drawSeg(); load(); } }, t("rl_view_" + v), v === "awaiting" && awaiting.count ? h("span", { class: "pill" }, num(awaiting.count)) : null)));
  const box = h("div"), out = h("div", { class: "rl-main" });
  const xlsBtn = h("button", { class: "btn", type: "button", onclick: () => exportXlsx() }, "⬇ ", t("ol_export_xlsx"));
  const pdfBtn = h("button", { class: "btn", type: "button", onclick: () => exportPdf() }, "📄 ", t("ol_export_pdf"));
  el.append(pageHead(t("rl_title"), xlsBtn, pdfBtn), seg, box, out);

  let timer = null;
  for (const s of [typeSel, deptSel, empSel, from, to]) s.addEventListener("change", () => { page = 1; load(); });
  perSel.addEventListener("change", () => { from.hidden = to.hidden = perSel.value !== "custom"; page = 1; load(); });
  search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { page = 1; load(); }, 300); });

  // ---------------------------------------------------------------- awaiting action
  async function act(r, action) {
    let ok = false;
    if (action === "return") {
      const c = await confirm(t("return_q"), { input: t("return_reason"), required: true, okText: t("return_req"), danger: true });
      if (c === null) return;
      try { await api.post(`/api/requests/${r.id}/return`, { comment: c }); toast(t("returned_ok")); ok = true; } catch (e) { toast(errText(e), "bad"); }
    } else ok = await decide(r.id, action, { ...r, type: r.type === "break" ? "x" : r.type }); // a comment is always asked for to reject here
    if (ok) load();
  }
  const reqLink = (r, text) => h("a", { href: `#/leave/${r.id}` }, text);
  const who = (r) => h("span", { class: "rl-who" }, h("b", null, nm(r) || "—"), h("small", null, r.emp_no));
  function awaitingBox(full) {
    const items = full ? awaiting.items : awaiting.items.slice(0, 5);
    const rows = items.map((r) => h("tr", { "data-req": r.id },
      h("td", { "data-label": t("employee") }, reqLink(r, who(r))),
      h("td", { "data-label": t("rl_col_type") }, t("lt_" + r.type)),
      h("td", { "data-label": t("rl_when") }, when(r)),
      h("td", { "data-label": t("rl_submitted") }, dmy(r.created_at)),
      h("td", { "data-label": t("rl_waiting") }, waited(r.waiting_since)),
      h("td", { class: "rl-acts" }, h("div", { class: "row" },
        h("button", { class: "btn small ok", type: "button", onclick: () => act(r, "approve") }, t("approve")),
        h("button", { class: "btn small danger", type: "button", onclick: () => act(r, "reject") }, t("reject")),
        h("button", { class: "btn small", type: "button", onclick: () => act(r, "return") }, "↩ ", t("return_req"))))));
    return h("section", { class: `card rl-await${full ? "" : " compact"}` },
      h("div", { class: "card-head" }, h("h2", null, t("rl_view_awaiting"), " ", h("span", { class: `badge ${awaiting.count ? "b-pending" : ""}` }, num(awaiting.count))),
        !full && awaiting.count > 5 ? h("button", { class: "btn small", type: "button", onclick: () => { view = "awaiting"; store.set(KEY, view); drawSeg(); load(); } }, t("rl_show_all", { n: num(awaiting.count) })) : null),
      awaiting.count ? h("div", { class: "table-wrap" }, h("table", { class: "rl-table" },
        h("thead", null, h("tr", null, [t("employee"), t("rl_col_type"), t("rl_when"), t("rl_submitted"), t("rl_waiting"), ""].map((x) => h("th", null, x)))),
        h("tbody", null, rows))) : empty(t("rl_awaiting_empty")));
  }

  // ---------------------------------------------------------------- by status
  function statusView(L) {
    const tabs = h("div", { class: "seg rl-tabs", role: "tablist" }, STATUS_TABS.map((k) => h("button", { type: "button", role: "tab", class: `btn small${k === tab ? " on" : ""}`, "aria-selected": String(k === tab),
      onclick: () => { tab = k; page = 1; load(); } }, t(k === "all" ? "all" : "rs_" + k), " ", h("span", { class: "pill" }, num(L.counts[k] || 0)))));
    const pages = Math.max(1, Math.ceil(L.total / L.per));
    const pager = pages > 1 ? h("div", { class: "row rl-pager" },
      h("button", { class: "btn small", type: "button", disabled: page <= 1, onclick: () => { page--; load(); } }, getLang() === "ar" ? "›" : "‹"),
      h("span", null, t("rl_page", { p: num(page), n: num(pages) })),
      h("button", { class: "btn small", type: "button", disabled: page >= pages, onclick: () => { page++; load(); } }, getLang() === "ar" ? "‹" : "›")) : null;
    return [tabs, filterBar, L.items.length ? h("div", { class: "table-wrap" }, h("table", { class: "rl-table" },
      h("thead", null, h("tr", null, [t("employee"), t("rl_col_type"), t("rl_when"), t("rl_submitted"), t("status")].map((x) => h("th", null, x)))),
      h("tbody", null, L.items.map((r) => h("tr", { "data-req": r.id },
        h("td", { "data-label": t("employee") }, reqLink(r, who(r))),
        h("td", { "data-label": t("rl_col_type") }, t("lt_" + r.type)),
        h("td", { "data-label": t("rl_when") }, when(r)),
        h("td", { "data-label": t("rl_submitted") }, dmy(r.created_at)),
        h("td", { "data-label": t("status") }, statusCell(r))))))) : empty(), pager];
  }

  // ---------------------------------------------------------------- by employee
  function employeeView(rows) {
    const open = (r) => (me.employee && me.employee.id === r.employee_id ? "#/me?tab=requests" : `#/staff/${r.employee_id}?tab=requests`);
    return [filterBar, rows.length ? h("div", { class: "table-wrap" }, h("table", { class: "rl-table rl-click" },
      h("thead", null, h("tr", null, [t("employee"), t("f_department"), t("rl_total"), t("rs_pending"), t("rs_approved"), t("rs_rejected"), t("rs_returned")].map((x, i) => h("th", { class: i >= 2 ? "num" : null }, x)))),
      h("tbody", null, rows.map((r) => h("tr", { "data-lt-click": "", onclick: () => { location.hash = open(r); } },
        h("td", { "data-label": t("employee") }, h("a", { href: open(r) }, who(r))),
        h("td", { "data-label": t("f_department") }, deptOf(r)),
        ...["total", "pending", "approved", "rejected", "returned"].map((k) => h("td", { class: "num", "data-label": t(k === "total" ? "rl_total" : "rs_" + k) }, r[k] ? h("b", { class: k === "pending" ? "warn-text" : null }, num(r[k])) : "0"))))))) : empty()];
  }

  let seq = 0; // only the latest load draws: an older, slower answer never overwrites a newer one
  async function load() {
    const my = ++seq;
    // the whole view in the address: Back (from a request or a person) returns to the same tab, filters and page
    const cust = perSel.value === "custom";
    keepQuery({ view: view === "awaiting" ? null : view, status: tab === "pending" ? null : tab, page: page > 1 ? page : null, group: typeSel.value, period: perSel.value,
      from: cust ? from.value : null, to: cust ? to.value : null, dept: deptSel.value, employee: empSel.value, q: search.value.trim() });
    try {
      const aw = await api.get("/api/requests/awaiting");
      if (my !== seq) return;
      awaiting = aw;
      drawSeg();
      const showBox = awaiting.count || view === "awaiting";
      clear(box).append(...(showBox ? [awaitingBox(view === "awaiting")] : []));
      if (view === "awaiting") { last = { view, rows: awaiting.items }; clear(out); return; }
      if (view === "status") {
        const L = await api.get(`/api/requests/log?${qs({ status: tab === "all" ? "" : tab, page })}`);
        if (my !== seq) return;
        last = { view, tab, total: L.total }; clear(out).append(...statusView(L).filter(Boolean));
      } else {
        const E = await api.get(`/api/requests/by-employee?${qs()}`);
        if (my !== seq) return;
        last = { view, rows: E.items }; clear(out).append(...employeeView(E.items).filter(Boolean));
      }
    } catch (e) { clear(out).append(empty(errText(e))); }
  }

  // ---------------------------------------------------------------- exports (the view on screen, every row)
  async function rowsForExport() {
    if (view === "awaiting") return { head: [t("emp_no_short"), t("employee"), t("rl_col_type"), t("rl_when"), t("rl_submitted"), t("rl_waiting")], rows: awaiting.items.map((r) => [r.emp_no, nm(r), t("lt_" + r.type), when(r), dmy(r.created_at), waitedText(r.waiting_since)]) };
    if (view === "status") {
      const L = await api.get(`/api/requests/log?${qs({ status: tab === "all" ? "" : tab, per: "all" })}`);
      return { head: [t("emp_no_short"), t("employee"), t("rl_col_type"), t("rl_when"), t("rl_submitted"), t("status"), t("rl_decided_by")],
        rows: L.items.map((r) => [r.emp_no, nm(r), t("lt_" + r.type), when(r), dmy(r.created_at), t("rs_" + r.status), decidedBy(r) || "—"]) };
    }
    const E = await api.get(`/api/requests/by-employee?${qs()}`);
    return { head: [t("emp_no_short"), t("employee"), t("f_department"), t("rl_total"), t("rs_pending"), t("rs_approved"), t("rs_rejected"), t("rs_returned")],
      rows: E.items.map((r) => [r.emp_no, nm(r), deptOf(r), r.total, r.pending, r.approved, r.rejected, r.returned]) };
  }
  const subtitle = () => [t("rl_view_" + view), view === "status" ? t(tab === "all" ? "all" : "rs_" + tab) : null, typeSel.value ? t("rg_" + typeSel.value) : null,
    perSel.value ? (perSel.value === "custom" ? `${dmy(from.value)} – ${dmy(to.value)}` : t("per_" + perSel.value)) : null,
    deptSel.value ? deptSel.selectedOptions[0].textContent : null, empSel.value ? empSel.selectedOptions[0].textContent : null,
    search.value.trim() ? `🔍 ${search.value.trim()}` : null].filter(Boolean).join(" · ");
  const fileName = (ext) => `nama-requests-${view}-${todayIso()}.${ext}`;
  async function exportXlsx() {
    try { const X = await rowsForExport(); await saveXlsx([{ name: t("rl_view_" + view).slice(0, 30), rows: [X.head, ...X.rows] }], fileName("xlsx")); }
    catch (e) { toast(errText(e), "bad"); }
  }
  function exportPdf() {
    pdfPreview({ title: t("rl_title"), make: async (onStep) => {
      const X = await rowsForExport(), logo = await logoData(), PER = 22, pages = [];
      const head = { title: t("rl_title"), period: subtitle(), range: "", generated: new Date().toISOString(), by: nm(me.employee) || me.user.username, note: t("pdf_confidential") };
      const css = h("style", null, ".rl td,.rl th{font-size:9.5px;padding:3px 5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:22px}.rl th{white-space:normal;line-height:1.2;background:#eef3f2;color:#154540}.rl{table-layout:auto;width:100%;border-collapse:collapse}.rl tr:nth-child(even) td{background:#f7f9f8}");
      for (let i = 0; i < Math.max(1, X.rows.length); i += PER) {
        const part = X.rows.slice(i, i + PER);
        pages.push(letterPage(head, logo, [css.cloneNode(true), h("h2", null, subtitle(), h("small", null, `${num(X.rows.length)}${X.rows.length > PER ? ` · ${num(i + 1)}–${num(Math.min(i + PER, X.rows.length))}` : ""}`)),
          h("table", { class: "rl" }, h("thead", null, h("tr", null, X.head.map((x) => h("th", null, x)))), h("tbody", null, part.map((r) => h("tr", null, r.map((c) => h("td", null, String(c ?? "")))))))]));
      }
      return makePdf(pages, fileName("pdf"), onStep);
    } });
  }

  drawSeg();
  await load();
}
