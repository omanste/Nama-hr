// End-to-end (Playwright): the pantry page for HR / Admin — no "Hospitality reports" button (reports have their own menu
// entry); two tabs under the title that stay at the top (Orders · Menu), each opening below them on the same page with
// its own address (the old #/pantry/menu opens the Menu tab); "Order" and Excel / PDF at the top, following the open
// tab; the duration reads "10 أيام 9 س", and an order still open after a day is flagged in words. Test data only.
// Run: npm run test:e2e
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-12-19" });
const browser = await chromium.launch();
try {
  const admin = await adminClient(t.base);
  const hr = await makePerson(t.base, admin, { emp_no: "T-901", name_ar: "موارد بشرية تجريبية", name_en: "Test HR", join_date: "2020-01-01" }, "hr");
  const st = await makePerson(t.base, admin, { emp_no: "T-902", name_ar: "موظف تجريبي", name_en: "Test Staff", join_date: "2021-01-01" }, "staff");
  await makePerson(t.base, admin, { emp_no: "T-903", name_ar: "عامل ضيافة تجريبي", name_en: "Test Pantry", join_date: "2022-01-01" }, "pantry");
  const menu = (await st.c.get("/api/pantry/menu")).data;
  const tea = menu.items.find((x) => x.name_en === "Tea");
  const o1 = (await st.c.post("/api/pantry/orders", { items: [{ item_id: tea.id }], place: "غرفة الاجتماعات" })).data.order;
  await st.c.post("/api/pantry/orders", { items: [{ item_id: tea.id }], place: "مكتب 2" });
  const back = (min) => new Date(Date.now() - min * 60000).toISOString();
  t.db.prepare("UPDATE pantry_orders SET created_at=? WHERE id=?").run(back(10 * 1440 + 9 * 60 + 13), o1.id); // 10 days 9 h ago, still open
  for (const vp of [{ width: 1366, height: 800 }, { width: 390, height: 760, isMobile: true }]) {
    const c = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.isMobile });
    await c.addInitScript(() => localStorage.setItem("hr_lang", "ar"));
    const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(`${t.base}/#/login`); await p.waitForSelector("#u");
    await p.fill("#u", "t-901"); await p.fill("#p", "Passw0rd!" + hr.emp.id); await p.click("form button[type=submit]"); await p.waitForSelector("header.top");
    await p.goto(`${t.base}/#/pantry`); await p.waitForSelector(".pt-queue table");
    const head = await p.evaluate(() => ({ links: [...document.querySelectorAll(".page-head a")].map((a) => a.getAttribute("href")), btns: [...document.querySelectorAll(".page-head button")].map((b) => b.textContent.trim()), tabs: [...document.querySelectorAll('[role=tablist] [role=tab]')].map((b) => [b.textContent, b.getAttribute("aria-selected")]) }));
    assert.ok(!head.links.includes("#/pantry/reports"), `${vp.width}: no reports button on the page`);
    assert.deepEqual(head.tabs, [["الطلبات", "true"], ["قائمة الضيافة", "false"]]);
    assert.ok(head.btns.some((b) => /اطلب ضيافة/.test(b)) && head.btns.some((b) => /Excel/.test(b)) && head.btns.some((b) => /PDF/.test(b)));
    const rows = await p.$$eval(".pt-queue tbody tr", (trs) => trs.map((tr) => ({ dur: tr.children[2].textContent, status: tr.children[7].textContent, stale: tr.classList.contains("stale") })));
    const old = rows.find((r) => r.stale);
    assert.ok(old, "the order open for 10 days is flagged");
    assert.match(old.dur, /^10 أيام 9 س$/, `readable duration (${old.dur})`);
    assert.match(old.status, /أكثر من يوم/, "flagged in words");
    assert.ok(rows.some((r) => !r.stale && /^(<1|\d+) د$/.test(r.dur)), "a fresh order in minutes, not flagged");
    // Menu tab: below the tabs, same page, its address; the title, tabs and "Order" stay
    await p.click('[role=tab]:has-text("قائمة الضيافة")'); await p.waitForSelector(".pt-edit");
    assert.match(await p.evaluate(() => location.hash), /^#\/pantry\?tab=menu$/);
    assert.ok(await p.$(".page-head h1") && await p.$('.page-head button.primary'), "the title and Order stay");
    assert.equal(await p.$(".pt-queue"), null);
    // the tabs stay visible while the menu scrolls
    await p.evaluate(() => { document.querySelector("main").scrollTop = 1500; }); await p.waitForTimeout(300);
    const tabTop = await p.$eval("[role=tablist]", (x) => { const r = x.getBoundingClientRect(), m = document.querySelector("main").getBoundingClientRect(); return [r.top, r.bottom, m.top]; });
    assert.ok(tabTop[0] >= tabTop[2] - 1 && tabTop[1] < tabTop[2] + 260, `${vp.width}: the tabs stay at the top (${tabTop})`);
    // Excel follows the tab: the menu
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click('.page-head button[data-act="xlsx"]')]);
    assert.match(dl.suggestedFilename(), /menu/);
    // Back: the Orders tab again; the old link opens the Menu tab
    await p.goBack(); await p.waitForSelector(".pt-queue table");
    await p.goto(`${t.base}/#/pantry/menu`); await p.waitForSelector(".pt-edit");
    assert.match(await p.evaluate(() => location.hash), /tab=menu/);
    assert.equal(await p.$eval('[role=tab][aria-selected="true"]', (b) => b.textContent), "قائمة الضيافة");
    assert.deepEqual(errs, []);
    await c.close();
  }
  console.log("e2e pantry-tabs: ok");
} finally { await browser.close(); await t.close(); }
