// The system audit log: Admin only (HR, managers, staff and consultants get 403, exports too); logging goes on for
// everyone's actions; entries read as who / what / which record (a name, not an id) / each field old → new + the reason;
// filters: period, done by, action, section, staff member, search; 50 a page, or all for an export. Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";

let t, admin, hr, mgr, staff, dept;
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-10-26" });
  admin = await adminClient(t.base);
  dept = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  hr = await makePerson(t.base, admin, { emp_no: "H1", name_ar: "الموارد", name_en: "HR Person" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "M1", name_ar: "مدير", name_en: "The Manager" }, "manager");
  staff = await makePerson(t.base, admin, { emp_no: "S1", name_ar: "موظف", name_en: "Staffer", job_title: "Agent", department_id: dept.id }, "staff");
  await hr.c.put(`/api/employees/${staff.emp.id}`, { job_title: "Senior agent" });
});
after(async () => { await t.close(); });

test("only Admin can open the log, exports included; HR, managers and staff get 403", async () => {
  for (const p of [hr, mgr, staff]) {
    assert.equal((await p.c.get("/api/audit")).status, 403);
    assert.equal((await p.c.get("/api/audit?all=1")).status, 403, "the export too");
  }
  assert.equal((await admin.get("/api/audit")).status, 200);
});

test("HR's own actions are still logged, and read clearly: who, which record, old → new", async () => {
  const r = (await admin.get("/api/audit")).data;
  const e = r.items.find((x) => x.action === "employee.update");
  assert.equal(e.by.en, "HR Person"); assert.equal(e.by.ar, "الموارد");
  assert.equal(e.record.en, "Staffer");
  assert.deepEqual(e.changes.find((c) => c.field === "job_title"), { field: "job_title", from: "Agent", to: "Senior agent" });
  assert.equal(e.section, "employee");
  assert.ok(r.items.every((x, i, a) => i === 0 || a[i - 1].id > x.id), "newest first");
  assert.ok(r.actors.some((a) => a.en === "HR Person") && r.actions.includes("employee.update") && r.sections.includes("employee"), "lists for the filters");
});

test("ids become names in the changes; the reason is shown on its own", async () => {
  await hr.c.put(`/api/employees/${staff.emp.id}`, { manager_employee_id: mgr.emp.id });
  const e = (await admin.get(`/api/audit?action=employee.update&employee=${staff.emp.id}`)).data.items[0];
  const m = e.changes.find((c) => c.field === "manager_employee_id");
  assert.equal(m.to.name.en, "The Manager");
  t.db.prepare("INSERT INTO audit_log(at,actor_user_id,action,entity,entity_id,before,after) VALUES(?,?,?,?,?,?,?)")
    .run("2026-10-26T09:00:00.000Z", hr.user.id, "attendance.correct", "employee", String(staff.emp.id), JSON.stringify({ date: "2026-10-20", in: null, out: null }), JSON.stringify({ date: "2026-10-20", in: "09:00", out: "17:00", reason: "Phone broken" }));
  const c = (await admin.get("/api/audit?action=attendance.correct")).data.items[0];
  assert.equal(c.reason, "Phone broken");
  assert.deepEqual(c.changes.map((x) => [x.field, x.from, x.to]), [["in", null, "09:00"], ["out", null, "17:00"]]);
});

test("filters: done by, section, staff member, search, period; paging and the export", async () => {
  const by = (await admin.get(`/api/audit?by=${hr.user.id}`)).data.items;
  assert.ok(by.length && by.every((x) => x.actor_user_id === hr.user.id));
  const sec = (await admin.get("/api/audit?entity=user")).data.items;
  assert.ok(sec.length && sec.every((x) => x.entity === "user"));
  const em = (await admin.get(`/api/audit?employee=${staff.emp.id}`)).data.items;
  assert.ok(em.length && em.every((x) => x.entity_id === String(staff.emp.id)));
  assert.ok((await admin.get("/api/audit?q=senior")).data.items.some((x) => x.action === "employee.update"));
  assert.equal((await admin.get("/api/audit?from=2030-01-01")).data.items.length, 0);
  for (let i = 0; i < 55; i++) await hr.c.put(`/api/employees/${staff.emp.id}`, { job_title: "Agent " + i });
  const p1 = (await admin.get("/api/audit")).data;
  assert.equal(p1.items.length, 50); assert.equal(p1.more, true);
  const p2 = (await admin.get(`/api/audit?before=${p1.items[49].id}`)).data;
  assert.ok(p2.items.length > 0 && p2.items[0].id < p1.items[49].id);
  const all = (await admin.get("/api/audit?all=1")).data;
  assert.ok(all.items.length > 50 && all.more === false);
  assert.ok(!JSON.stringify(all).includes("pw_hash"), "never password hashes");
});
