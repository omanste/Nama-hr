// The flexible organization chart: Chairman → CEO → departments; anyone can report straight to the Chairman; a second
// manager is a dotted line only (approvals follow the main manager); any box moves (staff, managers, the CEO, an advisor,
// a department with its people), loops are refused; rename / add a department and edit a person's name and job title on
// the chart; each change is saved at once and can be undone (the opposite change, also logged); Ishaq Al-Shiryani is an
// advisor box under the Chairman and the CEO only. Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { fixAdvisor } from "../server/orgchart.mjs";

let t, admin, hr, ceo, chair, tawfiq, jaber, amjad, nada, sales, rental;
const save = (c, ops) => c.post("/api/org-chart/save", { ops });
const chart = async () => (await admin.get("/api/org-chart")).data;
const emp = (id) => t.db.prepare("SELECT * FROM employees WHERE id=?").get(id);

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-30" });
  admin = await adminClient(t.base);
  const mk = (no, en, ar, role, extra = {}) => makePerson(t.base, admin, { emp_no: no, name_en: en, name_ar: ar, join_date: "2020-01-01", opening_days: 20, ...extra }, role);
  chair = await mk("NAMA-901", "Chair Person", "رئيس المجلس", "chairman");
  ceo = await mk("NAMA-902", "Chief Exec", "الرئيس التنفيذي", "ceo");
  await admin.put("/api/settings", { managers_approver_employee_id: ceo.emp.id, chairman_employee_id: chair.emp.id });
  sales = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  rental = (await admin.post("/api/departments", { name_ar: "الإيجار", name_en: "Rental" })).data.department;
  hr = await mk("NAMA-903", "Hr Lead", "موارد", "hr", { manager_employee_id: ceo.emp.id });
  tawfiq = await mk("NAMA-904", "Sales Boss", "مدير المبيعات", "manager", { department_id: sales.id, manager_employee_id: ceo.emp.id });
  jaber = await mk("NAMA-905", "Staff One", "موظف أول", "staff", { department_id: sales.id, manager_employee_id: tawfiq.emp.id });
  amjad = await mk("NAMA-906", "Staff Two", "موظف ثان", "staff", { department_id: sales.id, manager_employee_id: tawfiq.emp.id });
  nada = await mk("NAMA-907", "Staff Three", "موظف ثالث", "staff", { department_id: rental.id, manager_employee_id: tawfiq.emp.id });
  assert.equal((await save(admin, [{ op: "dept_update", id: sales.id, body: { parent_employee_id: tawfiq.emp.id, approver_employee_id: tawfiq.emp.id } },
    { op: "dept_update", id: rental.id, body: { parent_employee_id: tawfiq.emp.id } }])).status, 200);
});
after(async () => { await t.close(); });

test("the top: the Chairman and the CEO are marked (the page draws the Chairman first, the CEO under him)", async () => {
  const d = await chart();
  const tops = d.people.filter((p) => p.top).map((p) => [p.id, p.role]);
  assert.deepEqual(tops.sort(), [[chair.emp.id, "chairman"], [ceo.emp.id, "ceo"]].sort());
  assert.equal(d.people.find((p) => p.id === ceo.emp.id).manager_employee_id, null, "the CEO has no manager: drawn under the Chairman");
});

test("a person and a department straight under the Chairman", async () => {
  assert.equal((await save(admin, [{ op: "person", id: amjad.emp.id, body: { manager_employee_id: chair.emp.id } }])).status, 200);
  assert.equal(emp(amjad.emp.id).manager_employee_id, chair.emp.id);
  assert.equal((await save(admin, [{ op: "dept_update", id: rental.id, body: { parent_employee_id: chair.emp.id } }])).status, 200);
  assert.equal((await chart()).departments.find((x) => x.id === rental.id).parent_employee_id, chair.emp.id);
  // back (as Undo does: the opposite change)
  await save(admin, [{ op: "person", id: amjad.emp.id, body: { manager_employee_id: tawfiq.emp.id } }, { op: "dept_update", id: rental.id, body: { parent_employee_id: tawfiq.emp.id } }]);
});

test("a second manager is a dotted line only: approvals follow the main manager", async () => {
  assert.equal((await save(admin, [{ op: "person", id: jaber.emp.id, body: { also: [hr.emp.id] } }])).status, 200);
  const p = (await chart()).people.find((x) => x.id === jaber.emp.id);
  assert.deepEqual([p.manager_employee_id, p.also], [tawfiq.emp.id, [hr.emp.id]]);
  const r = await jaber.c.post("/api/requests", { type: "annual", start: "2026-12-14", end: "2026-12-14" });
  assert.equal(r.data.request.approver_user_id, tawfiq.user.id, "the main manager decides");
  assert.equal((await hr.c.post(`/api/requests/${r.data.request.id}/approve`, {})).status, 403, "the second manager can't approve");
  assert.equal((await tawfiq.c.post(`/api/requests/${r.data.request.id}/approve`, {})).data.request.status, "approved");
  // the main manager is never also the dotted one
  await save(admin, [{ op: "person", id: jaber.emp.id, body: { manager_employee_id: hr.emp.id } }]);
  assert.deepEqual((await chart()).people.find((x) => x.id === jaber.emp.id).also, []);
  await save(admin, [{ op: "person", id: jaber.emp.id, body: { manager_employee_id: tawfiq.emp.id, also: [] } }]);
});

test("moving a manager, the CEO and a department with its people; loops are refused", async () => {
  // a manager (with people under) under the Chairman: the people stay under him
  assert.equal((await save(admin, [{ op: "person", id: tawfiq.emp.id, body: { manager_employee_id: chair.emp.id } }])).status, 200);
  assert.equal(emp(jaber.emp.id).manager_employee_id, tawfiq.emp.id);
  // a loop: the Chairman under someone under him
  const loop = await save(admin, [{ op: "person", id: chair.emp.id, body: { manager_employee_id: jaber.emp.id } }]);
  assert.equal(loop.status, 400, "refused");
  assert.equal(emp(chair.emp.id).manager_employee_id, null, "nothing changed");
  // the CEO's box moves too (under the Chairman, explicitly)
  assert.equal((await save(admin, [{ op: "person", id: ceo.emp.id, body: { manager_employee_id: chair.emp.id } }])).status, 200);
  // a department and its people, in one save (all or nothing)
  const ops = [{ op: "dept_update", id: rental.id, body: { parent_employee_id: ceo.emp.id } }, { op: "person", id: nada.emp.id, body: { manager_employee_id: ceo.emp.id } }];
  assert.equal((await save(admin, ops)).status, 200);
  assert.equal(emp(nada.emp.id).manager_employee_id, ceo.emp.id);
  // a bad step in the batch leaves everything as it was
  const bad = await save(admin, [{ op: "dept_update", id: rental.id, body: { parent_employee_id: tawfiq.emp.id } }, { op: "person", id: nada.emp.id, body: { manager_employee_id: 999999 } }]);
  assert.equal(bad.status, 400);
  assert.equal((await chart()).departments.find((x) => x.id === rental.id).parent_employee_id, ceo.emp.id, "rolled back");
  await save(admin, [{ op: "person", id: ceo.emp.id, body: { manager_employee_id: null } }, { op: "person", id: tawfiq.emp.id, body: { manager_employee_id: ceo.emp.id } }]);
});

test("rename and add a department; edit a person's name and job title; undo; all logged", async () => {
  assert.equal((await save(admin, [{ op: "dept_update", id: sales.id, body: { name_en: "Sales & Leasing", name_ar: "المبيعات والتأجير" } }])).status, 200);
  assert.equal((await chart()).departments.find((x) => x.id === sales.id).name_en, "Sales & Leasing");
  const add = await save(admin, [{ op: "dept_create", tmp: "n1", body: { name_en: "Marketing", name_ar: "التسويق", parent_employee_id: ceo.emp.id } }]);
  assert.equal(add.status, 200);
  const id = add.data.tmp.n1;
  assert.ok(add.data.departments.some((x) => x.id === id && x.parent_employee_id === ceo.emp.id), "the new department, with its id for Undo");
  assert.equal((await save(admin, [{ op: "dept_remove", id }])).status, 200, "Undo of an add");
  assert.ok(!(await chart()).departments.some((x) => x.id === id));
  const e = await save(admin, [{ op: "person", id: amjad.emp.id, body: { name_en: "Staff Two Renamed", job_title: "Senior Sales" } }]);
  assert.equal(e.status, 200);
  assert.deepEqual([emp(amjad.emp.id).name_en, emp(amjad.emp.id).job_title], ["Staff Two Renamed", "Senior Sales"], "saved on the profile");
  assert.equal((await save(admin, [{ op: "person", id: amjad.emp.id, body: { name_en: "", name_ar: "" } }])).status, 400, "a name is needed");
  await save(admin, [{ op: "person", id: amjad.emp.id, body: { name_en: "Staff Two", job_title: "" } }]);
  assert.equal(emp(amjad.emp.id).name_en, "Staff Two", "undone");
  const log = (await admin.get("/api/org-chart/log")).data.items;
  const named = log.flatMap((s) => s.changes).find((c) => c.type === "person" && c.after && c.after.name && c.after.name.en === "Staff Two Renamed");
  assert.ok(named && named.before.name.en === "Staff Two" && named.after.title === "Senior Sales", "the log shows the name and title, old → new");
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='org.person' AND entity_id=?").get(String(amjad.emp.id)));
});

test("Ishaq Al-Shiryani: an advisor box under the Chairman and the CEO only — out of HR, no link to the HR manager", async () => {
  const hrd = (await admin.post("/api/departments", { name_ar: "الموارد البشرية", name_en: "Human Resources" })).data.department;
  const r = t.db.prepare("INSERT INTO org_externals(name_ar,name_en,title_ar,title_en,department_id,active,created_at) VALUES(?,?,?,?,?,1,datetime())").run("إسحاق الشرياني", "Ishaq Al-Shiryani", "مستشار استراتيجي", "Strategic Consultant", hrd.id);
  for (const m of [hr.emp.id, chair.emp.id]) t.db.prepare("INSERT INTO org_links(node, manager_employee_id) VALUES(?,?)").run("x:" + r.lastInsertRowid, m);
  const out = fixAdvisor(t.app.ctx);
  assert.equal(out.found, 1);
  const x = (await chart()).externals.find((e) => e.id === Number(r.lastInsertRowid));
  assert.equal(x.department_id, null);
  assert.deepEqual(x.reports_to, [chair.emp.id, ceo.emp.id], "the Chairman (solid line), the CEO (dotted)");
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='org.external.update' AND entity_id=?").get(String(r.lastInsertRowid)), "logged");
  // an advisor box moves like any other (under the CEO), and back
  assert.equal((await save(admin, [{ op: "ext_update", id: x.id, body: { reports_to: [ceo.emp.id] } }])).status, 200);
  assert.equal((await save(admin, [{ op: "ext_update", id: x.id, body: { reports_to: [chair.emp.id, ceo.emp.id] } }])).status, 200);
});

test("only Admin moves and edits the live chart (HR, the CEO and the Chairman use drafts); management views", async () => {
  for (const c of [hr.c, tawfiq.c, ceo.c, chair.c, jaber.c]) assert.equal((await save(c, [{ op: "person", id: amjad.emp.id, body: { job_title: "x" } }])).status, 403);
  assert.equal((await ceo.c.get("/api/org-chart")).data.canEdit, false);
  assert.equal((await hr.c.get("/api/org-chart")).data.canEdit, false, "HR: drafts only");
  assert.equal((await hr.c.get("/api/org-chart")).data.canDraft, true);
});

test("a box placed anywhere on the drawing: kept with its offset, who reports to whom unchanged, undone, logged", async () => {
  const key = "d" + sales.id;
  assert.equal((await save(admin, [{ op: "pos", key, dx: -320, dy: 140 }])).status, 200);
  const d = await chart();
  assert.deepEqual(d.layout[key], [-320, 140]);
  assert.equal(d.departments.find((x) => x.id === sales.id).parent_employee_id, tawfiq.emp.id, "still under the same person");
  assert.equal((await save(admin, [{ op: "pos", key: "e<1>", dx: 1, dy: 1 }])).status, 400, "only a real box");
  assert.equal((await save(tawfiq.c, [{ op: "pos", key, dx: 0, dy: 0 }])).status, 403, "only Admin");
  assert.equal((await save(admin, [{ op: "pos", key, dx: null, dy: null }])).status, 200, "Undo / back into the tree");
  assert.equal((await chart()).layout[key], undefined);
  const c = (await admin.get("/api/org-chart/log")).data.items.flatMap((s) => s.changes).find((x) => x.type === "layout");
  assert.ok(c && c.who && c.who.en === "Sales & Leasing", "the log names the box");
});
