import { api } from "../api.js";
import { relations, relationInput } from "../relation.js";
import { t, nm, getLang, splitLangs, joinLangs, tx } from "../i18n.js";
import { countryOptions, countryName } from "../countries.js";
import { h, field, select, toast, errText, showFieldError, backLink, emailInput, saveWithExpiryCheck, confirm } from "../ui.js";
import { languagesEditor } from "../quals.js";
import { jobTitles, jobPicker } from "../job-titles.js";

const STATUSES = ["active", "on_leave", "resigned", "terminated", "disabled"];

export async function render(el, params, { me, can, query }) {
  if (!can.edit()) throw { status: 403 };
  const isNew = !params.id;
  const [cur, depts, emps, settings, jobs] = await Promise.all([
    isNew ? null : api.get(`/api/employees/${params.id}`), api.get("/api/departments"), api.get("/api/employees"), api.get("/api/settings"), jobTitles(true),
  ]);
  const e = cur ? cur.employee : { status: "active" };
  const rels = await relations();
  const inp = (name, attrs = {}) => h("input", { name, value: e[name] ?? "", ...attrs });
  const date = (name) => inp(name, { type: "date" });
  // text that can be written in both languages: an Arabic box and an English box side by side
  const both = (k, { long = false } = {}) => {
    const v = splitLangs(e[k]);
    const box = (lang) => { const c = long ? h("textarea", { name: `${k}__${lang}`, rows: 3, maxlength: 2000, dir: lang === "ar" ? "rtl" : "ltr" }) : h("input", { name: `${k}__${lang}`, dir: lang === "ar" ? "rtl" : "ltr" }); c.value = v[lang]; return c; };
    return h("div", { class: "field full bilingual", "data-field": k }, h("label", null, t("f_" + k)),
      h("div", { class: "pair" }, h("div", null, h("span", { class: "lang-tag" }, "عربي"), box("ar")), h("div", null, h("span", { class: "lang-tag" }, "English"), box("en"))),
      h("div", { class: "field-err" }));
  };
  const langs = languagesEditor(e.languages);
  const deptSel = select("department_id", [["", "—"], ...depts.items.map((d) => [d.id, nm(d)])], e.department_id);
  const contractTypes = [...new Set([...(settings.contract_types || []), ...(e.contract_type ? [e.contract_type] : [])])];
  const form = h("form", { class: "form", novalidate: true, onsubmit: (ev) => save(ev, form, isNew, e, langs) },
    isNew ? h("p", { class: "note" }, t("emp_new_family_note")) : null,
    h("section", { class: "card", id: "sec-personal" }, h("h2", null, t("sec_personal")), h("div", { class: "fields" },
      field(t("f_name_ar"), inp("name_ar", { dir: "rtl" }), { req: true }),
      field(t("f_name_en"), inp("name_en", { dir: "ltr" })),
      field(t("f_emp_no"), inp("emp_no", { dir: "ltr" }), { hint: isNew ? t("f_emp_no_hint") : null }),
      field(t("f_gender"), select("gender", [["", "—"], ["male", t("g_male")], ["female", t("g_female")]], e.gender)),
      field(t("f_nationality"), select("nationality", [["", "—"], ...(e.nationality && !/^[A-Z]{2}$/.test(e.nationality) ? [[e.nationality, countryName(e.nationality)]] : []), ...countryOptions(getLang())], e.nationality)),
      field(t("f_dob"), date("dob")),
      field(t("f_civil_id"), inp("civil_id", { dir: "ltr", inputmode: "numeric" })),
      field(t("f_civil_id_expiry"), date("civil_id_expiry")),
      field(t("f_passport_no"), inp("passport_no", { dir: "ltr" })), field(t("f_passport_expiry"), date("passport_expiry")), field(t("f_visa_expiry"), date("visa_expiry")),
      field(t("f_visa_no"), inp("visa_no", { dir: "ltr", inputmode: "numeric" })), field(t("f_arrival_date"), date("arrival_date")),
      field(t("f_work_permit_no"), inp("work_permit_no", { dir: "ltr" })), field(t("f_work_permit_expiry"), date("work_permit_expiry")),
      field(t("f_mol_occupation"), inp("mol_occupation", { dir: "auto" })))),
    h("section", { class: "card", id: "sec-contact" }, h("h2", null, t("sec_contact")), h("div", { class: "fields" },
      field(t("f_mobile"), inp("mobile", { type: "tel", dir: "ltr" })),
      field(t("f_email"), emailInput("email", e.email)),
      field(t("f_address"), inp("address"), { full: true }),
      field(t("f_emergency_name"), inp("emergency_name")),
      field(t("f_emergency_relation"), relationInput("emergency_relation", e.emergency_relation, rels)),
      field(t("f_emergency_phone"), inp("emergency_phone", { type: "tel", dir: "ltr" })))),
    h("section", { class: "card", id: "sec-job" }, h("h2", null, t("sec_job")), h("div", { class: "fields" },
      field(t("f_department_id"), deptSel),
      // the job title: chosen from the list, filtered by the department (no free typing)
      jobPicker(jobs.items, { dept: deptSel, cur: e }),
      field(t("f_manager_employee_id"), select("manager_employee_id", [["", "—"], ...emps.items.filter((x) => x.id !== e.id).map((x) => [x.id, `${nm(x)} (${x.emp_no})`])], e.manager_employee_id)),
      // requests go to the department's approver, or straight to top management (the CEO, the Chairman, or either of them)
      field(t("f_reports_to_top"), select("reports_to_top", [["", t("rtt_dept")], ["ceo", t("rtt_ceo")], ["chairman", t("rtt_chairman")], ["both", t("rtt_both")]], e.reports_to_top || ""), { hint: t("rtt_hint") }),
      field(t("f_join_date"), date("join_date")),
      field(t("f_status"), select("status", STATUSES.map((s) => [s, t("st_" + s)]), e.status), { hint: t("st_auto_hint") }),
      field(t("f_last_working_day"), date("last_working_day"), { hint: t("f_last_working_day_hint") }),
      field(t("f_shift"), select("shift", [[5, t("shift_5_full")], [6, t("shift_6_full")], [7, t("shift_7_full")], ...(["hr", "admin"].includes(me.user.role) || e.shift === 8 ? [[8, t("shift_8_full")]] : []), ...([1, 2, 3, 4].includes(e.shift) ? [[e.shift, `${t(`shift_${e.shift}_full`)} — ${t("shift_old")}`]] : []),
        // "Exempt from attendance": the HR Manager and Admin only (the server refuses anyone else)
        ...(["hr", "admin"].includes(me.user.role) || e.shift === 0 ? [[0, t("shift_0_full")]] : [])], isNew ? 5 : e.shift ?? 5,
        !["hr", "admin"].includes(me.user.role) && (e.shift === 0 || e.shift === 8) ? { disabled: true } : {}),
        { hint: isNew ? t("shift_new_hint") : t("shift_change_hint") }),
      // the PRO duty (Public Relations Officer): follows every expiring document — the person keeps their role and department
      field(t("f_pro_duty"), select("pro_duty", [["0", t("no")], ["1", t("pro_duty_yes")]], e.pro_duty ? "1" : "0"), { hint: t("f_pro_duty_hint") }),
      field(t("att_mode"), select("att_mode", [["both", t("att_mode_both")], ["online", t("att_mode_online")], ["machine", t("att_mode_machine")]], e.att_mode || "both")),
      // Labour Law Art. 76: the nursing hour (1 hour a day for the year after maternity leave) — women only
      !isNew && e.gender === "female" ? field(t("f_nursing_when"), select("nursing_when", [["end", t("nursing_end")], ["start", t("nursing_start")]], e.nursing_when || "end"), { hint: t("f_nursing_hint") }) : null,
      !isNew && e.gender === "female" ? field(t("f_nursing_until"), date("nursing_until"), { hint: t("f_nursing_until_hint") }) : null,
      isNew ? field(t("f_opening_days"), h("input", { name: "opening_days", type: "number", min: "0", step: "0.25", inputmode: "decimal" }), { hint: t("f_opening_hint") }) : null)),
    h("section", { class: "card", id: "sec-contract" }, h("h2", null, t("sec_contract")), h("div", { class: "fields" },
      field(t("f_contract_type"), select("contract_type", [["", "—"], ...contractTypes.map((c) => [c, tx(c)])], e.contract_type)),
      field(t("f_contract_end"), date("contract_end")))),
    h("section", { class: "card", id: "sec-qualifications" }, h("h2", null, t("sec_qualifications")), h("div", { class: "fields" },
      h("p", { class: "sub full", style: { margin: 0 } }, t("both_boxes_hint")),
      ["education", "specialization", "experience"].map((k) => both(k)),
      // the languages from a list (saved in both languages by itself)
      h("div", { class: "field full", "data-field": "languages" }, h("label", null, t("f_languages")), langs, h("div", { class: "field-err" })),
      ["certifications", "skills", "main_tasks"].map((k) => both(k, { long: true })))),
    h("div", { class: "form-actions" },
      h("a", { class: "btn", href: isNew ? "#/staff" : `#/staff/${e.id}` }, t("cancel")),
      h("button", { class: "btn primary", type: "submit" }, t("save"))));
  // opened from my own profile: back (and after saving) to "My profile"
  const home = isNew ? "#/staff" : (query && query.get("from") === "me") ? "#/me" : `#/staff/${e.id}`;
  form.dataset.home = home;
  el.append(backLink(home), h("h1", null, isNew ? t("new_employee") : `${t("edit_employee")} · ${nm(e)}`), form);
  // ✏️ on a profile section: start at that section
  // the last working day: only for Resigned / Terminated (and then it must be filled in)
  { const st = form.elements.status, lw = form.elements.last_working_day, box = lw.closest(".field");
    const show = () => { const on = ["resigned", "terminated"].includes(st.value); box.hidden = !on; lw.disabled = !on; lw.required = on; };
    st.addEventListener("change", show); show(); }
  const sec = query && query.get("s");
  if (sec) requestAnimationFrame(() => { const box = el.querySelector(`#sec-${CSS.escape(sec)}`); if (box) { box.scrollIntoView({ block: "start" }); const f = box.querySelector("input,select,textarea"); if (f) f.focus({ preventScroll: true }); } });
}

async function save(ev, form, isNew, e, langs) {
  ev.preventDefault();
  const data = Object.fromEntries(new FormData(form).entries());
  data.languages = langs.read();
  // two-language fields are stored as "English | عربي"
  for (const k of Object.keys(data)) if (k.endsWith("__ar")) { const f = k.slice(0, -4); data[f] = joinLangs(data[k], data[f + "__en"]); delete data[k]; delete data[f + "__en"]; }
  if (!data.name_ar.trim() && !data.name_en.trim()) { showFieldError(form, "name_ar", t("required")); return; }
  if (!isNew) delete data.opening_days;
  else if (data.opening_days === "") delete data.opening_days;
  for (const k of ["department_id", "manager_employee_id"]) data[k] = data[k] ? Number(data[k]) : null;
  // the job from the list; an old free text not yet matched stays as it is until a title is chosen
  if (data.job_id) data.job_id = Number(data.job_id); else if (!e.job_id) delete data.job_id; else data.job_id = null;
  const btn = form.querySelector("button[type=submit]"); btn.disabled = true;
  try {
    const put = (extra) => saveWithExpiryCheck((ok) => (isNew ? api.post("/api/employees", { ...data, confirm_past: ok }) : api.put(`/api/employees/${e.id}`, { ...data, ...extra, confirm_past: ok })));
    let r;
    try { r = await put({}); }
    catch (er) {
      // Labour Law Art. 12: ending the contract of someone protected (maternity, nursing year, sick leave) needs the lawful reason
      if (!er || er.error !== "protected") throw er;
      const why = (er.reasons || []).map((k) => t("prot_" + k)).join("، ");
      const reason = await confirm(`${t("prot_q")} ${why}.`, { input: t("prot_reason"), required: true, danger: true, okText: t("prot_ok") });
      if (!reason) { btn.disabled = false; return; }
      r = await put({ termination_reason: reason });
    }
    toast(t("saved"));
    location.hash = isNew ? `#/staff/${r.employee.id}` : form.dataset.home || `#/staff/${r.employee.id}`;
  } catch (er) {
    btn.disabled = false;
    if (!(er.field && showFieldError(form, er.field, errText(er)))) toast(errText(er), "bad");
    // the staff ID is on another record: a link to open it
    const box = er.holder && form.querySelector('[data-field="emp_no"] .field-err');
    if (box) box.append(" ", h("a", { href: `#/staff/${er.holder.id}`, target: "_blank" }, t("err_emp_no_open")));
  }
}
