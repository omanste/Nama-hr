// Task 28 — departments with a Manager and a Department head (either may be empty): the Information Technology department
// (Hassan Al Riyami as Manager, no head, nobody moved in); IT requests go straight to Hassan; with a head, requests go
// head → manager; the head's team view (and first approval) can be turned off; HR and Admin edit departments; moving
// someone is changing the department on their profile; the staff list, profile and org chart show it. Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { seedItDept } from "../server/orgchart.mjs";

let t, admin, hr, hassan, ops, head, worker, it, sales;
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-30" });
  admin = await adminClient(t.base);
  const mk = (no, en, ar, role, extra = {}) => makePerson(t.base, admin, { emp_no: no, name_en: en, name_ar: ar, join_date: "2020-01-01", opening_days: 20, ...extra }, role);
  hr = await mk("NAMA-801", "Hr Person", "موارد", "hr");
  hassan = await mk("NAMA-802", "Hassan Said Al Riyami", "حسن سعيد الريامي", "manager");
  ops = await mk("NAMA-803", "Ops Manager", "مدير العمليات", "manager");
  head = await mk("NAMA-804", "Team Head", "رئيس الفريق", "staff");
  worker = await mk("NAMA-805", "Plain Worker", "موظف", "staff");
});
after(async () => { await t.close(); });
const dept = async (id) => (await admin.get("/api/departments")).data.items.find((d) => d.id === id);
const leave = async (p, start, extra = {}) => { const r = await p.c.post("/api/requests", { type: "annual", start, end: start, ...extra }); if (!r.data.request) throw new Error(JSON.stringify(r.data)); return r.data.request; };

test("Information Technology: Hassan is the Manager, no head, nobody moved in — created once", async () => {
  const r = seedItDept(t.app.ctx);
  assert.equal(r.created, true);
  it = (await admin.get("/api/departments")).data.items.find((d) => d.name_en === "Information Technology");
  assert.ok(it); assert.equal(it.name_ar, "تقنية المعلومات");
  assert.equal(it.approver_employee_id, hassan.emp.id); assert.equal(it.head_employee_id, null); assert.equal(it.staff_count, 0);
  assert.equal(it.approver_name_en, "Hassan Said Al Riyami");
  seedItDept(t.app.ctx);
  assert.equal((await admin.get("/api/departments")).data.items.filter((d) => d.name_en === "Information Technology").length, 1, "not twice");
});

test("HR and Admin add and edit departments; staff can't", async () => {
  assert.equal((await worker.c.post("/api/departments", { name_ar: "س", name_en: "X" })).status, 403);
  const r = await hr.c.post("/api/departments", { name_ar: "العمليات", name_en: "Operations", approver_employee_id: ops.emp.id });
  assert.equal(r.status, 201); sales = r.data.department;
  assert.equal((await hr.c.put(`/api/departments/${sales.id}`, { name_en: "Operations & Sales" })).status, 200, "HR renames");
  assert.equal((await dept(sales.id)).name_en, "Operations & Sales");
  assert.equal((await worker.c.put(`/api/departments/${sales.id}`, { head_employee_id: worker.emp.id })).status, 403);
});

test("moving someone into IT is changing the department on their profile; their requests go straight to Hassan", async () => {
  assert.equal((await hr.c.put(`/api/employees/${worker.emp.id}`, { department_id: it.id })).status, 200);
  assert.equal((await dept(it.id)).staff_count, 1);
  const r = await leave(worker, "2026-12-14");
  assert.equal(r.approver_user_id, hassan.user.id); assert.equal(r.route_reason, "dept");
  const list = (await hr.c.get("/api/staff-list")).data.items.find((x) => x.id === worker.emp.id);
  assert.equal(list.reports_en, "Hassan Said Al Riyami", "staff list: reports to the IT manager");
  const prof = (await hr.c.get(`/api/employees/${worker.emp.id}`)).data;
  assert.equal(prof.deptManager.id, hassan.emp.id); assert.equal(prof.deptHead, null);
  await worker.c.post(`/api/requests/${r.id}/cancel`, {});
});

test("with a Department head: head first, then the manager; the head sees the team", async () => {
  await hr.c.put(`/api/employees/${worker.emp.id}`, { department_id: sales.id });
  await hr.c.put(`/api/employees/${head.emp.id}`, { department_id: sales.id });
  assert.equal((await hr.c.put(`/api/departments/${sales.id}`, { head_employee_id: head.emp.id })).status, 200);
  const d = await dept(sales.id); assert.equal(d.head_name_en, "Team Head"); assert.equal(d.head_team, 1);
  let r = await leave(worker, "2026-12-15");
  assert.equal(r.approver_user_id, head.user.id); assert.equal(r.route_reason, "head");
  assert.equal((await head.c.get(`/api/employees/${worker.emp.id}`)).status, 200, "the head sees the team member");
  assert.equal((await ops.c.post(`/api/requests/${r.id}/approve`, {})).status, 403, "not the manager's turn yet");
  assert.equal((await head.c.post(`/api/requests/${r.id}/approve`, { comment: "ok" })).status, 200);
  r = (await admin.get(`/api/requests/${r.id}`)).data.request;
  assert.equal(r.status, "pending"); assert.equal(r.approver_user_id, ops.user.id); assert.equal(r.route_reason, "dept"); assert.equal(r.first_approved_by, head.user.id);
  const n = t.db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND title_en LIKE 'Approved by the department head%'").get(ops.user.id).n;
  assert.equal(n, 1, "the manager is told");
  assert.equal((await head.c.post(`/api/requests/${r.id}/approve`, {})).status, 403, "the head's step is done");
  assert.equal((await ops.c.post(`/api/requests/${r.id}/approve`, {})).status, 200);
  r = (await admin.get(`/api/requests/${r.id}`)).data.request;
  assert.ok(r.status === "approved" || r.route_reason === "hr_final", "after the manager: approved, or with HR for leave");
  // the head's own request goes to the manager
  const own = await leave(head, "2026-12-16", { deputy_user_id: hr.user.id }); // a head approves, so names a deputy
  assert.equal(own.approver_user_id, ops.user.id);
  const sl = (await hr.c.get("/api/staff-list")).data.items.find((x) => x.id === worker.emp.id);
  assert.equal(sl.reports_en, "Team Head"); assert.equal(sl.head_en, "Team Head"); assert.equal(sl.mgr_en, "Ops Manager");
  const chart = (await hr.c.get("/api/org-chart")).data;
  assert.equal(chart.departments.find((x) => x.id === sales.id).head_employee_id, head.emp.id, "the org chart shows the head");
});

test("HR turns the head's team view off: requests go straight to the manager, and waiting ones move", async () => {
  const waiting = await leave(worker, "2026-12-21");
  assert.equal(waiting.approver_user_id, head.user.id);
  await hr.c.put(`/api/departments/${sales.id}`, { head_team: false });
  assert.equal((await admin.get(`/api/requests/${waiting.id}`)).data.request.approver_user_id, ops.user.id, "the waiting request moved to the manager");
  const r = await leave(worker, "2026-12-22");
  assert.equal(r.approver_user_id, ops.user.id); assert.equal(r.route_reason, "dept");
  assert.equal((await head.c.get(`/api/employees/${worker.emp.id}`)).status, 403, "no team view");
  await hr.c.put(`/api/departments/${sales.id}`, { head_team: true });
});

test("changes are logged and in the HR backup", async () => {
  const a = t.db.prepare("SELECT count(*) n FROM audit_log WHERE action IN ('department.update','department.create')").get().n;
  assert.ok(a >= 4);
  const { buildBackup } = await import("../server/hrbackup.mjs");
  const txt = JSON.stringify(buildBackup(t.app.ctx, { type: "full", photos: false, by: "test" }));
  assert.ok(txt.includes("Operations & Sales") && txt.includes("NAMA-804") && txt.includes("head_team"), "the department, its head and the team-view setting are in the backup");
});
