// Pantry › Reports (Admin, HR, the CEO, the Chairman): a period (Today, This week, This month, Custom); the totals; by
// department; who orders most; by item; by office boy (orders handled, minutes to accept and to deliver, rating); the busiest
// hours and days; meetings and guests. Every box opens its list of orders. Export to Excel and PDF (with the preview).
// A second tab, "Response & speed" (?tab=speed): how fast orders are accepted and delivered (see ../pantry-speed.js).
import { keepQuery, keepFilters, qget } from "../nav.js";
import { api } from "../api.js";
import { t, nm, getLang } from "../i18n.js";
import { h, toast, errText, num, pageHead, empty, dmy, todayIso } from "../ui.js";
import { saveXlsx } from "../xlsx-out.js";
import { pdfPreview } from "../pdf-preview.js";
import { letterPage, logoData, makePdf } from "../att-pdf.js";
import { lineText, statusBadge, timeOf, placeText } from "../pantry.js";
import { speedView, speedSheets, speedPdf, loadSpeed } from "../pantry-speed.js";

const iso = (d) => d.toISOString().slice(0, 10);
const WD = (d) => new Intl.DateTimeFormat(getLang() === "ar" ? "ar-OM" : "en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 10, 1 + d))); // 1 Nov 2026 is a Sunday

export async function render(el, _p, { me, query }) {
  if (!["hr", "admin", "ceo", "chairman"].includes(me.user.role)) throw { status: 403 };
  let period = ["today", "week", "month", "custom"].includes(query.get("period")) ? query.get("period") : "today";
  const from = h("input", { type: "date", value: query.get("from") || todayIso(), hidden: period !== "custom", "aria-label": t("holiday_from") }), to = h("input", { type: "date", value: query.get("to") || todayIso(), hidden: period !== "custom", "aria-label": t("holiday_to") });
  const range = () => {
    const d = new Date(todayIso() + "T00:00:00Z");
    if (period === "today") return [iso(d), iso(d)];
    if (period === "week") { const s = new Date(d); s.setUTCDate(d.getUTCDate() - d.getUTCDay()); const e = new Date(s); e.setUTCDate(s.getUTCDate() + 6); return [iso(s), iso(e)]; }
    if (period === "month") return [iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))), iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)))];
    return [from.value, to.value];
  };
  const seg = h("div", { class: "seg" }, ["today", "week", "month", "custom"].map((k) => h("button", { type: "button", class: `btn small${k === period ? " on" : ""}`, "data-k": k,
    onclick: () => { period = k; keepQuery({ period: k === "today" ? null : k, from: k === "custom" ? from.value : null, to: k === "custom" ? to.value : null }); seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.k === k)); from.hidden = to.hidden = k !== "custom"; load(); } }, t("pt_" + k))), from, to);
  for (const i of [from, to]) i.addEventListener("change", () => { keepQuery({ from: from.value, to: to.value }); load(); });
  const out = h("div");
  let R = null, SP = null, tab = query.get("tab") === "speed" ? "speed" : "overview";
  const tabs = h("div", { class: "tabs pt-tabs", role: "tablist" }, [["overview", t("pt_tab_overview")], ["speed", t("pt_tab_speed")]].map(([k, label]) => h("button", { type: "button", role: "tab", class: `tab${k === tab ? " on" : ""}`, "aria-selected": String(k === tab), "data-k": k,
    onclick: () => { tab = k; keepQuery({ tab: k === "speed" ? "speed" : null }); tabs.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b.dataset.k === k); b.setAttribute("aria-selected", String(b.dataset.k === k)); }); load(); } }, label)));
  el.append(pageHead(t("pt_reports"),
      ["hr", "admin"].includes(me.user.role) ? h("a", { class: "btn", href: "#/pantry/menu" }, "🍵 ", t("pt_menu_edit")) : null,
      h("button", { class: "btn", type: "button", onclick: () => xlsx() }, "⬇ ", t("ol_export_xlsx")),
      h("button", { class: "btn", type: "button", onclick: () => pdf() }, "📄 ", t("ol_export_pdf"))),
    tabs, seg, out);

  // a box's list of orders
  async function openList(title, filter) {
    const [f, tt] = range();
    const dlg = h("dialog", { class: "dialog wide" }, h("div", { class: "viewer-head" }, h("b", { style: { flex: 1 } }, title), h("button", { class: "btn small", type: "button", "aria-label": t("close"), onclick: () => dlg.close() }, "✕")), h("div", { class: "loading" }, t("loading")));
    dlg.addEventListener("close", () => dlg.remove()); document.body.append(dlg); dlg.showModal();
    try {
      const { items } = await api.get(`/api/pantry/orders?${new URLSearchParams({ from: f, to: tt, ...filter })}`);
      dlg.lastChild.replaceWith(items.length ? h("div", { class: "table-wrap" }, h("table", { class: "rl-table" },
        h("thead", null, h("tr", null, [t("pt_when"), t("pt_who"), t("pt_items"), t("pt_place"), t("pt_by"), t("pt_status")].map((x) => h("th", null, x)))),
        h("tbody", null, items.map((o) => h("tr", null, h("td", { "data-label": t("pt_when") }, `${dmy(o.created_at)} ${timeOf(o.created_at)}`), h("td", { "data-label": t("pt_who") }, nm(o)),
          h("td", { "data-label": t("pt_items") }, o.items.map(lineText).join("، ")), h("td", { "data-label": t("pt_place") }, placeText(o)),
          h("td", { "data-label": t("pt_by") }, nm({ name_ar: o.taker_ar, name_en: o.taker_en }) || o.taker_username || "—"), h("td", { "data-label": t("pt_status") }, statusBadge(o.status))))))) : empty());
    } catch (e) { dlg.lastChild.replaceWith(empty(errText(e))); }
  }
  const tile = (label, value, filter, title = label) => h("button", { type: "button", class: "card tile pt-tile-k", onclick: () => openList(title, filter) }, h("div", { class: "n" }, value), h("div", { class: "l" }, label));
  const table = (title, head, rows) => h("section", { class: "card" }, h("h2", null, title), rows.length ? h("div", { class: "table-wrap" }, h("table", { class: "rl-table rl-click" },
    h("thead", null, h("tr", null, head.map((x, i) => h("th", { class: i ? "num" : null }, x)))), h("tbody", null, rows))) : empty());
  const row = (cells, onclick) => h("tr", { onclick }, cells.map((c, i) => h("td", { class: i ? "num" : null, "data-label": "" }, c)));
  const bar = (n, max) => h("span", { class: "pt-bar" }, h("i", { style: { width: `${max ? Math.round((n / max) * 100) : 0}%` } }), h("b", null, num(n)));

  async function load() {
    const [f, tt] = range(); if (!f || !tt) return;
    if (tab === "speed") {
      try { SP = await loadSpeed(f, tt); } catch (e) { out.replaceChildren(empty(errText(e))); return; }
      out.replaceChildren(speedView(SP, { me, reload: load }));
      return;
    }
    try { R = await api.get(`/api/pantry/report?from=${f}&to=${tt}`); } catch (e) { out.replaceChildren(empty(errText(e))); return; }
    const T = R.total, maxH = Math.max(0, ...R.hours.map((x) => x.orders)), maxD = Math.max(0, ...R.weekdays.map((x) => x.orders));
    out.replaceChildren(
      h("div", { class: "grid tiles" },
        tile(t("pt_k_orders"), num(T.orders), {}), tile(t("pt_k_items"), num(T.items), {}), tile(t("pt_k_delivered"), num(T.delivered), { status: "delivered" }),
        tile(t("pt_k_meeting"), `${num(T.meeting)} · 👥 ${num(T.guests)}`, { meeting: "1" }), tile(t("pt_k_cancel"), num(T.cancelled), { status: "cancelled" }),
        tile(t("pt_k_unavail"), num(T.unavailable), { status: "unavailable" }), tile(t("pt_k_rating"), T.rating === null ? "—" : `★ ${num(T.rating)}`, { status: "delivered" })),
        table(t("pt_by_boy"), [t("role_pantry"), t("pt_handled"), t("pt_avg_accept"), t("pt_avg_deliver"), t("pt_rating")], R.boys.map((b) =>
          row([nm(b) || b.username, num(b.handled), b.avgAccept ?? "—", b.avgDeliver ?? "—", b.rating === null ? "—" : `★ ${num(b.rating)}`], () => openList(nm(b) || b.username, { boy: b.id })))),
      h("div", { class: "grid cols2" },
        table(t("pt_by_dept"), [t("f_department"), t("pt_k_orders")], R.departments.map((d) => row([nm(d) || "—", num(d.orders)], () => openList(nm(d) || "—", { dept: d.id ?? "none" })))),
        table(t("pt_top_staff"), [t("pt_who"), t("pt_k_orders")], R.staff.map((s) => row([`${nm(s)} · ${s.emp_no}`, num(s.orders)], () => openList(nm(s), { employee: s.id })))),
        table(t("pt_by_item"), [t("pt_items"), t("pt_qty"), t("pt_k_orders")], R.items.map((i) => row([nm(i), num(i.qty), num(i.orders)], () => openList(nm(i), { item: i.id ?? "" })))),
        table(t("pt_by_hour"), [t("pt_when"), t("pt_k_orders")], R.hours.map((x) => row([`${String(x.hour).padStart(2, "0")}:00`, bar(x.orders, maxH)], () => openList(`${x.hour}:00`, { hour: x.hour })))),
        table(t("pt_by_day"), [t("date"), t("pt_k_orders")], R.weekdays.map((x) => row([WD(x.weekday), bar(x.orders, maxD)], () => openList(WD(x.weekday), { weekday: x.weekday }))))));
  }

  // exports: the same tables
  const sheets = () => [
    [t("pt_reports"), [[t("pt_k_orders"), R.total.orders], [t("pt_k_items"), R.total.items], [t("pt_k_delivered"), R.total.delivered], [t("pt_k_meeting"), R.total.meeting], [t("pt_people"), R.total.guests], [t("pt_k_cancel"), R.total.cancelled], [t("pt_k_unavail"), R.total.unavailable], [t("pt_k_rating"), R.total.rating ?? "—"]]],
    [t("pt_by_dept"), [[t("f_department"), t("pt_k_orders")], ...R.departments.map((d) => [nm(d) || "—", d.orders])]],
    [t("pt_top_staff"), [[t("emp_no_short"), t("pt_who"), t("pt_k_orders")], ...R.staff.map((s) => [s.emp_no, nm(s), s.orders])]],
    [t("pt_by_item"), [[t("pt_items"), t("pt_qty"), t("pt_k_orders")], ...R.items.map((i) => [nm(i), i.qty, i.orders])]],
    [t("pt_by_boy"), [[t("role_pantry"), t("pt_handled"), t("pt_k_delivered"), t("pt_avg_accept"), t("pt_avg_deliver"), t("pt_rating")], ...R.boys.map((b) => [nm(b) || b.username, b.handled, b.delivered, b.avgAccept ?? "", b.avgDeliver ?? "", b.rating ?? ""])]],
    [t("pt_by_hour"), [[t("pt_when"), t("pt_k_orders")], ...R.hours.map((x) => [`${String(x.hour).padStart(2, "0")}:00`, x.orders])]],
    [t("pt_by_day"), [[t("date"), t("pt_k_orders")], ...R.weekdays.map((x) => [WD(x.weekday), x.orders])]],
  ];
  const fname = (ext) => (tab === "speed" ? `nama-hospitality-speed-${SP.from}_${SP.to}.${ext}` : `nama-hospitality-${R.from}_${R.to}.${ext}`);
  async function xlsx() {
    if (tab === "speed" ? !SP : !R) return;
    try { await saveXlsx((tab === "speed" ? speedSheets(SP) : sheets()).map(([name, rows]) => ({ name: name.slice(0, 30), rows })), fname("xlsx")); } catch (e) { toast(errText(e), "bad"); }
  }
  function pdf() {
    if (tab === "speed") {
      if (!SP) return;
      return pdfPreview({ title: t("pt_tab_speed"), make: async (onStep) => {
        const logo = await logoData(), head = { title: `${t("pt_reports")} · ${t("pt_tab_speed")}`, period: SP.from === SP.to ? dmy(SP.from) : `${dmy(SP.from)} – ${dmy(SP.to)}`, range: "", generated: new Date().toISOString(), by: nm(me.employee) || me.user.username, note: t("pdf_confidential") };
        return makePdf(speedPdf(SP).map((content) => letterPage(head, logo, content)), fname("pdf"), onStep);
      } });
    }
    if (!R) return;
    pdfPreview({ title: t("pt_reports"), make: async (onStep) => {
      const logo = await logoData(), head = { title: t("pt_reports"), period: R.from === R.to ? dmy(R.from) : `${dmy(R.from)} – ${dmy(R.to)}`, range: "", generated: new Date().toISOString(), by: nm(me.employee) || me.user.username, note: t("pdf_confidential") };
      const css = () => h("style", null, ".pt td,.pt th{font-size:10px;padding:3px 6px;border-bottom:1px solid #e3e8e6;text-align:start}.pt th{background:#eef3f2;color:#154540}.pt{width:100%;border-collapse:collapse;margin-bottom:12px}.cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}");
      const tbl = ([name, rows]) => h("div", null, h("h2", null, name), h("table", { class: "pt" }, h("tbody", null, rows.map((r, i) => h("tr", null, r.map((c) => h(i || name === t("pt_reports") ? "td" : "th", null, String(c))))))));
      const S = sheets();
      const pages = [letterPage(head, logo, [css(), h("div", { class: "cols" }, S.slice(0, 4).map(tbl))]), letterPage(head, logo, [css(), h("div", { class: "cols" }, S.slice(4).map(tbl))])];
      return makePdf(pages, fname("pdf"), onStep);
    } });
  }
  await load();
}
