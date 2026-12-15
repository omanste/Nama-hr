/* "Forgot password" — every person resets their own password, without HR or Admin:
 *  1. On the sign-in page the person types their username, staff number, e-mail or mobile (POST /api/password/forgot).
 *     The answer is always the same ("if the account exists, a link was sent"), so nobody can find out which accounts exist.
 *  2. A one-time link (random, 30 minutes; only its SHA-256 hash is stored; a new link replaces the old one) goes by
 *     WhatsApp and/or e-mail, as chosen for "Password reset" in Settings › WhatsApp & E-mail (Both by default).
 *  3. The link opens #/reset/<token>: the person chooses a new password (the same rule as everywhere: 8+ characters).
 *     Every session of theirs ends, they are signed in, and the e-mail tells them their password was changed.
 *  Admin / HR can also send the link to someone from Users (POST /api/users/:id/reset-link) instead of a temporary password.
 *  Limits: 3 links per person per hour, 10 requests per network address per hour; switched-off logins and people who
 *  left get no link. Nothing about the token or the password is ever logged. */
import crypto from "node:crypto";
import { tx, nowIso } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { can } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { setPassword, checkNewPassword, startSession, ipOf, publicUser, usable } from "./auth.mjs";
import { waSend } from "./whatsapp.mjs";
import { deliver } from "./messages.mjs";
import { normEmpNo } from "./employees.mjs";

export const RESET_MINUTES = 30;
/** The general template's values for the reset link: {{1}} the title, {{2}} the username and how long the link works,
 * {{3}} the link. The time is in hours when it is whole hours, else in minutes (the link works 30 minutes). */
export function waParams(lang, username, link, minutes = RESET_MINUTES) {
  const h = minutes % 60 === 0 ? minutes / 60 : null;
  if (lang === "en") return ["Password reset", `Username: ${username} — the link works once and is valid for ${h ? `${h} hour${h === 1 ? "" : "s"}` : `${minutes} minutes`}`, link];
  return ["إعادة تعيين كلمة المرور", `اسم المستخدم: ${username} — الرابط يعمل مرة واحدة وصالح ${h ? `${h} ساعة` : `${minutes} دقيقة`}`, link];
}
const hashOf = (token) => crypto.createHash("sha256").update(String(token || "")).digest("hex");
const digits = (x) => String(x || "").replace(/\D/g, "");
const langOf = (u) => (u && u.lang === "en" ? "en" : "ar");

/** The account(s) a typed username, staff number, e-mail or mobile points to (only one, or none when it is unclear). */
export function findAccount(db, who) {
  const w = String(who || "").trim();
  if (!w || w.length > 200) return null;
  const rows = db.prepare(`SELECT u.*, e.name_ar, e.name_en, e.email, e.mobile, e.emp_no FROM users u LEFT JOIN employees e ON e.id=u.employee_id`).all();
  const lw = w.toLowerCase();
  let hit = rows.filter((u) => String(u.username || "").toLowerCase() === lw);
  if (!hit.length) { let no = null; try { no = normEmpNo(w); } catch { no = null; } if (no) hit = rows.filter((u) => u.emp_no && String(u.emp_no).toUpperCase() === String(no).toUpperCase()); }
  if (!hit.length && w.includes("@")) hit = rows.filter((u) => String(u.email || "").trim().toLowerCase() === lw);
  if (!hit.length && digits(w).length >= 8) { const d8 = digits(w).slice(-8); hit = rows.filter((u) => digits(u.mobile).length >= 8 && digits(u.mobile).slice(-8) === d8); }
  return hit.length === 1 ? hit[0] : null;
}

/** A still-valid reset link (with its account), or null. */
function liveReset(db, token) {
  if (!/^[A-Za-z0-9_-]{30,80}$/.test(String(token || ""))) return null;
  const r = db.prepare(`SELECT r.*, u.username, u.lang, u.active, u.employee_id, u.role, e.name_ar, e.name_en FROM pw_resets r JOIN users u ON u.id=r.user_id
    LEFT JOIN employees e ON e.id=u.employee_id WHERE r.token_hash=?`).get(hashOf(token));
  if (!r || r.used_at || r.revoked_at || r.expires_at <= nowIso()) return null;
  return r;
}

export function registerPwReset(api, ctx) {
  const { db } = ctx;
  const origin = (req) => (ctx.env.PUBLIC_URL || `${String(req.headers["x-forwarded-proto"] || "http").split(",")[0]}://${req.headers.host}`).replace(/\/$/, "");
  const hits = new Map(); // address → {n, until}
  const limitIp = (req, max) => {
    const ip = `${max}|${ipOf(req)}`, now = Date.now(); // asking for links and using them are counted apart
    if (hits.size > 5000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
    const f = hits.get(ip) && hits.get(ip).until > now ? hits.get(ip) : { n: 0, until: now + 3600e3 };
    f.n++; hits.set(ip, f);
    if (f.n > max) throw new HttpError(429, "locked", "Too many attempts. Try again later.");
  };

  /** Make a link for this account and send it. Returns {via, error, link} — the link only for the caller's own use (tests, Admin copy). */
  async function sendLink(req, u, by) {
    const token = crypto.randomBytes(32).toString("base64url");
    const at = nowIso(), expires = new Date(Date.now() + RESET_MINUTES * 60e3).toISOString();
    tx(db, () => {
      db.prepare("UPDATE pw_resets SET revoked_at=? WHERE user_id=? AND used_at IS NULL AND revoked_at IS NULL").run(at, u.id); // a new link replaces the old one
      db.prepare("INSERT INTO pw_resets(user_id,token_hash,by_user_id,created_at,expires_at,ip) VALUES(?,?,?,?,?,?)").run(u.id, hashOf(token), by, at, expires, ipOf(req));
    });
    const link = `${origin(req)}/#/reset/${token}`, L = langOf(u);
    const name = { ar: u.name_ar || u.name_en || u.username, en: u.name_en || u.name_ar || u.username };
    const text = L === "en"
      ? `Hello ${name.en},\nWe received a request to reset the password of your HR portal account (username: ${u.username}).\nOpen the link below within ${RESET_MINUTES} minutes and choose a new password. It works once.\nIf you did not ask for this, ignore this message — your password stays as it is.`
      : `مرحباً ${name.ar}،\nوصلنا طلب لإعادة تعيين كلمة مرور حسابك في بوابة الموارد البشرية (اسم المستخدم: ${u.username}).\nافتح الرابط أدناه خلال ${RESET_MINUTES} دقيقة واختر كلمة مرور جديدة. يعمل الرابط مرة واحدة.\nإن لم تطلب ذلك فتجاهل هذه الرسالة، وتبقى كلمة مرورك كما هي.`;
    const out = await deliver(ctx, { type: "password_reset", lang: L, name: name[L], phone: u.mobile, email: u.email, ref: `user:${u.id}`, by,
      // WhatsApp: the approved general template (nama_notification / nama_notification_en) in the person's language —
      // {{1}} the title, {{2}} the username and how long the link works, {{3}} the link. Not approved or refused → e-mail.
      wa: u.mobile ? () => waSend(ctx, { to: u.mobile, lang: L, params: waParams(L, u.username, link) }) : null,
      mail: { title: L === "en" ? "Reset your password" : "إعادة تعيين كلمة المرور", text, button: { url: link, label: L === "en" ? "Choose a new password" : "اختيار كلمة مرور جديدة" } } });
    audit(db, by, "user.reset_link", "user", u.id, null, { by_self: by === null, via: out.via || null }); // never the token
    return { via: out.via, link, error: out.via ? null : [out.whatsapp && out.whatsapp.error, out.email && out.email.error].filter(Boolean).join(" · ") || "No e-mail address or mobile number" };
  }
  ctx.sendResetLink = sendLink;

  // 1. the person asks for a link (no sign-in) — always the same answer
  api.post("/api/password/forgot", async (req, res) => {
    limitIp(req, 10);
    const b = await readJson(req);
    const u = findAccount(db, b.who);
    if (u && usable(db, u)) {
      const recent = db.prepare("SELECT count(*) n FROM pw_resets WHERE user_id=? AND created_at>?").get(u.id, new Date(Date.now() - 3600e3).toISOString()).n;
      if (recent < 3) { try { await sendLink(req, u, null); } catch (e) { console.error(`password reset link: ${e.message}`); } }
    }
    send(req, res, 200, { ok: true, minutes: RESET_MINUTES });
  });

  const invalid = () => new HttpError(410, "link_invalid", "This link is no longer valid. Ask for a new one.");
  api.post("/api/password/reset/check", async (req, res) => {
    limitIp(req, 60);
    const r = liveReset(db, (await readJson(req)).token);
    if (!r || !usable(db, { ...r, id: r.user_id })) throw invalid();
    send(req, res, 200, { username: r.username, name_ar: r.name_ar, name_en: r.name_en, expires_at: r.expires_at });
  });

  // 3. the new password: used once, every session ends, signed in
  api.post("/api/password/reset", async (req, res) => {
    limitIp(req, 60);
    const b = await readJson(req);
    const r0 = liveReset(db, b.token);
    if (!r0 || !usable(db, { ...r0, id: r0.user_id })) throw invalid();
    checkNewPassword(b.password);
    const user = tx(db, () => {
      const r = liveReset(db, b.token); // again, inside the transaction: used once only
      if (!r) throw invalid();
      const at = nowIso();
      setPassword(db, r.user_id, b.password, false, true);
      db.prepare("UPDATE pw_resets SET used_at=? WHERE id=?").run(at, r.id);
      db.prepare("UPDATE pw_resets SET revoked_at=? WHERE user_id=? AND id<>? AND used_at IS NULL AND revoked_at IS NULL").run(at, r.user_id, r.id);
      db.prepare("DELETE FROM sessions WHERE user_id=?").run(r.user_id);
      audit(db, r.user_id, "password.reset_self", "user", r.user_id, null, { reset_id: r.id }); // never the token or the password
      return db.prepare("SELECT * FROM users WHERE id=?").get(r.user_id);
    });
    startSession(ctx, req, res, user);
    // tell the person (e-mail only when there is one): the password was changed — so a change they didn't make is noticed
    const e = user.employee_id ? db.prepare("SELECT name_ar, name_en, email FROM employees WHERE id=?").get(user.employee_id) : null;
    if (e && e.email) {
      const L = langOf(user);
      deliver(ctx, { type: "password_reset", lang: L, name: L === "en" ? e.name_en || e.name_ar : e.name_ar || e.name_en, email: e.email, force: "email", ref: `user:${user.id}`,
        mail: { title: L === "en" ? "Your password was changed" : "تم تغيير كلمة المرور",
          text: L === "en" ? `Your HR portal password (username: ${user.username}) was changed just now. If this wasn't you, contact HR at once.` : `تم تغيير كلمة مرور حسابك في بوابة الموارد البشرية (اسم المستخدم: ${user.username}) الآن. إن لم تكن أنت فتواصل مع الموارد البشرية فوراً.` } })
        .catch((x) => console.error(`password changed e-mail: ${x.message}`));
    }
    send(req, res, 200, { user: publicUser(user) });
  });

  // Admin / HR: send the link instead of a temporary password (the same rule as Reset password)
  api.post("/api/users/:id/reset-link", async (req, res) => {
    const u = db.prepare(`SELECT u.*, e.name_ar, e.name_en, e.email, e.mobile FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=?`).get(Number(req.params.id));
    if (!can(req.sess, "users.manage") && !(req.sess.user.role === "hr" && u && ["staff", "manager", "accounts", "pantry"].includes(u.role) && u.id !== req.sess.user.id))
      throw new HttpError(403, "forbidden", "You do not have permission for this");
    if (!u) throw new HttpError(404, "not_found", "User not found");
    if (!usable(db, u)) throw new HttpError(409, "inactive", "This login is switched off");
    const r = await sendLink(req, u, req.sess.user.id);
    if (!r.via) throw new HttpError(502, "send_failed", `Could not send: ${r.error}`);
    send(req, res, 200, { ok: true, via: r.via, minutes: RESET_MINUTES });
  });
}
