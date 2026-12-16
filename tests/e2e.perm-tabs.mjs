// End-to-end (Playwright): the Permissions page has one row of tabs — All · Early leave · Late arrival · Personal break ·
// External work task · Remote work · Business trip — with a count on each. A tab filters the page: its table, its columns,
// the allowance card (permission tabs only) and "New request", which opens that type's form inside Permissions (the menu
// stays on Permissions; Back returns to the same tab). The old address of remote work redirects; the tab is remembered.
// Phone (Arabic, dark): the tabs scroll sideways, rows are cards. Desktop (English): a heading row. Made-up data.
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
const t = await boot({ PUBLIC_URL: "", FAKE_TODAY: "2026-12-16" });
const browser = await chromium.launch();
const pageErrors = [];
const sideways = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const shot = (p, n) => (SHOTS ? p.screenshot({ path: path.join(SHOTS, n + ".png"), fullPage: true }) : null);
const PERIOD = "year=2026&month=12"; // the requests below are in December 2026, whatever today's date is on this machine
try {
  const admin = await adminClient(t.base);
  const dept = (await admin.post("/api/departments", { name_ar: "المشاريع", name_en: "Projects" })).data.department;
  const mgr = await makePerson(t.base, admin, { emp_no: "PT1", name_ar: "مدير تجريبي", join_date: "2020-01-01" }, "manager");
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  const s = await makePerson(t.base, admin, { emp_no: "PT2", name_ar: "موظف تجريبي", name_en: "Sample Person", join_date: "2020-01-01", department_id: dept.id }, "staff");
  const post = async (b) => { const r = await s.c.post("/api/requests", b); assert.equal(r.status, 201, JSON.stringify(r.data)); };
  await post({ type: "early", date: "2026-12-17", time: "16:30", reason: "موعد تجريبي" });
  await post({ type: "late", date: "2026-12-21", time: "09:30", reason: "زحمة" });
  await post({ type: "break", date: "2026-12-22", time: "12:00", end_time: "13:00", reason: "مراجعة" });
  await post({ type: "mission", date: "2026-12-23", end_date: "2026-12-23", time: "09:00", end_time: "13:00", place: "موقع عميل تجريبي", reason: "زيارة" });
  await post({ type: "mission", date: "2026-12-24", end_date: "2026-12-24", time: "09:00", end_time: "11:00", place: "مكتب تجريبي", reason: "تسليم" });
  await post({ type: "remote", date: "2026-12-27", end_date: "2026-12-28", reason: "عمل من المنزل" });
  await post({ type: "trip", start: "2026-12-29", end: "2026-12-31", country: "AE", city: "دبي", outside_oman: true, depart_date: "2026-12-29", return_date: "2026-12-31", reason: "معرض" });

  const open = async (lang, viewport, scheme) => {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme });
    await ctx.addInitScript((l) => localStorage.setItem("hr_lang", l), lang);
    const p = await ctx.newPage(); p.on("pageerror", (e) => pageErrors.push(e.message));
    await p.goto(`${t.base}/#/login`); await p.fill("#u", "pt2"); await p.fill("#p", "Passw0rd!" + s.emp.id); await p.click("button[type=submit]");
    await p.waitForSelector("header.top");
    if ((await p.getAttribute("html", "lang")) !== lang) { await p.click("header button.lang-btn"); await p.waitForFunction((l) => document.documentElement.lang === l, lang); }
    return p;
  };
  const tabOrder = (p) => p.$$eval(".ptab-tabs button", (bs) => bs.map((b) => b.dataset.tab));
  const count = (p, k) => p.textContent(`.ptab-tabs [data-tab=${k}] .ptab-n`);
  const rows = (p) => p.locator(".ptab-list .ptab-row").count();
  const here = (p) => p.url().split("#")[1];

  // ---- phone, Arabic, dark
  const p = await open("ar", { width: 390, height: 844 }, "dark");
  await p.goto(`${t.base}/#/permissions?${PERIOD}`);
  await p.waitForSelector(".ptab-row");
  assert.deepEqual(await tabOrder(p), ["all", "early", "late", "break", "mission", "remote", "trip"]);
  assert.equal(await p.textContent(".ptab-tabs [data-tab=all] span:first-child"), "الكل");
  assert.equal(await count(p, "all"), "7"); assert.equal(await count(p, "mission"), "2"); assert.equal(await count(p, "remote"), "1");
  assert.equal(await rows(p), 7);
  // no separate type buttons any more: one "New request"
  assert.equal(await p.locator(".page-head a[href*='attendance/'], .page-head a[href*='trip/new']").count(), 0);
  // the tabs scroll sideways; the page doesn't
  assert.ok(await p.$eval(".ptab-tabs", (x) => x.scrollWidth > x.clientWidth), "the tab row scrolls sideways on a phone");
  assert.equal(await sideways(p), false, "no sideways scroll on a phone");
  await shot(p, "ptab-ar-phone-dark-all");

  // the mission tab: only tasks, the place shown, no allowance card; the address says which tab
  await p.click(".ptab-tabs [data-tab=mission]");
  assert.equal(await rows(p), 2);
  assert.match(await p.textContent(".ptab-list"), /موقع عميل تجريبي/);
  assert.equal(await p.locator(".ptab-row[data-type]:not([data-type=mission])").count(), 0);
  assert.match(here(p), /type=mission/);
  assert.equal(await p.locator(".pa-card, .card-head").count(), 0, "no permission card on the task tab");
  await shot(p, "ptab-ar-phone-dark-mission");
  // a permission tab: its card is back
  await p.click(".ptab-tabs [data-tab=late]");
  assert.equal(await rows(p), 1);
  assert.ok(await p.locator(".card-head").count() > 0, "the permissions card on a permission tab");

  // remote work: the form opens inside Permissions; the menu stays on Permissions; Back returns to the same tab
  await p.click(".ptab-tabs [data-tab=remote]");
  await p.click("a.ptab-new");
  await p.waitForSelector("form [name=end_date]");
  assert.match(here(p), /^\/permissions\/new\?type=remote/);
  assert.equal(await p.getAttribute("nav.bottom a[aria-current=page]", "href"), "#/permissions");
  await shot(p, "ptab-ar-phone-dark-remote-form");
  await p.click("a.back");
  await p.waitForSelector(".ptab-tabs [data-tab=remote][aria-selected=true]");
  // the old address redirects to the tab
  await p.goto(`${t.base}/#/attendance/remote`);
  await p.waitForSelector(".ptab-tabs [data-tab=remote][aria-selected=true]");
  assert.match(here(p), /^\/permissions\?type=remote/);
  // the last tab is remembered (a plain link), and a direct link wins
  await p.click(".ptab-tabs [data-tab=trip]");
  await p.goto(`${t.base}/#/menu`); await p.goto(`${t.base}/#/permissions?${PERIOD}`);
  await p.waitForSelector(".ptab-tabs [data-tab=trip][aria-selected=true]");
  await p.goto(`${t.base}/#/permissions?type=break&${PERIOD}`);
  await p.waitForSelector(".ptab-tabs [data-tab=break][aria-selected=true]");
  // the trip form opens inside Permissions too (old address and New request)
  await p.goto(`${t.base}/#/trip/new`);
  await p.waitForSelector("form [data-field=country]");
  assert.match(here(p), /^\/permissions\/new\?type=trip/);
  await p.goto(`${t.base}/#/permissions?type=mission&${PERIOD}`); await p.waitForSelector(".ptab-row");
  await p.click("a.ptab-new"); await p.waitForSelector("form [name=place]");
  assert.match(here(p), /^\/permissions\/new\?type=mission/);
  // All: New request lists the types; a permission type opens its form without a second type list
  await p.goto(`${t.base}/#/permissions?type=all&${PERIOD}`); await p.waitForSelector(".ptab-row");
  await p.click(".ptab-newmenu summary");
  assert.equal(await p.locator(".ptab-menu a").count(), 6);
  await p.click(".ptab-menu a[href$='type=late']");
  await p.waitForSelector("form [name=time]");
  assert.equal(await p.locator("form .seg").count(), 0, "no second type list on the form");
  await p.context().close();

  // ---- desktop, English, light: a heading row with the tab's columns
  const d = await open("en", { width: 1366, height: 900 }, "light");
  await d.goto(`${t.base}/#/permissions?type=trip&${PERIOD}`);
  await d.waitForSelector(".ptab-row");
  assert.deepEqual(await d.$$eval(".ptab-thead [role=columnheader]", (xs) => xs.map((x) => x.textContent)), ["Dates (from – to)", "Country / city", "Days", "Status"]);
  assert.match(await d.textContent(".ptab-row"), /United Arab Emirates/);
  assert.ok(await d.isVisible(".ptab-thead"));
  assert.equal(await sideways(d), false);
  await shot(d, "ptab-en-desk-trip");
  await d.context().close();

  assert.deepEqual(pageErrors, []);
  console.log("e2e permission tabs: ok");
} finally {
  await browser.close();
  await t.close();
}
