// The switch from the yearly credit to daily accrual: the preview (joined this year → recalculated from the join date,
// joined before → balance kept and earning from the next anniversary, no join date → listed), HR confirms the older
// staff's balances, only Admin applies (after every confirmation, a backup first, once). The balance history stays with
// HR and Admin. Leave balances report with "as of" a future date. Made-up people only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { runLeaveAccrual, isDaily } from "../server/accrual.mjs";
import { postLedger } from "../server/ledger.mjs";
import { setSetting } from "../server/db.mjs";
import { accrualSettings } from "../server/accrual.mjs";

const DAY = 480;
let t, admin, hr, mgr, acc, A, B, C, D;
const bal = (emp) => t.db.prepare("SELECT coalesce(sum(minutes),0) n FROM leave_ledger WHERE employee_id=?").get(emp.id).n / DAY;
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) < eps, `${msg || ""} ${a} ≈ ${b}`);
const run = (today) => { t.app.ctx.fakeToday = today; return runLeaveAccrual(t.app.ctx, today); };

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-03-10" });
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "SH1", name_ar: "موارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "SM1", name_ar: "مدير", name_en: "A Manager", join_date: "2020-01-01" }, "manager");
  acc = await makePerson(t.base, admin, { emp_no: "SA1", name_ar: "محاسب", name_en: "Accounts Person", join_date: "2020-01-01" }, "accounts");
  // joined this year: 30 days credited in advance (the yearly rule), 5 already taken
  A = await makePerson(t.base, admin, { emp_no: "SX1", name_ar: "موظف جديد", name_en: "New Joiner", join_date: "2026-03-10", manager_employee_id: mgr.emp.id }, "staff");
  postLedger(t.db, A.emp, { kind: "annual_leave", minutes: -5 * DAY, date: "2026-09-10", note: "test" });
  t.app.ctx.fakeToday = "2026-12-08";
  B = await makePerson(t.base, admin, { emp_no: "SX2", name_ar: "موظف قديم", name_en: "Earlier Staff", join_date: "2020-05-20", opening_days: 40, manager_employee_id: mgr.emp.id }, "staff");
  C = await makePerson(t.base, admin, { emp_no: "SX3", name_ar: "بلا تاريخ", name_en: "No Join Date" });
  D = await makePerson(t.base, admin, { emp_no: "SX4", name_ar: "رصيد كبير", name_en: "Big Balance", join_date: "2021-01-15", opening_days: 58 });
});
after(async () => { await t.close(); });

test("the preview: three groups, the new balance for this year's joiners, earning dates, reaching 60", async () => {
  assert.equal((await A.c.get("/api/accrual/preview")).status, 403, "staff can't see it");
  assert.equal((await mgr.c.get("/api/accrual/preview")).status, 403);
  assert.equal((await hr.c.get("/api/accrual/preview?date=2026-12-01")).status, 400, "not in the past");
  const pv = (await hr.c.get("/api/accrual/preview?date=2026-12-09")).data;
  const row = (p) => pv.rows.find((r) => r.employee.id === p.emp.id);
  assert.equal(pv.date, "2026-12-09");
  const a = row(A);
  assert.equal(a.group, "this_year");
  near(a.current / DAY, 25, 1e-9);
  // 10 Mar → 9 Dec = 275 days × 30/365, minus the 30 given in advance, minus the 5 taken
  near(a.newBalance / DAY, 275 * 30 / 365 - 5, 1e-6, "recalculated");
  near(a.diff / DAY, 275 * 30 / 365 - 30, 1e-6);
  assert.equal(a.from, "2026-12-10");
  const b = row(B);
  assert.equal(b.group, "before"); assert.equal(b.newBalance, b.current); assert.equal(b.diff, 0);
  assert.equal(b.from, "2027-05-20", "the next join anniversary");
  assert.equal(row(C).group, "no_join"); assert.equal(row(C).from, null);
  const d = row(D);
  assert.equal(d.from, "2027-01-15"); assert.equal(d.reaches, true, "58 → reaches 60");
  assert.equal(b.reaches, false);
  assert.equal(pv.ready, false); assert.ok(pv.toConfirm >= 2);
});

test("apply: Admin only, after HR confirms every older balance; a backup first; balances kept; once only", async () => {
  assert.equal((await hr.c.post("/api/accrual/apply", { date: "2026-12-09" })).status, 403, "HR can't apply");
  assert.equal((await admin.post("/api/accrual/apply", { date: "2026-12-09" })).status, 409, "not confirmed yet");
  assert.equal((await A.c.post("/api/accrual/confirm", { ids: [B.emp.id] })).status, 403, "staff can't confirm");
  // HR corrects one balance with a reason (logged in the balance history), then confirms everyone
  assert.equal((await hr.c.post(`/api/employees/${B.emp.id}/adjust`, { minutes: 2 * DAY, note: "Checked before the switch: 2 days missing" })).status, 200);
  const before = (await hr.c.get("/api/accrual/preview?date=2026-12-09")).data;
  const ids = before.rows.filter((r) => r.group === "before").map((r) => r.employee.id);
  assert.equal((await hr.c.post("/api/accrual/confirm", { ids, note: "Checked" })).status, 200);
  assert.ok(t.db.prepare("SELECT count(*) n FROM audit_log WHERE action='accrual.confirm'").get().n >= 1, "logged");
  assert.equal((await hr.c.get("/api/accrual/preview?date=2026-12-09")).data.ready, true);

  const balB = bal(B.emp), balD = bal(D.emp);
  const r = await admin.post("/api/accrual/apply", { date: "2026-12-09" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.backup, "a backup was taken");
  assert.ok(fs.existsSync(path.join(t.app.ctx.dataDir, "hr-backups")), "into the backups folder");
  assert.deepEqual({ ...r.data.summary }, { this_year: 1, before: before.rows.filter((x) => x.group === "before").length, no_join: 1 });
  assert.equal(isDaily(t.db), true);
  assert.ok(t.db.prepare("SELECT count(*) n FROM audit_log WHERE action='accrual.switch'").get().n === 1);
  assert.equal(bal(B.emp), balB, "older staff: unchanged on the switch day");
  assert.equal(bal(D.emp), balD);
  assert.equal((await admin.post("/api/accrual/apply", { date: "2026-12-09" })).status, 409, "not twice");
  assert.equal((await hr.c.post("/api/accrual/confirm", { ids })).status, 409, "nothing more to confirm");

  // this year's joiner ends the switch day on the preview's new balance
  run("2026-12-10");
  near(bal(A.emp), 275 * 30 / 365 - 5, 1e-3, "the recalculated balance");
  assert.equal(t.db.prepare("SELECT count(*) n FROM leave_ledger WHERE employee_id=? AND kind='accrual_reset'").get(A.emp.id).n, 1);
  assert.equal(bal(B.emp), balB, "B is still in the year already credited");
  // B starts earning at the anniversary; no more yearly credits for anyone
  run("2027-05-22");
  const first = t.db.prepare("SELECT min(date) d FROM leave_accrual WHERE employee_id=?").get(B.emp.id).d;
  assert.equal(first, "2027-05-20");
  near(bal(B.emp), balB + 2 * 30 / 365, 1e-4);
  assert.equal(t.db.prepare("SELECT count(*) n FROM leave_ledger WHERE kind='annual_credit' AND effective_date>'2026-12-09'").get().n, 0);
  assert.equal(t.db.prepare("SELECT count(*) n FROM leave_accrual WHERE employee_id=?").get(C.emp.id).n, 0, "no join date: nothing yet");
  // HR enters C's join date: earning starts from the next day
  assert.equal((await hr.c.put(`/api/employees/${C.emp.id}`, { join_date: "2019-02-01" })).status, 200);
  assert.equal(t.db.prepare("SELECT accrual_from f FROM employees WHERE id=?").get(C.emp.id).f, "2027-05-23");
});

test("the balance history stays with HR and Admin; staff and managers see only the figures", async () => {
  const own = (await A.c.get(`/api/employees/${A.emp.id}`)).data;
  assert.equal(own.ledger, undefined, "not for the person");
  assert.equal(own.leave.accrual.mode, "daily");
  assert.ok(own.leave.accrual.accruedThisYear >= 0);
  const team = await mgr.c.get(`/api/employees/${A.emp.id}`);
  if (team.status === 200) assert.equal(team.data.ledger, undefined, "not for the manager");
  const mine = (await mgr.c.get(`/api/employees/${mgr.emp.id}`)).data;
  assert.equal(mine.ledger, undefined);
  assert.ok(Array.isArray((await hr.c.get(`/api/employees/${A.emp.id}`)).data.ledger), "HR sees it");
  assert.ok((await admin.get(`/api/employees/${A.emp.id}`)).data.ledger.some((l) => l.kind === "accrual"), "Admin too, with the monthly lines");
});

test("leave balances report: HR, Admin, Accounts; a future date adds what will be earned", async () => {
  assert.equal((await A.c.get("/api/leave-balances")).status, 403);
  assert.equal((await mgr.c.get("/api/leave-balances")).status, 403);
  const now = (await acc.c.get("/api/leave-balances")).data;
  assert.equal(now.mode, "daily");
  const later = (await hr.c.get("/api/leave-balances?as_of=2027-08-01")).data;
  const a0 = now.items.find((x) => x.employee.id === A.emp.id), a1 = later.items.find((x) => x.employee.id === A.emp.id);
  near((a1.balance - a0.balance) / DAY, 71 * 30 / 365, 1e-3, "22 May → 31 Jul");
  assert.equal(a0.taken, 0, "nothing taken in 2027");
  near((a1.accrued - a0.accrued) / DAY, 71 * 30 / 365, 1e-3, "accrued this year includes the days to come");
  const d = now.items.find((x) => x.employee.id === D.emp.id);
  assert.ok(d.balance <= 60 * DAY + 1e-6, "never above the cap");
});

test("over cap (display only): the days in the balance above the cap, plus the days held back by the cap after the switch", async () => {
  // daily: a balance above the cap (made-up opening adjustment) and days held back by the cap (pending accrual reviews)
  postLedger(t.db, B.emp, { kind: "adjustment", minutes: 80 * DAY, date: t.app.ctx.fakeToday, note: "test: over the cap" });
  const held = t.db.prepare("SELECT coalesce(sum(excess),0) n FROM cap_reviews WHERE employee_id=? AND status='pending' AND source='accrual'");
  t.db.prepare("INSERT INTO cap_reviews(employee_id,year_start,excess,created_at,source) VALUES(?,?,?,?,'accrual')").run(B.emp.id, t.app.ctx.fakeToday, 3 * DAY, new Date().toISOString());
  const before = bal(B.emp);
  let b = (await hr.c.get("/api/leave-balances")).data.items.find((x) => x.employee.id === B.emp.id);
  near(b.over_balance / DAY, Math.max(0, b.balance / DAY - 60), 1e-6, "balance − cap");
  assert.ok(b.over_balance > 0);
  near(b.over_held / DAY, held.get(B.emp.id).n / DAY, 1e-6, "held = pending cap reviews");
  near(b.over, b.over_balance + b.over_held, 1e-6, "the total");
  assert.equal(bal(B.emp), before, "nothing deducted");
  // the yearly mode: only the days in the balance above the cap (106 − 60 = 46)
  setSetting(t.db, "leave_accrual", { ...accrualSettings(t.db), mode: "yearly" });
  postLedger(t.db, C.emp, { kind: "adjustment", minutes: 106 * DAY - bal(C.emp) * DAY, date: t.app.ctx.fakeToday, note: "test: 106 days" });
  const r = (await hr.c.get("/api/leave-balances")).data;
  const c = r.items.find((x) => x.employee.id === C.emp.id);
  near(c.over / DAY, 46, 1e-6, "106 − 60"); assert.equal(c.over_held, 0);
  b = r.items.find((x) => x.employee.id === B.emp.id);
  near(b.over, b.over_balance, 1e-6, "no held days in the yearly mode");
  assert.equal(bal(C.emp), 106, "nothing deducted");
});
