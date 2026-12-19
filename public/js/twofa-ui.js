/* Two-step sign-in screens (server/twofa.mjs): the code step and the first set-up at sign-in, the backup codes, and the
 * two-step part of My profile › Security. Codes are typed by the person; nothing here keeps them. */
import { api } from "./api.js";
import { t } from "./i18n.js";
import { h, toast, errText, dateTime } from "./ui.js";

const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
const NAME = { totp: "tf_m_totp", whatsapp: "tf_m_whatsapp", email: "tf_m_email", backup: "tf_m_backup" };
const ICON = { totp: "📱", whatsapp: "💬", email: "✉️", backup: "🔑" };
const codeInput = (backup = false) => h("input", { id: "code", name: "code", required: true, dir: "ltr", autocomplete: "one-time-code", spellcheck: "false",
  inputmode: backup ? "text" : "numeric", maxlength: backup ? 9 : 6, pattern: backup ? null : "[0-9]{6}", class: "code-input", placeholder: backup ? "xxxx-xxxx" : "••••••" });
const trustBox = () => {
  const box = h("input", { type: "checkbox", id: "trust" });
  return { box, el: h("div", { class: "trust-row" }, h("label", { class: "check", for: "trust" }, box, " ", t("tf_trust")), h("div", { class: "hint" }, t("tf_trust_hint"))) };
};
const sentText = (method, to) => (method === "totp" ? t("tf_enter_app") : method === "backup" ? t("tf_enter_backup") : t(method === "whatsapp" ? "tf_sent_wa" : "tf_sent_email", { to }));
function countdown(btn, sec, label) {
  let left = sec; btn.disabled = true;
  const tick = () => { if (left <= 0) { btn.disabled = false; btn.textContent = label; return; } btn.textContent = `${label} (${left})`; left--; btn._timer = setTimeout(tick, 1000); };
  clearTimeout(btn._timer); tick();
}

/** The code screen at sign-in. reply: the answer of /api/login. done(result) once signed in. */
export function codeStep(reply, done) {
  let method = reply.method;
  const box = h("div", { class: "tf-step", id: "tf-code" });
  const draw = (info = {}) => {
    const err = h("div", { class: "form-error", role: "alert" }, info.error || "");
    const code = codeInput(method === "backup");
    const trust = trustBox(); trust.box.checked = !!reply.remember;
    const btn = h("button", { class: "btn primary block", type: "submit" }, t("tf_verify"));
    const m = reply.methods.find((x) => x.method === method);
    const resend = ["whatsapp", "email"].includes(method) ? h("button", { class: "btn small", type: "button", id: "tf-resend", onclick: () => sendBy(method) }, t("tf_resend")) : null;
    if (resend && (info.sent || reply.sent)) countdown(resend, reply.resendIn || 60, t("tf_resend"));
    const others = [...reply.methods.filter((x) => x.method !== method && x.usable).map((x) => x.method), ...(reply.backup && method !== "backup" ? ["backup"] : [])];
    fill(box, 
      h("h1", null, "🔐 ", t("tf_title")),
      h("p", { class: "sub", id: "tf-what" }, info.unsent ? t("tf_not_sent") : sentText(method, m ? m.to : "")),
      h("form", { class: "form", onsubmit: async (e) => {
        e.preventDefault(); err.textContent = ""; btn.disabled = true;
        try { done(await api.post("/api/login/2fa", { challenge: reply.challenge, method, code: code.value.trim(), trust: trust.box.checked })); }
        catch (e2) {
          btn.disabled = false; code.select();
          if (["signin_expired", "code_locked"].includes(e2.error)) { err.textContent = t("err_" + e2.error); btn.disabled = true; setTimeout(() => location.reload(), 2500); return; }
          err.textContent = e2.error === "code_wrong" ? t("tf_wrong", { n: e2.left ?? "" }) : errText(e2);
        }
      } },
        h("div", { class: "field" }, h("label", { for: "code" }, t(method === "backup" ? "tf_backup_code" : "tf_code")), code),
        trust.el, err, btn,
        resend ? h("div", { class: "row", style: { justifyContent: "center" } }, resend) : null),
      others.length ? h("div", { class: "tf-others" }, h("div", { class: "sub" }, t("tf_other")),
        others.map((o) => h("button", { class: "btn block", type: "button", "data-method": o, onclick: () => (["whatsapp", "email"].includes(o) ? sendBy(o) : (method = o, draw())) },
          ICON[o], " ", t(NAME[o]), (reply.methods.find((x) => x.method === o) || {}).to ? ` — ${reply.methods.find((x) => x.method === o).to}` : ""))) : null,
      h("p", { class: "sub tf-help" }, t("tf_lost")));
    setTimeout(() => code.focus(), 0);
  };
  const sendBy = async (m) => {
    try { await api.post("/api/login/2fa/send", { challenge: reply.challenge, method: m }); method = m; draw({ sent: true }); }
    catch (e) { if (e.error === "code_wait") { method = m; draw({ sent: true }); toast(t("err_code_wait"), "bad"); } else { toast(errText(e), "bad"); } }
  };
  draw({ unsent: reply.sendError && !reply.sent && method !== "totp", error: reply.sendError ? t("tf_send_failed") : "" });
  return box;
}

/** Setting a method up: at the first sign-in (challenge) or in My profile › Security (no challenge). done(result). */
export function setupStep({ challenge = null, options, title = true, onDone, onCancel = null }) {
  const box = h("div", { class: "tf-step", id: "tf-setup" });
  const call = (path, body) => api.post(challenge ? `/api/login/2fa/${path}` : `/api/me/2fa/${path === "setup/confirm" ? "confirm" : path}`, challenge ? { challenge, ...body } : body);
  const choose = () => {
    fill(box, 
      title ? h("h1", null, "🔐 ", t("tf_setup_title")) : null,
      title ? h("p", { class: "sub" }, t("tf_setup_sub")) : null,
      h("div", { class: "tf-options" }, options.map((o) => h("button", { class: `tf-option${o.method === "totp" ? " rec" : ""}`, type: "button", "data-method": o.method, disabled: !o.usable, onclick: () => start(o) },
        h("span", { class: "tf-ic" }, ICON[o.method]),
        h("span", { class: "grow" }, h("b", null, t(NAME[o.method])), o.method === "totp" ? h("span", { class: "badge b-active" }, t("tf_recommended")) : null,
          h("div", { class: "sub" }, o.usable ? t(`tf_d_${o.method}`, { to: o.to || "" }) : t(`tf_u_${o.method}`)))))),
      onCancel ? h("button", { class: "btn block", type: "button", onclick: onCancel }, t("cancel")) : null);
  };
  const start = async (o) => {
    let r;
    try { r = await call("setup", { method: o.method }); } catch (e) { toast(errText(e), "bad"); return; }
    const err = h("div", { class: "form-error", role: "alert" });
    const code = codeInput();
    const trust = challenge ? trustBox() : null;
    const btn = h("button", { class: "btn primary block", type: "submit" }, t("tf_turn_on"));
    const resend = o.method !== "totp" ? h("button", { class: "btn small", type: "button", onclick: async () => { try { await call("setup", { method: o.method }); countdown(resend, 60, t("tf_resend")); } catch (e) { toast(errText(e), "bad"); } } }, t("tf_resend")) : null;
    if (resend) countdown(resend, r.resendIn || 60, t("tf_resend"));
    fill(box, 
      title ? h("h1", null, ICON[o.method], " ", t(NAME[o.method])) : h("h3", null, ICON[o.method], " ", t(NAME[o.method])),
      o.method === "totp" ? h("div", { class: "tf-qr" },
        h("ol", { class: "tf-steps" }, h("li", null, t("tf_totp_1")), h("li", null, t("tf_totp_2")), h("li", null, t("tf_totp_3"))),
        h("img", { src: r.qr, alt: t("tf_qr_alt"), width: 200, height: 200, id: "tf-qr-img" }),
        h("div", { class: "sub" }, t("tf_cant_scan")), h("code", { dir: "ltr", id: "tf-secret", class: "tf-secret" }, r.secret))
        : h("p", { class: "sub" }, sentText(o.method, r.to)),
      h("form", { class: "form", onsubmit: async (e) => {
        e.preventDefault(); err.textContent = ""; btn.disabled = true;
        try {
          const out = await call("setup/confirm", { code: code.value.trim(), ...(trust ? { trust: trust.box.checked } : {}) });
          if (out.backupCodes) backupView(box, out.backupCodes, () => onDone(out)); else onDone(out);
        } catch (e2) {
          btn.disabled = false;
          if (["signin_expired", "setup_expired", "code_locked"].includes(e2.error)) { err.textContent = t("err_" + e2.error); return; }
          err.textContent = e2.error === "code_wrong" ? t("tf_wrong", { n: e2.left ?? "" }) : errText(e2); code.select();
        }
      } }, h("div", { class: "field" }, h("label", { for: "code" }, t("tf_code")), code), trust ? trust.el : null, err, btn,
        resend ? h("div", { class: "row", style: { justifyContent: "center" } }, resend) : null),
      h("button", { class: "btn block", type: "button", onclick: choose }, t("tf_back")));
    setTimeout(() => code.focus(), 0);
  };
  choose();
  return box;
}

/** The 10 backup codes, shown once: copy, download, then continue. */
export function backupView(box, codes, next) {
  const text = `${t("tf_backup_file")}\n\n${codes.join("\n")}\n`;
  fill(box, h("h2", null, "🔑 ", t("tf_backup_title")), h("p", { class: "sub" }, t("tf_backup_sub")),
    h("ol", { class: "tf-codes", dir: "ltr", id: "tf-codes" }, codes.map((c) => h("li", null, h("code", null, c)))),
    h("div", { class: "row" },
      h("button", { class: "btn", type: "button", onclick: () => { navigator.clipboard && navigator.clipboard.writeText(text).then(() => toast(t("tf_copied")), () => {}); } }, "📋 ", t("tf_copy")),
      h("button", { class: "btn", type: "button", onclick: () => {
        const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "text/plain" })), download: "nama-hr-backup-codes.txt" }); document.body.append(a); a.click(); a.remove();
      } }, "⬇️ ", t("tf_download"))),
    h("button", { class: "btn primary block", type: "button", id: "tf-continue", onclick: next }, t("tf_saved_continue")));
}

/** A small password prompt (removing a method, new backup codes). Resolves the password or null. */
export function askPassword(title) {
  return new Promise((resolve) => {
    const pw = h("input", { type: "password", autocomplete: "current-password", dir: "ltr", required: true, id: "ask-pw" });
    const dlg = h("dialog", { class: "dialog" }, h("form", { class: "form", onsubmit: (e) => { e.preventDefault(); dlg._v = pw.value; dlg.close(); } },
      h("h2", null, title), h("div", { class: "field" }, h("label", { for: "ask-pw" }, t("current_password")), pw),
      h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("confirm")))));
    dlg.addEventListener("close", () => { dlg.remove(); resolve(dlg._v || null); });
    document.body.append(dlg); dlg.showModal(); pw.focus();
  });
}

/** My profile › Security: the two-step methods, the backup codes, the trusted devices. */
export function twofaSection() {
  const box = h("div", { class: "tf-section", id: "tf-section" }, h("div", { class: "loading" }, t("loading")));
  const load = async () => { try { draw(await api.get("/api/me/2fa")); } catch (e) { fill(box, h("p", { class: "sub" }, errText(e))); } };
  const act = async (fn) => { try { draw(await fn()); toast(t("saved")); } catch (e) { toast(errText(e), "bad"); } };
  const draw = (s) => {
    const on = s.methods.filter((m) => m.on);
    fill(box, 
      h("h3", null, "🔐 ", t("tf_title")),
      h("p", { class: "sub" }, s.required ? (on.length ? t("tf_sec_on") : t("tf_sec_none")) : t("tf_sec_admin")),
      h("div", { class: "list tf-methods" }, s.methods.map((m) => h("div", { class: "item", "data-method": m.method },
        h("span", { class: "tf-ic" }, ICON[m.method]),
        h("div", { class: "grow" }, h("div", { class: "title" }, t(NAME[m.method]), m.on && s.preferred === m.method ? h("span", { class: "badge b-active" }, t("tf_preferred")) : null),
          h("div", { class: "meta" }, m.on ? `${t("tf_on_since")} ${dateTime(m.at)}${m.to ? ` · ${m.to}` : ""}` : m.usable ? t("tf_off") : t(`tf_u_${m.method}`))),
        m.on ? [s.preferred !== m.method ? h("button", { class: "btn small", type: "button", onclick: () => act(() => api.post("/api/me/2fa/preferred", { method: m.method })) }, t("tf_make_preferred")) : null,
          h("button", { class: "btn small danger", type: "button", onclick: async () => { const pw = await askPassword(t("tf_remove_q", { m: t(NAME[m.method]) })); if (pw) act(() => api.post("/api/me/2fa/remove", { method: m.method, password: pw })); } }, t("tf_remove"))]
          : m.usable ? h("button", { class: "btn small primary", type: "button", "data-setup": m.method, onclick: () => setupHere(s, m.method) }, t("tf_set_up")) : null))),
      on.length ? h("div", { class: "row tf-backup" }, h("span", { class: "grow sub" }, t("tf_backup_left", { n: s.backupLeft })),
        h("button", { class: "btn small", type: "button", onclick: async () => {
          const pw = await askPassword(t("tf_backup_new")); if (!pw) return;
          try { const r = await api.post("/api/me/2fa/backup", { password: pw }); backupView(box, r.backupCodes, () => draw(r)); } catch (e) { toast(errText(e), "bad"); }
        } }, t("tf_backup_new"))) : null,
      s.devices.length ? h("div", { class: "tf-devices" }, h("div", { class: "sub" }, t("tf_trusted")),
        h("ul", null, s.devices.map((d) => h("li", null, `${d.device} · ${t("tf_until")} ${dateTime(d.until)}`))),
        h("button", { class: "btn small", type: "button", onclick: () => act(() => api.post("/api/me/2fa/devices/forget", {})) }, t("tf_forget_devices"))) : null);
  };
  const setupHere = (s, method) => {
    const opt = s.methods.filter((m) => m.method === method).map((m) => ({ method: m.method, usable: m.usable, to: m.to }));
    const step = setupStep({ options: opt, title: false, onDone: () => load(), onCancel: () => load() });
    fill(box, step);
    const b = step.querySelector(`[data-method=${method}]`); if (b) b.click();
  };
  load();
  return box;
}
