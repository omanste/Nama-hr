// توقيع العقد / Signing the contract.
//  - The candidate (#/sign/<token>, no sign-in): the link HR sent → a code by WhatsApp (or e-mail) → read the contract →
//    draw the signature, tick "I have read and agree" → signed. Or return it to HR with a note.
//  - The CEO, then the Chairman (#/contract-sign/<id>, in the portal): the same contract, the signature pad, sign or return.
// Phone first; Arabic / English and light / dark from the top of the page.
import { api } from "../api.js";
import { t, nm, has } from "../i18n.js";
import { h, toast, errText, pageHead, backLink, num, dateTime } from "../ui.js";
import { themeButton, toggleLang, render as rerender } from "../app.js";
import { signPad } from "../sign-pad.js";
import { pdfDialog, roleText, omr } from "../contract-ui.js";

export async function render(el, params, { opts }) {
  if (opts && opts.candidate) return candidate(el, params.token);
  return portal(el, params.id);
}

// ---------- the candidate: the link and the code (plain fetch: a 401 here means "enter the code", not "sign in") ----------
async function pub(path, body) {
  let res;
  try { res = await fetch(path, { method: "POST", credentials: "omit", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); }
  catch { throw { status: 0, error: "offline", message: "offline" }; }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw { status: res.status, ...(data || { error: "error" }) };
  return data;
}
const errMsg = (e) => (e.error && has(`ct_e_${e.error}`) ? t(`ct_e_${e.error}`) : errText(e));

async function candidate(el, token) {
  const card = h("div", { class: "card ct-sign" });
  el.append(h("div", { class: "login-wrap ct-sign-wrap" }, h("div", { class: "login-card ct-sign-card" },
    h("div", { class: "brand" }, h("img", { src: "/logo-wordmark.png", alt: t("company") })),
    h("div", { class: "row end" }, themeButton("btn small"), h("button", { class: "btn small", type: "button", onclick: toggleLang }, t("lang_toggle"))),
    card)));
  const fail = (e) => card.replaceChildren(h("h1", null, t("ct_sign_title")), h("p", { class: "note bad", role: "alert", "data-sign": "invalid" }, errMsg(e)));
  let info;
  try { info = await pub("/api/sign/check", { token }); } catch (e) { fail(e); return; }
  const head = () => [h("h1", null, t("ct_sign_title")),
    h("p", null, t("ct_sign_hello", { name: nm({ name_ar: info.name_ar, name_en: info.name_en }) })),
    h("p", { class: "sub" }, nm({ name_ar: info.company_ar, name_en: info.company_en }), " · ", h("span", { dir: "ltr" }, info.ref))];

  // step 1: the code
  const codeStep = () => {
    const err = h("div", { class: "form-error", role: "alert" });
    const code = h("input", { name: "code", inputmode: "numeric", autocomplete: "one-time-code", pattern: "[0-9]*", maxlength: 6, dir: "ltr", class: "ct-code-input", "aria-label": t("ct_code") });
    const sendBtn = h("button", { class: "btn block", type: "button" }, t("ct_get_code"));
    const status = h("p", { class: "sub", "aria-live": "polite" });
    let timer = null;
    const wait = (sentAt) => {
      clearInterval(timer);
      const left = () => Math.max(0, 60 - Math.floor((Date.now() - Date.parse(sentAt)) / 1000));
      const tick = () => { const n = left(); sendBtn.disabled = n > 0; sendBtn.textContent = n > 0 ? t("ct_resend_in", { n: num(n) }) : t("ct_resend"); if (!n) clearInterval(timer); };
      tick(); timer = setInterval(tick, 1000);
    };
    const channelText = (r) => r.channel === "whatsapp" ? t("ct_code_sent_wa", { m: r.mobile_hint }) : r.channel === "email" ? t("ct_code_sent_email") : r.channel === "both" ? t("ct_code_sent_both", { m: r.mobile_hint }) : r.channel === "hr" ? t("ct_code_from_hr") : t("ct_code_none");
    // "Send the code by e-mail" (next to the WhatsApp code): only when there is an address and the HR mailbox is connected
    const mailBtn = info.email_hint ? h("button", { class: "btn block", type: "button", "data-act": "code-email", disabled: !info.email_ok }, "✉️ ", t("ct_code_by_email", { e: info.email_hint })) : null;
    const ask = (channel) => async () => {
      err.textContent = ""; sendBtn.disabled = true; if (mailBtn) mailBtn.disabled = true;
      try { const r = await pub("/api/sign/otp", { token, ...(channel ? { channel } : {}) }); status.textContent = channelText(r); if (r.otp_sent_at) wait(r.otp_sent_at); code.focus(); }
      catch (e) { err.textContent = errMsg(e); sendBtn.disabled = false; }
      finally { if (mailBtn) mailBtn.disabled = !info.email_ok; }
    };
    sendBtn.onclick = ask(null);
    if (mailBtn) mailBtn.onclick = ask("email");
    if (info.otp_sent_at) { status.textContent = channelText(info); wait(info.otp_sent_at); }
    const verify = h("button", { class: "btn primary block", type: "submit" }, t("ct_verify"));
    card.replaceChildren(...head(), h("p", null, t("ct_code_intro", { m: info.mobile_hint || "" })), sendBtn, ...[mailBtn, info.email_hint && !info.email_ok ? h("p", { class: "sub" }, t("ct_code_email_off")) : null].filter(Boolean), status,
      h("form", { class: "form", onsubmit: async (e) => {
        e.preventDefault(); err.textContent = "";
        if (!/^\d{6}$/.test(code.value.trim())) { err.textContent = t("ct_code_six"); code.focus(); return; }
        verify.disabled = true;
        try { info = await pub("/api/sign/verify", { token, code: code.value.trim() }); clearInterval(timer); readStep(); }
        catch (e2) { err.textContent = errMsg(e2); code.select(); }
        finally { verify.disabled = false; }
      } }, h("label", { for: code.id = "ct-code" }, t("ct_code")), code, err, verify));
  };

  // step 2: read, sign (or return)
  const readStep = () => {
    const pdf = `/api/sign/pdf?token=${encodeURIComponent(token)}`;
    const pad = signPad();
    const agree = h("input", { type: "checkbox", id: "ct-agree", class: "ct-check" });
    const err = h("div", { class: "form-error", role: "alert" });
    const signBtn = h("button", { class: "btn primary block", type: "button", onclick: async () => {
      err.textContent = "";
      const sig = pad.toDataUrl();
      if (!sig) { err.textContent = t("ct_draw_first"); return; }
      if (!agree.checked) { err.textContent = t("ct_agree_first"); agree.focus(); return; }
      signBtn.disabled = true;
      try { await pub("/api/sign/submit", { token, signature: sig, agree: true }); doneStep(); }
      catch (e) { err.textContent = errMsg(e); if (e.status === 401) codeStep(); }
      finally { signBtn.disabled = false; }
    } }, "✍️ ", t("ct_sign_btn"));
    card.replaceChildren(...head(),
      h("p", null, t("ct_read_first")),
      h("div", { class: "row wrap" },
        h("button", { class: "btn", type: "button", onclick: () => pdfDialog(pdf, info.ref) }, "📄 ", t("ct_read")),
        h("a", { class: "btn", href: pdf, target: "_blank", rel: "noopener" }, t("open_new_tab"))),
      h("h2", null, t("ct_your_signature")), pad.el,
      h("label", { class: "row ct-agree", for: "ct-agree" }, agree, h("span", null, t("ct_agree"))),
      err, signBtn,
      h("details", { class: "ct-return" }, h("summary", null, t("ct_return_q")), returnForm(async (note) => { await pub("/api/sign/return", { token, note }); card.replaceChildren(...head(), h("p", { class: "note", role: "status" }, t("ct_returned_ok"))); })));
  };
  const doneStep = () => card.replaceChildren(...head(), h("div", { class: "note", role: "status", "data-sign": "done" }, "✓ ", t("ct_signed_ok")), h("p", { class: "sub" }, t("ct_signed_next")));

  if (info.verified) readStep(); else codeStep();
}

function returnForm(onSend) {
  const note = h("textarea", { rows: 3, dir: "auto", "aria-label": t("ct_return_note"), placeholder: t("ct_return_note") });
  const err = h("div", { class: "form-error", role: "alert" });
  const btn = h("button", { class: "btn danger", type: "submit" }, t("ct_return_btn"));
  return h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    if (!note.value.trim()) { err.textContent = t("required"); note.focus(); return; }
    btn.disabled = true;
    try { await onSend(note.value.trim()); } catch (e2) { err.textContent = errMsg(e2); } finally { btn.disabled = false; }
  } }, h("p", { class: "sub" }, t("ct_return_hint")), note, err, btn);
}

// ---------- the CEO / the Chairman, in the portal ----------
async function portal(el, id) {
  let D;
  try { D = await api.get(`/api/contracts/${id}/sign-view`); }
  catch (e) { el.append(backLink("#/recruitment"), pageHead(t("ct_sign_title")), h("p", { class: "note bad" }, errMsg(e))); return; }
  const c = D.contract, pdf = `/api/contracts/${id}/sign.pdf`;
  const pad = signPad();
  const agree = h("input", { type: "checkbox", id: "ct-agree", class: "ct-check" });
  const err = h("div", { class: "form-error", role: "alert" });
  const signBtn = h("button", { class: "btn primary", type: "button", onclick: async () => {
    err.textContent = "";
    const sig = pad.toDataUrl();
    if (!sig) { err.textContent = t("ct_draw_first"); return; }
    if (!agree.checked) { err.textContent = t("ct_approve_first"); agree.focus(); return; }
    signBtn.disabled = true;
    try {
      const r = await api.post(`/api/contracts/${id}/sign`, { signature: sig, agree: true });
      toast(r.locked ? t("ct_locked_ok") : t("ct_signed_short"));
      location.hash = "#/recruitment?tab=contracts";
    } catch (e) { err.textContent = errMsg(e); }
    finally { signBtn.disabled = false; }
  } }, "✍️ ", t("ct_sign_as", { role: roleText(D.role) }));
  const jt = c.job_title ? nm({ name_ar: c.job_title.ar, name_en: c.job_title.en }) : "";
  el.append(backLink("#/recruitment?tab=contracts"), pageHead(t("ct_sign_title")),
    h("section", { class: "card" },
      h("dl", { class: "facts" },
        h("div", null, h("dt", null, t("ct_person")), h("dd", null, nm({ name_ar: c.name_ar, name_en: c.name_en }))),
        jt ? h("div", null, h("dt", null, t("ct_f_job_title")), h("dd", null, jt)) : null,
        h("div", null, h("dt", null, t("ct_type")), h("dd", null, t(c.contract_type === "fixed" ? "ct_fixed" : "ct_unlimited"))),
        h("div", null, h("dt", null, t("ct_total")), h("dd", null, omr(c.total))),
        h("div", null, h("dt", null, t("ct_draft_ref")), h("dd", { dir: "ltr" }, c.draft_ref))),
      D.signatures.length ? h("ul", { class: "ct-signed-list" }, D.signatures.map((s) => h("li", null, "✓ ", roleText(s.role), s.name ? ` · ${s.name}` : "", " · ", dateTime(s.at)))) : null,
      h("div", { class: "row wrap" }, h("button", { class: "btn", type: "button", onclick: () => pdfDialog(pdf, c.draft_ref) }, "📄 ", t("ct_read")), h("a", { class: "btn", href: pdf, target: "_blank", rel: "noopener" }, t("open_new_tab")))),
    h("section", { class: "card" }, h("h2", null, t("ct_your_signature")), pad.el,
      h("label", { class: "row ct-agree", for: "ct-agree" }, agree, h("span", null, t("ct_approve"))), err, h("div", { class: "row end" }, signBtn)),
    h("section", { class: "card" }, h("details", { class: "ct-return" }, h("summary", null, t("ct_return_q")),
      returnForm(async (note) => { await api.post(`/api/contracts/${id}/return`, { note }); toast(t("ct_returned_ok")); location.hash = "#/recruitment?tab=contracts"; rerender(); }))));
}
