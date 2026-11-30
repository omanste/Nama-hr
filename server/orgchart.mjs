/* The organization chart: drawn from the staff profiles (department, direct manager) — nothing is typed twice.
 * Who sees it: Admin, HR and management (CEO, Chairman, managers, anyone who approves a department or has direct
 * reports); every staff member too while Admin's switch "org_chart_staff" is on (view-only). Who changes it: Admin and HR.
 * A person's "reports to" is the profile's direct manager (the same field approvals use); shared roles may report to
 * more people (org_links, shown on the chart only). External / advisor entries have no staff profile. Every change is
 * in the activity log (who, when, old → new). On dev the starting layout is set up once (seedOrgChart). */
import { tx, txDry, getSetting, setSetting, nowIso } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { canViewEmployee } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { cleanEmployee, getEmployee, notSelf } from "./employees.mjs";
import { rerouteFor } from "./requests.mjs";
import { envName } from "./updates.mjs";

const CURRENT = "status IN ('active','on_leave')";
const MGMT_ROLES = ["admin", "hr", "ceo", "chairman", "manager"];
const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
const invalid = (field, message) => Object.assign(new HttpError(400, "invalid", message), { field });

/** { view, edit } for this login. */
export function orgAccess(db, sess) {
  if (!sess) return { view: false, edit: false };
  const role = sess.user.role, edit = ["hr", "admin"].includes(role);
  const own = sess.employee && sess.employee.id;
  const mgmt = MGMT_ROLES.includes(role) || !!sess.isApprover
    || (!!own && !!db.prepare(`SELECT 1 FROM employees WHERE manager_employee_id=? AND ${CURRENT}`).get(own));
  const staff = !!own && getSetting(db, "org_chart_staff", false) === true;
  return { view: edit || mgmt || staff, edit };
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
  const people = db.prepare(`SELECT id, emp_no, name_ar, name_en, job_title, photo_file_id, department_id, manager_employee_id, chart_order
      FROM employees WHERE ${CURRENT} AND chart_hidden=0 ORDER BY emp_no`).all()
    .map((e) => {
      const open = canViewEmployee(db, sess, e);
      return { ...e, photo_file_id: open ? e.photo_file_id : null, open, also: links["e:" + e.id] || [], top: top.has(e.id), role: roles.get(e.id) || null };
    });
  const externals = db.prepare("SELECT id, name_ar, name_en, title_ar, title_en, department_id, chart_order FROM org_externals WHERE active=1 ORDER BY id").all()
    .map((x) => ({ ...x, reports_to: links["x:" + x.id] || [] }));
  const departments = db.prepare("SELECT id, name_ar, name_en, parent_employee_id, head_employee_id, approver_employee_id, head_team, chart_order FROM departments WHERE active=1 ORDER BY coalesce(chart_order, 9999), name_en, name_ar").all();
  const out = { people, externals, departments, layout: getSetting(db, "org_layout", {}) || {}, canEdit: acc.edit, me: sess.employee ? sess.employee.id : null, generated_at: nowIso() };
  if (acc.edit) {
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
  const e = db.prepare("SELECT name_ar, name_en, job_title, department_id, manager_employee_id, chart_order, chart_hidden FROM employees WHERE id=?").get(id);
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
  for (const k of ["department_id", "manager_employee_id"]) if (k in body) prof[k] = body[k] === "" ? null : body[k];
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

/** Where a box (and everything under it) was placed by hand on the drawing: an offset from its place in the tree, kept
 * in the settings. Who reports to whom doesn't change. */
function opPos(db, actor, { key, dx = null, dy = null }) {
  if (typeof key !== "string" || !/^[exd]\d+$/.test(key)) throw invalid("key", "unknown box");
  const ok = (v) => v === null || (Number.isFinite(v) && Math.abs(v) <= 20000);
  if (!ok(dx) || !ok(dy)) throw invalid("dx", "out of range");
  const all = { ...(getSetting(db, "org_layout", {}) || {}) }, before = all[key] || null;
  if (dx === null && dy === null) delete all[key]; else all[key] = [Math.round(dx || 0), Math.round(dy || 0)];
  setSetting(db, "org_layout", all);
  audit(db, actor, "org.layout", "org_chart", key, before, all[key] || null);
  return { before, after: all[key] || null };
}

export const OPS = ["move", "person", "pos", "dept_create", "dept_update", "dept_remove", "ext_create", "ext_update", "ext_remove"];
/** Apply a list of chart changes (the page's unsaved draft), in order. New departments and entries carry a key ("n1")
 * that later changes use for them. Returns the changes for the log (one per person / department / entry, first
 * before → last after, unchanged ones left out), the people whose requests re-route, and the new keys' ids. */
export function applyOps(ctx, sess, ops) {
  const { db } = ctx, actor = sess.user.id, N = names(db);
  if (!Array.isArray(ops) || !ops.length || ops.length > 300) throw invalid("ops", "Nothing to save");
  const tmp = new Map(), reroute = new Set(), log = new Map();
  const ref = (x) => (typeof x === "string" && /^n\d+$/.test(x) ? (tmp.has(x) ? tmp.get(x) : (() => { throw invalid("ops", "unknown new item"); })()) : x === null || x === "" || x === undefined ? x : Number(x));
  const note = (key, type, before, after, extra = {}) => { const cur = log.get(key); log.set(key, { type, ...extra, ...(cur ? { before: cur.before } : { before }), after }); };
  ops.forEach((o, i) => {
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
  });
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
    editor(req);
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
    editor(req);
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

/** The Information Technology department (once): created if missing, with Hassan Al Riyami as its Manager (when exactly one
 * profile matches) and on the organization chart under him; no Department head; no one is moved into it. */
export function seedItDept(ctx) {
  const { db } = ctx;
  const hassan = findPerson(db, "hassan");
  let d = db.prepare("SELECT * FROM departments WHERE lower(name_en) IN ('information technology','it') OR name_ar='تقنية المعلومات'").get();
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
