// #/pantry — the office boy's work screen (phone first; he also has every staff page: Home with check-in, leave, attendance, profile). Open orders oldest first: who ordered, the items, the place, how
// long it has waited (red after 10 minutes); big buttons Accept → On the way → Delivered, "Not available" with a reason.
// A new order rings (once he has tapped "Turn on sound": phones only play sound after a tap) and vibrates; it also arrives as
// a notification. The first to accept takes it; the others see who did. HR and Admin: the live board (view only). Everyone else: their own orders, live.
import { api } from "../api.js";
import { t, nm, getLang } from "../i18n.js";
import { h, toast, errText, confirm, num, pageHead, empty, todayIso } from "../ui.js";
import { myOrders, openOrder, lineText, statusBadge, steps, timeOf, placeText } from "../pantry.js";
import { duration, minText, fullName, takerName, listXlsx, listPdf } from "../pantry-list.js";
import { menuEditor, menuXlsx, menuPdf } from "./pantry-menu.js";
import { keepTab } from "../nav.js";

let audio = null;
function ring() {
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    const tone = (f, at, d) => { const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = f; o.connect(g); g.connect(audio.destination); g.gain.setValueAtTime(0.25, audio.currentTime + at); g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + at + d); o.start(audio.currentTime + at); o.stop(audio.currentTime + at + d); };
    tone(880, 0, 0.25); tone(1175, 0.28, 0.35);
  } catch { /* no sound on this device */ }
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
}

const waited = (o, now) => Math.max(0, Math.floor((now - Date.parse(o.created_at)) / 60000));
const doneLine = (o) => h("div", { class: "pt-doneline" }, h("span", null, timeOf(o.created_at)), h("b", null, nm(o)), h("span", { class: "grow muted" }, o.items.map(lineText).join("، ")), statusBadge(o.status));
function card(o, now, { mine = false, readOnly = false, step = null } = {}) {
  const w = waited(o, now), taker = nm({ name_ar: o.taker_ar, name_en: o.taker_en }) || o.taker_username;
  const big = (label, cls, fn) => h("button", { class: `btn pt-big ${cls}`, type: "button", onclick: fn }, label);
  return h("div", { class: `card pt-qcard${o.status === "new" && w >= 10 ? " late" : ""}${mine ? " mine" : ""}` },
    h("div", { class: "card-head" }, h("div", null, h("b", { class: "pt-who" }, nm(o) || "—"), h("div", { class: "sub" }, `${o.emp_no} · ${(o.dept_ar || o.dept_en) ? nm({ name_ar: o.dept_ar, name_en: o.dept_en }) : ""}`)),
      h("div", { class: "pt-qside" }, statusBadge(o.status), o.status === "new" ? h("span", { class: `badge ${w >= 10 ? "b-rejected" : "b-pending"}` }, "⏱ ", t("pt_waiting", { n: num(w) })) : null)),
    h("div", { class: "pt-place" }, "📍 ", h("b", null, placeText(o)), o.for_meeting ? h("span", null, " · 👥 ", t("pt_guests", { n: num(o.guests || 0) })) : null),
    h("ul", { class: "pt-lines big" }, o.items.map((i) => h("li", null, lineText(i)))),
    steps(o),
    taker && o.status !== "new" ? h("div", { class: "sub" }, mine && !readOnly ? h("span", { class: "badge b-approved" }, t("pt_mine_badge")) : t("pt_taken_by", { name: taker })) : null,
    !readOnly && o.status === "new" ? h("div", { class: "pt-acts" }, big(`✅ ${t("pt_accept")}`, "primary", () => step(o, "accept"))) : null,
    !readOnly && mine && o.status === "accepted" ? h("div", { class: "pt-acts" }, big(`🚶 ${t("pt_on_way_btn")}`, "primary", () => step(o, "on_way"))) : null,
    !readOnly && mine && o.status === "on_way" ? h("div", { class: "pt-acts" }, big(`☕ ${t("pt_delivered_btn")}`, "ok", () => step(o, "delivered"))) : null,
    !readOnly && (o.status === "new" || mine) ? h("div", { class: "row end" }, h("button", { class: "btn small danger", type: "button", onclick: async () => {
      const why = await confirm(t("pt_unavail_q"), { input: t("pt_unavail_q"), required: true, okText: t("pt_unavail_btn"), danger: true });
      if (why !== null) step(o, "unavailable", { reason: why });
    } }, "⚠️ ", t("pt_unavail_btn"))) : null);
}

// HR and Admin: the live board (view only) — the office boys, open orders oldest first, done today, set-up notes
// the board's two lists as tables (one line per order; phones: the table's cards), the same columns as the reports' order
// list and as its Excel / PDF: ordered at · delivered at · duration (live while open) · who (number · department under
// the name) · order · place · taken by · status
function boardTable(list, now) {
  const head = [t("pt_ordered_at"), t("pt_delivered_at"), t("pt_duration"), t("pt_who"), t("pt_order_col"), t("pt_place"), t("pt_by"), t("pt_status")];
  return h("div", { class: "table-wrap pt-board" }, h("table", null,
    h("thead", null, h("tr", null, head.map((x) => h("th", null, x)))),
    h("tbody", null, list.map((o) => {
      const m = duration(o, new Date(now).toISOString()), late = o.status === "new" && m !== null && m >= 10;
      const stale = !o.delivered_at && m !== null && m >= 1440; // still open after a day: flagged in words, not colour only
      const sub = [o.emp_no, (o.dept_ar || o.dept_en) ? nm({ name_ar: o.dept_ar, name_en: o.dept_en }) : null].filter(Boolean).join(" · ");
      return h("tr", { class: [late ? "late" : null, stale ? "stale" : null].filter(Boolean).join(" ") || null },
        h("td", null, timeOf(o.created_at)),
        h("td", null, o.delivered_at ? timeOf(o.delivered_at) : "—"),
        h("td", null, h("span", { class: `pl-dur${late ? " bad" : ""}${!o.delivered_at && m !== null ? " live" : ""}` }, minText(m))),
        h("td", { title: [fullName(o), sub].filter(Boolean).join(" · ") }, h("div", { class: "pt-bn" }, fullName(o)), sub ? h("div", { class: "pt-bs" }, sub) : null),
        h("td", { title: o.items.map(lineText).join("\n") }, o.items.map(lineText).join(getLang() === "ar" ? "، " : ", ")),
        h("td", null, [placeText(o), o.for_meeting ? `👥 ${t("pt_guests", { n: num(o.guests || 0) })}` : null].filter(Boolean).join(" · ") || "—"),
        h("td", null, o.status === "new" ? "—" : takerName(o)),
        h("td", null, statusBadge(o.status), stale ? h("span", { class: "badge b-rejected pt-stale" }, "⚠ ", t("pt_over_day")) : null));
    }))));
}

// HR and Admin: two tabs under the title that stay at the top — Orders (the live board) · Menu (../pantry-menu.js) —
// each opens below them on the same page (?tab=menu; the old #/pantry/menu opens the Menu tab). "Order" stays at the
// top; Excel / PDF follow the open tab. Pantry reports have their own entry in the menu.
async function liveBoard(el, me, query) {
  let tab = query.get("tab") === "menu" ? "menu" : "orders";
  const box = h("div");
  const today = () => todayIso();
  const exp = (fn) => async () => { try { const L = await api.get(`/api/pantry/orders?from=${today()}&to=${today()}`); fn(L); } catch (e) { toast(errText(e), "bad"); } };
  const ordersXlsx = exp((L) => listXlsx(L, t("pt_nav_queue"), today(), today())), ordersPdf = exp((L) => listPdf(L, t("pt_nav_queue"), today(), today(), me));
  const tabs = h("div", { class: "tabs pt-tabs", role: "tablist" }, [["orders", t("pt_tab_orders")], ["menu", t("pt_menu_edit")]].map(([k, label]) => h("button", { type: "button", role: "tab", class: `tab${k === tab ? " on" : ""}`, "aria-selected": String(k === tab), "data-k": k,
    onclick: () => { if (k === tab) return; tab = k; keepTab({ tab: k === "menu" ? "menu" : null }); tabs.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b.dataset.k === k); b.setAttribute("aria-selected", String(b.dataset.k === k)); }); draw(); } }, label)));
  el.append(pageHead(t("pt_nav_queue"),
      h("button", { class: "btn primary", type: "button", onclick: () => openOrder() }, "☕ ", t("pt_order")),
      h("button", { class: "btn", type: "button", "data-act": "xlsx", onclick: () => (tab === "menu" ? menuXlsx() : ordersXlsx()) }, "⬇ ", t("ol_export_xlsx")),
      h("button", { class: "btn", type: "button", "data-act": "pdf", onclick: () => (tab === "menu" ? menuPdf(me) : ordersPdf()) }, "📄 ", t("ol_export_pdf"))),
    tabs, box);
  let timer = null;
  async function draw() {
    clearInterval(timer); timer = null;
    if (tab === "menu") { const b = h("div"); box.replaceChildren(b); try { await menuEditor(b); } catch (e) { b.replaceChildren(empty(errText(e))); } return; }
    const boysBox = h("div", { class: "pt-boys" }), notesBox = h("div"), openBox = h("div", { class: "pt-queue" }), doneBox = h("div", { class: "pt-done" });
    box.replaceChildren(notesBox, h("h2", null, t("pt_boys")), boysBox, h("h2", { style: { marginTop: "20px" } }, t("pt_open")), openBox, h("h2", { style: { marginTop: "20px" } }, t("pt_done_today")), doneBox);
    async function load() {
      if ((timer && !el.isConnected) || tab !== "orders" || !box.contains(openBox)) { clearInterval(timer); return; } // left the page or the tab
      try {
        const L = await api.get("/api/pantry/live"), now = Date.parse(L.now);
        notesBox.replaceChildren(...(L.report && L.report.length ? [h("div", { class: "card pt-notes" }, h("b", null, "⚠️ ", t("pt_notes")), h("ul", null, L.report.map((n) => h("li", null, t("pt_note_" + n.code, { emp: n.emp_no || "", role: n.role ? t("role_" + n.role) : "" })))))] : []));
        boysBox.replaceChildren(...(L.boys.length ? L.boys.map((b) => h("div", { class: "card pt-boy" }, h("b", null, nm(b) || b.username), h("span", { class: "sub" }, b.emp_no || b.username),
          h("span", { class: `badge ${b.holding ? "b-pending" : "b-approved"}` }, b.holding ? t("pt_holding", { n: num(b.holding) }) : t("pt_free")), h("span", { class: "sub" }, t("pt_delivered_n", { n: num(b.delivered) })))) : [empty(t("pt_no_boys"))]));
        openBox.replaceChildren(...(L.open.length ? [boardTable(L.open, now)] : [empty(t("pt_queue_empty"))]));
        doneBox.replaceChildren(...(L.done.length ? [boardTable(L.done, now)] : [h("p", { class: "muted" }, "—")]));
      } catch (e) { openBox.replaceChildren(empty(errText(e))); }
    }
    await load();
    timer = setInterval(load, 8000);
  }
  await draw();
}

export async function render(el, _p, { me, query }) {
  if (["hr", "admin"].includes(me.user.role)) return liveBoard(el, me, query);
  if (me.user.role !== "pantry") {
    const mine = myOrders({ table: true });
    el.append(pageHead(t("pt_my_orders"), h("button", { class: "btn primary", type: "button", onclick: () => openOrder().then(() => setTimeout(mine.refresh, 500)) }, "☕ ", t("pt_order"))), mine.el);
    return;
  }
  let seen = null, soundOn = false, timer = null;
  const openBox = h("div", { class: "pt-queue" }), doneBox = h("div", { class: "pt-done" });
  const soundBtn = h("button", { class: "btn", type: "button", onclick: () => { soundOn = true; ring(); soundBtn.textContent = t("pt_sound_ok"); soundBtn.disabled = true; } }, t("pt_sound_on"));
  el.append(pageHead(t("pt_nav_queue"), soundBtn), h("h2", null, t("pt_open")), openBox, h("h2", { style: { marginTop: "20px" } }, t("pt_done_today")), doneBox);
  const step = async (o, s, body) => {
    try { await api.post(`/api/pantry/orders/${o.id}/${s}`, body); }
    catch (e) { toast(errText(e), "bad"); }
    load();
  };
  async function load() {
    if (timer && !el.isConnected) { clearInterval(timer); return; } // left the page (the first load runs before the page is on screen)
    try {
      const Q = await api.get("/api/pantry/queue"), now = Date.parse(Q.now);
      const newIds = Q.open.filter((o) => o.status === "new").map((o) => o.id);
      if (seen && newIds.some((id) => !seen.has(id))) { if (soundOn) ring(); toast(t("pt_new_alert")); }
      seen = new Set([...(seen || []), ...newIds]);
      openBox.replaceChildren(...(Q.open.length ? Q.open.map((o) => card(o, now, { mine: o.accepted_by === Q.me, step })) : [empty(t("pt_queue_empty"))]));
      doneBox.replaceChildren(...(Q.done.length ? Q.done.map(doneLine) : [h("p", { class: "muted" }, "—")]));
    } catch (e) { openBox.replaceChildren(empty(errText(e))); }
  }
  await load();
  timer = setInterval(load, 5000);
}
