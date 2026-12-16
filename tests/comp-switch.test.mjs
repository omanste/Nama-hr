// Compensation on hold: Settings › Business trips & compensation › “Compensation choices” is off by default. Off: approving
// extra time and trips works as before (no compensation choice, no preference, no CEO step for pay); extra time reaches the
// Accounts report as approved hours; a trip's rest days are recorded for later. Requests already in the flow are settled as
// before and never come back; decisions already made are kept. On: the flow as built. Made-up people only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { fileForPerson } from "../server/requests.mjs";

let t, admin, hr, mgr, ceo, acc, s, dept;
const at = (day, clock = "09:00") => { t.app.ctx.fakeToday = day; t.app.ctx.fakeClock = clock; };
const det = (id) => JSON.parse(t.db.prepare("SELECT details FROM leave_requests WHERE id=?").get(id).details || "{}");
const ot = (day, end = "20:00", min = 180) => fileForPerson(t.app.ctx, s.emp, s.user.id, { type: "overtime", start_date: day, end_date: day, early_time: "17:00", end_time: end, minutes: min, reason: "تسليم" });
const otRows = async (month) => (await acc.c.get(`/api/reports/overtime?month=${month}`)).data.rows;
const sw = (on) => admin.put("/api/settings/trips", { comp_enabled: on });

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-01" });
  admin = await adminClient(t.base);
  dept = (await admin.post("/api/departments", { name_ar: "المشاريع", name_en: "Projects" })).data.department;
  hr = await makePerson(t.base, admin, { emp_no: "CH1", name_ar: "موارد", join_date: "2020-01-01" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "CM1", name_ar: "مدير", join_date: "2020-01-01" }, "manager");
  ceo = await makePerson(t.base, admin, { emp_no: "CC1", name_ar: "تنفيذي", join_date: "2020-01-01" }, "ceo");
  acc = await makePerson(t.base, admin, { emp_no: "CA1", name_ar: "محاسب", join_date: "2020-01-01" }, "accounts");
  await admin.put("/api/settings", { managers_approver_employee_id: ceo.emp.id });
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  s = await makePerson(t.base, admin, { emp_no: "CS1", name_ar: "موظف تجريبي", name_en: "Test Staff", join_date: "2020-01-01", department_id: dept.id, opening_days: 10 }, "staff");
});
after(async () => { await t.close(); });

test("the switch: off by default, Admin only, logged old → new; the forms are told", async () => {
  const v = (await hr.c.get("/api/settings/trips")).data;
  assert.equal(v.comp_enabled, false);
  assert.equal((await s.c.get("/api/trip-rules")).data.comp_on, false);
  assert.equal((await s.c.get("/api/me")).data.comp_on, false);
  assert.equal((await hr.c.put("/api/settings/trips", { comp_enabled: true })).status, 403, "HR views only");
  assert.equal((await admin.put("/api/settings/trips", { comp_enabled: "yes" })).data.field, "comp_enabled");
  const on = await sw(true);
  assert.equal(on.status, 200); assert.deepEqual(on.data.changed, ["comp_enabled"]);
  const h = (await hr.c.get("/api/settings/trips")).data.history[0];
  assert.deepEqual(h.before, { comp_enabled: false }); assert.deepEqual(h.after, { comp_enabled: true });
  assert.equal((await s.c.get("/api/me")).data.comp_on, true);
  await sw(false);
});

test("off: extra time is approved as before and reaches Accounts as approved hours", async () => {
  at("2026-11-10", "20:00");
  const o = ot("2026-11-10");
  assert.equal(det(o.id).comp, undefined, "no compensation on it");
  // the employee can't add a preference; approving asks no compensation (a choice sent is ignored)
  assert.equal((await s.c.post(`/api/requests/${o.id}/preference`, { choice: "pay" })).status, 409);
  const a = await mgr.c.post(`/api/requests/${o.id}/approve`, { end_time: "20:00", comp: { kind: "pay", amount: 99 } });
  assert.equal(a.status, 200); assert.equal(a.data.request.status, "approved");
  assert.equal(det(o.id).comp, undefined);
  assert.deepEqual((await hr.c.get("/api/comp/pending")).data.items, []);
  const row = (await otRows("2026-11")).find((x) => x.id === o.id);
  assert.ok(row, "in the overtime report"); assert.equal(row.approved_pay, null); assert.equal(row.minutes, 180);
});

test("off: a business trip as built (chain, allowance), no preference; its rest days are recorded for later", async () => {
  at("2026-11-01");
  const r = (await s.c.post("/api/requests", { type: "trip", start: "2026-11-03", end: "2026-11-09", country: "العراق", city: "بغداد", outside_oman: true, reason: "اجتماع",
    preference: { choice: "pay" } })).data.request;
  let d = det(r.id);
  assert.deepEqual(d.rest_days, ["2026-11-06", "2026-11-07"]);
  assert.equal(d.comp.needed, false); assert.equal(d.comp.stage, "none"); assert.equal(d.comp.on_hold, true); assert.equal(d.comp.pref, null);
  // manager → HR → CEO (outside Oman), as built
  assert.equal((await mgr.c.post(`/api/requests/${r.id}/approve`, {})).status, 200);
  assert.equal((await hr.c.post(`/api/requests/${r.id}/approve`, {})).status, 200);
  const last = await ceo.c.post(`/api/requests/${r.id}/approve`, {});
  assert.equal(last.data.request.status, "approved");
  d = det(r.id);
  assert.equal(d.comp.stage, "none"); assert.equal(d.allowance, 0, "no rates set here: the allowance is worked out as built");
  assert.deepEqual((await hr.c.get("/api/comp/pending")).data.items, []);
});

test("requests already in the flow are settled as before when it is off; decisions made are kept; on again doesn't bring them back", async () => {
  await sw(true);
  at("2026-12-01", "20:00");
  const waiting = ot("2026-12-01");             // waits for approval, with a preference
  await s.c.post(`/api/requests/${waiting.id}/preference`, { choice: "leave" });
  at("2026-12-02", "20:00");
  const toDecide = ot("2026-12-02");            // approved, waiting for HR's decision
  assert.equal((await mgr.c.post(`/api/requests/${toDecide.id}/approve`, { comp: { kind: "pay", amount: 20 } })).status, 200); // pay: HR proposes next
  at("2026-12-03", "20:00");
  const decided = ot("2026-12-03");             // decided: replacement leave
  await mgr.c.post(`/api/requests/${decided.id}/approve`, { comp: { kind: "leave", qty: 0.5 } });
  if (det(decided.id).comp.stage !== "final") await hr.c.post(`/api/requests/${decided.id}/comp`, { comp: { kind: "leave", qty: 0.5 } });
  assert.equal(det(decided.id).comp.stage, "final");
  assert.equal(det(toDecide.id).comp.stage, "decide");
  assert.ok((await hr.c.get("/api/comp/pending")).data.items.some((x) => x.id === toDecide.id));

  // switched off: the approved one waiting for a decision is settled as before and goes to Accounts as approved hours
  await sw(false);
  let d = det(toDecide.id);
  assert.equal(d.comp.needed, false); assert.equal(d.comp.held.reason, "switch_off"); assert.ok(d.comp.held.before.stage);
  assert.deepEqual((await hr.c.get("/api/comp/pending")).data.items, []);
  assert.equal((await hr.c.post(`/api/requests/${toDecide.id}/comp`, { comp: { kind: "pay", amount: 20 } })).status, 409);
  const rows = await otRows("2026-12");
  assert.ok(rows.some((x) => x.id === toDecide.id), "settled: in the report");
  assert.ok(!rows.some((x) => x.id === decided.id), "decided as replacement leave: stays out");
  assert.equal(det(decided.id).comp.final.kind, "leave", "the decision is kept");
  // the one waiting for approval: approved with no compensation choice, settled as before
  const a = await mgr.c.post(`/api/requests/${waiting.id}/approve`, { end_time: "20:00" });
  assert.equal(a.status, 200);
  assert.equal(det(waiting.id).comp.needed, false); assert.equal(det(waiting.id).comp.held.reason, "switch_off");
  assert.ok((await otRows("2026-12")).some((x) => x.id === waiting.id));

  // on again: new extra time gets compensation as built; the settled ones stay settled
  await sw(true);
  at("2026-12-04", "20:00");
  assert.equal(det(ot("2026-12-04").id).comp.needed, true);
  assert.equal(det(toDecide.id).comp.needed, false);
  assert.ok(!(await hr.c.get("/api/comp/pending")).data.items.some((x) => [toDecide.id, waiting.id].includes(x.id)));
  await sw(false);
});
