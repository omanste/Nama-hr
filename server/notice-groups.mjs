/* Portal notifications in groups, so Admin chooses WhatsApp / E-mail / Both / Portal only for each group
 * (Settings › WhatsApp & E-mail) and each person can turn WhatsApp off for a group (server/whatsapp.mjs /api/me/whatsapp). */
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
