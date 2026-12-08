// End-to-end (Playwright): the online check-in log keeps every cell and heading on one line, in full (a long name and a
// long department), the date at the start of its cell (right in Arabic, left in English); where the table can't fit
// (an iPad) it shows a card per row instead; no sideways scrolling. The Staff list shows the leave balance in whole
// days (44.41 → 44). Made-up people only.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-12-09" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const d = (await admin.post("/api/departments", { name_ar: "مكتب رئيس مجلس الإدارة والشؤون التنفيذية", name_en: "Office of the Chairman and Executive Affairs" })).data.department;
  const hr = await makePerson(t.base, admin, { emp_no: "Q2", name_ar: "الموارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  const s = await makePerson(t.base, admin, { emp_no: "NAMA-906", name_ar: "موظفة تجريبية باسم طويل جداً للاختبار", name_en: "A Made Up Person With A Long Name", join_date: "2020-01-01", department_id: d.id, att_mode: "online", opening_days: 44.41 }, "staff");
  const ins = t.db.prepare("INSERT INTO att_checkins(employee_id,kind,at,lat,lng,outside,created_at,source) VALUES(?,?,?,0,0,0,?,'online')");
  for (const day of ["01", "02", "03"]) { ins.run(s.emp.id, "in", `2026-12-${day} 09:10`, `2026-12-${day}T05:10:00Z`); ins.run(s.emp.id, "out", `2026-12-${day} 17:20`, `2026-12-${day}T13:20:00Z`); }

  for (const [lang, vp, table] of [["ar", { width: 1440, height: 900 }, true], ["en", { width: 1440, height: 900 }, true], ["ar", { width: 820, height: 1180 }, false], ["en", { width: 390, height: 844 }, false]]) {
    const ctx = await browser.newContext({ viewport: vp });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    await p.goto(`${t.base}/#/login`);
    await p.fill("#u", "q2"); await p.fill("#p", "Passw0rd!" + hr.emp.id); await p.click("button[type=submit]");
    await p.waitForSelector("header.top");
    if ((await p.getAttribute("html", "lang")) !== lang) { await p.click("header button.lang-btn"); await p.waitForFunction((l) => document.documentElement.lang === l, lang); }
    await p.goto(`${t.base}/#/attendance/online?from=2026-12-01&to=2026-12-09`);
    await p.waitForSelector(".ol-one", { state: "attached" });
    await p.waitForTimeout(300);
    const r = await p.evaluate(() => {
      const vis = (n) => !!(n && n.offsetParent);
      const cells = [...document.querySelectorAll(".ol-one td, .ol-one th")];
      return {
        table: vis(document.querySelector(".ol-one")), cards: vis(document.querySelector(".ol-cards .dd-card")),
        cut: cells.filter((c) => vis(c) && (c.scrollWidth > c.clientWidth + 1 || c.getBoundingClientRect().height > 50)).map((c) => c.textContent),
        dateAlign: vis(document.querySelector(".ol-one td.dt")) ? getComputedStyle(document.querySelector(".ol-one td.dt")).textAlign : null,
        dateSide: (() => { const td = document.querySelector(".ol-one td.dt"); if (!vis(td)) return null; const a = td.getBoundingClientRect(), b = td.firstChild.getBoundingClientRect(); return document.dir === "rtl" || document.documentElement.dir === "rtl" ? Math.round(a.right - b.right) : Math.round(b.left - a.left); })(),
        sideways: document.documentElement.scrollWidth > innerWidth + 1,
        text: document.querySelector(".ol-one").textContent,
      };
    });
    const label = `${lang} ${vp.width}`;
    assert.equal(r.table, table, `${label}: table shown`); assert.equal(r.cards, !table, `${label}: cards shown`);
    assert.equal(r.sideways, false, `${label}: no sideways scroll`);
    if (table) {
      assert.deepEqual(r.cut, [], `${label}: every cell on one line, in full`);
      assert.equal(r.dateAlign, "start", `${label}: date at the start`);
      assert.ok(r.dateSide <= 12, `${label}: date near the start edge (${r.dateSide}px)`);
      assert.ok(r.text.includes(lang === "en" ? "Office of the Chairman and Executive Affairs" : "مكتب رئيس مجلس الإدارة والشؤون التنفيذية"), `${label}: full department`);
    }
    await p.goto(`${t.base}/#/staff`);
    await p.waitForFunction(() => /44/.test(document.querySelector("main").textContent));
    const bal = await p.evaluate(() => document.querySelector("main").textContent);
    assert.ok(!/44\.41/.test(bal) && /44 (يوم|days)/.test(bal), `${label}: Staff list balance in whole days`);
    await ctx.close();
  }
  assert.deepEqual(pageErrors, []);
  console.log("e2e check-in log: ok");
} finally { await browser.close(); t.stop?.(); }
process.exit(0);
