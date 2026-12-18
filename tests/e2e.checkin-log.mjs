// End-to-end (Playwright): the online check-in log, for all staff, is one table that fills the screen: every cell and
// heading on one line (a long name, department or location ends with "…", the full text in its tooltip), the date at
// the start of its cell (right in Arabic, left in English); computers and iPads get the table, phones a card per row;
// no sideways scrolling. The Staff list shows the leave balance in whole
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
  // "All staff": more people, one of them checked in and out far outside the work sites (a long location text)
  for (let i = 1; i <= 6; i++) {
    const o = await makePerson(t.base, admin, { emp_no: `NAMA-91${i}`, name_ar: `موظف تجريبي رقم ${i} بن عبدالله بن محمد`, name_en: `Test Person ${i} Abdullah Mohammed`, join_date: "2020-01-01", department_id: d.id, att_mode: "online" }, "staff");
    ins.run(o.emp.id, "in", "2026-12-03 08:50", "2026-12-03T04:50:00Z"); ins.run(o.emp.id, "out", "2026-12-03 17:55", "2026-12-03T13:55:00Z");
    if (i === 1) {
      const far = t.db.prepare("INSERT INTO att_checkins(employee_id,kind,at,lat,lng,outside,created_at,source,flags) VALUES(?,?,?,23.9,57.9,1,?,'online',?)");
      far.run(o.emp.id, "in", "2026-12-04 09:10", "2026-12-04T05:10:00Z", JSON.stringify([{ code: "outside", km: 121.8 }]));
      far.run(o.emp.id, "out", "2026-12-04 18:32", "2026-12-04T14:32:00Z", JSON.stringify([{ code: "outside", km: 117.2 }]));
    }
  }

  for (const [lang, vp, table] of [["ar", { width: 1440, height: 900 }, true], ["en", { width: 1440, height: 900 }, true], ["ar", { width: 820, height: 1180 }, true], ["en", { width: 390, height: 844 }, false]]) {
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
        // a cell may end with "…" only when its tooltip holds the full text
        cut: cells.filter((c) => vis(c) && ((c.scrollWidth > c.clientWidth + 1 && !(c.title || "").includes(c.textContent.trim().slice(0, 12))) || c.getBoundingClientRect().height > 50)).map((c) => c.textContent),
        names: [...document.querySelectorAll(".ol-one td.nm")].filter(vis).every((td) => td.title && td.title === td.textContent.trim()),
        full: document.querySelector(".ol-one").getBoundingClientRect().width / document.querySelector("main").clientWidth,
        tall: [...document.querySelectorAll(".ol-one tbody tr")].filter(vis).some((r) => r.getBoundingClientRect().height > 50),
        dateAlign: vis(document.querySelector(".ol-one td.dt")) ? getComputedStyle(document.querySelector(".ol-one td.dt")).textAlign : null,
        dateSide: (() => { const td = document.querySelector(".ol-one td.dt"); if (!vis(td)) return null; const a = td.getBoundingClientRect(), b = td.firstChild.getBoundingClientRect(); return document.dir === "rtl" || document.documentElement.dir === "rtl" ? Math.round(a.right - b.right) : Math.round(b.left - a.left); })(),
        sideways: document.documentElement.scrollWidth > innerWidth + 1,
        text: document.querySelector(".ol-one").textContent,
      };
    });
    const label = `${lang} ${vp.width}`;
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/ol-${lang}-${vp.width}.png` });
    assert.equal(r.table, table, `${label}: table shown`); assert.equal(r.cards, !table, `${label}: cards shown`);
    assert.equal(r.sideways, false, `${label}: no sideways scroll`);
    if (table) {
      assert.deepEqual(r.cut, [], `${label}: every cell on one line, in full (the location may end with …)`);
      assert.ok(r.names && !r.tall, `${label}: full names in the tooltip, one line per row`);
      assert.ok(r.full > 0.9, `${label}: the table fills the width (${r.full})`);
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
