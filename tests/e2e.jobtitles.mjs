// End-to-end (Playwright): job titles as one list. HR (Arabic, phone, dark) opens "Match job titles": each free text with
// its number of people; one line takes a title on the list, one a new title; "Apply all" (after a backup) and the list
// is done. HR (English, computer) edits a profile: the job title is chosen from the list filtered by the department.
// Admin sees the list in Settings › Organisation; a title in use can't be deleted. No sideways scroll. Made-up data only.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const t = await boot({ FAKE_TODAY: "2026-12-14" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const sales = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  const maint = (await admin.post("/api/departments", { name_ar: "الصيانة", name_en: "Maintenance" })).data.department;
  const hr = await makePerson(t.base, admin, { emp_no: "NAMA-921", name_ar: "موارد تجريبي", name_en: "Test HR", join_date: "2020-01-01" }, "hr");
  const tech = (await admin.post("/api/job-descriptions", { title_ar: "فني صيانة", title_en: "Maintenance technician", department_id: maint.id })).data.item;
  const rep = (await admin.post("/api/job-descriptions", { title_ar: "مندوب مبيعات", title_en: "Sales representative", department_id: sales.id })).data.item;
  // free texts written before the list
  const mk = (no, name, title, dep) => admin.post("/api/employees", { emp_no: no, name_ar: name, job_title: title, department_id: dep, join_date: "2021-01-01" });
  const p1 = (await mk("NAMA-931", "موظف أول تجريبي", "فني تكييف", maint.id)).data.employee;
  await mk("NAMA-932", "موظف ثان تجريبي", "فني تكييف", maint.id);
  await mk("NAMA-933", "موظف ثالث تجريبي", "Driver", sales.id);
  await mk("NAMA-934", "موظف رابع تجريبي", "سائق", sales.id);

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

  // 1. HR, Arabic, phone, dark: the Departments page shows the list and how many free texts wait
  const hp = await open("ar", phone, "dark");
  await signIn(hp, "nama-921", "Passw0rd!" + hr.emp.id, "ar");
  await hp.goto(`${t.base}/#/departments`);
  await hp.waitForSelector(".jt-card [data-jt]");
  assert.equal(await hp.getAttribute(".jt-card [data-unmatched]", "data-unmatched"), "3");
  await noSideScroll(hp, "departments + job titles (phone)");
  await shot(hp, "ar-phone-dark-1-job-titles");
  // a title in use can't be deleted
  const used = (await admin.post("/api/employees", { emp_no: "NAMA-935", name_ar: "موظف خامس تجريبي", job_id: tech.id })).data.employee;
  assert.ok(used.id);
  await hp.reload(); await hp.waitForSelector(".jt-card [data-jt]");
  await hp.click(`.jt-card [data-jt="${tech.id}"] [data-act=delete]`);
  await hp.waitForSelector(".toast");

  // 2. Match job titles: one line from the list, one new title; nothing changes before "Apply all"
  await hp.goto(`${t.base}/#/job-titles/match`);
  await hp.waitForSelector(".jm-row");
  assert.equal(await hp.locator(".jm-row").count(), 3, "three distinct free texts");
  assert.match(await hp.textContent('.jm-row[data-text="فني تكييف"]'), /2/);
  await hp.selectOption('.jm-row[data-text="Driver"] select[name^=mode_]', "new");
  await hp.click("[data-act=apply]");
  await hp.waitForSelector(".jm-row.invalid");
  assert.equal(t.db.prepare("SELECT count(*) n FROM employees WHERE job_id IS NULL AND job_title IS NOT NULL").get().n, 4, "nothing changed yet");
  await hp.fill('.jm-row[data-text="Driver"] input[dir=rtl]', "سائق");
  await hp.selectOption('.jm-row[data-text="Driver"] select[name^=dep_]', String(sales.id));
  await hp.selectOption('.jm-row[data-text="فني تكييف"] select[name^=mode_]', "pick");
  await hp.selectOption('.jm-row[data-text="فني تكييف"] select[name^=job_]', String(tech.id));
  await noSideScroll(hp, "match job titles (phone)");
  await shot(hp, "ar-phone-dark-2-match");
  await hp.click("[data-act=apply]");
  await hp.click("dialog[open] button[type=submit]");
  await hp.waitForFunction(() => document.querySelectorAll(".jm-row").length === 1);
  const e1 = t.db.prepare("SELECT job_id, job_title_old FROM employees WHERE id=?").get(p1.id);
  assert.equal(e1.job_id, tech.id); assert.equal(e1.job_title_old, "فني تكييف");
  assert.ok(t.db.prepare("SELECT job_id FROM employees WHERE emp_no='NAMA-933'").get().job_id, "Driver → the new title");
  await shot(hp, "ar-phone-dark-3-match-after");

  // 3. HR, English, computer: the profile's job title from the list, filtered by the department
  const dp = await open("en", desk);
  await signIn(dp, "nama-921", "Passw0rd!" + hr.emp.id, "en");
  await dp.goto(`${t.base}/#/staff/${p1.id}/edit`);
  await dp.waitForSelector("select[name=job_id]");
  assert.equal(await dp.inputValue("select[name=job_id]"), String(tech.id));
  await dp.selectOption("select[name=department_id]", String(sales.id));
  const opts = await dp.$$eval("select[name=job_id] option", (o) => o.map((x) => x.value).filter(Boolean));
  assert.ok(opts.includes(String(rep.id)) && !opts.includes(String(tech.id)), "only Sales titles");
  await dp.fill(".jt-pick input[type=search]", "sales rep");
  await dp.selectOption("select[name=job_id]", String(rep.id));
  await shot(dp, "en-desktop-4-profile-job");
  await dp.click("form button[type=submit]");
  await dp.waitForURL(new RegExp(`#/staff/${p1.id}`));
  await dp.waitForSelector("text=Sales representative");
  // Arabic shows the Arabic title
  await dp.click("header button.lang-btn");
  await dp.waitForSelector("text=مندوب مبيعات");

  // 4. Admin: Settings › Organisation has the list (phone, dark)
  const ap = await open("ar", phone, "dark");
  await signIn(ap, "admin", "NewAdmin#2026", "ar");
  await ap.goto(`${t.base}/#/settings/org`);
  await ap.waitForSelector(".jt-card [data-jt]");
  await noSideScroll(ap, "settings org (phone)");
  await ap.click(".jt-card [data-act=new-jt]");
  await ap.waitForSelector("dialog[open] [data-field=title_en]");
  await ap.click("dialog[open] button[type=submit]");
  await ap.waitForSelector("dialog[open] .invalid");
  await shot(ap, "ar-phone-dark-5-new-title");
  assert.deepEqual(pageErrors, []);
  console.log("e2e job titles: OK");
} finally {
  await browser.close();
  await t.close();
}
