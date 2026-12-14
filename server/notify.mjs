/* Notifications: always in-app; WhatsApp and e-mail as Admin chose for each message type (Settings › WhatsApp & E-mail:
 * WhatsApp, E-mail or Both — server/messages.mjs). E-mail goes from the HR mailbox connected with Microsoft
 * (server/msmail.mjs); the server's SMTP (SMTP_HOST…) is only the last fallback. A failed message is logged and never
 * blocks the action that caused it. */
import { createRequire } from "node:module";
import { nowIso } from "./db.mjs";
import { send, readJson } from "./http.mjs";
import { msReady, msSend, fromName } from "./msmail.mjs";

let transport = null;      // async ({to, subject, text, html, attachments, fromName}) => void
let override = undefined;  // tests inject a transport with setTransport()

export function setTransport(fn) { override = fn; }

export function configureMail(env) {
  if (!env.SMTP_HOST) { transport = null; return; }
  const nodemailer = createRequire(import.meta.url)("nodemailer");
  const t = nodemailer.createTransport({
    host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), secure: env.SMTP_SECURE === "1",
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
  const addr = env.SMTP_FROM || env.SMTP_USER;
  transport = ({ fromName: n, ...m }) => t.sendMail({ from: n && addr && !/</.test(addr) ? `"${String(n).replace(/"/g, "")}" <${addr}>` : addr, ...m });
}

const smtp = () => (override !== undefined ? override : transport);
/** Can e-mail be sent: the Microsoft mailbox is connected, or SMTP (or a test transport) is set up? */
export const mailReady = (ctx) => !!((ctx && msReady(ctx)) || smtp());
/** Why e-mail can't go right now (null when it can). */
export const mailWhy = (ctx) => (mailReady(ctx) ? null : "The HR mailbox isn't connected (Settings › WhatsApp & E-mail)");
/** Send one e-mail now; throws when it can't go. The Microsoft mailbox first; SMTP only when it isn't connected or failed.
 * Returns {via: "microsoft" | "smtp"}. */
export async function sendMail(ctx, m) {
  const tag = ctx.appEnv === "production" ? "" : `[${ctx.appEnv}] `;
  const msg = { ...m, subject: tag + m.subject };
  let msErr = null;
  if (msReady(ctx)) { try { return await msSend(ctx, msg); } catch (e) { msErr = e; } }
  const fn = smtp();
  if (!fn) { if (msErr) throw msErr; throw Object.assign(new Error("E-mail is not set up (connect the HR mailbox in Settings › WhatsApp & E-mail)"), { code: "no_mail" }); }
  try { await fn({ ...msg, fromName: fromName(ctx.db) }); }
  catch (e) { if (msErr) throw Object.assign(new Error(`${msErr.message} — and the server's SMTP failed too: ${e.message}`), { code: "refused" }); throw e; }
  return { via: "smtp" };
}

/** Who gets HR's notifications: the HR accounts and the system Admin (active), minus the person the matter is about and the
 * one who acted — nobody is told "as HR" about their own case. */
export function hrTeam(db, { except = [] } = {}) {
  const skip = new Set(except.filter(Boolean));
  return db.prepare("SELECT id FROM users WHERE role IN ('hr','admin') AND active=1").all().map((u) => u.id).filter((id) => !skip.has(id));
}

/** msg: {title_ar, title_en, body_ar, body_en, link} — link is an app hash route like "#/leave/12". */
export function notify(ctx, userIds, msg) {
  const { db } = ctx;
  const ids = [...new Set(userIds.filter(Boolean))];
  // an action notice (decide a request, take an order) carries what it is about, so it closes by itself once handled
  const ref = msg.ref || (msg.action && /^#\/leave\/(\d+)/.test(msg.link || "") ? `req:${/^#\/leave\/(\d+)/.exec(msg.link)[1]}` : null);
  const ins = db.prepare("INSERT INTO notifications(user_id,title_ar,title_en,body_ar,body_en,link,created_at,action,ref) VALUES(?,?,?,?,?,?,?,?,?)");
  for (const id of ids) ins.run(id, msg.title_ar, msg.title_en, msg.body_ar || "", msg.body_en || "", msg.link || null, nowIso(), msg.action ? 1 : 0, ref);
  if (ctx.push && ids.length) ctx.push(ids, msg); // a pop-up on the devices they turned notifications on for
  if (msg.inAppOnly) return;
  // WhatsApp and e-mail as Admin chose for general notifications (Both by default); never blocks the action
  if (ctx.deliverNotice && ids.length) { try { ctx.deliverNotice(ids, msg); } catch (e) { console.error(`notification delivery failed: ${e.message}`); } }
}

// what a notification is about, from its link: the filter chips on the Notifications page
const CAT = `CASE WHEN link LIKE '#/leave%' OR link LIKE '#/approvals%' OR link LIKE '#/requests%' OR link LIKE '#/team%' OR link LIKE '#/cap-reviews%' OR link LIKE '#/reports%' THEN 'requests'
  WHEN link LIKE '#/attendance%' THEN 'attendance' WHEN link LIKE '#/me%' OR link LIKE '#/staff%' OR link LIKE '#/profile-changes%' THEN 'profile' ELSE 'other' END`;
const FILTERS = { all: "1", unread: "read_at IS NULL", action: "action=1 AND done_at IS NULL", requests: `${CAT}='requests'`, attendance: `${CAT}='attendance'`, profile: `${CAT}='profile'`, other: `${CAT}='other'` };

/** Close this person's action notices that are no longer theirs to act on: a request decided, cancelled or moved to
 * someone else; an order already taken (or cancelled). They are marked read and "Done". */
export function closeHandled(db, userId) {
  const open = db.prepare("SELECT id, ref FROM notifications WHERE user_id=? AND action=1 AND done_at IS NULL AND ref IS NOT NULL").all(userId);
  if (!open.length) return 0;
  const now = nowIso(), done = db.prepare("UPDATE notifications SET done_at=?, read_at=coalesce(read_at, ?) WHERE id=?");
  let n = 0;
  for (const x of open) {
    const [kind, id] = x.ref.split(":");
    let handled = false;
    if (kind === "req") {
      const r = db.prepare("SELECT status, approver_user_id a, alt_approver_user_id b FROM leave_requests WHERE id=?").get(Number(id));
      handled = !r || r.status !== "pending" || (r.a !== userId && r.b !== userId);
    } else if (kind === "pantry") {
      const o = db.prepare("SELECT status FROM pantry_orders WHERE id=?").get(Number(id));
      handled = !o || o.status !== "new";
    }
    if (handled) { done.run(now, now, x.id); n++; }
  }
  return n;
}

/** Daily: read (and done) notifications go after 30 days, unread ones after 90. */
export function cleanNotifications(db, now = new Date()) {
  const ago = (d) => new Date(now.getTime() - d * 864e5).toISOString();
  return db.prepare("DELETE FROM notifications WHERE (read_at IS NOT NULL AND read_at < ?) OR created_at < ?").run(ago(30), ago(90)).changes;
}

export function registerNotifications(api, ctx) {
  const { db } = ctx;
  configureMail(ctx.env);
  // only the signed-in person's own notifications; 20 at a time (?before=<id>), by filter, with a count per filter
  api.get("/api/notifications", (req, res) => {
    const uid = req.sess.user.id;
    closeHandled(db, uid);
    const filter = FILTERS[req.query.get("filter")] ? req.query.get("filter") : "all";
    const before = Number(req.query.get("before")) || null;
    const limit = Math.min(100, Math.max(1, Number(req.query.get("limit")) || 20));
    const rows = db.prepare(`SELECT *, ${CAT} category FROM notifications WHERE user_id=? AND ${FILTERS[filter]} ${before ? "AND id<?" : ""} ORDER BY id DESC LIMIT ?`)
      .all(...[uid, ...(before ? [before] : []), limit + 1]);
    const unread = db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND read_at IS NULL").get(uid).n;
    const c = db.prepare(`SELECT count(*) total, sum(read_at IS NULL) unread, sum(action=1 AND done_at IS NULL) action,
      sum(read_at IS NULL AND ${CAT}='requests') requests, sum(read_at IS NULL AND ${CAT}='attendance') attendance,
      sum(read_at IS NULL AND ${CAT}='profile') profile, sum(read_at IS NULL AND ${CAT}='other') other FROM notifications WHERE user_id=?`).get(uid);
    const counts = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v || 0]));
    send(req, res, 200, { items: rows.slice(0, limit), more: rows.length > limit, unread, counts, filter });
  });
  api.post("/api/notifications/read", async (req, res) => {
    const { ids, all } = await readJson(req);
    const uid = req.sess.user.id, now = nowIso();
    if (all) db.prepare("UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL").run(now, uid);
    else if (Array.isArray(ids)) { const u = db.prepare("UPDATE notifications SET read_at=? WHERE id=? AND user_id=?"); for (const id of ids) u.run(now, Number(id), uid); }
    const unread = db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND read_at IS NULL").get(uid).n;
    send(req, res, 200, { ok: true, unread });
  });
}
