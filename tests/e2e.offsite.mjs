// End-to-end (Playwright): Settings › Backup › off-site backups. Admin adds an S3-compatible destination (a fake local
// S3 server), tests it, adds a schedule, runs it now and sees it done in Recent backups; Arabic and English, iPad and phone.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient } from "./helpers.mjs";
import { fakeS3 } from "./fake-storage.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const AK = "AKIAE2ETESTKEY0001", SK = "e2e/Secret+Key/0123456789abcdefWXYZ";
const s3 = await fakeS3({ accessKey: AK, secretKey: SK, region: "eu-west-1" });
const t = await boot({ FAKE_TODAY: "2026-12-11" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  await adminClient(t.base); // first sign-in done: the password is now NewAdmin#2026
  const open = async (lang, viewport) => {
    const ctx = await browser.newContext({ viewport });
    await ctx.addInitScript((l) => { if (!localStorage.getItem("hr_lang_set")) { localStorage.setItem("hr_lang", l); localStorage.setItem("hr_lang_set", "1"); } }, lang);
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    await p.goto(`${t.base}/#/login`);
    await p.fill("#u", "admin"); await p.fill("#p", "NewAdmin#2026"); await p.click("button[type=submit]");
    await p.waitForSelector("header.top");
    if ((await p.getAttribute("html", "lang")) !== lang) { await p.click("header button.lang-btn"); await p.waitForFunction((l) => document.documentElement.lang === l, lang); }
    return p;
  };
  const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
  const ipad = { width: 820, height: 1180 }, phone = { width: 390, height: 844 };

  // English, iPad: add an S3-compatible destination
  const p = await open("en", ipad);
  await p.goto(`${t.base}/#/settings/backup`);
  await p.waitForSelector("#offsite h2");
  assert.match(await p.textContent("#offsite"), /No destination yet/);
  assert.equal(await p.isDisabled("#offsite-schedules button:has-text('Add schedule')"), true, "a schedule needs a destination first");
  await p.click("text=Add destination");
  await shot(p, "en-ipad-1-pick");
  await p.click(".os-types button:has-text('S3-compatible')");
  await p.fill(".os-form input[name=name]", "Test storage");
  await p.fill(".os-form input[name=endpoint]", s3.url);
  await p.fill(".os-form input[name=region]", "eu-west-1");
  await p.fill(".os-form input[name=bucket]", "nama-e2e");
  await p.fill(".os-form input[name=access_key]", AK);
  await shot(p, "en-ipad-2-form");
  await p.click(".os-form button[type=submit]");
  await p.waitForFunction(() => document.querySelector("[data-field=secret_key] .field-err")?.textContent.trim(), null, { timeout: 5000 }); // the missing secret is pointed out
  await p.fill(".os-form input[name=secret_key]", SK);
  await p.click(".os-form button[type=submit]");
  // saved: back to the list (a read-only table); ✏️ opens the destination's page with Test and Delete
  await p.waitForSelector("tr[data-dest]");
  assert.match(await p.textContent("tr[data-dest]"), /Test storage.*nama-e2e\/nama-hr/s);
  assert.equal(await p.locator("tr[data-dest] [data-act=delete]").count(), 0, "no Delete in the row");
  await p.click("tr[data-dest] [data-act=edit]");
  await p.waitForSelector(".os-item[data-dest] [data-act=back], #offsite [data-act=back]");
  assert.equal(await p.locator("#offsite [data-act=delete]").count(), 1, "Delete is on the page");
  // test it
  await p.click(".os-item[data-dest] button:has-text('Test')");
  await p.waitForSelector(".os-item[data-dest] .note.ai-ok");
  await p.click("#offsite [data-act=back]");
  await p.waitForSelector("tr[data-dest] [data-act=edit]");
  // a schedule, then run it now
  await p.click("text=Add schedule");
  await p.fill("#offsite-schedules input[name=name]", "Nightly to S3");
  await p.selectOption("#offsite-schedules select[name=freq]", "weekly");
  assert.equal(await p.isVisible("#offsite-schedules select[name=weekday]"), true);
  assert.equal(await p.isVisible("#offsite-schedules select[name=monthday]"), false);
  await p.selectOption("#offsite-schedules select[name=weekday]", "4");
  await p.fill("#offsite-schedules input[name=keep]", "5");
  await shot(p, "en-ipad-3-schedule");
  await p.click("#offsite-schedules button[type=submit]");
  await p.waitForSelector("tr[data-schedule]");
  assert.match(await p.textContent("tr[data-schedule]"), /Nightly to S3.*Every Thursday at 02:00.*next: \d{2}\/\d{2}\/\d{4} 02:00.*5/s);
  await p.click("tr[data-schedule] button:has-text('Run now')");
  await p.waitForSelector("#offsite-runs tr[data-run] .badge.b-approved", { timeout: 30000 });
  assert.ok([...s3.objects.keys()].some((k) => k.startsWith("nama-hr/") && k.endsWith(".db")), "the full backup is in the bucket");
  assert.ok([...s3.objects.keys()].some((k) => k.endsWith(".zip")), "and the HR backup");
  await shot(p, "en-ipad-4-done");

  // Arabic, iPad and phone: the same page, right to left, nothing wider than the screen
  const a = await open("ar", ipad);
  await a.goto(`${t.base}/#/settings/backup`);
  await a.waitForSelector("#offsite-runs tr[data-run]");
  assert.match(await a.textContent("#offsite"), /النسخ الاحتياطي الخارجي/);
  assert.match(await a.textContent("#offsite-schedules"), /كل خميس الساعة 02:00/);
  await shot(a, "ar-ipad-1");
  await a.setViewportSize(phone); await a.waitForTimeout(150);
  assert.equal(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, "no sideways scroll on a phone");
  await shot(a, "ar-phone-1");
  await a.click("tr[data-dest] [data-act=edit]");
  await a.waitForSelector(".os-form input[name=secret_key]");
  assert.match(await a.getAttribute(".os-form input[name=secret_key]", "placeholder"), /WXYZ/, "the saved secret shows only its last 4");
  assert.equal(await a.inputValue(".os-form input[name=secret_key]"), "");
  assert.equal(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, "the form fits a phone");
  await shot(a, "ar-phone-2-edit");
  assert.deepEqual(pageErrors, []);
  console.log("e2e off-site backups: ok");
} finally {
  await browser.close();
  await t.close();
  s3.close();
}
