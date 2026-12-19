/* Admin: departments (with approvers), settings, user accounts. */
import { passkeysOf } from "./passkeys.mjs";
import { paSettings } from "./perm-allowance.mjs";
import { accrualSettings } from "./accrual.mjs";
import { attReminders, cleanReminders, attDay, cleanAttDay } from "./checkin.mjs";
import { tx, getSetting, setSetting } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { can } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { createUser, ROLES, getEmployee } from "./employees.mjs";
import { tempPassword, setPassword, tempExpired, checkPasswordFor } from "./auth.mjs";
import { loginIdOf, pwStateOf } from "./pwlinks.mjs";
import { methodsOf, needs2fa } from "./twofa.mjs";
import { isIsoDate } from "./leave.mjs";
import { rerouteFallbacks, rerouteFor } from "./requests.mjs";
import { shiftTimes, LEGACY_SHIFTS, NEW_SHIFTS, shiftDefs } from "./shifts.mjs";
import { overtimeRates } from "./overtime.mjs";
import { faceidMode, FACEID_MODES } from "./webauthn.mjs";
import { verifyDefaults, CHECKS } from "./verify.mjs";
import { relationList, DEFAULT_RELATIONS, reviewList, relKey, dependentRelationList, DEFAULT_DEPENDENT_RELATIONS } from "./phone.mjs";
import { familyAlerts, cleanFamilyAlerts } from "./family.mjs";

export const DEFAULT_CONTRACT_TYPES = ["Unlimited", "Limited", "Probation", "Part-time"];
/** Leave that needs the CEO's final approval after the manager's (exceptions to the normal policy). */
export const DEFAULT_CEO_FINAL = ["unpaid"];
const FINAL_OK = ["annual", "emergency", "sick", "bereavement", "marriage", "paternity", "maternity", "hajj", "umrah", "exam", "patient_care", "childcare", "unpaid", "comp_day"];
/** Top management and the consultant sit in the Management department: the CEO and the Chairman named in Settings, and
 * anyone with the CEO, Chairman or Consultant login. Returns the people moved (for the audit log). */
export function placeInManagement(db) {
  const dept = db.prepare("SELECT id FROM departments WHERE (lower(name_en)='management' OR name_ar='الإدارة') AND archived_at IS NULL ORDER BY id LIMIT 1").get();
  if (!dept) return [];
  const ids = new Set([getSetting(db, "managers_approver_employee_id", null), getSetting(db, "chairman_employee_id", null),
    ...db.prepare("SELECT employee_id FROM users WHERE role IN ('ceo','chairman','consultant') AND employee_id IS NOT NULL").all().map((u) => u.employee_id)].filter(Boolean).map(Number));
  const moved = [];
  for (const id of ids) {
    const e = db.prepare("SELECT id, department_id FROM employees WHERE id=?").get(id);
    if (e && e.department_id !== dept.id) { db.prepare("UPDATE employees SET department_id=?, updated_at=? WHERE id=?").run(dept.id, new Date().toISOString(), id); moved.push({ id, from: e.department_id, to: dept.id }); }
  }
  return moved;
}
/** "CEO Office" and "Chairman's Office": departments for the people who report to them directly, approved by them. */
function ensureOffices(db) {
  // the Management department: approved by the CEO (unless someone else was chosen for it)
  const ceo = getSetting(db, "managers_approver_employee_id", null);
  if (ceo) db.prepare("UPDATE departments SET approver_employee_id=? WHERE (lower(name_en)='management' OR name_ar='الإدارة') AND approver_employee_id IS NULL").run(ceo);
  for (const [key, setKey, ar, en] of [["managers_approver_employee_id", "ceo_office_dept_id", "مكتب الرئيس التنفيذي", "CEO Office"],
    ["chairman_employee_id", "chairman_office_dept_id", "مكتب رئيس مجلس الإدارة", "Chairman's Office"]]) {
    const who = getSetting(db, key, null);
    if (!who) continue;
    const id = getSetting(db, setKey, null);
    if (id && db.prepare("SELECT 1 FROM departments WHERE id=? AND archived_at IS NULL").get(id)) db.prepare("UPDATE departments SET approver_employee_id=? WHERE id=?").run(who, id);
    else {
      const have = db.prepare("SELECT id FROM departments WHERE (name_en=? OR name_ar=?) AND archived_at IS NULL").get(en, ar);
      const newId = have ? have.id : Number(db.prepare("INSERT INTO departments(name_ar,name_en,approver_employee_id,active) VALUES(?,?,?,1)").run(ar, en, who).lastInsertRowid);
      if (have) db.prepare("UPDATE departments SET approver_employee_id=? WHERE id=?").run(who, newId);
      setSetting(db, setKey, newId);
    }
  }
}
export function readSettings(db) {
  const S = shiftTimes(db);
  return {
    // top management: the CEO approves the managers (and has the final word on exceptions); the Chairman approves the CEO
    managers_approver_employee_id: getSetting(db, "managers_approver_employee_id", null),
    managers_approver_title: getSetting(db, "managers_approver_title", "ceo"),
    chairman_employee_id: getSetting(db, "chairman_employee_id", null),
    ceo_final_types: getSetting(db, "ceo_final_types", DEFAULT_CEO_FINAL),
    // online check-in: the work sites (a point and a radius) and the minutes of grace before someone counts as late
    att_sites: getSetting(db, "att_sites", []),
    late_grace_min: getSetting(db, "late_grace_min", 15),
    // reminders: minutes after the shift starts with no check-in, and after it ends with no check-out (Admin sets them)
    remind_checkin_min: getSetting(db, "remind_checkin_min", 10),
    remind_checkout_min: getSetting(db, "remind_checkout_min", 10),
    // forgotten check-in / check-out: on or off, how often, and how many reminders; the leaving-site reminder
    att_reminders: attReminders(db), att_day: attDay(db),
    // the three shifts (Flexible, 10–5, 10–6): start, end, flexible window, work hours, break (Admin)
    shifts: shiftDefs(db), emergency_relations: relationList(db), dependent_relations: dependentRelationList(db), family_alerts: familyAlerts(db), remind_before_out_min: getSetting(db, "remind_before_out_min", 10),
    // days before an approved leave starts that the manager and department head are reminded
    leave_remind_days: getSetting(db, "leave_remind_days", 2),
    // annual leave earned daily: days a year, the cap, the warning, unpaid days, whole / half days (the mode changes only by the switch)
    leave_accrual: accrualSettings(db),
    // the monthly permission allowance (late / early / break together) and the longest single permission (HR and Admin set them)
    perm_allowance: paSettings(db),
    // Face ID / fingerprint at check-in: required (default), optional, or off — HR can exempt a person on their profile
    faceid_mode: faceidMode(db),
    // check-in verification for everyone (each person can be set apart on their profile): photo, Face ID, location
    verify: verifyDefaults(db),
    // external tasks: the allowance for each day outside Muscat and each overnight stay (OMR; HR sets them)
    mission_day_allowance: getSetting(db, "mission_day_allowance", 0),
    mission_night_allowance: getSetting(db, "mission_night_allowance", 0),
    // overtime pay: the multipliers of the hourly basic wage, and when night hours begin (HR sets them; Accounts pay)
    ...overtimeRates(db),
    contract_types: getSetting(db, "contract_types", DEFAULT_CONTRACT_TYPES),
    shift_1_start: S[1].start, shift_1_end: S[1].end, shift_2_start: S[2].start, shift_2_end: S[2].end, shift_3_start: S[3].start, shift_3_end: S[3].end, shift_4_start: S[4].start, shift_4_end: S[4].end,
    ramadan_start: getSetting(db, "ramadan_start", null),
    ramadan_end: getSetting(db, "ramadan_end", null),
    ramadan_hours: getSetting(db, "ramadan_hours", 6),
    attendance_start: getSetting(db, "attendance_start", null),
    shift_self_select: getSetting(db, "shift_self_select", true),
    // the organization chart for every staff member (view-only); Admin and HR and management always see it
    org_chart_staff: getSetting(db, "org_chart_staff", false),
    // who may apply organization chart drafts to the live chart, besides Admin (default: nobody else)
    org_apply_roles: getSetting(db, "org_apply_roles", []) || [],
    // the pantry: an evening summary e-mail to HR and Admin
    pantry_daily_email: getSetting(db, "pantry_daily_email", false),
    official_holidays: getSetting(db, "official_holidays", []),
  };
}

/** What deleting a department would do. Refused while it is still in use: current staff (active or on leave), an
 * org-chart position in it, its Department head or Manager still set, or the CEO / Chairman's Office setting. Archived when it was used before (a past employee,
 * a position no longer shown, or an employee's history in the log): hidden from every list, its name kept in old records.
 * Deleted outright only when it was never used. Returns null for an unknown (or already archived) department. */
export function deptDeleteCheck(db, id) {
  const d = db.prepare("SELECT * FROM departments WHERE id=? AND archived_at IS NULL").get(Number(id));
  if (!d) return null;
  const department = { id: d.id, name_ar: d.name_ar, name_en: d.name_en, active: d.active, head_employee_id: d.head_employee_id, approver_employee_id: d.approver_employee_id };
  const reasons = [];
  const staff = db.prepare("SELECT count(*) n FROM employees WHERE department_id=? AND status IN ('active','on_leave')").get(d.id).n;
  if (staff) reasons.push({ reason: "staff", n: staff });
  const positions = db.prepare("SELECT name_ar, name_en, title_ar, title_en FROM org_externals WHERE department_id=? AND active=1 ORDER BY id").all(d.id);
  if (positions.length) reasons.push({ reason: "position", n: positions.length, names: positions.map((x) => ({ ar: x.title_ar || x.name_ar || x.name_en, en: x.title_en || x.name_en || x.name_ar })) });
  // its Department head / Manager is still set (clear them first — in the same save is fine)
  for (const [col, reason] of [["head_employee_id", "head"], ["approver_employee_id", "manager"]]) if (d[col]) {
    const e = db.prepare("SELECT name_ar, name_en, emp_no FROM employees WHERE id=?").get(d[col]);
    reasons.push({ reason, employee_id: d[col], name: e ? { ar: e.name_ar || e.name_en, en: e.name_en || e.name_ar, emp_no: e.emp_no } : null });
  }
  // requests still waiting from anyone in it (a person who left included): decide them first
  const open = db.prepare("SELECT count(*) n FROM leave_requests r JOIN employees e ON e.id=r.employee_id WHERE e.department_id=? AND r.status='pending'").get(d.id).n;
  if (open) reasons.push({ reason: "requests", n: open });
  for (const [key, which] of [["ceo_office_dept_id", "ceo_office"], ["chairman_office_dept_id", "chairman_office"]])
    if (Number(getSetting(db, key, 0)) === d.id) reasons.push({ reason: which });
  const pastStaff = db.prepare("SELECT count(*) n FROM employees WHERE department_id=?").get(d.id).n;
  const pastPositions = db.prepare("SELECT count(*) n FROM org_externals WHERE department_id=?").get(d.id).n;
  const pats = [`"department_id":${d.id},`, `"department_id":${d.id}}`, `"department_id":"${d.id}"`].map((x) => `%${x}%`);
  const history = db.prepare(`SELECT count(*) n FROM audit_log WHERE coalesce(entity,'')<>'department' AND (${pats.map(() => "before LIKE ? OR after LIKE ?").join(" OR ")})`)
    .get(...pats.flatMap((x) => [x, x])).n;
  const used = { past_staff: pastStaff, positions: pastPositions, history };
  if (reasons.length) return { action: "refuse", department, reasons, used };
  return { action: pastStaff || pastPositions || history ? "archive" : "delete", department, reasons, used };
}

export function registerAdmin(api, ctx) {
  // the emergency contact relationships (family only) — for every profile form
  api.get("/api/emergency-relations", (req, res) => send(req, res, 200, { items: relationList(ctx.db) }));
  // family members' relationships (wife, son, …) — for the Family tab
  api.get("/api/dependent-relations", (req, res) => send(req, res, 200, { items: dependentRelationList(ctx.db) }));
  // the phone / relationship conversion report and what still needs a look (HR and Admin)
  api.get("/api/admin/phone-report", (req, res) => {
    if (!["hr", "admin"].includes(req.sess.user.role)) throw new HttpError(403, "forbidden", "You do not have permission for this");
    send(req, res, 200, { report: getSetting(ctx.db, "phone_conversion_report", null), ...reviewList(ctx.db) });
  });
  const { db } = ctx;
  const need = (sess, action) => { if (!can(sess, action)) throw new HttpError(403, "forbidden", "You do not have permission for this"); };
  const invalid = (field, message) => Object.assign(new HttpError(400, "invalid", message), { field });

  // ---- departments
  const cleanDept = (b, cur) => {
    const out = {};
    for (const k of ["name_ar", "name_en"]) if (k in b) out[k] = String(b[k] ?? "").trim().slice(0, 100);
    // the Manager (approves the team's requests) and the Department head (sees the team and approves first) — either may be empty
    for (const k of ["approver_employee_id", "head_employee_id"]) if (k in b) {
      const v = b[k] === null || b[k] === "" ? null : Number(b[k]);
      if (v !== null) { const e = getEmployee(db, v); if (!e || e.status === "resigned" || e.status === "terminated") throw invalid(k, "unknown or inactive employee"); }
      out[k] = v;
    }
    if ("head_team" in b) out.head_team = b.head_team ? 1 : 0;
    if ("active" in b) out.active = b.active ? 1 : 0;
    if (!({ ...(cur || {}), ...out }).name_ar) throw invalid("name_ar", "Arabic name is required");
    return out;
  };
  api.get("/api/departments", (req, res) => {
    // archived departments are left out of every list and picker (their names still show in old records)
    const items = db.prepare(`SELECT d.*, e.name_ar approver_name_ar, e.name_en approver_name_en, h.name_ar head_name_ar, h.name_en head_name_en,
      (SELECT count(*) FROM employees x WHERE x.department_id=d.id AND x.status IN ('active','on_leave')) staff_count
      FROM departments d LEFT JOIN employees e ON e.id=d.approver_employee_id LEFT JOIN employees h ON h.id=d.head_employee_id
      WHERE d.archived_at IS NULL ORDER BY d.name_ar`).all();
    send(req, res, 200, { items });
  });
  // HR and Admin add, rename and edit departments (the Departments page; Admin also under Settings); only the System
  // Admin deletes (or archives) one
  const needDepts = (sess) => { if (!["hr", "admin"].includes(sess.user.role)) throw new HttpError(403, "forbidden", "You do not have permission for this"); };
  const needAdmin = (sess) => { if (sess.user.role !== "admin") throw new HttpError(403, "forbidden", "Only the System Admin can delete a department"); };
  const liveDept = (id) => db.prepare("SELECT * FROM departments WHERE id=? AND archived_at IS NULL").get(Number(id));
  const insertDept = (v, userId) => {
    const cols = Object.keys(v);
    const r = db.prepare(`INSERT INTO departments(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`).run(...cols.map((c) => v[c]));
    const row = db.prepare("SELECT * FROM departments WHERE id=?").get(r.lastInsertRowid);
    audit(db, userId, "department.create", "department", row.id, null, row);
    return row;
  };
  const updateDept = (cur, v, userId) => {
    const cols = Object.keys(v);
    if (cols.length) db.prepare(`UPDATE departments SET ${cols.map((c) => `${c}=?`).join(",")} WHERE id=?`).run(...cols.map((c) => v[c]), cur.id);
    const row = db.prepare("SELECT * FROM departments WHERE id=?").get(cur.id);
    audit(db, userId, "department.update", "department", cur.id, cur, row);
    return row;
  };
  // a new Department head or team-view setting: the team's waiting requests go to whoever now decides them (a new
  // Manager doesn't move them: they stay with the approver they were sent to, as before)
  const headChanged = (cur, v) => ["head_employee_id", "head_team"].some((k) => k in v && v[k] !== cur[k]);
  const rerouteTeam = (deptId) => { for (const m of db.prepare("SELECT id FROM employees WHERE department_id=? AND status IN ('active','on_leave')").all(deptId)) rerouteFor(ctx, m.id); };
  const removeDept = (check, userId) => {
    const d = check.department;
    if (check.action === "delete") db.prepare("DELETE FROM departments WHERE id=?").run(d.id);
    else db.prepare("UPDATE departments SET archived_at=?, archived_by=?, active=0 WHERE id=?").run(new Date().toISOString(), userId, d.id);
    audit(db, userId, check.action === "delete" ? "department.delete" : "department.archive", "department", d.id, d, { name_ar: d.name_ar, name_en: d.name_en, action: check.action });
  };
  const refused = (check) => Object.assign(new HttpError(409, "dept_in_use", `${check.department.name_en || check.department.name_ar} is still in use`), { extra: { reasons: check.reasons } });

  api.post("/api/departments", async (req, res) => {
    needDepts(req.sess);
    const v = cleanDept(await readJson(req));
    send(req, res, 201, { department: tx(db, () => insertDept(v, req.sess.user.id)) });
  });
  api.put("/api/departments/:id", async (req, res) => {
    needDepts(req.sess);
    const cur = liveDept(req.params.id);
    if (!cur) throw new HttpError(404, "not_found", "Department not found");
    const v = cleanDept(await readJson(req), cur);
    const d = tx(db, () => updateDept(cur, v, req.sess.user.id));
    rerouteFallbacks(ctx);
    if (headChanged(cur, v)) rerouteTeam(cur.id);
    send(req, res, 200, { department: d });
  });
  // one department for its edit page (HR and Admin): its current staff (who a deactivation would leave in an inactive
  // department) and how many of their requests are still waiting
  api.get("/api/departments/:id", (req, res) => {
    needDepts(req.sess);
    const d = liveDept(req.params.id);
    if (!d) throw new HttpError(404, "not_found", "Department not found");
    const staff = db.prepare("SELECT id, emp_no, name_ar, name_en, status FROM employees WHERE department_id=? AND status IN ('active','on_leave') ORDER BY emp_no").all(d.id);
    const open = db.prepare("SELECT count(*) n FROM leave_requests r JOIN employees e ON e.id=r.employee_id WHERE e.department_id=? AND r.status='pending'").get(d.id).n;
    send(req, res, 200, { department: d, staff, open_requests: open });
  });
  // move a department's current staff to another department (HR and Admin) — before deactivating or deleting it; each
  // person's change is in the audit log and their waiting requests go to whoever now decides them
  api.post("/api/departments/:id/move", async (req, res) => {
    needDepts(req.sess);
    const from = liveDept(req.params.id);
    if (!from) throw new HttpError(404, "not_found", "Department not found");
    const b = await readJson(req), to = liveDept(b.to);
    if (!to || to.id === from.id || !to.active) throw invalid("to", "Choose another active department");
    const ids = Array.isArray(b.ids) ? new Set(b.ids.map(Number)) : null; // only these people (default: everyone)
    const moved = tx(db, () => {
      const list = db.prepare("SELECT * FROM employees WHERE department_id=? AND status IN ('active','on_leave')").all(from.id).filter((e) => !ids || ids.has(e.id));
      for (const e of list) {
        db.prepare("UPDATE employees SET department_id=?, updated_at=? WHERE id=?").run(to.id, new Date().toISOString(), e.id);
        audit(db, req.sess.user.id, "employee.update", "employee", e.id, { department_id: from.id }, { department_id: to.id });
      }
      return list.map((e) => e.id);
    });
    for (const id of moved) rerouteFor(ctx, id);
    rerouteFallbacks(ctx);
    send(req, res, 200, { moved: moved.length });
  });
  // what deleting would do, shown before the System Admin confirms: refused (and why), archived or deleted
  api.get("/api/departments/:id/delete-check", (req, res) => {
    needAdmin(req.sess);
    const c = deptDeleteCheck(db, Number(req.params.id));
    if (!c) throw new HttpError(404, "not_found", "Department not found");
    send(req, res, 200, c);
  });
  api.delete("/api/departments/:id", (req, res) => {
    needAdmin(req.sess);
    const c = tx(db, () => {
      const c = deptDeleteCheck(db, Number(req.params.id));
      if (!c) throw new HttpError(404, "not_found", "Department not found");
      if (c.action === "refuse") throw refused(c);
      removeDept(c, req.sess.user.id);
      return c;
    });
    send(req, res, 200, { action: c.action });
  });

  // the page's one «Save changes»: new, changed and deleted departments together — every row checked first (each error
  // returned with its row, nothing saved), then all saved in one transaction
  api.post("/api/departments/batch", async (req, res) => {
    needDepts(req.sess);
    const b = await readJson(req);
    const list = (x) => (Array.isArray(x) ? x : []);
    const create = list(b.create), update = list(b.update), del = [...new Set(list(b.delete).map(Number))];
    if (del.length) needAdmin(req.sess);
    if (create.length + update.length + del.length > 500) throw new HttpError(400, "invalid", "Too many changes at once");
    const errors = [], fail = (row, e) => errors.push({ ...row, field: e.field || null, error: e.code || "invalid", message: e.message, ...(e.extra || {}) });
    const out = tx(db, () => {
      const ups = [], news = [], dels = [];
      for (const x of update) {
        const id = Number(x && x.id);
        const cur = liveDept(id);
        if (!cur) { fail({ id }, new HttpError(404, "not_found", "Department not found")); continue; }
        try { ups.push({ cur, v: cleanDept(x, cur) }); } catch (e) { fail({ id }, e); }
      }
      for (const x of create) { try { news.push({ key: String((x && x.key) ?? ""), v: cleanDept(x || {}) }); } catch (e) { fail({ key: String((x && x.key) ?? "") }, e); } }
      // the Arabic name: one department per name (among those that stay)
      const key = (v) => String(v || "").trim().toLowerCase();
      const names = new Map(db.prepare("SELECT id, name_ar FROM departments WHERE archived_at IS NULL").all().filter((d) => !del.includes(d.id)).map((d) => [d.id, key(d.name_ar)]));
      for (const u of ups) if ("name_ar" in u.v) names.set(u.cur.id, key(u.v.name_ar));
      const taken = (name, self) => [...names].some(([id, n]) => id !== self && n === name) || news.filter((n) => key(n.v.name_ar) === name).length > (self === null ? 1 : 0);
      for (const u of ups) if ("name_ar" in u.v && key(u.v.name_ar) !== key(u.cur.name_ar) && taken(key(u.v.name_ar), u.cur.id)) fail({ id: u.cur.id }, Object.assign(new HttpError(400, "duplicate", "Another department has this name"), { field: "name_ar" }));
      for (const n of news) if (taken(key(n.v.name_ar), null)) fail({ key: n.key }, Object.assign(new HttpError(400, "duplicate", "Another department has this name"), { field: "name_ar" }));
      const invalidRows = () => Object.assign(new HttpError(400, "invalid_rows", "Some rows need fixing — nothing was saved"), { extra: { errors } });
      if (errors.length) throw invalidRows();
      const uid = req.sess.user.id;
      const updated = ups.map((u) => ({ id: u.cur.id, reroute: headChanged(u.cur, u.v), row: updateDept(u.cur, u.v, uid) }));
      const created = news.map((n) => ({ key: n.key, id: insertDept(n.v, uid).id }));
      // the deletions, checked after this save's edits (a head / Manager cleared here counts); any refusal undoes it all
      for (const id of del) {
        const c = deptDeleteCheck(db, id);
        if (!c) fail({ id, delete: true }, new HttpError(404, "not_found", "Department not found"));
        else if (c.action === "refuse") fail({ id, delete: true }, refused(c));
        else dels.push(c);
      }
      if (errors.length) throw invalidRows();
      for (const c of dels) removeDept(c, uid);
      return { created, updated, deleted: dels.map((c) => ({ id: c.department.id, action: c.action })) };
    });
    // the follow-ups, once everything is saved
    rerouteFallbacks(ctx);
    for (const u of out.updated) if (u.reroute) rerouteTeam(u.id);
    send(req, res, 200, { created: out.created, updated: out.updated.map((u) => u.id), deleted: out.deleted });
  });

  // ---- settings
  api.get("/api/settings", (req, res) => send(req, res, 200, readSettings(db)));
  // HR (and Admin) set the external-task allowance rates
  api.put("/api/settings/allowances", async (req, res) => {
    if (!["hr", "admin"].includes(req.sess.user.role)) throw new HttpError(403, "forbidden", "You do not have permission for this");
    const b = await readJson(req), out = {};
    for (const k of ["mission_day_allowance", "mission_night_allowance"]) {
      if (!(k in b)) continue;
      const v = Number(b[k]);
      if (!Number.isFinite(v) || v < 0 || v > 1000) throw invalid(k, "Enter an amount from 0 to 1000 OMR");
      out[k] = Math.round(v * 1000) / 1000;
    }
    const before = { mission_day_allowance: getSetting(db, "mission_day_allowance", 0), mission_night_allowance: getSetting(db, "mission_night_allowance", 0) };
    for (const [k, v] of Object.entries(out)) setSetting(db, k, v);
    audit(db, req.sess.user.id, "settings.allowances", "settings", null, before, out);
    send(req, res, 200, readSettings(db));
  });
  // HR (and Admin) set the overtime multipliers
  api.put("/api/settings/overtime", async (req, res) => {
    if (!["hr", "admin"].includes(req.sess.user.role)) throw new HttpError(403, "forbidden", "You do not have permission for this");
    const b = await readJson(req), out = {};
    for (const k of ["overtime_rate_day", "overtime_rate_night"]) {
      if (!(k in b)) continue;
      const v = Number(b[k]);
      // Labour Law Art. 71: at least +25% for daytime hours and +50% for night hours
      const min = k === "overtime_rate_day" ? 1.25 : 1.5;
      if (!Number.isFinite(v) || v < min || v > 5) throw invalid(k, `Enter a multiplier from ${min} to 5 (Labour Law, Art. 71)`);
      out[k] = Math.round(v * 100) / 100;
    }
    if ("overtime_night_start" in b) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.overtime_night_start))) throw invalid("overtime_night_start", "Enter a time such as 21:00");
      out.overtime_night_start = String(b.overtime_night_start);
    }
    const before = overtimeRates(db);
    for (const [k, v] of Object.entries(out)) setSetting(db, k, v);
    audit(db, req.sess.user.id, "settings.overtime", "settings", null, before, out);
    send(req, res, 200, readSettings(db));
  });
  api.put("/api/settings", async (req, res) => {
    need(req.sess, "settings.edit");
    const b = await readJson(req);
    const allowed = ["dependent_relations", "family_alerts", "managers_approver_employee_id", "managers_approver_title", "chairman_employee_id", "ceo_final_types", "att_sites", "late_grace_min", "remind_checkin_min", "remind_checkout_min", "remind_before_out_min", "leave_remind_days", "leave_accrual", "att_reminders", "att_day", "shifts", "emergency_relations", "faceid_mode", "verify", "verify_photo", "verify_faceid", "verify_location", "contract_types", "shift_1_start", "shift_1_end", "shift_2_start", "shift_2_end", "shift_3_start", "shift_3_end", "shift_4_start", "shift_4_end", "ramadan_start", "ramadan_end", "ramadan_hours", "attendance_start", "shift_self_select", "official_holidays", "org_chart_staff", "org_apply_roles", "pantry_daily_email"];
    if ("official_holidays" in b) {
      if (!Array.isArray(b.official_holidays) || !b.official_holidays.every((x) => x && isIsoDate(x.date))) throw invalid("official_holidays", "each holiday needs a valid date");
      b.official_holidays = b.official_holidays.map((x) => ({ date: x.date, name: String(x.name || "").trim().slice(0, 80) })).sort((x, y) => (x.date < y.date ? -1 : 1));
    }
    for (const n of LEGACY_SHIFTS) {
      const a = `shift_${n}_start`, z = `shift_${n}_end`;
      if (a in b && !/^(0[6-9]|1[0-2]):(00|30)$/.test(String(b[a]))) throw invalid(a, "start time must be 06:00–12:30 (on the hour or half hour)");
      if (z in b && !/^(1[0-9]|2[0-3]):(00|30)$/.test(String(b[z]))) throw invalid(z, "time must be HH:MM (on the hour or half hour)");
      const s1 = a in b ? b[a] : shiftTimes(db)[n].start, e1 = z in b ? b[z] : shiftTimes(db)[n].end;
      if (e1 <= s1) throw invalid(z, "the shift must end after it starts");
    }
    if ("ramadan_hours" in b && !(typeof b.ramadan_hours === "number" && b.ramadan_hours >= 4 && b.ramadan_hours <= 6 && (b.ramadan_hours * 2) % 1 === 0)) throw invalid("ramadan_hours", "Ramadan hours must be 4–6 (Labour Law, Art. 70)");
    if ("attendance_start" in b && !isIsoDate(b.attendance_start)) throw invalid("attendance_start", "must be a date");
    if ("shift_self_select" in b && typeof b.shift_self_select !== "boolean") throw invalid("shift_self_select", "must be true or false");
    if ("org_chart_staff" in b && typeof b.org_chart_staff !== "boolean") throw invalid("org_chart_staff", "must be true or false");
    if ("org_apply_roles" in b && !(Array.isArray(b.org_apply_roles) && b.org_apply_roles.every((r) => ["hr", "ceo", "chairman"].includes(r)))) throw invalid("org_apply_roles", "HR, CEO or Chairman only");
    if ("org_apply_roles" in b) b.org_apply_roles = [...new Set(b.org_apply_roles)];
    if ("pantry_daily_email" in b && typeof b.pantry_daily_email !== "boolean") throw invalid("pantry_daily_email", "must be true or false");
    for (const k of ["ramadan_start", "ramadan_end"]) if (k in b && b[k] !== null && b[k] !== "" && !isIsoDate(b[k])) throw invalid(k, "must be a date");
    if ("ramadan_start" in b && b.ramadan_start === "") b.ramadan_start = null;
    if ("ramadan_end" in b && b.ramadan_end === "") b.ramadan_end = null;
    const rs = "ramadan_start" in b ? b.ramadan_start : getSetting(db, "ramadan_start", null), re = "ramadan_end" in b ? b.ramadan_end : getSetting(db, "ramadan_end", null);
    if (rs && re && re < rs) throw invalid("ramadan_end", "Ramadan ends after it starts");
    for (const k of Object.keys(b)) if (!allowed.includes(k)) throw invalid(k, `unknown setting ${k}`);
    if ("managers_approver_employee_id" in b && b.managers_approver_employee_id !== null && !getEmployee(db, b.managers_approver_employee_id)) throw invalid("managers_approver_employee_id", "unknown employee");
    if ("managers_approver_title" in b && !["ceo", "chairman"].includes(b.managers_approver_title)) throw invalid("managers_approver_title", "title must be ceo or chairman");
    if ("chairman_employee_id" in b && b.chairman_employee_id !== null && !getEmployee(db, b.chairman_employee_id)) throw invalid("chairman_employee_id", "unknown employee");
    if ("late_grace_min" in b && !(Number.isInteger(b.late_grace_min) && b.late_grace_min >= 0 && b.late_grace_min <= 60)) throw invalid("late_grace_min", "grace must be 0–60 minutes");
    if ("leave_accrual" in b) {
      const a = b.leave_accrual, cur = accrualSettings(db);
      if (!a || typeof a !== "object") throw invalid("leave_accrual", "leave accrual settings expected");
      const KEYS = ["days_per_year", "cap_days", "warn_days", "skip_unpaid", "request_step"];
      for (const k of Object.keys(a)) if (!KEYS.includes(k)) throw invalid("leave_accrual", `${k} can't be changed here`);
      const n = { ...cur, ...a };
      if (!(Number.isFinite(n.days_per_year) && n.days_per_year > 0 && n.days_per_year <= 60)) throw invalid("days_per_year", "Days a year: 1–60");
      if (!(Number.isFinite(n.cap_days) && n.cap_days >= n.days_per_year && n.cap_days <= 365)) throw invalid("cap_days", "The cap must be at least the days a year, at most 365");
      if (!(Number.isFinite(n.warn_days) && n.warn_days > 0 && n.warn_days < n.cap_days)) throw invalid("warn_days", "The warning must be below the cap");
      if (typeof n.skip_unpaid !== "boolean") throw invalid("skip_unpaid", "true or false");
      if (!["whole", "half"].includes(n.request_step)) throw invalid("request_step", "whole or half");
      b.leave_accrual = n;
    }
    if ("leave_remind_days" in b && !(Number.isInteger(b.leave_remind_days) && b.leave_remind_days >= 0 && b.leave_remind_days <= 30)) throw invalid("leave_remind_days", "0–30 days");
    if ("faceid_mode" in b && !FACEID_MODES.includes(b.faceid_mode)) throw invalid("faceid_mode", "required, optional or off");
    if ("verify" in b) {
      if (!b.verify || typeof b.verify !== "object" || Object.keys(b.verify).some((k) => !CHECKS.includes(k) || typeof b.verify[k] !== "boolean")) throw invalid("verify", "photo, faceid and location: true or false");
      // stored as one setting each (verify_photo …); Face ID keeps the older faceid_mode in step
      for (const [k, v] of Object.entries(b.verify)) b[`verify_${k}`] = v;
      if ("faceid" in b.verify && !("faceid_mode" in b)) b.faceid_mode = b.verify.faceid ? "required" : "off";
      delete b.verify;
    } else if ("faceid_mode" in b) b.verify_faceid = b.faceid_mode === "required";
    for (const c of CHECKS) if (`verify_${c}` in b && typeof b[`verify_${c}`] !== "boolean") throw invalid(`verify_${c}`, "must be true or false");
    for (const [name, current, fallback] of [["emergency_relations", relationList, DEFAULT_RELATIONS], ["dependent_relations", dependentRelationList, DEFAULT_DEPENDENT_RELATIONS]]) {
      if (!(name in b)) continue;
      const L = b[name];
      if (!Array.isArray(L) || L.length < 2 || L.length > 40) throw invalid(name, "a list of 2–40 relationships");
      b[name] = L.map((r, i) => {
        const en = String((r && r.en) || "").trim().slice(0, 40), ar = String((r && r.ar) || "").trim().slice(0, 40);
        if (!en || !ar) throw invalid(name, `line ${i + 1}: English and Arabic are both needed`);
        if (/friend|colleague|neighbou?r|صديق|زميل|جار/i.test(`${en} ${ar}`)) throw invalid(name, `line ${i + 1}: family relationships only`);
        // the key stays with the relationship (saved records use it): given, or the same item's in the current list
        const cur = current(db).find((x) => x.en.toLowerCase() === en.toLowerCase() || x.ar === ar);
        const key = r.other ? "other" : String((r && r.key) || (cur && cur.key) || relKey({ en })).toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 30) || relKey({ en });
        return { key, en, ar, ...(r.other ? { other: true } : {}) };
      });
      if (b[name].filter((r) => r.other).length !== 1) b[name] = [...b[name].filter((r) => !r.other), fallback.at(-1)];
    }
    if ("family_alerts" in b) b.family_alerts = cleanFamilyAlerts(b.family_alerts, invalid);
    if ("shifts" in b) {
      const T = /^([01]\d|2[0-3]):[0-5]\d$/, cur = shiftDefs(db);
      if (!b.shifts || typeof b.shifts !== "object") throw invalid("shifts", "shifts: an object");
      const out = {};
      for (const [k, v] of Object.entries(b.shifts)) {
        const n = Number(k);
        if (!NEW_SHIFTS.includes(n) || !v || typeof v !== "object") throw invalid("shifts", `unknown shift ${k}`);
        const d = { ...cur[n], ...v, kind: cur[n].kind };
        // the day ends from the arrival (the hours after it), so only the start is needed; an old saved end is kept as is
        if (d.kind === "hours_only") {
          // Fully flexible: no start; the safety window for check-ins (from before to)
          d.start = null; d.end = null;
          for (const f of ["window_from", "window_to"]) if (!T.test(String(d[f]))) throw invalid(`shifts.${n}.${f}`, "time must be HH:MM");
          if (d.window_to <= d.window_from) throw invalid(`shifts.${n}.window_to`, "the window must end after it starts");
        } else if (!T.test(String(d.start))) throw invalid(`shifts.${n}.start`, "time must be HH:MM");
        if (d.end != null && d.end !== "" && !T.test(String(d.end))) throw invalid(`shifts.${n}.end`, "time must be HH:MM");
        if (d.kind === "flex") {
          for (const f of ["flex_from", "flex_to"]) if (!T.test(String(d[f]))) throw invalid(`shifts.${n}.${f}`, "time must be HH:MM");
          if (d.flex_to < d.flex_from) throw invalid(`shifts.${n}.flex_to`, "the latest on-time arrival can't be before the earliest");
        } else { d.flex_from = null; d.flex_to = null; }
        // Labour Law Art. 70: at most 8 actual hours a day; over 6 hours, an hour's rest (not counted) breaks the day
        if (!(typeof d.work_hours === "number" && d.work_hours >= 1 && d.work_hours <= 8 && (d.work_hours * 4) % 1 === 0)) throw invalid(`shifts.${n}.work_hours`, "Work hours must be 1–8 (Labour Law, Art. 70)");
        if (!(Number.isInteger(d.break_min) && d.break_min >= 0 && d.break_min <= 180)) throw invalid(`shifts.${n}.break_min`, "break must be 0–180 minutes");
        if (d.work_hours > 6 && d.break_min < 60) throw invalid(`shifts.${n}.break_min`, "Over 6 hours of work needs a break of at least 60 minutes (Labour Law, Art. 70)");
        out[n] = { start: d.start, end: d.end ?? null, flex_from: d.flex_from, flex_to: d.flex_to, work_hours: d.work_hours, break_min: d.break_min, ...(d.kind === "hours_only" ? { window_from: d.window_from, window_to: d.window_to } : {}) };
      }
      const keep = (n) => ({ start: cur[n].start, end: cur[n].end ?? null, flex_from: cur[n].flex_from, flex_to: cur[n].flex_to, work_hours: cur[n].work_hours, break_min: cur[n].break_min,
        ...(cur[n].kind === "hours_only" ? { window_from: cur[n].window_from, window_to: cur[n].window_to } : {}) });
      b.shifts = { ...Object.fromEntries(NEW_SHIFTS.map((n) => [n, keep(n)])), ...out };
    }
    if ("att_reminders" in b) b.att_reminders = cleanReminders(b.att_reminders);
    if ("att_day" in b) b.att_day = cleanAttDay(b.att_day);
    for (const k of ["remind_checkin_min", "remind_checkout_min", "remind_before_out_min"]) if (k in b && !(Number.isInteger(b[k]) && b[k] >= 1 && b[k] <= 120)) throw invalid(k, "Enter 1–120 minutes");
    if ("att_sites" in b) {
      if (!Array.isArray(b.att_sites) || b.att_sites.length > 50) throw invalid("att_sites", "sites must be a list");
      b.att_sites = b.att_sites.map((x, i) => {
        const lat = Number(x && x.lat), lng = Number(x && x.lng), r = Number(x && x.radius_m);
        const name_ar = String((x && x.name_ar) || "").trim().slice(0, 80), name_en = String((x && x.name_en) || "").trim().slice(0, 80);
        if (!name_ar && !name_en) throw invalid("att_sites", `site ${i + 1}: a name is needed`);
        if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) throw invalid("att_sites", `site ${i + 1}: a valid location is needed`);
        if (!(Number.isFinite(r) && r >= 30 && r <= 2000)) throw invalid("att_sites", `site ${i + 1}: radius must be 30–2000 m`);
        const id = /^[a-z0-9-]{4,40}$/.test(String(x.id || "")) ? String(x.id) : `s-${Date.now().toString(36)}-${i}`;
        return { id, name_ar, name_en, lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, radius_m: Math.round(r) };
      });
    }
    const ceoId = "managers_approver_employee_id" in b ? b.managers_approver_employee_id : getSetting(db, "managers_approver_employee_id", null);
    const chId = "chairman_employee_id" in b ? b.chairman_employee_id : getSetting(db, "chairman_employee_id", null);
    if (ceoId && chId && Number(ceoId) === Number(chId)) throw invalid("chairman_employee_id", "The CEO and the Chairman are two different people");
    if ("ceo_final_types" in b && (!Array.isArray(b.ceo_final_types) || !b.ceo_final_types.every((x) => FINAL_OK.includes(x)))) throw invalid("ceo_final_types", "unknown leave type");
    if ("contract_types" in b && (!Array.isArray(b.contract_types) || !b.contract_types.every((x) => typeof x === "string" && x.trim()))) throw invalid("contract_types", "contract types must be a list of names");
    const before = readSettings(db);
    tx(db, () => {
      for (const k of Object.keys(b)) setSetting(db, k, ["managers_approver_employee_id", "chairman_employee_id"].includes(k) && b[k] !== null ? Number(b[k]) : k === "contract_types" ? b[k].map((x) => x.trim()) : b[k]);
      ensureOffices(db);
      const moved = placeInManagement(db);
      if (moved.length) audit(db, req.sess.user.id, "employee.to_management", "employee", null, null, moved);
      audit(db, req.sess.user.id, "settings.update", "settings", null, before, readSettings(db));
      if ("org_apply_roles" in b && JSON.stringify(b.org_apply_roles) !== JSON.stringify(before.org_apply_roles)) audit(db, req.sess.user.id, "settings.org_apply_roles", "settings", null, { org_apply_roles: before.org_apply_roles }, { org_apply_roles: b.org_apply_roles });
      if ("org_chart_staff" in b && b.org_chart_staff !== before.org_chart_staff) audit(db, req.sess.user.id, "settings.org_chart_staff", "settings", null, { org_chart_staff: before.org_chart_staff }, { org_chart_staff: b.org_chart_staff });
    });
    rerouteFallbacks(ctx);
    send(req, res, 200, readSettings(db));
  });

  // ---- users
  api.get("/api/users", (req, res) => {
    need(req.sess, "users.manage");
    // login: what the person types to sign in; pw: own · link (set link sent) · temp · old (from before own passwords) · none;
    // passkeys: how many sign-in passkeys (Face ID / fingerprint) the person has
    // twofa: the two-step methods on (totp · whatsapp · email); twofa_required: false for Admin-role accounts
    const items = db.prepare(`SELECT u.id,u.username,u.role,u.active,u.must_change,u.employee_id,u.last_login_at,u.auth_provider,u.pw_kind,u.pw_set_at,e.emp_no,e.name_ar,e.name_en,e.email
      FROM users u LEFT JOIN employees e ON e.id=u.employee_id ORDER BY u.username`).all()
      .map((u) => ({ ...u, login: loginIdOf(u), pw: pwStateOf(db, u), temp_expired: tempExpired(u), twofa: methodsOf(db, u.id), twofa_required: needs2fa({ env: {} }, u), passkeys: passkeysOf(db, u.id).length }));
    send(req, res, 200, { items });
  });
  api.post("/api/users", async (req, res) => {
    need(req.sess, "users.manage");
    const b = await readJson(req);
    const out = tx(db, () => createUser(db, req.sess, { username: b.username, role: b.role || "staff", employee_id: b.employee_id ? Number(b.employee_id) : null }));
    rerouteFallbacks(ctx);
    send(req, res, 201, out);
  });
  api.put("/api/users/:id", async (req, res) => {
    need(req.sess, "users.manage");
    const cur = db.prepare("SELECT id,username,role,active,employee_id FROM users WHERE id=?").get(Number(req.params.id));
    if (!cur) throw new HttpError(404, "not_found", "User not found");
    const b = await readJson(req);
    if ("role" in b && !ROLES.includes(b.role)) throw invalid("role", "unknown role");
    if (cur.id === req.sess.user.id && (("active" in b && !b.active) || (b.role && b.role !== "admin"))) throw invalid("role", "You cannot remove your own admin access");
    tx(db, () => {
      if ("role" in b) db.prepare("UPDATE users SET role=? WHERE id=?").run(b.role, cur.id);
      if ("active" in b) { db.prepare("UPDATE users SET active=? WHERE id=?").run(b.active ? 1 : 0, cur.id); if (!b.active) db.prepare("DELETE FROM sessions WHERE user_id=?").run(cur.id); }
      if (["ceo", "chairman", "consultant"].includes(b.role)) { const moved = placeInManagement(db); if (moved.length) audit(db, req.sess.user.id, "employee.to_management", "employee", null, null, moved); }
      audit(db, req.sess.user.id, "user.update", "user", cur.id, cur, db.prepare("SELECT id,username,role,active,employee_id FROM users WHERE id=?").get(cur.id));
    });
    rerouteFallbacks(ctx);
    send(req, res, 200, { user: db.prepare("SELECT id,username,role,active,employee_id FROM users WHERE id=?").get(cur.id) });
  });
  // Admin resets anyone; HR resets staff, manager and accounts logins (never Admin, CEO or HR)
  // Body (optional): {password, must_change} — a password typed by Admin/HR (the password rule) instead of a generated one.
  // A temporary password (must_change) stops working after 48 hours unless it is changed (Admin accounts excepted).
  api.post("/api/users/:id/reset", async (req, res) => {
    const cur = db.prepare("SELECT id, role FROM users WHERE id=?").get(Number(req.params.id));
    if (!can(req.sess, "users.manage") && !(req.sess.user.role === "hr" && cur && ["staff", "manager", "accounts", "pantry"].includes(cur.role) && cur.id !== req.sess.user.id))
      throw new HttpError(403, "forbidden", "You do not have permission for this");
    if (!cur) throw new HttpError(404, "not_found", "User not found");
    const b = await readJson(req).catch(() => ({}));
    const typed = typeof b.password === "string" && b.password !== "";
    // a typed temporary password follows the password rule (10+ characters, not their e-mail / staff ID / name, not common)
    if (typed) checkPasswordFor(db, db.prepare("SELECT * FROM users WHERE id=?").get(cur.id), b.password);
    const pw = typed ? b.password : tempPassword();
    const mustChange = b.must_change !== false;
    tx(db, () => {
      setPassword(db, cur.id, pw, mustChange, "temp"); // chosen by Admin / HR, not by the person: shown as temporary
      db.prepare("DELETE FROM sessions WHERE user_id=?").run(cur.id);
      audit(db, req.sess.user.id, "user.reset_password", "user", cur.id, null, { chosen_by_admin: typed, must_change: mustChange }); // never the password
    });
    send(req, res, 200, typed ? { ok: true, mustChange } : { tempPassword: pw, mustChange });
  });
}
