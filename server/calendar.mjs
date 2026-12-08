/* Company calendar: everyone's leave (by what each person may see), official holidays, blocked days, company occasions and birthdays.
 * Blocked days stop annual leave, special unpaid leave and permissions; leave the Labour Law guarantees (sick, bereavement,
 * maternity, paternity, Hajj, exam, patient care, child care) and emergency leave can't be blocked. */
import { nowIso, tx, getSetting, setSetting } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { can } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { notify } from "./notify.mjs";
import { isIsoDate, addDays, addMonths, daysBetweenInclusive, PERMISSION_TYPES } from "./leave.mjs";
import { isRestDay } from "./shifts.mjs";
import { LEAVE_KINDS } from "./leave-remind.mjs";
import { omanOccasions, omanHolidays, NATIONAL } from "./oman-occasions.mjs";
import { employeeDays, attendanceExempt } from "./attendance.mjs";

export const BLOCKABLE = ["annual", "unpaid", ...PERMISSION_TYPES];
const editors = ["admin", "hr"];
/** The departments whose leave a person sees on the calendar: those they approve for, and those they head. */
export function teamDepartments(db, employeeId) {
  if (!employeeId || employeeId < 0) return [];
  return db.prepare("SELECT id FROM departments WHERE active=1 AND (approver_employee_id=? OR head_employee_id=?)").all(employeeId, employeeId).map((r) => r.id);
}

/** The first blocked period that overlaps start–end, or null. */
export function blockedOverlap(db, type, start, end) {
  if (!BLOCKABLE.includes(type)) return null;
  return db.prepare("SELECT * FROM calendar_events WHERE kind='blocked' AND start_date<=? AND end_date>=? ORDER BY start_date LIMIT 1").get(end, start) || null;
}

/** Birthdays (day and month only — never the year or age) of active staff falling between two dates of the same or next year. */
function birthdaysBetween(db, from, to) {
  const out = [];
  for (const e of db.prepare("SELECT id, name_ar, name_en, dob FROM employees WHERE dob IS NOT NULL AND status IN ('active','on_leave')").all()) {
    const md = e.dob.slice(5, 10);
    for (const y of new Set([from.slice(0, 4), to.slice(0, 4)])) {
      let d = `${y}-${md}`;
      if (md === "02-29" && !isIsoDate(d)) d = `${y}-02-28`; // born on 29 Feb → 28 Feb in other years
      if (d >= from && d <= to) out.push({ employee_id: e.id, name_ar: e.name_ar, name_en: e.name_en, date: d });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Daily: tell everyone (except the person) about a birthday 5 days ahead, so colleagues can prepare a surprise. In-app only. */
export function runBirthdayAlerts(ctx, today) {
  const { db } = ctx;
  const seen = getSetting(db, "birthday_notified", {});
  const day = addDays(today, 5);
  let sent = 0;
  for (const b of birthdaysBetween(db, day, day)) {
    const key = `${b.employee_id}:${b.date}`;
    if (seen[key]) continue;
    const users = db.prepare(`SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.active=1 AND e.status IN ('active','on_leave') AND u.employee_id<>?`).all(b.employee_id).map((r) => r.id);
    const [d, m] = [b.date.slice(8, 10), b.date.slice(5, 7)];
    notify(ctx, users, { title_ar: `🎂 عيد ميلاد ${b.name_ar || b.name_en} بعد 5 أيام`, title_en: `🎂 ${b.name_en || b.name_ar}'s birthday is in 5 days`,
      body_ar: `في ${d}/${m} — فرصة لمفاجأة زميلكم!`, body_en: `On ${d}/${m} — a chance to surprise your colleague!`, link: "#/calendar", inAppOnly: true });
    seen[key] = today; sent++;
  }
  // forget alerts older than a year
  for (const k of Object.keys(seen)) if (seen[k] < addDays(today, -400)) delete seen[k];
  setSetting(db, "birthday_notified", seen);
  return sent;
}

export function registerCalendar(api, ctx) {
  const { db } = ctx;
  const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
  const bad = (field, msg) => Object.assign(new HttpError(400, "invalid", msg), { field });
  const needEditor = (sess) => { if (!editors.includes(sess.user.role)) throw forbidden(); };

  api.get("/api/calendar", (req, res) => {
    const sess = req.sess;
    const month = req.query.get("month") || ctx.today().slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw bad("month", "month must be YYYY-MM");
    let first = `${month}-01`, last = addDays(addMonths(first, 1), -1);
    // a week (or any short span) instead of the month: ?from=…&to=… (at most 6 weeks)
    const qf = req.query.get("from"), qt = req.query.get("to");
    if (qf || qt) {
      if (!isIsoDate(qf) || !isIsoDate(qt) || qt < qf || qt > addDays(qf, 41)) throw bad("from", "from and to must be dates, at most 6 weeks apart");
      first = qf; last = qt;
    }
    // who's off: everyone for HR/Accounts/CEO/Admin; a manager or department head: their direct reports and the
    // departments they approve for or head (and themselves); otherwise only me
    const all = can(sess, "requests.viewAll");
    const where = [], args = [];
    const me = sess.employee ? sess.employee.id : -1;
    const depts = all ? [] : teamDepartments(db, me);
    const reports = all ? false : !!db.prepare("SELECT 1 FROM employees WHERE manager_employee_id=? AND status IN ('active','on_leave') LIMIT 1").get(me);
    const team = all || reports || depts.length > 0;
    if (!all) {
      if (team) { where.push(`(e.id=? OR e.manager_employee_id=? ${depts.length ? `OR e.department_id IN (${depts.map(() => "?").join(",")})` : ""})`); args.push(me, me, ...depts); }
      else { where.push("e.id=?"); args.push(me); }
    }
    const scope = where.length ? "AND " + where.join(" AND ") : "";
    // leave, remote work, late arrival / early leave / personal break, and external tasks (with who approved them)
    const items = db.prepare(`SELECT r.id, r.employee_id, r.type, r.status, r.start_date, r.end_date, r.early_time, r.end_time, r.minutes, r.details, e.name_ar, e.name_en, e.emp_no, e.department_id,
        d.name_ar dept_ar, d.name_en dept_en, ae.name_ar by_ar, ae.name_en by_en, au.username by_user
      FROM leave_requests r JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id
        LEFT JOIN users au ON au.id=r.decided_by LEFT JOIN employees ae ON ae.id=au.employee_id
      WHERE r.status IN ('pending','approved') AND r.type NOT IN ('comp_day','correction','overtime') AND r.start_date<=? AND r.end_date>=? ${scope}
      ORDER BY r.start_date, e.name_ar`).all(last, first, ...args).map(({ details, by_ar, by_en, by_user, ...r }) => {
        let place = null;
        if (r.type === "mission") { try { place = JSON.parse(details || "{}").place || null; } catch { /* none */ } }
        return { ...r, place, approved_by: r.status === "approved" && (by_ar || by_en || by_user) ? { name_ar: by_ar || by_user, name_en: by_en || by_user } : null, days: daysBetweenInclusive(r.start_date, r.end_date) };
      });
    // managers and HR: late check-ins without an approved late-arrival permission (days up to today)
    const lateNoPerm = [];
    const lateTo = last < ctx.today() ? last : ctx.today();
    if (team && first <= lateTo) {
      const exempt = new Set(attendanceExempt(db, lateTo));
      const people = db.prepare(`SELECT e.*, d.name_ar dept_ar, d.name_en dept_en FROM employees e LEFT JOIN departments d ON d.id=e.department_id
        WHERE e.status IN ('active','on_leave') ${scope}`).all(...args);
      for (const e of people) {
        if (exempt.has(e.id) || e.id === me) continue;
        let days;
        try { days = employeeDays(db, e, first, lateTo, ctx.today()).days; } catch { continue; }
        for (const d of days) {
          if (!d.late || !["present", "missing", "on_duty"].includes(d.status)) continue;
          if ((d.requests || []).some((q) => q.type === "late" && q.status === "approved")) continue;
          lateNoPerm.push({ employee_id: e.id, name_ar: e.name_ar, name_en: e.name_en, emp_no: e.emp_no, department_id: e.department_id, dept_ar: e.dept_ar, dept_en: e.dept_en,
            date: d.date, minutes: d.late, in: d.in });
        }
      }
    }
    // the team's "On leave now": approved whole-day leave covering today, with the day they are back at work
    let now = null;
    if (team) {
      const today = ctx.today(), hol = new Set(getSetting(db, "official_holidays", []).map((x) => x.date));
      const back = (end) => { let d = addDays(end, 1); for (let i = 0; i < 60 && (isRestDay(d) || hol.has(d)); i++) d = addDays(d, 1); return d; };
      now = db.prepare(`SELECT r.id, r.employee_id, r.type, r.start_date, r.end_date, e.name_ar, e.name_en, e.emp_no, e.department_id, d.name_ar dept_ar, d.name_en dept_en
        FROM leave_requests r JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id
        WHERE r.status='approved' AND r.type IN (${LEAVE_KINDS.map((k) => `'${k}'`).join(",")}) AND r.start_date<=? AND r.end_date>=? ${scope}
        ORDER BY r.end_date, e.name_ar`).all(today, today, ...args)
        .filter((r) => r.employee_id !== me || all)
        .map((r) => ({ ...r, days: daysBetweenInclusive(r.start_date, r.end_date), returns_on: back(r.end_date) }));
    }
    const holidays = getSetting(db, "official_holidays", []).filter((x) => x.date >= first && x.date <= last);
    // everything shared with the company, plus my own personal events
    const events = db.prepare(`SELECT c.*, c.created_by=? mine, e.name_ar by_ar, e.name_en by_en FROM calendar_events c LEFT JOIN users u ON u.id=c.created_by LEFT JOIN employees e ON e.id=u.employee_id
      WHERE c.start_date<=? AND c.end_date>=? AND (c.visibility='company' OR c.created_by=?) ORDER BY c.start_date`).all(sess.user.id, last, first, sess.user.id);
    // Oman's national days fall on the same date every year: always on everyone's calendar (unless one was also added by hand)
    // (HR/Admin may remove one for every year, or change one year's — stored as overrides)
    const hiddenMd = new Set(getSetting(db, "national_hidden", [])), hiddenDates = new Set(getSetting(db, "national_hidden_dates", []));
    for (const [md, name] of NATIONAL) {
      for (const yr of new Set([first.slice(0, 4), last.slice(0, 4)])) {
        const date = `${yr}-${md}`;
        if (hiddenMd.has(md) || hiddenDates.has(date)) continue;
        if (date >= first && date <= last && !events.some((e) => e.kind === "national" && e.start_date === date))
          events.push({ id: null, kind: "national", start_date: date, end_date: date, name, visibility: "company", fixed: true });
      }
    }
    events.sort((a, b) => (a.start_date < b.start_date ? -1 : a.start_date > b.start_date ? 1 : 0));
    send(req, res, 200, { month, from: first, to: last, team, now, items, lateNoPerm, holidays, events, birthdays: birthdaysBetween(db, first, last), canEdit: editors.includes(sess.user.role), blockable: BLOCKABLE });
  });

  // add to the calendar: an official holiday (counts in leave), a blocked period, or a company occasion
  api.post("/api/calendar/entries", async (req, res) => {
    const b = await readJson(req);
    const kind = b.kind, start = b.start, end = b.end || b.start, name = String(b.name || "").trim().slice(0, 100);
    if (!["holiday", "blocked", "event", "national", "religious"].includes(kind)) throw bad("kind", "Choose what to add");
    // everyone may add an event — personal, or shared with all staff; holidays, blocked days and occasions stay with HR/Admin
    const editor = editors.includes(req.sess.user.role);
    if (kind !== "event") needEditor(req.sess);
    const visibility = kind === "event" ? (b.visibility === "personal" ? "personal" : b.visibility === "company" || editor ? "company" : null) : "company";
    if (!visibility) throw bad("visibility", "Choose personal or shared with all staff");
    if (!isIsoDate(start)) throw bad("start", "A valid date is required");
    if (!isIsoDate(end) || end < start) throw bad("end", "The end date is before the start");
    if (addDays(start, 92) < end) throw bad("end", "At most 3 months at a time");
    if (!name) throw bad("name", "A name is required");
    let out;
    tx(db, () => {
      if (kind === "holiday") {
        const list = getSetting(db, "official_holidays", []);
        const have = new Set(list.map((x) => x.date));
        for (let d = start; d <= end; d = addDays(d, 1)) if (!have.has(d)) list.push({ date: d, name });
        list.sort((x, y) => (x.date < y.date ? -1 : 1));
        setSetting(db, "official_holidays", list);
        out = { kind, start, end, name };
      } else {
        const r = db.prepare("INSERT INTO calendar_events(kind,start_date,end_date,name,created_by,created_at,visibility) VALUES(?,?,?,?,?,?,?)").run(kind, start, end, name, req.sess.user.id, nowIso(), visibility);
        out = db.prepare("SELECT * FROM calendar_events WHERE id=?").get(r.lastInsertRowid);
      }
      audit(db, req.sess.user.id, `calendar.add_${kind}`, "calendar", out.id || start, null, out);
    });
    // a blocked period or company occasion is news for everyone
    // HR/Admin's blocked days and company events are news for everyone (staff's own shared events just appear on the calendar)
    if (editor && (kind === "blocked" || (kind === "event" && visibility === "company"))) {
      const users = db.prepare("SELECT id FROM users WHERE active=1").all().map((r) => r.id);
      const when = start === end ? start.split("-").reverse().join("/") : `${start.split("-").reverse().join("/")} – ${end.split("-").reverse().join("/")}`;
      notify(ctx, users, kind === "blocked"
        ? { title_ar: "أيام لا تُقبل فيها الإجازات", title_en: "Days when leave can't be booked", body_ar: `${name}: ${when}`, body_en: `${name}: ${when}`, link: "#/calendar", inAppOnly: true }
        : { title_ar: `مناسبة للشركة: ${name}`, title_en: `Company occasion: ${name}`, body_ar: when, body_en: when, link: "#/calendar", inAppOnly: true });
    }
    send(req, res, 201, { entry: out });
  });

  // add Oman's religious occasions for a year (skips ones already there); national days are built in
  api.post("/api/calendar/import-oman", async (req, res) => {
    needEditor(req.sess);
    const b = await readJson(req), year = Number(b.year);
    if (!Number.isInteger(year) || year < 2020 || year > 2100) throw bad("year", "Choose a year");
    const have = db.prepare("SELECT 1 FROM calendar_events WHERE kind=? AND start_date=? AND name=?");
    const ins = db.prepare("INSERT INTO calendar_events(kind,start_date,end_date,name,created_by,created_at) VALUES(?,?,?,?,?,?)");
    let added = 0, holidays = 0;
    const list = omanOccasions(year).filter((o) => o.kind === "religious");
    tx(db, () => {
      for (const o of list) if (!have.get(o.kind, o.date, o.name)) { ins.run(o.kind, o.date, o.date, o.name, req.sess.user.id, nowIso()); added++; }
      // the expected official holidays (days off) — only when asked; a date already set is kept as it is
      if (b.holidays) {
        const cur = getSetting(db, "official_holidays", []), have = new Set(cur.map((x) => x.date));
        for (const x of omanHolidays(year)) if (!have.has(x.date)) { cur.push(x); holidays++; }
        cur.sort((x, y) => (x.date < y.date ? -1 : 1));
        setSetting(db, "official_holidays", cur);
      }
      audit(db, req.sess.user.id, "calendar.import_oman", "calendar", year, null, { year, added, holidays });
    });
    send(req, res, 200, { year, added, holidays, total: list.length });
  });

  api.delete("/api/calendar/entries/:id", (req, res) => {
    const e = db.prepare("SELECT * FROM calendar_events WHERE id=?").get(Number(req.params.id));
    if (!e || (e.visibility === "personal" && e.created_by !== req.sess.user.id)) throw new HttpError(404, "not_found", "Not found");
    if (e.created_by !== req.sess.user.id) needEditor(req.sess); // my own events; HR/Admin any shared one
    tx(db, () => { db.prepare("DELETE FROM calendar_events WHERE id=?").run(e.id); audit(db, req.sess.user.id, "calendar.delete", "calendar", e.id, e, null); });
    send(req, res, 200, { ok: true });
  });
  // change an entry: its name, dates and (for an event) who sees it — HR/Admin any shared one, everyone their own events
  api.put("/api/calendar/entries/:id", async (req, res) => {
    const e = db.prepare("SELECT * FROM calendar_events WHERE id=?").get(Number(req.params.id));
    if (!e || (e.visibility === "personal" && e.created_by !== req.sess.user.id)) throw new HttpError(404, "not_found", "Not found");
    if (e.created_by !== req.sess.user.id) needEditor(req.sess);
    const b = await readJson(req), editor = editors.includes(req.sess.user.role);
    const start = b.start || e.start_date, end = b.end || (b.start ? b.start : e.end_date), name = b.name === undefined ? e.name : String(b.name || "").trim().slice(0, 100);
    if (!isIsoDate(start)) throw bad("start", "A valid date is required");
    if (!isIsoDate(end) || end < start) throw bad("end", "The end date is before the start");
    if (addDays(start, 92) < end) throw bad("end", "At most 3 months at a time");
    if (!name) throw bad("name", "A name is required");
    let visibility = e.visibility;
    if (e.kind === "event" && b.visibility) visibility = b.visibility === "personal" ? "personal" : b.visibility === "company" ? "company" : e.visibility;
    if (visibility === "personal" && e.created_by !== req.sess.user.id) visibility = e.visibility; // someone else's event can't become private to them
    if (!editor && visibility === "company" && e.visibility !== "company" && e.kind !== "event") throw new HttpError(403, "forbidden", "You do not have permission for this");
    const after = tx(db, () => {
      db.prepare("UPDATE calendar_events SET start_date=?, end_date=?, name=?, visibility=? WHERE id=?").run(start, end, name, visibility, e.id);
      const a = db.prepare("SELECT * FROM calendar_events WHERE id=?").get(e.id);
      audit(db, req.sess.user.id, "calendar.edit", "calendar", e.id, e, a);
      return a;
    });
    send(req, res, 200, { entry: after });
  });
  // the built-in national days (same date every year): HR/Admin change one year's (it becomes an entry of its own) or
  // remove it from the calendar for every year
  const nationalOf = (date) => { const n = NATIONAL.find(([md]) => md === String(date).slice(5)); if (!isIsoDate(date) || !n) throw new HttpError(404, "not_found", "Not found"); return n; };
  api.put("/api/calendar/national/:date", async (req, res) => {
    needEditor(req.sess);
    const date = req.params.date, [, builtIn] = nationalOf(date), b = await readJson(req);
    const start = b.start || date, end = b.end || start, name = String(b.name || "").trim().slice(0, 100);
    if (!isIsoDate(start)) throw bad("start", "A valid date is required");
    if (!isIsoDate(end) || end < start) throw bad("end", "The end date is before the start");
    if (!name) throw bad("name", "A name is required");
    const out = tx(db, () => {
      const list = getSetting(db, "national_hidden_dates", []);
      if (!list.includes(date)) setSetting(db, "national_hidden_dates", [...list, date].sort());
      const r = db.prepare("INSERT INTO calendar_events(kind,start_date,end_date,name,created_by,created_at,visibility) VALUES('national',?,?,?,?,?,'company')").run(start, end, name, req.sess.user.id, nowIso());
      const e = db.prepare("SELECT * FROM calendar_events WHERE id=?").get(r.lastInsertRowid);
      audit(db, req.sess.user.id, "calendar.edit_national", "calendar", e.id, { date, name: builtIn }, e);
      return e;
    });
    send(req, res, 200, { entry: out });
  });
  api.delete("/api/calendar/national/:date", (req, res) => {
    needEditor(req.sess);
    const date = req.params.date, [md, name] = nationalOf(date);
    const list = getSetting(db, "national_hidden", []);
    tx(db, () => { if (!list.includes(md)) setSetting(db, "national_hidden", [...list, md].sort()); audit(db, req.sess.user.id, "calendar.hide_national", "calendar", md, { md, name }, null); });
    send(req, res, 200, { ok: true });
  });

  // rename an official holiday (its date stays; to move it, delete it and add it again)
  api.put("/api/calendar/holidays/:date", async (req, res) => {
    needEditor(req.sess);
    const date = req.params.date, name = String((await readJson(req)).name || "").trim().slice(0, 80);
    if (!name) throw bad("name", "A name is required");
    const list = getSetting(db, "official_holidays", []);
    const h = list.find((x) => x.date === date);
    if (!h) throw new HttpError(404, "not_found", "Not found");
    tx(db, () => { const before = { ...h }; h.name = name; setSetting(db, "official_holidays", list); audit(db, req.sess.user.id, "calendar.edit_holiday", "calendar", date, before, h); });
    send(req, res, 200, { ok: true });
  });
  api.delete("/api/calendar/holidays/:date", (req, res) => {
    needEditor(req.sess);
    const date = req.params.date;
    const list = getSetting(db, "official_holidays", []);
    if (!list.some((x) => x.date === date)) throw new HttpError(404, "not_found", "Not found");
    tx(db, () => { setSetting(db, "official_holidays", list.filter((x) => x.date !== date)); audit(db, req.sess.user.id, "calendar.delete_holiday", "calendar", date, list.find((x) => x.date === date), null); });
    send(req, res, 200, { ok: true });
  });

  // the next 5 days of colleagues' birthdays (never my own) — for the home page
  api.get("/api/birthdays/upcoming", (req, res) => {
    const today = ctx.today(), own = req.sess.employee ? req.sess.employee.id : -1;
    send(req, res, 200, { items: birthdaysBetween(db, today, addDays(today, 5)).filter((b) => b.employee_id !== own) });
  });
}
