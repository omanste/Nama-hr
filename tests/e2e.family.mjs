// End-to-end (Playwright): an employee uploads their child's visa (made up in the test — no real person) on a phone in
// Arabic, checks the values, chooses the relationship and saves; the family member shows on the Family tab; HR finds
// them in Family visas — in English on an iPad. Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { makeEvisa } from "./fixtures/make-evisa.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync("/tmp/nama-ev-");
const visa = `${tmp}/visa.pdf`;
fs.writeFileSync(visa, await makeEvisa());
const t = await boot({ FAKE_TODAY: "2026-12-08" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const staff = await makePerson(t.base, admin, { emp_no: "E1", name_ar: "موظف تجريبي", name_en: "Test Staff", join_date: "2022-01-01" }, "staff");
  const hr = await makePerson(t.base, admin, { emp_no: "E2", name_ar: "الموارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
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
  const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/${name}.png` }); } };

  // the employee, Arabic, phone
  const s = await open("ar", { width: 390, height: 844 }, "e1", "Passw0rd!" + staff.emp.id);
  await s.goto(`${t.base}/#/me?tab=family`);
  await s.waitForSelector(".fam-panel .card-head");
  await shot(s, "ar-phone-1-family-empty");
  await s.setInputFiles("input[data-fam=visa]", visa);
  await s.waitForSelector("dialog.fam-review[open] .fam-rv-row");
  assert.equal(await s.inputValue(".fam-rv-row[data-k=visa_no] label input"), "55512345");
  assert.equal(await s.inputValue(".fam-rv-row[data-k=use_by_date] label input"), "2027-05-09");
  assert.equal(await s.inputValue(".fam-rv-row[data-k=passport_no] label input"), "X9876543");
  assert.ok(await s.isVisible("dialog.fam-review a[href^='https://evisa.example.test']"), "Verify visa link (not opened)");
  await shot(s, "ar-phone-2-review");
  // the relationship is required
  await s.click("dialog.fam-review button[type=submit]");
  assert.match(await s.textContent("dialog.fam-review .form-error"), /صلة القرابة/);
  await s.selectOption("dialog.fam-review select.rel-pick", "daughter");
  await s.click("dialog.fam-review button[type=submit]");
  await s.waitForSelector("dialog.fam-review", { state: "detached" });
  await s.waitForSelector(".fam-card");
  assert.match(await s.textContent(".fam-card"), /Sample Child Testfamily/);
  assert.match(await s.textContent(".fam-card"), /معتمدة – لم تُستخدم/);
  await shot(s, "ar-phone-3-family-tab");
  // the family tree at the top: the employee, then the member — code first, relationship, nearest expiry (colour)
  assert.ok(await s.$eval(".fam-panel", (el) => el.firstElementChild.classList.contains("fam-tree")), "the tree comes first");
  assert.equal((await s.textContent(".fam-tree .ft-emp .dep-code")).trim(), "E1");
  assert.equal((await s.textContent(".fam-tree .ft-member .dep-code")).trim(), "E1-F1");
  assert.equal((await s.textContent(".fam-card .dep-code")).trim(), "E1-F1");
  assert.match(await s.textContent(".fam-tree .ft-member"), /الابنة/);
  assert.match(await s.getAttribute(".fam-tree .ft-member .badge", "class"), /b-rejected|b-pending|b-approved/);
  // on a phone the member cards stack: as wide as the tree
  const [mw, kw] = await s.$eval(".fam-tree .ft-kids", (k) => [k.firstElementChild.getBoundingClientRect().width, k.getBoundingClientRect().width]);
  assert.ok(Math.abs(mw - kw) < 2, `phone: one card per row (${mw} / ${kw})`);
  assert.ok(await s.$eval("body", (b) => b.scrollWidth <= innerWidth + 1), "phone: no sideways scroll");
  await s.locator(".fam-tree").screenshot(SHOTS ? { path: `${SHOTS}/ar-phone-3b-family-tree.png` } : {});
  await s.click(".fam-tree .ft-member");
  await s.waitForSelector(".fam-timeline");
  assert.equal((await s.textContent(".profile-head .dep-code")).trim(), "E1-F1", "the member's page: code first");
  await s.goto(`${t.base}/#/me?tab=family`);
  await s.waitForSelector(".fam-card");
  await s.click(".fam-card");
  await s.waitForSelector(".fam-timeline");
  assert.match(await s.textContent(".fam-timeline"), /55512345/);
  await shot(s, "ar-phone-4-member");

  // HR, English, iPad
  const h = await open("en", { width: 820, height: 1180 }, "e2", "Passw0rd!" + hr.emp.id);
  await h.goto(`${t.base}/#/family-visas`);
  await h.waitForSelector(".fam-table tbody tr");
  const row = await h.textContent(".fam-table tbody tr");
  assert.match(row, /Sample Child Testfamily/); assert.match(row, /55512345/); assert.match(row, /Approved – not used/);
  await h.selectOption("select[name=within]", "30");
  await h.waitForSelector(".fam-table .empty, .fam-table:has(.empty)");
  await h.selectOption("select[name=within]", "");
  await h.fill("input[type=search]", "X9876543");
  await h.waitForTimeout(600);
  assert.equal(await h.locator(".fam-table tbody tr").count(), 1, "the search finds the full passport number");
  // the family member's code: first in the row; the sponsoring employee in a column of their own; the search finds the code
  assert.equal((await h.textContent(".fam-table tbody tr td:first-child .dep-code")).trim(), "E1-F1");
  assert.match(await h.textContent(".fam-table thead"), /Sponsoring employee/);
  assert.match(await h.textContent(".fam-table tbody tr td.fam-sponsor"), /E1.*Test Staff/);
  await h.fill("input[type=search]", "e1-f1");
  await h.waitForTimeout(600);
  assert.equal(await h.locator(".fam-table tbody tr").count(), 1, "the search finds the code");
  await shot(h, "en-ipad-5-hr-list");
  // the Staff search: a family member's code points to the family member (they are not on the staff list)
  await h.goto(`${t.base}/#/staff`);
  await h.waitForSelector(".toolbar input[type=search]");
  await h.fill(".toolbar input[type=search]", "E1-F1");
  await h.waitForSelector(".fam-hint:not([hidden]) a[href^='#/family/']");
  assert.match(await h.textContent(".fam-hint"), /E1-F1/);
  await shot(h, "en-ipad-5c-staff-search-code");
  await h.goto(`${t.base}/#/family-visas`);
  await h.waitForSelector(".fam-table tbody tr");
  // the whole list fits the page: no sideways scroll on an iPad (English) or a laptop (Arabic)
  // (the shared table engine fits the columns a frame after the rows are drawn)
  const fits = async (p) => { await p.waitForTimeout(300); return p.$eval(".fam-table", (el) => el.scrollWidth <= el.clientWidth + 1); };
  assert.ok(await fits(h), "iPad: the list fits without scrolling sideways");
  const ha = await open("ar", { width: 1366, height: 900 }, "e2", "Passw0rd!" + hr.emp.id);
  await ha.goto(`${t.base}/#/family-visas`);
  await ha.waitForSelector(".fam-table tbody tr");
  assert.ok(await fits(ha), "laptop, Arabic: the list fits without scrolling sideways");
  await shot(ha, "ar-laptop-5b-hr-list");
  await h.goto(`${t.base}/#/`);
  await h.waitForSelector(".tile[data-key=fam_unused]");
  assert.equal((await h.textContent(".tile[data-key=fam_unused] .n")).trim(), "1");
  await shot(h, "en-ipad-6-home");
  // the review in English on an iPad (the document beside the values)
  await h.goto(`${t.base}/#/staff/${staff.emp.id}?tab=family`);
  await h.waitForSelector(".fam-card");
  await h.setInputFiles("input[data-fam=visa]", visa);
  await h.waitForSelector("dialog.fam-review[open] .fam-rv-row");
  assert.ok(await h.isVisible("dialog.fam-review select[name=mode]"), "same passport: renewal offered");
  await shot(h, "en-ipad-7-review-renewal");
  await h.click("dialog.fam-review button.btn:not(.primary) >> text=Cancel");
  assert.deepEqual(pageErrors, []);
  console.log("e2e family: ok");
} finally {
  await browser.close();
  await t.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
