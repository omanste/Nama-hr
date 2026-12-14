/* Job titles (المسميات الوظيفية): one fixed list, the job descriptions table. Every person's job is chosen from it
 * (employees.job_id); employees.job_title keeps the chosen title as text ("English | عربي") so every screen, search and
 * export shows it in the reader's language, and job_title_old keeps the free text written before the list (history).
 * The old free texts are matched to the list on the "Match job titles" screen, all at once after a backup. */
import { nowIso, tx } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { fullBackup } from "./backup.mjs";

const bad = (field, message) => Object.assign(new HttpError(400, "invalid", message), { field });
const isHrAdmin = (sess) => ["hr", "admin"].includes(sess.user.role);
const needHrAdmin = (sess) => { if (!isHrAdmin(sess)) throw new HttpError(403, "forbidden", "You do not have permission for this"); };
const str = (v, max = 120) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return s ? s.slice(0, max) : ""; };

/** The text kept on the person: "English | عربي" (the screens show the reader's side), or the one side there is. */
export const jobText = (j) => (j ? (j.title_ar && j.title_en ? `${j.title_en} | ${j.title_ar}` : j.title_en || j.title_ar || null) : null);

/** Written the same way for matching: spaces, case, Arabic letter forms (ة/ه, أ/إ/آ/ا, ى/ي), marks and tatweel. */
export function normTitle(s) {
  return String(s ?? "").toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
/** The sides of a stored text: "English | عربي", or one language. */
export function textSides(s) {
  const v = String(s ?? "").trim();
  const m = /^(.*?)\s+\|\s+(.*)$/.exec(v);
  if (m && !/[؀-ۿ]/.test(m[1]) && /[؀-ۿ]/.test(m[2])) return { en: m[1].trim(), ar: m[2].trim() };
  return /[؀-ۿ]/.test(v) ? { ar: v, en: "" } : { ar: "", en: v };
}
/** The job a free text names (Arabic or English, written either way), active titles first; null when none or unclear. */
export function matchTitle(db, text) {
  const sides = textSides(text), keys = [sides.ar, sides.en, String(text ?? "")].map(normTitle).filter(Boolean);
  if (!keys.length) return null;
  const all = db.prepare("SELECT * FROM job_descriptions ORDER BY active DESC, id").all();
  const hits = all.filter((j) => keys.includes(normTitle(j.title_ar)) || keys.includes(normTitle(j.title_en)));
  const act = hits.filter((j) => j.active);
  const pick = act.length ? act : hits;
  return pick.length === 1 ? pick[0] : null;
}

/** For cleanEmployee: the job chosen (job_id), or a free text matched to the list. Returns the columns to set. */
export function cleanJob(db, body, cur) {
  const out = {};
  if ("job_id" in body) {
    const v = body.job_id === "" || body.job_id === null || body.job_id === undefined ? null : Number(body.job_id);
    if (v === null) { out.job_id = null; out.job_title = null; }
    else {
      const j = Number.isInteger(v) ? db.prepare("SELECT * FROM job_descriptions WHERE id=?").get(v) : null;
      // an archived title isn't offered any more; a record that already has it keeps it
      if (!j || (!j.active && !(cur && cur.job_id === v))) throw bad("job_id", "Choose the job title from the list");
      out.job_id = j.id; out.job_title = jobText(j);
    }
  } else if ("job_title" in body) {
    const text = body.job_title === null || body.job_title === undefined ? "" : String(body.job_title).trim();
    if (!text) { out.job_id = null; out.job_title = null; }
    else if (cur && cur.job_title === text) return out; // unchanged
    else {
      if (text.length > 300) throw bad("job_title", "job_title is too long");
      const j = matchTitle(db, text);
      // a name on the list: its job; otherwise the text waits on the "Match job titles" screen
      if (j) { out.job_id = j.id; out.job_title = jobText(j); } else { out.job_id = null; out.job_title = text; }
    }
  }
  // the free text written before the list is kept, read-only, for history
  if ("job_id" in out && cur && !cur.job_id && cur.job_title && !cur.job_title_old && out.job_title !== cur.job_title) out.job_title_old = cur.job_title;
  return out;
}

/** How many records use a title. */
export function usage(db, id) {
  const n = (sql) => db.prepare(sql).get(id).n;
  return {
    employees: n("SELECT count(*) n FROM employees WHERE job_id=?"),
    vacancies: n("SELECT count(*) n FROM rec_vacancies WHERE job_id=?"),
    candidates: n("SELECT count(*) n FROM rec_candidates WHERE job_id=?"),
  };
}
/** A renamed title: the people with it show the new name (signed contracts keep theirs). */
export function syncJobText(db, j) {
  db.prepare("UPDATE employees SET job_title=? WHERE job_id=?").run(jobText(j), j.id);
}

/** Every free text still not on the list, with how many people have it and a suggestion. */
export function unmatched(db) {
  const rows = db.prepare(`SELECT job_title text, count(*) n, group_concat(coalesce(nullif(name_en,''), name_ar), '، ') people, min(department_id) dept
    FROM employees WHERE job_id IS NULL AND trim(coalesce(job_title,'')) <> '' GROUP BY job_title ORDER BY n DESC, job_title`).all();
  return rows.map((r) => {
    const s = textSides(r.text), m = matchTitle(db, r.text);
    // the department most of them are in, for a new title
    const dep = db.prepare(`SELECT department_id d, count(*) n FROM employees WHERE job_id IS NULL AND job_title=? AND department_id IS NOT NULL GROUP BY department_id ORDER BY n DESC LIMIT 1`).get(r.text);
    return { text: r.text, count: r.n, people: String(r.people || "").split("، ").slice(0, 6), suggest: m ? m.id : null, prefill: { title_ar: s.ar, title_en: s.en, department_id: dep ? dep.d : null } };
  });
}

export function registerJobTitles(api, ctx) {
  const { db } = ctx;
  // the list for choosing (any signed-in person who sets a job: the pickers); counts for HR / Admin
  api.get("/api/job-titles", (req, res) => {
    const items = db.prepare(`SELECT j.id, j.title_ar, j.title_en, j.department_id, j.active, d.name_ar dept_ar, d.name_en dept_en
      FROM job_descriptions j LEFT JOIN departments d ON d.id=j.department_id ORDER BY j.active DESC, coalesce(nullif(j.title_en,''), j.title_ar)`).all().map((x) => ({ ...x }));
    if (isHrAdmin(req.sess)) for (const x of items) x.used = usage(db, x.id);
    send(req, res, 200, { items, can_edit: isHrAdmin(req.sess), unmatched: isHrAdmin(req.sess) ? unmatched(db).length : undefined });
  });
  api.delete("/api/job-titles/:id", (req, res) => {
    needHrAdmin(req.sess);
    const j = db.prepare("SELECT * FROM job_descriptions WHERE id=?").get(Number(req.params.id));
    if (!j) throw new HttpError(404, "not_found", "Not found");
    const u = usage(db, j.id);
    if (u.employees || u.vacancies || u.candidates)
      throw Object.assign(new HttpError(409, "in_use", `In use by ${u.employees} employee(s) and ${u.vacancies} vacancy(ies) — archive it instead`), { extra: { used: u } });
    db.prepare("DELETE FROM job_descriptions WHERE id=?").run(j.id);
    audit(db, req.sess.user.id, "jd.delete", "job_description", j.id, { title_ar: j.title_ar, title_en: j.title_en, department_id: j.department_id }, null);
    send(req, res, 200, { ok: true });
  });
  // the "Match job titles" screen
  api.get("/api/job-titles/unmatched", (req, res) => {
    needHrAdmin(req.sess);
    send(req, res, 200, { items: unmatched(db) });
  });
  api.post("/api/job-titles/match", async (req, res) => {
    needHrAdmin(req.sess);
    const b = await readJson(req);
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) throw bad("items", "Choose a title for at least one line");
    const open = new Set(unmatched(db).map((x) => x.text));
    const plan = items.map((it, i) => {
      const text = String(it.text ?? "");
      if (!open.has(text)) throw Object.assign(bad(`items.${i}`, "This text was already matched — reload the page"), { code: "stale" });
      if (it.job_id) {
        const j = db.prepare("SELECT * FROM job_descriptions WHERE id=?").get(Number(it.job_id));
        if (!j || !j.active) throw bad(`items.${i}.job_id`, "Choose a title from the list");
        return { text, job: j };
      }
      const c = it.create || {};
      const v = { title_ar: str(c.title_ar), title_en: str(c.title_en), department_id: c.department_id ? Number(c.department_id) : null };
      if (!v.title_ar) throw bad(`items.${i}.title_ar`, "Enter the job title in Arabic");
      if (!v.title_en) throw bad(`items.${i}.title_en`, "Enter the job title in English");
      if (!v.department_id || !db.prepare("SELECT 1 FROM departments WHERE id=? AND archived_at IS NULL").get(v.department_id)) throw bad(`items.${i}.department_id`, "Choose the department");
      return { text, create: v };
    });
    // a backup first: nothing changes without one
    const backup = fullBackup(ctx, `before-job-titles-${ctx.today()}-${Date.now()}.db`);
    const by = req.sess.user.id;
    const out = tx(db, () => {
      let people = 0, created = 0;
      const made = new Map();
      for (const p of plan) {
        let j = p.job;
        if (!j) {
          const key = `${normTitle(p.create.title_ar)}|${normTitle(p.create.title_en)}|${p.create.department_id}`;
          j = made.get(key) || matchTitle(db, `${p.create.title_en} | ${p.create.title_ar}`);
          if (!j || j.department_id !== p.create.department_id) {
            const id = Number(db.prepare("INSERT INTO job_descriptions(title_ar,title_en,department_id,data,updated_by,updated_at) VALUES(?,?,?,'{}',?,?)").run(p.create.title_ar, p.create.title_en, p.create.department_id, by, nowIso()).lastInsertRowid);
            j = db.prepare("SELECT * FROM job_descriptions WHERE id=?").get(id);
            audit(db, by, "jd.create", "job_description", id, null, { title_ar: j.title_ar, title_en: j.title_en, department_id: j.department_id, via: "match" });
            created++;
          }
          made.set(key, j);
        }
        const ids = db.prepare("SELECT id FROM employees WHERE job_id IS NULL AND job_title=?").all(p.text).map((x) => x.id);
        db.prepare("UPDATE employees SET job_title_old=coalesce(job_title_old, job_title), job_id=?, job_title=?, updated_at=? WHERE job_id IS NULL AND job_title=?").run(j.id, jobText(j), nowIso(), p.text);
        for (const id of ids) audit(db, by, "employee.job_match", "employee", id, { job_title: p.text }, { job_id: j.id, job_title: jobText(j) });
        people += ids.length;
      }
      audit(db, by, "job_titles.match", "job_description", null, null, { lines: plan.length, people, created, backup: backup.split(/[\\/]/).pop() });
      return { people, created, lines: plan.length };
    });
    send(req, res, 200, { ...out, backup: backup.split(/[\\/]/).pop(), left: unmatched(db).length });
  });
}
