// End-to-end (Playwright): HR sets "Exempt from attendance" on a profile (English, iPad) — the person's home then has no
// check-in button (Arabic, phone); a manager's calendar shows "On leave now" with the return day, the list and week
// views and the pending filter (Arabic phone, English iPad); a staff member's calendar is unchanged. Made-up people.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const t = await boot({ FAKE_TODAY: "2026-11-20" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  await admin.put("/api/settings", { att_sites: [{ name_ar: "المكتب", name_en: "Office", lat: 23.588, lng: 58.3829, radius_m: 200 }] });
  const dept = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  const hr = await makePerson(t.base, admin, { emp_no: "E2", name_ar: "الموارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  const mgr = await makePerson(t.base, admin, { emp_no: "E3", name_ar: "مدير المبيعات", name_en: "Sales Manager", join_date: "2020-01-01" }, "manager");
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  const P = (no, ar, en) => ({ emp_no: no, name_ar: ar, name_en: en, join_date: "2020-01-01", department_id: dept.id, manager_employee_id: mgr.emp.id, opening_days: 30, att_mode: "online" });
  const s = await makePerson(t.base, admin, P("E1", "موظف تجريبي", "Test Staff"), "staff");
  const away = await makePerson(t.base, admin, P("E4", "موظفة مسافرة", "Away Tester"), "staff");
  const later = await makePerson(t.base, admin, P("E5", "موظف لاحق", "Later Tester"), "staff");
  // leave: one covering 8 Dec (approved), one pending later in the month
  const r1 = (await away.c.post("/api/requests", { type: "annual", start: "2026-12-07", end: "2026-12-10", reason: "سفر" })).data.request;
  assert.equal((await mgr.c.post(`/api/requests/${r1.id}/approve`, {})).status, 200);
  const r2 = (await later.c.post("/api/requests", { type: "annual", start: "2026-12-22", end: "2026-12-23", reason: "x" })).data.request;
  t.app.ctx.fakeToday = "2026-12-08"; t.app.ctx.fakeClock = "09:00";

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

  // the staff member's home before: the check-in button
  const st = await open("ar", phone, "e1", "Passw0rd!" + s.emp.id);
  await st.waitForSelector(".checkin-card");

  // HR, English, iPad: the Exempt option is the last shift choice
  const h = await open("en", ipad, "e2", "Passw0rd!" + hr.emp.id);
  await h.goto(`${t.base}/#/staff/${s.emp.id}/edit`);
  await h.waitForSelector("select[name=shift]");
  const opts = await h.$$eval("select[name=shift] option", (os) => os.map((o) => [o.value, o.textContent]));
  assert.deepEqual(opts[opts.length - 1], ["0", "Exempt from attendance (does not record attendance)"], "the last option");
  await h.selectOption("select[name=shift]", "0");
  await shot(h, "en-ipad-1-exempt-option");
  await h.click("form button[type=submit]");
  await h.waitForFunction(() => !location.hash.endsWith("/edit"));
  await h.waitForSelector(".profile-head");
  assert.match(await h.textContent("main"), /Exempt from attendance/);
  await shot(h, "en-ipad-2-profile-exempt");

  // the person now: no check-in button
  await st.goto(`${t.base}/#/`); await st.reload();
  await st.waitForSelector("header.top"); await st.waitForTimeout(800);
  assert.equal(await st.locator(".checkin-card").count(), 0, "no check-in button");
  await shot(st, "ar-phone-3-home-exempt");
  // staff calendar: as before (no team section, no filters)
  await st.goto(`${t.base}/#/calendar?m=2026-12&d=2026-12-08`);
  await st.waitForSelector(".cal-grid");
  assert.equal(await st.locator(".cal-now").count(), 0);
  assert.equal(await st.locator(".cal-filters select").count(), 1, "only the approved / pending filter");
  assert.equal(await st.locator(".cal-filters select[name=dept], .cal-views").count(), 0);

  // the manager, Arabic, phone: On leave now, the list view, pending dashed
  const m = await open("ar", phone, "e3", "Passw0rd!" + mgr.emp.id);
  await m.goto(`${t.base}/#/calendar?m=2026-12&d=2026-12-08`);
  await m.waitForSelector(".cal-now .item");
  const now = await m.textContent(".cal-now");
  assert.match(now, /في إجازة الآن/); assert.match(now, /موظفة مسافرة/); assert.match(now, /يعود يوم 13\/12\/2026/); assert.match(now, /4 أيام/);
  await shot(m, "ar-phone-4-calendar-now");
  await m.click(".cal-views button[data-view=list]");
  await m.waitForSelector(".cal-list");
  assert.equal(await m.locator(".cal-list .item").count(), 1, "approved only by default");
  await m.selectOption(".cal-filters select[name=pend]", "all");
  await m.waitForSelector(".cal-list .item.pending");
  assert.equal(await m.locator(".cal-list .item").count(), 2, "with pending");
  await shot(m, "ar-phone-5-calendar-list");
  await m.click(".cal-views button[data-view=week]");
  await m.waitForSelector(".cal-grid.cal-week .cbd[data-g=leave]");
  await shot(m, "ar-phone-6-calendar-week");
  await m.click(".cal-list .item, .cal-grid.cal-week .cal-cell.sel").catch(() => {});

  // the manager, English, iPad: the week view and a tap on a leave opens the request
  const mi = await open("en", ipad, "e3", "Passw0rd!" + mgr.emp.id);
  await mi.goto(`${t.base}/#/calendar?m=2026-12&d=2026-12-08&v=week`);
  await mi.waitForSelector(".cal-grid.cal-week .cbd[data-g=leave]");
  assert.doesNotMatch(await mi.textContent(".cal-grid.cal-week"), /Away Tester/, "icon + count only in the cells");
  assert.match(await mi.textContent(".cal-detail"), /Away Tester · E4/);
  assert.match(await mi.textContent(".cal-now"), /returns on 13\/12\/2026/);
  await shot(mi, "en-ipad-7-calendar-week");
  await mi.click(".cal-now a.item");
  await mi.waitForFunction((id) => location.hash === `#/leave/${id}`, r1.id);
  await mi.goto(`${t.base}/#/calendar?m=2026-12&d=2026-12-08`);
  await mi.waitForSelector(".cal-grid .cbd[data-g=leave]");
  await mi.selectOption(".cal-filters select[name=pend]", "all");
  await mi.waitForSelector(".cal-grid .cbd.pend[data-g=leave]");
  await shot(mi, "en-ipad-8-calendar-month");
  void r2;

  // the user guides open (with their grey notes) in both languages, and as PDF
  for (const [lang, vp] of [["en", ipad], ["ar", phone]]) {
    const g = lang === "en" ? h : await open("ar", vp, "e2", "Passw0rd!" + hr.emp.id);
    for (const id of ["staff", "manager", "hr"]) {
      await g.goto(`${t.base}/#/hr-updates/guides/${id}`);
      await g.waitForSelector(".gd-step");
      assert.ok(await g.locator(".gd-step .gd-note").count() >= 1, `${id} (${lang}): its notes are shown`);
    }
    await g.click("button >> text=" + (lang === "en" ? "PDF — Mobile" : "PDF للهاتف"));
    await g.waitForSelector("dialog.pdfv img.pdfv-page", { timeout: 60000 });
    await shot(g, `${lang}-guide-pdf`);
    await g.click("dialog.pdfv .pdfv-tools .btn:last-child");
  }
  assert.deepEqual(pageErrors, []);
  console.log("e2e exempt + calendar: ok");
} finally {
  await browser.close();
  await t.close();
}
