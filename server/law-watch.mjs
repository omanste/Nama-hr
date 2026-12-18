/* Laws & regulations watch (Settings › Laws & regulations). Alerts only: nothing in Settings or the policies changes
 * by itself.
 * - Sources: a link (checked every week, and on "Check now") or an uploaded file (PDF / Word). Each check keeps a dated
 *   version of the text, split into articles; the first version is the baseline.
 * - A new or changed article (or a source's first text) is compared by the AI in Settings › AI with the company rules
 *   kept in the portal (policySnapshot: settings and rules only — never anything about a person).
 * - Each alert goes legal advisor → HR → CEO. On the CEO's approval a setting rule is applied (audited); a rule kept in
 *   the code becomes "Approved — needs a system update" and Admin gets the order text. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { tx, getSetting, setSetting, nowIso } from "./db.mjs";
import { send, sendRaw, readJson, readBody, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { notify, hrTeam } from "./notify.mjs";
import { TYPES, BEREAVEMENT_DAYS, addDays, isIsoDate, todayMuscat } from "./leave.mjs";
import { JUVENILE } from "./law.mjs";
import { overtimeRates } from "./overtime.mjs";
import { compOn, tripRules } from "./trips.mjs";
import { paSettings } from "./perm-allowance.mjs";
import { accrualSettings } from "./accrual.mjs";
import { shiftTimes, shiftDefs } from "./shifts.mjs";
import { attDay } from "./checkin.mjs";
import { aiActive, aiLawCompare } from "./ai.mjs";
import { pdfText } from "./idread.mjs";
import { fixedText } from "./docx.mjs";

export const LAW_SEED = [
  { name: "قانون العمل · Labour Law", doc_type: "law", number: "53/2023", issued_date: "2023-07-25", url: "https://qanoon.om/p/2023/l2023053/" },
  { name: "قانون الحماية الاجتماعية · Social Protection Law", doc_type: "law", number: "52/2023", issued_date: "2023-07-25", url: "https://qanoon.om/p/2023/rd2023052/" },
];
const DOC_TYPES = ["law", "decision", "regulation"];
const OPEN = ["advisor", "hr", "ceo", "needs_update"];
const MAX_UPLOAD = 15 * 1024 * 1024;
const MIMES = { "application/pdf": "pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx" };

// ---------- reading a source ----------
const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩", FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
export const latinDigits = (s) => String(s || "").replace(/[٠-٩۰-۹]/g, (d) => String(AR_DIGITS.includes(d) ? AR_DIGITS.indexOf(d) : FA_DIGITS.indexOf(d)));
const ORDINALS = ["الأولى", "الثانية", "الثالثة", "الرابعة", "الخامسة", "السادسة", "السابعة", "الثامنة", "التاسعة", "العاشرة",
  "الحادية عشرة", "الثانية عشرة", "الثالثة عشرة", "الرابعة عشرة", "الخامسة عشرة"];
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unHtml = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m));
const plain = (html) => unHtml(String(html).replace(/<!--[\s\S]*?(?:-->|$)/g, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|li|div|tr|h\d)>/gi, "\n").replace(/<[^>]+>/g, ""))
  .replace(/[\u200b-\u200f\u202a-\u202e]/g, "").replace(/[ \t\u00a0]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

/** An article heading → its number: "المادة (٢٢٢) مكررا ١" → "222 مكررا 1"; "المادة الأولى" → "إصدار 1" (the issuing decree). */
export function articleNo(heading) {
  const h = clean(latinDigits(heading)).replace(/\[\d+\]/g, "").trim();
  let m = /^(?:ال)?مادة\s*\(?\s*(\d+)\s*\)?\s*(مكرر[اًا]?\s*\d*)?/.exec(h);
  if (m) return clean(`${m[1]}${m[2] ? ` ${m[2]}` : ""}`);
  m = /^(?:ال)?مادة\s+(.+)$/.exec(h);
  if (m) { const i = ORDINALS.indexOf(clean(m[1])); if (i >= 0) return `إصدار ${i + 1}`; }
  return null;
}

/** A qanoon.om page (or any page with <h3>المادة …</h3> headings): the title, the articles, and the links to the
 * amending decrees / ministerial decisions (the "معدل لغاية" cell, the footnotes, links that say قرار وزاري or تعديل) —
 * not the preamble's "بعد الاطلاع على" references. */
export function parseLawHtml(html, pageUrl) {
  const s = String(html || "");
  const title = clean(plain((/<h1[^>]*class="[^"]*entry-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i.exec(s) || /<title>([\s\S]*?)<\/title>/i.exec(s) || [])[1] || ""));
  let body = s;
  const a = s.indexOf('class="entry-content'), z = s.indexOf("googlesitekit-end-of-content");
  if (a >= 0) body = s.slice(s.indexOf(">", a) + 1, z > a ? Math.max(s.lastIndexOf("<!--", z), a) : undefined);
  // the footnotes (after the last <hr>) and the header table are read for links only
  const links = [];
  const host = (() => { try { return new URL(pageUrl).host; } catch { return null; } })();
  const pick = (chunk, why) => {
    for (const m of chunk.matchAll(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      let u; try { u = new URL(unHtml(m[1]), pageUrl); } catch { continue; }
      if (!/^https?:$/.test(u.protocol) || u.host !== host || u.hash && u.pathname === new URL(pageUrl).pathname) continue;
      u.hash = "";
      const text = clean(plain(m[2]));
      if (why === "text" && !/قرار\s*وزاري|تعديل|معدل/.test(text)) continue;
      if (u.href !== pageUrl && !links.some((l) => l.url === u.href)) links.push({ url: u.href, name: text.slice(0, 160) || u.href });
    }
  };
  const amended = /معدل\s*لغاية[\s\S]*?<\/td>/.exec(s);
  if (amended) pick(amended[0], "amended");
  const hr = body.lastIndexOf("<hr");
  const main = hr > 0 ? body.slice(0, hr) : body, notes = hr > 0 ? body.slice(hr) : "";
  if (notes) pick(notes, "footnote");
  pick(main, "text");
  // articles: each <h3> that is an article heading, with everything up to the next <h3>
  const parts = main.split(/<h3[^>]*>/i).slice(1), articles = [];
  for (const p of parts) {
    const end = p.search(/<\/h3>/i);
    if (end < 0) continue;
    const head = clean(plain(p.slice(0, end))), no = articleNo(head);
    if (!no) continue;
    const text = plain(p.slice(end + 5));
    if (articles.some((x) => x.no === no)) continue;
    articles.push({ no, title: head.replace(/\[\d+\]/g, "").trim(), text });
  }
  return { title, articles, links: links.slice(0, 20) };
}

/** Plain text (from a PDF or Word file) split on "المادة (N)" / "مادة N" / "المادة الأولى" lines. */
export function parseLawText(text) {
  const lines = String(text || "").replace(/\f/g, "\n").split(/\r?\n/), articles = [];
  let cur = null;
  for (const raw of lines) {
    const line = clean(raw.replace(/[\u200b-\u200f\u202a-\u202e]/g, ""));
    if (!line) continue;
    const no = line.length < 60 ? articleNo(line) : null;
    if (no && !articles.some((x) => x.no === no)) { cur = { no, title: line, text: "" }; articles.push(cur); continue; }
    if (cur) cur.text += (cur.text ? "\n" : "") + line;
  }
  return articles;
}

const hashOf = (s) => crypto.createHash("sha256").update(s).digest("hex");
const norm = (t) => clean(latinDigits(t)).replace(/[ًٌٍَُِّْـ]/g, "");
const articlesHash = (arts) => hashOf(arts.map((a) => `${a.no}\u0001${norm(a.text)}`).join("\u0002"));

/** What changed from the old articles to the new: [{kind: added|changed|removed, no, text, old}]. */
export function diffArticles(oldArts, newArts) {
  const out = [], old = new Map(oldArts.map((a) => [a.no, a])), now = new Map(newArts.map((a) => [a.no, a]));
  for (const a of newArts) {
    const o = old.get(a.no);
    if (!o) out.push({ kind: "added", no: a.no, title: a.title, text: a.text, old: null });
    else if (norm(o.text) !== norm(a.text)) out.push({ kind: "changed", no: a.no, title: a.title, text: a.text, old: o.text });
  }
  for (const o of oldArts) if (!now.has(o.no)) out.push({ kind: "removed", no: o.no, title: o.title, text: "", old: o.text });
  return out;
}

async function fetchPage(ctx, url) {
  const fn = ctx.lawFetch || fetch;
  const r = await fn(url, { signal: AbortSignal.timeout(30000), headers: { "user-agent": "Mozilla/5.0 (compatible; HR-portal law watch)", accept: "text/html" }, redirect: "follow" });
  if (!r.ok) throw new Error(`the site answered ${r.status}`);
  const html = await r.text();
  if (html.length > 8 << 20) throw new Error("the page is too large");
  return html;
}

// ---------- the company rules (no data about any person) ----------
const SETTING_APPLY = {
  overtime_rate_day: { check: (v) => typeof v === "number" && v >= 1.25 && v <= 5, get: (db) => overtimeRates(db).overtime_rate_day, set: (db, v) => setSetting(db, "overtime_rate_day", Math.round(v * 100) / 100) },
  overtime_rate_night: { check: (v) => typeof v === "number" && v >= 1.5 && v <= 5, get: (db) => overtimeRates(db).overtime_rate_night, set: (db, v) => setSetting(db, "overtime_rate_night", Math.round(v * 100) / 100) },
  overtime_night_start: { check: (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)), get: (db) => overtimeRates(db).overtime_night_start, set: (db, v) => setSetting(db, "overtime_night_start", String(v)) },
  ramadan_hours: { check: (v) => typeof v === "number" && v >= 4 && v <= 6 && (v * 2) % 1 === 0, get: (db) => getSetting(db, "ramadan_hours", 6), set: (db, v) => setSetting(db, "ramadan_hours", v) },
  comp_enabled: { check: (v) => typeof v === "boolean", get: (db) => compOn(db), set: (db, v) => setSetting(db, "comp_enabled", v) },
  late_grace_min: { check: (v) => Number.isInteger(v) && v >= 0 && v <= 60, get: (db) => getSetting(db, "late_grace_min", 0), set: (db, v) => setSetting(db, "late_grace_min", v) },
  "leave_accrual.days_per_year": { check: (v) => typeof v === "number" && v > 0 && v <= 60, get: (db) => accrualSettings(db).days_per_year, set: (db, v) => setSetting(db, "leave_accrual", { ...(getSetting(db, "leave_accrual", {}) || {}), days_per_year: v }), ok: (db, v) => v <= accrualSettings(db).cap_days },
  "leave_accrual.cap_days": { check: (v) => typeof v === "number" && v <= 365, get: (db) => accrualSettings(db).cap_days, set: (db, v) => setSetting(db, "leave_accrual", { ...(getSetting(db, "leave_accrual", {}) || {}), cap_days: v }), ok: (db, v) => v >= accrualSettings(db).days_per_year },
  "trip_rules.leave_valid_months": { check: (v) => Number.isInteger(v) && v >= 0 && v <= 36, get: (db) => tripRules(db).leave_valid_months, set: (db, v) => setSetting(db, "trip_rules", { ...(getSetting(db, "trip_rules", {}) || {}), leave_valid_months: v }) },
  "perm_allowance.monthly_min": { check: (v) => Number.isInteger(v) && v >= 0 && v <= 2400 && v % 15 === 0, get: (db) => paSettings(db).monthly_min, set: (db, v) => setSetting(db, "perm_allowance", { ...(getSetting(db, "perm_allowance", {}) || {}), monthly_min: v }) },
  "perm_allowance.max_min": { check: (v) => Number.isInteger(v) && v >= 15 && v <= 480 && v % 15 === 0, get: (db) => paSettings(db).max_min, set: (db, v) => setSetting(db, "perm_allowance", { ...(getSetting(db, "perm_allowance", {}) || {}), max_min: v }) },
};
export const canApply = (setting, value, db) => !!SETTING_APPLY[setting] && SETTING_APPLY[setting].check(value) && (!SETTING_APPLY[setting].ok || SETTING_APPLY[setting].ok(db, value));

/** The company rules kept in the portal, as the AI sees them: [{key, label_ar, label_en, value, where}].
 * `where` is "setting:<key>" (the CEO's approval can change it) or "code" (needs a system update). Rules only. */
export function policySnapshot(db) {
  const out = [];
  const add = (key, label_ar, label_en, value, where = "code") => out.push({ key, label_ar, label_en, value, where });
  const acc = accrualSettings(db);
  add("leave.annual_days", "أيام الإجازة السنوية في السنة", "Annual leave days a year", acc.days_per_year, "setting:leave_accrual.days_per_year");
  add("leave.cap_days", "الحد الأعلى لرصيد الإجازات", "Leave balance cap (days)", acc.cap_days, "setting:leave_accrual.cap_days");
  add("leave.annual_after_months", "الإجازة السنوية بعد (أشهر خدمة)", "Annual leave can be taken after (months of service)", 6);
  const NAMES = { annual: ["سنوية", "Annual"], emergency: ["طارئة (من السنوية)", "Emergency (from annual)"], sick: ["مرضية", "Sick"], bereavement: ["وفاة", "Bereavement"],
    marriage: ["زواج", "Marriage"], paternity: ["أبوة", "Paternity"], maternity: ["وضع", "Maternity"], hajj: ["حج", "Hajj"], umrah: ["عمرة (من السنوية)", "Umrah (from annual)"],
    exam: ["امتحان", "Exam"], patient_care: ["مرافقة مريض", "Patient care"], childcare: ["رعاية طفل", "Childcare"], unpaid: ["بدون أجر", "Unpaid"] };
  for (const [t, [ar, en]] of Object.entries(NAMES)) {
    const r = TYPES[t]; if (!r) continue;
    const v = { from_annual_balance: r.effect === "deduct", paid: r.paid !== false, max_days_per_request: r.maxDays ?? null, days_a_year: r.yearCap ?? null,
      once_in_service: !!r.once, min_service_months: r.minServiceMonths ?? null, only: r.gender || (r.omani ? "omani" : null), document: r.proofRequired ? "required" : r.proof ? "optional" : "none" };
    add(`leave.${t}`, `إجازة ${ar}`, `${en} leave`, v);
  }
  add("leave.bereavement_days", "أيام إجازة الوفاة حسب القرابة", "Bereavement days by relation", { ...BEREAVEMENT_DAYS });
  add("leave.sick_pay", "أجر الإجازة المرضية (أيام السنة)", "Sick leave pay by day of the year", { "1-21": "100%", "22-35": "75%", "36-70": "50%", "71-182": "35%" });
  const legacy = shiftTimes(db), defs = shiftDefs(db);
  add("hours.shifts", "الورديات وساعات العمل", "Shifts and working hours", { ...Object.fromEntries(Object.entries(legacy).map(([n, s]) => [`shift_${n}`, `${s.start}-${s.end}`])), ...Object.fromEntries(Object.entries(defs).map(([n, s]) => [`shift_${n}`, s])) });
  add("hours.max_day", "الحد الأعلى لساعات العمل مع الإضافي في اليوم", "Most hours a day incl. extra time", 12);
  add("hours.ramadan_hours", "ساعات العمل في رمضان", "Ramadan working hours a day", getSetting(db, "ramadan_hours", 6), "setting:ramadan_hours");
  add("hours.rest_days", "أيام الراحة الأسبوعية", "Weekly rest days", "Friday, Saturday");
  add("hours.late_grace_min", "سماح التأخير (دقائق)", "Late grace (minutes)", getSetting(db, "late_grace_min", 0), "setting:late_grace_min");
  add("hours.extra_after_min", "يُسأل عن العمل الإضافي بعد (دقائق)", "Extra time asked after (minutes)", attDay(db).extra_after_min);
  const ot = overtimeRates(db);
  add("overtime.rate_day", "مضاعف العمل الإضافي نهاراً", "Daytime overtime multiplier", ot.overtime_rate_day, "setting:overtime_rate_day");
  add("overtime.rate_night", "مضاعف العمل الإضافي ليلاً", "Night overtime multiplier", ot.overtime_rate_night, "setting:overtime_rate_night");
  add("overtime.night_start", "بداية ساعات الليل", "Night hours start", ot.overtime_night_start, "setting:overtime_night_start");
  const tr = tripRules(db);
  add("comp.enabled", "التعويض عن العمل في أيام الراحة والإجازات", "Compensation for work on rest days and holidays", compOn(db), "setting:comp_enabled");
  add("comp.options", "خيارات التعويض", "Compensation options", { time_off: tr.options.leave, pay: tr.options.pay, none: false, rest_days_count: true });
  add("comp.leave_valid_months", "صلاحية الإجازة البديلة (أشهر)", "Replacement leave valid for (months)", tr.leave_valid_months, "setting:trip_rules.leave_valid_months");
  const pa = paSettings(db);
  add("permission.monthly_min", "رصيد الاستئذان الشهري (دقائق)", "Monthly permission allowance (minutes)", pa.monthly_min, "setting:perm_allowance.monthly_min");
  add("permission.max_min", "أطول استئذان (دقائق)", "Longest permission (minutes)", pa.max_min, "setting:perm_allowance.max_min");
  add("contract.probation_months", "فترة التجربة (أشهر)", "Probation (months)", 3);
  add("contract.notice_days", "مدة الإشعار (أيام)", "Notice period (days)", 30);
  add("contract.nonrenewal_notice_days", "إشعار عدم التجديد (أيام)", "Non-renewal notice (days)", 30);
  add("contract.annual_leave_days", "الإجازة السنوية في العقد (أيام)", "Annual leave in the contract (days)", 30);
  add("end_of_service", "مكافأة نهاية الخدمة", "End-of-service benefit", "Not calculated in the portal (paid through the social protection fund / payroll outside the portal)");
  add("juveniles", "الأحداث", "Juveniles", { min_age: JUVENILE.min_age, adult_age: JUVENILE.adult, max_hours_a_day: JUVENILE.max_hours });
  add("women.nursing_hour", "ساعة الرضاعة", "Nursing hour", "1 hour a day for 1 year after maternity leave");
  return out;
}

// ---------- people ----------
const userOfEmp = (db, empId) => (empId ? db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(Number(empId))?.id || null : null);
export const advisorUser = (db) => userOfEmp(db, getSetting(db, "law_advisor_employee_id", null));
export function ceoUsers(db) {
  const ids = db.prepare("SELECT id FROM users WHERE role='ceo' AND active=1").all().map((r) => r.id);
  const named = userOfEmp(db, getSetting(db, "managers_approver_employee_id", null));
  if (named) ids.push(named);
  return [...new Set(ids)];
}
const adminUsers = (db) => db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").all().map((r) => r.id);
const hrUsers = (db) => db.prepare("SELECT id FROM users WHERE role='hr' AND active=1").all().map((r) => r.id);
/** The advisor is away today (approved leave): HR may take their step. */
export function advisorAway(db, today) {
  const emp = getSetting(db, "law_advisor_employee_id", null);
  if (!emp || !advisorUser(db)) return true;
  const types = Object.keys(TYPES).filter((t) => TYPES[t].range);
  return !!db.prepare(`SELECT 1 FROM leave_requests WHERE employee_id=? AND status='approved' AND type IN (${types.map(() => "?").join(",")}) AND start_date<=? AND coalesce(end_date,start_date)>=?`).get(Number(emp), ...types, today, today);
}
function holders(db, status) {
  if (status === "advisor") { const a = advisorUser(db); return a ? [a] : hrUsers(db).concat(adminUsers(db)); }
  if (status === "hr") return hrTeam(db);
  if (status === "ceo") return ceoUsers(db);
  if (status === "needs_update") return adminUsers(db);
  return [];
}
/** What this person may do here: { view, admin, advisor, hr, ceo }. */
export function lawRole(db, sess) {
  const role = sess?.user?.role, uid = sess?.user?.id;
  const advisor = !!uid && advisorUser(db) === uid, ceo = !!uid && ceoUsers(db).includes(uid);
  const admin = role === "admin", hr = role === "hr" || role === "admin";
  return { view: admin || hr || ceo || advisor || role === "chairman", admin, hr, ceo, advisor, settings: admin || hr || ceo || role === "chairman" };
}
const needView = (db, sess) => { const r = lawRole(db, sess); if (!r.view) throw new HttpError(403, "forbidden", "You do not have permission for this"); return r; };

// ---------- working days (for reminders) ----------
export function workingDaysBetween(db, from, to) {
  const hol = new Set((getSetting(db, "official_holidays", []) || []).map((h) => h.date));
  let n = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); if (w !== 5 && w !== 6 && !hol.has(d)) n++; }
  return n;
}

// ---------- files ----------
const lawDir = (ctx) => { const d = path.join(ctx.dataDir, "law-files"); fs.mkdirSync(d, { recursive: true }); return d; };
function saveFile(ctx, userId, name, mime, buf) {
  const r = ctx.db.prepare("INSERT INTO law_files(name,mime,size,uploaded_by,uploaded_at) VALUES(?,?,?,?,?)").run(String(name || "file").replace(/[\\/\r\n"]/g, "_").slice(0, 120), mime, buf.length, userId, nowIso());
  const id = Number(r.lastInsertRowid);
  fs.writeFileSync(path.join(lawDir(ctx), String(id)), buf);
  return id;
}
const mimeOf = (req) => String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
async function readUpload(req, { word = true } = {}) {
  const mime = mimeOf(req);
  if (!MIMES[mime] || (!word && mime !== "application/pdf")) throw new HttpError(415, "unsupported_type", "Only PDF or Word (.docx) files are accepted");
  const buf = await readBody(req, MAX_UPLOAD);
  if (!buf.length) throw new HttpError(400, "empty_file", "The file is empty");
  return { mime, buf };
}
async function fileArticles(mime, buf) {
  let text;
  if (mime === "application/pdf") { text = await pdfText(buf, 400); if (text === null) throw new HttpError(422, "no_reader", "PDF reading isn't installed on the server"); }
  else { try { text = fixedText(buf).join("\n"); } catch { throw new HttpError(422, "unreadable", "This Word file can't be read"); } }
  const arts = parseLawText(text);
  if (!arts.length) throw new HttpError(422, "no_articles", "No articles (المادة …) were found in this file — is it a scanned image?");
  return arts;
}

// ---------- versions and alerts ----------
const J = (s, d = null) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };
const lastVersion = (db, sourceId) => db.prepare("SELECT * FROM law_versions WHERE source_id=? ORDER BY id DESC LIMIT 1").get(sourceId);
function addVersion(db, sourceId, articles, fileId = null) {
  const prev = lastVersion(db, sourceId);
  const r = db.prepare("INSERT INTO law_versions(source_id,fetched_at,hash,articles,file_id,is_baseline) VALUES(?,?,?,?,?,?)")
    .run(sourceId, nowIso(), articlesHash(articles), JSON.stringify(articles), fileId, prev ? 0 : 1);
  return Number(r.lastInsertRowid);
}
const sourceLink = (src, no) => src.url || null;

/** Ask the AI about these articles; returns { available, byNo: Map(no → {summary_ar, summary_en, effective_date, conflicts}) , error }. */
async function analyse(ctx, src, items, snapshot) {
  const active = aiActive(ctx);
  if (!active) return { available: false, error: "AI is not set up in Settings › AI", byNo: new Map() };
  const byNo = new Map();
  try {
    for (let i = 0; i < items.length; i += 30) {
      const part = items.slice(i, i + 30).map((x) => ({ no: x.no, kind: x.kind, text: String(x.text || "").slice(0, 3000), old: x.old ? String(x.old).slice(0, 3000) : undefined }));
      const results = await aiLawCompare(ctx, { source: { name: src.name, type: src.doc_type, number: src.number }, articles: part, rules: snapshot }, active);
      for (const r of results) byNo.set(r.no, r);
    }
  } catch (e) { return { available: false, error: e.message || "AI request failed", byNo }; }
  return { available: true, byNo };
}

/** Keep only what the AI may say: known rules; a target only for a setting that may change, with a valid value. */
export function checkConflicts(db, snapshot, list, src, no) {
  const rules = new Map(snapshot.map((r) => [r.key, r]));
  const out = [];
  for (const c of Array.isArray(list) ? list.slice(0, 10) : []) {
    const rule = rules.get(c && c.rule_key);
    if (!rule) continue;
    const setting = rule.where.startsWith("setting:") ? rule.where.slice(8) : null;
    let target = null;
    if (setting && c.suggested_value !== undefined && c.suggested_value !== null && canApply(setting, c.suggested_value, db)) target = { setting, value: c.suggested_value };
    const s = (v, n = 600) => String(v ?? "").slice(0, n);
    const conflict = { rule_key: rule.key, rule_label_ar: rule.label_ar, rule_label_en: rule.label_en, current: rule.value, law_requires_ar: s(c.law_requires_ar), law_requires_en: s(c.law_requires_en),
      suggested_ar: s(c.suggested_ar), suggested_en: s(c.suggested_en), suggested_value: c.suggested_value ?? null, target, code_rule: !target };
    if (!target) conflict.order_text = `Update the HR portal rule "${rule.label_en}" (${rule.key}; now: ${JSON.stringify(rule.value)}) to follow ${src.name} (${src.number || ""}), article ${no}: ${conflict.suggested_en || conflict.law_requires_en}. Change nothing else; add tests, the changelog, the guides and the HR 2.0 carry-over entry.`;
    out.push(conflict);
  }
  return out;
}

function createAlert(ctx, src, versionId, kind, item, ai, extra = {}) {
  const { db } = ctx;
  const start = advisorUser(db) ? "advisor" : "hr";
  const r = db.prepare(`INSERT INTO law_alerts(source_id,version_id,kind,article_no,article_title,article_text,old_text,link,effective_date,ai,status,holder_since,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(src.id, versionId, kind, item?.no || null, item?.title || null, item?.text ? String(item.text).slice(0, 20000) : null,
    item?.old ? String(item.old).slice(0, 20000) : null, sourceLink(src, item?.no), extra.effective_date || src.effective_date || null, JSON.stringify(ai), start, ctx.today(), nowIso());
  return Number(r.lastInsertRowid);
}

const KIND_AR = { initial: "مقارنة أولى", upload: "ملف مرفوع", added: "مادة جديدة", changed: "مادة معدلة", removed: "مادة ملغاة", summary: "مراجعة" };
function announce(ctx, src, ids) {
  if (!ids.length) return;
  const { db } = ctx;
  const people = [...adminUsers(db), ...hrUsers(db), ...ceoUsers(db), advisorUser(db)];
  const one = ids.length === 1;
  notify(ctx, people, {
    title_ar: `تنبيه قانوني: ${src.name.split(" · ")[0]}`, title_en: `Law alert: ${src.name.split(" · ").pop()}`,
    body_ar: one ? "تغيير أو تعارض يحتاج مراجعة: المستشار القانوني ثم الموارد البشرية ثم الرئيس التنفيذي. تحليل بالذكاء الاصطناعي — يُؤكد مع المستشار القانوني." : `${ids.length} تنبيهات تحتاج مراجعة. تحليل بالذكاء الاصطناعي — يُؤكد مع المستشار القانوني.`,
    body_en: one ? "A change or conflict to review: legal advisor, then HR, then the CEO. AI analysis — confirm with legal advisor." : `${ids.length} alerts to review. AI analysis — confirm with legal advisor.`,
    link: one ? `#/law/${ids[0]}` : "#/law", group: "other",
  });
}

/** A source's text arrived (a check, a new source or an upload): store the version, compare, raise alerts.
 * first: compare the whole text with the company rules (only articles in conflict become alerts). */
async function takeVersion(ctx, src, articles, { fileId = null, kind = null } = {}) {
  const { db } = ctx;
  const prev = lastVersion(db, src.id);
  if (prev && prev.hash === articlesHash(articles)) return { changed: false, alerts: [] };
  const versionId = addVersion(db, src.id, articles, fileId);
  const snapshot = policySnapshot(db);
  let items, whole = false;
  if (!prev) { items = articles.map((a) => ({ kind: kind || "initial", ...a })); whole = true; }
  else items = diffArticles(J(prev.articles, []), articles);
  if (!items.length) return { changed: true, alerts: [] };
  const res = await analyse(ctx, src, items, snapshot);
  const ids = [];
  for (const it of items) {
    const r = res.byNo.get(it.no);
    const conflicts = r ? checkConflicts(db, snapshot, r.conflicts, src, it.no) : [];
    // a first look only raises what conflicts; a change is always raised (with or without a conflict)
    if (whole && !conflicts.length) continue;
    ids.push(createAlert(ctx, src, versionId, it.kind, it, { available: res.available, error: res.error || null, summary_ar: r?.summary_ar || "", summary_en: r?.summary_en || "", conflicts },
      { effective_date: r && isIsoDate(r.effective_date) ? r.effective_date : null }));
  }
  // the whole text could not be compared (AI off or failed): one alert so it is looked at by people
  if (whole && !res.available) ids.push(createAlert(ctx, src, versionId, "summary", { no: null, title: src.name, text: `${articles.length} articles saved as the baseline.` },
    { available: false, error: res.error, summary_ar: "تعذر تحليل النص بالذكاء الاصطناعي — تُراجع المقارنة يدوياً مع المستشار القانوني.", summary_en: "The text could not be analysed by AI — review it manually with the legal advisor.", conflicts: [] }));
  announce(ctx, src, ids);
  return { changed: true, alerts: ids };
}

/** Check one link source (and the decisions its page links to). scheduled: a failure counts toward "2 weeks in a row". */
export async function checkSource(ctx, src, { scheduled = false, depth = 0 } = {}) {
  const { db } = ctx;
  let parsed;
  try {
    const html = await fetchPage(ctx, src.url);
    parsed = parseLawHtml(html, src.url);
    if (!parsed.articles.length) throw new Error("no articles found on the page");
  } catch (e) {
    const fails = scheduled ? src.fail_weeks + 1 : src.fail_weeks;
    db.prepare("UPDATE law_sources SET last_check_at=?, last_error=?, fail_weeks=? WHERE id=?").run(nowIso(), String(e.message || e).slice(0, 300), fails, src.id);
    if (fails >= 2 && !src.unreachable_alerted) {
      db.prepare("UPDATE law_sources SET unreachable_alerted=1 WHERE id=?").run(src.id);
      notify(ctx, adminUsers(db), { title_ar: "تعذر الوصول إلى مصدر قانوني", title_en: "A law source can't be reached",
        body_ar: `${src.name}: تعذر الوصول إليه أسبوعين متتاليين (${String(e.message || "").slice(0, 120)}). تحقق من الرابط في الإعدادات › القوانين واللوائح.`,
        body_en: `${src.name}: not reachable 2 weeks in a row (${String(e.message || "").slice(0, 120)}). Check the link in Settings › Laws & regulations.`, link: "#/settings/law", group: "other" });
    }
    return { ok: false, error: String(e.message || e), alerts: [] };
  }
  db.prepare("UPDATE law_sources SET last_check_at=?, last_ok_at=?, last_error=NULL, fail_weeks=0, unreachable_alerted=0 WHERE id=?").run(nowIso(), nowIso(), src.id);
  const r = await takeVersion(ctx, src, parsed.articles);
  // amendments and ministerial decisions linked from the page are followed as their own sources
  const added = [];
  if (depth === 0) {
    for (const l of parsed.links) {
      if (db.prepare("SELECT 1 FROM law_sources WHERE url=?").get(l.url)) continue;
      const id = insertSource(db, { name: l.name, kind: "link", doc_type: "decision", url: l.url, parent_id: src.id }, null);
      added.push(id);
      const child = db.prepare("SELECT * FROM law_sources WHERE id=?").get(id);
      const c = await checkSource(ctx, child, { scheduled, depth: 1 });
      r.alerts.push(...c.alerts);
    }
  }
  return { ok: true, changed: r.changed, alerts: r.alerts, children: added };
}

/** The weekly check is due: Sunday morning, or a missed one (more than 7 days since the last weekly check). */
export function weeklyDue(db, today) {
  const last = getSetting(db, "law_last_weekly", null);
  if (last && addDays(last, 7) > today) return false;
  return new Date(`${today}T00:00:00Z`).getUTCDay() === 0 || (!!last && addDays(last, 7) < today);
}
/** The weekly check (and "Check now"): every active link source. */
export async function runLawCheck(ctx, { scheduled = false } = {}) {
  const { db } = ctx;
  const out = [];
  for (const src of db.prepare("SELECT * FROM law_sources WHERE kind='link' AND active=1 ORDER BY id").all()) {
    const fresh = db.prepare("SELECT * FROM law_sources WHERE id=?").get(src.id);
    out.push({ id: src.id, ...(await checkSource(ctx, fresh, { scheduled })) });
  }
  setSetting(db, "law_last_check", nowIso());
  if (scheduled) setSetting(db, "law_last_weekly", ctx.today());
  return out;
}

/** Remind whoever holds an alert when it has waited more than 3 working days (again every 3 working days). */
export function runLawReminders(ctx, today) {
  const { db } = ctx;
  let n = 0;
  for (const a of db.prepare(`SELECT id,status,holder_since,last_reminded FROM law_alerts WHERE status IN (${OPEN.map(() => "?").join(",")})`).all(...OPEN)) {
    if (workingDaysBetween(db, a.holder_since, today) <= 3) continue;
    if (a.last_reminded && workingDaysBetween(db, a.last_reminded, today) < 3) continue;
    db.prepare("UPDATE law_alerts SET last_reminded=? WHERE id=?").run(today, a.id);
    notify(ctx, holders(db, a.status), { title_ar: "تذكير: تنبيه قانوني بانتظارك", title_en: "Reminder: a law alert is waiting for you",
      body_ar: "مضى أكثر من 3 أيام عمل على التنبيه دون إجراء.", body_en: "This alert has waited more than 3 working days.", link: `#/law/${a.id}`, action: true, ref: `law:${a.id}`, group: "other" });
    n++;
  }
  return n;
}

function insertSource(db, s, userId) {
  const r = db.prepare(`INSERT INTO law_sources(name,kind,doc_type,number,issued_date,effective_date,url,parent_id,active,fail_weeks,unreachable_alerted,created_by,created_at)
    VALUES(?,?,?,?,?,?,?,?,1,0,0,?,?)`).run(s.name, s.kind, s.doc_type, s.number || null, s.issued_date || null, s.effective_date || null, s.url || null, s.parent_id || null, userId, nowIso());
  return Number(r.lastInsertRowid);
}
/** The two laws to start with (once, on a new or upgraded database). */
export function seedLawSources(db) {
  if (getSetting(db, "law_seeded", false)) return;
  for (const s of LAW_SEED) if (!db.prepare("SELECT 1 FROM law_sources WHERE url=?").get(s.url)) insertSource(db, { ...s, kind: "link" }, null);
  setSetting(db, "law_seeded", true);
}

// ---------- the approval path ----------
function stepRow(db, alertId, step, userId, action, b = {}) {
  db.prepare("INSERT INTO law_steps(alert_id,step,user_id,action,comment,file_id,proposed,effective_date,at) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(alertId, step, userId, action, b.comment || null, b.file_id || null, b.proposed ? JSON.stringify(b.proposed) : null, b.effective_date || null, nowIso());
}
function moveTo(ctx, a, status, actorId, why) {
  const { db } = ctx;
  db.prepare("UPDATE law_alerts SET status=?, holder_since=?, last_reminded=NULL, updated_at=? WHERE id=?").run(status, ctx.today(), nowIso(), a.id);
  db.prepare("UPDATE notifications SET done_at=?, read_at=coalesce(read_at,?) WHERE ref=? AND done_at IS NULL").run(nowIso(), nowIso(), `law:${a.id}`);
  const to = holders(db, status).filter((u) => u !== actorId);
  if (!to.length) return;
  const STEP = { advisor: ["رأي المستشار القانوني", "the legal advisor's opinion"], hr: ["أثر التغيير والتغيير المقترح", "impact and proposed change"], ceo: ["القرار", "a decision"], needs_update: ["تحديث النظام", "a system update"] };
  if (!STEP[status]) return;
  notify(ctx, to, { title_ar: `تنبيه قانوني بانتظار ${STEP[status][0]}`, title_en: `Law alert waiting for ${STEP[status][1]}`,
    body_ar: why?.ar || "افتح التنبيه لترى ما تغير والآراء السابقة.", body_en: why?.en || "Open the alert to see what changed and the earlier opinions.", link: `#/law/${a.id}`, action: true, ref: `law:${a.id}`, group: "other" });
}

/** The changes the CEO approves: HR's proposal, else the AI's targets. */
function changesOf(db, a) {
  const hr = db.prepare("SELECT proposed FROM law_steps WHERE alert_id=? AND action='impact' ORDER BY id DESC LIMIT 1").get(a.id);
  const p = hr && J(hr.proposed, null);
  const list = p && Array.isArray(p.changes) ? p.changes : (J(a.ai, {}).conflicts || []).filter((c) => c.target).map((c) => c.target);
  return list.map((c) => ({ setting: c.setting, value: c.value, from: SETTING_APPLY[c.setting] ? SETTING_APPLY[c.setting].get(db) : null }));
}
const codeRules = (a) => (J(a.ai, {}).conflicts || []).filter((c) => c.code_rule);

export async function takeStep(ctx, req, a, b) {
  const { db } = ctx;
  const uid = req.sess.user.id, r = lawRole(db, req.sess), act = String(b.action || "");
  const comment = String(b.comment || "").trim().slice(0, 4000);
  const fileId = b.file_id ? Number(b.file_id) : null;
  if (fileId && !db.prepare("SELECT 1 FROM law_files WHERE id=? AND uploaded_by=?").get(fileId, uid)) throw new HttpError(400, "invalid", "unknown file");
  const deny = () => { throw new HttpError(403, "forbidden", "This step isn't yours"); };
  const needComment = (m) => { if (!comment) throw Object.assign(new HttpError(400, "invalid", m), { field: "comment" }); };
  const before = a.status;
  if (a.status === "advisor") {
    const asHr = !r.advisor && r.hr && advisorAway(db, ctx.today());
    if (!r.advisor && !asHr) deny();
    if (!["opinion", "no_conflict"].includes(act)) throw new HttpError(400, "invalid", "unknown action");
    needComment("Write your opinion");
    stepRow(db, a.id, "advisor", uid, act, { comment, file_id: fileId });
    moveTo(ctx, a, "hr", uid);
    if (asHr) { const adv = advisorUser(db); if (adv) notify(ctx, [adv], { title_ar: "أخذت الموارد البشرية خطوة المستشار القانوني", title_en: "HR took the legal advisor's step", body_ar: "كنت في إجازة؛ يمكنك الاطلاع على الرأي المسجل.", body_en: "You were on leave; you can read the opinion recorded.", link: `#/law/${a.id}`, group: "other" }); }
  } else if (a.status === "hr") {
    if (!r.hr) deny();
    if (act === "impact") {
      needComment("Write the impact on staff and current policy");
      const eff = b.effective_date || null;
      if (eff && !isIsoDate(eff)) throw Object.assign(new HttpError(400, "invalid", "The effective date must be a date"), { field: "effective_date" });
      const changes = Array.isArray(b.changes) ? b.changes : null;
      if (changes) for (const c of changes) if (!c || !canApply(c.setting, c.value, db)) throw Object.assign(new HttpError(400, "invalid", `This setting or value can't be applied: ${c && c.setting}`), { field: "changes" });
      stepRow(db, a.id, "hr", uid, "impact", { comment, file_id: fileId, effective_date: eff, proposed: { text: String(b.proposed_text || "").slice(0, 4000), changes } });
      if (eff) db.prepare("UPDATE law_alerts SET effective_date=? WHERE id=?").run(eff, a.id);
      moveTo(ctx, a, "ceo", uid);
    } else if (act === "ignore") {
      needComment("A reason is required to ignore an alert");
      stepRow(db, a.id, "hr", uid, "ignore", { comment });
      moveTo(ctx, a, "ignored", uid);
    } else if (act === "return") {
      needComment("Write why it is returned");
      if (!advisorUser(db)) throw new HttpError(409, "no_advisor", "No legal advisor is set in Settings › Laws & regulations");
      stepRow(db, a.id, "hr", uid, "return", { comment });
      moveTo(ctx, a, "advisor", uid, { ar: `أُعيد إليك: ${comment.slice(0, 200)}`, en: `Returned to you: ${comment.slice(0, 200)}` });
    } else throw new HttpError(400, "invalid", "unknown action");
  } else if (a.status === "ceo") {
    if (!r.ceo) deny();
    if (act === "approve") {
      const changes = changesOf(db, a), code = codeRules(a);
      for (const c of changes) if (!canApply(c.setting, c.value, db)) throw new HttpError(409, "cannot_apply", `The setting ${c.setting} can no longer take ${JSON.stringify(c.value)}`);
      tx(db, () => {
        stepRow(db, a.id, "ceo", uid, "approve", { comment });
        for (const c of changes) {
          SETTING_APPLY[c.setting].set(db, c.value);
          audit(db, uid, "law.apply", "settings", c.setting, { [c.setting]: c.from }, { [c.setting]: c.value, law_alert: a.id });
          stepRow(db, a.id, "ceo", uid, "applied", { comment: `${c.setting}: ${JSON.stringify(c.from)} → ${JSON.stringify(c.value)}`, proposed: c });
        }
        audit(db, uid, "law.approve", "law_alert", a.id, { status: "ceo" }, { status: code.length ? "needs_update" : "done", applied: changes.length });
      });
      if (code.length) {
        moveTo(ctx, a, "needs_update", uid, { ar: "اعتمد الرئيس التنفيذي التغيير — يحتاج تحديثاً في النظام. نص الطلب جاهز في التنبيه.", en: "The CEO approved the change — it needs a system update. The order text is ready in the alert." });
      } else moveTo(ctx, a, "done", uid);
    } else if (act === "reject") {
      needComment("A reason is required to reject");
      stepRow(db, a.id, "ceo", uid, "reject", { comment });
      moveTo(ctx, a, "rejected", uid);
    } else if (act === "return") {
      needComment("Write why it is returned");
      stepRow(db, a.id, "ceo", uid, "return", { comment });
      moveTo(ctx, a, "hr", uid, { ar: `أُعيد إليك: ${comment.slice(0, 200)}`, en: `Returned to you: ${comment.slice(0, 200)}` });
    } else throw new HttpError(400, "invalid", "unknown action");
  } else if (a.status === "needs_update") {
    if (!r.admin) deny();
    if (act !== "done") throw new HttpError(400, "invalid", "unknown action");
    stepRow(db, a.id, "admin", uid, "done", { comment });
    moveTo(ctx, a, "done", uid);
  } else throw new HttpError(409, "closed", "This alert is closed");
  audit(db, uid, `law.step.${act}`, "law_alert", a.id, { status: before }, { status: db.prepare("SELECT status FROM law_alerts WHERE id=?").get(a.id).status });
}

// ---------- views ----------
const SRC_COLS = "id,name,kind,doc_type,number,issued_date,effective_date,url,parent_id,active,last_check_at,last_ok_at,fail_weeks,last_error,created_at";
function sourceView(db, s) {
  const v = db.prepare("SELECT id,fetched_at,file_id,is_baseline,json_array_length(articles) n FROM law_versions WHERE source_id=? ORDER BY id DESC").all(s.id);
  return { ...s, active: !!s.active, unreachable: s.fail_weeks >= 2, versions: v.map((x) => ({ id: x.id, at: x.fetched_at, file_id: x.file_id, baseline: !!x.is_baseline, articles: x.n })) };
}
function alertView(ctx, a, sess) {
  const { db } = ctx;
  const src = db.prepare("SELECT id,name,doc_type,number,url FROM law_sources WHERE id=?").get(a.source_id);
  const steps = db.prepare(`SELECT s.*, coalesce(e.name_ar, u.username) name_ar, coalesce(e.name_en, u.username) name_en, f.name file_name FROM law_steps s
    LEFT JOIN users u ON u.id=s.user_id LEFT JOIN employees e ON e.id=u.employee_id LEFT JOIN law_files f ON f.id=s.file_id WHERE s.alert_id=? ORDER BY s.id`).all(a.id)
    .map((s) => ({ ...s, proposed: J(s.proposed, null) }));
  const r = lawRole(db, sess), today = ctx.today();
  const mine = (a.status === "advisor" && (r.advisor || (r.hr && advisorAway(db, today)))) || (a.status === "hr" && r.hr) || (a.status === "ceo" && r.ceo) || (a.status === "needs_update" && r.admin);
  const out = { ...a, ai: J(a.ai, {}), source: src, steps, mine, as_hr_for_advisor: a.status === "advisor" && !r.advisor && mine,
    waiting_days: OPEN.includes(a.status) ? workingDaysBetween(db, a.holder_since, today) : null };
  if (a.status === "ceo" || a.status === "needs_update" || a.status === "done") out.changes = a.status === "ceo" ? changesOf(db, a) : steps.filter((s) => s.action === "applied").map((s) => s.proposed);
  out.code_rules = codeRules(a);
  return out;
}

export function registerLawWatch(api, ctx) {
  const { db } = ctx;
  seedLawSources(db);
  // for /api/me: who sees the alerts, and how many wait for this person (they count with Approvals)
  ctx.lawSummary = (sess) => {
    const r = lawRole(db, sess);
    if (!r.view) return null;
    const st = [r.advisor || (r.hr && advisorAway(db, ctx.today())) ? "advisor" : null, r.hr ? "hr" : null, r.ceo ? "ceo" : null, r.admin ? "needs_update" : null].filter(Boolean);
    const mine = st.length ? db.prepare(`SELECT count(*) n FROM law_alerts WHERE status IN (${st.map(() => "?").join(",")})`).get(...st).n : 0;
    return { view: true, settings: r.settings, mine };
  };
  const needAdmin = (req) => { if (req.sess.user.role !== "admin") throw new HttpError(403, "forbidden", "Only the system Admin can change this"); };
  const getSrc = (id) => { const s = db.prepare(`SELECT ${SRC_COLS},fail_weeks,unreachable_alerted FROM law_sources WHERE id=?`).get(Number(id)); if (!s) throw new HttpError(404, "not_found", "No such source"); return s; };
  const getAlert = (id) => { const a = db.prepare("SELECT * FROM law_alerts WHERE id=?").get(Number(id)); if (!a) throw new HttpError(404, "not_found", "No such alert"); return a; };
  const bad = (field, m) => Object.assign(new HttpError(400, "invalid", m), { field });
  const cleanSource = (b, cur = {}) => {
    const s = { ...cur };
    if ("name" in b) { s.name = String(b.name || "").trim().slice(0, 160); if (!s.name) throw bad("name", "Enter the name"); }
    if ("doc_type" in b) { if (!DOC_TYPES.includes(b.doc_type)) throw bad("doc_type", "Type: law, decision or regulation"); s.doc_type = b.doc_type; }
    if ("number" in b) s.number = String(b.number || "").trim().slice(0, 40) || null;
    for (const k of ["issued_date", "effective_date"]) if (k in b) { if (b[k] && !isIsoDate(b[k])) throw bad(k, "must be a date"); s[k] = b[k] || null; }
    if ("url" in b && b.url) {
      let u; try { u = new URL(String(b.url).trim()); } catch { throw bad("url", "Enter a full link (https://…)"); }
      if (!/^https?:$/.test(u.protocol)) throw bad("url", "Enter a full link (https://…)");
      s.url = u.href;
    }
    if ("active" in b) s.active = b.active ? 1 : 0;
    return s;
  };

  api.get("/api/law/status", (req, res) => {
    const r = needView(db, req.sess);
    const open = db.prepare(`SELECT count(*) n FROM law_alerts WHERE status IN (${OPEN.map(() => "?").join(",")})`).get(...OPEN).n;
    const out = { role: r, last_check: getSetting(db, "law_last_check", null), open };
    if (r.settings) {
      const emp = getSetting(db, "law_advisor_employee_id", null);
      out.advisor = emp ? db.prepare("SELECT id,name_ar,name_en FROM employees WHERE id=?").get(Number(emp)) || null : null;
      out.advisor_has_login = !!advisorUser(db);
      out.unreachable = db.prepare("SELECT id,name FROM law_sources WHERE active=1 AND fail_weeks>=2").all();
      out.ai = !!aiActive(ctx);
    }
    send(req, res, 200, out);
  });
  api.put("/api/law/advisor", async (req, res) => {
    needAdmin(req);
    const b = await readJson(req), id = b.employee_id === null || b.employee_id === "" ? null : Number(b.employee_id);
    if (id !== null && !db.prepare("SELECT 1 FROM employees WHERE id=?").get(id)) throw bad("employee_id", "unknown employee");
    if (id !== null && !userOfEmp(db, id)) throw bad("employee_id", "This person has no portal login");
    const was = getSetting(db, "law_advisor_employee_id", null);
    setSetting(db, "law_advisor_employee_id", id);
    audit(db, req.sess.user.id, "law.advisor", "settings", "law_advisor_employee_id", { employee_id: was }, { employee_id: id });
    send(req, res, 200, { ok: true });
  });
  api.get("/api/law/sources", (req, res) => {
    if (!lawRole(db, req.sess).settings) throw new HttpError(403, "forbidden", "You do not have permission for this");
    send(req, res, 200, { sources: db.prepare(`SELECT ${SRC_COLS} FROM law_sources ORDER BY coalesce(parent_id,id), id`).all().map((s) => sourceView(db, s)) });
  });
  // add a link: its text is read now and compared once with the company rules
  api.post("/api/law/sources", async (req, res) => {
    needAdmin(req);
    const b = await readJson(req);
    const s = cleanSource({ doc_type: "law", ...b });
    if (!s.name) throw bad("name", "Enter the name");
    if (!s.url) throw bad("url", "Enter the link, or upload a file");
    if (db.prepare("SELECT 1 FROM law_sources WHERE url=?").get(s.url)) throw bad("url", "This link is already a source");
    const id = insertSource(db, { ...s, kind: "link" }, req.sess.user.id);
    audit(db, req.sess.user.id, "law.source.add", "law_source", id, null, s);
    const r = await checkSource(ctx, getSrc(id));
    send(req, res, 201, { source: sourceView(db, db.prepare(`SELECT ${SRC_COLS} FROM law_sources WHERE id=?`).get(id)), check: r });
  });
  // add a file source: ?name=&doc_type=&number=&issued_date=&effective_date= ; the body is the PDF or Word file
  api.post("/api/law/sources/file", async (req, res) => {
    needAdmin(req);
    const q = Object.fromEntries(["name", "doc_type", "number", "issued_date", "effective_date"].filter((k) => req.query.get(k) !== null).map((k) => [k, req.query.get(k)]));
    const s = cleanSource({ doc_type: "law", ...q });
    if (!s.name) throw bad("name", "Enter the name");
    const { mime, buf } = await readUpload(req);
    const arts = await fileArticles(mime, buf);
    const id = insertSource(db, { ...s, kind: "file" }, req.sess.user.id);
    const fid = saveFile(ctx, req.sess.user.id, req.query.get("file_name") || `${s.name}.${MIMES[mime]}`, mime, buf);
    audit(db, req.sess.user.id, "law.source.add", "law_source", id, null, { ...s, kind: "file", articles: arts.length });
    const r = await takeVersion(ctx, getSrc(id), arts, { fileId: fid, kind: "upload" });
    send(req, res, 201, { source: sourceView(db, db.prepare(`SELECT ${SRC_COLS} FROM law_sources WHERE id=?`).get(id)), alerts: r.alerts, articles: arts.length });
  });
  // a newer version of a source as a file: compared with the last version, only what changed is analysed
  api.post("/api/law/sources/:id/upload", async (req, res) => {
    needAdmin(req);
    const src = getSrc(req.params.id);
    const { mime, buf } = await readUpload(req);
    const arts = await fileArticles(mime, buf);
    const fid = saveFile(ctx, req.sess.user.id, req.query.get("file_name") || `${src.name}.${MIMES[mime]}`, mime, buf);
    const r = await takeVersion(ctx, src, arts, { fileId: fid, kind: "upload" });
    audit(db, req.sess.user.id, "law.source.version", "law_source", src.id, null, { articles: arts.length, changed: r.changed });
    send(req, res, 200, { changed: r.changed, alerts: r.alerts, articles: arts.length });
  });
  api.put("/api/law/sources/:id", async (req, res) => {
    needAdmin(req);
    const cur = getSrc(req.params.id), b = await readJson(req);
    if ("url" in b && cur.kind !== "link") throw bad("url", "A file source has no link");
    const s = cleanSource(b, cur);
    db.prepare("UPDATE law_sources SET name=?,doc_type=?,number=?,issued_date=?,effective_date=?,url=?,active=? WHERE id=?").run(s.name, s.doc_type, s.number, s.issued_date, s.effective_date, s.url, s.active, cur.id);
    audit(db, req.sess.user.id, "law.source.edit", "law_source", cur.id, cur, s);
    send(req, res, 200, { source: sourceView(db, db.prepare(`SELECT ${SRC_COLS} FROM law_sources WHERE id=?`).get(cur.id)) });
  });
  api.post("/api/law/check", async (req, res) => {
    needAdmin(req);
    const id = req.query.get("source");
    const out = id ? [{ id: Number(id), ...(await checkSource(ctx, getSrc(id))) }] : await runLawCheck(ctx);
    if (id) setSetting(db, "law_last_check", nowIso());
    audit(db, req.sess.user.id, "law.check", "law_source", id || null, null, { sources: out.length, alerts: out.reduce((n, r) => n + r.alerts.length, 0) });
    send(req, res, 200, { results: out, last_check: getSetting(db, "law_last_check", null) });
  });
  api.get("/api/law/versions/:id", (req, res) => {
    if (!lawRole(db, req.sess).settings) throw new HttpError(403, "forbidden", "You do not have permission for this");
    const v = db.prepare("SELECT * FROM law_versions WHERE id=?").get(Number(req.params.id));
    if (!v) throw new HttpError(404, "not_found", "No such version");
    send(req, res, 200, { version: { ...v, articles: J(v.articles, []) } });
  });

  api.get("/api/law/alerts", (req, res) => {
    const r = needView(db, req.sess);
    let rows = db.prepare(`SELECT a.id,a.kind,a.status,a.article_no,a.article_title,a.effective_date,a.created_at,a.holder_since,a.ai,s.name source_name,s.number source_number
      FROM law_alerts a JOIN law_sources s ON s.id=a.source_id ORDER BY a.id DESC LIMIT 500`).all();
    const today = ctx.today(), away = r.hr && advisorAway(db, today);
    rows = rows.map((a) => {
      const ai = J(a.ai, {});
      const mine = (a.status === "advisor" && (r.advisor || away)) || (a.status === "hr" && r.hr) || (a.status === "ceo" && r.ceo) || (a.status === "needs_update" && r.admin);
      return { ...a, ai: undefined, conflicts: (ai.conflicts || []).length, ai_available: !!ai.available, mine,
        waiting_days: OPEN.includes(a.status) ? workingDaysBetween(db, a.holder_since, today) : null };
    });
    if (req.query.get("mine")) rows = rows.filter((a) => a.mine);
    send(req, res, 200, { alerts: rows });
  });
  api.get("/api/law/alerts/:id", (req, res) => { needView(db, req.sess); send(req, res, 200, { alert: alertView(ctx, getAlert(req.params.id), req.sess) }); });
  api.post("/api/law/alerts/:id/step", async (req, res) => {
    needView(db, req.sess);
    const a = getAlert(req.params.id), b = await readJson(req);
    await takeStep(ctx, req, a, b);
    send(req, res, 200, { alert: alertView(ctx, getAlert(a.id), req.sess) });
  });
  // a file with an opinion (PDF or Word), then sent with the step as file_id
  api.post("/api/law/files", async (req, res) => {
    needView(db, req.sess);
    const { mime, buf } = await readUpload(req);
    const id = saveFile(ctx, req.sess.user.id, req.query.get("name") || `opinion.${MIMES[mime]}`, mime, buf);
    send(req, res, 201, { file: { id, name: db.prepare("SELECT name FROM law_files WHERE id=?").get(id).name } });
  });
  api.get("/api/law/files/:id", (req, res) => {
    needView(db, req.sess);
    const f = db.prepare("SELECT * FROM law_files WHERE id=?").get(Number(req.params.id));
    if (!f) throw new HttpError(404, "not_found", "No such file");
    const buf = fs.readFileSync(path.join(lawDir(ctx), String(f.id)));
    sendRaw(req, res, 200, buf, f.mime, { "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}` });
  });
}
