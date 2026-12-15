/* Recruitment (التوظيف): candidates, interviews with blind assessments, the hiring decision, job descriptions, the
 * translation memory and the Recruitment settings. Contracts are in contracts.mjs.
 *
 *  - A candidate is not an employee and has no login. Status: new → interviewing → shortlisted → offer → signed → hired,
 *    or rejected / withdrawn (with a reason).
 *  - Interviews have one or more interviewers (notified). Each fills an assessment (1–5 per criterion with a comment, an
 *    overall note, a recommendation). Blind: nobody on the panel sees another's form until they submit their own; who
 *    sees the results after that is set in Settings › Recruitment. A submitted form is locked; HR may correct it with a
 *    reason (logged).
 *  - "Propose to hire" → the CEO approves or returns it (when the setting is on).
 *  - Retention: a rejected or withdrawn candidate's files and personal details are deleted after the set months (a stub
 *    stays for the counts). Hired candidates are never touched. */
import { syncJobText, normTitle } from "./jobtitles.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { tx, nowIso, getSetting, setSetting } from "./db.mjs";
import { send, sendRaw, readJson, readBody, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { notify, hrTeam } from "./notify.mjs";
import { deliver, emailState } from "./messages.mjs";
import { waSendPurpose } from "./whatsapp.mjs";
import { whenText } from "./when-text.mjs";
import { addDays } from "./leave.mjs";
import { cleanPhone } from "./phone.mjs";
import { cleanEmail, EMAIL_RE, getEmployee } from "./employees.mjs";
import { aiActive, aiTranslate, AiError, seal } from "./ai.mjs";
import { BI, JD_KEYS } from "./contract-fields.mjs";
import { companies, companyOf } from "./companies.mjs";

export const STATUSES = ["new", "interviewing", "shortlisted", "offer", "signed", "hired", "rejected", "withdrawn"];
export const CLOSED = ["rejected", "withdrawn"];
export const SOURCES = ["ad", "referral", "walk_in", "other", "public_link"]; // public_link: the applicant applied by the vacancy's link
const OPEN_MOVES = ["new", "interviewing", "shortlisted"]; // HR moves a candidate between these by hand

/** Settings › Recruitment, with the defaults (everything ON). */
export const REC_DEFAULTS = {
  steps: { interviews: true, ceo_approval: true, ceo_sign: true, chairman_sign: true },
  viewers: ["hr", "admin", "ceo", "chairman", "interviewers"], // who sees the assessments (the interviewers: after submitting their own)
  retention_months: 6,
  criteria: [
    { key: "technical", ar: "المهارات الفنية", en: "Technical skills" },
    { key: "experience", ar: "الخبرة ذات الصلة", en: "Relevant experience" },
    { key: "communication", ar: "مهارات التواصل", en: "Communication" },
    { key: "languages", ar: "اللغة العربية والإنجليزية", en: "Arabic / English" },
    { key: "attitude", ar: "السلوك والملاءمة مع ثقافة الشركة", en: "Attitude and culture fit" },
    { key: "readiness", ar: "الجاهزية للبدء", en: "Readiness to start" },
  ],
  stamp_annexes: 0, // annexes stamped beside the company signature; 0 = the stamp appears once, on the management signature page
  policies: ["", "", "", "", "", "", "", ""], // the version of each policy in the policies annex
  messages: {
    invite_ar: "عزيزي/عزيزتي {name}،\nندعوك لمقابلة لوظيفة {position}.\nالموعد: {when}\nالمكان: {place}\nمع التحية، الموارد البشرية",
    invite_en: "Dear {name},\nYou are invited to an interview for the {position} position.\nWhen: {when}\nWhere: {place}\nRegards, HR",
    reminder_ar: "عزيزي/عزيزتي {name}،\nتذكير بمقابلتك لوظيفة {position} غداً.\nالموعد: {when}\nالمكان: {place}\nمع التحية، الموارد البشرية",
    reminder_en: "Dear {name},\nA reminder of your interview for the {position} position tomorrow.\nWhen: {when}\nWhere: {place}\nRegards, HR",
    cancel_ar: "عزيزي/عزيزتي {name}،\nنعتذر عن إلغاء مقابلتك لوظيفة {position} التي كانت في {when}. سنتواصل معك إن حُدّد موعد جديد.\nمع التحية، الموارد البشرية",
    cancel_en: "Dear {name},\nWe are sorry to cancel your interview for the {position} position on {when}. We will contact you if a new time is set.\nRegards, HR",
    reject_ar: "عزيزي/عزيزتي {name}،\nنشكرك على اهتمامك بوظيفة {position} ووقتك معنا. نأسف لإبلاغك بأنه لن يتم المضي في طلبك حالياً، ونتمنى لك التوفيق.",
    reject_en: "Dear {name},\nThank you for your interest in the {position} position and for your time. We regret that we will not be taking your application further at this time, and we wish you every success.",
    sign_ar: "عزيزي/عزيزتي {name}،\nعقد العمل الخاص بك جاهز للتوقيع. افتح الرابط وأدخل الرمز الذي يصلك على هاتفك:\n{link}\nالرابط صالح لمدة 7 أيام.",
    sign_en: "Dear {name},\nYour employment contract is ready to sign. Open the link and enter the code sent to your phone:\n{link}\nThe link is valid for 7 days.",
    otp_ar: "رمز توقيع العقد: {code} (صالح 10 دقائق). لا تشاركه مع أحد.",
    otp_en: "Your contract signing code: {code} (valid 10 minutes). Do not share it.",
  },
  translate: { auto: true },
  glossary: [{ ar: "صاحب العمل", en: "the Employer" }, { ar: "العامل", en: "the Employee" }, { ar: "فترة التجربة", en: "probation period" }, { ar: "الأجر الأساسي", en: "basic salary" }],
  template_file_id: null, // the approved version in use
  template_versions: [], // [{ file_id, version, sha256, uploaded_by, uploaded_at, approved_by, approved_at, status: pending|approved|retired }]
  places: [], // the interview places: [{ id, ar, en, maps, active, default }] (one default; maps: its Google Maps link)
  recaptcha: { site_key: "", secret: null }, // the public application form's reCAPTCHA (v2): the secret sealed, never in the repository
  careers: { on: true }, // the public careers page (#/careers): every open vacancy, no sign-in
};
/** An interview place's text: «نماء HQ - المكتب الرئيسي · Nama HQ - Head office». */
export const placeText = (p) => [p.ar, p.en].filter(Boolean).join(" · ");
export function recSettings(db) {
  const s = getSetting(db, "recruitment", {}) || {};
  return { ...REC_DEFAULTS, ...s, steps: { ...REC_DEFAULTS.steps, ...(s.steps || {}) },
    messages: { ...REC_DEFAULTS.messages, ...(s.messages || {}) }, translate: { ...REC_DEFAULTS.translate, ...(s.translate || {}) }, translate_contracts_confirm: true,
    places: Array.isArray(s.places) ? s.places : [], recaptcha: { ...REC_DEFAULTS.recaptcha, ...(s.recaptcha || {}) }, careers: { ...REC_DEFAULTS.careers, ...(s.careers || {}) } };
}
/** The CEO and the Chairman who sign for a company (Settings › Companies; empty → those of Settings › Organisation). */
export function signatories(db, key = null) {
  const co = companyOf(db, key);
  return { ceo: Number(co.ceo_employee_id) || Number(getSetting(db, "managers_approver_employee_id", null)) || null,
    chairman: Number(co.chairman_employee_id) || Number(getSetting(db, "chairman_employee_id", null)) || null };
}
/** Everyone who signs for any company as CEO / Chairman (for the menu and the hiring decision). */
export const allSigners = (db) => { const out = { ceo: new Set(), chairman: new Set() }; for (const c of companies(db)) { const s = signatories(db, c.key); if (s.ceo) out.ceo.add(s.ceo); if (s.chairman) out.chairman.add(s.chairman); } return out; };
/** Who signs this contract: the signatories it was sent with (kept), or the company's current ones for a draft. */
export function contractSigners(db, c) {
  const f = typeof c.fields === "string" ? parse(c.fields, {}) : c.fields || {};
  return f.company && f.company.key ? { ceo: f.company.ceo, chairman: f.company.chairman } : signatories(db, c.company);
}
/** Contracts waiting for this employee's signature (as CEO or Chairman). */
export function waitingFor(db, empId) {
  if (!empId) return [];
  return db.prepare("SELECT * FROM contracts WHERE status='signing' AND step IN ('ceo','chairman') ORDER BY updated_at").all().filter((c) => contractSigners(db, c)[c.step] === empId);
}
export const isCeo = (db, sess) => !!sess.employee && allSigners(db).ceo.has(sess.employee.id);

// ---------- private files (CVs, signatures, stamps, the template, the contracts' PDFs) ----------
const recDir = (ctx) => { const d = path.join(ctx.dataDir, "rec-files"); fs.mkdirSync(d, { recursive: true }); return d; };
export const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
export function storeRecFile(ctx, { buf, mime, name, kind, candidateId = null, contractId = null, by = null }) {
  const r = ctx.db.prepare("INSERT INTO rec_files(candidate_id,contract_id,kind,name,mime,size,sha256,uploaded_by,uploaded_at) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(candidateId, contractId, kind, String(name || kind).replace(/[\\/\r\n"]/g, "_").slice(0, 120), mime, buf.length, sha256(buf), by, nowIso());
  const id = Number(r.lastInsertRowid);
  fs.writeFileSync(path.join(recDir(ctx), String(id)), buf);
  return ctx.db.prepare("SELECT * FROM rec_files WHERE id=?").get(id);
}
export const readRecFile = (ctx, id) => { try { return fs.readFileSync(path.join(recDir(ctx), String(Number(id)))); } catch { return null; } };
export const removeRecFile = (ctx, id) => { fs.rmSync(path.join(recDir(ctx), String(Number(id))), { force: true }); ctx.db.prepare("DELETE FROM rec_files WHERE id=?").run(id); };

// ---------- translation: the memory of HR-confirmed translations first, then the AI ----------
/** Numbers, e-mails and phone numbers never leave the server: they become ⟦1⟧, ⟦2⟧… and are put back after. */
export function maskText(text) {
  const kept = [];
  const masked = String(text).replace(/[\w.+-]+@[\w-]+\.[\w.]+|\+?\d(?:[\d,./:\- ]*\d)?/g, (m) => { kept.push(m); return `⟦${kept.length}⟧`; });
  return { masked, unmask: (s) => { const out = String(s).replace(/⟦(\d+)⟧/g, (m, n) => kept[Number(n) - 1] ?? m); return kept.every((k) => out.includes(k)) ? out : null; } };
}
const normSrc = (s) => String(s || "").trim().replace(/\r\n/g, "\n");
export function memoryLookup(db, from, text) {
  const r = db.prepare("SELECT dst FROM tr_memory WHERE src_lang=? AND src=?").get(from, normSrc(text));
  return r ? r.dst : null;
}
export function rememberTranslation(db, from, src, dst, by) {
  src = normSrc(src); dst = normSrc(dst);
  if (!src || !dst || src.length > 6000) return;
  db.prepare(`INSERT INTO tr_memory(src_lang,src,dst,term,confirmed_by,updated_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(src_lang,src) DO UPDATE SET dst=excluded.dst, confirmed_by=excluded.confirmed_by, updated_at=excluded.updated_at`).run(from, src, dst, src.length <= 40 ? 1 : 0, by, nowIso());
  // the other direction too: the confirmed pair works both ways
  db.prepare(`INSERT INTO tr_memory(src_lang,src,dst,term,confirmed_by,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(src_lang,src) DO NOTHING`).run(from === "ar" ? "en" : "ar", dst, src, dst.length <= 40 ? 1 : 0, by, nowIso());
}
/** Translate one text: { text, source: "memory" | "ai" }. Throws HttpError (409 ai_off when AI is off or not set up). */
export async function translateText(ctx, text, from, to) {
  if (!["ar", "en"].includes(from) || !["ar", "en"].includes(to) || from === to) throw new HttpError(400, "invalid", "Choose Arabic → English or English → Arabic");
  const src = normSrc(text);
  if (!src) return { text: "", source: "none" };
  const mem = memoryLookup(ctx.db, from, src);
  if (mem) return { text: mem, source: "memory" };
  const s = recSettings(ctx.db), active = aiActive(ctx);
  if (!s.translate.auto || !active) throw new HttpError(409, "ai_off", "Auto-translation is off or AI is not set up — type the translation");
  const glossary = [...(s.glossary || []), ...ctx.db.prepare("SELECT src_lang, src, dst FROM tr_memory WHERE term=1 ORDER BY updated_at DESC LIMIT 150").all()
    .map((r) => (r.src_lang === "ar" ? { ar: r.src, en: r.dst } : { ar: r.dst, en: r.src }))];
  const { masked, unmask } = maskText(src);
  let out;
  try { out = await aiTranslate(ctx, masked, from, to, glossary, active); }
  catch (e) { if (e instanceof AiError) throw new HttpError(502, "ai_failed", `The AI could not translate: ${e.message}`); throw e; }
  const back = unmask(out);
  if (back === null) throw new HttpError(502, "ai_failed", "The AI changed the numbers in the text — type the translation");
  return { text: back, source: "ai" };
}

// ---------- messages to candidates (Settings › Recruitment): the WhatsApp API when set up, else e-mail; HR can always use wa.me ----------
// (the contract link and the signing code are sent from contracts.mjs)
export const fillMsg = (tpl, vars) => String(tpl || "").replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] ?? "" : m));

/** The candidate's message language: as set on the candidate (the public form sets the page's language), else Arabic
 * when there is an Arabic name. */
export const candLang = (c) => (c.lang === "en" || c.lang === "ar" ? c.lang : c.name_ar ? "ar" : "en");
/** {{4}} of the interview templates, in one language: a set place → its name and Google Maps link; online → the meeting
 * link; other place → the typed name and its Maps link. Older interviews without a type: the place or the link. */
export function interviewWhere(db, iv, lang) {
  const join = (name, url) => [name, url].filter(Boolean).join(" — ");
  if (iv.kind === "online") return iv.online_link || "";
  if (iv.kind === "place") {
    const p = recSettings(db).places.find((x) => String(x.id) === String(iv.place_id));
    return p ? join(lang === "en" ? p.en || p.ar : p.ar || p.en, p.maps) : iv.place || "";
  }
  if (iv.kind === "other") return join(iv.place, iv.maps_url);
  return iv.place || iv.online_link || "";
}
/** A message to the candidate, in their language only — the interview invitation, reminder or cancellation, or the
 * polite rejection: WhatsApp with its own template (never the general one, never a portal link), else e-mail with the
 * same content; HR can always use wa.me. `iv` is the interview (none for the rejection). */
const PURPOSE_OF = { invite: "interview_invite", reminder: "interview_reminder", cancel: "interview_cancelled", reject: "application_update" };
const TITLES = { invite: { ar: "دعوة لمقابلة", en: "Interview invitation" }, reminder: { ar: "تذكير بالمقابلة", en: "Interview reminder" },
  cancel: { ar: "إلغاء المقابلة", en: "Interview cancelled" }, reject: { ar: "طلب التوظيف", en: "Your application" } };
export async function messageInterview(ctx, cand, iv, kind = "invite", { force = null, by = null } = {}) {
  const L = candLang(cand), m = recSettings(ctx.db).messages;
  const name = L === "en" ? cand.name_en || cand.name_ar || "" : cand.name_ar || cand.name_en || "";
  const job = L === "en" ? cand.position_en || cand.position_ar || "" : cand.position_ar || cand.position_en || "";
  const when = iv ? whenText(iv.at, L) : "", place = iv ? interviewWhere(ctx.db, iv, L) : "";
  const text = fillMsg(m[`${kind}_${L}`], { name, position: job, when, place });
  const title = TITLES[kind][L];
  // WhatsApp and/or e-mail as chosen for this message (Settings › WhatsApp & E-mail); force "email" for "Send by e-mail"
  const out = await deliver(ctx, { type: PURPOSE_OF[kind], lang: L, name, phone: cand.mobile, email: cand.email, ref: `candidate:${cand.id}`, by, force,
    wa: () => waSendPurpose(ctx, PURPOSE_OF[kind], { to: cand.mobile, lang: L, values: { name, job, when, place } }), mail: { title, text } });
  const d = String(cand.mobile || "").replace(/\D/g, "");
  return { via: out.via, kind, candidate_id: cand.id, interview_id: iv ? iv.id : null, text, lang: L, wa_url: d.length >= 8 ? `https://wa.me/${d}?text=${encodeURIComponent(text)}` : null,
    ...emailState(ctx, cand.email), whatsapp_error: out.whatsapp && !out.whatsapp.ok ? out.whatsapp.error : null, email_error: out.email && !out.email.ok ? out.email.error : null };
}
/** One day before: the reminder to the candidate (when they were invited) and to the interviewers. Not for a cancelled
 * or done interview, nor a closed candidate; a moved interview is reminded for its new day. Once per interview. */
export async function runInterviewReminders(ctx, today) {
  const { db } = ctx, tomorrow = addDays(today, 1);
  const rows = db.prepare(`SELECT i.* FROM rec_interviews i JOIN rec_candidates c ON c.id=i.candidate_id WHERE i.status='scheduled' AND i.reminded_at IS NULL
    AND substr(i.at,1,10)=? AND c.purged_at IS NULL AND c.status NOT IN ('rejected','withdrawn','signed','hired')`).all(tomorrow);
  let n = 0;
  for (const iv of rows) {
    db.prepare("UPDATE rec_interviews SET reminded_at=? WHERE id=?").run(nowIso(), iv.id);
    const c = db.prepare("SELECT * FROM rec_candidates WHERE id=?").get(iv.candidate_id);
    const panel = db.prepare("SELECT p.employee_id FROM rec_panel p WHERE p.interview_id=? AND NOT EXISTS(SELECT 1 FROM rec_assessments a WHERE a.interview_id=p.interview_id AND a.employee_id=p.employee_id AND a.submitted_at IS NOT NULL)").all(iv.id).map((r) => userOfEmp(db, r.employee_id));
    const pl = (L) => interviewWhere(db, iv, L);
    notify(ctx, panel, { title_ar: "تذكير: مقابلة توظيف غداً", title_en: "Reminder: job interview tomorrow", action: true,
      body_ar: `${c.name_ar || c.name_en || ""} · ${c.position_ar || c.position_en || ""} · ${whenText(iv.at, "ar")}${pl("ar") ? ` · ${pl("ar")}` : ""}`,
      body_en: `${c.name_en || c.name_ar || ""} · ${c.position_en || c.position_ar || ""} · ${whenText(iv.at, "en")}${pl("en") ? ` · ${pl("en")}` : ""}`, link: `#/assessment/${iv.id}` });
    if (iv.invited_at) { try { await messageInterview(ctx, c, iv, "reminder"); } catch (e) { console.error(`interview reminder: ${e.message}`); } }
    n++;
  }
  return n;
}
const escHtml = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------- helpers ----------
const isUrl = (v) => /^https?:\/\/[^\s]+\.[^\s]+$/i.test(String(v || ""));
const bad = (field, message, code = "invalid") => Object.assign(new HttpError(400, code, message), { field });
const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
export const isHr = (sess) => ["hr", "admin"].includes(sess.user.role);
export const needHr = (sess) => { if (!isHr(sess)) throw forbidden(); };
const str = (v, max = 200) => { const s = String(v ?? "").trim(); return s ? s.slice(0, max) : null; };
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const userOfEmp = (db, empId) => (empId ? (db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(empId) || {}).id : null);
const nameOf = (db, empId) => { const e = empId ? db.prepare("SELECT id, emp_no, name_ar, name_en FROM employees WHERE id=?").get(empId) : null; return e || null; };

export function getCandidate(db, id) {
  const c = db.prepare("SELECT * FROM rec_candidates WHERE id=?").get(Number(id));
  if (!c) throw new HttpError(404, "not_found", "Candidate not found");
  return c;
}
const CAND_TEXT = { name_ar: 120, name_en: 120, position_ar: 120, position_en: 120, source_note: 200, notes: 2000, nationality: 40, civil_id: 20, passport_no: 20 };
function cleanCandidate(db, b, cur = null) {
  const out = {};
  for (const [k, max] of Object.entries(CAND_TEXT)) if (k in b) out[k] = str(b[k], max);
  if ("mobile" in b) { const p = cleanPhone(b.mobile); if (p.error) throw bad("mobile", p.error); out.mobile = p.value; }
  if ("email" in b) { const e = cleanEmail(b.email); if (e && !EMAIL_RE.test(e)) throw bad("email", "Check the e-mail address"); out.email = e || null; }
  if ("source" in b) { if (!SOURCES.includes(b.source)) throw bad("source", "Choose where the candidate came from"); out.source = b.source; }
  if ("department_id" in b) {
    out.department_id = b.department_id ? Number(b.department_id) : null;
    if (out.department_id && !db.prepare("SELECT 1 FROM departments WHERE id=?").get(out.department_id)) throw bad("department_id", "Unknown department");
  }
  if ("job_id" in b) out.job_id = b.job_id ? Number(b.job_id) : null;
  if ("vacancy_id" in b) {
    out.vacancy_id = b.vacancy_id ? Number(b.vacancy_id) : null;
    if (out.vacancy_id && out.vacancy_id !== (cur && cur.vacancy_id)) {
      const v = db.prepare("SELECT * FROM rec_vacancies WHERE id=?").get(out.vacancy_id);
      if (!v) throw bad("vacancy_id", "Unknown vacancy");
      if (v.status !== "open") throw bad("vacancy_id", "Choose an open vacancy", "vacancy_closed");
      // the vacancy gives the position and the department when they are empty
      const m0 = { ...(cur || {}), ...out };
      if (!m0.position_ar && !m0.position_en) { out.position_ar = v.title_ar; out.position_en = v.title_en; }
      if (!m0.department_id && v.department_id) out.department_id = v.department_id;
      if (!m0.job_id && v.job_id) out.job_id = v.job_id;
    }
  }
  if ("dob" in b) { if (b.dob && !/^\d{4}-\d{2}-\d{2}$/.test(b.dob)) throw bad("dob", "Check the date of birth"); out.dob = b.dob || null; }
  if ("gender" in b) out.gender = ["male", "female"].includes(b.gender) ? b.gender : null;
  if ("lang" in b) out.lang = ["ar", "en"].includes(b.lang) ? b.lang : null;
  const m = { ...(cur || {}), ...out };
  if (!m.name_ar && !m.name_en) throw bad("name_ar", "Enter the name in Arabic or English", "required");
  if (!m.mobile) throw bad("mobile", "Enter the mobile number", "required");
  if (!m.position_ar && !m.position_en) throw bad("position_ar", "Enter the position or choose the vacancy", "required");
  return out;
}

/** Who may see the assessments of this candidate's interviews (as a whole: averages and the forms side by side). */
function seesResults(db, sess, candId) {
  const v = recSettings(db).viewers, role = sess.user.role;
  if (role === "hr" || role === "admin") return true;
  if (v.includes(role)) return true;
  if (v.includes("hiring_manager") && sess.employee) {
    const c = db.prepare("SELECT department_id FROM rec_candidates WHERE id=?").get(candId);
    const d = c && c.department_id ? db.prepare("SELECT approver_employee_id, head_employee_id FROM departments WHERE id=?").get(c.department_id) : null;
    if (d && [d.approver_employee_id, d.head_employee_id].includes(sess.employee.id)) return true;
  }
  if (v.includes("interviewers") && sess.employee) {
    // an interviewer: once they submitted their own form for this candidate
    return !!db.prepare(`SELECT 1 FROM rec_assessments a JOIN rec_interviews i ON i.id=a.interview_id WHERE i.candidate_id=? AND a.employee_id=? AND a.submitted_at IS NOT NULL`).get(candId, sess.employee.id);
  }
  return false;
}
const onPanel = (db, sess, interviewId) => !!(sess.employee && db.prepare("SELECT 1 FROM rec_panel WHERE interview_id=? AND employee_id=?").get(interviewId, sess.employee.id));
const onAnyPanel = (db, sess, candId) => !!(sess.employee && db.prepare("SELECT 1 FROM rec_panel p JOIN rec_interviews i ON i.id=p.interview_id WHERE i.candidate_id=? AND p.employee_id=?").get(candId, sess.employee.id));

/** Averages per criterion and overall, with each submitted form. */
export function results(db, candId) {
  const crit = recSettings(db).criteria;
  const forms = db.prepare(`SELECT a.*, i.at interview_at, e.name_ar, e.name_en FROM rec_assessments a JOIN rec_interviews i ON i.id=a.interview_id
    JOIN employees e ON e.id=a.employee_id WHERE i.candidate_id=? AND a.submitted_at IS NOT NULL ORDER BY i.at, a.id`).all(candId).map((a) => ({ ...a, scores: parse(a.scores, {}) }));
  const avg = {};
  for (const c of crit) {
    const xs = forms.map((f) => Number((f.scores[c.key] || {}).score)).filter((n) => n >= 1 && n <= 5);
    avg[c.key] = xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null;
  }
  const all = Object.values(avg).filter((x) => x !== null);
  const rec = { hire: 0, maybe: 0, reject: 0 };
  for (const f of forms) if (f.recommendation) rec[f.recommendation]++;
  return { criteria: crit, averages: avg, overall: all.length ? Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 100) / 100 : null, recommendations: rec, forms };
}

/** Daily: delete the files and personal details of candidates rejected or withdrawn more than N months ago. */
export function runRecruitmentRetention(ctx, today) {
  const { db } = ctx;
  const months = Number(recSettings(db).retention_months) || 6;
  const d = new Date(today + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() - months);
  const before = d.toISOString().slice(0, 10);
  const old = db.prepare(`SELECT id FROM rec_candidates WHERE status IN ('rejected','withdrawn') AND purged_at IS NULL AND employee_id IS NULL AND substr(COALESCE(closed_at,updated_at,created_at),1,10) < ?`).all(before);
  for (const { id } of old) {
    const files = db.prepare("SELECT id FROM rec_files WHERE candidate_id=?").all(id);
    tx(db, () => {
      for (const f of files) removeRecFile(ctx, f.id);
      db.prepare(`UPDATE rec_candidates SET name_ar=NULL, name_en='(deleted)', mobile=NULL, email=NULL, notes=NULL, source_note=NULL, purged_at=? WHERE id=?`).run(nowIso(), id);
      db.prepare("UPDATE rec_assessments SET overall_note=NULL, scores=(SELECT json_group_object(key, json_object('score', json_extract(value,'$.score'))) FROM json_each(rec_assessments.scores)) WHERE interview_id IN (SELECT id FROM rec_interviews WHERE candidate_id=?)").run(id);
      audit(db, null, "candidate.purge", "candidate", id, null, { files: files.length, months });
    });
  }
  return old.length;
}

export function registerRecruitment(api, ctx) {
  const { db } = ctx;
  const candView = (c) => {
    const dept = c.department_id ? db.prepare("SELECT name_ar, name_en FROM departments WHERE id=?").get(c.department_id) : null;
    const emp = c.employee_id ? nameOf(db, c.employee_id) : null;
    const vac = c.vacancy_id ? db.prepare("SELECT title_ar, title_en, status FROM rec_vacancies WHERE id=?").get(c.vacancy_id) : null;
    return { ...c, answers: c.answers ? parse(c.answers, []) : null, dept_ar: dept && dept.name_ar, dept_en: dept && dept.name_en, emp_no: emp && emp.emp_no,
      vacancy_ar: vac && vac.title_ar, vacancy_en: vac && vac.title_en };
  };

  // ---------- the menu's counts ----------
  /** The menu's counts and who sees «Recruitment» (also on /api/me). */
  const summary = (s) => {
    const me = s.employee ? s.employee.id : 0, signers = allSigners(db);
    const assess = me ? db.prepare(`SELECT COUNT(*) n FROM rec_panel p JOIN rec_interviews i ON i.id=p.interview_id LEFT JOIN rec_assessments a ON a.interview_id=i.id AND a.employee_id=p.employee_id
      WHERE p.employee_id=? AND i.status<>'cancelled' AND a.submitted_at IS NULL`).get(me).n : 0;
    const proposals = me && me === signatories(db).ceo ? db.prepare("SELECT COUNT(*) n FROM rec_proposals WHERE decision='pending'").get().n : 0;
    const toSign = waitingFor(db, me).length;
    const hr = isHr(s) ? { new: db.prepare("SELECT COUNT(*) n FROM rec_candidates WHERE status='new'").get().n,
      mol_pending: db.prepare("SELECT COUNT(*) n FROM contracts WHERE status='locked' AND kind='contract' AND mol_file_id IS NULL").get().n,
      returned: db.prepare("SELECT COUNT(*) n FROM contracts WHERE status='returned'").get().n } : null;
    const panel = !!(me && db.prepare("SELECT 1 FROM rec_panel WHERE employee_id=? LIMIT 1").get(me));
    const isCeo = signers.ceo.has(me), isChair = signers.chairman.has(me);
    return { assess, proposals, to_sign: toSign, hr, total: assess + proposals + toSign + (hr ? hr.returned : 0), is_ceo: isCeo, is_chairman: isChair, is_hr: isHr(s),
      show: isHr(s) || panel || isCeo || isChair || toSign > 0 };
  };
  ctx.recruitmentSummary = summary;
  api.get("/api/recruitment/summary", (req, res) => send(req, res, 200, summary(req.sess)));

  // ---------- candidates ----------
  api.get("/api/candidates", (req, res) => {
    needHr(req.sess);
    const q = req.query, where = ["1=1"], args = [];
    if (q.get("status")) { where.push("status=?"); args.push(q.get("status")); }
    if (q.get("source")) { where.push("source=?"); args.push(q.get("source")); }
    if (q.get("vacancy")) { if (q.get("vacancy") === "none") where.push("vacancy_id IS NULL"); else { where.push("vacancy_id=?"); args.push(Number(q.get("vacancy"))); } }
    if (q.get("open") === "1") where.push("status NOT IN ('rejected','withdrawn','hired')");
    if (q.get("q")) { where.push("(name_ar LIKE ? OR name_en LIKE ? OR mobile LIKE ? OR position_ar LIKE ? OR position_en LIKE ?)"); const like = `%${q.get("q")}%`; args.push(like, like, like, like, like); }
    if (q.get("position")) { where.push("(position_ar=? OR position_en=?)"); args.push(q.get("position"), q.get("position")); }
    const rows = db.prepare(`SELECT * FROM rec_candidates WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT 1000`).all(...args).map(candView);
    const counts = Object.fromEntries(db.prepare("SELECT status, COUNT(*) n FROM rec_candidates GROUP BY status").all().map((r) => [r.status, r.n]));
    send(req, res, 200, { items: rows, counts });
  });
  api.post("/api/candidates", async (req, res) => {
    needHr(req.sess);
    const b = await readJson(req);
    const v = cleanCandidate(db, { source: "other", ...b });
    const cols = Object.keys(v);
    const id = tx(db, () => {
      const r = db.prepare(`INSERT INTO rec_candidates(${cols.join(",")},status,created_by,created_at,updated_at) VALUES(${cols.map(() => "?").join(",")},'new',?,?,?)`).run(...cols.map((k) => v[k]), req.sess.user.id, nowIso(), nowIso());
      audit(db, req.sess.user.id, "candidate.create", "candidate", Number(r.lastInsertRowid), null, { position: v.position_en || v.position_ar, source: v.source });
      return Number(r.lastInsertRowid);
    });
    send(req, res, 201, { candidate: candView(getCandidate(db, id)) });
  });
  api.get("/api/candidates/:id", (req, res) => {
    const c = getCandidate(db, req.params.id);
    const hr = isHr(req.sess);
    if (!hr && !onAnyPanel(db, req.sess, c.id) && !(req.sess.employee && req.sess.employee.id === signatories(db).ceo)) throw forbidden();
    const files = db.prepare("SELECT id, kind, name, mime, size, uploaded_at FROM rec_files WHERE candidate_id=? AND contract_id IS NULL AND kind IN ('cv','other','civil_id','passport') ORDER BY id DESC").all(c.id);
    const interviews = db.prepare("SELECT * FROM rec_interviews WHERE candidate_id=? ORDER BY at DESC").all(c.id).map((i) => ({ ...i,
      panel: db.prepare(`SELECT p.employee_id, e.name_ar, e.name_en, a.submitted_at FROM rec_panel p JOIN employees e ON e.id=p.employee_id
        LEFT JOIN rec_assessments a ON a.interview_id=p.interview_id AND a.employee_id=p.employee_id WHERE p.interview_id=?`).all(i.id) }));
    const proposals = db.prepare(`SELECT p.*, u.username by_username FROM rec_proposals p LEFT JOIN users u ON u.id=p.by_user_id WHERE candidate_id=? ORDER BY id DESC`).all(c.id);
    const contracts = hr ? db.prepare("SELECT id, kind, number, draft_ref, status, step, contract_type, start_date, created_at FROM contracts WHERE candidate_id=? ORDER BY id DESC").all(c.id) : [];
    const sees = seesResults(db, req.sess, c.id);
    // an interviewer who is not HR sees the basics only (no mobile, e-mail or notes)
    const cand = hr ? candView(c) : { id: c.id, name_ar: c.name_ar, name_en: c.name_en, position_ar: c.position_ar, position_en: c.position_en, status: c.status };
    send(req, res, 200, { candidate: cand, files: hr || onAnyPanel(db, req.sess, c.id) ? files : [], interviews, proposals, contracts,
      results: sees ? results(db, c.id) : null, sees_results: sees, steps: recSettings(db).steps, is_ceo: !!req.sess.employee && req.sess.employee.id === signatories(db).ceo });
  });
  api.put("/api/candidates/:id", async (req, res) => {
    needHr(req.sess);
    const c = getCandidate(db, req.params.id);
    if (c.purged_at) throw new HttpError(409, "purged", "This candidate's details were deleted");
    const v = cleanCandidate(db, await readJson(req), c), cols = Object.keys(v);
    if (cols.length) tx(db, () => {
      db.prepare(`UPDATE rec_candidates SET ${cols.map((k) => `${k}=?`).join(",")}, updated_at=? WHERE id=?`).run(...cols.map((k) => v[k]), nowIso(), c.id);
      audit(db, req.sess.user.id, "candidate.update", "candidate", c.id, Object.fromEntries(cols.map((k) => [k, c[k]])), v);
    });
    send(req, res, 200, { candidate: candView(getCandidate(db, c.id)) });
  });
  api.post("/api/candidates/:id/status", async (req, res) => {
    needHr(req.sess);
    const c = getCandidate(db, req.params.id), b = await readJson(req);
    const to = b.status, reason = str(b.reason, 500);
    if (!STATUSES.includes(to)) throw bad("status", "Unknown status");
    if (["hired", "signed"].includes(c.status)) throw new HttpError(409, "locked", "This candidate has signed — the status follows the contract");
    if (CLOSED.includes(to) && !reason) throw bad("reason", "Give the reason");
    if (!CLOSED.includes(to) && !OPEN_MOVES.includes(to)) throw bad("status", "This status is set by the hiring decision and the contract");
    tx(db, () => {
      db.prepare("UPDATE rec_candidates SET status=?, status_reason=?, closed_at=?, updated_at=? WHERE id=?").run(to, CLOSED.includes(to) ? reason : null, CLOSED.includes(to) ? nowIso() : null, nowIso(), c.id);
      if (CLOSED.includes(to)) db.prepare("UPDATE contracts SET status='void', updated_at=? WHERE candidate_id=? AND status IN ('draft','returned','signing')").run(nowIso(), c.id);
      audit(db, req.sess.user.id, "candidate.status", "candidate", c.id, { status: c.status }, { status: to, reason });
    });
    // the polite rejection: in the candidate's language only, its own template (never the general one)
    const msg = to === "rejected" && b.send_message ? await messageInterview(ctx, c, null, "reject") : null;
    send(req, res, 200, { candidate: candView(getCandidate(db, c.id)), message: msg });
  });

  // ---------- the candidate's files (CV and others): private, HR and the interviewers ----------
  const DOCS = ["application/pdf", "image/jpeg", "image/png", "image/webp", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/msword"];
  api.post("/api/candidates/:id/files", async (req, res) => {
    needHr(req.sess);
    const c = getCandidate(db, req.params.id);
    const mime = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!DOCS.includes(mime)) throw new HttpError(415, "unsupported_type", "PDF, Word, JPG, PNG or WebP only");
    const buf = await readBody(req, 10 * 1024 * 1024);
    if (!buf.length) throw new HttpError(400, "empty_file", "The file is empty");
    const kind = req.query.get("kind") === "cv" ? "cv" : "other";
    const f = storeRecFile(ctx, { buf, mime, name: req.query.get("name") || kind, kind, candidateId: c.id, by: req.sess.user.id });
    audit(db, req.sess.user.id, "candidate.file", "candidate", c.id, null, { file: f.id, kind });
    send(req, res, 201, { file: { id: f.id, kind: f.kind, name: f.name, mime: f.mime, size: f.size, uploaded_at: f.uploaded_at } });
  });
  /** The civil ID or passport: kept with the candidate and read automatically (the same reader as the profile); HR checks
   * what was read and saves it. */
  api.post("/api/candidates/:id/id-document", async (req, res) => {
    needHr(req.sess);
    const c = getCandidate(db, req.params.id);
    const type = req.query.get("doc_type") === "passport" ? "passport" : "civil_id";
    const mime = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(mime)) throw new HttpError(415, "unsupported_type", "PDF, JPG, PNG or WebP only");
    const buf = await readBody(req, 10 * 1024 * 1024);
    if (!buf.length) throw new HttpError(400, "empty_file", "The file is empty");
    const f = storeRecFile(ctx, { buf, mime, name: req.query.get("name") || type, kind: type, candidateId: c.id, by: req.sess.user.id });
    const read = ctx.readIdBuffer ? await ctx.readIdBuffer(buf, mime, type) : null;
    // what each document may fill (the passport: its number only — names and nationality come from the civil ID)
    const allow = type === "civil_id" ? ["name_ar", "name_en", "civil_id", "nationality", "dob", "gender"] : ["passport_no", "nationality", "dob", "name_en"];
    const found = read ? Object.fromEntries(Object.entries(read).filter(([k, v]) => allow.includes(k) && v)) : {};
    audit(db, req.sess.user.id, "candidate.id_read", "candidate", c.id, null, { file: f.id, doc_type: type, fields: Object.keys(found) });
    send(req, res, 201, { file: { id: f.id, kind: f.kind, name: f.name }, found, read_by: read ? read.read_by || null : null });
  });
  api.get("/api/rec-files/:id", (req, res) => {
    const f = db.prepare("SELECT * FROM rec_files WHERE id=?").get(Number(req.params.id));
    if (!f || !["cv", "other", "civil_id", "passport"].includes(f.kind)) throw new HttpError(404, "not_found", "Not found");
    if (!isHr(req.sess) && (["civil_id", "passport"].includes(f.kind) || !(f.candidate_id && onAnyPanel(db, req.sess, f.candidate_id)))) throw forbidden();
    const buf = readRecFile(ctx, f.id);
    if (!buf) throw new HttpError(404, "not_found", "Not found");
    sendRaw(req, res, 200, buf, f.mime, { "Content-Disposition": `inline; filename="${encodeURIComponent(f.name)}"`, "Cache-Control": "private, no-store" });
  });
  api.delete("/api/rec-files/:id", (req, res) => {
    needHr(req.sess);
    const f = db.prepare("SELECT * FROM rec_files WHERE id=? AND kind IN ('cv','other','civil_id','passport')").get(Number(req.params.id));
    if (!f) throw new HttpError(404, "not_found", "Not found");
    tx(db, () => { removeRecFile(ctx, f.id); audit(db, req.sess.user.id, "candidate.file_delete", "candidate", f.candidate_id, { file: f.id, name: f.name }, null); });
    send(req, res, 200, { ok: true });
  });

  // ---------- interviews ----------
  /** Where: the type is required — a set place from Settings › Recruitment (its Google Maps link comes from there),
   * online (the meeting link HR pastes), or another place (the name HR types and its Maps link). Only what the type needs
   * is kept; there is never an interview without a place or a link. */
  const KINDS = ["place", "online", "other"];
  const interviewPlace = (b) => {
    const kind = String(b.kind || "");
    if (!KINDS.includes(kind)) throw bad("kind", "Choose the interview type", "required");
    if (kind === "place") {
      const id = b.place_id ? String(b.place_id) : "";
      const p = id && recSettings(db).places.find((x) => String(x.id) === id && x.active !== false);
      if (!p) throw bad("place_id", "Choose the interview place", "required");
      return { kind, place: placeText(p), place_id: id, online_link: null, maps_url: null };
    }
    if (kind === "online") {
      const link = str(b.online_link, 300);
      if (!link) throw bad("online_link", "Paste the meeting link", "required");
      if (!isUrl(link)) throw bad("online_link", "The meeting link starts with https://");
      return { kind, place: null, place_id: null, online_link: link, maps_url: null };
    }
    const typed = str(b.place, 200), maps = str(b.maps_url, 500);
    if (!typed) throw bad("place", "Type the place", "required");
    if (maps && !isUrl(maps)) throw bad("maps_url", "The Google Maps link starts with https://");
    return { kind, place: typed, place_id: "other", online_link: null, maps_url: maps || null };
  };
  const panelOf = (b) => [...new Set((Array.isArray(b.panel) ? b.panel : []).map(Number).filter(Boolean))];
  api.post("/api/candidates/:id/interviews", async (req, res) => {
    needHr(req.sess);
    const c = getCandidate(db, req.params.id), b = await readJson(req);
    if (CLOSED.includes(c.status) || ["signed", "hired"].includes(c.status)) throw new HttpError(409, "closed", "This candidate is closed");
    if (!b.at || Number.isNaN(Date.parse(b.at))) throw bad("at", "Choose the date and time");
    const panel = panelOf(b);
    if (!panel.length) throw bad("panel", "Choose at least one interviewer");
    for (const id of panel) if (!db.prepare("SELECT 1 FROM employees WHERE id=? AND status IN ('active','on_leave')").get(id)) throw bad("panel", "Unknown interviewer");
    const pl = interviewPlace(b);
    const iid = tx(db, () => {
      const r = db.prepare("INSERT INTO rec_interviews(candidate_id,at,kind,place,place_id,online_link,maps_url,note,invited_at,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .run(c.id, String(b.at).slice(0, 16), pl.kind, pl.place, pl.place_id, pl.online_link, pl.maps_url, str(b.note, 1000), b.invite_candidate ? nowIso() : null, req.sess.user.id, nowIso());
      const id = Number(r.lastInsertRowid);
      for (const e of panel) db.prepare("INSERT INTO rec_panel(interview_id,employee_id) VALUES(?,?)").run(id, e);
      if (c.status === "new") db.prepare("UPDATE rec_candidates SET status='interviewing', updated_at=? WHERE id=?").run(nowIso(), c.id);
      audit(db, req.sess.user.id, "interview.create", "candidate", c.id, null, { interview: id, at: b.at, panel });
      return id;
    });
    const iv = db.prepare("SELECT * FROM rec_interviews WHERE id=?").get(iid), who = c.name_ar || c.name_en, whoEn = c.name_en || c.name_ar;
    const where = (L) => interviewWhere(db, iv, L);
    notify(ctx, panel.map((e) => userOfEmp(db, e)), { title_ar: "مقابلة توظيف", title_en: "Job interview", action: true,
      body_ar: `${who} · ${c.position_ar || c.position_en || ""} · ${whenText(iv.at, "ar")} · ${where("ar")}`, body_en: `${whoEn} · ${c.position_en || c.position_ar || ""} · ${whenText(iv.at, "en")} · ${where("en")}`, link: `#/assessment/${iid}` });
    const msg = b.invite_candidate ? await messageInterview(ctx, c, iv, "invite") : null;
    send(req, res, 201, { id: iid, message: msg });
  });
  api.put("/api/interviews/:id", async (req, res) => {
    needHr(req.sess);
    const i = db.prepare("SELECT * FROM rec_interviews WHERE id=?").get(Number(req.params.id));
    if (!i) throw new HttpError(404, "not_found", "Not found");
    const b = await readJson(req);
    if (b.at !== undefined && (!b.at || Number.isNaN(Date.parse(b.at)))) throw bad("at", "Choose the date and time");
    if ((b.at || "kind" in b) && i.status !== "scheduled") throw new HttpError(409, "not_scheduled", "Only a scheduled interview can be moved");
    // where: the whole of it is given again (type and its fields), checked like a new interview
    const where = "kind" in b ? interviewPlace(b) : null;
    tx(db, () => {
      if (b.status && ["scheduled", "done", "cancelled"].includes(b.status)) db.prepare("UPDATE rec_interviews SET status=? WHERE id=?").run(b.status, i.id);
      if (b.at && !Number.isNaN(Date.parse(b.at))) db.prepare("UPDATE rec_interviews SET at=? WHERE id=?").run(String(b.at).slice(0, 16), i.id);
      if (where) db.prepare("UPDATE rec_interviews SET kind=?, place=?, place_id=?, online_link=?, maps_url=? WHERE id=?").run(where.kind, where.place, where.place_id, where.online_link, where.maps_url, i.id);
      if ("note" in b) db.prepare("UPDATE rec_interviews SET note=? WHERE id=?").run(str(b.note, 1000), i.id);
      if (Array.isArray(b.panel)) {
        const want = panelOf(b), have = db.prepare("SELECT employee_id FROM rec_panel WHERE interview_id=?").all(i.id).map((r) => r.employee_id);
        for (const e of want) if (!have.includes(e)) db.prepare("INSERT INTO rec_panel(interview_id,employee_id) VALUES(?,?)").run(i.id, e);
        // an interviewer who already submitted stays (their form is part of the record)
        for (const e of have) if (!want.includes(e) && !db.prepare("SELECT 1 FROM rec_assessments WHERE interview_id=? AND employee_id=? AND submitted_at IS NOT NULL").get(i.id, e)) db.prepare("DELETE FROM rec_panel WHERE interview_id=? AND employee_id=?").run(i.id, e);
      }
      audit(db, req.sess.user.id, "interview.update", "candidate", i.candidate_id, null, { interview: i.id, ...b });
    });
    // moved (a new time or place): reminded again for the new day, and a candidate who was invited gets a new invitation
    const now = db.prepare("SELECT * FROM rec_interviews WHERE id=?").get(i.id);
    const moved = now.status === "scheduled" && (now.at !== i.at || now.kind !== i.kind || now.place !== i.place || now.online_link !== i.online_link || now.maps_url !== i.maps_url);
    let msg = null;
    const cand = getCandidate(db, i.candidate_id);
    if (moved) {
      db.prepare("UPDATE rec_interviews SET reminded_at=NULL WHERE id=?").run(i.id);
      // the panel is told the new time and place
      const panel = db.prepare("SELECT employee_id FROM rec_panel WHERE interview_id=?").all(i.id).map((r) => userOfEmp(db, r.employee_id));
      notify(ctx, panel, { title_ar: "تغيّر موعد مقابلة توظيف", title_en: "A job interview was moved", action: true,
        body_ar: `${cand.name_ar || cand.name_en || ""} · ${cand.position_ar || cand.position_en || ""} · ${whenText(now.at, "ar")} · ${interviewWhere(db, now, "ar")}`,
        body_en: `${cand.name_en || cand.name_ar || ""} · ${cand.position_en || cand.position_ar || ""} · ${whenText(now.at, "en")} · ${interviewWhere(db, now, "en")}`, link: `#/assessment/${i.id}` });
      // a new invitation: to a candidate who was invited (unless HR unticks it), or when HR ticks it
      if (b.invite_candidate === true || (i.invited_at && b.invite_candidate !== false)) { db.prepare("UPDATE rec_interviews SET invited_at=? WHERE id=?").run(nowIso(), i.id); msg = await messageInterview(ctx, cand, now, "invite"); }
    }
    // cancelled: the candidate is told (in their language) when HR ticks it
    if (i.status === "scheduled" && now.status === "cancelled" && b.notify_candidate) msg = await messageInterview(ctx, cand, now, "cancel");
    send(req, res, 200, { ok: true, message: msg });
  });
  /** "Send by e-mail": an interview invitation, reminder or cancellation, or the rejection, again — by e-mail only. */
  api.post("/api/candidates/:id/message", async (req, res) => {
    needHr(req.sess);
    const c = getCandidate(db, req.params.id), b = await readJson(req);
    if (!PURPOSE_OF[b.kind]) throw bad("kind", "Choose the message");
    let iv = null;
    if (b.kind !== "reject") {
      iv = db.prepare("SELECT * FROM rec_interviews WHERE id=? AND candidate_id=?").get(Number(b.interview_id), c.id);
      if (!iv) throw new HttpError(404, "not_found", "Interview not found");
    }
    const st = emailState(ctx, c.email);
    if (!st.email_ok) throw st.email_why === "no_email" ? bad("email", "No e-mail address for this candidate") : new HttpError(409, "no_mail", "The HR mailbox isn't connected (Settings › WhatsApp & E-mail)");
    const msg = await messageInterview(ctx, c, iv, b.kind, { force: "email", by: req.sess.user.id });
    audit(db, req.sess.user.id, "candidate.message_email", "candidate", c.id, null, { kind: b.kind, interview: iv ? iv.id : null, ok: msg.via === "email" });
    if (msg.via !== "email") throw new HttpError(502, "send_failed", `Could not send: ${msg.email_error || "e-mail failed"}`);
    send(req, res, 200, { ok: true, message: msg });
  });
  /** The interviews: HR sees all; an interviewer sees theirs. */
  api.get("/api/interviews", (req, res) => {
    const hr = isHr(req.sess) && req.query.get("mine") !== "1", me = req.sess.employee ? req.sess.employee.id : -1;
    const rows = db.prepare(`SELECT i.*, c.name_ar, c.name_en, c.position_ar, c.position_en, c.status cand_status,
        (SELECT COUNT(*) FROM rec_panel p WHERE p.interview_id=i.id) panel_n,
        (SELECT COUNT(*) FROM rec_assessments a WHERE a.interview_id=i.id AND a.submitted_at IS NOT NULL) submitted_n,
        (SELECT a.submitted_at FROM rec_assessments a WHERE a.interview_id=i.id AND a.employee_id=?) my_submitted_at,
        EXISTS(SELECT 1 FROM rec_panel p WHERE p.interview_id=i.id AND p.employee_id=?) on_panel
      FROM rec_interviews i JOIN rec_candidates c ON c.id=i.candidate_id ${hr ? "" : "WHERE EXISTS(SELECT 1 FROM rec_panel p WHERE p.interview_id=i.id AND p.employee_id=?)"} ORDER BY i.at DESC LIMIT 500`)
      .all(...(hr ? [me, me] : [me, me, me]));
    send(req, res, 200, { items: rows });
  });

  // ---------- assessments (blind until submitted) ----------
  const interviewFor = (req) => {
    const i = db.prepare("SELECT i.*, c.name_ar, c.name_en, c.position_ar, c.position_en FROM rec_interviews i JOIN rec_candidates c ON c.id=i.candidate_id WHERE i.id=?").get(Number(req.params.id));
    if (!i) throw new HttpError(404, "not_found", "Not found");
    return i;
  };
  const cleanScores = (b) => {
    const crit = recSettings(db).criteria, out = {};
    for (const c of crit) {
      const v = (b.scores || {})[c.key] || {};
      const n = v.score === null || v.score === undefined || v.score === "" ? null : Number(v.score);
      if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= 5)) throw bad(`score_${c.key}`, "Score 1 to 5");
      out[c.key] = { score: n, comment: str(v.comment, 1000) };
    }
    return out;
  };
  api.get("/api/interviews/:id/assessment", (req, res) => {
    const i = interviewFor(req);
    if (!onPanel(db, req.sess, i.id)) throw forbidden();
    const a = db.prepare("SELECT * FROM rec_assessments WHERE interview_id=? AND employee_id=?").get(i.id, req.sess.employee.id);
    send(req, res, 200, { interview: i, criteria: recSettings(db).criteria, assessment: a ? { ...a, scores: parse(a.scores, {}) } : null,
      results: a && a.submitted_at && seesResults(db, req.sess, i.candidate_id) ? results(db, i.candidate_id) : null });
  });
  const saveAssessment = async (req, submit) => {
    const i = interviewFor(req);
    if (!onPanel(db, req.sess, i.id)) throw forbidden();
    if (i.status === "cancelled") throw new HttpError(409, "cancelled", "This interview was cancelled");
    const b = await readJson(req), me = req.sess.employee.id;
    const cur = db.prepare("SELECT * FROM rec_assessments WHERE interview_id=? AND employee_id=?").get(i.id, me);
    if (cur && cur.submitted_at) throw new HttpError(409, "submitted", "Your form is submitted and locked — HR can correct it");
    const scores = cleanScores(b), rec = b.recommendation || null;
    if (rec && !["hire", "maybe", "reject"].includes(rec)) throw bad("recommendation", "Choose hire, maybe or reject");
    if (submit) {
      const crit = recSettings(db).criteria, empty = crit.find((c) => !scores[c.key].score);
      if (empty) throw bad(`score_${empty.key}`, "Score every criterion", "incomplete");
      if (!rec) throw bad("recommendation", "Choose a recommendation", "incomplete");
    }
    tx(db, () => {
      if (cur) db.prepare("UPDATE rec_assessments SET scores=?, overall_note=?, recommendation=?, updated_at=?, submitted_at=? WHERE id=?").run(JSON.stringify(scores), str(b.overall_note, 2000), rec, nowIso(), submit ? nowIso() : null, cur.id);
      else db.prepare("INSERT INTO rec_assessments(interview_id,employee_id,scores,overall_note,recommendation,updated_at,submitted_at) VALUES(?,?,?,?,?,?,?)").run(i.id, me, JSON.stringify(scores), str(b.overall_note, 2000), rec, nowIso(), submit ? nowIso() : null);
      if (submit) audit(db, req.sess.user.id, "assessment.submit", "candidate", i.candidate_id, null, { interview: i.id, recommendation: rec });
    });
    if (submit) notify(ctx, hrTeam(db), { title_ar: "تقييم مقابلة جديد", title_en: "A new interview assessment", body_ar: i.name_ar || i.name_en, body_en: i.name_en || i.name_ar, link: `#/candidate/${i.candidate_id}`, inAppOnly: true });
    return i;
  };
  api.put("/api/interviews/:id/assessment", async (req, res) => { await saveAssessment(req, false); send(req, res, 200, { ok: true }); });
  api.post("/api/interviews/:id/assessment/submit", async (req, res) => {
    const i = await saveAssessment(req, true);
    send(req, res, 200, { ok: true, results: seesResults(db, req.sess, i.candidate_id) ? results(db, i.candidate_id) : null });
  });
  api.post("/api/assessments/:id/correct", async (req, res) => {
    needHr(req.sess);
    const a = db.prepare("SELECT a.*, i.candidate_id FROM rec_assessments a JOIN rec_interviews i ON i.id=a.interview_id WHERE a.id=?").get(Number(req.params.id));
    if (!a || !a.submitted_at) throw new HttpError(404, "not_found", "Not found");
    const b = await readJson(req), reason = str(b.reason, 500);
    if (!reason) throw bad("reason", "Give the reason for the correction");
    const scores = cleanScores(b);
    tx(db, () => {
      db.prepare("UPDATE rec_assessments SET scores=?, overall_note=?, recommendation=?, corrected_by=?, corrected_at=?, correction_reason=? WHERE id=?")
        .run(JSON.stringify(scores), "overall_note" in b ? str(b.overall_note, 2000) : a.overall_note, b.recommendation || a.recommendation, req.sess.user.id, nowIso(), reason, a.id);
      audit(db, req.sess.user.id, "assessment.correct", "candidate", a.candidate_id, { scores: parse(a.scores, {}), recommendation: a.recommendation }, { scores, recommendation: b.recommendation || a.recommendation, reason });
    });
    send(req, res, 200, { ok: true });
  });

  // ---------- the hiring decision ----------
  api.post("/api/candidates/:id/propose", async (req, res) => {
    needHr(req.sess);
    const c = getCandidate(db, req.params.id), s = recSettings(db), b = await readJson(req);
    if (CLOSED.includes(c.status) || ["offer", "signed", "hired"].includes(c.status)) throw new HttpError(409, "closed", "This candidate can't be proposed now");
    if (s.steps.interviews && !db.prepare("SELECT 1 FROM rec_assessments a JOIN rec_interviews i ON i.id=a.interview_id WHERE i.candidate_id=? AND a.submitted_at IS NOT NULL").get(c.id))
      throw new HttpError(409, "no_interview", "At least one submitted interview assessment is needed first");
    if (db.prepare("SELECT 1 FROM rec_proposals WHERE candidate_id=? AND decision='pending'").get(c.id)) throw new HttpError(409, "pending", "A proposal is already waiting for the CEO");
    const summary = str(b.summary, 2000) || "—";
    const ceo = signatories(db).ceo;
    const id = tx(db, () => {
      const approved = !s.steps.ceo_approval;
      const r = db.prepare("INSERT INTO rec_proposals(candidate_id,summary,by_user_id,at,decision,decided_at,note) VALUES(?,?,?,?,?,?,?)")
        .run(c.id, summary, req.sess.user.id, nowIso(), approved ? "approved" : "pending", approved ? nowIso() : null, approved ? "CEO approval switched off in Settings" : null);
      if (approved) db.prepare("UPDATE rec_candidates SET status='offer', updated_at=? WHERE id=?").run(nowIso(), c.id);
      audit(db, req.sess.user.id, "candidate.propose", "candidate", c.id, null, { proposal: Number(r.lastInsertRowid), auto_approved: approved });
      return Number(r.lastInsertRowid);
    });
    if (s.steps.ceo_approval) notify(ctx, [userOfEmp(db, ceo)], { title_ar: "اقتراح توظيف بانتظار اعتمادك", title_en: "A hiring proposal for your approval", action: true,
      body_ar: `${c.name_ar || c.name_en} · ${c.position_ar || c.position_en || ""}`, body_en: `${c.name_en || c.name_ar} · ${c.position_en || c.position_ar || ""}`, link: `#/candidate/${c.id}` });
    send(req, res, 201, { id, decision: s.steps.ceo_approval ? "pending" : "approved" });
  });
  api.get("/api/proposals", (req, res) => {
    const me = req.sess.employee ? req.sess.employee.id : -1;
    if (!isHr(req.sess) && me !== signatories(db).ceo) throw forbidden();
    const rows = db.prepare(`SELECT p.*, c.name_ar, c.name_en, c.position_ar, c.position_en FROM rec_proposals p JOIN rec_candidates c ON c.id=p.candidate_id
      ${req.query.get("pending") === "1" ? "WHERE p.decision='pending'" : ""} ORDER BY p.id DESC LIMIT 200`).all();
    send(req, res, 200, { items: rows.map((p) => ({ ...p, results: results(db, p.candidate_id) })) });
  });
  api.post("/api/proposals/:id/decide", async (req, res) => {
    const p = db.prepare("SELECT * FROM rec_proposals WHERE id=?").get(Number(req.params.id));
    if (!p) throw new HttpError(404, "not_found", "Not found");
    const me = req.sess.employee ? req.sess.employee.id : -1;
    if (me !== signatories(db).ceo) throw new HttpError(403, "forbidden", "Only the CEO decides a hiring proposal");
    if (p.decision !== "pending") throw new HttpError(409, "decided", "Already decided");
    const b = await readJson(req), note = str(b.note, 1000);
    if (!["approved", "returned"].includes(b.decision)) throw bad("decision", "Approve or return");
    if (b.decision === "returned" && !note) throw bad("note", "Say why it is returned");
    tx(db, () => {
      db.prepare("UPDATE rec_proposals SET decision=?, decided_by=?, decided_at=?, note=? WHERE id=?").run(b.decision, req.sess.user.id, nowIso(), note, p.id);
      if (b.decision === "approved") db.prepare("UPDATE rec_candidates SET status='offer', updated_at=? WHERE id=?").run(nowIso(), p.candidate_id);
      audit(db, req.sess.user.id, `candidate.${b.decision === "approved" ? "approve" : "return"}`, "candidate", p.candidate_id, null, { proposal: p.id, note });
    });
    const c = getCandidate(db, p.candidate_id);
    notify(ctx, [p.by_user_id, ...hrTeam(db)], { title_ar: b.decision === "approved" ? "اعتمد الرئيس التنفيذي التوظيف" : "أعاد الرئيس التنفيذي اقتراح التوظيف",
      title_en: b.decision === "approved" ? "The CEO approved the hiring" : "The CEO returned the hiring proposal", body_ar: `${c.name_ar || c.name_en}${note ? ` — ${note}` : ""}`, body_en: `${c.name_en || c.name_ar}${note ? ` — ${note}` : ""}`, link: `#/candidate/${c.id}` });
    send(req, res, 200, { ok: true });
  });

  // ---------- job descriptions ----------
  const jdView = (j) => ({ ...j, data: parse(j.data, {}) });
  const cleanJd = (b) => {
    const data = {};
    for (const k of JD_KEYS) { const v = (b.data || {})[k] || {}; data[k] = { ar: str(v.ar, 4000) || "", en: str(v.en, 4000) || "" }; if (v.auto) data[k].auto = v.auto === "ar" || v.auto === "en" ? v.auto : null; }
    return { title_ar: str(b.title_ar, 120), title_en: str(b.title_en, 120), department_id: b.department_id ? Number(b.department_id) : null, data };
  };
  // a job title: Arabic and English, and the department (the one fixed list of job titles)
  const checkJd = (v, cur = null) => {
    if (!v.title_ar) throw bad("title_ar", "Enter the job title in Arabic");
    if (!v.title_en) throw bad("title_en", "Enter the job title in English");
    if (!v.department_id) throw bad("department_id", "Choose the department");
    const d = db.prepare("SELECT archived_at FROM departments WHERE id=?").get(v.department_id);
    if (!d || (d.archived_at && !(cur && cur.department_id === v.department_id))) throw bad("department_id", "Choose the department");
    // one title per department and name
    const same = db.prepare("SELECT id, title_ar, title_en FROM job_descriptions WHERE department_id=? AND id<>?").all(v.department_id, cur ? cur.id : 0)
      .find((x) => normTitle(x.title_ar) === normTitle(v.title_ar) || normTitle(x.title_en) === normTitle(v.title_en));
    if (same) throw Object.assign(bad("title_ar", "This job title is already on the list for this department"), { code: "duplicate" });
  };
  api.get("/api/job-descriptions", (req, res) => {
    needHr(req.sess);
    send(req, res, 200, { items: db.prepare("SELECT * FROM job_descriptions ORDER BY active DESC, title_en, title_ar").all().map(jdView), keys: JD_KEYS });
  });
  api.post("/api/job-descriptions", async (req, res) => {
    needHr(req.sess);
    const v = cleanJd(await readJson(req));
    checkJd(v);
    const id = Number(db.prepare("INSERT INTO job_descriptions(title_ar,title_en,department_id,data,updated_by,updated_at) VALUES(?,?,?,?,?,?)").run(v.title_ar, v.title_en, v.department_id, JSON.stringify(v.data), req.sess.user.id, nowIso()).lastInsertRowid);
    audit(db, req.sess.user.id, "jd.create", "job_description", id, null, { title_ar: v.title_ar, title_en: v.title_en, department_id: v.department_id });
    send(req, res, 201, { item: jdView(db.prepare("SELECT * FROM job_descriptions WHERE id=?").get(id)) });
  });
  api.put("/api/job-descriptions/:id", async (req, res) => {
    needHr(req.sess);
    const j = db.prepare("SELECT * FROM job_descriptions WHERE id=?").get(Number(req.params.id));
    if (!j) throw new HttpError(404, "not_found", "Not found");
    const b = await readJson(req), v = cleanJd(b);
    checkJd(v, j);
    const active = b.active === false ? 0 : b.active === true ? 1 : j.active;
    db.prepare("UPDATE job_descriptions SET title_ar=?, title_en=?, department_id=?, data=?, active=?, updated_by=?, updated_at=? WHERE id=?").run(v.title_ar, v.title_en, v.department_id, JSON.stringify(v.data), active, req.sess.user.id, nowIso(), j.id);
    // a renamed title: the people with it show the new name (signed contracts keep the title they were signed with)
    if (j.title_ar !== v.title_ar || j.title_en !== v.title_en) syncJobText(db, { ...j, ...v });
    // a side HR confirmed (no longer marked auto) is remembered
    for (const k of JD_KEYS) { const was = (parse(j.data, {})[k] || {}), now = v.data[k]; if (was.auto && !now.auto && now.ar && now.en) rememberTranslation(db, was.auto === "ar" ? "en" : "ar", was.auto === "ar" ? now.en : now.ar, now[was.auto], req.sess.user.id); }
    { // old → new, the title, department and active state (the description text is logged as changed or not)
      const before = {}, after = {};
      for (const k of ["title_ar", "title_en", "department_id"]) if ((j[k] ?? null) !== (v[k] ?? null)) { before[k] = j[k] ?? null; after[k] = v[k] ?? null; }
      if (j.active !== active) { before.active = !!j.active; after.active = !!active; }
      if (j.data !== JSON.stringify(v.data)) { before.description = "…"; after.description = "changed"; }
      audit(db, req.sess.user.id, "jd.update", "job_description", j.id, before, { ...after, title: v.title_en || v.title_ar });
    }
    send(req, res, 200, { item: jdView(db.prepare("SELECT * FROM job_descriptions WHERE id=?").get(j.id)) });
  });

  // ---------- translation ----------
  api.post("/api/translate", async (req, res) => {
    needHr(req.sess);
    const b = await readJson(req);
    send(req, res, 200, await translateText(ctx, b.text, b.from, b.to));
  });
  api.post("/api/translate/confirm", async (req, res) => {
    needHr(req.sess);
    const b = await readJson(req);
    if (!["ar", "en"].includes(b.from)) throw bad("from", "invalid");
    rememberTranslation(db, b.from, b.src, b.dst, req.sess.user.id);
    send(req, res, 200, { ok: true });
  });

  // ---------- Settings › Recruitment (HR and Admin; the template versions: contracts.mjs; the companies: companies.mjs) ----------
  api.get("/api/recruitment/settings", (req, res) => {
    needHr(req.sess);
    const s = recSettings(db), rc = s.recaptcha;
    s.recaptcha = { site_key: rc.site_key || "", secret_saved: !!rc.secret, secret_last4: rc.secret ? rc.secret.last4 : null };
    send(req, res, 200, { settings: s, ai: !!aiActive(ctx), memory: db.prepare("SELECT COUNT(*) n FROM tr_memory").get().n, admin: req.sess.user.role === "admin" });
  });
  api.put("/api/recruitment/settings", async (req, res) => {
    needHr(req.sess);
    const b = await readJson(req), cur = recSettings(db), next = { ...(getSetting(db, "recruitment", {}) || {}) };
    if (b.steps) next.steps = Object.fromEntries(Object.keys(REC_DEFAULTS.steps).map((k) => [k, b.steps[k] !== false]));
    if (Array.isArray(b.viewers)) next.viewers = b.viewers.filter((v) => ["hr", "admin", "ceo", "chairman", "interviewers", "hiring_manager"].includes(v));
    if ("retention_months" in b) { const m = Number(b.retention_months); if (!(m >= 1 && m <= 60)) throw bad("retention_months", "1 to 60 months"); next.retention_months = m; }
    if (Array.isArray(b.criteria)) {
      const list = b.criteria.map((c, i) => ({ key: String(c.key || `c${i + 1}`).replace(/[^a-z0-9_]/gi, "").slice(0, 30) || `c${i + 1}`, ar: str(c.ar, 120), en: str(c.en, 120) })).filter((c) => c.ar || c.en);
      if (!list.length) throw bad("criteria", "Keep at least one criterion");
      if (new Set(list.map((c) => c.key)).size !== list.length) throw bad("criteria", "Two criteria have the same key");
      next.criteria = list;
    }
    if ("stamp_annexes" in b) next.stamp_annexes = Math.max(0, Math.min(10, Number(b.stamp_annexes) || 0));
    if (Array.isArray(b.policies)) next.policies = Array.from({ length: 8 }, (_, i) => str(b.policies[i], 40) || "");
    if (b.messages) next.messages = Object.fromEntries(Object.keys(REC_DEFAULTS.messages).map((k) => [k, str(b.messages[k], 1000) || REC_DEFAULTS.messages[k]]));
    if (b.translate) next.translate = { auto: b.translate.auto !== false };
    if (Array.isArray(b.places)) {
      const seen = new Set(), list = [];
      for (const [i, p] of b.places.entries()) {
        const ar = str(p.ar, 120), en = str(p.en, 120);
        if (!ar && !en) throw Object.assign(bad(`place_${i}`, "Enter the place in Arabic or English", "required"), { index: i });
        let id = String(p.id || "").replace(/[^a-z0-9_-]/gi, "").slice(0, 20);
        if (!id || seen.has(id)) { do id = "p" + crypto.randomBytes(3).toString("hex"); while (seen.has(id)); }
        seen.add(id);
        const maps = str(p.maps, 500);
        if (maps && !isUrl(maps)) throw Object.assign(bad(`place_maps_${i}`, "The Google Maps link starts with https://"), { index: i });
        list.push({ id, ar, en, maps, active: p.active !== false, default: !!p.default && p.active !== false });
      }
      if (list.filter((p) => p.default).length > 1) throw bad("places", "Only one place can be the default");
      next.places = list.slice(0, 50);
    }
    if (b.recaptcha) {
      const rc = { ...REC_DEFAULTS.recaptcha, ...(next.recaptcha || {}) };
      if ("site_key" in b.recaptcha) { const k = String(b.recaptcha.site_key || "").trim(); if (k && !/^[\w-]{20,100}$/.test(k)) throw bad("site_key", "Check the site key"); rc.site_key = k; }
      if (b.recaptcha.secret) { const k = String(b.recaptcha.secret).trim(); if (!/^[\w-]{20,100}$/.test(k)) throw bad("secret", "Check the secret key"); rc.secret = seal(ctx, k); }
      if (b.recaptcha.clear) { rc.site_key = ""; rc.secret = null; }
      next.recaptcha = rc;
    }
    if (b.careers && typeof b.careers === "object") next.careers = { on: b.careers.on !== false };
    if (Array.isArray(b.glossary)) next.glossary = b.glossary.map((g) => ({ ar: str(g.ar, 120), en: str(g.en, 120) })).filter((g) => g.ar && g.en).slice(0, 300);
    tx(db, () => { setSetting(db, "recruitment", next); audit(db, req.sess.user.id, "settings.recruitment", "settings", null, null, Object.keys(b)); }); // (keys only: never the secret)
    send(req, res, 200, { ok: true });
  });
}

export { BI };
