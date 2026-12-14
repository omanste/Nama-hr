/* Job vacancies (الوظائف الشاغرة) and the public application link.
 *
 *  - HR: a vacancy has a title (from the job titles list, editable), a department, the number needed, the description and
 *    the qualifications in Arabic and English (auto-translated, HR confirms), a closing date, optional questions, and a
 *    status: draft → open → closed. Candidates are linked to an open vacancy; each vacancy shows its applicants by stage.
 *    It closes by itself when the number needed is hired or the closing date has passed; HR can reopen it.
 *  - Public: an open vacancy has a link (/#/apply/<token>) and a QR code. The applicant fills in their own details,
 *    uploads the CV and the civil ID or passport (read automatically; the applicant checks it), answers the questions and
 *    accepts the privacy notice. Protected by reCAPTCHA (keys in Settings › Recruitment, never in the repository), limits
 *    per IP and per mobile, file type and size limits and a duplicate check. Nothing about other applicants or the
 *    company's internal data is shown. The application arrives as a new candidate (source «Public link») and HR is told.
 *  - Public: the careers page (/#/careers, one fixed link and QR code, on/off in Settings › Recruitment) lists every vacancy
 *    still taking applications, newest first — title, department, closing date, number needed and the link to apply. Nothing
 *    internal: no applicant counts, names, salaries or notes. Applying goes through the application page above. */
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { tx, nowIso } from "./db.mjs";
import { send, sendRaw, readJson, readBody, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { notify, hrTeam } from "./notify.mjs";
import { cleanPhone } from "./phone.mjs";
import { cleanEmail, EMAIL_RE } from "./employees.mjs";
import { unseal } from "./ai.mjs";
import { defaultCompany } from "./companies.mjs";
import { ipOf } from "./auth.mjs";
import { recSettings, needHr, storeRecFile, removeRecFile, readRecFile, STATUSES } from "./recruitment.mjs";

const QR = createRequire(import.meta.url)("qrcode");
export const V_STATUSES = ["draft", "open", "closed"];
const bad = (field, message, code = "invalid") => Object.assign(new HttpError(400, code, message), { field });
const str = (v, max = 200) => { const s = String(v ?? "").trim(); return s ? s.slice(0, max) : null; };
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) && !Number.isNaN(Date.parse(v));
const origin = (ctx, req) => (ctx.env.PUBLIC_URL || `${String(req.headers["x-forwarded-proto"] || "http").split(",")[0]}://${req.headers.host}`).replace(/\/$/, "");
export const applyLink = (ctx, req, v) => (v.token ? `${origin(ctx, req)}/#/apply/${v.token}` : null);
export const careersLink = (ctx, req) => `${origin(ctx, req)}/#/careers`;

// files the applicant may upload: the CV (PDF, Word or a photo) and the civil ID / passport (PDF or a photo), 10 MB each
const IMG = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const CV_TYPES = [...IMG, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/msword"];
export const APPLY_MAX = 10 * 1024 * 1024;
const UPLOAD_HOURS = 2;

// ---------- limits per IP and per mobile (in memory; a restart clears them) ----------
const hits = new Map();
/** Count one more for this key; true when it is over max within the window. */
export function overLimit(key, max, ms, now = Date.now()) {
  const list = (hits.get(key) || []).filter((t) => now - t < ms);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) for (const [k, l] of hits) if (!l.some((t) => now - t < 24 * 3600e3)) hits.delete(k);
  return list.length > max;
}
export const resetLimits = () => hits.clear();
const tooMany = () => new HttpError(429, "too_many", "Too many attempts. Please try again later.");

/** Close the open vacancies whose closing date has passed or whose number needed is hired. */
export function closeDue(ctx) {
  const { db } = ctx, today = ctx.today();
  const open = db.prepare("SELECT v.id, v.closes_on, v.needed, (SELECT COUNT(*) FROM rec_candidates c WHERE c.vacancy_id=v.id AND c.status='hired') hired FROM rec_vacancies v WHERE v.status='open'").all();
  for (const v of open) {
    const why = v.hired >= v.needed ? "hired" : v.closes_on && v.closes_on < today ? "date" : null;
    if (!why) continue;
    tx(db, () => {
      db.prepare("UPDATE rec_vacancies SET status='closed', closed_reason=?, closed_at=?, updated_at=? WHERE id=?").run(why, nowIso(), nowIso(), v.id);
      audit(db, null, "vacancy.auto_close", "vacancy", v.id, { status: "open" }, { status: "closed", reason: why });
    });
  }
}

/** The vacancy is still taking applications: open, and the closing date not passed. */
const takesApplications = (ctx, v) => v && v.status === "open" && (!v.closes_on || v.closes_on >= ctx.today());

/** reCAPTCHA v2 (the checkbox): Google checks the token with the secret. Without keys saved the form works without it. */
async function googleVerify(secret, response, ip) {
  const body = new URLSearchParams({ secret, response: String(response || ""), remoteip: ip || "" });
  const r = await fetch("https://www.google.com/recaptcha/api/siteverify", { method: "POST", body, signal: AbortSignal.timeout(8000) });
  const j = await r.json().catch(() => ({}));
  return !!j.success;
}

export function registerVacancies(api, ctx) {
  const { db } = ctx;
  const verifyCaptcha = (secret, response, ip) => (ctx.recaptchaVerify || googleVerify)(secret, response, ip);

  const getVacancy = (id) => {
    const v = db.prepare("SELECT * FROM rec_vacancies WHERE id=?").get(Number(id));
    if (!v) throw new HttpError(404, "not_found", "Vacancy not found");
    return v;
  };
  const counts = (id) => Object.fromEntries(db.prepare("SELECT status, COUNT(*) n FROM rec_candidates WHERE vacancy_id=? GROUP BY status").all(id).map((r) => [r.status, r.n]));
  const view = (req, v) => {
    const dept = v.department_id ? db.prepare("SELECT name_ar, name_en FROM departments WHERE id=?").get(v.department_id) : null;
    const c = counts(v.id);
    return { ...v, questions: parse(v.questions, []), dept_ar: dept && dept.name_ar, dept_en: dept && dept.name_en,
      counts: c, total: Object.values(c).reduce((a, b) => a + b, 0), hired: c.hired || 0, online: db.prepare("SELECT COUNT(*) n FROM rec_candidates WHERE vacancy_id=? AND online=1").get(v.id).n,
      link: v.status === "open" ? applyLink(ctx, req, v) : null };
  };

  /** The form's fields, checked. Each error names its field. */
  const cleanVacancy = (b, cur = null) => {
    const out = {};
    for (const [k, max] of [["title_ar", 120], ["title_en", 120], ["desc_ar", 6000], ["desc_en", 6000], ["quals_ar", 6000], ["quals_en", 6000]]) if (k in b) out[k] = str(b[k], max);
    if ("job_id" in b) {
      out.job_id = b.job_id ? Number(b.job_id) : null;
      if (out.job_id && !db.prepare("SELECT 1 FROM job_descriptions WHERE id=?").get(out.job_id)) throw bad("job_id", "Choose the job");
    }
    if ("department_id" in b) {
      out.department_id = b.department_id ? Number(b.department_id) : null;
      if (out.department_id && !db.prepare("SELECT 1 FROM departments WHERE id=?").get(out.department_id)) throw bad("department_id", "Choose the department");
    }
    if ("needed" in b) { const n = Number(b.needed); if (!(Number.isInteger(n) && n >= 1 && n <= 500)) throw bad("needed", "Enter the number needed (1 or more)", "required"); out.needed = n; }
    if ("closes_on" in b) { if (b.closes_on && !isDate(b.closes_on)) throw bad("closes_on", "Check the closing date"); out.closes_on = b.closes_on || null; }
    if ("questions" in b) {
      const qs = (Array.isArray(b.questions) ? b.questions : []).map((q, i) => ({ id: String(q.id || `q${i + 1}`).replace(/[^a-z0-9_]/gi, "").slice(0, 12) || `q${i + 1}`, ar: str(q.ar, 300), en: str(q.en, 300), required: !!q.required }))
        .filter((q) => q.ar || q.en).slice(0, 10);
      if (new Set(qs.map((q) => q.id)).size !== qs.length) qs.forEach((q, i) => { q.id = `q${i + 1}`; });
      out.questions = JSON.stringify(qs);
    }
    if ("status" in b) { if (!V_STATUSES.includes(b.status)) throw bad("status", "Choose the status"); out.status = b.status; }
    const m = { ...(cur || {}), ...out };
    if (!m.job_id && !m.title_ar && !m.title_en) throw bad("job_id", "Choose the job", "required");
    if (!m.title_ar && !m.title_en) throw bad("title_ar", "Enter the job title", "required");
    if (!m.needed) throw bad("needed", "Enter the number needed (1 or more)", "required");
    if (!m.closes_on) throw bad("closes_on", "Choose the closing date", "required");
    if (m.status === "open") {
      if (!m.desc_ar && !m.desc_en) throw bad("desc_ar", "Write the job description", "required");
      if (m.closes_on < ctx.today()) throw bad("closes_on", "The closing date has passed — choose a later date", "date_passed");
    }
    return out;
  };
  const hiredOf = (id) => db.prepare("SELECT COUNT(*) n FROM rec_candidates WHERE vacancy_id=? AND status='hired'").get(id).n;

  // ---------- HR ----------
  api.get("/api/vacancies", (req, res) => {
    needHr(req.sess);
    closeDue(ctx);
    const rows = db.prepare("SELECT * FROM rec_vacancies ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, closes_on, id DESC").all();
    send(req, res, 200, { items: rows.map((v) => view(req, v)), careers: { on: recSettings(db).careers.on, link: careersLink(ctx, req) }, unlinked: db.prepare("SELECT COUNT(*) n FROM rec_candidates WHERE vacancy_id IS NULL").get().n, stages: STATUSES });
  });
  api.get("/api/vacancies/:id", (req, res) => {
    needHr(req.sess);
    closeDue(ctx);
    const v = getVacancy(req.params.id);
    const cands = db.prepare("SELECT id, name_ar, name_en, status, online, ref_no, source, created_at FROM rec_candidates WHERE vacancy_id=? ORDER BY created_at DESC").all(v.id);
    send(req, res, 200, { vacancy: view(req, v), candidates: cands });
  });
  api.post("/api/vacancies", async (req, res) => {
    needHr(req.sess);
    const b = await readJson(req);
    const v = cleanVacancy({ status: "draft", needed: 1, ...b });
    if (v.status === "closed") v.status = "draft";
    if (v.status === "open") v.token = crypto.randomBytes(12).toString("base64url");
    const cols = Object.keys(v);
    const id = tx(db, () => {
      const r = db.prepare(`INSERT INTO rec_vacancies(${cols.join(",")},created_by,created_at,updated_at) VALUES(${cols.map(() => "?").join(",")},?,?,?)`).run(...cols.map((k) => v[k]), req.sess.user.id, nowIso(), nowIso());
      audit(db, req.sess.user.id, "vacancy.create", "vacancy", Number(r.lastInsertRowid), null, { title: v.title_en || v.title_ar, status: v.status });
      return Number(r.lastInsertRowid);
    });
    send(req, res, 201, { vacancy: view(req, getVacancy(id)) });
  });
  api.put("/api/vacancies/:id", async (req, res) => {
    needHr(req.sess);
    const cur = getVacancy(req.params.id), b = await readJson(req);
    const v = cleanVacancy(b, cur);
    const to = v.status || cur.status;
    if (to === "open" && cur.status !== "open") {
      // reopening: it would close again at once when the number needed is already hired
      if (hiredOf(cur.id) >= (v.needed || cur.needed)) throw bad("needed", "The number needed is already hired — raise the number to reopen", "all_hired");
      if (!cur.token) v.token = crypto.randomBytes(12).toString("base64url");
      v.closed_reason = null; v.closed_at = null;
    }
    if (to === "closed" && cur.status !== "closed") { v.closed_reason = "manual"; v.closed_at = nowIso(); }
    const cols = Object.keys(v);
    if (cols.length) tx(db, () => {
      db.prepare(`UPDATE rec_vacancies SET ${cols.map((k) => `${k}=?`).join(",")}, updated_at=? WHERE id=?`).run(...cols.map((k) => v[k]), nowIso(), cur.id);
      audit(db, req.sess.user.id, "vacancy.update", "vacancy", cur.id, { status: cur.status }, { ...Object.fromEntries(cols.filter((k) => k !== "token").map((k) => [k, v[k]])) });
    });
    send(req, res, 200, { vacancy: view(req, getVacancy(cur.id)) });
  });
  /** The QR code of the application link (PNG, for posters and social media). */
  api.get("/api/vacancies/:id/qr.png", async (req, res) => {
    needHr(req.sess);
    const v = getVacancy(req.params.id);
    if (v.status !== "open" || !v.token) throw new HttpError(409, "not_open", "Open the vacancy to get its link");
    const png = await QR.toBuffer(applyLink(ctx, req, v), { type: "png", margin: 2, width: 720, errorCorrectionLevel: "M" });
    sendRaw(req, res, 200, png, "image/png", { "Content-Disposition": `attachment; filename="vacancy-${v.id}-qr.png"`, "Cache-Control": "private, no-store" });
  });

  /** The careers page's QR code (PNG): one fixed link for social media, the company website and posters. */
  api.get("/api/recruitment/careers-qr.png", async (req, res) => {
    needHr(req.sess);
    const png = await QR.toBuffer(careersLink(ctx, req), { type: "png", margin: 2, width: 720, errorCorrectionLevel: "M" });
    sendRaw(req, res, 200, png, "image/png", { "Content-Disposition": 'attachment; filename="careers-qr.png"', "Cache-Control": "private, no-store" });
  });

  // ---------- public: the careers page (no login) ----------
  const careersOff = () => new HttpError(404, "careers_off", "The careers page is not available");
  api.get("/api/careers", (req, res) => {
    if (overLimit(`careers:${ipOf(req)}`, 120, 60e3)) throw tooMany();
    const co = defaultCompany(db) || {};
    const company = { name_ar: co.name_ar || "", name_en: co.name_en || "", phone: co.phone || "", logo: !!co.logo_file_id };
    if (!recSettings(db).careers.on) { send(req, res, 200, { on: false, company, items: [] }); return; }
    closeDue(ctx);
    const rows = db.prepare(`SELECT v.token, v.title_ar, v.title_en, v.closes_on, v.needed, d.name_ar dept_ar, d.name_en dept_en FROM rec_vacancies v
      LEFT JOIN departments d ON d.id=v.department_id WHERE v.status='open' AND v.token IS NOT NULL AND (v.closes_on IS NULL OR v.closes_on >= ?)
      ORDER BY v.created_at DESC, v.id DESC`).all(ctx.today());
    // only what a visitor needs: no ids, no applicant counts, no salaries, no notes
    send(req, res, 200, { on: true, company, items: rows.map((v) => ({ token: v.token, title_ar: v.title_ar, title_en: v.title_en, dept_ar: v.dept_ar || null, dept_en: v.dept_en || null, closes_on: v.closes_on, needed: v.needed })) });
  });
  /** The company logo (Settings › Companies) for the careers page; none → 404 and the page shows the Nama wordmark. */
  api.get("/api/careers/logo", (req, res) => {
    const co = defaultCompany(db) || {};
    const buf = recSettings(db).careers.on && co.logo_file_id ? readRecFile(ctx, co.logo_file_id) : null;
    if (!buf) throw careersOff();
    sendRaw(req, res, 200, buf, "image/png", { "Cache-Control": "public, max-age=3600" });
  });

  // ---------- public: the application page (no login) ----------
  const byToken = (token) => {
    const t = String(token || "");
    const v = /^[\w-]{10,40}$/.test(t) ? db.prepare("SELECT * FROM rec_vacancies WHERE token=?").get(t) : null;
    if (!v || v.status === "draft") throw new HttpError(404, "not_found", "This link is not valid");
    return v;
  };
  api.get("/api/apply/:token", (req, res) => {
    closeDue(ctx);
    const v = byToken(req.params.token), co = defaultCompany(db) || {}, rc = recSettings(db).recaptcha;
    // only what the applicant needs: no counts, no other applicants, no internal ids
    send(req, res, 200, { open: takesApplications(ctx, v), title_ar: v.title_ar, title_en: v.title_en, desc_ar: v.desc_ar, desc_en: v.desc_en,
      quals_ar: v.quals_ar, quals_en: v.quals_en, closes_on: v.closes_on, questions: parse(v.questions, []).map((q) => ({ id: q.id, ar: q.ar, en: q.en, required: q.required })),
      company: { name_ar: co.name_ar || "", name_en: co.name_en || "" }, recaptcha_site_key: rc.site_key && rc.secret ? rc.site_key : null, max_mb: APPLY_MAX / 1024 / 1024 });
  });
  /** One file before submitting: kept for 2 hours under a one-time key; the civil ID / passport is read and only what
   * was read is given back to the applicant to check. */
  api.post("/api/apply/:token/file", async (req, res) => {
    const v = byToken(req.params.token);
    if (!takesApplications(ctx, v)) throw new HttpError(409, "applications_closed", "Applications are closed");
    if (overLimit(`file:${ipOf(req)}`, 30, 3600e3)) throw tooMany();
    const kind = ["cv", "civil_id", "passport"].includes(req.query.get("kind")) ? req.query.get("kind") : null;
    if (!kind) throw bad("kind", "Choose the file");
    const mime = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!(kind === "cv" ? CV_TYPES : IMG).includes(mime)) throw Object.assign(new HttpError(415, "unsupported_type", kind === "cv" ? "PDF, Word, JPG, PNG or WebP only" : "PDF, JPG, PNG or WebP only"), { field: kind === "cv" ? "cv" : "id_doc" });
    // too large: said before reading it (the browser also checks the size first)
    if (Number(req.headers["content-length"]) > APPLY_MAX) { req.resume(); throw Object.assign(new HttpError(413, "too_large", "The file is larger than 10 MB"), { field: kind === "cv" ? "cv" : "id_doc" }); }
    let buf;
    try { buf = await readBody(req, APPLY_MAX); } catch (e) { throw Object.assign(new HttpError(413, "too_large", "The file is larger than 10 MB"), { field: kind === "cv" ? "cv" : "id_doc" }); }
    if (!buf.length) throw bad(kind === "cv" ? "cv" : "id_doc", "The file is empty", "empty_file");
    // the uploads nobody submitted are deleted after 2 hours
    for (const f of db.prepare("SELECT id FROM rec_files WHERE candidate_id IS NULL AND upload_key IS NOT NULL AND upload_expires < ?").all(nowIso())) removeRecFile(ctx, f.id);
    const key = crypto.randomBytes(18).toString("base64url");
    const f = storeRecFile(ctx, { buf, mime, name: String(req.query.get("name") || kind).slice(0, 100), kind });
    db.prepare("UPDATE rec_files SET upload_key=?, upload_expires=? WHERE id=?").run(key, new Date(Date.now() + UPLOAD_HOURS * 3600e3).toISOString(), f.id);
    let found = {};
    if (kind !== "cv" && ctx.readIdBuffer) {
      try {
        const read = await ctx.readIdBuffer(buf, mime, kind);
        const allow = kind === "civil_id" ? ["name_ar", "name_en", "civil_id", "nationality", "dob"] : ["passport_no", "nationality", "dob", "name_en"];
        found = read ? Object.fromEntries(Object.entries(read).filter(([k, val]) => allow.includes(k) && val).map(([k, val]) => [k, String(val).slice(0, 120)])) : {};
      } catch (e) { console.error(`apply: the ID could not be read (${e.code || e.message})`); }
    }
    send(req, res, 201, { key, name: f.name, kind, found });
  });
  api.post("/api/apply/:token", async (req, res) => {
    closeDue(ctx);
    const v = byToken(req.params.token);
    if (!takesApplications(ctx, v)) throw new HttpError(409, "applications_closed", "Applications are closed");
    const ip = ipOf(req);
    if (overLimit(`apply:${ip}`, 10, 3600e3)) throw tooMany();
    const b = await readJson(req, 64 * 1024);
    if (b.website) throw new HttpError(400, "invalid", "Please try again"); // a hidden box only robots fill in
    const rc = recSettings(db).recaptcha, secret = rc.site_key && rc.secret ? unseal(ctx, rc.secret) : null;
    if (secret) {
      if (!b.captcha) throw bad("captcha", "Tick «I'm not a robot»", "captcha");
      let ok = false;
      try { ok = await verifyCaptcha(secret, b.captcha, ip); } catch { ok = false; }
      if (!ok) throw bad("captcha", "Tick «I'm not a robot» again", "captcha");
    }
    // the applicant's details, each error naming its field
    const out = { name_ar: str(b.name_ar, 120), name_en: str(b.name_en, 120), nationality: str(b.nationality, 40), civil_id: str(b.civil_id, 20), passport_no: str(b.passport_no, 20) };
    if (!out.name_ar && !out.name_en) throw bad("name_ar", "Enter your name", "required");
    const p = cleanPhone(b.mobile);
    if (!p.value) throw bad("mobile", p.error || "Enter your mobile number", p.error ? "invalid" : "required");
    out.mobile = p.value;
    const email = cleanEmail(b.email);
    if (!email) throw bad("email", "Enter your e-mail", "required");
    if (!EMAIL_RE.test(email)) throw bad("email", "Check the e-mail address");
    out.email = email;
    if (b.dob && !isDate(b.dob)) throw bad("dob", "Check the date of birth");
    out.dob = b.dob || null;
    if (!out.civil_id && !out.passport_no) throw bad("civil_id", "Enter your civil ID or passport number", "required");
    const fileOf = (key, field, kinds) => {
      const f = key ? db.prepare("SELECT * FROM rec_files WHERE upload_key=? AND candidate_id IS NULL AND upload_expires > ?").get(String(key), nowIso()) : null;
      if (!f || !kinds.includes(f.kind)) throw bad(field, field === "cv" ? "Upload your CV" : "Upload your civil ID or passport", "required");
      return f;
    };
    const cv = fileOf(b.cv_key, "cv", ["cv"]), idDoc = fileOf(b.id_key, "id_doc", ["civil_id", "passport"]);
    const qs = parse(v.questions, []), given = b.answers && typeof b.answers === "object" ? b.answers : {};
    const answers = qs.map((q) => ({ id: q.id, ar: q.ar, en: q.en, answer: str(given[q.id], 2000) }));
    const missing = answers.find((a, i) => qs[i].required && !a.answer);
    if (missing) throw bad(`q_${missing.id}`, "Answer this question", "required");
    if (b.privacy !== true) throw bad("privacy", "Read and accept the privacy notice", "required");
    if (overLimit(`mobile:${out.mobile}`, 3, 24 * 3600e3)) throw tooMany();
    // the same person on the same vacancy: a friendly message, nothing about the earlier application
    const dup = db.prepare(`SELECT 1 FROM rec_candidates WHERE vacancy_id=? AND (mobile=? OR (civil_id IS NOT NULL AND civil_id=?) OR (passport_no IS NOT NULL AND passport_no=?))`)
      .get(v.id, out.mobile, out.civil_id || "", out.passport_no || "");
    if (dup) throw new HttpError(409, "already_applied", "You have already applied for this job");
    const year = ctx.today().slice(0, 4);
    const { id, ref } = tx(db, () => {
      const n = db.prepare("SELECT COUNT(*) n FROM rec_candidates WHERE ref_no LIKE ?").get(`APP-${year}-%`).n;
      let ref = `APP-${year}-${String(n + 1).padStart(4, "0")}`;
      while (db.prepare("SELECT 1 FROM rec_candidates WHERE ref_no=?").get(ref)) ref = `APP-${year}-${String(Number(ref.slice(-4)) + 1).padStart(4, "0")}`;
      // the message language: the language the applicant used on the page
      const r = db.prepare(`INSERT INTO rec_candidates(name_ar,name_en,mobile,email,nationality,dob,civil_id,passport_no,position_ar,position_en,department_id,job_id,vacancy_id,
          source,status,online,ref_no,lang,answers,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'public_link','new',1,?,?,?,?,?)`)
        .run(out.name_ar, out.name_en, out.mobile, out.email, out.nationality, out.dob, out.civil_id, out.passport_no, v.title_ar, v.title_en, v.department_id, v.job_id, v.id,
          ref, b.lang === "en" ? "en" : b.lang === "ar" ? "ar" : null, answers.length ? JSON.stringify(answers) : null, nowIso(), nowIso());
      const id = Number(r.lastInsertRowid);
      db.prepare("UPDATE rec_files SET candidate_id=?, upload_key=NULL, upload_expires=NULL WHERE id IN (?,?)").run(id, cv.id, idDoc.id);
      audit(db, null, "candidate.apply", "candidate", id, null, { vacancy: v.id, ref, source: "public_link" });
      return { id, ref };
    });
    const who = out.name_ar || out.name_en, whoEn = out.name_en || out.name_ar;
    notify(ctx, hrTeam(db), { title_ar: "طلب توظيف إلكتروني جديد", title_en: "A new online job application",
      body_ar: `${who} · ${v.title_ar || v.title_en || ""} · ${ref}`, body_en: `${whoEn} · ${v.title_en || v.title_ar || ""} · ${ref}`, link: `#/candidate/${id}` });
    send(req, res, 201, { ref_no: ref });
  });
}

