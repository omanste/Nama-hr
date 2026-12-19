/* Password boxes (always left-to-right, the eye on the right): show / hide, a strength hint, and the "choose a new password" form used by the forced change page,
 * the set-password / reset link page and the Security card on my profile. The browser's own password manager may save
 * the password (autocomplete="new-password"); the portal itself never keeps it in the browser. */
import { t } from "./i18n.js";
import { h } from "./ui.js";

export const PW_MIN = 10;

/** A password box with a show / hide button. Returns {wrap, input}. */
export function pwBox(id, autocomplete, extra = {}) {
  const input = h("input", { id, type: "password", autocomplete, required: true, dir: "ltr", maxlength: 200, autocapitalize: "none", spellcheck: "false", ...extra });
  const eye = h("button", { class: "pw-eye", type: "button", "aria-label": t("pw_show"), title: t("pw_show"), "aria-pressed": "false", onclick: () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    eye.setAttribute("aria-pressed", String(show));
    eye.title = t(show ? "pw_hide" : "pw_show"); eye.setAttribute("aria-label", eye.title);
    eye.textContent = show ? "🙈" : "👁";
    input.focus();
  } }, "👁");
  return { wrap: h("div", { class: "pw-wrap" }, input, eye), input };
}

/** 0 too short · 1 weak · 2 fair · 3 strong — a hint only; the server decides (server/pw-rules.mjs). */
export function pwScore(v) {
  const s = String(v || "");
  if (s.length < PW_MIN) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(s)).length;
  if (/^(.)\1+$/.test(s) || kinds < 2) return 1;
  return s.length >= 14 && kinds >= 3 ? 3 : 2;
}
export function strengthHint(input) {
  const bar = h("span", { class: "pw-bar" }, h("i"));
  const txt = h("span", null, t("pw_rule"));
  const box = h("div", { class: "pw-strength", "data-score": "", "aria-live": "polite" }, bar, txt);
  input.addEventListener("input", () => {
    const n = input.value ? pwScore(input.value) : -1;
    box.dataset.score = n < 0 ? "" : String(n);
    txt.textContent = n < 0 ? t("pw_rule") : t(["pw_s0", "pw_s1", "pw_s2", "pw_s3"][n]);
  });
  return box;
}

/** New password + confirm (+ the current one when asked). submit({current, next}) → promise; it shows its own errors. */
export function newPasswordForm({ current = false, button, submit, errText, extra = null }) {
  const err = h("div", { class: "form-error", role: "alert" });
  const cur = current ? pwBox("pc", "current-password") : null;
  const nw = pwBox("pn", "new-password", { minlength: PW_MIN });
  const cf = pwBox("pf", "new-password", { minlength: PW_MIN });
  const btn = h("button", { class: "btn primary block", type: "submit" }, button || t("save_password"));
  const form = h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    if (nw.input.value.length < PW_MIN) { err.textContent = t("err_weak_password"); nw.input.focus(); return; }
    if (nw.input.value !== cf.input.value) { err.textContent = t("passwords_differ"); cf.input.focus(); return; }
    btn.disabled = true;
    try { await submit({ current: cur ? cur.input.value : undefined, next: nw.input.value }); }
    catch (e2) { err.textContent = errText(e2); btn.disabled = false; }
  } },
    extra,
    cur ? h("div", { class: "field" }, h("label", { for: "pc" }, t("current_password")), cur.wrap) : null,
    h("div", { class: "field" }, h("label", { for: "pn" }, t("new_password")), nw.wrap, strengthHint(nw.input)),
    h("div", { class: "field" }, h("label", { for: "pf" }, t("confirm_password")), cf.wrap),
    err, btn);
  form.addEventListener("input", () => { err.textContent = ""; });
  form.focusFirst = () => (cur || nw).input.focus();
  form.reset = () => { for (const b of [cur, nw, cf]) if (b) b.input.value = ""; btn.disabled = false; };
  return form;
}
