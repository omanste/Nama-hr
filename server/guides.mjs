/* User guides · دليل الاستخدام: one source per guide (server/guides/<id>.json, Arabic and English), shown in the portal
 * by role, read online with search and downloaded as PDF (phone or A4) by the page itself.
 *  - Who sees what: the staff guide — everyone; the pantry guide — the office boy; the manager guide — anyone who
 *    manages people (a "manager" account, a department approver or someone's direct manager); HR, the CEO, the
 *    Chairman and Admin see every guide. Someone who fits more than one rule gets each of those guides.
 *  - Each guide carries its version, the date it was last updated and a short "What's new". A change to its content
 *    must come with `npm run guide:bump <id> "English | عربي"` (tests/guides.test.mjs checks the content hash).
 *  - At start-up a guide whose version moved rings the bell for the people who see it (the very first time: one
 *    notification each that the guides are in the portal). The versions seen are kept in the setting "guide_versions". */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { getSetting, setSetting } from "./db.mjs";
import { send, HttpError } from "./http.mjs";
import { notify } from "./notify.mjs";
import { isApprover } from "./perm.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const GUIDE_IDS = ["staff", "manager", "hr", "pantry"];
export const ALL_GUIDES_ROLES = ["hr", "admin", "ceo", "chairman"];

/** The content that a version stands for (everything but the version, the date, the hash and What's new). */
export function contentHash(g) {
  const { id, title, sub, intro, parts, foot } = g;
  return crypto.createHash("sha256").update(JSON.stringify({ id, title, sub, intro, parts, foot })).digest("hex").slice(0, 16);
}
export function loadGuides(dir = process.env.GUIDES_DIR || path.join(HERE, "guides")) {
  return GUIDE_IDS.filter((id) => fs.existsSync(path.join(dir, `${id}.json`))).map((id) => JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), "utf8")));
}

/** The guides a person sees, from their role and whether they manage people. */
export function guideIdsFor(db, { role, employeeId }) {
  if (ALL_GUIDES_ROLES.includes(role)) return [...GUIDE_IDS];
  const ids = ["staff"];
  if (role === "manager" || (employeeId && isApprover(db, employeeId))) ids.push("manager");
  if (role === "pantry") ids.push("pantry");
  return ids;
}
const summary = (g) => ({ id: g.id, version: g.version, updated: g.updated, title: g.title, sub: g.sub, whatsNew: g.whatsNew || [],
  steps: g.parts.reduce((n, p) => n + p.steps.length, 0) });

/** Ring the bell for the people whose guide moved to a new version (the first time: once each, "your guides are here"). */
export function announceGuides(ctx, guides = loadGuides()) {
  const { db } = ctx;
  const seen = getSetting(db, "guide_versions", null);
  const now = Object.fromEntries(guides.map((g) => [g.id, g.version]));
  const users = db.prepare("SELECT id, role, employee_id FROM users WHERE active=1").all();
  const sent = [];
  if (!seen) {
    const ids = users.map((u) => u.id);
    notify(ctx, ids, { title_ar: "📘 دليل الاستخدام في البوابة", title_en: "📘 Your user guides are in the portal",
      body_ar: "اقرأ دليلك في «دليل الاستخدام»، وابحث فيه، ونزّله PDF للهاتف أو الكمبيوتر.", body_en: "Read your guide under “User guides”, search it, and download it as a PDF for phone or computer.",
      link: "#/hr-updates/guides", inAppOnly: true });
    sent.push(...ids.map((u) => ({ user: u, guide: "*" })));
  } else {
    for (const g of guides) {
      if (seen[g.id] === g.version) continue;
      const who = users.filter((u) => guideIdsFor(db, { role: u.role, employeeId: u.employee_id }).includes(g.id)).map((u) => u.id);
      const first = (g.whatsNew && g.whatsNew[0]) || { ar: "", en: "" };
      notify(ctx, who, { title_ar: `📘 تم تحديث دليلك: ${g.title.ar} (الإصدار ${g.version})`, title_en: `📘 Your guide was updated: ${g.title.en} (v${g.version})`,
        body_ar: first.ar, body_en: first.en, link: `#/hr-updates/guides/${g.id}`, inAppOnly: true });
      sent.push(...who.map((u) => ({ user: u, guide: g.id })));
    }
  }
  setSetting(db, "guide_versions", now);
  return sent;
}

export function registerGuides(api, ctx) {
  const { db } = ctx;
  const guides = loadGuides();
  const mine = (sess) => guideIdsFor(db, { role: sess.user.role, employeeId: sess.employee && sess.employee.id });
  api.get("/api/guides", (req, res) => {
    const ids = mine(req.sess);
    send(req, res, 200, { items: guides.filter((g) => ids.includes(g.id)).map(summary) });
  });
  api.get("/api/guides/:id", (req, res) => {
    const g = guides.find((x) => x.id === req.params.id);
    if (!g) throw new HttpError(404, "not_found", "No such guide");
    if (!mine(req.sess).includes(g.id)) throw new HttpError(403, "forbidden", "This guide is for another role");
    send(req, res, 200, { guide: g });
  });
  try { announceGuides(ctx, guides); } catch (e) { console.error("guides: notifications failed", e.message); }
}
