/* A person's own check-in locations (a project site, a client's office, home for agreed remote work): added by HR or Admin
 * in the person's profile, each a point and a radius, optionally until a date. They count for this person only, on top
 * of the company's work sites (Settings › Work sites). The person and their managers see them; every change is logged. */
import { getSetting, nowIso } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { canViewEmployee } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { isIsoDate } from "./leave.mjs";

export const MAX_PERSONAL_SITES = 10;
const parse = (s) => { try { const v = JSON.parse(s || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };

/** All the person's own locations as stored (expired ones too: older check-ins keep their site's name). */
export const personalSitesAll = (emp) => (emp ? parse(emp.checkin_sites) : []).map((s) => ({ ...s, personal: true }));
/** The ones in force on `day` (no end date, or not past it). */
export const personalSites = (emp, day) => personalSitesAll(emp).filter((s) => !s.until || !day || s.until >= day);
/** The sites a check-in of this person is compared with on `day`: the company's, then their own. */
export const sitesFor = (db, emp, day) => [...getSetting(db, "att_sites", []), ...personalSites(emp, day)];
/** Site id → site, for naming check-ins (the company's and, for these people, their own — expired ones included). */
export function siteNames(db, emps = []) {
  const m = new Map(getSetting(db, "att_sites", []).map((s) => [s.id, s]));
  for (const e of emps) for (const s of personalSitesAll(e)) m.set(s.id, s);
  return m;
}

/** Check and tidy a list sent by HR: name, a valid point, radius 30–2000 m, an optional end date. */
export function cleanPersonalSites(list, today) {
  const bad = (msg) => Object.assign(new HttpError(400, "invalid", msg), { field: "checkin_sites" });
  if (!Array.isArray(list)) throw bad("The locations must be a list");
  if (list.length > MAX_PERSONAL_SITES) throw bad(`At most ${MAX_PERSONAL_SITES} locations for one person`);
  return list.map((x, i) => {
    const lat = Number(x && x.lat), lng = Number(x && x.lng), r = Number(x && x.radius_m);
    const name_ar = String((x && x.name_ar) || "").trim().slice(0, 80), name_en = String((x && x.name_en) || "").trim().slice(0, 80);
    if (!name_ar && !name_en) throw bad(`Location ${i + 1}: a name is needed`);
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) throw bad(`Location ${i + 1}: a valid location is needed`);
    if (!(Number.isFinite(r) && r >= 30 && r <= 2000)) throw bad(`Location ${i + 1}: the radius must be 30–2000 m`);
    const until = x.until ? String(x.until) : null;
    if (until && !isIsoDate(until)) throw bad(`Location ${i + 1}: check the end date`);
    if (until && today && until < today && !x.id) throw bad(`Location ${i + 1}: the end date has passed`);
    const id = /^p-[a-z0-9-]{4,40}$/.test(String(x.id || "")) ? String(x.id) : `p-${Date.now().toString(36)}-${i}${Math.random().toString(36).slice(2, 6)}`;
    const note = String((x && x.note) || "").trim().slice(0, 200) || null;
    return { id, name_ar, name_en, lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, radius_m: Math.round(r), until, note };
  });
}

export function registerPersonalSites(api, ctx) {
  const { db } = ctx;
  const load = (sess, id) => {
    const emp = db.prepare("SELECT * FROM employees WHERE id=?").get(Number(id));
    if (!emp || !canViewEmployee(db, sess, emp)) throw new HttpError(404, "not_found", "Employee not found");
    return emp;
  };
  const view = (emp, sess) => ({ sites: personalSitesAll(emp).map(({ personal, ...s }) => ({ ...s, expired: !!(s.until && s.until < ctx.today()) })),
    can_edit: ["hr", "admin"].includes(sess.user.role), company_sites: getSetting(db, "att_sites", []).length });

  api.get("/api/employees/:id/checkin-sites", (req, res) => send(req, res, 200, view(load(req.sess, req.params.id), req.sess)));

  api.put("/api/employees/:id/checkin-sites", async (req, res) => {
    if (!["hr", "admin"].includes(req.sess.user.role)) throw new HttpError(403, "forbidden", "Only HR or Admin can change a person's check-in locations");
    const emp = load(req.sess, req.params.id);
    const sites = cleanPersonalSites((await readJson(req)).sites, ctx.today());
    const before = personalSitesAll(emp).map(({ personal, ...s }) => s);
    db.prepare("UPDATE employees SET checkin_sites=?, updated_at=? WHERE id=?").run(sites.length ? JSON.stringify(sites) : null, nowIso(), emp.id);
    audit(db, req.sess.user.id, "employee.checkin_sites", "employee", emp.id, { checkin_sites: before }, { checkin_sites: sites });
    send(req, res, 200, view({ ...emp, checkin_sites: JSON.stringify(sites) }, req.sess));
  });
}
