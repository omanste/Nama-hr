// End-to-end (Playwright): Face ID / fingerprint sign-in (passkeys), phase 3. Chrome's virtual authenticator stands in for
// the device's Face ID / fingerprint. A staff member signs in with the password and the code; the portal offers "Enable
// Face ID / fingerprint on this device"; next time "Sign in with Face ID / fingerprint" opens the portal with no password
// and no code; My profile › Security lists the passkey; Admin sees the count and removes it (the person is told). Admin
// accounts are never offered one. Screenshots go to E2E_SHOTS. Test data only.
// Run: npm run test:e2e
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { boot, adminClient, client, ADMIN } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.E2E_SHOTS || null;
const mails = [];
setTransport(async (m) => { mails.push(m); });
const t = await boot({ FAKE_TODAY: "2026-12-19", TWOFA_OFF: "0" });
const base = t.base.replace("127.0.0.1", "localhost"); // a passkey needs a name, not an IP address
const browser = await chromium.launch();
const shot = async (pg, name) => { if (SHOTS) await pg.screenshot({ path: `${SHOTS}/${name}.png` }); };
const PW = "Coral-Reef#2026x";
const lastCode = (uid) => [...t.app.ctx.sentCodes].reverse().find((x) => x.userId === uid).code;
try {
  const admin = await adminClient(t.base);
  await admin.put("/api/me/lang", { lang: "en" });
  const e = (await admin.post("/api/employees", { emp_no: "T-401", name_ar: "منى التجربة", name_en: "Mona Sample", email: "mona.sample@nama.example", join_date: "2024-01-01" })).data.employee;
  const u = (await admin.post("/api/users", { username: "t-401", role: "staff", employee_id: e.id })).data.user;
  await admin.post(`/api/users/${u.id}/reset`, { password: PW, must_change: false });
  { // her two-step set-up (the e-mail code), done earlier
    const c = client(t.base); const r = await c.post("/api/login", { login: "T-401", password: PW });
    await c.post("/api/login/2fa/setup", { challenge: r.data.challenge, method: "email" });
    assert.equal((await c.post("/api/login/2fa/setup/confirm", { challenge: r.data.challenge, code: lastCode(u.id) })).status, 200);
    await c.put("/api/me/lang", { lang: "en" });
  }
  const errs = [];
  const newPage = async (lang, { authenticator = false } = {}) => {
    const c = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await c.addInitScript((l) => { if (!localStorage.getItem("hr_lang")) localStorage.setItem("hr_lang", l); }, lang);
    const p = await c.newPage(); p.on("pageerror", (x) => errs.push(x.message));
    if (authenticator) { // this computer's Windows Hello / Touch ID, always "verified"
      const cdp = await c.newCDPSession(p);
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    }
    return { c, p };
  };
  const signIn = async (p, login, pw) => { await p.goto(`${base}/#/login`); await p.waitForSelector("#u"); await p.fill("#u", login); await p.fill("#p", pw); await p.click("form button[type=submit]"); };

  // Admin: never offered, nothing changes
  const { p: ad } = await newPage("en", { authenticator: true });
  await signIn(ad, ADMIN.username, "NewAdmin#2026"); await ad.waitForSelector("header.top");
  await ad.waitForTimeout(500);
  assert.equal(await ad.locator("#pk-offer").count(), 0, "no offer for Admin");

  { // the sign-in page in Arabic on a phone: Face ID, no phone QR
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
    await c.addInitScript(() => localStorage.setItem("hr_lang", "ar"));
    const m = await c.newPage(); await m.goto(`${base}/#/login`); await m.waitForSelector("#pk-signin");
    assert.equal(await m.locator("#pk-phone").count(), 0, "no phone QR on a phone");
    await shot(m, "ar-390-login-passkey"); await c.close();
  }
  // Mona: password + code, then the offer
  const { p } = await newPage("en", { authenticator: true });
  await p.goto(`${base}/#/login`); await p.waitForSelector("#pk-signin");
  assert.equal(await p.locator("#pk-phone").count(), 1, "a computer: the phone QR too");
  await shot(p, "en-1366-login-passkey");
  await p.fill("#u", "T-401"); await p.fill("#p", PW); await p.click("form button[type=submit]");
  await p.waitForSelector("#tf-code #code");
  await p.fill("#code", lastCode(u.id)); await p.click("#tf-code button[type=submit]");
  await p.waitForSelector("#pk-offer");
  await shot(p, "en-1366-passkey-offer");
  await p.click("#pk-offer-ok");
  await p.waitForSelector("header.top");
  await p.waitForFunction(() => document.body.textContent.includes("Face ID / fingerprint sign-in added"));
  const row = t.db.prepare("SELECT * FROM passkeys WHERE user_id=?").get(u.id);
  assert.ok(row && row.public_key, "only the public key is kept");
  await Promise.all(t.app.ctx.waJobs || []);
  assert.ok(mails.some((m) => String(m.to).includes("mona.sample") && /passkey|Face ID/.test(`${m.subject} ${m.text}`)), "the person is told by e-mail");

  // sign out, then "Sign in with Face ID / fingerprint": no password, no code
  await p.evaluate(() => fetch("/api/logout", { method: "POST" }));
  await p.goto(`${base}/#/login`); await p.waitForSelector("#pk-signin");
  await p.click("#pk-signin"); await p.waitForSelector("header.top");
  assert.equal(t.db.prepare("SELECT method FROM login_log WHERE user_id=? ORDER BY id DESC LIMIT 1").get(u.id).method, "passkey");
  assert.equal(await p.locator("#pk-offer").count(), 0, "no offer after a passkey sign-in");

  // My profile › Security: the passkey with Remove
  await p.goto(`${base}/#/me?sec=security`); await p.waitForSelector("#pk-section .pk-list .item");
  await p.locator("#pk-section").scrollIntoViewIfNeeded();
  await shot(p, "en-1366-security-passkeys");

  // Admin: the count, the list, remove (audited, the person told)
  await ad.goto(`${base}/#/users`); await ad.waitForSelector("tr[data-user=t-401] .pk-cell");
  assert.equal((await ad.textContent("tr[data-user=t-401] .pk-cell")).trim(), "1");
  await ad.click("tr[data-user=t-401] [data-sec]"); await ad.waitForSelector("#sec-passkeys li");
  assert.match(await ad.textContent("#sec-history"), /Face ID \/ fingerprint/);
  await shot(ad, "en-1366-users-security-passkeys");
  mails.length = 0;
  await ad.click("#sec-passkeys li .btn.danger");
  await ad.waitForSelector("dialog:has(.dialog-msg) button[type=submit]"); await ad.click("dialog:has(.dialog-msg) button[type=submit]");
  await ad.waitForSelector("#sec-dialog", { state: "detached" });
  assert.equal(t.db.prepare("SELECT count(*) n FROM passkeys WHERE user_id=?").get(u.id).n, 0);
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='passkey.remove' AND entity_id=?").get(String(u.id)));
  await Promise.all(t.app.ctx.waJobs || []);
  assert.ok(mails.some((m) => String(m.to).includes("mona.sample")), "the person is told");

  // the removed key no longer signs in: a clear message
  await p.evaluate(() => fetch("/api/logout", { method: "POST" }));
  await p.goto(`${base}/#/login`); await p.waitForSelector("#pk-signin");
  await p.click("#pk-signin"); await p.waitForSelector("#pk-login .form-error:not(:empty)");
  assert.match(await p.textContent("#pk-login .form-error"), /isn't on any account/);
  assert.deepEqual(errs, []);
  console.log("e2e.passkeys: ok");
} finally {
  await browser.close(); setTransport(null); await t.close();
}
