// End-to-end smoke test in a real browser (Playwright): staff applies in Arabic on a phone,
// the department manager approves in English, the balance drops. Run: npm run test:e2e
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-10-26" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const dept = (await admin.post("/api/departments", { name_ar: "التأجير", name_en: "Rental" })).data.department;
  const tawfiq = await makePerson(t.base, admin, { emp_no: "T1", name_ar: "توفيق", name_en: "Tawfiq", department_id: dept.id, join_date: "2022-03-01" }, "staff");
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: tawfiq.emp.id });
  const staffEmp = (await admin.post("/api/employees", { emp_no: "S1", name_ar: "جهينة", name_en: "Juhaina", department_id: dept.id, join_date: "2022-10-15", opening_days: 10 })).data.employee;
  const login = (await admin.post("/api/users", { username: "s1", role: "staff", employee_id: staffEmp.id })).data;

  async function open(lang) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addInitScript((l) => localStorage.setItem("hr_lang", l), lang);
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    return p;
  }
  async function signIn(p, user, pass, next) {
    await p.goto(`${t.base}/#/login`);
    await p.fill("#u", user); await p.fill("#p", pass); await p.click("button[type=submit]");
    if (next) { await p.waitForSelector("#pc"); await p.fill("#pc", pass); await p.fill("#pn", next); await p.fill("#pf", next); await p.click("button[type=submit]"); }
    await p.waitForSelector("header.top");
  }

  // staff, Arabic
  const s = await open("ar");
  await signIn(s, "s1", login.tempPassword, "Sea-Breeze#2026");
  assert.equal(await s.getAttribute("html", "dir"), "rtl");
  await s.waitForSelector(".hero .big");
  assert.match(await s.textContent(".hero .big"), /^10/);
  assert.equal(await s.locator(".hero a.btn").count(), 0, "no request buttons in the balance box on Home");
  await s.goto(`${t.base}/#/leave/new`);
  await s.waitForSelector(".seg button");
  assert.equal(await s.locator('.seg button[aria-pressed="true"]').count(), 0, "no type is selected until the person taps one");
  await s.locator(".seg button").filter({ hasText: /^إجازة سنوية$|^Annual leave$/ }).click();
  await s.waitForSelector("input[name=start]");
  await s.fill("input[name=start]", "2026-12-01"); await s.dispatchEvent("input[name=start]", "change");
  await s.fill("input[name=end]", "2026-12-20"); await s.dispatchEvent("input[name=end]", "change");
  assert.equal(await s.isDisabled("button[type=submit]"), true, "over-balance request must be blocked");
  await s.fill("input[name=end]", "2026-12-03"); await s.dispatchEvent("input[name=end]", "change");
  await s.click("button[type=submit]");
  await s.waitForSelector(".timeline li");
  assert.match(await s.textContent(".page-head .badge"), /بانتظار/);

  // manager, English
  const m = await open("en");
  await signIn(m, tawfiq.user.username, "Passw0rd!" + tawfiq.emp.id);
  // saved per user from now on (the language button in the top bar: «EN» on a phone)
  await m.click("header button.lang-btn");
  await m.waitForFunction(() => document.documentElement.dir === "ltr");
  await m.goto(`${t.base}/#/approvals`);
  await m.waitForSelector(".apv-row button[data-ap=approve]");
  await m.click(".apv-row button[data-ap=approve]");
  await m.waitForSelector("dialog.dialog");
  await m.fill("dialog textarea", "Enjoy");
  await m.click("dialog button[type=submit]");
  await m.waitForSelector(".empty");

  // balance dropped by 3 days
  await s.goto(`${t.base}/#/`);
  await s.waitForSelector(".hero .big");
  assert.match(await s.textContent(".hero .big"), /^7/);

  // «Why is my compliance…?»: a late day on the fingerprint shows under its reason, with the button to ask for late arrival
  await admin.post("/api/attendance/upload", { name: "oct.xls", punches: [{ no: "77", name: "JUHAINA", at: "2026-10-25 09:40" }, { no: "77", name: "JUHAINA", at: "2026-10-25 18:05" }] });
  await admin.put("/api/attendance/devices/77", { employee_id: staffEmp.id });
  await s.goto(`${t.base}/#/attendance?m=2026-10&source=fingerprint`);
  await s.waitForSelector(".att-tiles a.aw-tile");
  assert.equal(await s.$(".aw-card"), null, "the reasons aren't on the sheet itself");
  await s.click("a.aw-tile");
  await s.waitForSelector(".aw-card .aw-row.aw-late a[href='#/permissions/new?type=late']");
  assert.match(await s.textContent("h1"), /لماذا/);
  await s.click("a.back");
  await s.waitForSelector(".att-tiles");

  // Hospitality orders: the open orders show as soon as the page opens, not at the first refresh (8 s)
  const menu = (await tawfiq.c.get("/api/pantry/menu")).data.items;
  assert.equal((await tawfiq.c.post("/api/pantry/orders", { items: [{ item_id: menu.find((x) => x.name_en === "Water").id }], place: "Room 1" })).status, 201);
  const a = await open("en");
  await signIn(a, "admin", "NewAdmin#2026");
  await a.goto(`${t.base}/#/pantry`);
  await a.waitForSelector(".pt-board tbody tr", { timeout: 3000 });

  // Hospitality reports › the order list: one line per order, a day header (count · average), details with each step
  await a.goto(`${t.base}/#/pantry/reports`);
  await a.click(".pt-tile-k >> nth=0");
  await a.waitForSelector(".pl-row");
  assert.match(await a.textContent(".pl-day th"), /1 (order|طلب)/);
  const chipsH = await a.$eval(".pl-chips", (c) => c.getBoundingClientRect().height); // (a phone: a compact card per order)
  assert.ok(chipsH < 34, `the items stay on one line (${chipsH}px)`);
  assert.match(await a.textContent(".pl-row .pl-dur"), /(min|د)$/);
  await a.click(".pl-row");
  await a.waitForSelector(".pl-detail .pl-steps li");
  // the attendance report: a person's % opens «Why…?» for the report's own period — the same %
  await a.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close())); // the order list window above
  await a.goto(`${t.base}/#/attendance/report?from=2026-10-25&to=2026-10-25&source=fingerprint`);
  await a.waitForSelector("a.aw-pct >> visible=true"); // (a phone: the person's card)
  const repPct = (await a.textContent("a.aw-pct >> visible=true")).trim();
  await a.click("a.aw-pct >> visible=true");
  await a.waitForSelector(".aw-card");
  assert.ok((await a.textContent("h1")).includes(repPct), `the same % (${repPct})`);
  assert.match(await a.textContent(".aw-month"), /25\/10\/2026/);
  await a.click("a.back");
  await a.waitForSelector("a.aw-pct >> visible=true");
  // the person's name opens their sheet for the same period: the same %
  await a.click(".att-pcard .pc-head a >> visible=true");
  await a.waitForSelector(".aw-period-note");
  assert.equal((await a.textContent(".att-tiles .tile .n")).trim(), repPct);
  assert.deepEqual(pageErrors, []);
  console.log("e2e smoke: ok");
} finally {
  await browser.close();
  await t.close();
}
