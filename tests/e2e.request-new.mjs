// End-to-end (Playwright): the new-request page on a phone (iPhone and Android sizes). It opens with no type chosen; a
// chip is selected only once tapped; "Compensation for work on a rest day or holiday" is in its own last group with its
// hint; the Submit / Cancel bar sits right on the bottom menu and never hides the last chips. Test data only.
// Run: npm run test:e2e
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
const { chromium, devices } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-12-19" });
const browser = await chromium.launch();
try {
  const admin = await adminClient(t.base);
  const st = await makePerson(t.base, admin, { emp_no: "T-801", name_ar: "موظفة تجريبية", name_en: "Test Staff", join_date: "2022-01-01", gender: "female" }, "staff");
  for (const [name, dev] of [["iPhone", devices["iPhone 13"]], ["Android", devices["Pixel 7"]], ["small", { viewport: { width: 340, height: 640 }, isMobile: true, hasTouch: true }]]) {
    for (const L of ["ar", "en"]) {
      const c = await browser.newContext({ ...dev });
      await c.addInitScript((l) => localStorage.setItem("hr_lang", l), L);
      const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto(`${t.base}/#/login`); await p.waitForSelector("#u");
      await p.fill("#u", "t-801"); await p.fill("#p", "Passw0rd!" + st.emp.id); await p.click("form button[type=submit]"); await p.waitForSelector("header.top");
      await p.evaluate((l) => fetch("/api/me/lang", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ lang: l }) }), L);
      await p.goto(`${t.base}/#/leave/new`); await p.reload(); await p.waitForSelector(".seg button"); await p.waitForTimeout(300);
      const open = await p.evaluate(() => ({
        pressed: document.querySelectorAll('.seg button[aria-pressed="true"]').length,
        groups: [...document.querySelectorAll(".seg")].map((s) => s.getAttribute("aria-label")),
        last: [...document.querySelectorAll(".seg")].at(-1).textContent,
        hint: [...document.querySelectorAll(".seg")].at(-1).nextElementSibling?.textContent,
        main: [...document.querySelectorAll(".seg")][0].textContent,
        submit: document.querySelector(".form-actions button[type=submit]").disabled,
        fieldsShown: !!document.querySelector(".fields")?.offsetParent,
        hscroll: document.querySelector("main").scrollWidth > document.querySelector("main").clientWidth + 1,
      }));
      const tag = `${name} ${L}`;
      assert.equal(open.pressed, 0, `${tag}: no type is selected when the page opens`);
      assert.equal(open.groups.at(-1), L === "ar" ? "تعويض" : "Compensation", `${tag}: compensation is the last group`);
      assert.equal(open.last, L === "ar" ? "تعويض عن العمل في يوم راحة أو عطلة" : "Compensation for work on a rest day or holiday");
      assert.match(open.hint, L === "ar" ? /اختر اليوم الذي عملت فيه/ : /Choose the day you worked/);
      assert.ok(!/تعويض|Compensation/.test(open.main), `${tag}: not in the main leave group`);
      assert.ok(open.submit && !open.fieldsShown, `${tag}: nothing to send before a type is chosen`);
      assert.ok(!open.hscroll, `${tag}: the bar doesn't widen the page`);
      // the bar is right on the bottom menu, and at the end of the page every chip is above it
      await p.evaluate(() => { document.querySelector("main").scrollTop = 1e6; });
      await p.waitForTimeout(200);
      const end = await p.evaluate(() => {
        const bar = document.querySelector(".form-actions").getBoundingClientRect(), nav = document.querySelector("nav.bottom").getBoundingClientRect();
        const chips = [...document.querySelectorAll(".seg button")].map((b) => b.getBoundingClientRect().bottom);
        const hint = [...document.querySelectorAll(".seg")].at(-1).nextElementSibling.getBoundingClientRect().bottom;
        return { barBottom: bar.bottom, barTop: bar.top, navTop: nav.top, lowest: Math.max(...chips, hint) };
      });
      assert.ok(Math.abs(end.barBottom - end.navTop) <= 1, `${tag}: the bar sits on the bottom menu (${end.barBottom} vs ${end.navTop})`);
      assert.ok(end.lowest <= end.barTop, `${tag}: the last chips scroll fully above the bar`);
      // half-way down: the bar stays at the bottom
      await p.evaluate(() => { document.querySelector("main").scrollTop = 0; });
      await p.waitForTimeout(150);
      const mid = await p.evaluate(() => document.querySelector(".form-actions").getBoundingClientRect().bottom - document.querySelector("nav.bottom").getBoundingClientRect().top);
      assert.ok(Math.abs(mid) <= 1, `${tag}: at the top too the bar is on the bottom menu`);
      // tap: only that chip is selected, its fields appear
      await p.locator(".seg button").filter({ hasText: L === "ar" ? "تعويض عن العمل" : "Compensation for work" }).click();
      const tapped = await p.evaluate(() => ({ pressed: [...document.querySelectorAll('.seg button[aria-pressed="true"]')].map((b) => b.textContent), date: !!document.querySelector('.fields input[name="date"]')?.offsetParent, submit: document.querySelector(".form-actions button[type=submit]").disabled }));
      assert.equal(tapped.pressed.length, 1); assert.match(tapped.pressed[0], /تعويض|Compensation/);
      assert.ok(tapped.date && !tapped.submit, `${tag}: the day-worked field shows and the request can be sent`);
      assert.deepEqual(errs, []);
      await c.close();
    }
  }
  // a computer: the bar is unchanged (no dock styles)
  const c = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const p = await c.newPage();
  await p.goto(`${t.base}/#/login`); await p.waitForSelector("#u");
  await p.fill("#u", "t-801"); await p.fill("#p", "Passw0rd!" + st.emp.id); await p.click("form button[type=submit]"); await p.waitForSelector("header.top");
  await p.goto(`${t.base}/#/leave/new`); await p.waitForSelector(".seg button");
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector(".form-actions")).boxShadow), "none");
  console.log("e2e request-new: ok");
} finally { await browser.close(); await t.close(); }
