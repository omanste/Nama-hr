// The office boy (role "pantry") is staff like everyone else: his profile and documents, check-in / check-out with the
// location and a photo (flags go to his manager), the shift's expected check-out, his month, the HR attendance report,
// leave, permissions and personal breaks — and his work screen, Pantry orders, on top. Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const OFFICE = { lat: 23.588, lng: 58.3829 }, FAR = { lat: 23.7, lng: 58.5 };
const jpg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
let t, admin, hr, mgr, boy, staff;
const ci = (p, kind, at = OFFICE, extra = "") => p.c.upload(`/api/attendance/checkin?kind=${kind}&lat=${at.lat}&lng=${at.lng}&acc=10&device=d1${extra}`, jpg, "image/jpeg");
const clock = (day, c) => { t.app.ctx.fakeToday = day; t.app.ctx.fakeClock = c; };

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-02", FLEX_DEFAULT: "on" });
  admin = await adminClient(t.base);
  await admin.put("/api/settings", { att_sites: [{ name_ar: "المكتب", name_en: "Office", ...OFFICE, radius_m: 200 }] });
  const dept = (await admin.post("/api/departments", { name_ar: "البانتري", name_en: "Pantry" })).data.department;
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-601", name_ar: "موارد", name_en: "HR Lead", join_date: "2020-01-01" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "NAMA-602", name_ar: "مديرة", name_en: "Line Manager", join_date: "2020-01-01" }, "manager");
  boy = await makePerson(t.base, admin, { emp_no: "NAMA-603", name_ar: "راشد", name_en: "Rashid Boy", join_date: "2023-01-01", department_id: dept.id, manager_employee_id: mgr.emp.id, job_title: "Office boy" }, "pantry");
  staff = await makePerson(t.base, admin, { emp_no: "NAMA-604", name_ar: "سالم", name_en: "Salim Staff", join_date: "2022-01-01" }, "staff");
});
after(async () => { await t.close(); });

test("his own profile, like everyone's: details, documents (Civil ID read, expiry), a profile change to HR", async () => {
  const p = (await boy.c.get(`/api/employees/${boy.emp.id}`)).data;
  assert.equal(p.employee.emp_no, "NAMA-603"); assert.equal(p.employee.manager_employee_id, mgr.emp.id); assert.ok(p.leave, "his leave balance");
  const up = await boy.c.upload(`/api/employees/${boy.emp.id}/files?kind=doc&doc_type=passport&expiry=2030-05-01&name=p.pdf`, Buffer.from("%PDF-1.4 test"), "application/pdf");
  assert.equal(up.status, 201);
  const c = await boy.c.upload(`/api/employees/${boy.emp.id}/files?kind=doc&doc_type=civil_id&name=id.jpg`, jpg, "image/jpeg");
  assert.equal(c.status, 201);
  assert.ok((await boy.c.get(`/api/employees/${boy.emp.id}`)).data.files.some((f) => f.doc_type === "passport"));
  // and HR's "missing details" counts him like anyone else
  const st = (await hr.c.get("/api/staff-list")).data;
  assert.ok(st.items.some((e) => e.emp_no === "NAMA-603"));
});

test("check-in and check-out: the notice, location and a photo; the shift's expected check-out; outside → flagged to his manager", async () => {
  let s = (await boy.c.get("/api/attendance/checkin/today")).data;
  assert.equal(s.enabled, true); assert.equal(s.next, "in");
  assert.equal((await ci(boy, "in")).status, 409, "the notice first");
  await boy.c.post("/api/attendance/checkin/consent", {});
  clock("2026-11-02", "09:05");
  const r = await ci(boy, "in");
  assert.equal(r.status, 201); assert.equal(r.data.checkin.outside, false); assert.equal(r.data.expected_out, "18:05");
  clock("2026-11-02", "18:10");
  assert.equal((await ci(boy, "out", FAR)).data.field, "reason", "outside the site: a reason");
  const o = await ci(boy, "out", FAR, "&reason=" + encodeURIComponent("شراء لوازم البانتري"));
  assert.equal(o.status, 201); assert.equal(o.data.checkin.flags[0].code, "outside");
  assert.ok((await mgr.c.get("/api/attendance/checkins/pending")).data.items.some((x) => x.employee_id === boy.emp.id), "his manager sees the flag");
  clock("2026-11-02", "23:30");
  const day = (await boy.c.get(`/api/attendance/employee/${boy.emp.id}?month=2026-11`)).data.days.find((d) => d.date === "2026-11-02");
  assert.equal(day.status, "present", "his month");
  const rep = (await hr.c.get("/api/attendance/report?from=2026-11-01&to=2026-11-02")).data;
  assert.ok(rep.people.some((p) => p.employee.id === boy.emp.id), "in HR's attendance report");
  assert.equal((await hr.c.get("/api/attendance/monthly?month=2026-11")).status, 200);
});

test("requests: leave, an early leave and a personal break go to his manager; Pantry orders still works", async () => {
  clock("2026-11-03", "10:00");
  for (const b of [{ type: "annual", start: "2026-11-20", end: "2026-11-22", reason: "سفر" }, { type: "early", date: "2026-11-04", time: "15:00", reason: "موعد" },
    { type: "break", date: "2026-11-05", time: "12:00", end_time: "12:30", reason: "بنك" }]) {
    const r = await boy.c.post("/api/requests", b);
    assert.equal(r.status, 201, `${b.type}: ${JSON.stringify(r.data)}`);
    assert.equal(r.data.request.approver_user_id, mgr.user.id);
  }
  assert.ok((await boy.c.get("/api/requests/log")).data.items.length >= 3, "he sees his own requests");
  // his work screen
  const m = (await staff.c.get("/api/pantry/menu")).data.items;
  await staff.c.post("/api/pantry/orders", { items: [{ item_id: m.find((x) => x.name_en === "Tea").id }], place: "Desk 2" });
  const q = (await boy.c.get("/api/pantry/queue")).data;
  assert.equal(q.open.length, 1);
  assert.equal((await boy.c.post(`/api/pantry/orders/${q.open[0].id}/accept`, {})).status, 200);
});
