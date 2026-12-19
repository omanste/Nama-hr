/* Sign-in: the company e-mail or the staff ID + the person's own password (Admin accounts and accounts without a staff
 * record: their username, as before); designed so Microsoft (Entra ID) can be added as a second provider.
 * A provider turns credentials into a user row; sessions, roles and everything else stay the same.
 *  - One message for a wrong login or password (nothing tells whether an account exists).
 *  - 5 wrong passwords for an account → that account waits 15 minutes; 30 wrong from one network address in 15 minutes →
 *    that address waits (an office shares one address). Admin accounts are never held by the address rule.
 *  - "Remember me": the session stays open 15 days on that device (otherwise 12 hours without use, SESSION_HOURS).
 *  - A temporary password (typed or made by Admin / HR) must be changed at the first sign-in and stops working after
 *    48 hours (not for Admin accounts). Own passwords: server/pwlinks.mjs (set-password and reset links). */
import { attendanceExempt as exemptList } from "./attendance.mjs";
import crypto from "node:crypto";
import { voiceInboxCount } from "./voice.mjs";
import { nowIso, tx, getSetting } from "./db.mjs";
import { todayMuscat } from "./leave.mjs";
import { send, fail, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { isApprover, approvedDepartments, isPro, docAccess } from "./perm.mjs";
import { orgAccess } from "./orgchart.mjs";
import { checkNewPassword } from "./pw-rules.mjs";
import { normEmpNo } from "./employees.mjs";
import { deliver } from "./messages.mjs";
import { afterPassword, registerTwofa, forgetDevices, newDeviceMail, logFail } from "./twofa.mjs";
import { registerPasskeys } from "./passkeys.mjs";

const ITER = 150000;
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString("base64");
  return { salt, iter: ITER, hash: crypto.pbkdf2Sync(String(pw), Buffer.from(salt, "base64"), ITER, 32, "sha256").toString("base64") };
}
export function verifyPassword(pw, row) {
  if (!row || !row.pw_hash) return false;
  const h = crypto.pbkdf2Sync(String(pw), Buffer.from(row.pw_salt, "base64"), row.pw_iter || ITER, 32, "sha256");
  const want = Buffer.from(row.pw_hash, "base64");
  return h.length === want.length && crypto.timingSafeEqual(h, want);
}
/** One-time password: 10 characters without look-alikes (0/O, 1/l/I). */
export function tempPassword() {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  return Array.from(crypto.randomBytes(10), (b) => abc[b % abc.length]).join("");
}
/** kind (Admin › Users, the password column): own (chosen by the person) · temp (to change at the next sign-in) · none
 * (random, known to nobody, until a link is used). */
export function setPassword(db, userId, pw, mustChange, kind = mustChange ? "temp" : "own") {
  const h = hashPassword(pw);
  db.prepare("UPDATE users SET pw_hash=?,pw_salt=?,pw_iter=?,must_change=?,pw_kind=?,pw_set_at=? WHERE id=?").run(h.hash, h.salt, h.iter, mustChange ? 1 : 0, kind, nowIso(), userId);
  forgetDevices(db, userId); // a new password ends the devices trusted for two-step sign-in
}
export const TEMP_HOURS = 48;
/** A temporary password older than 48 hours no longer signs in (Admin accounts excepted). */
export const tempExpired = (u, now = Date.now()) => u.role !== "admin" && !!u.must_change && u.pw_kind === "temp" && !!u.pw_set_at && now - Date.parse(u.pw_set_at) > TEMP_HOURS * 3600e3;
const LEFT = ["resigned", "terminated", "disabled"];
/** The account a typed login points to: the username of an Admin account or of an account without a staff record; a
 * company e-mail (case-insensitive, one active employee only); or a staff ID (NAMA-7 = NAMA-007). Null when none or unclear. */
export function findLogin(db, who) {
  const w = String(who || "").trim();
  if (!w || w.length > 200) return null;
  const lw = w.toLowerCase();
  const byName = db.prepare("SELECT * FROM users WHERE lower(username)=? AND auth_provider='local'").get(lw);
  if (byName && (byName.role === "admin" || !byName.employee_id)) return byName;
  const active = `status NOT IN (${LEFT.map((x) => `'${x}'`).join(",")})`;
  let emps = [];
  if (lw.includes("@")) emps = db.prepare(`SELECT id FROM employees WHERE lower(email)=? AND ${active}`).all(lw);
  else {
    const key = normEmpNo(w).toUpperCase();
    emps = db.prepare(`SELECT id, emp_no FROM employees WHERE ${active}`).all().filter((e) => e.emp_no && normEmpNo(e.emp_no).toUpperCase() === key);
  }
  if (emps.length !== 1) return null;
  return db.prepare("SELECT * FROM users WHERE employee_id=? AND auth_provider='local'").get(emps[0].id) || null;
}

export const usable = (db, u) => {
  if (!u || !u.active) return false;
  if (!u.employee_id) return true;
  const e = db.prepare("SELECT status, contract_end FROM employees WHERE id=?").get(u.employee_id);
  if (!e || ["resigned", "terminated", "disabled"].includes(e.status)) return false;
  // a consultant's access ends with their contract (the day after the contract end date)
  if (u.role === "consultant" && e.contract_end && todayMuscat() > e.contract_end) return false;
  return true;
};

const DUMMY = (() => { const h = hashPassword(crypto.randomBytes(12).toString("hex")); return { pw_hash: h.hash, pw_salt: h.salt, pw_iter: h.iter }; })();

export const providers = {
  local: {
    id: "local",
    login(db, { username, password }) {
      const u = findLogin(db, username);
      if (!u) { verifyPassword(password, DUMMY); return null; } // same work for unknown names, so timing doesn't reveal them
      return usable(db, u) && verifyPassword(password, u) ? u : null;
    },
  },
  // microsoft: { id:"microsoft", startLogin(req,res), finishLogin(req) → {externalId,email} } — phase 2
};

export function ensureAdmin(db, env) {
  if (db.prepare("SELECT count(*) n FROM users").get().n > 0) return;
  if (!env.ADMIN_USERNAME || !env.ADMIN_PASSWORD) {
    console.warn("No users yet. Set ADMIN_USERNAME and ADMIN_PASSWORD in the environment and restart to create the first admin.");
    return;
  }
  const h = hashPassword(env.ADMIN_PASSWORD);
  db.prepare("INSERT INTO users(username,role,pw_hash,pw_salt,pw_iter,must_change,created_at,pw_kind,pw_set_at) VALUES(?,?,?,?,?,1,?,'temp',?)")
    .run(env.ADMIN_USERNAME.trim(), "admin", h.hash, h.salt, h.iter, nowIso(), nowIso());
  console.log(`Created first admin "${env.ADMIN_USERNAME}" — change the password at first sign-in.`);
}

const COOKIE = "hr_sid";
export function getSession(ctx, req) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{20,})`).exec(req.headers.cookie || "");
  if (!m) return null;
  const { db } = ctx;
  const s = db.prepare("SELECT * FROM sessions WHERE token=?").get(m[1]);
  if (!s) return null;
  // "Remember me": 15 days from the sign-in; otherwise 12 hours without use
  if (s.max_ms ? Date.now() - s.created_at > s.max_ms : Date.now() - s.last_seen_at > ctx.sessionMs) { db.prepare("DELETE FROM sessions WHERE token=?").run(s.token); return null; }
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(s.user_id);
  if (!usable(db, user)) { db.prepare("DELETE FROM sessions WHERE user_id=?").run(s.user_id); return null; }
  if (Date.now() - s.last_seen_at > 60e3) db.prepare("UPDATE sessions SET last_seen_at=? WHERE token=?").run(Date.now(), s.token);
  const employee = user.employee_id ? db.prepare("SELECT * FROM employees WHERE id=?").get(user.employee_id) : null;
  return { token: s.token, user, employee, isApprover: isApprover(db, employee && employee.id) };
}

function cookie(req, token, maxAgeSec) {
  const secure = String(req.headers["x-forwarded-proto"] || "").includes("https");
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

export const publicUser = (u) => ({ id: u.id, username: u.username, role: u.role, lang: u.lang, mustChange: !!u.must_change, employeeId: u.employee_id });

const PUBLIC = new Set(["/api/health", "/api/login", "/api/login-options", "/api/activate", "/api/activate/check", "/api/ms/callback", "/api/careers", "/api/careers/logo",
  "/api/password/forgot", "/api/password/link", "/api/password/link/check",
  "/api/login/2fa", "/api/login/2fa/send", "/api/login/2fa/setup", "/api/login/2fa/setup/confirm", "/api/login/passkey/options", "/api/login/passkey"]);
export const REMEMBER_DAYS = 15;

/** The password rule (server/pw-rules.mjs): 10+ characters, not the person's e-mail / staff ID / name, not a common one. */
export { checkNewPassword };
/** The rule for this account. Admin-role accounts keep today's rule (8+ characters) so nothing here can lock Admin out. */
export function checkPasswordFor(db, user, next) {
  if (user && user.role === "admin") {
    if (typeof next !== "string" || next.length < 8 || next.length > 200) throw Object.assign(new HttpError(400, "weak_password", "The password must be at least 8 characters"), { field: "password" });
    return;
  }
  checkNewPassword(next, whoOf(db, user));
}
/** What a new password must not be, for this account. */
export function whoOf(db, user) {
  const e = user && user.employee_id ? db.prepare("SELECT email, emp_no, name_ar, name_en FROM employees WHERE id=?").get(user.employee_id) : null;
  return { ...(e || {}), username: user ? user.username : null };
}
/** "Your password was changed" to the person's company e-mail (none: nothing is sent). */
export async function passwordChangedMail(ctx, user) {
  const e = user && user.employee_id ? ctx.db.prepare("SELECT email, name_ar, name_en FROM employees WHERE id=?").get(user.employee_id) : null;
  if (!e || !e.email) return null;
  const L = user.lang === "en" ? "en" : "ar";
  const when = new Date().toLocaleString(L === "en" ? "en-GB" : "ar-OM", { timeZone: "Asia/Muscat", dateStyle: "medium", timeStyle: "short" });
  try {
    return await deliver(ctx, { type: "password", lang: L, name: L === "en" ? e.name_en || e.name_ar : e.name_ar || e.name_en, email: e.email, force: "email", ref: `user:${user.id}`,
      mail: L === "en"
        ? { title: "Your password was changed", text: `The password of your Nama HR account was changed (${when}, Muscat time).\nIf this wasn't you, contact HR or Admin at once.` }
        : { title: "تم تغيير كلمة المرور", text: `تم تغيير كلمة مرور حسابك في بوابة الموارد البشرية (${when} بتوقيت مسقط).\nإن لم تكن أنت فتواصل فوراً مع الموارد البشرية أو مسؤول النظام.` } });
  } catch (err) { console.error(`password changed mail: ${err.message}`); return null; }
}
// behind Dokploy/Traefik the proxy appends the real client address last; earlier entries can be forged
export const ipOf = (req) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",").pop().trim();
/** Sign this person in (a new session, the cookie, the sign-in log) — /api/login and the activation link. */
/** remember: "Remember me" — the session stays 15 days from now on this device. */
export function startSession(ctx, req, res, user, method = "password", { remember = false } = {}) {
  const { db } = ctx;
  const token = crypto.randomBytes(32).toString("base64url");
  const maxMs = remember ? REMEMBER_DAYS * 864e5 : null;
  db.prepare("INSERT INTO sessions(token,user_id,created_at,last_seen_at,ip,ua,max_ms) VALUES(?,?,?,?,?,?,?)")
    .run(token, user.id, Date.now(), Date.now(), ipOf(req), String(req.headers["user-agent"] || "").slice(0, 200), maxMs);
  db.prepare("UPDATE users SET last_login_at=? WHERE id=?").run(nowIso(), user.id);
  // every sign-in is logged (time, network address, device); the browser adds its location right after (/api/me/login-location)
  // a new device: the person is e-mailed (checked before this sign-in is logged)
  const job = newDeviceMail(ctx, req, user).catch(() => {});
  if (ctx.waJobs) ctx.waJobs.push(job);
  db.prepare("INSERT INTO login_log(user_id,employee_id,at,ip,user_agent,method) VALUES(?,?,?,?,?,?)").run(user.id, user.employee_id || null, nowIso(), ipOf(req), String(req.headers["user-agent"] || "").slice(0, 200), method);
  db.prepare("DELETE FROM sessions WHERE (max_ms IS NULL AND last_seen_at<?) OR (max_ms IS NOT NULL AND created_at+max_ms<?)").run(Date.now() - ctx.sessionMs, Date.now());
  res.setHeader("Set-Cookie", cookie(req, token, Math.round((maxMs || ctx.sessionMs) / 1000)));
}
const ALLOWED_WHILE_MUST_CHANGE = new Set(["/api/me", "/api/me/password", "/api/me/lang", "/api/me/login-location", "/api/logout"]);

export function registerAuth(api, ctx) {
  const { db, env } = ctx;
  ctx.sessionMs = Number(env.SESSION_HOURS || 12) * 3600e3;
  ensureAdmin(db, env);
  // the staff name list and the shared password of the dev version are gone: everyone signs in with their own password
  api.get("/api/login-options", (req, res) => send(req, res, 200, { devStaffList: false }));

  ctx.guard = (req, res, pathname) => {
    // the candidate signing a contract (a link and a code, no login), the public contract verification and the public
    // job application (a vacancy's link)
    if (PUBLIC.has(pathname) || pathname.startsWith("/api/sign/") || pathname === "/api/verify/hash" || pathname.startsWith("/api/apply/")) return true;
    const sess = getSession(ctx, req);
    if (!sess) { fail(req, res, 401, "unauthorized", "Please sign in"); return false; }
    if (sess.user.must_change && !ALLOWED_WHILE_MUST_CHANGE.has(pathname)) { fail(req, res, 403, "must_change_password", "Choose a new password first"); return false; }
    req.sess = sess;
    return true;
  };

  // wrong passwords: per account (5 → 15 minutes) and per network address (30 in 15 minutes → 15 minutes; not for Admin accounts)
  const fails = new Map();
  const ACCOUNT_MAX = 5, IP_MAX = 30, HOLD_MS = 15 * 60e3;
  const held = (key, max) => { const f = fails.get(key); return !!f && f.n >= max && f.until > Date.now(); };
  const count = (key) => { const f = fails.get(key); const g = f && f.until > Date.now() ? f : { n: 0 }; g.n++; g.until = Date.now() + HOLD_MS; fails.set(key, g); };
  ctx.loginFails = fails; // tests
  registerTwofa(api, ctx, { startSession, publicUser, usableUser: (u) => usable(db, u) });
  registerPasskeys(api, ctx, { startSession, publicUser, usableUser: (u) => usable(db, u) });
  api.post("/api/login", async (req, res) => {
    const body = await readJson(req);
    const typed = String(body.username || body.login || "").trim();
    if (fails.size > 5000) for (const [k, v] of fails) if (v.until < Date.now()) fails.delete(k);
    const target = findLogin(db, typed);
    const acct = target ? `u:${target.id}` : `t:${typed.toLowerCase()}`, ip = `ip:${ipOf(req)}`;
    const isAdmin = !!target && target.role === "admin";
    if (held(acct, ACCOUNT_MAX) || (!isAdmin && held(ip, IP_MAX))) { if (target) logFail(db, req, target, "locked"); return fail(req, res, 429, "locked", "Too many attempts. Try again in 15 minutes."); }
    const user = providers.local.login(db, { username: typed, password: body.password });
    if (!user) {
      count(acct); count(ip);
      if (target) logFail(db, req, target, "bad_password");
      return fail(req, res, 401, "bad_credentials", "Wrong e-mail, staff ID or password");
    }
    fails.delete(acct);
    // the right password, but a temporary one older than 48 hours: Admin or HR gives a new one
    if (tempExpired(user)) return fail(req, res, 403, "temp_expired", "This temporary password has expired — ask HR or Admin for a new one");
    // two-step sign-in (server/twofa.mjs): the code screen, or setting a method up, before the session opens
    const next = await afterPassword(ctx, req, user, { remember: !!body.remember });
    if (next.reply) return send(req, res, 200, next.reply);
    startSession(ctx, req, res, user, next.method, { remember: !!body.remember });
    send(req, res, 200, { user: publicUser(user), mustChange: !!user.must_change });
  });

  // the location of this sign-in (sent by the browser right after it, if the person allows it): onto the latest sign-in of the last 15 minutes
  api.post("/api/me/login-location", async (req, res) => {
    const b = await readJson(req);
    const lat = Number(b.lat), lng = Number(b.lng), acc = Number(b.acc);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw Object.assign(new HttpError(400, "invalid", "A valid location is needed"), { field: "lat" });
    const row = db.prepare("SELECT id FROM login_log WHERE user_id=? AND located_at IS NULL AND at>=? ORDER BY id DESC LIMIT 1").get(req.sess.user.id, new Date(Date.now() - 15 * 60e3).toISOString());
    if (row) db.prepare("UPDATE login_log SET lat=?, lng=?, accuracy_m=?, located_at=? WHERE id=?").run(lat, lng, Number.isFinite(acc) ? Math.round(acc) : null, nowIso(), row.id);
    send(req, res, 200, { ok: !!row });
  });
  // a person's recent sign-ins (time, device, network address, location) — HR and Admin
  api.get("/api/employees/:id/logins", (req, res) => {
    if (!["hr", "admin"].includes(req.sess.user.role)) throw new HttpError(403, "forbidden", "You do not have permission for this");
    const items = db.prepare("SELECT at, ip, user_agent, lat, lng, accuracy_m FROM login_log WHERE employee_id=? ORDER BY id DESC LIMIT 30").all(Number(req.params.id));
    send(req, res, 200, { items });
  });

  api.post("/api/logout", (req, res) => {
    db.prepare("DELETE FROM sessions WHERE token=?").run(req.sess.token);
    res.setHeader("Set-Cookie", cookie(req, "", 0));
    send(req, res, 200, { ok: true });
  });

  api.get("/api/me", (req, res) => {
    const s = req.sess;
    const today = ctx.today(), own = s.employee ? s.employee.id : -1;
    const pendingApprovals = s.user.role === "admin"
      ? db.prepare("SELECT count(*) n FROM leave_requests WHERE status='pending' AND employee_id<>?").get(own).n
      : db.prepare(`SELECT count(*) n FROM leave_requests WHERE status='pending' AND employee_id<>? AND (approver_user_id=? OR alt_approver_user_id=?
          OR approver_user_id IN (SELECT approver_user_id FROM approver_cover WHERE deputy_user_id=? AND start_date<=? AND end_date>=?)
          ${s.user.role === "hr" ? "OR route_reason='hr_final'" : ""})`).get(own, s.user.id, s.user.id, s.user.id, today, today).n;
    // check-ins outside the work sites waiting for this person (their team; HR/Admin: everyone's), counted with approvals
    const myDepts = s.employee ? approvedDepartments(db, s.employee.id) : [];
    const pendingCheckins = db.prepare(`SELECT count(*) n FROM att_checkins c JOIN employees e ON e.id=c.employee_id WHERE (c.approval='pending' OR c.flag_status='open') AND c.employee_id<>?
      ${["hr", "admin"].includes(s.user.role) ? "" : `AND (e.manager_employee_id=? ${myDepts.length ? `OR e.department_id IN (${myDepts.join(",")})` : ""} ${["ceo", "chairman"].includes(s.user.role) ? `OR e.reports_to_top IN ('${s.user.role}','both')` : ""})`}`)
      .get(...(["hr", "admin"].includes(s.user.role) ? [own] : [own, own])).n
      // and the day's location updates outside the office (they join the same day card)
      + db.prepare(`SELECT count(*) n FROM att_locations c JOIN employees e ON e.id=c.employee_id WHERE c.approval='pending' AND c.employee_id<>?
      ${["hr", "admin"].includes(s.user.role) ? "" : `AND (e.manager_employee_id=? ${myDepts.length ? `OR e.department_id IN (${myDepts.join(",")})` : ""} ${["ceo", "chairman"].includes(s.user.role) ? `OR e.reports_to_top IN ('${s.user.role}','both')` : ""})`}`)
      .get(...(["hr", "admin"].includes(s.user.role) ? [own] : [own, own])).n;
    const pendingCapReviews = ["hr", "admin"].includes(s.user.role) ? db.prepare("SELECT count(*) n FROM cap_reviews WHERE status='pending'").get().n : 0;
    // HR: sick leave waiting for HR to verify the certificate (every other request is final at the manager)
    const pendingHr = ["hr", "admin"].includes(s.user.role) ? db.prepare("SELECT count(*) n FROM leave_requests WHERE status='pending' AND route_reason='hr_final' AND type='sick'").get().n : 0;
    // a manager sees their team's attendance: department approver, or someone's direct manager
    const hasTeam = !!s.employee && (s.isApprover || !!db.prepare("SELECT 1 FROM employees WHERE manager_employee_id=? AND status IN ('active','on_leave')").get(s.employee.id));
    const pendingProfileChanges = ["hr", "admin"].includes(s.user.role) ? db.prepare("SELECT count(*) n FROM profile_changes WHERE status='pending' AND source<>'onboarding' AND employee_id<>?").get(s.employee ? s.employee.id : -1).n : 0;
    // top management: the Chairman has no leave here; neither he nor the CEO is under the fingerprint policy
    const top = [getSetting(db, "managers_approver_employee_id", null), getSetting(db, "chairman_employee_id", null)].filter(Boolean).map(Number);
    const noLeave = s.user.role === "chairman" || (!!s.employee && Number(getSetting(db, "chairman_employee_id", null)) === s.employee.id);
    // …and anyone whose Shift is "Exempt from attendance" (HR / Admin set it)
    const attendanceExempt = !!s.employee && (top.includes(s.employee.id) || exemptList(db, today).includes(s.employee.id));
    // a new person completing their own profile (paperless onboarding): the banner on every page until it is submitted
    const ob = s.employee ? db.prepare("SELECT state, note FROM onboarding WHERE employee_id=?").get(s.employee.id) : null;
    const pendingOnboarding = ["hr", "admin"].includes(s.user.role) ? db.prepare("SELECT count(*) n FROM onboarding WHERE state='submitted' AND employee_id<>?").get(own).n : 0;
    const law = ctx.lawSummary ? ctx.lawSummary(s) : null; // laws & regulations: who sees the alerts, and how many wait for this person
    send(req, res, 200, { onboarding: ob ? { state: ob.state, note: ob.state === "returned" ? ob.note : null } : null, pendingOnboarding, user: publicUser(s.user), employee: s.employee, isApprover: s.isApprover, pro: isPro(s), docs: docAccess(s), pendingApprovals: pendingApprovals + pendingCheckins + (law ? law.mine : 0), pendingCheckins, law, pendingCapReviews, pendingHr, pendingProfileChanges, hasTeam, voiceInbox: voiceInboxCount(db, s), env: ctx.appEnv, noLeave, attendanceExempt, orgChart: orgAccess(db, s), recruitment: ctx.recruitmentSummary ? ctx.recruitmentSummary(s) : null,
      comp_on: getSetting(db, "comp_enabled", false) === true }); // compensation choices on (Settings › Business trips & compensation)
  });

  api.post("/api/me/password", async (req, res) => {
    const { current, next } = await readJson(req);
    if (!verifyPassword(current, req.sess.user)) throw new HttpError(403, "wrong_password", "Current password is wrong");
    checkPasswordFor(db, req.sess.user, next);
    if (next === current) throw new HttpError(400, "same_password", "Choose a different password");
    tx(db, () => {
      setPassword(db, req.sess.user.id, next, false);
      db.prepare("DELETE FROM sessions WHERE user_id=? AND token<>?").run(req.sess.user.id, req.sess.token);
      audit(db, req.sess.user.id, "password.change", "user", req.sess.user.id);
    });
    await passwordChangedMail(ctx, req.sess.user); // "Your password was changed" to the company e-mail
    send(req, res, 200, { ok: true });
  });

  api.put("/api/me/lang", async (req, res) => {
    const { lang } = await readJson(req);
    if (lang !== "ar" && lang !== "en") throw new HttpError(400, "invalid", "lang must be ar or en");
    db.prepare("UPDATE users SET lang=? WHERE id=?").run(lang, req.sess.user.id);
    send(req, res, 200, { ok: true });
  });
}
