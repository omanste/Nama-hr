// End-to-end (Playwright): a page left open while a new version is deployed moves to it by itself — on the next page
// change (landing on the page that was tapped), or when the app comes back to the screen with nothing typed; never
// twice for the same version, and never over a half-filled form. A new deploy is imitated by rewriting the server's
// X-App-Version on the API answers. Arabic phone and English iPad. Made-up people only.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-12-09" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const hr = await makePerson(t.base, admin, { emp_no: "V2", name_ar: "الموارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  for (const [lang, viewport] of [["ar", { width: 390, height: 844 }], ["en", { width: 820, height: 1180 }]]) {
    const ctx = await browser.newContext({ viewport, hasTouch: true });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    await p.goto(`${t.base}/#/login`);
    await p.fill("#u", "v2"); await p.fill("#p", "Passw0rd!" + hr.emp.id); await p.click("button[type=submit]");
    await p.waitForSelector("header.top");
    if ((await p.getAttribute("html", "lang")) !== lang) { await p.click("header button.lang-btn"); await p.waitForFunction((l) => document.documentElement.lang === l, lang); }
    const label = `${lang} ${viewport.width}`;
    const mark = () => p.evaluate(() => { window.__old = 1; });
    const reloaded = () => p.evaluate(() => !window.__old);
    const go = async (hash, sel) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForFunction((h) => location.hash === h, hash); await p.waitForSelector(sel); await p.waitForTimeout(400); };

    // the same version: moving between pages never reloads
    await mark(); await go("#/hr-updates", ".gd-tabs");
    assert.equal(await reloaded(), false, `${label}: no reload while current`);

    // a new deploy: the next API answer says so → the next page change reloads, on the page that was tapped
    await p.route("**/api/**", async (route) => { const r = await route.fetch(); await route.fulfill({ response: r, headers: { ...r.headers(), "x-app-version": "new0000000" } }); });
    await p.evaluate(() => import(document.querySelector('script[src*="app.js"]').src.replace("app.js", "api.js")).then((m) => m.api.get("/api/health")));
    await mark();
    // a real tap on a link
    await p.tap(".gd-tabs a[href='#/hr-updates/guides']");
    await p.waitForFunction(() => location.hash === "#/hr-updates/guides" && !window.__old, null, { timeout: 15000 });
    await p.waitForSelector(".gd-list-cards");
    assert.equal(await reloaded(), true, `${label}: reloaded to the new version`);
    assert.equal(await p.evaluate(() => location.hash), "#/hr-updates/guides", `${label}: on the page that was tapped`);

    // the server still answers the other version after the reload: no second reload (no loop)
    await mark(); await go("#/hr-updates", ".upd-tiles");
    assert.equal(await reloaded(), false, `${label}: never twice for the same version`);

    // back to the screen after a while: something typed on the page → no reload; an untouched page → reload
    const hideShow = () => p.evaluate(async () => {
      window.__hrStaleAfter = 0;
      let vis = "hidden"; Object.defineProperty(document, "visibilityState", { configurable: true, get: () => vis });
      document.dispatchEvent(new Event("visibilitychange")); await new Promise((r) => setTimeout(r, 20));
      vis = "visible"; document.dispatchEvent(new Event("visibilitychange"));
    });
    await p.evaluate(() => sessionStorage.removeItem("hr_reload_to"));
    await mark();
    await p.fill(".toolbar input[type=search]", "draft");
    await hideShow(); await p.waitForTimeout(1500);
    assert.equal(await reloaded(), false, `${label}: no reload over typed text`);
    await go("#/hr-updates/guides", ".gd-list-cards").catch(() => {});
    await p.waitForFunction(() => !window.__old, null, { timeout: 15000 }); // the page change reloads instead
    await p.evaluate(() => sessionStorage.removeItem("hr_reload_to"));
    await p.waitForSelector(".gd-list-cards");
    await mark();
    await hideShow();
    await p.waitForFunction(() => !window.__old, null, { timeout: 15000 });
    await p.waitForSelector(".gd-list-cards");
    assert.equal(await p.evaluate(() => location.hash), "#/hr-updates/guides", `${label}: same page after the reload`);
    await ctx.close();
  }
  assert.deepEqual(pageErrors, []);
  console.log("e2e version reload: ok");
} finally { await browser.close(); }
process.exit(0);
