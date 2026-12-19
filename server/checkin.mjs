/* Online check-in / check-out from the portal (phone, tablet or computer). Each one records the server's time (Muscat),
 * where the person was (the device's location and its accuracy; the nearest work site from Settings) and who it was
 * (a photo taken live with the camera). Outside every site it's still allowed, with a reason, and the manager is told.
 * The check-ins are punches for the same attendance engine as the fingerprint machine (see employeeDays). */
import { reallocate } from "./perm-allowance.mjs";
import fs from "node:fs";
import path from "node:path";
import { tx, nowIso, getSetting } from "./db.mjs";
import { send, sendRaw, readJson, readBody, HttpError } from "./http.mjs";
import { isIsoDate, addDays, clockMin, TYPES } from "./leave.mjs";
import { shiftFor, dayShift, isRestDay } from "./shifts.mjs";
import { fileForPerson } from "./requests.mjs";
import { isJuvenile } from "./law.mjs";
import { audit } from "./audit.mjs";
import { notify, hrTeam } from "./notify.mjs";
import { storeUpload, MAX_FILE } from "./files.mjs";
import { attendanceExempt } from "./attendance.mjs";
import { approvedDepartments } from "./perm.mjs";
import { removeUpload } from "./files.mjs";
import { faceidNeeded, peekVerified, takeVerified } from "./webauthn.mjs";
import { verifyFor, flagsText } from "./verify.mjs";
import { sitesFor, siteNames } from "./personal-sites.mjs";
import { activeTrip, tripRulesOf, overtimeComp } from "./trips.mjs";

const bad = (field, message) => Object.assign(new HttpError(400, "invalid", message), { field });
const ipOf = (req) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",").pop().trim();

/** Distance in metres between two points (haversine). */
export function metres(a, b) {
  const R = 6371000, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
/** The work site this point is in (nearest one whose radius covers it), and the nearest site with its distance. */
export function siteOf(sites, p) {
  let near = null;
  for (const s of sites) { const d = metres(s, p); if (!near || d < near.d) near = { site: s, d }; }
  const inside = near && near.d <= near.site.radius_m ? near.site : null;
  return { inside, nearest: near ? near.site : null, distance: near ? Math.round(near.d) : null };
}

/** Settings › Attendance › During the day: "Update location" on or off; how many minutes after the shift's end a
 * check-out asks why (and its type); how long "I'm still working" pauses the check-out reminders. */
export const ATT_DAY_DEFAULTS = { loc_on: true, extra_after_min: 30, snooze_min: 60 };
export function attDay(db) {
  const v = getSetting(db, "att_day", null) || {};
  return { loc_on: v.loc_on !== false, extra_after_min: Number.isInteger(v.extra_after_min) ? v.extra_after_min : ATT_DAY_DEFAULTS.extra_after_min,
    snooze_min: Number.isInteger(v.snooze_min) ? v.snooze_min : ATT_DAY_DEFAULTS.snooze_min };
}
export function cleanAttDay(b) {
  const bad = (f, m) => Object.assign(new HttpError(400, "invalid", m), { field: `att_day.${f}` });
  const x = b || {}, after = Number(x.extra_after_min ?? ATT_DAY_DEFAULTS.extra_after_min), snooze = Number(x.snooze_min ?? ATT_DAY_DEFAULTS.snooze_min);
  if (!Number.isInteger(after) || after < 0 || after > 240) throw bad("extra_after_min", "0–240 minutes");
  if (!Number.isInteger(snooze) || snooze < 10 || snooze > 240) throw bad("snooze_min", "10–240 minutes");
  return { loc_on: x.loc_on !== false, extra_after_min: after, snooze_min: snooze };
}
/** Extra time is asked about this many minutes after the shift's end (the default; Settings can change it). */
export const AFTER_HOURS_MIN = ATT_DAY_DEFAULTS.extra_after_min;
const pad2 = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** "I'm still working" pressed today: the time (minutes) it was last pressed, or null. Older presses (before the pause,
 * when it asked for a reason) kept the server's own timestamp: they read as "staying" without a time. */
export function stayOf(db, empId, date) {
  const r = db.prepare("SELECT sent_at FROM att_reminders WHERE employee_id=? AND date=? AND kind='stay'").get(empId, date);
  if (!r) return null;
  return /^\d\d:\d\d$/.test(r.sent_at) ? { at: clockMin(r.sent_at) } : { at: null };
}
/** Is the person on an approved external task or business trip right now (no reason asked for a place outside the office)? */
export function coveredNow(db, empId, date, now) {
  const trip = db.prepare("SELECT * FROM leave_requests WHERE employee_id=? AND type='trip' AND status='approved' AND start_date<=? AND end_date>=? ORDER BY id DESC LIMIT 1").get(empId, date, date);
  if (trip) return { kind: "trip", id: trip.id };
  const ms = db.prepare("SELECT * FROM leave_requests WHERE employee_id=? AND type='mission' AND status='approved' AND start_date<=? AND end_date>=? ORDER BY id DESC").all(empId, date, date);
  const m = ms.find((r) => { const a = clockMin(r.early_time), b = clockMin(r.end_time); return a === null || b === null || (now >= a && now < b); });
  return m ? { kind: "mission", id: m.id } : null;
}
/** Is this a working day for the person (not a rest day, an official holiday, approved leave or an external task)? */
export function workingDay(db, emp, date) {
  if (isRestDay(date)) return false;
  if ((getSetting(db, "official_holidays", []) || []).some((x) => x.date === date)) return false;
  const on = db.prepare("SELECT * FROM leave_requests WHERE employee_id=? AND status='approved' AND start_date<=? AND end_date>=?").all(emp.id, date, date);
  // a business trip: no check-in is expected unless Settings asked for one
  return !on.some((r) => r.type === "mission" || (r.type === "trip" && !tripRulesOf(db, r).checkin_required) || (!TYPES[r.type].permission && !TYPES[r.type].attendance && r.type !== "comp_day"));
}
/** The last working day before today on which the person checked in online but never out (and asked no correction yet). */
export function missedCheckout(db, emp, today) {
  for (let k = 1, d = addDays(today, -1); k <= 7; k++, d = addDays(d, -1)) {
    if (!workingDay(db, emp, d)) continue;
    const last = db.prepare("SELECT kind FROM att_checkins WHERE employee_id=? AND substr(at,1,10)=? AND coalesce(approval,'approved')<>'rejected' ORDER BY at DESC, id DESC LIMIT 1").get(emp.id, d);
    const corrected = () => db.prepare("SELECT 1 FROM leave_requests WHERE employee_id=? AND type='correction' AND start_date=? AND status IN ('pending','approved')").get(emp.id, d);
    // no check-in at all, after the check-in reminders went out: a forgotten check-in
    if (!last) return db.prepare("SELECT 1 FROM att_reminders WHERE employee_id=? AND date=? AND kind LIKE 'in%'").get(emp.id, d) && !corrected() ? { date: d, kind: "in" } : null;
    if (last.kind !== "in") return null; // that working day is fine: look no further
    if (corrected()) return null;
    return { date: d, kind: "out" };
  }
  return null;
}
/** Today's open "I'm still working" request (no end yet), if any. */
export const openExtra = (db, empId, date) => db.prepare("SELECT * FROM leave_requests WHERE employee_id=? AND type='overtime' AND start_date=? AND status='pending' AND end_time IS NULL ORDER BY id DESC LIMIT 1").get(empId, date);
/** May this person check in online? Not the CEO/Chairman (outside the policy), not someone on the fingerprint machine only. */
export function canCheckIn(db, emp, today = null) {
  if (!emp) return { ok: false, why: "no_profile" };
  if (attendanceExempt(db, today).includes(emp.id)) return { ok: false, why: "exempt" };
  if ((emp.att_mode || "both") === "machine") return { ok: false, why: "machine_only" };
  return { ok: true };
}

/** Today's approved early leave (permission to leave early), or null. */
export const approvedEarlyOf = (db, empId, day) => db.prepare("SELECT * FROM leave_requests WHERE employee_id=? AND type='early' AND status='approved' AND start_date=? ORDER BY id DESC LIMIT 1").get(empId, day) || null;
/** An approved early leave is counted from the actual check-out (out, in minutes; end = the person's own check-out time):
 * at or after the approved time → the real early time is used (no penalty); before it → the approved part is used and
 * the minutes before the approved time are unapproved early exit (flagged); at or after the normal time → "Not used". */
export function useEarlyLeave(db, emp, day, out, end) {
  const r = approvedEarlyOf(db, emp.id, day);
  if (!r) return null;
  const approved = clockMin(r.early_time);
  let d = {}; try { d = JSON.parse(r.details || "{}") || {}; } catch { d = {}; }
  const notUsed = out >= end;
  const used = notUsed ? 0 : out >= approved ? end - out : Math.max(0, end - approved);
  const unapproved = notUsed || out >= approved ? 0 : approved - out;
  Object.assign(d, { actual_out: pad2(out), used_min: used, unapproved_min: unapproved, not_used: notUsed });
  db.prepare("UPDATE leave_requests SET details=?, minutes=? WHERE id=?").run(JSON.stringify(d), used, r.id);
  reallocate(db, emp, day); // the monthly permission allowance follows the time really used
  return { id: r.id, planned: r.early_time, actual: pad2(out), used, unapproved, not_used: notUsed };
}

/** The day's check-out time is known: a shift that ends from the arrival (Flexible, 10–5, 10–6) once the person arrived. */
const arrivedOrFixed = (sh) => { const sl = sh.flex || sh.slide || sh.hoursOnly; return !sl || sl.effIn !== null; };
/** Who approves a person's check-in outside the work sites: their direct manager, else their department's approver. */
export function approversOf(db, emp) {
  // someone who reports straight to top management: the CEO, the Chairman, or both (either one decides)
  if (emp.reports_to_top) {
    const userOf = (key) => { const id = getSetting(db, key, null); return id ? (db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(id) || {}).id : null; };
    const ids = [emp.reports_to_top !== "chairman" ? userOf("managers_approver_employee_id") : null, emp.reports_to_top !== "ceo" ? userOf("chairman_employee_id") : null].filter(Boolean);
    if (ids.length) return ids;
  }
  const dept = emp.department_id && db.prepare("SELECT approver_employee_id, head_employee_id, head_team FROM departments WHERE id=?").get(emp.department_id);
  // the department head first (when set and its team view is on), then the direct manager, then the department's manager
  return [dept && dept.head_team ? dept.head_employee_id : null, emp.manager_employee_id, dept && dept.approver_employee_id].filter((id) => id && id !== emp.id)
    .map((id) => (db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(id) || {}).id).filter(Boolean).slice(0, 1);
}
/** May this session approve or reject this check-in? The person's manager or department approver, HR or Admin — never one's own. */
const TOP_ROLES = ["ceo", "chairman"];
export function mayDecideCheckin(db, sess, c) {
  if (sess.employee && sess.employee.id === c.employee_id) return false;
  if (["hr", "admin"].includes(sess.user.role)) return true;
  if (!sess.employee) return false;
  const emp = db.prepare("SELECT manager_employee_id, department_id, reports_to_top FROM employees WHERE id=?").get(c.employee_id);
  if (emp && emp.reports_to_top && TOP_ROLES.includes(sess.user.role) && [sess.user.role, "both"].includes(emp.reports_to_top)) return true;
  return !!emp && (emp.manager_employee_id === sess.employee.id || approvedDepartments(db, sess.employee.id).includes(emp.department_id));
}

/* Reminders (every few minutes, from the job runner). Only for people who check in online — on "online", or on "both"
 * with an online check-in in the last 14 days — on a working day, once a day each:
 *   start + N min with no check-in → "you haven't checked in yet" (N: Settings, 10 by default);
 *   end + N min still checked in → "check out now, or tell us you're still working" (buttons on the pop-up; 10 by default);
 *   "I'm still working" pauses those reminders for a while (Settings, 60 minutes by default), then one more reminder;
 *   23:00, said "still working" and still checked in → one last reminder;
 *   from 09:00, each manager gets one list of their people with no check-out (or no check-in) on the last working day. */
/** The forgotten check-in / check-out reminders (Settings › Attendance): on or off, every how many minutes, how many. */
export const REMINDER_DEFAULTS = { in: { on: true, every: 30, max: 4 }, out: { on: true, every: 30, max: 2 }, site: { on: true } };
export function attReminders(db) {
  const v = getSetting(db, "att_reminders", null) || {};
  const part = (k) => ({ ...REMINDER_DEFAULTS[k], ...(v[k] || {}) });
  return { in: part("in"), out: part("out"), site: part("site") };
}
export function cleanReminders(b) {
  const bad = (f, m) => Object.assign(new HttpError(400, "invalid", m), { field: `att_reminders.${f}` });
  const out = {};
  for (const k of ["in", "out"]) {
    const x = (b && b[k]) || {};
    const every = Number(x.every ?? REMINDER_DEFAULTS[k].every), max = Number(x.max ?? REMINDER_DEFAULTS[k].max);
    if (!Number.isInteger(every) || every < 5 || every > 240) throw bad(`${k}.every`, "Every 5–240 minutes");
    if (!Number.isInteger(max) || max < 1 || max > 10) throw bad(`${k}.max`, "1–10 reminders");
    out[k] = { on: x.on !== false, every, max };
  }
  out.site = { on: !(b && b.site && b.site.on === false) };
  return out;
}
const once = (db, empId, date, kind) => db.prepare("INSERT OR IGNORE INTO att_reminders(employee_id,date,kind,sent_at) VALUES(?,?,?,?)").run(empId, date, kind, nowIso()).changes > 0;
export function runReminders(ctx, today, now) {
  const { db } = ctx;
  const exempt = new Set(attendanceExempt(db, today)), since = addDays(today, -14);
  const people = db.prepare(`SELECT e.*, u.id user_id FROM employees e JOIN users u ON u.employee_id=e.id AND u.active=1
    WHERE e.status='active' AND coalesce(e.att_mode,'both')<>'machine'`).all()
    .filter((e) => !exempt.has(e.id) && (e.att_mode === "online" || db.prepare("SELECT 1 FROM att_checkins WHERE employee_id=? AND at>=?").get(e.id, since)));
  let sent = 0;
  const RM = attReminders(db);
  const afterEnd = Number(getSetting(db, "remind_checkout_min", 10)) || 10,
    beforeEnd = Number(getSetting(db, "remind_before_out_min", 10)) || 10;
  const lastOf = (id, d) => db.prepare("SELECT kind FROM att_checkins WHERE employee_id=? AND substr(at,1,10)=? AND coalesce(approval,'approved')<>'rejected' ORDER BY at DESC, id DESC LIMIT 1").get(id, d);
  const missedBy = new Map(); // manager user → names
  for (const e of people) {
    const shift = dayShift(db, e, today), last = lastOf(e.id, today);
    if (workingDay(db, e, today)) {
      // no check-in: a reminder every few minutes from one interval after the start (or after an approved late arrival), up
      // to the most set; after the last one, the direct manager is told. Stops at the check-in or approved leave / task.
      const lateOk = db.prepare("SELECT early_time FROM leave_requests WHERE employee_id=? AND type='late' AND status='approved' AND start_date=? ORDER BY id DESC LIMIT 1").get(e.id, today);
      const from = Math.max(shift.start, lateOk ? clockMin(lateOk.early_time) ?? 0 : 0) + RM.in.every;
      // (Fully flexible: no start time, so no "you haven't checked in yet" — lateness reminders aren't sent for it)
      if (RM.in.on && !shift.hoursOnly && !last && now >= from && now < shift.end) {
        const k = Math.min(RM.in.max, Math.floor((now - from) / RM.in.every) + 1);
        if (once(db, e.id, today, `in${k}`)) {
          notify(ctx, [e.user_id], { title_ar: "لم تسجّل الحضور بعد", title_en: "You haven't checked in yet",
            body_ar: `${shift.flex ? `آخر موعد للحضور دون تأخير ${pad2(shift.start)}` : `بدأ دوامك الساعة ${pad2(shift.start)}`} · تذكير ${k} من ${RM.in.max}`,
            body_en: `${shift.flex ? `On-time arrival was until ${pad2(shift.start)}` : `Your shift started at ${pad2(shift.start)}`} · reminder ${k} of ${RM.in.max}`, link: "#/", inAppOnly: true, tag: "ci-in" });
          sent++;
          if (k === RM.in.max && once(db, e.id, today, "in_mgr")) {
            const to = approversOf(db, e);
            if (to.length) { notify(ctx, to, { title_ar: `${e.name_ar || e.name_en} لم يسجّل الحضور اليوم`, title_en: `${e.name_en || e.name_ar} has not checked in today`,
              body_ar: `بعد ${RM.in.max} تذكيرات — بدأ الدوام ${pad2(shift.start)}`, body_en: `After ${RM.in.max} reminders — the shift started at ${pad2(shift.start)}`, link: `#/attendance?emp=${e.id}&m=${today.slice(0, 7)}`, inAppOnly: true }); sent++; }
          }
        }
      }
      // flexible hours: a few minutes before the person's own check-out time (in 08:45 → reminded at 16:35 for 16:45)
      if (last && last.kind === "in" && now >= shift.end - beforeEnd && now < shift.end && once(db, e.id, today, "soon")) {
        notify(ctx, [e.user_id], { title_ar: `وقت انصرافك اليوم ${pad2(shift.end)}`, title_en: `Your check-out time today: ${pad2(shift.end)}`,
          body_ar: `بعد ${shift.end - now} دقيقة — لا تنسَ تسجيل الانصراف`, body_en: `In ${shift.end - now} minutes — remember to check out`, link: "#/", inAppOnly: true, tag: "ci-soon" });
        sent++;
      }
      const open = openExtra(db, e.id, today), stay = stayOf(db, e.id, today);
      // still checked in after the person's own check-out time: a reminder a few minutes after it, then every interval, up to the most
      const outFrom = shift.end + afterEnd;
      if (RM.out.on && last && last.kind === "in" && !open && !stay && now >= outFrom && now < 23 * 60 + 59) {
        const k = Math.min(RM.out.max, Math.floor((now - outFrom) / RM.out.every) + 1);
        if (once(db, e.id, today, `out${k}`)) {
          notify(ctx, [e.user_id], { title_ar: "لم تسجّل الانصراف بعد", title_en: "You haven't checked out yet", body_ar: `انتهى دوامك الساعة ${pad2(shift.end)} — سجّل انصرافك، أو أخبرنا إن كنت ما زلت في العمل · تذكير ${k} من ${RM.out.max}`,
            body_en: `Your shift ended at ${pad2(shift.end)} — check out, or tell us you're still working · reminder ${k} of ${RM.out.max}`, link: "#/?ci=out", inAppOnly: true, tag: "ci-out",
            actions: [{ action: "#/?ci=out", title_ar: "انصراف الآن", title_en: "Check out now" }, { action: "#/?ci=stay", title_ar: "ما زلت في العمل", title_en: "I'm still working" }] });
          sent++;
        }
      }
      // "I'm still working": the reminders wait for the pause (Settings), then one more — "Check out now" or "I'm still working"
      if (RM.out.on && last && last.kind === "in" && stay && stay.at !== null && now >= stay.at + attDay(db).snooze_min && now < 23 * 60 && once(db, e.id, today, "stay_after")) {
        notify(ctx, [e.user_id], { title_ar: "ما زلت في العمل؟", title_en: "Still working?", body_ar: `انتهى دوامك الساعة ${pad2(shift.end)} — سجّل انصرافك عند الانتهاء`,
          body_en: `Your shift ended at ${pad2(shift.end)} — check out when you finish`, link: "#/?ci=out", inAppOnly: true, tag: "ci-out",
          actions: [{ action: "#/?ci=out", title_ar: "انصراف الآن", title_en: "Check out now" }, { action: "#/?ci=stay", title_ar: "ما زلت في العمل", title_en: "I'm still working" }] });
        sent++;
      }
      if (last && last.kind === "in" && (open || stay) && now >= 23 * 60 && once(db, e.id, today, "late")) {
        notify(ctx, [e.user_id], { title_ar: "ما زلت مسجّلاً في العمل", title_en: "You're still checked in", body_ar: "سجّل انصرافك عند الانتهاء", body_en: "Check out when you finish", link: "#/?ci=out", inAppOnly: true, tag: "ci-out" });
        sent++;
      }
    }
    // 23:59 (Oman time): a day still open is closed by the system — marked "Missing check-out", no hours counted until a
    // correction is approved; a day left open while the server was down is closed the next time this runs
    for (const d of now >= 23 * 60 + 59 ? [today, addDays(today, -1)] : [addDays(today, -1)]) {
      const l = lastOf(e.id, d);
      if (l && l.kind === "in" && once(db, e.id, d, "closed")) {
        audit(db, null, "attendance.auto_close", "employee", e.id, null, { date: d, at: d === today ? "23:59" : "next day", missing: "out" });
        sent++;
      }
    }
    // the managers' morning list: the last working day without a check-out
    if (now >= 9 * 60) {
      const m = missedCheckout(db, e, today);
      if (m) for (const to of approversOf(db, e)) { if (!missedBy.has(to)) missedBy.set(to, []); missedBy.get(to).push(e.name_ar || e.name_en); }
    }
  }
  for (const [to, names] of missedBy) {
    if (!once(db, -to, today, "mgr")) continue; // keyed by the manager (a negative id: not an employee)
    notify(ctx, [to], { title_ar: `بصمة غير مسجّلة (حضور أو انصراف): ${names.length}`, title_en: `Missing check-in / check-out: ${names.length}`, body_ar: names.join("، "), body_en: names.join(", "), link: "#/attendance/report", inAppOnly: true });
    sent++;
  }
  return sent;
}

/** Delete check-in photos older than 90 days and clear locations older than 12 months (privacy; audited). */
export function runCheckinRetention(ctx, today) {
  const { db } = ctx;
  const d90 = new Date(Date.parse(today + "T00:00:00Z") - 90 * 864e5).toISOString().slice(0, 10);
  const d365 = new Date(Date.parse(today + "T00:00:00Z") - 365 * 864e5).toISOString().slice(0, 10);
  const old = db.prepare("SELECT id, photo_file_id FROM att_checkins WHERE photo_file_id IS NOT NULL AND at<?").all(d90);
  // the day's location updates: the same rules (photos 90 days, places a year)
  const oldLoc = db.prepare("SELECT id, photo_file_id FROM att_locations WHERE photo_file_id IS NOT NULL AND at<?").all(d90);
  const loc = db.prepare("SELECT count(*) n FROM att_checkins WHERE lat IS NOT NULL AND at<?").get(d365).n + db.prepare("SELECT count(*) n FROM att_locations WHERE lat IS NOT NULL AND at<?").get(d365).n;
  const signIns = db.prepare("SELECT count(*) n FROM login_log WHERE lat IS NOT NULL AND at<?").get(d365).n;
  if (signIns) db.prepare("UPDATE login_log SET lat=NULL, lng=NULL, accuracy_m=NULL WHERE lat IS NOT NULL AND at<?").run(d365); // sign-in locations: a year too
  if (!old.length && !oldLoc.length && !loc) return { photos: 0, locations: 0 };
  tx(db, () => {
    for (const [table, rows] of [["att_checkins", old], ["att_locations", oldLoc]]) for (const c of rows) {
      db.prepare("DELETE FROM files WHERE id=? AND kind='checkin'").run(c.photo_file_id);
      db.prepare(`UPDATE ${table} SET photo_file_id=NULL WHERE id=?`).run(c.id);
    }
    db.prepare("UPDATE att_checkins SET lat=NULL, lng=NULL, accuracy_m=NULL WHERE lat IS NOT NULL AND at<?").run(d365);
    db.prepare("UPDATE att_locations SET lat=NULL, lng=NULL, accuracy_m=NULL WHERE lat IS NOT NULL AND at<?").run(d365);
    audit(db, null, "checkin.retention", "attendance", null, null, { photos: old.length + oldLoc.length, locations: loc, before_photos: d90, before_locations: d365 });
  });
  for (const c of [...old, ...oldLoc]) removeUpload(ctx, c.photo_file_id); // the photo and its smaller copies
  return { photos: old.length + oldLoc.length, locations: loc };
}

/** Coordinates in a Google Maps link or text: "@23.58,58.38", "!3d23.58!4d58.38", "?q=23.58,58.38", "ll=…", or "23.58, 58.38". */
export function coordsFrom(text) {
  const s = decodeURIComponent(String(text || ""));
  const ok = (lat, lng) => (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null);
  let m = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(s); // the place's own pin
  if (m) return ok(+m[1], +m[2]);
  m = /[?&](?:q|query|ll|center|destination)=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/.exec(s);
  if (m) return ok(+m[1], +m[2]);
  m = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(s); // the map's centre
  if (m) return ok(+m[1], +m[2]);
  m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,،\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(s);
  if (m) return ok(+m[1], +m[2]);
  return null;
}
const MAP_HOSTS = /^(maps\.app\.goo\.gl|goo\.gl|(www\.)?google\.[a-z.]+|maps\.google\.[a-z.]+)$/i;
/** A Google Maps link (a short maps.app.goo.gl one too) or plain "lat, lng" → {lat, lng}. Short links are followed on the server. */
export async function resolveMapLink(text, fetchImpl = fetch) {
  const direct = coordsFrom(text);
  if (direct) return direct;
  let url;
  try { url = new URL(String(text).trim()); } catch { return null; }
  for (let hop = 0; hop < 5; hop++) {
    if (url.protocol !== "https:" || !MAP_HOSTS.test(url.hostname)) return null; // only Google Maps, never an arbitrary address
    const r = await fetchImpl(url.href, { redirect: "manual", headers: { "user-agent": "Mozilla/5.0 (Nama HR)" }, signal: AbortSignal.timeout(8000) });
    const loc = r.headers.get("location");
    if (loc) { const c = coordsFrom(loc); if (c) return c; url = new URL(loc, url); continue; }
    const body = (await r.text()).slice(0, 400000);
    return coordsFrom(url.href) || coordsFrom((/https:\/\/www\.google\.[^"']*\/maps\/[^"'\s]*/.exec(body) || [""])[0]) || coordsFrom((/\[null,null,(-?\d+\.\d+),(-?\d+\.\d+)\]/.exec(body) || []).slice(1).join(","));
  }
  return null;
}

/** A check-in row with its checks and flags read back: checks {photo, faceid, location}, flags [{code, km}]. */
export const withChecks = (c) => {
  const parse = (x, d) => { try { return x ? JSON.parse(x) : d; } catch { return d; } };
  return { ...c, checks: parse(c.checks, null), flags: parse(c.flags, []) };
};

export function registerCheckin(api, ctx) {
  const { db } = ctx;
  // the company's work sites and, for this person, their own check-in locations (from their profile)
  const sitesNow = (emp) => sitesFor(db, emp, ctx.today());
  /* The checks a check-in and a location update share. The place: the device's location (required when the person's
   * settings ask for it — always for a location update) and the work site it is in. Who: Face ID, else the photo. */
  function placeOf(emp, q, { required = false } = {}) {
    const V = verifyFor(db, emp), need = V.location || required;
    let lat = Number(q.get("lat")), lng = Number(q.get("lng"));
    const acc = q.get("acc") === null ? null : Number(q.get("acc"));
    const hasLoc = need && !!q.get("lat") && !!q.get("lng") && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    if (need && !hasLoc) throw Object.assign(new HttpError(400, "location_required", "Your location is needed — allow location for this site and try again"), { field: "location" });
    if (!hasLoc) { lat = null; lng = null; }
    const where = hasLoc ? siteOf(sitesNow(emp), { lat, lng }) : { inside: null, nearest: null, distance: null };
    return { V, hasLoc, lat, lng, acc: hasLoc && Number.isFinite(acc) ? Math.round(acc) : null, where };
  }
  function whoCheck(sess, V, q, photoBody, flags) {
    const faceCred = V.faceid ? peekVerified(sess) : null; // the server's own record of a Face ID check just now (used up once saved)
    const gotPhoto = !!(photoBody && photoBody.length), goodPhoto = gotPhoto && q.get("photo_bad") !== "1";
    // Face ID done: no photo needed. Failed (or off) → the photo is the check; none usable → unverified
    const needPhoto = !faceCred && (V.faceid || V.photo);
    if (needPhoto) {
      if (V.photo && goodPhoto) { if (V.faceid) flags.push({ code: "faceid_failed_photo" }); }
      else flags.push({ code: "unverified", why: V.faceid ? (V.photo ? "faceid_photo" : "faceid") : "photo" });
    }
    return { faceCred, gotPhoto, goodPhoto, keepPhoto: needPhoto && V.photo && gotPhoto };
  }
  // the compensation choices for extra time today (time off / pay), for the late check-out's preference
  const compChoices = (day) => { const c = overtimeComp(db, day); return c ? { leave: !!c.rules.options.leave, pay: !!c.rules.options.pay } : null; }; // null: compensation switched off — no preference asked
  const lastKind = (empId, day) => (db.prepare("SELECT kind FROM att_checkins WHERE employee_id=? AND substr(at,1,10)=? AND coalesce(approval,'approved')<>'rejected' ORDER BY at DESC, id DESC LIMIT 1").get(empId, day) || {}).kind || null;
  // the day's location updates, with the site's name
  const locationsOf = (emp, day) => {
    const sites = sitesNow(emp);
    return db.prepare("SELECT * FROM att_locations WHERE employee_id=? AND date=? ORDER BY at, id").all(emp.id, day).map((l) => {
      const s = sites.find((x) => x.id === l.site_id);
      return { id: l.id, at: l.at, time: l.at.slice(11, 16), status: l.status, reason: l.reason, approval: l.approval, site: s ? { name_ar: s.name_ar, name_en: s.name_en } : null };
    });
  };

  const today = (sess) => db.prepare("SELECT c.id, c.kind, c.at, c.site_id, c.outside, c.reason, c.trip_request_id, c.extra_type, c.extra_note, c.approval, c.decision_note, c.verified, c.checks, c.flags, c.flag_status, c.flag_note FROM att_checkins c WHERE c.employee_id=? AND substr(c.at,1,10)=? ORDER BY c.at, c.id")
    .all(sess.employee.id, ctx.today()).map(withChecks);

  // the home page card: may I check in, have I accepted the notice, what did I record today
  api.get("/api/attendance/checkin/today", (req, res) => {
    const sess = req.sess;
    const may = canCheckIn(db, sess.employee, ctx.today());
    if (!may.ok) return send(req, res, 200, { enabled: false, why: may.why });
    const items = today(sess);
    const sites = sitesNow(sess.employee);
    const emp = sess.employee, day = ctx.today(), now = clockMin(ctx.clock()), shift = dayShift(db, emp, day);
    const next = items.length && items[items.length - 1].kind === "in" ? "out" : "in";
    const open = openExtra(db, emp.id, day), stay = stayOf(db, emp.id, day), AD = attDay(db);
    const brk = todaysBreak(emp.id, day);
    // where the person is now: the latest location update, else the check-in (in the office / outside / external task)
    const locs = next === "out" ? locationsOf(emp, day) : [];
    const lastIn = [...items].reverse().find((c) => c.kind === "in");
    const here = !lastIn ? null : locs.length && locs[locs.length - 1].at >= lastIn.at ? { ...locs[locs.length - 1], from: "update" }
      : { time: lastIn.at.slice(11, 16), status: lastIn.outside ? (lastIn.trip_request_id || coveredNow(db, emp.id, day, now) ? "task" : "outside") : "office", site: (sites.find((x) => x.id === lastIn.site_id) || null), from: "checkin" };
    send(req, res, 200, { enabled: true, verify: verifyFor(db, emp), personal_break: brk, consent: !!sess.user.checkin_consent_at, items: items.map((c) => ({ ...c, site: sites.find((s) => s.id === c.site_id) || null })),
      next, sites: sites.length, shift_end: pad2(shift.end),
      // flexible hours: the on-time window, and once arrived, today's own check-out time (the home badge counts down to it)
      flex: shift.flex ? { from: pad2(shift.flex.from), to: pad2(shift.flex.to), hours: shift.flex.hours } : null,
      // Fully flexible: no start time; the day's hours (work + break) and the safety window
      hours_only: shift.hoursOnly ? { from: pad2(shift.hoursOnly.from), to: pad2(shift.hoursOnly.to), hours: shift.hoursOnly.hours, need: shift.hoursOnly.need } : null,
      expected_out: arrivedOrFixed(shift) && next === "out" && workingDay(db, emp, day) ? pad2(shift.end) : null, now: pad2(now),
      // N minutes (Settings) after the shift and still checked in: "check out now" or "I'm still working" (pauses the reminders)
      after_hours: next === "out" && workingDay(db, emp, day) && now > shift.end + AD.extra_after_min,
      staying: open || stay ? { reason: open ? open.reason : null, until: stay && stay.at !== null ? pad2(Math.min(stay.at + AD.snooze_min, 23 * 60 + 59)) : null } : null,
      // "Update location" (Settings › Attendance): shown while checked in; where the person is now and today's updates
      loc_on: AD.loc_on && next === "out", here, locations: locs,
      missed: missedCheckout(db, emp, day),
      // the leaving-site reminder: the page watches the phone's location while it is open and checked in
      site_watch: next === "out" && attReminders(db).site.on && verifyFor(db, emp).location && sites.length ? sites.map((x) => ({ lat: Number(x.lat), lng: Number(x.lng), r: Number(x.radius_m) || 150 })) : null });
  });

  // ---- personal break (approved by the manager first): start it, then "Back to work" records how long it really took.
  // It never changes the expected check-out time.
  const details = (r) => { try { return JSON.parse(r.details || "{}") || {}; } catch { return {}; } };
  function todaysBreak(empId, day) {
    const r = db.prepare("SELECT * FROM leave_requests WHERE employee_id=? AND type='break' AND start_date=? AND status IN ('pending','approved') ORDER BY id DESC LIMIT 1").get(empId, day);
    if (!r) return null;
    const d = details(r);
    return { id: r.id, status: r.status, from: r.early_time, to: r.end_time, started: d.actual_start || null, ended: d.actual_end || null, minutes: d.actual_minutes ?? null };
  }
  for (const step of ["start", "end"]) api.post(`/api/attendance/break/${step}`, async (req, res) => {
    const emp = req.sess.employee;
    if (!emp) throw new HttpError(404, "not_found", "No staff profile");
    const day = ctx.today(), now = clockMin(ctx.clock());
    const r = db.prepare("SELECT * FROM leave_requests WHERE employee_id=? AND type='break' AND start_date=? ORDER BY id DESC LIMIT 1").get(emp.id, day);
    if (!r || r.status !== "approved") throw new HttpError(409, "not_approved", "Your manager hasn't approved a personal break for today");
    const d = details(r);
    if (step === "start") {
      if (d.actual_start) throw new HttpError(409, "started", "This break has already started");
      const last = db.prepare("SELECT kind FROM att_checkins WHERE employee_id=? AND substr(at,1,10)=? ORDER BY at DESC, id DESC LIMIT 1").get(emp.id, day);
      if (last && last.kind !== "in") throw new HttpError(409, "not_checked_in", "Check in first");
      d.actual_start = pad2(now);
    } else {
      if (!d.actual_start) throw new HttpError(409, "not_started", "The break hasn't started");
      if (d.actual_end) throw new HttpError(409, "ended", "You're already back");
      d.actual_end = pad2(now); d.actual_minutes = Math.max(0, now - clockMin(d.actual_start));
    }
    db.prepare("UPDATE leave_requests SET details=? WHERE id=?").run(JSON.stringify(d), r.id);
    if (step === "end") { db.prepare("UPDATE leave_requests SET minutes=? WHERE id=?").run(d.actual_minutes, r.id); reallocate(db, emp, day); } // the time it really took
    audit(db, req.sess.user.id, `break.${step}`, "employee", emp.id, null, { request: r.id, at: pad2(now), minutes: d.actual_minutes ?? null });
    send(req, res, 200, { personal_break: todaysBreak(emp.id, day) });
  });

  // the person's working day on a date (their shift then, today's arrival on the Flexible shift): for the permission form
  api.get("/api/attendance/my-day", (req, res) => {
    const emp = req.sess.employee;
    if (!emp) throw new HttpError(404, "not_found", "No staff profile");
    const date = req.query.get("date") || ctx.today();
    if (!isIsoDate(date)) throw bad("date", "A valid date is required");
    const sh = dayShift(db, emp, date, { latest: true });
    send(req, res, 200, { date, shift: sh.no, start: pad2(sh.start), end: pad2(sh.end), break_min: sh.brk || 0, flex: sh.flex ? { from: pad2(sh.flex.from), to: pad2(sh.flex.to) } : null, ramadan: !!sh.ramadan });
  });

  // Settings › Work sites and a person's own check-in locations: a Google Maps link (or "lat, lng") → the coordinates (Admin, HR)
  api.post("/api/settings/map-link", async (req, res) => {
    if (!["admin", "hr"].includes(req.sess.user.role)) throw new HttpError(403, "forbidden", "You do not have permission for this");
    const b = await readJson(req);
    let c = null;
    try { c = await resolveMapLink(String(b.link || "").slice(0, 2000), ctx.fetchImpl || fetch); } catch { c = null; }
    if (!c) throw bad("link", "Couldn't read a location from this — paste the Google Maps link of the place, or its coordinates");
    send(req, res, 200, { lat: Math.round(c.lat * 1e6) / 1e6, lng: Math.round(c.lng * 1e6) / 1e6 });
  });

  api.post("/api/attendance/checkin/consent", (req, res) => {
    const sess = req.sess;
    if (!canCheckIn(db, sess.employee, ctx.today()).ok) throw new HttpError(403, "forbidden", "Online check-in isn't on for you");
    db.prepare("UPDATE users SET checkin_consent_at=coalesce(checkin_consent_at, ?) WHERE id=?").run(nowIso(), sess.user.id);
    audit(db, sess.user.id, "checkin.consent", "user", sess.user.id, null, null);
    send(req, res, 200, { ok: true });
  });

  // body: the photo (JPEG/PNG/WebP); query: kind, lat, lng, acc, reason, device
  api.post("/api/attendance/checkin", async (req, res) => {
    const sess = req.sess, emp = sess.employee;
    // the photo is read in full before any check: answering early while a phone is still sending it makes mobile
    // browsers drop the connection ("Load failed") instead of showing the answer (e.g. "you're outside — say why")
    const photoBody = await readBody(req, MAX_FILE);
    const may = canCheckIn(db, emp, ctx.today());
    if (!may.ok) throw new HttpError(403, "forbidden", may.why === "exempt" ? "Top management isn't under the attendance policy" : "Online check-in isn't on for you");
    if (!sess.user.checkin_consent_at) throw new HttpError(409, "consent_required", "Please read and accept the notice first");
    const q = req.query;
    // what this person is asked for (Admin's switches, or their own). Location first (required when on); then Face ID;
    // a photo only when Face ID failed (or is off) — decided here, never by the page
    const flags = [];
    const kind = q.get("kind");
    if (!["in", "out"].includes(kind)) throw bad("kind", "Check in or check out?");
    const { V, hasLoc, lat, lng, acc, where } = placeOf(emp, q);
    const reason = String(q.get("reason") || "").trim().slice(0, 300);
    // on an approved business trip: a check-in from there is accepted by itself (Settings), kept with its location
    const trip = activeTrip(db, emp.id, ctx.today()), onTrip = !!(trip && tripRulesOf(db, trip).auto_accept);
    if (hasLoc && !where.inside && !reason && !onTrip) throw Object.assign(bad("reason", "You're outside every work site — say why"), { extra: { outside: true, nearest: where.nearest, distance: where.distance } });
    if (hasLoc && !where.inside && !onTrip) flags.push({ code: "outside", km: where.distance === null ? null : Math.round(where.distance / 100) / 10 });
    // Fully flexible: a check-in outside the safety window (06:00–22:00 by default) is flagged for the manager and HR
    if (kind === "in") {
      const sh8 = dayShift(db, emp, ctx.today()).hoursOnly, nowM = clockMin(ctx.clock());
      if (sh8 && (nowM < sh8.from || nowM > sh8.to)) flags.push({ code: "off_window", from: pad2(sh8.from), to: pad2(sh8.to) });
    }
    // back in after checking out earlier today: time away not covered by an approved permission or break is flagged
    if (kind === "in") {
      const prev = db.prepare("SELECT kind, at FROM att_checkins WHERE employee_id=? AND substr(at,1,10)=? AND coalesce(approval,'approved')<>'rejected' AND coalesce(flag_status,'')<>'rejected' ORDER BY at DESC, id DESC LIMIT 1").get(emp.id, ctx.today());
      if (prev && prev.kind === "out") {
        const gone = clockMin(prev.at.slice(11, 16)), back = clockMin(ctx.clock());
        const covers = db.prepare("SELECT * FROM leave_requests WHERE employee_id=? AND status='approved' AND start_date<=? AND end_date>=? AND type IN ('early','late','break','mission')").all(emp.id, ctx.today(), ctx.today())
          .map((r) => (r.type === "break" && details(r).actual_start ? [clockMin(details(r).actual_start), clockMin(details(r).actual_end || r.end_time)] : [clockMin(r.early_time), r.type === "early" ? 24 * 60 : clockMin(r.end_time || r.early_time)]))
          .filter(([a, b]) => a !== null && b !== null);
        let away = back - gone;
        for (const [a, b] of covers) away -= Math.max(0, Math.min(b, back) - Math.max(a, gone));
        if (away > 5) flags.push({ code: "away", min: away, from: prev.at.slice(11, 16) });
      }
    }
    const { faceCred, goodPhoto, keepPhoto } = whoCheck(sess, V, q, photoBody, flags);
    // leaving more than N minutes (Settings, 30) after the shift on a working day: why, and what it was — extra work (the
    // overtime request: manager, then the compensation rules), finishing a task or personal (kept on the day, no pay)
    const today = ctx.today(), now = clockMin(ctx.clock()), shift = dayShift(db, emp, today);
    const lateOut = kind === "out" && workingDay(db, emp, today) && now > shift.end + attDay(db).extra_after_min;
    const open = lateOut ? openExtra(db, emp.id, today) : null;
    const extraReason = String(q.get("extra_reason") || "").trim().slice(0, 300) || (open && open.reason) || "";
    const extraType = ["overtime", "task", "personal"].includes(q.get("extra_type")) ? q.get("extra_type") : open ? "overtime" : null;
    const juvenile = isJuvenile(emp.dob, today);
    const lateInfo = { after_hours: true, shift_end: pad2(shift.end), juvenile, comp: compChoices(today) };
    if (lateOut && !extraType) throw Object.assign(bad("extra_type", "You're leaving after your working hours — choose what it was"), { extra: lateInfo });
    if (lateOut && !extraReason) throw Object.assign(bad("extra_reason", "You're leaving after your working hours — say why"), { extra: lateInfo });
    if (lateOut && extraType === "overtime" && juvenile) throw Object.assign(bad("extra_type", "A worker under 18 can't work extra time (Labour Law, Art. 100)"), { extra: lateInfo });
    // the photo is kept when it was the check (even a poor one: the manager looks at it)
    const photo = keepPhoto ? await storeUpload(ctx, req, { employeeId: emp.id, kind: "checkin", body: photoBody }) : null;
    const verifiedFace = faceCred ? 1 : 0;
    const checks = { photo: !!photo && goodPhoto, faceid: !!verifiedFace, location: hasLoc, ...(flags.some((f) => f.code === "unverified") ? { unverified: true } : {}), ...(onTrip ? { trip: trip.id } : {}) };
    const at = `${today} ${ctx.clock()}`;
    const row = tx(db, () => {
      const r = db.prepare(`INSERT INTO att_checkins(employee_id,kind,at,lat,lng,accuracy_m,site_id,outside,reason,photo_file_id,device_id,ip,user_agent,created_at,checks,flags,flag_status)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(emp.id, kind, at, lat, lng, acc, where.inside ? where.inside.id : null,
        hasLoc && !where.inside ? 1 : 0, reason || null, photo ? photo.id : null, String(q.get("device") || "").slice(0, 64) || null, ipOf(req), String(req.headers["user-agent"] || "").slice(0, 200), nowIso(),
        JSON.stringify(checks), flags.length ? JSON.stringify(flags) : null, flags.length ? "open" : null);
      if (verifiedFace) { db.prepare("UPDATE att_checkins SET verified=1 WHERE id=?").run(r.lastInsertRowid); takeVerified(sess); }
      if (onTrip) db.prepare("UPDATE att_checkins SET trip_request_id=? WHERE id=?").run(trip.id, r.lastInsertRowid);
      if (lateOut) db.prepare("UPDATE att_checkins SET extra_type=?, extra_note=? WHERE id=?").run(extraType, extraReason, r.lastInsertRowid);
      const c = db.prepare("SELECT * FROM att_checkins WHERE id=?").get(r.lastInsertRowid);
      audit(db, sess.user.id, `checkin.${kind}`, "employee", emp.id, null, { id: c.id, at, site: c.site_id, outside: c.outside, checks, flags: flags.map((f) => f.code) }); // no location or photo in the log
      return c;
    });
    // a failed check: the direct manager (or the department's approver) and HR are told — "Name checked in 08:52 — outside work site (1.2 km away)"
    if (flags.length) {
      // by WhatsApp / e-mail to the direct manager (or the department's approver) only; HR sees it in the portal (Flagged
      // check-ins and notifications) — Settings › WhatsApp & E-mail › Portal notifications › Check-in alerts
      const mgrs = [...new Set(approversOf(db, emp))].filter((id) => id !== sess.user.id);
      const hrOnly = [...new Set(hrTeam(db, { except: [sess.user.id] }))].filter((id) => id !== sess.user.id && !mgrs.includes(id));
      const verb = (lang) => (kind === "in" ? (lang === "ar" ? "سجّل حضوره" : "checked in") : lang === "ar" ? "سجّل انصرافه" : "checked out");
      const unv = flags.some((f) => f.code === "unverified");
      const alert = {
        group: "checkin", title_ar: unv ? `⚠️ ${emp.name_ar || emp.name_en} — ${kind === "in" ? "تسجيل حضور" : "تسجيل انصراف"} غير موثق ${at.slice(11)}${flags.length > 1 ? ` — ${flagsText(flags.filter((f) => f.code !== "unverified"), "ar")}` : ""}` : `⚠️ ${emp.name_ar || emp.name_en} ${verb("ar")} ${at.slice(11)} — ${flagsText(flags, "ar")}`,
        title_en: unv ? `⚠️ ${emp.name_en || emp.name_ar} — unverified ${kind === "in" ? "check-in" : "check-out"} ${at.slice(11)}${flags.length > 1 ? ` — ${flagsText(flags.filter((f) => f.code !== "unverified"), "en")}` : ""}` : `⚠️ ${emp.name_en || emp.name_ar} ${verb("en")} ${at.slice(11)} — ${flagsText(flags, "en")}`,
        body_ar: reason ? `السبب: ${reason}` : "راجع التسجيل واقبله أو لا تقبله", body_en: reason ? `Reason: ${reason}` : "Review it: accept it or not", link: "#/approvals" };
      notify(ctx, mgrs, alert);
      notify(ctx, hrOnly, { ...alert, inAppOnly: true });
    }
    let extra = null;
    if (lateOut && !juvenile && (extraType === "overtime" || open)) { // no extra time under 18 (Labour Law, Art. 100)
      const v = { start_date: today, end_date: today, early_time: pad2(shift.end), end_time: pad2(now), minutes: now - shift.end };
      if (open) { // an older "I'm still working" request (it asked for a reason then): it gets its end now
        db.prepare("UPDATE leave_requests SET end_time=?, minutes=?, reason=? WHERE id=?").run(v.end_time, v.minutes, extraReason, open.id);
        extra = db.prepare("SELECT * FROM leave_requests WHERE id=?").get(open.id);
      } else extra = fileForPerson(ctx, emp, sess.user.id, { type: "overtime", ...v, reason: extraReason, details: { source: "checkout", checkin_id: row.id } });
      // the person's compensation preference (time off / pay / either), as on the overtime form
      const pref = q.get("extra_pref");
      if (extra && ["leave", "pay", "any"].includes(pref)) {
        let d = {}; try { d = JSON.parse(extra.details || "{}") || {}; } catch { d = {}; }
        if (d.comp && d.comp.rules && (pref === "any" || (d.comp.rules.options || {})[pref])) {
          d.comp.pref = { choice: pref, comment: null, at: nowIso() };
          db.prepare("UPDATE leave_requests SET details=? WHERE id=?").run(JSON.stringify(d), extra.id);
        }
      }
    }
    const after = dayShift(db, emp, today); // with today's arrival saved: the person's own check-out time
    // an approved early leave today: counted from this (actual) check-out — the latest one decides
    const earlyLeave = kind === "out" ? useEarlyLeave(db, emp, today, now, after.end) : null;
    send(req, res, 201, { checkin: { id: row.id, kind: row.kind, at: row.at, outside: !!row.outside, approval: row.approval, site: where.inside, checks, flags }, extra: extra && { id: extra.id, minutes: extra.minutes }, early_leave: earlyLeave,
      expected_out: workingDay(db, emp, today) ? pad2(after.end) : null, early: kind === "out" && workingDay(db, emp, today) && now < after.end ? after.end - now : 0 });
  });

  // before taking the photo: is this place inside a work site, and is it a check-out after hours? (no photo is sent)
  api.get("/api/attendance/checkin/check", (req, res) => {
    const sess = req.sess, emp = sess.employee, q = req.query;
    if (!canCheckIn(db, emp, ctx.today()).ok) throw new HttpError(403, "forbidden", "Online check-in isn't on for you");
    const kind = q.get("kind") === "out" ? "out" : "in";
    // no location (switched off for this person, or the phone couldn't give one): nothing to compare with the sites.
    // A location update always needs one.
    const p = placeOf(emp, q, { required: q.get("kind") === "loc" }), hasLoc = p.hasLoc;
    const where = hasLoc ? p.where : { inside: true, nearest: null, distance: null };
    const today = ctx.today(), now = clockMin(ctx.clock()), shift = dayShift(db, emp, today);
    const after = kind === "out" && workingDay(db, emp, today) && now > shift.end + attDay(db).extra_after_min;
    const open = after ? openExtra(db, emp.id, today) : null;
    send(req, res, 200, { inside: !!where.inside, site: where.inside === true ? null : where.inside, nearest: where.nearest, distance: where.distance,
      after_hours: after && !(open && open.reason), shift_end: pad2(shift.end),
      // the late check-out's questions: under 18 there is no extra time (Art. 100); the compensation choices for it
      juvenile: after ? isJuvenile(emp.dob, today) : false, comp: after ? compChoices(today) : null,
      // a location update outside the office: an approved external task or business trip now means no reason is asked
      task: q.get("kind") === "loc" && hasLoc && !where.inside ? coveredNow(db, emp.id, today, now) : null,
      // flexible hours: checking out before one's own check-out time counts as leaving early (the page asks first)
      early: kind === "out" && arrivedOrFixed(shift) && workingDay(db, emp, today) && now < shift.end ? shift.end - now : 0,
      // an approved early leave today: "You have approved early leave from 15:00 — check out now?"
      approved_early: kind === "out" ? (approvedEarlyOf(db, emp.id, today) || {}).early_time || null : null,
      hours_only: !!shift.hoursOnly }); // Fully flexible: leaving now leaves the day short of its hours (never "early exit")
  });

  // "I'm still working" (asked 30 minutes after the shift): a reason; the extra time goes to the manager once they check out
  // the phone left every work site while still checked in (seen by the open page): "You left the site — check out now?",
  // once a day; the server checks the place again
  api.post("/api/attendance/checkin/left-site", async (req, res) => {
    const sess = req.sess, emp = sess.employee;
    if (!emp) throw new HttpError(400, "no_profile", "Your login is not linked to a staff profile");
    const b = await readJson(req), p = { lat: Number(b.lat), lng: Number(b.lng) }, acc = Number(b.acc) || 0;
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) throw new HttpError(400, "invalid", "No location");
    const items = today(sess), last = items[items.length - 1];
    const sites = sitesNow(emp), day = ctx.today();
    const outside = sites.length && !sites.some((x) => metres(p, { lat: Number(x.lat), lng: Number(x.lng) }) <= (Number(x.radius_m) || 150) + Math.min(acc, 100));
    let notified = false;
    if (attReminders(db).site.on && verifyFor(db, emp).location && last && last.kind === "in" && outside && once(db, emp.id, day, "site")) {
      notify(ctx, [sess.user.id], { title_ar: "غادرت موقع العمل — سجّل الانصراف الآن؟", title_en: "You left the site — check out now?", body_ar: "ما زلت مسجّلاً في العمل", body_en: "You are still checked in",
        link: "#/?ci=out", tag: "ci-site", actions: [{ action: "#/?ci=out", title_ar: "انصراف الآن", title_en: "Check out now" }] });
      notified = true;
    }
    send(req, res, 200, { outside: !!outside, notified });
  });
  // "I'm still working": no reason and no request now — it only pauses the check-out reminders (Settings, 60 minutes by
  // default), then one more comes. The reason (and its type) is asked once, at the check-out.
  api.post("/api/attendance/checkin/stay", async (req, res) => {
    const sess = req.sess, emp = sess.employee;
    if (!canCheckIn(db, emp, ctx.today()).ok) throw new HttpError(403, "forbidden", "Online check-in isn't on for you");
    await readJson(req).catch(() => ({}));
    const today = ctx.today(), now = clockMin(ctx.clock());
    if (lastKind(emp.id, today) !== "in") throw new HttpError(409, "not_checked_in", "You haven't checked in today");
    tx(db, () => {
      db.prepare("DELETE FROM att_reminders WHERE employee_id=? AND date=? AND kind IN ('stay','stay_after')").run(emp.id, today);
      db.prepare("INSERT INTO att_reminders(employee_id,date,kind,sent_at) VALUES(?,?,?,?)").run(emp.id, today, "stay", pad2(now));
    });
    audit(db, sess.user.id, "checkin.stay", "employee", emp.id, null, { at: pad2(now) });
    const until = pad2(Math.min(now + attDay(db).snooze_min, 23 * 60 + 59));
    send(req, res, 200, { staying: { until } });
  });

  // "Update location" while checked in: where the person is now (pressed by them — never tracked in the background), with
  // the same checks as a check-in (location; Face ID or the photo). At a work site → in the office; outside → a short
  // reason and the manager reviews it in the day's card (an approved external task or business trip → no reason, nothing
  // to review). Not a check-in or a check-out: the hours still come from those.
  api.post("/api/attendance/location", async (req, res) => {
    const sess = req.sess, emp = sess.employee;
    const photoBody = await readBody(req, MAX_FILE); // read in full first (see the check-in)
    const may = canCheckIn(db, emp, ctx.today());
    if (!may.ok) throw new HttpError(403, "forbidden", "Online check-in isn't on for you");
    if (!sess.user.checkin_consent_at) throw new HttpError(409, "consent_required", "Please read and accept the notice first");
    if (!attDay(db).loc_on) throw new HttpError(409, "loc_off", "Updating the location is switched off");
    const day = ctx.today(), now = clockMin(ctx.clock()), q = req.query;
    if (lastKind(emp.id, day) !== "in") throw new HttpError(409, "not_checked_in", "Check in first");
    const flags = [];
    const { V, lat, lng, acc, where } = placeOf(emp, q, { required: true });
    // outside the radius only because of the reading's accuracy (distance ≤ radius + accuracy, the accuracy counted up to
    // 100 m as for "You left the site"): in the office, approximately — the distance and accuracy are kept for HR
    const margin = Math.min(Number(acc) || 0, 100);
    const approx = !where.inside && where.nearest && where.distance !== null && where.distance <= (Number(where.nearest.radius_m) || 150) + margin ? where.nearest : null;
    const site = where.inside || approx;
    const task = site ? null : coveredNow(db, emp.id, day, now);
    const status = site ? "office" : task ? "task" : "outside";
    if (approx) flags.push({ code: "approx", d: where.distance, acc: acc ?? null, r: Number(approx.radius_m) || 150 });
    const reason = String(q.get("reason") || "").trim().slice(0, 300);
    if (status === "outside" && !reason) throw Object.assign(bad("reason", "You're outside the office — say why"), { extra: { outside: true, nearest: where.nearest, distance: where.distance } });
    if (status === "outside") flags.push({ code: "outside", km: where.distance === null ? null : Math.round(where.distance / 100) / 10, d: where.distance, acc: acc ?? null });
    const { faceCred, goodPhoto, keepPhoto } = whoCheck(sess, V, q, photoBody, flags);
    const photo = keepPhoto ? await storeUpload(ctx, req, { employeeId: emp.id, kind: "checkin", body: photoBody }) : null;
    const checks = { photo: !!photo && goodPhoto, faceid: !!faceCred, location: true, ...(flags.some((f) => f.code === "unverified") ? { unverified: true } : {}), ...(task ? { [task.kind]: task.id } : {}) };
    const at = `${day} ${ctx.clock()}`;
    const row = tx(db, () => {
      const r = db.prepare(`INSERT INTO att_locations(employee_id,date,at,lat,lng,accuracy_m,site_id,status,reason,trip_request_id,photo_file_id,verified,checks,flags,approval,device_id,ip,user_agent,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(emp.id, day, at, lat, lng, acc, site ? site.id : null, status, reason || null, task ? task.id : null,
        photo ? photo.id : null, faceCred ? 1 : 0, JSON.stringify(checks), flags.length ? JSON.stringify(flags) : null, status === "outside" ? "pending" : null,
        String(q.get("device") || "").slice(0, 64) || null, ipOf(req), String(req.headers["user-agent"] || "").slice(0, 200), nowIso());
      if (faceCred) takeVerified(sess);
      const l = db.prepare("SELECT * FROM att_locations WHERE id=?").get(r.lastInsertRowid);
      audit(db, sess.user.id, "checkin.location", "employee", emp.id, null, { id: l.id, at, status, site: l.site_id, flags: flags.map((f) => f.code) }); // no location or photo in the log
      return l;
    });
    // outside the office: the manager (WhatsApp / e-mail as set for check-in alerts) and HR (in the portal) — one card a day
    if (status === "outside") {
      const mgrs = [...new Set(approversOf(db, emp))].filter((id) => id !== sess.user.id);
      const hrOnly = [...new Set(hrTeam(db, { except: [sess.user.id] }))].filter((id) => id !== sess.user.id && !mgrs.includes(id));
      const alert = { group: "checkin", tag: `ci-loc-${emp.id}-${day}`, title_ar: `📍 ${emp.name_ar || emp.name_en} خارج المكتب ${at.slice(11, 16)} — ${flagsText(flags, "ar")}`,
        title_en: `📍 ${emp.name_en || emp.name_ar} outside the office ${at.slice(11, 16)} — ${flagsText(flags, "en")}`, body_ar: `السبب: ${reason}`, body_en: `Reason: ${reason}`, link: "#/approvals" };
      notify(ctx, mgrs, alert);
      notify(ctx, hrOnly, { ...alert, inAppOnly: true });
    }
    send(req, res, 201, { location: { id: row.id, at: row.at, time: row.at.slice(11, 16), status, approval: row.approval, site, approx: !!approx, checks, flags } });
  });

  // ---- check-ins outside the work sites: the manager approves or rejects (HR/Admin can too; never one's own)
  // ---- the online check-in log: one row per person per day (first check-in, last check-out), for HR, top management,
  // Accounts and the consultant (everyone), or an approver (their departments and the people who report to them)
  const LOG_ALL = ["hr", "admin", "ceo", "chairman", "consultant", "accounts"];
  api.get("/api/attendance/checkins", (req, res) => {
    const sess = req.sess, q = req.query, today = ctx.today();
    const mineDepts = approvedDepartments(db, sess.employee && sess.employee.id);
    const all = LOG_ALL.includes(sess.user.role);
    if (!all && !mineDepts.length && !(sess.employee && db.prepare("SELECT 1 FROM employees WHERE manager_employee_id=?").get(sess.employee.id)))
      throw new HttpError(403, "forbidden", "You do not have permission for this");
    const from = q.get("from") || today.slice(0, 8) + "01", to = q.get("to") || today;
    if (!isIsoDate(from) || !isIsoDate(to) || to < from) throw new HttpError(400, "invalid", "Choose a valid period");
    if (addDays(from, 400) < to) throw new HttpError(400, "invalid", "At most about a year at a time");
    const where = ["substr(c.at,1,10) BETWEEN ? AND ?", "c.source='online'"], args = [from, to];
    if (!all) {
      where.push(`(e.manager_employee_id=? ${mineDepts.length ? `OR e.department_id IN (${mineDepts.map(() => "?").join(",")})` : ""})`);
      args.push(sess.employee.id, ...mineDepts);
    }
    if (Number(q.get("dept"))) { where.push("e.department_id=?"); args.push(Number(q.get("dept"))); }
    if (Number(q.get("emp"))) { where.push("e.id=?"); args.push(Number(q.get("emp"))); }
    // only the days with a flagged check-in (any failed check), or with an Unverified one
    const flag = q.get("flag");
    if (flag === "flagged" || flag === "unverified") where.push(`EXISTS(SELECT 1 FROM att_checkins f WHERE f.employee_id=c.employee_id AND substr(f.at,1,10)=substr(c.at,1,10)
      AND f.flags IS NOT NULL AND f.flags NOT IN ('','[]') ${flag === "unverified" ? `AND f.flags LIKE '%"unverified"%'` : ""})`);
    const list = db.prepare(`SELECT c.*, e.emp_no, e.name_ar, e.name_en, d.name_ar dept_ar, d.name_en dept_en FROM att_checkins c
      JOIN employees e ON e.id=c.employee_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE ${where.join(" AND ")} ORDER BY c.at, c.id`).all(...args);
    const sites = siteNames(db, [...new Map(list.map((c) => [c.employee_id, c])).keys()].map((id) => db.prepare("SELECT id, checkin_sites FROM employees WHERE id=?").get(id))),
      siteName = (id) => sites.get(id) || null;
    const one = (c) => c && { id: c.id, time: c.at.slice(11, 16), site: c.site_id ? { name_ar: (siteName(c.site_id) || {}).name_ar || null, name_en: (siteName(c.site_id) || {}).name_en || null } : null,
      outside: !!c.outside, reason: c.reason || null, approval: c.approval || null, decision_note: c.decision_note || null,
      photo_file_id: c.photo_file_id || null, lat: c.lat, lng: c.lng, accuracy: c.accuracy_m, verified: !!c.verified,
      checks: withChecks(c).checks, flags: withChecks(c).flags, flag_status: c.flag_status || null, flag_note: c.flag_note || null,
      distance: c.lat !== null && c.lat !== undefined && sites.length ? siteOf(sites, c).distance : null };
    const byKey = new Map();
    for (const c of list) {
      const k = `${c.employee_id}|${c.at.slice(0, 10)}`;
      if (!byKey.has(k)) byKey.set(k, { employee: { id: c.employee_id, emp_no: c.emp_no, name_ar: c.name_ar, name_en: c.name_en, dept_ar: c.dept_ar, dept_en: c.dept_en }, date: c.at.slice(0, 10), all: [] });
      byKey.get(k).all.push(c);
    }
    const toMin = (at) => Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16));
    // the day's "Update location" entries: the last place (up to the check-out) and how many there were
    const siteList = [...sites.values()].filter((x) => Number.isFinite(Number(x.lat)) && Number.isFinite(Number(x.lng))).map((x) => ({ ...x, lat: Number(x.lat), lng: Number(x.lng) }));
    const locsBy = new Map();
    if (byKey.size) for (const l of db.prepare("SELECT * FROM att_locations WHERE date BETWEEN ? AND ? ORDER BY at, id").all(from, to)) {
      const k = `${l.employee_id}|${l.date}`; if (!byKey.has(k)) continue;
      if (!locsBy.has(k)) locsBy.set(k, []); locsBy.get(k).push(l);
    }
    const lastOf = (k, out) => {
      const ls = (locsBy.get(k) || []).filter((l) => !out || l.at <= out.at); const l = ls[ls.length - 1];
      if (!l) return null;
      let flags = []; try { flags = JSON.parse(l.flags || "[]") || []; } catch { /* old row */ }
      const st = siteName(l.site_id);
      return { time: l.at.slice(11, 16), status: l.status, approx: flags.some((f) => f.code === "approx"), site: st ? { name_ar: st.name_ar || null, name_en: st.name_en || null } : null,
        distance: l.lat !== null && l.lat !== undefined && siteList.length ? siteOf(siteList, { lat: Number(l.lat), lng: Number(l.lng) }).distance : null };
    };
    // ?path=1: the day's path — every check-in, location update and check-out, with the nearest of the person's own
    // work sites, its distance and radius, and the reading's accuracy (the same as the person's day timeline)
    const withPath = q.get("path") === "1", nearBy = new Map();
    const nearOf = (empId, lat, lng) => {
      if (lat === null || lat === undefined) return {};
      if (!nearBy.has(empId)) nearBy.set(empId, [...siteNames(db, [db.prepare("SELECT id, checkin_sites FROM employees WHERE id=?").get(empId)]).values()]
        .filter((x) => Number.isFinite(Number(x.lat)) && Number.isFinite(Number(x.lng))).map((x) => ({ ...x, lat: Number(x.lat), lng: Number(x.lng), radius_m: Number(x.radius_m) || 150 })));
      const list = nearBy.get(empId); if (!list.length) return {};
      const w = siteOf(list, { lat: Number(lat), lng: Number(lng) });
      return w.nearest ? { distance: w.distance, near_ar: w.nearest.name_ar || null, near_en: w.nearest.name_en || null, radius: w.nearest.radius_m } : {};
    };
    const pj = (v, d) => { try { return v ? JSON.parse(v) : d; } catch { return d; } };
    const pathOf = (r, k) => ({
      checkins: r.all.map((c) => { const st = siteName(c.site_id); return { id: c.id, kind: c.kind, time: c.at.slice(11, 16), outside: !!c.outside, reason: c.reason || null,
        site_ar: st ? st.name_ar || null : null, site_en: st ? st.name_en || null : null, lat: c.lat, lng: c.lng, accuracy: c.accuracy_m, approval: c.approval || null,
        photo_file_id: c.photo_file_id || null, flags: pj(c.flags, []), flag_status: c.flag_status || null, ...nearOf(c.employee_id, c.lat, c.lng),
        ...(c.extra_type ? { extra_type: c.extra_type, extra_note: c.extra_note } : {}) }; }),
      locations: (locsBy.get(k) || []).map((l) => { const st = siteName(l.site_id), flags = pj(l.flags, []); return { id: l.id, time: l.at.slice(11, 16), status: l.status, reason: l.reason || null,
        site_ar: st ? st.name_ar || null : null, site_en: st ? st.name_en || null : null, lat: l.lat, lng: l.lng, accuracy: l.accuracy_m, approval: l.approval || null,
        photo_file_id: l.photo_file_id || null, flags, approx: flags.some((f) => f.code === "approx"), ...nearOf(l.employee_id, l.lat, l.lng) }; }) });
    const rows = [...byKey.values()].map((r) => {
      const inn = r.all.find((c) => c.kind === "in"), out = [...r.all].reverse().find((c) => c.kind === "out");
      const k = `${r.employee.id}|${r.date}`;
      return { employee: r.employee, date: r.date, in: one(inn), out: one(out), count: r.all.length,
        last: lastOf(k, out), loc_count: (locsBy.get(k) || []).length,
        minutes: inn && out && out.at > inn.at ? toMin(out.at) - toMin(inn.at) : null, ...(withPath ? pathOf(r, k) : {}) };
    }).sort((a, b) => (a.date === b.date ? String(a.employee.name_ar || a.employee.name_en).localeCompare(String(b.employee.name_ar || b.employee.name_en), "ar") : a.date < b.date ? 1 : -1));
    if (q.get("format") === "csv") {
      const place = (x) => (!x ? "" : x.outside ? `Outside the work sites${x.reason ? ` — ${x.reason}` : ""}` : (x.site && (x.site.name_en || x.site.name_ar)) || "");
      const appr = (x) => (x && x.approval ? { pending: "Awaiting manager", approved: "Approved", rejected: "Rejected" }[x.approval] : "");
      const lastPlace = (l) => (!l ? "" : `${l.status === "office" ? (l.site && (l.site.name_en || l.site.name_ar)) || "In the office" : l.status === "task" ? "External task" : "Outside the office"}${l.approx ? " (approximate)" : ""} · ${l.time}`);
      const map = (x) => (x && x.lat !== null && x.lat !== undefined ? `https://maps.google.com/?q=${x.lat},${x.lng}` : "");
      const lines = [["Date", "Employee ID", "Name (Arabic)", "Name (English)", "Department", "Check-in", "Check-in place", "Check-in approval", "Check-in map",
        "Check-out", "Check-out place", "Check-out approval", "Check-out map", "Hours", "Check-ins that day", "Last location", "Location updates"].join(",")];
      for (const r of rows) lines.push([r.date, r.employee.emp_no, r.employee.name_ar, r.employee.name_en, r.employee.dept_en || r.employee.dept_ar || "",
        r.in ? r.in.time : "", place(r.in), appr(r.in), map(r.in), r.out ? r.out.time : "", place(r.out), appr(r.out), map(r.out),
        r.minutes === null ? "" : (r.minutes / 60).toFixed(2), r.count, lastPlace(r.last), r.loc_count].map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","));
      return sendRaw(req, res, 200, Buffer.from("\ufeff" + lines.join("\r\n"), "utf8"), "text/csv; charset=utf-8",
        { "Content-Disposition": `attachment; filename="online-checkins-${from}-to-${to}.csv"`, "Cache-Control": "no-store" });
    }
    // ?roster=1: everyone in the same selection (this login's scope, the department / employee chosen) who checks in
    // online — the one-day report lists those with no online check-in that day at the end
    let roster;
    if (q.get("roster") === "1") {
      const rw = ["e.status IN ('active','on_leave')"], ra = [];
      if (!all) { rw.push(`(e.manager_employee_id=? ${mineDepts.length ? `OR e.department_id IN (${mineDepts.map(() => "?").join(",")})` : ""})`); ra.push(sess.employee.id, ...mineDepts); }
      if (Number(q.get("dept"))) { rw.push("e.department_id=?"); ra.push(Number(q.get("dept"))); }
      if (Number(q.get("emp"))) { rw.push("e.id=?"); ra.push(Number(q.get("emp"))); }
      roster = db.prepare(`SELECT e.*, d.name_ar dept_ar, d.name_en dept_en FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE ${rw.join(" AND ")}`).all(...ra)
        .filter((e) => (!e.join_date || e.join_date <= to) && canCheckIn(db, e, from).ok)
        .map((e) => ({ id: e.id, emp_no: e.emp_no, name_ar: e.name_ar, name_en: e.name_en, dept_ar: e.dept_ar, dept_en: e.dept_en }));
    }
    send(req, res, 200, { from, to, rows, ...(roster ? { roster } : {}), generated_at: nowIso(), by: sess.employee ? { name_ar: sess.employee.name_ar, name_en: sess.employee.name_en } : { name_en: sess.user.username, name_ar: sess.user.username } });
  });

  api.get("/api/attendance/checkins/pending", (req, res) => {
    const items = db.prepare(`SELECT c.*, e.emp_no, e.name_ar, e.name_en, e.photo_file_id emp_photo FROM att_checkins c JOIN employees e ON e.id=c.employee_id
      WHERE (c.approval='pending' OR c.flag_status='open') AND c.trip_request_id IS NULL ORDER BY c.at`).all().filter((c) => mayDecideCheckin(db, req.sess, c)).map(withChecks);
    // the day's location updates outside the office join the same card (one card per person per day)
    const locs = db.prepare(`SELECT l.*, e.emp_no, e.name_ar, e.name_en, e.photo_file_id emp_photo FROM att_locations l JOIN employees e ON e.id=l.employee_id
      WHERE l.approval='pending' ORDER BY l.at`).all().filter((c) => mayDecideCheckin(db, req.sess, c))
      .map((l) => ({ ...withChecks(l), type: "loc", kind: "loc", outside: 1, flag_status: "open" }));
    const sites = getSetting(db, "att_sites", []);
    const all = [...items, ...locs].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    send(req, res, 200, { items: all.map((c) => ({ ...c, nearest: c.lat === null ? null : siteOf(sites, c).nearest, distance: c.lat === null ? null : siteOf(sites, c).distance })) });
  });
  // check-ins and location updates outside the sites that I decided (the Approvals page's "Decided" list)
  api.get("/api/attendance/checkins/decided", (req, res) => {
    const me = req.sess.user.id;
    const items = db.prepare(`SELECT c.id, c.employee_id, c.kind, c.at, c.reason, c.lat, c.lng, c.photo_file_id, c.approval, c.flag_status,
        coalesce(c.flag_note, c.decision_note) decision_note, max(coalesce(c.decided_at,''), coalesce(c.flag_at,'')) decided_at, e.emp_no, e.name_ar, e.name_en, e.photo_file_id emp_photo
      FROM att_checkins c JOIN employees e ON e.id=c.employee_id WHERE (c.decided_by=? OR c.flag_by=?) AND c.employee_id<>coalesce(?,-1) ORDER BY decided_at DESC LIMIT 500`).all(me, me, req.sess.employee ? req.sess.employee.id : null);
    const locs = db.prepare(`SELECT l.id, l.employee_id, 'loc' kind, l.at, l.reason, l.lat, l.lng, l.photo_file_id, l.approval, l.decision_note, l.decided_at, e.emp_no, e.name_ar, e.name_en, e.photo_file_id emp_photo
      FROM att_locations l JOIN employees e ON e.id=l.employee_id WHERE l.decided_by=? AND l.employee_id<>coalesce(?,-1) ORDER BY l.decided_at DESC LIMIT 500`).all(me, req.sess.employee ? req.sess.employee.id : null)
      .map((l) => ({ ...l, type: "loc" }));
    send(req, res, 200, { items: [...items, ...locs] });
  });
  // a location update outside the office: Accepted / Not accepted (a comment optional) — for the record only, the hours
  // come from the check-in and check-out
  for (const action of ["approve", "reject"]) api.post(`/api/attendance/locations/:id/${action}`, async (req, res) => {
    const sess = req.sess, b = await readJson(req), note = String(b.note || "").trim().slice(0, 300);
    const l = db.prepare("SELECT * FROM att_locations WHERE id=?").get(Number(req.params.id));
    if (!l) throw new HttpError(404, "not_found", "Not found");
    if (!mayDecideCheckin(db, sess, l)) throw new HttpError(403, "forbidden", "You do not have permission for this");
    if (l.approval !== "pending") throw new HttpError(409, "not_pending", "This has already been decided");
    const approval = action === "approve" ? "approved" : "rejected";
    db.prepare("UPDATE att_locations SET approval=?, decided_by=?, decided_at=?, decision_note=? WHERE id=?").run(approval, sess.user.id, nowIso(), note || null, l.id);
    audit(db, sess.user.id, `checkin.location_${action}`, "employee", l.employee_id, { id: l.id, approval: "pending" }, { id: l.id, approval, note });
    const owner = (db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(l.employee_id) || {}).id;
    if (owner) notify(ctx, [owner], { group: "checkin", title_ar: approval === "approved" ? "قُبل تحديث موقعك خارج المكتب" : "لم يُقبل تحديث موقعك خارج المكتب",
      title_en: approval === "approved" ? "Your location update outside the office was accepted" : "Your location update outside the office was not accepted",
      body_ar: `${l.at.slice(0, 16)}${note ? ` — ${note}` : ""}`, body_en: `${l.at.slice(0, 16)}${note ? ` — ${note}` : ""}`, link: `#/attendance?m=${l.date.slice(0, 7)}` });
    send(req, res, 200, { ok: true, approval });
  });
  for (const action of ["approve", "reject"]) api.post(`/api/attendance/checkins/:id/${action}`, async (req, res) => {
    const sess = req.sess;
    const b = await readJson(req);
    const note = String(b.note || "").trim().slice(0, 300);
    const c = db.prepare("SELECT * FROM att_checkins WHERE id=?").get(Number(req.params.id));
    if (!c) throw new HttpError(404, "not_found", "Not found");
    if (!mayDecideCheckin(db, sess, c)) throw new HttpError(403, "forbidden", "You do not have permission for this");
    const flagged = c.flag_status === "open";
    if (c.approval !== "pending" && !flagged) throw new HttpError(409, "not_pending", "This has already been decided");
    if (action === "reject" && !note && !flagged) throw bad("note", "Please give a reason");
    const approval = action === "approve" ? "approved" : "rejected";
    tx(db, () => {
      if (flagged) {
        // a flagged check-in: Accepted (it stands) or Not accepted (it no longer counts), with an optional comment
        db.prepare("UPDATE att_checkins SET flag_status=?, flag_by=?, flag_at=?, flag_note=? WHERE id=?").run(action === "approve" ? "accepted" : "rejected", sess.user.id, nowIso(), note || null, c.id);
        if (action === "reject" || c.approval === "pending") db.prepare("UPDATE att_checkins SET approval=?, decided_by=?, decided_at=?, decision_note=? WHERE id=?").run(approval, sess.user.id, nowIso(), note || null, c.id);
        audit(db, sess.user.id, `checkin.flag_${action === "approve" ? "accept" : "reject"}`, "employee", c.employee_id, { id: c.id, flag_status: "open", flags: c.flags }, { id: c.id, flag_status: action === "approve" ? "accepted" : "rejected", note });
      } else {
        db.prepare("UPDATE att_checkins SET approval=?, decided_by=?, decided_at=?, decision_note=? WHERE id=?").run(approval, sess.user.id, nowIso(), note || null, c.id);
        audit(db, sess.user.id, `checkin.${action}`, "employee", c.employee_id, { id: c.id, approval: c.approval }, { id: c.id, approval, note });
      }
    });
    const owner = (db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(c.employee_id) || {}).id;
    if (owner) notify(ctx, [owner], { group: "checkin", ...(flagged ? { title_ar: approval === "approved" ? "قُبل تسجيلك المعلَّم ⚠️" : "رُفض تسجيلك المعلَّم ⚠️ — يُحتسب بصمة ناقصة، ويمكنك طلب تصحيح",
      title_en: approval === "approved" ? "Your flagged check-in was accepted" : "Your flagged check-in was rejected — it counts as a missing punch; you can ask for a correction" } : { title_ar: approval === "approved" ? "تمت الموافقة على تسجيلك خارج مواقع العمل" : "رُفض تسجيلك خارج مواقع العمل",
      title_en: approval === "approved" ? "Your check-in outside the work sites was approved" : "Your check-in outside the work sites was rejected" }),
      body_ar: `${c.at}${note ? ` — ${note}` : ""}`, body_en: `${c.at}${note ? ` — ${note}` : ""}`, link: `#/attendance?m=${c.at.slice(0, 7)}` });
    send(req, res, 200, { ok: true, approval });
  });
}
