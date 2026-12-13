// التقديم على وظيفة · Apply for a job (#/apply/<token>, public, no sign-in): the vacancy's link or QR code. The Nama logo
// and the company name, the job (title, description, qualifications, closing date), and the applicant's own form: the
// civil ID or passport (camera or file; read automatically to fill the name, ID number, nationality and date of birth —
// the applicant checks and corrects them), the CV, name, mobile (country code), e-mail, the vacancy's questions, the
// privacy notice, reCAPTCHA when set up. Then a thank-you screen with the reference number. A closed vacancy, or one past
// its closing date, shows «Applications closed». Phone first; Arabic / English and light / dark from the top.
import { t, nm, getLang } from "../i18n.js";
import { h, field, errText, dmy } from "../ui.js";
import { themeButton, toggleLang } from "../app.js";
import { reqNote, rfield, checkRequired, fieldError, liveMarks, markField } from "../rec-common.js";

const ID_ACCEPT = ".pdf,image/jpeg,image/png,image/webp";
const CV_ACCEPT = ".pdf,.doc,.docx,image/jpeg,image/png,image/webp";

// plain fetch, without the portal's sign-in (a 401 here would not mean "sign in")
async function pub(method, path, body, type) {
  let res;
  try {
    res = await fetch(path, { method, credentials: "omit", headers: body === undefined ? {} : { "content-type": type || "application/json" },
      body: body === undefined ? undefined : type ? body : JSON.stringify(body) });
  } catch { throw { status: 0, error: "offline", message: "offline" }; }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw { status: res.status, ...(data || { error: "error" }) };
  return data;
}
const two = (o, base) => nm(o, base);

export async function render(el, params) {
  const token = params.token;
  const card = h("div", { class: "card ap-card" });
  const company = h("div", { class: "ap-company" });
  el.append(h("div", { class: "login-wrap ct-sign-wrap ap-wrap" }, h("div", { class: "login-card ct-sign-card ap-shell" },
    h("div", { class: "brand" }, h("img", { src: "/logo-wordmark.png", alt: t("company") }), company),
    h("div", { class: "row end" }, themeButton("btn small"), h("button", { class: "btn small", type: "button", "data-act": "lang", onclick: toggleLang }, t("lang_toggle"))),
    card)));
  let v;
  try { v = await pub("GET", `/api/apply/${encodeURIComponent(token)}`); }
  catch (e) { card.replaceChildren(h("h1", null, t("apl_title")), h("p", { class: "note bad", role: "alert", "data-apply": "invalid" }, e.status === 404 ? t("apl_invalid") : errText(e))); return; }
  company.textContent = two(v.company, "name");
  document.title = `${two(v, "title")} · ${two(v.company, "name") || t("company")}`;

  const job = () => h("div", { class: "ap-job" },
    h("h1", { dir: "auto" }, two(v, "title")),
    v.closes_on ? h("p", { class: "sub" }, "🗓 ", t("apl_closes", { d: dmy(v.closes_on) })) : null,
    two(v, "desc") ? h("section", null, h("h2", null, t("apl_desc")), h("div", { class: "ap-text", dir: "auto" }, two(v, "desc"))) : null,
    two(v, "quals") ? h("section", null, h("h2", null, t("apl_quals")), h("div", { class: "ap-text", dir: "auto" }, two(v, "quals"))) : null);
  const closed = () => card.replaceChildren(job(), h("div", { class: "note warn", role: "status", "data-apply": "closed" }, "⛔ ", t("apl_closed")));
  if (!v.open) { closed(); return; }

  // ---------- the documents (first: the ID fills the details below) ----------
  const keys = { cv: null, id: null };
  const idType = h("select", { name: "id_type", "aria-label": t("apl_id_type") }, h("option", { value: "civil_id" }, t("apl_civil_id")), h("option", { value: "passport" }, t("apl_passport")));
  const idState = h("div", { class: "ap-file-state", "aria-live": "polite" });
  const cvState = h("div", { class: "ap-file-state", "aria-live": "polite" });
  const idField = rfield(t("apl_id_doc"), h("div", { class: "ap-file" }, idType,
    picker(["🪪 ", t("apl_choose_file")], ID_ACCEPT, (f) => upload(f, idType.value, idState, idField), { camera: true, act: "id" }), idState), { name: "id_doc", req: true, choice: true, full: true, hint: t("apl_id_hint") });
  const cvField = rfield(t("apl_cv"), h("div", { class: "ap-file" },
    picker(["📄 ", t("apl_choose_file")], CV_ACCEPT, (f) => upload(f, "cv", cvState, cvField), { act: "cv" }), cvState), { name: "cv", req: true, choice: true, full: true, hint: t("apl_cv_hint", { n: v.max_mb }) });
  idField.dataset.filled = "0"; cvField.dataset.filled = "0";

  // ---------- the details ----------
  const inp = (name, attrs = {}) => h("input", { name, dir: "auto", ...attrs });
  const F = {
    name_ar: inp("name_ar", { dir: "rtl", autocomplete: "name" }), name_en: inp("name_en", { dir: "ltr", autocomplete: "name" }),
    mobile: inp("mobile", { type: "tel", dir: "ltr" }), email: inp("email", { type: "text", inputmode: "email", autocomplete: "email", autocapitalize: "off", spellcheck: "false", dir: "ltr" }),
    civil_id: inp("civil_id", { dir: "ltr", inputmode: "numeric" }), passport_no: inp("passport_no", { dir: "ltr" }),
    nationality: inp("nationality"), dob: inp("dob", { type: "date" }),
  };
  const answers = (v.questions || []).map((q) => ({ q, ta: h("textarea", { name: `q_${q.id}`, rows: 3, dir: "auto" }) }));
  const privacy = h("input", { type: "checkbox", name: "privacy", style: { width: "22px", height: "22px", minHeight: "0", flex: "none" } });
  const honey = h("input", { name: "website", tabindex: "-1", autocomplete: "off", "aria-hidden": "true" });
  const captchaBox = h("div", { class: "ap-captcha" });
  const err = h("div", { class: "form-error", role: "alert" });
  const sendBtn = h("button", { class: "btn primary block", type: "submit", "data-act": "submit" }, t("apl_submit"));

  const form = liveMarks(h("form", { class: "form ap-form", novalidate: true, onsubmit: (e) => { e.preventDefault(); submit(); } },
    h("h2", null, t("apl_form")), reqNote(),
    h("h3", null, t("apl_docs")),
    h("div", { class: "fields" }, idField, cvField),
    h("h3", null, t("apl_details")),
    h("p", { class: "sub" }, t("apl_check_read")),
    h("div", { class: "fields" },
      rfield(t("apl_name_ar"), F.name_ar, { req: true, either: "name_en", hint: t("apl_either") }), field(t("apl_name_en"), F.name_en),
      field(t("apl_mobile"), F.mobile, { req: true }), field(t("apl_email"), F.email, { req: true }),
      rfield(t("apl_civil_no"), F.civil_id, { req: true, either: "passport_no", hint: t("apl_id_no_hint") }), field(t("apl_passport_no"), F.passport_no),
      field(t("apl_nationality"), F.nationality), field(t("apl_dob"), F.dob)),
    answers.length ? [h("h3", null, t("apl_questions")), h("div", { class: "fields" }, answers.map(({ q, ta }) => rfield(two({ name_ar: q.ar, name_en: q.en }), ta, { req: q.required, full: true })))] : null,
    h("div", { class: "ap-honey", "aria-hidden": "true" }, honey),
    h("h3", null, t("apl_privacy")),
    h("div", { class: "note ap-privacy", dir: "auto" }, t("apl_privacy_text", { c: two(v.company, "name") || t("company") })),
    rfield(t("apl_privacy_ok"), h("label", { class: "row", style: { gap: "8px" } }, privacy, t("apl_privacy_accept")), { name: "privacy", req: true, choice: true, full: true }),
    v.recaptcha_site_key ? rfield(t("apl_robot"), captchaBox, { name: "captcha", req: true, choice: true, full: true }) : null,
    err, sendBtn));
  card.replaceChildren(job(), form);

  // reCAPTCHA (v2, the checkbox) when the keys are set in Settings › Recruitment
  let widget = null;
  const captchaField = form.querySelector('[data-field="captcha"]');
  if (v.recaptcha_site_key) {
    captchaField.dataset.filled = "0";
    window.__apCaptcha = () => {
      widget = window.grecaptcha.render(captchaBox, { sitekey: v.recaptcha_site_key, theme: document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light",
        callback: () => { captchaField.dataset.filled = "1"; captchaField.classList.remove("invalid"); }, "expired-callback": () => { captchaField.dataset.filled = "0"; } });
    };
    if (window.grecaptcha && window.grecaptcha.render) window.__apCaptcha();
    else document.head.append(h("script", { src: `https://www.google.com/recaptcha/api.js?onload=__apCaptcha&render=explicit&hl=${getLang()}`, async: true, defer: true }));
  }

  // one file: sent at once (kept for 2 hours until the form is submitted); the ID is read and fills the empty details
  async function upload(file, kind, state, fieldEl) {
    if (file.size > v.max_mb * 1024 * 1024) { markField(form, fieldEl.dataset.field, t("apl_too_big", { n: v.max_mb })); return; }
    state.textContent = t("apl_uploading");
    fieldEl.classList.remove("invalid");
    try {
      const r = await pub("POST", `/api/apply/${encodeURIComponent(token)}/file?kind=${kind}&name=${encodeURIComponent(file.name)}`, file, file.type || "application/octet-stream");
      if (kind === "cv") keys.cv = r.key; else keys.id = r.key;
      fieldEl.dataset.filled = "1";
      state.replaceChildren(h("span", { class: "badge b-approved" }, "✓ ", t("apl_uploaded")), " ", h("span", { dir: "auto" }, r.name));
      const found = Object.entries(r.found || {});
      for (const [k, val] of found) if (F[k] && !F[k].value.trim()) { F[k].value = val; F[k].closest(".field")?.classList.add("ap-read"); }
      if (kind !== "cv") state.append(h("div", { class: "sub" }, found.length ? t("apl_read_ok") : t("apl_read_none")));
    } catch (e) {
      fieldEl.dataset.filled = "0"; state.textContent = "";
      markField(form, fieldEl.dataset.field, e.error === "too_large" ? t("apl_too_big", { n: v.max_mb }) : errText(e));
      if (e.error === "applications_closed") closed();
    }
  }

  async function submit() {
    err.textContent = "";
    const miss = checkRequired(form);
    if (miss) { err.textContent = miss; return; }
    sendBtn.disabled = true;
    try {
      const r = await pub("POST", `/api/apply/${encodeURIComponent(token)}`, {
        name_ar: F.name_ar.value, name_en: F.name_en.value, mobile: F.mobile.value, email: F.email.value, civil_id: F.civil_id.value, passport_no: F.passport_no.value,
        nationality: F.nationality.value, dob: F.dob.value, cv_key: keys.cv, id_key: keys.id, answers: Object.fromEntries(answers.map(({ q, ta }) => [q.id, ta.value])),
        privacy: privacy.checked, lang: getLang(), website: honey.value, captcha: widget !== null && window.grecaptcha ? window.grecaptcha.getResponse(widget) : null });
      card.replaceChildren(h("div", { class: "ap-done", "data-apply": "done" },
        h("div", { class: "ap-done-icon", "aria-hidden": "true" }, "✅"), h("h1", null, t("apl_thanks")),
        h("p", null, t("apl_thanks_text", { j: two(v, "title") })),
        h("p", { class: "ap-ref" }, t("apl_ref"), " ", h("b", { dir: "ltr", "data-ref": r.ref_no }, r.ref_no)),
        h("p", { class: "sub" }, t("apl_ref_keep"))));
      card.scrollIntoView({ block: "start" });
    } catch (e) {
      if (e.error === "applications_closed") { closed(); return; }
      err.textContent = e.error === "already_applied" ? t("apl_already") : e.error === "too_many" ? t("apl_too_many") : fieldError(form, e);
      if (widget !== null && window.grecaptcha) { window.grecaptcha.reset(widget); captchaField.dataset.filled = "0"; }
    } finally { sendBtn.disabled = false; }
  }
}

/** A file button (and «Camera» on phones for the ID). */
function picker(label, accept, onFile, { camera = false, act } = {}) {
  const input = (a) => h("input", { type: "file", hidden: true, accept, ...a, onchange: (ev) => { const f = ev.target.files[0]; ev.target.value = ""; if (f) onFile(f); } });
  return h("span", { class: "row", style: { gap: "6px", flexWrap: "wrap" } },
    h("label", { class: "btn small", "data-up": act }, label, input({})),
    camera ? h("label", { class: "btn small", "data-up": `${act}-camera` }, "📷 ", t("scan_camera"), input({ accept: "image/*", capture: "environment" })) : null);
}
