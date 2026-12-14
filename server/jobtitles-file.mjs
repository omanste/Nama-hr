/* The approved job titles file (HR, Admin): management reviews the proposed list in Excel ("القائمة المقترحة" — one
 * title per job under its department, Arabic and English, with "موافقة الإدارة"; "مطابقة الموظفين" — each person's
 * proposed department and title). The page reads the file and sends its rows; here they are checked (preview: what
 * would change, what is skipped and why) and, when HR applies, saved after a full backup: approved titles are added or
 * completed, each person gets the title (and the department, when it changed). Rows with a management note are applied
 * only once HR confirms the title cells were updated. Nothing changes before "Apply". */
import { nowIso, tx } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { fullBackup } from "./backup.mjs";
import { jobText, normTitle, syncJobText } from "./jobtitles.mjs";
import { normEmpNo } from "./employees.mjs";
import { rerouteFor } from "./requests.mjs";

const needHrAdmin = (sess) => { if (!["hr", "admin"].includes(sess.user.role)) throw new HttpError(403, "forbidden", "You do not have permission for this"); };
const s = (v, max = 160) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const blank = (v) => !v || v === "—" || v === "-";
// "موافق" / "موافق مع تعديل" / "غير موافق" (and the English words)
const decisionOf = (v) => {
  const x = normTitle(v);
  if (!x) return "none";
  if (/غير موافق|مرفوض|^لا$|not approved|reject|^no$/.test(x)) return "rejected";
  if (/موافق|approved|^yes$|^ok$|نعم/.test(x)) return "approved";
  return "none";
};

/** The plan for the file's rows: every row with its outcome; `run` lists only what would be saved. */
export function approvedPlan(db, body) {
  const titlesIn = Array.isArray(body.titles) ? body.titles.slice(0, 500) : [], peopleIn = Array.isArray(body.people) ? body.people.slice(0, 2000) : [];
  if (!titlesIn.length && !peopleIn.length) throw Object.assign(new HttpError(400, "invalid", "The file has no rows to read"), { field: "file" });
  const confirmed = new Set((Array.isArray(body.confirmed) ? body.confirmed : []).map(String));
  const depts = db.prepare("SELECT id, name_ar, name_en FROM departments WHERE archived_at IS NULL").all();
  const deptOf = (ar, en) => { const k = [normTitle(ar), normTitle(en)].filter(Boolean); return k.length ? depts.find((d) => k.includes(normTitle(d.name_ar)) || k.includes(normTitle(d.name_en))) || null : null; };
  const jobs = db.prepare("SELECT * FROM job_descriptions").all();
  const sameJob = (deptId, ar, en) => jobs.find((j) => j.department_id === deptId && ((ar && normTitle(j.title_ar) === normTitle(ar)) || (en && normTitle(j.title_en) === normTitle(en))));

  // 1. the titles
  const titles = [], approved = []; // approved: {dept, ar, en, job?} — what people may be given
  for (const r0 of titlesIn) {
    const r = { row: Number(r0.row) || 0, dept: s(r0.dept), dept_en: s(r0.dept_en), ar: s(r0.ar, 120), en: s(r0.en, 120), decision: decisionOf(r0.decision), note: s(r0.note, 500) };
    const key = `t:${r.row}`, out = { ...r, key };
    if (blank(r.ar) && blank(r.en)) continue;
    if (r.decision === "rejected") { titles.push({ ...out, outcome: "rejected" }); continue; }
    if (r.decision === "none") { titles.push({ ...out, outcome: "undecided" }); continue; }
    const d = deptOf(r.dept, r.dept_en);
    if (!d) { titles.push({ ...out, outcome: "error", reason: "unknown_department" }); continue; }
    if (blank(r.ar) || blank(r.en)) { titles.push({ ...out, outcome: "error", reason: "both_languages" }); continue; }
    if (r.note && !confirmed.has(key)) { titles.push({ ...out, dept_id: d.id, outcome: "check" }); continue; }
    if (approved.some((a) => a.dept_id === d.id && (normTitle(a.ar) === normTitle(r.ar) || normTitle(a.en) === normTitle(r.en)))) { titles.push({ ...out, dept_id: d.id, outcome: "error", reason: "duplicate" }); continue; }
    const j = sameJob(d.id, r.ar, r.en);
    const change = j ? (j.title_ar !== r.ar || j.title_en !== r.en || !j.active ? "update" : "same") : "create";
    titles.push({ ...out, dept_id: d.id, job_id: j ? j.id : null, outcome: change, before: j ? { title_ar: j.title_ar, title_en: j.title_en, active: !!j.active } : null });
    approved.push({ dept_id: d.id, ar: r.ar, en: r.en, job: j || null, key });
  }
  const approvedFor = (deptId, ar, en) => approved.find((a) => a.dept_id === deptId && ((ar && normTitle(a.ar) === normTitle(ar)) || (en && normTitle(a.en) === normTitle(en))));

  // 2. the people
  const people = [];
  for (const r0 of peopleIn) {
    const r = { row: Number(r0.row) || 0, emp_no: s(r0.emp_no, 40), dept: s(r0.dept), dept_en: s(r0.dept_en), ar: s(r0.ar, 120), en: s(r0.en, 120), note: s(r0.note, 500) };
    const key = `p:${r.row}`, out = { ...r, key };
    if (!r.emp_no) continue;
    if (blank(r.ar) && blank(r.en)) { people.push({ ...out, outcome: "not_set" }); continue; }
    const e = db.prepare("SELECT id, emp_no, name_ar, name_en, department_id, job_id, job_title, status FROM employees WHERE emp_no=?").get(normEmpNo(r.emp_no));
    if (!e) { people.push({ ...out, outcome: "error", reason: "unknown_employee" }); continue; }
    const who = { id: e.id, name_ar: e.name_ar, name_en: e.name_en };
    const d = blank(r.dept) && blank(r.dept_en) ? (e.department_id ? depts.find((x) => x.id === e.department_id) : null) : deptOf(r.dept, r.dept_en);
    if (!d) { people.push({ ...out, who, outcome: "error", reason: "unknown_department" }); continue; }
    // the title: one approved in this file, or already on the list (active) for that department
    const a = approvedFor(d.id, r.ar, r.en);
    const listed = !a && jobs.find((j) => j.active && j.department_id === d.id && ((r.ar && normTitle(j.title_ar) === normTitle(r.ar)) || (r.en && normTitle(j.title_en) === normTitle(r.en))));
    if (!a && !listed) { people.push({ ...out, who, outcome: "error", reason: "title_not_approved" }); continue; }
    if (r.note && !confirmed.has(key)) { people.push({ ...out, who, outcome: "check" }); continue; }
    const target = a ? { key: a.key, job_id: a.job ? a.job.id : null, ar: a.ar, en: a.en } : { key: null, job_id: listed.id, ar: listed.title_ar, en: listed.title_en };
    const deptChange = d.id !== e.department_id;
    const same = !deptChange && target.job_id && target.job_id === e.job_id && (!a || (a.job && a.job.title_ar === a.ar && a.job.title_en === a.en));
    people.push({ ...out, who, outcome: same ? "same" : "change", dept_id: d.id, dept_change: deptChange, target,
      before: { job_title: e.job_title || null, department_id: e.department_id } });
  }
  const n = (list, o) => list.filter((x) => x.outcome === o).length;
  const summary = { titles: { create: n(titles, "create"), update: n(titles, "update"), same: n(titles, "same"), rejected: n(titles, "rejected"), undecided: n(titles, "undecided"), check: n(titles, "check"), error: n(titles, "error") },
    people: { change: n(people, "change"), same: n(people, "same"), not_set: n(people, "not_set"), check: n(people, "check"), error: n(people, "error"), dept_change: people.filter((p) => p.dept_change && p.outcome === "change").length } };
  return { titles, people, summary, depts: depts.map((d) => ({ id: d.id, name_ar: d.name_ar, name_en: d.name_en })) };
}

export function registerJobTitlesFile(api, ctx) {
  const { db } = ctx;
  api.post("/api/job-titles/approved/preview", async (req, res) => {
    needHrAdmin(req.sess);
    send(req, res, 200, approvedPlan(db, await readJson(req)));
  });
  api.post("/api/job-titles/approved/apply", async (req, res) => {
    needHrAdmin(req.sess);
    const body = await readJson(req);
    const plan = approvedPlan(db, body);
    const todo = plan.titles.filter((x) => x.outcome === "create" || x.outcome === "update"), moves = plan.people.filter((x) => x.outcome === "change");
    if (!todo.length && !moves.length) throw new HttpError(409, "nothing", "Nothing to apply");
    const backup = fullBackup(ctx, `before-job-titles-file-${ctx.today()}-${Date.now()}.db`).split(/[\\/]/).pop();
    const by = req.sess.user.id, file = s(body.file_name, 200) || null;
    const rerouted = [];
    const out = tx(db, () => {
      const made = new Map(); // key → job id
      for (const x of todo) {
        if (x.outcome === "create") {
          const id = Number(db.prepare("INSERT INTO job_descriptions(title_ar,title_en,department_id,data,updated_by,updated_at) VALUES(?,?,?,'{}',?,?)").run(x.ar, x.en, x.dept_id, by, nowIso()).lastInsertRowid);
          audit(db, by, "jd.create", "job_description", id, null, { title_ar: x.ar, title_en: x.en, department_id: x.dept_id, via: "approved_file" });
          made.set(x.key, id);
        } else {
          db.prepare("UPDATE job_descriptions SET title_ar=?, title_en=?, active=1, updated_by=?, updated_at=? WHERE id=?").run(x.ar, x.en, by, nowIso(), x.job_id);
          const j = db.prepare("SELECT * FROM job_descriptions WHERE id=?").get(x.job_id);
          syncJobText(db, j);
          audit(db, by, "jd.update", "job_description", x.job_id, x.before, { title_ar: x.ar, title_en: x.en, active: true, via: "approved_file" });
          made.set(x.key, x.job_id);
        }
      }
      for (const x of plan.titles) if (x.outcome === "same") made.set(x.key, x.job_id);
      let people = 0;
      for (const p of moves) {
        const jobId = p.target.job_id || made.get(p.target.key);
        const j = db.prepare("SELECT * FROM job_descriptions WHERE id=?").get(jobId);
        const cur = db.prepare("SELECT job_id, job_title, job_title_old, department_id FROM employees WHERE id=?").get(p.who.id);
        db.prepare("UPDATE employees SET job_id=?, job_title=?, job_title_old=?, department_id=?, updated_at=? WHERE id=?")
          .run(j.id, jobText(j), cur.job_title_old || (cur.job_id ? null : cur.job_title) || null, p.dept_id, nowIso(), p.who.id);
        audit(db, by, "employee.job_match", "employee", p.who.id, { job_title: cur.job_title, department_id: cur.department_id }, { job_id: j.id, job_title: jobText(j), department_id: p.dept_id, via: "approved_file" });
        if (p.dept_change) rerouted.push(p.who.id);
        people++;
      }
      const summary = { titles_created: todo.filter((x) => x.outcome === "create").length, titles_updated: todo.filter((x) => x.outcome === "update").length, people, departments_changed: rerouted.length };
      audit(db, by, "job_titles.file", "job_description", null, null, { ...summary, file, backup });
      return summary;
    });
    // a new department: the person's waiting requests go to the right approver
    for (const id of rerouted) { try { rerouteFor(ctx, id); } catch (e) { console.error(e); } }
    send(req, res, 200, { ...out, backup });
  });
}
