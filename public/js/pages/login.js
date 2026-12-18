import { api } from "../api.js";
import { t, setLang, getLang, nm } from "../i18n.js";
import { h, toast } from "../ui.js";
import { loadMe, state, themeButton } from "../app.js";

let preferUsername = false;

export async function render(el) {
  state.me = null;
  // dev version only: choose your name from the staff list instead of typing a username
  let opts = { devStaffList: false };
  try { opts = await api.get("/api/login-options"); } catch {}
  const coll = new Intl.Collator(getLang() === "ar" ? "ar" : "en");
  const people = (opts.people || []).map((p) => [p.id, nm(p) || p.emp_no]).sort((a, b) => coll.compare(a[1], b[1]));
  const who = h("select", { name: "employee_id", id: "who", required: true },
    h("option", { value: "" }, t("choose_your_name")), people.map(([id, name]) => h("option", { value: id }, name)));
  const useList = opts.devStaffList && people.length > 0 && !preferUsername;
  const err = h("div", { class: "form-error", role: "alert" });
  const user = h("input", { name: "username", autocomplete: "username", required: true, autocapitalize: "none", spellcheck: "false", dir: "ltr" });
  const pass = h("input", { name: "password", type: "password", autocomplete: "current-password", required: true, dir: "ltr" });
  const btn = h("button", { class: "btn primary block", type: "submit" }, t("sign_in"));
  const form = h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = ""; btn.disabled = true; btn.textContent = t("signing_in");
    try {
      if (useList && !who.value) { err.textContent = t("choose_your_name"); btn.disabled = false; btn.textContent = t("sign_in"); who.focus(); return; }
      const r = await api.post("/api/login", useList ? { employee_id: Number(who.value), password: pass.value } : { username: user.value.trim(), password: pass.value });
      // sign-in verification: the code sent by WhatsApp / e-mail comes next (the session opens after it)
      if (r.otp) { codeStep(el, r); return; }
      await signedIn(r);
    } catch (e2) {
      err.textContent = e2.error === "locked" ? t("locked") : e2.error === "otp_unavailable" || e2.error === "otp_not_sent" ? t("otp_unavailable") : e2.error === "otp_too_many" ? t("otp_too_many") : e2.status === 401 ? t("bad_credentials") : e2.status === 0 ? t("offline") : e2.message || t("error");
      btn.disabled = false; btn.textContent = t("sign_in"); pass.select();
    }
  } },
    useList ? h("div", { class: "field" }, h("label", { for: "who" }, t("staff_name")), who) : h("div", { class: "field" }, h("label", { for: "u" }, t("username")), Object.assign(user, { id: "u" })),
    h("div", { class: "field" }, h("label", { for: "p" }, t("password")), Object.assign(pass, { id: "p" })),
    err, btn,
    h("p", { class: "sub", style: { margin: "4px 0 0", fontSize: "12px" } }, t("login_loc_note")),
    opts.devStaffList ? h("button", { class: "linkish", type: "button", onclick: () => { preferUsername = useList; el.replaceChildren(); render(el); } }, t(useList ? "sign_in_username" : "sign_in_staff_list")) : null);
  el.append(shell(t("sign_in"), form));
  setTimeout(() => (useList ? who : user).focus(), 0);
}

const shell = (title, body) => h("div", { class: "login-wrap" }, h("div", { class: "login-card" },
  h("div", { class: "brand" }, h("img", { src: "/logo-wordmark.png", alt: t("company") }), h("div", null, t("app_name"))),
  h("div", { class: "card" }, h("h1", { style: { marginBottom: "14px" } }, title), body),
  h("div", { class: "row", style: { justifyContent: "center" } },
    h("button", { class: "btn small lang", type: "button", onclick: () => { setLang(getLang() === "ar" ? "en" : "ar"); dispatchEvent(new HashChangeEvent("hashchange")); } }, t("lang_toggle")),
    themeButton("btn small lang"))));

/** After the password, or the code: the location of this sign-in (asked of the browser; signing in never waits for it or
 * depends on it), then the portal. */
async function signedIn(r) {
  if (navigator.geolocation) navigator.geolocation.getCurrentPosition((p) => api.post("/api/me/login-location", { lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy || 0) }).catch(() => {}),
    () => {}, { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 });
  await loadMe();
  location.hash = r.mustChange ? "#/password" : "#/";
}

/** The second step: the 6-digit code sent by WhatsApp and/or e-mail (server/login-otp.mjs). */
function codeStep(el, c) {
  let timer = null;
  const sentText = (x) => x.via === "both" ? t("otp_sent_both", { to: x.to.phone, mail: x.to.email }) : x.via === "email" ? t("otp_sent_email", { to: x.to.email }) : t("otp_sent_wa", { to: x.to.phone });
  const sent = h("p", { class: "sub", "data-otp-via": c.via }, sentText(c), " ", t("otp_valid", { n: c.minutes }));
  const err = h("div", { class: "form-error", role: "alert" });
  const code = h("input", { name: "code", id: "otp", inputmode: "numeric", autocomplete: "one-time-code", pattern: "[0-9]*", maxlength: 6, required: true, dir: "ltr",
    style: { letterSpacing: "0.4em", fontSize: "22px", textAlign: "center" } });
  const trust = c.trustDays > 0 ? h("input", { type: "checkbox", name: "trust", id: "otp-trust", style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } }) : null;
  const btn = h("button", { class: "btn primary block", type: "submit" }, t("otp_verify"));
  const again = h("button", { class: "linkish", type: "button", "data-act": "otp-resend", disabled: true });
  const tick = (sec) => {
    clearInterval(timer);
    let n = sec;
    const show = () => { again.disabled = n > 0; again.textContent = n > 0 ? t("otp_resend_in", { n }) : t("otp_resend"); };
    show(); timer = setInterval(() => { n--; show(); if (n <= 0) clearInterval(timer); }, 1000);
  };
  const restart = (msg) => { clearInterval(timer); el.replaceChildren(); render(el).then(() => { const e = el.querySelector(".form-error"); if (e) e.textContent = msg; }); };
  const fatal = (e) => (e.error === "otp_locked" ? t("otp_locked") : e.error === "otp_expired" ? t("otp_expired") : e.error === "otp_resend_limit" ? t("otp_limit") : null);
  again.onclick = async () => {
    again.disabled = true; err.textContent = "";
    try { const r = await api.post("/api/login/otp/resend", { challenge: c.challenge }); sent.replaceChildren(sentText(r), " ", t("otp_valid", { n: r.minutes })); tick(r.resendIn); code.value = ""; code.focus(); toast(t("otp_resent")); }
    catch (e) {
      if (fatal(e)) return restart(fatal(e));
      if (e.error === "otp_wait") return tick(e.wait || 30);
      err.textContent = e.error === "otp_not_sent" ? t("otp_unavailable") : e.status === 0 ? t("offline") : e.message || t("error"); again.disabled = false;
    }
  };
  const form = h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    const v = code.value.replace(/\D/g, "");
    if (v.length !== 6) { err.textContent = t("otp_need6"); code.focus(); return; }
    btn.disabled = true; btn.textContent = t("otp_verifying");
    try {
      const r = await api.post("/api/login/otp", { challenge: c.challenge, code: v, trust: !!(trust && trust.checked) });
      clearInterval(timer);
      await signedIn(r);
    } catch (e2) {
      if (fatal(e2)) return restart(fatal(e2));
      err.textContent = e2.error === "otp_wrong" ? t("otp_wrong", { n: e2.left ?? "" }) : e2.status === 0 ? t("offline") : e2.message || t("error");
      btn.disabled = false; btn.textContent = t("otp_verify"); code.select();
    }
  } },
    sent,
    h("div", { class: "field" }, h("label", { for: "otp" }, t("otp_code")), code),
    trust ? h("label", { class: "row", style: { gap: "8px", alignItems: "flex-start" } }, trust, h("span", null, t("otp_trust", { n: c.trustDays }), h("div", { class: "sub" }, t("otp_trust_hint")))) : null,
    err, btn,
    h("p", { class: "sub", style: { margin: "4px 0 0", fontSize: "12px" } }, t("otp_never_share")),
    h("div", { class: "row", style: { justifyContent: "space-between" } }, again,
      h("button", { class: "linkish", type: "button", onclick: () => restart("") }, t("otp_back"))));
  el.replaceChildren(shell(t("otp_title"), form));
  tick(c.resendIn);
  setTimeout(() => code.focus(), 0);
}
