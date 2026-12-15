// HR / Admin correct an entry of a person's balance history in place: the days (an adjustment's date too) with a reason,
// an adjustment can be deleted, the yearly entitlement never below 30 days (Art. 78), rows of a request or calculated by
// the system stay as they are, nobody edits their own balance, and the person is told. Made-up people only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";

let t, admin, hr, mgr, s, dept;
const D = 480;
const rows = async (who, id) => (await who.c.get(`/api/employees/${id}`)).data.ledger;
const remaining = async (id) => (await hr.c.get(`/api/employees/${id}`)).data.leave.remaining;

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-15" });
  admin = await adminClient(t.base);
  dept = (await admin.post("/api/departments", { name_ar: "قسم", name_en: "Dept" })).data.department;
  mgr = await makePerson(t.base, admin, { emp_no: "LM1", name_ar: "مدير", join_date: "2020-01-01", department_id: dept.id }, "manager");
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  hr = await makePerson(t.base, admin, { emp_no: "LH1", name_ar: "موارد", join_date: "2020-01-01", opening_days: 10 }, "hr");
  s = await makePerson(t.base, admin, { emp_no: "LS1", name_ar: "موظف", join_date: "2021-03-01", department_id: dept.id, opening_days: 12 }, "staff");
});
after(async () => { await t.close(); });

test("HR edits the opening balance and an adjustment, then deletes the adjustment; logged, the person is told", async () => {
  const before0 = await remaining(s.emp.id);
  const opening = (await rows(hr, s.emp.id)).find((l) => l.kind === "opening");
  assert.ok(opening.editable && !opening.deletable);
  const r = await hr.c.put(`/api/employees/${s.emp.id}/ledger/${opening.id}`, { days: 15, note: "Wrong figure from the old file" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await remaining(s.emp.id), before0 + 3 * D);
  const o2 = (await rows(hr, s.emp.id)).find((l) => l.id === opening.id);
  assert.equal(o2.minutes, 15 * D); assert.equal(o2.orig_minutes, 12 * D); assert.ok(o2.edited_at); assert.equal(o2.edit_note, "Wrong figure from the old file");
  // a second edit keeps the first value
  assert.equal((await hr.c.put(`/api/employees/${s.emp.id}/ledger/${opening.id}`, { days: 14, note: "again" })).status, 200);
  assert.equal((await rows(hr, s.emp.id)).find((l) => l.id === opening.id).orig_minutes, 12 * D);
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='ledger.edit' AND entity_id=?").get(String(s.emp.id)), "in the activity log");
  assert.ok(t.db.prepare("SELECT title_en FROM notifications WHERE user_id=?").all(s.user.id).some((n) => /corrected your leave balance/.test(n.title_en)), "the person is told");

  // an adjustment: days, date and reason; then deleted
  assert.equal((await hr.c.post(`/api/employees/${s.emp.id}/adjust`, { minutes: 2 * D, note: "Typo" })).status, 200);
  const adj = (await rows(hr, s.emp.id)).find((l) => l.kind === "adjustment");
  assert.ok(adj.editable && adj.deletable);
  assert.equal((await hr.c.put(`/api/employees/${s.emp.id}/ledger/${adj.id}`, { days: 0, note: "x" })).data.field, "days", "an adjustment isn't 0");
  assert.equal((await hr.c.put(`/api/employees/${s.emp.id}/ledger/${adj.id}`, { days: -1, date: "2027-01-01", note: "x" })).data.field, "date", "not a future date");
  assert.equal((await hr.c.put(`/api/employees/${s.emp.id}/ledger/${adj.id}`, { days: -1, date: "2026-12-01" })).data.field, "note", "a reason is needed");
  assert.equal((await hr.c.put(`/api/employees/${s.emp.id}/ledger/${adj.id}`, { days: -1, date: "2026-12-01", note: "Was a deduction" })).status, 200);
  const a2 = (await rows(hr, s.emp.id)).find((l) => l.id === adj.id);
  assert.equal(a2.minutes, -D); assert.equal(a2.effective_date, "2026-12-01"); assert.equal(a2.note, "Was a deduction");
  const mid = await remaining(s.emp.id);
  assert.equal((await hr.c.post(`/api/employees/${s.emp.id}/ledger/${adj.id}/delete`, {})).data.field, "note");
  assert.equal((await hr.c.post(`/api/employees/${s.emp.id}/ledger/${adj.id}/delete`, { note: "Entered twice" })).status, 200);
  assert.equal(await remaining(s.emp.id), mid + D);
  assert.ok(!(await rows(hr, s.emp.id)).some((l) => l.id === adj.id));
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='ledger.delete' AND entity_id=?").get(String(s.emp.id)));
  // only an adjustment can be deleted
  assert.equal((await hr.c.post(`/api/employees/${s.emp.id}/ledger/${opening.id}/delete`, { note: "x" })).status, 409);
});

test("the yearly entitlement can be raised but never below 30 days (Art. 78)", async () => {
  const p = await makePerson(t.base, admin, { emp_no: "LS2", name_ar: "موظف ثان", join_date: "2022-05-01" }, "staff");
  const credit = (await rows(hr, p.emp.id)).find((l) => l.kind === "annual_credit");
  assert.ok(credit && credit.editable);
  const low = await hr.c.put(`/api/employees/${p.emp.id}/ledger/${credit.id}`, { days: 25, note: "x" });
  assert.equal(low.status, 400); assert.equal(low.data.error, "below_law");
  assert.equal((await hr.c.put(`/api/employees/${p.emp.id}/ledger/${credit.id}`, { days: 35, note: "Contract gives 35 days" })).status, 200);
});

test("rows of a request or calculated by the system can't be edited; who may edit", async () => {
  const lv = await s.c.post("/api/requests", { type: "annual", start: "2026-12-20", end: "2026-12-21" });
  assert.equal(lv.status, 201, JSON.stringify(lv.data));
  assert.equal((await mgr.c.post(`/api/requests/${lv.data.request.id}/approve`, {})).status, 200);
  const taken = (await rows(hr, s.emp.id)).find((l) => l.request_id === lv.data.request.id);
  assert.ok(taken && !taken.editable);
  assert.equal((await hr.c.put(`/api/employees/${s.emp.id}/ledger/${taken.id}`, { days: -1, note: "x" })).data.error, "not_editable");
  const acc = Number(t.db.prepare("INSERT INTO leave_ledger(employee_id,kind,minutes,leave_year_start,effective_date,note,created_at) VALUES(?,?,?,?,?,?,?)")
    .run(s.emp.id, "accrual", 2 * D, "2026-03-01", "2026-11-30", "2026-11", "2026-11-30T20:00:00Z").lastInsertRowid);
  assert.equal((await hr.c.put(`/api/employees/${s.emp.id}/ledger/${acc}`, { days: 1, note: "x" })).data.error, "not_editable");

  const opening = (await rows(hr, s.emp.id)).find((l) => l.kind === "opening");
  assert.equal((await s.c.put(`/api/employees/${s.emp.id}/ledger/${opening.id}`, { days: 50, note: "x" })).status, 403, "staff: no");
  assert.equal((await mgr.c.put(`/api/employees/${s.emp.id}/ledger/${opening.id}`, { days: 50, note: "x" })).status, 403, "manager: no");
  assert.equal((await s.c.get(`/api/employees/${s.emp.id}`)).data.ledger, undefined, "the history is for HR / Admin");
  const own = (await rows(hr, hr.emp.id)).find((l) => l.kind === "opening");
  assert.equal((await hr.c.put(`/api/employees/${hr.emp.id}/ledger/${own.id}`, { days: 50, note: "x" })).status, 403, "not on their own record");
  assert.equal((await admin.put(`/api/employees/${hr.emp.id}/ledger/${own.id}`, { days: 11, note: "Admin fixes HR's figure" })).status, 200);
  assert.equal((await hr.c.put(`/api/employees/${s.emp.id}/ledger/999999`, { days: 1, note: "x" })).status, 404);
});
