/* Sign-in verification (Settings › WhatsApp & E-mail › Sign-in verification, Admin): after the right password, a 6-digit
 * code goes to the person's mobile by WhatsApp (the approved Authentication template of the "otp" purpose — the same
 * template as the contract signing code: {{1}} and the copy-code button carry the code) and/or to their e-mail, as chosen
 * for the "login_otp" message type. The session opens only after the code.
 *  - Setting "login_otp": {mode: "off"|"all"|"managers", trust_days: 0|7|30}. "managers" = Manager, HR, Admin, CEO, Chairman,
 *    Accounts and anyone who approves requests. Off by default.
 *  - A code: 6 digits, valid 5 minutes, 5 tries, a new one at most every 60 seconds and 3 times per sign-in, at most 10
 *    sign-ins with a code per person an hour. Only a hash of
 *    the code is kept (table login_otp, one row per sign-in waiting for its code; rows go once used or after a day).
 *  - "Trust this device": a cookie (hr_tdev) and its hash in trusted_devices for trust_days; a password change ends them.
 *  - Someone in scope with no mobile and no e-mail on file signs in with the password and the sign-in is marked
 *    "no_contact" (HR sees it in the person's sign-ins) — nobody is locked out by a missing number.
 *  - The emergency switch: the environment variable LOGIN_OTP_OFF=1 turns it off whatever the setting says (WhatsApp and
 *    the mailbox both down and Admin locked out). */
import crypto from "node:crypto";
import { getSetting, setSetting, nowIso } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { isApprover } from "./perm.mjs";
import { deliver, channelOf } from "./messages.mjs";
import { waReady, waSendPurpose } from "./whatsapp.mjs";
import { mailReady } from "./notify.mjs";

export const OTP_MODES = ["off", "all", "managers"];
export const TRUST_DAYS = [0, 7, 30];
export const LOGIN_OTP_MINUTES = 5;
const TRIES = 5, RESEND_SEC = 60, RESENDS = 3, STARTS_PER_HOUR = 10;
// codes sent per person in the last hour (a password known to someone else can't be used to try codes, or send messages, without end)
const starts = new Map();
function counted(userId) {
  const now = Date.now(), list = (starts.get(userId) || []).filter((x) => x > now - 3600e3);
  if (list.length >= STARTS_PER_HOUR) { starts.set(userId, list); return false; }
  list.push(now); starts.set(userId, list);
  if (starts.size > 5000) for (const [k, v] of starts) if (!v.some((x) => x > now - 3600e3)) starts.delete(k);
  return true;
}
const TDEV = "hr_tdev";
const ELEVATED = ["manager", "hr", "admin", "ceo", "chairman", "accounts"];
const sha = (x) => crypto.createHash("sha256").update(String(x)).digest("hex");
const digits = (x) => String(x || "").replace(/\D/g, "");
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** The saved setting, with its defaults. */
export function loginOtpSettings(db) {
  const s = getSetting(db, "login_otp", {}) || {};
  return { mode: OTP_MODES.includes(s.mode) ? s.mode : "off", trust_days: TRUST_DAYS.includes(s.trust_days) ? s.trust_days : 30 };
}
const forcedOff = (ctx) => ["1", "true", "yes"].includes(String(ctx.env.LOGIN_OTP_OFF || "").toLowerCase());

/** Does this person need a code at sign-in? */
export function otpRequired(ctx, user) {
  if (forcedOff(ctx)) return false;
  const { mode } = loginOtpSettings(ctx.db);
  if (mode === "off") return false;
  if (mode === "all") return true;
  return ELEVATED.includes(user.role) || (!!user.employee_id && isApprover(ctx.db, user.employee_id));
}

/** Where the code can go: the mobile (WhatsApp) and the e-mail on file. */
function contactOf(db, user) {
  const e = user.employee_id ? db.prepare("SELECT name_ar, name_en, mobile, personal_phone, email, personal_email FROM employees WHERE id=?").get(user.employee_id) : null;
  const phone = e ? [e.mobile, e.personal_phone].find((p) => digits(p).length >= 8) || null : null;
  const email = e ? [e.email, e.personal_email].find((m) => EMAIL_RE.test(String(m || "").trim())) || null : null;
  const lang = user.lang === "en" ? "en" : "ar";
  const name = e ? (lang === "en" ? e.name_en || e.name_ar : e.name_ar || e.name_en) : user.username;
  return { phone, email: email ? String(email).trim() : null, lang, name };
}
/** Can a code reach them at all with the channels Admin chose and what is set up? */
function reachable(ctx, c) {
  const mode = channelOf(ctx.db, "login_otp");
  const wa = mode !== "email" && !!c.phone && waReady(ctx);
  const mail = (mode !== "whatsapp" || !wa) && !!c.email && mailReady(ctx);
  return wa || mail;
}
export const maskPhone = (p) => { const d = digits(p); return d ? `••••${d.slice(-4)}` : ""; };
export const maskEmail = (m) => { const [a, b] = String(m || "").split("@"); return b ? `${a.slice(0, 2)}•••@${b}` : ""; };

const TEXT = {
  ar: (code) => `رمز الدخول إلى بوابة الموارد البشرية: ${code}\nصالح ${LOGIN_OTP_MINUTES} دقائق. لا تشاركه مع أحد — الموارد البشرية لن تطلبه منك أبداً.`,
  en: (code) => `Your HR portal sign-in code: ${code}\nValid for ${LOGIN_OTP_MINUTES} minutes. Do not share it — HR will never ask you for it.`,
};
const TITLE = { ar: "رمز الدخول", en: "Sign-in code" };

async function sendCode(ctx, user, c, code) {
  const out = await deliver(ctx, { type: "login_otp", lang: c.lang, name: c.name, phone: c.phone, email: c.email, ref: `login:${user.id}`,
    wa: c.phone ? () => waSendPurpose(ctx, "otp", { to: c.phone, lang: c.lang, noGeneral: true, values: { code, minutes: String(LOGIN_OTP_MINUTES) } }) : null,
    mail: { title: TITLE[c.lang], text: TEXT[c.lang](code) } });
  return out.via; // "whatsapp" | "email" | "both" | null
}
const newCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, "0");
const codeHash = (id, code) => sha(`${id}:${code}`);

function readCookie(req, name) {
  const m = new RegExp(`(?:^|;\\s*)${name}=([A-Za-z0-9_-]{20,})`).exec(req.headers.cookie || "");
  return m ? m[1] : null;
}
function trusted(ctx, req, user) {
  const tok = readCookie(req, TDEV);
  if (!tok) return false;
  const r = ctx.db.prepare("SELECT user_id, expires_at FROM trusted_devices WHERE token_hash=?").get(sha(tok));
  return !!r && r.user_id === user.id && r.expires_at > Date.now();
}
function trustDevice(ctx, req, res, user, days) {
  const tok = crypto.randomBytes(32).toString("base64url"), exp = Date.now() + days * 86400e3;
  ctx.db.prepare("INSERT INTO trusted_devices(token_hash,user_id,created_at,expires_at,user_agent) VALUES(?,?,?,?,?)").run(sha(tok), user.id, nowIso(), exp, String(req.headers["user-agent"] || "").slice(0, 200));
  ctx.db.prepare("DELETE FROM trusted_devices WHERE expires_at<?").run(Date.now());
  const secure = String(req.headers["x-forwarded-proto"] || "").includes("https");
  // appended to the session cookie set by startSession
  const prev = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", [...(prev ? [].concat(prev) : []), `${TDEV}=${tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86400}${secure ? "; Secure" : ""}`]);
}
/** A password change (or reset) ends every trusted device of this person. */
export const forgetDevices = (db, userId) => db.prepare("DELETE FROM trusted_devices WHERE user_id=?").run(userId);

/** After the right password: either "go on" (method for the sign-in log) or a waiting code.
 * Returns {method} or {challenge, via, to, resendIn, minutes, trustDays}. Throws 503 when no code could be sent. */
export async function afterPassword(ctx, req, user) {
  if (!otpRequired(ctx, user)) return { method: "password" };
  if (trusted(ctx, req, user)) return { method: "trusted_device" };
  const c = contactOf(ctx.db, user);
  if (!c.phone && !c.email) return { method: "no_contact" };
  if (!reachable(ctx, c)) {
    // set up for this person, but neither WhatsApp nor the mailbox can send now: never a silent password-only sign-in
    throw new HttpError(503, "otp_unavailable", "The sign-in code can't be sent right now. Ask the administrator.");
  }
  if (!counted(user.id)) throw new HttpError(429, "otp_too_many", "Too many sign-in codes in the last hour. Try again later.");
  const { db } = ctx, id = crypto.randomBytes(32).toString("base64url"), code = newCode();
  db.prepare("DELETE FROM login_otp WHERE created_at<? OR user_id=?").run(Date.now() - 86400e3, user.id); // one waiting sign-in per person
  db.prepare("INSERT INTO login_otp(id_hash,user_id,code_hash,created_at,expires_at,sent_at,tries,resends,ip) VALUES(?,?,?,?,?,?,0,0,?)")
    .run(sha(id), user.id, codeHash(id, code), Date.now(), Date.now() + LOGIN_OTP_MINUTES * 60e3, Date.now(), String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",").pop().trim());
  const via = await sendCode(ctx, user, c, code);
  if (!via) { db.prepare("DELETE FROM login_otp WHERE id_hash=?").run(sha(id)); throw new HttpError(503, "otp_not_sent", "The sign-in code couldn't be sent. Try again in a minute, or ask the administrator."); }
  return otpReply(ctx, id, via, c);
}
const otpReply = (ctx, id, via, c) => ({ otp: true, challenge: id, via, to: { phone: via !== "email" ? maskPhone(c.phone) : "", email: via !== "whatsapp" ? maskEmail(c.email) : "" },
  minutes: LOGIN_OTP_MINUTES, resendIn: RESEND_SEC, trustDays: loginOtpSettings(ctx.db).trust_days });

function waiting(db, challenge) {
  if (typeof challenge !== "string" || !/^[A-Za-z0-9_-]{30,80}$/.test(challenge)) return null;
  return db.prepare("SELECT * FROM login_otp WHERE id_hash=?").get(sha(challenge)) || null;
}

/** /api/login/otp and /api/login/otp/resend. startSession(req,res,user,method) opens the session (server/auth.mjs). */
export function registerLoginOtp(api, ctx, { startSession, publicUser, usableUser }) {
  const { db } = ctx;
  const gone = () => new HttpError(410, "otp_expired", "This sign-in has expired. Sign in again.");

  api.post("/api/login/otp", async (req, res) => {
    const b = await readJson(req);
    const w = waiting(db, b.challenge);
    if (!w || w.expires_at < Date.now()) { if (w) db.prepare("DELETE FROM login_otp WHERE id_hash=?").run(w.id_hash); throw gone(); }
    if (w.tries >= TRIES) throw new HttpError(429, "otp_locked", "Too many wrong codes. Sign in again.");
    const code = digits(b.code);
    const want = Buffer.from(w.code_hash), got = Buffer.from(codeHash(b.challenge, code));
    if (code.length !== 6 || !crypto.timingSafeEqual(want, got)) {
      db.prepare("UPDATE login_otp SET tries=tries+1 WHERE id_hash=?").run(w.id_hash);
      const left = TRIES - w.tries - 1;
      if (left <= 0) throw new HttpError(429, "otp_locked", "Too many wrong codes. Sign in again.");
      throw Object.assign(new HttpError(400, "otp_wrong", "The code is not right"), { field: "code", extra: { left } });
    }
    db.prepare("DELETE FROM login_otp WHERE id_hash=?").run(w.id_hash);
    const user = db.prepare("SELECT * FROM users WHERE id=?").get(w.user_id);
    if (!usableUser(user)) throw gone();
    const s = loginOtpSettings(db);
    startSession(ctx, req, res, user, "otp");
    if (b.trust === true && s.trust_days > 0) trustDevice(ctx, req, res, user, s.trust_days);
    send(req, res, 200, { user: publicUser(user), mustChange: !!user.must_change });
  });

  api.post("/api/login/otp/resend", async (req, res) => {
    const b = await readJson(req);
    const w = waiting(db, b.challenge);
    if (!w || w.created_at < Date.now() - 30 * 60e3) throw gone();
    const wait = Math.ceil((w.sent_at + RESEND_SEC * 1000 - Date.now()) / 1000);
    if (wait > 0) throw Object.assign(new HttpError(429, "otp_wait", "Wait a moment before asking for a new code"), { extra: { wait } });
    if (w.resends >= RESENDS) throw new HttpError(429, "otp_resend_limit", "No more codes for this sign-in. Sign in again.");
    const user = db.prepare("SELECT * FROM users WHERE id=?").get(w.user_id);
    if (!usableUser(user)) throw gone();
    const c = contactOf(db, user), code = newCode();
    db.prepare("UPDATE login_otp SET code_hash=?, expires_at=?, sent_at=?, tries=0, resends=resends+1 WHERE id_hash=?")
      .run(codeHash(b.challenge, code), Date.now() + LOGIN_OTP_MINUTES * 60e3, Date.now(), w.id_hash);
    const via = await sendCode(ctx, user, c, code);
    if (!via) throw new HttpError(503, "otp_not_sent", "The sign-in code couldn't be sent. Try again in a minute, or ask the administrator.");
    send(req, res, 200, otpReply(ctx, b.challenge, via, c));
  });

  // Settings › WhatsApp & E-mail › Sign-in verification (Admin)
  const adminOnly = (req) => { if (req.sess.user.role !== "admin") throw new HttpError(403, "forbidden", "You do not have permission for this"); };
  const status = () => {
    const s = loginOtpSettings(db);
    const users = db.prepare("SELECT * FROM users WHERE active=1").all();
    const inScope = s.mode === "off" ? [] : users.filter((u) => otpRequired({ ...ctx, env: {} }, u));
    const noContact = inScope.filter((u) => { const c = contactOf(db, u); return !c.phone && !c.email; }).map((u) => u.username);
    return { ...s, forcedOff: forcedOff(ctx), waReady: waReady(ctx), mailReady: mailReady(ctx), channel: channelOf(db, "login_otp"), inScope: inScope.length, noContact };
  };
  api.get("/api/settings/login-otp", (req, res) => { adminOnly(req); send(req, res, 200, status()); });
  api.put("/api/settings/login-otp", async (req, res) => {
    adminOnly(req);
    const b = await readJson(req), before = loginOtpSettings(db), next = { ...before };
    if ("mode" in b) { if (!OTP_MODES.includes(b.mode)) throw Object.assign(new HttpError(400, "invalid", "Off, Everyone or Managers, HR and Admin"), { field: "mode" }); next.mode = b.mode; }
    if ("trust_days" in b) { if (!TRUST_DAYS.includes(b.trust_days)) throw Object.assign(new HttpError(400, "invalid", "0, 7 or 30 days"), { field: "trust_days" }); next.trust_days = b.trust_days; }
    for (const k of Object.keys(b)) if (!["mode", "trust_days"].includes(k)) throw Object.assign(new HttpError(400, "invalid", `unknown setting ${k}`), { field: k });
    // switching it on needs a way to send the code (WhatsApp or the HR mailbox), or Admin would be the one locked out
    if (next.mode !== "off" && !waReady(ctx) && !mailReady(ctx)) throw Object.assign(new HttpError(409, "otp_no_channel", "Set up WhatsApp or connect the HR mailbox first"), { field: "mode" });
    setSetting(db, "login_otp", next);
    audit(db, req.sess.user.id, "settings.login_otp", "settings", null, before, next);
    send(req, res, 200, status());
  });
}
