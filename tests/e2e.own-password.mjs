// End-to-end (Playwright): every user's own password. On a phone: the sign-in page's “Forgot password?” → the link
// arrives by e-mail → “Choose a new password” → signed in. On a desktop in dark mode: Users shows the password status,
// “Export to Excel” downloads the file, “Import from Excel” shows the preview, and Settings › Backup offers the backup
// without media. No sideways scroll. Made-up data.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
const t = await boot({ PUBLIC_URL: "" });
const browser = await chromium.launch();
const pageErrors = [], mails = [];
const sideways = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const shot = (p, n) => (SHOTS ? p.screenshot({ path: path.join(SHOTS, n + ".png"), fullPage: false }) : null);
setTransport(async (m) => { mails.push(m); });
try {
  const admin = await adminClient(t.base);
  const s = await makePerson(t.base, admin, { emp_no: "NAMA-961", name_ar: "موظفة تجريبية", name_en: "Sample Staff", join_date: "2022-01-01", email: "sample961@example.test" }, "staff");

  // ---- phone, light: forgot password
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const p = await ctx.newPage(); p.on("pageerror", (e) => pageErrors.push(e.message));
  await p.goto(`${t.base}/#/login`);
  await p.click("[data-forgot]");
  await p.waitForSelector("#fw");
  await shot(p, "forgot-phone");
  await p.fill("#fw", "sample961@example.test"); await p.click("button[type=submit]");
  await p.waitForSelector("[data-fp=sent]");
  assert.equal(await sideways(p), false, "no sideways scroll (forgot)");
  const link = /https?:\/\/[^\s]+#\/reset\/[A-Za-z0-9_-]+/.exec(mails.at(-1).text)[0];
  await p.goto(link);
  await p.waitForSelector("#pn");
  assert.equal(await p.inputValue("#pu"), s.user.username);
  await shot(p, "reset-phone");
  await p.fill("#pn", "Chosen#Pass961"); await p.fill("#pf", "Chosen#Pass961"); await p.click("button[type=submit]");
  await p.waitForSelector("header.top");
  assert.ok(!(await p.evaluate(() => location.hash)).includes("reset"), "the link leaves the address bar");
  await p.goto(link); await p.waitForSelector("[data-fp=invalid]"); // used once
  await ctx.close();

  // ---- desktop, dark: Users and Backup (Admin)
  const dctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: "dark", acceptDownloads: true, deviceScaleFactor: SHOTS ? 2 : 1 });
  const d = await dctx.newPage(); d.on("pageerror", (e) => pageErrors.push(e.message));
  await d.goto(`${t.base}/#/login`); await d.fill("#u", "admin"); await d.fill("#p", "NewAdmin#2026"); await d.click("button[type=submit]"); await d.waitForSelector("header.top");
  await d.goto(`${t.base}/#/users`);
  await d.waitForSelector("[data-pw]");
  assert.equal(await d.getAttribute(`tr:has-text("${s.user.username}") [data-pw]`, "data-pw"), "own");
  const [dl] = await Promise.all([d.waitForEvent("download"), d.click("[data-us=export]")]);
  assert.match(dl.suggestedFilename(), /^nama-hr-users-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const file = path.join(t.dataDir, "users.xlsx"); await dl.saveAs(file);
  assert.ok(fs.statSync(file).size > 1000);
  await shot(d, "users-desktop-dark");
  // import the same file with one role changed (edited with SheetJS in the page)
  await d.click("[data-us=import]");
  await d.setInputFiles("[data-us=file]", file);
  await d.waitForSelector("[data-us=preview] .badge");
  assert.ok(await d.isDisabled("[data-us=apply]"), "nothing to change: nothing to apply");
  await shot(d, "import-preview-desktop-dark");
  await d.keyboard.press("Escape");
  await d.goto(`${t.base}/#/settings/backup`);
  await d.waitForSelector("[data-bk=nomedia]");
  assert.equal(await d.getAttribute("[data-bk=nomedia]", "href"), "/api/admin/backup?media=0");
  await shot(d, "backup-desktop-dark");
  assert.equal(await sideways(d), false, "no sideways scroll (desktop)");
  // a phone in dark mode: the users page doesn't scroll sideways
  const pd = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "dark" });
  const q = await pd.newPage(); q.on("pageerror", (e) => pageErrors.push(e.message));
  await q.goto(`${t.base}/#/login`); await q.fill("#u", "admin"); await q.fill("#p", "NewAdmin#2026"); await q.click("button[type=submit]"); await q.waitForSelector("header.top");
  await q.goto(`${t.base}/#/users`); await q.waitForSelector("[data-pw]");
  assert.equal(await sideways(q), false, "no sideways scroll (users, phone)");
  await shot(q, "users-phone-dark");
  assert.deepEqual(pageErrors, []);
  console.log("e2e own password: ok");
} finally { setTransport(undefined); await browser.close(); await t.close(); }
