// The monthly permission allowance: approved late arrival, early leave and personal break permissions count as working
// time; each person has a monthly allowance (4 h by default, all three types together, calendar month, no carry-over).
// Within it a permission is classified "Within monthly allowance" automatically (paid, no deduction). Above it the extra
// minutes are still approved (not a violation) but wait in HR's queue with the suggestion "From annual leave"; HR confirms
// or picks another class, and only "from annual leave" deducts (hours ÷ the shift's hours = days). Nothing is deducted
// before HR confirms. One permission can be split: part within, part over.
// The rule applies from the month HR applied it (Settings › Attendance › Permission allowance: preview, then apply);
// earlier months stay as they were unless HR applies the rule to them too.
import { getSetting, setSetting, tx } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { postLedger } from "./ledger.mjs";
import { DAY } from "./leave.mjs";
import { shiftFor } from "./shifts.mjs";
import { getEmployee } from "./employees.mjs";
import { backupBeforeChange } from "./hrbackup.mjs";
import { employeeDays, summarize, attendanceExempt } from "./attendance.mjs";

export const PA_DEFAULTS = Object.freeze({ monthly_min: 240, max_min: 120, months: [] });
export const paSettings = (db) => { const s = { ...PA_DEFAULTS, ...(getSetting(db, "perm_allowance", {}) || {}) }; s.months = [...(s.months || [])].sort(); s.from = s.months[0] || null; return s; };
/** Does the rule apply on this date? Its month was applied, or it is after the latest applied month (a new month
 * follows the rule by itself; an earlier month only once HR applies it). */
export const ruleOn = (db, date, s = paSettings(db)) => { if (!date || !s.months.length) return false; const m = String(date).slice(0, 7); return s.months.includes(m) || m > s.months[s.months.length - 1]; };
export const PERM = ["late", "early", "break"];
const IN = `(${PERM.map((t) => `'${t}'`).join(",")})`;
const monthOf = (d) => String(d).slice(0, 7);
const lastOf = (m) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
const isMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ""));

/** The minutes a permission really used: an early leave and a break are rewritten with the time actually taken
 * ("Not used" → 0) once known; a late arrival counts what was approved. */
export const usedMinutes = (r) => Math.max(0, Number(r.minutes) || 0);
/** Minutes of a permission taken from annual leave, in ledger minutes: hours ÷ the shift's working hours = days. */
export function ledgerMinutes(db, emp, date, minutes) {
  const need = shiftFor(db, emp, date).expected || DAY;
  return Math.round((minutes * DAY) / need);
}

const approvedOf = (db, empId, month) => db.prepare(`SELECT * FROM leave_requests WHERE employee_id=? AND type IN ${IN} AND status='approved'
  AND substr(start_date,1,7)=? ORDER BY start_date, coalesce(decided_at, created_at), id`).all(empId, month);

/** Split a month's approved permissions into within / over the allowance, in order (date, then approval). */
export function split(rows, monthly) {
  let left = monthly;
  return rows.map((r) => { const used = usedMinutes(r), within = Math.min(used, Math.max(0, left)); left -= within; return { r, used, within, over: used - within }; });
}

/** This month's figures for a person: used (approved), within, over, remaining, pending (waiting for the manager). */
export function monthUsage(db, empId, month, s = paSettings(db)) {
  const rows = split(approvedOf(db, empId, month), s.monthly_min);
  const used = rows.reduce((a, x) => a + x.used, 0), within = rows.reduce((a, x) => a + x.within, 0);
  const pending = db.prepare(`SELECT coalesce(sum(minutes),0) n FROM leave_requests WHERE employee_id=? AND type IN ${IN} AND status='pending' AND substr(start_date,1,7)=?`).get(empId, month).n;
  return { month, used, within, over: used - within, remaining: Math.max(0, s.monthly_min - used), pending, monthly_min: s.monthly_min, max_min: s.max_min, active: ruleOn(db, `${month}-01`, s) };
}

/** Undo what a request took from the balance (the net per leave year). */
function reverse(db, emp, requestId, date, by, note) {
  for (const l of db.prepare("SELECT leave_year_start, sum(minutes) n FROM leave_ledger WHERE request_id=? GROUP BY leave_year_start HAVING sum(minutes)<>0").all(requestId))
    postLedger(db, emp, { kind: "reversal", minutes: -l.n, date, yearStart: l.leave_year_start, requestId, note, by });
}
const deductedOf = (db, id) => -db.prepare("SELECT coalesce(sum(minutes),0) n FROM leave_ledger WHERE request_id=?").get(id).n;

/** Work out (and store) within / over for every approved permission of a person's month. A fully-within permission is
 * classified "allowance"; one with minutes over waits for HR (hr_class empty) unless HR already decided — then a change
 * in the over minutes moves the "from annual leave" deduction with it. Returns the rows changed. */
export function allocateMonth(db, emp, month, { by = null, today = null } = {}) {
  const s = paSettings(db);
  if (!ruleOn(db, `${month}-01`, s)) return [];
  const changed = [];
  // a cancelled / rejected permission no longer uses the allowance
  db.prepare(`UPDATE leave_requests SET allow_min=NULL, over_min=NULL WHERE employee_id=? AND type IN ${IN} AND status<>'approved' AND substr(start_date,1,7)=? AND allow_min IS NOT NULL`).run(emp.id, month);
  for (const { r, within, over } of split(approvedOf(db, emp.id, month), s.monthly_min)) {
    let cls = r.hr_class;
    if (over === 0) cls = "allowance";
    else if (cls === "allowance" || !cls) cls = null; // over the allowance: waits for HR (suggestion: from annual leave)
    const want = cls === "leave" && over > 0 ? ledgerMinutes(db, emp, r.start_date, over) : 0;
    if (deductedOf(db, r.id) !== want) {
      reverse(db, emp, r.id, today || r.start_date, by, "Monthly permission allowance recalculated");
      if (want) postLedger(db, emp, { kind: "early_leave", minutes: -want, date: r.start_date, requestId: r.id, note: "Permission over the monthly allowance, from annual leave", by });
    }
    if (r.allow_min !== within || r.over_min !== over || r.hr_class !== cls) {
      const auto = cls === "allowance" || cls === null; // set by the rule, not by HR
      db.prepare(`UPDATE leave_requests SET allow_min=?, over_min=?, hr_class=?${auto ? ", hr_by=NULL, hr_at=NULL" : ""} WHERE id=?`).run(within, over, cls, r.id);
      changed.push({ id: r.id, within, over, hr_class: cls });
    }
  }
  return changed;
}
/** After any change to a permission (approved, cancelled, used, corrected): its month again. */
export function reallocate(db, empOrId, date, opts = {}) {
  const emp = typeof empOrId === "object" ? empOrId : getEmployee(db, empOrId);
  if (!emp || !date) return [];
  return allocateMonth(db, emp, monthOf(date), opts);
}

/** Preview of a month for everyone: approved permission hours, within / over, what goes to HR, worked hours before and
 * after (approved minutes added up to the shift's hours), compliance (unchanged: approved minutes were never late). */
export function previewMonth(db, month, today) {
  const s = paSettings(db), from = `${month}-01`, to = lastOf(month) < today ? lastOf(month) : today;
  const exempt = new Set(attendanceExempt(db, from));
  const people = db.prepare(`SELECT DISTINCT e.* FROM employees e JOIN leave_requests r ON r.employee_id=e.id WHERE r.type IN ${IN} AND r.status='approved' AND substr(r.start_date,1,7)=? ORDER BY e.name_ar`).all(month);
  const rows = people.filter((e) => !exempt.has(e.id)).map((emp) => {
    const parts = split(approvedOf(db, emp.id, month), s.monthly_min);
    let before = null, after = null;
    if (from <= to) {
      const b = summarize(employeeDays(db, emp, from, to, today, "all", null, { permRule: false }).days);
      const a = summarize(employeeDays(db, emp, from, to, today, "all", null, { permRule: true }).days);
      before = { worked: b.worked, compliance: b.compliance }; after = { worked: a.worked, compliance: a.compliance };
    }
    return { employee: { id: emp.id, emp_no: emp.emp_no, name_ar: emp.name_ar, name_en: emp.name_en }, used: parts.reduce((x, p) => x + p.used, 0),
      within: parts.reduce((x, p) => x + p.within, 0), over: parts.reduce((x, p) => x + p.over, 0), toHr: parts.filter((p) => p.over > 0).map((p) => ({ id: p.r.id, type: p.r.type, date: p.r.start_date, over: p.over })), before, after };
  });
  return { month, settings: s, applied: s.months.includes(month), rows };
}

const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
const invalid = (field, message) => Object.assign(new HttpError(400, "invalid", message), { field });
const hrOrAdmin = (sess) => ["hr", "admin"].includes(sess.user.role);

export function registerPermAllowance(api, ctx) {
  const { db } = ctx;
  // HR and Admin set the monthly allowance and the longest single permission
  api.put("/api/settings/permissions", async (req, res) => {
    if (!hrOrAdmin(req.sess)) throw forbidden();
    const b = await readJson(req), cur = paSettings(db), { from: _f, ...next } = cur;
    const q = (v) => Math.round(Number(v) * 60);
    if ("monthly_hours" in b) { const m = q(b.monthly_hours); if (!Number.isFinite(m) || m < 0 || m > 40 * 60 || m % 15) throw invalid("monthly_hours", "Enter 0 to 40 hours, in quarter hours"); next.monthly_min = m; }
    if ("max_hours" in b) { const m = q(b.max_hours); if (!Number.isFinite(m) || m < 15 || m > 8 * 60 || m % 15) throw invalid("max_hours", "Enter 0.25 to 8 hours, in quarter hours"); next.max_min = m; }
    setSetting(db, "perm_allowance", next);
    audit(db, req.sess.user.id, "settings.perm_allowance", "settings", null, cur, next);
    // the months the rule applies to follow the new allowance
    if (next.monthly_min !== cur.monthly_min && ruleOn(db, ctx.today(), cur)) {
      const m = monthOf(ctx.today());
      tx(db, () => { for (const e of db.prepare(`SELECT DISTINCT employee_id id FROM leave_requests WHERE type IN ${IN} AND status='approved' AND substr(start_date,1,7)=?`).all(m)) reallocate(db, e.id, `${m}-01`, { by: req.sess.user.id, today: ctx.today() }); });
    }
    send(req, res, 200, { perm_allowance: paSettings(db) });
  });
  // a person's month: the form, My attendance, My permissions (themselves); their manager and HR (anyone they may see)
  api.get("/api/perm-allowance/usage", (req, res) => {
    const sess = req.sess, month = req.query.get("month") || monthOf(ctx.today());
    if (!isMonth(month)) throw invalid("month", "Choose a month");
    const id = Number(req.query.get("employee_id")) || (sess.employee && sess.employee.id);
    if (!id) throw new HttpError(404, "not_found", "No staff profile");
    if (!(sess.employee && sess.employee.id === id) && !hrOrAdmin(sess) && !["ceo", "accounts"].includes(sess.user.role)) {
      const mine = db.prepare("SELECT 1 FROM employees WHERE id=? AND manager_employee_id=?").get(id, sess.employee ? sess.employee.id : -1);
      const dept = db.prepare("SELECT 1 FROM employees e JOIN departments d ON d.id=e.department_id WHERE e.id=? AND (d.approver_employee_id=? OR d.head_employee_id=?)").get(id, sess.employee ? sess.employee.id : -1, sess.employee ? sess.employee.id : -1);
      if (!mine && !dept) throw forbidden();
    }
    send(req, res, 200, { usage: monthUsage(db, id, month) });
  });
  api.get("/api/perm-allowance/preview", (req, res) => {
    if (!hrOrAdmin(req.sess)) throw forbidden();
    const month = req.query.get("month") || monthOf(ctx.today());
    if (!isMonth(month) || month > monthOf(ctx.today())) throw invalid("month", "Choose this month or an earlier one");
    send(req, res, 200, previewMonth(db, month, ctx.today()));
  });
  // apply the rule to a month (this month first; HR may apply an earlier one too): a backup first, then every person
  api.post("/api/perm-allowance/apply", async (req, res) => {
    if (!hrOrAdmin(req.sess)) throw forbidden();
    const b = await readJson(req), month = String(b.month || "");
    if (!isMonth(month) || month > monthOf(ctx.today())) throw invalid("month", "Choose this month or an earlier one");
    const s = paSettings(db);
    const backup = backupBeforeChange(ctx, req.sess.user.id, `perm-allowance ${month} (${req.sess.user.username})`);
    const changed = tx(db, () => {
      // only the chosen month is added: other earlier months stay as they were
      const { from: _f, ...keep } = s;
      setSetting(db, "perm_allowance", { ...keep, months: [...new Set([...s.months, month])].sort() });
      let n = 0;
      for (const e of db.prepare(`SELECT DISTINCT employee_id id FROM leave_requests WHERE type IN ${IN} AND status='approved' AND substr(start_date,1,7)=?`).all(month))
        n += allocateMonth(db, getEmployee(db, e.id), month, { by: req.sess.user.id, today: ctx.today() }).length;
      return n;
    });
    audit(db, req.sess.user.id, "perm_allowance.apply", "settings", null, { months: s.months }, { month, changed, backup });
    send(req, res, 200, { ok: true, month, changed, backup, perm_allowance: paSettings(db) });
  });
}
export { lastOf as monthEnd, monthOf };
