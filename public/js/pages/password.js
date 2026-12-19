import { api } from "../api.js";
import { t } from "../i18n.js";
import { h, toast, errText } from "../ui.js";
import { loadMe, state } from "../app.js";
import { newPasswordForm } from "../pw-fields.js";

export async function render(el, _p, { query }) {
  const forced = state.me && state.me.user.mustChange;
  const back = query && query.get("back") === "me" ? "#/me?sec=security" : "#/"; // opened from my profile → return there
  const form = newPasswordForm({ current: true, errText, submit: async ({ current, next }) => {
    await api.post("/api/me/password", { current, next });
    await loadMe();
    toast(t("password_saved"));
    location.hash = back;
  } });
  if (!forced) form.append(h("a", { class: "btn block", href: back }, t("cancel")));
  el.append(h("div", { class: "login-wrap" }, h("div", { class: "login-card" },
    h("div", { class: "brand" }, h("img", { src: "/logo-wordmark.png", alt: t("company") })),
    h("div", { class: "card" }, h("h1", null, t("choose_password")), h("p", { class: "sub" }, t("choose_password_sub")), form))));
  setTimeout(() => form.focusFirst(), 0);
}
