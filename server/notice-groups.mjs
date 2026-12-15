/* Portal notifications in groups. Admin chooses WhatsApp / E-mail / Both / Portal only for each group (Settings › WhatsApp
 * & E-mail) — the company default — and each person can turn WhatsApp and e-mail on or off for each group for themselves
 * (My profile › My notifications; server/whatsapp.mjs /api/me/whatsapp). The portal always keeps every notification. */
import { getSetting } from "./db.mjs";
/** The groups of portal notifications (Settings › WhatsApp & E-mail › Portal notifications), in the order shown. */
export const NOTICE_GROUPS = ["checkin", "requests", "attendance", "profile", "recruitment", "other"];
export const NOTICE_MODES = ["whatsapp", "email", "both", "portal"];
const GROUP_LINKS = [
  ["requests", /^#\/(leave|approvals|cap-reviews|requests|trip)/], ["attendance", /^#\/(attendance|\?ci=)/],
  ["profile", /^#\/(me\b|staff|profile-changes|family|contract|doc-tracker|leave-balances)/], ["recruitment", /^#\/(candidate|assessment|onboarding|recruitment|settings\?tab=recruitment)/],
];
/** Which group a notification is in: its own `group`, else from its link. */
export function groupOf(msg) {
  if (msg && NOTICE_GROUPS.includes(msg.group)) return msg.group;
  const link = String((msg && msg.link) || "");
  for (const [g, re] of GROUP_LINKS) if (re.test(link)) return g;
  return "other";
}
export const offGroups = (v) => { try { const a = JSON.parse(v || "[]"); return Array.isArray(a) ? a.filter((g) => NOTICE_GROUPS.includes(g)) : []; } catch { return []; } };
/** WhatsApp, E-mail, Both or Portal only for a group (as the "general" messages when Admin hasn't chosen). */
export function noticeMode(db, group) {
  const m = (getSetting(db, "notice_channels", {}) || {})[group];
  if (NOTICE_MODES.includes(m)) return m;
  const g = (getSetting(db, "msg_channels", {}) || {}).general;
  return ["whatsapp", "email", "both"].includes(g) ? g : "both";
}

const hasCh = (mode, ch) => mode === "both" || mode === ch;
/** A person's own choices: {group: {wa?: bool, email?: bool}} — only what they changed from the company default. */
export function noticePrefs(v) {
  let o; try { o = typeof v === "string" ? JSON.parse(v || "{}") : v || {}; } catch { o = {}; }
  const out = {};
  if (!o || typeof o !== "object" || Array.isArray(o)) return out;
  for (const g of NOTICE_GROUPS) {
    const p = o[g]; if (!p || typeof p !== "object") continue;
    const c = {};
    if (typeof p.wa === "boolean") c.wa = p.wa;
    if (typeof p.email === "boolean") c.email = p.email;
    if (Object.keys(c).length) out[g] = c;
  }
  return out;
}
/** The company default for a group, as {wa, email}. */
export const defaultChannels = (db, group) => { const m = noticeMode(db, group); return { wa: hasCh(m, "whatsapp"), email: hasCh(m, "email") }; };
/** What a person wants for a group: their own choice, else the company default. (WhatsApp still needs WhatsApp to reach
 * them — set up, in the audience, a mobile, not all turned off — and e-mail an address and a connected mailbox.) */
export function channelsFor(db, prefsJson, group) {
  const d = defaultChannels(db, group), p = noticePrefs(prefsJson)[group] || {};
  return { wa: p.wa ?? d.wa, email: p.email ?? d.email };
}
/** The WhatsApp groups a person turned off (the older field, still returned for callers that use it). */
export const waOffFrom = (prefsJson) => Object.entries(noticePrefs(prefsJson)).filter(([, c]) => c.wa === false).map(([g]) => g);
