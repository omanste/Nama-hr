/* Hospitality · Response & speed (الضيافة · سرعة الاستجابة والتوصيل), in Hospitality › Reports.
 *  - Response time = from the order to "Accepted"; delivery time = from the order to "Delivered" (minutes).
 *  - Targets (setting "pantry_speed"): respond within 2 minutes, deliver within 10, alert after 5, very late after 15 (the
 *    order list colours a delivery green / orange / red by these) — Admin and HR change them.
 *  - An order still not accepted after the alert time is flagged once: the hospitality staff and HR are told (Admin's switch,
 *    setting "pantry_slow_alert", on by default). Late responses are flagged in the report as well.
 *  - The report for a period: the boxes, each hospitality staff member (fastest first), the trend by day and by hour, and
 *    the flagged orders. Every change of the targets or the switch is in the audit log. */
import { getSetting, setSetting, nowIso } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { notify } from "./notify.mjs";

export const SPEED_DEFAULTS = { response: 2, delivery: 10, alert: 5, late: 15 }; // late: the order list shows a delivery red above it (orange between delivery and late)
export const speedTargets = (db) => {
  const v = getSetting(db, "pantry_speed", null) || {};
  const out = {};
  for (const k of Object.keys(SPEED_DEFAULTS)) out[k] = Number.isFinite(Number(v[k])) && Number(v[k]) > 0 ? Number(v[k]) : SPEED_DEFAULTS[k];
  return out;
};
export const slowAlertOn = (db) => getSetting(db, "pantry_slow_alert", true) !== false;
const mins = (a, b) => (a && b ? Math.max(0, (Date.parse(b) - Date.parse(a)) / 60000) : null);
const r1 = (x) => (x === null || x === undefined ? null : Math.round(x * 10) / 10);
const avg = (xs) => { const v = xs.filter((x) => x !== null); return v.length ? r1(v.reduce((a, b) => a + b, 0) / v.length) : null; };
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);
const iso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
const bad = (m, field) => Object.assign(new HttpError(400, "invalid", m), field ? { field } : {});

/** The speed report for a period (days in Muscat). `now` decides how long a still-waiting order has waited. */
export function speedReport(db, from, to, now = nowIso()) {
  const T = speedTargets(db);
  const rows = db.prepare(`SELECT o.id, o.created_at, o.accepted_at, o.delivered_at, o.status, o.rating, o.accepted_by, o.slow_alert_at, o.employee_id,
      e.name_ar, e.name_en, e.emp_no, ue.name_ar taker_ar, ue.name_en taker_en, u.username taker_username,
      date(o.created_at,'+4 hours') day, CAST(strftime('%H', o.created_at, '+4 hours') AS INTEGER) hour
    FROM pantry_orders o JOIN employees e ON e.id=o.employee_id LEFT JOIN users u ON u.id=o.accepted_by LEFT JOIN employees ue ON ue.id=u.employee_id
    WHERE date(o.created_at,'+4 hours') BETWEEN ? AND ? ORDER BY o.created_at`).all(from, to)
    .map((o) => ({ ...o, resp: mins(o.created_at, o.accepted_at), deliv: o.status === "delivered" ? mins(o.created_at, o.delivered_at) : null }));
  const accepted = rows.filter((o) => o.resp !== null), delivered = rows.filter((o) => o.deliv !== null);
  const slowest = (list, k) => { const o = list.reduce((m, x) => (!m || x[k] > m[k] ? x : m), null); return o ? { minutes: r1(o[k]), id: o.id, at: o.created_at, name_ar: o.name_ar, name_en: o.name_en, taker_ar: o.taker_ar, taker_en: o.taker_en, taker_username: o.taker_username } : null; };
  // flagged: accepted later than the alert time, or still waiting (or never accepted) past it
  const waited = (o) => (o.resp !== null ? o.resp : o.status === "new" ? mins(o.created_at, now) : o.slow_alert_at ? mins(o.created_at, o.slow_alert_at) : null);
  const flagged = rows.filter((o) => { const w = waited(o); return o.slow_alert_at || (w !== null && w > T.alert); })
    .map((o) => ({ id: o.id, at: o.created_at, name_ar: o.name_ar, name_en: o.name_en, emp_no: o.emp_no, status: o.status, waited: r1(waited(o)), accepted: o.resp !== null,
      taker_ar: o.taker_ar, taker_en: o.taker_en, taker_username: o.taker_username, alerted: !!o.slow_alert_at }));
  // each hospitality staff member: everyone with the role, and anyone who took an order in the period
  const staff = db.prepare(`SELECT u.id, u.username, e.name_ar, e.name_en FROM users u LEFT JOIN employees e ON e.id=u.employee_id
    WHERE (u.role='pantry' AND u.active=1) OR u.id IN (SELECT accepted_by FROM pantry_orders WHERE accepted_by IS NOT NULL AND date(created_at,'+4 hours') BETWEEN ? AND ?)`).all(from, to)
    .map((u) => {
      const mine = rows.filter((o) => o.accepted_by === u.id), dl = mine.filter((o) => o.deliv !== null), rated = mine.filter((o) => o.rating);
      return { ...u, handled: mine.length, delivered: dl.length, avgResponse: avg(mine.map((o) => o.resp)), avgDelivery: avg(dl.map((o) => o.deliv)),
        onTime: pct(dl.filter((o) => o.deliv <= T.delivery).length, dl.length), respondedOnTime: pct(mine.filter((o) => o.resp <= T.response).length, mine.length),
        rating: rated.length ? r1(rated.reduce((a, o) => a + o.rating, 0) / rated.length) : null, ratings: rated.length };
    })
    // fastest first: average delivery time, then average response; those with no orders at the end
    .sort((a, b) => (a.handled ? 0 : 1) - (b.handled ? 0 : 1) || (a.avgDelivery ?? 1e9) - (b.avgDelivery ?? 1e9) || (a.avgResponse ?? 1e9) - (b.avgResponse ?? 1e9));
  const days = [];
  // each day of the period up to today (Muscat) — the trend doesn't run into days still to come
  const todayM = new Date(Date.parse(now) + 4 * 36e5).toISOString().slice(0, 10), last = to < todayM ? to : todayM;
  for (let d = new Date(`${from}T00:00:00Z`), end = new Date(`${last}T00:00:00Z`), n = 0; d <= end && n < 400; d.setUTCDate(d.getUTCDate() + 1), n++) {
    const day = d.toISOString().slice(0, 10), list = rows.filter((o) => o.day === day);
    days.push({ day, orders: list.length, avgResponse: avg(list.map((o) => o.resp)), avgDelivery: avg(list.map((o) => o.deliv)) });
  }
  const hours = [...new Set(rows.map((o) => o.hour))].sort((a, b) => a - b).map((hr) => {
    const list = rows.filter((o) => o.hour === hr);
    return { hour: hr, orders: list.length, avgResponse: avg(list.map((o) => o.resp)), avgDelivery: avg(list.map((o) => o.deliv)) };
  });
  return {
    from, to, targets: T, alertOn: slowAlertOn(db),
    boxes: { orders: rows.length, accepted: accepted.length, delivered: delivered.length,
      avgResponse: avg(accepted.map((o) => o.resp)), avgDelivery: avg(delivered.map((o) => o.deliv)),
      respondedOnTime: pct(accepted.filter((o) => o.resp <= T.response).length, accepted.length),
      deliveredOnTime: pct(delivered.filter((o) => o.deliv <= T.delivery).length, delivered.length),
      slowestResponse: slowest(accepted, "resp"), slowestDelivery: slowest(delivered, "deliv"), flagged: flagged.length },
    staff, days, hours, flagged: flagged.reverse().slice(0, 300),
  };
}

/** Every minute: orders still not accepted after the alert time are flagged once, and the hospitality staff and HR told. */
export function checkSlowOrders(ctx, now = new Date()) {
  const { db } = ctx;
  if (!slowAlertOn(db)) return 0;
  const { alert } = speedTargets(db);
  const cutoff = new Date(now.getTime() - alert * 60000).toISOString();
  const list = db.prepare(`SELECT o.id, o.created_at, e.name_ar, e.name_en FROM pantry_orders o JOIN employees e ON e.id=o.employee_id
    WHERE o.status='new' AND o.slow_alert_at IS NULL AND o.created_at <= ?`).all(cutoff);
  if (!list.length) return 0;
  const staff = db.prepare("SELECT id FROM users WHERE role='pantry' AND active=1").all().map((u) => u.id);
  const hr = db.prepare("SELECT id FROM users WHERE role='hr' AND active=1").all().map((u) => u.id);
  for (const o of list) {
    db.prepare("UPDATE pantry_orders SET slow_alert_at=? WHERE id=? AND slow_alert_at IS NULL").run(now.toISOString(), o.id);
    const m = Math.round(mins(o.created_at, now.toISOString()));
    const msg = { title_ar: `⏱️ طلب ضيافة لم يُستلم منذ ${m} دقيقة`, title_en: `⏱️ Hospitality order not accepted for ${m} minutes`,
      body_ar: `طلب ${o.name_ar || o.name_en} ما زال بانتظار الاستلام.`, body_en: `${o.name_en || o.name_ar}'s order is still waiting to be accepted.`, inAppOnly: false };
    if (staff.length) notify(ctx, staff, { ...msg, link: "#/pantry" });
    if (hr.length) notify(ctx, hr, { ...msg, link: "#/pantry/reports?tab=speed" });
  }
  return list.length;
}

export function registerPantrySpeed(api, ctx, mayReport) {
  const { db } = ctx;
  api.get("/api/pantry/speed", (req, res) => {
    if (!mayReport(req.sess)) throw forbidden();
    const from = req.query.get("from"), to = req.query.get("to");
    if (!iso(from) || !iso(to) || from > to) throw bad("Choose the period");
    send(req, res, 200, speedReport(db, from, to));
  });
  // the targets: Admin and HR; the alert switch: Admin
  api.put("/api/pantry/speed-targets", async (req, res) => {
    const role = req.sess.user.role;
    if (!["hr", "admin"].includes(role)) throw forbidden();
    const b = await readJson(req), before = { ...speedTargets(db), alert_on: slowAlertOn(db) }, next = { ...speedTargets(db) };
    for (const k of Object.keys(SPEED_DEFAULTS)) if (k in b) {
      const v = Number(b[k]);
      if (!Number.isFinite(v) || v < 1 || v > 240) throw bad("1–240 minutes", k);
      next[k] = Math.round(v * 10) / 10;
    }
    if (next.late < next.delivery) throw bad("Very late must not be below the delivery target", "late");
    if ("alert_on" in b && b.alert_on !== before.alert_on) {
      if (role !== "admin") throw forbidden();
      if (typeof b.alert_on !== "boolean") throw bad("must be true or false", "alert_on");
      setSetting(db, "pantry_slow_alert", b.alert_on);
    }
    setSetting(db, "pantry_speed", next);
    const after = { ...next, alert_on: slowAlertOn(db) };
    if (JSON.stringify(before) !== JSON.stringify(after)) audit(db, req.sess.user.id, "pantry.speed_targets", "settings", null, before, after);
    send(req, res, 200, { targets: next, alertOn: after.alert_on });
  });
  if (ctx.env.NO_JOBS !== "1") ctx.timers.push(setInterval(() => { try { checkSlowOrders(ctx); } catch (e) { console.error("pantry slow check failed:", e.message); } }, 60e3).unref());
}
