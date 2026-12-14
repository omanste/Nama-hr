// Oman Labour Law (Royal Decree 53/2023) checks shared across the portal — see docs/compliance/oman-labour-law-2023-check.md.

/** Full years of age on a date from an ISO date of birth (null when unknown). */
export function ageOn(dob, date) {
  if (!dob || !date || !/^\d{4}-\d{2}-\d{2}/.test(dob)) return null;
  const [y, m, d] = dob.slice(0, 10).split("-").map(Number), [Y, M, D] = date.slice(0, 10).split("-").map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
}
/** Art. 98–100: no work under 15; a juvenile (15–18) works at most 6 actual hours, not 18:00–06:00, no extra time, no rest
 * days or official holidays. */
export const JUVENILE = { min_age: 15, adult: 18, max_hours: 6 };
export const isJuvenile = (dob, date) => { const a = ageOn(dob, date); return a !== null && a < JUVENILE.adult; };

/** Art. 12: ending the contract for pregnancy, birth or nursing (or during sick leave) is to be checked: the reasons a
 * termination today needs a written reason. */
export function protectedNow(db, empId, today) {
  const out = [];
  const on = (types) => db.prepare(`SELECT type FROM leave_requests WHERE employee_id=? AND type IN (${types.map(() => "?").join(",")}) AND status='approved' AND start_date<=? AND end_date>=? LIMIT 1`).get(empId, ...types, today, today);
  if (on(["maternity"])) out.push("maternity");
  if (db.prepare("SELECT 1 FROM leave_requests WHERE employee_id=? AND type='maternity' AND status='pending'").get(empId)) out.push("maternity_pending");
  if (on(["sick"])) out.push("sick");
  return out;
}
