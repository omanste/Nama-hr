// "My notifications" in my profile, under my devices: the pop-ups on this device, and for each group of notifications
// the channels as icons with tick boxes — the portal (always), WhatsApp and e-mail (mine to choose; the company default
// Admin set applies until I change it).
import { api } from "./api.js";
import { t } from "./i18n.js";
import { h, toast, errText } from "./ui.js";
import { pushState, enablePush, disablePush, isIos } from "./push.js";
import { chanTicks } from "./chan-ticks.js";

/** Pop-ups on this device: on / off, with what to do on an iPhone or when the browser blocked them. */
export async function deviceCard() {
  const box = h("div", { class: "push-card my-notif-device" });
  const draw = async (state) => {
    state = state || (await pushState().catch(() => "unsupported"));
    const btn = (label, fn, cls = "btn") => h("button", { class: cls, type: "button", onclick: async (ev) => {
      ev.currentTarget.disabled = true;
      try { const s2 = await fn(); if (s2 === "on") { toast(t("push_on_ok")); api.post("/api/push/test", {}).catch(() => {}); } draw(s2); } catch (e) { toast(errText(e), "bad"); draw(); }
    } }, label);
    box.replaceChildren(...[h("div", { class: "card-head" }, h("h3", null, "📲 ", t("push_title")), state === "on" ? h("span", { class: "badge b-approved" }, t("push_state_on")) : null),
      h("p", { class: "sub" }, t({ on: "push_on_hint", off: "push_off_hint", blocked: "push_blocked", ios_home: "push_ios_home", unsupported: "push_unsupported" }[state] || "push_unsupported")),
      state === "off" ? btn(t("push_enable"), enablePush, "btn primary") : state === "on" ? h("div", { class: "row" }, btn(t("push_test"), async () => { await api.post("/api/push/test", {}); toast(t("push_test_sent")); return "on"; }), btn(t("push_disable"), disablePush)) : null,
      state === "ios_home" || (isIos() && state === "off") ? h("p", { class: "sub" }, t("push_ios_note")) : null].filter(Boolean));
  };
  draw();
  return box;
}

/** For each group: Portal ✓ (always), then WhatsApp and E-mail — my own ticks. Until I change one it follows the company
 * default Admin set for the group (shown under the group when mine differs). WhatsApp is locked when it can't reach me (not
 * set up, another audience, no mobile, all turned off); e-mail when there is no mailbox or no e-mail address on my profile. */
async function groupsPart() {
  let s; try { s = await api.get("/api/me/whatsapp"); } catch { return null; }
  if (!s.groups) return null;
  const box = h("div", { class: "my-notif-groups" });
  const save = async (body, cb) => {
    try { s = { ...s, ...(await api.put("/api/me/whatsapp", body)) }; toast(t("saved")); draw(); }
    catch (er) { if (cb) cb.checked = !cb.checked; toast(errText(er), "bad"); }
  };
  const draw = () => {
    const reach = s.available && !!s.phone && !s.off;
    const why = !s.whatsapp_on ? t("mn_wa_not_set") : !s.available ? t("mn_wa_not_you") : !s.phone ? t("wa_me_no_phone") : s.off ? t("mn_wa_off_all") : "";
    const mailWhy = s.email_available ? "" : t(s.email_why === "no_email" ? "mnp_no_email" : "mnp_no_mailbox");
    const chOf = (g) => (s.channels || {})[g] || { wa: false, email: false }, defOf = (g) => (s.defaults || {})[g] || { wa: false, email: false };
    const rows = s.groups.map((g) => {
      const c = chOf(g), d = defOf(g), own = c.wa !== d.wa || c.email !== d.email;
      const ticks = chanTicks(`my_${g}`, [
        { ch: "portal", on: true, disabled: true, tip: t("ch_portal_always") },
        { ch: "whatsapp", on: reach && c.wa, disabled: !reach, tip: why, onchange: (e) => save({ prefs: { [g]: { wa: e.currentTarget.checked } } }, e.currentTarget) },
        { ch: "email", on: !!s.email_available && c.email, disabled: !s.email_available, tip: mailWhy, onchange: (e) => save({ prefs: { [g]: { email: e.currentTarget.checked } } }, e.currentTarget) },
      ], { label: t("ng_" + g) });
      const defText = [d.wa ? t("mc_whatsapp") : null, d.email ? t("mc_email") : null].filter(Boolean).join(" + ") || t("mnp_portal_only");
      return h("tr", { "data-group": g }, h("td", null, h("b", null, t("ng_" + g)), h("div", { class: "sub" }, t("ng_" + g + "_hint")),
        own ? h("div", { class: "sub mnp-default" }, t("mnp_default", { d: defText })) : null), h("td", null, ticks));
    });
    const changed = Object.keys(s.prefs || {}).length > 0;
    box.replaceChildren(...[h("h3", null, "💬 ", t("mn_groups_title")),
      h("p", { class: "sub" }, s.available && s.phone ? t(s.off ? "wa_me_off" : "wa_me_on", { p: s.phone }) : why || t("mn_groups_hint")),
      h("div", { class: "table-wrap" }, h("table", null, h("thead", null, h("tr", null, h("th", null, t("ng_group")), h("th", null, t("mc_channel")))), h("tbody", null, rows))),
      h("p", { class: "sub" }, t("mn_note")),
      h("div", { class: "row" },
        s.available ? h("button", { class: s.off ? "btn primary" : "btn", type: "button", "data-act": "wa-all", onclick: () => save({ off: !s.off }) }, s.off ? t("wa_me_turn_on") : t("wa_me_turn_off")) : null,
        changed ? h("button", { class: "btn", type: "button", "data-act": "mnp-reset", onclick: () => save({ reset: true }) }, t("mnp_reset")) : null)].filter(Boolean));
  };
  draw();
  return box;
}

/** The card in my profile (id my-notifications, opened from the Notifications page with ?sec=notifications). */
export function myNotificationsCard({ focus = false } = {}) {
  const box = h("section", { class: "card my-notif", id: "my-notifications" }, h("h2", null, "🔔 ", t("mn_title")), h("p", { class: "sub" }, t("loading")));
  Promise.all([deviceCard(), groupsPart()]).then(([dev, groups]) => {
    box.replaceChildren(h("h2", null, "🔔 ", t("mn_title")), h("p", { class: "sub" }, t("mn_intro")), ...[dev, groups].filter(Boolean));
    if (focus) box.scrollIntoView({ block: "start" });
  }).catch((e) => box.append(h("div", { class: "note bad" }, errText(e))));
  return box;
}
