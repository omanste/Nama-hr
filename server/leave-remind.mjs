// The manager's reminder before an approved leave starts: the person's direct manager and their department head are told
// N days before (Settings › Attendance, default 2) — "<name> starts Annual leave on 10/12/2026 for 5 days (until
// 14/12/2026)". Approved later than that → told at once. Sent once per request and start date: a cancelled leave is no
// longer approved (nothing is sent), a postponed one is reminded again for its new dates.
import { getSetting, nowIso } from "./db.mjs";
import { TYPES, addDays, daysBetweenInclusive } from "./leave.mjs";
import { TYPE_NAMES } from "./requests.mjs";
import { notify } from "./notify.mjs";

/** Leave kinds that take whole days (not short permissions, attendance requests or worked holidays). */
export const LEAVE_KINDS = Object.keys(TYPES).filter((k) => TYPES[k].range && !TYPES[k].permission && !TYPES[k].attendance);
const KIND_SQL = `(${LEAVE_KINDS.map((k) => `'${k}'`).join(",")})`;
const dmy = (iso) => iso.split("-").reverse().join("/");

export const leaveRemindDays = (db) => { const n = Number(getSetting(db, "leave_remind_days", 2)); return Number.isInteger(n) && n >= 0 ? n : 2; };

/** Who is reminded about a person's leave: the users of their direct manager and their department head (not themselves). */
export function leaveWatchers(db, emp) {
  const ids = [emp.manager_employee_id];
  if (emp.department_id) { const d = db.prepare("SELECT head_employee_id h FROM departments WHERE id=? AND active=1").get(emp.department_id); if (d) ids.push(d.h); }
  const users = [];
  for (const e of new Set(ids.filter((x) => x && x !== emp.id))) {
    const u = db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(e);
    if (u) users.push(u.id);
  }
  return users;
}

/** Send the reminders due today (or only for one request, right after it is approved / postponed). Returns how many went. */
export function runLeaveReminders(ctx, today, onlyId = null) {
  const { db } = ctx;
  const n = leaveRemindDays(db);
  const rows = db.prepare(`SELECT r.id, r.type, r.start_date, r.end_date, e.id emp_id, e.name_ar, e.name_en, e.manager_employee_id, e.department_id
    FROM leave_requests r JOIN employees e ON e.id=r.employee_id
    WHERE r.status='approved' AND r.type IN ${KIND_SQL} AND r.start_date>=? AND r.start_date<=? ${onlyId ? "AND r.id=?" : ""}
      AND NOT EXISTS (SELECT 1 FROM leave_reminders m WHERE m.request_id=r.id AND m.start_date=r.start_date)`)
    .all(today, addDays(today, n), ...(onlyId ? [Number(onlyId)] : []));
  let sent = 0;
  for (const r of rows) {
    const to = leaveWatchers(db, { id: r.emp_id, manager_employee_id: r.manager_employee_id, department_id: r.department_id });
    db.prepare("INSERT OR IGNORE INTO leave_reminders(request_id,start_date,sent_at) VALUES(?,?,?)").run(r.id, r.start_date, nowIso());
    if (!to.length) continue;
    const days = daysBetweenInclusive(r.start_date, r.end_date);
    const [ar, en] = TYPE_NAMES[r.type];
    const nameAr = r.name_ar || r.name_en, nameEn = r.name_en || r.name_ar;
    notify(ctx, to, {
      title_ar: `تذكير: ${nameAr} سيبدأ ${ar} يوم ${dmy(r.start_date)}`, title_en: `Reminder: ${nameEn} starts ${en} on ${dmy(r.start_date)}`,
      body_ar: `${nameAr} سيبدأ ${ar} يوم ${dmy(r.start_date)} لمدة ${days} ${days === 1 ? "يوم" : days === 2 ? "يومين" : days <= 10 ? "أيام" : "يومًا"} (حتى ${dmy(r.end_date)})`,
      body_en: `${nameEn} starts ${en} on ${dmy(r.start_date)} for ${days} day${days === 1 ? "" : "s"} (until ${dmy(r.end_date)})`,
      link: `#/leave/${r.id}`,
    });
    sent++;
  }
  return sent;
}
