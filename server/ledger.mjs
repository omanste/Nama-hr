/* Ledger access: post rows and compute an employee's balance summary. */
import { nowIso } from "./db.mjs";
import { summarize, leaveYearStart, eligibleFrom, probationEnd, isIsoDate, TYPES } from "./leave.mjs";
import { appliesTo } from "../public/js/leave-types.js";

/** Leave-year bucket for a date: the join anniversary, or the calendar year when no join date is known. */
export function yearStartFor(emp, date) {
  return isIsoDate(emp.join_date) ? leaveYearStart(emp.join_date, date) : `${date.slice(0, 4)}-01-01`;
}

export function postLedger(db, emp, { kind, minutes, date, requestId = null, note = null, by = null, yearStart }) {
  const r = db.prepare("INSERT INTO leave_ledger(employee_id,kind,minutes,leave_year_start,effective_date,request_id,note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(emp.id, kind, minutes, yearStart || yearStartFor(emp, date), date, requestId, note, by, nowIso());
  return Number(r.lastInsertRowid);
}

export const ledgerRows = (db, empId) => db.prepare("SELECT * FROM leave_ledger WHERE employee_id=? ORDER BY effective_date, id").all(empId);

/** Rows HR / Admin may correct in place: entered by hand, no request behind them. Not editable: rows of a request (change
 * the request), the monthly accrual (recomputed by the job), cash payment (tied to the signed consent, Art. 81) and the
 * automatic rules (above the 60-day cap, expired compensation days). */
export const EDITABLE_KINDS = ["opening", "adjustment", "annual_credit", "cap_exception"];
export const ledgerEditable = (l) => !l.request_id && EDITABLE_KINDS.includes(l.kind);
/** The balance history for the profile (HR / Admin): with who corrected a row and whether it can be corrected. */
export const ledgerView = (db, empId) => db.prepare(`SELECT l.*, coalesce(e.name_ar, u.username) edited_by_ar, coalesce(e.name_en, e.name_ar, u.username) edited_by_en
    FROM leave_ledger l LEFT JOIN users u ON u.id=l.edited_by LEFT JOIN employees e ON e.id=u.employee_id WHERE l.employee_id=? ORDER BY l.effective_date, l.id`)
  .all(empId).map((l) => ({ ...l, editable: ledgerEditable(l), deletable: ledgerEditable(l) && l.kind === "adjustment" }));
export const balanceOf = (db, empId) => db.prepare("SELECT coalesce(sum(minutes),0) n FROM leave_ledger WHERE employee_id=?").get(empId).n;

const DEDUCT = Object.keys(TYPES).filter((k) => TYPES[k].effect === "deduct");
export function pendingMinutes(db, empId, excludeRequestId = 0) {
  return db.prepare(`SELECT coalesce(sum(minutes),0) n FROM leave_requests WHERE employee_id=? AND status='pending' AND id<>? AND type IN (${DEDUCT.map(() => "?").join(",")})`)
    .get(empId, excludeRequestId, ...DEDUCT).n;
}

export function leaveSummary(db, emp, today) {
  const yearStart = yearStartFor(emp, today);
  const s = summarize(ledgerRows(db, emp.id), pendingMinutes(db, emp.id), yearStart);
  const byType = Object.fromEntries(Object.keys(TYPES).filter((k) => !TYPES[k].attendance).map((k) => [k, 0]));
  for (const r of db.prepare("SELECT type, sum(minutes) n FROM leave_requests WHERE employee_id=? AND status='approved' AND start_date>=? GROUP BY type").all(emp.id, yearStart)) if (r.type in byType) byType[r.type] = r.n;
  // only the types that apply to the person (maternity for women, paternity for men…); one already taken always shows
  for (const k of Object.keys(byType)) if (!byType[k] && !appliesTo(emp, k)) delete byType[k];
  return { ...s, yearStart, eligibleFrom: eligibleFrom(emp.join_date), probationEnd: probationEnd(emp.join_date), byType };
}

/** Days earned by working on a holiday (and their reversals): compensatory rest, kept outside the 60-day cap. */
export const compMinutes = (db, empId) => db.prepare(`SELECT coalesce(sum(minutes),0) n FROM leave_ledger WHERE employee_id=? AND (kind IN ('comp_credit','comp_expiry')
    OR (kind='reversal' AND request_id IN (SELECT id FROM leave_requests WHERE type='comp_day')))`).get(empId).n;
