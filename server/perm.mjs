/* Role and permission checks — the single place the spec §4 matrix lives. The UI only mirrors these. */
const ALL_VIEW = ["hr", "accounts", "ceo", "chairman", "admin"];
/** Top management: may approve or reject any pending request in the company (never their own). */
export const TOP = ["ceo", "chairman"];
// a consultant (read-only, for a fixed period) sees staff, requests and reports — not the audit log
const CONSULT_VIEW = [...ALL_VIEW, "consultant"];
const MATRIX = {
  "employee.viewAll": CONSULT_VIEW,
  "employee.edit": ["hr", "admin"],
  "ledger.adjust": ["hr", "admin"],
  "import.run": ["hr", "admin"],
  "settings.edit": ["admin"],
  "users.manage": ["admin"],
  "audit.view": ["admin"], // the system audit log: Admin only
  "requests.viewAll": CONSULT_VIEW,
};

/** The PRO duty (Public Relations Officer): ticked on an employee's profile by HR / Admin — whoever holds it follows the
 * documents that expire. Documents only: nothing about leave, attendance or pay comes with it. */
export const hasProDuty = (sess) => !!(sess && sess.employee && sess.employee.pro_duty && ["active", "on_leave"].includes(sess.employee.status));
/** Who sees which documents on the document tracker:
 * - people: the staff's and their families' papers (view, edit, renew) — Admin, HR and the PRO
 * - company: the companies' documents (view, download) — Admin, the PRO, the CEO and the Chairman (never HR)
 * - companyEdit: add, edit and renew company documents — Admin and the PRO */
export function docAccess(sess) {
  const role = sess ? sess.user.role : null, pro = hasProDuty(sess);
  return { people: role === "hr" || role === "admin" || pro, company: role === "admin" || pro || role === "ceo" || role === "chairman", companyEdit: role === "admin" || pro };
}
/** Staff and family documents (the PRO, HR and Admin). */
export const isPro = (sess) => docAccess(sess).people;

export function can(sess, action, target) {
  if (!sess) return false;
  const role = sess.user.role;
  if (action === "request.decide") return role === "admin" || (!!target && target.approver_user_id === sess.user.id);
  const roles = MATRIX[action];
  if (!roles) throw new Error(`unknown permission ${action}`);
  return roles.includes(role);
}

/** Department ids whose team this employee sees and approves: as the department's manager, or as its head (unless HR
 * turned the head's team view off for that department). */
export function approvedDepartments(db, employeeId) {
  if (!employeeId) return [];
  return db.prepare("SELECT id FROM departments WHERE active=1 AND (approver_employee_id=? OR (head_employee_id=? AND head_team=1))").all(employeeId, employeeId).map((r) => r.id);
}
/** The head of a person's department who approves first (set, team view on, a login, not the person). Employee id or null. */
export function deptHeadOf(db, emp) {
  if (!emp || !emp.department_id) return null;
  const d = db.prepare("SELECT head_employee_id h, head_team t, approver_employee_id m FROM departments WHERE id=? AND active=1").get(emp.department_id);
  if (!d || !d.h || !d.t || d.h === emp.id) return null;
  return d.h;
}
/** Active staff whose direct manager is this employee (HR assigns it on the profile). */
export function directReports(db, employeeId) {
  if (!employeeId) return [];
  return db.prepare("SELECT id FROM employees WHERE manager_employee_id=? AND status IN ('active','on_leave')").all(employeeId).map((r) => r.id);
}
/** Approves requests: a department's approver, or someone's direct manager. */
export const isApprover = (db, employeeId) => approvedDepartments(db, employeeId).length > 0 || directReports(db, employeeId).length > 0;

/** May this session see this employee's profile and leave? */
export function canViewEmployee(db, sess, emp) {
  if (!emp) return false;
  if (can(sess, "employee.viewAll")) return true;
  if (sess.employee && sess.employee.id === emp.id) return true;
  if (sess.employee && emp.manager_employee_id === sess.employee.id) return true; // their direct manager
  return approvedDepartments(db, sess.employee && sess.employee.id).includes(emp.department_id);
}
