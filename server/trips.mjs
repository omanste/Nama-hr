/* Business trips (رحلة عمل) and the compensation of extra work.
 *
 * A business trip is one request for a date range (a trip abroad or far inside Oman): direct manager → HR (→ the CEO for a
 * trip outside Oman, Settings). While it is approved its days are "Business trip" in attendance (worked, no leave taken,
 * left out of the compliance rate), no check-in is required and a check-in from there is accepted by itself. The mission
 * day / night allowance rates are applied per trip day and night. Weekly rest days and public holidays inside the trip
 * count as worked days and are compensated.
 *
 * Compensation (an overtime request, a trip's rest days / holidays): the employee says what they would like (a request,
 * not a decision); each approver approves it as asked or picks another compensation (replacement leave with days / hours,
 * or overtime pay with an amount) — never a bare "no", and never "no compensation" for work done (Labour Law Art. 71–72:
 * if the extra time didn't happen, the request is rejected; "none" survives only on old records). Who makes the final decision is set in
 * Settings › Business trips & compensation: replacement leave (HR), overtime pay (HR proposes the amount, the CEO
 * approves it; over a limit the Chairman too — only then does Accounts see it). Replacement leave not used by its expiry
 * date is paid instead (it goes to the overtime report), with a reminder a week before. Every step is kept on the request: who, when, what, the amount or days, and why.
 *
 * Settings apply to new requests: each request keeps a copy of the rules it was submitted under. */
import { nowIso, tx, getSetting, setSetting } from "./db.mjs";
import { send, sendRaw, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { notify, hrTeam } from "./notify.mjs";
import { getEmployee } from "./employees.mjs";
import { TYPES, DAY, isIsoDate, addDays, addMonths, daysBetweenInclusive } from "./leave.mjs";
import { isRestDay } from "./shifts.mjs";
import { postLedger } from "./ledger.mjs";
import { TOP } from "./perm.mjs";

const err = (status, code, message, field) => Object.assign(new HttpError(status, code, message), field ? { field } : {});
const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
const parse = (s) => { try { return (typeof s === "string" ? JSON.parse(s || "{}") : s) || {}; } catch { return {}; } };
const round3 = (n) => Math.round(n * 1000) / 1000;

// ---------------------------------------------------------------- rules (Settings › Business trips & compensation)
export const CASES = ["inside", "outside", "overtime"];
export const KINDS = ["leave", "pay", "none"];
/** Who decides each kind of compensation: leave and "none" — HR, the direct manager, or either; pay — who proposes the
 * amount (the CEO always approves it). */
export const DECIDER_CHOICES = { leave: ["hr", "manager", "manager_or_hr"], pay: ["hr", "manager_or_hr"], none: ["manager_or_hr", "hr", "manager"] };
const caseDeciders = () => ({ leave: "hr", pay: "hr", none: "manager_or_hr" });
export const TRIP_DEFAULTS = {
  chain: { inside_ceo: false, outside_ceo: true },
  deciders: { inside: caseDeciders(), outside: caseDeciders(), overtime: caseDeciders() },
  // Labour Law Art. 71–72: work done is always paid or given as time off — "none" stays only for old records
  options: { leave: true, pay: true, none: false },
  default_option: "leave",
  leave_unit: "days",
  leave_valid_months: 3,
  rest_counts: true,
  checkin_required: false,
  auto_accept: true,
  pay_limit: 0,
  pay_limit_approver: "chairman",
};

export function tripRules(db) {
  const s = getSetting(db, "trip_rules", null) || {};
  const r = structuredClone(TRIP_DEFAULTS);
  if (s.chain) Object.assign(r.chain, s.chain);
  if (s.options) Object.assign(r.options, s.options);
  if (s.deciders) for (const c of CASES) Object.assign(r.deciders[c], s.deciders[c] || {});
  for (const k of ["default_option", "leave_unit", "leave_valid_months", "checkin_required", "auto_accept", "pay_limit", "pay_limit_approver"]) if (s[k] !== undefined) r[k] = s[k];
  // Labour Law Art. 71–72: no "no compensation" for work done; rest days inside a trip always count (old saved values ignored)
  r.options.none = false; r.rest_counts = true;
  if (!r.options[r.default_option]) r.default_option = r.options.leave ? "leave" : "pay";
  return r;
}

/** The rules a new request keeps (later changes in Settings don't alter it). */
function snapshot(rules, kase) {
  return { case: kase, deciders: { ...rules.deciders[kase] }, options: { ...rules.options }, default_option: rules.default_option, leave_unit: rules.leave_unit,
    leave_valid_months: rules.leave_valid_months, pay_limit: rules.pay_limit, pay_limit_approver: rules.pay_limit_approver };
}

function validateRules(b) {
  const cur = TRIP_DEFAULTS, r = structuredClone(cur);
  const bool = (v, field) => { if (typeof v !== "boolean") throw err(400, "invalid", "Choose on or off", field); return v; };
  if (b.chain) for (const k of ["inside_ceo", "outside_ceo"]) if (k in b.chain) r.chain[k] = bool(b.chain[k], `chain.${k}`);
  if (b.options) for (const k of KINDS) if (k in b.options) r.options[k] = bool(b.options[k], `options.${k}`);
  if (r.options.none) throw err(400, "invalid", "Work done is always paid or given as time off (Labour Law, Art. 71–72)", "options.none");
  if (!KINDS.some((k) => r.options[k])) throw err(400, "invalid", "Keep at least one compensation option on", "options");
  if (b.deciders) for (const c of CASES) for (const k of KINDS) {
    const v = b.deciders[c] && b.deciders[c][k];
    if (v === undefined) continue;
    if (!DECIDER_CHOICES[k].includes(v)) throw err(400, "invalid", "Choose who decides", `deciders.${c}.${k}`);
    r.deciders[c][k] = v;
  }
  if ("default_option" in b) { if (!KINDS.includes(b.default_option)) throw err(400, "invalid", "Choose the default option", "default_option"); r.default_option = b.default_option; }
  if (!r.options[r.default_option]) throw err(400, "invalid", "The default option must be one that is on", "default_option");
  if ("leave_unit" in b) { if (!["days", "hours"].includes(b.leave_unit)) throw err(400, "invalid", "Choose days or hours", "leave_unit"); r.leave_unit = b.leave_unit; }
  if ("leave_valid_months" in b) { const n = Number(b.leave_valid_months); if (!Number.isInteger(n) || n < 0 || n > 36) throw err(400, "invalid", "Enter 0 to 36 months", "leave_valid_months"); r.leave_valid_months = n; }
  for (const k of ["checkin_required", "auto_accept"]) if (k in b) r[k] = bool(b[k], k);
  if ("rest_counts" in b && b.rest_counts !== true) throw err(400, "invalid", "Rest days worked inside a trip are always compensated (Labour Law, Art. 72)", "rest_counts");
  if ("pay_limit" in b) { const n = Number(b.pay_limit); if (!Number.isFinite(n) || n < 0 || n > 1000000) throw err(400, "invalid", "Enter an amount from 0 (no limit)", "pay_limit"); r.pay_limit = round3(n); }
  if ("pay_limit_approver" in b) { if (!["chairman", "ceo"].includes(b.pay_limit_approver)) throw err(400, "invalid", "Choose who gives the second approval", "pay_limit_approver"); r.pay_limit_approver = b.pay_limit_approver; }
  return r;
}
const flat = (o, p = "") => Object.entries(o).reduce((a, [k, v]) => (v && typeof v === "object" ? Object.assign(a, flat(v, `${p}${k}.`)) : ((a[`${p}${k}`] = v), a)), {});

// ---------------------------------------------------------------- people
const userOfEmp = (db, empId) => (empId ? (db.prepare("SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.employee_id=? AND u.active=1 AND e.status IN ('active','on_leave')").get(empId) || {}).id || null : null);
export const ceoUserId = (db) => userOfEmp(db, getSetting(db, "managers_approver_employee_id", null)) || (db.prepare("SELECT id FROM users WHERE role='ceo' AND active=1 ORDER BY id LIMIT 1").get() || {}).id || null;
export const chairUserId = (db) => userOfEmp(db, getSetting(db, "chairman_employee_id", null)) || (db.prepare("SELECT id FROM users WHERE role='chairman' AND active=1 ORDER BY id LIMIT 1").get() || {}).id || null;
const ownerUser = (db, empId) => (db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(empId) || {}).id || null;
const holidaySet = (db) => new Set(getSetting(db, "official_holidays", []).map((h) => h.date));

// ---------------------------------------------------------------- the trip
export const TRIP_MAX_DAYS = 90;
/** Days of the trip, its nights (between departure and return), and the rest days / public holidays inside it. */
export function tripFigures(db, start, end, depart, ret, extension = false) {
  const days = daysBetweenInclusive(start, end), hol = holidaySet(db), rest = [];
  for (let d = start; d <= end; d = addDays(d, 1)) if (isRestDay(d) || hol.has(d)) rest.push(d);
  // an extension continues a trip already under way: every one of its days follows a night away
  const nights = extension ? days : Math.max(0, daysBetweenInclusive(depart || start, ret || end) - 1);
  return { days, nights, rest_days: rest };
}
export function tripAllowance(db, x) {
  const day = Number(getSetting(db, "mission_day_allowance", 0)) || 0, night = Number(getSetting(db, "mission_night_allowance", 0)) || 0;
  const rates = x.rates || { day, night };
  const days_outside = x.days_outside ?? x.days, nights = x.nights || 0;
  return { ...x, days_outside, rates, allowance: x.amount_set ? x.allowance : round3(days_outside * rates.day + nights * rates.night) };
}

function readPref(body, rules) {
  const p = body.preference ?? body.comp_pref;
  if (p === undefined || p === null || p === "") return null;
  const choice = typeof p === "string" ? p : p.choice;
  if (!["leave", "pay", "any"].includes(choice)) throw err(400, "invalid", "Choose replacement leave, overtime pay, or no preference", "preference");
  if (choice !== "any" && !rules.options[choice]) throw err(400, "invalid", "This compensation isn't offered", "preference");
  const comment = String((typeof p === "object" && p.comment) || body.preference_comment || "").trim().slice(0, 500) || null;
  return { choice, comment };
}

/** Check a business-trip request: {start, end, country, city, outside_oman, depart_date, return_date, reason, preference}. */
export function validateTrip(db, emp, body, today, { excludeId = 0, byHr = false } = {}) {
  const start = body.start || body.date, end = body.end || body.end_date || start;
  if (!isIsoDate(start)) throw err(400, "invalid", "Choose the first day of the trip", "start");
  if (!isIsoDate(end)) throw err(400, "invalid", "Choose the last day of the trip", "end");
  if (end < start) throw err(400, "invalid", "The last day must be on or after the first", "end");
  if (start < addDays(today, byHr ? -90 : -30)) throw err(400, "invalid", `A trip that started more than ${byHr ? 90 : 30} days ago can't be added`, "start");
  if (daysBetweenInclusive(start, end) > TRIP_MAX_DAYS) throw err(400, "invalid", `A trip can cover at most ${TRIP_MAX_DAYS} days — ask for an extension later`, "end");
  const country = String(body.country || "").trim().slice(0, 100);
  if (!country) throw err(400, "invalid", "Which country?", "country");
  const city = String(body.city || "").trim().slice(0, 100);
  if (!city) throw err(400, "invalid", "Which city?", "city");
  if (typeof body.outside_oman !== "boolean") throw err(400, "invalid", "Inside or outside Oman?", "outside_oman");
  if (!String(body.reason || "").trim()) throw err(400, "invalid", "What is the purpose of the trip?", "reason");
  const depart = body.depart_date || start, ret = body.return_date || end;
  if (!isIsoDate(depart) || depart < addDays(start, -1) || depart > end) throw err(400, "invalid", "The departure day must be within the trip (or the day before)", "depart_date");
  if (!isIsoDate(ret) || ret < depart || ret > addDays(end, 1)) throw err(400, "invalid", "The return day must be after the departure and within the trip (or the day after)", "return_date");
  // not over another trip, leave, an external task or remote work
  if (db.prepare("SELECT 1 FROM leave_requests WHERE employee_id=? AND id<>? AND type IN ('trip','mission','remote') AND status IN ('pending','approved') AND start_date<=? AND end_date>=?").get(emp.id, excludeId, end, start))
    throw err(409, "overlap", "These dates overlap another trip, external task or remote work");
  const leaveTypes = Object.keys(TYPES).filter((k) => !TYPES[k].permission && !TYPES[k].attendance && k !== "comp_day");
  if (db.prepare(`SELECT 1 FROM leave_requests WHERE employee_id=? AND id<>? AND type IN (${leaveTypes.map(() => "?").join(",")}) AND status IN ('pending','approved') AND start_date<=? AND end_date>=?`).get(emp.id, excludeId, ...leaveTypes, end, start))
    throw err(409, "overlap", "You have leave on one of these days");
  const rules = tripRules(db);
  const on = compOn(db);
  const pref = on ? readPref(body, rules) : null; // switched off: no compensation preference is asked
  const extension = Number(body.extends) || null;
  const f = tripFigures(db, start, end, depart, ret, !!extension);
  const kase = body.outside_oman ? "outside" : "inside";
  const details = { country, city, outside_oman: body.outside_oman, depart_date: depart, return_date: ret, ...f, ...(extension ? { extends: extension } : {}),
    rules: { ceo: kase === "outside" ? rules.chain.outside_ceo : rules.chain.inside_ceo, rest_counts: rules.rest_counts, checkin_required: rules.checkin_required, auto_accept: rules.auto_accept },
    comp: { ...compInit(rules, kase, on && rules.rest_counts && f.rest_days.length > 0, pref), ...(!on && f.rest_days.length ? { on_hold: true } : {}) } };
  return { type: "trip", start_date: start, end_date: end, early_time: null, end_time: null, minutes: f.days * DAY, relation: null, event_date: null, comp_choice: null, details: JSON.stringify(details) };
}

// ---------------------------------------------------------------- compensation on hold
/** Settings › Business trips & compensation › “Compensation choices”. Off (the default) until the compensation method is
 * decided: approvals work as before — extra time goes to HR and Accounts as approved hours at the multipliers; a trip's rest
 * days / holidays are only recorded on the request. On: the compensation flow as built. Nothing is deleted either way. */
export const compOn = (db) => getSetting(db, "comp_enabled", false) === true;

/** A request still waiting for a compensation choice, settled the way it was before compensation existed (switch off):
 * no compensation decision, the extra time paid as approved hours; kept marked so it never comes back for a second one. */
export function settleAsBefore(d, byUserId, at = nowIso()) {
  const c = d.comp;
  if (!c || !c.needed || c.final) return false;
  c.held = { at, by: byUserId || null, reason: "switch_off", before: { stage: c.stage, pref: c.pref || null, proposed: c.proposed || null, proposal: c.proposal || null, steps: c.steps || [] } };
  (c.log = c.log || []).push({ action: "settled_as_before", by: byUserId || null, at });
  c.needed = false; c.stage = "none"; delete c.proposed; delete c.proposal;
  if (Array.isArray(d.rest_days) && d.rest_days.length) c.on_hold = true; // a trip's rest days: recorded for later
  return true;
}
/** With the switch off: approved trips / extra time still waiting for a compensation decision are settled as before. */
export function settleHeldComp(db, byUserId = null) {
  if (compOn(db)) return 0;
  let n = 0;
  for (const r of db.prepare(`SELECT id, details FROM leave_requests WHERE type IN ('trip','overtime') AND status='approved' AND details LIKE '%"needed":true%'`).all()) {
    const d = parse(r.details);
    if (!d.comp || !["decide", "ceo", "chair", "request"].includes(d.comp.stage)) continue;
    if (settleAsBefore(d, byUserId)) { db.prepare("UPDATE leave_requests SET details=? WHERE id=?").run(JSON.stringify(d), r.id); n++; }
  }
  if (n) audit(db, byUserId, "comp.settled_as_before", "settings", null, null, { count: n });
  return n;
}
const onHold = () => err(409, "comp_on_hold", "Compensation choices are switched off for now (Settings › Business trips & compensation)");

// ---------------------------------------------------------------- compensation
export function compInit(rules, kase, needed, pref = null) {
  return { needed: !!needed, rules: snapshot(rules, kase), pref, stage: needed ? "request" : "none", steps: [], final: null, log: [] };
}
/** Extra time on a weekly rest day or an official holiday (Art. 72) is compensated by the day: one day off for each day. */
export const overtimeComp = (db, date) => !compOn(db) ? null : ({ ...compInit(tripRules(db), "overtime", true, null), ...(date && (isRestDay(date) || holidaySet(db).has(date)) ? { off_day: true } : {}) });

/** What is being compensated: the extra minutes (overtime) or the rest days / holidays worked inside a trip. */
export function compBasis(r, d) {
  if (r.type === "overtime") return d.comp && d.comp.off_day ? { days: 1 } : { minutes: r.minutes || 0 }; // a rest day / holiday: one day off (Art. 72)
  return { days: (d.rest_days || []).length };
}
/** The suggested replacement leave (in the unit the request keeps: days or hours). */
export function suggestedLeave(r, d) {
  const unit = d.comp.rules.leave_unit, b = compBasis(r, d);
  if (b.days !== undefined) return unit === "days" ? b.days : b.days * (DAY / 60);
  return unit === "hours" ? Math.round((b.minutes / 60) * 2) / 2 : Math.round((b.minutes / DAY) * 2) / 2;
}

/** The role in which someone acts on a request at its current step. */
export function stepRole(sess, r) {
  if (sess.user.role === "admin" || TOP.includes(sess.user.role)) return sess.user.role === "ceo" ? "ceo" : "top";
  if (r.route_reason === "hr_final" || sess.user.role === "hr") return "hr";
  if (r.route_reason === "ceo_final") return "ceo";
  return "manager";
}
const roleOk = (who, role) => role === "top" || role === "ceo" || (who === "hr" ? role === "hr" : who === "manager" ? role === "manager" : role === "hr" || role === "manager");

/** Read an approver's (or decider's) compensation choice: {kind: as_requested|leave|pay|none, qty, amount, reason}. */
export function readChoice(comp, c, { needAmount = false } = {}) {
  if (!c || typeof c !== "object") return null;
  let kind = c.kind, asRequested = false;
  if (kind === "as_requested") {
    if (!comp.pref || comp.pref.choice === "any") throw err(400, "invalid", "There is no preference to approve as requested — choose the compensation", "comp");
    kind = comp.pref.choice; asRequested = true;
  }
  if (!KINDS.includes(kind)) throw err(400, "invalid", "Choose the compensation", "comp");
  // Labour Law Art. 71–72: if the extra time didn't happen, reject the request instead
  if (kind === "none") throw err(400, "invalid", "Work done is paid or given as time off (Labour Law, Art. 71–72) — if it didn't happen, reject the request", "comp");
  if (!comp.rules.options[kind]) throw err(400, "invalid", "This compensation isn't offered", "comp");
  const reason = String(c.reason || "").trim().slice(0, 500) || null;
  const out = { kind, as_requested: asRequested, reason };
  if (kind === "none" && !reason) throw err(400, "invalid", "Give the reason for no compensation", "comp_reason");
  if (kind === "leave") {
    const q = c.qty === undefined || c.qty === null || c.qty === "" ? null : Number(c.qty);
    if (q !== null && (!Number.isFinite(q) || q <= 0 || q > 365 * 8 || Math.round(q * 2) !== q * 2)) throw err(400, "invalid", "Enter the days or hours (in halves)", "comp_qty");
    if (q === null && !asRequested) throw err(400, "invalid", "Enter how many days or hours of replacement leave", "comp_qty");
    out.qty = q;
  }
  if (kind === "pay") {
    const a = c.amount === undefined || c.amount === null || c.amount === "" ? null : Number(c.amount);
    if (a !== null && (!Number.isFinite(a) || a <= 0 || a > 100000)) throw err(400, "invalid", "Enter the amount in OMR", "comp_amount");
    if (a === null && (needAmount || !asRequested)) throw err(400, "invalid", "Enter the proposed amount in OMR", "comp_amount");
    out.amount = a === null ? null : round3(a);
  }
  return out;
}

/** An approver approves the trip / overtime: their compensation choice is kept as a step. Returns the updated details. */
export function recordStep(d, choice, sess, r, at = nowIso()) {
  if (!d.comp || !d.comp.needed || !choice) return d;
  const role = stepRole(sess, r);
  d.comp.steps.push({ ...choice, role, by: sess.user.id, at });
  if (role === "manager" && !d.comp.manager_user) d.comp.manager_user = sess.user.id;
  return d;
}

/** Once the trip / overtime is approved: is the compensation already decided by the right person, or who decides now. */
export function compOnApproved(db, r, d, emp, byUserId, today) {
  const c = d.comp;
  if (!c || !c.needed || c.stage === "final") return { d, next: null };
  const last = [...c.steps].reverse().find((s) => s.kind);
  if (!last) { c.stage = "decide"; c.proposed = { kind: c.pref && c.pref.choice !== "any" ? c.pref.choice : c.rules.default_option }; return { d, next: "decide" }; }
  const who = c.rules.deciders[last.kind];
  const madeBy = c.steps.filter((s) => s.kind === last.kind).find((s) => roleOk(who, s.role));
  if (!madeBy) { c.stage = "decide"; c.proposed = { kind: last.kind, qty: last.qty ?? null, amount: last.amount ?? null }; return { d, next: "decide" }; }
  if (last.kind === "pay") {
    const amt = last.amount ?? [...c.steps].reverse().find((s) => s.kind === "pay" && s.amount)?.amount;
    if (!amt) { c.stage = "decide"; c.proposed = { kind: "pay" }; return { d, next: "decide" }; }
    c.proposal = { amount: amt, reason: last.reason, by: last.by, at: last.at, role: last.role };
    // the CEO approving the trip with this amount is the CEO's approval
    if (last.role === "ceo" && last.by === ceoUserId(db)) return payApproved(db, r, d, emp, last.by, today);
    c.stage = "ceo"; return { d, next: "ceo" };
  }
  return finalize(db, r, d, emp, { kind: last.kind, qty: last.kind === "leave" ? (last.qty ?? suggestedLeave(r, d)) : null, reason: last.reason, by: madeBy.by, role: madeBy.role }, today);
}

function payApproved(db, r, d, emp, byUserId, today) {
  const c = d.comp, lim = Number(c.rules.pay_limit) || 0;
  c.log.push({ action: "pay_ceo_approved", by: byUserId, at: nowIso(), amount: c.proposal.amount });
  if (lim > 0 && c.proposal.amount > lim && c.stage !== "chair") { c.stage = "chair"; return { d, next: "chair" }; }
  return finalize(db, r, d, emp, { kind: "pay", amount: c.proposal.amount, reason: c.proposal.reason, by: c.proposal.by, role: c.proposal.role, approved_by: byUserId }, today);
}

/** The final compensation: replacement leave goes on the balance now (and expires after the months set); pay goes to Accounts. */
export function finalize(db, r, d, emp, f, today) {
  const c = d.comp;
  c.final = { ...f, unit: f.kind === "leave" ? c.rules.leave_unit : null, at: nowIso(), date: today };
  c.stage = "final";
  if (f.kind === "leave" && f.qty > 0) {
    const minutes = Math.round(c.rules.leave_unit === "days" ? f.qty * DAY : f.qty * 60);
    postLedger(db, emp, { kind: "comp_credit", minutes, date: today, requestId: r.id, note: `Replacement leave (${r.type === "trip" ? "business trip" : "extra time"})`, by: f.by });
    c.final.minutes = minutes;
    c.final.expires = Number(c.rules.leave_valid_months) > 0 ? addMonths(today, Number(c.rules.leave_valid_months)) : null;
  }
  c.log.push({ action: "final", by: f.approved_by || f.by, at: c.final.at, kind: f.kind, qty: f.qty ?? null, amount: f.amount ?? null, reason: f.reason || null });
  return { d, next: "final" };
}

/** The compensation as a person may see it: Accounts and the employee only the final decision (never a proposal). */
export function compView(c, sess, { full }) {
  if (!c) return null;
  if (full) return c;
  return { needed: c.needed, pref: c.pref, stage: c.stage === "final" || c.stage === "none" || c.stage === "request" ? c.stage : "deciding", final: c.final, rules: { leave_unit: c.rules.leave_unit, options: c.rules.options } };
}
/** Hide the compensation's proposals and steps in a request's details for someone who may only see the final decision. */
export function sanitizeDetails(detailsText, full) {
  if (full || !detailsText || !detailsText.includes("\"comp\"")) return detailsText;
  const d = parse(detailsText);
  if (d.comp) d.comp = compView(d.comp, null, { full: false });
  return JSON.stringify(d);
}
/** Approvers, HR and top management see every step; Accounts and the employee only the final decision. */
export function seesCompFull(sess, r, mayDecideNow) {
  if (sess.employee && sess.employee.id === r.employee_id) return false;
  if (["hr", "admin", "ceo", "chairman"].includes(sess.user.role) || mayDecideNow) return true;
  const c = parse(r.details).comp;
  return [r.approver_user_id, r.decided_by, r.first_approved_by, c && c.manager_user].includes(sess.user.id);
}

/** Who may act on the compensation now. */
export function compActor(db, sess, r, d) {
  const c = d.comp;
  if (!c || !c.needed || r.status !== "approved") return null;
  if (sess.employee && sess.employee.id === r.employee_id) return null;
  const role = sess.user.role;
  if (c.stage === "decide") {
    if (role === "admin" || role === "hr" || TOP.includes(role)) return "decide";
    if (c.manager_user && c.manager_user === sess.user.id) return "decide";
    return null;
  }
  if (c.stage === "ceo" && (sess.user.id === ceoUserId(db) || role === "ceo")) return "ceo";
  if (c.stage === "chair") {
    const who = c.rules.pay_limit_approver === "ceo" ? (sess.user.id === ceoUserId(db) || role === "ceo") : (sess.user.id === chairUserId(db) || role === "chairman");
    return who ? "chair" : null;
  }
  return null;
}

// ---------------------------------------------------------------- check-ins during a trip
export function activeTrip(db, empId, date) {
  return db.prepare("SELECT * FROM leave_requests WHERE employee_id=? AND type='trip' AND status='approved' AND start_date<=? AND end_date>=? ORDER BY id DESC LIMIT 1").get(empId, date, date) || null;
}
/** The rules a trip was approved under (older requests: today's). */
export function tripRulesOf(db, trip) {
  const d = parse(trip.details), now = tripRules(db);
  return { checkin_required: d.rules ? !!d.rules.checkin_required : now.checkin_required, auto_accept: d.rules ? d.rules.auto_accept !== false : now.auto_accept };
}
/** A trip approved: the person's check-ins outside the work sites in its dates (waiting, or linked to it) are accepted. */
export function acceptTripCheckins(db, r, byUserId) {
  if (!tripRulesOf(db, r).auto_accept) { db.prepare("UPDATE att_checkins SET trip_request_id=NULL WHERE trip_request_id=?").run(r.id); return 0; }
  const rows = db.prepare(`SELECT * FROM att_checkins WHERE employee_id=? AND substr(at,1,10) BETWEEN ? AND ? AND (approval='pending' OR flag_status='open' OR trip_request_id=?)`).all(r.employee_id, r.start_date, r.end_date, r.id);
  let n = 0;
  for (const c of rows) {
    const flags = parse(c.flags || "[]");
    // only check-ins held for being outside the work sites (a failed photo or Face ID check still goes to the manager)
    if (Array.isArray(flags) && flags.some((f) => f.code !== "outside")) { db.prepare("UPDATE att_checkins SET trip_request_id=NULL WHERE id=?").run(c.id); continue; }
    db.prepare(`UPDATE att_checkins SET trip_request_id=?, approval=CASE WHEN approval='pending' THEN 'approved' ELSE approval END, decided_by=coalesce(decided_by,?), decided_at=coalesce(decided_at,?),
      decision_note=coalesce(decision_note,'Business trip'), flag_status=CASE WHEN flag_status='open' THEN 'accepted' ELSE flag_status END, flag_by=coalesce(flag_by,?), flag_at=coalesce(flag_at,?), flag_note=coalesce(flag_note,'Business trip') WHERE id=?`)
      .run(r.id, byUserId, nowIso(), byUserId, nowIso(), c.id);
    n++;
  }
  return n;
}
export const releaseTripCheckins = (db, r) => db.prepare("UPDATE att_checkins SET trip_request_id=NULL WHERE trip_request_id=? AND (approval='pending' OR flag_status='open')").run(r.id);

// ---------------------------------------------------------------- replacement leave that expires
/** Replacement leave not used by its expiry date is taken off the balance and **paid instead** (Labour Law Art. 71–72: the
 * time off is instead of the pay, so it is never simply lost): what was credited, less the leave the person took from the
 * balance between the credit and the expiry (counted against it first); the unused part goes to the overtime report for
 * Accounts (`comp.expired.to_pay`). The person and the manager are reminded 7 days before. Once a day. */
export function runCompExpiry(ctx, today) {
  const { db } = ctx;
  let n = 0;
  for (const r of db.prepare("SELECT * FROM leave_requests WHERE type IN ('trip','overtime') AND status='approved' AND details LIKE '%\"expires\"%'").all()) {
    const d = parse(r.details), f = d.comp && d.comp.final;
    if (!f || f.kind !== "leave" || !f.expires || d.comp.expired) continue;
    // a week before: remind the person and the manager to take it (or it will be paid)
    if (f.expires > today) {
      if (f.expires <= addDays(today, 7) && !d.comp.expiry_reminded) {
        d.comp.expiry_reminded = nowIso();
        db.prepare("UPDATE leave_requests SET details=? WHERE id=?").run(JSON.stringify(d), r.id);
        const to = [ownerUser(db, r.employee_id), d.comp.manager_user || r.approver_user_id].filter(Boolean);
        if (to.length) notify(ctx, [...new Set(to)], { title_ar: "إجازة بديلة تنتهي صلاحيتها خلال أسبوع", title_en: "Replacement leave expires within a week",
          body_ar: `${f.expires} — ما لم يُستخدم يُدفع أجراً بدلاً منه`, body_en: `${f.expires} — what isn't used is paid instead`, link: `#/leave/${r.id}`, inAppOnly: true });
      }
      continue;
    }
    const emp = getEmployee(db, r.employee_id);
    if (!emp) continue;
    const from = (f.date || f.at).slice(0, 10), deduct = Object.keys(TYPES).filter((k) => TYPES[k].effect === "deduct");
    const used = -db.prepare(`SELECT coalesce(sum(l.minutes),0) n FROM leave_ledger l JOIN leave_requests q ON q.id=l.request_id WHERE l.employee_id=? AND l.minutes<0
      AND q.type IN (${deduct.map(() => "?").join(",")}) AND l.effective_date>=? AND l.effective_date<=?`).get(r.employee_id, ...deduct, from, f.expires).n;
    const credited = db.prepare("SELECT coalesce(sum(minutes),0) n FROM leave_ledger WHERE request_id=? AND kind='comp_credit'").get(r.id).n;
    const left = Math.max(0, credited - Math.max(0, used));
    tx(db, () => {
      if (left > 0) postLedger(db, emp, { kind: "comp_expiry", minutes: -left, date: today, requestId: r.id, note: "Replacement leave expired" });
      d.comp.expired = { at: nowIso(), date: today, minutes: left, credited, to_pay: left > 0 };
      db.prepare("UPDATE leave_requests SET details=? WHERE id=?").run(JSON.stringify(d), r.id);
    });
    if (left > 0) { n++; const u = ownerUser(db, r.employee_id); if (u) notify(ctx, [u], { title_ar: "إجازة بديلة لم تُستخدم تُدفع أجراً", title_en: "Unused replacement leave is paid instead", body_ar: `${f.expires} — أُرسلت للحسابات`, body_en: `${f.expires} — sent to Accounts`, link: `#/leave/${r.id}`, inAppOnly: true }); }
  }
  return n;
}

// ---------------------------------------------------------------- routes
export function registerTrips(api, ctx, hooks) {
  const { db } = ctx;
  const { event, describe, getReq, fileTrip, mayDecide } = hooks;
  const isHr = (sess) => ["hr", "admin"].includes(sess.user.role);
  // switched off (the default): anything still waiting for a compensation decision is settled as before, once, at start-up
  try { const n = settleHeldComp(db); if (n) console.log(`Compensation on hold: ${n} request(s) settled as before`); } catch (e) { console.error("compensation settle failed", e.message); }

  // what the trip and overtime forms need to know (any login): the options offered and who approves
  api.get("/api/trip-rules", (req, res) => {
    const r = tripRules(db);
    send(req, res, 200, { options: r.options, chain: r.chain, rest_counts: r.rest_counts, leave_unit: r.leave_unit, default_option: r.default_option, comp_on: compOn(db) });
  });

  // Settings › Business trips & compensation: Admin edits, HR (and top management) view; each change logged old → new
  api.get("/api/settings/trips", (req, res) => {
    if (!["hr", "admin", "ceo", "chairman"].includes(req.sess.user.role)) throw forbidden();
    const history = db.prepare(`SELECT a.at, a.before, a.after, u.username, e.name_ar, e.name_en FROM audit_log a LEFT JOIN users u ON u.id=a.actor_user_id LEFT JOIN employees e ON e.id=u.employee_id
      WHERE a.action='settings.trips' ORDER BY a.id DESC LIMIT 30`).all().map((x) => ({ at: x.at, by: { username: x.username, name_ar: x.name_ar, name_en: x.name_en }, before: parse(x.before), after: parse(x.after) }));
    send(req, res, 200, { rules: tripRules(db), comp_enabled: compOn(db), defaults: TRIP_DEFAULTS, choices: DECIDER_CHOICES, history,
      rates: { day: Number(getSetting(db, "mission_day_allowance", 0)) || 0, night: Number(getSetting(db, "mission_night_allowance", 0)) || 0 }, editable: req.sess.user.role === "admin" });
  });
  api.put("/api/settings/trips", async (req, res) => {
    if (req.sess.user.role !== "admin") throw forbidden();
    const b = await readJson(req);
    // the compensation switch (logged on its own, old → new); turning it off settles what still waits for a decision
    let switched = null;
    if ("comp_enabled" in b) {
      if (typeof b.comp_enabled !== "boolean") throw err(400, "invalid", "Choose on or off", "comp_enabled");
      const was = compOn(db);
      if (was !== b.comp_enabled) {
        setSetting(db, "comp_enabled", b.comp_enabled);
        audit(db, req.sess.user.id, "settings.trips", "settings", null, { comp_enabled: was }, { comp_enabled: b.comp_enabled });
        switched = b.comp_enabled;
        if (!b.comp_enabled) settleHeldComp(db, req.sess.user.id);
      }
      delete b.comp_enabled;
    }
    const before = tripRules(db);
    const merged = validateRules({ ...structuredClone(before), ...b, chain: { ...before.chain, ...(b.chain || {}) }, options: { ...before.options, ...(b.options || {}) },
      deciders: Object.fromEntries(CASES.map((c) => [c, { ...before.deciders[c], ...((b.deciders || {})[c] || {}) }])) });
    const fb = flat(before), fa = flat(merged), was = {}, now = {};
    for (const k of Object.keys(fa)) if (fa[k] !== fb[k]) { was[k] = fb[k]; now[k] = fa[k]; }
    if (Object.keys(now).length) { setSetting(db, "trip_rules", merged); audit(db, req.sess.user.id, "settings.trips", "settings", null, was, now); }
    send(req, res, 200, { rules: merged, comp_enabled: compOn(db), changed: [...Object.keys(now), ...(switched === null ? [] : ["comp_enabled"])] });
  });

  // the employee's preferred compensation (a request, not a decision): set or changed while the request waits or is returned
  api.post("/api/requests/:id/preference", async (req, res) => {
    const sess = req.sess, r = getReq(db, req.params.id);
    if (!r) throw new HttpError(404, "not_found", "Request not found");
    if (!sess.employee || sess.employee.id !== r.employee_id) throw forbidden();
    if (!compOn(db)) throw onHold();
    if (!["pending", "returned"].includes(r.status)) throw err(409, "not_pending", "The preference can be changed while the request waits or is returned");
    const d = parse(r.details);
    if (!d.comp || !d.comp.needed) throw err(400, "invalid", "This request has no compensation");
    const b = await readJson(req);
    const pref = readPref({ preference: b }, { options: d.comp.rules.options });
    if (!pref) throw err(400, "invalid", "Choose your preference", "preference");
    const before = d.comp.pref;
    d.comp.pref = { ...pref, at: nowIso() };
    d.comp.log.push({ action: "preference", by: sess.user.id, at: nowIso(), choice: pref.choice, comment: pref.comment });
    db.prepare("UPDATE leave_requests SET details=? WHERE id=?").run(JSON.stringify(d), r.id);
    event(db, r.id, "preference", sess.user.id, pref.comment);
    audit(db, sess.user.id, "request.preference", "request", r.id, before, d.comp.pref);
    send(req, res, 200, { request: getReq(db, r.id) });
  });

  // the compensation decision after approval: decide (HR / the manager), the CEO approves the pay, the Chairman above the limit
  api.post("/api/requests/:id/comp", async (req, res) => {
    const sess = req.sess, b = await readJson(req);
    if (!compOn(db)) throw onHold();
    const out = tx(db, () => {
      const r = getReq(db, req.params.id);
      if (!r) throw new HttpError(404, "not_found", "Request not found");
      const d = parse(r.details), emp = getEmployee(db, r.employee_id), today = ctx.today();
      const actor = compActor(db, sess, r, d);
      if (!actor) throw forbidden();
      const c = d.comp, action = b.action || "decide", note = String(b.reason || b.note || "").trim().slice(0, 500) || null;
      let next;
      if (actor === "decide") {
        if (action !== "decide") throw err(400, "invalid", "Choose the compensation");
        const role = ["admin", ...TOP].includes(sess.user.role) ? (sess.user.role === "ceo" ? "ceo" : "top") : sess.user.role === "hr" ? "hr" : "manager";
        const ch = readChoice(c, b.comp || b, { needAmount: true });
        if (!roleOk(c.rules.deciders[ch.kind], role)) throw err(403, "not_decider", ch.kind === "pay" ? "HR proposes the pay amount" : ch.kind === "leave" ? "HR decides replacement leave" : "The direct manager or HR decides this", "comp");
        c.steps.push({ ...ch, role, by: sess.user.id, at: nowIso(), after_approval: true });
        if (ch.kind === "pay") {
          c.proposal = { amount: ch.amount, reason: ch.reason, by: sess.user.id, at: nowIso(), role };
          c.log.push({ action: "pay_proposed", by: sess.user.id, at: nowIso(), amount: ch.amount, reason: ch.reason });
          if (role === "ceo" && sess.user.id === ceoUserId(db)) next = payApproved(db, r, d, emp, sess.user.id, today).next;
          else { c.stage = "ceo"; next = "ceo"; }
        } else next = finalize(db, r, d, emp, { kind: ch.kind, qty: ch.kind === "leave" ? ch.qty : null, reason: ch.reason, by: sess.user.id, role }, today).next;
      } else {
        if (!["approve", "reject"].includes(action)) throw err(400, "invalid", "Approve or send back");
        if (action === "reject") {
          if (!note) throw err(400, "invalid", "Say why the amount is sent back", "reason");
          c.log.push({ action: actor === "ceo" ? "pay_ceo_returned" : "pay_chair_returned", by: sess.user.id, at: nowIso(), amount: c.proposal && c.proposal.amount, reason: note });
          c.stage = "decide"; c.proposed = { kind: "pay", amount: c.proposal && c.proposal.amount }; next = "decide";
        } else if (actor === "ceo") next = payApproved(db, r, d, emp, sess.user.id, today).next;
        else {
          c.log.push({ action: "pay_chair_approved", by: sess.user.id, at: nowIso(), amount: c.proposal.amount, reason: note });
          next = finalize(db, r, d, emp, { kind: "pay", amount: c.proposal.amount, reason: c.proposal.reason, by: c.proposal.by, role: c.proposal.role, approved_by: sess.user.id }, today).next;
        }
      }
      db.prepare("UPDATE leave_requests SET details=? WHERE id=?").run(JSON.stringify(d), r.id);
      event(db, r.id, `comp_${next === "final" ? "final" : next}`, sess.user.id, note);
      audit(db, sess.user.id, "request.comp", "request", r.id, null, { action, stage: c.stage, final: c.final, proposal: c.proposal || null });
      return { r: getReq(db, r.id), emp, next, d };
    });
    compNotify(ctx, out.r, out.emp, out.d, out.next, sess.user.id, describe);
    send(req, res, 200, { request: out.r, stage: out.d.comp.stage });
  });

  // compensation decisions waiting for me (Approvals)
  api.get("/api/comp/pending", (req, res) => {
    const sess = req.sess;
    if (!compOn(db)) return send(req, res, 200, { items: [], on_hold: true });
    const rows = db.prepare(`SELECT r.*, e.emp_no, e.name_ar, e.name_en FROM leave_requests r JOIN employees e ON e.id=r.employee_id
      WHERE r.type IN ('trip','overtime') AND r.status='approved' AND r.details LIKE '%"stage":"%' AND (r.details LIKE '%"stage":"decide"%' OR r.details LIKE '%"stage":"ceo"%' OR r.details LIKE '%"stage":"chair"%') ORDER BY r.decided_at`).all();
    const items = rows.map((r) => ({ r, d: parse(r.details) })).filter(({ r, d }) => compActor(db, sess, r, d))
      .map(({ r, d }) => ({ id: r.id, type: r.type, employee_id: r.employee_id, emp_no: r.emp_no, name_ar: r.name_ar, name_en: r.name_en, start_date: r.start_date, end_date: r.end_date, minutes: r.minutes,
        early_time: r.early_time, end_time: r.end_time, stage: d.comp.stage, pref: d.comp.pref, proposal: d.comp.proposal || null, proposed: d.comp.proposed || null, suggested: suggestedLeave(r, d), unit: d.comp.rules.leave_unit,
        rest_days: d.rest_days || null, place: r.type === "trip" ? `${d.city}, ${d.country}` : null }));
    send(req, res, 200, { items });
  });

  // approved compensation pay, for Accounts (only what the CEO — and the Chairman above the limit — approved)
  api.get("/api/reports/compensation", (req, res) => {
    if (!["hr", "admin", "accounts", "ceo", "chairman"].includes(req.sess.user.role)) throw forbidden();
    const month = /^\d{4}-\d{2}$/.test(req.query.get("month") || "") ? req.query.get("month") : ctx.today().slice(0, 7);
    const rows = db.prepare(`SELECT r.*, e.emp_no, e.name_ar, e.name_en, d.name_ar dept_ar, d.name_en dept_en FROM leave_requests r JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE r.type IN ('trip','overtime') AND r.status='approved' AND r.details LIKE '%"kind":"pay"%' ORDER BY e.name_ar, r.start_date`).all()
      .map((r) => ({ r, x: parse(r.details) })).filter(({ x }) => x.comp && x.comp.final && x.comp.final.kind === "pay" && (x.comp.final.date || x.comp.final.at).slice(0, 7) === month)
      .map(({ r, x }) => ({ id: r.id, type: r.type, employee: { id: r.employee_id, emp_no: r.emp_no, name_ar: r.name_ar, name_en: r.name_en, dept_ar: r.dept_ar, dept_en: r.dept_en },
        start_date: r.start_date, end_date: r.end_date, minutes: r.minutes, rest_days: r.type === "trip" ? (x.rest_days || []).length : null, amount: x.comp.final.amount, approved_at: x.comp.final.date || x.comp.final.at }));
    const total = round3(rows.reduce((a, x) => a + x.amount, 0));
    if (req.query.get("format") === "csv") {
      const lines = [["Employee ID", "Name (Arabic)", "Name (English)", "Department", "Request", "From", "To", "Extra time (hours)", "Rest days / holidays in the trip", "Approved pay (OMR)", "Approved on"].join(",")];
      for (const x of rows) lines.push([x.employee.emp_no, x.employee.name_ar, x.employee.name_en, x.employee.dept_en || x.employee.dept_ar || "", x.type === "trip" ? "Business trip" : "Extra time after hours", x.start_date, x.end_date,
        x.type === "overtime" ? (x.minutes / 60).toFixed(2) : "", x.rest_days ?? "", x.amount.toFixed(3), x.approved_at.slice(0, 10)].map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","));
      lines.push("", `"Total","","","","","","","","","${total.toFixed(3)}",""`);
      return sendRaw(req, res, 200, Buffer.from("﻿" + lines.join("\r\n"), "utf8"), "text/csv; charset=utf-8", { "Content-Disposition": `attachment; filename="compensation-pay-${month}.csv"`, "Cache-Control": "no-store" });
    }
    send(req, res, 200, { month, rows, total });
  });

  // shorten or extend an approved trip (an extension is a new request through the same approvals); cancel before it starts
  api.post("/api/requests/:id/trip-change", async (req, res) => {
    const sess = req.sess, b = await readJson(req);
    const r = getReq(db, req.params.id);
    if (!r || r.type !== "trip") throw new HttpError(404, "not_found", "Trip not found");
    const own = sess.employee && sess.employee.id === r.employee_id;
    if (!own && !isHr(sess)) throw forbidden();
    if (r.status !== "approved") throw err(409, "not_approved", "Only an approved trip can be changed — a waiting one can be cancelled and asked again");
    const newEnd = String(b.end || "");
    if (!isIsoDate(newEnd)) throw err(400, "invalid", "Choose the new last day", "end");
    const note = String(b.reason || "").trim().slice(0, 500);
    if (!note) throw err(400, "invalid", "Say why the trip changes", "reason");
    const emp = getEmployee(db, r.employee_id), today = ctx.today();
    if (newEnd === r.end_date) throw err(400, "invalid", "That is the trip's last day already", "end");
    if (newEnd > r.end_date) { // an extension: a new trip request from the day after, through the same approvals
      const d0 = parse(r.details);
      const child = fileTrip(emp, sess.user.id, { start: addDays(r.end_date, 1), end: newEnd, country: d0.country, city: d0.city, outside_oman: !!d0.outside_oman,
        depart_date: addDays(r.end_date, 1), return_date: newEnd, reason: `${note}`, extends: r.id, preference: d0.comp && d0.comp.pref ? d0.comp.pref : undefined }, { byHr: !own });
      event(db, r.id, "trip_extend_asked", sess.user.id, `→ ${newEnd} — ${note}`);
      audit(db, sess.user.id, "request.trip_extend", "request", r.id, { end: r.end_date }, { end: newEnd, extension_id: child.id });
      return send(req, res, 201, { extension: child });
    }
    if (newEnd < r.start_date) throw err(400, "invalid", "To drop the whole trip, cancel it", "end");
    const out = tx(db, () => {
      const d = parse(r.details), f = tripFigures(db, r.start_date, newEnd, d.depart_date, d.return_date > newEnd ? addDays(newEnd, 1) : d.return_date, !!d.extends);
      const restChanged = f.rest_days.length !== (d.rest_days || []).length;
      Object.assign(d, f, { return_date: d.return_date > newEnd ? addDays(newEnd, 1) : d.return_date });
      if (d.rates) Object.assign(d, tripAllowance(db, { ...d, days_outside: f.days, amount_set: false }));
      if (d.comp && restChanged) {
        d.comp.needed = d.comp.needed || (d.rules && d.rules.rest_counts !== false && f.rest_days.length > 0);
        if (d.comp.stage === "final" && d.comp.final.kind !== "none") {
          for (const l of db.prepare("SELECT leave_year_start, sum(minutes) n FROM leave_ledger WHERE request_id=? GROUP BY leave_year_start HAVING sum(minutes)<>0").all(r.id))
            postLedger(db, emp, { kind: "reversal", minutes: -l.n, date: today, yearStart: l.leave_year_start, requestId: r.id, note: "Trip dates changed", by: sess.user.id });
          d.comp.log.push({ action: "reopened", by: sess.user.id, at: nowIso(), reason: "Trip dates changed", was: d.comp.final });
          d.comp.final = null;
        }
        if (d.comp.stage !== "none") { d.comp.stage = f.rest_days.length ? "decide" : "none"; d.comp.proposed = { kind: d.comp.pref && d.comp.pref.choice !== "any" ? d.comp.pref.choice : d.comp.rules.default_option }; }
        if (!f.rest_days.length) d.comp.needed = false;
      }
      db.prepare("UPDATE leave_requests SET end_date=?, minutes=?, details=? WHERE id=?").run(newEnd, f.days * DAY, JSON.stringify(d), r.id);
      releaseTripCheckins(db, { id: r.id });
      event(db, r.id, "trip_shortened", sess.user.id, `${r.end_date} → ${newEnd} — ${note}`);
      audit(db, sess.user.id, "request.trip_shorten", "request", r.id, { end: r.end_date }, { end: newEnd, reason: note });
      return { r: getReq(db, r.id), d };
    });
    const dsc = describe(out.r, emp);
    const to = [ownerUser(db, r.employee_id), r.decided_by, ...hrTeam(db, { except: [sess.user.id] })].filter((id) => id && id !== sess.user.id);
    notify(ctx, [...new Set(to)], { title_ar: "تم تقصير رحلة عمل", title_en: "A business trip was shortened", body_ar: `${dsc.ar} — ${note}`, body_en: `${dsc.en} — ${note}`, link: `#/leave/${r.id}`, inAppOnly: true });
    if (out.d.comp && out.d.comp.stage === "decide") compNotify(ctx, out.r, emp, out.d, "decide", sess.user.id, describe);
    send(req, res, 200, { request: out.r });
  });

  // HR turns a person's waiting check-ins outside the work sites (a date range) into a business trip request
  api.post("/api/trips/from-checkins", async (req, res) => {
    const sess = req.sess;
    if (!isHr(sess)) throw forbidden();
    const b = await readJson(req);
    const emp = getEmployee(db, Number(b.employee_id));
    if (!emp) throw err(404, "not_found", "No such person", "employee_id");
    if (sess.employee && sess.employee.id === emp.id) throw forbidden();
    const r = fileTrip(emp, sess.user.id, { ...b, start: b.start, end: b.end }, { byHr: true });
    const linked = db.prepare(`UPDATE att_checkins SET trip_request_id=? WHERE employee_id=? AND substr(at,1,10) BETWEEN ? AND ? AND (approval='pending' OR flag_status='open') AND outside=1`).run(r.id, emp.id, r.start_date, r.end_date).changes;
    event(db, r.id, "from_checkins", sess.user.id, `${linked}`);
    audit(db, sess.user.id, "trip.from_checkins", "request", r.id, null, { employee_id: emp.id, start: r.start_date, end: r.end_date, checkins: linked });
    send(req, res, 201, { request: r, linked });
  });
}

/** Tell the right people where the compensation stands. */
export function compNotify(ctx, r, emp, d, next, actorId, describe) {
  const { db } = ctx, c = d.comp, dsc = describe(r, emp);
  const not = (ids) => [...new Set(ids.filter((id) => id && id !== actorId))];
  if (next === "decide") {
    const to = not([...hrTeam(db, { except: [ownerUser(db, r.employee_id)] }), c.manager_user && c.rules.deciders[(c.proposed || {}).kind || "leave"] !== "hr" ? c.manager_user : null]);
    notify(ctx, to, { action: true, title_ar: "تعويض بانتظار قرارك", title_en: "Compensation waiting for your decision", body_ar: dsc.ar, body_en: dsc.en, link: `#/leave/${r.id}` });
  } else if (next === "ceo") {
    notify(ctx, not([ceoUserId(db)]), { action: true, title_ar: "مبلغ عمل إضافي بانتظار اعتمادك", title_en: "Overtime pay waiting for your approval", body_ar: `${dsc.ar} — ${c.proposal.amount} ر.ع`, body_en: `${dsc.en} — OMR ${c.proposal.amount}`, link: `#/leave/${r.id}` });
  } else if (next === "chair") {
    notify(ctx, not([c.rules.pay_limit_approver === "ceo" ? ceoUserId(db) : chairUserId(db)]), { action: true, title_ar: "مبلغ فوق الحد بانتظار موافقتك", title_en: "Pay above the limit waiting for your approval", body_ar: `${dsc.ar} — ${c.proposal.amount} ر.ع`, body_en: `${dsc.en} — OMR ${c.proposal.amount}`, link: `#/leave/${r.id}` });
  } else if (next === "final") {
    const f = c.final, txt = f.kind === "leave" ? [`إجازة بديلة: ${f.qty} ${f.unit === "days" ? "يوم" : "ساعة"}`, `Replacement leave: ${f.qty} ${f.unit}`] : f.kind === "pay" ? [`أجر عمل إضافي معتمد: ${f.amount} ر.ع`, `Overtime pay approved: OMR ${f.amount}`] : ["بدون تعويض", "No compensation"];
    notify(ctx, not([ownerUser(db, r.employee_id)]), { title_ar: "تقرّر التعويض", title_en: "Your compensation was decided", body_ar: `${dsc.ar} — ${txt[0]}${f.reason ? ` — ${f.reason}` : ""}`, body_en: `${dsc.en} — ${txt[1]}${f.reason ? ` — ${f.reason}` : ""}`, link: `#/leave/${r.id}` });
  }
}
