/* Leave request lifecycle: submit → approve | reject | cancel, with ledger postings and history.
 * The approver is fixed when the request is submitted; Admin can always act. */
import { nowIso, tx, getSetting } from "./db.mjs";
import { send, sendRaw, readJson, HttpError } from "./http.mjs";
import { can, canViewEmployee, approvedDepartments, TOP, deptHeadOf } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { TYPES, PERMISSION_TYPES, ATTENDANCE_TYPES, PERM_CLASSES, CORRECTION_CLASSES, clockMin, permissionSpan, requestMinutes, eligibleFrom, isIsoDate, fmtDays, fmtBal, DAY, checkLeaveRules, RuleError, sickPayBands, addMonths, daysBetweenInclusive, addDays, daysExcludingHolidays } from "./leave.mjs";
import { approverFor } from "./routing.mjs";
import { postLedger, balanceOf, pendingMinutes, yearStartFor } from "./ledger.mjs";
import { notify, hrTeam } from "./notify.mjs";
import { getEmployee } from "./employees.mjs";
import { storeUpload } from "./files.mjs";
import { blockedOverlap } from "./calendar.mjs";
import { dayShift, isRestDay } from "./shifts.mjs";
import { overtimeRates, longDay } from "./overtime.mjs";
import { isJuvenile } from "./law.mjs";
import { runLeaveReminders } from "./leave-remind.mjs";
import { availableFor } from "./accrual.mjs";
import { paSettings, ruleOn, monthUsage, reallocate, ledgerMinutes } from "./perm-allowance.mjs";
import { validateTrip, tripAllowance, overtimeComp, readChoice, recordStep, compOnApproved, compNotify, acceptTripCheckins, releaseTripCheckins, sanitizeDetails, seesCompFull, compActor, suggestedLeave, registerTrips, compOn, settleAsBefore, settleHeldComp } from "./trips.mjs";
const fmtHm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;

// A deputy is an active login tied to a current employee; the CEO and the chairman may have no employee record.
// Logins with no employee record (admin accounts) are never offered or accepted as deputies.
const DEPUTY_OK = `LEFT JOIN employees e ON e.id=u.employee_id WHERE u.active=1
  AND (e.status IN ('active','on_leave') OR (e.id IS NULL AND u.role IN ('ceo','chairman')))`;

export const TYPE_NAMES = {
  annual: ["إجازة سنوية", "Annual leave"], early: ["مغادرة مبكرة", "Early leave"], late: ["تأخير في الحضور", "Late arrival"], break: ["استئذان خلال الدوام", "Personal break"], emergency: ["إجازة اضطرارية", "Emergency leave"],
  bereavement: ["إجازة وفاة", "Bereavement leave"], sick: ["إجازة مرضية", "Sick leave"], comp_day: ["تعويض عن العمل في يوم راحة أو عطلة", "Compensation for work on a rest day or holiday"],
  overtime: ["عمل بعد الدوام", "Extra time after hours"], marriage: ["إجازة زواج", "Marriage leave"], paternity: ["إجازة أبوة", "Paternity leave"], maternity: ["إجازة أمومة", "Maternity leave"],
  hajj: ["إجازة الحج", "Hajj leave"], umrah: ["إجازة لأداء العمرة", "Umrah leave"], exam: ["إجازة امتحانات", "Exam leave"], patient_care: ["إجازة مرافقة مريض", "Accompanying a patient"],
  childcare: ["إجازة رعاية طفل (بدون أجر)", "Child-care leave (unpaid)"], unpaid: ["إجازة خاصة بدون أجر", "Special unpaid leave"],
  correction: ["تصحيح حضور", "Attendance correction"], mission: ["مهمة عمل خارجية", "External work task"],
  remote: ["عمل عن بعد", "Remote work"], trip: ["رحلة عمل", "Business trip"],
};
export const CLASS_NAMES = { statutory: ["حق نظامي مدفوع", "Statutory paid"], special: ["إذن خاص مدفوع", "Special paid permission"],
  unpaid: ["بدون أجر", "Unpaid"], leave: ["من الإجازة السنوية", "From annual leave"], confirmed: ["معتمد", "Confirmed"], refused: ["غير معتمد", "Not confirmed"] };
const RULE_STATUS = { invalid: 400, too_long: 400, outside_window: 400 };

const PERM_SQL = `(${PERMISSION_TYPES.map((t) => `'${t}'`).join(",")})`;
const isPermission = (type) => !!(TYPES[type] && TYPES[type].permission);
const ATT_SQL = `(${ATTENDANCE_TYPES.map((t) => `'${t}'`).join(",")})`;

const holidaySet = (db) => new Set(getSetting(db, "official_holidays", []).map((h) => h.date));


/** Days already requested (pending or approved) of a type, for the legal limits. */
function usedDays(db, empId, type, start, end, eventDate, relation, excludeId = 0) {
  const sum = (where, ...args) => db.prepare(`SELECT coalesce(sum(julianday(end_date)-julianday(start_date)+1),0) n FROM leave_requests
    WHERE employee_id=? AND type=? AND status IN ${ACTIVE} AND id<>? ${where}`).get(empId, type, excludeId, ...args).n;
  // yearly limits count the days that fall inside each calendar year the request touches; report the tightest year
  const overlap = (a, b, y) => { const s = a > `${y}-01-01` ? a : `${y}-01-01`, e = b < `${y}-12-31` ? b : `${y}-12-31`; return s > e ? 0 : daysBetweenInclusive(s, e); };
  let yearInfo = { used: 0, add: 0 };
  for (let y = +start.slice(0, 4); y <= +end.slice(0, 4); y++) {
    const rows = db.prepare(`SELECT start_date, end_date FROM leave_requests WHERE employee_id=? AND type=? AND status IN ${ACTIVE} AND id<>?
      AND start_date<=? AND end_date>=?`).all(empId, type, excludeId, `${y}-12-31`, `${y}-01-01`);
    const info = { used: rows.reduce((n, r) => n + overlap(r.start_date, r.end_date, y), 0), add: overlap(start, end, y) };
    if (info.used + info.add > yearInfo.used + yearInfo.add) yearInfo = info;
  }
  const forEvent = !eventDate ? 0 : type === "bereavement" ? sum("AND event_date=? AND relation=?", eventDate, relation || "") : sum("AND event_date=?", eventDate);
  const otherEventNear = !!eventDate && sum("AND event_date IS NOT NULL AND event_date<>? AND abs(julianday(event_date)-julianday(?))<270", eventDate, eventDate) > 0;
  return { yearInfo, ever: sum(""), forEvent, otherEventNear };
}
const ACTIVE = "('pending','approved')";
// a decision step taken on someone's request (the Approvals page's "Decided" list)
const MY_DECISION = "(action IN ('approved','rejected','returned','approved_by_head','approved_to_hr','approved_first') OR action LIKE 'comp\\_%' ESCAPE '\\')";
const dmy = (iso) => iso.split("-").reverse().join("/");
const err = (status, code, message, field) => Object.assign(new HttpError(status, code, message), field ? { field } : {});

export function adminUserId(db, notUserId = 0) {
  const r = db.prepare("SELECT id FROM users WHERE role='admin' AND active=1 AND id<>? ORDER BY id LIMIT 1").get(notUserId);
  return r ? r.id : null;
}

/** The deputy covering for an approver on a date, if any. */
export function deputyOf(db, approverUserId, date) {
  const r = db.prepare(`SELECT c.deputy_user_id id FROM approver_cover c JOIN users u ON u.id=c.deputy_user_id
    WHERE c.approver_user_id=? AND c.start_date<=? AND c.end_date>=? AND u.active=1 ORDER BY c.id DESC LIMIT 1`).get(approverUserId, date, date);
  return r ? r.id : null;
}

/** May this session approve/reject this request? Never one's own; the stored approver, their deputy while covering, Admin,
 * top management (the CEO and the Chairman may decide any request), or — at the HR step — any HR account. */
export function mayDecide(db, sess, r, today) {
  if (sess.employee && sess.employee.id === r.employee_id) return false;
  if (sess.user.role === "admin" || TOP.includes(sess.user.role) || r.approver_user_id === sess.user.id || (r.alt_approver_user_id && r.alt_approver_user_id === sess.user.id)) return true;
  if (r.route_reason === "hr_final" && sess.user.role === "hr") return true; // the second step: any HR account
  return deputyOf(db, r.approver_user_id, today) === sess.user.id;
}

/** Leave of every kind goes to HR after the direct manager (permissions and fingerprint corrections already have their own
 * HR step after approval; external missions are an attendance matter). */
/* Approval rule: the direct manager's decision (after the department head, when there is one) is final for every request —
 * leave, permissions, personal breaks, corrections, extra time, outside tasks — and HR is informed through the requests log,
 * not asked. The one exception is sick leave: after the manager, HR verifies the medical certificate and decides (final).
 * The CEO's final word on the leave types ticked in Settings › Top management stays. */
export const needsHrStep = (type) => type === "sick";
const hrUsers = (db) => db.prepare("SELECT id FROM users WHERE role='hr' AND active=1").all().map((u) => u.id);

/** Undo whatever a request took from (or added to) the balance — the net per leave year, so it can run more than once. */
function reverseRequest(db, emp, requestId, date, by, note) {
  for (const l of db.prepare("SELECT leave_year_start, sum(minutes) n FROM leave_ledger WHERE request_id=? GROUP BY leave_year_start HAVING sum(minutes)<>0").all(requestId))
    postLedger(db, emp, { kind: "reversal", minutes: -l.n, date, yearStart: l.leave_year_start, requestId, note, by });
}

/** Who decides a person's request first. With a department head (set, team view on, a login, not the person nor the one
 * the request would go to anyway), the head decides first and then the usual approver (manager); skipHead = the head
 * already approved. */
export function routeFor(db, emp, today, { skipHead = false } = {}) {
  const route = baseRouteFor(db, emp, today);
  if (skipHead || !["dept", "direct", "cover"].includes(route.reason)) return route;
  const head = deptHeadOf(db, emp);
  const headUser = head && (db.prepare("SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.employee_id=? AND u.active=1 AND e.status IN ('active','on_leave')").get(head) || {}).id;
  const own = (db.prepare("SELECT id FROM users WHERE employee_id=?").get(emp.id) || {}).id;
  if (!headUser || headUser === route.userId || headUser === own) return route;
  const deputy = today && deputyOf(db, headUser, today);
  return deputy && deputy !== own ? { userId: headUser, reason: "head", deputyId: deputy } : { userId: headUser, reason: "head" };
}
function baseRouteFor(db, emp, today) {
  const user = db.prepare("SELECT id, role FROM users WHERE employee_id=?").get(emp.id) || {};
  const route = approverFor({ employee: emp, role: user.role || "staff" }, {
    departments: db.prepare("SELECT id, approver_employee_id FROM departments WHERE active=1").all(),
    managersApproverEmployeeId: getSetting(db, "managers_approver_employee_id", null),
    chairmanEmployeeId: getSetting(db, "chairman_employee_id", null),
    userIdByEmployee: (id) => {
      const u = db.prepare("SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.employee_id=? AND u.active=1 AND e.status IN ('active','on_leave')").get(id);
      return u ? u.id : null;
    },
    adminUserId: adminUserId(db, user.id || 0),
  });
  // someone who reports straight to top management: the CEO, the Chairman, or both (the first of them to decide closes it)
  const top = emp.reports_to_top;
  if (top) {
    const userOf = (empId) => empId ? (db.prepare("SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.employee_id=? AND u.active=1 AND e.status IN ('active','on_leave')").get(empId) || {}).id || null : null;
    const ceo = userOf(getSetting(db, "managers_approver_employee_id", null)), chair = userOf(getSetting(db, "chairman_employee_id", null));
    const [a, b] = (top === "ceo" ? [ceo] : top === "chairman" ? [chair] : [ceo, chair]).filter((id) => id && id !== user.id).concat([null, null]);
    if (a) return { userId: a, altUserId: b || null, reason: b ? "top_both" : top === "chairman" || a === chair ? "top_chairman" : "top_ceo" };
  }
  if (route.userId && route.userId === user.id) route.userId = adminUserId(db, user.id); // never one's own approver
  // while a deputy covers, the request stays with the real approver; the deputy may decide it during the cover dates
  const deputy = today && route.userId && deputyOf(db, route.userId, today);
  return deputy && deputy !== user.id ? { ...route, reason: "cover", deputyId: deputy } : route;
}

/** After HR changes someone's direct manager: their requests still at the manager's step go to the new approver (those
 * already with HR or the CEO stay). Returns how many moved. */
export function rerouteFor(ctx, empId) {
  const { db } = ctx;
  const emp = getEmployee(db, empId);
  if (!emp) return 0;
  let moved = 0;
  for (const r of db.prepare("SELECT * FROM leave_requests WHERE employee_id=? AND status='pending' AND coalesce(route_reason,'') NOT IN ('hr_final','ceo_final')").all(emp.id)) {
    const route = routeFor(db, emp, ctx.today(), { skipHead: !!r.first_approved_by });
    if (!route.userId || route.userId === r.approver_user_id) continue;
    db.prepare("UPDATE leave_requests SET approver_user_id=?, alt_approver_user_id=?, route_reason=? WHERE id=?").run(route.userId, route.altUserId || null, route.reason, r.id);
    event(db, r.id, "rerouted", null, null);
    const d = describe(r, emp);
    notify(ctx, [route.userId, route.altUserId].filter(Boolean), { action: true, title_ar: "طلب بانتظار موافقتك", title_en: "A request is waiting for your approval", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
    moved++;
  }
  return moved;
}

/** Requests that went to Admin only because the right approver had no login (or none was set) move to that approver
 * once there is one — after a manager first signs in, gets a login, or is named as a department's approver. */
export function rerouteFallbacks(ctx) {
  const { db } = ctx;
  let moved = 0;
  for (const r of db.prepare("SELECT * FROM leave_requests WHERE status='pending' AND route_reason='admin'").all()) {
    const emp = getEmployee(db, r.employee_id);
    if (!emp) continue;
    const route = routeFor(db, emp, ctx.today(), { skipHead: !!r.first_approved_by });
    if (route.reason === "admin" || !route.userId || route.userId === r.approver_user_id) continue;
    db.prepare("UPDATE leave_requests SET approver_user_id=?, route_reason=? WHERE id=?").run(route.userId, route.reason, r.id);
    event(db, r.id, "rerouted", null, null);
    const d = describe(r, emp);
    notify(ctx, [route.userId], { action: true, title_ar: "طلب بانتظار موافقتك", title_en: "A request is waiting for your approval", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
    moved++;
  }
  return moved;
}

/** Validate a submission; returns {type, start_date, end_date, early_time, minutes}. */
/** Leave types that can no longer be requested (kept for the requests already on record). */
export const RETIRED = ["emergency"];
export function validateRequest(db, emp, body, today) {
  const type = body.type;
  if (!TYPES[type]) throw err(400, "invalid", "Unknown leave type", "type");
  // emergency leave is no longer offered (company decision): use annual leave; past requests stay on record
  if (RETIRED.includes(type)) throw err(400, "retired", "This leave type is no longer offered — please request annual leave", "type");
  if (type === "trip") return validateTrip(db, emp, body, today, { excludeId: Number(body._exclude) || 0 });
  let start, end, time = null;
  if (TYPES[type].range) { start = body.start; end = body.end; }
  else if (type === "remote" && !body.date && body.start) { start = body.start; end = body.end || body.start; } // remote work edited as a date range
  else { start = end = body.date; if (["mission", "remote"].includes(type) && body.end_date) end = body.end_date; } // a task or remote work may run over several days
  if (!isIsoDate(start)) throw err(400, "invalid", "A valid date is required", TYPES[type].range ? "start" : "date");
  if (!isIsoDate(end)) throw err(400, "invalid", "A valid end date is required", "end");
  let endTime = null;
  if (isPermission(type)) {
    time = body.time;
    if (type === "break") endTime = body.end_time;
    if (!String(body.reason || "").trim()) throw err(400, "invalid", "Please give a reason", "reason");
    if (holidaySet(db).has(start)) throw err(400, "invalid", "This day is an official holiday", "date");
  }
  if (type === "overtime") throw err(400, "invalid", "Extra time is recorded from the check-out (or \"I'm still working\")", "type");
  if (TYPES[type].attendance) return validateAttendance(db, emp, type, start, body, today, end);
  let minutes;
  const sh = dayShift(db, emp, start, { latest: true }), dayStart = sh.start, dayEnd = sh.end; // flexible hours: the day ends at the person's own check-out time (not known yet: the latest)
  if (isPermission(type) && isRestDay(start)) throw err(400, "invalid", "This day is a weekly rest day", "date");
  try { minutes = requestMinutes(type, { start, end, time, endTime, dayStart, dayEnd }); }
  catch (e) { throw err(400, "invalid", e.message, isPermission(type) ? (type === "break" && /end|after/.test(e.message) ? "end_time" : "time") : "end"); }
  // the monthly permission rule: one permission is at most 2 hours (Settings); longer → annual leave instead
  if (isPermission(type) && ruleOn(db, start)) {
    const pa = paSettings(db);
    if (minutes > pa.max_min) throw err(400, "perm_too_long", `A single permission can be at most ${fmtHm(pa.max_min)} hours — for longer, ask for leave instead`, type === "break" ? "end_time" : "time");
  }
  // official holidays inside leave taken from the annual balance are not deducted
  if (TYPES[type].effect === "deduct") {
    const days = daysExcludingHolidays(start, end, holidaySet(db));
    if (!days) throw err(400, "invalid", "All the chosen days are official holidays", "start");
    minutes = days * DAY;
  }
  let compChoice = null;
  if (type === "comp_day") {
    compChoice = body.comp_choice || "leave";
    if (!["leave", "pay"].includes(compChoice)) throw err(400, "invalid", "Choose a day off or payment", "comp_choice");
  }
  const relation = String(body.relation || "").trim().slice(0, 100) || null;
  const eventDate = body.event_date || null;
  if (TYPES[type].range) {
    try { checkLeaveRules(type, { emp, start, end, relation, eventDate, used: usedDays(db, emp.id, type, start, end, eventDate, relation) }); }
    catch (e) { if (e instanceof RuleError) throw err(RULE_STATUS[e.code] || 409, e.code, e.message, e.field); throw e; }
  }
  if (type === "comp_day" && start > today) throw err(400, "invalid", "The worked day cannot be in the future", "date");
  if (type === "comp_day" && isJuvenile(emp.dob, start)) throw err(403, "juvenile", "A worker under 18 can't work on a rest day or holiday (Labour Law, Art. 100)", "date");

  if (type === "comp_day") {
    if (db.prepare(`SELECT 1 FROM leave_requests WHERE employee_id=? AND type='comp_day' AND start_date=? AND status IN ${ACTIVE}`).get(emp.id, start))
      throw err(409, "overlap", "This day has already been claimed");
  } else if (isPermission(type)) {
    // a permission can't fall on a day already taken as leave, nor overlap another permission's hours that day
    if (db.prepare(`SELECT 1 FROM leave_requests WHERE employee_id=? AND type<>'comp_day' AND type NOT IN ${PERM_SQL} AND type NOT IN ${ATT_SQL} AND status IN ${ACTIVE} AND start_date<=? AND end_date>=?`).get(emp.id, start, start))
      throw err(409, "overlap", "You already have leave on this day");
    const [a, b] = permissionSpan(type, { time, endTime, dayStart, dayEnd });
    for (const o of db.prepare(`SELECT * FROM leave_requests WHERE employee_id=? AND type IN ${PERM_SQL} AND status IN ${ACTIVE} AND start_date=?`).all(emp.id, start)) {
      const [c, d] = permissionSpan(o.type, { time: o.early_time, endTime: o.end_time, dayStart, dayEnd });
      if (a < d && c < b) throw err(409, "overlap", "These hours overlap another permission on the same day");
    }
  } else {
    const clash = db.prepare(`SELECT id FROM leave_requests WHERE employee_id=? AND type<>'comp_day' AND type NOT IN ${ATT_SQL} AND status IN ${ACTIVE} AND start_date<=? AND end_date>=?`).get(emp.id, end, start);
    if (clash) throw err(409, "overlap", "These dates overlap another request");
  }

  const blocked = blockedOverlap(db, type, start, end);
  if (blocked) throw err(409, "blocked_days", `Leave can't be booked on these days: ${blocked.name} (${dmy(blocked.start_date)} – ${dmy(blocked.end_date)})`, isPermission(type) ? "date" : "start");
  if (TYPES[type].effect === "deduct") {
    const from = eligibleFrom(emp.join_date);
    if (from && start < from) throw err(409, "not_eligible_yet", `Leave is available from ${dmy(from)} (${from})`);
    // the balance on the first day of the leave (daily accrual adds what is earned until then), less pending requests
    const available = availableFor(db, emp, start, today);
    if (minutes > available) throw err(409, "insufficient_balance", `This exceeds your available balance (${fmtBal(available)} days)`);
  }
  return { type, start_date: start, end_date: end, early_time: time, end_time: endTime, minutes, relation, event_date: TYPES[type].event ? eventDate : null, comp_choice: compChoice };
}

/** A fingerprint correction (§5): one date. An external task (§10): one day or several (a distant site), the same hours
 * each day; outside Muscat and overnight stays decide its allowance (Settings). Times of any minute. */
export const MISSION_MAX_DAYS = 14;
export const CORRECTION_DAYS = 7;
export const REMOTE_MAX_DAYS = 31;
function validateAttendance(db, emp, type, date, body, today, endDate = date) {
  if (date > today && type === "correction") throw err(400, "invalid", "You can't correct a day that hasn't happened yet", "date");
  // staff correct up to 7 days back; older days only HR / Admin (their direct correction)
  if (type === "correction" && date < addDays(today, -CORRECTION_DAYS)) throw err(400, "too_old", `A correction can go back ${CORRECTION_DAYS} days — ask HR to correct an older day`, "date");
  if (!String(body.reason || "").trim()) throw err(400, "invalid", type === "mission" ? "Describe the purpose of the task" : "Please give a reason", "reason");
  const time = body.time || null, endTime = body.end_time || null;
  if (time !== null && clockMin(time) === null) throw err(400, "invalid", "Enter a valid time (HH:MM)", "time");
  if (endTime !== null && clockMin(endTime) === null) throw err(400, "invalid", "Enter a valid time (HH:MM)", "end_time");
  let minutes = 0, details = null;
  if (type === "remote") {
    // remote work: one day or several (whole working days), not over leave or another remote-work request
    if (date < addDays(today, -30)) throw err(400, "invalid", "Remote work more than 30 days ago can't be added", "date");
    if (endDate < date) throw err(400, "invalid", "The last day must be on or after the first", "end_date");
    const days = daysBetweenInclusive(date, endDate);
    if (days > REMOTE_MAX_DAYS) throw err(400, "invalid", `Remote work can cover at most ${REMOTE_MAX_DAYS} days at a time`, "end_date");
    if (db.prepare(`SELECT 1 FROM leave_requests WHERE employee_id=? AND type='remote' AND status IN ${ACTIVE} AND start_date<=? AND end_date>=?`).get(emp.id, endDate, date))
      throw err(409, "overlap", "There is already remote work on one of these days");
    if (db.prepare(`SELECT 1 FROM leave_requests WHERE employee_id=? AND type<>'comp_day' AND type NOT IN ${PERM_SQL} AND type NOT IN ${ATT_SQL} AND status IN ${ACTIVE} AND start_date<=? AND end_date>=?`).get(emp.id, endDate, date))
      throw err(409, "overlap", "You have leave on one of these days");
    return { type, start_date: date, end_date: endDate, early_time: null, end_time: null, minutes: days * DAY, relation: null, event_date: null, comp_choice: null, details: null };
  }
  if (type === "correction") {
    if (!time && !endTime) throw err(400, "invalid", "Enter the arrival time, the leaving time, or both", "time");
    if (time && endTime && clockMin(endTime) <= clockMin(time)) throw err(400, "invalid", "Leaving must be after arriving", "end_time");
    if (db.prepare(`SELECT 1 FROM leave_requests WHERE employee_id=? AND type='correction' AND start_date=? AND status IN ${ACTIVE}`).get(emp.id, date))
      throw err(409, "overlap", "There is already a correction for this day");
  } else {
    if (date < addDays(today, -30)) throw err(400, "invalid", "A task more than 30 days ago can't be added", "date");
    if (endDate < date) throw err(400, "invalid", "The last day must be on or after the first", "end_date");
    const days = daysBetweenInclusive(date, endDate);
    if (days > MISSION_MAX_DAYS) throw err(400, "invalid", `A task can cover at most ${MISSION_MAX_DAYS} days`, "end_date");
    if (!time || !endTime) throw err(400, "invalid", "Enter when the task starts and ends", !time ? "time" : "end_time");
    try { minutes = requestMinutes(type, { time, endTime }) * days; } catch (e) { throw err(400, "invalid", e.message, "end_time"); }
    const place = String(body.place || "").trim().slice(0, 200);
    if (!place) throw err(400, "invalid", "Where is the task (client or place)?", "place");
    const outside = !!body.outside_muscat;
    const nights = body.overnight ? days - 1 : 0; // staying over between the days (HR can correct it)
    details = JSON.stringify({ place, days, outside_muscat: outside, nights });
    // no two tasks on the same day at the same hours
    for (const o of db.prepare(`SELECT * FROM leave_requests WHERE employee_id=? AND type='mission' AND status IN ${ACTIVE} AND start_date<=? AND end_date>=?`).all(emp.id, endDate, date))
      if (clockMin(time) < clockMin(o.end_time) && clockMin(o.early_time) < clockMin(endTime)) throw err(409, "overlap", "These hours overlap another task on the same day");
    // nor a task over days already taken as leave
    if (db.prepare(`SELECT 1 FROM leave_requests WHERE employee_id=? AND type<>'comp_day' AND type NOT IN ${PERM_SQL} AND type NOT IN ${ATT_SQL} AND status IN ${ACTIVE} AND start_date<=? AND end_date>=?`).get(emp.id, endDate, date))
      throw err(409, "overlap", "You have leave on one of these days");
    return { type, start_date: date, end_date: endDate, early_time: time, end_time: endTime, minutes, relation: null, event_date: null, comp_choice: null, details };
  }
  return { type, start_date: date, end_date: date, early_time: time, end_time: endTime, minutes, relation: null, event_date: null, comp_choice: null, details };
}

/** The allowance of an external task from its days outside Muscat and its nights, at the rates of the day it is approved
 * (kept with it, so later rate changes don't alter it). */
export function missionAllowance(db, details) {
  const d = { ...details };
  const day = Number(getSetting(db, "mission_day_allowance", 0)) || 0, night = Number(getSetting(db, "mission_night_allowance", 0)) || 0;
  d.days_outside = d.outside_muscat ? (d.days_outside ?? d.days ?? 1) : 0;
  d.nights = d.outside_muscat ? d.nights || 0 : 0;
  d.rates = { day, night };
  d.allowance = Math.round((d.days_outside * day + d.nights * night) * 1000) / 1000;
  return d;
}

/** File a request on the person's behalf (extra time after hours, from their check-out): routed like any request, the
 * approver is told. v: {type, start_date, end_date, early_time, end_time, minutes, reason, details}. Returns the row. */
export function fileForPerson(ctx, emp, byUserId, v) {
  const { db } = ctx;
  // Labour Law Art. 100: no extra time for a worker under 18
  if (v.type === "overtime" && isJuvenile(emp.dob, v.start_date)) throw err(403, "juvenile", "A worker under 18 can't work extra time (Labour Law, Art. 100)");
  // its compensation (Settings › Business trips & compensation); switched off: none, as before — approved hours go to Accounts
  if (v.type === "overtime") { const comp = overtimeComp(db, v.start_date); if (comp) v = { ...v, details: { ...(v.details || {}), comp } }; }
  const route = routeFor(db, emp, ctx.today());
  const id = Number(db.prepare(`INSERT INTO leave_requests(employee_id,type,start_date,end_date,early_time,minutes,reason,status,approver_user_id,route_reason,created_by,created_at,end_time,details,alt_approver_user_id)
    VALUES(?,?,?,?,?,?,?,'pending',?,?,?,?,?,?,?)`).run(emp.id, v.type, v.start_date, v.end_date, v.early_time, v.minutes || 0, v.reason || null, route.userId, route.reason, byUserId, nowIso(),
    v.end_time || null, v.details ? JSON.stringify(v.details) : null, route.altUserId || null).lastInsertRowid);
  event(db, id, "submitted", byUserId, v.reason || null);
  const r = getReq(db, id);
  audit(db, byUserId, "request.submit", "request", id, null, r);
  const d = describe(r, emp);
  notify(ctx, [r.approver_user_id, r.alt_approver_user_id], { action: true, title_ar: `${TYPE_NAMES[v.type][0]} بانتظار موافقتك`, title_en: `${TYPE_NAMES[v.type][1]} awaiting your approval`, body_ar: d.ar, body_en: d.en, link: `#/leave/${id}` });
  return r;
}

export function event(db, requestId, action, actorId, comment) {
  db.prepare("INSERT INTO request_events(request_id,action,actor_user_id,at,comment) VALUES(?,?,?,?,?)").run(requestId, action, actorId, nowIso(), comment || null);
}
export const getReq = (db, id) => db.prepare("SELECT * FROM leave_requests WHERE id=?").get(Number(id));
const ownerUser = (db, empId) => (db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(empId) || {}).id;

export function describe(r, emp) {
  const [ar, en] = TYPE_NAMES[r.type];
  const dates = r.start_date === r.end_date ? dmy(r.start_date) : `${dmy(r.start_date)} – ${dmy(r.end_date)}`;
  const when = (isPermission(r.type) || TYPES[r.type].attendance) && r.type !== "remote" ? `${dates} ${r.early_time || "…"}${r.end_time ? "–" + r.end_time : ""}` : dates;
  const amount = isPermission(r.type) || r.type === "mission" ? `${r.minutes / 60} h` : r.type === "correction" ? "—" : `${fmtDays(r.minutes)} d`;
  if (r.type === "trip") { const x = JSON.parse(r.details || "{}"); return { ar: `${emp.name_ar || emp.name_en}: ${ar} · ${x.city || ""}، ${x.country || ""} · ${dates}`, en: `${emp.name_en || emp.name_ar}: ${en} · ${x.city || ""}, ${x.country || ""} · ${dates}` }; }
  return { ar: `${emp.name_ar || emp.name_en}: ${ar} · ${when} · ${amount}`, en: `${emp.name_en || emp.name_ar}: ${en} · ${when} · ${amount}` };
}

/** A returned extra-time request sent again: the same start, the end the employee gives (or the same). */
function overtimeAgain(r0, body) {
  const end = body.end_time ? String(body.end_time) : r0.end_time;
  if (end && (clockMin(end) === null || clockMin(end) <= clockMin(r0.early_time))) throw err(400, "invalid", "The end must be after the shift's end", "end_time");
  return { start_date: r0.start_date, end_date: r0.end_date, early_time: r0.early_time, end_time: end, minutes: end ? clockMin(end) - clockMin(r0.early_time) : r0.minutes, relation: null, event_date: null, comp_choice: null, details: r0.details };
}

export function registerRequests(api, ctx) {
  const { db } = ctx;
  /** File a business trip (the employee, or HR for them — e.g. from their check-ins outside the work sites). */
  const fileTrip = (emp, byUserId, body, { byHr = false } = {}) => tx(db, () => {
    const v = validateTrip(db, emp, body, ctx.today(), { byHr });
    const route = routeFor(db, emp, ctx.today());
    const id = Number(db.prepare(`INSERT INTO leave_requests(employee_id,type,start_date,end_date,early_time,minutes,reason,status,approver_user_id,route_reason,created_by,created_at,details,alt_approver_user_id)
      VALUES(?,?,?,?,?,?,?,'pending',?,?,?,?,?,?)`).run(emp.id, "trip", v.start_date, v.end_date, null, v.minutes, String(body.reason || "").slice(0, 1000) || null, route.userId, route.reason, byUserId, nowIso(), v.details, route.altUserId || null).lastInsertRowid);
    event(db, id, "submitted", byUserId, String(body.reason || "").slice(0, 1000) || null);
    const row = getReq(db, id);
    audit(db, byUserId, "request.submit", "request", id, null, row);
    return row;
  });
  const fileTripNotify = (emp, byUserId, body, o) => {
    const r = fileTrip(emp, byUserId, body, o), d = describe(r, emp);
    notify(ctx, [r.approver_user_id, r.alt_approver_user_id].filter((id) => id && id !== byUserId), { action: true, title_ar: "رحلة عمل بانتظار موافقتك", title_en: "Business trip awaiting your approval", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
    const own = ownerUser(db, emp.id);
    if (own && own !== byUserId) notify(ctx, [own], { title_ar: "قُدّم طلب رحلة عمل باسمك", title_en: "A business trip request was filed for you", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
    return r;
  };
  registerTrips(api, ctx, { event, describe, getReq, fileTrip: fileTripNotify, mayDecide });
  const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
  const canSee = (sess, r) => r.approver_user_id === sess.user.id || (r.alt_approver_user_id && r.alt_approver_user_id === sess.user.id) || deputyOf(db, r.approver_user_id, ctx.today()) === sess.user.id || can(sess, "requests.viewAll") || canViewEmployee(db, sess, getEmployee(db, r.employee_id));

  const withNames = `SELECT r.*, e.emp_no, e.name_ar, e.name_en, e.department_id,
      (SELECT coalesce(sum(minutes),0) FROM leave_ledger l WHERE l.employee_id=r.employee_id) balance,
      (SELECT count(*) FROM files f WHERE f.request_id=r.id) file_count
    FROM leave_requests r JOIN employees e ON e.id=r.employee_id`;

  api.post("/api/requests", async (req, res) => {
    const sess = req.sess;
    if (!sess.employee) throw err(400, "no_profile", "Your login is not linked to a staff profile");
    const body = await readJson(req);
    const emp = sess.employee;
    if (sess.user.role === "chairman" || getSetting(db, "chairman_employee_id", null) === emp.id) throw err(400, "no_leave", "The Chairman has no leave in the portal");
    // An approver taking planned leave may name a deputy for those dates (optional: with none, requests stay with them)
    const mayNameDeputy = ["annual", "emergency", "umrah"].includes(body.type) && (sess.isApprover || sess.user.role === "ceo"
      || getSetting(db, "managers_approver_employee_id", null) === emp.id);
    const deputyId = mayNameDeputy ? Number(body.deputy_user_id) || 0 : 0;
    if (deputyId && (deputyId === sess.user.id || !db.prepare(`SELECT 1 FROM users u ${DEPUTY_OK} AND u.id=?`).get(deputyId)))
      throw err(400, "deputy_invalid", "Choose someone else as deputy", "deputy_user_id");
    const r = tx(db, () => {
      const v = validateRequest(db, emp, body, ctx.today());
      const route = routeFor(db, emp, ctx.today());
      const ins = db.prepare(`INSERT INTO leave_requests(employee_id,type,start_date,end_date,early_time,minutes,reason,status,approver_user_id,route_reason,created_by,created_at,relation,event_date,comp_choice,end_time,details,alt_approver_user_id)
        VALUES(?,?,?,?,?,?,?,'pending',?,?,?,?,?,?,?,?,?,?)`).run(emp.id, v.type, v.start_date, v.end_date, v.early_time, v.minutes, String(body.reason || "").slice(0, 1000) || null, route.userId, route.reason, sess.user.id, nowIso(), v.relation, v.event_date, v.comp_choice, v.end_time, v.details || null, route.altUserId || null);
      const row = getReq(db, ins.lastInsertRowid);
      if (deputyId) db.prepare("INSERT INTO approver_cover(approver_user_id,deputy_user_id,start_date,end_date,created_by,created_at,request_id) VALUES(?,?,?,?,?,?,?)")
        .run(sess.user.id, deputyId, v.start_date, v.end_date, sess.user.id, nowIso(), row.id);
      event(db, row.id, "submitted", sess.user.id, row.reason);
      audit(db, sess.user.id, "request.submit", "request", row.id, null, row);
      return row;
    });
    const d = describe(r, emp);
    const dep = deputyOf(db, r.approver_user_id, ctx.today());
    // sick leave: the approver is told once the medical certificate is attached (the form sends it right after)
    if (r.type !== "sick") notify(ctx, [r.approver_user_id, r.alt_approver_user_id, dep && dep !== sess.user.id ? dep : null], { action: true, title_ar: r.type === "trip" ? "رحلة عمل بانتظار موافقتك" : "طلب إجازة بانتظار موافقتك", title_en: r.type === "trip" ? "Business trip awaiting your approval" : "Leave request awaiting your approval", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
    notify(ctx, [sess.user.id], { title_ar: "تم إرسال طلبك", title_en: "Your request was submitted", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}`, inAppOnly: true });
    send(req, res, 201, { request: r });
  });

  api.get("/api/requests", (req, res) => {
    const sess = req.sess;
    const scope = req.query.get("scope") || "mine";
    const where = [], args = [];
    if (scope === "mine") { where.push("r.employee_id=?"); args.push(sess.employee ? sess.employee.id : -1); }
    else if (scope === "approvals") {
      where.push("r.status='pending'", "r.employee_id<>?"); args.push(sess.employee ? sess.employee.id : -1);
      if (sess.user.role !== "admin") {
        where.push(`(r.approver_user_id=? OR r.alt_approver_user_id=? OR r.approver_user_id IN (SELECT approver_user_id FROM approver_cover WHERE deputy_user_id=? AND start_date<=? AND end_date>=?)
          ${sess.user.role === "hr" ? "OR r.route_reason='hr_final'" : ""})`);
        args.push(sess.user.id, sess.user.id, sess.user.id, ctx.today(), ctx.today());
      }
    }
    else if (scope === "decided") {
      // what I decided (approved, rejected, returned, passed on, or a compensation step): kept to come back to later
      where.push(`r.id IN (SELECT request_id FROM request_events WHERE actor_user_id=? AND ${MY_DECISION})`, "r.employee_id<>?");
      args.push(sess.user.id, sess.employee ? sess.employee.id : -1);
    }
    else if (scope === "team") {
      const depts = approvedDepartments(db, sess.employee && sess.employee.id);
      const direct = sess.employee ? db.prepare("SELECT 1 FROM employees WHERE manager_employee_id=? LIMIT 1").get(sess.employee.id) : null;
      if (!depts.length && !direct) throw forbidden();
      // their departments, and the people they are direct manager of
      where.push(`(${depts.length ? `e.department_id IN (${depts.map(() => "?").join(",")}) OR ` : ""}e.manager_employee_id=?)`); args.push(...depts, sess.employee.id);
    } else if (scope === "all") { if (!can(sess, "requests.viewAll")) throw forbidden(); }
    else throw err(400, "invalid", "unknown scope");
    // period: requests starting between from and to (YYYY-MM-DD)
    const from = req.query.get("from"), to = req.query.get("to");
    if (from) { if (!isIsoDate(from)) throw err(400, "invalid", "from must be a date"); where.push("r.start_date>=?"); args.push(from); }
    if (to) { if (!isIsoDate(to)) throw err(400, "invalid", "to must be a date"); where.push("r.start_date<=?"); args.push(to); }
    const status = req.query.get("status");
    if (status) { where.push("r.status=?"); args.push(status); }
    const emp = req.query.get("employee");
    if (emp) { where.push("r.employee_id=?"); args.push(Number(emp)); }
    const kind = req.query.get("kind"); // permission = early/late/break; attendance = corrections and external tasks; leave = everything else
    if (kind === "permission") where.push(`(r.type IN ${PERM_SQL} OR r.type IN ('mission','trip'))`); // external work tasks sit with permissions too
    else if (kind === "attendance") where.push(`r.type IN ${ATT_SQL}`);
    else if (kind === "leave") where.push(`r.type NOT IN ${PERM_SQL} AND r.type NOT IN ${ATT_SQL}`);
    const items = db.prepare(`${withNames} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY r.created_at DESC, r.id DESC LIMIT 500`).all(...args);
    // a permission waiting for the manager: the person's monthly allowance, so the approver sees the same figures
    const pa = paSettings(db), memo = new Map();
    for (const it of items) if (it.status === "pending" && isPermission(it.type) && ruleOn(db, it.start_date, pa)) {
      const k = `${it.employee_id}|${it.start_date.slice(0, 7)}`;
      if (!memo.has(k)) memo.set(k, monthUsage(db, it.employee_id, it.start_date.slice(0, 7), pa));
      it.usage = memo.get(k);
    }
    if (scope === "decided") {
      const mine = db.prepare(`SELECT action, at, comment FROM request_events WHERE request_id=? AND actor_user_id=? AND ${MY_DECISION} ORDER BY id DESC LIMIT 1`);
      for (const it of items) { const ev = mine.get(it.id, sess.user.id) || {}; it.my_action = ev.action || null; it.my_at = ev.at || null; it.my_comment = ev.comment || null; }
      items.sort((a, b) => (a.my_at < b.my_at ? 1 : a.my_at > b.my_at ? -1 : 0));
    }
    // compensation: Accounts and the employee see only the final decision (never a proposed amount)
    for (const it of items) if (it.details && (it.type === "trip" || it.type === "overtime")) it.details = sanitizeDetails(it.details, seesCompFull(sess, it, scope === "approvals"));
    send(req, res, 200, { items });
  });

  api.get("/api/requests/:id", (req, res) => {
    const r = db.prepare(`${withNames} WHERE r.id=?`).get(Number(req.params.id));
    if (!r) throw new HttpError(404, "not_found", "Request not found");
    if (!canSee(req.sess, r)) throw forbidden();
    const events = db.prepare(`SELECT ev.*, u.username actor_username, coalesce(e.name_ar, u.username) actor_name, e.name_en actor_name_en
      FROM request_events ev LEFT JOIN users u ON u.id=ev.actor_user_id LEFT JOIN employees e ON e.id=u.employee_id WHERE ev.request_id=? ORDER BY ev.id`).all(r.id);
    const person = (id) => (id ? db.prepare("SELECT u.id, u.username, u.role, e.name_ar, e.name_en FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=?").get(id) : undefined);
    const approver = person(r.approver_user_id), altApprover = person(r.alt_approver_user_id), decider = person(r.decided_by);
    const files = db.prepare("SELECT id,name,mime,size,uploaded_at FROM files WHERE request_id=?").all(r.id);
    let sickPay;
    if (r.type === "sick") {
      const prior = db.prepare(`SELECT coalesce(sum(julianday(end_date)-julianday(start_date)+1),0) n FROM leave_requests
        WHERE employee_id=? AND type='sick' AND status='approved' AND id<>? AND substr(start_date,1,4)=? AND start_date<?`).get(r.employee_id, r.id, r.start_date.slice(0, 4), r.start_date).n;
      sickPay = sickPayBands(prior, daysBetweenInclusive(r.start_date, r.end_date));
    }
    const deducted = -db.prepare("SELECT coalesce(sum(minutes),0) n FROM leave_ledger WHERE request_id=?").get(r.id).n;
    // HR's payroll tag on permissions (not an approval); under the monthly allowance only the minutes over it are classified
    const ruled = isPermission(r.type) && r.allow_min !== null && r.allow_min !== undefined;
    const classes = isPermission(r.type) && (!ruled || r.over_min > 0) ? PERM_CLASSES : null;
    const usage = isPermission(r.type) && ruleOn(db, r.start_date) ? monthUsage(db, r.employee_id, r.start_date.slice(0, 7)) : null;
    const canDecideNow = r.status === "pending" && mayDecide(db, req.sess, r, ctx.today());
    let comp = null;
    if (r.type === "trip" || r.type === "overtime") {
      const x = JSON.parse(r.details || "{}");
      if (x.comp) {
        const full = seesCompFull(req.sess, r, canDecideNow);
        comp = { actor: compActor(db, req.sess, r, x), suggested: x.comp.needed ? suggestedLeave(r, x) : null, full };
        // the names of whoever chose or decided (shown with each step)
        if (full) { const ids = new Set([...(x.comp.steps || []), ...(x.comp.log || [])].map((s) => s.by).filter(Boolean)); comp.people = Object.fromEntries([...ids].map((id) => [id, person(id)])); }
        r.details = sanitizeDetails(r.details, full);
      }
    }
    if (r.type === "overtime") Object.assign(r, longDay(db, r)); // Art. 71: the working day over 12 hours is flagged
    send(req, res, 200, { request: r, events, usage, comp, suggestion: ruled && r.over_min > 0 && !r.hr_class ? "leave" : null, approver, altApprover, decider, files, sickPay, deducted, classes, canClassify: !!classes && r.status === "approved" && can(req.sess, "employee.edit") && !(req.sess.employee && req.sess.employee.id === r.employee_id), needsProof: !!TYPES[r.type].proofRequired && !files.length, proofMissing: !!TYPES[r.type].proof && !TYPES[r.type].proofRequired && !files.length,
      canDecide: r.status === "pending" && mayDecide(db, req.sess, r, ctx.today()), canPostpone: r.status === "pending" && r.type === "annual" && mayDecide(db, req.sess, r, ctx.today()) });
  });

  async function decide(req, res, action) {
    const sess = req.sess;
    const body = await readJson(req);
    const comment = String(body.comment || "").trim().slice(0, 1000);
    const out = tx(db, () => {
      const r = getReq(db, req.params.id);
      if (!r) throw new HttpError(404, "not_found", "Request not found");
      const emp = getEmployee(db, r.employee_id);
      const isOwner = sess.employee && sess.employee.id === r.employee_id;
      if (action === "approve" || action === "reject" || action === "return") {
        if (!mayDecide(db, sess, r, ctx.today())) throw forbidden();
        if (r.status !== "pending") throw err(409, "not_pending", "This request has already been decided");
        if (action === "reject" && !comment && r.type !== "break") throw err(400, "invalid", "Please give a reason for the rejection", "comment");
        // returned to the employee to correct and send again: what to change is needed
        if (action === "return" && !comment) throw err(400, "invalid", "Please say what needs to be changed", "comment");
        if (action === "approve" && r.type === "overtime") {
          // extra time after hours: the manager may approve a different end than the check-out (e.g. 19:30 instead of 21:10)
          const end = body.end_time ? String(body.end_time) : r.end_time;
          if (!end) throw err(409, "still_open", "They haven't checked out yet — approve once the end time is known, or enter it", "end_time");
          if (clockMin(end) === null || clockMin(end) <= clockMin(r.early_time)) throw err(400, "invalid", "The end must be after the shift's end", "end_time");
          if (end !== r.end_time) {
            db.prepare("UPDATE leave_requests SET end_time=?, minutes=? WHERE id=?").run(end, clockMin(end) - clockMin(r.early_time), r.id);
            event(db, r.id, "adjusted", sess.user.id, `${r.end_time || "…"} → ${end}`);
            Object.assign(r, getReq(db, r.id));
          }
        }
        if (action === "approve") {
          const hasProof = TYPES[r.type].proof && !!db.prepare("SELECT 1 FROM files WHERE request_id=?").get(r.id);
          // sick leave: the medical certificate before approval (Art. 47). Other leaves: the document is optional (owner's decision)
          if (TYPES[r.type].proofRequired && !hasProof)
            throw err(409, "proof_required", "Attach the supporting document (e.g. medical certificate) before approval");
          if (TYPES[r.type].proof && !hasProof) event(db, r.id, "approved_no_doc", sess.user.id, null);
          // compensation (extra time, a trip's rest days / holidays): the approver's choice is kept with this step
          if (r.type === "trip" || r.type === "overtime") {
            const dd = JSON.parse(r.details || "{}");
            const choice = dd.comp && dd.comp.needed && compOn(db) ? readChoice(dd.comp, body.comp) : null; // switched off: no compensation choice
            if (choice) { recordStep(dd, choice, sess, r); db.prepare("UPDATE leave_requests SET details=? WHERE id=?").run(JSON.stringify(dd), r.id); r.details = JSON.stringify(dd); }
          }
          const final = ["admin", ...TOP].includes(sess.user.role); // Admin, the CEO and the Chairman decide for good
          // the balance is checked at every step, so a manager isn't asked to pass on what can't be granted
          if (TYPES[r.type].effect === "deduct") {
            const available = availableFor(db, emp, r.start_date, ctx.today(), r.id);
            if (r.minutes > available) throw err(409, "insufficient_balance", `The balance is no longer enough (${fmtBal(available)} days available)`);
          }
          // the department head approved first: now the department's manager (the usual approver) decides
          if (r.route_reason === "head" && !final) {
            const next = routeFor(db, emp, ctx.today(), { skipHead: true });
            if (next.userId && next.userId !== sess.user.id && next.reason !== "head") {
              db.prepare("UPDATE leave_requests SET approver_user_id=?, alt_approver_user_id=?, route_reason=?, first_approved_by=?, first_approved_at=?, decision_comment=coalesce(?,decision_comment) WHERE id=?")
                .run(next.userId, next.altUserId || null, next.reason, sess.user.id, nowIso(), comment || null, r.id);
              event(db, r.id, "approved_by_head", sess.user.id, comment);
              const after = getReq(db, r.id);
              audit(db, sess.user.id, "request.approve_head", "request", r.id, r, after);
              return { r: after, emp, toManager: [next.userId, next.altUserId].filter(Boolean) };
            }
          }
          // leave: after the direct manager, HR approves (any HR account other than the person themselves). Skipped when the
          // one approving is already HR, or there is no other HR account.
          const owner = ownerUser(db, r.employee_id);
          const otherHr = hrUsers(db).filter((id) => id !== owner && id !== sess.user.id);
          if (!final && (needsHrStep(r.type) || r.type === "trip") && !["hr_final", "ceo_final"].includes(r.route_reason) && sess.user.role !== "hr" && otherHr.length) {
            db.prepare("UPDATE leave_requests SET approver_user_id=NULL, route_reason='hr_final', first_approved_by=?, first_approved_at=?, decision_comment=coalesce(?,decision_comment) WHERE id=?")
              .run(sess.user.id, nowIso(), comment || null, r.id);
            event(db, r.id, "approved_to_hr", sess.user.id, comment);
            const after = getReq(db, r.id);
            audit(db, sess.user.id, "request.approve_first", "request", r.id, r, after);
            return { r: after, emp, toHr: otherHr };
          }
          // an exception to the normal policy (Settings › Top management): it then goes to the CEO for the final word
          const ceoEmp = getSetting(db, "managers_approver_employee_id", null);
          const ceoUser = ceoEmp && (db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(ceoEmp) || {}).id;
          const tripCeo = r.type === "trip" && !!(JSON.parse(r.details || "{}").rules || {}).ceo; // a trip outside Oman (Settings): the CEO last
          if ((getSetting(db, "ceo_final_types", ["unpaid"]).includes(r.type) || tripCeo) && r.route_reason !== "ceo_final" && ceoUser && ceoUser !== sess.user.id
            && r.employee_id !== ceoEmp && !final) {
            db.prepare("UPDATE leave_requests SET approver_user_id=?, route_reason='ceo_final', first_approved_by=coalesce(first_approved_by,?), first_approved_at=coalesce(first_approved_at,?), decision_comment=coalesce(?,decision_comment) WHERE id=?")
              .run(ceoUser, sess.user.id, nowIso(), comment || null, r.id);
            event(db, r.id, "approved_first", sess.user.id, comment);
            const after = getReq(db, r.id);
            audit(db, sess.user.id, "request.approve_first", "request", r.id, r, after);
            return { r: after, emp, escalated: ceoUser };
          }
          // extra time: the overtime multipliers in force when it was approved (the manager's approval is final)
          if (r.type === "overtime") {
            const s = overtimeRates(db), d0 = JSON.parse(getReq(db, r.id).details || "{}");
            d0.ot_rates = { day: s.overtime_rate_day, night: s.overtime_rate_night, night_start: s.overtime_night_start };
            db.prepare("UPDATE leave_requests SET details=? WHERE id=?").run(JSON.stringify(d0), r.id);
          }
          const effect = TYPES[r.type].effect;
          if (effect === "deduct") {
            const available = availableFor(db, emp, r.start_date, ctx.today(), r.id);
            if (r.minutes > available) throw err(409, "insufficient_balance", `The balance is no longer enough (${fmtBal(available)} days available)`);
            postLedger(db, emp, { kind: r.type === "emergency" ? "emergency_leave" : "annual_leave", minutes: -r.minutes, date: r.start_date, requestId: r.id, by: sess.user.id });
          } else if (effect === "credit" && r.comp_choice !== "pay") {
            postLedger(db, emp, { kind: "comp_credit", minutes: DAY, date: r.start_date, requestId: r.id, note: "Worked on a holiday", by: sess.user.id });
          }
        }
      } else { // cancel
        if (r.status === "pending") { if (!(isOwner || can(sess, "employee.edit") || sess.user.role === "admin")) throw forbidden(); }
        else if (r.status === "approved") {
          const tripBefore = r.type === "trip" && r.start_date > ctx.today() && (isOwner || can(sess, "employee.edit")); // a trip not yet started
          if (!(tripBefore || sess.user.role === "admin" || [r.approver_user_id, r.decided_by, r.first_approved_by].includes(sess.user.id))) throw forbidden();
          reverseRequest(db, emp, r.id, ctx.today(), sess.user.id, "Cancelled");
        } else throw err(409, "not_cancellable", "This request cannot be cancelled");
      }
      const status = { approve: "approved", reject: "rejected", cancel: "cancelled", return: "returned" }[action];
      if (status !== "approved" && status !== "returned") db.prepare("DELETE FROM approver_cover WHERE request_id=?").run(r.id);
      db.prepare("UPDATE leave_requests SET status=?, decided_by=?, decided_at=?, decision_comment=coalesce(?,decision_comment) WHERE id=?")
        .run(status, sess.user.id, nowIso(), comment || null, r.id);
      // an approved external task: its allowance, at today's rates
      if (status === "approved" && r.type === "mission") {
        const d = missionAllowance(db, JSON.parse(r.details || "{}"));
        if (!d.days) d.days = daysBetweenInclusive(r.start_date, r.end_date);
        db.prepare("UPDATE leave_requests SET details=? WHERE id=?").run(JSON.stringify(d), r.id);
      }
      // a business trip approved: its allowance at today's rates, its check-ins accepted; extra time / trip: compensation
      let compNext = null;
      if (status === "approved" && (r.type === "trip" || r.type === "overtime")) {
        let dd = JSON.parse(getReq(db, r.id).details || "{}");
        if (r.type === "trip") dd = tripAllowance(db, { ...dd, days_outside: dd.days, rates: undefined });
        // switched off: approved as before (no compensation decision; extra time goes to Accounts as approved hours)
        const o = compOn(db) ? compOnApproved(db, getReq(db, r.id), dd, emp, sess.user.id, ctx.today()) : (settleAsBefore(dd, sess.user.id), { d: dd, next: null });
        compNext = o.next;
        db.prepare("UPDATE leave_requests SET details=? WHERE id=?").run(JSON.stringify(o.d), r.id);
        if (r.type === "trip") acceptTripCheckins(db, getReq(db, r.id), sess.user.id);
      }
      if (r.type === "trip" && ["rejected", "cancelled", "returned"].includes(status)) releaseTripCheckins(db, r);
      // the monthly permission allowance: within / over for the month again (approved, or an approved one cancelled)
      if (isPermission(r.type) && (status === "approved" || r.status === "approved")) reallocate(db, emp, r.start_date, { by: sess.user.id, today: ctx.today() });
      event(db, r.id, status, sess.user.id, comment);
      const after = getReq(db, r.id);
      audit(db, sess.user.id, `request.${action}`, "request", r.id, r, after);
      return { r: after, emp, compNext };
    });
    const { r, emp } = out;
    const d = describe(r, emp);
    if (out.toManager) { // approved by the department head, now with the manager
      notify(ctx, out.toManager, { action: true, title_ar: "طلب وافق عليه رئيس القسم — بانتظار موافقتك", title_en: "Approved by the department head — awaiting your approval", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
      notify(ctx, [ownerUser(db, r.employee_id)].filter((id) => id && id !== sess.user.id), { title_ar: "وافق رئيس القسم على طلبك — بانتظار موافقة المدير", title_en: "Your department head approved — now with your manager", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
      return send(req, res, 200, { request: r });
    }
    if (out.toHr && r.type === "trip") { // a business trip approved by the manager, now with HR
      notify(ctx, hrTeam(db, { except: [ownerUser(db, r.employee_id), sess.user.id] }), { action: true, title_ar: "رحلة عمل وافق عليها المدير — بانتظار الموارد البشرية", title_en: "Business trip approved by the manager — waiting for HR", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
      notify(ctx, [ownerUser(db, r.employee_id)].filter((id) => id && id !== sess.user.id), { title_ar: "وافق مديرك على رحلة العمل — بانتظار الموارد البشرية", title_en: "Your manager approved the trip — now with HR", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
      return send(req, res, 200, { request: r });
    }
    if (out.toHr) { // approved by the manager, now with HR
      notify(ctx, hrTeam(db, { except: [ownerUser(db, r.employee_id), sess.user.id] }), { action: true, title_ar: "إجازة مرضية بانتظار التحقق من الشهادة الطبية", title_en: "Sick leave waiting for verification", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
      notify(ctx, [ownerUser(db, r.employee_id)].filter((id) => id && id !== sess.user.id), { title_ar: "وافق مديرك على إجازتك المرضية — بانتظار تحقق الموارد البشرية", title_en: "Your manager approved — HR now checks the certificate", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
      return send(req, res, 200, { request: r });
    }
    if (out.escalated) { // approved by the manager, now with the CEO
      notify(ctx, [out.escalated], { action: true, title_ar: "طلب بانتظار موافقتك النهائية", title_en: "A request awaiting your final approval", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
      notify(ctx, [ownerUser(db, r.employee_id)].filter((id) => id && id !== sess.user.id), { title_ar: "وافق المدير على طلبك — بانتظار موافقة الرئيس التنفيذي", title_en: "Your manager approved — now with the CEO", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
      return send(req, res, 200, { request: r });
    }
    const T = { approved: ["تمت الموافقة على طلبك", "Your request was approved"], rejected: ["تم رفض طلبك", "Your request was rejected"], cancelled: ["تم إلغاء الطلب", "The request was cancelled"],
      returned: ["أُعيد طلبك للتعديل — عدّله وأرسله من جديد", "Your request was returned — change it and send it again"] }[r.status];
    const extra = comment ? { ar: ` — ${comment}`, en: ` — ${comment}` } : { ar: "", en: "" };
    // early leave: the approval is permission to leave from that time ("Approved · leave from 15:00")
    if (r.type === "early" && r.status === "approved" && r.early_time) T.splice(0, 2, `تمت الموافقة · الانصراف من ${r.early_time}`, `Approved · leave from ${r.early_time}`);
    // tell the owner and the approver, except whoever just acted
    const to = [ownerUser(db, r.employee_id), r.approver_user_id, r.alt_approver_user_id].filter((id) => id && id !== sess.user.id); // with two approvers the other is told too
    notify(ctx, to, { title_ar: T[0], title_en: T[1], body_ar: d.ar + extra.ar, body_en: d.en + extra.en, link: `#/leave/${r.id}` });
    // approved within the reminder window (or on the day): the manager and department head are reminded now
    if (r.status === "approved") { try { runLeaveReminders(ctx, ctx.today(), r.id); } catch (e) { console.error("leave reminder failed", e.message); } }
    if (out.compNext) compNotify(ctx, r, emp, JSON.parse(r.details || "{}"), out.compNext, sess.user.id, describe);
    // the manager's decision is final: HR isn't notified (it shows in the requests log and the calendar)
    send(req, res, 200, { request: r });
  }

  // the month's external-task allowances, for Accounts: each approved task in the month it ends
  api.get("/api/reports/mission-allowances", (req, res) => {
    if (!["hr", "admin", "accounts", "ceo", "chairman"].includes(req.sess.user.role)) throw forbidden();
    const month = /^\d{4}-\d{2}$/.test(req.query.get("month") || "") ? req.query.get("month") : ctx.today().slice(0, 7);
    const rows = db.prepare(`SELECT r.*, e.emp_no, e.name_ar, e.name_en, d.name_ar dept_ar, d.name_en dept_en FROM leave_requests r
      JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE r.type IN ('mission','trip') AND r.status='approved' AND substr(r.end_date,1,7)=? ORDER BY e.name_ar, r.start_date`).all(month).map((r) => {
      const x = JSON.parse(r.details || "{}");
      if (r.type === "trip") return { id: r.id, type: "trip", employee: { id: r.employee_id, emp_no: r.emp_no, name_ar: r.name_ar, name_en: r.name_en, dept_ar: r.dept_ar, dept_en: r.dept_en },
        start_date: r.start_date, end_date: r.end_date, time: null, end_time: null, place: `${x.city || ""}, ${x.country || ""}`, days: x.days || daysBetweenInclusive(r.start_date, r.end_date),
        outside_muscat: true, outside_oman: !!x.outside_oman, days_outside: x.days_outside ?? x.days ?? 0, nights: x.nights || 0, rates: x.rates || null, allowance: Number(x.allowance || 0), note: x.allowance_note || null };
      return { id: r.id, type: "mission", employee: { id: r.employee_id, emp_no: r.emp_no, name_ar: r.name_ar, name_en: r.name_en, dept_ar: r.dept_ar, dept_en: r.dept_en },
        start_date: r.start_date, end_date: r.end_date, time: r.early_time, end_time: r.end_time, place: x.place || "", days: x.days || daysBetweenInclusive(r.start_date, r.end_date),
        outside_muscat: !!x.outside_muscat, days_outside: x.days_outside || 0, nights: x.nights || 0, rates: x.rates || null, allowance: Number(x.allowance || 0), note: x.allowance_note || null };
    });
    const total = Math.round(rows.reduce((a, x) => a + x.allowance, 0) * 1000) / 1000;
    if (req.query.get("format") === "csv") {
      const lines = [["Employee ID", "Name (Arabic)", "Name (English)", "Department", "From", "To", "Hours", "Place", "Days", "Outside Muscat", "Days outside Muscat", "Nights", "Day rate", "Night rate", "Allowance (OMR)", "HR note"].join(",")];
      for (const x of rows) lines.push([x.employee.emp_no, x.employee.name_ar, x.employee.name_en, x.employee.dept_en || x.employee.dept_ar || "", x.start_date, x.end_date, x.type === "trip" ? "Business trip" : `${x.time}-${x.end_time}`, x.place, x.days,
        x.outside_muscat ? "Yes" : "No", x.days_outside, x.nights, x.rates ? x.rates.day : "", x.rates ? x.rates.night : "", x.allowance.toFixed(3), x.note || ""].map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","));
      lines.push("", `"Total","","","","","","","","","","","","","","${total.toFixed(3)}",""`);
      return sendRaw(req, res, 200, Buffer.from("\ufeff" + lines.join("\r\n"), "utf8"), "text/csv; charset=utf-8",
        { "Content-Disposition": `attachment; filename="task-allowances-${month}.csv"`, "Cache-Control": "no-store" });
    }
    send(req, res, 200, { month, rows, total });
  });

  // HR / Admin correct an external task's allowance: days outside Muscat, nights, or the amount itself (with a note)
  api.post("/api/requests/:id/allowance", async (req, res) => {
    if (!["hr", "admin"].includes(req.sess.user.role)) throw forbidden();
    const r = getReq(db, req.params.id);
    if (!r || !["mission", "trip"].includes(r.type)) throw new HttpError(404, "not_found", "Task not found");
    const b = await readJson(req);
    const note = String(b.note || "").trim().slice(0, 500);
    if (!note) throw err(400, "invalid", "Please give a reason", "note");
    const cur = JSON.parse(r.details || "{}"), days = daysBetweenInclusive(r.start_date, r.end_date);
    const int = (v, max, field) => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > max) throw err(400, "invalid", `Enter a whole number from 0 to ${max}`, field); return n; };
    const next = { ...cur, days: cur.days || days };
    if ("outside_muscat" in b) next.outside_muscat = !!b.outside_muscat;
    if ("days_outside" in b) next.days_outside = int(b.days_outside, days, "days_outside");
    if ("nights" in b) next.nights = int(b.nights, days, "nights");
    if (r.type === "trip") next.outside_muscat = true;
    let d = r.status === "approved" ? (r.type === "trip" ? tripAllowance(db, { ...next, rates: undefined, amount_set: false }) : missionAllowance(db, { ...next, rates: undefined })) : next;
    if (r.status === "approved" && cur.rates) { // keep the rates it was approved at
      d.rates = cur.rates; d.allowance = Math.round(((d.days_outside || 0) * cur.rates.day + (d.nights || 0) * cur.rates.night) * 1000) / 1000;
    }
    if (b.amount !== undefined && b.amount !== null && b.amount !== "") {
      const a = Number(b.amount);
      if (!Number.isFinite(a) || a < 0 || a > 10000) throw err(400, "invalid", "Enter an amount from 0 to 10000 OMR", "amount");
      d.allowance = Math.round(a * 1000) / 1000; d.amount_set = true;
    }
    d.allowance_note = note; d.allowance_by = req.sess.user.id; d.allowance_at = nowIso();
    db.prepare("UPDATE leave_requests SET details=? WHERE id=?").run(JSON.stringify(d), r.id);
    audit(db, req.sess.user.id, "request.allowance", "request", r.id, cur, d);
    send(req, res, 200, { request: getReq(db, r.id) });
  });

  // HR: classify an approved permission (§8) or confirm / refuse an approved fingerprint correction (§5).
  // "leave" takes the hours from annual leave; changing the classification undoes the earlier deduction.
  api.post("/api/requests/:id/hr", async (req, res) => {
    const sess = req.sess;
    if (!can(sess, "employee.edit")) throw forbidden();
    const b = await readJson(req);
    const out = tx(db, () => {
      const r = getReq(db, req.params.id);
      if (!r) throw new HttpError(404, "not_found", "Request not found");
      if (sess.employee && sess.employee.id === r.employee_id) throw forbidden();
      // permissions only, and optional: a payroll tag, not an approval (the manager's decision is final; corrections and
      // extra time count once the manager approves)
      const classes = isPermission(r.type) ? PERM_CLASSES : null;
      if (!classes) throw err(400, "invalid", "This request has no HR classification");
      if (r.type === "overtime" && b.end_time && b.end_time !== r.end_time) { // HR adjusts the approved end again
        if (clockMin(b.end_time) === null || clockMin(b.end_time) <= clockMin(r.early_time)) throw err(400, "invalid", "The end must be after the shift's end", "end_time");
        db.prepare("UPDATE leave_requests SET end_time=?, minutes=? WHERE id=?").run(b.end_time, clockMin(b.end_time) - clockMin(r.early_time), r.id);
        event(db, r.id, "adjusted", sess.user.id, `${r.end_time} → ${b.end_time}`);
      }
      if (r.status !== "approved") throw err(409, "not_approved", "The manager must approve it first");
      if (!classes.includes(b.class)) throw err(400, "invalid", "Choose a classification", "class");
      const emp = getEmployee(db, r.employee_id);
      // the monthly allowance: what is within it is classified by itself; HR classifies only the minutes over it
      const ruled = r.allow_min !== null && r.allow_min !== undefined;
      if (ruled && !(r.over_min > 0)) throw err(409, "within_allowance", "This permission is within the monthly allowance — nothing to classify");
      reverseRequest(db, emp, r.id, ctx.today(), sess.user.id, "Classification changed");
      if (b.class === "leave") {
        const mins = ruled ? ledgerMinutes(db, emp, r.start_date, r.over_min) : r.minutes;
        const available = balanceOf(db, emp.id) - pendingMinutes(db, emp.id);
        if (mins > available) throw err(409, "insufficient_balance", `The balance is not enough (${fmtBal(available)} days available)`);
        postLedger(db, emp, { kind: "early_leave", minutes: -mins, date: r.start_date, requestId: r.id, note: ruled ? "Permission over the monthly allowance, from annual leave (HR)" : "Permission taken from annual leave (HR)", by: sess.user.id });
      }
      db.prepare("UPDATE leave_requests SET hr_class=?, hr_by=?, hr_at=? WHERE id=?").run(b.class, sess.user.id, nowIso(), r.id);
      if (r.type === "overtime" && b.class === "confirmed") { // keep the overtime multipliers it was confirmed at
        const s = overtimeRates(db), d = JSON.parse(r.details || "{}");
        d.ot_rates = { day: s.overtime_rate_day, night: s.overtime_rate_night, night_start: s.overtime_night_start };
        db.prepare("UPDATE leave_requests SET details=? WHERE id=?").run(JSON.stringify(d), r.id);
      }
      const comment = String(b.comment || "").trim().slice(0, 500);
      event(db, r.id, "hr_" + b.class, sess.user.id, comment || null);
      const after = getReq(db, r.id);
      audit(db, sess.user.id, "request.hr_class", "request", r.id, r, after);
      return { r: after, emp };
    });
    send(req, res, 200, { request: out.r });
  });
  api.post("/api/requests/:id/approve", (req, res) => decide(req, res, "approve"));
  api.post("/api/requests/:id/reject", (req, res) => decide(req, res, "reject"));
  api.post("/api/requests/:id/cancel", (req, res) => decide(req, res, "cancel"));
  api.post("/api/requests/:id/return", (req, res) => decide(req, res, "return"));
  // Admin corrects a decision already made (approved ↔ rejected), with a reason: the balance follows, it's logged, the
  // person is told. Nobody else can change a manager's final decision.
  // HR / Admin correct a person's attendance directly (any day, also older than 7 days): applied at once as an approved
  // correction, logged with the reason and the old → new times; the person is told
  api.post("/api/attendance/employee/:id/correct", async (req, res) => {
    const sess = req.sess;
    if (!["hr", "admin"].includes(sess.user.role)) throw forbidden();
    const emp = getEmployee(db, Number(req.params.id));
    if (!emp) throw err(404, "not_found", "No such person");
    if (sess.employee && sess.employee.id === emp.id && sess.user.role !== "admin") throw err(403, "forbidden", "You can't correct your own attendance");
    const b = await readJson(req), date = String(b.date || ""), reason = String(b.reason || "").trim().slice(0, 1000);
    if (!isIsoDate(date)) throw err(400, "invalid", "Choose the day", "date");
    if (date > ctx.today()) throw err(400, "invalid", "You can't correct a day that hasn't happened yet", "date");
    if (!reason) throw err(400, "invalid", "Please give a reason", "reason");
    const time = b.time || null, endTime = b.end_time || null;
    if (!time && !endTime) throw err(400, "invalid", "Enter the arrival time, the leaving time, or both", "time");
    for (const [k, v] of [["time", time], ["end_time", endTime]]) if (v !== null && clockMin(v) === null) throw err(400, "invalid", "Enter a valid time (HH:MM)", k);
    if (time && endTime && clockMin(endTime) <= clockMin(time)) throw err(400, "invalid", "Leaving must be after arriving", "end_time");
    const r = tx(db, () => {
      // one correction per day: an open or approved one is replaced by HR's
      const old = db.prepare("SELECT * FROM leave_requests WHERE employee_id=? AND type='correction' AND start_date=? AND status IN ('pending','approved') ORDER BY id DESC LIMIT 1").get(emp.id, date);
      if (old) { db.prepare("UPDATE leave_requests SET status='cancelled', decided_by=?, decided_at=?, decision_comment=? WHERE id=?").run(sess.user.id, nowIso(), "Replaced by HR's correction", old.id); event(db, old.id, "cancelled", sess.user.id, "Replaced by HR's correction"); }
      const now = nowIso();
      const id = Number(db.prepare(`INSERT INTO leave_requests(employee_id,type,start_date,end_date,early_time,end_time,minutes,reason,status,approver_user_id,route_reason,created_by,created_at,decided_by,decided_at,decision_comment)
        VALUES(?,?,?,?,?,?,0,?,'approved',?,'hr_direct',?,?,?,?,?)`).run(emp.id, "correction", date, date, time, endTime, reason, sess.user.id, sess.user.id, now, sess.user.id, now, reason).lastInsertRowid);
      event(db, id, "submitted", sess.user.id, reason); event(db, id, "approved", sess.user.id, reason);
      const row = getReq(db, id);
      audit(db, sess.user.id, "attendance.correct", "employee", emp.id, old ? { date, in: old.early_time, out: old.end_time } : { date, in: null, out: null }, { date, in: time, out: endTime, reason, request_id: id });
      return row;
    });
    const owner = ownerUser(db, emp.id);
    if (owner && owner !== sess.user.id) notify(ctx, [owner], { title_ar: "صحّحت الموارد البشرية حضورك", title_en: "HR corrected your attendance", body_ar: `${date}${time ? ` · حضور ${time}` : ""}${endTime ? ` · انصراف ${endTime}` : ""} — ${reason}`, body_en: `${date}${time ? ` · in ${time}` : ""}${endTime ? ` · out ${endTime}` : ""} — ${reason}`, link: `#/attendance?m=${date.slice(0, 7)}`, inAppOnly: true });
    send(req, res, 201, { request: r });
  });
  api.post("/api/requests/:id/correct", async (req, res) => {
    const sess = req.sess;
    if (sess.user.role !== "admin") throw forbidden();
    const b = await readJson(req), to = b.to, reason = String(b.reason || "").trim().slice(0, 1000);
    if (!["approved", "rejected"].includes(to)) throw err(400, "invalid", "Choose approved or rejected", "to");
    if (!reason) throw err(400, "invalid", "Say why the decision is corrected", "reason");
    const out = tx(db, () => {
      const r = getReq(db, req.params.id);
      if (!r) throw new HttpError(404, "not_found", "Request not found");
      if (!["approved", "rejected"].includes(r.status) || r.status === to) throw err(409, "not_correctable", "Only an approved or rejected request can be corrected to the other decision");
      const emp = getEmployee(db, r.employee_id);
      if (to === "rejected") reverseRequest(db, emp, r.id, ctx.today(), sess.user.id, `Corrected by Admin: ${reason}`);
      else {
        const effect = TYPES[r.type].effect;
        if (effect === "deduct") {
          const available = availableFor(db, emp, r.start_date, ctx.today(), r.id);
          if (r.minutes > available) throw err(409, "insufficient_balance", `The balance is not enough (${fmtBal(available)} days available)`);
          postLedger(db, emp, { kind: r.type === "emergency" ? "emergency_leave" : "annual_leave", minutes: -r.minutes, date: r.start_date, requestId: r.id, note: `Corrected by Admin: ${reason}`, by: sess.user.id });
        } else if (effect === "credit" && r.comp_choice !== "pay") postLedger(db, emp, { kind: "comp_credit", minutes: DAY, date: r.start_date, requestId: r.id, note: `Corrected by Admin: ${reason}`, by: sess.user.id });
      }
      db.prepare("UPDATE leave_requests SET status=?, decided_by=?, decided_at=?, decision_comment=? WHERE id=?").run(to, sess.user.id, nowIso(), reason, r.id);
      if (isPermission(r.type)) reallocate(db, emp, r.start_date, { by: sess.user.id, today: ctx.today() });
      event(db, r.id, "corrected", sess.user.id, `${r.status} → ${to}: ${reason}`);
      const after = getReq(db, r.id);
      audit(db, sess.user.id, "request.correct", "request", r.id, r, { ...after, reason });
      return { r: after, emp };
    });
    const d = describe(out.r, out.emp);
    notify(ctx, [ownerUser(db, out.r.employee_id)].filter(Boolean), { title_ar: to === "approved" ? "صُحّح القرار: تمت الموافقة على طلبك" : "صُحّح القرار: رُفض طلبك", title_en: to === "approved" ? "Decision corrected: your request is approved" : "Decision corrected: your request is rejected",
      body_ar: `${d.ar} — ${reason}`, body_en: `${d.en} — ${reason}`, link: `#/leave/${out.r.id}` });
    send(req, res, 200, { request: out.r });
  });
  // the employee changes a returned request and sends it again: checked like a new one, then waiting for approval again
  api.post("/api/requests/:id/resubmit", async (req, res) => {
    const sess = req.sess, body = await readJson(req);
    const r0 = getReq(db, req.params.id);
    if (!r0) throw new HttpError(404, "not_found", "Request not found");
    if (!sess.employee || sess.employee.id !== r0.employee_id) throw forbidden();
    if (r0.status !== "returned") throw err(409, "not_returned", "Only a returned request can be sent again");
    const emp = getEmployee(db, r0.employee_id);
    const r = tx(db, () => {
      // extra time is filed from the check-out: sent again with the same times (or a new end) and the employee's preference
      const v = r0.type === "overtime" ? overtimeAgain(r0, body) : validateRequest(db, emp, { ...body, type: r0.type, _exclude: r0.id }, ctx.today());
      // extra time / a trip: what the employee asked before, each approver's choice and the log stay on the request
      const old = JSON.parse(r0.details || "{}");
      if (old.comp) {
        const nd = v.details ? JSON.parse(v.details) : { ...old };
        const hist = [...(old.comp.log || []), ...(old.comp.steps || []).map((x) => ({ action: "step", ...x })), { action: "resubmitted", at: nowIso(), by: sess.user.id }];
        nd.comp = { ...(nd.comp || old.comp), rules: old.comp.rules, steps: [], stage: (nd.comp || old.comp).needed ? "request" : "none", final: null, log: hist };
        if (!nd.comp.pref && old.comp.pref) nd.comp.pref = old.comp.pref;
        if (r0.type === "overtime" && body.preference && compOn(db)) { const p = body.preference, choice = typeof p === "string" ? p : p.choice; if (["leave", "pay", "any"].includes(choice) && (choice === "any" || nd.comp.rules.options[choice])) nd.comp.pref = { choice, comment: String(p.comment || "").trim().slice(0, 500) || null, at: nowIso() }; }
        if (r0.type === "trip" && old.rules) nd.rules = old.rules; // the rules it was first sent under
        v.details = JSON.stringify(nd);
      }
      const route = routeFor(db, emp, ctx.today());
      db.prepare(`UPDATE leave_requests SET start_date=?, end_date=?, early_time=?, minutes=?, reason=?, relation=?, event_date=?, comp_choice=?, end_time=?, details=?,
          status='pending', approver_user_id=?, alt_approver_user_id=?, route_reason=?, decided_by=NULL, decided_at=NULL, first_approved_by=NULL, first_approved_at=NULL WHERE id=?`)
        .run(v.start_date, v.end_date, v.early_time, v.minutes, String(body.reason ?? r0.reason ?? "").slice(0, 1000) || null, v.relation, v.event_date, v.comp_choice, v.end_time, v.details || null,
          route.userId, route.altUserId || null, route.reason, r0.id);
      db.prepare("UPDATE approver_cover SET start_date=?, end_date=? WHERE request_id=?").run(v.start_date, v.end_date, r0.id);
      event(db, r0.id, "resubmitted", sess.user.id, String(body.note || "").trim().slice(0, 1000) || null);
      const after = getReq(db, r0.id);
      audit(db, sess.user.id, "request.resubmit", "request", r0.id, r0, after);
      return after;
    });
    const d = describe(r, emp);
    notify(ctx, [r.approver_user_id, r.alt_approver_user_id], { action: true, title_ar: "طلب أُعيد إرساله بعد التعديل", title_en: "A request sent again after changes", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
    send(req, res, 200, { request: r });
  });

  // Art. 81: the employer may postpone annual leave by up to 6 months. Postponing approves the leave on the new dates.
  api.post("/api/requests/:id/postpone", async (req, res) => {
    const sess = req.sess;
    const { start, comment } = await readJson(req);
    const out = tx(db, () => {
      const r = getReq(db, req.params.id);
      if (!r) throw new HttpError(404, "not_found", "Request not found");
      if (!mayDecide(db, sess, r, ctx.today())) throw forbidden();
      if (r.status !== "pending" || r.type !== "annual") throw err(409, "not_pending", "Only a pending annual leave can be postponed");
      if (!isIsoDate(start) || start <= r.start_date) throw err(400, "invalid", "Choose a later start date", "start");
      if (start > addMonths(r.start_date, 6)) throw err(400, "too_late", "Annual leave can be postponed by at most 6 months", "start");
      const end = addDays(start, daysBetweenInclusive(r.start_date, r.end_date) - 1);
      const workDays = daysExcludingHolidays(start, end, holidaySet(db));
      if (!workDays) throw err(400, "invalid", "All the new days are official holidays", "start");
      r.minutes = workDays * DAY; // official holidays in the new dates are not deducted
      if (db.prepare(`SELECT 1 FROM leave_requests WHERE employee_id=? AND id<>? AND type<>'comp_day' AND status IN ${ACTIVE} AND start_date<=? AND end_date>=?`).get(r.employee_id, r.id, end, start))
        throw err(409, "overlap", "The new dates overlap another request");
      const emp = getEmployee(db, r.employee_id);
      const available = availableFor(db, emp, start, ctx.today(), r.id); // on the new first day
      if (r.minutes > available) throw err(409, "insufficient_balance", `The balance is no longer enough (${fmtBal(available)} days available)`);
      postLedger(db, emp, { kind: "annual_leave", minutes: -r.minutes, date: start, requestId: r.id, by: sess.user.id });
      db.prepare("UPDATE leave_requests SET start_date=?, end_date=?, minutes=?, status='approved', decided_by=?, decided_at=?, decision_comment=? WHERE id=?")
        .run(start, end, r.minutes, sess.user.id, nowIso(), String(comment || "").slice(0, 1000) || null, r.id);
      db.prepare("UPDATE approver_cover SET start_date=?, end_date=? WHERE request_id=?").run(start, end, r.id);
      event(db, r.id, "postponed", sess.user.id, `${dmy(r.start_date)} → ${dmy(start)}${comment ? " — " + comment : ""}`);
      const after = getReq(db, r.id);
      audit(db, sess.user.id, "request.postpone", "request", r.id, r, after);
      return { r: after, emp };
    });
    const d = describe(out.r, out.emp);
    notify(ctx, [ownerUser(db, out.r.employee_id)].filter((id) => id && id !== sess.user.id),
      { title_ar: "تم تأجيل إجازتك والموافقة عليها", title_en: "Your leave was postponed and approved", body_ar: d.ar, body_en: d.en, link: `#/leave/${out.r.id}` });
    try { runLeaveReminders(ctx, ctx.today(), out.r.id); } catch (e) { console.error("leave reminder failed", e.message); }
    send(req, res, 200, { request: out.r });
  });

  // ---- approver cover: an approver (or Admin) names a deputy for a period
  const coverRow = `SELECT c.*, ua.username approver_username, ea.name_ar approver_name_ar, ea.name_en approver_name_en,
      ud.username deputy_username, ed.name_ar deputy_name_ar, ed.name_en deputy_name_en
    FROM approver_cover c JOIN users ua ON ua.id=c.approver_user_id LEFT JOIN employees ea ON ea.id=ua.employee_id
    JOIN users ud ON ud.id=c.deputy_user_id LEFT JOIN employees ed ON ed.id=ud.employee_id`;
  const isApproverUser = (sess) => sess.user.role === "admin" || sess.user.role === "ceo" || sess.user.role === "chairman" || sess.isApprover
    || (sess.employee && getSetting(db, "managers_approver_employee_id", null) === sess.employee.id);
  api.get("/api/cover", (req, res) => {
    const all = req.sess.user.role === "admin";
    const items = db.prepare(`${coverRow} WHERE c.end_date>=? ${all ? "" : "AND (c.approver_user_id=? OR c.deputy_user_id=?)"} ORDER BY c.start_date`)
      .all(ctx.today(), ...(all ? [] : [req.sess.user.id, req.sess.user.id]));
    // people who can be named deputy: active staff other than me (logins with no employee record, such as admin accounts, are left out)
    const candidates = isApproverUser(req.sess) ? db.prepare(`SELECT u.id, u.username, e.name_ar, e.name_en FROM users u ${DEPUTY_OK}
      AND u.id<>? ORDER BY coalesce(e.name_ar,u.username)`).all(req.sess.user.id) : undefined;
    send(req, res, 200, { items, candidates });
  });
  api.post("/api/cover", async (req, res) => {
    const sess = req.sess;
    if (!isApproverUser(sess)) throw forbidden();
    const b = await readJson(req);
    const approverId = sess.user.role === "admin" && b.approver_user_id ? Number(b.approver_user_id) : sess.user.id;
    const deputyId = Number(b.deputy_user_id);
    if (!deputyId || deputyId === approverId) throw err(400, "invalid", "Choose someone else as deputy", "deputy_user_id");
    if (!db.prepare(`SELECT 1 FROM users u ${DEPUTY_OK} AND u.id=?`).get(deputyId)) throw err(400, "invalid", "Unknown deputy", "deputy_user_id");
    if (!isIsoDate(b.start) || !isIsoDate(b.end) || b.end < b.start) throw err(400, "invalid", "Choose valid dates", "end");
    if (daysBetweenInclusive(b.start, b.end) > 120) throw err(400, "invalid", "At most 120 days", "end");
    const id = tx(db, () => {
      const r = db.prepare("INSERT INTO approver_cover(approver_user_id,deputy_user_id,start_date,end_date,created_by,created_at) VALUES(?,?,?,?,?,?)")
        .run(approverId, deputyId, b.start, b.end, sess.user.id, nowIso());
      audit(db, sess.user.id, "cover.create", "user", approverId, null, { deputyId, start: b.start, end: b.end });
      return Number(r.lastInsertRowid);
    });
    const cover = db.prepare(`${coverRow} WHERE c.id=?`).get(id);
    notify(ctx, [deputyId], { title_ar: "تم تعيينك نائباً للموافقات", title_en: "You are covering approvals", body_ar: `${cover.approver_name_ar || cover.approver_username}: ${dmy(b.start)} – ${dmy(b.end)}`, body_en: `${cover.approver_name_en || cover.approver_name_ar || cover.approver_username}: ${dmy(b.start)} – ${dmy(b.end)}`, link: "#/approvals" });
    send(req, res, 201, { cover });
  });
  api.delete("/api/cover/:id", (req, res) => {
    const c = db.prepare("SELECT * FROM approver_cover WHERE id=?").get(Number(req.params.id));
    if (!c) throw new HttpError(404, "not_found", "Not found");
    if (req.sess.user.role !== "admin" && c.approver_user_id !== req.sess.user.id) throw forbidden();
    if (req.sess.user.role !== "admin" && c.request_id && db.prepare("SELECT 1 FROM leave_requests WHERE id=? AND status IN ('pending','approved')").get(c.request_id))
      throw err(409, "cover_required", "This deputy covers your own leave; cancel the leave first");
    db.prepare("DELETE FROM approver_cover WHERE id=?").run(c.id);
    audit(db, req.sess.user.id, "cover.delete", "user", c.approver_user_id, c, null);
    send(req, res, 200, { ok: true });
  });

  // ---- team calendar: who is off in a month (HR, Accounts, CEO, Admin: everyone; managers: their departments)
  // Attachments on a request (e.g. a medical note for sick leave): the requester, HR or Admin.
  api.post("/api/requests/:id/files", async (req, res) => {
    const r = getReq(db, req.params.id);
    if (!r) throw new HttpError(404, "not_found", "Request not found");
    const isOwner = req.sess.employee && req.sess.employee.id === r.employee_id;
    if (!isOwner && !can(req.sess, "employee.edit")) throw forbidden();
    req.query.set("doc_type", r.type === "sick" ? "medical" : "other");
    const first = !db.prepare("SELECT 1 FROM files WHERE request_id=?").get(r.id);
    const file = await storeUpload(ctx, req, { employeeId: r.employee_id, requestId: r.id, kind: "doc" });
    audit(db, req.sess.user.id, "request.attach", "request", r.id, null, file);
    // a sick leave's certificate: now it goes to the manager (or, at HR's step, HR sees it on the request)
    if (first && r.type === "sick" && r.status === "pending" && r.route_reason !== "hr_final") {
      const d = describe(r, getEmployee(db, r.employee_id)), dep = deputyOf(db, r.approver_user_id, ctx.today());
      notify(ctx, [r.approver_user_id, r.alt_approver_user_id, dep].filter(Boolean), { action: true, title_ar: "إجازة مرضية بانتظار موافقتك", title_en: "Sick leave awaiting your approval", body_ar: d.ar, body_en: d.en, link: `#/leave/${r.id}` });
    }
    send(req, res, 201, { file });
  });
}
