/* Own passwords: set-password links (Admin sends them to staff by company e-mail), "Forgot password?" reset links, the
 * company e-mail check on the Users page.
 *
 * - A link is good once. A set-password link lasts 24 hours, a reset link 30 minutes. Only a hash of the link is kept;
 *   a new link for the same person cancels the earlier ones. Links go by e-mail only (WhatsApp reset links stay off).
 * - Admin-role accounts get no links and no reset: they keep signing in exactly as before.
 * - "Forgot password?" always gives the same answer, whether or not the account exists or has an e-mail.
 * - Setting a password signs the person out everywhere and e-mails them "your password was changed". It does not sign
 *   them in: they sign in with their new password.
 */
import crypto from "node:crypto";
import { nowIso, tx } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { can } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { deliver } from "./messages.mjs";
import { findLogin, usable, setPassword, checkNewPassword, whoOf, passwordChangedMail, ipOf } from "./auth.mjs";

export const SET_HOURS = 24, RESET_MINUTES = 30;
const LEFT = "('resigned','terminated','disabled')";
const hashOf = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");
const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || "").trim());

/** What the person types to sign in: their company e-mail, else their staff ID, else the username (Admin, no staff record). */
export function loginIdOf(u) {
  if (u.role !== "admin" && u.employee_id) return okEmail(u.email) ? String(u.email).trim().toLowerCase() : u.emp_no || u.username;
  return u.username;
}

/** A new link for this person (earlier unused links are cancelled). Returns the raw token, which is never stored. */
function newLink(db, userId, kind, byUserId, ip) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now(), ms = kind === "set" ? SET_HOURS * 3600e3 : RESET_MINUTES * 60e3;
  db.prepare("UPDATE pw_links SET revoked_at=? WHERE user_id=? AND used_at IS NULL AND revoked_at IS NULL").run(nowIso(), userId);
  const id = db.prepare("INSERT INTO pw_links(user_id,kind,token_hash,created_at,expires_at,by_user_id,ip) VALUES(?,?,?,?,?,?,?)")
    .run(userId, kind, hashOf(token), new Date(now).toISOString(), new Date(now + ms).toISOString(), byUserId || null, ip || null).lastInsertRowid;
  return { token, id: Number(id) };
}

/** The open link for a token, with its account — or null (unknown, used, cancelled, expired, account closed). */
function openLink(db, token) {
  if (!token || String(token).length > 200) return null;
  const l = db.prepare("SELECT * FROM pw_links WHERE token_hash=?").get(hashOf(token));
  if (!l || l.used_at || l.revoked_at || Date.parse(l.expires_at) < Date.now()) return null;
  const u = db.prepare("SELECT * FROM users WHERE id=?").get(l.user_id);
  if (!u || u.role === "admin" || u.auth_provider !== "local" || !usable(db, u)) return null;
  return { link: l, user: u };
}

const accountOf = (db, id) => db.prepare(`SELECT u.id, u.username, u.role, u.lang, u.active, u.employee_id, u.auth_provider,
  e.email, e.emp_no, e.name_ar, e.name_en, e.status FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=?`).get(id);

function linkMail(kind, L, url, name) {
  const en = L === "en";
  if (kind === "set") return en
    ? { title: "Set your Nama HR password", text: `Hello ${name || ""},\nThe HR portal now uses your own password. Open the link below to choose it (it works once, for ${SET_HOURS} hours).\nThen sign in with your company e-mail or staff ID and your new password.`, button: { url, label: "Set my password" } }
    : { title: "اختر كلمة مرور بوابة الموارد البشرية", text: `مرحباً ${name || ""}،\nأصبحت بوابة الموارد البشرية تعمل بكلمة مرورك الخاصة. افتح الرابط أدناه لاختيارها (يعمل مرة واحدة خلال ${SET_HOURS} ساعة).\nثم سجّل الدخول ببريدك في الشركة أو الرقم الوظيفي وكلمة المرور الجديدة.`, button: { url, label: "اختيار كلمة المرور" } };
  return en
    ? { title: "Reset your Nama HR password", text: `Someone asked to reset the password of your HR portal account. Open the link below to choose a new one (it works once, for ${RESET_MINUTES} minutes).\nIf this wasn't you, ignore this e-mail: your password stays the same.`, button: { url, label: "Choose a new password" } }
    : { title: "إعادة تعيين كلمة مرور بوابة الموارد البشرية", text: `طُلبت إعادة تعيين كلمة مرور حسابك في بوابة الموارد البشرية. افتح الرابط أدناه لاختيار كلمة جديدة (يعمل مرة واحدة خلال ${RESET_MINUTES} دقيقة).\nإن لم تطلب ذلك فتجاهل هذه الرسالة، وتبقى كلمة مرورك كما هي.`, button: { url, label: "اختيار كلمة مرور جديدة" } };
}

/** Send one link by e-mail; records whether it went. {ok, error} */
async function sendLink(ctx, req, acc, kind, byUserId) {
  const { db } = ctx;
  if (!okEmail(acc.email)) return { ok: false, error: "no_email" };
  const { token, id } = newLink(db, acc.id, kind, byUserId, ipOf(req));
  const origin = (ctx.env.PUBLIC_URL || `${String(req.headers["x-forwarded-proto"] || "http").split(",")[0]}://${req.headers.host}`).replace(/\/$/, "");
  const url = `${origin}/#/password-link/${token}`;
  const L = acc.lang === "en" ? "en" : "ar";
  const name = L === "en" ? acc.name_en || acc.name_ar : acc.name_ar || acc.name_en;
  let r;
  try { r = await deliver(ctx, { type: "password", lang: L, name, email: acc.email, force: "email", ref: `user:${acc.id}`, mail: linkMail(kind, L, url, name) }); }
  catch (e) { r = { email: { ok: false, error: String(e.message || e).slice(0, 240) } }; }
  const ok = !!(r && r.email && r.email.ok), error = ok ? null : (r && r.email && r.email.error) || "not_sent";
  db.prepare("UPDATE pw_links SET sent_ok=?, sent_error=? WHERE id=?").run(ok ? 1 : 0, error, id);
  if (ctx.sentLinks) ctx.sentLinks.push({ userId: acc.id, kind, token, ok }); // tests only (APP_ENV=test)
  return { ok, error };
}

export function registerPwLinks(api, ctx) {
  const { db } = ctx;
  if (ctx.appEnv === "test") ctx.sentLinks = [];

  // ---- Admin: send set-password links (chosen people, or everyone with a company e-mail). Never to Admin accounts.
  api.post("/api/users/set-links", async (req, res) => {
    if (!can(req.sess, "users.manage")) throw new HttpError(403, "forbidden", "You do not have permission for this");
    const b = await readJson(req);
    let ids;
    if (b.all) ids = db.prepare(`SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.active=1 AND u.role<>'admin' AND u.auth_provider='local' AND e.status NOT IN ${LEFT}`).all().map((r) => r.id);
    else ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Number.isInteger))].slice(0, 2000);
    if (!ids.length) throw Object.assign(new HttpError(400, "invalid", "Choose at least one person"), { field: "ids" });
    const results = [];
    for (const id of ids) {
      const acc = accountOf(db, id);
      const who = acc ? { id, username: acc.username, name_ar: acc.name_ar, name_en: acc.name_en, emp_no: acc.emp_no, email: acc.email || null } : { id };
      if (!acc) { results.push({ ...who, ok: false, error: "not_found" }); continue; }
      if (acc.role === "admin") { results.push({ ...who, ok: false, error: "admin" }); continue; }
      if (acc.auth_provider !== "local" || !usable(db, acc)) { results.push({ ...who, ok: false, error: "inactive" }); continue; }
      const r = await sendLink(ctx, req, acc, "set", req.sess.user.id);
      results.push({ ...who, ...r });
    }
    audit(db, req.sess.user.id, "user.set_links", "user", null, null, { sent: results.filter((r) => r.ok).map((r) => r.id), failed: results.filter((r) => !r.ok).map((r) => ({ id: r.id, error: r.error })) });
    send(req, res, 200, { results, sent: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length });
  });

  // ---- the set-password / reset page: is this link still good? (who it is for, without the password)
  api.post("/api/password/link/check", async (req, res) => {
    const b = await readJson(req).catch(() => ({}));
    const o = openLink(db, b.token);
    if (!o) return send(req, res, 200, { ok: false });
    const acc = accountOf(db, o.user.id);
    send(req, res, 200, { ok: true, kind: o.link.kind, name_ar: acc.name_ar, name_en: acc.name_en, login: loginIdOf(acc), expires_at: o.link.expires_at });
  });
  // ---- choose the password with the link: good once; everyone else signed in as this person is signed out
  api.post("/api/password/link", async (req, res) => {
    const b = await readJson(req);
    const o = openLink(db, b.token);
    if (!o) throw new HttpError(410, "link_expired", "This link has expired or was already used — ask for a new one");
    checkNewPassword(String(b.password || ""), whoOf(db, o.user));
    tx(db, () => {
      setPassword(db, o.user.id, String(b.password), false, "own");
      db.prepare("UPDATE pw_links SET used_at=? WHERE id=?").run(nowIso(), o.link.id);
      db.prepare("UPDATE pw_links SET revoked_at=? WHERE user_id=? AND used_at IS NULL AND revoked_at IS NULL").run(nowIso(), o.user.id);
      db.prepare("DELETE FROM sessions WHERE user_id=?").run(o.user.id);
      audit(db, o.user.id, o.link.kind === "set" ? "user.password_set_by_link" : "user.password_reset_by_link", "user", o.user.id, null, { link: o.link.id }); // never the password
    });
    await passwordChangedMail(ctx, o.user);
    send(req, res, 200, { ok: true, login: loginIdOf(accountOf(db, o.user.id)) });
  });

  // ---- "Forgot password?": the same answer every time. 3 an hour per account, 10 an hour per network address.
  const asked = new Map();
  const over = (key, max) => {
    const now = Date.now(), list = (asked.get(key) || []).filter((t) => now - t < 3600e3);
    if (list.length >= max) { asked.set(key, list); return true; }
    list.push(now); asked.set(key, list); return false;
  };
  api.post("/api/password/forgot", async (req, res) => {
    const b = await readJson(req).catch(() => ({}));
    const typed = String(b.who || b.login || "").trim();
    const answer = { ok: true, message: "If the account has a company e-mail, a reset link was sent to it. Otherwise ask HR." };
    if (asked.size > 5000) for (const [k, v] of asked) if (!v.some((t) => Date.now() - t < 3600e3)) asked.delete(k);
    if (!typed || over(`ip:${ipOf(req)}`, 10)) return send(req, res, 200, answer);
    const u = findLogin(db, typed);
    if (!u || u.role === "admin" || u.auth_provider !== "local" || !usable(db, u) || over(`u:${u.id}`, 3)) return send(req, res, 200, answer);
    const acc = accountOf(db, u.id);
    if (okEmail(acc.email)) {
      const r = await sendLink(ctx, req, acc, "reset", null);
      audit(db, null, "user.password_reset_link", "user", u.id, null, { sent: r.ok, error: r.error });
    }
    send(req, res, 200, answer);
  });

  // ---- the company e-mail check (Users page): active employees with no company e-mail, or one shared with someone else
  api.get("/api/users/email-check", (req, res) => {
    if (!can(req.sess, "users.manage")) throw new HttpError(403, "forbidden", "You do not have permission for this");
    const rows = db.prepare(`SELECT e.id, e.emp_no, e.name_ar, e.name_en, e.email, u.id user_id, u.role FROM employees e
      LEFT JOIN users u ON u.employee_id=e.id WHERE e.status NOT IN ${LEFT} ORDER BY e.emp_no`).all();
    const byMail = new Map();
    for (const r of rows) if (okEmail(r.email)) { const k = r.email.trim().toLowerCase(); byMail.set(k, [...(byMail.get(k) || []), r]); }
    const missing = rows.filter((r) => !okEmail(r.email)).map((r) => ({ id: r.id, emp_no: r.emp_no, name_ar: r.name_ar, name_en: r.name_en, email: r.email || null, admin: r.role === "admin" }));
    const duplicate = [...byMail.entries()].filter(([, l]) => l.length > 1).map(([email, l]) => ({ email, people: l.map((r) => ({ id: r.id, emp_no: r.emp_no, name_ar: r.name_ar, name_en: r.name_en })) }));
    send(req, res, 200, { missing, duplicate, total: rows.length });
  });
}

/** Each account's password state for the Users page: own · link (a set link sent, not used yet) · temp · old · none. */
export function pwStateOf(db, u) {
  if (u.pw_kind === "own") return "own";
  const l = db.prepare("SELECT kind, expires_at, sent_ok FROM pw_links WHERE user_id=? AND used_at IS NULL AND revoked_at IS NULL ORDER BY id DESC LIMIT 1").get(u.id);
  if (l && l.sent_ok && Date.parse(l.expires_at) > Date.now()) return "link";
  if (u.pw_kind === "temp" || (u.must_change && !u.pw_kind)) return "temp";
  return u.pw_kind || "old";
}
