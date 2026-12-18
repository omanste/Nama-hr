// عقد العمل / The employment contract (HR): the terms, the candidate's details, the salary and every bilingual text the
// template needs (Arabic and English). A side left empty is translated by the AI and marked «Auto-translated · مترجم آلياً —
// review» until HR confirms it; the contract can't be sent while a field is empty or unconfirmed (they are listed and
// highlighted). Preview → send for signing (the candidate's link and code, then the CEO, then the Chairman) or print and
// upload the signed paper → locked with the Nama QR. A locked contract: its files, the MoL contract (read, checked,
// linked → a re-issued copy with both QR codes), a new contract (C2) or an addendum (A1).
import { api } from "../api.js";
import { t, nm, getLang, has } from "../i18n.js";
import { h, field, select, toast, errText, confirm, pageHead, backLink, dmy, dateTime, num } from "../ui.js";
import { render as rerender } from "../app.js";
import { countryOptions, isOmani } from "../countries.js";
import { statusBadge, stepText, signersProgress, fieldLabel, pdfDialog, contractNo, omr } from "../contract-ui.js";
import { reqNote, liveMarks, fieldError, deleteButton } from "../rec-common.js";
import { jobPicker } from "../job-titles.js";

const GROUPS = ["person", "job", "jd", "induction", "pay", "commission"];
const SALARY = ["basic", "housing", "transport", "phone", "other"];
// within the Oman Labour Law: probation at most 3 months (Art. 37); notice, annual leave, non-renewal notice at least 30 days (Art. 38, 78, 36)
const NUMS = [["probation_months", 0, 3], ["notice_days", 30, 365], ["annual_leave_days", 30, 365], ["induction_days", 0, 90], ["nonrenewal_notice_days", 30, 365]];

export async function render(el, params, { can, me }) {
  if (!can.edit()) throw { status: 403 };
  actions.saveFirst = async () => true; actions.save = null;
  const D = await api.get(`/api/contracts/${params.id}`);
  const c = D.contract, f = c.fields || {}, T = f.terms || {}, P = f.person || {}, X = f.text || {}, TR = c.translated || {};
  const isAdd = c.kind === "addendum", editable = ["draft", "returned"].includes(c.status);
  const checks = D.checks && !D.checks.error ? D.checks : null;
  const flagged = new Set([...(checks ? checks.missing : []), ...(checks ? checks.unconfirmed : [])]);
  const back = c.employee_id ? `#/staff/${c.employee_id}?tab=contracts` : c.candidate_id ? `#/candidate/${c.candidate_id}` : "#/recruitment?tab=contracts";
  const who = nm({ name_ar: P.name_ar, name_en: P.name_en }) || "—";

  el.append(backLink(back), pageHead(`${t(isAdd ? "ct_addendum" : "ct_contract")} ${contractNo(c)}`, statusBadge(c), deleteButton(me, "contract", c.id, () => { location.hash = back; })));

  // ---------- where it stands ----------
  el.append(h("section", { class: "card ct-head" },
    h("dl", { class: "facts" },
      fact(t("ct_person"), who),
      fact(t("ct_number"), h("span", { dir: "ltr" }, c.number || "—"), c.number ? null : t("ct_number_later")),
      fact(t("ct_draft_ref"), h("span", { dir: "ltr" }, c.draft_ref)),
      c.status === "signing" ? fact(t("ct_step"), stepText(c.step)) : null,
      c.parent ? fact(t("ct_parent"), h("a", { href: `#/contract/${c.parent.id}` }, contractNo(c.parent))) : null,
      c.locked_at ? fact(t("ct_locked_at"), dateTime(c.locked_at)) : null,
      c.kind === "contract" && c.status === "locked" ? fact(t("ct_mol"), c.mol_data && c.mol_data.linked ? h("span", { class: "badge b-approved" }, t("ct_mol_linked")) : h("span", { class: "badge b-pending" }, t("ct_mol_pending"))) : null),
    c.returned_note && c.status === "returned" ? h("div", { class: "note bad", role: "status" }, t("ct_returned_note"), ": ", h("span", { dir: "auto" }, c.returned_note)) : null,
    c.status === "signing" && c.step === "lock_failed" ? h("div", { class: "note bad" }, t("ct_lock_failed")) : null,
    ["signing", "locked", "replaced"].includes(c.status) ? signersProgress(c, D.steps) : null,
    c.children && c.children.length ? h("p", { class: "sub" }, t("ct_children"), ": ", c.children.map((x, i) => [i ? " · " : "", h("a", { href: `#/contract/${x.id}` }, contractNo(x)), " ", statusBadge(x)])) : null,
    c.link && c.status === "signing" && c.step === "candidate" ? h("p", { class: "sub" }, t("ct_link_state", { d: dmy(c.link.expires_at) }),
      c.link.otp_channel ? ` · ${t("ct_code_by")} ${t("ct_ch_" + c.link.otp_channel)} ${dateTime(c.link.otp_sent_at)}` : "",
      c.link.otp_verified_at ? ` · ${t("ct_code_ok")}` : "") : null));

  // ---------- what stops sending ----------
  if (D.checks && D.checks.error) el.append(h("div", { class: "note bad", role: "alert" }, D.checks.message || D.checks.error));
  else if (editable && checks) el.append(checksCard(checks));

  // ---------- the form (a draft or a returned contract) ----------
  const form = h("form", { class: "ct-form", onsubmit: (e) => { e.preventDefault(); save(); } });
  let dirty = false;
  form.addEventListener("input", () => { dirty = true; });
  form.addEventListener("change", () => { dirty = true; });
  const ctl = {};
  let jobList = [];
  const inp = (name, value, attrs = {}) => (ctl[name] = h("input", { name, value: value ?? "", ...attrs }));
  const dateIn = (name, value) => inp(name, value, { type: "date" });
  const numIn = (name, value, attrs = {}) => inp(name, value, { type: "number", inputmode: "decimal", dir: "ltr", ...attrs });

  if (editable) {
    if (!isAdd) {
      const [deps, emps, jds] = await Promise.all([api.get("/api/departments").catch(() => ({ items: [] })), api.get("/api/employees?status=active").catch(() => ({ items: [] })), api.get("/api/job-descriptions").catch(() => ({ items: [] }))]);
      ctl.contract_type = select("contract_type", [["unlimited", t("ct_unlimited")], ["fixed", t("ct_fixed")]], c.contract_type);
      ctl.company = select("company", (D.companies || []).map((x) => [x.key, nm(x) || x.key]), c.company);
      ctl.department_id = select("department_id", [["", "—"], ...deps.items.map((d) => [d.id, nm(d)])], T.department_id);
      ctl.reports_to_id = select("reports_to_id", [["", "—"], ...emps.items.map((e) => [e.id, `${nm(e)} (${e.emp_no})`])], T.reports_to_id);
      ctl.shift = select("shift", [["", "—"], ...Object.entries(D.shifts || {}).map(([n, s]) => [n, shiftText(n, s)])], T.shift);
      // the job title from the list, filtered by the department; it fills the contract's job title and description
      jobList = jds.items;
      const jobF = jobPicker(jds.items, { dept: ctl.department_id, cur: { job_id: T.job_id }, label: t("ct_job") });
      ctl.job_id = jobF.querySelector("select"); ctl.job_id.setAttribute("aria-describedby", "ct-jd-hint");
      jobF.querySelector(".field-err").before(h("div", { class: "hint" }, t("ct_job_hint")));
      ctl.commission = h("input", { type: "checkbox", name: "commission", checked: !!T.commission, class: "ct-check" });
      const end = dateIn("end_date", c.end_date), endField = field(t("ct_end_date"), end, { req: true });
      const showEnd = () => { endField.hidden = ctl.contract_type.value !== "fixed"; };
      ctl.contract_type.addEventListener("change", showEnd); showEnd();
      form.append(h("section", { class: "card" }, h("h2", null, t("ct_terms")),
        h("div", { class: "fields" },
          (D.companies || []).length > 1 ? field(t("ct_company"), ctl.company) : null,
          field(t("ct_type"), ctl.contract_type),
          field(t("ct_start_date"), dateIn("start_date", c.start_date), { req: true, hint: t("ct_start_hint") }), endField,
          field(t("ct_contract_date"), dateIn("contract_date", T.contract_date), { hint: t("ct_contract_date_hint") }),
          c.parent_id ? field(t("ct_service_from"), dateIn("service_from", T.service_from)) : null,
          field(t("ct_f_department"), ctl.department_id), field(t("ct_f_reports_to"), ctl.reports_to_id), field(t("ct_shift"), ctl.shift),
          jobF,
          ...NUMS.map(([k, min, max]) => field(t("ct_" + k), numIn(k, min && !Number(T[k]) ? min : T[k], { min, max, step: 1, inputmode: "numeric" })))),
        h("label", { class: "row ct-switch" }, ctl.commission, h("span", null, t("ct_commission"))), h("p", { class: "sub" }, t("ct_commission_hint"))));

      // the person (from the candidate; corrected here for the contract)
      ctl.nationality = select("nationality", [["", "—"], ...countryOptions(getLang())], P.nationality);
      form.append(h("section", { class: "card" }, h("h2", null, t("ct_person")),
        h("div", { class: "fields" },
          field(t("ct_name_ar"), inp("name_ar", P.name_ar, { dir: "rtl", lang: "ar" }), { req: true }), field(t("ct_name_en"), inp("name_en", P.name_en, { dir: "ltr" }), { req: true }),
          field(t("ct_mobile"), inp("mobile", P.mobile, { dir: "ltr", inputmode: "tel" }), { req: true, hint: t("ct_mobile_hint") }), field(t("ct_email"), inp("email", P.email, { dir: "ltr", type: "email" })),
          field(t("ct_f_nationality"), ctl.nationality), field(t("ct_dob"), dateIn("dob", P.dob)),
          field(t("ct_civil_id"), inp("civil_id", P.civil_id, { dir: "ltr" })), field(t("ct_passport_no"), inp("passport_no", P.passport_no, { dir: "ltr" })))));

      // the salary (OMR): the parts and the total
      const total = h("output", { class: "ct-total", "aria-live": "polite" });
      const sum = () => { total.textContent = omr(SALARY.reduce((a, k) => a + (Number(ctl["sal_" + k].value) || 0), 0)); };
      const S = T.salary || {};
      form.append(h("section", { class: "card", "data-key": "basic_salary" }, h("h2", null, t("ct_salary")), h("p", { class: "sub" }, t("ct_salary_hint")),
        h("div", { class: "fields" }, SALARY.map((k) => field(t("ct_sal_" + k), numIn("sal_" + k, S[k] || "", { min: 0, step: "0.001", oninput: sum }), { req: k === "basic" })),
          field(t("ct_salary_from"), dateIn("salary_effective_date", T.salary_effective_date), { hint: t("ct_salary_from_hint") })),
        h("p", { class: "ct-total-row" }, t("ct_total"), ": ", total)));
      sum();
    } else {
      form.append(addendumCard(c, ctl, dateIn));
    }

    // the bilingual texts, by group
    const usedKeys = new Set((D.template_keys || []).map((k) => k.replace(/_(ar|en)$/, "")));
    const show = (k) => isAdd ? false : (!usedKeys.size || usedKeys.has(k));
    const texts = {};
    for (const g of GROUPS) {
      const keys = Object.keys(D.bi || {}).filter((k) => D.bi[k].group === g && show(k));
      if (!keys.length) continue;
      const card = h("section", { class: "card ct-bi-group", "data-group": g }, h("h2", null, t("ct_g_" + g)), g === "jd" ? h("p", { class: "sub", id: "ct-jd-hint" }, t("ct_jd_hint")) : null);
      for (const k of keys) { texts[k] = biField(k, D.bi[k], X[k] || { ar: "", en: "" }, TR[k], flagged.has(k), params.id, D.auto_translate); card.append(texts[k].el); }
      if (g === "commission") { const sync = () => { card.hidden = !ctl.commission.checked; }; ctl.commission.addEventListener("change", sync); sync(); }
      if (g === "pay" && texts.other_allowance_name) { const sync = () => { texts.other_allowance_name.el.hidden = !(Number(ctl.sal_other.value) > 0); }; ctl.sal_other.addEventListener("input", sync); sync(); }
      form.append(card);
    }
    // the job title comes from the list: shown, not typed, once a job is chosen
    if (texts.job_title && ctl.job_id) {
      const boxes = [...texts.job_title.el.querySelectorAll("textarea")];
      const lockJob = (fill) => {
        const j = jobList.find((x) => String(x.id) === ctl.job_id.value);
        for (const b of boxes) { b.readOnly = !!j; if (j && fill) b.value = (b.lang === "ar" ? j.title_ar : j.title_en) || ""; }
      };
      ctl.job_id.addEventListener("change", () => lockJob(true)); lockJob(false);
    }
    // placeholders this portal doesn't fill: HR types them
    const extra = {};
    if ((D.unknown || []).length) {
      form.append(h("section", { class: "card" }, h("h2", null, t("ct_extra")), h("p", { class: "sub" }, t("ct_extra_hint")),
        h("div", { class: "fields" }, D.unknown.map((k) => {
          const v = (f.extra || {})[k];
          extra[k] = h("input", { name: "x_" + k, value: typeof v === "object" && v ? v.en || v.ar || "" : v || "", dir: "auto" });
          return field(k, extra[k], { req: true });
        }))));
    }

    const saveBtn = h("button", { class: "btn primary", type: "submit" }, t("save"));
    const confirmAll = Object.values(TR).some((x) => x && !x.ok) ? h("button", { class: "btn", type: "button", onclick: () => run(() => api.post(`/api/contracts/${c.id}/confirm`, {}), t("ct_confirmed")) }, "✓ ", t("ct_confirm_all")) : null;
    form.append(h("div", { class: "row end ct-save sticky-actions" }, confirmAll, saveBtn));
    el.append(form);

    async function save(quiet = false, translateKeys = null) {
      const body = { text: Object.fromEntries(Object.entries(texts).map(([k, x]) => [k, x.value()])) };
      if (translateKeys) body.translate_keys = translateKeys;
      if (isAdd) {
        body.effective_date = ctl.effective_date.value || null;
        body.changes = ctl.changes.value();
      } else {
        const v = (k) => ctl[k].value;
        Object.assign(body, { contract_type: v("contract_type"), start_date: v("start_date") || null, end_date: v("contract_type") === "fixed" ? v("end_date") || null : null,
          ...((D.companies || []).length > 1 ? { company: v("company") } : {}),
          person: { name_ar: v("name_ar"), name_en: v("name_en"), mobile: v("mobile"), email: v("email"), nationality: v("nationality"), dob: v("dob") || null, civil_id: v("civil_id"), passport_no: v("passport_no") },
          terms: { contract_date: v("contract_date") || null, ...(ctl.service_from ? { service_from: v("service_from") || null } : {}), salary_effective_date: v("salary_effective_date") || null,
            department_id: v("department_id") || null, reports_to_id: v("reports_to_id") || null, shift: v("shift") || null, job_id: v("job_id") || null, commission: ctl.commission.checked,
            ...Object.fromEntries(NUMS.map(([k]) => [k, Number(v(k) || 0)])), salary: Object.fromEntries(SALARY.map((k) => [k, Number(v("sal_" + k) || 0)])) },
          extra: Object.fromEntries(Object.entries(extra).map(([k, x]) => [k, x.value.trim()])) });
      }
      saveBtn.disabled = true;
      try {
        const r = await api.put(`/api/contracts/${c.id}`, body);
        dirty = false;
        if (r.translate_failed && r.translate_failed.length) toast(t("ct_translate_failed", { n: r.translate_failed.map((x) => fieldLabel(x.key)).join("، ") }), "bad", 8000);
        else if (!quiet) toast(t("saved"));
        rerender();
        return true;
      } catch (e) {
        // the field the server refused: named and marked red (else focused)
        const msg = fieldError(form, e);
        if (!form.querySelector(".field.invalid")) { const box = e.field && form.querySelector(`[name="${e.field}"]`); if (box) box.focus(); }
        toast(msg, "bad"); return false;
      } finally { saveBtn.disabled = false; }
    }
    if (form.querySelector(".field > label .req")) form.prepend(reqNote());
    liveMarks(form);
    // a draft's actions use the saved draft: unsaved changes are saved first
    actions.saveFirst = async () => (dirty ? save(true) : true);
    actions.save = save;
  }

  // ---------- the actions ----------
  el.append(actionsCard(c, D, checks, editable));
  if (c.kind === "contract" && ["locked", "replaced"].includes(c.status)) el.append(filesCard(c), molCard(c));
  else if (c.kind === "addendum" && c.status === "locked") el.append(filesCard(c));
}
const actions = { saveFirst: async () => true, save: null };

const fact = (label, value, hint) => h("div", null, h("dt", null, label), h("dd", null, value, hint ? h("div", { class: "sub" }, hint) : null));
const shiftText = (n, s) => `${t("ct_shift_n", { n })}${s.start ? ` · ${s.start}${s.end ? "–" + s.end : ""}` : ""} · ${t("ct_hours", { n: s.work_hours })}`;
async function run(fn, okText) {
  try { await fn(); if (okText) toast(okText); rerender(); }
  catch (e) { toast(errText(e), "bad"); }
}

function checksCard(ck) {
  const jump = (k) => { const x = document.querySelector(`[data-key="${k}"]`) || document.querySelector(`[name="${k}"]`); if (x) { x.scrollIntoView({ block: "center", behavior: "smooth" }); (x.matches("input,textarea,select") ? x : x.querySelector("textarea,input"))?.focus({ preventScroll: true }); } };
  const list = (keys) => h("ul", { class: "ct-check-list" }, keys.map((k) => h("li", null, h("a", { href: "#", onclick: (e) => { e.preventDefault(); jump(k); } }, fieldLabel(k)))));
  // Oman Labour Law: terms against it (stop sending) and warnings
  const lawList = (items, cls) => items && items.length ? h("div", { class: `note ${cls}`, "data-law": cls }, h("ul", { class: "ct-check-list" }, items.map((x) => h("li", null,
    h("a", { href: "#", onclick: (e) => { e.preventDefault(); jump(x.key); } }, has("ct_" + x.key) ? t("ct_" + x.key) : fieldLabel(x.key)), " — ", t("law_" + x.code), " ", h("span", { class: "muted" }, t("law_art", { n: x.art })))))) : null;
  const warn = lawList(ck.warnings, "warn");
  if (ck.ok) return h("div", null, h("div", { class: "note", role: "status", "data-checks": "ok" }, "✓ ", t("ct_ready")), warn);
  return h("section", { class: "card ct-checks", role: "status", "data-checks": "blocked" }, h("h2", null, t("ct_not_ready")),
    ck.law && ck.law.length ? [h("h3", null, t("law_against")), lawList(ck.law, "bad")] : null, warn,
    ck.missing.length ? [h("h3", null, t("ct_missing", { n: num(ck.missing.length) })), list(ck.missing)] : null,
    ck.unconfirmed.length ? [h("h3", null, t("ct_unconfirmed", { n: num(ck.unconfirmed.length) })), list(ck.unconfirmed)] : null);
}

/** One bilingual text: Arabic (right) and English (left); the side the AI wrote is marked until HR confirms it. */
function biField(key, def, val, tr, flagged, id, auto) {
  const ar = h("textarea", { name: `${key}_ar`, rows: 2, dir: "rtl", lang: "ar", "aria-label": `${fieldLabel(key)} · ${t("ct_side_ar")}` }); ar.value = val.ar || "";
  const en = h("textarea", { name: `${key}_en`, rows: 2, dir: "ltr", lang: "en", "aria-label": `${fieldLabel(key)} · ${t("ct_side_en")}` }); en.value = val.en || "";
  for (const x of [ar, en]) { const grow = () => { x.style.height = "auto"; x.style.height = `${Math.min(400, x.scrollHeight + 2)}px`; }; x.addEventListener("input", grow); requestAnimationFrame(grow); }
  // auto-translation off: the text translated here is marked until HR saves it (saving it makes it HR's own)
  const mark = (side) => h("span", { class: "ct-auto", "data-auto": side }, t("ct_auto_mark"));
  const pending = tr && !tr.ok ? tr.side : null;
  const sideBox = (side, box) => h("div", { class: `ct-side ct-side-${side}${pending === side ? " ct-auto-side" : ""}` },
    h("div", { class: "ct-side-head" }, h("span", { class: "sub" }, t(side === "ar" ? "ct_side_ar" : "ct_side_en")), pending === side ? mark(side) : null), box);
  const translate = async () => {
    const from = ar.value.trim() && !en.value.trim() ? "ar" : en.value.trim() && !ar.value.trim() ? "en" : null;
    if (!from) { toast(t("ct_translate_one_side"), "bad"); return; }
    if (!def.ai) { toast(t("ct_no_ai_field"), "bad"); return; }
    const to = from === "ar" ? "en" : "ar";
    btn.disabled = true;
    try {
      // the server translates the empty side on saving and keeps the «review» mark until HR confirms it
      if (actions.save) { await actions.save(true, [key]); return; }
    } catch (e) { toast(e.error === "ai_off" ? t("ct_ai_off") : errText(e), "bad"); }
    finally { btn.disabled = false; }
  };
  const btn = def.ai ? h("button", { class: "btn small", type: "button", onclick: translate }, "🌐 ", t("ct_translate")) : h("span", { class: "sub" }, t("ct_no_ai_field"));
  const ok = pending ? h("button", { class: "btn small primary", type: "button", onclick: () => run(() => api.post(`/api/contracts/${id}/confirm`, { keys: [key] }), t("ct_confirmed")) }, "✓ ", t("ct_confirm")) : null;
  const el = h("div", { class: `ct-bi${flagged ? " ct-flag" : ""}`, "data-key": key },
    h("div", { class: "ct-bi-head" }, h("b", null, fieldLabel(key)), h("span", { class: "row" }, btn, ok)),
    h("div", { class: "ct-bi-sides" }, sideBox("ar", ar), sideBox("en", en)),
    pending ? h("p", { class: "sub" }, t("ct_auto_hint")) : null);
  return { el, value: () => ({ ar: ar.value.trim(), en: en.value.trim() }) };
}

/** An addendum: the date it takes effect and each changed term (old → new), in Arabic and English. */
function addendumCard(c, ctl, dateIn) {
  const rows = h("div", { class: "ct-changes" });
  const pair = (label, v = {}) => {
    const a = h("input", { dir: "rtl", lang: "ar", value: v.ar || "", "aria-label": `${label} · ${t("ct_side_ar")}`, placeholder: t("ct_side_ar") });
    const e = h("input", { dir: "ltr", value: v.en || "", "aria-label": `${label} · ${t("ct_side_en")}`, placeholder: t("ct_side_en") });
    return { el: h("div", { class: "ct-pair" }, h("span", { class: "sub" }, label), a, e), value: () => ({ ar: a.value.trim(), en: e.value.trim() }) };
  };
  const list = [];
  const add = (x = {}) => {
    const p = { label: pair(t("ct_ch_label"), x.label), old: pair(t("ct_ch_old"), x.old), new: pair(t("ct_ch_new"), x.new) };
    const row = h("div", { class: "card ct-change", "data-key": `changes.${list.length}` }, h("div", { class: "row" }, h("b", { class: "grow" }, t("ct_change_n", { n: list.length + 1 })),
      h("button", { class: "btn small", type: "button", onclick: () => { list.splice(list.indexOf(p), 1); row.remove(); } }, t("delete"))), p.label.el, p.old.el, p.new.el);
    list.push(p); rows.append(row);
  };
  (c.changes || []).forEach(add); if (!list.length) add();
  ctl.changes = { value: () => list.map((p) => ({ label: p.label.value(), old: p.old.value(), new: p.new.value() })) };
  return h("section", { class: "card", "data-key": "changes" }, h("h2", null, t("ct_addendum_terms")), h("p", { class: "sub" }, t("ct_addendum_hint")),
    h("div", { class: "fields", "data-key": "effective_date" }, field(t("ct_f_effective_date"), dateIn("effective_date", c.effective_date), { req: true })),
    rows, h("button", { class: "btn", type: "button", onclick: () => add() }, "+ ", t("ct_add_change")));
}

function actionsCard(c, D, checks, editable) {
  const id = c.id, btns = [];
  const B = (label, fn, cls = "btn") => h("button", { class: cls, type: "button", onclick: fn }, label);
  if (editable) {
    btns.push(B(["👁 ", t("ct_preview")], async () => { if (await actions.saveFirst()) pdfDialog(`/api/contracts/${id}/preview.pdf?t=${Date.now()}`, `${contractNo(c)} · ${t("ct_preview")}`); }));
    const send = B(["✉️ ", t("ct_send")], async () => {
      if (!(await actions.saveFirst())) return;
      if (!(await confirm(t("ct_send_q")))) return;
      try { const r = await api.post(`/api/contracts/${id}/send`, {}); linkDialog({ ...r, contract_id: id }); }
      catch (e) { toast(errText(e), "bad"); if (e.checks) rerender(); }
    }, "btn primary");
    send.disabled = !(checks && checks.ok);
    if (send.disabled) send.title = t("ct_send_blocked");
    btns.push(send);
    btns.push(B(["🖨 ", t("ct_print")], async () => { if (await actions.saveFirst()) { pdfDialog(`/api/contracts/${id}/print.pdf?t=${Date.now()}`, `${contractNo(c)} · ${t("ct_print")}`); } }));
  }
  if (c.paper && ["draft", "returned", "signing"].includes(c.status)) btns.push(uploadButton(t("ct_upload_scan"), async (file) => {
    if (!(await confirm(t("ct_scan_q")))) return;
    await api.upload(`/api/contracts/${id}/paper?verified=1`, file); toast(t("ct_locked_ok")); rerender();
  }));
  if (c.status === "signing") {
    if (c.step === "candidate") {
      btns.push(B(["🔗 ", t("ct_new_link")], async () => { try { linkDialog({ ...(await api.post(`/api/contracts/${id}/link`, {})), contract_id: id }); } catch (e) { toast(errText(e), "bad"); } }));
      btns.push(B(["🔢 ", t("ct_reveal")], async () => {
        if (!(await confirm(t("ct_reveal_q")))) return;
        try { const r = await api.post(`/api/contracts/${id}/otp/reveal`, {}); codeDialog(r); } catch (e) { toast(errText(e), "bad"); }
      }));
    }
    if (["lock", "lock_failed"].includes(c.step)) btns.push(B(["🔒 ", t("ct_finish")], () => run(() => api.post(`/api/contracts/${id}/finish`, {}), t("ct_locked_ok")), "btn primary"));
    btns.push(B(["↩️ ", t("ct_recall")], async () => {
      const note = await confirm(t("ct_recall_q"), { input: t("ct_note"), required: true, danger: true });
      if (note) run(() => api.post(`/api/contracts/${id}/recall`, { note }), t("ct_recalled"));
    }));
  }
  if (c.status === "locked" && c.kind === "contract") {
    btns.push(B(["➕ ", t("ct_renew")], () => renewDialog(c)));
    btns.push(B(["📝 ", t("ct_add_addendum")], async () => {
      if (!(await confirm(t("ct_addendum_q")))) return;
      try { const r = await api.post(`/api/contracts/${id}/addendum`, {}); location.hash = `#/contract/${r.contract.id}`; } catch (e) { toast(errText(e), "bad"); }
    }));
  }
  if (!btns.length) return null;
  return h("section", { class: "card ct-actions" }, h("h2", null, t("ct_actions")), h("div", { class: "row wrap" }, btns),
    editable && !(checks && checks.ok) ? h("p", { class: "sub" }, t("ct_send_blocked")) : null,
    editable ? h("p", { class: "sub" }, t("ct_paper_hint")) : null);
}

function uploadButton(label, onFile) {
  const input = h("input", { type: "file", accept: "application/pdf", hidden: true, onchange: async () => {
    const file = input.files[0]; input.value = "";
    if (!file) return;
    try { await onFile(file); } catch (e) { toast(errText(e), "bad"); }
  } });
  return h("span", null, input, h("button", { class: "btn", type: "button", onclick: () => input.click() }, "⬆️ ", label));
}

/** After sending: the link went by WhatsApp / e-mail, or HR sends it (copy, WhatsApp). */
function linkDialog(r) {
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); toast(t("ct_copied")); } catch { toast(t("ct_copy_failed"), "bad"); } };
  // "Send by e-mail": the same link, straight from the HR mailbox to the candidate's e-mail, in their language
  const mail = h("button", { class: "btn", type: "button", "data-act": "link-email", disabled: !r.email_ok, title: r.email_ok ? r.email : t(r.email ? "em_why_no_mailbox" : "msg_no_email"), onclick: async () => {
    mail.disabled = true;
    try { const x = await api.post(`/api/contracts/${r.contract_id}/link/email`, { token: r.token }); toast(t("msg_email_sent", { e: x.email })); } catch (e) { toast(errText(e), "bad"); }
    finally { mail.disabled = !r.email_ok; }
  } }, "✉️ ", t("msg_send_email"));
  const dlg = h("dialog", { class: "dialog" },
    h("h2", null, t("ct_link_title")),
    h("p", null, r.via ? t("ct_link_sent", { via: t("ct_ch_" + r.via) }) : t("ct_link_not_sent")),
    r.whatsapp_error && r.via ? h("p", { class: "sub" }, t("msg_wa_failed_mail"), " ", r.whatsapp_error) : null,
    h("input", { readonly: true, value: r.link, dir: "ltr", "aria-label": t("ct_link"), onfocus: (e) => e.target.select() }),
    h("p", { class: "sub" }, t("ct_link_valid", { d: dmy(r.expires_at) })),
    h("div", { class: "row end wrap" },
      h("button", { class: "btn", type: "button", onclick: () => copy(r.link) }, "📋 ", t("ct_copy_link")),
      h("button", { class: "btn", type: "button", onclick: () => copy(r.message) }, "📋 ", t("ct_copy_message")),
      r.wa_url ? h("a", { class: "btn", href: r.wa_url, target: "_blank", rel: "noopener" }, "💬 WhatsApp") : null,
      mail,
      h("button", { class: "btn primary", type: "button", onclick: () => dlg.close() }, t("close"))),
    h("p", { class: "sub", dir: "auto" }, "✉️ ", r.email ? (r.email_ok ? r.email : `${r.email} — ${t("em_why_no_mailbox")}`) : t("msg_no_email")));
  dlg.addEventListener("close", () => { dlg.remove(); rerender(); });
  document.body.append(dlg); dlg.showModal();
}
function codeDialog(r) {
  const dlg = h("dialog", { class: "dialog" }, h("h2", null, t("ct_reveal")),
    h("p", { class: "ct-code", dir: "ltr" }, r.code), h("p", { class: "sub" }, t("ct_reveal_hint", { n: r.valid_minutes })),
    h("div", { class: "row end" }, h("button", { class: "btn primary", type: "button", onclick: () => dlg.close() }, t("close"))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}
function renewDialog(c) {
  const reasons = [["renewal", t("ct_r_renewal")], ["type_change", t("ct_r_type_change")], ["company_change", t("ct_r_company_change")]].filter(([k]) => !(k === "renewal" && c.contract_type === "unlimited"));
  const sel = select("reason", reasons, reasons[0][0]);
  const dlg = h("dialog", { class: "dialog" }, h("form", { onsubmit: async (e) => {
    e.preventDefault();
    try { const r = await api.post(`/api/contracts/${c.id}/renew`, { reason: sel.value }); dlg.close(); location.hash = `#/contract/${r.contract.id}`; }
    catch (er) { toast(errText(er), "bad"); }
  } }, h("h2", null, t("ct_renew")), h("p", { class: "sub" }, c.contract_type === "unlimited" ? t("ct_renew_unlimited") : t("ct_renew_hint")), field(t("ct_reason"), sel),
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("ct_create")))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}

function filesCard(c) {
  const link = (which, label) => h("button", { class: "btn", type: "button", onclick: () => pdfDialog(`/api/contracts/${c.id}/file?which=${which}`, `${contractNo(c)} · ${label}`) }, "📄 ", label);
  return h("section", { class: "card" }, h("h2", null, t("ct_files")),
    h("div", { class: "row wrap" }, link("signed", t("ct_file_signed")), c.reissued_file_id ? link("current", t("ct_file_reissued")) : null, c.mol_file_id ? link("mol", t("ct_file_mol")) : null),
    c.signed_sha ? h("p", { class: "sub ct-sha", dir: "ltr" }, "SHA-256: ", c.signed_sha) : null,
    c.stamped_at ? h("p", { class: "sub" }, "🔏 ", t("ct_stamped"), " · ", dateTime(c.stamped_at)) : null);
}

/** The Ministry of Labour contract: upload → the numbers read (checked against ours) → link → a re-issued copy. */
function molCard(c) {
  const M = c.mol_data || null, omani = isOmani((c.fields.person || {}).nationality);
  const card = h("section", { class: "card ct-mol", id: "mol" }, h("h2", null, t("ct_mol_title")));
  const mis = (list) => list && list.length ? h("div", { class: "note bad", role: "alert" }, h("b", null, t("ct_mismatch")), h("ul", null, list.map((m) => h("li", null, fieldLabel(m.field), ": ", t("ct_ours"), " ", h("b", { dir: "auto" }, m.ours), " · ", t("ct_theirs"), " ", h("b", { dir: "auto" }, m.mol))))) : null;
  if (M && M.linked) {
    card.append(h("span", { class: "badge b-approved" }, t("ct_mol_linked")),
      h("dl", { class: "facts" }, fact(t("ct_mol_no"), h("span", { dir: "ltr" }, M.contract_no || "—")),
        omani ? null : fact(t("ct_wp_no"), h("span", { dir: "ltr" }, M.work_permit_no || "—")), omani ? null : fact(t("ct_wl_no"), h("span", { dir: "ltr" }, M.work_licence_no || "—"))),
      mis(M.mismatches));
    return card;
  }
  card.append(h("div", { class: "note", role: "status" }, "⏳ ", t("ct_mol_pending")), h("p", { class: "sub" }, t("ct_mol_hint")));
  const formBox = h("div");
  const showForm = (read = {}, qr = null, mismatches = []) => {
    const I = {};
    const inp = (k, type = "text") => (I[k] = h("input", { name: k, type, value: read[k] || "", dir: "ltr" }));
    const fields = [["contract_no", t("ct_mol_no"), true], ...(omani ? [] : [["work_permit_no", t("ct_wp_no"), true], ["work_permit_expiry", t("ct_wp_expiry"), false, "date"], ["work_licence_no", t("ct_wl_no")], ["work_licence_expiry", t("ct_wl_expiry"), false, "date"]]),
      ["profession", t("ct_f_profession")], ["salary", t("ct_mol_salary"), false, "number"], ["start_date", t("ct_start_date"), false, "date"], ["end_date", t("ct_end_date"), false, "date"]];
    const f = h("form", { onsubmit: async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(Object.entries(I).map(([k, x]) => [k, x.value.trim() || null]));
      try { await api.put(`/api/contracts/${c.id}/mol`, body); toast(t("ct_mol_linked")); rerender(); }
      catch (er) {
        if (er.error === "mismatch" && (await confirm([t("ct_mismatch_q"), " ", (er.mismatches || []).map((m) => fieldLabel(m.field)).join("، ")].join("")))) {
          try { await api.put(`/api/contracts/${c.id}/mol`, { ...body, accept_mismatch: true }); toast(t("ct_mol_linked")); rerender(); } catch (e2) { toast(errText(e2), "bad"); }
        } else if (er.error !== "mismatch") toast(errText(er), "bad");
      }
    } },
      h("p", { class: "sub" }, t("ct_mol_check")),
      h("div", { class: "fields" }, fields.map(([k, label, req, type]) => field(label, inp(k, type || "text"), { req }))),
      h("p", { class: "sub" }, "QR: ", qr ? h("span", { dir: "ltr", class: "ct-sha" }, qr) : t("ct_qr_none")),
      mis(mismatches),
      h("div", { class: "row end" }, h("button", { class: "btn primary", type: "submit" }, "🔗 ", t("ct_mol_link"))));
    formBox.replaceChildren(f);
  };
  card.append(uploadButton(c.mol_file_id ? t("ct_mol_reupload") : t("ct_mol_upload"), async (file) => {
    const r = await api.upload(`/api/contracts/${c.id}/mol`, file);
    toast(t("ct_mol_read")); showForm(r.read || {}, r.qr, r.mismatches);
  }), formBox);
  if (c.mol_file_id && M) showForm(M.read || {}, c.mol_qr || null, []);
  return card;
}

