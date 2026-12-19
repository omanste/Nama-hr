import { api } from "../api.js";
import { t, setLang, getLang, nm } from "../i18n.js";
import { h, errText } from "../ui.js";
import { newPasswordForm } from "../pw-fields.js";

// The set-password link (Admin sent it) and the reset link ("Forgot password?"): choose a password, then sign in with it.
export async function render(el, p) {
  const token = p.token;
  let info = { ok: false };
  try { info = await api.post("/api/password/link/check", { token }); } catch { /* shown as expired */ }
  const card = h("div", { class: "card" });
  const done = (login) => {
    try { localStorage.setItem("hr_login_id", login || ""); } catch { /* private mode */ }
    card.replaceChildren(h("h1", null, t("password_saved")), h("div", { class: "notice ok", id: "link-done" }, t("link_done", { login: login || "" })),
      h("a", { class: "btn primary block", href: "#/login", id: "go-sign-in" }, t("sign_in")));
  };
  if (!info.ok) card.append(h("h1", null, t("link_expired_title")), h("p", { class: "sub", id: "link-bad" }, t("err_link_expired")),
    h("a", { class: "btn primary block", href: "#/forgot" }, t("forgot_password")), h("a", { class: "btn block", href: "#/login", style: { marginTop: "8px" } }, t("back_to_sign_in")));
  else {
    // the person's login, hidden, so the browser's password manager saves the new password under it
    const login = h("input", { type: "text", name: "username", autocomplete: "username", value: info.login || "", hidden: true, readonly: true });
    const form = newPasswordForm({ errText, extra: login, button: t("save_password"), submit: async ({ next }) => {
      const r = await api.post("/api/password/link", { token, password: next });
      done(r.login);
    } });
    card.append(h("h1", null, t(info.kind === "set" ? "set_password_title" : "reset_password_title")),
      h("p", { class: "sub" }, t("link_for", { name: nm(info) || "—", login: info.login || "" })),
      h("p", { class: "sub" }, t("choose_password_sub")), form);
    setTimeout(() => form.focusFirst(), 0);
  }
  el.append(h("div", { class: "login-wrap" }, h("div", { class: "login-card" },
    h("div", { class: "brand" }, h("img", { src: "/logo-wordmark.png", alt: t("company") }), h("div", null, t("app_name"))), card,
    h("div", { class: "row", style: { justifyContent: "center" } },
      h("button", { class: "btn small lang", type: "button", onclick: () => { setLang(getLang() === "ar" ? "en" : "ar"); dispatchEvent(new HashChangeEvent("hashchange")); } }, t("lang_toggle"))))));
}
