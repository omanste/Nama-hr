// The organization chart: who sees it (Admin, HR, management; staff only with Admin's switch on), who changes it (Admin
// and HR — 403 for everyone else), a move updates the profile (department and direct manager) and is logged, inactive
// and left staff never appear, departments and External / advisor entries, and the one-time starting layout (names
// matched to profiles, never created; names not found listed). Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { seedOrgChart, nameTokens } from "../server/orgchart.mjs";

let t, admin, hr, ceo, chair, mgr, staff, other;
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-29" });
  admin = await adminClient(t.base);
  chair = await makePerson(t.base, admin, { emp_no: "NAMA-201", name_ar: "هلال بن سالم الحوقاني", name_en: "Hilal Salim Al Hoqani", join_date: "2020-01-01" }, "chairman");
  ceo = await makePerson(t.base, admin, { emp_no: "NAMA-202", name_ar: "إسحاق الحوقاني", name_en: "Ishaq Al Hoqani", join_date: "2020-01-01" }, "ceo");
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-203", name_ar: "نبراس", name_en: "Nibras Al Test", join_date: "2020-01-01", job_title: "HR Manager | مديرة الموارد البشرية" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "NAMA-204", name_ar: "توفيق منصور", name_en: "Tawfiq Mansour", join_date: "2020-01-01" }, "manager");
  staff = await makePerson(t.base, admin, { emp_no: "NAMA-205", name_ar: "جابر", name_en: "Jaber Al Test", join_date: "2021-01-01" }, "staff");
  other = await makePerson(t.base, admin, { emp_no: "NAMA-206", name_ar: "أمجد", name_en: "Amjad Al Test", join_date: "2021-01-01" }, "staff");
  await admin.put("/api/settings", { managers_approver_employee_id: ceo.emp.id, chairman_employee_id: chair.emp.id });
});
after(async () => { await t.close(); });

const WRITES = (id) => [
  ["post", "/api/org-chart/save", { ops: [{ op: "person", id, body: { chart_hidden: true } }] }],
  ["post", "/api/org-chart/preview", { ops: [{ op: "dept_create", body: { name_en: "X" } }] }],
  ["get", "/api/org-chart/log"],
  ["del", "/api/org-chart/seed-report"],
];
// the page's draft, saved in one go
const save = (c, ops) => c.post("/api/org-chart/save", { ops });
const one = (c, op) => save(c, [op]);

test("Admin, HR and management see the chart; staff only while the switch is on; only Admin changes the live chart", async () => {
  for (const c of [admin, hr.c, ceo.c, chair.c, mgr.c]) assert.equal((await c.get("/api/org-chart")).status, 200);
  assert.equal((await staff.c.get("/api/org-chart")).status, 403, "switch off: staff can't");
  assert.equal((await staff.c.get("/api/me")).data.orgChart.view, false);
  assert.equal((await hr.c.put("/api/settings", { org_chart_staff: true })).status, 403, "only Admin flips the switch");
  assert.equal((await admin.put("/api/settings", { org_chart_staff: true })).status, 200);
  const log = t.db.prepare("SELECT before, after FROM audit_log WHERE action='settings.org_chart_staff' ORDER BY id DESC").get();
  assert.deepEqual([JSON.parse(log.before).org_chart_staff, JSON.parse(log.after).org_chart_staff], [false, true], "the switch is logged");
  const r = await staff.c.get("/api/org-chart");
  assert.equal(r.status, 200); assert.equal(r.data.canEdit, false); assert.equal(r.data.me, staff.emp.id);
  assert.equal(r.data.seed, undefined, "the names-not-found list is for HR and Admin");
  assert.deepEqual((await staff.c.get("/api/me")).data.orgChart, { view: true, edit: false });
  // (the CEO and the Chairman work in drafts: a preview is theirs too, the live save and the change log are not)
  for (const c of [staff.c, mgr.c, ceo.c, chair.c]) for (const [m, p, b] of WRITES(other.emp.id).filter(([, p]) => [staff.c, mgr.c].includes(c) || /save|log/.test(p))) assert.equal((await (m === "get" || m === "del" ? c[m](p) : c[m](p, b))).status, 403, `${m} ${p}`);
  await admin.put("/api/settings", { org_chart_staff: false });
  assert.equal((await staff.c.get("/api/org-chart")).status, 403, "off again");
  assert.deepEqual((await hr.c.get("/api/me")).data.orgChart, { view: true, edit: false }, "HR: the live chart is Admin's; HR works in drafts");
  assert.equal((await save(hr.c, [{ op: "person", id: other.emp.id, body: { chart_hidden: true } }])).status, 403, "HR can't change the live chart");
});

test("a draft changes nothing until it is saved; saving updates the profile (department and manager), the order, and logs it", async () => {
  // the draft: a new department (key n1) and two people dropped on it — previewed, nothing stored
  const ops = [
    { op: "dept_create", tmp: "n1", body: { name_en: "Sales Test", name_ar: "مبيعات تجربة", parent_employee_id: mgr.emp.id } },
    { op: "move", employee_id: staff.emp.id, department_id: "n1" },
    { op: "move", employee_id: other.emp.id, department_id: "n1", before_id: staff.emp.id },
  ];
  const deptsBefore = t.db.prepare("SELECT count(*) n FROM departments").get().n;
  const pv = await admin.post("/api/org-chart/preview", { ops });
  assert.equal(pv.status, 200, JSON.stringify(pv.data));
  const newId = pv.data.tmp.n1;
  assert.equal(pv.data.people.find((p) => p.id === staff.emp.id).department_id, newId, "the preview shows the move");
  assert.equal(pv.data.pending, 3);
  assert.equal(t.db.prepare("SELECT count(*) n FROM departments").get().n, deptsBefore, "nothing stored by a preview");
  assert.equal(t.db.prepare("SELECT department_id d FROM employees WHERE id=?").get(staff.emp.id).d, null);
  assert.equal(t.db.prepare("SELECT count(*) n FROM org_saves").get().n, 0);
  // a mistake anywhere in the draft: nothing saved at all
  const bad = await save(admin, [...ops, { op: "dept_remove", id: 99999 }]);
  assert.equal(bad.status, 404);
  assert.equal(t.db.prepare("SELECT count(*) n FROM departments").get().n, deptsBefore, "all or nothing");
  // saved
  const r = await save(admin, ops);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.saved, 3);
  const sales = t.db.prepare("SELECT * FROM departments WHERE name_en='Sales Test'").get();
  const prof = (await admin.get(`/api/employees/${staff.emp.id}`)).data;
  const e = prof.employee || prof;
  assert.equal(e.department_id, sales.id); assert.equal(e.manager_employee_id, mgr.emp.id, "the manager the department sits under");
  const order = t.db.prepare("SELECT id FROM employees WHERE department_id=? ORDER BY chart_order").all(sales.id).map((x) => x.id);
  assert.deepEqual(order, [other.emp.id, staff.emp.id], "dropped before Jaber");
  // the change log (Admin only): one entry, who, and each change by name, old → new
  assert.equal((await hr.c.get("/api/org-chart/log")).status, 403, "Admin only");
  const log = (await admin.get("/api/org-chart/log")).data.items;
  assert.equal(log.length, 1); assert.equal(log[0].username, "admin"); assert.equal(log[0].count, 3);
  const ch = log[0].changes.find((c) => c.type === "person" && c.who.no === "NAMA-205");
  assert.deepEqual([ch.before.department, ch.after.department.en, ch.after.manager.en], [null, "Sales Test", "Tawfiq Mansour"]);
  assert.ok(log[0].changes.some((c) => c.type === "department" && c.before === null && c.after.en === "Sales Test"));
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='org.move' ").get());
  // a department with a head: its people report to the head; the head reports to the manager above
  const r2 = await save(admin, [{ op: "dept_create", tmp: "n1", body: { name_en: "Rental Test", parent_employee_id: mgr.emp.id, head_employee_id: other.emp.id } },
    { op: "move", employee_id: other.emp.id, department_id: "n1" }, { op: "move", employee_id: staff.emp.id, department_id: "n1" }]);
  assert.equal(r2.status, 200, JSON.stringify(r2.data));
  const rent = t.db.prepare("SELECT * FROM departments WHERE name_en='Rental Test'").get();
  const mOf = (id) => t.db.prepare("SELECT manager_employee_id m FROM employees WHERE id=?").get(id).m;
  assert.deepEqual([mOf(other.emp.id), mOf(staff.emp.id)], [mgr.emp.id, other.emp.id]);
  // a department with people can't be removed; an empty one can; rename
  const del = await one(admin, { op: "dept_remove", id: rent.id });
  assert.equal(del.status, 400); assert.equal(del.data.error || del.data.code, "dept_not_empty");
  assert.equal((await save(admin, [{ op: "dept_create", tmp: "n1", body: { name_en: "Empty" } }, { op: "dept_remove", id: "n1" }])).status, 200);
  assert.ok(!(await admin.get("/api/org-chart")).data.departments.some((d) => d.name_en === "Empty"));
  assert.equal((await one(admin, { op: "dept_update", id: sales.id, body: { name_en: "Sales Renamed" } })).status, 200);
  assert.equal(t.db.prepare("SELECT name_en FROM departments WHERE id=?").get(sales.id).name_en, "Sales Renamed");
});

test("extra 'reports to', remove from the chart and back, inactive and left staff never appear", async () => {
  const p = await one(hr.c, { op: "person", id: hr.emp.id, body: { manager_employee_id: ceo.emp.id, also: [chair.emp.id] } });
  assert.equal(p.status, 403, "HR can't change the live chart"); // the same rule as the profile
  const a = await one(admin, { op: "person", id: hr.emp.id, body: { manager_employee_id: ceo.emp.id, also: [chair.emp.id, ceo.emp.id] } });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  const d = (await admin.get("/api/org-chart")).data;
  const nib = d.people.find((x) => x.id === hr.emp.id);
  assert.deepEqual([nib.manager_employee_id, nib.also], [ceo.emp.id, [chair.emp.id]], "the main manager is never listed twice");
  assert.ok(d.people.find((x) => x.id === ceo.emp.id).top && d.people.find((x) => x.id === chair.emp.id).top);
  await one(admin, { op: "person", id: other.emp.id, body: { chart_hidden: true } });
  let c = (await admin.get("/api/org-chart")).data;
  assert.ok(!c.people.some((x) => x.id === other.emp.id)); assert.ok(c.hidden.some((x) => x.id === other.emp.id));
  await one(admin, { op: "person", id: other.emp.id, body: { chart_hidden: false } });
  const gone = await makePerson(t.base, admin, { emp_no: "NAMA-299", name_ar: "غادر", join_date: "2021-01-01" });
  await admin.put(`/api/employees/${gone.emp.id}`, { status: "resigned", last_working_day: "2026-11-20" });
  c = (await admin.get("/api/org-chart")).data;
  assert.ok(c.people.some((x) => x.id === other.emp.id)); assert.ok(!c.people.some((x) => x.id === gone.emp.id), "left staff don't appear");
});

test("External / advisor entries: no staff account, linked to more than one person, removed and logged", async () => {
  const x = await one(admin, { op: "ext_create", tmp: "n1", body: { name_en: "Advisor Test", title_en: "Strategic Consultant", reports_to: [chair.emp.id, ceo.emp.id] } });
  assert.equal(x.status, 200, JSON.stringify(x.data));
  const ext = x.data.externals.find((e) => e.name_en === "Advisor Test");
  assert.deepEqual(ext.reports_to, [chair.emp.id, ceo.emp.id]);
  assert.equal(t.db.prepare("SELECT count(*) n FROM employees WHERE name_en='Advisor Test'").get().n, 0, "no profile");
  assert.equal((await one(admin, { op: "ext_remove", id: ext.id })).status, 200);
  assert.ok(!(await hr.c.get("/api/org-chart")).data.externals.some((e) => e.id === ext.id));
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='org.external.remove'").get());
});

test("the starting layout: names matched to profiles, never created; names not found or found twice are listed", async () => {
  assert.deepEqual(nameTokens("Abdul Rahman Al Balushi"), nameTokens("Abdurrahman Balushi"));
  assert.deepEqual(nameTokens("عبد الرحمن البلوشي"), nameTokens("عبدالرحمن بلوشي"));
  await makePerson(t.base, admin, { emp_no: "NAMA-210", name_ar: "عبدالرحمن البلوشي", name_en: "Abdul Rahman Al Balushi", join_date: "2021-01-01" });
  await makePerson(t.base, admin, { emp_no: "NAMA-211", name_ar: "سعيد الدرعي", name_en: "Said Al Daraai", join_date: "2021-01-01" });
  await makePerson(t.base, admin, { emp_no: "NAMA-212", name_ar: "عمر الأول", name_en: "Omar First", join_date: "2021-01-01" });
  await makePerson(t.base, admin, { emp_no: "NAMA-213", name_ar: "عمر الثاني", name_en: "Omar Second", join_date: "2021-01-01" });
  const n = t.db.prepare("SELECT count(*) n FROM employees").get().n;
  const ctx = t.app.ctx;
  const r = seedOrgChart(ctx);
  assert.equal(t.db.prepare("SELECT count(*) n FROM employees").get().n, n, "no profile invented");
  assert.equal(r.found.chairman, chair.emp.id); assert.equal(r.found.ceo, ceo.emp.id); assert.equal(r.found.tawfiq, mgr.emp.id);
  assert.equal(r.found.jaber, staff.emp.id); assert.ok(r.found.abdurrahman && r.found.saidD);
  const miss = Object.fromEntries(r.missing.map((m) => [m.key, m.reason]));
  assert.equal(miss.omar, "more_than_one"); assert.equal(miss.razan, "not_found"); assert.equal(miss.radi, "not_found");
  const rental = t.db.prepare("SELECT * FROM departments WHERE id=(SELECT department_id FROM employees WHERE id=?)").get(r.found.abdurrahman);
  assert.equal(rental.head_employee_id, r.found.abdurrahman); assert.equal(rental.parent_employee_id, mgr.emp.id);
  assert.equal(t.db.prepare("SELECT manager_employee_id m FROM employees WHERE id=?").get(staff.emp.id).m, mgr.emp.id);
  const ext = (await hr.c.get("/api/org-chart")).data.externals.find((e) => e.name_en === "Ishaq Al-Shiryani");
  assert.deepEqual(ext.reports_to.sort(), [chair.emp.id, ceo.emp.id].sort(), "the consultant linked to both");
  const seed = (await hr.c.get("/api/org-chart")).data.seed;
  assert.ok(seed.missing.some((m) => m.name.startsWith("Razan")));
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='org.seed'").get());
  assert.equal((await hr.c.del("/api/org-chart/seed-report")).status, 200);
  assert.equal((await hr.c.get("/api/org-chart")).data.seed, null);
});
