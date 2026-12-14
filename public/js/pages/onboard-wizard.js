// أكمل ملفك / Complete your profile — a new employee's first sign-in: civil ID (read automatically, checked and
// corrected), passport and visa (non-Omanis), photo, address and emergency contact, family (optional), bank details
// (optional). Each step is kept as a draft (the profile itself changes only when HR approves); the person can leave and
// come back. Submit sends everything to HR as one profile to review.
import { api } from "../api.js";
import { scrollPageTo } from "../nav.js";
import { t, getLang } from "../i18n.js";
import { h, field, select, toast, errText, showFieldError, emailInput, busy, dmy, empty } from "../ui.js";
import { relations, relationInput } from "../relation.js";
import { countryOptions } from "../countries.js";
import { BANKS, bankName, ibanText } from "../banks.js";
import { loadMe, render as redraw } from "../app.js";

const DOC_ACCEPT = "application/pdf,image/png,image/jpeg,image/webp";
const PHOTO_ACCEPT = "image/png,image/jpeg,image/webp";
// what a document's reading gives → the wizard's fields
const READ_TO = { civil_id: { civil_id: "civil_id", dob: "dob", gender: "gender", nationality: "nationality", name_en: "name_en", name_ar: "name_ar", expiry: "civil_id_expiry" },
  passport: { passport_no: "passport_no", expiry: "passport_expiry" }, visa: { expiry: "visa_expiry" } };
const mask = (v) => (v ? `•••• ${String(v).replace(/\s/g, "").slice(-4)}` : "");

export async function render(el, _p, { me, query }) {
  let D;
  try { D = await api.get("/api/onboarding/me"); }
  catch (e) { if (e.status === 404) { location.hash = "#/me"; return; } throw e; }
  const rels = await relations();
  el.append(h("h1", null, t("ob_wiz_title")));
  if (D.state === "submitted" || D.state === "approved") {
    el.append(h("div", { class: "card ob-done" }, h("p", null, t(D.state === "submitted" ? "ob_wiz_waiting" : "ob_wiz_approved")),
      h("a", { class: "btn primary", href: "#/" }, t("nav_home"))));
    return;
  }
  const steps = D.steps;
  const isReq = (s) => D.required.includes(s);
  let cur = steps.includes(query.get("step")) ? query.get("step") : steps.find((s) => isReq(s) && !D.steps_done.includes(s)) || "review";
  const values = () => D.draft.values || {}, files = () => D.draft.files || {};
  const fileName = (id) => (D.files.find((f) => f.id === id) || {}).name || `#${id}`;

  const head = h("div");
  const body = h("div");
  el.append(h("p", { class: "sub" }, t("ob_wiz_sub")),
    D.state === "returned" && D.note ? h("div", { class: "note bad", "data-ob": "returned" }, t("ob_returned_note", { n: D.note })) : null, head, body);

  const go = (s) => { cur = s; draw(); scrollPageTo(0); };
  const drawHead = () => {
    const req = D.required, done = req.filter((s) => D.steps_done.includes(s)).length;
    head.replaceChildren(
      h("div", { class: "ob-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(req.length), "aria-valuenow": String(done) },
        h("div", { class: "ob-bar" }, h("span", { style: { width: `${Math.round((done / req.length) * 100)}%` } })),
        h("div", { class: "sub" }, t("ob_progress", { d: done, n: req.length }))),
      h("ol", { class: "ob-steps" }, [...steps, "review"].map((s, i) => h("li", null, h("button", { type: "button", class: `ob-step ${s === cur ? "cur" : ""} ${D.steps_done.includes(s) ? "done" : ""}`,
        "data-step": s, "aria-current": s === cur ? "step" : null, onclick: () => go(s) },
        h("span", { class: "n" }, D.steps_done.includes(s) ? "✓" : String(i + 1)),
        h("span", { class: "l" }, s === "review" ? t("ob_submit") : t("ob_step_" + s)),
        s !== "review" ? h("span", { class: `tag ${isReq(s) ? "req" : ""}` }, t(isReq(s) ? "ob_required" : "ob_optional")) : null)))));
  };

  /** Save a step (done: mark it complete, then go on). */
  async function save(step, form, payload, done) {
    try {
      D = await api.put(`/api/onboarding/me/step/${step}`, { ...payload, done });
      if (done) { const i = steps.indexOf(step); go(steps[i + 1] || "review"); }
      else { toast(t("saved")); drawHead(); }
    } catch (er) {
      if (er.field && form && showFieldError(form, er.field, errText(er))) return;
      toast(er.field ? `${t("f_" + er.field) !== "f_" + er.field ? t("f_" + er.field) + ": " : ""}${errText(er)}` : errText(er), "bad");
    }
  }
  const navRow = (step, form, payload) => h("div", { class: "row end ob-nav" },
    steps.indexOf(step) > 0 ? h("button", { class: "btn", type: "button", onclick: () => go(steps[steps.indexOf(step) - 1]) }, t("ob_back")) : null,
    h("button", { class: "btn", type: "button", "data-act": "later", onclick: () => save(step, form, payload(), false) }, t("ob_save_later")),
    h("button", { class: "btn primary", type: "submit", "data-act": "next" }, t("ob_next")));
  const stepForm = (step, children, payload) => {
    const form = h("form", { class: "form card ob-card", "data-step": step, novalidate: true, onsubmit: (ev) => { ev.preventDefault(); save(step, form, payload(), true); } },
      h("h2", null, t("ob_step_" + step), " ", h("span", { class: `tag ${isReq(step) ? "req" : ""}` }, t(isReq(step) ? "ob_required" : "ob_optional"))), ...children);
    form.append(navRow(step, form, payload));
    return form;
  };
  /** An upload slot: camera or file → uploaded on the person's own profile (read when it's an ID / passport / visa). */
  const slot = (label, role, { docType = null, photo = false, onRead = null, held }) => {
    const status = h("div", { class: "sub ob-file" }, held.get(role) ? `📄 ${fileName(held.get(role))}` : "");
    const preview = photo ? h("div", { class: "ob-photo" }, held.get(role) ? h("img", { src: `/api/files/${held.get(role)}?w=400`, alt: "" }) : null) : null;
    const pick = (attrs) => h("input", { type: "file", hidden: true, accept: photo ? PHOTO_ACCEPT : DOC_ACCEPT, "data-role": role, ...attrs, onchange: async (ev) => {
      const f = ev.target.files[0]; ev.target.value = ""; if (!f) return;
      const qs = new URLSearchParams(photo ? { kind: "photo", name: f.name || "photo.jpg" } : { kind: "doc", doc_type: docType, name: f.name || `${docType}.jpg` });
      const wait = busy(t("uploading"), [[0, photo ? t("busy_upload") : t("ob_reading")]]);
      try {
        const r = await api.upload(`/api/employees/${D.employee.id}/files?${qs}`, f);
        held.set(role, r.file.id); D.files.push(r.file);
        status.textContent = `📄 ${r.file.name}`;
        if (preview) preview.replaceChildren(h("img", { src: `/api/files/${r.file.id}?w=400`, alt: "" }));
        if (onRead) { const n = onRead(r.read || {}); toast(n ? t("ob_read_ok") : t("ob_read_none"), n ? "ok" : "warn"); }
      } catch (er) { toast(errText(er), "bad"); } finally { wait.close(); }
    } });
    return h("div", { class: "field ob-slot", "data-field": role },
      h("label", null, label), preview,
      h("div", { class: "row" },
        h("label", { class: "btn scan-btn" }, "📷 ", t(photo ? "photo_camera" : "scan_camera"), pick({ accept: "image/*", capture: photo ? "user" : "environment" })),
        h("label", { class: "btn" }, "📎 ", t(photo ? "photo_upload" : "upload_file"), pick({}))),
      status, h("div", { class: "field-err" }));
  };
  // the names HR entered are the starting point (the card's reading can replace them)
  const inp = (name, attrs = {}) => h("input", { name, value: values()[name] ?? (["name_ar", "name_en"].includes(name) ? D.employee[name] || "" : ""), ...attrs });
  // a phone box shares its name with its hidden full number (its own value is the full number); a relationship is a hidden input
  const ctl = (form, n) => { const els = [...form.querySelectorAll(`[name="${n}"]`)]; return els.find((x) => x.type !== "hidden") || els[0] || null; };
  const fillFrom = (form, map, read) => {
    let n = 0;
    for (const [k, col] of Object.entries(map)) if (read[k] !== undefined && read[k] !== null && read[k] !== "" && ctl(form, col)) { ctl(form, col).value = read[k]; n++; }
    return n;
  };
  const pickValues = (form, names) => Object.fromEntries(names.filter((k) => ctl(form, k)).map((k) => [k, String(ctl(form, k).value || "").trim() || null]));

  const STEP = {
    id() {
      const held = new Map(Object.entries(files()).filter(([k]) => k.startsWith("civil_")).map(([k, v]) => [k, v]));
      const names = ["name_ar", "name_en", "civil_id", "civil_id_expiry", "dob", "gender", "nationality"];
      let form;
      const read = (r) => fillFrom(form, READ_TO.civil_id, r);
      form = stepForm("id", [h("p", { class: "sub" }, t("ob_id_hint")),
        h("div", { class: "fields" },
          slot(t("ob_front"), "civil_front", { docType: "civil_id", onRead: read, held }), slot(t("ob_back_side"), "civil_back", { docType: "civil_id", onRead: read, held }),
          field(t("f_name_ar"), inp("name_ar", { dir: "rtl" })), field(t("f_name_en"), inp("name_en", { dir: "ltr" })),
          field(t("f_civil_id"), inp("civil_id", { dir: "ltr", inputmode: "numeric" }), { req: true }), field(t("f_civil_id_expiry"), inp("civil_id_expiry", { type: "date" }), { req: true }),
          field(t("f_dob"), inp("dob", { type: "date" })),
          field(t("f_gender"), select("gender", [["", "—"], ["male", t("g_male")], ["female", t("g_female")]], values().gender || "")),
          field(t("f_nationality"), select("nationality", [["", "—"], ...countryOptions(getLang())], values().nationality || ""), { req: true }))],
        () => ({ values: pickValues(form, names), files: Object.fromEntries(held) }));
      return form;
    },
    passport() {
      const held = new Map(Object.entries(files()).filter(([k]) => ["passport", "visa"].includes(k)));
      const names = ["passport_no", "passport_expiry", "visa_no", "visa_expiry"];
      let form;
      form = stepForm("passport", [h("p", { class: "sub" }, isReq("passport") ? t("ob_passport_hint") : t("ob_passport_omani")),
        h("div", { class: "fields" },
          slot(t("ob_passport_file"), "passport", { docType: "passport", onRead: (r) => fillFrom(form, READ_TO.passport, r), held }),
          field(t("f_passport_no"), inp("passport_no", { dir: "ltr" })), field(t("f_passport_expiry"), inp("passport_expiry", { type: "date" })),
          slot(t("ob_visa_file"), "visa", { docType: "visa", onRead: (r) => fillFrom(form, READ_TO.visa, r), held }),
          field(t("f_visa_no"), inp("visa_no", { dir: "ltr", inputmode: "numeric" })), field(t("f_visa_expiry"), inp("visa_expiry", { type: "date" })))],
        () => ({ values: pickValues(form, names), files: Object.fromEntries(held) }));
      return form;
    },
    photo() {
      const held = new Map(files().photo ? [["photo", files().photo]] : []);
      const form = stepForm("photo", [h("p", { class: "sub" }, t("ob_photo_hint")), h("div", { class: "fields" }, slot(t("ob_step_photo"), "photo", { photo: true, held }))],
        () => ({ files: Object.fromEntries(held) }));
      return form;
    },
    contact() {
      const names = ["address", "personal_email", "emergency_name", "emergency_relation", "emergency_phone"];
      const tel = { type: "tel", dir: "ltr", inputmode: "tel" };
      let form;
      form = stepForm("contact", [h("div", { class: "fields" },
        field(t("f_address"), inp("address", { placeholder: t("address_hint") }), { full: true, req: true }),
        field(t("f_personal_email"), emailInput("personal_email", values().personal_email || "")),
        h("h3", { class: "full" }, t("sec_emergency")),
        field(t("emergency_person"), inp("emergency_name"), { req: true }),
        field(t("f_emergency_relation"), relationInput("emergency_relation", values().emergency_relation || "", rels), { req: true }),
        field(t("f_emergency_phone"), inp("emergency_phone", tel), { req: true }))],
      () => ({ values: pickValues(form, names) }));
      return form;
    },
    family() {
      const box = h("div", { class: "ob-family" }, h("div", { class: "loading" }, t("loading")));
      import("../family.js").then((m) => m.familyPanel(D.employee)).then((x) => box.replaceChildren(x)).catch((er) => box.replaceChildren(empty(errText(er))));
      return stepForm("family", [h("p", { class: "sub" }, t("ob_family_hint")), box], () => ({}));
    },
    bank() {
      const v = values();
      const known = BANKS.some(([en]) => en === v.bank_name);
      const bank = select("bank_name", [["", "—"], ...BANKS.map(([en]) => [en, bankName(en)])], known ? v.bank_name : "");
      // what is saved shows masked; typing replaces it
      const acct = h("input", { name: "bank_account", dir: "ltr", inputmode: "numeric", autocomplete: "off", placeholder: v.bank_account ? mask(v.bank_account) : "" });
      const iban = h("input", { name: "bank_iban", dir: "ltr", autocomplete: "off", placeholder: v.bank_iban ? mask(v.bank_iban) : "OM00 0000 0000 0000 0000 000", style: { textTransform: "uppercase" } });
      const form = stepForm("bank", [h("p", { class: "sub" }, t("ob_bank_hint")), h("div", { class: "fields" },
        field(t("f_bank_name"), bank, { full: true }), field(t("f_bank_account"), acct, { hint: v.bank_account ? t("ob_saved_masked", { v: mask(v.bank_account) }) : null }),
        field(t("f_bank_iban"), iban, { hint: v.bank_iban ? t("ob_saved_masked", { v: mask(v.bank_iban) }) : t("iban_hint") }))],
      () => ({ values: { bank_name: bank.value || null, ...(acct.value.trim() ? { bank_account: acct.value } : {}), ...(iban.value.trim() ? { bank_iban: iban.value } : {}) } }));
      return form;
    },
    review() {
      const missing = D.required.filter((s) => !D.steps_done.includes(s));
      const v = values();
      const rows = [["f_name_ar", v.name_ar], ["f_name_en", v.name_en], ["f_civil_id", v.civil_id], ["f_civil_id_expiry", dmy(v.civil_id_expiry)],
        ["f_passport_no", v.passport_no], ["f_passport_expiry", v.passport_expiry && dmy(v.passport_expiry)], ["f_address", v.address],
        ["emergency_person", v.emergency_name], ["f_emergency_phone", v.emergency_phone], ["f_bank_iban", v.bank_iban && mask(v.bank_iban)]].filter(([, x]) => x);
      const btn = h("button", { class: "btn primary", type: "button", "data-act": "submit", disabled: missing.length > 0, onclick: async () => {
        btn.disabled = true;
        try { await api.post("/api/onboarding/me/submit"); toast(t("ob_submitted")); await loadMe(); redraw(); }
        catch (er) { btn.disabled = false; toast(errText(er), "bad"); }
      } }, t("ob_submit"));
      return h("div", { class: "card ob-card", "data-step": "review" }, h("h2", null, t("ob_submit")),
        h("dl", { class: "facts" }, rows.map(([k, x]) => h("div", null, h("dt", null, t(k)), h("dd", { dir: "auto" }, x)))),
        missing.length ? h("p", { class: "note bad" }, t("ob_submit_missing", { s: missing.map((s) => t("ob_step_" + s)).join("، ") }),
          " ", ...missing.map((s) => h("button", { class: "btn small", type: "button", onclick: () => go(s) }, t("ob_step_" + s)))) : null,
        h("div", { class: "row end" }, btn));
    },
  };
  const draw = () => { drawHead(); body.replaceChildren(STEP[cur]()); };
  draw();
}
