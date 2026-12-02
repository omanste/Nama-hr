// Forgotten check-in / check-out: reminders stop at the check-in or an approved leave / late arrival; the leaving-site
// reminder; the next-morning banner (forgotten check-in too); an attendance correction up to 7 days back, approved by the
// manager (final) → the time is applied and recalculated, "Corrected — approved by <manager>"; rejected → still a missing
// punch; HR corrects directly (any day, logged old → new with the reason); the report counts corrections and flags 3+
// missing punches. Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { runReminders } from "../server/checkin.mjs";

const OFFICE = { lat: 23.588, lng: 58.3829 }, FAR = { lat: 23.62, lng: 58.42 };
const jpg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
let t, admin, hr, mgr, s, dept;
const at = (day, clock) => { t.app.ctx.fakeToday = day; t.app.ctx.fakeClock = clock; };
const ci = (p, kind, where = OFFICE) => p.c.upload(`/api/attendance/checkin?kind=${kind}&lat=${where.lat}&lng=${where.lng}&acc=10&device=d1`, jpg, "image/jpeg");
const notes = async (p) => (await p.c.get("/api/notifications?limit=100")).data.items;
const day = async (iso) => (await hr.c.get(`/api/attendance/employee/${s.emp.id}?month=${iso.slice(0, 7)}&source=online`)).data.days.find((x) => x.date === iso);

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-02" });
  admin = await adminClient(t.base);
  await admin.put("/api/settings", { att_sites: [{ name_ar: "المكتب", name_en: "Office", lat: OFFICE.lat, lng: OFFICE.lng, radius_m: 200 }] });
  dept = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  hr = await makePerson(t.base, admin, { emp_no: "H1", name_ar: "موارد", join_date: "2020-01-01" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "M1", name_ar: "مدير", name_en: "The Manager", join_date: "2020-01-01" }, "manager");
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  s = await makePerson(t.base, admin, { emp_no: "S1", name_ar: "موظف", name_en: "Staffer", join_date: "2020-01-01", department_id: dept.id, opening_days: 20, shift: 2, att_mode: "online" }, "staff");
  await s.c.post("/api/attendance/checkin/consent", {});
});
after(async () => { await t.close(); });

test("check-in reminders stop at the check-in; none on a day of approved leave; an approved late arrival moves them", async () => {
  const ins = async () => (await notes(s)).filter((n) => /haven't checked in/.test(n.title_en)).length;
  at("2026-11-03", "08:00");
  runReminders(t.app.ctx, "2026-11-03", 9 * 60 + 30); assert.equal(await ins(), 1);
  at("2026-11-03", "09:40"); await ci(s, "in");
  runReminders(t.app.ctx, "2026-11-03", 10 * 60); runReminders(t.app.ctx, "2026-11-03", 10 * 60 + 30);
  assert.equal(await ins(), 1, "stopped at the check-in");
  // approved leave that day: nothing
  at("2026-11-02", "08:00");
  const lv = (await s.c.post("/api/requests", { type: "annual", start: "2026-11-04", end: "2026-11-04" })).data.request;
  await mgr.c.post(`/api/requests/${lv.id}/approve`, {});
  for (const m of [30, 60, 90, 120]) runReminders(t.app.ctx, "2026-11-04", 9 * 60 + m);
  assert.equal(await ins(), 1, "no reminders on leave");
  // an approved late arrival at 11:00: the first reminder at 11:30
  const late = (await s.c.post("/api/requests", { type: "late", date: "2026-11-05", time: "11:00", reason: "موعد" })).data.request;
  await mgr.c.post(`/api/requests/${late.id}/approve`, {});
  runReminders(t.app.ctx, "2026-11-05", 10 * 60); runReminders(t.app.ctx, "2026-11-05", 11 * 60 + 29);
  assert.equal(await ins(), 1);
  runReminders(t.app.ctx, "2026-11-05", 11 * 60 + 30);
  assert.equal(await ins(), 2, "from the approved late time");
});

test("leaving the site while checked in: one reminder; not inside the site; not when off", async () => {
  at("2026-11-03", "12:00");
  const st = (await s.c.get("/api/attendance/checkin/today")).data;
  assert.ok(st.site_watch && st.site_watch.length === 1, "the page watches the location");
  assert.equal((await s.c.post("/api/attendance/checkin/left-site", { ...OFFICE, acc: 10 })).data.notified, false, "still inside");
  assert.equal((await s.c.post("/api/attendance/checkin/left-site", { ...FAR, acc: 10 })).data.notified, true);
  assert.equal((await s.c.post("/api/attendance/checkin/left-site", { ...FAR, acc: 10 })).data.notified, false, "once a day");
  assert.ok((await notes(s)).some((n) => n.title_en === "You left the site — check out now?" && n.link === "#/?ci=out"));
  at("2026-11-03", "18:30"); await ci(s, "out");
});

test("forgotten check-out → closed at 23:59 → next morning's banner → correction (manager approves) → applied and recalculated", async () => {
  at("2026-11-09", "09:05"); await ci(s, "in");
  runReminders(t.app.ctx, "2026-11-09", 23 * 60 + 59);
  let d = await day("2026-11-09");
  assert.equal(d.status, "missing"); assert.equal(d.autoClosed, true);
  at("2026-11-10", "08:00");
  assert.deepEqual((await s.c.get("/api/attendance/checkin/today")).data.missed, { date: "2026-11-09", kind: "out" }, "the banner");
  const r = (await s.c.post("/api/requests", { type: "correction", date: "2026-11-09", end_time: "17:10", reason: "نسيت" })).data.request;
  assert.equal(r.approver_user_id, mgr.user.id);
  assert.equal((await hr.c.post(`/api/requests/${r.id}/approve`, {})).status, 403, "the manager decides, not HR");
  assert.equal((await mgr.c.post(`/api/requests/${r.id}/approve`, {})).data.request.status, "approved", "final");
  d = await day("2026-11-09");
  assert.equal(d.status, "present"); assert.equal(d.out, 17 * 60 + 10); assert.ok(d.worked > 0, "hours recalculated");
  assert.equal(d.corrected.by.en, "The Manager", "“Corrected — approved by the manager”");
  assert.equal((await s.c.get("/api/attendance/checkin/today")).data.missed, null, "no banner any more");
});

test("forgotten check-in: banner after the reminders; a rejected correction stays a missing punch; 7 days back at most", async () => {
  for (const m of [30, 60, 90, 120]) runReminders(t.app.ctx, "2026-11-11", 9 * 60 + m);
  at("2026-11-12", "08:00");
  assert.deepEqual((await s.c.get("/api/attendance/checkin/today")).data.missed, { date: "2026-11-11", kind: "in" });
  const r = (await s.c.post("/api/requests", { type: "correction", date: "2026-11-11", time: "09:00", end_time: "17:00", reason: "نسيت" })).data.request;
  await mgr.c.post(`/api/requests/${r.id}/reject`, { comment: "لا يوجد ما يثبت" });
  const d = await day("2026-11-11");
  assert.ok(["absent", "missing"].includes(d.status)); assert.equal(d.correctionRejected, r.id);
  const old = await s.c.post("/api/requests", { type: "correction", date: "2026-11-02", time: "09:00", reason: "قديم" });
  assert.equal(old.status, 400); assert.equal(old.data.error, "too_old", "more than 7 days back: HR only");
});

test("HR corrects directly (older than 7 days too): applied at once, logged old → new with the reason; staff can't", async () => {
  at("2026-11-20", "10:00");
  assert.equal((await s.c.post(`/api/attendance/employee/${s.emp.id}/correct`, { date: "2026-11-02", time: "09:00", reason: "x" })).status, 403);
  assert.equal((await mgr.c.post(`/api/attendance/employee/${s.emp.id}/correct`, { date: "2026-11-02", time: "09:00", reason: "x" })).status, 403);
  assert.equal((await hr.c.post(`/api/attendance/employee/${s.emp.id}/correct`, { date: "2026-11-02", time: "09:00", end_time: "17:00" })).status, 400, "a reason");
  const r = await hr.c.post(`/api/attendance/employee/${s.emp.id}/correct`, { date: "2026-11-05", time: "09:00", end_time: "17:00", reason: "عطل في الهاتف" });
  assert.equal(r.status, 201); assert.equal(r.data.request.status, "approved");
  const d = await day("2026-11-05");
  assert.equal(d.in, 9 * 60); assert.equal(d.out, 17 * 60); assert.equal(d.corrected.hr, true);
  const a = t.db.prepare("SELECT before, after FROM audit_log WHERE action='attendance.correct' ORDER BY id DESC").get();
  assert.deepEqual([JSON.parse(a.before).out, JSON.parse(a.after).out, JSON.parse(a.after).reason], [null, "17:00", "عطل في الهاتف"]);
  assert.ok((await notes(s)).some((n) => n.title_en === "HR corrected your attendance"));
  // a day before the first online check-in (no data at all) counts once corrected
  await hr.c.post(`/api/attendance/employee/${s.emp.id}/correct`, { date: "2026-11-02", time: "09:00", end_time: "17:00", reason: "عطل" });
  const d2 = await day("2026-11-02");
  assert.equal(d2.status, "present"); assert.equal(d2.in, 9 * 60);
});

test("the report counts corrections and flags 3+ missing punches", async () => {
  for (const dd of ["2026-11-16", "2026-11-17", "2026-11-18"]) { at(dd, "09:00"); await ci(s, "in"); runReminders(t.app.ctx, dd, 23 * 60 + 59); }
  at("2026-11-20", "10:00");
  const rep = (await hr.c.get("/api/attendance/report?from=2026-11-01&to=2026-11-19&source=online")).data;
  const p = rep.people.find((x) => x.employee.id === s.emp.id);
  assert.ok(p.missing >= 3); assert.equal(p.repeatedMissing, true);
  assert.ok(p.corrApproved >= 2 && p.corrRejected >= 1, "approved and rejected corrections counted");
  const mine = (await s.c.get(`/api/attendance/employee/${s.emp.id}?month=2026-11&source=online`)).data.summary;
  assert.equal(mine.repeatedMissing, true, "also on My attendance");
});
