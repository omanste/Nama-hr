// The activation link of a new employee (HR / Admin): the card on their profile (where they stand, until when the link is
// valid, who sent it how and when) and the "Send" window — WhatsApp (wa.me: the WhatsApp open on this computer, the app
// or WhatsApp Web), e-mail, and the WhatsApp API (iOmniHub / Meta) when Admin set it up. A new link replaces the old one.
import { api } from "./api.js";
import { t, nm } from "./i18n.js";
import { h, toast, errText, dateTime, badge } from "./ui.js";

const TONE = { not_sent: "pending", sent: "pending", expired: "rejected", activated: "approved", submitted: "pending", returned: "rejected", approved: "approved" };
export const obStatusPill = (st) => h("span", { class: `badge b-${TONE[st] || "pending"}`, "data-ob-status": st }, t("ob_st_" + st));

/** The card on a new employee's profile; null for anyone not added through "New employee". */
export async function activationCard(e, { open = false, onChange = () => {} } = {}) {
  const r = await api.get(`/api/employees/${e.id}/onboarding`);
  const o = r.onboarding;
  if (!o) return null;
  const canSend = ["not_sent", "sent", "expired"].includes(o.status);
  const card = h("section", { class: "card ob-activation", "data-ob": o.status },
    h("div", { class: "card-head" }, h("h2", null, t("ob_card")), obStatusPill(o.status)),
    h("dl", { class: "facts" },
      h("div", null, h("dt", null, t("ob_username")), h("dd", { dir: "ltr" }, o.username || "—")),
      o.status === "sent" && o.expires_at ? h("div", null, h("dt", null, t("ob_st_sent")), h("dd", null, t("ob_valid_until", { d: dateTime(o.expires_at) }))) : null,
      o.activated_at ? h("div", null, h("dt", null, t("ob_st_activated")), h("dd", null, dateTime(o.activated_at))) : null,
      o.submitted_at ? h("div", null, h("dt", null, t("ob_st_submitted")), h("dd", null, dateTime(o.submitted_at))) : null,
      o.status === "returned" && o.note ? h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("ob_st_returned")), h("dd", { dir: "auto" }, o.note)) : null),
    o.sends.length ? h("div", null, h("h3", null, t("ob_sends")), h("ul", { class: "ob-sends" }, o.sends.map((s) => h("li", null,
      `${t("ob_ch_" + s.channel)} · ${dateTime(s.at)} · ${t("ob_by", { n: nm({ name_ar: s.by_ar, name_en: s.by_en }) || s.by_username || "—" })}`,
      s.ok ? "" : ` · ⚠️ ${t("ob_send_failed")}`)))) : null,
    canSend ? h("div", { class: "row" }, h("button", { class: "btn primary", type: "button", "data-act": "send-activation", onclick: () => sendDialog(e, r, onChange) },
      "📨 ", t(o.status === "not_sent" ? "ob_send" : "ob_resend"))) : null,
    o.status === "submitted" ? h("a", { class: "btn", href: "#/onboarding?tab=review" }, t("ob_tab_review")) : null);
  if (open && canSend) setTimeout(() => sendDialog(e, r, onChange), 0);
  return card;
}

/** A new link, then the ways to send it (each recorded). */
export async function sendDialog(e, info, onChange = () => {}) {
  let L;
  try { L = await api.post(`/api/employees/${e.id}/activation`); } catch (er) { toast(errText(er), "bad"); return; }
  const done = h("div", { class: "sub ob-sent" });
  const record = async (channel) => {
    const r = await api.post(`/api/employees/${e.id}/activation/send`, { token: L.token, channel });
    // "api" follows Settings › WhatsApp & E-mail: say which way(s) it went
    const how = channel === "api" && r.via && r.via !== "whatsapp" ? ` (${t("msg_via_" + r.via)})` : "";
    done.append(h("div", null, "✓ ", t("ob_ch_" + channel), how, " — ", t("ob_sent_ok"), r.email_to ? ` · ${r.email_to}` : ""));
  };
  const run = (btn, fn) => async () => { btn.disabled = true; try { await fn(); } catch (er) { toast(errText(er), "bad"); } finally { btn.disabled = false; } };
  const wa = h("button", { class: "btn primary", type: "button", "data-act": "wa", disabled: !L.wa_url });
  wa.append("💬 ", t("ob_by_whatsapp"));
  // open the tab straight away (a pop-up blocker allows it only inside the click), then record the send
  wa.onclick = run(wa, async () => { window.open(L.wa_url, "_blank", "noopener"); await record("whatsapp"); });
  const mail = h("button", { class: "btn", type: "button", "data-act": "email", disabled: !L.email_ok }, "✉️ ", t("ob_by_email"));
  mail.onclick = run(mail, () => record("email"));
  const apiBtn = L.api_ok ? h("button", { class: "btn", type: "button", "data-act": "api" }, "🤖 ", t("ob_by_api")) : null;
  if (apiBtn) apiBtn.onclick = run(apiBtn, () => record("api"));
  const copy = h("button", { class: "btn small", type: "button", onclick: async () => { try { await navigator.clipboard.writeText(L.message); toast(t("ob_copied")); } catch {} } }, "📋 ", t("ob_copy"));
  const dlg = h("dialog", { class: "dialog" }, h("form", { method: "dialog", class: "form" },
    h("h2", null, t("ob_send_title"), " · ", nm(e)),
    h("p", { class: "sub" }, t("ob_send_sub"), " ", t("ob_valid_until", { d: dateTime(L.expires_at) })),
    h("pre", { class: "ob-msg", dir: "auto" }, L.message),
    h("div", { class: "ob-send-btns" },
      h("div", null, wa, h("div", { class: "hint" }, L.wa_url ? t("ob_by_whatsapp_hint") : t("ob_no_mobile"))),
      // the address it goes to, or why it can't go (no address · the HR mailbox isn't connected)
      h("div", null, mail, h("div", { class: "hint", dir: "auto" }, L.email ? (L.email_ok ? L.email : `${L.email} — ${t("em_why_no_mailbox")}`) : t("ob_no_email"))),
      apiBtn ? h("div", null, apiBtn) : null),
    done,
    h("div", { class: "row end" }, copy, h("button", { class: "btn", type: "submit" }, t("close")))));
  dlg.addEventListener("close", () => { dlg.remove(); onChange(); });
  document.body.append(dlg); dlg.showModal();
  return dlg;
}
