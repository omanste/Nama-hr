/* Recruitment: delete for good (Admin only).
 *
 *  - One at a time, anywhere in Recruitment: a vacancy (its link and QR code go with it), a candidate, an interview, one
 *    interviewer's panel scores, a contract (draft or signed), a candidate's messages log, a candidate's file. Each first
 *    shows everything that goes with it (GET …/plan): deleting a vacancy lists its candidates — delete them too, or keep
 *    them unlinked; deleting a candidate who became an employee also removes that employee record and login.
 *    The Admin types the name to confirm.
 *  - On dev (and test) everything can be deleted, signed contracts and converted employees included. On live
 *    (production) a signed contract and a candidate converted to an employee can't be deleted (the plan says why).
 *  - Everything linked is deleted, the stored files too; one audit line is kept (who, when, type, number — no personal
 *    data). The older audit lines about the deleted record are removed with it (they hold names and details).
 *  - «Delete all recruitment test data» (Recruitment › Settings, dev only): counts per type, type DELETE, a full backup
 *    first (database, uploads and recruitment files), then everything above for every vacancy, candidate and contract.
 *    Recruitment settings (interview places, templates, job descriptions, translation memory) are kept. */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tx, nowIso } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { envName } from "./updates.mjs";
import { fullBackup } from "./backup.mjs";
import { removeUpload } from "./files.mjs";
import { readRecFile } from "./recruitment.mjs";

export const TYPES = ["vacancy", "candidate", "interview", "assessment", "contract", "messages", "file"];
const CAND_FILE_KINDS = ["cv", "other", "civil_id", "passport"];
const forbidden = () => new HttpError(403, "forbidden", "Only Admin can delete recruitment records");
const notFound = () => new HttpError(404, "not_found", "Not found");
const fold = (s) => String(s ?? "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const inList = (ids) => ids.map(() => "?").join(",") || "NULL";
const uniq = (a) => [...new Set(a.filter((x) => x !== null && x !== undefined))];
const isLive = (ctx) => envName(ctx.appEnv) === "production";
const SIGNED = new Set(["locked", "replaced"]);
const KEEP_KINDS = ["template", "logo", "stamp"]; // Settings: the contract template, the company logo and stamp

/** Everything that goes when these are deleted, expanded along the links. */
export function collect(db, start, { unlink = false } = {}) {
  const S = { vacancies: new Set(), candidates: new Set(), interviews: new Set(), assessments: new Set(), contracts: new Set(), employees: new Set(),
    files: new Set(), messages: new Set(), unlinked: new Set() };
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const addContract = (id) => {
    if (S.contracts.has(id)) return;
    S.contracts.add(id);
    for (const r of all("SELECT id FROM contracts WHERE parent_id=?", id)) addContract(r.id); // its addenda go with it
    const c = db.prepare("SELECT * FROM contracts WHERE id=?").get(id);
    for (const r of all("SELECT id FROM rec_files WHERE contract_id=?", id)) S.files.add(r.id);
    for (const k of ["signed_file_id", "reissued_file_id", "mol_file_id"]) // not stamp_file_id: that is the company stamp if (c && c[k]) S.files.add(c[k]);
    for (const r of all("SELECT image_file_id FROM contract_signatures WHERE contract_id=? AND image_file_id IS NOT NULL", id)) S.files.add(r.image_file_id);
    for (const r of all("SELECT id FROM message_log WHERE ref=?", `contract:${id}`)) S.messages.add(r.id);
  };
  const addEmployee = (id) => {
    if (S.employees.has(id)) return;
    S.employees.add(id);
    for (const r of all("SELECT id FROM contracts WHERE employee_id=?", id)) addContract(r.id);
  };
  const addInterview = (id) => {
    S.interviews.add(id);
    for (const r of all("SELECT id FROM rec_assessments WHERE interview_id=?", id)) S.assessments.add(r.id);
  };
  const addCandidate = (id) => {
    if (S.candidates.has(id)) return;
    S.candidates.add(id);
    const c = db.prepare("SELECT employee_id FROM rec_candidates WHERE id=?").get(id);
    for (const r of all("SELECT id FROM rec_interviews WHERE candidate_id=?", id)) addInterview(r.id);
    for (const r of all("SELECT id FROM contracts WHERE candidate_id=?", id)) addContract(r.id);
    for (const r of all("SELECT id FROM rec_files WHERE candidate_id=?", id)) S.files.add(r.id);
    for (const r of all("SELECT id FROM message_log WHERE ref=?", `candidate:${id}`)) S.messages.add(r.id);
    if (c && c.employee_id) addEmployee(c.employee_id);
  };
  for (const id of start.vacancies || []) {
    S.vacancies.add(id);
    for (const r of all("SELECT id FROM rec_candidates WHERE vacancy_id=?", id)) unlink ? S.unlinked.add(r.id) : addCandidate(r.id);
  }
  for (const id of start.candidates || []) addCandidate(id);
  for (const id of start.contracts || []) addContract(id);
  for (const id of start.interviews || []) addInterview(id);
  for (const id of start.assessments || []) S.assessments.add(id);
  for (const id of start.files || []) S.files.add(id);
  for (const id of start.messages || []) S.messages.add(id);
  const out = Object.fromEntries(Object.entries(S).map(([k, v]) => [k, [...v]]));
  // the stored files that are not recruitment's own (a company logo, the template) are never touched
  out.files = out.files.filter((id) => { const f = db.prepare("SELECT kind FROM rec_files WHERE id=?").get(id); return f && !KEEP_KINDS.includes(f.kind); });
  return out;
}

/** What a set of ids means, counted, with what blocks it on live. */
function describe(ctx, S) {
  const { db } = ctx;
  const n = (sql, ids) => (ids.length ? db.prepare(sql.replace("(?)", `(${inList(ids)})`)).get(...ids).n : 0);
  const names = (sql, ids) => (ids.length ? db.prepare(sql.replace("(?)", `(${inList(ids)})`)).all(...ids) : []);
  const contracts = names("SELECT id, number, draft_ref, status, kind, (SELECT COUNT(*) FROM contract_signatures s WHERE s.contract_id=contracts.id) sigs FROM contracts WHERE id IN (?)", S.contracts);
  const emps = names("SELECT e.id, e.emp_no, e.name_ar, e.name_en, (SELECT u.username FROM users u WHERE u.employee_id=e.id) username FROM employees e WHERE e.id IN (?)", S.employees);
  const counts = {
    vacancies: S.vacancies.length, candidates: S.candidates.length, unlinked: S.unlinked.length, interviews: S.interviews.length, assessments: S.assessments.length,
    proposals: n("SELECT COUNT(*) n FROM rec_proposals WHERE candidate_id IN (?)", S.candidates),
    contracts: contracts.length, signed_contracts: contracts.filter((c) => SIGNED.has(c.status) || c.sigs > 0).length,
    signatures: n("SELECT COUNT(*) n FROM contract_signatures WHERE contract_id IN (?)", S.contracts),
    salaries: n("SELECT COUNT(*) n FROM salaries WHERE contract_id IN (?)", S.contracts),
    messages: S.messages.length, files: S.files.length,
    employees: emps.length, logins: emps.filter((e) => e.username).length,
    employee_files: n("SELECT COUNT(*) n FROM files WHERE employee_id IN (?)", S.employees),
  };
  const blocked = [];
  if (isLive(ctx)) {
    if (counts.signed_contracts) blocked.push({ code: "signed_contract", message: "A signed contract can't be deleted on the live system — it is the legal record" });
    if (counts.employees) blocked.push({ code: "converted", message: "This candidate became an employee — on the live system the employee record and the contract stay" });
  }
  // a converted test employee with leave or message history: disable instead (the records of others depend on it)
  for (const e of emps) {
    const h = db.prepare("SELECT (SELECT count(*) FROM leave_requests WHERE employee_id=?) + (SELECT count(*) FROM voice_messages WHERE employee_id=? OR to_employee_id=?) n").get(e.id, e.id, e.id).n;
    if (h) blocked.push({ code: "employee_history", message: `${e.emp_no} has leave, permission or message history — disable the employee instead`, emp_no: e.emp_no });
  }
  return { counts, employees: emps.map((e) => ({ emp_no: e.emp_no, name_ar: e.name_ar, name_en: e.name_en, username: e.username })),
    contracts: contracts.map((c) => ({ id: c.id, number: c.number || c.draft_ref, status: c.status, kind: c.kind })), blocked };
}

/** Delete an employee record made from a candidate (dev), its login and everything that is only theirs. */
function removeEmployee(db, id, diskFiles) {
  const u = db.prepare("SELECT id FROM users WHERE employee_id=?").get(id);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
  const colsOf = (t) => db.prepare(`SELECT name, "notnull" nn FROM pragma_table_info(?)`).all(t);
  for (const f of db.prepare("SELECT id FROM files WHERE employee_id=?").all(id)) diskFiles.push(f.id);
  if (u) {
    for (const t of tables) for (const c of colsOf(t)) {
      if (t === "users") continue;
      if (c.name === "user_id") db.prepare(`DELETE FROM "${t}" WHERE user_id=?`).run(u.id);
      else if (/_user_id$|^decided_by$|^created_by$|^updated_by$|^uploaded_by$|^by_user_id$|^confirmed_by$/.test(c.name)) {
        try { db.prepare(`UPDATE "${t}" SET "${c.name}"=NULL WHERE "${c.name}"=?`).run(u.id); } catch { db.prepare(`DELETE FROM "${t}" WHERE "${c.name}"=?`).run(u.id); }
      }
    }
    db.prepare("DELETE FROM users WHERE id=?").run(u.id);
  }
  for (const t of tables) for (const c of colsOf(t)) {
    if (t === "employees" && c.name === "id") continue;
    if (c.name === "employee_id") db.prepare(`DELETE FROM "${t}" WHERE employee_id=?`).run(id);
    else if (/employee_id$/.test(c.name)) {
      if (c.nn) db.prepare(`DELETE FROM "${t}" WHERE "${c.name}"=?`).run(id);
      else db.prepare(`UPDATE "${t}" SET "${c.name}"=NULL WHERE "${c.name}"=?`).run(id);
    }
  }
  db.prepare("DELETE FROM employees WHERE id=?").run(id);
}

/** Delete what collect() found. Returns the upload ids (employee files) to remove from disk; recruitment files are removed here. */
function execute(ctx, S, actorId, label) {
  const { db } = ctx;
  const diskUploads = [], recDisk = [];
  tx(db, () => {
    db.exec("PRAGMA defer_foreign_keys=ON");
    const del = (sql, ids) => { if (ids.length) db.prepare(sql.replace("(?)", `(${inList(ids)})`)).run(...ids); };
    // notifications that point at what goes
    const links = [...S.candidates.map((i) => `#/candidate/${i}`), ...S.contracts.flatMap((i) => [`#/contract/${i}`, `#/contract-sign/${i}`]), ...S.interviews.map((i) => `#/assessment/${i}`),
      ...S.vacancies.map((i) => `#/vacancy/${i}`), ...S.employees.map((i) => `#/staff/${i}`)];
    del("DELETE FROM notifications WHERE link IN (?)", links);
    del("DELETE FROM message_log WHERE id IN (?)", S.messages);
    del("DELETE FROM rec_assessments WHERE id IN (?)", S.assessments);
    del("DELETE FROM rec_assessments WHERE interview_id IN (?)", S.interviews);
    del("DELETE FROM rec_panel WHERE interview_id IN (?)", S.interviews);
    del("DELETE FROM rec_interviews WHERE id IN (?)", S.interviews);
    del("DELETE FROM contract_signatures WHERE contract_id IN (?)", S.contracts);
    del("DELETE FROM contract_sign_tokens WHERE contract_id IN (?)", S.contracts);
    del("DELETE FROM salaries WHERE contract_id IN (?)", S.contracts);
    del("UPDATE contracts SET parent_id=NULL WHERE id IN (?)", S.contracts);
    del("DELETE FROM contracts WHERE id IN (?)", S.contracts);
    del("DELETE FROM rec_proposals WHERE candidate_id IN (?)", S.candidates);
    for (const id of S.files) recDisk.push(id);
    del("DELETE FROM rec_files WHERE id IN (?)", S.files);
    del("UPDATE rec_candidates SET vacancy_id=NULL, updated_at='" + nowIso() + "' WHERE id IN (?)", S.unlinked);
    del("UPDATE rec_candidates SET employee_id=NULL WHERE id IN (?)", S.candidates);
    for (const id of S.employees) removeEmployee(db, id, diskUploads);
    del("DELETE FROM rec_candidates WHERE id IN (?)", S.candidates);
    del("DELETE FROM rec_vacancies WHERE id IN (?)", S.vacancies);
    // the older audit lines about what was deleted hold names and details: only the delete line stays
    del("DELETE FROM audit_log WHERE entity='candidate' AND entity_id IN (?)", S.candidates.map(String));
    del("DELETE FROM audit_log WHERE entity='contract' AND entity_id IN (?)", S.contracts.map(String));
    del("DELETE FROM audit_log WHERE entity='vacancy' AND entity_id IN (?)", S.vacancies.map(String));
    del("DELETE FROM audit_log WHERE entity='employee' AND entity_id IN (?)", S.employees.map(String));
    audit(db, actorId, "recruitment.delete", label.type, label.number, null, { type: label.type, number: label.number,
      counts: Object.fromEntries(Object.entries(S).map(([k, v]) => [k, v.length]).filter(([, v]) => v)) });
  });
  for (const id of recDisk) fs.rmSync(path.join(ctx.dataDir, "rec-files", String(Number(id))), { force: true });
  for (const id of diskUploads) removeUpload(ctx, id);
}

export function registerRecDelete(api, ctx) {
  const { db } = ctx;
  const needAdmin = (sess) => { if (sess.user.role !== "admin") throw forbidden(); };

  /** The record, the start of what goes, the names that confirm it, and the number for the audit line. */
  const target = (type, id) => {
    id = Number(id);
    const get = (sql) => { const r = db.prepare(sql).get(id); if (!r) throw notFound(); return r; };
    const candNames = (c) => [c.name_ar, c.name_en].filter(Boolean);
    if (type === "vacancy") { const v = get("SELECT * FROM rec_vacancies WHERE id=?"); return { start: { vacancies: [id] }, names: [v.title_ar, v.title_en].filter(Boolean), number: `V-${id}`, title_ar: v.title_ar, title_en: v.title_en }; }
    if (type === "candidate") { const c = get("SELECT * FROM rec_candidates WHERE id=?"); return { start: { candidates: [id] }, names: candNames(c), number: c.ref_no || `C-${id}`, title_ar: c.name_ar, title_en: c.name_en }; }
    const candOf = (cid) => db.prepare("SELECT * FROM rec_candidates WHERE id=?").get(cid) || {};
    if (type === "interview") { const i = get("SELECT * FROM rec_interviews WHERE id=?"), c = candOf(i.candidate_id); return { start: { interviews: [id] }, names: candNames(c), number: `I-${id}`, title_ar: c.name_ar, title_en: c.name_en, at: i.at }; }
    if (type === "assessment") {
      const a = get("SELECT a.*, i.candidate_id FROM rec_assessments a JOIN rec_interviews i ON i.id=a.interview_id WHERE a.id=?"), c = candOf(a.candidate_id);
      const by = db.prepare("SELECT name_ar, name_en FROM employees WHERE id=?").get(a.employee_id) || {};
      return { start: { assessments: [id] }, names: candNames(c), number: `A-${id}`, title_ar: c.name_ar, title_en: c.name_en, by_ar: by.name_ar, by_en: by.name_en };
    }
    if (type === "contract") {
      const k = get("SELECT * FROM contracts WHERE id=?"), c = k.candidate_id ? candOf(k.candidate_id) : db.prepare("SELECT name_ar, name_en FROM employees WHERE id=?").get(k.employee_id) || {};
      return { start: { contracts: [id] }, names: [...candNames(c), k.number, k.draft_ref].filter(Boolean), number: k.number || k.draft_ref, title_ar: c.name_ar, title_en: c.name_en };
    }
    if (type === "messages") { // the candidate's messages log (WhatsApp and e-mail), and their contracts' messages
      const c = get("SELECT * FROM rec_candidates WHERE id=?");
      const cts = db.prepare("SELECT id FROM contracts WHERE candidate_id=?").all(id).map((r) => `contract:${r.id}`);
      const msgs = db.prepare(`SELECT id FROM message_log WHERE ref IN (${inList([`candidate:${id}`, ...cts])})`).all(`candidate:${id}`, ...cts).map((r) => r.id);
      return { start: { messages: msgs }, names: candNames(c), number: c.ref_no || `C-${id}`, title_ar: c.name_ar, title_en: c.name_en };
    }
    if (type === "file") {
      const f = db.prepare(`SELECT * FROM rec_files WHERE id=? AND kind IN (${CAND_FILE_KINDS.map(() => "?").join(",")})`).get(id, ...CAND_FILE_KINDS);
      if (!f) throw notFound();
      const c = candOf(f.candidate_id);
      return { start: { files: [id] }, names: [...candNames(c), f.name].filter(Boolean), number: `F-${id}`, title_ar: c.name_ar, title_en: c.name_en, file: f.name };
    }
    throw notFound();
  };

  const plan = (type, id, unlink) => {
    const T = target(type, id);
    const S = collect(db, T.start, { unlink });
    const d = describe(ctx, S);
    const vac = type === "vacancy" ? db.prepare("SELECT COUNT(*) n FROM rec_candidates WHERE vacancy_id=?").get(Number(id)).n : 0;
    return { type, id: Number(id), env: envName(ctx.appEnv), title_ar: T.title_ar || null, title_en: T.title_en || null, confirm: T.names[0] || T.number, confirm_names: T.names.length ? T.names.slice(0, 2) : [T.number], at: T.at, by_ar: T.by_ar, by_en: T.by_en, file: T.file,
      vacancy_candidates: vac, ...d, S, T };
  };
  const strip = (p) => { const { S, T, ...rest } = p; return rest; };

  api.get("/api/rec-delete/:type/:id", (req, res) => {
    needAdmin(req.sess);
    if (!TYPES.includes(req.params.type)) throw notFound();
    send(req, res, 200, strip(plan(req.params.type, req.params.id, req.query.get("candidates") === "unlink")));
  });
  api.post("/api/rec-delete/:type/:id", async (req, res) => {
    needAdmin(req.sess);
    if (!TYPES.includes(req.params.type)) throw notFound();
    const b = await readJson(req);
    const unlink = b.candidates === "unlink";
    if (req.params.type === "vacancy" && !["unlink", "delete"].includes(b.candidates)) {
      const n = db.prepare("SELECT COUNT(*) n FROM rec_candidates WHERE vacancy_id=?").get(Number(req.params.id)).n;
      if (n) throw Object.assign(new HttpError(400, "required", "Choose: delete its candidates too, or keep them unlinked"), { field: "candidates" });
    }
    const p = plan(req.params.type, req.params.id, unlink);
    if (p.blocked.length) throw Object.assign(new HttpError(409, p.blocked[0].code, p.blocked[0].message), { extra: { blocked: p.blocked } });
    if (!p.T.names.map(fold).includes(fold(b.confirm))) throw Object.assign(new HttpError(400, "confirm", "Type the name exactly as shown to confirm"), { field: "confirm" });
    execute(ctx, p.S, req.sess.user.id, { type: req.params.type, number: p.T.number });
    send(req, res, 200, { ok: true, deleted: p.counts });
  });

  // ---------- delete all recruitment test data (dev only) ----------
  const devOnly = () => { if (isLive(ctx)) throw new HttpError(403, "live", "Deleting all recruitment data is not available on the live system"); };
  const everything = () => collect(db, {
    vacancies: db.prepare("SELECT id FROM rec_vacancies").all().map((r) => r.id),
    candidates: db.prepare("SELECT id FROM rec_candidates").all().map((r) => r.id),
    contracts: db.prepare("SELECT id FROM contracts").all().map((r) => r.id),
    // files of candidates and contracts, and uploads nobody submitted (an application never finished)
    files: db.prepare("SELECT id FROM rec_files WHERE candidate_id IS NOT NULL OR contract_id IS NOT NULL OR upload_key IS NOT NULL").all().map((r) => r.id),
    messages: db.prepare("SELECT id FROM message_log WHERE ref LIKE 'candidate:%' OR ref LIKE 'contract:%'").all().map((r) => r.id),
  });
  api.get("/api/rec-delete/all", (req, res) => {
    needAdmin(req.sess); devOnly();
    const d = describe({ ...ctx, appEnv: "dev" }, everything());
    send(req, res, 200, { env: envName(ctx.appEnv), counts: d.counts, employees: d.employees, blocked: d.blocked });
  });
  api.post("/api/rec-delete/all", async (req, res) => {
    needAdmin(req.sess); devOnly();
    const b = await readJson(req);
    if (String(b.confirm || "").trim() !== "DELETE") throw Object.assign(new HttpError(400, "confirm", "Type DELETE to confirm"), { field: "confirm" });
    const S = everything(), d = describe({ ...ctx, appEnv: "dev" }, S);
    if (d.blocked.length) throw Object.assign(new HttpError(409, d.blocked[0].code, d.blocked[0].message), { extra: { blocked: d.blocked } });
    const backup = backupBeforeDelete(ctx);
    execute(ctx, S, req.sess.user.id, { type: "all", number: "all" });
    send(req, res, 200, { ok: true, deleted: d.counts, backup });
  });
}

/** A full backup (database and uploads) with the recruitment files inside it, kept in DATA_DIR/backups. */
export function backupBeforeDelete(ctx) {
  const name = `before-recruitment-delete-${nowIso().replace(/[:.]/g, "-")}.db`;
  const file = fullBackup(ctx, name);
  const b = new DatabaseSync(file);
  try {
    b.exec("CREATE TABLE backup_rec_files(id INTEGER PRIMARY KEY, data BLOB NOT NULL)");
    const ins = b.prepare("INSERT INTO backup_rec_files(id,data) VALUES(?,?)");
    b.exec("BEGIN");
    for (const r of ctx.db.prepare("SELECT id FROM rec_files").all()) { const buf = readRecFile(ctx, r.id); if (buf) ins.run(r.id, buf); }
    b.exec("COMMIT");
  } finally { b.close(); }
  return name;
}
