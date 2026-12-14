/* The requests log: organised views of leave, permissions, breaks, external tasks, extra time and corrections.
 *  - awaiting: what this login can decide now (new, or waiting for HR / the manager), oldest first, with the waiting time;
 *  - by status: one page of 25 at a time, with a count for each status (Pending, Approved, Rejected, Returned, All);
 *  - by employee: a line per person with their totals in the period;
 *  - history: one person's requests, newest first, with who decided and the comments.
 * Who sees what is unchanged: HR / Admin (and the other "all requests" roles) everyone; a manager their team (their
 * departments, their direct reports, and requests sent to them) and their own; staff only their own. */
import { send, HttpError } from "./http.mjs";
import { can, canViewEmployee, approvedDepartments } from "./perm.mjs";
import { PERMISSION_TYPES } from "./leave.mjs";

const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
const bad = (m) => new HttpError(400, "invalid", m);
const iso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
const q = (xs) => `(${xs.map((x) => `'${x}'`).join(",")})`;
/** Request types in the groups the page filters by. */
export const GROUPS = {
  leave: ["annual", "emergency", "sick", "bereavement", "marriage", "paternity", "maternity", "hajj", "umrah", "exam", "patient_care", "childcare", "unpaid", "comp_day"],
  permission: PERMISSION_TYPES.filter((t) => t !== "break"), // early leave, late arrival
  break: ["break"], mission: ["mission"], trip: ["trip"], remote: ["remote"], overtime: ["overtime"], other: ["correction"],
};
export const LOG_STATUSES = ["pending", "approved", "rejected", "returned", "cancelled"];

/** Who this login may see: { sql, args } to AND into the WHERE (r = request, e = employee). */
export function scopeOf(db, sess) {
  if (can(sess, "requests.viewAll")) return { sql: "1=1", args: [], all: true };
  const own = sess.employee ? sess.employee.id : -1;
  const depts = approvedDepartments(db, sess.employee && sess.employee.id);
  const team = sess.employee && (depts.length || db.prepare("SELECT 1 FROM employees WHERE manager_employee_id=? LIMIT 1").get(own));
  if (team || sess.user.role === "manager") return {
    sql: `(r.employee_id=? OR e.manager_employee_id=? OR r.approver_user_id=? OR r.alt_approver_user_id=?${depts.length ? ` OR e.department_id IN (${depts.map(() => "?").join(",")})` : ""})`,
    args: [own, own, sess.user.id, sess.user.id, ...depts], team: true,
  };
  return { sql: "r.employee_id=?", args: [own], own: true };
}

/** The filters every view shares: type group, the request's dates (from / to), department, employee, a search. */
function filters(qs) {
  const where = [], args = [];
  const g = qs.get("group");
  if (g) { if (!GROUPS[g]) throw bad("unknown request type"); where.push(`r.type IN ${q(GROUPS[g])}`); }
  const from = qs.get("from"), to = qs.get("to");
  if (from) { if (!iso(from)) throw bad("from must be a date"); where.push("r.end_date>=?"); args.push(from); }
  if (to) { if (!iso(to)) throw bad("to must be a date"); where.push("r.start_date<=?"); args.push(to); }
  const dept = qs.get("dept");
  if (dept) { if (dept === "none") where.push("e.department_id IS NULL"); else { where.push("e.department_id=?"); args.push(Number(dept)); } }
  const emp = qs.get("employee");
  if (emp) { where.push("r.employee_id=?"); args.push(Number(emp)); }
  const s = String(qs.get("q") || "").trim().toLowerCase();
  if (s) { where.push("(lower(e.name_ar) LIKE ? OR lower(e.name_en) LIKE ? OR lower(e.emp_no) LIKE ? OR lower(coalesce(r.reason,'')) LIKE ?)"); args.push(...Array(4).fill(`%${s}%`)); }
  return { where, args };
}

// a request with the names the page shows: the person and department, who decided and who approved first
const SELECT = `SELECT r.id, r.employee_id, r.type, r.start_date, r.end_date, r.early_time, r.end_time, r.minutes, r.reason, r.status, r.created_at,
    r.decided_at, r.decided_by, r.first_approved_by, r.decision_comment, r.route_reason, r.first_approved_at, r.approver_user_id, r.alt_approver_user_id, r.details, r.relation, r.event_date, r.comp_choice,
    e.emp_no, e.name_ar, e.name_en, e.department_id, d.name_ar dept_ar, d.name_en dept_en,
    du.username decided_username, de.name_ar decided_ar, de.name_en decided_en,
    fe.name_ar first_ar, fe.name_en first_en, fu.username first_username,
    -- waiting since: sent, sent again after a return, or passed on to HR after the manager — whichever came last
    max(r.created_at, coalesce(r.first_approved_at, ''), coalesce((SELECT max(at) FROM request_events x WHERE x.request_id=r.id AND x.action='resubmitted'), '')) waiting_since
  FROM leave_requests r JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id
  LEFT JOIN users du ON du.id=r.decided_by LEFT JOIN employees de ON de.id=du.employee_id
  LEFT JOIN users fu ON fu.id=r.first_approved_by LEFT JOIN employees fe ON fe.id=fu.employee_id`;

export function registerRequestsLog(api, ctx) {
  const { db } = ctx;

  // by status: a page of 25 (or every row, for the exports), and the count of each status with the same filters
  api.get("/api/requests/log", (req, res) => {
    const S = scopeOf(db, req.sess), F = filters(req.query);
    const base = [S.sql, ...F.where], args = [...S.args, ...F.args];
    const counts = Object.fromEntries([...LOG_STATUSES, "all"].map((k) => [k, 0]));
    for (const c of db.prepare(`SELECT r.status, count(*) n FROM leave_requests r JOIN employees e ON e.id=r.employee_id WHERE ${base.join(" AND ")} GROUP BY r.status`).all(...args)) {
      counts[c.status] = c.n; counts.all += c.n;
    }
    const status = req.query.get("status") || "";
    if (status && !LOG_STATUSES.includes(status)) throw bad("unknown status");
    const where = status ? [...base, "r.status=?"] : base, wargs = status ? [...args, status] : args;
    const per = req.query.get("per") === "all" ? 5000 : 25, page = Math.max(1, Number(req.query.get("page")) || 1);
    const total = status ? counts[status] : counts.all;
    const items = db.prepare(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`).all(...wargs, per, (page - 1) * per);
    send(req, res, 200, { items, total, page, per, counts, scope: S.all ? "all" : S.team ? "team" : "own" });
  });

  // waiting for this login's decision now (new, or with HR / the manager), oldest first
  api.get("/api/requests/awaiting", (req, res) => {
    const sess = req.sess, today = ctx.today(), own = sess.employee ? sess.employee.id : -1;
    const where = ["r.status='pending'", "r.employee_id<>?"], args = [own];
    if (sess.user.role !== "admin" && !["ceo", "chairman"].includes(sess.user.role)) {
      where.push(`(r.approver_user_id=? OR r.alt_approver_user_id=? OR r.approver_user_id IN (SELECT approver_user_id FROM approver_cover WHERE deputy_user_id=? AND start_date<=? AND end_date>=?)
        ${sess.user.role === "hr" ? "OR r.route_reason='hr_final'" : ""})`);
      args.push(sess.user.id, sess.user.id, sess.user.id, today, today);
    }
    const items = db.prepare(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY waiting_since ASC, r.id ASC LIMIT 500`).all(...args);
    send(req, res, 200, { items, count: items.length, now: new Date().toISOString() });
  });

  // a line per person: their totals in the period (same filters as the list, every status)
  api.get("/api/requests/by-employee", (req, res) => {
    const S = scopeOf(db, req.sess), F = filters(req.query);
    const rows = db.prepare(`SELECT e.id employee_id, e.emp_no, e.name_ar, e.name_en, d.name_ar dept_ar, d.name_en dept_en, count(*) total,
        sum(r.status='pending') pending, sum(r.status='approved') approved, sum(r.status='rejected') rejected, sum(r.status='returned') returned, sum(r.status='cancelled') cancelled
      FROM leave_requests r JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE ${[S.sql, ...F.where].join(" AND ")} GROUP BY e.id ORDER BY e.emp_no`).all(...S.args, ...F.args);
    send(req, res, 200, { items: rows });
  });

  // one person's requests, newest first, with who decided and every comment (the "Requests" tab of their file)
  api.get("/api/requests/history/:employeeId", (req, res) => {
    const emp = db.prepare("SELECT * FROM employees WHERE id=?").get(Number(req.params.employeeId));
    if (!emp) throw new HttpError(404, "not_found", "No such person");
    const own = req.sess.employee && req.sess.employee.id === emp.id;
    if (!own && !canViewEmployee(db, req.sess, emp) && !can(req.sess, "requests.viewAll")) throw forbidden();
    const items = db.prepare(`${SELECT} WHERE r.employee_id=? ORDER BY r.created_at DESC, r.id DESC LIMIT 1000`).all(emp.id);
    const ev = db.prepare(`SELECT ev.request_id, ev.action, ev.at, ev.comment, u.username, e.name_ar, e.name_en FROM request_events ev
      LEFT JOIN users u ON u.id=ev.actor_user_id LEFT JOIN employees e ON e.id=u.employee_id
      WHERE ev.request_id IN (SELECT id FROM leave_requests WHERE employee_id=?) ORDER BY ev.id`).all(emp.id);
    const by = new Map(); for (const x of ev) (by.get(x.request_id) || by.set(x.request_id, []).get(x.request_id)).push(x);
    send(req, res, 200, { employee: { id: emp.id, emp_no: emp.emp_no, name_ar: emp.name_ar, name_en: emp.name_en }, items: items.map((r) => ({ ...r, events: by.get(r.id) || [] })) });
  });
}
