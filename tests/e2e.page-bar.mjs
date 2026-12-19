// End-to-end (Playwright): a sticky bar never covers what sits above it. The profile's bar (its tabs) used to paint a 32px
// band over the photo and action buttons above it; the band is now painted only while a bar is stuck at the top (app.js
// markStuck). Checked on a profile opened by Admin, on a computer and a phone, at the top and scrolled. Test data only.
// Run: npm run test:e2e
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-12-19" });
const browser = await chromium.launch();
try {
  const admin = await adminClient(t.base);
  const st = await makePerson(t.base, admin, { emp_no: "T-601", name_ar: "موظف تجريبي", name_en: "Test Staff", join_date: "2023-01-01" }, "staff");
  for (const vp of [{ width: 1366, height: 900 }, { width: 390, height: 844, isMobile: true }]) {
    const c = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.isMobile });
    const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(`${t.base}/#/login`); await p.waitForSelector("#u");
    await p.fill("#u", "admin"); await p.fill("#p", "NewAdmin#2026"); await p.click("form button[type=submit]"); await p.waitForSelector("header.top");
    await p.goto(`${t.base}/#/staff/${st.emp.id}`); await p.waitForSelector(".page-bar"); await p.waitForTimeout(300);
    // at the top: no band, and every photo / action button is fully visible (the point at its top edge is the button)
    const top = await p.evaluate(() => {
      const bar = document.querySelector(".page-bar");
      const covered = [...document.querySelectorAll(".profile-head .btn")].filter((x) => {
        const q = x.getBoundingClientRect();
        return [q.top + 2, q.top + q.height / 2, q.bottom - 2].some((y) => { const e = document.elementFromPoint(q.left + q.width / 2, y); return !e || !(e === x || x.contains(e)); });
      }).map((x) => x.textContent.trim());
      return { shadow: getComputedStyle(bar).boxShadow, stuck: bar.classList.contains("stuck"), covered, n: document.querySelectorAll(".profile-head .btn").length };
    });
    assert.equal(top.shadow, "none", `${vp.width}: no band while the bar is in its place`);
    assert.equal(top.stuck, false);
    assert.ok(top.n >= 6, "the photo and Admin buttons are there");
    assert.deepEqual(top.covered, [], `${vp.width}: nothing above the bar is covered`);
    // the Admin buttons: Disable in danger style, none cut off (they wrap)
    const btns = await p.$$eval(".profile-head > .row .btn", (xs) => xs.map((x) => { const q = x.getBoundingClientRect(); return { text: x.textContent.trim(), danger: x.classList.contains("danger"), fits: q.left >= -1 && q.right <= innerWidth + 1 }; }));
    assert.ok(btns.every((b) => b.fits), `${vp.width}: the header buttons wrap, never cut`);
    assert.ok(btns.find((b) => /تعطيل|Disable/.test(b.text)).danger);
    // scrolled: the bar sticks and paints its band
    await p.evaluate(() => { document.querySelector("main").scrollTop = 600; });
    await p.waitForFunction(() => document.querySelector(".page-bar").classList.contains("stuck"));
    assert.notEqual(await p.evaluate(() => getComputedStyle(document.querySelector(".page-bar")).boxShadow), "none");
    await p.evaluate(() => { document.querySelector("main").scrollTop = 0; });
    await p.waitForFunction(() => !document.querySelector(".page-bar").classList.contains("stuck"));
    assert.deepEqual(errs, []);
    await c.close();
  }
  console.log("e2e page-bar: ok");
} finally { await browser.close(); await t.close(); }
