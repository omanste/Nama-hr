// Sign-in verification: after the right password a 6-digit code goes by WhatsApp (the "otp" Authentication template)
// and/or e-mail, and the session opens only after it. Off / Everyone / Managers, HR and Admin; 5 tries; a new code after
// 60 seconds; "trust this device"; nobody with no mobile and no e-mail is locked out; LOGIN_OTP_OFF switches it off.
// Meta is a fake local server here and every person and number is made up.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { boot, client, adminClient, makePerson } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";

const TOKEN = "EAAG-test-token-0123456789-wxyz";
let t, admin, staff, mgr, bare, fake, seen = [], mails = [];
const PW = { staff: "", mgr: "", bare: "" };
before(async () => {
  fake = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => { b += c; });
    req.on("end", () => { seen.push(JSON.parse(b)); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ messages: [{ id: "wamid.L" + seen.length }] })); });
  });
  await new Promise((r) => fake.listen(0, r));
  t = await boot({ FAKE_TODAY: "2026-12-18" });
  t.app.ctx.waBases = { meta: `http://127.0.0.1:${fake.address().port}/meta` }; t.app.ctx.waJobs = [];
  admin = await adminClient(t.base);
  staff = await makePerson(t.base, admin, { emp_no: "NAMA-981", name_ar: "موظف تجريبي", name_en: "Test Staff", join_date: "2022-01-01", mobile: "+96890000981", email: "staff981@example.test" }, "staff");
  mgr = await makePerson(t.base, admin, { emp_no: "NAMA-982", name_ar: "مدير تجريبي", name_en: "Test Manager", join_date: "2022-01-01", mobile: "+96890000982" }, "manager");
  bare = await makePerson(t.base, admin, { emp_no: "NAMA-983", name_ar: "بلا جوال", name_en: "No Contact", join_date: "2022-01-01" }, "staff");
  PW.staff = "Passw0rd!" + staff.emp.id; PW.mgr = "Passw0rd!" + mgr.emp.id; PW.bare = "Passw0rd!" + bare.emp.id;
  await mgr.c.put("/api/me/lang", { lang: "en" });
});
after(async () => { setTransport(undefined); await t.close(); fake.close(); });

const lastCode = () => { const m = seen.at(-1); return m.template.components[0].parameters[0].text; };
const signIn = (who, extra = {}) => { const c = client(t.base); return c.post("/api/login", { username: who.user.username, password: PW[who === staff ? "staff" : who === mgr ? "mgr" : "bare"], ...extra }).then((r) => ({ c, r })); };
const waitOver = (db, userId) => db.prepare("UPDATE login_otp SET sent_at=sent_at-61000 WHERE user_id=?").run(userId);

test("off by default: the password signs in as before; only Admin sees the setting", async () => {
  const { r, c } = await signIn(staff);
  assert.equal(r.status, 200); assert.ok(r.data.user); assert.ok(!r.data.otp);
  assert.equal((await c.get("/api/me")).status, 200);
  assert.equal((await staff.c.get("/api/settings/login-otp")).status, 403);
  assert.equal((await mgr.c.put("/api/settings/login-otp", { mode: "all" })).status, 403);
  const s = (await admin.get("/api/settings/login-otp")).data;
  assert.equal(s.mode, "off"); assert.equal(s.trust_days, 30);
});

test("it can't be switched on with nothing to send the code with", async () => {
  const r = await admin.put("/api/settings/login-otp", { mode: "all" });
  assert.equal(r.status, 409); assert.equal(r.data.error, "otp_no_channel");
  assert.equal((await admin.put("/api/settings/login-otp", { mode: "sometimes" })).status, 400);
  assert.equal((await admin.put("/api/settings/login-otp", { trust_days: 3 })).status, 400);
});

test("Managers only: a manager gets a WhatsApp code with the Authentication template; staff don't", async () => {
  let r = await admin.put("/api/settings/whatsapp", { meta: { phoneId: "123456789012", template: "hr_notification", token: TOKEN }, enabled: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await admin.put("/api/settings/messages", { channels: { login_otp: "whatsapp" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await admin.put("/api/settings/login-otp", { mode: "managers", trust_days: 30 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.inScope >= 2, "the manager and Admin");
  assert.equal((await signIn(staff)).r.data.otp, undefined, "staff: password only");

  const n = seen.length;
  const { r: p, c } = await signIn(mgr);
  assert.equal(p.status, 200); assert.equal(p.data.otp, true); assert.equal(p.data.via, "whatsapp");
  assert.equal(p.data.to.phone, "••••0982"); assert.ok(!p.data.user, "no session yet");
  assert.equal(p.headers.get("set-cookie"), null, "no session cookie before the code");
  assert.equal((await c.get("/api/me")).status, 401);
  assert.equal(seen.length, n + 1);
  const m = seen.at(-1);
  assert.equal(m.to, "96890000982"); assert.equal(m.template.name, "nama_signing_otp_en"); assert.equal(m.template.language.code, "en");
  const code = lastCode();
  assert.match(code, /^\d{6}$/);
  assert.equal(m.template.components[1].parameters[0].text, code, "the copy-code button carries the code");
  assert.ok(!JSON.stringify(t.db.prepare("SELECT * FROM login_otp").all()).includes(code), "only a hash is kept");

  const ok = await c.post("/api/login/otp", { challenge: p.data.challenge, code });
  assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.equal(ok.data.user.role, "manager");
  assert.equal((await c.get("/api/me")).status, 200);
  assert.equal((await c.post("/api/login/otp", { challenge: p.data.challenge, code })).status, 410, "a code works once");
  const log = (await admin.get(`/api/employees/${mgr.emp.id}/logins`)).data.items[0];
  assert.equal(log.method, "otp");
});

test("5 wrong codes end the sign-in; a new code only after 60 seconds, 3 times at most", async () => {
  const { r: p, c } = await signIn(mgr);
  const ch = p.data.challenge;
  let r = await c.post("/api/login/otp", { challenge: ch, code: "12345" });
  assert.equal(r.status, 400); assert.equal(r.data.error, "otp_wrong");
  const good = lastCode(), bad = good === "000000" ? "111111" : "000000";
  for (let i = 0; i < 3; i++) { r = await c.post("/api/login/otp", { challenge: ch, code: bad }); assert.equal(r.status, 400); }
  assert.equal(r.data.left, 1);
  r = await c.post("/api/login/otp", { challenge: ch, code: bad });
  assert.equal(r.status, 429); assert.equal(r.data.error, "otp_locked");
  assert.equal((await c.post("/api/login/otp", { challenge: ch, code: good })).status, 429, "even the right code, after 5 wrong ones");

  const { r: p2, c: c2 } = await signIn(mgr);
  const ch2 = p2.data.challenge;
  r = await c2.post("/api/login/otp/resend", { challenge: ch2 });
  assert.equal(r.status, 429); assert.equal(r.data.error, "otp_wait"); assert.ok(r.data.wait > 0);
  const first = lastCode();
  for (let i = 0; i < 3; i++) { waitOver(t.db, mgr.user.id); r = await c2.post("/api/login/otp/resend", { challenge: ch2 }); assert.equal(r.status, 200, JSON.stringify(r.data)); }
  waitOver(t.db, mgr.user.id);
  assert.equal((await c2.post("/api/login/otp/resend", { challenge: ch2 })).data.error, "otp_resend_limit");
  const now = lastCode();
  if (now !== first) assert.equal((await c2.post("/api/login/otp", { challenge: ch2, code: first })).status, 400, "the old code no longer works");
  assert.equal((await c2.post("/api/login/otp", { challenge: ch2, code: now })).status, 200);
});

test("an expired code: sign in again", async () => {
  const { r: p, c } = await signIn(mgr);
  t.db.prepare("UPDATE login_otp SET expires_at=? WHERE user_id=?").run(Date.now() - 1, mgr.user.id);
  const r = await c.post("/api/login/otp", { challenge: p.data.challenge, code: lastCode() });
  assert.equal(r.status, 410); assert.equal(r.data.error, "otp_expired");
});

test("trust this device: no code on that browser until a password change", async () => {
  const { r: p, c } = await signIn(mgr);
  const ok = await c.post("/api/login/otp", { challenge: p.data.challenge, code: lastCode(), trust: true });
  assert.equal(ok.status, 200);
  const sc = ok.headers.get("set-cookie");
  assert.match(sc, /hr_tdev=[A-Za-z0-9_-]{20,}/); assert.match(sc, /HttpOnly/);
  const dev = /hr_tdev=([A-Za-z0-9_-]+)/.exec(sc)[1];
  const again = await fetch(t.base + "/api/login", { method: "POST", headers: { "content-type": "application/json", cookie: `hr_tdev=${dev}` }, body: JSON.stringify({ username: mgr.user.username, password: PW.mgr }) });
  const j = await again.json();
  assert.equal(again.status, 200); assert.ok(j.user, "a trusted device signs straight in"); assert.ok(!j.otp);
  assert.equal((await admin.get(`/api/employees/${mgr.emp.id}/logins`)).data.items[0].method, "trusted_device");
  // the device is trusted for this person only: the cookie is checked against who signs in
  const row = t.db.prepare("SELECT user_id FROM trusted_devices").all();
  assert.deepEqual(row.map((x) => x.user_id), [mgr.user.id]);
  // the first Admin account has no staff record (no mobile, no e-mail): never locked out, its sign-ins marked "no code"
  const adm = await (await fetch(t.base + "/api/login", { method: "POST", headers: { "content-type": "application/json", cookie: `hr_tdev=${dev}` }, body: JSON.stringify({ username: "admin", password: "NewAdmin#2026" }) })).json();
  assert.ok(adm.user && !adm.otp);
  assert.equal(t.db.prepare("SELECT method FROM login_log WHERE user_id=? ORDER BY id DESC LIMIT 1").get(adm.user.id).method, "no_contact");
  // a new password ends trusted devices
  const ch = await c.post("/api/me/password", { current: PW.mgr, next: PW.mgr + "n" }); PW.mgr += "n";
  assert.equal(ch.status, 200);
  const after = await fetch(t.base + "/api/login", { method: "POST", headers: { "content-type": "application/json", cookie: `hr_tdev=${dev}` }, body: JSON.stringify({ username: mgr.user.username, password: PW.mgr }) });
  assert.equal((await after.json()).otp, true);
});

test("Everyone, by WhatsApp and e-mail: the e-mail carries the same code; no mobile and no e-mail → password only, marked", async () => {
  await admin.put("/api/settings/messages", { channels: { login_otp: "both" } });
  setTransport(async (m) => { mails.push(m); }); // a mailbox for the e-mail (the test transport)
  let r = await admin.put("/api/settings/login-otp", { mode: "all" });
  assert.equal(r.status, 200);
  assert.ok(r.data.noContact.includes(bare.user.username));
  const { r: p } = await signIn(staff);
  assert.equal(p.data.otp, true);
  assert.equal(seen.at(-1).template.name, "nama_signing_otp", "Arabic for an Arabic-speaking person");
  assert.equal(p.data.via, "both"); assert.equal(p.data.to.email, "st•••@example.test");
  const mail = mails.at(-1);
  assert.equal(mail.to, "staff981@example.test"); assert.ok(mail.text.includes(lastCode()), "the e-mail has the same code");
  const { r: b, c } = await signIn(bare);
  assert.equal(b.status, 200); assert.ok(b.data.user, "not locked out");
  assert.equal((await c.get("/api/me")).status, 200);
  assert.equal((await admin.get(`/api/employees/${bare.emp.id}/logins`)).data.items[0].method, "no_contact");
  // the message log has the sign-in codes (never the code itself)
  const row = t.db.prepare("SELECT * FROM message_log WHERE type='login_otp' ORDER BY id DESC LIMIT 1").get();
  assert.ok(row); assert.ok(!String(row.title || "").match(/\d{6}/));
});

test("at most 10 sign-ins with a code per person an hour", async () => {
  // the earlier tests started some already; keep going until the 11th in the hour is refused
  let r, n = 0;
  do { r = (await signIn(mgr)).r; n++; } while (r.status === 200 && n < 12);
  assert.equal(r.status, 429); assert.equal(r.data.error, "otp_too_many");
  assert.ok(n <= 10);
});

test("LOGIN_OTP_OFF on the server switches it off whatever the setting says", async () => {
  t.app.ctx.env.LOGIN_OTP_OFF = "1";
  try {
    const { r } = await signIn(mgr);
    assert.ok(r.data.user); assert.ok(!r.data.otp);
    assert.equal((await admin.get("/api/settings/login-otp")).data.forcedOff, true);
  } finally { delete t.app.ctx.env.LOGIN_OTP_OFF; }
  await admin.put("/api/settings/login-otp", { mode: "off" });
  assert.ok((await signIn(mgr)).r.data.user);
});
