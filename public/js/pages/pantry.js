// #/pantry — for the office boy: his screen (phone first). Open orders oldest first: who ordered, the items, the place, how
// long it has waited (red after 10 minutes); big buttons Accept → On the way → Delivered, "Not available" with a reason.
// A new order rings (once he has tapped "Turn on sound": phones only play sound after a tap) and vibrates; it also arrives as
// a notification. The first to accept takes it; the others see who did. Everyone else: their own orders, live.
import { api } from "../api.js";
import { t, nm } from "../i18n.js";
import { h, toast, errText, confirm, num, pageHead, empty } from "../ui.js";
import { myOrders, openOrder, lineText, statusBadge, steps, timeOf } from "../pantry.js";

let audio = null;
function ring() {
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    const tone = (f, at, d) => { const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = f; o.connect(g); g.connect(audio.destination); g.gain.setValueAtTime(0.25, audio.currentTime + at); g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + at + d); o.start(audio.currentTime + at); o.stop(audio.currentTime + at + d); };
    tone(880, 0, 0.25); tone(1175, 0.28, 0.35);
  } catch { /* no sound on this device */ }
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
}

export async function render(el, _p, { me }) {
  if (me.user.role !== "pantry") {
    const mine = myOrders();
    el.append(pageHead(t("pt_my_orders"), h("button", { class: "btn primary", type: "button", onclick: () => openOrder().then(() => setTimeout(mine.refresh, 500)) }, "☕ ", t("pt_order"))), mine.el);
    return;
  }
  let seen = null, soundOn = false, timer = null;
  const openBox = h("div", { class: "pt-queue" }), doneBox = h("div", { class: "pt-done" });
  const soundBtn = h("button", { class: "btn", type: "button", onclick: () => { soundOn = true; ring(); soundBtn.textContent = t("pt_sound_ok"); soundBtn.disabled = true; } }, t("pt_sound_on"));
  el.append(pageHead(t("pt_nav_queue"), soundBtn), h("h2", null, t("pt_open")), openBox, h("h2", { style: { marginTop: "20px" } }, t("pt_done_today")), doneBox);
  const waited = (o, now) => Math.max(0, Math.floor((now - Date.parse(o.created_at)) / 60000));
  const step = async (o, s, body) => {
    try { await api.post(`/api/pantry/orders/${o.id}/${s}`, body); }
    catch (e) { toast(errText(e), "bad"); }
    load();
  };
  function card(o, now, mine) {
    const w = waited(o, now), taker = nm({ name_ar: o.taker_ar, name_en: o.taker_en }) || o.taker_username;
    const big = (label, cls, fn) => h("button", { class: `btn pt-big ${cls}`, type: "button", onclick: fn }, label);
    return h("div", { class: `card pt-qcard${o.status === "new" && w >= 10 ? " late" : ""}${mine ? " mine" : ""}` },
      h("div", { class: "card-head" }, h("div", null, h("b", { class: "pt-who" }, nm(o) || "—"), h("div", { class: "sub" }, `${o.emp_no} · ${(o.dept_ar || o.dept_en) ? nm({ name_ar: o.dept_ar, name_en: o.dept_en }) : ""}`)),
        h("div", { class: "pt-qside" }, statusBadge(o.status), o.status === "new" ? h("span", { class: `badge ${w >= 10 ? "b-rejected" : "b-pending"}` }, "⏱ ", t("pt_waiting", { n: num(w) })) : null)),
      h("div", { class: "pt-place" }, "📍 ", h("b", null, o.place), o.for_meeting ? h("span", null, " · 👥 ", t("pt_guests", { n: num(o.guests || 0) })) : null),
      h("ul", { class: "pt-lines big" }, o.items.map((i) => h("li", null, lineText(i)))),
      steps(o),
      taker && o.status !== "new" ? h("div", { class: "sub" }, mine ? h("span", { class: "badge b-approved" }, t("pt_mine_badge")) : t("pt_taken_by", { name: taker })) : null,
      o.status === "new" ? h("div", { class: "pt-acts" }, big(`✅ ${t("pt_accept")}`, "primary", () => step(o, "accept"))) : null,
      mine && o.status === "accepted" ? h("div", { class: "pt-acts" }, big(`🚶 ${t("pt_on_way_btn")}`, "primary", () => step(o, "on_way"))) : null,
      mine && o.status === "on_way" ? h("div", { class: "pt-acts" }, big(`☕ ${t("pt_delivered_btn")}`, "ok", () => step(o, "delivered"))) : null,
      o.status === "new" || mine ? h("div", { class: "row end" }, h("button", { class: "btn small danger", type: "button", onclick: async () => {
        const why = await confirm(t("pt_unavail_q"), { input: t("pt_unavail_q"), required: true, okText: t("pt_unavail_btn"), danger: true });
        if (why !== null) step(o, "unavailable", { reason: why });
      } }, "⚠️ ", t("pt_unavail_btn"))) : null);
  }
  async function load() {
    if (!el.isConnected) { clearInterval(timer); return; }
    try {
      const Q = await api.get("/api/pantry/queue"), now = Date.parse(Q.now);
      const newIds = Q.open.filter((o) => o.status === "new").map((o) => o.id);
      if (seen && newIds.some((id) => !seen.has(id))) { if (soundOn) ring(); toast(t("pt_new_alert")); }
      seen = new Set([...(seen || []), ...newIds]);
      openBox.replaceChildren(...(Q.open.length ? Q.open.map((o) => card(o, now, o.accepted_by === Q.me)) : [empty(t("pt_queue_empty"))]));
      doneBox.replaceChildren(...(Q.done.length ? Q.done.map((o) => h("div", { class: "pt-doneline" }, h("span", null, timeOf(o.created_at)), h("b", null, nm(o)), h("span", { class: "grow muted" }, o.items.map(lineText).join("، ")), statusBadge(o.status))) : [h("p", { class: "muted" }, "—")]));
    } catch (e) { openBox.replaceChildren(empty(errText(e))); }
  }
  await load();
  timer = setInterval(load, 5000);
}
