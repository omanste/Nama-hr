/* Work schedules (attendance policy §3), Sunday–Thursday; in Ramadan the day is shorter (6 hours by default, no break). */
import { getSetting } from "./db.mjs";
import { isJuvenile, JUVENILE } from "./law.mjs";

/* Shifts (Admin › Settings › Shifts) — exactly three are offered:
 *   5 Flexible (the default): arrive 08:30–09:15 (on time), the day ends work hours + break after the arrival
 *     (in 08:45 → out 17:45); an arrival before 08:30 counts from 08:30; late counts from 09:15.
 *   6 Shift 10–5 (7 hours) and 7 Shift 10–6 (8 hours), no break: the day ends the required hours after the arrival
 *     (in 10:20 → out 17:20 / 18:20); an arrival before 10:00 counts from 10:00; late counts from 10:00 — so a late
 *     arrival still works the full hours.
 * Each stores its start, end, flexible window, work hours and break (Admin edits them). The older shifts 1–4 stay readable
 * so past attendance keeps the shift it was recorded under; who was on which shift from which day is in shift_history
 * (a change by HR / Admin applies from the next day). The one-hour break is included automatically. */
export const LEGACY_SHIFTS = [1, 2, 3, 4];
export const NEW_SHIFTS = [5, 6, 7, 8];
export const FLEX_SHIFT = 5;
/** 8 Fully flexible: no start time and no lateness — the day is judged only on the hours (work hours + break after the
 * arrival, as a day's presence). Check-ins are expected inside a safety window (06:00–22:00 by default); one outside it is
 * flagged for the manager. Only HR and Admin give or remove it on a profile. */
export const HOURS_SHIFT = 8;
export const isHoursOnly = (n) => Number(n) === HOURS_SHIFT;
export const SHIFTS = [...LEGACY_SHIFTS, ...NEW_SHIFTS];
/** "Exempt from attendance": the last choice in a person's Shift (HR and Admin only). No check-in, no reminders, days not
 * judged (shown as "Exempt"); fingerprint punches are still kept. Stored as shift 0, with its start date in shift_history. */
export const EXEMPT_SHIFT = 0;
export const isShiftNo = (n) => SHIFTS.includes(Number(n)) || Number(n) === EXEMPT_SHIFT;
export const SELF_SHIFTS = []; // staff don't choose their shift: HR / Admin assign it
export const SHIFT_DEFAULTS = { 1: ["08:30", "17:30"], 2: ["09:00", "18:00"], 3: ["10:00", "17:00"], 4: ["10:00", "18:00"] };
export const SHIFT_DEFS = {
  5: { kind: "flex", start: "08:30", end: "17:30", flex_from: "08:30", flex_to: "09:15", work_hours: 8, break_min: 60 },
  // Labour Law Art. 70: at most 8 actual hours, an hour's rest not counted, no more than 6 hours in a row — 10–5 and
  // 10–6 keep their end times with a 1-hour break (the owner's decision, 2026-12-15)
  6: { kind: "late_start", start: "10:00", flex_from: null, flex_to: null, work_hours: 6, break_min: 60 },
  7: { kind: "late_start", start: "10:00", flex_from: null, flex_to: null, work_hours: 7, break_min: 60 },
  8: { kind: "hours_only", start: null, flex_from: null, flex_to: null, work_hours: 8, break_min: 60, window_from: "06:00", window_to: "22:00" },
};
export const REST_DAYS = [5, 6]; // Friday, Saturday
/** Labour Law Art. 70: the most actual work hours a day, the most in a row, and the rest that must break a longer day. */
export const LAW_DAY = { max_hours: 8, max_in_row: 6, min_break: 60, ramadan_max: 6 };
const hm = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + m; };

/** The older shifts' times (for past attendance and the older tests). */
export function shiftTimes(db) {
  const out = {};
  for (const n of LEGACY_SHIFTS) out[n] = { start: getSetting(db, `shift_${n}_start`, SHIFT_DEFAULTS[n][0]), end: getSetting(db, `shift_${n}_end`, SHIFT_DEFAULTS[n][1]) };
  return out;
}
/** The three shifts as Admin set them. */
export function shiftDefs(db) {
  const saved = getSetting(db, "shifts", null) || {};
  return Object.fromEntries(NEW_SHIFTS.map((n) => [n, { ...SHIFT_DEFS[n], ...(saved[n] || {}), kind: SHIFT_DEFS[n].kind }]));
}
export const inRamadan = (db, date) => {
  const rs = getSetting(db, "ramadan_start", null), re = getSetting(db, "ramadan_end", null);
  return !!(rs && re && date >= rs && date <= re);
};

// new staff start on the Flexible shift (the older tests start on shift 2: FLEX_DEFAULT=off)
let defaultShift = FLEX_SHIFT;
export const setFlexDefault = (on) => { defaultShift = on ? FLEX_SHIFT : 2; };
export const defaultShiftNo = () => defaultShift;
/** The Flexible shift's window and hours (for notes in reports). */
export function flexRules(db) {
  const d = shiftDefs(db)[FLEX_SHIFT];
  const from = hm(d.flex_from), to = Math.max(from, hm(d.flex_to));
  return { from, to, hours: Number(d.work_hours), break: Number(d.break_min) };
}

/** The shift a person was on that day: shift_history (latest change on or before it), else their current one. */
export function shiftOn(db, emp, date, memo = null) {
  if (!emp) return defaultShift;
  // memo (one person over many days, e.g. a month's report): their shift changes are read once, not once a day
  const r = !emp.id ? null : memo
    ? (memo.hist ??= db.prepare("SELECT shift, from_date FROM shift_history WHERE employee_id=? ORDER BY from_date DESC, id DESC").all(emp.id)).find((h) => h.from_date <= date)
    : db.prepare("SELECT shift FROM shift_history WHERE employee_id=? AND from_date<=? ORDER BY from_date DESC, id DESC LIMIT 1").get(emp.id, date);
  if (r) return r.shift;
  return emp.shift !== null && emp.shift !== undefined && isShiftNo(emp.shift) ? Number(emp.shift) : defaultShift;
}

/** The working day of a person on a date, in minutes after midnight: {no, start (late after it), end (expected
 * check-out), expected (work minutes), brk (break minutes), grace, ramadan, flex?}. On the Flexible shift the end
 * follows the arrival `inMin` (unknown: the earliest; `latest` asks for the latest instead). */
export function shiftFor(db, emp, date, inMin = null, opts = {}) {
  const no = shiftOn(db, emp, date, opts.memo);
  // exempt that day: the Flexible shift's times (so nothing breaks), marked exempt — the day isn't judged
  if (no === EXEMPT_SHIFT) return { ...shiftForNo(db, FLEX_SHIFT, date, inMin, opts), exempt: true, no: EXEMPT_SHIFT };
  const sh = withNursing(shiftForNo(db, no, date, inMin, opts), nursingOn(db, emp, date, opts.memo));
  return withJuvenile(sh, juvenileOn(db, emp, date));
}
/** Labour Law Art. 99: a worker under 18 works at most 6 actual hours a day (the day ends earlier). */
export function juvenileOn(db, emp, date) {
  if (!emp || !emp.id || !date) return false;
  const e = "dob" in emp ? emp : db.prepare("SELECT dob FROM employees WHERE id=?").get(emp.id);
  return !!e && isJuvenile(e.dob, date);
}
function withJuvenile(sh, on) {
  const max = JUVENILE.max_hours * 60;
  if (!on || sh.expected <= max) return on ? { ...sh, juvenile: true } : sh;
  return { ...sh, end: sh.end - (sh.expected - max), expected: max, juvenile: true };
}

/** Oman Labour Law Art. 76: a nursing mother has 1 hour a day, counted as working time, for the year after her maternity
 * leave. From the day after an approved maternity leave for 1 year (or up to the date HR set on the profile, for a birth
 * not in the portal). Returns "start" (comes an hour later) or "end" (leaves an hour earlier), or null. */
export const NURSING_MIN = 60;
export function nursingOn(db, emp, date, memo = null) {
  if (!emp || !emp.id || !date) return null;
  const e = memo ? (memo.nurse ??= db.prepare("SELECT nursing_until, nursing_when FROM employees WHERE id=?").get(emp.id) || null)
    : db.prepare("SELECT nursing_until, nursing_when FROM employees WHERE id=?").get(emp.id);
  if (!e) return null;
  const when = e.nursing_when === "start" ? "start" : "end";
  if (e.nursing_until && date <= e.nursing_until) {
    // the date HR set: the year runs back from it
    const [y, m, d] = e.nursing_until.split("-").map(Number);
    if (date > new Date(Date.UTC(y - 1, m - 1, d)).toISOString().slice(0, 10)) return when;
  }
  const mat = memo
    ? (memo.mats ??= db.prepare("SELECT end_date FROM leave_requests WHERE employee_id=? AND type='maternity' AND status='approved' ORDER BY end_date DESC").all(emp.id)).find((x) => x.end_date < date)
    : db.prepare("SELECT end_date FROM leave_requests WHERE employee_id=? AND type='maternity' AND status='approved' AND end_date<? ORDER BY end_date DESC LIMIT 1").get(emp.id, date);
  if (!mat) return null;
  const [y, m, d] = mat.end_date.split("-").map(Number);
  return date <= new Date(Date.UTC(y + 1, m - 1, d)).toISOString().slice(0, 10) ? when : null;
}
function withNursing(sh, when) {
  if (!when) return sh;
  const out = { ...sh, end: sh.end - NURSING_MIN, expected: Math.max(0, sh.expected - NURSING_MIN), nursing: when };
  if (when === "start" && !sh.hoursOnly) out.start = sh.start + NURSING_MIN;
  return out;
}
function shiftForNo(db, no, date, inMin = null, { latest = false } = {}) {
  const ramadan = inRamadan(db, date), rHours = Number(getSetting(db, "ramadan_hours", 6));
  if (NEW_SHIFTS.includes(no)) {
    const d = shiftDefs(db)[no], brk = ramadan ? 0 : Number(d.break_min) || 0;
    if (d.kind === "hours_only") {
      // no start and no lateness: the day ends work hours + break after the arrival. Before the arrival is known, a usual
      // day is assumed (from the Flexible shift's earliest arrival, 08:30) for permissions worked out in advance; the
      // day stays open until the end of the safety window.
      const from = hm(d.window_from || "06:00"), to = Math.max(from, hm(d.window_to || "22:00")), need = (ramadan ? rHours : Number(d.work_hours) || 8) * 60;
      const known = inMin !== null && inMin !== undefined;
      const usual = hm(shiftDefs(db)[FLEX_SHIFT].flex_from || "08:30");
      const effIn = known ? inMin : usual;
      return { no, start: effIn, end: effIn + need + brk, expected: need, brk, grace: 0, ramadan, hoursOnly: { from, to, hours: need / 60, need: need + brk, effIn: known ? effIn : null } };
    }
    if (d.kind === "flex") {
      const from = hm(d.flex_from), to = Math.max(from, hm(d.flex_to)), need = (ramadan ? rHours : Number(d.work_hours) || 8) * 60;
      const known = inMin !== null && inMin !== undefined;
      const effIn = known ? Math.max(inMin, from) : latest ? to : from;
      return { no, start: to, end: effIn + need + brk, expected: need, brk, grace: 0, ramadan, flex: { from, to, hours: need / 60, effIn: known ? effIn : null } };
    }
    // 10–5 / 10–6: late after the start; the day ends the required hours (+ break, if Admin set one) after the arrival,
    // an arrival before the start counting from the start
    const start = hm(d.start || "10:00"), need = (ramadan ? rHours : Number(d.work_hours) || 8) * 60;
    const known = inMin !== null && inMin !== undefined;
    const effIn = known ? Math.max(inMin, start) : start;
    return { no, start, end: effIn + need + brk, expected: need, brk, grace: 0, ramadan, slide: { from: start, hours: need / 60, effIn: known ? effIn : null } };
  }
  // an older shift (past attendance)
  const s = shiftTimes(db)[no] || shiftTimes(db)[2];
  const start = hm(s.start);
  if (ramadan) return { no, start, end: start + rHours * 60, expected: rHours * 60, brk: 0, ramadan: true };
  const end = hm(s.end);
  return { no, start, end, expected: Math.max(0, end - start - 60), brk: 60, ramadan: false };
}

export const isRestDay = (date) => REST_DAYS.includes(new Date(date + "T00:00:00Z").getUTCDay());

/** The person's first arrival on a date, in minutes (an online check-in that isn't refused, or a fingerprint punch), or null. */
export function firstArrival(db, emp, date) {
  const c = db.prepare("SELECT min(substr(at,12,5)) t FROM att_checkins WHERE employee_id=? AND kind='in' AND substr(at,1,10)=? AND coalesce(approval,'approved')<>'rejected'").get(emp.id, date);
  const nos = db.prepare("SELECT machine_no FROM att_devices WHERE employee_id=? AND ignored=0").all(emp.id).map((r) => r.machine_no);
  const m = nos.length ? db.prepare(`SELECT min(substr(at,12,5)) t FROM att_punches WHERE machine_no IN (${nos.map(() => "?").join(",")}) AND substr(at,1,10)=?`).get(...nos, date) : null;
  const ts = [c && c.t, m && m.t].filter(Boolean).map(hm);
  return ts.length ? Math.min(...ts) : null;
}
/** The day as it stands for the person: on the Flexible shift, its end is their own check-out time from today's arrival. */
export const dayShift = (db, emp, date, opts) => shiftFor(db, emp, date, firstArrival(db, emp, date), opts);
