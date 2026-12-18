// Departments: deleting (System Admin only — refused while in use, archived when used before, deleted when never used)
// and the page's one «Save changes» (every new, changed and deleted department in one request: all or nothing, each
// row's problem returned with it). Made-up people and departments.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { setSetting } from "../server/db.mjs";

let t, admin, hr, staff, boss;
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-12" });
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-701", name_ar: "موارد", name_en: "Hr Person", join_date: "2020-01-01" }, "hr");
  staff = await makePerson(t.base, admin, { emp_no: "NAMA-702", name_ar: "موظف", join_date: "2020-01-01" }, "staff");
  boss = await makePerson(t.base, admin, { emp_no: "NAMA-703", name_ar: "رئيس", name_en: "Boss Person", join_date: "2020-01-01" }, "manager");
});
after(async () => { await t.close(); });

const mkDept = async (name_ar, extra = {}) => {
  const r = await admin.post("/api/departments", { name_ar, name_en: `${name_ar} EN`, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.department;
};
const listed = async (id) => (await admin.get("/api/departments")).data.items.some((d) => d.id === id);
const row = (id) => t.db.prepare("SELECT * FROM departments WHERE id=?").get(id);
const auditOf = (action, id) => t.db.prepare("SELECT * FROM audit_log WHERE action=? AND entity='department' AND entity_id=?").all(action, String(id));

test("delete: the System Admin only — HR and staff get 403 (single and in a batch)", async () => {
  const d = await mkDept("قسم للحذف ١");
  assert.equal((await hr.c.get(`/api/departments/${d.id}/delete-check`)).status, 403);
  assert.equal((await hr.c.del(`/api/departments/${d.id}`)).status, 403);
  assert.equal((await staff.c.del(`/api/departments/${d.id}`)).status, 403);
  assert.equal((await hr.c.post("/api/departments/batch", { delete: [d.id] })).status, 403);
  // HR still adds and edits (in a batch too)
  assert.equal((await hr.c.post("/api/departments/batch", { update: [{ id: d.id, name_en: "Renamed by HR" }] })).status, 200);
  assert.equal(row(d.id).name_en, "Renamed by HR");
  assert.ok(row(d.id), "nothing deleted");
});

test("never used: the row is deleted, and the log says so", async () => {
  const d = await mkDept("قسم لم يُستخدم");
  const c = (await admin.get(`/api/departments/${d.id}/delete-check`)).data;
  assert.equal(c.action, "delete"); assert.deepEqual(c.reasons, []);
  const r = await admin.del(`/api/departments/${d.id}`);
  assert.equal(r.status, 200); assert.equal(r.data.action, "delete");
  assert.equal(row(d.id), undefined);
  const a = auditOf("department.delete", d.id);
  assert.equal(a.length, 1); assert.match(a[0].before, /قسم لم يُستخدم/);
});

test("refused while in use: current staff (how many), an org-chart position, the head / Manager, the CEO Office setting", async () => {
  const d = await mkDept("قسم مشغول", { head_employee_id: boss.emp.id, approver_employee_id: boss.emp.id });
  for (const n of ["NAMA-711", "NAMA-712"]) await makePerson(t.base, admin, { emp_no: n, name_ar: "عضو", join_date: "2020-01-01", department_id: d.id });
  await makePerson(t.base, admin, { emp_no: "NAMA-713", name_ar: "في إجازة", join_date: "2020-01-01", department_id: d.id, status: "on_leave" });
  t.db.prepare("INSERT INTO org_externals(name_ar,name_en,title_ar,title_en,department_id,active,created_at) VALUES('مستشار','Advisor','مستشار قانوني','Legal advisor',?,1,?)").run(d.id, "2026-12-01T00:00:00Z");
  setSetting(t.db, "ceo_office_dept_id", d.id);
  const c = (await admin.get(`/api/departments/${d.id}/delete-check`)).data;
  assert.equal(c.action, "refuse");
  const by = Object.fromEntries(c.reasons.map((x) => [x.reason, x]));
  assert.equal(by.staff.n, 3, "active and on leave");
  assert.equal(by.position.n, 1); assert.equal(by.position.names[0].en, "Legal advisor");
  assert.equal(by.head.name.en, "Boss Person"); assert.equal(by.manager.name.emp_no, "NAMA-703");
  assert.ok(by.ceo_office);
  const r = await admin.del(`/api/departments/${d.id}`);
  assert.equal(r.status, 409); assert.equal(r.data.error, "dept_in_use"); assert.equal(r.data.reasons.length, 5);
  assert.ok(row(d.id) && !row(d.id).archived_at, "nothing changed");
  setSetting(t.db, "ceo_office_dept_id", null);
});

test("used before but empty now: archived — hidden from lists and pickers, the name kept in old records", async () => {
  const d = await mkDept("قسم قديم");
  const p = await makePerson(t.base, admin, { emp_no: "NAMA-721", name_ar: "موظف سابق", join_date: "2020-01-01", department_id: d.id });
  assert.equal((await admin.put(`/api/employees/${p.emp.id}`, { status: "resigned", last_working_day: "2026-11-30" })).status, 200);
  const c = (await admin.get(`/api/departments/${d.id}/delete-check`)).data;
  assert.equal(c.action, "archive"); assert.equal(c.used.past_staff, 1);
  assert.equal((await admin.del(`/api/departments/${d.id}`)).data.action, "archive");
  assert.ok(row(d.id).archived_at); assert.equal(row(d.id).active, 0);
  assert.equal(await listed(d.id), false, "not in the list or the pickers");
  assert.equal(auditOf("department.archive", d.id).length, 1);
  // the old record still shows the department's name
  const prof = (await admin.get(`/api/employees/${p.emp.id}`)).data;
  assert.equal(JSON.stringify(prof).includes("قسم قديم"), true);
  // it can't be chosen again, but a record already in it can still be saved
  const n = (await admin.post("/api/employees", { emp_no: "NAMA-722", name_ar: "جديد", department_id: d.id })).status;
  assert.equal(n, 400);
  assert.equal((await admin.put(`/api/employees/${p.emp.id}`, { department_id: d.id, mobile: "+96899112233" })).status, 200);
  // already archived: nothing more to delete; edits refused
  assert.equal((await admin.del(`/api/departments/${d.id}`)).status, 404);
  assert.equal((await admin.put(`/api/departments/${d.id}`, { name_en: "x" })).status, 404);
});

test("used before through history only: someone moved out of it → archived", async () => {
  const d = await mkDept("قسم مرّ به موظف"), other = await mkDept("قسم آخر");
  const p = await makePerson(t.base, admin, { emp_no: "NAMA-731", name_ar: "متنقل", join_date: "2020-01-01", department_id: d.id });
  assert.equal((await admin.put(`/api/employees/${p.emp.id}`, { department_id: other.id })).status, 200);
  const c = (await admin.get(`/api/departments/${d.id}/delete-check`)).data;
  assert.equal(c.action, "archive"); assert.equal(c.used.past_staff, 0); assert.ok(c.used.history >= 1);
});

test("batch: new, changed and deleted together in one transaction", async () => {
  const keep = await mkDept("قسم يبقى", { head_employee_id: boss.emp.id });
  const gone = await mkDept("قسم يذهب", { approver_employee_id: boss.emp.id });
  const r = await admin.post("/api/departments/batch", {
    create: [{ key: "n1", name_ar: "قسم جديد ١", name_en: "New One" }, { key: "n2", name_ar: "قسم جديد ٢" }],
    // the Manager cleared in the same save as the delete: allowed
    update: [{ id: keep.id, name_en: "Kept and renamed", head_employee_id: null }, { id: gone.id, approver_employee_id: null }],
    delete: [gone.id] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.created.map((x) => x.key), ["n1", "n2"]);
  assert.deepEqual(r.data.deleted, [{ id: gone.id, action: "delete" }]);
  assert.equal(row(keep.id).name_en, "Kept and renamed"); assert.equal(row(keep.id).head_employee_id, null);
  assert.equal(row(gone.id), undefined);
  assert.ok(t.db.prepare("SELECT 1 FROM departments WHERE name_ar='قسم جديد ٢'").get());
});

test("batch: all or nothing — one bad row (or a refused delete) and nothing is saved; each error with its row", async () => {
  const a = await mkDept("قسم أ"), b = await mkDept("قسم ب");
  const busy = await mkDept("قسم فيه موظف");
  await makePerson(t.base, admin, { emp_no: "NAMA-741", name_ar: "عضو", join_date: "2020-01-01", department_id: busy.id });
  const count = () => t.db.prepare("SELECT count(*) n FROM departments").get().n, before = count();
  const r = await admin.post("/api/departments/batch", {
    create: [{ key: "ok", name_ar: "قسم صالح" }, { key: "bad", name_ar: "" }, { key: "dup", name_ar: "قسم ب" }],
    update: [{ id: a.id, name_en: "Changed A" }, { id: b.id, approver_employee_id: 999999 }, { id: 424242, name_en: "?" }],
    delete: [busy.id] });
  assert.equal(r.status, 400); assert.equal(r.data.error, "invalid_rows");
  const errs = r.data.errors;
  assert.deepEqual(errs.filter((e) => e.key).map((e) => [e.key, e.field, e.error]).sort(), [["bad", "name_ar", "invalid"], ["dup", "name_ar", "duplicate"]]);
  assert.ok(errs.some((e) => e.id === b.id && e.field === "approver_employee_id"));
  assert.ok(errs.some((e) => e.id === 424242 && e.error === "not_found"));
  assert.equal(count(), before, "nothing added");
  assert.notEqual(row(a.id).name_en, "Changed A", "the good edit was not saved either");
  // only the refused delete left: still nothing saved, its reasons returned
  const r2 = await admin.post("/api/departments/batch", { create: [{ key: "ok", name_ar: "قسم صالح" }], update: [{ id: a.id, name_en: "Changed A" }], delete: [busy.id] });
  assert.equal(r2.status, 400);
  assert.deepEqual(r2.data.errors.map((e) => [e.id, e.delete, e.error, e.reasons[0].reason]), [[busy.id, true, "dept_in_use", "staff"]]);
  assert.equal(count(), before); assert.notEqual(row(a.id).name_en, "Changed A");
  assert.equal(t.db.prepare("SELECT count(*) n FROM audit_log WHERE action LIKE 'department.%' AND after LIKE '%قسم صالح%'").get().n, 0, "nothing logged");
});

test("batch: a new Department head re-routes the team's waiting requests, as before", async () => {
  const d = await mkDept("قسم الفريق", { approver_employee_id: boss.emp.id });
  const head = await makePerson(t.base, admin, { emp_no: "NAMA-751", name_ar: "رئيس الفريق", join_date: "2020-01-01" }, "staff");
  const m = await makePerson(t.base, admin, { emp_no: "NAMA-752", name_ar: "عضو الفريق", join_date: "2020-01-01", department_id: d.id, opening_days: 20 }, "staff");
  const req = (await m.c.post("/api/requests", { type: "annual", start: "2027-01-10", end: "2027-01-10" })).data.request;
  assert.ok(req, "request made");
  const approverOf = () => t.db.prepare("SELECT approver_user_id a FROM leave_requests WHERE id=?").get(req.id).a;
  assert.equal(approverOf(), boss.user.id);
  assert.equal((await hr.c.post("/api/departments/batch", { update: [{ id: d.id, head_employee_id: head.emp.id, head_team: true }] })).status, 200);
  assert.equal(approverOf(), head.user.id, "the head decides first now");
});

test("one department for its edit page, waiting requests refuse a delete, and moving its staff (audited, re-routed)", async () => {
  const from = await mkDept("قسم للنقل", { approver_employee_id: boss.emp.id });
  const to = await mkDept("قسم الوجهة");
  const off = await mkDept("قسم موقوف", { active: false });
  const m = await makePerson(t.base, admin, { emp_no: "NAMA-761", name_ar: "منقول", name_en: "Moved Person", join_date: "2020-01-01", department_id: from.id, opening_days: 20 }, "staff");
  const req = (await m.c.post("/api/requests", { type: "annual", start: "2027-01-12", end: "2027-01-12" })).data.request;
  assert.ok(req, "request made");
  // the edit page: its staff and how many requests wait (HR and Admin; staff 403)
  assert.equal((await staff.c.get(`/api/departments/${from.id}`)).status, 403);
  const one = await hr.c.get(`/api/departments/${from.id}`);
  assert.equal(one.status, 200);
  assert.deepEqual(one.data.staff.map((e) => e.emp_no), ["NAMA-761"]);
  assert.equal(one.data.open_requests, 1);
  // delete refused: staff and a waiting request
  const reasons = (await admin.get(`/api/departments/${from.id}/delete-check`)).data.reasons.map((x) => x.reason);
  assert.ok(reasons.includes("staff") && reasons.includes("requests"), JSON.stringify(reasons));
  // move: only to another active department
  assert.equal((await hr.c.post(`/api/departments/${from.id}/move`, { to: off.id })).status, 400);
  assert.equal((await hr.c.post(`/api/departments/${from.id}/move`, { to: from.id })).status, 400);
  assert.equal((await staff.c.post(`/api/departments/${from.id}/move`, { to: to.id })).status, 403);
  const r = await hr.c.post(`/api/departments/${from.id}/move`, { to: to.id });
  assert.equal(r.status, 200); assert.equal(r.data.moved, 1);
  assert.equal(t.db.prepare("SELECT department_id d FROM employees WHERE id=?").get(m.emp.id).d, to.id);
  const a = t.db.prepare("SELECT * FROM audit_log WHERE action='employee.update' AND entity_id=? ORDER BY id DESC").get(String(m.emp.id));
  assert.equal(JSON.parse(a.after).department_id, to.id);
  // the waiting request now goes to whoever decides for the new department (nobody set there: the fallback)
  assert.notEqual(t.db.prepare("SELECT approver_user_id a FROM leave_requests WHERE id=?").get(req.id).a, boss.user.id);
  assert.equal((await hr.c.get(`/api/departments/${from.id}`)).data.staff.length, 0);
});
