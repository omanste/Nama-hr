/* Family members (dependents) and their visas. A family member belongs to one employee; each visa read from the Royal
 * Oman Police "Visa Confirmation" (e-Visa) is kept, a renewal points to the one before. Family papers are ordinary files
 * linked to the employee AND the family member. Only the employee, HR and Admin see any of it — managers, management,
 * consultants and other staff don't (checked here and on every file download). A person's own changes are saved at once
 * and listed for HR to confirm or undo, like their other profile changes. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tx, nowIso, getSetting, setSetting } from "./db.mjs";
import { send, readJson, readBody, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { notify, hrTeam } from "./notify.mjs";
import { isIsoDate } from "./leave.mjs";
import { getEmployee } from "./employees.mjs";
import { storeUpload, removeUpload, MAX_FILE } from "./files.mjs";
import { recordSelfChange } from "./profile-changes.mjs";
import { cleanRelation, dependentRelationList } from "./phone.mjs";
import { isRopEvisa, parseRopEvisa, pdfLayoutText, pdfPhoto, decodeQr, ocr } from "./idread.mjs";
import { aiActive, aiReadVisa } from "./ai.mjs";
import { toCountryCode } from "../public/js/countries.js";

const run = promisify(execFile);
export const DEP_FIELDS = ["relation", "name_en", "name_ar", "gender", "date_of_birth", "nationality", "passport_no", "passport_expiry",
  "civil_or_residence_no", "residence_expiry", "sponsor_type", "sponsor_name", "in_oman", "notes"];
export const VISA_FIELDS = ["visa_type_code", "visa_type_en", "visa_type_ar", "category", "visa_no", "application_no", "grant_date", "use_by_date",
  "expiry_date", "length_of_stay", "entries", "occupation", "sponsor_name", "sponsor_address", "qr_text", "printed_at"];
const DEP_DATES = ["date_of_birth", "passport_expiry", "residence_expiry"];
const VISA_DATES = ["grant_date", "use_by_date", "expiry_date"];
const DEP_DOCS = ["family_passport", "family_civil_id", "birth_certificate", "marriage_contract", "family_other", "family_visa"];
const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
const bad = (field, message) => Object.assign(new HttpError(400, "invalid", message), { field });
const hr = (sess) => ["hr", "admin"].includes(sess.user.role);

/** Who sees a family: the employee themself, HR and Admin. Nobody else (managers, the CEO, consultants, other staff). */
export const canSeeFamily = (sess, employeeId) => hr(sess) || (!!sess.employee && sess.employee.id === Number(employeeId));
/** A passport or civil number in a list: only its last 3 characters. */
export const mask = (v) => (v ? `•••${String(v).slice(-3)}` : null);

/** What a visa is now: approved (not used yet), used (resident), expired, cancelled or renewed. */
export function visaState(v, today) {
  if (!v) return null;
  if (["cancelled", "renewed", "expired"].includes(v.status)) return v.status;
  if (v.status === "approved") return v.use_by_date && v.use_by_date < today ? "expired" : "approved";
  return v.expiry_date && v.expiry_date < today ? "expired" : "used";
}
/** The date that matters next for a family member: the use-by date of a visa not used yet, else the residence (or visa) expiry. */
export function keyDate(dep, v, today) {
  const st = visaState(v, today);
  if (st === "approved") return { what: "use_by", date: v.use_by_date || null };
  const dates = [dep.residence_expiry, v && st === "used" ? v.expiry_date : null].filter(Boolean).sort();
  return { what: "expiry", date: dates[0] || null };
}
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

// ---------- the family member's code: <employee's staff ID>-F<n> (NAMA-105-F1) ----------
/** The code, built from the employee's staff ID as it is now (so it follows a changed staff ID). */
export const depCode = (empNo, n) => (empNo && n ? `${empNo}-F${n}` : null);
/** The next number for a family member of this employee: never one given before, even if that member was removed.
 * Call inside the transaction that adds the member. */
export function nextFamilyNo(db, empId) {
  const e = db.prepare("SELECT family_seq FROM employees WHERE id=?").get(empId);
  const max = db.prepare("SELECT coalesce(max(family_no),0) n FROM dependents WHERE employee_id=?").get(empId).n;
  const n = Math.max(e ? e.family_seq || 0 : 0, max) + 1;
  db.prepare("UPDATE employees SET family_seq=? WHERE id=?").run(n, empId);
  return n;
}
/** The expiry that comes first: a visa not used yet (its use-by date), the visa, the residence card or the passport. */
export function nearestExpiry(d, v, today) {
  const st = visaState(v, today), list = [];
  const unused = v && v.status === "approved"; // never used: its use-by date counts (also once it has passed)
  if (unused && (st === "approved" || st === "expired") && v.use_by_date) list.push({ what: "use_by", date: v.use_by_date });
  if (!unused && (st === "used" || st === "expired") && v.expiry_date) list.push({ what: "visa", date: v.expiry_date });
  if (d.residence_expiry) list.push({ what: "residence", date: d.residence_expiry });
  if (d.passport_expiry) list.push({ what: "passport", date: d.passport_expiry });
  if (!list.length) return null;
  const x = list.sort((a, b) => a.date.localeCompare(b.date))[0], days = daysBetween(today, x.date);
  return { ...x, days, tone: expiryTone(days) };
}
/** Days left: green over 90, amber 31–90, red 30 or less (or already expired). */
export const expiryTone = (days) => (days === null || days === undefined ? null : days <= 30 ? "red" : days <= 90 ? "amber" : "green");
/** The family tree on the employee's profile: the employee, then one entry per family member (active first, then by number). */
export function familyTree(db, emp, today) {
  const members = db.prepare("SELECT * FROM dependents WHERE employee_id=? ORDER BY status='active' DESC, family_no, id").all(emp.id).map((d) => ({
    id: d.id, family_no: d.family_no, code: depCode(emp.emp_no, d.family_no), relation: d.relation, name_ar: d.name_ar, name_en: d.name_en,
    gender: d.gender, photo_file_id: d.photo_file_id, status: d.status, nearest: nearestExpiry(d, currentVisa(db, d.id), today) }));
  return { employee: { id: emp.id, emp_no: emp.emp_no, name_ar: emp.name_ar, name_en: emp.name_en, job_title: emp.job_title || null, photo_file_id: emp.photo_file_id || null }, members };
}

// ---------- alert thresholds (Settings › Attendance › Documents) ----------
export const FAMILY_ALERTS = { use_by: [30, 7], expiry: [60, 30, 7, 0], weekly_after: true, passport_days: 183 };
export const familyAlerts = (db) => ({ ...FAMILY_ALERTS, ...getSetting(db, "family_alerts", {}) });
export function cleanFamilyAlerts(v, invalid) {
  if (!v || typeof v !== "object") throw invalid("family_alerts", "family alerts: an object");
  const days = (k, list) => {
    if (!Array.isArray(list) || !list.length || list.length > 6 || !list.every((n) => Number.isInteger(n) && n >= 0 && n <= 365)) throw invalid("family_alerts", `${k}: 1–6 numbers of days (0–365)`);
    return [...new Set(list)].sort((a, b) => b - a);
  };
  const out = { ...FAMILY_ALERTS };
  if ("use_by" in v) out.use_by = days("use_by", v.use_by);
  if ("expiry" in v) out.expiry = days("expiry", v.expiry);
  if ("weekly_after" in v) { if (typeof v.weekly_after !== "boolean") throw invalid("family_alerts", "weekly_after: true or false"); out.weekly_after = v.weekly_after; }
  if ("passport_days" in v) { if (!Number.isInteger(v.passport_days) || v.passport_days < 0 || v.passport_days > 400) throw invalid("family_alerts", "passport_days: 0–400"); out.passport_days = v.passport_days; }
  return out;
}

// ---------- checking what is saved ----------
function cleanDependent(db, b, { create = false } = {}) {
  const out = {};
  for (const k of DEP_FIELDS) {
    if (!(k in b)) continue;
    let v = b[k];
    if (typeof v === "string") v = v.trim();
    if (v === "" || v === undefined) v = null;
    if (k === "relation") {
      const r = cleanRelation(db, v, dependentRelationList(db));
      if (r.error || !r.value) throw bad(k, r.error || "Choose the relationship");
      v = r.value;
    }
    if (DEP_DATES.includes(k) && v !== null && !isIsoDate(v)) throw bad(k, "Choose a valid date");
    if (k === "gender" && v !== null && !["male", "female"].includes(v)) throw bad(k, "Male or female");
    if (k === "nationality" && v !== null) { v = toCountryCode(v); if (!/^[A-Z]{2}$/.test(v || "")) throw bad(k, "Choose the nationality"); }
    if (k === "passport_no" && v !== null) { v = v.replace(/\s/g, "").toUpperCase(); if (!/^[A-Z0-9]{5,15}$/.test(v)) throw bad(k, "A passport number is 5–15 letters and digits"); }
    if (k === "civil_or_residence_no" && v !== null) { v = v.replace(/\s/g, ""); if (!/^\d{5,12}$/.test(v)) throw bad(k, "A civil / residence number is digits only"); }
    if (k === "sponsor_type" && v !== null && !["company", "employee"].includes(v)) throw bad(k, "The company or the employee");
    if (k === "in_oman") v = v === true || v === 1 || v === "1" || v === "yes" ? 1 : 0;
    if (["name_en", "name_ar"].includes(k)) v = String(v || "").replace(/\s+/g, " ").slice(0, 120);
    if (["sponsor_name", "notes"].includes(k) && v !== null) v = String(v).slice(0, k === "notes" ? 1000 : 200);
    out[k] = v;
  }
  if (create) {
    if (!out.relation) throw bad("relation", "Choose the relationship");
    if (!out.name_en && !out.name_ar) throw bad("name_en", "Write the name");
  }
  if ("name_en" in out || "name_ar" in out) { if (out.name_en === null) out.name_en = ""; if (out.name_ar === null) out.name_ar = ""; }
  return out;
}
function cleanVisa(b) {
  const out = {};
  for (const k of VISA_FIELDS) {
    if (!(k in b)) continue;
    let v = b[k];
    if (typeof v === "string") v = v.trim();
    if (v === "" || v === undefined) v = null;
    if (VISA_DATES.includes(k) && v !== null && !isIsoDate(v)) throw bad(`visa.${k}`, "Choose a valid date");
    if (["visa_no", "application_no"].includes(k) && v !== null) { v = String(v).replace(/\s/g, ""); if (!/^\d{4,15}$/.test(v)) throw bad(`visa.${k}`, "Digits only"); }
    if (k === "entries" && v !== null && !["single", "multiple"].includes(v)) throw bad("visa.entries", "Single or multiple");
    if (v !== null && typeof v === "string") v = v.slice(0, k === "qr_text" ? 1000 : 200);
    out[k] = v;
  }
  if (out.grant_date && out.use_by_date && out.use_by_date < out.grant_date) throw bad("visa.use_by_date", "The use-by date is after the grant date");
  return out;
}

// ---------- reading the visa ----------
/** Page 1 of a PDF as a PNG (for OCR when it has no text). */
async function pdfPage1(buffer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nama-ev-"));
  try {
    const f = path.join(dir, "d.pdf"); fs.writeFileSync(f, buffer);
    await run("pdftoppm", ["-png", "-r", "300", "-f", "1", "-l", "1", f, path.join(dir, "p")], { timeout: 90000 });
    const img = fs.readdirSync(dir).find((x) => /^p.*\.png$/.test(x));
    return img ? fs.readFileSync(path.join(dir, img)) : null;
  } catch { return null; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
/** The visa's values: the PDF's own text first; else our own OCR (English and Arabic); else the AI chosen in Settings › AI. */
export async function readVisa(ctx, body, mime) {
  const pdf = mime === "application/pdf";
  if (pdf) {
    const text = await pdfLayoutText(body);
    if (text && isRopEvisa(text)) { const r = parseRopEvisa(text, { base: 1 }); if (r) return { ...r, by: "text" }; }
  }
  if (ctx.env.OCR !== "off") {
    try {
      const img = pdf ? await pdfPage1(body) : body;
      if (img) {
        const text = `${await ocr(img)}\n${await ocr(img, { lang: "ara" })}`;
        const r = parseRopEvisa(text, { base: 0.6 });
        if (r && Object.keys(r.found).length >= 4) return { ...r, by: "local" };
      }
    } catch (e) { console.error(`visa OCR: ${e.message}`); }
  }
  const ai = aiActive(ctx);
  if (ai) {
    try { const a = await aiReadVisa(ctx, body, mime, ai); const r = parseRopEvisa(a.text, { base: 0.8 }); if (r) return { ...r, by: a.by }; }
    catch (e) { console.error(`visa AI reading (${e.code || "error"}): ${e.message}`); }
  }
  return null;
}

// ---------- the family's rows ----------
const currentVisa = (db, depId) => db.prepare("SELECT * FROM dependent_visas WHERE dependent_id=? AND status NOT IN ('cancelled','renewed') ORDER BY id DESC LIMIT 1").get(depId)
  || db.prepare("SELECT * FROM dependent_visas WHERE dependent_id=? ORDER BY id DESC LIMIT 1").get(depId);
const depRow = (db, id) => db.prepare("SELECT * FROM dependents WHERE id=?").get(Number(id));
/** One family member for a list: numbers masked, the current visa and the date that matters next. */
function listItem(db, d, today, empNo) {
  const v = currentVisa(db, d.id), k = keyDate(d, v, today);
  return { ...d, code: depCode(empNo ?? d.emp_no, d.family_no), passport_no: mask(d.passport_no), civil_or_residence_no: mask(d.civil_or_residence_no),
    visa: v ? { id: v.id, visa_type_code: v.visa_type_code, visa_type_en: v.visa_type_en, visa_type_ar: v.visa_type_ar, visa_no: v.visa_no,
      use_by_date: v.use_by_date, expiry_date: v.expiry_date, state: visaState(v, today), qr_text: v.qr_text } : null,
    key_date: k.date, key_what: k.what, days_left: k.date ? daysBetween(today, k.date) : null };
}
const pickDep = (d) => (d ? Object.fromEntries(DEP_FIELDS.map((k) => [k, d[k] ?? null])) : {});

/** Undo (HR, Profile updates) of a family change a person made: the old values back, or an added member / visa / paper
 * set aside (cancelled or archived — kept for the record). Called inside the review's transaction. Returns what changed. */
export function revertFamilyChange(db, c, changes, note, userId) {
  const dep = depRow(db, c.dependent_id); if (!dep) return [];
  const done = [];
  if (changes._visa) {
    const [prev, newId] = changes._visa;
    if (newId) { db.prepare("UPDATE dependent_visas SET status='cancelled' WHERE id=?").run(newId); done.push("visa"); }
    if (prev && prev.id) db.prepare("UPDATE dependent_visas SET status=?, replaced_by_id=NULL WHERE id=?").run(prev.status, prev.id);
  }
  if (changes._file && changes._file[1]) { db.prepare("UPDATE files SET archived_at=? WHERE id=?").run(nowIso(), changes._file[1]); done.push("file"); }
  if (changes._dependent && changes._dependent[1]) {
    db.prepare("UPDATE dependents SET status='cancelled', status_reason=?, updated_at=? WHERE id=?").run(`Undone by HR: ${note}`.slice(0, 300), nowIso(), dep.id);
    done.push("dependent");
  } else {
    // put back the old value only where nothing newer replaced it since
    const cols = Object.keys(changes).filter((k) => DEP_FIELDS.includes(k) && String(dep[k] ?? "") === String(changes[k][1] ?? ""));
    if (cols.length) db.prepare(`UPDATE dependents SET ${cols.map((k) => `${k}=?`).join(",")},updated_at=? WHERE id=?`).run(...cols.map((k) => changes[k][0]), nowIso(), dep.id);
    done.push(...cols);
  }
  audit(db, userId, "dependent.undo", "employee", dep.employee_id, changes, { dependent_id: dep.id, done });
  return done;
}

/** An employee who resigned or was dismissed: HR is told which family visas are still active (they may need cancelling
 * or transferring). */
export function familyOnLeaving(ctx, emp) {
  const { db } = ctx, today = ctx.today();
  const deps = db.prepare("SELECT * FROM dependents WHERE employee_id=? AND status='active'").all(emp.id)
    .map((d) => ({ d, v: currentVisa(db, d.id) })).filter(({ v }) => ["approved", "used"].includes(visaState(v, today)));
  if (!deps.length) return 0;
  const names = (ar) => deps.map(({ d }) => `${depCode(emp.emp_no, d.family_no) || ""} ${ar ? d.name_ar || d.name_en : d.name_en || d.name_ar}`.trim()).join(ar ? "، " : ", ");
  notify(ctx, hrTeam(db), { title_ar: "تأشيرات عائلة موظف غادر", title_en: "Family visas of a leaving employee",
    body_ar: `${emp.name_ar || emp.name_en}: ${deps.length} تأشيرة عائلة سارية (${names(true)}) — قد تحتاج إلى إلغاء أو نقل.`,
    body_en: `${emp.name_en || emp.name_ar}: ${deps.length} active family visa(s) (${names(false)}) — they may need cancelling or transferring.`,
    link: `#/staff/${emp.id}?tab=family` });
  return deps.length;
}

/** The daily family check: a visa not used yet (its use-by date), a residence / visa expiring (and weekly once expired,
 * until renewed), a family member's passport (6 months ahead). The employee and HR, once per stage. */
export function runFamilyCheck(ctx, today) {
  const { db } = ctx, A = familyAlerts(db);
  const seen = getSetting(db, "expiry_notified", {});
  const week = (d) => Math.floor((Date.parse(today) - Date.parse(d)) / (7 * 864e5)); // weeks since it expired
  let sent = 0;
  const rows = db.prepare(`SELECT d.*, e.emp_no, e.name_ar emp_ar, e.name_en emp_en FROM dependents d JOIN employees e ON e.id=d.employee_id
    WHERE d.status='active' AND e.status IN ('active','on_leave')`).all();
  const dmy = (iso) => iso.split("-").reverse().join("/");
  for (const d of rows) {
    const v = currentVisa(db, d.id), st = visaState(v, today);
    const code = depCode(d.emp_no, d.family_no);
    const who = { ar: d.name_ar || d.name_en, en: d.name_en || d.name_ar };
    const items = [];
    const stageOf = (days, list) => (days < 0 ? null : [...list].sort((a, b) => a - b).find((t) => days <= t));
    if (v && v.status === "approved" && v.use_by_date) {
      const days = daysBetween(today, v.use_by_date), s = days < 0 ? "past" : stageOf(days, A.use_by);
      if (s !== undefined && s !== null) items.push({ kind: "use", date: v.use_by_date, stage: s, days,
        ar: days < 0 ? `انتهت مهلة استخدام تأشيرة ${who.ar} في ${dmy(v.use_by_date)}` : `يجب استخدام تأشيرة ${who.ar} قبل ${dmy(v.use_by_date)} (بعد ${days} يوم)`,
        en: days < 0 ? `${who.en}'s visa was to be used by ${dmy(v.use_by_date)}` : `${who.en}'s visa must be used before ${dmy(v.use_by_date)} (in ${days} days)` });
    }
    const k = keyDate(d, v, today);
    if (st !== "approved" && k.date && (st === "used" || st === "expired" || d.residence_expiry)) {
      const days = daysBetween(today, k.date);
      const s = days < 0 ? (A.weekly_after ? `w${week(k.date)}` : "past") : stageOf(days, A.expiry);
      if (s !== undefined && s !== null) items.push({ kind: "res", date: k.date, stage: s, days,
        ar: days < 0 ? `انتهت إقامة / تأشيرة ${who.ar} في ${dmy(k.date)} — يرجى التجديد` : days === 0 ? `تنتهي إقامة / تأشيرة ${who.ar} اليوم` : `تنتهي إقامة / تأشيرة ${who.ar} في ${dmy(k.date)} (بعد ${days} يوم)`,
        en: days < 0 ? `${who.en}'s residence / visa expired on ${dmy(k.date)} — please renew` : days === 0 ? `${who.en}'s residence / visa expires today` : `${who.en}'s residence / visa expires on ${dmy(k.date)} (in ${days} days)` });
    }
    if (d.passport_expiry && A.passport_days > 0) {
      const days = daysBetween(today, d.passport_expiry);
      if (days <= A.passport_days) items.push({ kind: "pass", date: d.passport_expiry, stage: days < 0 ? "past" : "6m", days,
        ar: days < 0 ? `انتهى جواز سفر ${who.ar} في ${dmy(d.passport_expiry)}` : `ينتهي جواز سفر ${who.ar} في ${dmy(d.passport_expiry)} — يُجدَّد قبل 6 أشهر من انتهائه`,
        en: days < 0 ? `${who.en}'s passport expired on ${dmy(d.passport_expiry)}` : `${who.en}'s passport expires on ${dmy(d.passport_expiry)} — renew it 6 months ahead` });
    }
    for (const x of items) {
      const tag = `fam:${x.kind}:${d.id}:${x.date}:${x.stage}`;
      if (seen[tag]) continue;
      const own = db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(d.employee_id);
      const title = { title_ar: "تأشيرات العائلة", title_en: "Family visas" };
      // the family member's code first, then (for HR) the sponsoring employee
      const pre = code ? `${code} · ` : "";
      notify(ctx, hrTeam(db, { except: [own && own.id] }), { ...title, body_ar: `${pre}${x.ar} — ${d.emp_ar || d.emp_en}`, body_en: `${pre}${x.en} — ${d.emp_en || d.emp_ar}`, link: `#/family/${d.id}` });
      if (own) notify(ctx, [own.id], { ...title, body_ar: `${pre}${x.ar}`, body_en: `${pre}${x.en}`, link: `#/family/${d.id}` });
      seen[tag] = today; sent++;
    }
  }
  if (sent) setSetting(db, "expiry_notified", seen);
  return sent;
}

// ---------- records in Staff that may really be family members (added with «Add employee» by mistake) ----------
const fold = (v) => String(v || "").toLowerCase().normalize("NFKC").replace(/[\u064B-\u065F\u0640\u200B-\u200F]/g, "")
  .replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/\s+/g, " ").trim();
const REL_WORDS = /\b(wife|husband|spouse|son|daughter|child|kid|dependa?ent|family|mother|father)\b|(?:^|[^ء-ي])(?:ال)?(زوجه|زوج|ابنه|ابن|بنت|تابعه|تابع|مرافقه|مرافق|عائله|اسره|والده|والد)(?![ء-ي])/i;
/** A list for HR to look at — nothing is changed. Each record with why it was listed (strongest reasons first):
 * the same passport / civil number / name as a family member already listed, a family word in the job title, under 18,
 * or no work data at all (no department, job title, join date, sign-in or attendance). */
export function suspectedFamilyRecords(db, today) {
  const deps = db.prepare(`SELECT d.id, d.family_no, d.name_en, d.name_ar, d.passport_no, d.civil_or_residence_no, d.relation, e.id emp_id, e.emp_no, e.name_en emp_en, e.name_ar emp_ar
    FROM dependents d JOIN employees e ON e.id=d.employee_id`).all();
  const emps = db.prepare(`SELECT e.id, e.emp_no, e.name_en, e.name_ar, e.passport_no, e.civil_id, e.job_title, e.mol_occupation, e.dob, e.department_id, e.join_date, e.status,
      (SELECT count(*) FROM users u WHERE u.employee_id=e.id) users, (SELECT count(*) FROM att_checkins c WHERE c.employee_id=e.id) checkins,
      (SELECT count(*) FROM leave_requests r WHERE r.employee_id=e.id) requests
    FROM employees e ORDER BY e.emp_no`).all();
  const out = [];
  for (const e of emps) {
    const why = [];
    const same = (test) => deps.filter((d) => d.emp_id !== e.id && test(d)).map((d) => ({ code: depCode(d.emp_no, d.family_no), dependent_id: d.id,
      name_en: d.name_en, name_ar: d.name_ar, relation: d.relation, employee: { id: d.emp_id, emp_no: d.emp_no, name_en: d.emp_en, name_ar: d.emp_ar } }));
    const pass = String(e.passport_no || "").replace(/\s/g, "").toUpperCase(), civil = String(e.civil_id || "").replace(/\s/g, "");
    if (pass) { const m = same((d) => String(d.passport_no || "").toUpperCase() === pass); if (m.length) why.push({ reason: "same_passport", matches: m }); }
    if (civil) { const m = same((d) => String(d.civil_or_residence_no || "") === civil); if (m.length) why.push({ reason: "same_civil", matches: m }); }
    const names = [fold(e.name_en), fold(e.name_ar)].filter((x) => x.length > 3);
    if (names.length) { const m = same((d) => [fold(d.name_en), fold(d.name_ar)].some((x) => x && names.includes(x))); if (m.length) why.push({ reason: "same_name", matches: m }); }
    const words = [e.job_title, e.mol_occupation].filter((x) => x && REL_WORDS.test(fold(x)));
    if (words.length) why.push({ reason: "family_word", text: words.join(" · ") });
    if (e.dob && /^\d{4}-\d{2}-\d{2}$/.test(e.dob) && e.dob > `${Number(today.slice(0, 4)) - 18}${today.slice(4)}`) why.push({ reason: "under_18", dob: e.dob });
    if (!e.department_id && !String(e.job_title || "").trim() && !e.join_date && !e.users && !e.checkins && !e.requests) why.push({ reason: "no_work_data" });
    if (why.length) out.push({ id: e.id, emp_no: e.emp_no, name_en: e.name_en, name_ar: e.name_ar, status: e.status, job_title: e.job_title, why,
      strong: why.some((w) => w.reason !== "no_work_data") });
  }
  return out.sort((a, b) => b.strong - a.strong || b.why.length - a.why.length || String(a.emp_no).localeCompare(String(b.emp_no)));
}

export function registerFamily(api, ctx) {
  const { db } = ctx;
  const empFor = (sess, id) => {
    const emp = getEmployee(db, id);
    if (!emp) throw new HttpError(404, "not_found", "Employee not found");
    if (!canSeeFamily(sess, emp.id)) throw forbidden();
    return emp;
  };
  const depFor = (sess, id) => {
    const d = depRow(db, id);
    if (!d) throw new HttpError(404, "not_found", "Family member not found");
    if (!canSeeFamily(sess, d.employee_id)) throw forbidden();
    return { d, emp: getEmployee(db, d.employee_id) };
  };
  const self = (sess, emp) => !!sess.employee && sess.employee.id === emp.id;
  const depFiles = (depId) => db.prepare(`SELECT id,kind,doc_type,name,mime,size,expiry,note,uploaded_at,archived_at FROM files WHERE dependent_id=? AND kind<>'family_photo'
    ORDER BY uploaded_at DESC, id DESC`).all(depId);
  const savePhoto = (sess, empId, depId, buf) => {
    const r = db.prepare("INSERT INTO files(employee_id,dependent_id,kind,doc_type,name,mime,size,uploaded_by,uploaded_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(empId, depId, "family_photo", null, "photo.jpg", "image/jpeg", buf.length, sess.user.id, nowIso());
    const id = Number(r.lastInsertRowid);
    fs.writeFileSync(path.join(ctx.dataDir, "uploads", String(id)), buf);
    return id;
  };

  api.get("/api/employees/:id/dependents", (req, res) => {
    const emp = empFor(req.sess, req.params.id), today = ctx.today();
    const items = db.prepare("SELECT * FROM dependents WHERE employee_id=? ORDER BY status='active' DESC, family_no, id").all(emp.id).map((d) => listItem(db, d, today, emp.emp_no));
    send(req, res, 200, { items, relations: dependentRelationList(db), tree: familyTree(db, emp, today) });
  });

  api.post("/api/employees/:id/dependents", async (req, res) => {
    const emp = empFor(req.sess, req.params.id);
    const values = cleanDependent(db, await readJson(req), { create: true });
    const id = tx(db, () => {
      const cols = Object.keys(values), now = nowIso();
      const id = Number(db.prepare(`INSERT INTO dependents(employee_id,family_no,${cols.join(",")},created_by,created_at,updated_at) VALUES(?,?,${cols.map(() => "?").join(",")},?,?,?)`)
        .run(emp.id, nextFamilyNo(db, emp.id), ...cols.map((c) => values[c]), req.sess.user.id, now, now).lastInsertRowid);
      audit(db, req.sess.user.id, "dependent.create", "employee", emp.id, null, { dependent_id: id, ...values });
      recordSelfChange(ctx, req.sess, emp, { _dependent: null, ...pickDep({}) }, { _dependent: id, ...pickDep(depRow(db, id)) }, "family_add", null, id);
      return id;
    });
    send(req, res, 201, { dependent: depRow(db, id) });
  });

  api.get("/api/dependents/:id", (req, res) => {
    const { d, emp } = depFor(req.sess, req.params.id), today = ctx.today();
    const visas = db.prepare("SELECT * FROM dependent_visas WHERE dependent_id=? ORDER BY id DESC").all(d.id).map((v) => ({ ...v, state: visaState(v, today) }));
    const k = keyDate(d, visas.find((v) => !["cancelled", "renewed"].includes(v.status)) || visas[0], today);
    send(req, res, 200, { dependent: { ...d, code: depCode(emp.emp_no, d.family_no) }, visas, files: depFiles(d.id), relations: dependentRelationList(db),
      employee: { id: emp.id, emp_no: emp.emp_no, name_ar: emp.name_ar, name_en: emp.name_en }, key_date: k.date, key_what: k.what,
      days_left: k.date ? daysBetween(today, k.date) : null, can_edit: hr(req.sess) || self(req.sess, emp) });
  });

  api.put("/api/dependents/:id", async (req, res) => {
    const { d, emp } = depFor(req.sess, req.params.id);
    const values = cleanDependent(db, await readJson(req));
    const out = tx(db, () => {
      const cols = Object.keys(values);
      if (cols.length) db.prepare(`UPDATE dependents SET ${cols.map((c) => `${c}=?`).join(",")},updated_at=? WHERE id=?`).run(...cols.map((c) => values[c]), nowIso(), d.id);
      // a civil / residence card now on file: the visa was used — the family member lives in Oman
      const v = currentVisa(db, d.id);
      if (values.civil_or_residence_no && !d.civil_or_residence_no && v && v.status === "approved") {
        db.prepare("UPDATE dependent_visas SET status='used' WHERE id=?").run(v.id);
        db.prepare("UPDATE dependents SET in_oman=1 WHERE id=?").run(d.id);
      }
      const after = depRow(db, d.id);
      audit(db, req.sess.user.id, "dependent.update", "employee", emp.id, pickDep(d), { dependent_id: d.id, ...values });
      recordSelfChange(ctx, req.sess, emp, pickDep(d), pickDep(after), "family_edit", null, d.id);
      return after;
    });
    send(req, res, 200, { dependent: out });
  });

  // left Oman / cancelled (with the reason), or active again
  api.post("/api/dependents/:id/status", async (req, res) => {
    const { d, emp } = depFor(req.sess, req.params.id);
    const b = await readJson(req), status = b.status, reason = String(b.reason || "").trim().slice(0, 300);
    if (!["active", "left", "cancelled"].includes(status)) throw bad("status", "Active, left Oman or cancelled");
    if (status !== "active" && !reason) throw bad("reason", "Give the reason");
    tx(db, () => {
      db.prepare("UPDATE dependents SET status=?, status_reason=?, in_oman=CASE WHEN ?='left' THEN 0 ELSE in_oman END, updated_at=? WHERE id=?")
        .run(status, status === "active" ? null : reason, status, nowIso(), d.id);
      if (status === "cancelled") { const v = currentVisa(db, d.id); if (v && ["approved", "used"].includes(v.status)) db.prepare("UPDATE dependent_visas SET status='cancelled' WHERE id=?").run(v.id); }
      audit(db, req.sess.user.id, "dependent.status", "employee", emp.id, { status: d.status }, { dependent_id: d.id, status, reason });
      recordSelfChange(ctx, req.sess, emp, { status: d.status }, { status }, "family_edit", null, d.id);
    });
    send(req, res, 200, { dependent: depRow(db, d.id) });
  });

  // upload a visa (PDF, or a photo of it): stored at once, then read — nothing else is saved until the review is confirmed
  api.post("/api/employees/:id/family-visa/read", async (req, res) => {
    const emp = empFor(req.sess, req.params.id);
    req.query.set("doc_type", "family_visa");
    const file = await storeUpload(ctx, req, { employeeId: emp.id, kind: "doc" });
    const body = fs.readFileSync(path.join(ctx.dataDir, "uploads", String(file.id)));
    const read = await readVisa(ctx, body, file.mime);
    const photo = file.mime === "application/pdf" ? await pdfPhoto(body) : null;
    const photoId = photo ? savePhoto(req.sess, emp.id, null, photo) : null;
    const qr = await decodeQr(body, file.mime);
    if (read) db.prepare("UPDATE files SET extracted=? WHERE id=?").run(JSON.stringify(read), file.id);
    const pass = read && read.found.passport_no;
    const match = pass ? db.prepare("SELECT id,name_en,name_ar,relation FROM dependents WHERE employee_id=? AND UPPER(passport_no)=? AND status<>'cancelled'").get(emp.id, String(pass).toUpperCase()) : null;
    audit(db, req.sess.user.id, "file.upload", "employee", emp.id, null, file);
    send(req, res, 201, { file, read, qr_text: qr, photo_file_id: photoId, match: match || null, relations: dependentRelationList(db) });
  });

  // the review was closed without saving: the uploaded visa (and its photo) are removed
  api.delete("/api/employees/:id/family-visa/read/:fileId", (req, res) => {
    const emp = empFor(req.sess, req.params.id);
    const ids = [Number(req.params.fileId), Number(req.query.get("photo") || 0)].filter(Boolean);
    for (const id of ids) {
      const f = db.prepare("SELECT * FROM files WHERE id=?").get(id);
      if (!f || f.employee_id !== emp.id || f.dependent_id || !(f.doc_type === "family_visa" || f.kind === "family_photo")) continue;
      if (!hr(req.sess) && f.uploaded_by !== req.sess.user.id) continue;
      db.prepare("DELETE FROM files WHERE id=?").run(id); removeUpload(ctx, id);
    }
    send(req, res, 200, { ok: true });
  });

  // save the reviewed visa: a new family member, or a renewal for the one with the same passport
  api.post("/api/employees/:id/family-visa/save", async (req, res) => {
    const emp = empFor(req.sess, req.params.id);
    const b = await readJson(req);
    const file = db.prepare("SELECT * FROM files WHERE id=?").get(Number(b.file_id));
    if (!file || file.employee_id !== emp.id || file.doc_type !== "family_visa" || file.dependent_id) throw bad("file_id", "Upload the visa first");
    const photo = b.photo_file_id ? db.prepare("SELECT * FROM files WHERE id=?").get(Number(b.photo_file_id)) : null;
    if (photo && (photo.employee_id !== emp.id || photo.kind !== "family_photo")) throw bad("photo_file_id", "Unknown photo");
    const existing = b.dependent_id ? depRow(db, b.dependent_id) : null;
    if (b.dependent_id && (!existing || existing.employee_id !== emp.id)) throw bad("dependent_id", "Unknown family member");
    const depValues = cleanDependent(db, b.dependent || {}, { create: !existing });
    const visa = cleanVisa(b.visa || {});
    const out = tx(db, () => {
      const now = nowIso();
      let depId = existing && existing.id;
      const before = existing ? pickDep(existing) : {};
      if (existing) {
        const cols = Object.keys(depValues);
        if (cols.length) db.prepare(`UPDATE dependents SET ${cols.map((c) => `${c}=?`).join(",")},updated_at=? WHERE id=?`).run(...cols.map((c) => depValues[c]), now, depId);
      } else {
        const cols = Object.keys(depValues);
        depId = Number(db.prepare(`INSERT INTO dependents(employee_id,family_no,${cols.join(",")},created_by,created_at,updated_at) VALUES(?,?,${cols.map(() => "?").join(",")},?,?,?)`)
          .run(emp.id, nextFamilyNo(db, emp.id), ...cols.map((c) => depValues[c]), req.sess.user.id, now, now).lastInsertRowid);
      }
      const prev = existing ? currentVisa(db, depId) : null;
      const vcols = Object.keys(visa);
      const visaId = Number(db.prepare(`INSERT INTO dependent_visas(dependent_id,${vcols.join(",")}${vcols.length ? "," : ""}file_id,status,created_by,created_at) VALUES(?,${vcols.map(() => "?").join(",")}${vcols.length ? "," : ""}?,?,?,?)`)
        .run(depId, ...vcols.map((c) => visa[c]), file.id, "approved", req.sess.user.id, now).lastInsertRowid);
      if (prev && !["cancelled", "renewed"].includes(prev.status)) db.prepare("UPDATE dependent_visas SET status='renewed', replaced_by_id=? WHERE id=?").run(visaId, prev.id);
      db.prepare("UPDATE files SET dependent_id=? WHERE id=?").run(depId, file.id);
      if (photo) { db.prepare("UPDATE files SET dependent_id=? WHERE id=?").run(depId, photo.id); db.prepare("UPDATE dependents SET photo_file_id=? WHERE id=?").run(photo.id, depId); }
      const after = depRow(db, depId);
      audit(db, req.sess.user.id, existing ? "dependent.visa_renewal" : "dependent.visa", "employee", emp.id, existing ? before : null, { dependent_id: depId, visa_id: visaId, file_id: file.id, ...visa });
      recordSelfChange(ctx, req.sess, emp, { _dependent: null, _visa: prev ? { id: prev.id, status: prev.status } : null, ...before },
        { _dependent: existing ? null : depId, _visa: visaId, ...pickDep(after) }, "family_visa", file.id, depId);
      return { depId, visaId };
    });
    send(req, res, 201, { dependent: depRow(db, out.depId), visa_id: out.visaId, renewal: !!existing });
  });

  // a family member's papers: passport, civil ID / residence card (read with the ID reader), birth certificate, marriage contract
  api.post("/api/dependents/:id/files", async (req, res) => {
    const { d, emp } = depFor(req.sess, req.params.id);
    const docType = req.query.get("doc_type");
    if (!DEP_DOCS.includes(docType)) throw bad("doc_type", "Choose the kind of document");
    const file = await storeUpload(ctx, req, { employeeId: emp.id, kind: "doc" });
    db.prepare("UPDATE files SET dependent_id=? WHERE id=?").run(d.id, file.id);
    let read = null;
    if (["family_civil_id", "family_passport"].includes(docType) && ctx.readIdFile) {
      const r = await ctx.readIdFile({ ...file, dependent_id: d.id }, docType === "family_civil_id" ? "civil_id" : "passport");
      if (r) read = docType === "family_civil_id" ? { civil_or_residence_no: r.civil_id, residence_expiry: r.expiry } : { passport_no: r.passport_no, passport_expiry: r.expiry };
      if (read) for (const k of Object.keys(read)) if (!read[k]) delete read[k];
      if (read && !Object.keys(read).length) read = null;
    }
    tx(db, () => {
      audit(db, req.sess.user.id, "file.upload", "employee", emp.id, null, { ...file, dependent_id: d.id });
      recordSelfChange(ctx, req.sess, emp, { _file: null }, { _file: file.id }, "family_doc", file.id, d.id);
    });
    send(req, res, 201, { file: { ...file, dependent_id: d.id }, read, current: pickDep(d) });
  });

  // the family member's photo (cropped on the phone or computer)
  api.post("/api/dependents/:id/photo", async (req, res) => {
    const { d, emp } = depFor(req.sess, req.params.id);
    const mime = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) throw new HttpError(415, "unsupported_type", "Photo must be JPG, PNG or WebP");
    const buf = await readBody(req, MAX_FILE);
    if (!buf.length) throw new HttpError(400, "empty_file", "The file is empty");
    const id = savePhoto(req.sess, emp.id, d.id, buf);
    if (mime !== "image/jpeg") db.prepare("UPDATE files SET mime=? WHERE id=?").run(mime, id);
    db.prepare("UPDATE dependents SET photo_file_id=?, updated_at=? WHERE id=?").run(id, nowIso(), d.id);
    audit(db, req.sess.user.id, "dependent.photo", "employee", emp.id, { photo_file_id: d.photo_file_id }, { dependent_id: d.id, photo_file_id: id });
    send(req, res, 201, { photo_file_id: id });
  });

  // HR: records in Staff that may really be family members — listed only; nothing is moved or deleted here
  api.get("/api/family-visas/suspects", (req, res) => {
    if (!hr(req.sess)) throw forbidden();
    send(req, res, 200, { items: suspectedFamilyRecords(db, ctx.today()) });
  });

  // HR: every family member and their visa, with what's due next (HR filters and sorts on the page; the search looks at the
  // full numbers here, the list shows them masked)
  api.get("/api/family-visas", (req, res) => {
    if (!hr(req.sess)) throw forbidden();
    const today = ctx.today(), q = String(req.query.get("q") || "").trim().toLowerCase();
    const qn = q.replace(/[\s-]/g, ""); // a code typed with spaces or without the dashes: "nama 105 f1", "105f1"
    const rows = db.prepare(`SELECT d.*, e.emp_no, e.name_ar emp_name_ar, e.name_en emp_name_en, e.department_id, e.status emp_status,
        dep.name_ar dept_ar, dep.name_en dept_en
      FROM dependents d JOIN employees e ON e.id=d.employee_id LEFT JOIN departments dep ON dep.id=e.department_id ORDER BY e.emp_no, d.family_no, d.id`).all();
    const items = [];
    for (const d of rows) {
      const v = currentVisa(db, d.id);
      const code = depCode(d.emp_no, d.family_no);
      if (q && !(code && qn && code.toLowerCase().replace(/[\s-]/g, "").includes(qn)) && ![code, d.name_en, d.name_ar, d.passport_no, d.civil_or_residence_no, v && v.visa_no, d.emp_no, d.emp_name_ar, d.emp_name_en]
        .some((x) => x && String(x).toLowerCase().includes(q))) continue;
      const it = listItem(db, d, today);
      it.visa_full = v ? { ...v, state: visaState(v, today) } : null;
      items.push(it);
    }
    send(req, res, 200, { items, today, relations: dependentRelationList(db), alerts: familyAlerts(db) });
  });
}
