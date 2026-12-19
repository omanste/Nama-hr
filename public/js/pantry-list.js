// Hospitality › Reports: a box's list of orders (قائمة طلبات الضيافة). One line per order, grouped by day ("Tue 01/12/2026 —
// 5 orders · average 8 min"): Ordered at | Delivered at | Duration | Employee | Order | Delivery place | By | Status.
//  - Duration = Delivered − Ordered in minutes, green up to the delivery target, orange up to "very late", red above
//    (the targets: Admin and HR, Reports › Response & speed › 🎯). An order not yet delivered counts up live.
//  - Employee: first and family name (the full name on hover); the order: chips (icon, item, ×qty) on one line, "+N" when
//    they don't fit. Sugar, milk and notes are in the order's details (tap a row): each step's time and the minutes between.
//  - Phones: each order is a compact card with the same information. Excel and PDF have the same columns.
import { api } from "./api.js";
import { t, nm, getLang } from "./i18n.js";
import { h, toast, errText, num, empty, dmy, onResize } from "./ui.js";
import { saveXlsx } from "./xlsx-out.js";
import { pdfPreview } from "./pdf-preview.js";
import { letterPage, logoData, makePdf } from "./att-pdf.js";
import { lineText, statusBadge, timeOf, placeText, L2 } from "./pantry.js";

const W = (ar, en) => (getLang() === "ar" ? ar : en);
const OPEN = ["new", "accepted", "on_way"];
const muscatDay = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Muscat" }).format(new Date(iso));
const dayName = (day) => new Intl.DateTimeFormat(getLang() === "ar" ? "ar-OM" : "en-GB", { weekday: getLang() === "ar" ? "long" : "short", timeZone: "UTC" }).format(new Date(day + "T00:00:00Z"));
const minsBetween = (a, b) => (a && b ? Math.max(0, (Date.parse(b) - Date.parse(a)) / 60000) : null);
/** minutes from the order to delivery; for an order still open, to now (live); none for cancelled / not available */
export const duration = (o, now) => (o.delivered_at ? minsBetween(o.created_at, o.delivered_at) : OPEN.includes(o.status) ? minsBetween(o.created_at, now) : null);
/** a duration a person reads at a glance: "8 د", "2 س 15 د", "10 أيام 9 س" (never "14,953 د") */
export function minText(m) {
  if (m === null || m === undefined) return "—";
  if (m < 1) return `<1 ${W("د", "min")}`;
  const r = Math.round(m);
  if (r < 60) return `${num(r)} ${W("د", "min")}`;
  const hrs = Math.floor(r / 60), mm = r % 60;
  if (hrs < 24) return `${num(hrs)} ${W("س", "h")}${mm ? ` ${num(mm)} ${W("د", "min")}` : ""}`;
  const d = Math.floor(hrs / 24), hh = hrs % 24;
  const dw = W(d === 1 ? "يوم" : d === 2 ? "يومان" : d <= 10 ? "أيام" : "يوماً", d === 1 ? "day" : "days");
  return `${num(d)} ${dw}${hh ? ` ${num(hh)} ${W("س", "h")}` : ""}`;
}
/** green up to the delivery target, orange up to "very late", red above */
export const tone = (m, T) => { if (m === null || m === undefined) return ""; const r = Math.round(m); return r <= T.delivery ? "ok" : r <= T.late ? "warn" : "bad"; }; // by the minutes shown
export const fullName = (o) => nm(o) || "—";
/** "نبراس بن هلال بن عبدالله الحوقاني" → "نبراس الحوقاني" (a family name written "Al Hosni" / "آل ..." stays whole) */
export function shortName(o) {
  const w = fullName(o).trim().split(/\s+/);
  if (w.length <= 2) return w.join(" ");
  const last = /^(al|el|آل|ال)$/i.test(w[w.length - 2]) ? `${w[w.length - 2]} ${w[w.length - 1]}` : w[w.length - 1];
  return `${w[0]} ${last}`;
}
export const takerName = (o) => nm({ name_ar: o.taker_ar, name_en: o.taker_en }) || o.taker_username || "—";
const KIND_ICON = { food: "🍽️", task: "📝" };
/** "عصير برتقال ×2", "ماء بارد"; a type that already names the item stays alone ("قهوة تركية", "Black tea") */
function chipText(i) {
  const name = L2(i), v = i.variant ? (getLang() === "ar" ? i.variant_ar || i.variant : i.variant) : "";
  const label = !v ? name : !name || v.toLowerCase().includes(name.toLowerCase()) ? v : getLang() === "ar" ? `${name} ${v}` : `${v} ${name}`;
  return label;
}
const chip = (i) => h("span", { class: "pl-chip", title: lineText(i) }, h("span", { "aria-hidden": "true" }, i.icon || KIND_ICON[i.kind] || "☕"), " ", chipText(i), i.qty > 1 ? h("bdi", { dir: "ltr", class: "pl-qty" }, `×${num(i.qty)}`) : null);

/** the days, newest first: { day, orders, avg } — the average counts delivered orders */
export function byDay(items) {
  const days = new Map();
  for (const o of items) { const d = muscatDay(o.created_at); if (!days.has(d)) days.set(d, []); days.get(d).push(o); }
  return [...days].map(([day, orders]) => {
    const done = orders.filter((o) => o.delivered_at).map((o) => duration(o));
    return { day, orders, avg: done.length ? done.reduce((a, b) => a + b, 0) / done.length : null };
  });
}
const arOrders = (n) => (n === 1 ? "طلب" : n <= 10 ? "طلبات" : "طلبًا");
const dayTitle = (d) => `${dayName(d.day)} ${dmy(d.day)} — ${W(`${num(d.orders.length)} ${arOrders(d.orders.length)}`, `${num(d.orders.length)} order${d.orders.length === 1 ? "" : "s"}`)}${d.avg === null ? "" : ` · ${W("المتوسط", "average")} ${minText(d.avg)}`}`;

/** the chips on one line: those that don't fit are hidden behind "+N" (all shown first, then only the rows that overflow) */
function fitAll(root) {
  const boxes = [...root.querySelectorAll(".pl-chips")];
  for (const b of boxes) { b.querySelectorAll(".pl-chip").forEach((c) => { c.hidden = c.classList.contains("pl-more"); }); }
  const over = boxes.filter((b) => b.scrollWidth > b.clientWidth + 1);
  for (const box of over) {
    const chips = [...box.querySelectorAll(".pl-chip:not(.pl-more)")], more = box.querySelector(".pl-more");
    const fits = () => box.scrollWidth <= box.clientWidth + 1;
    more.hidden = false;
    for (let n = chips.length - 1; n >= 1 && !fits(); n--) { chips[n].hidden = true; more.textContent = `+${num(chips.length - n)}`; }
    if (!fits() && chips.length) { chips[0].hidden = true; more.textContent = `+${num(chips.length)}`; }
  }
}

/** The list (a dialog's body): returns { el, stop } — stop() ends the live counter. */
export function orderList(L, { onOpen = details } = {}) {
  const T = L.targets, started = Date.now(), now0 = Date.parse(L.now || new Date().toISOString());
  const now = () => new Date(now0 + (Date.now() - started)).toISOString();
  const live = [];
  const durCell = (o) => {
    const b = h("span", { class: "pl-dur" });
    const draw = () => { const m = duration(o, now()); b.className = `pl-dur ${tone(m, T)}${!o.delivered_at && OPEN.includes(o.status) ? " live" : ""}`; b.textContent = minText(m); };
    draw(); if (!o.delivered_at && OPEN.includes(o.status)) live.push(draw);
    return b;
  };
  const row = (o) => {
    const chips = h("div", { class: "pl-chips" }, o.items.map(chip), h("span", { class: "pl-chip pl-more", hidden: true }));
    const tr = h("tr", { class: "pl-row", tabindex: "0", onclick: () => onOpen(o, T, now), onkeydown: (e) => { if (e.key === "Enter") onOpen(o, T, now); } },
      h("td", { class: "pl-t1" }, timeOf(o.created_at)),
      h("td", { class: "pl-t2" }, o.delivered_at ? timeOf(o.delivered_at) : "—"),
      h("td", { class: "pl-d" }, durCell(o)),
      h("td", { class: "pl-who", title: fullName(o) }, shortName(o)),
      h("td", { class: "pl-items" }, chips),
      h("td", { class: "pl-place", title: placeText(o) }, placeText(o) || "—"),
      h("td", { class: "pl-by", title: takerName(o) }, takerName(o)),
      h("td", { class: "pl-st" }, statusBadge(o.status)));
    return tr;
  };
  const head = [W("وقت الطلب", "Ordered at"), W("وقت التوصيل", "Delivered at"), W("المدة", "Duration"), t("pt_who"), W("الطلب", "Order"), t("pt_place"), t("pt_by"), t("pt_status")];
  const el = L.items.length ? h("div", { class: "pl-wrap" }, h("table", { class: "pl-table" },
    h("colgroup", null, ["t", "t", "d", "who", "items", "place", "by", "st"].map((c) => h("col", { class: `pl-c-${c}` }))),
    h("thead", null, h("tr", null, head.map((x) => h("th", null, x)))),
    byDay(L.items).map((d) => h("tbody", null, h("tr", { class: "pl-day" }, h("th", { colspan: "8" }, dayTitle(d))), d.orders.map(row))))) : empty();
  if (L.items.length) onResize(el, () => fitAll(el));
  const timer = live.length ? setInterval(() => live.forEach((f) => f()), 30e3) : null;
  return { el, stop: () => clearInterval(timer) };
}

/** An order's details: the full name, every item in full, the place, each step's time and the minutes between. */
export function details(o, T, now = () => new Date().toISOString()) {
  const S = [["new", o.created_at], ["accepted", o.accepted_at], ["on_way", o.on_way_at], ["delivered", o.delivered_at]].filter(([, at]) => at);
  if (o.status === "cancelled") S.push(["cancelled", o.cancelled_at]);
  if (o.status === "unavailable") S.push(["unavailable", o.unavailable_at]);
  const total = duration(o, now());
  const dlg = h("dialog", { class: "dialog pl-detail" },
    h("div", { class: "viewer-head" }, h("b", { style: { flex: 1 } }, fullName(o), o.emp_no ? h("span", { class: "muted" }, ` · ${o.emp_no}`) : null), h("button", { class: "btn small", type: "button", "aria-label": t("close"), onclick: () => dlg.close() }, "✕")),
    h("div", { class: "pl-detail-body" },
      (o.dept_ar || o.dept_en) ? h("div", { class: "sub" }, nm({ name_ar: o.dept_ar, name_en: o.dept_en })) : null,
      h("h3", null, W("الطلب", "Order")),
      h("ul", { class: "pt-lines" }, o.items.map((i) => h("li", null, h("span", { "aria-hidden": "true" }, `${i.icon || KIND_ICON[i.kind] || "☕"} `), lineText(i)))),
      o.note ? h("p", { class: "sub" }, `${t("pt_note")}: ${o.note}`) : null,
      h("p", null, "📍 ", h("b", null, placeText(o) || "—"), o.for_meeting ? h("span", null, " · 👥 ", t("pt_guests", { n: num(o.guests || 0) })) : null),
      h("h3", null, W("المراحل", "Steps")),
      h("ol", { class: "pl-steps" }, S.map(([k, at], i) => h("li", { class: k }, h("b", null, t("ps_" + k)), h("span", null, `${dmy(muscatDay(at))} ${timeOf(at)}`),
        i ? h("small", { class: "muted" }, `+${minText(minsBetween(S[i - 1][1], at))}`) : null))),
      o.status === "unavailable" && o.unavailable_reason ? h("p", { class: "note bad" }, "⚠️ ", o.unavailable_reason) : null,
      h("p", null, h("b", null, o.delivered_at ? W("المدة الكلية: ", "Total: ") : W("ينتظر منذ: ", "Waiting for: ")), h("span", { class: `pl-dur ${tone(total, T)}` }, minText(total))),
      h("p", null, t("pt_by"), ": ", takerName(o))));
  dlg.addEventListener("close", () => dlg.remove()); document.body.append(dlg); dlg.showModal();
}

/** The same columns for Excel and PDF: a day line before each day; the items in full. */
export function listRows(L, head0 = null) {
  const head = [W("وقت الطلب", "Ordered at"), W("وقت التوصيل", "Delivered at"), W("المدة (د)", "Duration (min)"), t("pt_who"), W("الطلب", "Order"), t("pt_place"), t("pt_by"), t("pt_status")];
  const out = [head];
  for (const d of byDay(L.items)) {
    out.push([dayTitle(d), "", "", "", "", "", "", ""]);
    for (const o of d.orders) { const m = duration(o, L.now); out.push([timeOf(o.created_at), o.delivered_at ? timeOf(o.delivered_at) : "—", m === null ? "—" : Math.round(m), fullName(o), o.items.map(lineText).join(W("، ", ", ")), placeText(o) || "—", takerName(o), t("ps_" + o.status)]); }
  }
  return out;
}
const fileBase = (title, from, to) => `nama-hospitality-orders-${String(title).replace(/[\\/:*?"<>|\s]+/g, "-")}-${from}_${to}`;
export async function listXlsx(L, title, from, to) {
  try { await saveXlsx([{ name: W("الطلبات", "Orders"), rows: listRows(L) }], `${fileBase(title, from, to)}.xlsx`); } catch (e) { toast(errText(e), "bad"); }
}
export function listPdf(L, title, from, to, me) {
  pdfPreview({ title, make: async (onStep) => {
    const logo = await logoData(), T = L.targets;
    const head = { title: `${t("pt_reports")} · ${title}`, period: from === to ? dmy(from) : `${dmy(from)} – ${dmy(to)}`, range: "", generated: new Date().toISOString(), by: nm(me.employee) || me.user.username, note: t("pdf_confidential") };
    const css = h("style", null, ".pl td,.pl th{font-size:9.5px;padding:3px 5px;border-bottom:1px solid #e3e8e6;text-align:start;vertical-align:top}.pl thead th{background:#eef3f2;color:#154540}.pl .day th{background:#f7f3e8;color:#6b5420}.pl{width:100%;border-collapse:collapse;table-layout:fixed}.pl td,.pl th{white-space:normal!important;overflow-wrap:anywhere;word-break:break-word}.pl .ok{color:#1F7A4D;font-weight:700}.pl .warn{color:#A86500;font-weight:700}.pl .bad{color:#B42318;font-weight:700}");
    const rows = listRows(L), [hd, ...body] = rows, PER = 18, pages = []; // rows may wrap to two lines
    for (let i = 0; i < Math.max(1, body.length); i += PER) {
      const part = body.slice(i, i + PER);
      pages.push(letterPage(head, logo, [css, h("table", { class: "pl" }, h("colgroup", null, [7, 7, 6, 17, 31, 14, 10, 8].map((w) => h("col", { style: { width: `${w}%` } }))), h("thead", null, h("tr", null, hd.map((c) => h("th", null, c)))),
        h("tbody", null, part.map((r) => (r.slice(1).every((c) => c === "") ? h("tr", { class: "day" }, h("th", { colspan: "8" }, r[0]))
          : h("tr", null, r.map((c, k) => h("td", { class: k === 2 && typeof c === "number" ? tone(c, T) : null }, k === 2 && typeof c === "number" ? minText(c) : String(c))))))))]));
    }
    return makePdf(pages, `${fileBase(title, from, to)}.pdf`, onStep);
  } });
}

/** The dialog: the title, Excel / PDF, the list. */
export async function openOrderList(title, from, to, filter, me) {
  const dlg = h("dialog", { class: "dialog xwide pl-dialog" }, h("div", { class: "viewer-head" }, h("b", { style: { flex: 1 } }, title),
    h("button", { class: "btn small", type: "button", disabled: true, "data-x": "xlsx" }, "⬇ ", W("إكسل", "Excel")),
    h("button", { class: "btn small", type: "button", disabled: true, "data-x": "pdf" }, "📄 PDF"),
    h("button", { class: "btn small", type: "button", "aria-label": t("close"), onclick: () => dlg.close() }, "✕")), h("div", { class: "loading" }, t("loading")));
  let list = null;
  dlg.addEventListener("close", () => { if (list) list.stop(); dlg.remove(); }); document.body.append(dlg); dlg.showModal();
  try {
    const L = await api.get(`/api/pantry/orders?${new URLSearchParams({ from, to, ...filter })}`);
    list = orderList(L);
    dlg.lastChild.replaceWith(list.el);
    const [bx, bp] = dlg.querySelectorAll("[data-x]");
    if (L.items.length) { bx.disabled = bp.disabled = false; bx.onclick = () => listXlsx(L, title, from, to); bp.onclick = () => listPdf(L, title, from, to, me); }
  } catch (e) { dlg.lastChild.replaceWith(empty(errText(e))); }
}
