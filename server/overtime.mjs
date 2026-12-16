// Overtime pay: extra time after hours counts once the manager has approved it (final). The portal holds
// no salaries, so it gives Accounts the hours: each request's minutes split into daytime and night (or rest day /
// official holiday) hours, with the multiplier for each, and the "paid hours" (hours × multiplier). Accounts multiply by the
// person's hourly basic wage in payroll.
import { getSetting } from "./db.mjs";
import { send, sendRaw, HttpError } from "./http.mjs";
import { clockMin, DAY } from "./leave.mjs";
import { isRestDay, firstArrival } from "./shifts.mjs";

export const OT_DEFAULTS = { overtime_rate_day: 1.25, overtime_rate_night: 1.5, overtime_night_start: "21:00" };

export const overtimeRates = (db) => Object.fromEntries(Object.entries(OT_DEFAULTS).map(([k, v]) => [k, getSetting(db, k, v)]));

/** The rates an approved request is paid at: those stored when it was approved, else today's. */
export function ratesFor(db, r) {
  const d = typeof r.details === "string" ? JSON.parse(r.details || "{}") : r.details || {};
  if (d.ot_rates) return d.ot_rates;
  const s = overtimeRates(db);
  return { day: s.overtime_rate_day, night: s.overtime_rate_night, night_start: s.overtime_night_start };
}

/** Split one overtime request into daytime / night minutes and the paid minutes. Rest days and holidays: all at the night rate,
 * and never less than one daily basic wage (Art. 72: 100% of the daily basic wage on top of the day's wage) — `min_day`. */
export function overtimePay(r, rates, holidays) {
  const from = clockMin(r.early_time), to = clockMin(r.end_time);
  const minutes = from !== null && to !== null && to > from ? to - from : r.minutes || 0;
  const offDay = isRestDay(r.start_date) || holidays.has(r.start_date);
  let night = 0;
  if (offDay) night = minutes;
  else if (from !== null && to !== null) {
    const ns = clockMin(rates.night_start) ?? 21 * 60;
    night = Math.max(0, to - Math.max(from, ns)) + Math.max(0, Math.min(to, 6 * 60) - from); // after night start, or before 06:00
    night = Math.min(night, minutes);
  }
  const day = minutes - night, byHours = Math.round(day * rates.day + night * rates.night);
  const minDay = offDay && minutes > 0 && byHours < DAY;
  return { minutes, day_min: day, night_min: night, off_day: offDay, min_day: minDay, paid_min: minDay ? DAY : byHours };
}

/** Art. 71: basic plus extra hours at most 12 a day. The day runs from the person's first arrival to the end of the extra
 * time; over 12 hours is flagged to the approver, HR and Accounts (not refused: the hours were worked and are paid). */
export const MAX_DAY_MIN = 12 * 60;
export function longDay(db, r) {
  const to = clockMin(r.end_time) ?? (clockMin(r.early_time) !== null && r.minutes ? clockMin(r.early_time) + r.minutes : null);
  const from = firstArrival(db, { id: r.employee_id }, r.start_date);
  if (to === null || from === null || to <= from) return { day_span_min: null, over_12h: false };
  return { day_span_min: to - from, over_12h: to - from > MAX_DAY_MIN };
}

export function registerOvertime(api, ctx) {
  const { db } = ctx;
  api.get("/api/reports/overtime", (req, res) => {
    if (!["hr", "admin", "accounts", "ceo", "chairman"].includes(req.sess.user.role)) throw new HttpError(403, "forbidden", "You do not have permission for this");
    const month = /^\d{4}-\d{2}$/.test(req.query.get("month") || "") ? req.query.get("month") : ctx.today().slice(0, 7);
    const holidays = new Set(getSetting(db, "official_holidays", []).map((h) => h.date));
    const rows = db.prepare(`SELECT r.*, e.emp_no, e.name_ar, e.name_en, d.name_ar dept_ar, d.name_en dept_en FROM leave_requests r
      JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE r.type='overtime' AND r.status='approved' AND coalesce(r.hr_class,'')<>'refused' AND substr(r.start_date,1,7)=? ORDER BY e.name_ar, r.start_date`).all(month).filter((r) => {
      // with a compensation decision (Settings › Business trips & compensation): only pay the CEO approved reaches Accounts;
      // replacement leave or a decision still waiting stay out. No compensation on it (compensation switched off, or settled
      // as before when it was switched off): the approved hours at the multipliers, as before
      const c = (JSON.parse(r.details || "{}") || {}).comp;
      return !c || !c.needed || (c.final && c.final.kind === "pay");
    }).map((r) => {
      const rates = ratesFor(db, r), c = (JSON.parse(r.details || "{}") || {}).comp;
      return { id: r.id, approved_pay: c && c.final ? c.final.amount : null, employee: { id: r.employee_id, emp_no: r.emp_no, name_ar: r.name_ar, name_en: r.name_en, dept_ar: r.dept_ar, dept_en: r.dept_en },
        date: r.start_date, from: r.early_time, to: r.end_time, rates, ...overtimePay(r, rates, holidays), ...longDay(db, r) };
    });
    // replacement leave not used by its expiry: paid instead (Labour Law Art. 71–72), in the month it expired
    for (const r of db.prepare(`SELECT r.*, e.emp_no, e.name_ar, e.name_en, d.name_ar dept_ar, d.name_en dept_en FROM leave_requests r
      JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE r.type IN ('overtime','trip') AND r.status='approved' AND r.details LIKE '%"to_pay":true%' ORDER BY e.name_ar, r.start_date`).all()) {
      const x = (JSON.parse(r.details || "{}") || {}).comp, ex = x && x.expired;
      if (!ex || !ex.to_pay || !ex.minutes || String(ex.date || ex.at).slice(0, 7) !== month) continue;
      const rates = ratesFor(db, r);
      // extra time: its paid hours for the unused share; a trip's rest days: one daily basic wage a day (Art. 72)
      const full = r.type === "overtime" ? overtimePay(r, rates, holidays) : null;
      const share = full && ex.credited ? ex.minutes / ex.credited : 1;
      const minutes = full ? Math.round(full.minutes * share) : ex.minutes;
      rows.push({ id: r.id, unused_comp: true, type: r.type, approved_pay: null, employee: { id: r.employee_id, emp_no: r.emp_no, name_ar: r.name_ar, name_en: r.name_en, dept_ar: r.dept_ar, dept_en: r.dept_en },
        date: r.start_date, from: r.early_time, to: r.end_time, rates, minutes, day_min: full ? Math.round(full.day_min * share) : 0, night_min: full ? Math.round(full.night_min * share) : minutes,
        off_day: full ? full.off_day : true, min_day: false, paid_min: full ? Math.round(full.paid_min * share) : ex.minutes, day_span_min: null, over_12h: false });
    }
    const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
    const totals = { minutes: sum("minutes"), day_min: sum("day_min"), night_min: sum("night_min"), paid_min: sum("paid_min") };
    if (req.query.get("format") === "csv") {
      const hrs = (m) => (m / 60).toFixed(2);
      const lines = [["Employee ID", "Name (Arabic)", "Name (English)", "Department", "Date", "From", "To", "Rest day / holiday", "Hours", "Daytime hours", "Day rate", "Night / rest-day hours", "Night rate", "Paid hours (x rate; a rest day / holiday at least one daily basic wage = 8 h)", "Working day (first arrival to end)", "Over 12 hours (Art. 71)", "Unused replacement leave paid (Art. 71-72)"].join(",")];
      for (const x of rows) lines.push([x.employee.emp_no, x.employee.name_ar, x.employee.name_en, x.employee.dept_en || x.employee.dept_ar || "", x.date, x.from, x.to,
        x.off_day ? "Yes" : "No", hrs(x.minutes), hrs(x.day_min), x.rates.day, hrs(x.night_min), x.rates.night, hrs(x.paid_min), x.day_span_min === null ? "" : hrs(x.day_span_min), x.over_12h ? "Yes" : "No", x.unused_comp ? "Yes" : ""].map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","));
      lines.push("", `"Total","","","","","","","","${hrs(totals.minutes)}","${hrs(totals.day_min)}","","${hrs(totals.night_min)}","","${hrs(totals.paid_min)}"`);
      return sendRaw(req, res, 200, Buffer.from("﻿" + lines.join("\r\n"), "utf8"), "text/csv; charset=utf-8",
        { "Content-Disposition": `attachment; filename="overtime-${month}.csv"`, "Cache-Control": "no-store" });
    }
    send(req, res, 200, { month, rows, totals, rates: overtimeRates(db) });
  });
}
