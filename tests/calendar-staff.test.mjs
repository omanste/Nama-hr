// The calendar's staff items: leave, remote work (a new request type: dates and a reason, the manager's decision is
// final), late arrival (approved, and late check-ins without permission for managers / HR), permissions and external
// tasks — each with who approved it; what each role may see. Made-up people only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";

let t, admin, hr, mgr, s1, s2, s3, s4, o1, sales, ops;
const ask = async (p, body) => { const r = await p.c.post("/api/requests", body); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.request; };
const approve = async (by, id) => { const r = await by.post(`/api/requests/${id}/approve`, {}); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.request; };
const D = "2026-12-08";
const on = (data, d) => data.items.filter((r) => r.start_date <= d && r.end_date >= d);

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-01" });
  admin = await adminClient(t.base);
  sales = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  ops = (await admin.post("/api/departments", { name_ar: "العمليات", name_en: "Operations" })).data.department;
  hr = await makePerson(t.base, admin, { emp_no: "CH1", name_ar: "موارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "CM1", name_ar: "مدير", name_en: "Sales Manager", join_date: "2020-01-01" }, "manager");
  await admin.put(`/api/departments/${sales.id}`, { approver_employee_id: mgr.emp.id });
  const P = (no, dept) => ({ emp_no: no, name_ar: `موظف ${no}`, name_en: `Test ${no}`, join_date: "2020-01-01", department_id: dept, manager_employee_id: dept === sales.id ? mgr.emp.id : null, opening_days: 30, att_mode: "online" });
  s1 = await makePerson(t.base, admin, P("CS1", sales.id), "staff");
  s2 = await makePerson(t.base, admin, P("CS2", sales.id), "staff");
  s3 = await makePerson(t.base, admin, P("CS3", sales.id), "staff");
  s4 = await makePerson(t.base, admin, P("CS4", sales.id), "staff");
  o1 = await makePerson(t.base, admin, P("CO1", ops.id), "staff");
});
after(async () => { await t.close(); });

test("remote work: dates and a reason, the manager decides (final); no overlap with leave", async () => {
  assert.equal((await s2.c.post("/api/requests", { type: "remote", date: D, end_date: D })).status, 400, "a reason is needed");
  const r = await ask(s2, { type: "remote", date: D, end_date: "2026-12-09", reason: "Waiting for a delivery at home" });
  assert.equal(r.type, "remote"); assert.equal(r.end_date, "2026-12-09");
  assert.equal(r.approver_user_id, mgr.user.id, "the direct manager decides");
  const a = await approve(mgr.c, r.id);
  assert.equal(a.status, "approved", "final after the manager");
  assert.equal((await s2.c.post("/api/requests", { type: "remote", date: "2026-12-09", end_date: "2026-12-09", reason: "x" })).status, 409, "not twice");
  const lv = await ask(s1, { type: "annual", start: "2026-12-07", end: "2026-12-10", reason: "Travel" });
  await approve(mgr.c, lv.id);
  assert.equal((await s1.c.post("/api/requests", { type: "remote", date: D, end_date: D, reason: "x" })).status, 409, "not over leave");
});

test("the calendar: every staff type with its details and who approved; counts by what each role may see", async () => {
  const late = await ask(s3, { type: "late", date: D, time: "10:00", reason: "Doctor" }); await approve(mgr.c, late.id);
  const task = await ask(s3, { type: "mission", date: D, time: "11:00", end_time: "13:00", place: "Client office, Ruwi", reason: "Site visit" }); await approve(mgr.c, task.id);
  await ask(s4, { type: "early", date: D, time: "15:00", reason: "Family" }); // pending
  const olv = await ask(o1, { type: "annual", start: D, end: D, reason: "x" }); await approve(admin, olv.id);

  const hrCal = (await hr.c.get("/api/calendar?month=2026-12")).data;
  const day = on(hrCal, D);
  const types = (list) => list.map((r) => r.type).sort();
  assert.deepEqual(types(day), ["annual", "annual", "early", "late", "mission", "remote"], "HR: everyone");
  const m = day.find((r) => r.type === "mission");
  assert.equal(m.place, "Client office, Ruwi"); assert.equal(m.early_time, "11:00"); assert.equal(m.end_time, "13:00");
  assert.equal(day.find((r) => r.type === "late").approved_by.name_en, "Sales Manager");
  assert.equal(day.find((r) => r.type === "early").status, "pending"); assert.equal(day.find((r) => r.type === "early").approved_by, null);
  assert.ok(day.every((r) => r.emp_no), "staff no. for the list");

  const mgrCal = (await mgr.c.get("/api/calendar?month=2026-12")).data;
  assert.deepEqual(types(on(mgrCal, D)), ["annual", "early", "late", "mission", "remote"], "the manager: the team only");
  const staffCal = (await s3.c.get("/api/calendar?month=2026-12")).data;
  assert.deepEqual(types(on(staffCal, D)), ["late", "mission"], "staff: their own only");
  assert.equal(staffCal.team, false);
  assert.deepEqual(staffCal.lateNoPerm, [], "staff never see others' lateness");
});

test("late check-ins without permission: counted for managers and HR (days up to today), not when permitted", async () => {
  const ins = t.db.prepare("INSERT INTO att_checkins(employee_id,kind,at,lat,lng,outside,created_at,source) VALUES(?,?,?,?,?,?,?,'online')");
  ins.run(s4.emp.id, "in", `${D} 09:50`, 0, 0, 0, `${D}T05:50:00Z`); ins.run(s4.emp.id, "out", `${D} 17:30`, 0, 0, 0, `${D}T13:30:00Z`);
  ins.run(s3.emp.id, "in", `${D} 10:05`, 0, 0, 0, `${D}T06:05:00Z`); ins.run(s3.emp.id, "out", `${D} 17:30`, 0, 0, 0, `${D}T13:30:00Z`); // has a late permission
  t.app.ctx.fakeToday = "2026-12-09";
  const hrCal = (await hr.c.get("/api/calendar?month=2026-12")).data;
  const rows = hrCal.lateNoPerm.filter((r) => r.date === D);
  assert.deepEqual(rows.map((r) => r.emp_no), ["CS4"], "only the one without permission");
  assert.ok(rows[0].minutes >= 35, JSON.stringify(rows[0]));
  assert.equal(rows[0].in, 9 * 60 + 50);
  assert.deepEqual((await mgr.c.get("/api/calendar?month=2026-12")).data.lateNoPerm.map((r) => r.emp_no), ["CS4"], "the manager: the team");
  assert.deepEqual((await s4.c.get("/api/calendar?month=2026-12")).data.lateNoPerm, []);
});

test("remote work in attendance: an approved remote day is a working day (not absent), and shows as remote now", async () => {
  t.app.ctx.fakeToday = "2026-12-10";
  const sheet = (await hr.c.get(`/api/attendance/employee/${s2.emp.id}?month=2026-12`)).data;
  const d = sheet.days.find((x) => x.date === D);
  assert.equal(d.status, "remote");
  assert.ok(!sheet.days.filter((x) => x.date === D || x.date === "2026-12-09").some((x) => x.status === "absent"));
});
