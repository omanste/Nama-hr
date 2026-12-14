/* User guides · دليل الاستخدام: one source per guide (server/guides/<id>.json, Arabic and English), shown in the portal
 * by role, read online with search and downloaded as PDF (phone or A4) by the page itself.
 *  - Who sees what: the staff guide — everyone; the pantry guide — the office boy; the manager guide — anyone who
 *    manages people (a "manager" account, a department approver or someone's direct manager); HR, the CEO, the
 *    Chairman and Admin see every guide. Someone who fits more than one rule gets each of those guides.
 *  - A part of a guide may name its readers ("roles"): the recruitment guide's HR part is for HR and Admin, its
 *    approving-and-signing part also for the CEO and the Chairman, who see only that part.
 *  - Each guide carries its version, the date it was last updated and a short "What's new". A change to its content
 *    must come with `npm run guide:bump <id> "English | عربي"` (tests/guides.test.mjs checks the content hash).
 *  - A new guide version sends no notification (the owner's choice: nothing in the bell or on the screen); the guide
 *    itself shows its version, date and "What's new". The versions seen are kept in the setting "guide_versions". */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { setSetting } from "./db.mjs";
import { send, HttpError } from "./http.mjs";
import { isApprover } from "./perm.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const GUIDE_IDS = ["staff", "manager", "hr", "pantry", "recruitment"];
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
/** The guide as this role sees it: only the parts that name no readers or name this role. */
export function guideForRole(g, role) {
  return { ...g, parts: g.parts.filter((p) => !p.roles || p.roles.includes(role)) };
}
const summary = (g) => ({ id: g.id, version: g.version, updated: g.updated, title: g.title, sub: g.sub, whatsNew: g.whatsNew || [],
  steps: g.parts.reduce((n, p) => n + p.steps.length, 0) });

/** Ring the bell for the people whose guide moved to a new version (the first time: once each, "your guides are here"). */
/** Records the guide versions now in the portal. Guide updates are not announced: no bell, no pop-up, no WhatsApp. */
export function announceGuides(ctx, guides = loadGuides()) {
  setSetting(ctx.db, "guide_versions", Object.fromEntries(guides.map((g) => [g.id, g.version])));
  return [];
}

export function registerGuides(api, ctx) {
  const { db } = ctx;
  const guides = loadGuides();
  const mine = (sess) => guideIdsFor(db, { role: sess.user.role, employeeId: sess.employee && sess.employee.id });
  api.get("/api/guides", (req, res) => {
    const ids = mine(req.sess);
    send(req, res, 200, { items: guides.filter((g) => ids.includes(g.id)).map((g) => summary(guideForRole(g, req.sess.user.role))) });
  });
  api.get("/api/guides/:id", (req, res) => {
    const g = guides.find((x) => x.id === req.params.id);
    if (!g) throw new HttpError(404, "not_found", "No such guide");
    if (!mine(req.sess).includes(g.id)) throw new HttpError(403, "forbidden", "This guide is for another role");
    send(req, res, 200, { guide: guideForRole(g, req.sess.user.role) });
  });
  try { announceGuides(ctx, guides); } catch (e) { console.error("guides: notifications failed", e.message); }
}
