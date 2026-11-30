// The approval rule: the direct manager's decision (after the department head, when set) is final for every request type
// except sick leave; HR gets no notification but sees it in the requests log and the calendar; sick leave needs its
// certificate, then the manager, then HR's final word; early leave is counted from the actual check-out; Admin can correct
// a decision with a reason. Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const OFFICE = { lat: 23.588, lng: 58.3829 };
const jpg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
let t, admin, hr, mgr, head, s, dept;
const at = (day, clock) => { t.app.ctx.fakeToday = day; t.app.ctx.fakeClock = clock; };
const hrNotes = () => t.db.prepare("SELECT count(*) n FROM notifications WHERE user_id IN (?, ?)").get(hr.user.id, admin.userId || -1).n;
const ask = async (p, body) => { const r = await p.c.post("/api/requests", body); if (r.status !== 201) throw new Error(JSON.stringify(r.data)); return r.data.request; };
const ci = (p, kind) => p.c.upload(`/api/attendance/checkin?kind=${kind}&lat=${OFFICE.lat}&lng=${OFFICE.lng}&acc=10&device=d1`, jpg, "image/jpeg");
const remaining = async () => (await hr.c.get(`/api/employees/${s.emp.id}`)).data.leave.remaining;

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-01", FLEX_DEFAULT: "on" });
  admin = await adminClient(t.base);
  await admin.put("/api/settings", { att_sites: [{ name_ar: "المكتب", name_en: "Office", lat: OFFICE.lat, lng: OFFICE.lng, radius_m: 200 }] });
  dept = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  hr = await makePerson(t.base, admin, { emp_no: "H1", name_ar: "موارد", join_date: "2020-01-01" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "M1", name_ar: "مدير", name_en: "The Manager", join_date: "2020-01-01" }, "manager");
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  s = await makePerson(t.base, admin, { emp_no: "S1", name_ar: "موظف", join_date: "2020-01-01", department_id: dept.id, opening_days: 20 }, "staff");
  head = await makePerson(t.base, admin, { emp_no: "S2", name_ar: "رئيس", join_date: "2020-01-01", department_id: dept.id }, "staff");
  await s.c.post("/api/attendance/checkin/consent", {});
});
after(async () => { await t.close(); });

test("every type: the manager's approval is final — no HR step, no HR notification; in the requests log and the calendar", async () => {
  at("2026-11-01", "08:00");
  const n0 = hrNotes();
  const bodies = [
    { type: "annual", start: "2026-11-15", end: "2026-11-16", reason: "سفر" },
    { type: "early", date: "2026-11-10", time: "15:00", reason: "موعد" },
    { type: "late", date: "2026-11-11", time: "10:00", reason: "موعد" },
    { type: "break", date: "2026-11-12", time: "12:00", end_time: "12:30", reason: "بنك" },
    { type: "mission", date: "2026-11-13", time: "09:00", end_time: "12:00", reason: "معاينة", place: "مسقط" },
  ];
  const before = await remaining();
  for (const b of bodies) {
    const r = await ask(s, b);
    assert.equal((await hr.c.post(`/api/requests/${r.id}/approve`, {})).status, 403, `HR can't decide ${b.type}`);
    const a = await mgr.c.post(`/api/requests/${r.id}/approve`, {});
    assert.equal(a.data.request.status, "approved", `${b.type}: final at the manager`);
  }
  assert.equal(hrNotes(), n0, "HR got nothing");
  assert.equal(await remaining(), before - 2 * 480, "annual leave taken at the manager's approval");
  const log = (await hr.c.get("/api/requests/log?status=approved&per=all")).data.items.filter((x) => x.employee_id === s.emp.id);
  assert.equal(log.length, bodies.length);
  assert.ok(log.every((x) => x.decided_en === "The Manager" && x.decided_at), "Approved by manager · name · time");
  const cal = (await hr.c.get("/api/calendar?month=2026-11")).data.items;
  assert.ok(cal.some((x) => x.employee_id === s.emp.id && x.type === "annual"), "on the calendar");
});

test("with a department head: head first, then the manager, whose decision is final", async () => {
  await admin.put(`/api/departments/${dept.id}`, { head_employee_id: head.emp.id });
  const r = await ask(s, { type: "late", date: "2026-11-18", time: "10:30", reason: "x" });
  assert.equal(r.approver_user_id, head.user.id);
  const a = await head.c.post(`/api/requests/${r.id}/approve`, {});
  assert.equal(a.data.request.status, "pending"); assert.equal(a.data.request.approver_user_id, mgr.user.id);
  assert.equal((await mgr.c.post(`/api/requests/${r.id}/approve`, {})).data.request.status, "approved");
  await admin.put(`/api/departments/${dept.id}`, { head_employee_id: null });
});

test("sick leave: the certificate first, the manager, then HR's final approval (HR notified, listed)", async () => {
  const r = await ask(s, { type: "sick", start: "2026-11-03", end: "2026-11-04", reason: "حمى" });
  assert.equal((await mgr.c.post(`/api/requests/${r.id}/approve`, {})).data.error, "proof_required", "not without the certificate");
  assert.ok(!t.db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND link=?").get(mgr.user.id, `#/leave/${r.id}`), "the manager isn't asked before it");
  assert.equal((await s.c.upload(`/api/requests/${r.id}/files?name=cert.pdf`, Buffer.from("%PDF-1.4 cert"), "application/pdf")).status, 201);
  assert.ok(t.db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND link=?").get(mgr.user.id, `#/leave/${r.id}`));
  const a = await mgr.c.post(`/api/requests/${r.id}/approve`, {});
  assert.equal(a.data.request.status, "pending"); assert.equal(a.data.request.route_reason, "hr_final");
  assert.ok(t.db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND title_en='Sick leave waiting for verification'").get(hr.user.id));
  assert.ok((await hr.c.get("/api/attendance/hr-queue")).data.items.some((x) => x.id === r.id), "on HR's “Sick leave to verify” list");
  assert.equal((await hr.c.get("/api/me")).data.pendingHr, 1);
  const f = await hr.c.post(`/api/requests/${r.id}/approve`, {});
  assert.equal(f.data.request.status, "approved", "HR's decision is final for sick leave");
  assert.equal((await hr.c.get("/api/me")).data.pendingHr, 0);
});

test("early leave approved from 15:00, counted from the actual check-out: later, earlier, not used", async () => {
  // the Flexible shift: in 08:30 → out 17:30
  const day = async (iso) => (await hr.c.get(`/api/attendance/employee/${s.emp.id}?month=2026-11&source=online`)).data.days.find((x) => x.date === iso);
  const run = async (date, out) => {
    const r = await ask(s, { type: "early", date, time: "15:00", reason: "موعد" });
    await mgr.c.post(`/api/requests/${r.id}/approve`, {});
    at(date, "08:30"); await ci(s, "in");
    at(date, out);
    const c = (await s.c.get(`/api/attendance/checkin/check?kind=out&lat=${OFFICE.lat}&lng=${OFFICE.lng}`)).data;
    const o = (await ci(s, "out")).data;
    return { c, o, r: t.db.prepare("SELECT * FROM leave_requests WHERE id=?").get(r.id) };
  };
  // later than the approved time: 16:00 → 90 minutes used, no unapproved early exit
  let x = await run("2026-11-23", "16:00");
  assert.equal(x.c.approved_early, "15:00", "“You have approved early leave from 15:00 — check out now?”");
  assert.deepEqual([x.o.early_leave.used, x.o.early_leave.unapproved, x.o.early_leave.not_used, x.r.minutes], [90, 0, false, 90]);
  at("2026-11-23", "23:59");
  let d = await day("2026-11-23");
  assert.equal(d.early, 0, "no penalty"); assert.deepEqual([d.earlyLeave.planned, d.earlyLeave.actual, d.earlyLeave.used], ["15:00", "16:00", 90]);
  // earlier than the approved time: 14:30 → the approved 150 minutes used, 30 minutes flagged as unapproved early exit
  x = await run("2026-11-24", "14:30");
  assert.deepEqual([x.o.early_leave.used, x.o.early_leave.unapproved], [150, 30]);
  at("2026-11-24", "23:59");
  d = await day("2026-11-24");
  assert.equal(d.early, 30, "the 30 minutes before 15:00 are unapproved early exit");
  // stayed until the normal check-out: "Not used", nothing counted
  x = await run("2026-11-25", "17:30");
  assert.deepEqual([x.o.early_leave.used, x.o.early_leave.not_used, x.r.minutes], [0, true, 0]);
  const rep = (await hr.c.get("/api/reports/permissions?from=2026-11-23&to=2026-11-25&details=1")).data;
  const rows = (rep.details || []).filter((r) => r.type === "early" && r.employee.id === s.emp.id);
  assert.equal(rows.length, 3);
  assert.ok(rows.some((r) => r.early.notUsed) && rows.some((r) => r.early.unapproved === 30) && rows.some((r) => r.early.actual === "16:00" && r.minutes === 90), "the report shows planned / actual / used");
});

test("Admin corrects a decision with a reason (logged, balance follows); nobody else can", async () => {
  at("2026-11-01", "08:00");
  const r = await ask(s, { type: "annual", start: "2026-12-14", end: "2026-12-14", reason: "x" });
  await mgr.c.post(`/api/requests/${r.id}/approve`, {});
  const before = await remaining();
  assert.equal((await hr.c.post(`/api/requests/${r.id}/correct`, { to: "rejected", reason: "خطأ" })).status, 403);
  assert.equal((await admin.post(`/api/requests/${r.id}/correct`, { to: "rejected" })).status, 400, "a reason is needed");
  const c = await admin.post(`/api/requests/${r.id}/correct`, { to: "rejected", reason: "تاريخ خاطئ" });
  assert.equal(c.data.request.status, "rejected");
  assert.equal(await remaining(), before + 480, "the day given back");
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='request.correct' AND after LIKE '%تاريخ خاطئ%'").get());
  assert.equal((await admin.post(`/api/requests/${r.id}/correct`, { to: "approved", reason: "صحيح" })).data.request.status, "approved");
  assert.equal(await remaining(), before);
});
