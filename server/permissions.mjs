/* Permissions report: how many times and how many hours each person used early leave, late arrival and personal breaks,
 * and how HR classified them (attendance policy §8: statutory paid, special paid, unpaid, or from annual leave). */
import { send, sendRaw, HttpError } from "./http.mjs";
import { can, approvedDepartments } from "./perm.mjs";
import { PERMISSION_TYPES, PERM_CLASSES, isIsoDate, permissionSpan } from "./leave.mjs";
import { teamOf } from "./attendance.mjs";
import { shiftFor } from "./shifts.mjs";
import { nowIso } from "./db.mjs";
import { paSettings, ruleOn, monthUsage } from "./perm-allowance.mjs";

const IN = `(${PERMISSION_TYPES.map((t) => `'${t}'`).join(",")})`;

/** {early:{count,minutes}, late:…, break:…, total:{count,minutes}, deducted} for one person between two dates (approved only). */
export function permissionStats(db, empId, from, to) {
  const out = Object.fromEntries([...PERMISSION_TYPES, "total"].map((k) => [k, { count: 0, minutes: 0 }]));
  out.classes = Object.fromEntries([...PERM_CLASSES, "allowance", "unclassified"].map((k) => [k, 0])); // minutes by HR classification
  out.classCounts = Object.fromEntries([...PERM_CLASSES, "allowance", "unclassified"].map((k) => [k, 0])); // how many, by HR classification
  out.within = 0; out.over = 0; // the monthly allowance: minutes within it and over it (months the rule applies to)
  for (const r of db.prepare(`SELECT type, count(*) n, sum(minutes) m FROM leave_requests WHERE employee_id=? AND status='approved' AND type IN ${IN}
      AND start_date>=? AND start_date<=? GROUP BY type`).all(empId, from, to)) {
    out[r.type] = { count: r.n, minutes: r.m };
    out.total.count += r.n; out.total.minutes += r.m;
  }
  // a permission split by the monthly allowance: the part within it is "allowance", the part over it HR's class
  for (const r of db.prepare(`SELECT hr_class, minutes, allow_min, over_min FROM leave_requests WHERE employee_id=? AND status='approved' AND type IN ${IN}
      AND start_date>=? AND start_date<=?`).all(empId, from, to)) {
    const ruled = r.allow_min !== null && r.allow_min !== undefined;
    const add = (c, m) => { if (!m && ruled) return; out.classes[c] = (out.classes[c] || 0) + (m || 0); out.classCounts[c] = (out.classCounts[c] || 0) + 1; };
    if (ruled) { out.within += r.allow_min; out.over += r.over_min || 0; if (r.allow_min) add("allowance", r.allow_min); if (r.over_min) add(r.hr_class && r.hr_class !== "allowance" ? r.hr_class : "unclassified", r.over_min); }
    else add(r.hr_class || "unclassified", r.minutes);
  }
  out.deducted = -db.prepare(`SELECT coalesce(sum(l.minutes),0) n FROM leave_ledger l JOIN leave_requests r ON r.id=l.request_id
      WHERE l.employee_id=? AND r.type IN ${IN} AND r.start_date>=? AND r.start_date<=?`).get(empId, from, to).n;
  return out;
}

/** This month and this year. */
export function permissionSummary(db, empId, today) {
  const month = today.slice(0, 7), year = today.slice(0, 4);
  return { month: permissionStats(db, empId, `${month}-01`, `${month}-31`), year: permissionStats(db, empId, `${year}-01-01`, `${year}-12-31`) };
}

export function registerPermissionReports(api, ctx) {
  const { db } = ctx;
  api.get("/api/reports/permissions", (req, res) => {
    const sess = req.sess;
    // HR and Admin: everyone; a direct manager or department approver: their own people (as the attendance report, §7)
    const all = ["hr", "admin"].includes(sess.user.role);
    const team = all ? null : new Set(teamOf(db, sess).map((e) => e.id));
    if (!all && !team.size) throw new HttpError(403, "forbidden", "You do not have permission for this");
    const today = ctx.today();
    const from = req.query.get("from") || `${today.slice(0, 7)}-01`, to = req.query.get("to") || today;
    if (!isIsoDate(from) || !isIsoDate(to) || to < from) throw new HttpError(400, "invalid", "Choose a valid period");
    const where = ["e.status IN ('active','on_leave')"], args = [];
    const dept = Number(req.query.get("department_id") || 0);
    if (dept) { where.push("e.department_id=?"); args.push(dept); }
    const emps = db.prepare(`SELECT e.*, d.name_ar dept_ar, d.name_en dept_en
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE ${where.join(" AND ")} ORDER BY e.name_ar`).all(...args)
      .filter((e) => all || team.has(e.id))
      .map((e) => ({ id: e.id, emp_no: e.emp_no, name_ar: e.name_ar, name_en: e.name_en, department_id: e.department_id, dept_ar: e.dept_ar, dept_en: e.dept_en, _row: e }));
    // "Remaining this month": the monthly allowance left for the current month (when the rule applies to it)
    const pa = paSettings(db), cur = today.slice(0, 7), on = ruleOn(db, today, pa);
    const rows = emps.map((e) => ({ employee: e, ...permissionStats(db, e.id, from, to), remaining: on ? monthUsage(db, e.id, cur, pa).remaining : null }));
    const onlyUsed = req.query.get("only_used") === "1";
    const items = onlyUsed ? rows.filter((r) => r.total.count > 0) : rows;
    if (req.query.get("format") === "csv") {
      const h = (m) => (m / 60).toFixed(1);
      const lines = [["Employee ID", "Name (Arabic)", "Name (English)", "Department", ...PERMISSION_TYPES.flatMap((t) => [`${t} count`, `${t} hours`]), "Total count", "Total hours", "Within allowance hours", "Over allowance hours", "Remaining this month hours", ...PERM_CLASSES.map((c) => `HR: ${c} hours`), "Not yet classified hours"].join(",")];
      for (const r of items) lines.push([r.employee.emp_no, r.employee.name_ar, r.employee.name_en, r.employee.dept_en || r.employee.dept_ar || "",
        ...PERMISSION_TYPES.flatMap((t) => [r[t].count, h(r[t].minutes)]), r.total.count, h(r.total.minutes), h(r.within), h(r.over), r.remaining === null ? "" : h(r.remaining), ...PERM_CLASSES.map((c) => h(r.classes[c])), h(r.classes.unclassified)]
        .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","));
      // BOM so Excel opens Arabic names correctly
      return sendRaw(req, res, 200, Buffer.from("﻿" + lines.join("\r\n"), "utf8"), "text/csv; charset=utf-8",
        { "Content-Disposition": `attachment; filename="permissions-${from}-to-${to}.csv"`, "Cache-Control": "no-store" });
    }
    // each permission in the period (for the PDF's second part and the Excel "Details" sheet)
    let details;
    if (req.query.get("details") === "1") {
      const ids = new Map(items.map((r) => [r.employee.id, r.employee]));
      const rowOf = new Map(emps.map((e) => [e.id, e._row]));
      const name = (uid) => { if (!uid) return null; const u = db.prepare("SELECT u.username, e.name_ar, e.name_en FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=?").get(uid); return u ? { name_ar: u.name_ar || u.username, name_en: u.name_en || u.username } : null; };
      const hhmm = (m) => (m === null || m === undefined ? null : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
      details = db.prepare(`SELECT * FROM leave_requests WHERE type IN ${IN} AND status IN ('pending','approved','rejected') AND start_date>=? AND start_date<=? ORDER BY start_date, early_time, id`).all(from, to)
        .filter((r) => ids.has(r.employee_id)).map((r) => {
          const sh = shiftFor(db, rowOf.get(r.employee_id), r.start_date, null, { latest: true });
          const [a, b] = permissionSpan(r.type, { time: r.early_time, endTime: r.end_time, dayStart: sh.start, dayEnd: sh.end });
          let d = {}; try { d = JSON.parse(r.details || "{}") || {}; } catch { d = {}; }
          return { id: r.id, employee: ids.get(r.employee_id), date: r.start_date, type: r.type, from: hhmm(a), to: hhmm(b), minutes: r.minutes, hr_class: r.hr_class || null, allow_min: r.allow_min ?? null, over_min: r.over_min ?? null,
            status: r.status, decided_by: name(r.decided_by), comment: r.decision_comment || null, reason: r.reason || null,
            taken: d.actual_start ? { from: d.actual_start, to: d.actual_end || null, minutes: d.actual_minutes ?? null } : null,
            // early leave: planned time, the actual check-out, minutes used (or "Not used"), minutes before the approved time
            early: r.type === "early" ? { planned: r.early_time, actual: d.actual_out || null, used: d.actual_out ? d.used_min : null, unapproved: d.unapproved_min || 0, notUsed: !!d.not_used } : null };
        });
    }
    for (const r of items) delete r.employee._row;
    const me = sess.employee || {};
    send(req, res, 200, { from, to, items, types: PERMISSION_TYPES, classes: PERM_CLASSES, allowance: on ? { monthly_min: pa.monthly_min, month: cur } : null, details, generated_at: nowIso(),
      by: { name_ar: me.name_ar || sess.user.username, name_en: me.name_en || sess.user.username } });
  });
}
