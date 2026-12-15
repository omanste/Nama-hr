// "My notifications" in my profile, under my devices: the pop-ups on this device, and for each group of notifications
// the channels as icons with tick boxes — the portal (always), WhatsApp (mine to turn off) and e-mail (as Admin chose).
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

/** For each group: Portal ✓ (always), WhatsApp (my tick; off when Admin doesn't send this group by WhatsApp or WhatsApp
 * can't reach me), E-mail (as Admin chose — shown, not mine to change). "Turn off for me" stops all my WhatsApp. */
async function groupsPart() {
  let s; try { s = await api.get("/api/me/whatsapp"); } catch { return null; }
  if (!s.groups) return null;
  const box = h("div", { class: "my-notif-groups" });
  const has = (m, ch) => m === "both" || m === ch;
  const draw = () => {
    const reach = s.available && !!s.phone && !s.off;
    const why = !s.whatsapp_on ? t("mn_wa_not_set") : !s.available ? t("mn_wa_not_you") : !s.phone ? t("wa_me_no_phone") : s.off ? t("mn_wa_off_all") : "";
    const rows = s.groups.map((g) => {
      const mode = (s.group_modes || {})[g] || "both", adminWa = has(mode, "whatsapp");
      const ticks = chanTicks(`my_${g}`, [
        { ch: "portal", on: true, disabled: true, tip: t("ch_portal_always") },
        { ch: "whatsapp", on: reach && adminWa && !(s.off_groups || []).includes(g), disabled: !reach || !adminWa, tip: !adminWa ? t("mn_by_admin") : why,
          onchange: async (e) => {
            const cb = e.currentTarget, off = new Set(s.off_groups || []); if (cb.checked) off.delete(g); else off.add(g);
            try { s = { ...s, ...(await api.put("/api/me/whatsapp", { off_groups: [...off] })) }; toast(t("saved")); } catch (er) { cb.checked = !cb.checked; toast(errText(er), "bad"); }
          } },
        { ch: "email", on: has(mode, "email"), disabled: true, tip: t("mn_by_admin") },
      ], { label: t("ng_" + g) });
      return h("tr", { "data-group": g }, h("td", null, h("b", null, t("ng_" + g)), h("div", { class: "sub" }, t("ng_" + g + "_hint"))), h("td", null, ticks));
    });
    box.replaceChildren(h("h3", null, "💬 ", t("mn_groups_title")),
      h("p", { class: "sub" }, s.available && s.phone ? t(s.off ? "wa_me_off" : "wa_me_on", { p: s.phone }) : why || t("mn_groups_hint")),
      h("div", { class: "table-wrap" }, h("table", null, h("thead", null, h("tr", null, h("th", null, t("ng_group")), h("th", null, t("mc_channel")))), h("tbody", null, rows))),
      h("p", { class: "sub" }, t("mn_note")),
      s.available ? h("button", { class: s.off ? "btn primary" : "btn", type: "button", "data-act": "wa-all", onclick: async () => {
        try { s = { ...s, ...(await api.put("/api/me/whatsapp", { off: !s.off })) }; toast(t("saved")); draw(); } catch (e) { toast(errText(e), "bad"); }
      } }, s.off ? t("wa_me_turn_on") : t("wa_me_turn_off")) : null);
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
