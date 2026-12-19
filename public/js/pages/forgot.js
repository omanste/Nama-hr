import { api } from "../api.js";
import { t, setLang, getLang } from "../i18n.js";
import { h } from "../ui.js";

// "Forgot password?": always the same answer (it never says whether an account exists). Admin accounts: ask the owner.
export async function render(el) {
  let kept = ""; try { kept = localStorage.getItem("hr_login_id") || ""; } catch { /* private mode */ }
  const who = h("input", { id: "fw", name: "username", autocomplete: "username", required: true, autocapitalize: "none", spellcheck: "false", dir: "ltr", maxlength: 200, value: kept });
  const out = h("div", { role: "status" });
  const btn = h("button", { class: "btn primary block", type: "submit" }, t("send_reset_link"));
  const form = h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault();
    btn.disabled = true;
    try { await api.post("/api/password/forgot", { who: who.value.trim() }); } catch { /* same answer */ }
    form.replaceWith(h("div", { class: "notice ok", id: "forgot-done" }, t("forgot_sent")));
  } },
    h("p", { class: "sub" }, t("forgot_sub")),
    h("div", { class: "field" }, h("label", { for: "fw" }, t("login_id")), who),
    btn);
  el.append(h("div", { class: "login-wrap" }, h("div", { class: "login-card" },
    h("div", { class: "brand" }, h("img", { src: "/logo-wordmark.png", alt: t("company") }), h("div", null, t("app_name"))),
    h("div", { class: "card" }, h("h1", { style: { marginBottom: "10px" } }, t("forgot_password")), form, out,
      h("a", { class: "btn block", href: "#/login", style: { marginTop: "10px" } }, t("back_to_sign_in"))),
    h("div", { class: "row", style: { justifyContent: "center" } },
      h("button", { class: "btn small lang", type: "button", onclick: () => { setLang(getLang() === "ar" ? "en" : "ar"); dispatchEvent(new HashChangeEvent("hashchange")); } }, t("lang_toggle"))))));
  setTimeout(() => who.focus(), 0);
}
