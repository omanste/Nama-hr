// نسيت كلمة المرور / Forgot password (no sign-in): the person types their username, staff number, e-mail or mobile and
// gets a one-time link (30 minutes) by WhatsApp and/or e-mail. The answer is the same whether or not the account exists.
import { api } from "../api.js";
import { t } from "../i18n.js";
import { h, errText } from "../ui.js";
import { state, themeButton, toggleLang } from "../app.js";

export async function render(el) {
  state.me = null;
  const card = h("div", { class: "card" });
  el.append(h("div", { class: "login-wrap" }, h("div", { class: "login-card" },
    h("div", { class: "brand" }, h("img", { src: "/logo-wordmark.png", alt: t("company") })),
    h("div", { class: "row end" }, themeButton("btn small"), h("button", { class: "btn small", type: "button", onclick: toggleLang }, t("lang_toggle"))),
    card)));
  const err = h("div", { class: "form-error", role: "alert" });
  const who = h("input", { id: "fw", name: "username", autocomplete: "username", required: true, autocapitalize: "none", spellcheck: "false", dir: "ltr" });
  const btn = h("button", { class: "btn primary block", type: "submit" }, t("fp_send"));
  const form = h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = ""; btn.disabled = true;
    try {
      const r = await api.post("/api/password/forgot", { who: who.value.trim() });
      card.replaceChildren(h("h1", null, t("fp_title")), h("p", { class: "note ok", "data-fp": "sent" }, t("fp_sent", { m: r.minutes || 30 })),
        h("p", { class: "sub" }, t("fp_sent_hint")), h("a", { class: "btn block", href: "#/login" }, t("ob_go_login")));
    } catch (e2) { err.textContent = e2.error === "locked" ? t("fp_locked") : errText(e2); btn.disabled = false; }
  } },
    h("div", { class: "field" }, h("label", { for: "fw" }, t("fp_who")), who, h("div", { class: "hint" }, t("fp_who_hint"))),
    err, btn, h("a", { class: "linkish", href: "#/login" }, t("fp_back")));
  card.append(h("h1", null, t("fp_title")), h("p", { class: "sub" }, t("fp_sub")), form);
  setTimeout(() => who.focus(), 0);
}
