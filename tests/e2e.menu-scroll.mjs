// End-to-end (Playwright): the side menu keeps where it was scrolled when a page opens; the active item is brought into
// view only when it is hidden (a refresh, a link); the new page itself opens at the top. Phone / tablet "More" opens
// again where it was. Test data only.
// Run: npm run test:e2e
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { boot, adminClient } from "./helpers.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-12-19" });
const browser = await chromium.launch();
const signIn = async (p) => {
  await p.goto(`${t.base}/#/login`); await p.waitForSelector("#u");
  await p.fill("#u", "admin"); await p.fill("#p", "NewAdmin#2026"); await p.click("form button[type=submit]");
  await p.waitForSelector("header.top");
};
const settle = (p) => p.waitForTimeout(700);
await adminClient(t.base);
try {
  // computer and tablet (landscape): the side menu
  for (const vp of [{ width: 1366, height: 600 }, { width: 1024, height: 560 }]) {
    const c = await browser.newContext({ viewport: vp });
    const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await signIn(p); await settle(p);
    const side = "nav.side";
    const max = await p.$eval(side, (s) => s.scrollHeight - s.clientHeight);
    assert.ok(max > 50, `${vp.width}: the menu is longer than the screen`);
    // scroll the menu to the bottom and click the last item: the menu stays where it was
    await p.$eval(side, (s) => { s.scrollTop = s.scrollHeight; });
    const y0 = await p.$eval(side, (s) => s.scrollTop);
    const last = p.locator(`${side} a`).last();
    const href = await last.getAttribute("href");
    await last.click(); await p.waitForFunction((h) => location.hash.startsWith(h), href); await settle(p);
    assert.equal(await p.$eval(side, (s) => s.scrollTop), y0, `${vp.width}: the menu keeps its scroll position`);
    assert.equal(await p.$eval(`${side} a[aria-current="page"]`, (a) => a.getAttribute("href")), href);
    assert.equal(await p.$eval("main", (m) => m.scrollTop), 0, "the new page opens at the top");
    // a visible item a little higher: no move
    const vis = await p.$$eval(`${side} a`, (as) => { const s = document.querySelector("nav.side").getBoundingClientRect(); const i = as.findIndex((a) => { const r = a.getBoundingClientRect(); return r.top >= s.top + 40 && r.bottom <= s.bottom - 40 && a.getAttribute("aria-current") !== "page"; }); return i; });
    assert.ok(vis >= 0);
    await p.locator(`${side} a`).nth(vis).click(); await settle(p);
    assert.equal(await p.$eval(side, (s) => s.scrollTop), y0, `${vp.width}: clicking a visible item never moves the menu`);
    // the page was scrolled, then a new page: it opens at the top, the menu stays
    await p.$eval("main", (m) => { m.scrollTop = 400; });
    await p.locator(`${side} a`).nth(vis - 1).click(); await settle(p);
    assert.equal(await p.$eval("main", (m) => m.scrollTop), 0);
    assert.equal(await p.$eval(side, (s) => s.scrollTop), y0);
    // a link to the last item, opened with the menu at the top: the active item is brought into view
    await p.goto(`${t.base}/#/`); await settle(p);
    await p.$eval(side, (s) => { s.scrollTop = 0; });
    await p.evaluate(() => sessionStorage.removeItem("hr_menu_y"));
    await p.goto(`${t.base}/${href}`); await p.reload(); await p.waitForSelector(`${side} a[aria-current="page"]`); await p.waitForTimeout(1200);
    const inView = await p.$eval(`${side} a[aria-current="page"]`, (a) => { const s = a.closest("nav").getBoundingClientRect(), r = a.getBoundingClientRect(); return r.top >= s.top - 1 && r.bottom <= s.bottom + 1; });
    assert.ok(inView, `${vp.width}: after a refresh the active item is visible`);
    assert.deepEqual(errs, []);
    await c.close();
  }
  // phone and tablet (portrait): "More"
  for (const vp of [{ width: 390, height: 700, isMobile: true }, { width: 768, height: 600 }]) {
    const c = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.isMobile });
    const p = await c.newPage();
    await signIn(p);
    await p.click('nav.bottom a[href="#/menu"]'); await p.waitForSelector("main .list a.item"); await settle(p);
    await p.$eval("main", (m) => { m.scrollTop = m.scrollHeight; });
    const y0 = await p.$eval("main", (m) => m.scrollTop);
    assert.ok(y0 > 50, `${vp.width}: More is longer than the screen`);
    const item = p.locator('main .list a.item:not([href="#/notifications"]):not([href^="#/me"]):not([href="#/password"])').last();
    await item.click(); await settle(p);
    assert.equal(await p.$eval("main", (m) => m.scrollTop), 0, "the chosen page opens at the top");
    await p.click('nav.bottom a[href="#/menu"]'); await p.waitForSelector("main .list a.item"); await settle(p);
    assert.ok(Math.abs(await p.$eval("main", (m) => m.scrollTop) - y0) <= 2, `${vp.width}: More opens again where it was`);
    await c.close();
  }
  console.log("e2e menu-scroll: ok");
} finally { await browser.close(); await t.close(); }
