// Exempt from attendance (a shift option only HR / Admin set), the manager's reminder before an approved leave starts,
// and the managers' team calendar ("On leave now", direct reports and the departments they head). Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { runReminders } from "../server/checkin.mjs";
import { runLeaveReminders } from "../server/leave-remind.mjs";

let t, admin, hr, mgr, head, mgr2, s, s2, s3, ops, other, sales;
const at = (day, clock = "08:00") => { t.app.ctx.fakeToday = day; t.app.ctx.fakeClock = clock; };
const notes = (p, re) => t.db.prepare("SELECT title_en, body_en, body_ar, link FROM notifications WHERE user_id=? ORDER BY id").all(p.user.id).filter((n) => re.test(n.title_en));
const ask = async (p, body) => { const r = await p.c.post("/api/requests", body); if (r.status !== 201) throw new Error(JSON.stringify(r.data)); return r.data.request; };
const approve = async (p, id) => { const r = await p.c.post(`/api/requests/${id}/approve`, {}); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.request; };
const REMIND = /^Reminder: .* starts /;

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-20" });
  admin = await adminClient(t.base);
  sales = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  ops = (await admin.post("/api/departments", { name_ar: "العمليات", name_en: "Operations" })).data.department;
  hr = await makePerson(t.base, admin, { emp_no: "XH1", name_ar: "موارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "XM1", name_ar: "مدير", name_en: "Sales Manager", join_date: "2020-01-01" }, "manager");
  mgr2 = await makePerson(t.base, admin, { emp_no: "XM2", name_ar: "مدير آخر", name_en: "Ops Manager", join_date: "2020-01-01" }, "manager");
  head = await makePerson(t.base, admin, { emp_no: "XD1", name_ar: "رئيس القسم", name_en: "Sales Head", join_date: "2020-01-01", department_id: sales.id }, "staff");
  await admin.put(`/api/departments/${sales.id}`, { approver_employee_id: mgr.emp.id, head_employee_id: head.emp.id, head_team: 0 });
  await admin.put(`/api/departments/${ops.id}`, { approver_employee_id: mgr2.emp.id });
  const P = (no, name, dept) => ({ emp_no: no, name_ar: name, name_en: `Test ${no}`, join_date: "2020-01-01", department_id: dept, manager_employee_id: dept === sales.id ? mgr.emp.id : mgr2.emp.id, opening_days: 30 });
  s = await makePerson(t.base, admin, { ...P("XS1", "موظف معفي", sales.id), att_mode: "online" }, "staff");
  s2 = await makePerson(t.base, admin, P("XS2", "موظف ثان", sales.id), "staff");
  s3 = await makePerson(t.base, admin, P("XS3", "موظف ثالث", sales.id), "staff");
  other = await makePerson(t.base, admin, P("XO1", "موظف العمليات", ops.id), "staff");
});
after(async () => { await t.close(); });

test("Exempt from attendance: only HR or Admin set or remove it (others 403); applies from today; switching back from the next day", async () => {
  at("2026-12-08");
  const bad = await mgr.c.put(`/api/employees/${s.emp.id}`, { shift: 0 });
  assert.equal(bad.status, 403, "a manager can't set it");
  const bad2 = await s.c.put(`/api/employees/${s.emp.id}`, { shift: 0 });
  assert.ok([403].includes(bad2.status), "nor the person");
  const ok = await hr.c.put(`/api/employees/${s.emp.id}`, { shift: 0 });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const hist = t.db.prepare("SELECT shift, from_date FROM shift_history WHERE employee_id=? ORDER BY id DESC").get(s.emp.id);
  assert.deepEqual({ ...hist }, { shift: 0, from_date: "2026-12-08" }, "kept in the shift history, from today");
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='employee.shift' AND entity_id=?").get(String(s.emp.id)), "audited");
  // once exempt, a manager can't change their shift either
  assert.equal((await mgr.c.put(`/api/employees/${s.emp.id}`, { shift: 6 })).status, 403);
  assert.equal((await s.c.get("/api/me")).data.attendanceExempt, true);
});

test("an exempt person: no check-in button, no reminders, no manager alert, no late / absent; fingerprint punches still shown", async () => {
  at("2026-12-08", "13:00");
  const st = (await s.c.get("/api/attendance/checkin/today")).data;
  assert.deepEqual(st, { enabled: false, why: "exempt" }, "no check-in");
  for (const m of [30, 60, 90, 120, 150, 180, 240, 600, 1439]) runReminders(t.app.ctx, "2026-12-08", 9 * 60 + m > 1439 ? 1439 : 9 * 60 + m);
  assert.equal(t.db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND title_en LIKE '%check%'").get(s.user.id).n, 0, "no check-in / check-out reminders");
  assert.equal(notes(mgr, /has not checked in/).filter((n) => /موظف معفي/.test(n.title_en + n.body_ar)).length, 0, "the manager isn't told");
  assert.ok(!t.db.prepare("SELECT 1 FROM att_reminders WHERE employee_id=? AND kind='closed'").get(s.emp.id), "the day isn't closed");
  // a fingerprint punch at 11:40 (late for any shift) is kept and shown, but judged "Exempt"
  t.db.prepare("INSERT INTO att_devices(machine_no, machine_name, employee_id) VALUES('901','EXEMPT TEST',?)").run(s.emp.id);
  t.db.prepare("INSERT INTO att_punches(machine_no, at) VALUES('901','2026-12-08 11:40:00')").run();
  const day = (await hr.c.get(`/api/attendance/employee/${s.emp.id}?month=2026-12`)).data.days.find((x) => x.date === "2026-12-08");
  assert.equal(day.status, "exempt");
  assert.equal(day.in, 11 * 60 + 40, "the punch is shown");
  assert.ok(!day.late, "no late"); assert.ok(!day.early, "no early");
  const before = (await hr.c.get(`/api/attendance/employee/${s.emp.id}?month=2026-12`)).data.days.find((x) => x.date === "2026-12-07");
  assert.notEqual(before.status, "exempt", "the days before stay as they were");
  // reports: shown as Exempt, counted apart, not in compliance
  const rep = (await hr.c.get("/api/attendance/report?from=2026-12-08&to=2026-12-08")).data;
  const row = rep.people.find((p) => p.employee.id === s.emp.id);
  assert.ok(row && row.exempt && row.exemptAll, "Exempt in the report");
  const dep = rep.departments.find((d) => d.id === sales.id || d.name_en === "Sales");
  assert.equal(dep.exemptStaff, 1); assert.ok(!row.absent && !row.late);
  const mon = (await hr.c.get("/api/attendance/monthly?month=2026-12")).data;
  const mrow = mon.people.find((p) => p.employee.id === s.emp.id);
  assert.equal(mrow.summary.exempt, 1, "the exempt day counted on the monthly sheet");
  assert.equal(mrow.days.find((x) => x.date === "2026-12-08").status, "exempt");
  // "Where is everyone now"
  const me = (await hr.c.get("/api/staff-list")).data.items.find((e) => e.id === s.emp.id);
  assert.equal(me.now.code, "exempt");
});

test("switching back to a shift applies from the next day", async () => {
  at("2026-12-08");
  assert.equal((await admin.put(`/api/employees/${s.emp.id}`, { shift: 5 })).status, 200);
  assert.equal(t.db.prepare("SELECT from_date FROM shift_history WHERE employee_id=? ORDER BY id DESC").get(s.emp.id).from_date, "2026-12-09");
  assert.equal((await s.c.get("/api/attendance/checkin/today")).data.why, "exempt", "still exempt today");
  at("2026-12-09");
  assert.notEqual((await s.c.get("/api/attendance/checkin/today")).data.why, "exempt", "tomorrow under attendance again");
});

test("leave reminder: 5 days ahead → the manager and the department head are reminded 2 days before (once); approved 1 day before → at once; cancelled → none", async () => {
  at("2026-12-08");
  const r = await ask(s2, { type: "annual", start: "2026-12-13", end: "2026-12-17", reason: "سفر" });
  await approve(mgr, r.id);
  assert.equal(notes(mgr, REMIND).length, 0, "not yet: 5 days ahead");
  runLeaveReminders(t.app.ctx, "2026-12-10");
  assert.equal(notes(mgr, REMIND).length, 0, "3 days before: not yet");
  runLeaveReminders(t.app.ctx, "2026-12-11");
  const m = notes(mgr, REMIND), h = notes(head, REMIND);
  assert.equal(m.length, 1, "the direct manager"); assert.equal(h.length, 1, "the department head");
  assert.equal(m[0].body_en, "Test XS2 starts Annual leave on 13/12/2026 for 5 days (until 17/12/2026)");
  assert.equal(m[0].body_ar, "موظف ثان سيبدأ إجازة سنوية يوم 13/12/2026 لمدة 5 أيام (حتى 17/12/2026)");
  assert.equal(m[0].link, `#/leave/${r.id}`);
  assert.equal(notes(s2, REMIND).length, 0, "not the person");
  runLeaveReminders(t.app.ctx, "2026-12-12");
  assert.equal(notes(mgr, REMIND).length, 1, "once only");

  // approved the day before it starts: sent on approval
  at("2026-11-20");
  const late = await ask(s3, { type: "annual", start: "2026-12-09", end: "2026-12-09", reason: "موعد" });
  at("2026-12-08");
  await approve(mgr, late.id);
  const now = notes(mgr, REMIND).filter((n) => n.link === `#/leave/${late.id}`);
  assert.equal(now.length, 1, "at once");
  assert.match(now[0].body_en, /for 1 day \(until 09\/12\/2026\)/);

  // cancelled before the reminder: nothing
  const c = await ask(s3, { type: "annual", start: "2026-12-20", end: "2026-12-21", reason: "x" });
  await approve(mgr, c.id);
  assert.equal((await mgr.c.post(`/api/requests/${c.id}/cancel`, {})).status, 200);
  runLeaveReminders(t.app.ctx, "2026-12-18");
  runLeaveReminders(t.app.ctx, "2026-12-19");
  assert.equal(notes(mgr, REMIND).filter((n) => n.link === `#/leave/${c.id}`).length, 0, "cancelled: no reminder");
  // a setting: 0 days → only on the day it starts
  await admin.put("/api/settings", { leave_remind_days: 0 });
  assert.equal((await admin.put("/api/settings", { leave_remind_days: 99 })).status, 400);
  const d0 = await ask(s2, { type: "annual", start: "2026-12-27", end: "2026-12-27", reason: "x" });
  await approve(mgr, d0.id);
  runLeaveReminders(t.app.ctx, "2026-12-26");
  assert.equal(notes(mgr, REMIND).filter((n) => n.link === `#/leave/${d0.id}`).length, 0);
  runLeaveReminders(t.app.ctx, "2026-12-27");
  assert.equal(notes(mgr, REMIND).filter((n) => n.link === `#/leave/${d0.id}`).length, 1);
  await admin.put("/api/settings", { leave_remind_days: 2 });
});

test("team calendar: the manager and the department head see their team's leave and On leave now; another department's manager doesn't; staff unchanged", async () => {
  at("2026-11-20");
  const away = await ask(s, { type: "annual", start: "2026-12-07", end: "2026-12-10", reason: "سفر" });
  await approve(mgr, away.id);
  const pend = await ask(s2, { type: "annual", start: "2026-12-22", end: "2026-12-23", reason: "x" });
  const own = await ask(other, { type: "annual", start: "2026-12-15", end: "2026-12-15", reason: "x" });
  at("2026-12-08");
  const cal = async (p, q = "month=2026-12") => (await p.c.get(`/api/calendar?${q}`)).data;

  const M = await cal(mgr);
  assert.equal(M.team, true);
  assert.ok(M.items.some((r) => r.id === away.id && r.days === 4 && r.dept_en === "Sales"), "team leave with its days and department");
  assert.ok(M.items.some((r) => r.id === pend.id && r.status === "pending"), "pending leave too (the screen filters it)");
  assert.ok(!M.items.some((r) => r.id === own.id), "not another department's");
  const n = M.now.find((r) => r.id === away.id);
  assert.ok(n, "On leave now");
  assert.equal(n.returns_on, "2026-12-13", "back on Sunday (after the weekend)");

  const H = await cal(head);
  assert.equal(H.team, true, "the department head (even without approving)");
  assert.ok(H.now.some((r) => r.id === away.id));

  const O = await cal(mgr2);
  assert.ok(!O.items.some((r) => r.employee_id === s.emp.id || r.employee_id === s2.emp.id), "another department's manager doesn't see Sales");
  assert.ok(!O.now.some((r) => r.id === away.id));
  assert.ok(O.items.some((r) => r.id === own.id), "but sees their own team");

  const S = await cal(s2);
  assert.equal(S.team, false); assert.equal(S.now, null, "staff: no team section");
  assert.ok(S.items.every((r) => r.employee_id === s2.emp.id), "staff: only their own leave, as before");

  const R = await cal(hr);
  assert.ok(R.items.some((r) => r.id === own.id) && R.items.some((r) => r.id === away.id), "HR sees everyone");

  // the week view
  const W = await cal(mgr, "month=2026-12&from=2026-12-06&to=2026-12-12");
  assert.equal(W.from, "2026-12-06"); assert.ok(W.items.some((r) => r.id === away.id));
  assert.equal((await mgr.c.get("/api/calendar?month=2026-12&from=2026-12-01&to=2027-03-01")).status, 400);
});
