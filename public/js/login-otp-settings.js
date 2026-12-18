// Settings › WhatsApp & E-mail › Sign-in verification (Admin): a code by WhatsApp / e-mail after the password — Off,
// Everyone, or Managers, HR and Admin — and how long a device the person trusts skips it. server/login-otp.mjs
import { api } from "./api.js";
import { t } from "./i18n.js";
import { h, toast, errText, select } from "./ui.js";

export function loginOtpCard() {
  const box = h("section", { class: "card", id: "login-otp", "data-own-save": "" }, h("p", { class: "sub" }, t("loading")));
  const draw = (S) => {
    const mode = select("lotp_mode", [["off", t("lotp_off")], ["managers", t("lotp_managers")], ["all", t("lotp_all")]], S.mode, { id: "lotp-mode" });
    const days = select("lotp_trust", [[0, t("lotp_trust_0")], [7, t("lotp_trust_n", { n: 7 })], [30, t("lotp_trust_n", { n: 30 })]], S.trust_days, { id: "lotp-trust" });
    const save = h("button", { class: "btn primary", type: "button", onclick: async () => {
      save.disabled = true;
      try { draw(await api.put("/api/settings/login-otp", { mode: mode.value, trust_days: Number(days.value) })); toast(t("saved")); }
      catch (e) { toast(e.error === "otp_no_channel" ? t("lotp_no_channel") : errText(e), "bad"); save.disabled = false; }
    } }, t("save"));
    box.replaceChildren(h("h2", null, "🔐 ", t("lotp_title")), h("p", { class: "sub" }, t("lotp_hint")),
      h("div", { class: "row wrap", style: { gap: "6px 14px" } },
        h("span", { class: `badge ${S.waReady ? "b-approved" : ""}` }, "💬 ", t(S.waReady ? "mc_wa_ready" : "mc_wa_off")),
        h("span", { class: `badge ${S.mailReady ? "b-approved" : ""}` }, "✉️ ", t(S.mailReady ? "mc_mail_ready" : "mc_mail_off")),
        S.mode !== "off" ? h("span", { class: "badge", "data-in-scope": String(S.inScope) }, t("lotp_in_scope", { n: S.inScope })) : null),
      ...(S.forcedOff ? [h("div", { class: "note bad" }, t("lotp_forced_off"))] : []), // only nodes: replaceChildren would write "null"
      h("div", { class: "grid", style: { marginTop: "10px" } },
        h("div", { class: "field" }, h("label", { for: "lotp-mode" }, t("lotp_who")), mode),
        h("div", { class: "field" }, h("label", { for: "lotp-trust" }, t("lotp_trust")), days)),
      h("p", { class: "sub" }, t("lotp_template_note")),
      ...(S.noContact && S.noContact.length ? [h("div", { class: "note", "data-no-contact": "" }, t("lotp_no_contact", { n: S.noContact.length }), " ", h("span", { dir: "ltr" }, S.noContact.slice(0, 20).join(", ")))] : []),
      h("div", { class: "row end", style: { marginTop: "12px" } }, save));
  };
  api.get("/api/settings/login-otp").then(draw).catch((e) => box.replaceChildren(h("div", { class: "note bad" }, errText(e))));
  return box;
}
