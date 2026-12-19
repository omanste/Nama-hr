// فعّل حسابك / Activate your account: opened from the link HR sent (no sign-in). Shows the username, the person chooses
// their password (the password rule: 10+ characters, not their e-mail, staff ID or name), is signed in and goes to "Complete your profile". A used or expired link says
// to ask HR for a new one.
import { api } from "../api.js";
import { t, nm } from "../i18n.js";
import { h, errText } from "../ui.js";
import { loadMe, state, themeButton, toggleLang, render as redraw } from "../app.js";

export async function render(el, params) {
  state.me = null;
  const token = params.token;
  const card = h("div", { class: "card" });
  el.append(h("div", { class: "login-wrap" }, h("div", { class: "login-card" },
    h("div", { class: "brand" }, h("img", { src: "/logo-wordmark.png", alt: t("company") })),
    h("div", { class: "row end" }, themeButton("btn small"), h("button", { class: "btn small", type: "button", onclick: toggleLang }, t("lang_toggle"))),
    card)));
  let info;
  try { info = await api.post("/api/activate/check", { token }); }
  catch (e) {
    card.append(h("h1", null, t("ob_activate_title")), h("p", { class: "note bad", "data-ob": "invalid" }, e.status === 410 ? t("ob_link_invalid") : errText(e)),
      h("a", { class: "btn block", href: "#/login" }, t("ob_go_login")));
    return;
  }
  const err = h("div", { class: "form-error", role: "alert" });
  const nw = h("input", { id: "pn", name: "password", type: "password", autocomplete: "new-password", required: true, minlength: 10, dir: "ltr" });
  const cf = h("input", { id: "pf", type: "password", autocomplete: "new-password", required: true, minlength: 10, dir: "ltr" });
  // the username, for the password manager to save with the password
  const user = h("input", { id: "pu", name: "username", autocomplete: "username", value: info.username, readonly: true, dir: "ltr" });
  const btn = h("button", { class: "btn primary block", type: "submit" }, t("ob_activate_btn"));
  const form = h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    if (nw.value.length < 10) { err.textContent = t("ob_pw_rule"); nw.focus(); return; }
    if (nw.value !== cf.value) { err.textContent = t("passwords_differ"); cf.focus(); return; }
    btn.disabled = true;
    try {
      await api.post("/api/activate", { token, password: nw.value });
      history.replaceState(null, "", "#/onboarding/me"); // the link leaves the address bar and the history
      await loadMe();
      redraw();
    } catch (e2) { err.textContent = e2.status === 410 ? t("ob_link_invalid") : errText(e2); btn.disabled = false; }
  } },
    h("div", { class: "field" }, h("label", { for: "pu" }, t("ob_username")), user),
    h("div", { class: "field" }, h("label", { for: "pn" }, t("new_password")), nw, h("div", { class: "hint" }, t("ob_pw_rule"))),
    h("div", { class: "field" }, h("label", { for: "pf" }, t("confirm_password")), cf),
    err, btn);
  card.append(h("h1", null, t("ob_activate_title")), h("p", { class: "sub" }, nm(info) ? `${nm(info)} — ` : "", t("ob_activate_sub")), form);
  setTimeout(() => nw.focus(), 0);
}
