import { keepQuery } from "../nav.js";
import { api } from "../api.js";
import { t, getLang } from "../i18n.js";
import { h, pageHead, dateTime, empty, toast, errText } from "../ui.js";
import { pushState, enablePush, disablePush, isIos } from "../push.js";
import { waMeCard } from "../wa-settings.js";

/** Pop-ups on this device: on / off, with what to do on an iPhone or when the browser blocked them. */
export async function deviceCard() {
  const box = h("section", { class: "card push-card" });
  const draw = async (state) => {
    state = state || (await pushState().catch(() => "unsupported"));
    const btn = (label, fn, cls = "btn") => h("button", { class: cls, type: "button", onclick: async (ev) => {
      ev.currentTarget.disabled = true;
      try { const s2 = await fn(); if (s2 === "on") { toast(t("push_on_ok")); api.post("/api/push/test", {}).catch(() => {}); } draw(s2); } catch (e) { toast(errText(e), "bad"); draw(); }
    } }, label);
    box.replaceChildren(...[h("div", { class: "card-head" }, h("h2", null, "🔔 ", t("push_title")), state === "on" ? h("span", { class: "badge b-approved" }, t("push_state_on")) : null),
      h("p", { class: "sub" }, t({ on: "push_on_hint", off: "push_off_hint", blocked: "push_blocked", ios_home: "push_ios_home", unsupported: "push_unsupported" }[state] || "push_unsupported")),
      state === "off" ? btn(t("push_enable"), enablePush, "btn primary") : state === "on" ? h("div", { class: "row" }, btn(t("push_test"), async () => { await api.post("/api/push/test", {}); toast(t("push_test_sent")); return "on"; }), btn(t("push_disable"), disablePush)) : null,
      state === "ios_home" || (isIos() && state === "off") ? h("p", { class: "sub" }, t("push_ios_note")) : null].filter(Boolean));
  };
  draw();
  return box;
}

// the Notifications page: only your own; filter chips with counts, grouped by day, 20 at a time; the settings (pop-ups on
// this device, WhatsApp) folded at the bottom. Tap one: it is marked read and its page opens. A request or an order that
// someone handled closes by itself ("Done"). Read ones go after 30 days, unread after 90.
const CHIPS = [["all", "nt_f_all"], ["unread", "nt_f_unread"], ["action", "nt_f_action"], ["requests", "nt_f_requests"], ["attendance", "nt_f_attendance"], ["profile", "nt_f_profile"], ["other", "nt_f_other"]];
const iconOf = (n) => {
  const l = n.link || "";
  if (l.startsWith("#/pantry")) return "☕";
  if (l.startsWith("#/calendar")) return "📅";
  if (l.startsWith("#/voice")) return "💬";
  if (l.startsWith("#/org-chart")) return "🗂️";
  return { requests: "📝", attendance: "🕘", profile: "👤" }[n.category] || "🔔";
};
const dayKey = (iso) => { const d = new Date(iso); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
function groupOf(iso) {
  const now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(), k = dayKey(iso);
  if (k === today) return "nt_g_today";
  if (k === today - 864e5) return "nt_g_yesterday";
  if (k > today - 7 * 864e5) return "nt_g_week";
  return "nt_g_earlier";
}
function ago(iso) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return t("nt_now");
  if (min < 60) return t("nt_min", { n: min });
  const hm = new Intl.DateTimeFormat(getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Muscat" }).format(new Date(iso));
  const g = groupOf(iso);
  if (g === "nt_g_today") return hm;
  if (g === "nt_g_yesterday") return `${t("nt_g_yesterday")} ${hm}`;
  return dateTime(iso);
}

export async function render(el, _p, { query } = {}) {
  const ar = getLang() === "ar";
  let filter = CHIPS.some(([k]) => k === (query && query.get("filter"))) ? query.get("filter") : "all", items = [], more = false, data = null;
  const head = h("div"), chips = h("div", { class: "seg nt-chips", role: "tablist" }), list = h("div", { class: "nt-list" }), moreBox = h("div", { class: "row", style: { justifyContent: "center" } });
  const setBell = (n) => { const b = document.querySelector(".bell .count"); if (b) { b.textContent = n > 9 ? "9+" : n; b.hidden = !n; } };
  async function load(reset = true) {
    const before = !reset && items.length ? `&before=${items[items.length - 1].id}` : "";
    try {
      data = await api.get(`/api/notifications?filter=${filter}${before}`);
      items = reset ? data.items : [...items, ...data.items]; more = data.more;
      setBell(data.unread); draw();
    } catch (e) { list.replaceChildren(empty(errText(e))); }
  }
  async function markAll() { try { const r = await api.post("/api/notifications/read", { all: true }); setBell(r.unread); await load(); } catch (e) { toast(errText(e), "bad"); } }
  function row(n) {
    const unread = !n.read_at, done = !!n.done_at;
    return h("a", { class: `nt-row${unread ? " unread" : ""}${done ? " done" : ""}`, href: n.link || "#/", onclick: () => {
      if (unread) api.post("/api/notifications/read", { ids: [n.id] }).then((r) => setBell(r.unread)).catch(() => {});
    } },
      h("span", { class: "nt-ic", "aria-hidden": "true" }, iconOf(n)),
      h("span", { class: "nt-main" },
        h("span", { class: "nt-title" }, ar ? n.title_ar : n.title_en),
        (ar ? n.body_ar : n.body_en) ? h("span", { class: "nt-body" }, ar ? n.body_ar : n.body_en) : null),
      h("span", { class: "nt-side" }, h("span", { class: "nt-time" }, ago(n.created_at)),
        done ? h("span", { class: "nt-done" }, "✓ ", t("nt_done")) : n.action ? h("span", { class: "nt-act" }, t("nt_act")) : null,
        unread ? h("span", { class: "nt-dot", "aria-label": t("nt_f_unread") }) : null));
  }
  function draw() {
    const c = data ? data.counts : {};
    head.replaceChildren(pageHead(t("nav_notifications"), c.unread ? h("button", { class: "btn small", type: "button", onclick: markAll }, "✓ ", t("mark_all_read")) : null),
      h("p", { class: "sub" }, c.unread ? t("nt_unread_n", { n: c.unread }) : t("nt_all_read")));
    chips.replaceChildren(...CHIPS.map(([k, label]) => {
      const n = k === "all" ? c.unread : c[k];
      return h("button", { type: "button", role: "tab", "aria-pressed": String(filter === k), onclick: () => { filter = k; keepQuery({ filter: k === "all" ? null : k }); load(); } }, t(label), n ? h("span", { class: "nt-count" }, n > 99 ? "99+" : n) : null);
    }));
    if (!items.length) { list.replaceChildren(empty(t(filter === "all" ? "no_notifications" : "nt_none_here"))); moreBox.replaceChildren(); return; }
    const out = []; let g = null;
    for (const n of items) { const gg = groupOf(n.created_at); if (gg !== g) { g = gg; out.push(h("div", { class: "nt-group" }, t(gg))); } out.push(row(n)); }
    list.replaceChildren(...out);
    moreBox.replaceChildren(...(more ? [h("button", { class: "btn", type: "button", onclick: () => load(false) }, t("nt_more"))] : []));
  }
  const device = await deviceCard(), wa = await waMeCard();
  const settings = h("details", { class: "card nt-settings" }, h("summary", null, "⚙️ ", t("nt_settings")), ...[device, wa].filter(Boolean));
  el.append(head, chips, list, moreBox, h("p", { class: "note nt-life" }, "ℹ️ ", t("nt_life")), settings);
  await load();
  // a new notification while the page is open: the list follows the bell
  const onChange = () => { if (el.isConnected) load(); };
  window.addEventListener("hr:notifications", onChange);
  window.addEventListener("hashchange", () => window.removeEventListener("hr:notifications", onChange), { once: true });
}
