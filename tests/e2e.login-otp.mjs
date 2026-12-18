// End-to-end (Playwright): sign-in verification. Admin (English, computer) sets «Managers, HR and Admin only» in
// Settings › WhatsApp & E-mail › Sign-in verification. A manager (Arabic, phone) signs in: the password, then the code
// sent by WhatsApp (a fake Meta) — a wrong code first, then the right one with «Trust this device» — and lands in the
// portal; the next sign-in on that phone asks for no code. No sideways scroll. Every person and number is made up.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const seen = [];
const fake = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => { b += c; });
  req.on("end", () => { seen.push(JSON.parse(b)); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ messages: [{ id: "wamid.E" + seen.length }] })); });
});
await new Promise((r) => fake.listen(0, r));
const t = await boot({ FAKE_TODAY: "2026-12-18" });
t.app.ctx.waBases = { meta: `http://127.0.0.1:${fake.address().port}/meta` }; t.app.ctx.waJobs = [];
const browser = await chromium.launch();
const pageErrors = [];
try {
  const api = await adminClient(t.base);
  const mgr = await makePerson(t.base, api, { emp_no: "NAMA-991", name_ar: "مدير تجريبي", name_en: "Test Manager", join_date: "2022-01-01", mobile: "+96890000991" }, "manager");
  const mgrPw = "Passw0rd!" + mgr.emp.id;
  let r = await api.put("/api/settings/whatsapp", { meta: { phoneId: "123456789012", template: "hr_notification", token: "EAAG-test-token-0123456789-wxyz" }, enabled: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  await api.put("/api/settings/messages", { channels: { login_otp: "whatsapp" } });

  const open = async (lang, viewport) => {
    const ctx = await browser.newContext({ viewport });
    await ctx.addInitScript((l) => localStorage.setItem("hr_lang", l), lang);
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    return p;
  };
  const noSideScroll = async (p, where) => {
    const [sw, w] = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert.ok(sw <= w + 1, `${where}: page wider than the screen (${sw} > ${w})`);
  };
  const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
  const password = async (p, user, pw) => { await p.goto(`${t.base}/#/login`); await p.fill("#u", user); await p.fill("#p", pw); await p.click("button[type=submit]"); };

  // 1. Admin, English, computer: Settings › WhatsApp & E-mail › Sign-in verification
  const ap = await open("en", { width: 1280, height: 900 });
  await password(ap, "admin", "NewAdmin#2026");
  await ap.waitForSelector("header.top");
  await ap.goto(`${t.base}/#/settings/whatsapp`);
  await ap.waitForSelector("#login-otp #lotp-mode");
  await ap.selectOption("#lotp-mode", "managers");
  await ap.selectOption("#lotp-trust", "30");
  await ap.click("#login-otp button.primary");
  await ap.waitForSelector("#login-otp [data-in-scope]");
  assert.equal((await api.get("/api/settings/login-otp")).data.mode, "managers");
  assert.ok(!/\bnull\b/.test(await ap.textContent("#login-otp")), "no stray null");
  await shot(ap, "en-computer-1-sign-in-verification");

  // 2. The manager, Arabic, phone: password → the code screen
  const mp = await open("ar", { width: 390, height: 844 });
  await password(mp, mgr.user.username, mgrPw);
  await mp.waitForSelector("#otp");
  assert.equal(await mp.getAttribute("[data-otp-via]", "data-otp-via"), "whatsapp");
  assert.match(await mp.textContent("[data-otp-via]"), /••••0991/);
  assert.equal(await mp.getAttribute("#otp", "autocomplete"), "one-time-code");
  assert.ok(await mp.isDisabled("[data-act=otp-resend]"), "a new code only after a minute");
  await noSideScroll(mp, "the code screen (phone)");
  await shot(mp, "ar-phone-2-code");
  const code = seen.at(-1).template.components[0].parameters[0].text;
  assert.match(code, /^\d{6}$/);
  // a wrong code: the message, still on the code screen
  await mp.fill("#otp", code === "000000" ? "111111" : "000000");
  await mp.click("button[type=submit]");
  await mp.waitForFunction(() => /4/.test(document.querySelector(".form-error").textContent));
  // the right code, trusting this phone
  await mp.fill("#otp", code);
  await mp.check("#otp-trust");
  await mp.click("button[type=submit]");
  await mp.waitForSelector("header.top");
  const n = seen.length;
  // 3. signing out and in again on the same phone: no code
  await mp.evaluate(() => fetch("/api/logout", { method: "POST" }));
  await password(mp, mgr.user.username, mgrPw);
  await mp.waitForSelector("header.top");
  assert.equal(seen.length, n, "no code sent to a trusted device");
  assert.deepEqual(pageErrors, []);
  console.log("e2e login code: OK");
} finally {
  await browser.close();
  await t.close();
  fake.close();
}
