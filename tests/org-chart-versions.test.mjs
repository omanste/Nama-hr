// Organization chart versions and hand positions: applying a draft keeps the live chart before it as a version (name,
// date, who applied it, the draft's name, the positions too); the Versions list; a version is viewed and compared with
// the live chart without changing anything; Admin restores one (the live chart is saved as a version first, waiting
// requests follow the restored managers). Hand positions are stored relative to the box above; one that overlaps goes
// back to its automatic place (fix endpoint). Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";

let t, admin, hr, ceo, chair, boss, other, a, sales;
const emp = (id) => t.db.prepare("SELECT * FROM employees WHERE id=?").get(id);
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-01" });
  admin = await adminClient(t.base);
  const mk = (no, en, ar, role, extra = {}) => makePerson(t.base, admin, { emp_no: no, name_en: en, name_ar: ar, join_date: "2020-01-01", opening_days: 20, ...extra }, role);
  chair = await mk("NAMA-971", "Chair Person", "رئيس المجلس", "chairman");
  ceo = await mk("NAMA-972", "Chief Exec", "الرئيس التنفيذي", "ceo");
  await admin.put("/api/settings", { managers_approver_employee_id: ceo.emp.id, chairman_employee_id: chair.emp.id });
  sales = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  hr = await mk("NAMA-973", "Hr Lead", "موارد", "hr", { manager_employee_id: ceo.emp.id });
  boss = await mk("NAMA-974", "Old Boss", "المدير القديم", "manager", { manager_employee_id: ceo.emp.id });
  other = await mk("NAMA-975", "New Boss", "المدير الجديد", "manager", { manager_employee_id: ceo.emp.id });
  a = await mk("NAMA-976", "Staff A", "موظف أ", "staff", { department_id: sales.id, manager_employee_id: boss.emp.id });
});
after(async () => { await t.close(); });

test("hand positions: relative to the box above (or the older offset); only real boxes; HR can't place on the live chart", async () => {
  const key = "e" + a.emp.id;
  assert.equal((await admin.post("/api/org-chart/save", { ops: [{ op: "pos", key, at: { p: "e" + boss.emp.id, x: 260, y: 140 } }] })).status, 200);
  assert.deepEqual((await admin.get("/api/org-chart")).data.layout[key], { p: "e" + boss.emp.id, x: 260, y: 140 });
  assert.equal((await admin.post("/api/org-chart/save", { ops: [{ op: "pos", key, at: { p: "bad", x: 1, y: 1 } }] })).status, 400);
  assert.equal((await admin.post("/api/org-chart/save", { ops: [{ op: "pos", key, at: { p: null, x: 1e6, y: 1 } }] })).status, 400, "out of range");
  assert.equal((await hr.c.post("/api/org-chart/save", { ops: [{ op: "pos", key, at: null }] })).status, 403);
});

test("an overlapping box goes back to its automatic place; an older offset is rewritten relative to the box above", async () => {
  assert.equal((await admin.post("/api/org-chart/save", { ops: [{ op: "pos", key: "e" + a.emp.id, at: { p: "e" + boss.emp.id, x: 0, y: 0 } }, { op: "pos", key: "e" + other.emp.id, dx: 40, dy: 20 }] })).status, 200);
  assert.deepEqual((await admin.get("/api/org-chart")).data.layout["e" + other.emp.id], [40, 20], "the older form");
  assert.equal((await a.c.post("/api/org-chart/layout/fix", { drop: ["e" + a.emp.id] })).status, 403, "staff can't");
  const r = await hr.c.post("/api/org-chart/layout/fix", { drop: ["e" + a.emp.id], convert: { ["e" + other.emp.id]: { p: "e" + ceo.emp.id, x: 300, y: 160 }, ["e" + boss.emp.id]: { p: null, x: 5, y: 5 } } });
  assert.equal(r.status, 200);
  assert.equal(r.data.layout["e" + a.emp.id], undefined, "back to its automatic place");
  assert.deepEqual(r.data.layout["e" + other.emp.id], { p: "e" + ceo.emp.id, x: 300, y: 160 }, "the older offset in the new form");
  assert.equal(r.data.layout["e" + boss.emp.id], undefined, "only an older offset can be rewritten, nothing new placed");
  const log = (await admin.get("/api/org-chart/log")).data.items[0];
  assert.equal(log.changes[0].type, "layout"); assert.equal(log.changes[0].overlap, true); assert.equal(log.changes[0].who.en, "Staff A");
});

let v1;
test("applying a draft saves the live chart (with its positions) as a version; the list, the view and the compare", async () => {
  const d = (await hr.c.post("/api/org-chart/drafts", { name: "Move A" })).data.draft;
  await hr.c.put(`/api/org-chart/drafts/${d.id}`, { ops: [{ op: "person", id: a.emp.id, body: { manager_employee_id: other.emp.id } }], version: d.version });
  assert.equal((await hr.c.post(`/api/org-chart/drafts/${d.id}/apply`, {})).status, 403, "HR saves drafts; Admin applies (by default)");
  const req = await a.c.post("/api/requests", { type: "annual", start: "2026-12-21", end: "2026-12-21" });
  assert.equal(req.data.request.approver_user_id, boss.user.id);
  const ap = await admin.post(`/api/org-chart/drafts/${d.id}/apply`, {});
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  assert.equal(emp(a.emp.id).manager_employee_id, other.emp.id);
  const list = (await hr.c.get("/api/org-chart/versions")).data.items;
  assert.equal(list.length, 1); v1 = list[0];
  assert.equal(v1.reason, "apply"); assert.equal(v1.draft_name, "Move A"); assert.equal(v1.username, "admin"); assert.ok(v1.at);
  assert.equal((await boss.c.get("/api/org-chart/versions")).status, 403, "managers only view the live chart");
  // view: the chart as it was, the live one untouched; the compare names what differs
  const v = (await ceo.c.get(`/api/org-chart/versions/${v1.id}`)).data;
  assert.equal(v.people.find((p) => p.id === a.emp.id).manager_employee_id, boss.emp.id, "as it was");
  assert.ok(v.layout["e" + other.emp.id], "the positions are part of the version");
  assert.equal(emp(a.emp.id).manager_employee_id, other.emp.id, "viewing changes nothing");
  const c = v.compare.find((x) => x.type === "person" && x.who.en === "Staff A");
  assert.deepEqual([c.before.manager.en, c.after.manager.en], ["Old Boss", "New Boss"], "version → live");
});

test("restore: Admin only; the live chart is saved as a version first; requests follow; the restore is logged", async () => {
  assert.equal((await hr.c.post(`/api/org-chart/versions/${v1.id}/restore`, {})).status, 403);
  assert.equal((await ceo.c.post(`/api/org-chart/versions/${v1.id}/restore`, {})).status, 403);
  // a department added since (empty) closes; a hand position comes back with the version
  const mk = (await admin.post("/api/org-chart/save", { ops: [{ op: "dept_create", tmp: "n1", body: { name_en: "Later Dept", parent_employee_id: ceo.emp.id } }] })).data;
  const later = mk.departments.find((x) => x.name_en === "Later Dept");
  const r = await admin.post(`/api/org-chart/versions/${v1.id}/restore`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.ok(r.data.restored >= 2);
  assert.equal(emp(a.emp.id).manager_employee_id, boss.emp.id, "the manager as in the version");
  assert.equal(t.db.prepare("SELECT active FROM departments WHERE id=?").get(later.id).active, 0, "added since and empty: closed");
  const w = t.db.prepare("SELECT approver_user_id FROM leave_requests WHERE employee_id=? AND status='pending'").get(a.emp.id);
  assert.equal(w.approver_user_id, boss.user.id, "the waiting request follows the restored manager");
  const vs = (await admin.get("/api/org-chart/versions")).data.items;
  assert.equal(vs.length, 2); assert.equal(vs[0].reason, "restore"); assert.equal(vs[0].restored_from, v1.id);
  assert.equal(JSON.parse(t.db.prepare("SELECT snapshot FROM org_versions WHERE id=?").get(vs[0].id).snapshot).people.find((p) => p.id === a.emp.id).manager_employee_id, other.emp.id, "nothing lost: the chart before the restore is a version");
  const log = (await admin.get("/api/org-chart/log")).data.items[0];
  assert.equal(log.changes[0].type, "restore"); assert.equal(log.changes[0].version, v1.id);
  assert.ok(t.db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND body_en LIKE '%restored the version%'").get(hr.user.id), "the others are told");
});
