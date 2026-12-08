// Daily annual leave accrual (time travel): mid-month joiner pro-rated, a full year = 30 (leap year too), the 60-day cap
// with the excess sent to HR's review (forfeit / pay / exception), the warning at 55, a leaver stops at the last working
// day, approved unpaid days earn nothing, a second run adds nothing, missed days are caught up, the balance on a future
// date and the request check. Made-up people only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { runLeaveAccrual, accrualSettings } from "../server/accrual.mjs";
import { setSetting } from "../server/db.mjs";

const DAY = 480;
let t, admin, hr, mgr;
const run = (today) => { t.app.ctx.fakeToday = today; return runLeaveAccrual(t.app.ctx, today); };
const bal = (emp) => t.db.prepare("SELECT coalesce(sum(minutes),0) n FROM leave_ledger WHERE employee_id=?").get(emp.id).n / DAY;
const line = (emp, ym) => t.db.prepare("SELECT * FROM leave_ledger WHERE employee_id=? AND kind='accrual' AND note=?").get(emp.id, ym);
const rows = (emp) => t.db.prepare("SELECT * FROM leave_accrual WHERE employee_id=? ORDER BY date").all(emp.id);
const near = (a, b, eps = 1e-6, msg) => assert.ok(Math.abs(a - b) < eps, `${msg || ""} ${a} ≈ ${b}`);
const person = async (no, fields = {}, role) => makePerson(t.base, admin, { emp_no: no, name_ar: `موظف ${no}`, name_en: `Test ${no}`, ...fields }, role);

before(async () => {
  t = await boot({ FAKE_TODAY: "2025-01-01" });
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "AH1", name_ar: "موارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "AM1", name_ar: "مدير", name_en: "A Manager", join_date: "2020-01-01" }, "manager");
  // daily mode (the switch itself is tested in accrual-switch.test.mjs)
  setSetting(t.db, "leave_accrual", { ...accrualSettings(t.db), mode: "daily", switch_date: "2024-12-31" });
});
after(async () => { await t.close(); });

test("a new person in daily mode gets no yearly credit and earns from the join date; mid-month join is pro-rated", async () => {
  t.app.ctx.fakeToday = "2025-10-01";
  const p = await person("AJ1", { join_date: "2025-10-16" });
  assert.equal(t.db.prepare("SELECT count(*) n FROM leave_ledger WHERE employee_id=? AND kind='annual_credit'").get(p.emp.id).n, 0, "no 30 days in advance");
  assert.equal(t.db.prepare("SELECT accrual_from f FROM employees WHERE id=?").get(p.emp.id).f, "2025-10-16");
  run("2025-11-01");
  const oct = line(p.emp, "2025-10");
  near(oct.minutes / DAY, 1.3151, 1e-9, "16 days × 30/365");
  assert.equal(oct.effective_date, "2025-10-31");
  assert.equal(rows(p.emp).length, 16);
});

test("a full year adds up to exactly 30 days, in a normal and in a leap year; one line a month", async () => {
  const a = await person("AY1", { join_date: "2025-01-01" });
  const b = await person("AY2", { join_date: "2028-01-01" });
  run("2026-01-01");
  near(bal(a.emp), 30, 1e-9, "2025 (365 days)");
  assert.equal(t.db.prepare("SELECT count(*) n FROM leave_ledger WHERE employee_id=? AND kind='accrual'").get(a.emp.id).n, 12);
  near(line(a.emp, "2025-02").minutes / DAY, 2.3014, 1e-9, "28 days");
  near(line(a.emp, "2025-01").minutes / DAY, 2.5479, 1e-9, "31 days");
  run("2029-01-01");
  near(t.db.prepare("SELECT coalesce(sum(minutes),0) n FROM leave_ledger WHERE employee_id=? AND kind='accrual' AND note LIKE '2028-%'").get(b.emp.id).n / DAY, 30, 1e-9, "2028 (366 days)");
  near(line(b.emp, "2028-02").minutes / DAY, 29 * 30 / 366, 1e-4, "29 Feb counted");
});

test("running twice adds nothing; missed days are caught up", async () => {
  t.app.ctx.fakeToday = "2029-03-01";
  const p = await person("AR1", { join_date: "2029-03-01" });
  run("2029-03-05");
  const b1 = bal(p.emp);
  assert.deepEqual(run("2029-03-05").days >= 0, true);
  assert.equal(bal(p.emp), b1, "same day again: nothing more");
  assert.equal(rows(p.emp).length, 4);
  run("2029-03-20"); // the job did not run for two weeks
  assert.equal(rows(p.emp).length, 19, "1–19 March, each day once");
  near(bal(p.emp), 19 * 30 / 365, 1e-4);
  const dates = rows(p.emp).map((r) => r.date);
  assert.equal(new Set(dates).size, dates.length, "no day twice");
});

test("a leaver stops at the last working day", async () => {
  t.app.ctx.fakeToday = "2029-01-01";
  const p = await person("AL1", { join_date: "2029-01-01" });
  run("2029-02-01");
  t.db.prepare("UPDATE employees SET status='resigned', last_working_day='2029-02-10' WHERE id=?").run(p.emp.id);
  run("2029-04-01");
  const r = rows(p.emp);
  assert.equal(r[r.length - 1].date, "2029-02-10");
  near(bal(p.emp), 41 * 30 / 365, 1e-4);
});

test("approved unpaid leave days earn nothing (setting on); exempt staff still earn", async () => {
  t.app.ctx.fakeToday = "2029-05-01";
  const p = await person("AU1", { join_date: "2029-05-01", shift: 0 });
  t.db.prepare("INSERT INTO leave_requests(employee_id,type,start_date,end_date,minutes,status,created_at) VALUES(?,?,?,?,?,?,?)").run(p.emp.id, "unpaid", "2029-05-10", "2029-05-14", 5 * DAY, "approved", "2029-05-01T00:00:00Z");
  run("2029-06-01");
  const r = rows(p.emp);
  assert.equal(r.filter((x) => x.skip === "unpaid").length, 5);
  near(bal(p.emp), 26 * 30 / 365, 1e-4, "31 days − 5 unpaid");
});

test("the 60-day cap: earning stops at 60, the rest goes to ONE cap review; warning at 55; HR decides", async () => {
  t.app.ctx.fakeToday = "2029-06-30";
  const near55 = await person("AC1", { join_date: "2020-06-01", opening_days: 54.9 }, "staff");
  const at58 = await person("AC2", { join_date: "2020-06-01", opening_days: 58 }, "staff");
  const at59 = await person("AC3", { join_date: "2020-06-01", opening_days: 59 }, "staff");
  assert.equal(t.db.prepare("SELECT accrual_from f FROM employees WHERE id=?").get(at58.emp.id).f, "2029-07-01", "an opening balance: earning from the next day");
  run("2029-07-03");
  const warned = t.db.prepare("SELECT title_en FROM notifications WHERE user_id=?").all(near55.user.id).map((n) => n.title_en);
  assert.ok(warned.some((x) => /close to the 60-day limit/.test(x)), "the employee is warned at 55");
  assert.ok(t.db.prepare("SELECT title_en FROM notifications WHERE user_id=?").all(hr.user.id).some((n) => /leave balance is .* days/.test(n.title_en)), "and HR");
  run("2029-09-30");
  near(bal(at58.emp), 60, 1e-9, "never above 60");
  const rv = t.db.prepare("SELECT * FROM cap_reviews WHERE employee_id=? AND source='accrual'").all(at58.emp.id);
  assert.equal(rv.length, 1, "one review");
  near(rv[0].excess / DAY, 91 * 30 / 365 - 2, 1e-4, "the excess is everything earned over the cap");
  run("2029-10-10");
  assert.equal(t.db.prepare("SELECT count(*) n FROM cap_reviews WHERE employee_id=? AND source='accrual'").get(at58.emp.id).n, 1, "still one review");
  assert.ok(t.db.prepare("SELECT excess FROM cap_reviews WHERE id=?").get(rv[0].id).excess > rv[0].excess, "the excess grows");
  assert.ok(t.db.prepare("SELECT title_en FROM notifications WHERE user_id=?").all(at58.user.id).some((n) => /reached the 60-day limit/.test(n.title_en)));

  // HR's review: pay (recorded, balance unchanged) and keep as an exception (added above the cap)
  const list = (await hr.c.get("/api/cap-reviews?status=pending")).data.items;
  const r58 = list.find((x) => x.employee_id === at58.emp.id), r59 = list.find((x) => x.employee_id === at59.emp.id);
  assert.equal(r58.source, "accrual");
  assert.equal((await hr.c.post(`/api/cap-reviews/${r58.id}`, { decision: "pay", reason: "Paid with the October salary" })).status, 200);
  assert.equal(t.db.prepare("SELECT status FROM cap_reviews WHERE id=?").get(r58.id).status, "paid");
  near(bal(at58.emp), 60, 1e-9, "paying the excess does not touch the balance");
  const ex = t.db.prepare("SELECT excess FROM cap_reviews WHERE id=?").get(r59.id).excess;
  assert.equal((await hr.c.post(`/api/cap-reviews/${r59.id}`, { decision: "keep", reason: "Project work" })).status, 200);
  near(bal(at59.emp), 60 + ex / DAY, 1e-6, "an exception adds the excess");
  assert.equal(t.db.prepare("SELECT count(*) n FROM leave_ledger WHERE employee_id=? AND kind='cap_exception'").get(at59.emp.id).n, 1);
  assert.equal((await hr.c.post(`/api/cap-reviews/${r59.id}`, { decision: "bad", reason: "x" })).status, 400);
  // staff can't decide
  assert.equal((await at58.c.post(`/api/cap-reviews/${r58.id}`, { decision: "keep", reason: "x" })).status, 403);
});

test("the balance on a future date counts the days still to be earned; the request check uses the start date", async () => {
  t.app.ctx.fakeToday = "2029-11-01";
  // joined in May (past the 6-month rule), an opening balance of 0: earning from tomorrow
  const p = await person("AP1", { join_date: "2029-05-01", opening_days: 0, manager_employee_id: mgr.emp.id }, "staff");
  run("2029-11-01");
  const now = (await p.c.get(`/api/employees/${p.emp.id}/balance`)).data;
  assert.equal(now.balance, 0);
  const later = (await p.c.get(`/api/employees/${p.emp.id}/balance?date=2030-01-15`)).data;
  near(later.balance / DAY, 74 * 30 / 365, 1e-4, "2 Nov → 14 Jan");
  assert.equal(later.usable, 6 * DAY, "whole days only by default");
  // a request now for 5 days in mid-January passes; the same 5 days next week don't
  const early = await p.c.post("/api/requests", { type: "annual", start: "2029-11-08", end: "2029-11-12", reason: "x" });
  assert.equal(early.status, 409, JSON.stringify(early.data)); assert.match(early.data.error.message || JSON.stringify(early.data), /balance|Balance/);
  const ok = await p.c.post("/api/requests", { type: "annual", start: "2030-01-15", end: "2030-01-17", reason: "x" });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  // the profile shows the figures, never the balance history
  const me = (await p.c.get(`/api/employees/${p.emp.id}`)).data;
  assert.equal(me.leave.accrual.mode, "daily");
  assert.equal(me.ledger, undefined);
});

test("settings: limits are checked; the mode can't be changed from Settings", async () => {
  assert.equal((await admin.put("/api/settings", { leave_accrual: { cap_days: 20 } })).status, 400, "cap below the yearly days");
  assert.equal((await admin.put("/api/settings", { leave_accrual: { warn_days: 70 } })).status, 400, "warning above the cap");
  assert.equal((await admin.put("/api/settings", { leave_accrual: { mode: "yearly" } })).status, 400, "the mode only changes through the switch");
  const okS = await admin.put("/api/settings", { leave_accrual: { request_step: "half" } });
  assert.equal(okS.status, 200, JSON.stringify(okS.data));
  const s = accrualSettings(t.db);
  assert.equal(s.mode, "daily"); assert.equal(s.request_step, "half");
  assert.equal((await hr.c.put("/api/settings", { leave_accrual: { cap_days: 90 } })).status, 403);
});
