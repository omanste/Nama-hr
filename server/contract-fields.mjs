import { ageOn, JUVENILE } from "./law.mjs";
/* The employment contract's fields: what each {{placeholder}} of the approved template holds, in Arabic and English.
 *
 * Three kinds of field:
 *  - bilingual text (BI): typed by HR in one or both languages. A side left empty is translated by the AI (Settings › AI)
 *    and marked "Auto-translated · مترجم آلياً — review" until HR confirms it. A contract can't be sent for signing while any
 *    of them is empty or unconfirmed.
 *  - worked out (both languages at once, nothing to translate): dates, periods, the total in words, the nationality, the
 *    department, the shift's days and hours, the signatories' names.
 *  - plain: the same in both columns (numbers, amounts, IDs, the contract number).
 *
 * The template names a bilingual field either as a pair (`job_title_ar`, `job_title_en`) or bare (`job_title`): a bare
 * one in the Arabic column (the template wraps it in U+2066…U+2069) gets the Arabic, elsewhere the English. */
import { omr, omrInWords, dateBoth, periodBoth, daysBoth } from "./words.mjs";
import { countryName, isOmani } from "../public/js/countries.js";
import { REST_DAYS } from "./shifts.mjs";

/** Bilingual text typed by HR: key → { group, ai (may be sent to the AI), need (when it must be filled) }. */
const kpi = (n) => Object.fromEntries(["name", "target", "source", "review"].map((p) => [`kpi${n}_${p}`, { group: "jd", need: n === 1 ? "always" : "paired" }]));
const COMMISSION = ["commission_period", "commission_type", "commission_scope", "commission_rate", "commission_basis", "commission_trigger", "commission_pay_date",
  "commission_assignment", "commission_sharing", "commission_cancellation", "commission_end_of_service", "commission_data_source", "commission_objection", "commission_example"];
export const BI = {
  qualification: { group: "person" }, profession: { group: "person" }, residence: { group: "person", ai: false }, // an address: personal, never sent to the AI
  job_title: { group: "job" }, work_location: { group: "job" }, work_address: { group: "job", ai: false }, work_mode: { group: "job" },
  supervises: { group: "jd" }, job_purpose: { group: "jd" }, job_duties: { group: "jd" }, decision_authority: { group: "jd" }, financial_limits: { group: "jd" },
  reports_required: { group: "jd" }, field_visits: { group: "jd" }, systems_used: { group: "jd" }, ...kpi(1), ...kpi(2), ...kpi(3),
  induction_owner: { group: "induction" }, induction_topics: { group: "induction" }, induction_procedures: { group: "induction" },
  other_allowance_name: { group: "pay", need: "other_allowance" }, pay_day: { group: "pay" }, benefits: { group: "pay" }, travel_benefits: { group: "pay" },
  ...Object.fromEntries(COMMISSION.map((k) => [k, { group: "commission", need: "commission" }])),
};
for (const v of Object.values(BI)) { v.ai = v.ai !== false; v.need = v.need || "always"; }
/** The job description's fields (the editor under Recruitment › Job descriptions; copied into a contract). */
export const JD_KEYS = Object.keys(BI).filter((k) => BI[k].group === "jd");

/** Defaults a new contract starts with (HR changes them). */
export const BI_DEFAULTS = {
  work_mode: { ar: "حضوري في مقر العمل", en: "On-site at the workplace" },
  pay_day: { ar: "آخر يوم عمل من كل شهر ميلادي", en: "The last working day of each calendar month" },
};

const DASH = { ar: "—", en: "—" };
const side = (v, s) => (v && typeof v === "object" ? v[s] : v);
const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const n3 = (x) => Math.round((Number(x) || 0) * 1000) / 1000;

/** The salary's parts and total (OMR, 3 decimals). */
export function salaryOf(terms = {}) {
  const s = terms.salary || {};
  const parts = { basic: n3(s.basic), housing: n3(s.housing), transport: n3(s.transport), phone: n3(s.phone), other: n3(s.other) };
  return { ...parts, total: n3(Object.values(parts).reduce((a, b) => a + b, 0)) };
}

/** A shift's working days, hours, break and weekly hours, as the contract writes them. */
export function shiftFields(def) {
  const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => !REST_DAYS.includes(d));
  const hm = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + m; };
  const fmt = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const out = { work_days: daysBoth(days), rest_days: daysBoth(REST_DAYS) };
  if (!def) return { ...out, shift_start: "—", shift_end: "—", break: DASH, weekly_hours: "—" };
  const start = def.start ? hm(def.start) : null;
  const end = def.end ? hm(def.end) : start !== null ? start + Math.round((Number(def.work_hours) || 8) * 60) + (Number(def.break_min) || 0) : null;
  out.shift_start = start === null ? "مرن · Flexible" : fmt(start);
  out.shift_end = end === null ? "مرن · Flexible" : fmt(end);
  if (def.kind === "hours_only") { out.shift_start = { ar: `مرن (${def.window_from || "06:00"}–${def.window_to || "22:00"})`, en: `Flexible (${def.window_from || "06:00"}–${def.window_to || "22:00"})` }; out.shift_end = { ar: `بعد ${def.work_hours} ساعات عمل`, en: `after ${def.work_hours} working hours` }; }
  out.break = Number(def.break_min) ? periodBoth(Number(def.break_min), "minute") : { ar: "لا توجد", en: "None" };
  out.weekly_hours = String((Number(def.work_hours) || 8) * days.length);
  return out;
}

/**
 * Every value the template can ask for: key → text, or { ar, en }.
 * @param {object} c the contract row with `fields` parsed ({ text, person, terms, extra })
 * @param {object} x what comes from elsewhere: { number, department, reportsTo, shift, company, ceo, chairman, signatures, mol, draft }
 */
export function contractValues(c, x = {}) {
  const f = c.fields || {}, p = f.person || {}, t = f.terms || {}, text = f.text || {};
  const v = {};
  for (const k of Object.keys(BI)) v[k] = text[k] && (text[k].ar || text[k].en) ? { ar: text[k].ar || "", en: text[k].en || "" } : null;
  const omani = isOmani(p.nationality);
  // the people and the company
  v.employee_name = { ar: p.name_ar || "", en: p.name_en || "" };
  v.nationality = p.nationality ? { ar: countryName(p.nationality, "ar"), en: countryName(p.nationality, "en") } : null;
  v.birth_date = dateBoth(p.dob);
  v.civil_id = p.civil_id || "—";
  v.passport_no = p.passport_no || "—";
  v.phone = p.mobile || "";
  v.email = p.email || "—";
  v.department = x.department ? { ar: x.department.name_ar || x.department.name_en, en: x.department.name_en || x.department.name_ar } : null;
  v.reports_to = x.reportsTo ? { ar: x.reportsTo.name_ar || x.reportsTo.name_en, en: x.reportsTo.name_en || x.reportsTo.name_ar } : null;
  // the company (Settings › Companies, or the values the contract was sent with): name, C.R., addresses, letterhead, signatories
  Object.assign(v, x.companyValues || {});
  v.company_email = v.company_email || "—";
  if (!v.company_rep || !(v.company_rep.ar || v.company_rep.en)) v.company_rep = x.ceo ? { ar: x.ceo.name_ar || x.ceo.name_en, en: x.ceo.name_en || x.ceo.name_ar } : null;
  for (const k of ["company_name", "company_legal_name", "company_registered_address", "ceo_name", "chairman_name"]) if (v[k] && !(v[k].ar || v[k].en)) v[k] = null;
  // the numbers: the draft's reference until the last signature, then <staff no>-C<n>
  v.contract_no = x.number || c.number || c.draft_ref;
  const mol = x.mol || {};
  v.mol_contract_no = mol.contract_no || { ar: "عقد الوزارة معلّق", en: "MoL contract pending" };
  v.work_permit_no = omani ? "" : mol.work_permit_no || p.work_permit_no || { ar: "معلّق", en: "Pending" };
  v.work_licence_no = omani ? "" : mol.work_licence_no || p.work_licence_no || { ar: "معلّق", en: "Pending" };
  // dates and periods
  v.contract_date = dateBoth(t.contract_date || x.today);
  v.start_date = dateBoth(c.start_date);
  v.join_date = dateBoth(c.start_date);
  v.service_from = dateBoth(t.service_from || c.start_date);
  v.end_date = c.contract_type === "fixed" ? dateBoth(c.end_date) : { ar: "غير محدد المدة", en: "Unlimited (no end date)" };
  v.salary_effective_date = dateBoth(t.salary_effective_date || c.start_date);
  v.probation = Number(t.probation_months) ? periodBoth(Number(t.probation_months), "month") : { ar: "بدون فترة تجربة", en: "No probation" };
  v.nonrenewal_notice = c.contract_type === "fixed" ? periodBoth(Number(t.nonrenewal_notice_days) || 30, "day") : { ar: "لا ينطبق (عقد غير محدد المدة)", en: "Not applicable (unlimited contract)" };
  v.notice_days = String(Number(t.notice_days) || 30);
  v.annual_leave_days = String(Number(t.annual_leave_days) || 30);
  v.induction_duration = periodBoth(Number(t.induction_days) || 5, "day");
  Object.assign(v, shiftFields(x.shift));
  // the salary
  const s = salaryOf(t);
  v.basic_salary = omr(s.basic); v.housing_allowance = omr(s.housing); v.transport_allowance = omr(s.transport);
  v.phone_allowance = omr(s.phone); v.other_allowance = omr(s.other); v.total_fixed_salary = omr(s.total);
  v.total_in_words = omrInWords(s.total);
  if (!s.other && !v.other_allowance_name) v.other_allowance_name = DASH;
  // the commission annex: "not applicable" when the contract has no commission (and the template doesn't mark the annex to cut)
  if (!t.commission) for (const k of COMMISSION) v[k] = { ar: "لا ينطبق", en: "Not applicable" };
  for (const n of [2, 3]) if (["name", "target", "source", "review"].every((q) => !v[`kpi${n}_${q}`])) for (const q of ["name", "target", "source", "review"]) v[`kpi${n}_${q}`] = DASH;
  // the policies of the policies annex: the version (Settings › Recruitment) and the day the employee signed for them
  const sig = x.signatures || {};
  (x.policies || []).forEach((ver, i) => { v[`policy${i + 1}_version`] = ver || "—"; v[`policy${i + 1}_received`] = sig.candidate ? dateBoth(sig.candidate.at.slice(0, 10)) : DASH; });
  for (let i = 1; i <= 8; i++) { v[`policy${i}_version`] ??= "—"; v[`policy${i}_received`] ??= DASH; }
  // the signature dates
  for (const [key, role] of [["sig_employee_date", "candidate"], ["sig_ceo_date", "ceo"], ["sig_chairman_date", "chairman"], ["sig_company_date", "ceo"]]) v[key] = sig[role] ? dateBoth(sig[role].at.slice(0, 10)) : DASH;
  // fields the approved template adds that this list doesn't know (HR fills them on the contract form)
  for (const [k, val] of Object.entries(f.extra || {})) if (!(k in v)) v[k] = val;
  return v;
}

/** The template's key → the value from contractValues (a pair key `x_ar` / `x_en` takes one side of `x`). */
export function valueFor(values, key) {
  if (key in values) return values[key];
  const m = /^(.+)_(ar|en)$/.exec(key);
  if (m && m[1] in values) { const val = values[m[1]]; return val && typeof val === "object" ? val[m[2]] : val; }
  return undefined;
}

/** The base name of a template key (`job_title_ar` → `job_title`). */
const PAIRED = ["employee_name", "nationality", "department", "reports_to", "company_rep", "company_name", "company_legal_name", "company_registered_address", "ceo_name", "chairman_name"];
/** A bilingual field written bare and only once in the template sits in a shared column (Annex 1's "Details · التفاصيل",
 * the commission annex's "Agreement · الاتفاق"): it shows both languages, the Arabic line first (once when both are the same). */
export function bothSides(key, v, count) {
  if (count !== 1 || !v || typeof v !== "object" || !(key in BI || PAIRED.includes(key))) return v;
  const ar = String(v.ar ?? "").trim(), en = String(v.en ?? "").trim();
  return ar && en && ar !== en ? `${ar}\n${en}` : ar || en;
}
export const baseKey = (key) => { const m = /^(.+)_(ar|en)$/.exec(key); return m && (m[1] in BI || PAIRED.includes(m[1])) ? m[1] : key; };

/** Is this bilingual field needed for this contract? */
export function needed(key, terms = {}) {
  const need = BI[key].need;
  if (need === "commission") return !!terms.commission;
  if (need === "other_allowance") return Number((terms.salary || {}).other) > 0;
  return true;
}

/**
 * What stops the contract being sent: bilingual fields the template uses that are empty on a side, or auto-translated and
 * not yet confirmed by HR; and other fields the template needs that are empty.
 * @returns {{ missing: string[], unconfirmed: string[], ok: boolean }}
 */
export function contractChecks(c, values, templateKeys, translated = {}) {
  const used = new Set([...templateKeys].map(baseKey));
  const t = (c.fields || {}).terms || {};
  const missing = [], unconfirmed = [];
  for (const k of Object.keys(BI)) {
    if (!used.has(k)) continue;
    const val = values[k], text = ((c.fields || {}).text || {})[k] || {};
    const paired = BI[k].need === "paired" && blank(text.ar) && blank(text.en);
    if (!needed(k, t) || paired) continue;
    if (!val || blank(side(val, "ar")) || blank(side(val, "en"))) { missing.push(k); continue; }
    const tr = translated[k];
    if (tr && !tr.ok) unconfirmed.push(k);
  }
  const people = { employee_name: ["ar", "en"] };
  for (const [k, sides] of Object.entries(people)) if (used.has(k) && sides.some((s) => blank(side(values[k], s)))) missing.push(k);
  for (const k of ["nationality", "department", "reports_to", "company_rep", "company_name", "company_legal_name", "company_registered_address", "ceo_name", "chairman_name"]) if (used.has(k) && !values[k]) missing.push(k);
  if (used.has("company_cr") && !values.company_cr) missing.push("company_cr");
  if (used.has("phone") && blank(values.phone)) missing.push("phone");
  if (used.has("start_date") && !c.start_date) missing.push("start_date");
  if (c.contract_type === "fixed" && !c.end_date) missing.push("end_date");
  if (!(salaryOf(t).basic > 0)) missing.push("basic_salary");
  for (const k of Object.keys((c.fields || {}).extra || {})) { const v = c.fields.extra[k]; if (blank(side(v, "ar")) && blank(side(v, "en"))) missing.push(k); }
  const { law, warnings } = lawChecks(c);
  return { missing: [...new Set(missing)], unconfirmed, law, warnings, ok: !missing.length && !unconfirmed.length && !law.length };
}

/** Oman Labour Law (RD 53/2023) on the contract's terms. `law`: terms against the law — they stop the contract being sent;
 * `warnings`: for HR to look at. Each: { key (the field), art, code }. A notice / leave of 0 is the default 30 days. */
export const LAW_LIMITS = { probation_max: 3, notice_min: 30, annual_min: 30, nonrenewal_min: 30, fixed_max_years: 5 };
export function lawChecks(c) {
  const t = (c.fields || {}).terms || {}, law = [], warnings = [];
  const n = (k) => Number(t[k]) || 0;
  if (n("probation_months") > LAW_LIMITS.probation_max) law.push({ key: "probation_months", art: 37, code: "probation_max" });
  // probation once with the same employer: none on the next contract (a renewal or a change of type); another company is a new employer
  const reason = c.changes && !Array.isArray(c.changes) ? c.changes.reason : null;
  if (c.kind === "contract" && c.parent_id && reason !== "company_change" && n("probation_months") > 0) law.push({ key: "probation_months", art: 37, code: "probation_again" });
  if (n("notice_days") && n("notice_days") < LAW_LIMITS.notice_min) law.push({ key: "notice_days", art: 38, code: "notice_min" });
  if (n("annual_leave_days") && n("annual_leave_days") < LAW_LIMITS.annual_min) law.push({ key: "annual_leave_days", art: 78, code: "annual_min" });
  if (c.contract_type === "fixed" && n("nonrenewal_notice_days") && n("nonrenewal_notice_days") < LAW_LIMITS.nonrenewal_min) law.push({ key: "nonrenewal_notice_days", art: 36, code: "nonrenewal_min" });
  // Art. 98–100: no work under 15; under 18 a juvenile — at most 6 hours, no night, no extra time
  const age = ageOn(((c.fields || {}).person || {}).dob, c.start_date || new Date().toISOString().slice(0, 10));
  if (age !== null && age < JUVENILE.min_age) law.push({ key: "dob", art: 98, code: "under_15" });
  else if (age !== null && age < JUVENILE.adult) warnings.push({ key: "dob", art: 99, code: "juvenile" });
  // a fixed-term contract: at most 5 years, renewals included (from the first contract); longer, it counts as unlimited
  const from = t.service_from || c.start_date;
  if (c.contract_type === "fixed" && from && c.end_date) {
    const [y, m, d] = from.split("-").map(Number), cap = new Date(Date.UTC(y + LAW_LIMITS.fixed_max_years, m - 1, d)).toISOString().slice(0, 10);
    if (c.end_date >= cap) warnings.push({ key: "end_date", art: 35, code: "fixed_over_5y" });
  }
  return { law, warnings };
}

/** Placeholders the template uses that this portal doesn't fill (HR types them on the contract form). */
const KNOWN_EXTRA = /^(sig_(employee|company|ceo|chairman)(_date)?|qr_(nama|mol)|company_(stamp|logo)|commission_annex_(start|end)|only_(fixed|unlimited|non_omani)|template_note|policy[1-8]_(version|received)|parent_no|effective_date(_ar|_en)?)$/;
export function unknownKeys(keys, sample) {
  return [...keys].filter((k) => !KNOWN_EXTRA.test(k) && valueFor(sample, k) === undefined);
}
