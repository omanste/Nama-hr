/* Passkeys for signing in (secure sign-in, phase 3): Face ID, fingerprint or Windows Hello in place of the password and the
 * two-step code. The device checks its owner and signs a challenge; the portal keeps only the public key — no face or
 * fingerprint ever leaves the device. A passkey counts as the password and the second step together.
 *   - offered after a sign-in ("Enable Face ID / fingerprint on this device"), and in My profile › Security
 *   - the sign-in page has "Sign in with Face ID / fingerprint"; on a computer "Use your phone" shows the phone QR (hybrid)
 *   - My profile › Security lists them with Remove; Admin sees and removes them in Users › Security (audited, the person is told)
 *   - Admin-role accounts don't get one (they sign in as before); a person who must change the password signs in with it
 * Separate from the check-in phones (server/webauthn.mjs, webauthn_creds): check-in is unchanged. The sign-in key is tied to
 * the portal's own address (not the parent name the check-in key uses), so the two never mix in the phone's list. */
import crypto from "node:crypto";
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from "@simplewebauthn/server";
import { nowIso } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { notify } from "./notify.mjs";
import { deliver } from "./messages.mjs";
import { contactOf, deviceName, logFail } from "./twofa.mjs";

const CHALLENGE_MS = 5 * 60e3;
const ipOf = (req) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",").pop().trim();
const b64u = (buf) => Buffer.from(buf).toString("base64url");
/** Who may have a sign-in passkey: staff with a local account (not Admin-role accounts, not Microsoft sign-in). */
export const passkeyAllowed = (user) => !!user && user.role !== "admin" && (user.auth_provider || "local") === "local";

/** The portal's own address (PASSKEY_RP_ID overrides it) and the origin the browser reports. */
function rp(ctx, req) {
  const host = String(req.headers.host || "localhost").replace(/:\d+$/, "");
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() || (/^(localhost|127\.0\.0\.1)$/.test(host) ? "http" : "https");
  return { id: ctx.env.PASSKEY_RP_ID || host, origin: `${proto}://${req.headers.host}` };
}
export const passkeysOf = (db, userId) => { try { return db.prepare("SELECT * FROM passkeys WHERE user_id=? ORDER BY id").all(userId); } catch { return []; } };
export const passkeyList = (rows) => rows.map((r) => ({ id: r.id, device: r.device_name, created_at: r.created_at, last_used_at: r.last_used_at, synced: !!r.backed_up }));

/** Tell the person (in the portal and by e-mail) that a passkey was added or removed. */
async function tell(ctx, user, kind, device, byAdmin = false) {
  const T = {
    add: { ar: ["أُضيف دخول بالبصمة / Face ID", `أُضيف مفتاح دخول (${device}) إلى حسابك. إن لم تكن أنت فاحذفه من «ملفي» ← «الأمان» وغيّر كلمة المرور وأبلغ الموارد البشرية.`],
      en: ["Face ID / fingerprint sign-in added", `A sign-in passkey (${device}) was added to your account. If this wasn't you, remove it in My profile › Security, change your password and tell HR.`] },
    remove: { ar: ["أُزيل دخول بالبصمة / Face ID", `${byAdmin ? "أزال مسؤول النظام" : "أُزيل"} مفتاح الدخول (${device}) من حسابك. يمكنك إضافته من جديد من «ملفي» ← «الأمان».`],
      en: ["Face ID / fingerprint sign-in removed", `${byAdmin ? "Admin removed" : "Removed:"} the sign-in passkey (${device}) of your account. You can add it again in My profile › Security.`] },
  }[kind];
  notify(ctx, [user.id], { title_ar: T.ar[0], title_en: T.en[0], body_ar: T.ar[1], body_en: T.en[1], link: "#/me?sec=security" });
  const c = contactOf(ctx.db, user);
  if (!c.email) return;
  const [title, text] = T[c.lang];
  await deliver(ctx, { type: "security", force: "email", lang: c.lang, name: c.name, email: c.email, ref: `user:${user.id}`, mail: { title, text } })
    .catch((e) => console.error(`passkey mail: ${e.message}`));
}

export function registerPasskeys(api, ctx, { startSession, publicUser, usableUser }) {
  const { db } = ctx;
  const regs = new Map();   // session token → { challenge, at }
  const logins = new Map(); // challenge id → { challenge, at, ip }
  const perIp = new Map();  // ip → { n, until } — sign-in starts, 60 in 15 minutes
  const sweep = () => { const now = Date.now(); for (const [k, v] of logins) if (now - v.at > CHALLENGE_MS) logins.delete(k); for (const [k, v] of perIp) if (v.until < now) perIp.delete(k); };
  const job = (p) => { if (ctx.waJobs) ctx.waJobs.push(p); return p; };

  // ---- my passkeys ----
  api.get("/api/me/passkeys", (req, res) => send(req, res, 200, { allowed: passkeyAllowed(req.sess.user), items: passkeyList(passkeysOf(db, req.sess.user.id)) }));
  api.post("/api/me/passkeys/options", async (req, res) => {
    const u = req.sess.user, { id } = rp(ctx, req);
    if (!passkeyAllowed(u)) throw new HttpError(409, "admin_account", "Admin accounts sign in with the password");
    const e = req.sess.employee;
    const opts = await generateRegistrationOptions({
      rpName: "Nama HR", rpID: id, userName: (e && e.email) || u.username, userDisplayName: (e && (e.name_en || e.name_ar)) || u.username,
      userID: new TextEncoder().encode(`nama-signin-${u.id}`), attestationType: "none", timeout: 120000,
      excludeCredentials: passkeysOf(db, u.id).map((c) => ({ id: c.cred_id, transports: c.transports ? JSON.parse(c.transports) : undefined })),
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "required" },
    });
    regs.set(req.sess.token, { challenge: opts.challenge, at: Date.now() });
    send(req, res, 200, opts);
  });
  api.post("/api/me/passkeys", async (req, res) => {
    const u = req.sess.user, { id, origin } = rp(ctx, req);
    if (!passkeyAllowed(u)) throw new HttpError(409, "admin_account", "Admin accounts sign in with the password");
    const body = await readJson(req);
    const c = regs.get(req.sess.token); regs.delete(req.sess.token);
    if (!c || Date.now() - c.at > CHALLENGE_MS) throw new HttpError(400, "expired", "That took too long — try again");
    let v;
    try { v = await verifyRegistrationResponse({ response: body, expectedChallenge: c.challenge, expectedOrigin: origin, expectedRPID: id, requireUserVerification: true }); }
    catch (e) { throw new HttpError(400, "not_verified", `This device couldn't be added: ${e.message}`); }
    if (!v.verified || !v.registrationInfo) throw new HttpError(400, "not_verified", "This device couldn't be added");
    const { credential, credentialBackedUp } = v.registrationInfo;
    if (db.prepare("SELECT 1 FROM passkeys WHERE cred_id=?").get(credential.id)) throw new HttpError(409, "exists", "This device is already added");
    const name = deviceName(req.headers["user-agent"]);
    db.prepare("INSERT INTO passkeys(user_id,cred_id,public_key,counter,transports,rp_id,device_name,backed_up,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(u.id, credential.id, b64u(credential.publicKey), credential.counter || 0, JSON.stringify(credential.transports || []), id, name, credentialBackedUp ? 1 : 0, nowIso());
    audit(db, u.id, "passkey.add", "user", u.id, null, { device: name });
    await job(tell(ctx, u, "add", name));
    send(req, res, 201, { items: passkeyList(passkeysOf(db, u.id)) });
  });
  api.delete("/api/me/passkeys/:id", async (req, res) => {
    const u = req.sess.user;
    const c = db.prepare("SELECT * FROM passkeys WHERE id=? AND user_id=?").get(Number(req.params.id), u.id);
    if (!c) throw new HttpError(404, "not_found", "Not found");
    db.prepare("DELETE FROM passkeys WHERE id=?").run(c.id);
    audit(db, u.id, "passkey.remove", "user", u.id, { device: c.device_name, created_at: c.created_at }, null);
    send(req, res, 200, { items: passkeyList(passkeysOf(db, u.id)) });
  });

  // ---- Admin: remove a person's passkey (a lost phone) ----
  api.delete("/api/users/:id/passkeys/:pid", async (req, res) => {
    if (req.sess.user.role !== "admin") throw new HttpError(403, "forbidden", "Only the system admin can do this");
    const u = db.prepare("SELECT * FROM users WHERE id=?").get(Number(req.params.id));
    const c = u && db.prepare("SELECT * FROM passkeys WHERE id=? AND user_id=?").get(Number(req.params.pid), u.id);
    if (!c) throw new HttpError(404, "not_found", "Not found");
    db.prepare("DELETE FROM passkeys WHERE id=?").run(c.id);
    audit(db, req.sess.user.id, "passkey.remove", "user", u.id, { device: c.device_name, created_at: c.created_at }, null);
    await job(tell(ctx, u, "remove", c.device_name, true));
    send(req, res, 200, { items: passkeyList(passkeysOf(db, u.id)) });
  });

  // ---- sign in with a passkey (no session yet) ----
  api.post("/api/login/passkey/options", async (req, res) => {
    const b = await readJson(req).catch(() => ({}));
    sweep();
    const ip = ipOf(req), f = perIp.get(ip) || { n: 0, until: Date.now() + 15 * 60e3 };
    if (++f.n > 60) throw new HttpError(429, "locked", "Too many attempts. Try again in 15 minutes.");
    perIp.set(ip, f);
    if (logins.size > 5000) throw new HttpError(429, "busy", "Try again in a minute");
    const { id } = rp(ctx, req);
    const opts = await generateAuthenticationOptions({ rpID: id, userVerification: "required", timeout: 120000, allowCredentials: [] });
    if (b && b.hybrid) opts.hints = ["hybrid"]; // on a computer: straight to "use a phone" (the QR)
    const cid = crypto.randomBytes(18).toString("base64url");
    logins.set(cid, { challenge: opts.challenge, at: Date.now(), ip });
    send(req, res, 200, { challengeId: cid, options: opts });
  });
  api.post("/api/login/passkey", async (req, res) => {
    const b = await readJson(req);
    const w = logins.get(String(b.challengeId || "")); logins.delete(String(b.challengeId || ""));
    if (!w || Date.now() - w.at > CHALLENGE_MS) throw new HttpError(400, "signin_expired", "That took too long — try again");
    const r = b.response || {};
    const c = db.prepare("SELECT * FROM passkeys WHERE cred_id=?").get(String(r.id || ""));
    if (!c) throw new HttpError(400, "passkey_unknown", "This passkey isn't on any account — sign in with your password, then add Face ID / fingerprint");
    const user = db.prepare("SELECT * FROM users WHERE id=?").get(c.user_id);
    if (!usableUser(user)) throw new HttpError(403, "account_disabled", "This account is not active");
    if (!passkeyAllowed(user)) throw new HttpError(409, "use_password", "Sign in with your password");
    // the key must answer for this account (the user handle it was made with)
    const handle = r.response && r.response.userHandle ? Buffer.from(r.response.userHandle, "base64url").toString() : null;
    if (handle && handle !== `nama-signin-${user.id}`) { logFail(db, req, user, "bad_passkey", "passkey"); throw new HttpError(403, "not_verified", "Face / fingerprint check failed"); }
    const { id, origin } = rp(ctx, req);
    let v;
    try {
      v = await verifyAuthenticationResponse({ response: r, expectedChallenge: w.challenge, expectedOrigin: origin, expectedRPID: c.rp_id || id, requireUserVerification: true,
        credential: { id: c.cred_id, publicKey: Buffer.from(c.public_key, "base64url"), counter: c.counter, transports: c.transports ? JSON.parse(c.transports) : undefined } });
    } catch { v = null; }
    if (!v || !v.verified) { logFail(db, req, user, "bad_passkey", "passkey"); throw new HttpError(403, "not_verified", "Face / fingerprint check failed"); }
    if (user.must_change) throw new HttpError(409, "use_password", "Sign in with your password: a new password is needed first");
    db.prepare("UPDATE passkeys SET counter=?, last_used_at=? WHERE id=?").run(v.authenticationInfo.newCounter, nowIso(), c.id);
    startSession(ctx, req, res, user, "passkey", { remember: !!b.remember });
    send(req, res, 200, { user: publicUser(user), mustChange: false });
  });
}
