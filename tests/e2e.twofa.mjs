// End-to-end (Playwright): two-step sign-in, phase 2. Admin still signs in with the username and password only. A staff
// member's first sign-in walks through setting up the authenticator app (QR, confirmed with a code) and shows the 10
// backup codes once; the next sign-in asks the code, with "Trust this device for 15 days" unticked; a trusted device
// skips the code; My profile › Security sets up the e-mail code and removes it; Admin sees the 2FA column, the person's
// sign-in history and sessions, signs them out everywhere and resets their 2FA. Screenshots go to E2E_SHOTS. Test data only.
// Run: npm run test:e2e
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { boot, adminClient, ADMIN } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";
import { totpCode } from "../server/twofa.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.E2E_SHOTS || null;
const mails = [];
setTransport(async (m) => { mails.push(m); });
const t = await boot({ FAKE_TODAY: "2026-12-19", TWOFA_OFF: "0" });
const browser = await chromium.launch();
const shot = async (pg, name) => { if (SHOTS) await pg.screenshot({ path: `${SHOTS}/${name}.png` }); };
const PW = "Coral-Reef#2026x";
try {
  const admin = await adminClient(t.base);
  await admin.put("/api/me/lang", { lang: "en" });
  const e = (await admin.post("/api/employees", { emp_no: "T-301", name_ar: "ليلى التجربة", name_en: "Layla Sample", email: "layla.sample@nama.example", join_date: "2024-01-01" })).data.employee;
  const u = (await admin.post("/api/users", { username: "t-301", role: "staff", employee_id: e.id })).data.user;
  await admin.post(`/api/users/${u.id}/reset`, { password: PW, must_change: false });
  const errs = [];
  const newPage = async (lang, viewport = { width: 1366, height: 900 }) => {
    const c = await browser.newContext({ viewport });
    await c.addInitScript((l) => { if (!localStorage.getItem("hr_lang")) localStorage.setItem("hr_lang", l); }, lang);
    const p = await c.newPage(); p.on("pageerror", (x) => errs.push(x.message)); return { c, p };
  };
  const signIn = async (p, login, pw) => { await p.goto(`${t.base}/#/login`); await p.waitForSelector("#u"); await p.fill("#u", login); await p.fill("#p", pw); await p.click("button[type=submit]"); };

  // Admin: no second step
  const { p: ad } = await newPage("en");
  await signIn(ad, ADMIN.username, "NewAdmin#2026"); await ad.waitForSelector("header.top");
  assert.equal(await ad.locator("#tf-code, #tf-setup").count(), 0, "Admin is never asked a code");

  // Layla's first sign-in: set up the authenticator app
  const { c: lc, p: lp } = await newPage("ar", { width: 390, height: 844 });
  await signIn(lp, "layla.sample@nama.example", PW);
  await lp.waitForSelector("#tf-setup .tf-option[data-method=totp]");
  assert.equal(await lp.locator("#tf-setup .tf-option[data-method=whatsapp]").isDisabled(), true, "WhatsApp isn't set up in the test portal");
  assert.equal(await lp.locator("header.top").count(), 0, "no session before the set-up");
  await shot(lp, "ar-390-2fa-setup-choose");
  await lp.click("#tf-setup .tf-option[data-method=totp]"); await lp.waitForSelector("#tf-qr-img");
  const secret = (await lp.textContent("#tf-secret")).replace(/\s/g, "");
  await shot(lp, "ar-390-2fa-setup-app");
  await lp.fill("#code", "000000"); await lp.click("#tf-setup button[type=submit]");
  await lp.waitForSelector("#tf-setup .form-error:not(:empty)");
  await lp.fill("#code", totpCode(secret)); await lp.click("#tf-setup button[type=submit]");
  await lp.waitForSelector("#tf-codes");
  assert.equal(await lp.locator("#tf-codes li").count(), 10);
  const backup = (await lp.locator("#tf-codes li code").allTextContents());
  await shot(lp, "ar-390-2fa-backup-codes");
  await lp.click("#tf-continue"); await lp.waitForSelector("header.top");
  assert.equal(JSON.stringify(t.db.prepare("SELECT * FROM twofa_backup").all()).includes(backup[0]), false, "backup codes are stored hashed");

  // the next sign-in (another browser): the code screen, Trust unticked; a wrong code shows the tries left
  const { c: c2, p: p2 } = await newPage("en");
  await signIn(p2, "T-301", PW); await p2.waitForSelector("#tf-code #code");
  assert.equal(await p2.isChecked("#trust"), false, "Trust this device is unticked by default");
  assert.match(await p2.textContent("#tf-code .trust-row .hint"), /shared computer|جهاز مشترك/);
  await p2.fill("#code", "111111"); await p2.click("#tf-code button[type=submit]");
  await p2.waitForSelector("#tf-code .form-error:not(:empty)");
  assert.match(await p2.textContent("#tf-code .form-error"), /(Tries left|المتبقية): 4/);
  await p2.fill("#code", totpCode(secret, Date.now() + 30000)); // the next 30-second step (window ±1)
  await shot(p2, "en-1366-2fa-code");
  await p2.check("#trust"); await p2.click("#tf-code button[type=submit]"); await p2.waitForSelector("header.top");
  // a trusted device: no code next time
  await p2.evaluate(() => fetch("/api/logout", { method: "POST" }));
  await signIn(p2, "T-301", PW); await p2.waitForSelector("header.top");

  // a backup code works once
  const { p: p3 } = await newPage("en");
  await signIn(p3, "T-301", PW); await p3.waitForSelector("#tf-code [data-method=backup]");
  await p3.click("#tf-code [data-method=backup]"); await p3.fill("#code", backup[0]); await p3.click("#tf-code button[type=submit]");
  await p3.waitForSelector("header.top");

  // My profile › Security: set up the e-mail code, then remove it (password asked)
  await p2.goto(`${t.base}/#/me?sec=security`); await p2.waitForSelector("#tf-section [data-setup=email]");
  assert.match(await p2.textContent("#tf-section .tf-backup"), /9 (of|من) 10/);
  await p2.click("#tf-section [data-setup=email]"); await p2.waitForSelector("#tf-section #code");
  const code = [...t.app.ctx.sentCodes].reverse().find((x) => x.userId === u.id).code;
  await p2.fill("#tf-section #code", code); await p2.click("#tf-section button[type=submit]");
  await p2.waitForSelector("#tf-section .item[data-method=email] .btn.danger");
  await shot(p2, "en-1366-security-2fa");
  await p2.click("#tf-section .item[data-method=email] .btn.danger"); await p2.waitForSelector("#ask-pw");
  await p2.fill("#ask-pw", PW); await p2.click("dialog button[type=submit]");
  await p2.waitForSelector("#tf-section [data-setup=email]");

  // Admin: the 2FA column, the person's security (history, sessions), sign out everywhere, reset 2FA
  await ad.goto(`${t.base}/#/users`); await ad.waitForSelector("tr[data-user=t-301]");
  assert.match(await ad.textContent("tr[data-user=t-301]"), /App/);
  assert.match(await ad.textContent("tr[data-user=admin]"), /Not needed/);
  await ad.click("tr[data-user=t-301] [data-sec]"); await ad.waitForSelector("#sec-dialog #sec-history");
  assert.match(await ad.textContent("#sec-history"), /Wrong code/);
  await shot(ad, "en-1366-users-security");
  const okConfirm = async () => { await ad.waitForSelector("dialog:has(.dialog-msg) button[type=submit]"); await ad.click("dialog:has(.dialog-msg) button[type=submit]"); };
  await ad.click("#sec-signout"); await okConfirm();
  await ad.waitForSelector("#sec-dialog", { state: "detached" });
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM sessions WHERE user_id=?").get(u.id).n, 0, "signed out everywhere");
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM trusted_devices WHERE user_id=?").get(u.id).n, 0, "trusted devices ended");
  // reset 2FA (a lost phone)
  mails.length = 0;
  await ad.click("tr[data-user=t-301] [data-sec]"); await ad.waitForSelector("#sec-reset2fa");
  await ad.click("#sec-reset2fa"); await okConfirm();
  await ad.waitForSelector("#sec-dialog", { state: "detached" });
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM twofa WHERE user_id=? AND (totp_at IS NOT NULL OR email_at IS NOT NULL)").get(u.id).n, 0, "2FA reset");
  assert.ok(mails.some((m) => String(m.to).includes("layla.sample")), "the person is told by e-mail");
  // the next sign-in asks to set up again
  await signIn(p3, "T-301", PW); await p3.waitForSelector("#tf-setup");

  // codes never reach the message log or the server's stored rows as plain text
  const logs = JSON.stringify(t.db.prepare("SELECT * FROM message_log").all());
  assert.ok(!logs.includes(code), "the code is never logged");
  assert.deepEqual(errs, []);
  await lc.close(); await c2.close();
  console.log("e2e.twofa: ok");
} finally {
  await browser.close(); setTransport(null); await t.close();
}
