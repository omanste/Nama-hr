// End-to-end (Playwright): the public careers page (#/careers). A visitor (Arabic, phone, not signed in) sees the open
// vacancies newest first, searches and filters by department, opens «Apply» (the vacancy's application page), and the
// cards have «Copy link» and «Share on WhatsApp»; English on a computer and dark mode; no sideways scroll. HR sees the
// page's link and QR code in Recruitment › Vacancies; when HR turns the page off in Settings › Recruitment it says so.
// With no open vacancy it shows the polite «no open vacancies». Every title and name is made up.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const t = await boot({ FAKE_TODAY: "2026-12-14" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const page = async (lang, viewport, scheme = "light") => {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme });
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

  // nothing open yet: the polite message
  const v = await page("ar", { width: 390, height: 844 });
  await v.goto(`${t.base}/#/careers`);
  await v.waitForSelector("[data-careers=none]");
  await shot(v, "ar-phone-0-none");

  const d1 = (await admin.post("/api/departments", { name_ar: "قسم المبيعات التجريبي", name_en: "Test Sales" })).data;
  const d2 = (await admin.post("/api/departments", { name_ar: "قسم المالية التجريبي", name_en: "Test Finance" })).data;
  const dep = (d) => (d.department ? d.department.id : d.id);
  const mk = (title_ar, title_en, department_id, status = "open") => admin.post("/api/vacancies", { title_ar, title_en, desc_ar: "وصف تجريبي", needed: 2, closes_on: "2027-01-31", department_id, questions: [], status });
  await mk("محاسب تجريبي", "Test Accountant", dep(d2));
  const sales = (await mk("مندوب مبيعات تجريبي", "Test Sales Rep", dep(d1))).data.vacancy;
  await mk("مسودة تجريبية", "Test Draft", dep(d1), "draft");

  await v.reload();
  await v.waitForSelector(".cr-card");
  assert.equal(await v.locator(".cr-card").count(), 2, "drafts never show");
  assert.ok((await v.locator(".cr-card h2").first().textContent()).includes("مندوب"), "newest first");
  assert.equal(await v.getAttribute(".cr-card [data-act=share-wa]", "href").then((h) => h.startsWith("https://wa.me/?text=")), true);
  await noSideScroll(v, "careers (phone)");
  await shot(v, "ar-phone-1-list");
  await v.fill(".cr-tools input[name=q]", "محاسب");
  assert.equal(await v.locator(".cr-card").count(), 1);
  await v.fill(".cr-tools input[name=q]", "");
  await v.selectOption(".cr-tools select[name=dept]", "قسم المبيعات التجريبي");
  assert.equal(await v.locator(".cr-card").count(), 1);
  await v.click(".cr-card [data-act=apply]");
  await v.waitForSelector(".ap-form");
  assert.ok(v.url().endsWith(`/#/apply/${sales.token}`));

  // English, computer, dark
  const e = await page("en", { width: 1440, height: 900 }, "dark");
  await e.goto(`${t.base}/#/careers`);
  await e.waitForSelector(".cr-card");
  assert.equal(await e.textContent(".cr-hero h1"), "Careers");
  await noSideScroll(e, "careers (computer)");
  await shot(e, "en-desktop-2-dark");

  // HR: the link and the QR code in Recruitment › Vacancies; the switch
  const h = await page("ar", { width: 1440, height: 900 });
  await h.goto(`${t.base}/#/login`);
  await h.fill("#u", "admin"); await h.fill("#p", "NewAdmin#2026"); await h.click("button[type=submit]");
  await h.waitForSelector("header.top");
  await h.goto(`${t.base}/#/recruitment?tab=vacancies`);
  await h.waitForSelector("[data-careers-box=on] input");
  assert.ok((await h.inputValue("[data-careers-box=on] input")).endsWith("/#/careers"));
  await h.goto(`${t.base}/#/settings/recruitment`);
  await h.waitForSelector("#rec-careers input[name=careers_on]");
  await h.uncheck("#rec-careers input[name=careers_on]");
  await h.click("#rec-careers button.primary");
  await h.waitForFunction(() => document.querySelector("#rec-careers input[name=careers_on]") && !document.querySelector("#rec-careers input[name=careers_on]").checked && !document.querySelector("#rec-careers.dirty"));
  await e.reload();
  await e.waitForSelector("[data-careers=off]");
  assert.deepEqual(pageErrors, []);
  console.log("e2e careers: OK");
} finally {
  await browser.close();
  await t.close();
}
