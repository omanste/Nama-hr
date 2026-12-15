import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";

// The Approvals page keeps what the approver decided ("Decided" tab): approved, rejected, returned — with their own note.
let t, admin, mgr, staff, other, sales;

before(async () => {
  setTransport(async () => {});
  t = await boot({ FAKE_TODAY: "2026-10-26" });
  admin = await adminClient(t.base);
  sales = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  mgr = await makePerson(t.base, admin, { emp_no: "M1", name_ar: "المدير", department_id: sales.id, join_date: "2020-01-01" }, "staff");
  staff = await makePerson(t.base, admin, { emp_no: "S1", name_ar: "موظف أول", department_id: sales.id, join_date: "2022-01-01", opening_days: 20 }, "staff");
  other = await makePerson(t.base, admin, { emp_no: "S2", name_ar: "موظف ثان", department_id: sales.id, join_date: "2022-01-01", opening_days: 20 }, "staff");
  await admin.put(`/api/departments/${sales.id}`, { approver_employee_id: mgr.emp.id });
});
after(async () => { setTransport(null); await t.close(); });

test("decided requests stay listed for the approver, with their decision, newest first", async () => {
  const a = (await staff.c.post("/api/requests", { type: "annual", start: "2026-11-01", end: "2026-11-02", reason: "سفر" })).data.request;
  const b = (await other.c.post("/api/requests", { type: "annual", start: "2026-11-08", end: "2026-11-09", reason: "عائلة" })).data.request;
  const c = (await staff.c.post("/api/requests", { type: "annual", start: "2026-11-15", end: "2026-11-15", reason: "موعد" })).data.request;
  assert.equal((await mgr.c.get("/api/requests?scope=approvals")).data.items.length, 3);
  assert.equal((await mgr.c.get("/api/requests?scope=decided")).data.items.length, 0);

  assert.equal((await mgr.c.post(`/api/requests/${a.id}/approve`, { comment: "موافق" })).status, 200);
  assert.equal((await mgr.c.post(`/api/requests/${b.id}/reject`, { comment: "ضغط عمل" })).status, 200);
  assert.equal((await mgr.c.post(`/api/requests/${c.id}/return`, { comment: "غيّر التاريخ" })).status, 200);

  assert.equal((await mgr.c.get("/api/requests?scope=approvals")).data.items.length, 0);
  const d = (await mgr.c.get("/api/requests?scope=decided")).data.items;
  assert.deepEqual(d.map((x) => [x.id, x.my_action, x.my_comment]), [[c.id, "returned", "غيّر التاريخ"], [b.id, "rejected", "ضغط عمل"], [a.id, "approved", "موافق"]]);
  assert.ok(d.every((x) => x.my_at));
  // the usual filters work on it too
  assert.deepEqual((await mgr.c.get(`/api/requests?scope=decided&employee=${staff.emp.id}`)).data.items.map((x) => x.id).sort(), [a.id, c.id].sort());
  assert.deepEqual((await mgr.c.get("/api/requests?scope=decided&status=rejected")).data.items.map((x) => x.id), [b.id]);
});

test("others don't see someone else's decisions, and the person's own requests never show", async () => {
  assert.equal((await staff.c.get("/api/requests?scope=decided")).data.items.length, 0);
  assert.equal((await other.c.get("/api/requests?scope=decided")).data.items.length, 0);
  assert.equal((await mgr.c.get("/api/attendance/checkins/decided")).status, 200);
  assert.deepEqual((await staff.c.get("/api/attendance/checkins/decided")).data.items, []);
});
