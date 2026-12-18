// "Update location" during the day and the reason at a late check-out: in the office / outside (a reason, the manager
// reviews it in the day's card) / external task (no reason); the day's timeline; "Where is everyone now"; the late
// check-out's type (overtime → the overtime request; finishing a task / personal → information only); under 18 no
// overtime (Art. 100); the settings; privacy (kept a year, photos 90 days). Made-up people and places only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { runCheckinRetention, runReminders } from "../server/checkin.mjs";
import { presenceNow } from "../server/attendance.mjs";

const OFFICE = { lat: 23.588, lng: 58.3829 }, FAR = { lat: 23.6, lng: 58.4 };
const jpg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
let t, admin, mgr, hr, s, dept;
const ci = (p, kind, at = OFFICE, extra = "") => p.c.upload(`/api/attendance/checkin?kind=${kind}&lat=${at.lat}&lng=${at.lng}&acc=12&device=dev-1${extra}`, jpg, "image/jpeg");
const loc = (p, at = OFFICE, extra = "") => p.c.upload(`/api/attendance/location?lat=${at.lat}&lng=${at.lng}&acc=15&device=dev-1${extra}`, jpg, "image/jpeg");
const clock = (day, time) => { t.app.ctx.fakeToday = day; t.app.ctx.fakeClock = time; };

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-02" }); // a Monday
  admin = await adminClient(t.base);
  dept = (await admin.post("/api/departments", { name_ar: "التجربة", name_en: "Trial" })).data.department;
  mgr = await makePerson(t.base, admin, { emp_no: "DM1", name_ar: "مدير تجريبي", join_date: "2020-01-01", department_id: dept.id }, "manager");
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  hr = await makePerson(t.base, admin, { emp_no: "DH1", name_ar: "موارد تجريبي", join_date: "2020-01-01" }, "hr");
  s = await makePerson(t.base, admin, { emp_no: "DS1", name_ar: "موظف تجريبي", join_date: "2022-01-01", department_id: dept.id, shift: 2, manager_employee_id: mgr.emp.id }, "staff");
  await admin.put("/api/settings", { att_sites: [{ name_ar: "المكتب التجريبي", name_en: "Trial office", ...OFFICE, radius_m: 150 }] });
  await s.c.post("/api/attendance/checkin/consent", {});
});
after(async () => { await t.close(); });

test("settings: on by default (30 minutes, 60-minute pause); checked and saved", async () => {
  const g = (await admin.get("/api/settings")).data;
  assert.deepEqual(g.att_day, { loc_on: true, extra_after_min: 30, snooze_min: 60 });
  assert.equal((await admin.put("/api/settings", { att_day: { extra_after_min: 500 } })).status, 400);
  assert.equal((await admin.put("/api/settings", { att_day: { snooze_min: 5 } })).status, 400);
  assert.equal((await admin.put("/api/settings", { att_day: { loc_on: true, extra_after_min: 30, snooze_min: 45 } })).status, 200);
  assert.equal((await admin.get("/api/settings")).data.att_day.snooze_min, 45);
  await admin.put("/api/settings", { att_day: { loc_on: true, extra_after_min: 30, snooze_min: 60 } });
});

test("a location update: only while checked in; in the office → no review; outside → a reason, the manager reviews it in the day's card; back in the office → nothing new to review", async () => {
  const day = "2026-11-03";
  clock(day, "08:40");
  assert.equal((await loc(s)).status, 409, "not checked in yet");
  assert.equal((await ci(s, "in")).status, 201);
  let st = (await s.c.get("/api/attendance/checkin/today")).data;
  assert.equal(st.loc_on, true); assert.equal(st.here.status, "office"); assert.equal(st.here.from, "checkin");
  // no location: refused (a location update always needs one)
  assert.equal((await s.c.upload("/api/attendance/location?device=dev-1", jpg, "image/jpeg")).status, 400);
  clock(day, "10:00");
  const o1 = await loc(s);
  assert.equal(o1.status, 201); assert.equal(o1.data.location.status, "office"); assert.equal(o1.data.location.approval, null);
  // outside: a reason is needed
  clock(day, "11:15");
  const q = await loc(s, FAR);
  assert.equal(q.status, 400); assert.equal(q.data.field, "reason"); assert.equal(q.data.outside, true);
  const o2 = await loc(s, FAR, "&reason=" + encodeURIComponent("زيارة عميل تجريبي"));
  assert.equal(o2.status, 201); assert.equal(o2.data.location.status, "outside"); assert.equal(o2.data.location.approval, "pending");
  st = (await s.c.get("/api/attendance/checkin/today")).data;
  assert.equal(st.here.status, "outside"); assert.equal(st.locations.length, 2);
  // the manager sees it with the day's card (the check-ins and the updates of one day together)
  const pend = (await mgr.c.get("/api/attendance/checkins/pending")).data.items.filter((x) => x.employee_id === s.emp.id);
  assert.equal(pend.length, 1); assert.equal(pend[0].type, "loc"); assert.equal(pend[0].reason, "زيارة عميل تجريبي");
  assert.ok((await mgr.c.get("/api/me")).data.pendingCheckins >= 1);
  // back at the office: in the office, nothing new to review
  clock(day, "13:00");
  const o3 = await loc(s);
  assert.equal(o3.data.location.status, "office"); assert.equal(o3.data.location.approval, null);
  assert.equal((await mgr.c.get("/api/attendance/checkins/pending")).data.items.filter((x) => x.employee_id === s.emp.id).length, 1);
  // the person can't decide their own; the manager accepts it
  assert.equal((await s.c.post(`/api/attendance/locations/${o2.data.location.id}/approve`, {})).status, 403);
  assert.equal((await mgr.c.post(`/api/attendance/locations/${o2.data.location.id}/approve`, { note: "تمام" })).data.approval, "approved");
  assert.equal((await mgr.c.post(`/api/attendance/locations/${o2.data.location.id}/approve`, {})).status, 409);
  // the day's timeline: check-in → three updates (with the place and status) → check-out
  clock(day, "18:10");
  assert.equal((await ci(s, "out")).status, 201);
  assert.equal((await loc(s)).status, 409, "checked out: no more updates");
  const sheet = (await hr.c.get(`/api/attendance/employee/${s.emp.id}?month=2026-11&source=online`)).data;
  const d = sheet.days.find((x) => x.date === day);
  assert.deepEqual(d.locations.map((l) => [l.time, l.status]), [["10:00", "office"], ["11:15", "outside"], ["13:00", "office"]]);
  assert.equal(d.locations[0].site_en, "Trial office"); assert.equal(d.locations[1].approval, "approved"); assert.ok(d.locations[1].lat);
  // the hours still come from the check-in and check-out
  assert.equal(d.in, 8 * 60 + 40); assert.equal(d.out, 18 * 60 + 10);
  // the person sees their own day too
  assert.equal((await s.c.get(`/api/attendance/employee/${s.emp.id}?month=2026-11&source=online`)).data.days.find((x) => x.date === day).locations.length, 3);
  // the online check-in log with path=1: the day's events, each with the distance to the person's nearest site and its radius
  const log = (await hr.c.get(`/api/attendance/checkins?from=${day}&to=${day}&emp=${s.emp.id}&path=1`)).data.rows.find((x) => x.date === day);
  assert.deepEqual(log.checkins.map((c) => [c.kind, c.time]), [["in", "08:40"], ["out", "18:10"]]);
  assert.deepEqual(log.locations.map((l) => [l.time, l.status]), [["10:00", "office"], ["11:15", "outside"], ["13:00", "office"]]);
  assert.equal(log.locations[1].reason, "زيارة عميل تجريبي"); assert.equal(log.locations[1].radius, 150); assert.ok(log.locations[1].distance > 150);
  assert.equal(log.checkins[0].distance, 0); assert.equal(log.checkins[0].accuracy, 12);
  // without path=1 the log stays as it was
  assert.equal((await hr.c.get(`/api/attendance/checkins?from=${day}&to=${day}&emp=${s.emp.id}`)).data.rows[0].locations, undefined);
});

test("an approved external task covering now: no reason asked, nothing to review; \"Where is everyone now\" shows it", async () => {
  const day = "2026-11-04";
  clock(day, "08:50"); await ci(s, "in");
  t.db.prepare(`INSERT INTO leave_requests(employee_id,type,start_date,end_date,early_time,end_time,minutes,reason,status,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(s.emp.id, "mission", day, day, "10:00", "12:00", 120, "مهمة تجريبية", "approved", new Date().toISOString());
  clock(day, "10:30");
  const chk = (await s.c.get(`/api/attendance/checkin/check?kind=loc&lat=${FAR.lat}&lng=${FAR.lng}`)).data;
  assert.equal(chk.inside, false); assert.equal(chk.task.kind, "mission");
  const r = await loc(s, FAR);
  assert.equal(r.status, 201); assert.equal(r.data.location.status, "task"); assert.equal(r.data.location.approval, null);
  assert.equal(presenceNow(t.db, s.emp, day, 10 * 60 + 40).code, "mission", "the task itself shows as an external task");
  // after the task's time: outside again needs a reason
  clock(day, "12:30");
  assert.equal((await loc(s, FAR)).data.field, "reason");
  await loc(s, FAR, "&reason=" + encodeURIComponent("مراجعة جهة تجريبية"));
  const p = presenceNow(t.db, s.emp, day, 12 * 60 + 35);
  assert.equal(p.code, "on_duty"); assert.equal(p.where, "outside"); assert.equal(p.since, "12:30");
  clock(day, "18:00"); await ci(s, "out");
});

test("switched off in Settings: no button and refused", async () => {
  const day = "2026-11-05";
  clock(day, "08:55"); await ci(s, "in");
  await admin.put("/api/settings", { att_day: { loc_on: false, extra_after_min: 30, snooze_min: 60 } });
  assert.equal((await s.c.get("/api/attendance/checkin/today")).data.loc_on, false);
  const r = await loc(s);
  assert.equal(r.status, 409); assert.equal(r.data.error, "loc_off");
  await admin.put("/api/settings", { att_day: { loc_on: true, extra_after_min: 30, snooze_min: 60 } });
  clock(day, "18:05"); await ci(s, "out");
});

test("\"I'm still working\": no reason, the reminders wait for the pause, then one more", async () => {
  const day = "2026-11-09"; // a Monday
  clock(day, "08:55"); await ci(s, "in");
  const n = () => t.db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND title_en IN ('You haven''t checked out yet','Still working?')").get(s.user.id).n;
  const before = n();
  runReminders(t.app.ctx, day, 18 * 60 + 15); // 15 minutes after the end: the first reminder
  assert.equal(n(), before + 1);
  clock(day, "18:40");
  assert.equal((await s.c.post("/api/attendance/checkin/stay", {})).data.staying.until, "19:40");
  runReminders(t.app.ctx, day, 18 * 60 + 50); runReminders(t.app.ctx, day, 19 * 60 + 20);
  assert.equal(n(), before + 1, "paused");
  runReminders(t.app.ctx, day, 19 * 60 + 41);
  assert.equal(n(), before + 2, "one more after the pause");
  runReminders(t.app.ctx, day, 20 * 60 + 30);
  assert.equal(n(), before + 2, "only one");
  assert.equal(presenceNow(t.db, s.emp, day, 20 * 60 + 30).code, "on_duty", "still working: not \"no check-out\"");
  // the check-out asks once: personal → recorded on the day, no request, no pay
  clock(day, "20:40");
  const out = await ci(s, "out", OFFICE, "&extra_type=personal&extra_reason=" + encodeURIComponent("انتظار وسيلة النقل"));
  assert.equal(out.status, 201); assert.equal(out.data.extra, null);
  assert.equal(t.db.prepare("SELECT count(*) n FROM leave_requests WHERE employee_id=? AND type='overtime' AND start_date=?").get(s.emp.id, day).n, 0);
  const d = (await hr.c.get(`/api/attendance/employee/${s.emp.id}?month=2026-11&source=online`)).data.days.find((x) => x.date === day);
  const c = d.checkins.find((x) => x.kind === "out");
  assert.equal(c.extra_type, "personal"); assert.equal(c.extra_note, "انتظار وسيلة النقل");
});

test("the time before the reason is asked follows Settings; finishing a task is information only", async () => {
  const day = "2026-11-10";
  await admin.put("/api/settings", { att_day: { loc_on: true, extra_after_min: 60, snooze_min: 60 } });
  clock(day, "08:55"); await ci(s, "in");
  clock(day, "18:45"); // 45 minutes after: within the 60 set
  assert.equal((await s.c.get("/api/attendance/checkin/today")).data.after_hours, false);
  clock(day, "19:05");
  assert.equal((await ci(s, "out")).data.field, "extra_type");
  const r = await ci(s, "out", OFFICE, "&extra_type=task&extra_reason=" + encodeURIComponent("إنهاء ملف تجريبي"));
  assert.equal(r.status, 201); assert.equal(r.data.extra, null);
  await admin.put("/api/settings", { att_day: { loc_on: true, extra_after_min: 30, snooze_min: 60 } });
});

test("under 18: no overtime type (Art. 100); finishing a task is recorded", async () => {
  const kid = await makePerson(t.base, admin, { emp_no: "DJ1", name_ar: "حدث تجريبي", gender: "male", dob: "2010-01-15", join_date: "2026-06-01", department_id: dept.id, shift: 2 }, "staff");
  await kid.c.post("/api/attendance/checkin/consent", {});
  const day = "2026-11-11";
  clock(day, "08:55"); await ci(kid, "in");
  clock(day, "19:00");
  const q = await ci(kid, "out");
  assert.equal(q.data.field, "extra_type"); assert.equal(q.data.juvenile, true);
  const no = await ci(kid, "out", OFFICE, "&extra_type=overtime&extra_reason=x");
  assert.equal(no.status, 400); assert.equal(no.data.field, "extra_type");
  assert.equal((await ci(kid, "out", OFFICE, "&extra_type=task&extra_reason=" + encodeURIComponent("ترتيب المخزن"))).status, 201);
  assert.equal(t.db.prepare("SELECT count(*) n FROM leave_requests WHERE employee_id=? AND type='overtime'").get(kid.emp.id).n, 0);
});

test("privacy: location updates are cleared like check-ins (places after a year, photos after 90 days)", async () => {
  const id = t.db.prepare(`INSERT INTO att_locations(employee_id,date,at,lat,lng,status,created_at) VALUES(?,?,?,?,?,?,?)`).run(s.emp.id, "2025-09-01", "2025-09-01 10:00", 23.6, 58.4, "outside", new Date().toISOString()).lastInsertRowid;
  const r = runCheckinRetention(t.app.ctx, "2026-11-12");
  assert.ok(r.locations >= 1);
  assert.equal(t.db.prepare("SELECT lat FROM att_locations WHERE id=?").get(id).lat, null);
});
