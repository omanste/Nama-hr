/* My profile › Security: what I type to sign in, changing my password, and my two-step sign-in (the current one first). Changing it signs out
 * my other devices and e-mails me "your password was changed". */
import { api } from "./api.js";
import { t } from "./i18n.js";
import { h, toast, errText } from "./ui.js";
import { newPasswordForm } from "./pw-fields.js";
import { twofaSection } from "./twofa-ui.js";
import { passkeysSection } from "./passkey-ui.js";

export function securityCard(e, { focus = false } = {}) {
  const loginId = e.email ? String(e.email).toLowerCase() : e.emp_no;
  const box = h("section", { class: "card security-card", id: "security" });
  const form = newPasswordForm({ current: true, errText, button: t("change_password"), submit: async ({ current, next }) => {
    await api.post("/api/me/password", { current, next });
    form.reset();
    toast(t("password_saved"));
  } });
  box.append(h("h2", null, "🛡️ ", t("sec_security")),
    h("dl", { class: "facts" }, h("div", null, h("dt", null, t("login_id")), h("dd", { dir: "ltr", id: "my-login-id" }, loginId || "—"))),
    h("p", { class: "sub" }, t("security_hint")),
    h("h3", null, t("change_password")), form,
    twofaSection(), // two-step sign-in: the methods, backup codes, trusted devices
    passkeysSection()); // Face ID / fingerprint sign-in (passkeys)
  if (focus) setTimeout(() => { box.scrollIntoView({ block: "start" }); form.focusFirst(); }, 50);
  return box;
}
