// Annual leave earned every day (replaces the yearly 30-day credit once Admin applies the switch):
// 30 / 365 days a day (366 in a leap year) from each person's start, about 2.5 days a month and exactly 30 a year.
// The daily job counts each missing day once (employee + date is the key), so a missed run is caught up and a second run
// adds nothing. The ledger gets ONE line per person per month ("Accrual — <month>"), updated until the month closes.
// The balance never goes above the cap (60 days): what would go over is kept and sent to HR's balance review.
import { getSetting, setSetting, nowIso, tx } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { notify, hrTeam } from "./notify.mjs";
import { postLedger, balanceOf, compMinutes, pendingMinutes, yearStartFor } from "./ledger.mjs";
import { DAY, TYPES, addDays, isIsoDate, anniversaryOn, leaveYearStart, fmtDays, fmtBal } from "./leave.mjs";
import { backupBeforeChange } from "./hrbackup.mjs";

export const ACCRUAL_DEFAULTS = Object.freeze({ mode: "yearly", switch_date: null, applied_at: null, applied_by: null,
  days_per_year: 30, cap_days: 60, warn_days: 55, skip_unpaid: true, request_step: "whole" });
export const accrualSettings = (db) => ({ ...ACCRUAL_DEFAULTS, ...(getSetting(db, "leave_accrual", {}) || {}) });
export const isDaily = (db) => accrualSettings(db).mode === "daily";

const r4 = (x) => Math.round(x * 1e4) / 1e4;
const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
/** Days earned on one calendar day. */
export const rateOn = (date, s) => s.days_per_year / (leap(+date.slice(0, 4)) ? 366 : 365);
const LEFT = ["resigned", "terminated", "disabled"];
const UNPAID = Object.keys(TYPES).filter((k) => TYPES[k].paid === false);

/** The last day a person earns: their last working day once they leave (no date: nothing more). Null = no end. */
function lastDay(emp) {
  if (!LEFT.includes(emp.status)) return null;
  return isIsoDate(emp.last_working_day) ? emp.last_working_day : "0000-00-00";
}
/** Dates (from..to) covered by approved unpaid leave (unpaid, child care). */
function unpaidDates(db, empId, from, to) {
  const out = new Set();
  if (!UNPAID.length || from > to) return out;
  for (const r of db.prepare(`SELECT start_date, end_date FROM leave_requests WHERE employee_id=? AND status='approved' AND type IN (${UNPAID.map(() => "?").join(",")})
      AND start_date<=? AND end_date>=?`).all(empId, ...UNPAID, to, from))
    for (let d = r.start_date < from ? from : r.start_date; d <= r.end_date && d <= to; d = addDays(d, 1)) out.add(d);
  return out;
}
const lastCounted = (db, empId) => db.prepare("SELECT max(date) d FROM leave_accrual WHERE employee_id=?").get(empId).d;

/** Walk the days from..to: what each day earns under the cap, starting from a balance (minutes, comp days left out). */
export function simulate(db, emp, s, startMin, from, to) {
  const end = lastDay(emp);
  if (end && end < to) to = end;
  const unpaid = s.skip_unpaid ? unpaidDates(db, emp.id, from, to) : new Set();
  const cap = s.cap_days * DAY;
  let base = startMin;
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (unpaid.has(d)) { days.push({ date: d, days: 0, over: 0, skip: "unpaid" }); continue; }
    const rate = rateOn(d, s), room = Math.max(0, cap - base) / DAY;
    const got = Math.min(rate, room);
    base += got * DAY;
    days.push({ date: d, days: got, over: rate - got, skip: null });
  }
  return { days, endMin: base };
}

/** The month's ledger line: the year's running total rounded to 4 decimals, minus the same up to the month before —
 * so the 12 lines of a full year add up to exactly the yearly days. */
function upsertMonth(db, emp, ym) {
  const y = ym.slice(0, 4), monthStart = `${ym}-01`;
  const sumTo = (to) => db.prepare("SELECT coalesce(sum(days),0) n FROM leave_accrual WHERE employee_id=? AND date>=? AND date<=?").get(emp.id, `${y}-01-01`, to).n;
  const monthEnd = addDays(addDays(monthStart, 32).slice(0, 8) + "01", -1);
  const days = r4(r4(sumTo(monthEnd)) - r4(ym.endsWith("-01") ? 0 : sumTo(addDays(monthStart, -1))));
  const last = db.prepare("SELECT max(date) d FROM leave_accrual WHERE employee_id=? AND date>=? AND date<=?").get(emp.id, monthStart, monthEnd).d;
  const row = db.prepare("SELECT id FROM leave_ledger WHERE employee_id=? AND kind='accrual' AND note=?").get(emp.id, ym);
  if (row) db.prepare("UPDATE leave_ledger SET minutes=?, effective_date=?, leave_year_start=? WHERE id=?").run(days * DAY, last, yearStartFor(emp, last), row.id);
  else postLedger(db, emp, { kind: "accrual", minutes: days * DAY, date: last, note: ym });
}

/** Count every missing day up to yesterday for everyone who earns daily. Idempotent; returns what it did. */
export function runLeaveAccrual(ctx, today) {
  const { db } = ctx;
  const s = accrualSettings(db);
  if (s.mode !== "daily") return { people: 0, days: 0 };
  const upTo = addDays(today, -1);
  let people = 0, n = 0;
  for (const emp of db.prepare("SELECT * FROM employees WHERE accrual_from IS NOT NULL").all()) {
    const last = lastCounted(db, emp.id);
    const from = last && addDays(last, 1) > emp.accrual_from ? addDays(last, 1) : emp.accrual_from;
    if (from > upTo) continue;
    const warn = s.warn_days * DAY;
    const out = tx(db, () => {
      const before = balanceOf(db, emp.id) - compMinutes(db, emp.id);
      const sim = simulate(db, emp, s, before, from, upTo);
      if (!sim.days.length) return null;
      const ins = db.prepare("INSERT OR IGNORE INTO leave_accrual(employee_id,date,days,over,skip) VALUES(?,?,?,?,?)");
      for (const d of sim.days) ins.run(emp.id, d.date, d.days, d.over, d.skip);
      for (const ym of new Set(sim.days.map((d) => d.date.slice(0, 7)))) upsertMonth(db, emp, ym);
      const over = sim.days.reduce((a, d) => a + d.over, 0);
      let newReview = false;
      if (over > 1e-9) {
        const open = db.prepare("SELECT id FROM cap_reviews WHERE employee_id=? AND status='pending' AND source='accrual'").get(emp.id);
        if (open) db.prepare("UPDATE cap_reviews SET excess=excess+? WHERE id=?").run(over * DAY, open.id);
        else {
          const first = sim.days.find((d) => d.over > 0).date;
          db.prepare("INSERT INTO cap_reviews(employee_id,year_start,excess,created_at,source) VALUES(?,?,?,?,'accrual')").run(emp.id, first, over * DAY, nowIso());
          newReview = true;
        }
      }
      const after = balanceOf(db, emp.id) - compMinutes(db, emp.id);
      return { count: sim.days.length, newReview, warned: before < warn && after >= warn };
    });
    if (!out) continue;
    people++; n += out.count;
    const own = (db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(emp.id) || {}).id;
    const name = [emp.name_ar || emp.name_en, emp.name_en || emp.name_ar];
    if (out.newReview) {
      notify(ctx, hrTeam(db, { except: [own] }), { title_ar: "رصيد إجازة بلغ الحد (٦٠ يوماً) بحاجة لمراجعة", title_en: `Leave balance reached the ${s.cap_days}-day cap — needs review`,
        body_ar: `${name[0]}: الأيام فوق الحد محفوظة لقرارك (إسقاط أو صرف أو استثناء)`, body_en: `${name[1]}: the days over the cap are kept for your decision (forfeit, pay or exception)`, link: "#/cap-reviews", inAppOnly: true });
      if (own) notify(ctx, [own], { title_ar: `بلغ رصيد إجازتك الحد الأعلى (${s.cap_days} يوماً)`, title_en: `Your leave balance reached the ${s.cap_days}-day limit`,
        body_ar: "لن يُضاف رصيد جديد حتى تأخذ إجازة؛ تراجع الموارد البشرية الأيام الزائدة.", body_en: "No more days are added until you take leave; HR reviews the extra days.", link: "#/me" });
    } else if (out.warned) {
      const bal = fmtBal(balanceOf(db, emp.id));
      if (own) notify(ctx, [own], { title_ar: `رصيد إجازتك ${bal} يوماً — يقترب من الحد (${s.cap_days})`, title_en: `Your leave balance is ${bal} days — close to the ${s.cap_days}-day limit`,
        body_ar: "خطّط لإجازتك: عند بلوغ الحد يتوقف إضافة الرصيد.", body_en: "Plan your leave: once the limit is reached no more days are added.", link: "#/me" });
      notify(ctx, hrTeam(db, { except: [own] }), { title_ar: `رصيد ${name[0]} بلغ ${bal} يوماً`, title_en: `${name[1]}'s leave balance is ${bal} days`,
        body_ar: `يقترب من الحد (${s.cap_days} يوماً)`, body_en: `Close to the ${s.cap_days}-day cap`, link: "#/leave-balances", inAppOnly: true });
    }
  }
  return { people, days: n };
}

/** A person's balance on a date (minutes): today's balance plus what they will earn on the days before it (under the
 * cap, without approved unpaid days). In the yearly mode, or not earning yet: today's balance. */
export function projectBalance(db, emp, date, today, { days = false } = {}) {
  const bal = balanceOf(db, emp.id);
  const s = accrualSettings(db);
  const none = days ? { balance: bal, days: [] } : bal;
  if (s.mode !== "daily" || !emp.accrual_from || !isIsoDate(date)) return none;
  const last = lastCounted(db, emp.id);
  let from = last ? addDays(last, 1) : emp.accrual_from;
  if (from < emp.accrual_from) from = emp.accrual_from;
  const to = addDays(date, -1);
  if (from > to) return none;
  const comp = compMinutes(db, emp.id);
  const sim = simulate(db, emp, s, bal - comp, from, to);
  return days ? { balance: sim.endMin + comp, days: sim.days } : sim.endMin + comp;
}

/** What can be used of a balance: rounded down to whole (or half) days in the daily mode. */
export function usable(db, minutes) {
  const s = accrualSettings(db);
  if (s.mode !== "daily") return minutes;
  const step = (s.request_step === "half" ? 0.5 : 1) * DAY;
  return Math.floor((minutes + 1e-6) / step) * step;
}
/** Available for a request starting on `start` (projected balance then, less pending requests), usable part. */
export function availableFor(db, emp, start, today, excludeRequestId = 0) {
  return usable(db, projectBalance(db, emp, start, today) - pendingMinutes(db, emp.id, excludeRequestId));
}

/** The figures the profile and My leave show about earning. */
export function accrualInfo(db, emp, today) {
  const s = accrualSettings(db);
  if (s.mode !== "daily") return { mode: "yearly" };
  const y = today.slice(0, 4);
  const year = db.prepare("SELECT coalesce(sum(days),0) n FROM leave_accrual WHERE employee_id=? AND substr(date,1,4)=?").get(emp.id, y).n;
  return { mode: "daily", from: emp.accrual_from || null, accruedThisYear: r4(year) * DAY, perMonth: (s.days_per_year / 12) * DAY,
    cap: s.cap_days * DAY, warn: s.warn_days * DAY, step: s.request_step, year: y };
}

/** When a person starts earning daily after the switch: new staff from their join date; staff given an opening balance
 * (or a join date entered later) from the next day. */
export function startEarning(db, emp, today, { opening = false } = {}) {
  if (!isDaily(db) || !isIsoDate(emp.join_date) || emp.accrual_from) return;
  const from = opening ? (emp.join_date > today ? emp.join_date : addDays(today, 1)) : emp.join_date;
  db.prepare("UPDATE employees SET accrual_from=? WHERE id=?").run(from, emp.id);
}

// ---- the switch from the yearly credit ----

/** One row of the switch preview. `date` = the switch date: the old rule's last day. */
export function switchRow(db, emp, date, s) {
  const cur = balanceOf(db, emp.id);
  const out = { employee: { id: emp.id, emp_no: emp.emp_no, name_ar: emp.name_ar, name_en: emp.name_en, join_date: emp.join_date || null, department_id: emp.department_id },
    current: cur, perMonth: (s.days_per_year / 12) * DAY };
  if (!isIsoDate(emp.join_date)) return { ...out, group: "no_join", newBalance: cur, diff: 0, from: null, in30: cur, reaches: false };
  let from, newBal = cur, reset = 0;
  if (emp.join_date.slice(0, 4) === date.slice(0, 4)) {
    // joined this year: the yearly credit given in advance is taken back; earned from the join date instead
    reset = db.prepare("SELECT coalesce(sum(minutes),0) n FROM leave_ledger WHERE employee_id=? AND kind='annual_credit'").get(emp.id).n;
    const earned = emp.join_date <= date ? simulate(db, emp, s, 0, emp.join_date, date).endMin : 0;
    newBal = cur - reset + earned;
    from = emp.join_date <= date ? addDays(date, 1) : emp.join_date;
    out.group = "this_year"; out.earned = earned; out.reset = reset;
  } else {
    // joined before: the balance stays; earning starts when the year already credited ends (the next anniversary)
    // (the year running on the switch date, or a later one already credited)
    const lastCredit = db.prepare("SELECT max(leave_year_start) d FROM leave_ledger WHERE employee_id=? AND kind='annual_credit'").get(emp.id).d;
    const ysNow = leaveYearStart(emp.join_date, date);
    const ys = lastCredit && lastCredit > ysNow ? lastCredit : ysNow;
    from = anniversaryOn(emp.join_date, +ys.slice(0, 4) + 1);
    out.group = "before";
  }
  const comp = compMinutes(db, emp.id);
  const proj = (to) => (from > to ? newBal : simulate(db, emp, s, newBal - comp, from, to).endMin + comp);
  const in30 = proj(addDays(date, 30));
  const in365 = simulate(db, emp, s, newBal - comp, from, addDays(date, 365));
  return { ...out, newBalance: newBal, diff: newBal - cur, from, in30, reaches: in365.days.some((d) => d.over > 0) || newBal - comp >= s.cap_days * DAY };
}

export function switchPreview(db, date) {
  const s = accrualSettings(db);
  const confirmed = new Map(db.prepare("SELECT * FROM accrual_switch").all().map((r) => [r.employee_id, r]));
  const rows = db.prepare(`SELECT e.*, d.name_ar dept_ar, d.name_en dept_en FROM employees e LEFT JOIN departments d ON d.id=e.department_id
    WHERE e.status IN ('active','on_leave') ORDER BY e.emp_no`).all().map((e) => {
    const r = switchRow(db, e, date, s);
    const c = confirmed.get(e.id);
    return { ...r, employee: { ...r.employee, dept_ar: e.dept_ar, dept_en: e.dept_en }, confirmed: c ? { at: c.confirmed_at, by: c.confirmed_by, note: c.note } : null };
  });
  const need = rows.filter((r) => r.group === "before");
  return { date, settings: s, rows, ready: need.every((r) => r.confirmed), toConfirm: need.filter((r) => !r.confirmed).length };
}

export function registerAccrual(api, ctx) {
  const { db } = ctx;
  const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
  const hrOrAdmin = (sess) => { if (!["hr", "admin"].includes(sess.user.role)) throw forbidden(); };
  const bad = (field, msg) => Object.assign(new HttpError(400, "invalid", msg), { field });
  const pickDate = (v) => (isIsoDate(v) ? v : addDays(ctx.today(), 1));

  api.get("/api/accrual/preview", (req, res) => {
    hrOrAdmin(req.sess);
    const date = pickDate(req.query.get("date"));
    if (date < ctx.today()) throw bad("date", "The switch date can't be in the past");
    send(req, res, 200, switchPreview(db, date));
  });
  // HR confirms each person's balance before the switch (or takes it back)
  api.post("/api/accrual/confirm", async (req, res) => {
    hrOrAdmin(req.sess);
    if (isDaily(db)) throw new HttpError(409, "already_daily", "The switch has already been applied");
    const { ids, confirmed = true, note } = await readJson(req);
    if (!Array.isArray(ids) || !ids.length || ids.some((x) => !Number.isInteger(x))) throw bad("ids", "Choose the people to confirm");
    tx(db, () => {
      for (const id of ids) {
        if (confirmed) db.prepare("INSERT INTO accrual_switch(employee_id,confirmed_by,confirmed_at,note) VALUES(?,?,?,?) ON CONFLICT(employee_id) DO UPDATE SET confirmed_by=excluded.confirmed_by, confirmed_at=excluded.confirmed_at, note=excluded.note")
          .run(id, req.sess.user.id, nowIso(), note ? String(note).slice(0, 500) : null);
        else db.prepare("DELETE FROM accrual_switch WHERE employee_id=?").run(id);
      }
      audit(db, req.sess.user.id, confirmed ? "accrual.confirm" : "accrual.unconfirm", "employee", ids.join(","), null, { ids, note: note || null });
    });
    send(req, res, 200, { ok: true });
  });
  // Admin applies the switch: a backup first, then every person's start, the take-back for this year's joiners, daily mode
  api.post("/api/accrual/apply", async (req, res) => {
    if (req.sess.user.role !== "admin") throw new HttpError(403, "forbidden", "Only Admin can apply the switch");
    const { date: d } = await readJson(req);
    const date = pickDate(d);
    if (date < ctx.today()) throw bad("date", "The switch date can't be in the past");
    if (isDaily(db)) throw new HttpError(409, "already_daily", "The switch has already been applied");
    const pv = switchPreview(db, date);
    if (!pv.ready) throw new HttpError(409, "not_confirmed", `HR has not confirmed ${pv.toConfirm} balance(s) yet`);
    const backup = backupBeforeChange(ctx, req.sess.user.id, `${req.sess.user.username} (before the switch to daily leave accrual)`);
    const summary = tx(db, () => {
      const out = { this_year: 0, before: 0, no_join: 0 };
      for (const r of pv.rows) {
        out[r.group]++;
        if (r.group === "no_join") continue;
        const emp = db.prepare("SELECT * FROM employees WHERE id=?").get(r.employee.id);
        if (r.group === "this_year") {
          if (r.reset) postLedger(db, emp, { kind: "accrual_reset", minutes: -r.reset, date, note: "Yearly credit given in advance — replaced by daily accrual", by: req.sess.user.id });
          db.prepare("UPDATE employees SET accrual_from=? WHERE id=?").run(emp.join_date, emp.id);
        } else db.prepare("UPDATE employees SET accrual_from=? WHERE id=?").run(r.from, emp.id);
      }
      setSetting(db, "leave_accrual", { ...accrualSettings(db), mode: "daily", switch_date: date, applied_at: nowIso(), applied_by: req.sess.user.id });
      audit(db, req.sess.user.id, "accrual.switch", "settings", "leave_accrual", { mode: "yearly" }, { mode: "daily", date, backup, ...out });
      return out;
    });
    const ran = runLeaveAccrual(ctx, ctx.today());
    console.log(`Switched to daily leave accrual on ${date}: ${JSON.stringify(summary)}, backup ${backup}`);
    send(req, res, 200, { ok: true, date, backup, summary, ran });
  });

  // a person's balance on a date (their own, or anyone the viewer may see — checked by the profile route's rule)
  api.get("/api/leave-balances", (req, res) => {
    if (!["hr", "admin", "accounts", "ceo", "chairman"].includes(req.sess.user.role)) throw forbidden();
    const today = ctx.today();
    const asOf = isIsoDate(req.query.get("as_of")) ? req.query.get("as_of") : today;
    const s = accrualSettings(db);
    const y = (asOf < today ? today : asOf).slice(0, 4);
    const items = db.prepare(`SELECT e.*, d.name_ar dept_ar, d.name_en dept_en FROM employees e LEFT JOIN departments d ON d.id=e.department_id
      WHERE e.status IN ('active','on_leave') ORDER BY e.emp_no`).all().map((e) => {
      const sumKinds = (kinds) => db.prepare(`SELECT coalesce(sum(minutes),0) n FROM leave_ledger WHERE employee_id=? AND kind IN (${kinds.map(() => "?").join(",")}) AND substr(effective_date,1,4)=?`).get(e.id, ...kinds, y).n;
      // a future date: the balance then, and the days still to be earned in that year count as accrued
      const proj = asOf > today ? projectBalance(db, e, asOf, today, { days: true }) : { balance: balanceOf(db, e.id), days: [] };
      const ahead = proj.days.filter((d) => d.date.startsWith(y)).reduce((a, d) => a + d.days, 0);
      const accrued = s.mode === "daily" ? (db.prepare("SELECT coalesce(sum(days),0) n FROM leave_accrual WHERE employee_id=? AND substr(date,1,4)=?").get(e.id, y).n + ahead) * DAY : sumKinds(["annual_credit"]);
      const taken = -sumKinds(["annual_leave", "emergency_leave", "early_leave"]);
      const balance = proj.balance;
      // over the cap (display only — nothing is deducted; HR decides): the days in the balance above the cap, and after the
      // switch to daily accrual also the days earned but held back by the cap (pending accrual cap reviews, not in the balance)
      const overBal = Math.max(0, balance - s.cap_days * DAY);
      const overHeld = s.mode === "daily" ? db.prepare("SELECT coalesce(sum(excess),0) n FROM cap_reviews WHERE employee_id=? AND status='pending' AND source='accrual'").get(e.id).n : 0;
      const over = overBal + overHeld;
      const pending = pendingMinutes(db, e.id);
      return { employee: { id: e.id, emp_no: e.emp_no, name_ar: e.name_ar, name_en: e.name_en, department_id: e.department_id, dept_ar: e.dept_ar, dept_en: e.dept_en, join_date: e.join_date },
        accrued, taken, pending, balance, available: balance - pending, over, over_balance: overBal, over_held: overHeld, from: e.accrual_from || null };
    });
    send(req, res, 200, { as_of: asOf, today, year: y, mode: s.mode, cap: s.cap_days * DAY, warn: s.warn_days * DAY, items });
  });
}

