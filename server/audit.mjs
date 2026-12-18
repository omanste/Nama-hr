/* Append-only audit log: who did what, when, with before/after snapshots. */
import { nowIso } from "./db.mjs";
import { send, HttpError } from "./http.mjs";
import { can } from "./perm.mjs";

const strip = (o) => (o && typeof o === "object" ? JSON.stringify(o, (k, v) => (/^pw_/.test(k) ? undefined : v)) : o == null ? null : JSON.stringify(o));

export function audit(db, actorUserId, action, entity = null, entityId = null, before = null, after = null) {
  db.prepare("INSERT INTO audit_log(at,actor_user_id,action,entity,entity_id,before,after) VALUES(?,?,?,?,?,?,?)")
    .run(nowIso(), actorUserId ?? null, action, entity, entityId == null ? null : String(entityId), strip(before), strip(after));
}

// fields that are not worth showing to a person reading the log
const SKIP = new Set(["id", "updated_at", "created_at", "hash", "photo_file_id", "pw_hash", "pw_salt", "salt", "token", "device", "checks", "flags", "secret", "key", "api_key", "request_id"]);

/** The log as people read it: who, what (an action code the page words), which section, the record it is about (a name,
 * never an id), and each changed field old → new (ids turned into names), plus the reason or comment if one was given. */
function readable(db) {
  const cache = new Map();
  const memo = (k, f) => { if (!cache.has(k)) cache.set(k, f()); return cache.get(k); };
  const emp = (id) => memo(`e${id}`, () => { const e = id && db.prepare("SELECT name_ar, name_en, emp_no FROM employees WHERE id=?").get(Number(id)); return e ? { ar: e.name_ar || e.name_en, en: e.name_en || e.name_ar, no: e.emp_no } : null; });
  const user = (id) => memo(`u${id}`, () => { const u = id && db.prepare("SELECT u.username, e.name_ar, e.name_en FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=?").get(Number(id)); return u ? { ar: u.name_ar || u.name_en || u.username, en: u.name_en || u.name_ar || u.username } : null; });
  const dept = (id) => memo(`d${id}`, () => { const d = id && db.prepare("SELECT name_ar, name_en FROM departments WHERE id=?").get(Number(id)); return d ? { ar: d.name_ar || d.name_en, en: d.name_en || d.name_ar } : null; });
  const reqRow = (id) => memo(`r${id}`, () => id && db.prepare("SELECT employee_id, type, start_date, end_date FROM leave_requests WHERE id=?").get(Number(id)));
  const parse = (v) => { if (v == null) return null; try { return JSON.parse(v); } catch { return v; } };
  /** a value as people read it: names for ids, {name} objects kept for the page to word */
  const value = (k, v) => {
    if (v === null || v === undefined || v === "") return null;
    if (/(^|_)employee_id$|^employee$/.test(k) && /^\d+$/.test(String(v))) return { name: emp(v) };
    if (/department_id$/.test(k) && /^\d+$/.test(String(v))) return { name: dept(v) };
    if (/^reports_to$|_employee_ids$/.test(k) && Array.isArray(v) && v.every((x) => /^\d+$/.test(String(x)))) return v.map((x) => ({ name: emp(x) }));
    if (/(_user_id|^decided_by|^created_by|^first_approved_by|^actor_user_id|^user_id)$/.test(k) && /^\d+$/.test(String(v))) return { name: user(v) };
    return v;
  };
  const record = (a, before, after) => {
    const x = after || before || {};
    if (a.entity === "employee" && Array.isArray(x)) { const ns = x.map((y) => emp(y && typeof y === "object" ? y.id : y)).filter(Boolean); return ns.length ? { ar: ns.map((n) => n.ar).join("، "), en: ns.map((n) => n.en).join(", ") } : null; }
    if (a.entity === "employee" || a.entity === "attendance_device") return emp(a.entity === "employee" ? a.entity_id : x.employee_id) || (x.name_ar || x.name_en ? { ar: x.name_ar, en: x.name_en, no: x.emp_no } : null);
    if (a.entity === "request") { const r = reqRow(a.entity_id) || x; const e = r && emp(r.employee_id); return e ? { ...e, type: r.type, from: r.start_date, to: r.end_date } : null; }
    if (a.entity === "user") { const u = user(a.entity_id); return u || (x.username ? { ar: x.username, en: x.username } : null); }
    if (a.entity === "department") return dept(a.entity_id) || (x.name_ar || x.name_en ? { ar: x.name_ar || x.name_en, en: x.name_en || x.name_ar } : null);
    if (x.name_ar || x.name_en || x.name || x.subject) return { ar: x.name_ar || x.name || x.subject, en: x.name_en || x.name || x.subject };
    return null;
  };
  // a new or deleted record lists only what was filled in, not the 0 / false / empty defaults
  const empty = (v) => v === null || v === undefined || v === "" || v === 0 || v === false || (Array.isArray(v) && !v.length);
  const changes = (before, after) => {
    const flat = (o) => (o && typeof o === "object" && !Array.isArray(o) ? o : null);
    const b = flat(before), f = flat(after), out = [];
    // a list of records (e.g. staff moved to Management): the record column names them; one line each for a move
    if (Array.isArray(after) && !before) return after.filter((y) => y && typeof y === "object" && "from" in y).slice(0, 30).map((y) => ({ field: "department_id", from: value("department_id", y.from), to: value("department_id", y.to) }));
    const plain = (v) => v && typeof v === "object" && !Array.isArray(v);
    // a setting made of parts (e.g. the reminders): one line per part that changed, "Reminders › Check-in › Every"
    const diff = (b, f, pre, depth) => { for (const k of new Set([...Object.keys(b), ...Object.keys(f)])) {
      if (SKIP.has(k) || /^pw_/.test(k) || JSON.stringify(b[k]) === JSON.stringify(f[k])) continue;
      if (depth < 2 && plain(b[k]) && plain(f[k])) diff(b[k], f[k], `${pre}${k}.`, depth + 1);
      else out.push({ field: pre + k, from: value(k, b[k]), to: value(k, f[k]) });
    } };
    if (b && f) diff(b, f, "", 0);
    else if (f) { for (const [k, v] of Object.entries(f)) if (!SKIP.has(k) && !/^pw_/.test(k) && !empty(v)) out.push({ field: k, from: null, to: value(k, v) }); }
    else if (b) { for (const [k, v] of Object.entries(b)) if (!SKIP.has(k) && !/^pw_/.test(k) && !empty(v)) out.push({ field: k, from: value(k, v), to: null }); }
    return out.slice(0, 30);
  };
  return (a) => {
    const before = parse(a.before), after = parse(a.after);
    const reason = (after && typeof after === "object" && (after.reason || after.comment || after.note || after.decision_comment || after.why)) || null;
    return { id: a.id, at: a.at, action: a.action, section: a.entity || a.action.split(".")[0], by: a.actor_user_id ? user(a.actor_user_id) : null,
      record: record(a, before, after), changes: changes(before, after).filter((c) => !["reason", "comment", "note", "decision_comment"].includes(c.field)), reason,
      tech: { entity: a.entity, entity_id: a.entity_id, before, after } };
  };
}

export function registerAudit(api, ctx) {
  const { db } = ctx;
  // the system audit log: Admin only (direct links and exports too); filters: period, done by, action, section, staff
  // member, search; 50 a page (?before=<id>), or up to 5,000 for an export (?all=1)
  api.get("/api/audit", (req, res) => {
    if (!can(req.sess, "audit.view")) throw new HttpError(403, "forbidden", "You do not have permission for this");
    const where = [], args = [];
    const q = req.query;
    if (q.get("entity")) { where.push("a.entity=?"); args.push(q.get("entity")); }
    if (q.get("entity_id")) { where.push("a.entity_id=?"); args.push(q.get("entity_id")); }
    if (q.get("action")) { where.push("a.action=?"); args.push(q.get("action")); }
    if (q.get("by")) { where.push("a.actor_user_id=?"); args.push(Number(q.get("by"))); }
    if (q.get("from")) { where.push("a.at>=?"); args.push(q.get("from")); }
    if (q.get("to")) { where.push("a.at<?"); args.push(`${q.get("to")}T99`); }
    if (q.get("employee")) {
      const id = Number(q.get("employee"));
      where.push("((a.entity='employee' AND a.entity_id=?) OR (a.entity='request' AND a.entity_id IN (SELECT CAST(id AS TEXT) FROM leave_requests WHERE employee_id=?)))"); args.push(String(id), id);
    }
    if (q.get("q")) { const s = `%${q.get("q").toLowerCase()}%`; where.push("(lower(a.action) LIKE ? OR lower(coalesce(a.before,'')) LIKE ? OR lower(coalesce(a.after,'')) LIKE ? OR lower(coalesce(e.name_en,'')) LIKE ? OR coalesce(e.name_ar,'') LIKE ?)"); args.push(s, s, s, s, s); }
    if (q.get("before")) { where.push("a.id<?"); args.push(Number(q.get("before"))); }
    const limit = q.get("all") ? 5000 : 50;
    const rows = db.prepare(`SELECT a.*, u.username actor_username, e.name_ar actor_name, e.name_en actor_name_en
      FROM audit_log a LEFT JOIN users u ON u.id=a.actor_user_id LEFT JOIN employees e ON e.id=u.employee_id
      ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY a.id DESC LIMIT ${limit + 1}`).all(...args);
    const read = readable(db);
    const out = { items: rows.slice(0, limit).map((a) => ({ ...a, ...read(a) })), more: rows.length > limit };
    if (!q.get("before")) {
      // for the filters: who has done something, which actions and sections exist
      out.actors = db.prepare(`SELECT u.id, u.username, e.name_ar, e.name_en FROM users u LEFT JOIN employees e ON e.id=u.employee_id
        WHERE EXISTS(SELECT 1 FROM audit_log a WHERE a.actor_user_id=u.id) ORDER BY e.name_en, u.username`).all()
        .map((x) => ({ id: x.id, ar: x.name_ar || x.name_en || x.username, en: x.name_en || x.name_ar || x.username }));
      out.actions = db.prepare("SELECT DISTINCT action FROM audit_log ORDER BY action").all().map((x) => x.action);
      out.sections = db.prepare("SELECT DISTINCT entity FROM audit_log WHERE entity IS NOT NULL ORDER BY entity").all().map((x) => x.entity);
    }
    send(req, res, 200, out);
  });
}
