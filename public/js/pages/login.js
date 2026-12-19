import { api } from "../api.js";
import { t, setLang, getLang } from "../i18n.js";
import { h } from "../ui.js";
import { loadMe, state, themeButton } from "../app.js";
import { pwBox } from "../pw-fields.js";
import { codeStep, setupStep } from "../twofa-ui.js";

// "Remember me": only what the person types to sign in (e-mail or staff ID) is kept on this device — never the password
const KEEP = "hr_login_id";

/** Signed in (after the password, or after the code): the location of this sign-in, then the portal. */
async function signedIn(r) {
  // the location of this sign-in (asked of the browser; signing in never waits for it or depends on it)
  if (navigator.geolocation) navigator.geolocation.getCurrentPosition((p) => api.post("/api/me/login-location", { lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy || 0) }).catch(() => {}),
    () => {}, { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 });
  await loadMe();
  location.hash = r && r.mustChange ? "#/password" : "#/";
}

export async function render(el) {
  state.me = null;
  const kept = (() => { try { return localStorage.getItem(KEEP) || ""; } catch { return ""; } })();
  const err = h("div", { class: "form-error", role: "alert" });
  const user = h("input", { id: "u", name: "username", autocomplete: "username", required: true, autocapitalize: "none", spellcheck: "false", dir: "ltr", maxlength: 200, value: kept });
  const pass = pwBox("p", "current-password");
  pass.input.name = "password";
  const remember = h("input", { type: "checkbox", id: "remember", checked: !!kept });
  const btn = h("button", { class: "btn primary block", type: "submit" }, t("sign_in"));
  const form = h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = ""; btn.disabled = true; btn.textContent = t("signing_in");
    try {
      const r = await api.post("/api/login", { login: user.value.trim(), password: pass.input.value, remember: remember.checked });
      try { if (remember.checked) localStorage.setItem(KEEP, user.value.trim()); else localStorage.removeItem(KEEP); } catch { /* private mode */ }
      // two-step sign-in: the code, or setting a method up the first time (server/twofa.mjs)
      if (r.twofa === "code") { card.replaceChildren(codeStep({ ...r, remember: remember.checked }, signedIn)); return; }
      if (r.twofa === "setup") { card.replaceChildren(setupStep({ challenge: r.challenge, options: r.options, onDone: signedIn })); return; }
      await signedIn(r);
    } catch (e2) {
      err.textContent = e2.error === "locked" ? t("locked") : e2.error === "temp_expired" ? t("temp_expired") : e2.status === 401 ? t("bad_credentials") : e2.status === 0 ? t("offline") : e2.message || t("error");
      btn.disabled = false; btn.textContent = t("sign_in"); pass.input.select();
    }
  } },
    h("div", { class: "field" }, h("label", { for: "u" }, t("login_id")), user, h("div", { class: "hint" }, t("login_id_hint"))),
    h("div", { class: "field" }, h("label", { for: "p" }, t("password")), pass.wrap),
    h("div", { class: "row login-row" },
      h("label", { class: "check", for: "remember" }, remember, " ", t("remember_me")),
      h("a", { class: "linkish", href: "#/forgot", id: "forgot-link" }, t("forgot_password"))),
    err, btn,
    h("p", { class: "sub", style: { margin: "4px 0 0", fontSize: "12px" } }, t("login_loc_note")));
  const card = h("div", { class: "card" }, h("h1", { style: { marginBottom: "14px" } }, t("sign_in")), form);
  el.append(h("div", { class: "login-wrap" }, h("div", { class: "login-card" },
    h("div", { class: "brand" }, h("img", { src: "/logo-wordmark.png", alt: t("company") }), h("div", null, t("app_name"))),
    card,
    h("div", { class: "row", style: { justifyContent: "center" } },
      h("button", { class: "btn small lang", type: "button", onclick: () => { setLang(getLang() === "ar" ? "en" : "ar"); dispatchEvent(new HashChangeEvent("hashchange")); } }, t("lang_toggle")),
      themeButton("btn small lang")))));
  setTimeout(() => (kept ? pass.input : user).focus(), 0);
}
