// End-to-end (Playwright): the «Fully flexible» shift (8). Admin sees its card in Settings › Shifts (work hours, break, the
// check-in window); HR gives it on a profile (English, iPad); the person's month (Arabic, phone) shows «Short hours» and the
// month's total instead of late / left early; the HR report has the short-hours column. Made-up people only.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const t = await boot({ FAKE_TODAY: "2026-11-30", FLEX_DEFAULT: "on" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const dept = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  const hr = await makePerson(t.base, admin, { emp_no: "G2", name_ar: "الموارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  const s = await makePerson(t.base, admin, { emp_no: "G1", name_ar: "موظف مرن", name_en: "Hours Tester", join_date: "2020-01-01", department_id: dept.id, att_mode: "online" }, "staff");

  const open = async (lang, viewport, user, pass) => {
    const ctx = await browser.newContext({ viewport });
    await ctx.addInitScript((l) => localStorage.setItem("hr_lang", l), lang);
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    await p.goto(`${t.base}/#/login`);
    await p.fill("#u", user); await p.fill("#p", pass); await p.click("button[type=submit]");
    await p.waitForSelector("header.top");
    if ((await p.getAttribute("html", "lang")) !== lang) { await p.click("header button.lang-btn"); await p.waitForFunction((l) => document.documentElement.lang === l, lang); }
    return p;
  };
  const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
  const phone = { width: 390, height: 844 }, ipad = { width: 820, height: 1180 };

  // Admin, English: Settings › Shifts has the Fully flexible card with the window
  const a = await open("en", ipad, "admin", "NewAdmin#2026");
  await a.goto(`${t.base}/#/settings/shifts`);
  await a.waitForSelector("#shifts input[name=s8_win_from]");
  assert.equal(await a.inputValue("#shifts input[name=s8_win_from]"), "06:00");
  assert.equal(await a.inputValue("#shifts input[name=s8_win_to]"), "22:00");
  assert.equal(await a.inputValue("#shifts input[name=s8_work]"), "8");
  assert.match(await a.textContent("#shifts"), /Fully flexible/);
  await a.fill("#shifts input[name=s8_win_to]", "21:00");
  await a.click("#shifts .row.end button.btn.primary");
  await a.waitForFunction(() => document.querySelector(".toast"));
  assert.equal((await admin.get("/api/settings")).data.shifts[8].window_to, "21:00");
  await a.locator("#shifts").screenshot(SHOTS ? { path: `${SHOTS}/en-ipad-1-settings-shift8.png` } : {});

  // HR, English, iPad: gives the shift on the profile
  const h = await open("en", ipad, "g2", "Passw0rd!" + hr.emp.id);
  await h.goto(`${t.base}/#/staff/${s.emp.id}/edit`);
  await h.waitForSelector("select[name=shift]");
  const opts = await h.$$eval("select[name=shift] option", (os) => os.map((o) => o.value));
  assert.ok(opts.includes("8"), "HR sees the Fully flexible choice");
  await h.selectOption("select[name=shift]", "8");
  await shot(h, "en-ipad-2-profile-option");
  await h.click("form button[type=submit]");
  await h.waitForFunction(() => !location.hash.endsWith("/edit"));
  await h.waitForSelector(".profile-head");
  assert.match(await h.textContent("main"), /Fully flexible/);

  // December: one complete day, one short day (made-up punches)
  const ins = t.db.prepare("INSERT INTO att_checkins(employee_id,kind,at,lat,lng,outside,created_at,source) VALUES(?,?,?,0,0,0,?,'online')");
  const punch = (d, x, y) => { ins.run(s.emp.id, "in", `${d} ${x}`, `${d}T00:00:00Z`); ins.run(s.emp.id, "out", `${d} ${y}`, `${d}T00:00:01Z`); };
  punch("2026-12-01", "11:30", "20:30"); punch("2026-12-02", "07:00", "15:15");
  t.app.ctx.fakeToday = "2026-12-03"; t.app.ctx.fakeClock = "09:00";

  // the person, Arabic, phone: «ساعات ناقصة» instead of late / left early
  const st = await open("ar", phone, "g1", "Passw0rd!" + s.emp.id);
  await st.goto(`${t.base}/#/attendance?m=2026-12`);
  await st.waitForSelector(".att-tiles");
  const tiles = await st.textContent(".att-tiles");
  assert.match(tiles, /ساعات ناقصة/); assert.doesNotMatch(tiles, /خروج مبكر/);
  assert.match(await st.textContent("main"), /ساعات ناقصة · 0:45/);
  await shot(st, "ar-phone-3-month-short");

  // HR's report: the short-hours column
  await h.goto(`${t.base}/#/attendance/report?from=2026-12-01&to=2026-12-02`);
  await h.waitForFunction(() => /Short\s*hours/.test(document.querySelector("main").innerText), null, { timeout: 15000 });
  await shot(h, "en-ipad-4-report");

  assert.deepEqual(pageErrors, [], "no page errors");
  console.log("e2e shift 8: ok");
} finally {
  await browser.close();
  await t.close();
}
