// Shift 8 "Fully flexible": no start time and no lateness — the day is judged on the hours only (work hours + break from
// the arrival, 9 hours by default); fewer → "Short hours"; approved permission time counts; Ramadan uses the Ramadan hours;
// a missing check-out stays a missing punch; a check-in outside the safety window is flagged; only HR and Admin give or
// remove it; reports show short hours instead of late / early. Made-up people only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { runReminders } from "../server/checkin.mjs";
import { computeDay, summarize } from "../server/attendance.mjs";

const OFFICE = { lat: 23.588, lng: 58.3829 };
const jpg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
let t, admin, hr, mgr, s, other, ins;
const ci = (p, kind) => p.c.upload(`/api/attendance/checkin?kind=${kind}&lat=${OFFICE.lat}&lng=${OFFICE.lng}&acc=10&device=d1`, jpg, "image/jpeg");
const at = (day, clock) => { t.app.ctx.fakeToday = day; t.app.ctx.fakeClock = clock; };
const punch = (p, date, a, b) => { ins.run(p.emp.id, "in", `${date} ${a}`, `${date}T00:00:00Z`); if (b) ins.run(p.emp.id, "out", `${date} ${b}`, `${date}T00:00:01Z`); };
const sheet = async (p) => (await hr.c.get(`/api/attendance/employee/${p.emp.id}?month=2026-12`)).data;
const day = (d, iso) => d.days.find((x) => x.date === iso);
const notes = (p) => t.db.prepare("SELECT title_en FROM notifications WHERE user_id=? ORDER BY id").all(p.user.id).map((n) => n.title_en);

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-30", FLEX_DEFAULT: "on" });
  admin = await adminClient(t.base);
  await admin.put("/api/settings", { att_sites: [{ name_ar: "المكتب", name_en: "Office", lat: OFFICE.lat, lng: OFFICE.lng, radius_m: 200 }] });
  const d = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  hr = await makePerson(t.base, admin, { emp_no: "FH1", name_ar: "موارد", name_en: "Test HR", join_date: "2020-01-01" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "FM1", name_ar: "مدير", name_en: "Test Manager", join_date: "2020-01-01", department_id: d.id }, "manager");
  await admin.put(`/api/departments/${d.id}`, { approver_employee_id: mgr.emp.id });
  s = await makePerson(t.base, admin, { emp_no: "FS1", name_ar: "موظف مرن كامل", name_en: "Hours Staff", join_date: "2020-01-01", department_id: d.id, manager_employee_id: mgr.emp.id, att_mode: "online" }, "staff");
  other = await makePerson(t.base, admin, { emp_no: "FS2", name_ar: "زميل", name_en: "Flex Colleague", join_date: "2020-01-01", department_id: d.id, manager_employee_id: mgr.emp.id, att_mode: "online" }, "staff");
  for (const p of [s, other]) await p.c.post("/api/attendance/checkin/consent", {});
  ins = t.db.prepare("INSERT INTO att_checkins(employee_id,kind,at,lat,lng,outside,created_at,source) VALUES(?,?,?,0,0,0,?,'online')");
});
after(async () => { await t.close(); });

test("Settings › Shifts: shift 8 with 8 work hours + 60 min break and a 06:00–22:00 window; Admin edits it, the window is checked", async () => {
  const sh = (await admin.get("/api/settings")).data.shifts;
  assert.equal(sh[8].kind, "hours_only");
  assert.deepEqual([sh[8].work_hours, sh[8].break_min, sh[8].window_from, sh[8].window_to], [8, 60, "06:00", "22:00"]);
  assert.equal((await admin.put("/api/settings", { shifts: { 8: { window_from: "22:00", window_to: "06:00" } } })).status, 400, "the window must end after it starts");
  assert.equal((await admin.put("/api/settings", { shifts: { 8: { window_from: "6am" } } })).status, 400);
  assert.equal((await hr.c.put("/api/settings", { shifts: { 8: { work_hours: 7 } } })).status, 403);
  assert.equal((await admin.put("/api/settings", { shifts: { 8: { work_hours: 8, break_min: 60, window_from: "06:00", window_to: "22:00" } } })).status, 200);
  const again = (await admin.get("/api/settings")).data.shifts;
  assert.equal(again[5].flex_to, "09:15", "the other shifts are kept");
});

test("only HR and Admin give or remove the shift: a manager is refused (403); it applies from the next day, in shift_history and the audit log", async () => {
  assert.equal((await mgr.c.put(`/api/employees/${s.emp.id}`, { shift: 8 })).status, 403);
  assert.equal((await s.c.put(`/api/employees/${s.emp.id}`, { shift: 8 })).status, 403);
  assert.equal((await hr.c.put(`/api/employees/${s.emp.id}`, { shift: 8 })).status, 200);
  assert.ok(t.db.prepare("SELECT 1 FROM shift_history WHERE employee_id=? AND shift=8 AND from_date='2026-12-01'").get(s.emp.id));
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='employee.shift' AND entity_id=? AND after LIKE '%\"shift\":8%' AND after LIKE '%2026-12-01%'").get(String(s.emp.id)));
  // Admin can give it too (and take it away again)
  assert.equal((await admin.put(`/api/employees/${other.emp.id}`, { shift: 8 })).status, 200);
  assert.equal((await admin.put(`/api/employees/${other.emp.id}`, { shift: 5 })).status, 200);
  // the profile page: the shift today, and the change waiting for tomorrow
  const p = (await hr.c.get(`/api/employees/${s.emp.id}`)).data;
  assert.equal(p.shiftNext.shift, 8);
});

test("no lateness ever: in 11:30 → expected out 20:30 (in + 9 h); out 20:30 is a complete day — no late, no early exit", async () => {
  at("2026-12-01", "11:30");
  const r = await ci(s, "in");
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.expected_out, "20:30");
  const today = (await s.c.get("/api/attendance/checkin/today")).data;
  assert.equal(today.expected_out, "20:30");
  assert.deepEqual(today.hours_only, { from: "06:00", to: "22:00", hours: 8, need: 540 });
  // leaving early is never "early exit": the page warns of short hours instead
  at("2026-12-01", "19:30");
  const c = (await s.c.get(`/api/attendance/checkin/check?kind=out&lat=${OFFICE.lat}&lng=${OFFICE.lng}`)).data;
  assert.equal(c.hours_only, true); assert.equal(c.early, 60);
  at("2026-12-01", "20:30"); await ci(s, "out");
  at("2026-12-20", "12:00");
  const d = day(await sheet(s), "2026-12-01");
  assert.equal(d.status, "present"); assert.equal(d.late, 0); assert.equal(d.early, 0); assert.ok(!d.short);
  assert.equal(d.worked, 8 * 60); assert.equal(d.shift.hoursOnly, true);
});

test("complete vs short: 07:00–16:00 is complete; 07:00–15:00 is 60 minutes short", async () => {
  punch(s, "2026-12-02", "07:00", "15:00");
  punch(s, "2026-12-06", "07:00", "16:00");
  const sh = await sheet(s);
  const a = day(sh, "2026-12-02"), b = day(sh, "2026-12-06");
  assert.equal(a.status, "present"); assert.equal(a.short, 60); assert.equal(a.late, 0); assert.equal(a.early, 0);
  assert.equal(b.status, "present"); assert.ok(!b.short);
});

test("approved permission time counts: in 09:00, approved early leave 16:00, out 16:00 → complete (worked 8 h with the permission)", async () => {
  at("2026-12-03", "07:30");
  const q = await s.c.post("/api/requests", { type: "early", date: "2026-12-03", time: "16:00", reason: "Appointment" });
  assert.equal(q.status, 201, JSON.stringify(q.data));
  assert.equal((await mgr.c.post(`/api/requests/${q.data.request.id}/approve`, {})).status, 200);
  at("2026-12-03", "09:00"); assert.equal((await ci(s, "in")).data.expected_out, "18:00");
  at("2026-12-03", "16:00"); const o = await ci(s, "out");
  assert.equal(o.data.early_leave.used, 120, "the permission is counted from the real check-out");
  at("2026-12-20", "12:00");
  const d = day(await sheet(s), "2026-12-03");
  assert.equal(d.status, "present"); assert.ok(!d.short, JSON.stringify(d)); assert.equal(d.worked, 8 * 60); assert.equal(d.permCredit, 120);
});

test("Ramadan: the Ramadan hours, no break — 6 h on site is complete, 5 h is 60 minutes short", async () => {
  assert.equal((await admin.put("/api/settings", { ramadan_start: "2026-12-07", ramadan_end: "2026-12-08", ramadan_hours: 6 })).status, 200);
  punch(s, "2026-12-07", "10:00", "16:00");
  punch(s, "2026-12-08", "10:00", "15:00");
  const sh = await sheet(s);
  assert.equal(day(sh, "2026-12-07").status, "present"); assert.ok(!day(sh, "2026-12-07").short);
  assert.equal(day(sh, "2026-12-08").short, 60);
  assert.equal(day(sh, "2026-12-08").shift.ramadan, true);
});

test("a missing check-out stays a missing punch (no hours, no short); a check-in at 13:00 is never late", async () => {
  punch(s, "2026-12-09", "13:00", null);
  punch(s, "2026-12-10", "13:00", "22:00");
  const sh = await sheet(s);
  const m = day(sh, "2026-12-09");
  assert.equal(m.status, "missing"); assert.equal(m.missing, "out"); assert.equal(m.late, 0); assert.ok(!m.short);
  assert.equal(day(sh, "2026-12-10").late, 0); assert.equal(day(sh, "2026-12-10").status, "present");
});

test("a check-in outside the safety window is flagged for the manager; no «you haven't checked in» reminder for this shift", async () => {
  at("2026-12-13", "05:30");
  const r = await ci(s, "in");
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.ok(r.data.checkin.flags.some((f) => f.code === "off_window" && f.from === "06:00" && f.to === "22:00"));
  at("2026-12-13", "14:30"); await ci(s, "out");
  // the next working day, nobody has checked in by 11:00: the Flexible colleague is reminded, the Fully flexible person isn't
  runReminders(t.app.ctx, "2026-12-14", 11 * 60);
  assert.ok(notes(other).includes("You haven't checked in yet"));
  assert.ok(!notes(s).includes("You haven't checked in yet"));
});

test("reports: short-hours days and the month's total instead of late / early; compliance counts complete days", async () => {
  at("2026-12-20", "12:00");
  const sh = await sheet(s);
  // 1 Dec complete · 2 short · 3 complete · 6 complete · 7 complete · 8 short · 9 missing · 10 complete (to the 10th)
  const r = (await hr.c.get("/api/attendance/report?from=2026-12-01&to=2026-12-10")).data;
  const me = r.people.find((p) => p.employee.id === s.emp.id);
  assert.equal(me.short, 2); assert.equal(me.shortMin, 120); assert.equal(me.late, 0); assert.equal(me.early, 0);
  assert.equal(me.workDays, 8); assert.equal(me.onTime, 5); assert.equal(me.compliance, 62.5);
  assert.ok(me.hoursOnlyDays >= 7);
  assert.ok(r.total.shortMin >= 120);
  assert.ok(sh.summary.shortMin >= 120);
  const csv = await hr.c.get("/api/attendance/report?from=2026-12-01&to=2026-12-10&format=csv");
  assert.match(String(csv.data), /Short hours \(Fully flexible\)/);
});

test("computeDay: the hours alone decide (unit)", () => {
  const shift = { no: 8, start: 600, end: 600 + 540, expected: 480, brk: 60, grace: 0, hoursOnly: { from: 360, to: 1320, hours: 8, need: 540, effIn: 600 } };
  const base = { shift, covered: true, rest: false, holiday: false, leave: null, pending: false, punches: [], excused: [], missions: [], now: null };
  const full = computeDay({ ...base, onlineIn: 600, onlineOut: 1140 });
  assert.equal(full.status, "present"); assert.equal(full.late, 0); assert.equal(full.early, 0); assert.ok(!full.short);
  const short = computeDay({ ...base, onlineIn: 600, onlineOut: 1100 });
  assert.equal(short.short, 40); assert.equal(short.early, 0);
  // a break permission outside the time on site counts; one inside it doesn't count twice
  const withPerm = computeDay({ ...base, onlineIn: 600, onlineOut: 1080, hoursCredit: { minutes: 0, spans: [[1080, 1140]] } });
  assert.ok(!withPerm.short); assert.equal(withPerm.permCredit, 60);
  const inside = computeDay({ ...base, onlineIn: 600, onlineOut: 1080, hoursCredit: { minutes: 0, spans: [[700, 760]] } });
  assert.equal(inside.short, 60);
  const sum = summarize([{ ...full, date: "x" }, { ...short, date: "y" }]);
  assert.equal(sum.onTime, 1); assert.equal(sum.short, 1); assert.equal(sum.shortMin, 40); assert.equal(sum.compliance, 50);
});
