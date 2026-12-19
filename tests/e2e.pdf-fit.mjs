// End-to-end (Playwright): every PDF is drawn in Noto Kufi Arabic (att-pdf PDF_FONT) and no text is cut — a box that
// would cut its text lets it wrap, a page that runs under its footer gets slightly smaller text or continues on a new
// page (att-pdf fitPages). Checked on the staff list (long names, departments, job titles) and a person's own monthly
// attendance page (a long name and department: the page used to run under its footer), Arabic and English. Test data only.
// Run: npm run test:e2e
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-12-19" });
const browser = await chromium.launch();
try {
  const admin = await adminClient(t.base);
  const d = (await admin.post("/api/departments", { name_ar: "إدارة الموارد البشرية والشؤون الإدارية والقانونية", name_en: "Human Resources, Administration and Legal Affairs" })).data.department;
  const hr = await makePerson(t.base, admin, { emp_no: "T-700", name_ar: "موارد بشرية تجريبية بنت خلفان بن سعيد بن ناصر الهنائية", name_en: "Test HR Officer bint Khalfan bin Saeed bin Nasser Al Hinai", join_date: "2019-03-01", department_id: d.id, job_title: "أخصائي أول موارد بشرية وشؤون موظفين وعلاقات حكومية" }, "hr");
  for (let i = 0; i < 4; i++) await makePerson(t.base, admin, { emp_no: `T-71${i}`, name_ar: `موظف تجريبي رقم ${i} بن سالم بن حمد بن خلفان بن سيف البوسعيدي`, name_en: `Test Staff ${i} bin Salim bin Hamad bin Khalfan bin Saif Al Busaidi`, join_date: "2022-01-01", department_id: d.id, job_title: "مسؤول مبيعات وتأجير الوحدات السكنية والتجارية والمكاتب" });
  for (const L of ["ar", "en"]) {
    const c = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await c.addInitScript((l) => {
      localStorage.setItem("hr_lang", l);
      const enc = window.encodeURIComponent; window.__svgs = [];
      window.encodeURIComponent = (s) => { if (typeof s === "string" && s.startsWith("<svg")) window.__svgs.push(s); return enc(s); };
    }, L);
    const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(`${t.base}/#/login`); await p.waitForSelector("#u");
    await p.fill("#u", "t-700"); await p.fill("#p", "Passw0rd!" + hr.emp.id); await p.click("form button[type=submit]"); await p.waitForSelector("header.top");
    await p.evaluate((l) => fetch("/api/me/lang", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ lang: l }) }), L);
    for (const [route, what] of [["#/staff", "staff list"], ["#/attendance", "own monthly attendance"]]) {
      await p.goto(`${t.base}/${route}`); await p.reload(); await p.waitForTimeout(800);
      await p.evaluate(() => { window.__svgs = []; });
      await p.locator("#main button:visible").filter({ hasText: /PDF/ }).first().click();
      await p.waitForSelector("dialog.pdfv img.pdfv-page", { timeout: 90000 });
      const r = await p.evaluate(async () => {
        const host = document.createElement("div"); host.style.cssText = "position:fixed;left:-99999px;top:0"; document.body.append(host);
        const root = host.attachShadow({ mode: "open" }); const bad = [], fams = new Set();
        for (const [i, svg] of window.__svgs.entries()) {
          const box = document.createElement("div"); box.innerHTML = svg.match(/<foreignObject[^>]*>([\s\S]*)<\/foreignObject>/)[1]; root.append(box);
          await document.fonts.ready;
          const pg = box.querySelector(".page"), foot = pg.querySelector(".foot"), ft = foot.getBoundingClientRect().top, pr = pg.getBoundingClientRect();
          fams.add(getComputedStyle(pg.querySelector("td") || pg).fontFamily.split(",")[0]);
          for (const el of pg.querySelectorAll("*")) {
            if (el === foot || foot.contains(el) || el.matches("style")) continue;
            const q = el.getBoundingClientRect(); if (!q.width || !q.height) continue;
            const txt = (el.textContent || "").trim().slice(0, 30); if (!txt) continue;
            if (q.bottom > ft + 1 || q.right > pr.right + 1 || q.left < pr.left - 1) { bad.push(`page ${i + 1} off: «${txt}»`); break; }
            if (getComputedStyle(el).overflow !== "visible" && el.scrollWidth > el.clientWidth + 1) { bad.push(`page ${i + 1} cut: «${txt}»`); break; }
          }
          box.remove();
        }
        host.remove();
        return { n: window.__svgs.length, bad, fams: [...fams] };
      });
      assert.ok(r.n >= 1, `${L} ${what}: drawn`);
      assert.deepEqual(r.fams, ["\"Kufi PDF\""], `${L} ${what}: Noto Kufi`);
      assert.deepEqual(r.bad, [], `${L} ${what}: no text cut or under the footer`);
      await p.click("dialog.pdfv .pdfv-tools .btn:last-child");
    }
    assert.deepEqual(errs, []);
    await c.close();
  }
  console.log("e2e pdf fit: ok");
} finally {
  await browser.close();
  await t.close();
}
