// Business trips (رحلة عمل) and compensation: one request for the whole trip; manager → HR (→ CEO outside Oman);
// worked days in attendance with no check-in needed and check-ins accepted by themselves; the allowance per day / night;
// rest days and holidays compensated; overtime compensation decided by the right people (pay: HR proposes, the CEO
// approves, the Chairman above the limit); Settings (Admin edits, HR views, logged old → new). Made-up people only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { fileForPerson } from "../server/requests.mjs";
import { runCompExpiry } from "../server/trips.mjs";

const OFFICE = { lat: 23.588, lng: 58.3829 }, FAR = { lat: 33.3152, lng: 44.3661 };
const jpg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
let t, admin, hr, mgr, ceo, chair, acc, s, dept;
const at = (day, clock = "09:00") => { t.app.ctx.fakeToday = day; t.app.ctx.fakeClock = clock; };
const req = (id) => t.db.prepare("SELECT * FROM leave_requests WHERE id=?").get(id);
const det = (id) => JSON.parse(req(id).details || "{}");
const trip = (over = {}) => ({ type: "trip", start: "2026-11-03", end: "2026-11-09", country: "العراق", city: "بغداد", outside_oman: true, reason: "اجتماع مع مورّد", preference: { choice: "leave", comment: "أفضّل أياماً بديلة" }, ...over });
const ci = (p, kind, where = OFFICE, reason = "") => p.c.upload(`/api/attendance/checkin?kind=${kind}&lat=${where.lat}&lng=${where.lng}&acc=10&device=d1${reason ? `&reason=${encodeURIComponent(reason)}` : ""}`, jpg, "image/jpeg");
const ledger = (id) => t.db.prepare("SELECT kind, minutes FROM leave_ledger WHERE request_id=? ORDER BY id").all(id).map((x) => ({ ...x }));

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-01" });
  admin = await adminClient(t.base);
  await admin.put("/api/settings", { att_sites: [{ name_ar: "المكتب", name_en: "Office", lat: OFFICE.lat, lng: OFFICE.lng, radius_m: 200 }] });
  dept = (await admin.post("/api/departments", { name_ar: "المشاريع", name_en: "Projects" })).data.department;
  hr = await makePerson(t.base, admin, { emp_no: "TH1", name_ar: "موارد", join_date: "2020-01-01" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "TM1", name_ar: "مدير", join_date: "2020-01-01" }, "manager");
  ceo = await makePerson(t.base, admin, { emp_no: "TC1", name_ar: "تنفيذي", join_date: "2020-01-01" }, "ceo");
  chair = await makePerson(t.base, admin, { emp_no: "TR1", name_ar: "رئيس المجلس", join_date: "2020-01-01" }, "chairman");
  acc = await makePerson(t.base, admin, { emp_no: "TA1", name_ar: "محاسب", join_date: "2020-01-01" }, "accounts");
  await admin.put("/api/settings", { managers_approver_employee_id: ceo.emp.id, chairman_employee_id: chair.emp.id });
  // these tests cover the compensation flow: switched on (it is off by default until the method is decided)
  assert.equal((await admin.put("/api/settings/trips", { comp_enabled: true })).status, 200);
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  s = await makePerson(t.base, admin, { emp_no: "TS1", name_ar: "موظف تجريبي", name_en: "Test Staff", join_date: "2020-01-01", department_id: dept.id, opening_days: 10 }, "staff");
  await s.c.post("/api/attendance/checkin/consent", {});
  await hr.c.put("/api/settings/allowances", { mission_day_allowance: 5, mission_night_allowance: 10 });
});
after(async () => { await t.close(); });

test("Settings › Business trips & compensation: Admin edits, HR views, each change logged old → new", async () => {
  const v = await hr.c.get("/api/settings/trips");
  assert.equal(v.status, 200); assert.equal(v.data.editable, false);
  assert.equal(v.data.rules.default_option, "leave"); assert.equal(v.data.rules.leave_valid_months, 3); assert.equal(v.data.rules.chain.outside_ceo, true);
  assert.equal((await s.c.get("/api/settings/trips")).status, 403);
  assert.equal((await hr.c.put("/api/settings/trips", { pay_limit: 5 })).status, 403, "HR views only");
  // Labour Law Art. 71–72: no "no compensation", and rest days inside a trip always count
  assert.equal((await admin.put("/api/settings/trips", { options: { none: true } })).data.field, "options.none");
  assert.equal((await admin.put("/api/settings/trips", { rest_counts: false })).data.field, "rest_counts");
  assert.equal(v.data.rules.options.none, false); assert.equal(v.data.rules.rest_counts, true);
  const bad = await admin.put("/api/settings/trips", { options: { leave: false }, default_option: "leave" });
  assert.equal(bad.status, 400); assert.equal(bad.data.field, "default_option");
  const ok = await admin.put("/api/settings/trips", { pay_limit: 100, leave_valid_months: 2 });
  assert.equal(ok.status, 200); assert.deepEqual(ok.data.changed.sort(), ["leave_valid_months", "pay_limit"]);
  const h = (await hr.c.get("/api/settings/trips")).data.history[0];
  assert.deepEqual(h.before, { pay_limit: 0, leave_valid_months: 3 }); assert.deepEqual(h.after, { pay_limit: 100, leave_valid_months: 2 });
  await admin.put("/api/settings/trips", { pay_limit: 0, leave_valid_months: 3 });
});

test("a trip outside Oman: one request, manager → HR → CEO; the allowance per day and night; rest days compensated", async () => {
  at("2026-11-01");
  const miss = await s.c.post("/api/requests", trip({ country: "" }));
  assert.equal(miss.status, 400); assert.equal(miss.data.field, "country");
  assert.equal((await s.c.post("/api/requests", trip({ outside_oman: undefined }))).data.field, "outside_oman");
  const r = (await s.c.post("/api/requests", trip())).data.request;
  assert.equal(r.type, "trip"); assert.equal(r.approver_user_id, mgr.user.id);
  let d = det(r.id);
  assert.equal(d.days, 7); assert.equal(d.nights, 6); assert.deepEqual(d.rest_days, ["2026-11-06", "2026-11-07"]);
  assert.equal(d.comp.needed, true); assert.equal(d.comp.pref.choice, "leave");
  // never "no compensation" for work done (Labour Law Art. 71–72): if it didn't happen, the request is rejected
  const none = await mgr.c.post(`/api/requests/${r.id}/approve`, { comp: { kind: "none", reason: "ضمن المهام" } });
  assert.equal(none.status, 400); assert.equal(none.data.field, "comp"); assert.match(none.data.message, /Labour Law/);
  // overlapping dates refused
  assert.equal((await s.c.post("/api/requests", trip({ start: "2026-11-05", end: "2026-11-06" }))).status, 409);
  let a = await mgr.c.post(`/api/requests/${r.id}/approve`, { comp: { kind: "as_requested" } });
  assert.equal(a.data.request.status, "pending"); assert.equal(a.data.request.route_reason, "hr_final");
  a = await hr.c.post(`/api/requests/${r.id}/approve`, { comp: { kind: "leave", qty: 2, reason: "" } });
  assert.equal(a.data.request.route_reason, "ceo_final", "outside Oman: the CEO last");
  assert.equal(a.data.request.approver_user_id, ceo.user.id);
  a = await ceo.c.post(`/api/requests/${r.id}/approve`, { comp: { kind: "as_requested" } });
  assert.equal(a.data.request.status, "approved");
  d = det(r.id);
  assert.equal(d.allowance, 7 * 5 + 6 * 10); assert.deepEqual(d.rates, { day: 5, night: 10 });
  assert.equal(d.comp.stage, "final"); assert.equal(d.comp.final.kind, "leave"); assert.equal(d.comp.final.qty, 2); assert.equal(d.comp.final.unit, "days");
  assert.equal(d.comp.final.expires, "2027-02-01");
  assert.deepEqual(ledger(r.id), [{ kind: "comp_credit", minutes: 960 }]);
  assert.equal(d.comp.steps.length, 3, "each approver's choice kept");
  // the employee sees the final decision, not the steps
  const mine = (await s.c.get(`/api/requests/${r.id}`)).data;
  assert.equal(JSON.parse(mine.request.details).comp.steps, undefined); assert.equal(JSON.parse(mine.request.details).comp.final.kind, "leave");
  // the allowances report lists the trip
  const rep = (await acc.c.get("/api/reports/mission-allowances?month=2026-11")).data;
  const row = rep.rows.find((x) => x.id === r.id);
  assert.equal(row.type, "trip"); assert.equal(row.allowance, 95); assert.equal(row.nights, 6);
});

test("during the trip: no check-in needed, a check-in from there is accepted by itself; Business trip in attendance", async () => {
  at("2026-11-04", "09:10");
  const c = await ci(s, "in", FAR);
  assert.equal(c.status, 201, JSON.stringify(c.data)); assert.deepEqual(c.data.checkin.flags, []);
  const row = t.db.prepare("SELECT * FROM att_checkins WHERE id=?").get(c.data.checkin.id);
  assert.ok(row.trip_request_id); assert.equal(row.outside, 1, "kept with its location");
  assert.equal((await mgr.c.get("/api/attendance/checkins/pending")).data.items.length, 0, "no approval entry");
  at("2026-11-12", "10:00");
  const sheet = (await hr.c.get(`/api/attendance/employee/${s.emp.id}?month=2026-11`)).data;
  const days = sheet.days.filter((x) => x.date >= "2026-11-03" && x.date <= "2026-11-09");
  assert.ok(days.every((x) => x.status === "trip"), JSON.stringify(days.map((x) => x.status)));
  assert.equal(sheet.summary.trip, 7); assert.equal(sheet.summary.tripRest, 2);
  assert.ok(!sheet.days.some((x) => x.date === "2026-11-05" && x.status === "absent"));
});

test("inside Oman: manager → HR only; HR turns pending outside check-ins into a trip", async () => {
  at("2026-11-16", "09:05");
  const c = await ci(s, "in", FAR, "زيارة موقع");
  assert.equal(c.status, 201);
  assert.equal((await mgr.c.get("/api/attendance/checkins/pending")).data.items.length, 1);
  assert.equal((await s.c.post("/api/trips/from-checkins", {})).status, 403);
  const f = await hr.c.post("/api/trips/from-checkins", { employee_id: s.emp.id, start: "2026-11-16", end: "2026-11-17", country: "عُمان", city: "صلالة", outside_oman: false, reason: "متابعة مشروع" });
  assert.equal(f.status, 201, JSON.stringify(f.data)); assert.equal(f.data.linked, 1);
  assert.equal((await mgr.c.get("/api/attendance/checkins/pending")).data.items.length, 0, "held with the trip request");
  const id = f.data.request.id;
  assert.equal(det(id).comp.needed, false, "no rest day inside");
  await mgr.c.post(`/api/requests/${id}/approve`, {});
  const a = await hr.c.post(`/api/requests/${id}/approve`, {});
  assert.equal(a.data.request.status, "approved", "no CEO step inside Oman");
  assert.equal(t.db.prepare("SELECT flag_status FROM att_checkins WHERE id=?").get(c.data.checkin.id).flag_status, "accepted");
});

test("shorten, extend (through the approvals again) and cancel before it starts", async () => {
  at("2026-11-20");
  const r = (await s.c.post("/api/requests", trip({ start: "2026-11-24", end: "2026-11-29", outside_oman: false, preference: "any" }))).data.request;
  await mgr.c.post(`/api/requests/${r.id}/approve`, { comp: { kind: "leave", qty: 2 } });
  await hr.c.post(`/api/requests/${r.id}/approve`, { comp: { kind: "leave", qty: 2 } });
  assert.equal(req(r.id).status, "approved"); assert.deepEqual(ledger(r.id), [{ kind: "comp_credit", minutes: 960 }]);
  // shorter: back before the weekend — no rest day left, the replacement leave is taken back, the allowance recalculated
  const sh = await s.c.post(`/api/requests/${r.id}/trip-change`, { end: "2026-11-26", reason: "انتهى العمل مبكراً" });
  assert.equal(sh.status, 200, JSON.stringify(sh.data));
  const d = det(r.id);
  assert.equal(d.days, 3); assert.deepEqual(d.rest_days, []); assert.equal(d.allowance, 3 * 5 + d.nights * 10);
  assert.equal(ledger(r.id).reduce((a, x) => a + x.minutes, 0), 0);
  // longer: a new request for the extra days, through the same approvals
  const ex = await s.c.post(`/api/requests/${r.id}/trip-change`, { end: "2026-11-28", reason: "تمديد الاجتماعات" });
  assert.equal(ex.status, 201); assert.equal(ex.data.extension.status, "pending"); assert.equal(ex.data.extension.start_date, "2026-11-27");
  assert.equal(JSON.parse(ex.data.extension.details).extends, r.id);
  // cancel an approved trip before it starts
  assert.equal((await s.c.post(`/api/requests/${r.id}/cancel`, { comment: "أُلغي الاجتماع" })).status, 200);
});

test("overtime: HR proposes the pay, the CEO approves it (the Chairman above the limit); Accounts sees approved pay only", async () => {
  at("2026-11-10", "20:00");
  const file = () => fileForPerson(t.app.ctx, s.emp, s.user.id, { type: "overtime", start_date: "2026-11-10", end_date: "2026-11-10", early_time: "17:00", end_time: "20:00", minutes: 180, reason: "تسليم" });
  const o = file();
  assert.equal(det(o.id).comp.needed, true);
  assert.equal((await s.c.post(`/api/requests/${o.id}/preference`, { choice: "pay", comment: "" })).status, 200);
  // the manager approves the overtime; pay is HR's to propose
  const a = await mgr.c.post(`/api/requests/${o.id}/approve`, { comp: { kind: "as_requested" } });
  assert.equal(a.data.request.status, "approved");
  assert.equal(det(o.id).comp.stage, "decide");
  assert.equal((await mgr.c.post(`/api/requests/${o.id}/comp`, { comp: { kind: "pay", amount: 30 } })).status, 403);
  assert.ok((await hr.c.get("/api/comp/pending")).data.items.some((x) => x.id === o.id));
  let x = await hr.c.post(`/api/requests/${o.id}/comp`, { comp: { kind: "pay", amount: 30, reason: "3 ساعات" } });
  assert.equal(x.data.stage, "ceo");
  assert.equal((await acc.c.get("/api/reports/compensation?month=2026-11")).data.rows.length, 0, "never a proposed amount");
  assert.ok(!(await acc.c.get("/api/reports/overtime?month=2026-11")).data.rows.some((r) => r.id === o.id));
  assert.equal(JSON.parse((await acc.c.get(`/api/requests/${o.id}`)).data.request.details).comp.proposal, undefined);
  assert.equal((await hr.c.post(`/api/requests/${o.id}/comp`, { action: "approve" })).status, 403, "only the CEO");
  x = await ceo.c.post(`/api/requests/${o.id}/comp`, { action: "approve" });
  assert.equal(x.data.stage, "final");
  const rep = (await acc.c.get("/api/reports/compensation?month=2026-11")).data;
  assert.equal(rep.total, 30);
  assert.equal((await acc.c.get("/api/reports/overtime?month=2026-11")).data.rows.find((r) => r.id === o.id).approved_pay, 30);
  // above the limit: the Chairman's second approval
  await admin.put("/api/settings/trips", { pay_limit: 50 });
  const o2 = file();
  await mgr.c.post(`/api/requests/${o2.id}/approve`, { comp: { kind: "pay", amount: 80 } });
  await hr.c.post(`/api/requests/${o2.id}/comp`, { comp: { kind: "pay", amount: 80 } });
  assert.equal((await ceo.c.post(`/api/requests/${o2.id}/comp`, { action: "approve" })).data.stage, "chair");
  assert.equal((await ceo.c.post(`/api/requests/${o2.id}/comp`, { action: "approve" })).status, 403);
  assert.equal((await chair.c.post(`/api/requests/${o2.id}/comp`, { action: "reject" })).status, 400, "a reason to send it back");
  assert.equal((await chair.c.post(`/api/requests/${o2.id}/comp`, { action: "approve" })).data.stage, "final");
  // replacement leave instead, in the hours or days set; unused by its expiry, it is paid instead (Art. 71–72)
  const o4 = file();
  await mgr.c.post(`/api/requests/${o4.id}/approve`, {});
  await hr.c.post(`/api/requests/${o4.id}/comp`, { comp: { kind: "leave", qty: 0.5 } });
  assert.deepEqual(ledger(o4.id), [{ kind: "comp_credit", minutes: 240 }]);
  const exp = det(o4.id).comp.final.expires;
  // a week before: the person and the manager are reminded (once)
  const before = t.db.prepare("SELECT count(*) n FROM notifications").get().n;
  const early = runCompExpiry(t.app.ctx, new Date(Date.parse(exp) - 5 * 864e5).toISOString().slice(0, 10));
  assert.ok(det(o4.id).comp.expiry_reminded); assert.ok(t.db.prepare("SELECT count(*) n FROM notifications").get().n > before);
  assert.equal(early + runCompExpiry(t.app.ctx, "2027-03-01"), 2, "the trip's 2 days and this half day, unused");
  assert.equal(ledger(o4.id).reduce((a, x) => a + x.minutes, 0), 0);
  assert.equal(det(o4.id).comp.expired.to_pay, true);
  // … and it reaches Accounts in the overtime report of the month it expired
  const months = [...new Set(t.db.prepare("SELECT details FROM leave_requests WHERE details LIKE '%\"to_pay\":true%'").all().map((x) => JSON.parse(x.details).comp.expired.date.slice(0, 7)))];
  const otRep = (await Promise.all(months.map((m) => acc.c.get(`/api/reports/overtime?month=${m}`)))).flatMap((x) => x.data.rows);
  const row = otRep.find((x) => x.id === o4.id);
  assert.ok(row && row.unused_comp); assert.equal(row.minutes, 180, "all of the 3 h, unused"); assert.ok(row.paid_min >= 180);
  assert.ok(otRep.some((x) => x.unused_comp && x.type === "trip" && x.paid_min === 960), "the trip's 2 rest days: 2 daily basic wages");
  await admin.put("/api/settings/trips", { pay_limit: 0 });
});

test("returned to discuss: the employee changes the preference and sends it again", async () => {
  at("2026-11-21");
  const r = (await s.c.post("/api/requests", trip({ start: "2026-12-01", end: "2026-12-06", outside_oman: false, preference: { choice: "pay" } }))).data.request;
  assert.equal((await mgr.c.post(`/api/requests/${r.id}/return`, { comment: "نناقش التعويض" })).data.request.status, "returned");
  assert.equal((await s.c.post(`/api/requests/${r.id}/preference`, { choice: "leave" })).status, 200);
  const again = await s.c.post(`/api/requests/${r.id}/resubmit`, { start: "2026-12-01", end: "2026-12-06", country: "عُمان", city: "صحار", outside_oman: false, reason: "اجتماع", note: "اتفقنا" });
  assert.equal(again.status, 200, JSON.stringify(again.data));
  const d = det(r.id);
  assert.equal(d.comp.pref.choice, "leave"); assert.ok(d.comp.log.some((x) => x.action === "resubmitted"));
  assert.equal(req(r.id).status, "pending");
});

test("Labour Law Art. 72 / 71: extra time on a rest day is a full day's compensation; a working day over 12 hours is flagged", async () => {
  at("2026-11-14", "13:00"); // a Saturday (weekly rest day)
  const o = fileForPerson(t.app.ctx, s.emp, s.user.id, { type: "overtime", start_date: "2026-11-14", end_date: "2026-11-14", early_time: "10:00", end_time: "12:00", minutes: 120, reason: "تسليم" });
  assert.equal(det(o.id).comp.off_day, true);
  const v = (await hr.c.get(`/api/requests/${o.id}`)).data;
  assert.equal(v.comp.suggested, 1, "one day off for the rest day worked, not 2 hours");
  // a weekday: compensated by the hours
  at("2026-11-17", "21:00");
  const w = fileForPerson(t.app.ctx, s.emp, s.user.id, { type: "overtime", start_date: "2026-11-17", end_date: "2026-11-17", early_time: "17:00", end_time: "21:00", minutes: 240, reason: "تسليم" });
  assert.equal(det(w.id).comp.off_day, undefined);
  // arrived 08:00, extra time to 21:00 = 13 hours: flagged (Art. 71), not refused
  t.db.prepare("INSERT INTO att_checkins(employee_id,kind,at,created_at) VALUES(?,?,?,?)").run(s.emp.id, "in", "2026-11-17T08:00:00", "2026-11-17T08:00:00");
  const r = (await hr.c.get(`/api/requests/${w.id}`)).data.request;
  assert.equal(r.over_12h, true); assert.equal(r.day_span_min, 13 * 60);
});
