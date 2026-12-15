// End-to-end (Playwright): Settings › WhatsApp & E-mail. Admin (Arabic, phone) presses “Sign in with Microsoft” — a fake
// Microsoft sends the browser back — and the HR mailbox shows as connected; sends a test e-mail (through the fake
// /me/sendMail); sets “E-mail” for the signing code; the one message log shows the test. Admin (English, computer)
// disconnects the mailbox. No sideways scroll. Every address and token is made up.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const sent = [];
const fake = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => { b += c; });
  req.on("end", () => {
    const u = new URL(req.url, "http://x"), json = (o) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (u.pathname.endsWith("/oauth2/v2.0/authorize")) { // the person signs in at Microsoft; it sends the browser back
      res.writeHead(302, { Location: `${u.searchParams.get("redirect_uri")}?code=made-up-code&state=${encodeURIComponent(u.searchParams.get("state"))}` }); return res.end();
    }
    if (u.pathname.endsWith("/oauth2/v2.0/token")) return json({ access_token: "made-up-access", refresh_token: "made-up-refresh-0123456789", expires_in: 3600 });
    if (u.pathname === "/graph/v1.0/me") return json({ mail: "hr.box@example.test", displayName: "Test HR mailbox" });
    if (u.pathname === "/graph/v1.0/me/sendMail") { sent.push(JSON.parse(b)); res.writeHead(202); return res.end(); }
    res.writeHead(404); res.end();
  });
});
await new Promise((r) => fake.listen(0, r));
const fb = `http://127.0.0.1:${fake.address().port}`;
import { setSetting } from "../server/db.mjs";
const MS_KEY = "ms_mail"; // the HR mailbox setting (server/msmail.mjs)
const setting = (k) => { const r = t.db.prepare("SELECT value FROM settings WHERE key=?").get(k); return r ? JSON.parse(r.value) : {}; };
const saved = async (k, ok) => { for (let i = 0; i < 100; i++) { if (ok(setting(k))) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`${k} not saved: ${JSON.stringify(setting(k))}`); };
const t = await boot({ FAKE_TODAY: "2026-12-14", MS_CLIENT_ID: "made-up-client-id", MS_TENANT_ID: "made-up-tenant", MS_CLIENT_SECRET: "made-up-secret" });
t.app.ctx.msBases = { login: `${fb}/login`, graph: `${fb}/graph` };
const browser = await chromium.launch();
const pageErrors = [];
try {
  const api = await adminClient(t.base);
  const open = async (lang, viewport) => {
    const ctx = await browser.newContext({ viewport });
    await ctx.addInitScript((l) => localStorage.setItem("hr_lang", l), lang);
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    return p;
  };
  const signIn = async (p, lang) => {
    await p.goto(`${t.base}/#/login`);
    await p.fill("#u", "admin"); await p.fill("#p", "NewAdmin#2026"); await p.click("button[type=submit]");
    await p.waitForSelector("header.top");
    if ((await p.getAttribute("html", "lang")) !== lang) { await p.click("header button.lang-btn"); await p.waitForFunction((l) => document.documentElement.lang === l, lang); }
  };
  const noSideScroll = async (p, where) => {
    const [sw, w] = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert.ok(sw <= w + 1, `${where}: page wider than the screen (${sw} > ${w})`);
  };
  const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };

  // 1. Admin, Arabic, phone: connect the HR mailbox
  const p = await open("ar", { width: 390, height: 844 });
  await signIn(p, "ar");
  await p.goto(`${t.base}/#/settings/whatsapp`);
  await p.waitForSelector("#email [data-em=off]");
  await p.waitForSelector("#channels tr[data-type=general]");
  assert.equal(await p.locator("#channels tr[data-type]").count(), 9, "one row per message type (Password reset included)");
  assert.equal(await p.locator("#channels tr[data-group]").count(), 6, "one row per group of portal notifications");
  await shot(p, "ar-phone-1-not-connected");
  await p.click("#email [data-act=ms-sign-in]");
  await p.waitForSelector("#email [data-em=on]");
  assert.ok((await p.textContent("#email")).includes("hr.box@example.test"));
  await noSideScroll(p, "settings whatsapp & e-mail (phone)");
  // a test e-mail
  await p.fill("#email input[name=em_test_to]", "me@example.test");
  await p.click("#email [data-act=em-test]");
  await p.waitForSelector("#email .ai-test-out .ai-ok");
  assert.equal(sent.length, 1); assert.equal(sent[0].message.toRecipients[0].emailAddress.address, "me@example.test");
  // the signing code: e-mail only
  assert.ok(!/\bnull\b/.test(await p.textContent("#channels")), "no stray null");
  await p.uncheck("#channels input[name=ch_otp_whatsapp]");
  await p.click("#channels button.primary");
  await saved("msg_channels", (v) => v.otp === "email");
  // a message with neither ticked is refused
  await p.reload(); await p.waitForSelector("#channels tr[data-type=contract]");
  await p.uncheck("#channels input[name=ch_contract_whatsapp]"); await p.uncheck("#channels input[name=ch_contract_email]");
  await p.click("#channels button.primary");
  await p.waitForSelector("#channels tr[data-type=contract].row-bad");
  assert.equal(setting("msg_channels").contract || "both", "both", "not saved");
  // check-in alerts: Portal only (after the saved card has drawn again)
  await p.reload(); await p.waitForSelector("#channels tr[data-group=checkin]");
  assert.ok(await p.isDisabled("#channels input[name=ng_checkin_portal]") && await p.isChecked("#channels input[name=ng_checkin_portal]"), "Portal is always on");
  await p.uncheck("#channels input[name=ng_checkin_whatsapp]"); await p.uncheck("#channels input[name=ng_checkin_email]");
  await p.uncheck("#channels input[name=ng_requests_whatsapp]");
  await p.click("#channels button.primary");
  await saved("notice_channels", (v) => v.checkin === "portal" && v.requests === "email");
  assert.equal(setting("msg_channels").otp, "email", "the signing code: still e-mail only");
  await noSideScroll(p, "notification ticks (phone)");
  await p.evaluate(() => document.querySelector("#channels [data-ng]").scrollIntoView()); await shot(p, "ar-phone-1b-notice-groups");
  // the one log shows the test
  await p.reload();
  await p.waitForSelector("#message-log li[data-channel=email][data-ok='1']");
  await shot(p, "ar-phone-2-connected");

  // the reset link's last WhatsApp failed: a warning next to its row (made-up log row)
  t.db.prepare("INSERT INTO message_log(at,type,channel,to_addr,ok,reason,via,title,test) VALUES(?,?,?,?,?,?,?,?,0)")
    .run(new Date().toISOString(), "password_reset", "whatsapp", "96891000000", 0, "iOmniHub: template not approved", "iomnihub", "Password reset");
  // 2. Admin, English, computer: disconnect
  const d = await open("en", { width: 1366, height: 900 });
  await signIn(d, "en");
  await d.goto(`${t.base}/#/settings/whatsapp`);
  await d.waitForSelector("#email [data-em=on]");
  assert.ok(await d.isChecked("#channels input[name=ch_otp_email]") && !(await d.isChecked("#channels input[name=ch_otp_whatsapp]")), "the signing code: e-mail only");
  // the general template's real names (never the old hr_notification); the reset link uses it, with the warning
  const reset = d.locator("#channels tr[data-type=password_reset]");
  assert.match(await reset.textContent(), /nama_notification · ar[\s\S]*nama_notification_en · en/);
  assert.match(await d.textContent("#channels tr[data-type=general]"), /nama_notification_en/);
  assert.ok(!(await d.textContent("#channels")).includes("hr_notification") && !(await d.content()).includes("nama_password_reset"));
  await reset.locator("[data-warn=last]").waitFor();
  assert.equal(await d.locator("#channels tr[data-type=general] [data-warn]").count(), 0);
  if (SHOTS) await d.locator("#channels table").first().screenshot({ path: `${SHOTS}/en-desktop-3c-reset-row.png` });
  await shot(d, "en-desktop-3-settings");
  await d.evaluate(() => document.querySelector("#channels [data-ng]").scrollIntoView()); await shot(d, "en-desktop-3b-notice-ticks");
  if (SHOTS) { // the app scrolls inside its own panel: scroll each card into view, then take the screen
    for (const [sel, name] of [["#channels", "4-channels"], ["#message-log", "5-log"]]) { await d.locator(sel).scrollIntoViewIfNeeded(); await d.waitForTimeout(300); await d.screenshot({ path: `${SHOTS}/en-desktop-${name}.png` }); }
  }
  const connectedBox = t.db.prepare("SELECT value FROM settings WHERE key=?").get(MS_KEY).value; // to connect it again for step 3
  await d.click("#email [data-act=ms-disconnect]");
  await d.click("dialog[open] button.danger, dialog[open] button[value=ok], dialog[open] .btn.primary");
  await d.waitForSelector("#email [data-em=off]");
  await noSideScroll(d, "settings whatsapp & e-mail (desktop)");

  // 3. A staff member (made-up, Arabic, phone): Notifications → "Notification settings (in My profile)" → My notifications
  //    under my devices: Portal ✓ locked, e-mail as Admin chose (Check-in alerts: portal only; Requests: e-mail), WhatsApp
  //    not set up here so its boxes are off
  const st = await makePerson(t.base, api, { emp_no: "NAMA-951", name_ar: "موظف تجريبي", name_en: "Test Staff", join_date: "2022-01-01", mobile: "+96890009510", email: "test.staff951@example.com" }, "staff");
  const sp = await open("ar", { width: 390, height: 844 });
  await sp.goto(`${t.base}/#/login`);
  await sp.fill("#u", st.user.username); await sp.fill("#p", "Passw0rd!" + st.emp.id); await sp.click("button[type=submit]");
  await sp.waitForSelector("header.top");
  await sp.goto(`${t.base}/#/notifications`);
  await sp.click("[data-act=my-notif-settings]");
  await sp.waitForSelector("#my-notifications tr[data-group=checkin]");
  assert.ok(await sp.evaluate(() => { const d = document.querySelector(".devices-card"), n = document.querySelector("#my-notifications"); return !!d && !!(d.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING); }), "under my devices");
  const box = (g, ch) => `#my-notifications input[name=my_${g}_${ch}]`;
  assert.ok(await sp.isChecked(box("checkin", "portal")) && await sp.isDisabled(box("checkin", "portal")), "the portal: always");
  // no mailbox connected: e-mail is locked, with the reason
  assert.ok(await sp.isDisabled(box("requests", "email")), "no mailbox: e-mail locked");
  assert.match(await sp.getAttribute(`#my-notifications tr[data-group=requests] label:has(${box("requests", "email").replace("#my-notifications ", "")})`, "title"), /غير مربوط/);
  // the mailbox connected again (as before step 2), and an e-mail address on the profile: e-mail is mine to choose
  setSetting(t.db, MS_KEY, JSON.parse(connectedBox)); // through the server, so its settings cache sees it
  await sp.reload(); await sp.waitForSelector("#my-notifications tr[data-group=checkin]");
  assert.ok(!(await sp.isChecked(box("checkin", "email"))) && await sp.isChecked(box("requests", "email")), "e-mail: the company default until I change it");
  assert.ok(await sp.isDisabled(box("requests", "whatsapp")), "no WhatsApp set up: not mine to tick");
  assert.equal(await sp.getAttribute(`#my-notifications tr[data-group=requests] label:has(${box("requests", "email").replace("#my-notifications ", "")})`, "title"), "البريد الإلكتروني", "the name on hover");
  // e-mail is my own choice: turn it on for check-in alerts (Admin's default: off) — saved, the default shown, kept after a reload
  assert.ok(!(await sp.isDisabled(box("checkin", "email"))), "e-mail: mine to tick");
  await sp.click(box("checkin", "email"));
  await sp.waitForSelector("#my-notifications tr[data-group=checkin] .mnp-default");
  assert.deepEqual(JSON.parse(t.db.prepare("SELECT notice_prefs FROM employees WHERE id=?").get(st.emp.id).notice_prefs), { checkin: { email: true } });
  await sp.reload(); await sp.waitForSelector("#my-notifications tr[data-group=checkin]");
  assert.ok(await sp.isChecked(box("checkin", "email")), "kept");
  await sp.click("#my-notifications [data-act=mnp-reset]");
  await sp.waitForFunction(() => !document.querySelector("#my-notifications [data-act=mnp-reset]"));
  assert.ok(!(await sp.isChecked(box("checkin", "email"))), "back to the company default");
  await noSideScroll(sp, "my notifications (phone)");
  await shot(sp, "ar-phone-6-my-notifications");
  assert.deepEqual(pageErrors, []);
  console.log("e2e messages: OK");
} finally {
  await browser.close();
  await t.close();
  fake.close();
}
