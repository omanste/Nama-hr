// End-to-end (Playwright): Settings › Users and permissions — the full page width, every column visible at 1366 and
// 1920 px with nothing cut on the left; each user on one line (the employee's full name never wraps, the sign-in ID gives
// way with "…"); the filters, search and the two send buttons on one line with the hint under them; "Match with
// employees" and "Check company e-mail" open as pages with their own address, "← Back" returns to the list. Test data only.
// Run: npm run test:e2e
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-12-19" });
const browser = await chromium.launch();
try {
  const admin = await adminClient(t.base);
  const d = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  const P = [["T-101", "عبدالرحمن بن سليمان بن حمد بن سعيد بن خلفان التجريبي", "hr"], ["T-102", "منى بنت سالم التجريبية", "manager"],
    ["T-103", "فاطمة بنت خلفان بن سعيد البوسعيدية التجريبية", "accounts"], ["T-104", "خالد بن حمد التجريبي", "ceo"]];
  for (const [no, ar, role] of P) await makePerson(t.base, admin, { emp_no: no, name_ar: ar, name_en: "Test " + no, join_date: "2021-01-01", department_id: d.id, email: `${no.toLowerCase()}@nama-test.example` }, role);
  for (const w of [1366, 1920]) {
    const c = await browser.newContext({ viewport: { width: w, height: 900 } });
    await c.addInitScript(() => localStorage.setItem("hr_lang", "ar"));
    const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(`${t.base}/#/login`); await p.waitForSelector("#u");
    await p.fill("#u", "admin"); await p.fill("#p", "NewAdmin#2026"); await p.click("form button[type=submit]"); await p.waitForSelector("header.top");
    await p.goto(`${t.base}/#/users`); await p.waitForSelector(".users-table tbody tr[data-user=t-101]"); await p.waitForTimeout(300);
    const m = await p.evaluate(() => {
      const tb = document.querySelector(".users-table"), wrap = tb.closest(".table-wrap"), main = document.querySelector("main");
      const r = tb.getBoundingClientRect(), mr = main.getBoundingClientRect();
      const oneLine = (el) => { const rg = document.createRange(); rg.selectNodeContents(el); return new Set([...rg.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.bottom))).size <= 1; };
      const names = [...tb.querySelectorAll("td.u-name a")].map((a) => [a.textContent, a.getClientRects().length]);
      const role = [...tb.querySelectorAll("tbody select")].map((s) => s.scrollWidth <= s.clientWidth + 1);
      const tools = [...document.querySelectorAll(".users-tools > *")].map((x) => Math.round(x.getBoundingClientRect().top));
      const hint = document.querySelector(".users-hint").getBoundingClientRect().top;
      const facts = [...tb.querySelectorAll("tbody td.u-date, tbody .badge")].every(oneLine);
      return { wide: main.classList.contains("page-wide"), left: r.left, right: r.right, mainL: mr.left, mainR: mr.right, sw: wrap.scrollWidth, cw: wrap.clientWidth, names, role, tools, hint, facts };
    });
    assert.ok(m.wide, `${w}: the page takes the full width`);
    assert.ok(m.left >= m.mainL && m.right <= m.mainR + 1, `${w}: nothing cut on either side (${m.left}..${m.right})`);
    assert.ok(m.sw <= m.cw + 1, `${w}: all columns visible without scrolling (${m.sw} > ${m.cw})`);
    for (const [n, lines] of m.names) assert.equal(lines, 1, `${w}: "${n}" on one line`);
    assert.ok(m.role.every(Boolean), `${w}: the role shows in full`);
    assert.ok(m.facts, `${w}: badges and dates on one line`);
    assert.ok(Math.max(...m.tools) - Math.min(...m.tools) < 12, `${w}: filters, search and send buttons on one line`);
    assert.ok(m.hint > Math.max(...m.tools), `${w}: the hint under them`);
    if (w === 1366) {
      // the two checks open as pages with their own address; Back returns to the list
      for (const [view, sel] of [["match", "#hr-check"], ["mail", "#email-check"]]) {
        await p.click(`.page-head a[href="#/users?view=${view}"]`); await p.waitForSelector(sel);
        assert.equal(await p.evaluate(() => location.hash), `#/users?view=${view}`);
        assert.equal(await p.$("dialog[open]"), null, `${view}: a page, not a dialog`);
        assert.ok(await p.$("main .back-link, main a.back"), `${view}: a Back link at the top`);
        await p.goBack(); await p.waitForSelector(".users-table");
        assert.equal(await p.evaluate(() => location.hash), "#/users");
      }
      await p.goto(`${t.base}/#/users?view=match`); await p.waitForSelector("#hr-check");
      await p.click("main .back-link, main a.back"); await p.waitForSelector(".users-table");
    }
    assert.deepEqual(errs, []);
    await c.close();
  }
  console.log("e2e users page: ok");
} finally { await browser.close(); await t.close(); }
