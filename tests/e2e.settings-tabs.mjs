// End-to-end (Playwright): Settings tabs. Admin (English, 1366 px) presses tabs: each opens below the tabs on the same
// page (no new page, no jump), the address changes to #/settings?tab=…, Back / Forward and a shared link open the same
// tab, an older #/settings/<tab> link is rewritten, the tabs stay at the top while the panel scrolls, every tab is full
// width. Tablet (900 px): the tabs wrap, no dropdown; phone (390 px): the dropdown only. Test data only.
// Run: npm run test:e2e
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { boot, adminClient, ADMIN } from "./helpers.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-12-19" });
const browser = await chromium.launch();
try {
  await adminClient(t.base);
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await ctx.addInitScript(() => localStorage.setItem("hr_lang", "en"));
  const pg = await ctx.newPage(); const errs = []; pg.on("pageerror", (e) => errs.push(e.message));
  await pg.goto(`${t.base}/#/login`); await pg.fill("#u", ADMIN.username); await pg.fill("#p", "NewAdmin#2026"); await pg.click("button[type=submit]");
  await pg.waitForSelector("header.top");
  await pg.goto(`${t.base}/#/settings`); await pg.waitForSelector(".st-tab.on[data-tab=org]");
  await pg.evaluate(() => { window.__mark = document.getElementById("main"); window.__head = document.querySelector(".st-tabs"); });
  const y0 = await pg.$eval(".st-tabs", (e) => e.getBoundingClientRect().top);
  for (const k of ["ai", "pantry", "trips"]) {
    await pg.click(`.st-tab[data-tab=${k}]`);
    await pg.waitForSelector(`.st-tab.on[data-tab=${k}]`);
    assert.ok(pg.url().endsWith(`#/settings?tab=${k}`), pg.url());
    const same = await pg.evaluate(() => window.__mark === document.getElementById("main") && window.__head === document.querySelector(".st-tabs"));
    assert.ok(same, "no re-render");
    assert.equal(await pg.$eval(".st-tabs", (e) => e.getBoundingClientRect().top), y0, "no jump");
    assert.equal(await pg.locator(".st-tab.on").count(), 1);
    assert.ok(await pg.evaluate(() => document.getElementById("main").classList.contains("page-wide")), "full width");
  }
  // sticky: scroll the panel, tabs stay
  await pg.click(".st-tab[data-tab=whatsapp]"); await pg.waitForTimeout(800);
  await pg.$eval(".st-panel", (p) => p.scrollTop = 800);
  assert.equal(await pg.$eval(".st-tabs", (e) => e.getBoundingClientRect().top), y0, "sticky");
  await pg.goBack(); await pg.waitForSelector(".st-tab.on[data-tab=trips]"); assert.ok(pg.url().endsWith("tab=trips"));
  await pg.goBack(); await pg.waitForSelector(".st-tab.on[data-tab=pantry]");
  await pg.goForward(); await pg.waitForSelector(".st-tab.on[data-tab=trips]");
  // shared link and old link
  const p2 = await ctx.newPage(); await p2.goto(`${t.base}/#/settings?tab=ai`); await p2.waitForSelector(".st-tab.on[data-tab=ai]");
  await p2.goto(`${t.base}/#/settings/law`); await p2.waitForSelector(".st-tab.on[data-tab=law]"); assert.ok(p2.url().endsWith("#/settings?tab=law"), p2.url());
  // phone: dropdown only
  await p2.setViewportSize({ width: 390, height: 844 }); await p2.waitForTimeout(200);
  assert.equal(await p2.$eval(".st-tabs", (e) => getComputedStyle(e).display), "none");
  assert.equal(await p2.$eval(".st-pick", (e) => getComputedStyle(e).display), "block");
  await p2.selectOption(".st-pick", "pantry"); await p2.waitForFunction(() => location.hash === "#/settings?tab=pantry");
  // tablet 900: wrap, no dropdown
  await p2.setViewportSize({ width: 900, height: 1000 }); await p2.waitForTimeout(200);
  assert.equal(await p2.$eval(".st-pick", (e) => getComputedStyle(e).display), "none");
  assert.ok(await p2.$eval(".st-tabs", (e) => e.scrollWidth <= e.clientWidth + 1), "tablet no sideways scroll");
  assert.deepEqual(errs, []);
  console.log("e2e settings tabs: ok");
} finally { await browser.close(); await t.close(); }
