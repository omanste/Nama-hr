// Two-step sign-in (phase 2): required for staff, never for Admin accounts; set up at the first sign-in; codes from an
// authenticator app, e-mail (WhatsApp when set up) or a backup code; 5 tries; resend after 60 s; trust this device
// 15 days (ended by a password change); My profile › Security; Admin: history, sessions, sign out everywhere, reset 2FA;
// a new-device e-mail; codes are never stored or logged.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, client, adminClient, makePerson, login } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";
import { totpCode } from "../server/twofa.mjs";

let t, admin, mails = [], rana, sami;
const PW = (p) => "Passw0rd!" + p.emp.id;
const lastCode = (userId) => [...t.app.ctx.sentCodes].reverse().find((c) => c.userId === userId).code;
const secretOf = (r) => r.data.secret.replace(/\s/g, "");
before(async () => {
  setTransport(async (m) => { mails.push(m); });
  t = await boot({ TWOFA_OFF: "0" });
  admin = await adminClient(t.base);
  // makePerson signs in to change the first password: with 2FA on, that sign-in stops at "set up" (no session) — so the
  // people are made, then their passwords are set directly
  for (const [k, f] of [["rana", { emp_no: "R-1", name_ar: "رنا", name_en: "Rana Demo", email: "rana.demo@nama.example", mobile: "+96890001111" }], ["sami", { emp_no: "R-2", name_ar: "سامي", name_en: "Sami Demo", mobile: "+96890002222" }]]) {
    const e = (await admin.post("/api/employees", { ...f, join_date: "2024-01-01" })).data.employee;
    const u = (await admin.post("/api/users", { username: e.emp_no.toLowerCase(), role: "staff", employee_id: e.id })).data.user;
    await admin.post(`/api/users/${u.id}/reset`, { password: "Passw0rd!" + e.id, must_change: false });
    const p = { emp: e, user: u };
    if (k === "rana") rana = p; else sami = p;
  }
});
after(async () => { setTransport(null); await t.close(); });

test("Admin signs in exactly as before: no second step", async () => {
  const r = await client(t.base).post("/api/login", { username: "admin", password: "NewAdmin#2026" });
  assert.equal(r.status, 200); assert.ok(r.data.user); assert.equal(r.data.twofa, undefined);
});

test("first sign-in: no session until a method is set up; the authenticator app, then 10 backup codes once", async () => {
  const c = client(t.base);
  const r = await c.post("/api/login", { login: "rana.demo@nama.example", password: PW(rana) });
  assert.equal(r.status, 200); assert.equal(r.data.twofa, "setup"); assert.equal(r.data.user, undefined);
  assert.equal(r.headers.get("set-cookie"), null, "no session yet");
  assert.equal((await c.get("/api/me")).status, 401);
  const opts = Object.fromEntries(r.data.options.map((o) => [o.method, o.usable]));
  assert.deepEqual(opts, { totp: true, whatsapp: false, email: true }); // WhatsApp isn't set up in the test portal
  const s = await c.post("/api/login/2fa/setup", { challenge: r.data.challenge, method: "totp" });
  assert.equal(s.status, 200); assert.match(s.data.qr, /^data:image\/png;base64,/); assert.match(s.data.uri, /^otpauth:\/\/totp\//);
  const secret = secretOf(s);
  assert.ok(!JSON.stringify(t.db.prepare("SELECT * FROM twofa").all()).includes(secret), "the secret is sealed");
  assert.equal((await c.post("/api/login/2fa/setup/confirm", { challenge: r.data.challenge, code: "000000" })).status, 400);
  const ok = await c.post("/api/login/2fa/setup/confirm", { challenge: r.data.challenge, code: totpCode(secret) });
  assert.equal(ok.status, 200); assert.equal(ok.data.backupCodes.length, 10);
  assert.equal((await c.get("/api/me")).status, 200);
  rana.secret = secret; rana.backup = ok.data.backupCodes;
  assert.equal(t.db.prepare("SELECT method FROM login_log WHERE user_id=? ORDER BY id DESC LIMIT 1").get(rana.user.id).method, "2fa_totp");
});

test("the code screen: the app code; 5 wrong codes end the sign-in; a backup code works once", async () => {
  const c = client(t.base);
  let r = await c.post("/api/login", { login: "R-1", password: PW(rana) });
  assert.equal(r.data.twofa, "code"); assert.equal(r.data.method, "totp"); assert.equal(r.data.sent, false);
  assert.equal((await c.post("/api/login/2fa", { challenge: r.data.challenge, code: totpCode(rana.secret) })).status, 200);
  r = await client(t.base).post("/api/login", { login: "R-1", password: PW(rana) });
  for (let i = 0; i < 4; i++) assert.equal((await client(t.base).post("/api/login/2fa", { challenge: r.data.challenge, code: "123456" })).data.error, "code_wrong");
  assert.equal((await client(t.base).post("/api/login/2fa", { challenge: r.data.challenge, code: "123456" })).status, 429);
  assert.equal((await client(t.base).post("/api/login/2fa", { challenge: r.data.challenge, code: totpCode(rana.secret) })).status, 410, "the sign-in is over");
  assert.ok(t.db.prepare("SELECT count(*) n FROM login_log WHERE user_id=? AND ok=0 AND reason='bad_code'").get(rana.user.id).n >= 5);
  r = await client(t.base).post("/api/login", { login: "R-1", password: PW(rana) });
  const b = await client(t.base).post("/api/login/2fa", { challenge: r.data.challenge, method: "backup", code: rana.backup[0].toUpperCase() });
  assert.equal(b.status, 200); assert.equal(b.data.backupLeft, 9);
  r = await client(t.base).post("/api/login", { login: "R-1", password: PW(rana) });
  assert.equal((await client(t.base).post("/api/login/2fa", { challenge: r.data.challenge, method: "backup", code: rana.backup[0] })).status, 400, "once only");
});

test("e-mail codes: sent at once when it is the preferred method; resend after 60 s; never stored", async () => {
  const c = await signedIn(rana);
  const s = await c.post("/api/me/2fa/setup", { method: "email" });
  assert.equal(s.status, 200); assert.match(s.data.to, /^ra•••@nama\.example$/);
  assert.equal((await c.post("/api/me/2fa/confirm", { code: lastCode(rana.user.id) })).status, 200);
  assert.equal((await c.post("/api/me/2fa/preferred", { method: "email" })).status, 200);
  mails.length = 0;
  const r = await client(t.base).post("/api/login", { login: "R-1", password: PW(rana) });
  assert.equal(r.data.method, "email"); assert.equal(r.data.sent, true);
  const code = lastCode(rana.user.id);
  assert.ok(mails[0].text.includes(code));
  assert.ok(!JSON.stringify(t.db.prepare("SELECT * FROM login_challenge").all()).includes(code));
  assert.ok(!JSON.stringify(t.db.prepare("SELECT * FROM message_log").all()).includes(code), "never logged");
  assert.equal((await client(t.base).post("/api/login/2fa/send", { challenge: r.data.challenge, method: "email" })).data.error, "code_wait");
  assert.equal((await client(t.base).post("/api/login/2fa", { challenge: r.data.challenge, method: "email", code })).status, 200);
  await c.post("/api/me/2fa/preferred", { method: "totp" });
});

test("trust this device for 15 days: no code next time; a password change ends it", async () => {
  const c = client(t.base);
  let r = await c.post("/api/login", { login: "R-1", password: PW(rana) });
  const ok = await c.post("/api/login/2fa", { challenge: r.data.challenge, code: totpCode(rana.secret), trust: true });
  assert.match(String(ok.headers.get("set-cookie")), /hr_tdev=[^;]+;.*Max-Age=1296000/);
  const tdev = /hr_tdev=([^;]+)/.exec(ok.headers.get("set-cookie"))[1];
  assert.equal(t.db.prepare("SELECT max_ms FROM sessions ORDER BY rowid DESC LIMIT 1").get().max_ms, 15 * 864e5, "Remember me follows the choice");
  const raw = (body) => fetch(t.base + "/api/login", { method: "POST", headers: { "content-type": "application/json", cookie: `hr_tdev=${tdev}` }, body: JSON.stringify(body) }).then((x) => x.json());
  r = await raw({ login: "R-1", password: PW(rana) });
  assert.ok(r.user, "no code on a trusted device");
  assert.equal(t.db.prepare("SELECT method FROM login_log WHERE user_id=? ORDER BY id DESC LIMIT 1").get(rana.user.id).method, "trusted_device");
  assert.equal((await raw({ login: "R-1", password: "wrong-wrong-1" })).error, "bad_credentials", "the password is still needed");
  // the password changes → the device asks again
  const me = await signedIn(rana);
  assert.equal((await me.post("/api/me/password", { current: PW(rana), next: "Silver-Moon#2026" })).status, 200);
  rana.pw = "Silver-Moon#2026";
  r = await raw({ login: "R-1", password: "Silver-Moon#2026" });
  assert.equal(r.twofa, "code");
});

test("Security: the methods, remove (the password first, not the last one), new backup codes", async () => {
  const c = await signedIn(rana);
  const st = (await c.get("/api/me/2fa")).data;
  assert.deepEqual(st.methods.filter((m) => m.on).map((m) => m.method).sort(), ["email", "totp"]);
  assert.equal((await c.post("/api/me/2fa/remove", { method: "email", password: "nope" })).status, 403);
  assert.equal((await c.post("/api/me/2fa/remove", { method: "email", password: rana.pw })).status, 200);
  assert.equal((await c.post("/api/me/2fa/remove", { method: "totp", password: rana.pw })).data.error, "last_method");
  const b = await c.post("/api/me/2fa/backup", { password: rana.pw });
  assert.equal(b.data.backupCodes.length, 10); assert.equal(b.data.backupLeft, 10);
  rana.backup = b.data.backupCodes;
});

test("Admin: sign-in history with failures, sessions, sign out everywhere, reset 2FA (the person is told)", async () => {
  const c = await signedIn(rana);
  const sec = (await admin.get(`/api/users/${rana.user.id}/security`)).data;
  assert.ok(sec.logins.some((l) => l.ok === 0 && l.reason === "bad_code"));
  assert.ok(sec.logins.some((l) => l.ok === 1 && l.method === "2fa_totp"));
  assert.ok(sec.sessions.length >= 1);
  assert.equal((await c.get(`/api/users/${rana.user.id}/security`)).status, 403);
  assert.equal((await admin.post(`/api/users/${rana.user.id}/signout`)).status, 200);
  assert.equal((await c.get("/api/me")).status, 401);
  mails.length = 0;
  assert.equal((await admin.post(`/api/users/${rana.user.id}/2fa/reset`)).status, 200);
  assert.ok(mails.some((m) => m.to === "rana.demo@nama.example" && /reset|ضبط/.test(m.subject)));
  assert.equal(t.db.prepare("SELECT count(*) n FROM notifications WHERE user_id=?").get(rana.user.id).n, 1);
  const r = await client(t.base).post("/api/login", { login: "R-1", password: rana.pw });
  assert.equal(r.data.twofa, "setup", "set it again at the next sign-in");
  const adminId = t.db.prepare("SELECT id FROM users WHERE username='admin'").get().id;
  assert.equal((await admin.post(`/api/users/${adminId}/2fa/reset`)).status, 409);
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='user.2fa_reset'").get());
});

test("no company e-mail: the options are the app (and WhatsApp once set up); the Users list shows the methods", async () => {
  const r = await client(t.base).post("/api/login", { login: "R-2", password: PW(sami) });
  const o = Object.fromEntries(r.data.options.map((x) => [x.method, x.usable]));
  assert.deepEqual(o, { totp: true, whatsapp: false, email: false });
  assert.equal((await client(t.base).post("/api/login/2fa/setup", { challenge: r.data.challenge, method: "email" })).data.error, "method_unavailable");
  const list = (await admin.get("/api/users")).data.items;
  assert.deepEqual(list.find((u) => u.id === sami.user.id).twofa, []);
  assert.equal(list.find((u) => u.username === "admin").twofa_required, false);
});

test("a sign-in from a new device e-mails the person", async () => {
  mails.length = 0;
  const c = client(t.base);
  const r = await c.post("/api/login", { login: "R-1", password: rana.pw });
  const s = await c.post("/api/login/2fa/setup", { challenge: r.data.challenge, method: "totp" });
  await fetch(t.base + "/api/login/2fa/setup/confirm", { method: "POST", headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1" },
    body: JSON.stringify({ challenge: r.data.challenge, code: totpCode(secretOf(s)) }) });
  await Promise.all(t.app.ctx.waJobs || []);
  assert.ok(mails.some((m) => m.to === "rana.demo@nama.example" && /new device|جهاز جديد/.test(m.text) && /iPhone/.test(m.text)));
  rana.secret = secretOf(s);
});

async function signedIn(p) {
  const c = client(t.base);
  const r = await c.post("/api/login", { login: p.emp.emp_no, password: p.pw || PW(p) });
  if (r.data.user) return c;
  assert.equal((await c.post("/api/login/2fa", { challenge: r.data.challenge, method: "totp", code: totpCode(p.secret) })).status, 200);
  return c;
}
