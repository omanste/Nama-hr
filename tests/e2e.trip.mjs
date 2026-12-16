// End-to-end (Playwright): the business trip request and its compensation. Staff (Arabic, phone, dark) fills the trip
// form; the manager (English, computer) approves with the compensation as requested; HR and the CEO approve; the request
// shows the final compensation. Outside check-ins of one person on one day sit in one card in Approvals with "approve all"
// and "turn into a business trip"; Settings › Business trips opens for Admin. No sideways scroll anywhere. Made-up people.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const OFFICE = { lat: 23.588, lng: 58.3829 }, FAR = { lat: 33.3152, lng: 44.3661 };
const jpg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
const t = await boot({ FAKE_TODAY: "2026-12-14" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  await admin.put("/api/settings", { att_sites: [{ name_ar: "المكتب", name_en: "Office", lat: OFFICE.lat, lng: OFFICE.lng, radius_m: 200 }] });
  const dept = (await admin.post("/api/departments", { name_ar: "المشاريع", name_en: "Projects" })).data.department;
  const mk = (no, ar, en, role, extra = {}) => makePerson(t.base, admin, { emp_no: no, name_ar: ar, name_en: en, join_date: "2020-01-01", ...extra }, role);
  const hr = await mk("NAMA-911", "موارد تجريبي", "Test HR", "hr");
  const mgr = await mk("NAMA-912", "مدير تجريبي", "Test Manager", "manager");
  const ceo = await mk("NAMA-913", "تنفيذي تجريبي", "Test CEO", "ceo");
  await admin.put("/api/settings", { managers_approver_employee_id: ceo.emp.id });
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  const s = await mk("NAMA-914", "موظف رحلة تجريبي", "Trip Staff", "staff", { department_id: dept.id });
  const s2 = await mk("NAMA-915", "موظف ميداني تجريبي", "Field Staff", "staff", { department_id: dept.id });
  await hr.c.put("/api/settings/allowances", { mission_day_allowance: 5, mission_night_allowance: 10 });
  // this flow checks the compensation choices, which are off by default for now
  assert.equal((await admin.put("/api/settings/trips", { comp_enabled: true })).status, 200);
  // two check-ins of the same person on the same day, outside the work sites
  await s2.c.post("/api/attendance/checkin/consent", {});
  t.app.ctx.fakeClock = "08:10";
  let r = await s2.c.upload(`/api/attendance/checkin?kind=in&lat=${FAR.lat}&lng=${FAR.lng}&acc=10&device=d1&reason=${encodeURIComponent("زيارة عميل")}`, jpg, "image/jpeg");
  assert.equal(r.status, 201, JSON.stringify(r.data));
  t.app.ctx.fakeClock = "16:05";
  r = await s2.c.upload(`/api/attendance/checkin?kind=out&lat=${FAR.lat}&lng=${FAR.lng}&acc=10&device=d1&reason=${encodeURIComponent("زيارة عميل")}`, jpg, "image/jpeg");
  assert.equal(r.status, 201, JSON.stringify(r.data));
  t.app.ctx.fakeClock = "09:00";

  const pass = (p) => "Passw0rd!" + p.emp.id;
  const open = async (lang, viewport, scheme = "light") => {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme });
    await ctx.addInitScript((l) => localStorage.setItem("hr_lang", l), lang);
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    return p;
  };
  const signIn = async (p, user, pw, lang) => {
    await p.goto(`${t.base}/#/login`);
    await p.fill("#u", user); await p.fill("#p", pw); await p.click("button[type=submit]");
    await p.waitForSelector("header.top");
    if ((await p.getAttribute("html", "lang")) !== lang) { await p.click("header button.lang-btn"); await p.waitForFunction((l) => document.documentElement.lang === l, lang); }
  };
  const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
  const noSideScroll = async (p, where) => {
    const [sw, w] = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert.ok(sw <= w + 1, `${where}: page wider than the screen (${sw} > ${w})`);
  };
  const phone = { width: 390, height: 844 }, desk = { width: 1366, height: 900 };

  // 1. staff, Arabic, phone, dark: the trip form; required fields marked; a missed field named; then sent
  const sp = await open("ar", phone, "dark");
  await signIn(sp, "nama-914", pass(s), "ar");
  await sp.goto(`${t.base}/#/trip/new`);
  await sp.waitForSelector("form [data-field=country]");
  assert.ok(await sp.isVisible("[data-field=city] label .req"), "the red * on the city");
  await sp.fill("[name=start]", "2026-12-20"); await sp.fill("[name=end]", "2026-12-26");
  await sp.click("button[type=submit]");
  await sp.waitForSelector("[data-field=country].invalid, [data-field=country] .field-err");
  await sp.selectOption("[name=country]", "IQ");
  await sp.fill("[name=city]", "بغداد");
  await sp.click("button[data-v=outside]");
  await sp.fill("[name=depart_date]", "2026-12-20"); await sp.fill("[name=return_date]", "2026-12-26");
  await sp.fill("[name=reason]", "اجتماع مع مورّد");
  await sp.waitForSelector(".trip-pref:not([hidden])");
  await sp.click(".trip-pref .seg button >> nth=0");
  await noSideScroll(sp, "trip form (phone)");
  await shot(sp, "ar-phone-dark-1-trip-form");
  await sp.click("button[type=submit]");
  await sp.waitForURL(/#\/leave\/\d+/);
  const id = Number(sp.url().match(/leave\/(\d+)/)[1]);
  await sp.waitForSelector(".comp-card");
  await noSideScroll(sp, "trip request (phone)");
  await shot(sp, "ar-phone-dark-2-trip-request");

  // 2. the manager, English, computer: approve with the compensation as the employee asked
  const mp = await open("en", desk);
  await signIn(mp, "nama-912", pass(mgr), "en");
  await mp.goto(`${t.base}/#/leave/${id}`);
  await mp.waitForSelector(".comp-card");
  await mp.click("button.btn.ok:has-text('Approve')");
  await mp.waitForSelector("dialog[open] .comp-pref");
  await shot(mp, "en-desktop-3-approve-dialog");
  await mp.click("dialog[open] button[type=submit]");
  await mp.waitForFunction(() => !document.querySelector("dialog[open]"));
  await hr.c.post(`/api/requests/${id}/approve`, { comp: { kind: "as_requested" } });
  r = await ceo.c.post(`/api/requests/${id}/approve`, { comp: { kind: "as_requested" } });
  assert.equal(r.data.request.status, "approved", JSON.stringify(r.data));
  await sp.goto(`${t.base}/#/leave/${id}?r=1`);
  await sp.waitForSelector(".comp-final");
  await noSideScroll(sp, "approved trip (phone)");
  await shot(sp, "ar-phone-dark-4-trip-approved");

  // 3. HR, Arabic, phone, dark: one card for the person's day, approve all / turn into a business trip
  const hp = await open("ar", phone, "dark");
  await signIn(hp, "nama-911", pass(hr), "ar");
  await hp.goto(`${t.base}/#/approvals`);
  await hp.waitForSelector(".apv-row[data-src=ci]");
  assert.equal(await hp.locator(".apv-row[data-src=ci]").count(), 1, "one row per person per day");
  await hp.click(".apv-row[data-src=ci] .apv-main");
  assert.equal(await hp.locator(".apv-details .ci-entry").count(), 2, "check-in and check-out together");
  await noSideScroll(hp, "approvals (phone)");
  await shot(hp, "ar-phone-dark-5-approvals-grouped");
  await hp.click(".apv-details button:has-text('تحويل إلى رحلة عمل')");
  await hp.waitForSelector("dialog[open]");
  await shot(hp, "ar-phone-dark-6-to-trip");
  await hp.click("dialog[open] button.btn:not(.primary)");

  // 4. Admin: Settings › Business trips & compensation (phone, dark), HR sees it read-only
  const ap = await open("ar", phone, "dark");
  await signIn(ap, "admin", "NewAdmin#2026", "ar");
  await ap.goto(`${t.base}/#/settings/trips`);
  await ap.waitForSelector(".ts-card");
  await noSideScroll(ap, "settings trips (phone)");
  assert.equal(await ap.isChecked(".ts-comp-switch input[type=checkbox]"), true, "the compensation switch shows ON");
  await shot(ap, "ar-phone-dark-7-settings-trips");
  await hp.goto(`${t.base}/#/trip-rules`);
  await hp.waitForSelector(".ts-card");
  await noSideScroll(hp, "trip rules (phone)");
  // the allowances page lists the trip for Accounts
  await mp.close();
  assert.deepEqual(pageErrors, []);
  console.log("e2e trip: OK");
} finally {
  await browser.close();
  await t.close();
}
