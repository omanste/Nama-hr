/* Users ‹ Excel: Admin downloads every login as a spreadsheet and brings changes back the same way.
 * The browser reads the .xlsx (SheetJS) and sends its rows here; the same rows are first checked with nothing saved
 * (dry: true → the preview), then applied. One row per login: username, role, active (yes/no), staff number (the
 * HR › Employees profile it opens). A known username is updated (role, active, linked profile); a new one is created
 * with a one-time password nobody knows — and, if Admin ticks it, a "Choose your password" link by WhatsApp/e-mail.
 * Passwords are never in the file and never changed by an import. Your own admin access and the last active admin
 * can't be removed. Every change is in the audit log. */
import { tx, txDry } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { can } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { createUser, ROLES, normEmpNo } from "./employees.mjs";
import { rerouteFallbacks } from "./requests.mjs";

export const MAX_ROWS = 1000;
const YES = new Set(["1", "yes", "y", "true", "active", "نعم", "مفعل", "مفعّل", "فعال"]);
const NO = new Set(["0", "no", "n", "false", "inactive", "لا", "موقوف", "معطل"]);
const cell = (v) => String(v ?? "").trim();

/** Check and apply the rows (inside a transaction). Returns {rows: [{n, username, action, changes, error}], counts, created}. */
export function applyRows(db, sess, rows) {
  const out = [], created = [], seen = new Set();
  const activeAdmins = () => db.prepare("SELECT count(*) n FROM users WHERE role='admin' AND active=1").get().n;
  rows.forEach((r0, i) => {
    const n = i + 2; // the spreadsheet row (row 1 is the header)
    const username = cell(r0.username).toLowerCase();
    const row = { n, username, action: "same", changes: [], error: null };
    out.push(row);
    try {
      if (!username) throw new Error("username is empty");
      if (seen.has(username)) throw new Error("this username is twice in the file");
      seen.add(username);
      const role = cell(r0.role).toLowerCase() || null;
      if (role && !ROLES.includes(role)) throw new Error(`unknown role "${r0.role}" (${ROLES.join(", ")})`);
      const a = cell(r0.active).toLowerCase();
      const active = a === "" ? null : YES.has(a) ? 1 : NO.has(a) ? 0 : undefined;
      if (active === undefined) throw new Error(`active must be yes or no ("${r0.active}")`);
      const no = cell(r0.emp_no);
      let empId = null;
      if (no) {
        const e = db.prepare("SELECT id FROM employees WHERE upper(emp_no)=upper(?)").get(normEmpNo(no));
        if (!e) throw new Error(`no employee with staff number ${no}`);
        empId = e.id;
      }
      const cur = db.prepare("SELECT id, username, role, active, employee_id FROM users WHERE username=?").get(username);
      if (empId) {
        const other = db.prepare("SELECT username FROM users WHERE employee_id=? AND username<>?").get(empId, username);
        if (other) throw new Error(`staff number ${no} already has the login ${other.username}`);
      }
      if (!cur) {
        const made = createUser(db, sess, { username, role: role || "staff", employee_id: empId });
        if (active === 0) db.prepare("UPDATE users SET active=0 WHERE id=?").run(made.user.id);
        row.action = "new"; row.changes = [`role ${made.user.role}`, ...(empId ? [`staff ${no}`] : []), ...(active === 0 ? ["inactive"] : [])];
        created.push({ id: made.user.id, username, tempPassword: made.tempPassword });
        return;
      }
      const next = { role: role || cur.role, active: active ?? cur.active, employee_id: no ? empId : cur.employee_id };
      if (cur.id === sess.user.id && (next.role !== "admin" || !next.active)) throw new Error("you cannot remove your own admin access");
      if (cur.role === "admin" && cur.active && (next.role !== "admin" || !next.active) && activeAdmins() <= 1) throw new Error("the last active admin stays");
      if (next.role !== cur.role) row.changes.push(`role ${cur.role} → ${next.role}`);
      if (next.active !== cur.active) row.changes.push(next.active ? "activated" : "deactivated");
      if (next.employee_id !== cur.employee_id) row.changes.push(`staff ${no}`);
      if (!row.changes.length) return;
      db.prepare("UPDATE users SET role=?, active=?, employee_id=? WHERE id=?").run(next.role, next.active, next.employee_id, cur.id);
      if (!next.active) db.prepare("DELETE FROM sessions WHERE user_id=?").run(cur.id);
      audit(db, sess.user.id, "user.update", "user", cur.id, cur, { ...next, id: cur.id, username, via: "excel import" });
      row.action = "update";
    } catch (e) { if (e instanceof HttpError && e.status >= 500) throw e; row.action = "error"; row.error = e.message; }
  });
  const counts = { new: 0, update: 0, same: 0, error: 0 };
  for (const r of out) counts[r.action]++;
  return { rows: out, counts, created };
}

export function registerUsersIo(api, ctx) {
  const { db } = ctx;
  api.post("/api/users/import", async (req, res) => {
    if (!can(req.sess, "users.manage")) throw new HttpError(403, "forbidden", "You do not have permission for this");
    const b = await readJson(req, 4 * 1024 * 1024);
    if (!Array.isArray(b.rows) || !b.rows.length) throw Object.assign(new HttpError(400, "invalid", "The file has no rows"), { field: "file" });
    if (b.rows.length > MAX_ROWS) throw Object.assign(new HttpError(400, "invalid", `At most ${MAX_ROWS} rows`), { field: "file" });
    const preview = txDry(db, () => applyRows(db, req.sess, b.rows));
    if (b.dry !== false) return send(req, res, 200, { ...preview, created: undefined, dry: true });
    if (preview.counts.error) throw Object.assign(new HttpError(400, "has_errors", "Fix the rows with errors first"), { rows: preview.rows });
    const done = tx(db, () => {
      const r = applyRows(db, req.sess, b.rows);
      audit(db, req.sess.user.id, "user.import", "user", null, null, r.counts);
      return r;
    });
    rerouteFallbacks(ctx);
    // new logins: a "Choose your password" link (instead of handing out the one-time password) when Admin ticked it
    const sent = [];
    for (const c of done.created) {
      if (!b.send_links || !ctx.sendResetLink) continue;
      const u = db.prepare("SELECT u.*, e.name_ar, e.name_en, e.email, e.mobile FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=?").get(c.id);
      let via = null; try { if (u.active) via = (await ctx.sendResetLink(req, u, req.sess.user.id)).via; } catch (e) { console.error(`import link: ${e.message}`); }
      sent.push({ username: c.username, via });
    }
    send(req, res, 200, { ...done, created: done.created.map((c) => ({ username: c.username, tempPassword: sent.find((s) => s.username === c.username && s.via) ? null : c.tempPassword, link: (sent.find((s) => s.username === c.username) || {}).via || null })) });
  });
}
