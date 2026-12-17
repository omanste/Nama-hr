// "Update location" just outside a work site because of the reading's accuracy: in the office (approximate) when the
// distance to the nearest site is within its radius + the accuracy (counted up to 100 m) — no reason, nothing to review;
// beyond that it is outside, with the distance and accuracy kept. The day's data carries the accuracy, the distance and
// the nearest site; the staff list's live status says where the person is, the office (with the site) included.
// Made-up people and places only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const OFFICE = { lat: 23.588, lng: 58.3829 };
const north = (m) => ({ lat: OFFICE.lat + m / 111320, lng: OFFICE.lng }); // about m metres north of the office
const jpg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
let t, admin, s;
const clock = (day, time) => { t.app.ctx.fakeToday = day; t.app.ctx.fakeClock = time; };
const ci = (at = OFFICE) => s.c.upload(`/api/attendance/checkin?kind=in&lat=${at.lat}&lng=${at.lng}&acc=12&device=dev-1`, jpg, "image/jpeg");
const loc = (at, acc, extra = "") => s.c.upload(`/api/attendance/location?lat=${at.lat}&lng=${at.lng}&acc=${acc}&device=dev-1${extra}`, jpg, "image/jpeg");
const nowOf = async () => (await admin.get("/api/staff-list")).data.items.find((e) => e.id === s.emp.id).now;

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-02" });
  admin = await adminClient(t.base);
  const dept = (await admin.post("/api/departments", { name_ar: "التجربة", name_en: "Trial" })).data.department;
  const mgr = await makePerson(t.base, admin, { emp_no: "LA1", name_ar: "مدير تجريبي", join_date: "2020-01-01", department_id: dept.id }, "manager");
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  s = await makePerson(t.base, admin, { emp_no: "LA2", name_ar: "موظف تجريبي", join_date: "2022-01-01", department_id: dept.id, shift: 2, manager_employee_id: mgr.emp.id }, "staff");
  await admin.put("/api/settings", { att_sites: [{ name_ar: "المكتب التجريبي", name_en: "Trial office", ...OFFICE, radius_m: 150 }] });
  await s.c.post("/api/attendance/checkin/consent", {});
});
after(async () => { await t.close(); });

test("within radius + accuracy: in the office (approximate), no reason; the accuracy is capped at 100 m; beyond: outside with distance and accuracy", async () => {
  clock("2026-11-03", "08:40");
  assert.equal((await ci()).status, 201);
  let n = await nowOf();
  assert.equal(n.code, "on_duty"); assert.equal(n.where, undefined, "before any update: as before (inside, nothing said)");

  // 180 m away, ±50 m: 180 ≤ 150 + 50 → in the office, approximately; no reason asked
  clock("2026-11-03", "10:40");
  let r = await loc(north(180), 50);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.location.status, "office"); assert.equal(r.data.location.approx, true); assert.equal(r.data.location.approval, null);
  const f = r.data.location.flags.find((x) => x.code === "approx");
  assert.ok(f && f.d >= 175 && f.d <= 185 && f.acc === 50 && f.r === 150, JSON.stringify(r.data.location.flags));
  n = await nowOf();
  assert.equal(n.where, "office_approx"); assert.equal(n.since, "10:40"); assert.equal(n.site.name_en, "Trial office");

  // 240 m, ±500 m: the accuracy counts up to 100 m → 240 ≤ 250 → still approximately in the office
  clock("2026-11-03", "11:00");
  r = await loc(north(240), 500);
  assert.equal(r.status, 201); assert.equal(r.data.location.status, "office"); assert.equal(r.data.location.approx, true);

  // 400 m, ±500 m: beyond 150 + 100 → outside: a reason is needed, and the distance and accuracy are kept
  clock("2026-11-03", "11:30");
  r = await loc(north(400), 500);
  assert.equal(r.status, 400); assert.equal(r.data.field, "reason");
  r = await loc(north(400), 500, `&reason=${encodeURIComponent("زيارة")}`);
  assert.equal(r.status, 201); assert.equal(r.data.location.status, "outside");
  const o = r.data.location.flags.find((x) => x.code === "outside");
  assert.ok(o.d >= 395 && o.d <= 405 && o.acc === 500, JSON.stringify(o));
  n = await nowOf();
  assert.equal(n.where, "outside"); assert.equal(n.since, "11:30"); assert.equal(n.site, undefined);

  // back inside the radius: "in the office" with the site's name, said explicitly
  clock("2026-11-03", "12:15");
  r = await loc(OFFICE, 15);
  assert.equal(r.data.location.status, "office"); assert.equal(r.data.location.approx, false);
  n = await nowOf();
  assert.equal(n.where, "office"); assert.equal(n.since, "12:15"); assert.equal(n.site.name_ar, "المكتب التجريبي");

  // the day's data: accuracy, distance and the nearest site for every step (the timeline and HR's location check)
  const d = (await admin.get(`/api/attendance/employee/${s.emp.id}?month=2026-11`)).data.days.find((x) => x.date === "2026-11-03");
  assert.equal(d.locations.length, 4);
  const [a, b, c, e] = d.locations;
  assert.equal(a.approx, true); assert.equal(a.accuracy, 50); assert.ok(a.distance >= 175 && a.distance <= 185); assert.equal(a.radius, 150); assert.equal(a.near_en, "Trial office");
  assert.equal(b.approx, true); assert.equal(c.approx, false); assert.equal(c.status, "outside"); assert.equal(e.distance, 0);
  assert.equal(d.checkins[0].distance, 0); assert.equal(d.checkins[0].accuracy, 12);
});

test("an office update in the same minute as the check-in is not repeated in the live status", async () => {
  clock("2026-11-04", "08:55");
  assert.equal((await ci()).status, 201);
  assert.equal((await loc(OFFICE, 10)).status, 201);
  let n = await nowOf();
  assert.equal(n.code, "on_duty"); assert.equal(n.where, undefined, "no \"At <site> since 08:55\" after \"On duty 08:55\"");
  // a later update is said as before
  clock("2026-11-04", "10:10");
  assert.equal((await loc(OFFICE, 10)).status, 201);
  n = await nowOf();
  assert.equal(n.where, "office"); assert.equal(n.since, "10:10");
});

test("the online check-in log gives each day's last location update and how many there were", async () => {
  const r = (await admin.get("/api/attendance/checkins?from=2026-11-03&to=2026-11-03")).data.rows.find((x) => x.employee.id === s.emp.id);
  assert.equal(r.loc_count, 4);
  assert.equal(r.last.time, "12:15"); assert.equal(r.last.status, "office"); assert.equal(r.last.approx, false);
  assert.equal(r.last.site.name_en, "Trial office"); assert.equal(r.last.distance, 0);
  const csv = await admin.get("/api/attendance/checkins?from=2026-11-03&to=2026-11-03&format=csv");
  assert.match(typeof csv.data === "string" ? csv.data : JSON.stringify(csv.data), /Trial office · 12:15/);
});
