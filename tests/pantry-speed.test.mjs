// Hospitality › Reports › Response & speed: response = order → Accepted, delivery = order → Delivered; the boxes (averages,
// % within the targets, the slowest), each hospitality staff member fastest first, the trend by day and hour, orders not
// accepted in time flagged and the hospitality staff and HR told once (Admin's switch), targets kept by Admin and HR, and
// who may see it. Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { checkSlowOrders, speedReport } from "../server/pantry-speed.mjs";

let t, admin, hr, ceo, s1, boy1, boy2, menu;
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-29" });
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-601", name_ar: "موارد", name_en: "HR One", join_date: "2020-01-01" }, "hr");
  ceo = await makePerson(t.base, admin, { emp_no: "NAMA-602", name_ar: "التنفيذي", name_en: "Chief", join_date: "2020-01-01" }, "ceo");
  s1 = await makePerson(t.base, admin, { emp_no: "NAMA-603", name_ar: "سالم", name_en: "Salim Test", join_date: "2021-01-01" }, "staff");
  boy1 = await makePerson(t.base, admin, { emp_no: "NAMA-605", name_ar: "سريع", name_en: "Fast One", join_date: "2022-01-01" }, "pantry");
  boy2 = await makePerson(t.base, admin, { emp_no: "NAMA-606", name_ar: "بطيء", name_en: "Slow One", join_date: "2022-01-01" }, "pantry");
  menu = (await s1.c.get("/api/pantry/menu")).data;
});
after(async () => { await t.close(); });
const tea = () => menu.items.find((x) => x.name_en === "Tea").id;
/** an order at a given time (UTC), accepted / delivered after so many minutes */
async function made(at, by, acceptMin, deliverMin) {
  const o = (await s1.c.post("/api/pantry/orders", { items: [{ item_id: tea() }], place: "Room 1" })).data.order;
  const plus = (m) => new Date(Date.parse(at) + m * 60000).toISOString();
  t.db.prepare("UPDATE pantry_orders SET created_at=? WHERE id=?").run(at, o.id);
  if (acceptMin !== null) t.db.prepare("UPDATE pantry_orders SET status='accepted', accepted_at=?, accepted_by=? WHERE id=?").run(plus(acceptMin), by.user.id, o.id);
  if (deliverMin !== null) t.db.prepare("UPDATE pantry_orders SET status='delivered', delivered_at=? WHERE id=?").run(plus(deliverMin), o.id);
  return o.id;
}

test("the report: boxes, each hospitality staff member fastest first, by day and hour, late responses flagged", async () => {
  // 2026-11-23 (Muscat 09:00 and 10:00) and 2026-11-24
  await made("2026-11-23T05:00:00.000Z", boy1, 1, 6);
  await made("2026-11-23T05:30:00.000Z", boy1, 2, 9);
  await made("2026-11-23T06:00:00.000Z", boy2, 7, 20); // a late response (over 5) and a late delivery
  await made("2026-11-24T06:10:00.000Z", boy2, 3, 12);
  const r = (await hr.c.get("/api/pantry/speed?from=2026-11-23&to=2026-11-24")).data;
  assert.deepEqual(r.targets, { response: 2, delivery: 10, alert: 5, late: 15 });
  assert.equal(r.boxes.orders, 4); assert.equal(r.boxes.avgResponse, 3.3); assert.equal(r.boxes.avgDelivery, 11.8);
  assert.equal(r.boxes.respondedOnTime, 50, "2 of 4 within 2 minutes"); assert.equal(r.boxes.deliveredOnTime, 50, "2 of 4 within 10 minutes");
  assert.equal(r.boxes.slowestResponse.minutes, 7); assert.equal(r.boxes.slowestDelivery.minutes, 20); assert.equal(r.boxes.slowestDelivery.taker_en, "Slow One");
  assert.deepEqual(r.staff.filter((x) => x.handled).map((x) => [x.name_en, x.handled, x.avgResponse, x.avgDelivery, x.onTime]),
    [["Fast One", 2, 1.5, 7.5, 100], ["Slow One", 2, 5, 16, 0]], "fastest first");
  assert.deepEqual(r.days.map((d) => [d.day, d.orders, d.avgResponse]), [["2026-11-23", 3, 3.3], ["2026-11-24", 1, 3]]);
  assert.deepEqual(r.hours.map((x) => [x.hour, x.orders]), [[9, 2], [10, 2]], "Muscat hours");
  assert.equal(r.boxes.flagged, 1); assert.equal(r.flagged[0].waited, 7);
});

test("an order not accepted within 5 minutes: flagged once, the hospitality staff and HR told; off → nobody told", async () => {
  const notes = async (p) => (await p.c.get("/api/notifications?limit=50")).data.items.filter((n) => /not accepted/.test(n.title_en));
  const now = new Date();
  const id = await made(new Date(now.getTime() - 6 * 60000).toISOString(), null, null, null);
  const fresh = await made(new Date(now.getTime() - 2 * 60000).toISOString(), null, null, null);
  assert.equal(checkSlowOrders(t.app.ctx, now), 1, "only the one waiting 6 minutes");
  assert.equal(checkSlowOrders(t.app.ctx, now), 0, "once");
  assert.equal((await notes(boy1)).length, 1); assert.equal((await notes(boy2)).length, 1); assert.equal((await notes(hr)).length, 1);
  assert.equal((await notes(hr))[0].link, "#/pantry/reports?tab=speed");
  assert.equal((await notes(s1)).length, 0, "not the person who ordered");
  const day = new Date(Date.now() + 4 * 36e5).toISOString().slice(0, 10);
  const r = speedReport(t.db, day, day, now.toISOString());
  assert.ok(r.flagged.some((f) => f.id === id && f.alerted && !f.accepted));
  // Admin turns the alert off: the other order is never flagged
  assert.equal((await hr.c.put("/api/pantry/speed-targets", { alert_on: false })).status, 403, "the switch is Admin's");
  assert.equal((await admin.put("/api/pantry/speed-targets", { alert_on: false })).data.alertOn, false);
  assert.equal(checkSlowOrders(t.app.ctx, new Date(now.getTime() + 10 * 60000)), 0);
  assert.equal(t.db.prepare("SELECT slow_alert_at FROM pantry_orders WHERE id=?").get(fresh).slow_alert_at, null);
  await admin.put("/api/pantry/speed-targets", { alert_on: true });
});

test("targets: Admin and HR change them (logged); others can't; who may see the report", async () => {
  const r = await hr.c.put("/api/pantry/speed-targets", { response: 3, delivery: 12, alert: 6 });
  assert.equal(r.status, 200); assert.deepEqual(r.data.targets, { response: 3, delivery: 12, alert: 6, late: 15 });
  assert.equal((await hr.c.put("/api/pantry/speed-targets", { late: 11 })).status, 400, "very late is not below the delivery target");
  assert.equal((await hr.c.put("/api/pantry/speed-targets", { late: 18 })).data.targets.late, 18);
  assert.equal(JSON.parse(t.db.prepare("SELECT after FROM audit_log WHERE action='pantry.speed_targets' ORDER BY id DESC").get().after).late, 18);
  const L = (await hr.c.get("/api/pantry/orders?from=2026-11-01&to=2026-11-30")).data;
  assert.equal(L.targets.late, 18, "the order list carries the targets (its colours)");
  assert.ok(L.items.length && L.items[0].items[0].icon, "each item has its menu icon");
  assert.equal((await hr.c.put("/api/pantry/speed-targets", { response: 0 })).status, 400);
  const a = t.db.prepare("SELECT before, after FROM audit_log WHERE action='pantry.speed_targets' AND json_extract(after,'$.late')=15 ORDER BY id DESC").get();
  assert.equal(JSON.parse(a.before).response, 2); assert.equal(JSON.parse(a.after).response, 3);
  assert.equal((await ceo.c.put("/api/pantry/speed-targets", { response: 1 })).status, 403);
  assert.equal((await boy1.c.put("/api/pantry/speed-targets", { response: 1 })).status, 403);
  assert.equal((await ceo.c.get("/api/pantry/speed?from=2026-11-23&to=2026-11-24")).status, 200, "the CEO sees the report");
  assert.equal((await s1.c.get("/api/pantry/speed?from=2026-11-23&to=2026-11-24")).status, 403);
  assert.equal((await boy1.c.get("/api/pantry/speed?from=2026-11-23&to=2026-11-24")).status, 403);
  assert.equal((await hr.c.get("/api/pantry/speed?from=2026-11-23&to=2026-11-24")).data.targets.delivery, 12);
});
