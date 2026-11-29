/* The organization chart: drawn from the staff profiles (department, direct manager) — nothing is typed twice.
 * Who sees it: Admin, HR and management (CEO, Chairman, managers, anyone who approves a department or has direct
 * reports); every staff member too while Admin's switch "org_chart_staff" is on (view-only). Who changes it: Admin and HR.
 * A person's "reports to" is the profile's direct manager (the same field approvals use); shared roles may report to
 * more people (org_links, shown on the chart only). External / advisor entries have no staff profile. Every change is
 * in the activity log (who, when, old → new). On dev the starting layout is set up once (seedOrgChart). */
import { tx, getSetting, setSetting, nowIso } from "./db.mjs";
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
  const departments = db.prepare("SELECT id, name_ar, name_en, parent_employee_id, head_employee_id, chart_order FROM departments WHERE active=1 ORDER BY coalesce(chart_order, 9999), name_en, name_ar").all();
  const out = { people, externals, departments, canEdit: acc.edit, me: sess.employee ? sess.employee.id : null, generated_at: nowIso() };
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
  const e = db.prepare("SELECT department_id, manager_employee_id, chart_order, chart_hidden FROM employees WHERE id=?").get(id);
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

/** One person's place: department, direct manager (re-routes their waiting requests), extra "reports to", order, hidden. */
export function placePerson(ctx, sess, empId, body, action = "org.person") {
  const { db } = ctx, actor = sess.user.id;
  const cur = getEmployee(db, Number(empId));
  if (!cur || !["active", "on_leave"].includes(cur.status)) throw new HttpError(404, "not_found", "No such person");
  notSelf(sess, cur); // as on the profile: HR doesn't change their own place (Admin can)
  const before = placeOf(db, cur.id);
  const prof = {};
  for (const k of ["department_id", "manager_employee_id"]) if (k in body) prof[k] = body[k] === "" ? null : body[k];
  const values = Object.keys(prof).length ? cleanEmployee(db, prof, cur, { today: ctx.today() }) : {};
  const also = "also" in body ? checkPeople(db, body.also || [], "also").filter((m) => m !== cur.id) : null;
  if ("chart_hidden" in body && typeof body.chart_hidden !== "boolean") throw invalid("chart_hidden", "must be true or false");
  if ("chart_order" in body && body.chart_order !== null && !Number.isInteger(body.chart_order)) throw invalid("chart_order", "must be a whole number");
  const after = tx(db, () => {
    const sets = { ...values };
    if ("chart_hidden" in body) sets.chart_hidden = body.chart_hidden ? 1 : 0;
    if ("chart_order" in body) sets.chart_order = body.chart_order;
    const cols = Object.keys(sets);
    if (cols.length) db.prepare(`UPDATE employees SET ${cols.map((c) => `${c}=?`).join(",")},updated_at=? WHERE id=?`).run(...cols.map((c) => sets[c]), nowIso(), cur.id);
    const main = "manager_employee_id" in sets ? sets.manager_employee_id : cur.manager_employee_id;
    if (also) setLinks(db, "e:" + cur.id, also, main);
    else if (main) db.prepare("DELETE FROM org_links WHERE node=? AND manager_employee_id=?").run("e:" + cur.id, main); // never twice
    if ("before_id" in body) reorder(db, sets.department_id ?? cur.department_id, cur.id, body.before_id);
    const a = placeOf(db, cur.id);
    audit(db, actor, action, "employee", cur.id, before, a);
    return a;
  });
  if ("manager_employee_id" in values && values.manager_employee_id !== cur.manager_employee_id) rerouteFor(ctx, cur.id);
  return { before, after, employee: getEmployee(db, cur.id) };
}

/** Drop a person on a department (optionally before someone): the department and its manager — the head, or (for the
 * head) the manager the department sits under. */
export function movePerson(ctx, sess, { employee_id, department_id, before_id = null }) {
  const { db } = ctx;
  const d = db.prepare("SELECT * FROM departments WHERE id=? AND active=1").get(Number(department_id));
  if (!d) throw invalid("department_id", "unknown department");
  const id = Number(employee_id);
  const mgr = d.head_employee_id && d.head_employee_id !== id ? d.head_employee_id : d.parent_employee_id && d.parent_employee_id !== id ? d.parent_employee_id : undefined;
  const body = { department_id: d.id, before_id };
  if (mgr !== undefined) body.manager_employee_id = mgr;
  return placePerson(ctx, sess, id, body, "org.move");
}

function cleanDept(db, b, cur = null) {
  const v = {};
  for (const k of ["name_ar", "name_en"]) if (k in b) { v[k] = String(b[k] ?? "").trim(); if (v[k].length > 80) throw invalid(k, "too long"); }
  if (!cur && !v.name_ar && !v.name_en) throw invalid("name_en", "A name is required");
  if (cur && "name_ar" in v && "name_en" in v && !v.name_ar && !v.name_en) throw invalid("name_en", "A name is required");
  if (!cur && !v.name_ar) v.name_ar = v.name_en; // the list needs an Arabic name; HR can write it later
  for (const k of ["parent_employee_id", "head_employee_id"]) if (k in b) {
    v[k] = b[k] === null || b[k] === "" ? null : Number(b[k]);
    if (v[k] !== null && !currentEmp(db, v[k])) throw invalid(k, "unknown person");
  }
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

export function registerOrgChart(api, ctx) {
  const { db } = ctx;
  const viewer = (req) => { if (!orgAccess(db, req.sess).view) throw forbidden(); };
  const editor = (req) => { if (!orgAccess(db, req.sess).edit) throw forbidden(); };

  api.get("/api/org-chart", (req, res) => { viewer(req); send(req, res, 200, chartData(db, req.sess)); });

  api.post("/api/org-chart/move", async (req, res) => {
    editor(req);
    const r = movePerson(ctx, req.sess, await readJson(req));
    send(req, res, 200, r);
  });
  api.put("/api/org-chart/person/:id", async (req, res) => {
    editor(req);
    const b = await readJson(req), body = {};
    for (const k of ["department_id", "manager_employee_id", "also", "chart_hidden", "chart_order", "before_id"]) if (k in b) body[k] = b[k];
    send(req, res, 200, placePerson(ctx, req.sess, req.params.id, body));
  });

  api.post("/api/org-chart/departments", async (req, res) => {
    editor(req);
    const v = cleanDept(db, await readJson(req));
    const d = tx(db, () => {
      const cols = Object.keys(v);
      const r = db.prepare(`INSERT INTO departments(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`).run(...cols.map((c) => v[c]));
      const row = db.prepare("SELECT * FROM departments WHERE id=?").get(r.lastInsertRowid);
      audit(db, req.sess.user.id, "org.department.create", "department", row.id, null, row);
      return row;
    });
    send(req, res, 201, { department: d });
  });
  api.put("/api/org-chart/departments/:id", async (req, res) => {
    editor(req);
    const cur = db.prepare("SELECT * FROM departments WHERE id=?").get(Number(req.params.id));
    if (!cur) throw new HttpError(404, "not_found", "No such department");
    const v = cleanDept(db, await readJson(req), cur);
    const d = tx(db, () => {
      const cols = Object.keys(v);
      if (cols.length) db.prepare(`UPDATE departments SET ${cols.map((c) => `${c}=?`).join(",")} WHERE id=?`).run(...cols.map((c) => v[c]), cur.id);
      const row = db.prepare("SELECT * FROM departments WHERE id=?").get(cur.id);
      audit(db, req.sess.user.id, "org.department.update", "department", cur.id, cur, row);
      return row;
    });
    send(req, res, 200, { department: d });
  });
  api.delete("/api/org-chart/departments/:id", (req, res) => {
    editor(req);
    const cur = db.prepare("SELECT * FROM departments WHERE id=? AND active=1").get(Number(req.params.id));
    if (!cur) throw new HttpError(404, "not_found", "No such department");
    const n = membersOf(db, cur.id).length + db.prepare("SELECT count(*) n FROM org_externals WHERE department_id=? AND active=1").get(cur.id).n;
    if (n) throw Object.assign(new HttpError(400, "dept_not_empty", `${n} people are still in this department — move them first`), { field: "department", count: n });
    tx(db, () => {
      db.prepare("UPDATE departments SET active=0 WHERE id=?").run(cur.id);
      audit(db, req.sess.user.id, "org.department.remove", "department", cur.id, cur, { ...cur, active: 0 });
    });
    send(req, res, 200, { ok: true });
  });

  api.post("/api/org-chart/externals", async (req, res) => {
    editor(req);
    const b = await readJson(req), v = cleanExternal(db, b);
    const to = checkPeople(db, b.reports_to || [], "reports_to");
    const x = tx(db, () => {
      const cols = [...Object.keys(v), "created_at", "created_by"], vals = [...Object.values(v), nowIso(), req.sess.user.id];
      const r = db.prepare(`INSERT INTO org_externals(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`).run(...vals);
      setLinks(db, "x:" + r.lastInsertRowid, to);
      const row = extRow(db, r.lastInsertRowid);
      audit(db, req.sess.user.id, "org.external.create", "org_external", row.id, null, row);
      return row;
    });
    send(req, res, 201, { external: x });
  });
  api.put("/api/org-chart/externals/:id", async (req, res) => {
    editor(req);
    const cur = extRow(db, Number(req.params.id));
    if (!cur) throw new HttpError(404, "not_found", "No such entry");
    const b = await readJson(req), v = cleanExternal(db, b, cur);
    const to = "reports_to" in b ? checkPeople(db, b.reports_to || [], "reports_to") : null;
    const x = tx(db, () => {
      const cols = Object.keys(v);
      if (cols.length) db.prepare(`UPDATE org_externals SET ${cols.map((c) => `${c}=?`).join(",")} WHERE id=?`).run(...cols.map((c) => v[c]), cur.id);
      if (to) setLinks(db, "x:" + cur.id, to);
      const row = extRow(db, cur.id);
      audit(db, req.sess.user.id, "org.external.update", "org_external", cur.id, cur, row);
      return row;
    });
    send(req, res, 200, { external: x });
  });
  api.delete("/api/org-chart/externals/:id", (req, res) => {
    editor(req);
    const cur = extRow(db, Number(req.params.id));
    if (!cur || !cur.active) throw new HttpError(404, "not_found", "No such entry");
    tx(db, () => {
      db.prepare("UPDATE org_externals SET active=0 WHERE id=?").run(cur.id);
      audit(db, req.sess.user.id, "org.external.remove", "org_external", cur.id, cur, { ...cur, active: 0 });
    });
    send(req, res, 200, { ok: true });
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
