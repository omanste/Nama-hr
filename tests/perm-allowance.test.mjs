// Approved permissions (late arrival, early leave, personal break) count as working time, with a monthly allowance:
// within it → "Within monthly allowance" by itself; over it → still approved, the extra waits for HR (suggested "from annual
// leave"); only "from annual leave" deducts; at most 2 hours a permission; a new month starts from zero. Made-up people only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";

let t, admin, hr, mgr, s, s2;
const ask = async (p, body, code = 201) => { const r = await p.c.post("/api/requests", { reason: "Appointment", ...body }); assert.equal(r.status, code, JSON.stringify(r.data)); return r.data.request || r.data; };
const approve = async (id) => { const r = await mgr.c.post(`/api/requests/${id}/approve`, {}); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.request; };
const row = (id) => t.db.prepare("SELECT * FROM leave_requests WHERE id=?").get(id);
const day = async (p, date) => (await hr.c.get(`/api/attendance/employee/${p.emp.id}?month=${date.slice(0, 7)}`)).data.days.find((d) => d.date === date);
const balance = async (p) => (await hr.c.get(`/api/employees/${p.emp.id}`)).data.leave.remaining;
let ins;
const punch = (p, date, a, b) => { ins.run(p.emp.id, "in", `${date} ${a}`, `${date}T00:00:00Z`); if (b) ins.run(p.emp.id, "out", `${date} ${b}`, `${date}T00:00:01Z`); };

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-20" });
  admin = await adminClient(t.base);
  const d = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  mgr = await makePerson(t.base, admin, { emp_no: "PM1", name_ar: "مدير", name_en: "Test Manager", join_date: "2020-01-01", department_id: d.id }, "staff");
  await admin.put(`/api/departments/${d.id}`, { approver_employee_id: mgr.emp.id });
  hr = await makePerson(t.base, admin, { emp_no: "PH1", name_ar: "موارد", name_en: "Test HR", join_date: "2020-01-01" }, "hr");
  s = await makePerson(t.base, admin, { emp_no: "PS1", name_ar: "موظف", name_en: "Test Staff", join_date: "2020-01-01", department_id: d.id, opening_days: 20, att_mode: "online" }, "staff");
  s2 = await makePerson(t.base, admin, { emp_no: "PS2", name_ar: "زميل", name_en: "Test Colleague", join_date: "2020-01-01", department_id: d.id, opening_days: 20, att_mode: "online" }, "staff");
  ins = t.db.prepare("INSERT INTO att_checkins(employee_id,kind,at,lat,lng,outside,created_at,source) VALUES(?,?,?,0,0,0,?,'online')");
});
after(async () => { await t.close(); });

test("settings: HR and Admin set the allowance and the longest permission; staff can't", async () => {
  const st = (await hr.c.get("/api/settings")).data.perm_allowance;
  assert.equal(st.monthly_min, 240); assert.equal(st.max_min, 120); assert.deepEqual(st.months, []);
  assert.equal((await s.c.put("/api/settings/permissions", { monthly_hours: 5 })).status, 403);
  assert.equal((await hr.c.put("/api/settings/permissions", { monthly_hours: 4.1 })).status, 400, "quarter hours");
  assert.equal((await hr.c.put("/api/settings/permissions", { monthly_hours: 5, max_hours: 3 })).status, 200);
  const back = await admin.put("/api/settings/permissions", { monthly_hours: 4, max_hours: 2 });
  assert.equal(back.status, 200); assert.equal(back.data.perm_allowance.monthly_min, 240); assert.equal(back.data.perm_allowance.max_min, 120);
});

test("before the month is applied nothing changes; the preview shows it; applying takes a backup and leaves other months alone", async () => {
  const nov = await ask(s2, { type: "late", date: "2026-11-30", time: "10:00" }); await approve(nov.id);
  const dec = await ask(s2, { type: "late", date: "2026-12-14", time: "09:30" }); await approve(dec.id);
  punch(s2, "2026-11-30", "10:00", "17:00"); punch(s2, "2026-12-14", "09:30", "17:00");
  assert.equal(row(dec.id).allow_min, null, "not applied yet");
  assert.equal((await day(s2, "2026-12-14")).latePerm, undefined);
  assert.equal((await s.c.get("/api/perm-allowance/preview?month=2026-12")).status, 403);
  const pv = (await hr.c.get("/api/perm-allowance/preview?month=2026-12")).data;
  const p = pv.rows.find((r) => r.employee.emp_no === "PS2");
  assert.equal(pv.applied, false); assert.equal(p.used, 30); assert.equal(p.within, 30); assert.equal(p.over, 0);
  assert.ok(p.after.worked - p.before.worked === 30, JSON.stringify(p));
  assert.equal(p.after.compliance, p.before.compliance, "compliance unchanged: approved minutes were never late");
  const before = t.db.prepare("SELECT count(*) n FROM hr_backups").get().n;
  const ap = await hr.c.post("/api/perm-allowance/apply", { month: "2026-12" });
  assert.equal(ap.status, 200, JSON.stringify(ap.data)); assert.ok(ap.data.backup);
  assert.equal(t.db.prepare("SELECT count(*) n FROM hr_backups").get().n, before + 1, "a backup first");
  assert.equal(row(dec.id).allow_min, 30); assert.equal(row(dec.id).hr_class, "allowance");
  assert.equal(row(nov.id).allow_min, null, "November untouched until HR applies it");
  assert.equal((await day(s2, "2026-11-30")).latePerm, undefined);
  assert.equal((await hr.c.post("/api/perm-allowance/apply", { month: "2027-01" })).status, 400, "not a future month");
});

test("approved late 30 min: not late, compliance unchanged, the 30 minutes count as worked", async () => {
  const r = await ask(s, { type: "late", date: "2026-12-01", time: "09:30" }); await approve(r.id);
  punch(s, "2026-12-01", "09:30", "17:00");
  const d = await day(s, "2026-12-01");
  assert.equal(d.status, "present"); assert.equal(d.late, 0); assert.equal(d.latePerm, 30);
  assert.equal(d.worked, 7 * 60, "6:30 on site after the break + 30 approved");
  assert.equal(row(r.id).allow_min, 30); assert.equal(row(r.id).hr_class, "allowance");
});

test("arrived 50 minutes late with 30 approved → 20 minutes late; early leave the same", async () => {
  const r = await ask(s, { type: "late", date: "2026-12-02", time: "09:30" }); await approve(r.id);
  punch(s, "2026-12-02", "09:50", "17:00");
  let d = await day(s, "2026-12-02");
  assert.equal(d.late, 20); assert.equal(d.latePerm, 30);
  const e = await ask(s, { type: "early", date: "2026-12-03", time: "17:30" }); await approve(e.id); // the day ends at 18:00
  punch(s, "2026-12-03", "09:00", "17:10");
  d = await day(s, "2026-12-03");
  assert.equal(d.early, 20, "left 20 minutes before the approved time"); assert.equal(d.earlyPerm, 30);
  const sum = (await hr.c.get(`/api/attendance/employee/${s.emp.id}?month=2026-12`)).data.summary;
  assert.equal(sum.latePermDays, 2); assert.equal(sum.earlyPermDays, 1);
});

test("the allowance: within → automatic; over → approved, waits for HR with the suggestion; HR from annual leave deducts, changing it returns", async () => {
  const br = await ask(s, { type: "break", date: "2026-12-07", time: "12:00", end_time: "13:00" }); await approve(br.id);
  const l2 = await ask(s, { type: "late", date: "2026-12-08", time: "10:30" }); await approve(l2.id); // 30+30+30+60+90 = 240: the allowance is used up
  let u = (await s.c.get("/api/perm-allowance/usage")).data.usage;
  assert.equal(u.used, 240); assert.equal(u.remaining, 0);
  const pend = await ask(s, { type: "late", date: "2026-12-09", time: "10:00" });
  const list = (await mgr.c.get("/api/requests?scope=approvals")).data.items.find((x) => x.id === pend.id);
  assert.equal(list.usage.remaining, 0, "the manager sees the same figures"); assert.equal(list.usage.pending, 60);
  const bal0 = await balance(s);
  await approve(pend.id);
  assert.equal(row(pend.id).over_min, 60); assert.equal(row(pend.id).allow_min, 0); assert.equal(row(pend.id).hr_class, null);
  assert.equal(await balance(s), bal0, "nothing deducted before HR confirms");
  const q = (await hr.c.get("/api/attendance/hr-queue")).data.over;
  assert.ok(q.some((x) => x.id === pend.id && x.suggestion === "leave"));
  const det = (await hr.c.get(`/api/requests/${pend.id}`)).data;
  assert.equal(det.suggestion, "leave"); assert.ok(det.classes.includes("leave"));
  assert.equal((await hr.c.post(`/api/requests/${br.id}/hr`, { class: "leave" })).status, 409, "within the allowance: nothing to classify");
  assert.equal((await hr.c.post(`/api/requests/${pend.id}/hr`, { class: "leave" })).status, 200);
  assert.equal(bal0 - (await balance(s)), 60, "1 hour of an 8-hour day = 1/8 day (480 balance minutes a day)");
  assert.ok(!(await hr.c.get("/api/attendance/hr-queue")).data.over.some((x) => x.id === pend.id), "settled");
  assert.equal((await hr.c.post(`/api/requests/${pend.id}/hr`, { class: "unpaid" })).status, 200);
  assert.equal(await balance(s), bal0, "changing it returns the hours");
  // the over minutes still count as working time (not a violation)
  punch(s, "2026-12-09", "10:00", "17:00");
  const d = await day(s, "2026-12-09"); assert.equal(d.late, 0); assert.equal(d.latePerm, 60);
  // reports: within / over, remaining
  const rep = (await hr.c.get("/api/reports/permissions?from=2026-12-01&to=2026-12-31")).data.items.find((x) => x.employee.emp_no === "PS1");
  assert.equal(rep.within, 240); assert.equal(rep.over, 60); assert.equal(rep.remaining, 0); assert.equal(rep.classes.allowance, 240); assert.equal(rep.classes.unpaid, 60);
  const mon = (await hr.c.get(`/api/attendance/employee/${s.emp.id}?month=2026-12`)).data.summary;
  assert.equal(mon.permWithin, 240); assert.equal(mon.permOver, 60);
});

test("cancelling a permission gives the allowance back to the next one; 'Not used' adds nothing", async () => {
  const br = t.db.prepare("SELECT id FROM leave_requests WHERE employee_id=? AND type='break' AND start_date='2026-12-07'").get(s.emp.id).id;
  assert.equal((await mgr.c.post(`/api/requests/${br}/cancel`, {})).status, 200);
  const later = t.db.prepare("SELECT * FROM leave_requests WHERE employee_id=? AND start_date='2026-12-09'").get(s.emp.id);
  assert.equal(later.allow_min, 60); assert.equal(later.over_min, 0); assert.equal(later.hr_class, "allowance", "back within the allowance");
  const { reallocate } = await import("../server/perm-allowance.mjs");
  const e = t.db.prepare("SELECT id FROM leave_requests WHERE employee_id=? AND type='early' AND start_date='2026-12-03'").get(s.emp.id).id;
  t.db.prepare("UPDATE leave_requests SET minutes=0, details=? WHERE id=?").run(JSON.stringify({ not_used: true }), e);
  reallocate(t.db, s.emp.id, "2026-12-03");
  assert.equal(row(e).allow_min, 0);
  assert.equal((await s.c.get("/api/perm-allowance/usage")).data.usage.used, 30 + 30 + 90 + 60);
});

test("one permission is at most 2 hours (ask for leave instead); a new month starts from zero", async () => {
  const r = await s.c.post("/api/requests", { type: "late", date: "2026-12-10", time: "11:30", reason: "x" });
  assert.equal(r.status, 400, JSON.stringify(r.data)); assert.equal(r.data.error, "perm_too_long"); assert.match(r.data.message, /leave instead/);
  assert.equal((await s.c.post("/api/requests", { type: "break", date: "2026-12-10", time: "11:00", end_time: "13:30", reason: "x" })).status, 400);
  const jan = await ask(s, { type: "late", date: "2027-01-04", time: "09:30" }); await approve(jan.id);
  const u = (await s.c.get("/api/perm-allowance/usage?month=2027-01")).data.usage;
  assert.equal(u.used, 30); assert.equal(u.remaining, 210); assert.equal(u.active, true, "a month after the applied one follows the rule");
  assert.equal(row(jan.id).hr_class, "allowance");
  assert.equal((await s2.c.get(`/api/perm-allowance/usage?employee_id=${s.emp.id}`)).status, 403, "a colleague can't see it");
  assert.equal((await mgr.c.get(`/api/perm-allowance/usage?employee_id=${s.emp.id}`)).status, 200, "the manager can");
});
