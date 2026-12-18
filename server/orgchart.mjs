/* The organization chart: drawn from the staff profiles (department, direct manager) — nothing is typed twice.
 * Who sees it: Admin, HR and management (CEO, Chairman, managers, anyone who approves a department or has direct
 * reports); every staff member too while Admin's switch "org_chart_staff" is on (view-only). Who changes it: Admin and HR.
 * A person's "reports to" is the profile's direct manager (the same field approvals use); shared roles may report to
 * more people (org_links, shown on the chart only). External / advisor entries have no staff profile. Every change is
 * in the activity log (who, when, old → new). On dev the starting layout is set up once (seedOrgChart).
 * The live chart: only Admin changes it. Drafts: Admin, HR, the CEO and the Chairman make and save named drafts (a draft
 * never changes the live chart); who applies them is Admin's setting "org_apply_roles" (Admin only by default). Applying
 * a draft (or undoing one, or restoring a version) first saves the live chart as a version (org_versions). */
import { tx, txDry, getSetting, setSetting, nowIso } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { canViewEmployee } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { cleanEmployee, getEmployee, notSelf } from "./employees.mjs";
import { rerouteFor, routeFor } from "./requests.mjs";
import { notify } from "./notify.mjs";
import { envName } from "./updates.mjs";

const CURRENT = "status IN ('active','on_leave')";
const MGMT_ROLES = ["admin", "hr", "ceo", "chairman", "manager"];
const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
const invalid = (field, message) => Object.assign(new HttpError(400, "invalid", message), { field });

/** { view, edit } for this login. */
export function orgAccess(db, sess) {
  if (!sess) return { view: false, edit: false };
  const role = sess.user.role, edit = role === "admin"; // the live chart: Admin only (HR, the CEO and the Chairman work in drafts)
  const own = sess.employee && sess.employee.id;
  const mgmt = MGMT_ROLES.includes(role) || !!sess.isApprover
    || (!!own && !!db.prepare(`SELECT 1 FROM employees WHERE manager_employee_id=? AND ${CURRENT}`).get(own));
  const staff = !!own && getSetting(db, "org_chart_staff", false) === true;
  return { view: edit || mgmt || staff, edit };
}
/** Who may apply a draft to the live chart (and undo an applied one): Admin, and the roles Admin chose in the settings. */
export const APPLY_ROLES = ["hr", "ceo", "chairman"];
export function applyAccess(db, sess) {
  if (!sess) return false;
  const role = sess.user.role, roles = getSetting(db, "org_apply_roles", []) || [];
  return role === "admin" || (APPLY_ROLES.includes(role) && roles.includes(role));
}

/** The top people: the CEO and the Chairman (from the settings, or their role). */
function topIds(db) {
  const ids = new Set([getSetting(db, "managers_approver_employee_id", null), getSetting(db, "chairman_employee_id", null)].filter(Boolean).map(Number));
  for (const u of db.prepare("SELECT employee_id FROM users WHERE role IN ('ceo','chairman') AND active=1 AND employee_id IS NOT NULL").all()) ids.add(u.employee_id);
  return ids;
}
const linksOf = (db, node) => db.prepare("SELECT manager_employee_id m FROM org_links WHERE node=? ORDER BY rowid").all(node).map((r) => r.m);
const currentEmp = (db, id) => db.prepare(`SELECT * FROM employees WHERE id=? AND ${CURRENT}`).get(Number(id));

/** Everything the page draws. */
export function chartData(db, sess) {
  const acc = orgAccess(db, sess), top = topIds(db);
  const links = {};
  for (const l of db.prepare("SELECT node, manager_employee_id m FROM org_links ORDER BY rowid").all()) (links[l.node] ||= []).push(l.m);
  const roles = new Map(db.prepare("SELECT employee_id, role FROM users WHERE employee_id IS NOT NULL AND active=1").all().map((u) => [u.employee_id, u.role]));
  const people = db.prepare(`SELECT id, emp_no, name_ar, name_en, job_title, job_id, photo_file_id, department_id, manager_employee_id, chart_order
      FROM employees WHERE ${CURRENT} AND chart_hidden=0 ORDER BY emp_no`).all()
    .map((e) => {
      const open = canViewEmployee(db, sess, e);
      return { ...e, photo_file_id: open ? e.photo_file_id : null, open, also: links["e:" + e.id] || [], top: top.has(e.id), role: roles.get(e.id) || null };
    });
  const externals = db.prepare("SELECT id, name_ar, name_en, title_ar, title_en, department_id, chart_order FROM org_externals WHERE active=1 ORDER BY id").all()
    .map((x) => ({ ...x, reports_to: links["x:" + x.id] || [] }));
  const departments = db.prepare("SELECT id, name_ar, name_en, parent_employee_id, head_employee_id, approver_employee_id, head_team, chart_order FROM departments WHERE active=1 ORDER BY coalesce(chart_order, 9999), name_en, name_ar").all();
  const out = { people, externals, departments, layout: getSetting(db, "org_layout", {}) || {}, canEdit: acc.edit, canDraft: draftAccess(sess), canApply: applyAccess(db, sess), canRestore: !!sess && sess.user.role === "admin", me: sess.employee ? sess.employee.id : null, generated_at: nowIso() };
  if (acc.edit || draftAccess(sess)) { // (drafts can put a hidden person back too)
    out.hidden = db.prepare(`SELECT id, emp_no, name_ar, name_en FROM employees WHERE ${CURRENT} AND chart_hidden=1 ORDER BY emp_no`).all();
    out.seed = getSetting(db, "org_seed_report", null);
    out.staffSwitch = getSetting(db, "org_chart_staff", false) === true;
  }
  return out;
}

/** Department members in chart order (head first is the page's choice). */
const membersOf = (db, deptId) => db.prepare(`SELECT id, chart_order FROM employees WHERE department_id=? AND ${CURRENT} ORDER BY coalesce(chart_order, 9999), emp_no`).all(deptId);
function reorder(db, deptId, empId, beforeId) {
  const ids = membersOf(db, deptId).map((r) => r.id).filter((id) => id !== empId);
  const at = beforeId ? ids.indexOf(Number(beforeId)) : -1;
  if (at >= 0) ids.splice(at, 0, empId); else ids.push(empId);
  ids.forEach((id, i) => db.prepare("UPDATE employees SET chart_order=? WHERE id=?").run(i + 1, id));
}
const placeOf = (db, id) => {
  const e = db.prepare("SELECT name_ar, name_en, job_title, job_id, department_id, manager_employee_id, chart_order, chart_hidden FROM employees WHERE id=?").get(id);
  return e && { ...e, also: linksOf(db, "e:" + id) };
};
function setLinks(db, node, ids, main = null) {
  db.prepare("DELETE FROM org_links WHERE node=?").run(node);
  for (const m of [...new Set(ids.map(Number))]) if (m && m !== main) db.prepare("INSERT OR IGNORE INTO org_links(node, manager_employee_id) VALUES(?,?)").run(node, m);
}
function checkPeople(db, ids, field) {
  if (!Array.isArray(ids) || ids.length > 6) throw invalid(field, "Choose up to 6 people");
  for (const id of ids) if (!currentEmp(db, id)) throw invalid(field, "unknown person");
  return ids.map(Number);
}

/** One person's place: department, direct manager, extra "reports to", order, hidden. Runs inside the save's
 * transaction; returns whether their waiting requests need re-routing (done once the save is committed). */
function opPerson(ctx, sess, empId, body, action = "org.person") {
  const { db } = ctx, actor = sess.user.id;
  const cur = getEmployee(db, Number(empId));
  if (!cur || !["active", "on_leave"].includes(cur.status)) throw new HttpError(404, "not_found", "No such person");
  notSelf(sess, cur); // as on the profile: HR doesn't change their own place (Admin can)
  const before = placeOf(db, cur.id);
  const prof = {};
  for (const k of ["department_id", "manager_employee_id", "job_id"]) if (k in body) prof[k] = body[k] === "" ? null : body[k];
  // the name and job title, edited on the chart as on the profile
  for (const k of ["name_ar", "name_en", "job_title"]) if (k in body) {
    prof[k] = String(body[k] ?? "").trim();
    if (prof[k].length > 120) throw invalid(k, "too long");
  }
  if (("name_ar" in prof || "name_en" in prof) && !(prof.name_ar ?? cur.name_ar) && !(prof.name_en ?? cur.name_en)) throw invalid("name_en", "A name is required");
  const values = Object.keys(prof).length ? cleanEmployee(db, prof, cur, { today: ctx.today() }) : {};
  const also = "also" in body ? checkPeople(db, body.also || [], "also").filter((m) => m !== cur.id) : null;
  if ("chart_hidden" in body && typeof body.chart_hidden !== "boolean") throw invalid("chart_hidden", "must be true or false");
  if ("chart_order" in body && body.chart_order !== null && !Number.isInteger(body.chart_order)) throw invalid("chart_order", "must be a whole number");
  const sets = { ...values };
  if ("chart_hidden" in body) sets.chart_hidden = body.chart_hidden ? 1 : 0;
  if ("chart_order" in body) sets.chart_order = body.chart_order;
  const cols = Object.keys(sets);
  if (cols.length) db.prepare(`UPDATE employees SET ${cols.map((c) => `${c}=?`).join(",")},updated_at=? WHERE id=?`).run(...cols.map((c) => sets[c]), nowIso(), cur.id);
  const main = "manager_employee_id" in sets ? sets.manager_employee_id : cur.manager_employee_id;
  if (also) setLinks(db, "e:" + cur.id, also, main);
  else if (main) db.prepare("DELETE FROM org_links WHERE node=? AND manager_employee_id=?").run("e:" + cur.id, main); // never twice
  if (body.before_id !== undefined) reorder(db, sets.department_id ?? cur.department_id, cur.id, body.before_id);
  const after = placeOf(db, cur.id);
  audit(db, actor, action, "employee", cur.id, before, after);
  return { id: cur.id, before, after, reroute: "manager_employee_id" in values && values.manager_employee_id !== cur.manager_employee_id };
}

/** Drop a person on a department (optionally before someone): the department and its manager — the head, or (for the
 * head) the manager the department sits under. */
function opMove(ctx, sess, { employee_id, department_id, before_id = null }) {
  const { db } = ctx;
  const d = db.prepare("SELECT * FROM departments WHERE id=? AND active=1").get(Number(department_id));
  if (!d) throw invalid("department_id", "unknown department");
  const id = Number(employee_id);
  const mgr = d.head_employee_id && d.head_employee_id !== id ? d.head_employee_id : d.parent_employee_id && d.parent_employee_id !== id ? d.parent_employee_id : undefined;
  const body = { department_id: d.id, before_id };
  if (mgr !== undefined) body.manager_employee_id = mgr;
  return opPerson(ctx, sess, id, body, "org.move");
}

function cleanDept(db, b, cur = null) {
  const v = {};
  for (const k of ["name_ar", "name_en"]) if (k in b) { v[k] = String(b[k] ?? "").trim(); if (v[k].length > 80) throw invalid(k, "too long"); }
  if (!cur && !v.name_ar && !v.name_en) throw invalid("name_en", "A name is required");
  if (cur && "name_ar" in v && "name_en" in v && !v.name_ar && !v.name_en) throw invalid("name_en", "A name is required");
  if (!cur && !v.name_ar) v.name_ar = v.name_en; // the list needs an Arabic name; HR can write it later
  // parent: the box it sits under; head: the Department head; approver: the Manager (approves the team's requests)
  for (const k of ["parent_employee_id", "head_employee_id", "approver_employee_id"]) if (k in b) {
    v[k] = b[k] === null || b[k] === "" ? null : Number(b[k]);
    if (v[k] !== null && !currentEmp(db, v[k])) throw invalid(k, "unknown person");
  }
  if ("head_team" in b) v.head_team = b.head_team ? 1 : 0;
  if ("chart_order" in b) { if (b.chart_order !== null && !Number.isInteger(b.chart_order)) throw invalid("chart_order", "must be a whole number"); v.chart_order = b.chart_order; }
  if ("active" in b) { if (typeof b.active !== "boolean") throw invalid("active", "must be true or false"); v.active = b.active ? 1 : 0; }
  return v;
}
function cleanExternal(db, b, cur = null) {
  const v = {};
  for (const k of ["name_ar", "name_en", "title_ar", "title_en"]) if (k in b) { v[k] = String(b[k] ?? "").trim(); if (v[k].length > 120) throw invalid(k, "too long"); }
  if (!cur && !v.name_ar && !v.name_en) throw invalid("name_en", "A name is required");
  if ("department_id" in b) {
    v.department_id = b.department_id === null || b.department_id === "" ? null : Number(b.department_id);
    if (v.department_id !== null && !db.prepare("SELECT 1 FROM departments WHERE id=? AND active=1").get(v.department_id)) throw invalid("department_id", "unknown department");
  }
  if ("chart_order" in b) v.chart_order = Number.isInteger(b.chart_order) ? b.chart_order : null;
  if ("active" in b) { if (typeof b.active !== "boolean") throw invalid("active", "must be true or false"); v.active = b.active ? 1 : 0; }
  return v;
}
const extRow = (db, id) => { const x = db.prepare("SELECT * FROM org_externals WHERE id=?").get(id); return x && { ...x, reports_to: linksOf(db, "x:" + id) }; };


const deptRow = (db, id) => db.prepare("SELECT * FROM departments WHERE id=?").get(id);
function opDeptCreate(db, actor, body) {
  const v = cleanDept(db, body), cols = Object.keys(v);
  const r = db.prepare(`INSERT INTO departments(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`).run(...cols.map((c) => v[c]));
  const row = deptRow(db, r.lastInsertRowid);
  audit(db, actor, "org.department.create", "department", row.id, null, row);
  return row;
}
function opDeptUpdate(db, actor, id, body) {
  const cur = deptRow(db, id);
  if (!cur) throw new HttpError(404, "not_found", "No such department");
  const v = cleanDept(db, body, cur), cols = Object.keys(v);
  if (cols.length) db.prepare(`UPDATE departments SET ${cols.map((c) => `${c}=?`).join(",")} WHERE id=?`).run(...cols.map((c) => v[c]), cur.id);
  const row = deptRow(db, cur.id);
  audit(db, actor, "org.department.update", "department", cur.id, cur, row);
  return row;
}
function opDeptRemove(db, actor, id) {
  const cur = db.prepare("SELECT * FROM departments WHERE id=? AND active=1").get(id);
  if (!cur) throw new HttpError(404, "not_found", "No such department");
  const n = membersOf(db, cur.id).length + db.prepare("SELECT count(*) n FROM org_externals WHERE department_id=? AND active=1").get(cur.id).n;
  if (n) throw Object.assign(new HttpError(400, "dept_not_empty", `${n} people are still in this department — move them first`), { field: "department", count: n });
  db.prepare("UPDATE departments SET active=0 WHERE id=?").run(cur.id);
  audit(db, actor, "org.department.remove", "department", cur.id, cur, { ...cur, active: 0 });
}
function opExtCreate(db, actor, body) {
  const v = cleanExternal(db, body), to = checkPeople(db, body.reports_to || [], "reports_to");
  const cols = [...Object.keys(v), "created_at", "created_by"], vals = [...Object.values(v), nowIso(), actor];
  const r = db.prepare(`INSERT INTO org_externals(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`).run(...vals);
  setLinks(db, "x:" + r.lastInsertRowid, to);
  const row = extRow(db, r.lastInsertRowid);
  audit(db, actor, "org.external.create", "org_external", row.id, null, row);
  return row;
}
function opExtUpdate(db, actor, id, body) {
  const cur = extRow(db, id);
  if (!cur) throw new HttpError(404, "not_found", "No such entry");
  const v = cleanExternal(db, body, cur), to = "reports_to" in body ? checkPeople(db, body.reports_to || [], "reports_to") : null, cols = Object.keys(v);
  if (cols.length) db.prepare(`UPDATE org_externals SET ${cols.map((c) => `${c}=?`).join(",")} WHERE id=?`).run(...cols.map((c) => v[c]), cur.id);
  if (to) setLinks(db, "x:" + cur.id, to);
  const row = extRow(db, cur.id);
  audit(db, actor, "org.external.update", "org_external", cur.id, cur, row);
  return row;
}
function opExtRemove(db, actor, id) {
  const cur = extRow(db, id);
  if (!cur || !cur.active) throw new HttpError(404, "not_found", "No such entry");
  db.prepare("UPDATE org_externals SET active=0 WHERE id=?").run(cur.id);
  audit(db, actor, "org.external.remove", "org_external", cur.id, cur, { ...cur, active: 0 });
}

/** What a change looks like in the change log: names (both languages), never ids — so it still reads right later. */
function names(db) {
  const emp = (id) => { const e = id && db.prepare("SELECT emp_no, name_ar, name_en FROM employees WHERE id=?").get(id); return e ? { no: e.emp_no, ar: e.name_ar, en: e.name_en } : null; };
  const dept = (id) => { const d = id && deptRow(db, id); return d ? { ar: d.name_ar, en: d.name_en } : null; };
  const place = (p) => p && { name: { ar: p.name_ar, en: p.name_en }, title: p.job_title || "", department: dept(p.department_id), manager: emp(p.manager_employee_id), also: (p.also || []).map(emp).filter(Boolean), hidden: !!p.chart_hidden, order: p.chart_order ?? null };
  const deptView = (d) => d && { ar: d.name_ar, en: d.name_en, parent: emp(d.parent_employee_id), head: emp(d.head_employee_id), manager: emp(d.approver_employee_id), active: !!d.active };
  const extView = (x) => x && { ar: x.name_ar, en: x.name_en, title_ar: x.title_ar, title_en: x.title_en, department: dept(x.department_id), reports_to: (x.reports_to || []).map(emp).filter(Boolean), active: !!x.active };
  return { emp, place, deptView, extView };
}

/** Where a box (and everything under it) was placed by hand on the drawing, kept in the settings. Who reports to whom
 * doesn't change. Stored as { p: the box it sits under (or null), x, y: its corner from that box's corner }, so it
 * follows its manager when the tree moves; [dx, dy] is the older form (an offset from its place in the tree). */
const KEY = /^[exd]\d+$/;
export function cleanPos(at) {
  const ok = (v) => Number.isFinite(v) && Math.abs(v) <= 20000;
  if (at === null || at === undefined) return null;
  if (Array.isArray(at) && at.length === 2 && at.every(ok)) return at.map(Math.round);
  if (at && typeof at === "object" && !Array.isArray(at) && ok(at.x) && ok(at.y) && (at.p === null || at.p === undefined || (typeof at.p === "string" && KEY.test(at.p))))
    return { p: at.p ?? null, x: Math.round(at.x), y: Math.round(at.y) };
  throw invalid("dx", "out of range");
}
function opPos(db, actor, o) {
  const { key } = o;
  if (typeof key !== "string" || !KEY.test(key)) throw invalid("key", "unknown box");
  const at = "at" in o ? cleanPos(o.at) : (o.dx ?? null) === null && (o.dy ?? null) === null ? null : cleanPos([o.dx || 0, o.dy || 0]);
  const all = { ...(getSetting(db, "org_layout", {}) || {}) }, before = all[key] || null;
  if (at === null) delete all[key]; else all[key] = at;
  setSetting(db, "org_layout", all);
  audit(db, actor, "org.layout", "org_chart", key, before, all[key] || null);
  return { before, after: all[key] || null };
}

export const OPS = ["move", "person", "pos", "dept_create", "dept_update", "dept_remove", "ext_create", "ext_update", "ext_remove"];
/** Apply a list of chart changes (the page's unsaved draft), in order. New departments and entries carry a key ("n1")
 * that later changes use for them. Returns the changes for the log (one per person / department / entry, first
 * before → last after, unchanged ones left out), the people whose requests re-route, and the new keys' ids. */
export function applyOps(ctx, sess, ops, hooks = {}) {
  const { db } = ctx, actor = sess.user.id, N = names(db);
  if (!Array.isArray(ops) || !ops.length || ops.length > 300) throw invalid("ops", "Nothing to save");
  const tmp = new Map(), reroute = new Set(), log = new Map();
  const ref = (x) => (typeof x === "string" && /^n\d+$/.test(x) ? (tmp.has(x) ? tmp.get(x) : (() => { throw invalid("ops", "unknown new item"); })()) : x === null || x === "" || x === undefined ? x : Number(x));
  let last = null;
  const note = (key, type, before, after, extra = {}) => { last = { key, type, ...extra, before, after }; const cur = log.get(key); log.set(key, { type, ...extra, ...(cur ? { before: cur.before } : { before }), after }); };
  ops.forEach((o, i) => {
    try { last = null; if (hooks.before) hooks.before(i, o, ref); step(o, i); if (hooks.each) hooks.each(i, o, last, ref); }
    catch (e) { if (e instanceof HttpError) { e.extra = { ...(e.extra || {}), index: i }; if (!/^change \d+/.test(e.message)) e.message = `change ${i + 1}: ${e.message}`; } throw e; }
  });
  function step(o, i) {
    if (!o || !OPS.includes(o.op)) throw invalid("ops", `change ${i + 1}: unknown`);
    const b = { ...(o.body || {}) };
    for (const k of ["department_id", "before_id"]) if (k in b) b[k] = ref(b[k]);
    if (o.op === "pos") {
      const r = opPos(db, actor, o), id = Number(String(o.key).slice(1)), k = o.key[0];
      const who = k === "e" ? N.emp(id) : k === "d" ? (() => { const d = deptRow(db, id); return d && { ar: d.name_ar, en: d.name_en }; })() : (() => { const x = extRow(db, id); return x && { ar: x.name_ar, en: x.name_en }; })();
      note("p" + o.key, "layout", r.before, r.after, { who });
    } else if (o.op === "move" || o.op === "person") {
      const r = o.op === "move" ? opMove(ctx, sess, { employee_id: o.employee_id, department_id: ref(o.department_id), before_id: ref(o.before_id ?? null) }) : opPerson(ctx, sess, o.id, b);
      if (r.reroute) reroute.add(r.id);
      note("e" + r.id, "person", N.place(r.before), N.place(r.after), { who: N.emp(r.id) });
    } else if (o.op === "dept_create") {
      const row = opDeptCreate(db, actor, b); if (o.tmp) tmp.set(o.tmp, row.id);
      note("d" + row.id, "department", null, N.deptView(row));
    } else if (o.op === "dept_update" || o.op === "dept_remove") {
      const id = ref(o.id), before = N.deptView(deptRow(db, id));
      if (o.op === "dept_update") {
        const was = deptRow(db, id), row = opDeptUpdate(db, actor, id, b);
        // a new Department head or team-view setting: the team's waiting requests go to whoever now decides them
        if (was && ["head_employee_id", "head_team"].some((k) => was[k] !== row[k])) for (const m of membersOf(db, id)) reroute.add(m.id);
      } else opDeptRemove(db, actor, id);
      note("d" + id, "department", before, N.deptView(deptRow(db, id)));
    } else if (o.op === "ext_create") {
      if ("department_id" in b) b.department_id = ref(b.department_id);
      const row = opExtCreate(db, actor, b); if (o.tmp) tmp.set(o.tmp, row.id);
      note("x" + row.id, "external", null, N.extView(row));
    } else {
      const id = ref(o.id), before = N.extView(extRow(db, id));
      if (o.op === "ext_update") opExtUpdate(db, actor, id, b); else opExtRemove(db, actor, id);
      note("x" + id, "external", before, N.extView(extRow(db, id)));
    }
  }
  const changes = [...log.values()].filter((c) => JSON.stringify(c.before) !== JSON.stringify(c.after));
  return { changes, reroute, tmp: Object.fromEntries(tmp) };
}

export function registerOrgChart(api, ctx) {
  const { db } = ctx;
  const viewer = (req) => { if (!orgAccess(db, req.sess).view) throw forbidden(); };
  const editor = (req) => { if (!orgAccess(db, req.sess).edit) throw forbidden(); };

  api.get("/api/org-chart", (req, res) => { viewer(req); send(req, res, 200, chartData(db, req.sess)); });

  // the page's draft as it would look — worked out on the real data and rolled back: nothing is stored until "Save"
  api.post("/api/org-chart/preview", async (req, res) => {
    if (!orgAccess(db, req.sess).edit && !draftAccess(req.sess)) throw forbidden();
    const { ops } = await readJson(req);
    const out = txDry(db, () => { const r = applyOps(ctx, req.sess, ops); return { ...chartData(db, req.sess), tmp: r.tmp, pending: r.changes.length }; });
    send(req, res, 200, out);
  });
  // "Save": the whole draft in one go (all or nothing), one entry in the change log
  api.post("/api/org-chart/save", async (req, res) => {
    editor(req);
    const { ops } = await readJson(req);
    const r = tx(db, () => {
      const a = applyOps(ctx, req.sess, ops);
      if (a.changes.length) {
        const s = db.prepare("INSERT INTO org_saves(at, user_id, count, changes) VALUES(?,?,?,?)").run(nowIso(), req.sess.user.id, a.changes.length, JSON.stringify(a.changes));
        audit(db, req.sess.user.id, "org.save", "org_save", Number(s.lastInsertRowid), null, { count: a.changes.length });
      }
      return a;
    });
    for (const id of r.reroute) rerouteFor(ctx, id); // the new direct managers get their waiting requests
    send(req, res, 200, { ...chartData(db, req.sess), saved: r.changes.length, tmp: r.tmp });
  });
  // ------------------------------------------------------------ drafts: named plans that change nothing until applied
  const drafter = (req) => { if (!draftAccess(req.sess)) throw forbidden(); };
  const applier = (req) => { if (!applyAccess(db, req.sess)) throw Object.assign(forbidden(), { message: "Only Admin (or the roles Admin allows) applies drafts to the live chart" }); };
  const draftRow = (id) => {
    const d = db.prepare(`SELECT d.*, e1.name_ar by_ar, e1.name_en by_en, e2.name_ar up_ar, e2.name_en up_en FROM org_drafts d
      LEFT JOIN users u1 ON u1.id=d.created_by LEFT JOIN employees e1 ON e1.id=u1.employee_id
      LEFT JOIN users u2 ON u2.id=d.updated_by LEFT JOIN employees e2 ON e2.id=u2.employee_id WHERE d.id=?`).get(Number(id));
    if (!d || d.status !== "open") throw new HttpError(404, "not_found", "No such draft");
    return { ...d, ops: JSON.parse(d.ops || "[]") };
  };
  const cleanName = (n) => { const v = String(n ?? "").trim(); if (!v) throw invalid("name", "A name is required"); if (v.length > 80) throw invalid("name", "too long"); return v; };
  const checkOps = (ops) => { if (!Array.isArray(ops) || ops.length > 300) throw invalid("ops", "Too many changes"); return ops; };
  /** The chart as the draft would make it (worked out and rolled back); a change that no longer fits is reported. */
  const draftView = (req, d) => {
    if (!d.ops.length) return { ...chartData(db, req.sess), tmp: {}, draft: d };
    try { return txDry(db, () => { const r = applyOps(ctx, req.sess, d.ops); return { ...chartData(db, req.sess), tmp: r.tmp, draft: d }; }); }
    catch (e) { if (!(e instanceof HttpError)) throw e; return { ...chartData(db, req.sess), tmp: {}, draft: d, problem: { index: e.extra && e.extra.index, message: e.message } }; }
  };
  api.get("/api/org-chart/drafts", (req, res) => {
    drafter(req);
    const items = db.prepare(`SELECT d.id, d.name, d.ops, d.updated_at, d.version, e.name_ar up_ar, e.name_en up_en FROM org_drafts d
      LEFT JOIN users u ON u.id=d.updated_by LEFT JOIN employees e ON e.id=u.employee_id WHERE d.status='open' ORDER BY d.updated_at DESC`).all()
      .map((d) => ({ ...d, ops: undefined, count: JSON.parse(d.ops || "[]").length }));
    send(req, res, 200, { items });
  });
  api.post("/api/org-chart/drafts", async (req, res) => {
    drafter(req);
    const b = await readJson(req), now = nowIso();
    const r = db.prepare("INSERT INTO org_drafts(name, ops, created_by, created_at, updated_by, updated_at) VALUES(?,?,?,?,?,?)").run(cleanName(b.name), "[]", req.sess.user.id, now, req.sess.user.id, now);
    audit(db, req.sess.user.id, "org.draft.create", "org_draft", Number(r.lastInsertRowid), null, { name: cleanName(b.name) });
    send(req, res, 201, draftView(req, draftRow(r.lastInsertRowid)));
  });
  api.get("/api/org-chart/drafts/:id", (req, res) => { drafter(req); send(req, res, 200, draftView(req, draftRow(req.params.id))); });
  // autosave: the whole list of changes (checked on the real data, rolled back), refused when someone else saved in between
  api.put("/api/org-chart/drafts/:id", async (req, res) => {
    drafter(req);
    const d = draftRow(req.params.id), b = await readJson(req);
    if (b.version !== undefined && Number(b.version) !== d.version)
      throw Object.assign(new HttpError(409, "draft_changed", `This draft was changed by ${d.up_en || d.up_ar || "someone else"} — reload it`), { extra: { by_ar: d.up_ar, by_en: d.up_en } });
    const name = "name" in b ? cleanName(b.name) : d.name, ops = "ops" in b ? checkOps(b.ops) : d.ops;
    if (ops.length) txDry(db, () => applyOps(ctx, req.sess, ops)); // a change that can't be made is refused (with its number)
    db.prepare("UPDATE org_drafts SET name=?, ops=?, version=version+1, updated_by=?, updated_at=? WHERE id=?").run(name, JSON.stringify(ops), req.sess.user.id, nowIso(), d.id);
    send(req, res, 200, draftView(req, draftRow(d.id)));
  });
  // the review: every change in order — who or what, from → to, and whose requests will go to someone else
  api.post("/api/org-chart/drafts/:id/review", (req, res) => {
    drafter(req);
    const d = draftRow(req.params.id);
    send(req, res, 200, { draft: { id: d.id, name: d.name, version: d.version }, rows: reviewOps(ctx, req.sess, d.ops) });
  });
  // Apply: only the ticked changes, all at once (all or nothing), one entry in the change log; the opposite changes come
  // back for Undo; the other Admin / HR / CEO / Chairman are told
  api.post("/api/org-chart/drafts/:id/apply", async (req, res) => {
    applier(req);
    const d = draftRow(req.params.id), b = await readJson(req);
    const keep = Array.isArray(b.keep) ? [...new Set(b.keep.map(Number))].filter((i) => i >= 0 && i < d.ops.length).sort((x, y) => x - y) : d.ops.map((_, i) => i);
    if (!keep.length) throw invalid("keep", "Nothing ticked to apply");
    const ops = keep.map((i) => d.ops[i]);
    let r;
    try {
      r = tx(db, () => {
        saveVersion(db, req.sess.user.id, "apply", { draft_name: d.name }); // the live chart before it
        const undo = undoRecorder(db);
        const a = applyOps(ctx, req.sess, ops, { before: undo.before, each: undo.each });
        const changes = [{ type: "draft", name: d.name, count: a.changes.length }, ...a.changes];
        const s = db.prepare("INSERT INTO org_saves(at, user_id, count, changes) VALUES(?,?,?,?)").run(nowIso(), req.sess.user.id, a.changes.length, JSON.stringify(changes));
        db.prepare("UPDATE org_drafts SET status='applied', applied_by=?, applied_at=?, applied_count=? WHERE id=?").run(req.sess.user.id, nowIso(), a.changes.length, d.id);
        audit(db, req.sess.user.id, "org.draft.apply", "org_draft", d.id, { name: d.name, ops: d.ops.length }, { applied: keep.length, changes: a.changes.length, save_id: Number(s.lastInsertRowid) });
        return { ...a, undo: undo.ops() };
      });
    } catch (e) { if (e instanceof HttpError && e.extra && e.extra.index !== undefined) e.extra.index = keep[e.extra.index]; throw e; }
    for (const id of r.reroute) rerouteFor(ctx, id);
    const me = req.sess.employee || {}, who = { ar: me.name_ar || me.name_en || req.sess.user.username, en: me.name_en || me.name_ar || req.sess.user.username };
    const others = db.prepare("SELECT id FROM users WHERE role IN ('admin','hr','ceo','chairman') AND active=1 AND id<>?").all(req.sess.user.id).map((u) => u.id);
    notify(ctx, others, { title_ar: "طُبّقت مسودة على الهيكل التنظيمي", title_en: "An organization chart draft was applied",
      body_ar: `طبّق ${who.ar} المسودة «${d.name}» — ${r.changes.length} تغييرات`, body_en: `${who.en} applied draft '${d.name}' — ${r.changes.length} changes`, link: "#/org-chart" });
    send(req, res, 200, { ...chartData(db, req.sess), applied: r.changes.length, undo: r.undo, name: d.name });
  });
  // Undo of an applied draft (the opposite changes Apply returned), for whoever may apply drafts; one log entry
  api.post("/api/org-chart/drafts/undo", async (req, res) => {
    applier(req);
    const b = await readJson(req);
    const r = tx(db, () => {
      saveVersion(db, req.sess.user.id, "undo", { draft_name: String(b.name || "").slice(0, 80) || null });
      const a = applyOps(ctx, req.sess, checkOps(b.ops));
      const changes = [{ type: "draft_undo", name: String(b.name || "").slice(0, 80), count: a.changes.length }, ...a.changes];
      if (a.changes.length) db.prepare("INSERT INTO org_saves(at, user_id, count, changes) VALUES(?,?,?,?)").run(nowIso(), req.sess.user.id, a.changes.length, JSON.stringify(changes));
      audit(db, req.sess.user.id, "org.draft.undo", "org_chart", null, null, { name: b.name, changes: a.changes.length });
      return a;
    });
    for (const id of r.reroute) rerouteFor(ctx, id);
    send(req, res, 200, { ...chartData(db, req.sess), saved: r.changes.length });
  });
  api.delete("/api/org-chart/drafts/:id", (req, res) => {
    drafter(req);
    const d = draftRow(req.params.id);
    db.prepare("UPDATE org_drafts SET status='discarded', updated_by=?, updated_at=? WHERE id=?").run(req.sess.user.id, nowIso(), d.id);
    audit(db, req.sess.user.id, "org.draft.discard", "org_draft", d.id, { name: d.name, ops: d.ops.length }, null);
    send(req, res, 200, { ok: true });
  });

  // ------------------------------------------------------------ versions: the live chart before each apply / undo / restore
  const verRow = (id) => {
    const v = db.prepare(`SELECT v.*, u.username, e.name_ar by_ar, e.name_en by_en FROM org_versions v LEFT JOIN users u ON u.id=v.user_id
      LEFT JOIN employees e ON e.id=u.employee_id WHERE v.id=?`).get(Number(id));
    if (!v) throw new HttpError(404, "not_found", "No such version");
    return v;
  };
  const verMeta = (v) => ({ id: v.id, at: v.at, reason: v.reason, draft_name: v.draft_name, restored_from: v.restored_from, by_ar: v.by_ar, by_en: v.by_en, username: v.username });
  api.get("/api/org-chart/versions", (req, res) => {
    drafter(req);
    const items = db.prepare(`SELECT v.*, u.username, e.name_ar by_ar, e.name_en by_en FROM org_versions v LEFT JOIN users u ON u.id=v.user_id
      LEFT JOIN employees e ON e.id=u.employee_id ORDER BY v.id DESC LIMIT 200`).all().map(verMeta);
    send(req, res, 200, { items });
  });
  // one version: the chart as it was (worked out and rolled back) and how it differs from the live chart now
  api.get("/api/org-chart/versions/:id", (req, res) => {
    drafter(req);
    const v = verRow(req.params.id), snap = JSON.parse(v.snapshot);
    const out = txDry(db, () => {
      const live = chartViews(db);
      applySnapshot(db, snap);
      const then = chartViews(db);
      return { ...chartData(db, req.sess), version: verMeta(v), compare: diffViews(then, live) };
    });
    send(req, res, 200, out);
  });
  // Admin: restore a version — the live chart is saved as a version first (so the restore can itself be undone)
  api.post("/api/org-chart/versions/:id/restore", (req, res) => {
    if (req.sess.user.role !== "admin") throw forbidden();
    const v = verRow(req.params.id), snap = JSON.parse(v.snapshot);
    const r = tx(db, () => {
      const routes = approvers(ctx);
      const nv = saveVersion(db, req.sess.user.id, "restore", { restored_from: v.id });
      const before = chartViews(db);
      applySnapshot(db, snap);
      const changes = diffViews(before, chartViews(db));
      db.prepare("INSERT INTO org_saves(at, user_id, count, changes) VALUES(?,?,?,?)").run(nowIso(), req.sess.user.id, changes.length,
        JSON.stringify([{ type: "restore", version: v.id, at: v.at, count: changes.length }, ...changes]));
      audit(db, req.sess.user.id, "org.version.restore", "org_version", v.id, null, { saved_as: nv, changes: changes.length });
      return { changes, reroute: changedRoutes(ctx, routes) };
    });
    for (const id of r.reroute) rerouteFor(ctx, id);
    const me = req.sess.employee || {}, who = { ar: me.name_ar || me.name_en || req.sess.user.username, en: me.name_en || me.name_ar || req.sess.user.username };
    const others = db.prepare("SELECT id FROM users WHERE role IN ('admin','hr','ceo','chairman') AND active=1 AND id<>?").all(req.sess.user.id).map((u) => u.id);
    notify(ctx, others, { title_ar: "استُرجعت نسخة سابقة من الهيكل التنظيمي", title_en: "An earlier organization chart version was restored",
      body_ar: `استرجع ${who.ar} نسخة ${v.at.slice(0, 10)} — ${r.changes.length} تغييرات`, body_en: `${who.en} restored the version of ${v.at.slice(0, 10)} — ${r.changes.length} changes`, link: "#/org-chart" });
    send(req, res, 200, { ...chartData(db, req.sess), restored: r.changes.length });
  });
  // a box placed by hand that now overlaps another goes back to its automatic place (the page finds it when it draws);
  // the older offsets are rewritten in the new form (relative to the box above). Only those two changes are possible here.
  api.post("/api/org-chart/layout/fix", async (req, res) => {
    if (!orgAccess(db, req.sess).edit && !draftAccess(req.sess)) throw forbidden();
    const b = await readJson(req), N = names(db);
    const drop = Array.isArray(b.drop) ? b.drop.filter((k) => typeof k === "string" && KEY.test(k)).slice(0, 200) : [];
    const convert = b.convert && typeof b.convert === "object" ? b.convert : {};
    const r = tx(db, () => {
      const all = { ...(getSetting(db, "org_layout", {}) || {}) }, changes = [];
      const who = (k) => { const id = Number(k.slice(1)); return k[0] === "e" ? N.emp(id) : k[0] === "d" ? (() => { const d = deptRow(db, id); return d && { ar: d.name_ar, en: d.name_en }; })() : (() => { const x = extRow(db, id); return x && { ar: x.name_ar, en: x.name_en }; })(); };
      for (const k of drop) if (all[k]) { changes.push({ type: "layout", who: who(k), before: all[k], after: null, overlap: true }); delete all[k]; }
      for (const [k, at] of Object.entries(convert)) if (KEY.test(k) && Array.isArray(all[k])) { const v = cleanPos(at); if (v && !Array.isArray(v)) all[k] = v; }
      setSetting(db, "org_layout", all);
      if (changes.length) {
        db.prepare("INSERT INTO org_saves(at, user_id, count, changes) VALUES(?,?,?,?)").run(nowIso(), req.sess.user.id, changes.length, JSON.stringify(changes));
        audit(db, req.sess.user.id, "org.layout.fix", "org_chart", null, null, { dropped: changes.length, keys: drop });
      }
      return changes.length;
    });
    send(req, res, 200, { layout: getSetting(db, "org_layout", {}) || {}, dropped: r });
  });

  // the change log (Admin): every save — who, when, and each change old → new
  api.get("/api/org-chart/log", (req, res) => {
    if (req.sess.user.role !== "admin") throw forbidden();
    const before = Number(req.query.get("before")) || null;
    const rows = db.prepare(`SELECT s.id, s.at, s.count, s.changes, u.username, e.name_ar, e.name_en FROM org_saves s LEFT JOIN users u ON u.id=s.user_id
      LEFT JOIN employees e ON e.id=u.employee_id ${before ? "WHERE s.id<?" : ""} ORDER BY s.id DESC LIMIT 31`).all(...(before ? [before] : []));
    send(req, res, 200, { items: rows.slice(0, 30).map((r) => ({ ...r, changes: JSON.parse(r.changes) })), more: rows.length > 30 });
  });
  // HR has seen the "names not found" list from the starting layout
  api.delete("/api/org-chart/seed-report", (req, res) => {
    if (!orgAccess(db, req.sess).edit && !draftAccess(req.sess)) throw forbidden();
    setSetting(db, "org_seed_report", null);
    send(req, res, 200, { ok: true });
  });

  // dev only, once: the starting layout
  if (envName(ctx.appEnv) === "dev" && !getSetting(db, "org_seed_done", false)) {
    try { const r = seedOrgChart(ctx); console.log(`org chart: starting layout set up — ${r.matched} placed, ${r.missing.length} names not found`); }
    catch (e) { console.error("org chart: starting layout failed", e.message); }
  }
  // once: Ishaq Al-Shiryani (Strategic Consultant) is an advisor box under the Chairman and the CEO only — no department
  if (envName(ctx.appEnv) !== "test" && !getSetting(db, "ishaq_fix_done", false)) {
    try { const r = fixAdvisor(ctx); console.log(`org chart: Ishaq Al-Shiryani — ${JSON.stringify(r)}`); }
    catch (e) { console.error("org chart: advisor fix failed", e.message); }
  }
  // once (Task 28): the Information Technology department, managed by Hassan Al Riyami, no head yet, nobody moved into it
  if (envName(ctx.appEnv) !== "test" && !getSetting(db, "it_dept_done", false)) {
    try { const r = seedItDept(ctx); console.log(`departments: Information Technology — ${JSON.stringify(r)}`); }
    catch (e) { console.error("departments: Information Technology set-up failed", e.message); }
  }
}

/** Ishaq Al-Shiryani (once): his External / advisor box reports to the Chairman (solid line) and the CEO (dotted) only, with
 * no department — so he is no longer drawn inside HR or linked to the HR Manager. A staff profile of the same name is
 * left alone. */
export function fixAdvisor(ctx) {
  const { db } = ctx;
  const xs = db.prepare("SELECT * FROM org_externals WHERE active=1 AND (lower(name_en) LIKE '%shiryani%' OR lower(name_en) LIKE '%shiriyani%' OR name_ar LIKE '%الشرياني%' OR name_ar LIKE '%الشريانى%')").all();
  const chair = Number(getSetting(db, "chairman_employee_id", null)) || db.prepare("SELECT employee_id id FROM users WHERE role='chairman' AND active=1 AND employee_id IS NOT NULL").get()?.id || null;
  const ceo = Number(getSetting(db, "managers_approver_employee_id", null)) || db.prepare("SELECT employee_id id FROM users WHERE role='ceo' AND active=1 AND employee_id IS NOT NULL").get()?.id || null;
  const to = [chair, ceo].filter((x) => x && currentEmp(db, x));
  const report = { found: xs.length, reports_to: to.length };
  tx(db, () => {
    for (const x of xs) {
      const before = extRow(db, x.id);
      db.prepare("UPDATE org_externals SET department_id=NULL WHERE id=?").run(x.id);
      if (to.length) setLinks(db, "x:" + x.id, [...new Set(to)]);
      audit(db, null, "org.external.update", "org_external", x.id, before, extRow(db, x.id));
    }
    setSetting(db, "ishaq_fix_done", true);
  });
  return report;
}

/** Who works with drafts: Admin, HR, the CEO and the Chairman. */
export function draftAccess(sess) { return !!sess && ["admin", "hr", "ceo", "chairman"].includes(sess.user.role); }

/* ---------------------------------------------------------------- versions */

/** The live chart as data: each current person's place, the departments, the external entries, the hand positions. */
export function snapshotChart(db) {
  const links = {};
  for (const l of db.prepare("SELECT node, manager_employee_id m FROM org_links ORDER BY rowid").all()) (links[l.node] ||= []).push(l.m);
  return {
    people: db.prepare(`SELECT id, department_id, manager_employee_id, chart_order, chart_hidden FROM employees WHERE ${CURRENT}`).all().map((e) => ({ ...e, also: links["e:" + e.id] || [] })),
    departments: db.prepare("SELECT id, name_ar, name_en, parent_employee_id, head_employee_id, approver_employee_id, head_team, chart_order, active FROM departments WHERE archived_at IS NULL").all(),
    externals: db.prepare("SELECT id, name_ar, name_en, title_ar, title_en, department_id, chart_order, active FROM org_externals").all().map((x) => ({ ...x, reports_to: links["x:" + x.id] || [] })),
    layout: getSetting(db, "org_layout", {}) || {},
  };
}
/** Save the live chart as a version (inside the caller's transaction). */
export function saveVersion(db, userId, reason, { draft_name = null, restored_from = null } = {}) {
  const r = db.prepare("INSERT INTO org_versions(at, user_id, reason, draft_name, restored_from, snapshot) VALUES(?,?,?,?,?,?)")
    .run(nowIso(), userId, reason, draft_name, restored_from, JSON.stringify(snapshotChart(db)));
  return Number(r.lastInsertRowid);
}
/** Put a version back (inside the caller's transaction): the departments, places, dotted lines, external entries and hand
 * positions as they were. People who joined since keep their place; someone who left is not brought back; a department
 * added since is closed only if nobody is left in it; a name or job title is not changed (that is profile data). */
export function applySnapshot(db, snap) {
  const cur = (id) => (id ? !!currentEmp(db, id) : false);
  const person = (id, fallback) => (id === null || id === undefined ? null : cur(id) ? id : fallback);
  const known = new Set(snap.departments.map((d) => d.id));
  for (const d of snap.departments) {
    const now = db.prepare("SELECT * FROM departments WHERE id=? AND archived_at IS NULL").get(d.id); if (!now) continue;
    db.prepare("UPDATE departments SET name_ar=?, name_en=?, parent_employee_id=?, head_employee_id=?, approver_employee_id=?, head_team=?, chart_order=?, active=? WHERE id=?")
      .run(d.name_ar, d.name_en, person(d.parent_employee_id, now.parent_employee_id), person(d.head_employee_id, now.head_employee_id), person(d.approver_employee_id, now.approver_employee_id), d.head_team, d.chart_order, d.active, d.id);
  }
  const deptOk = (id) => id === null || !!db.prepare("SELECT 1 FROM departments WHERE id=? AND active=1").get(id);
  for (const p of snap.people) {
    const now = currentEmp(db, p.id); if (!now) continue;
    const dept = deptOk(p.department_id) ? p.department_id : now.department_id;
    const mgr = p.manager_employee_id && p.manager_employee_id !== p.id ? person(p.manager_employee_id, now.manager_employee_id) : null;
    db.prepare("UPDATE employees SET department_id=?, manager_employee_id=?, chart_order=?, chart_hidden=?, updated_at=? WHERE id=?").run(dept, mgr, p.chart_order, p.chart_hidden, nowIso(), p.id);
    setLinks(db, "e:" + p.id, (p.also || []).filter(cur), mgr);
  }
  const xs = new Set(snap.externals.map((x) => x.id));
  for (const x of snap.externals) {
    if (!db.prepare("SELECT 1 FROM org_externals WHERE id=?").get(x.id)) continue;
    db.prepare("UPDATE org_externals SET name_ar=?, name_en=?, title_ar=?, title_en=?, department_id=?, chart_order=?, active=? WHERE id=?")
      .run(x.name_ar, x.name_en, x.title_ar, x.title_en, deptOk(x.department_id) ? x.department_id : null, x.chart_order, x.active, x.id);
    setLinks(db, "x:" + x.id, (x.reports_to || []).filter(cur));
  }
  for (const x of db.prepare("SELECT id FROM org_externals WHERE active=1").all()) if (!xs.has(x.id)) db.prepare("UPDATE org_externals SET active=0 WHERE id=?").run(x.id);
  for (const d of db.prepare("SELECT id FROM departments WHERE active=1 AND archived_at IS NULL").all()) {
    if (known.has(d.id)) continue;
    const used = membersOf(db, d.id).length + db.prepare("SELECT count(*) n FROM org_externals WHERE department_id=? AND active=1").get(d.id).n;
    if (!used) db.prepare("UPDATE departments SET active=0 WHERE id=?").run(d.id);
  }
  setSetting(db, "org_layout", snap.layout || {});
}
/** Everything on the chart in the change log's words (names, never ids), by key — to compare two states. */
export function chartViews(db) {
  const N = names(db), out = new Map();
  for (const e of db.prepare(`SELECT id FROM employees WHERE ${CURRENT}`).all()) out.set("e" + e.id, { type: "person", who: N.emp(e.id), view: N.place(placeOf(db, e.id)) });
  for (const d of db.prepare("SELECT id FROM departments WHERE archived_at IS NULL").all()) out.set("d" + d.id, { type: "department", view: N.deptView(deptRow(db, d.id)) });
  for (const x of db.prepare("SELECT id FROM org_externals").all()) out.set("x" + x.id, { type: "external", view: N.extView(extRow(db, x.id)) });
  const layout = getSetting(db, "org_layout", {}) || {};
  for (const [k, v] of Object.entries(layout)) {
    const id = Number(k.slice(1)), who = k[0] === "e" ? N.emp(id) : k[0] === "d" ? N.deptView(deptRow(db, id)) : N.extView(extRow(db, id));
    out.set("p" + k, { type: "layout", who: who && { ar: who.ar || (who.name || {}).ar, en: who.en || (who.name || {}).en, no: who.no }, view: v });
  }
  return out;
}
/** What differs between two states, as change-log entries (before = a, after = b). */
export function diffViews(a, b) {
  const out = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k), y = b.get(k), bv = x ? x.view : null, av = y ? y.view : null;
    if (JSON.stringify(bv) === JSON.stringify(av)) continue;
    const base = x || y;
    out.push({ type: base.type, ...(base.who ? { who: (y || x).who } : {}), before: bv, after: av });
  }
  return out;
}
/** Who decides each current person's requests now (to send waiting requests on after a restore). */
function approvers(ctx) {
  const { db } = ctx, today = ctx.today(), m = new Map();
  for (const e of db.prepare(`SELECT id FROM employees WHERE ${CURRENT}`).all()) { const emp = getEmployee(db, e.id); m.set(e.id, emp ? routeFor(db, emp, today).userId : null); }
  return m;
}
function changedRoutes(ctx, before) {
  const now = approvers(ctx), out = [];
  for (const [id, u] of now) if (before.get(id) !== u) out.push(id);
  return out;
}

/** The entity a change touches (its kind and id), with draft keys resolved. */
function target(o, ref) {
  if (o.op === "move") return ["e", Number(o.employee_id)];
  if (o.op === "person") return ["e", Number(o.id)];
  if (o.op === "pos") return ["p", o.key];
  if (o.op.startsWith("dept_")) return ["d", o.op === "dept_create" ? null : ref(o.id)];
  return ["x", o.op === "ext_create" ? null : ref(o.id)];
}

/** Every change of a draft in order, worked out on the real data and rolled back: who or what, from → to, and the people
 * whose requests would go to someone else. A change that can't be made is marked (and left out of the rest). */
export function reviewOps(ctx, sess, ops) {
  const { db } = ctx, today = ctx.today();
  const errors = new Map();
  for (let guard = 0; guard <= ops.length; guard++) {
    const use = ops.map((o, i) => [o, i]).filter(([, i]) => !errors.has(i));
    const rows = [];
    try {
      if (use.length) txDry(db, () => {
        const approverOf = (id) => {
          const e = getEmployee(db, id); if (!e) return null;
          const u = routeFor(db, e, today).userId;
          const p = u && db.prepare("SELECT e.id, e.name_ar, e.name_en FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.id=?").get(u);
          return p ? { id: p.id, ar: p.name_ar, en: p.name_en } : null;
        };
        const affected = (o, ref) => {
          if (o.op === "move" || o.op === "person") return [Number(o.op === "move" ? o.employee_id : o.id)];
          if (o.op === "dept_update") return membersOf(db, ref(o.id)).map((m) => m.id);
          return [];
        };
        let pre = new Map();
        applyOps(ctx, sess, use.map(([o]) => o), {
          before: (i, o, ref) => { pre = new Map(affected(o, ref).map((id) => [id, approverOf(id)])); },
          each: (i, o, last) => {
            const effects = [];
            for (const [id, was] of pre) {
              const now = approverOf(id);
              if ((was && was.id) !== (now && now.id)) { const e = db.prepare("SELECT name_ar, name_en FROM employees WHERE id=?").get(id); effects.push({ who: { ar: e.name_ar, en: e.name_en }, to: now && { ar: now.ar, en: now.en } }); }
            }
            rows.push({ index: use[i][1], op: o.op, ...(last || { type: o.op }), effects });
          },
        });
      });
      for (const [i, message] of errors) rows.push({ index: i, op: ops[i] && ops[i].op, error: message });
      return rows.sort((a, b) => a.index - b.index);
    } catch (e) {
      if (!(e instanceof HttpError) || !e.extra || e.extra.index === undefined) throw e;
      errors.set(use[e.extra.index][1], e.message.replace(/^change \d+: /, ""));
    }
  }
  return ops.map((o, i) => ({ index: i, op: o && o.op, error: errors.get(i) || "not checked" }));
}

/** Records the state before each change of a batch, so the batch can be undone: the opposite changes, in a safe order
 * (people and entries first, the departments and entries the batch created removed last). */
function undoRecorder(db) {
  const seen = new Set(), people = [], exts = [], pos = [], depts = [], made = [];
  const layout = getSetting(db, "org_layout", {}) || {};
  return {
    before(i, o, ref) {
      const [k, id] = target(o, ref);
      if (id === null || seen.has(k + id)) return;
      seen.add(k + id);
      if (k === "e") { const e = db.prepare("SELECT name_ar, name_en, job_title, job_id, department_id, manager_employee_id, chart_hidden FROM employees WHERE id=?").get(id);
        if (e) people.push({ op: "person", id, body: { name_ar: e.name_ar, name_en: e.name_en, ...(e.job_id ? { job_id: e.job_id } : { job_title: e.job_title || "" }), department_id: e.department_id, manager_employee_id: e.manager_employee_id, also: linksOf(db, "e:" + id), chart_hidden: !!e.chart_hidden } }); }
      else if (k === "d") { const d = deptRow(db, id);
        if (d) depts.push({ op: "dept_update", id, body: { name_ar: d.name_ar, name_en: d.name_en, parent_employee_id: d.parent_employee_id, head_employee_id: d.head_employee_id, approver_employee_id: d.approver_employee_id, head_team: d.head_team !== 0, active: !!d.active } }); }
      else if (k === "x") { const x = extRow(db, id);
        if (x) exts.push({ op: "ext_update", id, body: { name_ar: x.name_ar, name_en: x.name_en, title_ar: x.title_ar, title_en: x.title_en, department_id: x.department_id, reports_to: x.reports_to, active: !!x.active } }); }
      else if (k === "p") pos.push({ op: "pos", key: id, at: layout[id] ?? null });
    },
    each(i, o, last, ref) {
      if (o.op === "dept_create" && o.tmp) { const id = ref(o.tmp); seen.add("d" + id); made.push({ op: "dept_remove", id }); }
      if (o.op === "ext_create" && o.tmp) { const id = ref(o.tmp); seen.add("x" + id); made.unshift({ op: "ext_remove", id }); }
    },
    ops: () => [...depts.filter((d) => d.body.active), ...people, ...exts, ...pos, ...depts.filter((d) => !d.body.active), ...made],
  };
}

/** The Information Technology department (once): created if missing, with Hassan Al Riyami as its Manager (when exactly one
 * profile matches) and on the organization chart under him; no Department head; no one is moved into it. */
export function seedItDept(ctx) {
  const { db } = ctx;
  const hassan = findPerson(db, "hassan");
  let d = db.prepare("SELECT * FROM departments WHERE (lower(name_en) IN ('information technology','it') OR name_ar='تقنية المعلومات') AND archived_at IS NULL").get();
  const report = { manager: hassan ? "Hassan Al Riyami" : "not found — set the Manager in Departments" };
  tx(db, () => {
    if (!d) {
      const r = db.prepare("INSERT INTO departments(name_ar,name_en,approver_employee_id,parent_employee_id,head_employee_id,active) VALUES(?,?,?,?,NULL,1)")
        .run("تقنية المعلومات", "Information Technology", hassan, hassan);
      d = db.prepare("SELECT * FROM departments WHERE id=?").get(r.lastInsertRowid);
      audit(db, null, "department.create", "department", d.id, null, d);
      report.created = true;
    } else if (hassan && !d.approver_employee_id) {
      db.prepare("UPDATE departments SET approver_employee_id=?, parent_employee_id=coalesce(parent_employee_id,?), active=1 WHERE id=?").run(hassan, hassan, d.id);
      audit(db, null, "department.update", "department", d.id, d, db.prepare("SELECT * FROM departments WHERE id=?").get(d.id));
      report.updated = true;
    }
    setSetting(db, "it_dept_done", true);
    setSetting(db, "it_dept_report", { ...report, department_id: d.id, at: nowIso() });
  });
  return report;
}

/* ---------------------------------------------------------------- the starting layout (dev) */

/** Name tokens to compare: lower case, no marks; Arabic letters in one form, "ال" dropped; "Al", "bin" and the like
 * dropped; every "Abd al-…" written one way. */
export function nameTokens(s) {
  let t = String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/['’`ʿʾ.]/g, "").replace(/[-_,()|/]+/g, " ");
  const raw = t.split(/\s+/).filter(Boolean), out = [];
  for (let i = 0; i < raw.length; i++) {
    let w = raw[i];
    if (["al", "el", "bin", "bint", "ibn", "bn", "بن", "بنت", "ال"].includes(w)) continue;
    if (["abd", "abdul", "abdel", "abdal", "abdur", "abdu", "عبد"].includes(w) && raw[i + 1]) { w = w === "عبد" ? "عبد" + raw[++i] : "abd" + raw[++i]; }
    w = w.replace(/^abd(ul|el|ur|al|u)?(?=[a-z]{3})/, "abd").replace(/^abd(al|el)/, "abd");
    if (/^[؀-ۿ]/.test(w)) { w = w.replace(/^عبد(ال)?/, "عبد"); if (w.length > 3) w = w.replace(/^ال/, ""); }
    out.push(w);
  }
  return out;
}
const fit = (alt, w) => (alt.endsWith("*") ? w.startsWith(alt.slice(0, -1)) : w === alt);
/** Does this name match a pattern [[first-name forms], [another name's forms]…]? The first group is the first name. */
const matches = (toks, pat) => toks.length > 0 && pat[0].some((a) => fit(a, toks[0])) && pat.slice(1).every((g) => toks.slice(1).some((w) => g.some((a) => fit(a, w))));

// who is who: English and Arabic ways of writing each name
const P = {
  chairman: { label_ar: "هلال الحوقاني (رئيس مجلس الإدارة)", label: "Hilal Al Hoqani (Chairman)", en: [["hilal"], ["hoqani", "huqani", "hokani", "hoqni"]], ar: [["هلال"], ["حوقاني"]] },
  ceo: { label_ar: "إسحاق الحوقاني (الرئيس التنفيذي)", label: "Ishaq Al Hoqani (CEO)", en: [["ishaq", "ishaaq", "isaac"], ["hoqani", "huqani", "hokani"]], ar: [["اسحاق", "اسحق"], ["حوقاني"]] },
  nibras: { label_ar: "نبراس (مديرة الموارد البشرية)", label: "Nibras (HR Manager)", en: [["nibras", "nebras"]], ar: [["نبراس"]] },
  tawfiq: { label_ar: "توفيق منصور (مدير المبيعات)", label: "Tawfiq Mansour (Sales Manager)", en: [["tawfiq", "tawfeeq", "tawfik", "toufiq", "taufiq"], ["mansour", "mansoor", "mansur"]], ar: [["توفيق"], ["منصور"]] },
  radi: { label_ar: "أحمد راضي (المدير المالي)", label: "Ahmed Radi (Finance Manager)", en: [["ahmed", "ahmad"], ["radi", "radhi", "rady"]], ar: [["احمد"], ["راضي", "رادي"]] },
  hassan: { label_ar: "حسن الريامي (مدير تقنية المعلومات والتحول الرقمي)", label: "Hassan Al Riyami (IT & Digital Transformation Manager)", en: [["hassan", "hasan"], ["riyami", "rayami", "riyamy"]], ar: [["حسن"], ["ريامي"]] },
  jaber: { label_ar: "جابر (المبيعات)", label: "Jaber (Sales)", en: [["jaber", "jabir"]], ar: [["جابر"]] },
  amjad: { label_ar: "أمجد (المبيعات)", label: "Amjad (Sales)", en: [["amjad"]], ar: [["امجد"]] },
  yaqdan: { label_ar: "اليقظان (المبيعات)", label: "Al Yaqdan (Sales)", en: [["yaqdan", "yaqdhan", "yaqthan", "yaqzan", "yakdan", "yaqadhan"]], ar: [["يقظان", "يقضان"]] },
  maather: { label_ar: "مآثر (المبيعات)", label: "Maather (Sales)", en: [["maather", "maaather", "maathir", "maathar", "mather", "maather"]], ar: [["ماثر"]] },
  nawras: { label_ar: "نورس (المبيعات)", label: "Nawras (Sales)", en: [["nawras", "nauras", "nowras"]], ar: [["نورس"]] },
  muhanad: { label_ar: "المهند (المبيعات)", label: "Al Muhanad (Sales)", en: [["muhanad", "muhannad", "mohanad", "mohannad"]], ar: [["مهند"]] },
  omar: { label_ar: "عمر (المبيعات)", label: "Omar (Sales)", en: [["omar", "omer", "umar"]], ar: [["عمر"]] },
  saidD: { label_ar: "سعيد د. (المبيعات)", label: "Said D (Sales)", en: [["said", "saeed", "saaid", "sayed", "saied"], ["d*"]], ar: [["سعيد"], ["د*"]] },
  nada: { label_ar: "ندى (المبيعات)", label: "Nada (Sales)", en: [["nada"]], ar: [["ندي"]] },
  razan: { label_ar: "رزان (المبيعات، متدربة)", label: "Razan (Sales, trainee)", en: [["razan"]], ar: [["رزان"]] },
  abdurrahman: { label_ar: "عبدالرحمن (الإيجار، رئيس القسم)", label: "Abdurrahman (Rental, head)", en: [["abdrahman", "abdrhman", "abdrrahman", "abdurrahman"]], ar: [["عبدرحمن"]] },
  iram: { label_ar: "إرم (الصيانة، رئيسة القسم)", label: "Iram (Maintenance, head)", en: [["iram", "eram", "irum"]], ar: [["ارم"]] },
  ahmed: { label_ar: "أحمد (العقود)", label: "Ahmed (Contracts)", en: [["ahmed", "ahmad"]], ar: [["احمد"]] },
  tamam: { label_ar: "تمام (العقود)", label: "Tamam (Contracts)", en: [["tamam", "tammam"]], ar: [["تمام"]] },
  fina: { label_ar: "فينا (الاستقبال)", label: "Fina (Reception)", en: [["fina", "feena", "fena"]], ar: [["فينا"]] },
  mohammed: { label_ar: "محمد (الحسابات)", label: "Mohammed (Accounts)", en: [["mohammed", "mohammad", "muhammad", "muhammed", "mohamed", "mohamad"]], ar: [["محمد"]] },
};
const DEPTS = [
  { key: "sales", en: "Sales", ar: "المبيعات", find: [/sales/i, /مبيعات/], under: "tawfiq", people: ["jaber", "amjad", "yaqdan", "maather", "nawras", "muhanad", "omar", "saidD", "nada", "razan"] },
  { key: "rental", en: "Rental", ar: "الإيجار", find: [/rent|leas/i, /ايجار|إيجار|تأجير|تاجير/], under: "tawfiq", head: "abdurrahman", people: ["abdurrahman"] },
  { key: "maint", en: "Maintenance", ar: "الصيانة", find: [/mainten/i, /صيانة/], under: "tawfiq", head: "iram", people: ["iram"] },
  { key: "contracts", en: "Contracts", ar: "العقود", find: [/contract/i, /عقود/], under: "tawfiq", people: ["ahmed", "tamam"] },
  { key: "reception", en: "Reception", ar: "الاستقبال", find: [/recep/i, /استقبال/], under: "tawfiq", people: ["fina"] },
  { key: "accounts", en: "Accounts", ar: "الحسابات", find: [/account|financ/i, /حسابات|مالية/], under: "radi", people: ["mohammed"] },
];
// the most specific names first, so "Ahmed" (Contracts) is looked for once "Ahmed Radi" is found
const ORDER = ["chairman", "ceo", "nibras", "tawfiq", "radi", "hassan", "abdurrahman", "iram", "tamam", "fina", "jaber", "amjad", "yaqdan", "maather", "nawras", "muhanad", "omar", "saidD", "nada", "razan", "ahmed", "mohammed"];

/** The one current profile matching a known person (e.g. "nibras", the HR Manager), or null when none or more than one. */
export function findPerson(db, key) {
  const hits = db.prepare(`SELECT id, name_ar, name_en FROM employees WHERE ${CURRENT}`).all()
    .filter((e) => matches(nameTokens(e.name_en), P[key].en) || matches(nameTokens(e.name_ar), P[key].ar));
  return hits.length === 1 ? hits[0].id : null;
}

/** Set up the starting layout once: match the names to the current profiles (never creating one), place everyone who
 * matched exactly one profile, and keep a list of the names not found (or found more than once) for HR. */
export function seedOrgChart(ctx, actor = null) {
  const { db } = ctx;
  const pool = db.prepare(`SELECT id, emp_no, name_ar, name_en FROM employees WHERE ${CURRENT}`).all()
    .map((e) => ({ ...e, en: nameTokens(e.name_en), ar: nameTokens(e.name_ar) }));
  const found = {}, missing = [], taken = new Set();
  const setOr = (k) => { const v = getSetting(db, k, null); return v && pool.some((e) => e.id === Number(v)) ? Number(v) : null; };
  const roleOf = (r) => { const u = db.prepare(`SELECT u.employee_id id FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.role=? AND u.active=1 AND e.${CURRENT}`).all(r); return u.length === 1 ? u[0].id : null; };
  for (const k of ORDER) {
    let id = k === "chairman" ? setOr("chairman_employee_id") || roleOf("chairman") : k === "ceo" ? setOr("managers_approver_employee_id") || roleOf("ceo") : null;
    if (!id) {
      const hits = pool.filter((e) => !taken.has(e.id) && (matches(e.en, P[k].en) || matches(e.ar, P[k].ar)));
      if (hits.length === 1) id = hits[0].id;
      else { missing.push({ key: k, name: P[k].label, name_ar: P[k].label_ar, reason: hits.length ? "more_than_one" : "not_found", count: hits.length }); continue; }
    }
    found[k] = id; taken.add(id);
  }
  const changes = [];
  tx(db, () => {
    const place = (k, sets) => {
      const id = found[k]; if (!id) return;
      const cur = db.prepare("SELECT department_id, manager_employee_id, chart_order FROM employees WHERE id=?").get(id);
      if (sets.manager_employee_id === id) delete sets.manager_employee_id;
      const cols = Object.keys(sets).filter((c) => sets[c] !== undefined && sets[c] !== cur[c]);
      if (!cols.length) return;
      db.prepare(`UPDATE employees SET ${cols.map((c) => `${c}=?`).join(",")},updated_at=? WHERE id=?`).run(...cols.map((c) => sets[c]), nowIso(), id);
      changes.push({ id, before: cur, after: Object.fromEntries(cols.map((c) => [c, sets[c]])) });
    };
    const top = [found.chairman, found.ceo].filter(Boolean);
    // between the Chairman and the CEO: Nibras (HR Manager) reports to both
    place("nibras", { manager_employee_id: found.ceo, chart_order: 1 });
    if (found.nibras && found.chairman && found.chairman !== found.ceo) setLinks(db, "e:" + found.nibras, [found.chairman], found.ceo);
    // the Strategic Consultant is not on the staff: an External / advisor entry, linked to both
    if (top.length && !db.prepare("SELECT 1 FROM org_externals WHERE lower(name_en) LIKE '%shiryani%' OR name_ar LIKE '%الشرياني%'").get()) {
      const r = db.prepare("INSERT INTO org_externals(name_ar,name_en,title_ar,title_en,chart_order,active,created_at,created_by) VALUES(?,?,?,?,?,1,?,?)")
        .run("إسحاق الشرياني", "Ishaq Al-Shiryani", "مستشار استراتيجي", "Strategic Consultant", 2, nowIso(), actor);
      setLinks(db, "x:" + r.lastInsertRowid, top);
    }
    ["tawfiq", "radi", "hassan"].forEach((k, i) => place(k, { manager_employee_id: found.ceo, chart_order: i + 1 }));
    DEPTS.forEach((D, di) => {
      const all = db.prepare("SELECT * FROM departments WHERE active=1 ORDER BY id").all();
      let d = all.find((x) => D.find[0].test(x.name_en || "") || D.find[1].test(nameTokens(x.name_ar).join(" ") + " " + (x.name_ar || "")));
      if (!d) {
        const r = db.prepare("INSERT INTO departments(name_ar,name_en,active) VALUES(?,?,1)").run(D.ar, D.en);
        d = db.prepare("SELECT * FROM departments WHERE id=?").get(r.lastInsertRowid);
        changes.push({ department: d.id, created: true, name: D.en });
      }
      const dv = { parent_employee_id: found[D.under] ?? d.parent_employee_id, head_employee_id: D.head ? found[D.head] ?? d.head_employee_id : d.head_employee_id, chart_order: di + 1 };
      db.prepare("UPDATE departments SET parent_employee_id=?, head_employee_id=?, chart_order=? WHERE id=?").run(dv.parent_employee_id, dv.head_employee_id, dv.chart_order, d.id);
      D.people.forEach((k, i) => {
        const mgr = D.head && k !== D.head ? found[D.head] || found[D.under] : found[D.under];
        place(k, { department_id: d.id, manager_employee_id: mgr, chart_order: i + 1 });
      });
    });
    const report = { at: nowIso(), matched: Object.keys(found).length, missing };
    setSetting(db, "org_seed_report", report);
    setSetting(db, "org_seed_done", true);
    audit(db, actor, "org.seed", "org_chart", null, null, { matched: Object.keys(found).length, missing: missing.map((m) => m.name), changes });
  });
  for (const c of changes) if (c.id && "manager_employee_id" in c.after) rerouteFor(ctx, c.id);
  return { matched: Object.keys(found).length, missing, found };
}
