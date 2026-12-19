/* Users & permissions › Align usernames with staff IDs · مطابقة أسماء المستخدمين مع الأرقام الوظيفية (system admin only).
 * A staff account's username is its employee's staff ID in lower case (NAMA-005 → nama-005). Admin accounts keep their
 * own username; an account with no employee is listed, never changed. The preview changes nothing; "Apply" takes a full
 * HR backup, then renames in one transaction and two passes (every account to a temporary name first, then to its final
 * one) so no two accounts clash, audits each rename (old → new), and checks that nothing else about any account changed.
 * Everything tied to an account (requests, history, password, two-step, passkeys, sessions) hangs on its id, not its name.
 * Sign-in is not affected: staff sign in with their e-mail or staff ID, Admin with the username. */
import { randomBytes } from "node:crypto";
import { tx } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { backupBeforeChange } from "./hrbackup.mjs";

/** The username a staff account gets from its employee's staff ID: lower case, only letters, digits, dot, dash, underscore. */
export const staffUsername = (empNo) => String(empNo || "").trim().toLowerCase().replace(/[^a-z0-9._-]/g, "");
const ok = (u) => /^[a-z0-9._-]{2,40}$/.test(u);
/** Whether an account's username follows its staff ID: linked to an employee and not an Admin account. */
export const followsStaffId = (role, employeeId) => role !== "admin" && !!employeeId;

export function alignPreview(db) {
  const users = db.prepare(`SELECT u.id, u.username, u.role, u.active, u.employee_id, e.emp_no, e.name_ar, e.name_en, e.status
    FROM users u LEFT JOIN employees e ON e.id=u.employee_id ORDER BY u.username`).all();
  const perEmp = new Map(), perNo = new Map();
  for (const u of users) if (u.employee_id) perEmp.set(u.employee_id, (perEmp.get(u.employee_id) || 0) + 1);
  for (const e of db.prepare("SELECT id, emp_no FROM employees").all()) { const k = staffUsername(e.emp_no); if (k) perNo.set(k, (perNo.get(k) || 0) + 1); }
  const pick = (u) => ({ id: u.id, username: u.username, role: u.role, active: !!u.active, employee_id: u.employee_id || null, emp_no: u.emp_no || null, name_ar: u.name_ar || null, name_en: u.name_en || null });
  const renames = [], problems = [], admins = [];
  let aligned = 0;
  for (const u of users) {
    if (u.role === "admin") { admins.push(pick(u)); continue; }
    if (!u.employee_id || u.emp_no === null || u.emp_no === undefined) { problems.push({ ...pick(u), problem: "no_employee" }); continue; }
    const to = staffUsername(u.emp_no);
    if (perEmp.get(u.employee_id) > 1) { problems.push({ ...pick(u), to, problem: "two_accounts" }); continue; }
    if (!ok(to)) { problems.push({ ...pick(u), to, problem: "no_staff_id" }); continue; }
    if (perNo.get(to) > 1) { problems.push({ ...pick(u), to, problem: "duplicate_staff_id" }); continue; }
    if (u.username === to) { aligned++; continue; }
    renames.push({ ...pick(u), to });
  }
  // a new name already held by an account that is not being renamed (an Admin, an account with no employee, a problem):
  // that one is listed instead; dropping it keeps its own name held, so check again until nothing changes
  for (let again = true; again;) {
    again = false;
    const still = new Set(renames.map((r) => r.id));
    const keep = new Map(users.filter((u) => !still.has(u.id)).map((u) => [u.username.toLowerCase(), u]));
    for (const r of [...renames]) { const h = keep.get(r.to); if (h) { renames.splice(renames.indexOf(r), 1); problems.push({ ...r, problem: "name_taken", held_by: h.username }); again = true; } }
  }
  return { renames, problems, admins, aligned, accounts: users.length };
}

/** HR changed a staff ID: the account's username follows (audited), when the new name is free. Inside a transaction. */
export function followStaffId(db, actorId, emp, oldNo) {
  const u = db.prepare("SELECT id, username, role, employee_id FROM users WHERE employee_id=?").all(emp.id);
  if (u.length !== 1 || !followsStaffId(u[0].role, u[0].employee_id)) return null;
  const to = staffUsername(emp.emp_no);
  if (!ok(to) || u[0].username === to) return null;
  const taken = db.prepare("SELECT username FROM users WHERE username=? AND id<>?").get(to, u[0].id);
  if (taken) { audit(db, actorId, "user.rename_skipped", "user", u[0].id, { username: u[0].username }, { username: to, reason: "name taken", emp_no_from: oldNo, emp_no_to: emp.emp_no }); return null; }
  db.prepare("UPDATE users SET username=? WHERE id=?").run(to, u[0].id);
  audit(db, actorId, "user.rename", "user", u[0].id, { username: u[0].username }, { username: to, reason: "Staff ID changed", emp_no_from: oldNo, emp_no_to: emp.emp_no });
  return { from: u[0].username, to };
}

export function registerUsersAlign(api, ctx) {
  const { db } = ctx;
  const admin = (sess) => { if (sess.user.role !== "admin") throw new HttpError(403, "forbidden", "You do not have permission for this"); };
  api.get("/api/users/align", (req, res) => { admin(req.sess); send(req, res, 200, alignPreview(db)); });
  api.post("/api/users/align/apply", async (req, res) => {
    admin(req.sess);
    // only what the admin saw in the preview, and only if it is still the same rename
    const seen = new Map(((await readJson(req)).renames || []).map((r) => [Number(r.id), String(r.to || "")]));
    const todo = alignPreview(db).renames.filter((r) => seen.get(r.id) === r.to);
    if (!todo.length) throw new HttpError(400, "nothing", "Nothing to rename — check again");
    const backup = backupBeforeChange(ctx, req.sess.user.id, `${req.sess.user.username} (before aligning usernames with staff IDs)`);
    const snap = () => db.prepare("SELECT * FROM users ORDER BY id").all().map(({ username, ...rest }) => JSON.stringify(rest)).join("\n");
    const before = snap();
    tx(db, () => {
      const tag = randomBytes(4).toString("hex");
      const set = db.prepare("UPDATE users SET username=? WHERE id=?");
      for (const r of todo) set.run(`tmp-${tag}-${r.id}`, r.id); // pass 1: every account to a name no one has
      for (const r of todo) {                                       // pass 2: the final names
        set.run(r.to, r.id);
        audit(db, req.sess.user.id, "user.rename", "user", r.id, { username: r.username }, { username: r.to, emp_no: r.emp_no, reason: "Aligned with the staff ID" });
      }
    });
    send(req, res, 200, { applied: todo.map((r) => ({ id: r.id, from: r.username, to: r.to })), backup, nothingElseChanged: snap() === before });
  });
}
