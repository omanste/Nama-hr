/* The document tracker (متابعة الوثائق): every document that expires — staff (civil ID, passport, visa / residence), their
 * family members (visa, residence card, passport) and the companies (commercial registration, licences, lease, insurance…)
 * — on one page for the PRO (whoever holds the duty ticked on their profile), HR and Admin. Documents only: the PRO gets
 * nothing about leave, attendance or pay here (or anywhere else through this duty).
 *
 * The rows come from the existing checks — expiringItems (staff, jobs.mjs) and the family's current visa (family.mjs) —
 * plus the company documents kept here. A row's renewal status: not started → in renewal (note + date) → renewed, which
 * is the new document with its new expiry (the old copy archived, never deleted): the row then leaves the list.
 * Reminders (runDocAlerts): the PRO and HR — and the person, for their own and their family's papers — before the expiry
 * (Settings: 90, 60, 30 days and on the day), then weekly until renewed; once per document per step. */
import { tx, nowIso, getSetting, setSetting } from "./db.mjs";
import { send, readJson, readBody, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { notify, hrTeam } from "./notify.mjs";
import { isIsoDate } from "./leave.mjs";
import { docAccess } from "./perm.mjs";
import { expiringItems, TRACKED } from "./jobs.mjs";
import { currentVisa, visaState, depCode, expiryTone, familyAlerts } from "./family.mjs";
import { getEmployee, cleanEmployee } from "./employees.mjs";
import { storeUpload, MAX_FILE } from "./files.mjs";
import { readCompanyDoc } from "./company-read.mjs";
import { recordSelfChange } from "./profile-changes.mjs";

export const COMPANY_DOC_TYPES = ["cr", "municipality", "chamber", "tourism", "lease", "insurance", "other"];
/** Document names (Arabic, English) for the reminders; the page has its own (i18n). */
export const TRACK_NAMES = {
  civil_id: ["البطاقة المدنية", "Civil ID"], passport: ["جواز السفر", "Passport"], visa: ["التأشيرة / الإقامة", "Visa / residence"],
  fam_visa: ["التأشيرة", "Visa"], fam_use_by: ["التأشيرة (مهلة الاستخدام)", "Visa (use by)"], residence: ["بطاقة الإقامة", "Residence card"],
  cr: ["السجل التجاري", "Commercial registration"], municipality: ["رخصة البلدية", "Municipality licence"], chamber: ["شهادة غرفة التجارة", "Chamber of Commerce"],
  tourism: ["ترخيص عقاري / سياحي", "Real-estate / tourism licence"], lease: ["عقد الإيجار", "Lease"], insurance: ["التأمين", "Insurance"], other: ["مستند آخر", "Other document"],
};
const EXPIRY_COL = { civil_id: ["civil_id", "civil_id_expiry"], passport: ["passport_no", "passport_expiry"], visa: ["visa_no", "visa_expiry"] };
const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
const bad = (field, message) => Object.assign(new HttpError(400, "invalid", message), { field });
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const access = (sess) => docAccess(sess);
const need = (sess, what) => { const A = access(sess); if (what ? !A[what] : !(A.people || A.company)) throw forbidden(); return A; };
/** The rows this person may see: staff and family papers (Admin, HR, the PRO), company documents (Admin, the PRO, the CEO,
 * the Chairman — never HR). */
export const visibleItems = (items, A) => items.filter((x) => (x.owner_kind === "company" ? A.company : A.people));
const text = (v, max = 200) => { const s = String(v ?? "").trim(); return s ? s.slice(0, max) : null; };

/** The active Admin accounts (company documents' reminders). */
const admins = (db) => db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").all().map((u) => u.id);
/** The users who hold the PRO duty (active people with a working sign-in). */
export function proUsers(db) {
  return db.prepare(`SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id
    WHERE e.pro_duty=1 AND e.status IN ('active','on_leave') AND u.active=1`).all().map((u) => u.id);
}

/** Every tracked document, with its days left and renewal status. Nothing is filtered by date here: the page and the boxes do. */
export function trackerItems(db, today) {
  const out = [];
  const depts = new Map(db.prepare("SELECT id, name_ar, name_en FROM departments").all().map((d) => [d.id, d]));
  const dept = (id) => { const d = depts.get(id); return d ? { department_id: d.id, dept_ar: d.name_ar, dept_en: d.name_en } : { department_id: null, dept_ar: null, dept_en: null }; };
  const emp = (e) => ({ employee_id: e.id, emp_no: e.emp_no, emp_ar: e.name_ar || e.name_en, emp_en: e.name_en || e.name_ar });
  // staff: the same list as the expiry reminders and Home's "expiring" (expiringItems), all dates
  const fileOf = db.prepare("SELECT id FROM files WHERE employee_id=? AND kind='doc' AND doc_type=? AND request_id IS NULL AND dependent_id IS NULL AND archived_at IS NULL ORDER BY expiry IS NULL, expiry DESC, id DESC LIMIT 1");
  for (const x of expiringItems(db, today, 36500)) {
    if (!TRACKED.includes(x.what)) continue;
    const e = x.employee;
    out.push({ key: x.key, owner_kind: "employee", owner_ar: e.name_ar || e.name_en, owner_en: e.name_en || e.name_ar, code: e.emp_no, doc_type: x.what,
      number: x.number || null, expiry: x.expiry, ...emp(e), ...dept(e.department_id),
      file_id: x.file ? x.file.id : (fileOf.get(e.id, x.what) || {}).id || null });
  }
  // family members: their visa (or, not used yet, its use-by date), residence card and passport — under the sponsoring employee
  const deps = db.prepare(`SELECT d.*, e.emp_no, e.name_ar e_ar, e.name_en e_en, e.department_id FROM dependents d JOIN employees e ON e.id=d.employee_id
    WHERE d.status='active' AND e.status IN ('active','on_leave')`).all();
  for (const d of deps) {
    const v = currentVisa(db, d.id), st = visaState(v, today);
    const base = { owner_kind: "family", owner_ar: d.name_ar || d.name_en, owner_en: d.name_en || d.name_ar, code: depCode(d.emp_no, d.family_no) || d.emp_no,
      employee_id: d.employee_id, emp_no: d.emp_no, emp_ar: d.e_ar || d.e_en, emp_en: d.e_en || d.e_ar, dependent_id: d.id, relation: d.relation, ...dept(d.department_id) };
    if (v && v.status === "approved" && v.use_by_date) // reminded by the family check (use it before…), listed here
      out.push({ ...base, key: `fam:use:${d.id}`, doc_type: "fam_use_by", number: v.visa_no || null, expiry: v.use_by_date, visa_id: v.id, alert: false });
    else if (v && (st === "used" || st === "expired") && v.expiry_date)
      out.push({ ...base, key: `fam:visa:${d.id}`, doc_type: "fam_visa", number: v.visa_no || null, expiry: v.expiry_date, visa_id: v.id,
        alert: !d.residence_expiry }); // with a residence card, that card is reminded (one alert, not two)
    if (d.residence_expiry) out.push({ ...base, key: `fam:res:${d.id}`, doc_type: "residence", number: d.civil_or_residence_no || null, expiry: d.residence_expiry });
    if (d.passport_expiry) out.push({ ...base, key: `fam:pass:${d.id}`, doc_type: "passport", number: d.passport_no || null, expiry: d.passport_expiry });
  }
  // the companies' documents (the current copy of each)
  for (const c of db.prepare(`SELECT cd.*, co.name_ar co_ar, co.name_en co_en FROM company_documents cd JOIN companies co ON co.id=cd.company_id
    WHERE cd.archived_at IS NULL AND cd.expiry_date IS NOT NULL`).all())
    out.push({ key: `co:${c.id}`, owner_kind: "company", owner_ar: c.co_ar || c.co_en, owner_en: c.co_en || c.co_ar, code: null, doc_type: c.doc_type,
      title: c.title || null, number: c.number || null, expiry: c.expiry_date, issue_date: c.issue_date || null, company_id: c.company_id,
      company_doc_id: c.id, file_id: c.file_id || null, notes: c.notes || null, department_id: null, dept_ar: null, dept_en: null });
  // renewal status: kept with the expiry it was set for (a new expiry = renewed → the status starts again)
  const status = new Map(db.prepare("SELECT * FROM doc_renewals").all().map((r) => [r.doc_key, r]));
  return out.map((x) => {
    const days = daysBetween(today, x.expiry), r = status.get(x.key);
    const cur = r && r.expiry === x.expiry ? r : null;
    return { ...x, days, tone: expiryTone(days), status: cur ? cur.status : "not_started", status_note: cur ? cur.note : null, status_date: cur ? cur.date : null };
  }).sort((a, b) => a.expiry.localeCompare(b.expiry) || String(a.code || "").localeCompare(String(b.code || "")));
}

/** The boxes at the top of the tracker (and the PRO's Home): expired, and within 30 / 60 / 90 days. */
export function trackerBoxes(items) {
  const n = (f) => items.filter(f).length;
  return { expired: n((x) => x.days < 0), d30: n((x) => x.days >= 0 && x.days <= 30), d60: n((x) => x.days >= 0 && x.days <= 60), d90: n((x) => x.days >= 0 && x.days <= 90) };
}

/** The step a document is at: d90 / d60 / d30 / d0 (Settings), a passport's 6-month notice, then once a week after it
 * expired (w1, w2…) until renewed. The days between the expiry and the first week count as the expiry day (d0). */
export function alertStage(x, A) {
  if (x.days < 0) {
    const w = Math.floor(-x.days / 7);
    return w === 0 ? "d0" : A.weekly_after ? `w${w}` : null;
  }
  const t = [...A.expiry].sort((a, b) => a - b).find((n) => x.days <= n);
  if (t !== undefined) return `d${t}`;
  if (x.doc_type === "passport" && A.passport_days > 0 && x.days <= A.passport_days) return `p${A.passport_days}`;
  return null;
}

const dmy = (iso) => iso.split("-").reverse().join("/");
/** The daily reminders: the PRO and HR (in the portal, and WhatsApp when it is set up), the person for their own and their
 * family's papers. Once per document per step; a missed day sends only the step it is at now. */
export function runDocAlerts(ctx, today) {
  const { db } = ctx, A = familyAlerts(db);
  const seen = getSetting(db, "expiry_notified", {});
  // staff and family papers: the PRO, HR and Admin; a company's: the PRO and Admin (not HR)
  const teamPeople = [...new Set([...proUsers(db), ...hrTeam(db)])], teamCompany = [...new Set([...proUsers(db), ...admins(db)])];
  const userOf = db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1");
  // the first run on a portal that already sent the earlier reminders (civil ID / passport / visa, family residence and
  // passport): today's step of each document is recorded without sending, so nobody gets every reminder again at once —
  // they go on from the next step (the tracker and Home show everything due meanwhile)
  const quiet = !getSetting(db, "doc_alerts_since", null) && Object.keys(seen).some((k) => /^(civil|passport|visa|file):|^fam:(res|pass):/.test(k));
  if (!getSetting(db, "doc_alerts_since", null)) setSetting(db, "doc_alerts_since", today);
  let sent = 0, recorded = 0;
  for (const x of trackerItems(db, today)) {
    if (x.alert === false) continue;
    const stage = alertStage(x, A);
    if (!stage) continue;
    const tag = `doc:${x.key}:${x.expiry}:${stage}`;
    if (seen[tag]) continue;
    if (quiet) { seen[tag] = today; recorded++; continue; }
    const [docAr, docEn] = TRACK_NAMES[x.doc_type] || TRACK_NAMES.other;
    const when = x.days < 0 ? { ar: `انتهى في ${dmy(x.expiry)} — يرجى التجديد`, en: `expired on ${dmy(x.expiry)} — please renew` }
      : x.days === 0 ? { ar: "ينتهي اليوم", en: "expires today" } : { ar: `ينتهي في ${dmy(x.expiry)} (بعد ${x.days} يوم)`, en: `expires on ${dmy(x.expiry)} (in ${x.days} days)` };
    const title = x.days < 0 ? { title_ar: `${docAr} منتهي`, title_en: `${docEn} expired` } : { title_ar: `${docAr} قارب على الانتهاء`, title_en: `${docEn} expiring soon` };
    const pre = x.code ? `${x.code} · ` : "";
    // a passport with less than 6 months left must be renewed now
    const pn = x.doc_type === "passport" && x.days > 0 ? { ar: " يجب تجديد الجواز قبل 6 أشهر من انتهائه.", en: " A passport must be renewed 6 months before it expires." } : { ar: "", en: "" };
    const own = x.employee_id ? userOf.get(x.employee_id) : null;
    const sponsor = x.owner_kind === "family" ? { ar: ` — ${x.emp_ar}`, en: ` — ${x.emp_en}` } : { ar: "", en: "" };
    const team = x.owner_kind === "company" ? teamCompany : teamPeople;
    notify(ctx, team.filter((id) => !own || id !== own.id), { ...title,
      body_ar: `${pre}${x.owner_ar}: ${docAr} ${when.ar}.${pn.ar}${sponsor.ar}`, body_en: `${pre}${x.owner_en}: ${docEn} ${when.en}.${pn.en}${sponsor.en}`,
      link: `#/doc-tracker?q=${encodeURIComponent(x.code || x.number || x.owner_en || "")}` });
    if (own && x.owner_kind === "employee") notify(ctx, [own.id], { ...title,
      body_ar: `${docAr} ${when.ar}.${pn.ar} يرجى التجديد ورفع النسخة الجديدة في ملفك.`, body_en: `Your ${docEn.toLowerCase()} ${when.en}.${pn.en} Please renew it and upload the new copy to your profile.`, link: "#/me" });
    if (own && x.owner_kind === "family") notify(ctx, [own.id], { ...title,
      body_ar: `${pre}${x.owner_ar}: ${docAr} ${when.ar}${pn.ar}`, body_en: `${pre}${x.owner_en}'s ${docEn.toLowerCase()} ${when.en}${pn.en}`, link: `#/family/${x.dependent_id}` });
    seen[tag] = today; sent++;
  }
  if (sent || recorded) setSetting(db, "expiry_notified", seen);
  return sent;
}

// ---------- companies and their documents ----------
function cleanCompany(b) {
  const out = { name_ar: text(b.name_ar, 120), name_en: text(b.name_en, 120) };
  if (!out.name_ar && !out.name_en) throw bad("name_en", "Give the company's name");
  return out;
}
function cleanCompanyDoc(db, b, cur = null) {
  const out = {};
  if (!cur || "company_id" in b) {
    const co = db.prepare("SELECT * FROM companies WHERE id=? AND archived_at IS NULL").get(Number(b.company_id));
    if (!co) throw bad("company_id", "Choose the company");
    out.company_id = co.id;
  }
  if (!cur || "doc_type" in b) { if (!COMPANY_DOC_TYPES.includes(b.doc_type)) throw bad("doc_type", "Choose the type of document"); out.doc_type = b.doc_type; }
  for (const [k, max] of [["title", 120], ["number", 60], ["notes", 1000]]) if (!cur || k in b) out[k] = text(b[k], max);
  for (const k of ["issue_date", "expiry_date"]) if (!cur || k in b) {
    const v = text(b[k], 10);
    if (v && !isIsoDate(v)) throw bad(k, "Choose a valid date");
    out[k] = v;
  }
  const issue = "issue_date" in out ? out.issue_date : cur && cur.issue_date, exp = "expiry_date" in out ? out.expiry_date : cur && cur.expiry_date;
  if (!exp) throw bad("expiry_date", "Give the expiry date");
  if (issue && exp && issue > exp) throw bad("expiry_date", "The expiry date is before the issue date");
  return out;
}
const docRow = (db, id) => db.prepare(`SELECT cd.*, co.name_ar company_ar, co.name_en company_en FROM company_documents cd JOIN companies co ON co.id=cd.company_id WHERE cd.id=?`).get(Number(id));

export function registerDocTracker(api, ctx) {
  const { db } = ctx;

  api.get("/api/doc-tracker", (req, res) => {
    const A = need(req.sess);
    const today = ctx.today(), items = visibleItems(trackerItems(db, today), A);
    send(req, res, 200, { today, items, boxes: trackerBoxes(items), access: A,
      companies: A.company ? db.prepare("SELECT * FROM companies WHERE archived_at IS NULL ORDER BY id").all() : [] });
  });

  // the PRO's Home box: documents within 30 days (and the ones already expired)
  api.get("/api/doc-tracker/summary", (req, res) => {
    const A = need(req.sess);
    const items = visibleItems(trackerItems(db, ctx.today()), A);
    send(req, res, 200, { ...trackerBoxes(items), soon: items.filter((x) => x.days <= 30).length });
  });

  // not started ↔ in renewal (with a note and the date it was started); renewed is the new document itself
  api.put("/api/doc-tracker/status", async (req, res) => {
    const A = need(req.sess);
    const b = await readJson(req);
    const x = visibleItems(trackerItems(db, ctx.today()), A).find((i) => i.key === b.key);
    if (!x) throw new HttpError(404, "not_found", "Document not found");
    if (x.owner_kind === "company" && !A.companyEdit) throw forbidden(); // the CEO / Chairman: view only
    if (!["not_started", "in_renewal"].includes(b.status)) throw bad("status", "Not started or in renewal");
    const note = text(b.note, 500), date = text(b.date, 10) || ctx.today();
    if (!isIsoDate(date)) throw bad("date", "Choose a valid date");
    tx(db, () => {
      if (b.status === "not_started") db.prepare("DELETE FROM doc_renewals WHERE doc_key=?").run(x.key);
      else db.prepare(`INSERT INTO doc_renewals(doc_key,expiry,status,note,date,updated_by,updated_at) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(doc_key) DO UPDATE SET expiry=excluded.expiry, status=excluded.status, note=excluded.note, date=excluded.date, updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
        .run(x.key, x.expiry, b.status, note, date, req.sess.user.id, nowIso());
      audit(db, req.sess.user.id, "doc.renewal_status", x.employee_id ? "employee" : "company_document", x.employee_id || x.company_doc_id,
        { status: x.status, note: x.status_note }, { key: x.key, status: b.status, note, date });
    });
    send(req, res, 200, { item: trackerItems(db, ctx.today()).find((i) => i.key === x.key) });
  });

  // a staff member's renewed civil ID / passport / visa: the new number and expiry on the profile (the new copy is uploaded
  // first with /api/employees/:id/files?replaces=…, which archives the old one); the expiry then updates everywhere
  api.post("/api/doc-tracker/employee/:id/renew", async (req, res) => {
    need(req.sess, "people");
    const emp = getEmployee(db, req.params.id);
    if (!emp) throw new HttpError(404, "not_found", "Employee not found");
    const b = await readJson(req);
    const cols = EXPIRY_COL[b.doc_type];
    if (!cols) throw bad("doc_type", "Civil ID, passport or visa");
    if (!b.expiry || !isIsoDate(b.expiry)) throw bad("expiry", "Give the new expiry date");
    if (b.expiry <= ctx.today()) throw bad("expiry", "The new expiry date must be after today");
    const file = b.file_id ? db.prepare("SELECT * FROM files WHERE id=?").get(Number(b.file_id)) : null;
    if (b.file_id && (!file || file.employee_id !== emp.id || file.doc_type !== b.doc_type || file.archived_at)) throw bad("file_id", "Upload the new document first");
    const change = { [cols[1]]: b.expiry };
    if (text(b.number, 30)) change[cols[0]] = text(b.number, 30);
    const clean = cleanEmployee(db, change, emp, { today: ctx.today() });
    tx(db, () => {
      const keys = Object.keys(clean);
      db.prepare(`UPDATE employees SET ${keys.map((c) => `${c}=?`).join(",")},updated_at=? WHERE id=?`).run(...keys.map((c) => clean[c]), nowIso(), emp.id);
      if (file) db.prepare("UPDATE files SET expiry=? WHERE id=?").run(b.expiry, file.id);
      audit(db, req.sess.user.id, "doc.renew", "employee", emp.id, Object.fromEntries(keys.map((k) => [k, emp[k] ?? null])), { ...clean, file_id: file ? file.id : null });
      recordSelfChange(ctx, req.sess, emp, emp, clean, "id", file ? file.id : null);
    });
    send(req, res, 200, { ok: true });
  });

  api.get("/api/companies", (req, res) => {
    need(req.sess, "company");
    send(req, res, 200, { items: db.prepare("SELECT * FROM companies ORDER BY archived_at IS NOT NULL, id").all() });
  });
  // the list of companies: Admin extends it
  const adminOnly = (sess) => { if (sess.user.role !== "admin") throw forbidden(); };
  api.post("/api/companies", async (req, res) => {
    adminOnly(req.sess);
    const v = cleanCompany(await readJson(req));
    const id = tx(db, () => {
      const id = Number(db.prepare("INSERT INTO companies(name_ar,name_en,created_by,created_at) VALUES(?,?,?,?)").run(v.name_ar || "", v.name_en || "", req.sess.user.id, nowIso()).lastInsertRowid);
      audit(db, req.sess.user.id, "company.create", "company", id, null, v);
      return id;
    });
    send(req, res, 201, { company: db.prepare("SELECT * FROM companies WHERE id=?").get(id) });
  });
  api.put("/api/companies/:id", async (req, res) => {
    adminOnly(req.sess);
    const cur = db.prepare("SELECT * FROM companies WHERE id=?").get(Number(req.params.id));
    if (!cur) throw new HttpError(404, "not_found", "Company not found");
    const b = await readJson(req);
    const v = cleanCompany({ name_ar: cur.name_ar, name_en: cur.name_en, ...b });
    const archived = "archived" in b ? (b.archived ? cur.archived_at || nowIso() : null) : cur.archived_at;
    tx(db, () => {
      db.prepare("UPDATE companies SET name_ar=?, name_en=?, archived_at=? WHERE id=?").run(v.name_ar || "", v.name_en || "", archived, cur.id);
      audit(db, req.sess.user.id, "company.update", "company", cur.id, cur, { ...v, archived_at: archived });
    });
    send(req, res, 200, { company: db.prepare("SELECT * FROM companies WHERE id=?").get(cur.id) });
  });

  // the companies' documents: the current copies (archived ones are their history)
  api.get("/api/company-docs", (req, res) => {
    const A = need(req.sess, "company");
    const today = ctx.today();
    const items = db.prepare(`SELECT cd.*, co.name_ar company_ar, co.name_en company_en FROM company_documents cd JOIN companies co ON co.id=cd.company_id
      WHERE cd.archived_at IS NULL ORDER BY co.id, cd.expiry_date`).all().map((d) => ({ ...d, days: d.expiry_date ? daysBetween(today, d.expiry_date) : null,
      tone: d.expiry_date ? expiryTone(daysBetween(today, d.expiry_date)) : null,
      history: historyOf(db, d.id).length }));
    send(req, res, 200, { items, types: COMPANY_DOC_TYPES, can_edit: A.companyEdit, can_add_company: req.sess.user.role === "admin", companies: db.prepare("SELECT * FROM companies WHERE archived_at IS NULL ORDER BY id").all() });
  });
  api.post("/api/company-docs", async (req, res) => {
    need(req.sess, "companyEdit");
    const v = cleanCompanyDoc(db, await readJson(req));
    const id = tx(db, () => {
      const cols = Object.keys(v), now = nowIso();
      const id = Number(db.prepare(`INSERT INTO company_documents(${cols.join(",")},created_by,created_at,updated_by,updated_at) VALUES(${cols.map(() => "?").join(",")},?,?,?,?)`)
        .run(...cols.map((c) => v[c]), req.sess.user.id, now, req.sess.user.id, now).lastInsertRowid);
      audit(db, req.sess.user.id, "company_document.create", "company_document", id, null, v);
      return id;
    });
    send(req, res, 201, { document: docRow(db, id) });
  });
  api.put("/api/company-docs/:id", async (req, res) => {
    need(req.sess, "companyEdit");
    const cur = docRow(db, req.params.id);
    if (!cur || cur.archived_at) throw new HttpError(404, "not_found", "Document not found");
    const v = cleanCompanyDoc(db, await readJson(req), cur);
    tx(db, () => {
      const cols = Object.keys(v);
      if (cols.length) db.prepare(`UPDATE company_documents SET ${cols.map((c) => `${c}=?`).join(",")},updated_by=?,updated_at=? WHERE id=?`).run(...cols.map((c) => v[c]), req.sess.user.id, nowIso(), cur.id);
      audit(db, req.sess.user.id, "company_document.update", "company_document", cur.id, cur, v);
    });
    send(req, res, 200, { document: docRow(db, cur.id) });
  });
  // read a company document chosen in the form (nothing is stored): its type, number and dates, to fill the form for checking
  api.post("/api/company-docs/read", async (req, res) => {
    need(req.sess, "companyEdit");
    const mime = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(mime)) throw new HttpError(415, "unsupported_type", "Only PDF, JPG, PNG or WebP files are accepted");
    const body = await readBody(req, MAX_FILE);
    if (!body.length) throw new HttpError(400, "empty_file", "The file is empty");
    const r = await readCompanyDoc(ctx, body, mime);
    send(req, res, 200, { found: r.found, by: r.by });
  });
  // the document's file (PDF or photo); a newer file replaces the old one, which is kept (archived)
  api.post("/api/company-docs/:id/file", async (req, res) => {
    need(req.sess, "companyEdit");
    const cur = docRow(db, req.params.id);
    if (!cur || cur.archived_at) throw new HttpError(404, "not_found", "Document not found");
    req.query.set("doc_type", "other");
    req.query.delete("expiry");
    const file = await storeUpload(ctx, req, { employeeId: null, kind: "company" });
    tx(db, () => {
      if (cur.file_id) db.prepare("UPDATE files SET archived_at=?, replaced_by=? WHERE id=? AND archived_at IS NULL").run(nowIso(), file.id, cur.file_id);
      db.prepare("UPDATE company_documents SET file_id=?, updated_by=?, updated_at=? WHERE id=?").run(file.id, req.sess.user.id, nowIso(), cur.id);
      audit(db, req.sess.user.id, "company_document.file", "company_document", cur.id, { file_id: cur.file_id }, { file_id: file.id });
    });
    send(req, res, 201, { file, document: docRow(db, cur.id) });
  });
  // renewed: a new copy with its new dates (and number, if it changed); the old one is archived with its file — never deleted
  api.post("/api/company-docs/:id/renew", async (req, res) => {
    need(req.sess, "companyEdit");
    const cur = docRow(db, req.params.id);
    if (!cur || cur.archived_at) throw new HttpError(404, "not_found", "Document not found");
    const b = await readJson(req);
    const v = cleanCompanyDoc(db, { company_id: cur.company_id, doc_type: cur.doc_type, title: cur.title, number: cur.number, notes: cur.notes, issue_date: null, ...b });
    if (v.expiry_date <= (cur.expiry_date || "")) throw bad("expiry_date", "The new expiry date must be after the current one");
    const id = tx(db, () => {
      const cols = Object.keys(v), now = nowIso();
      const id = Number(db.prepare(`INSERT INTO company_documents(${cols.join(",")},created_by,created_at,updated_by,updated_at) VALUES(${cols.map(() => "?").join(",")},?,?,?,?)`)
        .run(...cols.map((c) => v[c]), req.sess.user.id, now, req.sess.user.id, now).lastInsertRowid);
      db.prepare("UPDATE company_documents SET archived_at=?, replaced_by=? WHERE id=?").run(now, id, cur.id);
      db.prepare("DELETE FROM doc_renewals WHERE doc_key=?").run(`co:${cur.id}`);
      audit(db, req.sess.user.id, "company_document.renew", "company_document", cur.id, { expiry_date: cur.expiry_date, number: cur.number }, { document_id: id, ...v });
      return id;
    });
    send(req, res, 201, { document: docRow(db, id) });
  });
  // the earlier copies of a document (newest first), each with its file
  api.get("/api/company-docs/:id/history", (req, res) => {
    need(req.sess, "company");
    const cur = docRow(db, req.params.id);
    if (!cur) throw new HttpError(404, "not_found", "Document not found");
    send(req, res, 200, { document: cur, history: historyOf(db, cur.id) });
  });
}

/** The archived copies before this one, newest first (each renewal points to the copy that replaced it). */
function historyOf(db, id) {
  const out = [];
  let prev = db.prepare("SELECT * FROM company_documents WHERE replaced_by=?").get(id);
  while (prev && out.length < 100) { out.push(prev); prev = db.prepare("SELECT * FROM company_documents WHERE replaced_by=?").get(prev.id); }
  return out;
}
