/* Two-step sign-in (2FA) — required for everyone except Admin-role accounts (they sign in as before).
 *
 * After the right password the portal asks a 6-digit code from one of the person's methods:
 *   - totp: an authenticator app (Microsoft / Google Authenticator). The secret is sealed with AI_SECRET (server/ai.mjs).
 *   - whatsapp: a code to their mobile, with the approved Authentication template (nama_signing_otp / nama_signing_otp_en).
 *   - email: a code to their company e-mail.
 *   - backup: one of 10 one-use backup codes, shown once when 2FA is set up (hashes only are kept).
 * Someone with no method yet sets one up right there (the first sign-in walks them through it), then gets a session.
 * A code: 6 digits, 5 minutes, 5 tries per sign-in, a new one after 60 seconds, 10 sent per person an hour. Codes are
 * never logged or stored — only hashes. "Trust this device" (15 days, unticked by default): no code on that device until
 * then, the password changes, or Admin signs the person out everywhere.
 * TWOFA_OFF=1 (environment) switches it off: the emergency switch, and the default of the tests (tests/helpers.mjs).
 * Admin can reset a person's 2FA (lost phone): audited, the person is told, they set it again at the next sign-in. */
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { nowIso, tx } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { seal, unseal } from "./ai.mjs";
import { deliver } from "./messages.mjs";
import { notify, mailReady } from "./notify.mjs";
import { waReady, waSendPurpose } from "./whatsapp.mjs";

const QR = createRequire(import.meta.url)("qrcode");
export const METHODS = ["totp", "whatsapp", "email"];
export const TRUST_DAYS = 15, CODE_MINUTES = 5;
const TRIES = 5, RESEND_SEC = 60, SENDS_PER_HOUR = 10, CHALLENGE_MIN = 15, TDEV = "hr_tdev";
const sha = (x) => crypto.createHash("sha256").update(String(x)).digest("hex");
const digits = (x) => String(x || "").replace(/\D/g, "");
const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || "").trim());
const ipOf = (req) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",").pop().trim();
const ua = (req) => String(req.headers["user-agent"] || "").slice(0, 200);
const bad = (code, msg, extra) => Object.assign(new HttpError(400, code, msg), { field: "code", ...(extra ? { extra } : {}) });

export const twofaOff = (ctx) => ["1", "true", "yes"].includes(String(ctx.env.TWOFA_OFF || "").toLowerCase());
/** Does this account need a second step? Everyone but Admin-role accounts (and nobody while TWOFA_OFF is set). */
export const needs2fa = (ctx, user) => !twofaOff(ctx) && !!user && user.role !== "admin" && (user.auth_provider || "local") === "local";

// ---------- TOTP (RFC 6238: 30-second steps, 6 digits, SHA-1 — what the authenticator apps use) ----------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function b32encode(buf) {
  let bits = 0, val = 0, out = "";
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function b32decode(s) {
  let bits = 0, val = 0; const out = [];
  for (const ch of String(s).toUpperCase().replace(/[^A-Z2-7]/g, "")) { val = (val << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export function totpCode(secret, t = Date.now()) {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac("sha1", b32decode(secret)).update(c).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}
const totpOk = (secret, code) => [-1, 0, 1].some((w) => totpCode(secret, Date.now() + w * 30000) === code);
const sealed = (ctx, secret) => { const b = seal(ctx, secret); delete b.last4; return JSON.stringify(b); };
const opened = (ctx, txt) => { try { return unseal(ctx, JSON.parse(txt)); } catch { return null; } };

// ---------- the person ----------
export function contactOf(db, user) {
  const e = user.employee_id ? db.prepare("SELECT name_ar, name_en, mobile, personal_phone, email FROM employees WHERE id=?").get(user.employee_id) : null;
  const phone = e ? [e.mobile, e.personal_phone].find((p) => digits(p).length >= 8) || null : null;
  const lang = user.lang === "en" ? "en" : "ar";
  return { phone, email: e && okEmail(e.email) ? String(e.email).trim() : null, lang, name: e ? (lang === "en" ? e.name_en || e.name_ar : e.name_ar || e.name_en) : user.username };
}
export const maskPhone = (p) => { const d = digits(p); return d ? `••••${d.slice(-4)}` : ""; };
export const maskEmail = (m) => { const [a, b] = String(m || "").split("@"); return b ? `${a.slice(0, 2)}•••@${b}` : ""; };
const rowOf = (db, userId) => db.prepare("SELECT * FROM twofa WHERE user_id=?").get(userId) || null;
/** The methods this person has turned on, in the order they'd be offered. */
export function methodsOf(db, userId) {
  const r = rowOf(db, userId);
  if (!r) return [];
  const on = METHODS.filter((m) => r[`${m}_at`]);
  return r.preferred && on.includes(r.preferred) ? [r.preferred, ...on.filter((m) => m !== r.preferred)] : on;
}
const backupLeft = (db, userId) => db.prepare("SELECT count(*) n FROM twofa_backup WHERE user_id=? AND used_at IS NULL").get(userId).n;
/** What a method could use right now: WhatsApp needs a mobile and WhatsApp set up; e-mail a company e-mail and the mailbox. */
function canUse(ctx, c, m) {
  if (m === "totp") return true;
  if (m === "whatsapp") return !!c.phone && waReady(ctx);
  if (m === "email") return !!c.email && mailReady(ctx);
  return false;
}

// a code sent: by the person's own choice of channel (no fallback to the other one)
const sent = new Map();
function countSend(userId) {
  const now = Date.now(), list = (sent.get(userId) || []).filter((x) => x > now - 3600e3);
  if (list.length >= SENDS_PER_HOUR) { sent.set(userId, list); return false; }
  list.push(now); sent.set(userId, list);
  if (sent.size > 5000) for (const [k, v] of sent) if (!v.some((x) => x > now - 3600e3)) sent.delete(k);
  return true;
}
const TEXT = {
  ar: (code) => `رمز الدخول إلى بوابة الموارد البشرية: ${code}\nصالح ${CODE_MINUTES} دقائق. لا تشاركه مع أحد — الموارد البشرية لن تطلبه منك أبداً.`,
  en: (code) => `Your HR portal sign-in code: ${code}\nValid for ${CODE_MINUTES} minutes. Do not share it — HR will never ask you for it.`,
};
async function sendCode(ctx, user, c, method, code) {
  if (!countSend(user.id)) throw new HttpError(429, "code_too_many", "Too many codes in the last hour. Try again later.");
  const out = await deliver(ctx, { type: "login_otp", force: method === "whatsapp" ? "whatsapp" : "email", lang: c.lang, name: c.name, ref: `user:${user.id}`,
    phone: method === "whatsapp" ? c.phone : null, email: method === "email" ? c.email : null,
    wa: method === "whatsapp" ? () => waSendPurpose(ctx, "otp", { to: c.phone, lang: c.lang, noGeneral: true, values: { code, minutes: String(CODE_MINUTES) } }) : null,
    mail: method === "email" ? { title: c.lang === "en" ? "Sign-in code" : "رمز الدخول", text: TEXT[c.lang](code) } : null });
  const ok = method === "whatsapp" ? !!(out.whatsapp && out.whatsapp.ok) : !!(out.email && out.email.ok);
  if (!ok) throw new HttpError(503, "code_not_sent", method === "whatsapp" ? "The WhatsApp code couldn't be sent. Try another method." : "The e-mail code couldn't be sent. Try another method.");
  if (ctx.sentCodes) ctx.sentCodes.push({ userId: user.id, method, code }); // tests only (APP_ENV=test)
}
const newCode = () => String(crypto.randomInt(0, 1e6)).padStart(6, "0");
const target = (c, m) => (m === "whatsapp" ? maskPhone(c.phone) : m === "email" ? maskEmail(c.email) : "");

// ---------- backup codes ----------
const BC = "abcdefghjkmnpqrstuvwxyz23456789";
function newBackupCodes(db, userId) {
  const codes = Array.from({ length: 10 }, () => { const r = crypto.randomBytes(8); return Array.from(r, (b) => BC[b % BC.length]).join("").replace(/^(.{4})(.{4})$/, "$1-$2"); });
  db.prepare("DELETE FROM twofa_backup WHERE user_id=?").run(userId);
  const ins = db.prepare("INSERT INTO twofa_backup(user_id,code_hash,created_at) VALUES(?,?,?)");
  for (const c of codes) ins.run(userId, sha(`${userId}:${c.replace(/-/g, "")}`), nowIso());
  db.prepare("UPDATE twofa SET backup_at=? WHERE user_id=?").run(nowIso(), userId);
  return codes;
}
function useBackup(db, userId, typed) {
  const c = String(typed || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (c.length !== 8) return false;
  const r = db.prepare("SELECT id FROM twofa_backup WHERE user_id=? AND code_hash=? AND used_at IS NULL").get(userId, sha(`${userId}:${c}`));
  if (!r) return false;
  db.prepare("UPDATE twofa_backup SET used_at=? WHERE id=?").run(nowIso(), r.id);
  return true;
}

// ---------- setting a method up (at the first sign-in, or in My profile › Security) ----------
/** Start: totp → {secret, qr, uri}; whatsapp / email → a code is sent ({to}). */
async function startSetup(ctx, user, method) {
  const { db } = ctx, c = contactOf(db, user);
  if (!METHODS.includes(method)) throw Object.assign(new HttpError(400, "invalid", "Choose a method"), { field: "method" });
  if (!canUse(ctx, c, method)) throw Object.assign(new HttpError(409, "method_unavailable", method === "whatsapp" ? "No mobile number on file, or WhatsApp isn't set up" : "No company e-mail on file, or the HR mailbox isn't connected"), { field: "method" });
  db.prepare("INSERT OR IGNORE INTO twofa(user_id) VALUES(?)").run(user.id);
  if (method === "totp") {
    const secret = b32encode(crypto.randomBytes(20));
    db.prepare("UPDATE twofa SET pending_method='totp', pending_secret=?, pending_hash=NULL, pending_expires=?, pending_sent=NULL, pending_tries=0 WHERE user_id=?")
      .run(sealed(ctx, secret), Date.now() + 30 * 60e3, user.id);
    const label = encodeURIComponent(`Nama HR:${c.email || user.username}`);
    const uri = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent("Nama HR")}&digits=6&period=30`;
    return { method, secret: secret.replace(/(.{4})/g, "$1 ").trim(), uri, qr: await QR.toDataURL(uri, { margin: 1, width: 220 }) };
  }
  const r = rowOf(db, user.id);
  if (r.pending_method === method && r.pending_sent && Date.now() - r.pending_sent < RESEND_SEC * 1000)
    throw Object.assign(new HttpError(429, "code_wait", "Wait a moment before asking for a new code"), { extra: { wait: Math.ceil((r.pending_sent + RESEND_SEC * 1000 - Date.now()) / 1000) } });
  const code = newCode();
  await sendCode(ctx, user, c, method, code);
  db.prepare("UPDATE twofa SET pending_method=?, pending_secret=NULL, pending_hash=?, pending_expires=?, pending_sent=?, pending_tries=0 WHERE user_id=?")
    .run(method, sha(`${user.id}:${method}:${code}`), Date.now() + CODE_MINUTES * 60e3, Date.now(), user.id);
  return { method, to: target(c, method), resendIn: RESEND_SEC };
}
/** Confirm with a code: the method is on. The first method also makes the 10 backup codes (returned once). */
function confirmSetup(ctx, user, typed) {
  const { db } = ctx, r = rowOf(db, user.id), code = digits(typed);
  if (!r || !r.pending_method || !r.pending_expires || r.pending_expires < Date.now()) throw new HttpError(410, "setup_expired", "This set-up has expired. Start again.");
  if (r.pending_tries >= TRIES) throw new HttpError(429, "code_locked", "Too many wrong codes. Start again.");
  const ok = code.length === 6 && (r.pending_method === "totp" ? totpOk(opened(ctx, r.pending_secret) || "", code) : sha(`${user.id}:${r.pending_method}:${code}`) === r.pending_hash);
  if (!ok) { db.prepare("UPDATE twofa SET pending_tries=pending_tries+1 WHERE user_id=?").run(user.id); throw bad("code_wrong", "The code is not right", { left: TRIES - r.pending_tries - 1 }); }
  const first = methodsOf(db, user.id).length === 0;
  const m = r.pending_method;
  let codes = null;
  tx(db, () => {
    db.prepare(`UPDATE twofa SET ${m}_at=?, ${m === "totp" ? "totp_secret=pending_secret," : ""} pending_method=NULL, pending_secret=NULL, pending_hash=NULL, pending_expires=NULL, pending_sent=NULL, pending_tries=0,
      preferred=COALESCE(preferred, ?) WHERE user_id=?`).run(nowIso(), m, user.id);
    if (first || !backupLeft(db, user.id)) codes = newBackupCodes(db, user.id);
    audit(db, user.id, "2fa.method_on", "user", user.id, null, { method: m });
  });
  return { method: m, backupCodes: codes };
}

// ---------- trusted devices ----------
function readCookie(req, name) {
  const m = new RegExp(`(?:^|;\\s*)${name}=([A-Za-z0-9_-]{20,})`).exec(req.headers.cookie || "");
  return m ? m[1] : null;
}
function trusted(db, req, user) {
  const tok = readCookie(req, TDEV);
  if (!tok) return false;
  const r = db.prepare("SELECT id, user_id, expires_at FROM trusted_devices WHERE token_hash=?").get(sha(tok));
  if (!r || r.user_id !== user.id || r.expires_at < Date.now()) return false;
  db.prepare("UPDATE trusted_devices SET last_used_at=? WHERE id=?").run(nowIso(), r.id);
  return true;
}
function trustDevice(ctx, req, res, user) {
  const tok = crypto.randomBytes(32).toString("base64url");
  ctx.db.prepare("INSERT INTO trusted_devices(token_hash,user_id,created_at,expires_at,user_agent,ip) VALUES(?,?,?,?,?,?)").run(sha(tok), user.id, nowIso(), Date.now() + TRUST_DAYS * 864e5, ua(req), ipOf(req));
  ctx.db.prepare("DELETE FROM trusted_devices WHERE expires_at<?").run(Date.now());
  const secure = String(req.headers["x-forwarded-proto"] || "").includes("https");
  const prev = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", [...(prev ? [].concat(prev) : []), `${TDEV}=${tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TRUST_DAYS * 86400}${secure ? "; Secure" : ""}`]);
}
/** A password change, a 2FA reset or "Sign out everywhere" ends every trusted device of this person. */
export const forgetDevices = (db, userId) => { try { db.prepare("DELETE FROM trusted_devices WHERE user_id=?").run(userId); } catch { /* before the migration */ } };

// ---------- the sign-in ----------
function newChallenge(db, req, user, stage, remember) {
  const id = crypto.randomBytes(32).toString("base64url");
  db.prepare("DELETE FROM login_challenge WHERE created_at<? OR user_id=?").run(Date.now() - 86400e3, user.id); // one waiting sign-in per person
  db.prepare("INSERT INTO login_challenge(id_hash,user_id,stage,created_at,expires_at,remember,ip) VALUES(?,?,?,?,?,?,?)")
    .run(sha(id), user.id, stage, Date.now(), Date.now() + CHALLENGE_MIN * 60e3, remember ? 1 : 0, ipOf(req));
  return id;
}
function challengeOf(db, id) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{30,80}$/.test(id)) return null;
  const w = db.prepare("SELECT * FROM login_challenge WHERE id_hash=?").get(sha(id));
  if (!w || w.expires_at < Date.now()) return null;
  return w;
}
const expired = () => new HttpError(410, "signin_expired", "This sign-in has expired. Sign in again.");

/** The methods offered on the code screen, with where each goes. */
function offer(ctx, user) {
  const c = contactOf(ctx.db, user), on = methodsOf(ctx.db, user.id);
  return { methods: on.map((m) => ({ method: m, to: target(c, m), usable: canUse(ctx, c, m) })), backup: backupLeft(ctx.db, user.id) > 0 };
}
/** After the right password. Returns null when the session can start now (no 2FA, or a trusted device) and the method to
 * log, else the reply for the code / set-up screen. */
export async function afterPassword(ctx, req, user, { remember = false } = {}) {
  if (!needs2fa(ctx, user)) return { method: "password" };
  const { db } = ctx;
  const on = methodsOf(db, user.id);
  if (on.length && trusted(db, req, user)) return { method: "trusted_device" };
  if (!on.length) {
    const c = contactOf(db, user);
    const id = newChallenge(db, req, user, "setup", remember);
    return { reply: { twofa: "setup", challenge: id, options: METHODS.map((m) => ({ method: m, usable: canUse(ctx, c, m), to: target(c, m) })), trustDays: TRUST_DAYS } };
  }
  const id = newChallenge(db, req, user, "code", remember);
  const o = offer(ctx, user);
  // the first usable method: a code is sent at once for WhatsApp / e-mail
  const first = o.methods.find((m) => m.usable);
  let sentTo = null, error = null;
  if (first && first.method !== "totp") {
    try { await sendTo(ctx, user, id, first.method); sentTo = first.method; } catch (e) { error = e.error || "code_not_sent"; }
  }
  return { reply: { twofa: "code", challenge: id, method: first ? first.method : "backup", sent: !!sentTo, sendError: error, ...o, minutes: CODE_MINUTES, resendIn: RESEND_SEC, trustDays: TRUST_DAYS } };
}
async function sendTo(ctx, user, id, method) {
  const { db } = ctx, w = challengeOf(db, id), c = contactOf(db, user);
  if (!w) throw expired();
  if (w.method === method && w.sent_at && Date.now() - w.sent_at < RESEND_SEC * 1000)
    throw Object.assign(new HttpError(429, "code_wait", "Wait a moment before asking for a new code"), { extra: { wait: Math.ceil((w.sent_at + RESEND_SEC * 1000 - Date.now()) / 1000) } });
  if (w.sends >= 6) throw new HttpError(429, "code_too_many", "No more codes for this sign-in. Sign in again.");
  const code = newCode();
  await sendCode(ctx, user, c, method, code);
  db.prepare("UPDATE login_challenge SET method=?, code_hash=?, code_expires=?, sent_at=?, sends=sends+1 WHERE id_hash=?")
    .run(method, sha(`${id}:${method}:${code}`), Date.now() + CODE_MINUTES * 60e3, Date.now(), w.id_hash);
}

/** The e-mail "a sign-in from a new device" (not the first sign-in ever; not Admin accounts). */
export async function newDeviceMail(ctx, req, user) {
  const { db } = ctx;
  if (!user.employee_id || user.role === "admin") return;
  const agent = ua(req);
  const seen = db.prepare("SELECT count(*) n FROM login_log WHERE user_id=? AND COALESCE(ok,1)=1").get(user.id).n;
  if (!seen) return;
  if (db.prepare("SELECT 1 FROM login_log WHERE user_id=? AND COALESCE(ok,1)=1 AND user_agent=? LIMIT 1").get(user.id, agent)) return;
  const c = contactOf(db, user);
  if (!c.email) return;
  const L = c.lang, when = new Date().toLocaleString(L === "en" ? "en-GB" : "ar-OM", { timeZone: "Asia/Muscat", dateStyle: "medium", timeStyle: "short" });
  const dev = deviceName(agent);
  await deliver(ctx, { type: "security", force: "email", lang: L, name: c.name, email: c.email, ref: `user:${user.id}`,
    mail: L === "en"
      ? { title: "New sign-in to your HR portal account", text: `Your account was signed in from a new device: ${dev}, ${when} (Muscat time), network address ${ipOf(req)}.\nIf this wasn't you, change your password at once and tell HR.` }
      : { title: "دخول جديد إلى حسابك", text: `تم الدخول إلى حسابك في بوابة الموارد البشرية من جهاز جديد: ${dev}، ${when} بتوقيت مسقط، عنوان الشبكة ${ipOf(req)}.\nإن لم تكن أنت فغيّر كلمة المرور فوراً وأبلغ الموارد البشرية.` } })
    .catch((e) => console.error(`new device mail: ${e.message}`));
}
export function deviceName(agent) {
  const a = String(agent || "");
  const os = /iPhone/.test(a) ? "iPhone" : /iPad/.test(a) ? "iPad" : /Android/.test(a) ? "Android" : /Windows/.test(a) ? "Windows" : /Mac OS X|Macintosh/.test(a) ? "Mac" : /Linux/.test(a) ? "Linux" : "";
  const br = /Edg\//.test(a) ? "Edge" : /OPR\//.test(a) ? "Opera" : /Chrome\//.test(a) ? "Chrome" : /Firefox\//.test(a) ? "Firefox" : /Safari\//.test(a) ? "Safari" : "";
  return [br, os].filter(Boolean).join(" · ") || a.slice(0, 60) || "—";
}
/** A failed sign-in for a known account, in its sign-in history (never the password or the code). */
export function logFail(db, req, user, reason, method = null) {
  try { db.prepare("INSERT INTO login_log(user_id,employee_id,at,ip,user_agent,method,ok,reason) VALUES(?,?,?,?,?,?,0,?)").run(user.id, user.employee_id || null, nowIso(), ipOf(req), ua(req), method, reason); }
  catch { /* before the migration */ }
}

export function registerTwofa(api, ctx, { startSession, publicUser, usableUser }) {
  const { db } = ctx;
  if (ctx.appEnv === "test") ctx.sentCodes = [];
  const userOf = (w) => { const u = db.prepare("SELECT * FROM users WHERE id=?").get(w.user_id); if (!usableUser(u)) throw expired(); return u; };
  const finish = (req, res, w, user, method, trust) => {
    db.prepare("DELETE FROM login_challenge WHERE id_hash=?").run(w.id_hash);
    startSession(ctx, req, res, user, method, { remember: !!w.remember || !!trust });
    if (trust) trustDevice(ctx, req, res, user);
  };

  // the code screen: check the code (from the app, WhatsApp, e-mail or a backup code)
  api.post("/api/login/2fa", async (req, res) => {
    const b = await readJson(req);
    const w = challengeOf(db, b.challenge);
    if (!w || w.stage !== "code") throw expired();
    const user = userOf(w);
    if (w.tries >= TRIES) { db.prepare("DELETE FROM login_challenge WHERE id_hash=?").run(w.id_hash); throw new HttpError(429, "code_locked", "Too many wrong codes. Sign in again."); }
    const on = methodsOf(db, user.id);
    const method = b.method === "backup" ? "backup" : METHODS.includes(b.method) ? b.method : w.method || on[0];
    let ok = false;
    if (method === "backup") ok = useBackup(db, user.id, b.code);
    else if (on.includes(method)) {
      const code = digits(b.code);
      if (code.length === 6) {
        if (method === "totp") ok = totpOk(opened(ctx, rowOf(db, user.id).totp_secret) || "", code);
        else ok = w.method === method && !!w.code_hash && w.code_expires > Date.now() && crypto.timingSafeEqual(Buffer.from(w.code_hash), Buffer.from(sha(`${b.challenge}:${method}:${code}`)));
      }
    }
    if (!ok) {
      db.prepare("UPDATE login_challenge SET tries=tries+1 WHERE id_hash=?").run(w.id_hash);
      logFail(db, req, user, "bad_code", method);
      const left = TRIES - w.tries - 1;
      if (left <= 0) { db.prepare("DELETE FROM login_challenge WHERE id_hash=?").run(w.id_hash); throw new HttpError(429, "code_locked", "Too many wrong codes. Sign in again."); }
      throw bad("code_wrong", "The code is not right", { left });
    }
    if (method === "backup") audit(db, user.id, "2fa.backup_used", "user", user.id, null, { left: backupLeft(db, user.id) });
    finish(req, res, w, user, `2fa_${method}`, b.trust === true);
    send(req, res, 200, { user: publicUser(user), mustChange: !!user.must_change, backupLeft: backupLeft(db, user.id) });
  });
  // send a code by WhatsApp or e-mail (another method, or again after 60 seconds)
  api.post("/api/login/2fa/send", async (req, res) => {
    const b = await readJson(req);
    const w = challengeOf(db, b.challenge);
    if (!w || w.stage !== "code") throw expired();
    const user = userOf(w);
    if (!["whatsapp", "email"].includes(b.method) || !methodsOf(db, user.id).includes(b.method)) throw Object.assign(new HttpError(400, "invalid", "Choose a method"), { field: "method" });
    await sendTo(ctx, user, b.challenge, b.method);
    send(req, res, 200, { ok: true, method: b.method, to: target(contactOf(db, user), b.method), resendIn: RESEND_SEC });
  });
  // the first sign-in: set a method up before the session opens
  api.post("/api/login/2fa/setup", async (req, res) => {
    const b = await readJson(req);
    const w = challengeOf(db, b.challenge);
    if (!w || w.stage !== "setup") throw expired();
    send(req, res, 200, await startSetup(ctx, userOf(w), b.method));
  });
  api.post("/api/login/2fa/setup/confirm", async (req, res) => {
    const b = await readJson(req);
    const w = challengeOf(db, b.challenge);
    if (!w || w.stage !== "setup") throw expired();
    const user = userOf(w);
    const r = confirmSetup(ctx, user, b.code);
    finish(req, res, w, user, `2fa_${r.method}`, b.trust === true);
    send(req, res, 200, { user: publicUser(user), mustChange: !!user.must_change, method: r.method, backupCodes: r.backupCodes });
  });

  // ---- My profile › Security
  const status = (user) => {
    const c = contactOf(db, user), r = rowOf(db, user.id) || {}, on = methodsOf(db, user.id);
    return { required: needs2fa(ctx, user), preferred: on[0] || null, backupLeft: backupLeft(db, user.id), backupAt: r.backup_at || null,
      methods: METHODS.map((m) => ({ method: m, on: on.includes(m), at: r[`${m}_at`] || null, usable: canUse(ctx, c, m), to: target(c, m) })),
      devices: db.prepare("SELECT id, created_at, expires_at, user_agent, last_used_at FROM trusted_devices WHERE user_id=? AND expires_at>? ORDER BY id DESC").all(user.id, Date.now())
        .map((d) => ({ id: d.id, device: deviceName(d.user_agent), created_at: d.created_at, until: new Date(d.expires_at).toISOString(), last_used_at: d.last_used_at })) };
  };
  const checkPw = async (req, b) => {
    const { verifyPassword } = await import("./auth.mjs");
    if (!verifyPassword(String(b.password || ""), req.sess.user)) throw Object.assign(new HttpError(403, "wrong_password", "Current password is wrong"), { field: "password" });
  };
  api.get("/api/me/2fa", (req, res) => send(req, res, 200, status(req.sess.user)));
  api.post("/api/me/2fa/setup", async (req, res) => { const b = await readJson(req); send(req, res, 200, await startSetup(ctx, req.sess.user, b.method)); });
  api.post("/api/me/2fa/confirm", async (req, res) => {
    const b = await readJson(req);
    const r = confirmSetup(ctx, req.sess.user, b.code);
    send(req, res, 200, { ...status(req.sess.user), backupCodes: r.backupCodes, method: r.method });
  });
  api.post("/api/me/2fa/preferred", async (req, res) => {
    const b = await readJson(req);
    if (!methodsOf(db, req.sess.user.id).includes(b.method)) throw Object.assign(new HttpError(400, "invalid", "Choose a method that is on"), { field: "method" });
    db.prepare("UPDATE twofa SET preferred=? WHERE user_id=?").run(b.method, req.sess.user.id);
    send(req, res, 200, status(req.sess.user));
  });
  // turn a method off (the password first); while 2FA is required, the last one stays
  api.post("/api/me/2fa/remove", async (req, res) => {
    const b = await readJson(req);
    await checkPw(req, b);
    const on = methodsOf(db, req.sess.user.id);
    if (!on.includes(b.method)) throw Object.assign(new HttpError(400, "invalid", "This method is not on"), { field: "method" });
    if (on.length === 1 && needs2fa(ctx, req.sess.user)) throw Object.assign(new HttpError(409, "last_method", "Set up another method before you remove this one"), { field: "method" });
    db.prepare(`UPDATE twofa SET ${b.method}_at=NULL ${b.method === "totp" ? ", totp_secret=NULL" : ""}, preferred=CASE WHEN preferred=? THEN NULL ELSE preferred END WHERE user_id=?`).run(b.method, req.sess.user.id);
    audit(db, req.sess.user.id, "2fa.method_off", "user", req.sess.user.id, null, { method: b.method });
    send(req, res, 200, status(req.sess.user));
  });
  // new backup codes (the password first): the old ones stop working
  api.post("/api/me/2fa/backup", async (req, res) => {
    const b = await readJson(req);
    await checkPw(req, b);
    if (!methodsOf(db, req.sess.user.id).length) throw new HttpError(409, "no_2fa", "Set up a method first");
    const codes = newBackupCodes(db, req.sess.user.id);
    audit(db, req.sess.user.id, "2fa.backup_new", "user", req.sess.user.id);
    send(req, res, 200, { ...status(req.sess.user), backupCodes: codes });
  });
  api.post("/api/me/2fa/devices/forget", async (req, res) => {
    forgetDevices(db, req.sess.user.id);
    send(req, res, 200, status(req.sess.user));
  });

  // ---- Admin: a person's sign-ins, sessions and trusted devices; sign out everywhere; reset 2FA (lost phone)
  const adminOnly = (req) => { if (req.sess.user.role !== "admin") throw new HttpError(403, "forbidden", "You do not have permission for this"); };
  const target_ = (req) => { const u = db.prepare("SELECT * FROM users WHERE id=?").get(Number(req.params.id)); if (!u) throw new HttpError(404, "not_found", "User not found"); return u; };
  api.get("/api/users/:id/security", (req, res) => {
    adminOnly(req);
    const u = target_(req);
    const logins = db.prepare("SELECT at, ip, user_agent, method, COALESCE(ok,1) ok, reason FROM login_log WHERE user_id=? ORDER BY id DESC LIMIT 50").all(u.id)
      .map((l) => ({ ...l, device: deviceName(l.user_agent) }));
    const sessions = db.prepare("SELECT created_at, last_seen_at, ip, ua, max_ms FROM sessions WHERE user_id=? ORDER BY created_at DESC").all(u.id)
      .map((s) => ({ started: new Date(s.created_at).toISOString(), last_seen: new Date(s.last_seen_at).toISOString(), ip: s.ip, device: deviceName(s.ua), remember: !!s.max_ms }));
    let passkeys = [];
    try { passkeys = db.prepare("SELECT id, device_name device, created_at, last_used_at FROM passkeys WHERE user_id=? ORDER BY id").all(u.id); } catch { /* before the migration */ }
    send(req, res, 200, { user: { id: u.id, username: u.username, role: u.role }, twofa: status(u), logins, sessions, passkeys });
  });
  api.post("/api/users/:id/signout", (req, res) => {
    adminOnly(req);
    const u = target_(req);
    const n = db.prepare("DELETE FROM sessions WHERE user_id=? AND token<>?").run(u.id, req.sess.token).changes;
    forgetDevices(db, u.id);
    audit(db, req.sess.user.id, "user.signout_everywhere", "user", u.id, null, { sessions: n });
    send(req, res, 200, { ok: true, sessions: n });
  });
  api.post("/api/users/:id/2fa/reset", async (req, res) => {
    adminOnly(req);
    const u = target_(req);
    if (u.role === "admin") throw new HttpError(409, "admin_account", "Admin accounts have no 2FA for now");
    const before = methodsOf(db, u.id);
    tx(db, () => {
      db.prepare("DELETE FROM twofa WHERE user_id=?").run(u.id);
      db.prepare("DELETE FROM twofa_backup WHERE user_id=?").run(u.id);
      db.prepare("DELETE FROM login_challenge WHERE user_id=?").run(u.id);
      try { db.prepare("DELETE FROM passkeys WHERE user_id=?").run(u.id); } catch { /* before the migration */ } // a lost phone holds its passkey too
      db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id);
      forgetDevices(db, u.id);
      audit(db, req.sess.user.id, "user.2fa_reset", "user", u.id, { methods: before }, { methods: [] });
    });
    notify(ctx, [u.id], { title_ar: "أُعيد ضبط التحقق بخطوتين", title_en: "Your two-step sign-in was reset",
      body_ar: "أعاد مسؤول النظام ضبط التحقق بخطوتين في حسابك وأزال مفاتيح الدخول بالبصمة. اختر طريقة جديدة عند الدخول القادم.", body_en: "Admin reset the two-step sign-in of your account and removed its Face ID / fingerprint sign-in. Choose a new method at your next sign-in.", link: "#/me?sec=security" });
    const c = contactOf(db, u);
    if (c.email) await deliver(ctx, { type: "security", force: "email", lang: c.lang, name: c.name, email: c.email, ref: `user:${u.id}`,
      mail: c.lang === "en" ? { title: "Your two-step sign-in was reset", text: "Admin reset the two-step sign-in of your HR portal account (for example after a lost phone). At your next sign-in, choose a method again.\nIf you didn't ask for this, contact HR at once." }
        : { title: "أُعيد ضبط التحقق بخطوتين", text: "أعاد مسؤول النظام ضبط التحقق بخطوتين في حسابك في بوابة الموارد البشرية (مثلاً بعد فقدان الهاتف). عند الدخول القادم اختر طريقة من جديد.\nإن لم تطلب ذلك فتواصل فوراً مع الموارد البشرية." } }).catch(() => {});
    send(req, res, 200, { ok: true });
  });
}
