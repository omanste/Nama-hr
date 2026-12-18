// End-to-end (Playwright): Admin › System health. Admin (Arabic, computer) finds it in the menu: server, database and
// disk, backups, background jobs and response times (the main routes, timed by their pattern); switching to English
// redraws it in English (the English texts load on demand). On a phone (dark) there is no sideways scroll. HR has no
// link and can't open it. Each page loads only its own language's texts. Made-up data only.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const t = await boot();
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const hr = await makePerson(t.base, admin, { emp_no: "NAMA-951", name_ar: "موارد تجريبي", name_en: "Test HR", join_date: "2020-01-01" }, "hr");
  await admin.get(`/api/employees/${hr.emp.id}`);
  t.app.ctx.health.job("nightly_backup", () => { throw new Error("disk full (test)"); });

  const open = async (lang, viewport, scheme = "light") => {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme });
    await ctx.addInitScript((l) => localStorage.setItem("hr_lang", l), lang);
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    const scripts = [];
    p.on("request", (q) => { if (q.resourceType() === "script") scripts.push(new URL(q.url()).pathname); });
    p.scripts = scripts;
    return p;
  };
  const signIn = async (p, user, pw) => {
    await p.goto(`${t.base}/#/login`);
    await p.fill("#u", user); await p.fill("#p", pw); await p.click("button[type=submit]");
    await p.waitForSelector("header.top");
  };
  const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };

  // Admin, Arabic, computer
  const a = await open("ar", { width: 1366, height: 900 });
  await signIn(a, "admin", "NewAdmin#2026");
  assert.ok(a.scripts.includes("/js/i18n-dict.ar.js") && !a.scripts.includes("/js/i18n-dict.en.js") && !a.scripts.includes("/js/i18n-dict.js"), `only the Arabic texts at start: ${a.scripts.filter((s) => s.includes("i18n"))}`);
  await a.click('a[href="#/system-health"]');
  await a.waitForSelector('[data-sh="routes"]');
  assert.equal((await a.textContent("h1")).trim(), "صحة النظام");
  for (const k of ["uptime", "server", "db", "backups", "jobs-list", "routes"]) assert.equal(await a.locator(`[data-sh="${k}"]`).count(), 1, k);
  const routes = await a.textContent('[data-sh="routes"]');
  assert.match(routes, /\/api\/employees\/:id/, "timed by the route pattern");
  const job = await a.textContent('tr[data-job="nightly_backup"]');
  assert.match(job, /disk full \(test\)/, "a failed job shows its error");
  assert.equal((await a.textContent('[data-sh="jobs"] .n')).trim(), "1");
  await shot(a, "system-health-ar");
  // to English: the English texts arrive, the page redraws in English
  await a.click("header button.lang-btn");
  await a.waitForFunction(() => document.documentElement.lang === "en");
  await a.waitForFunction(() => (document.querySelector("h1") || {}).textContent === "System health");
  assert.match(await a.textContent('[data-sh="server"]'), /Uptime/);
  assert.ok(a.scripts.includes("/js/i18n-dict.en.js"));
  await shot(a, "system-health-en");
  await a.click("header button.lang-btn"); // back to Arabic for the next pages
  await a.waitForFunction(() => document.documentElement.lang === "ar");

  // Admin on a phone, dark: no sideways scroll
  const m = await open("ar", { width: 390, height: 844 }, "dark");
  await signIn(m, "admin", "NewAdmin#2026");
  await m.goto(`${t.base}/#/system-health`); await m.waitForSelector('[data-sh="routes"]');
  const [sw, w] = await m.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  assert.ok(sw <= w + 1, `no sideways scroll on a phone (${sw} > ${w})`);
  await shot(m, "system-health-phone");

  // HR: no link, and the page doesn't open
  const h = await open("en", { width: 1366, height: 900 });
  await signIn(h, hr.user.username, "Passw0rd!" + hr.emp.id);
  assert.equal(await h.locator('a[href="#/system-health"]').count(), 0, "HR has no link");
  await h.goto(`${t.base}/#/system-health`); await h.waitForTimeout(800);
  assert.equal(await h.locator('[data-sh="server"]').count(), 0, "HR can't open it");
  assert.equal((await hr.c.get("/api/admin/health")).status, 403);

  assert.deepEqual(pageErrors, []);
  console.log("e2e system health: OK");
} finally {
  await browser.close();
  await t.close();
}
