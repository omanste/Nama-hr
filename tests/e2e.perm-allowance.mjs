// End-to-end (Playwright): the monthly permission allowance on the screens — the form's "Used this month … remaining",
// the warning over the allowance and the 2-hour limit (Arabic, phone); "Late — with permission" on My attendance; the
// manager's figures when approving (English, iPad); HR's queue of permissions over the allowance with "From annual leave"
// confirmed; the report columns and the settings / recalculation cards; no sideways scrolling. Made-up people only.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const t = await boot({ FAKE_TODAY: "2026-12-20" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const sales = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  const hr = await makePerson(t.base, admin, { emp_no: "Q2", name_ar: "الموارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  const mgr = await makePerson(t.base, admin, { emp_no: "Q3", name_ar: "مدير المبيعات", name_en: "Sales Manager", join_date: "2020-01-01", department_id: sales.id }, "staff");
  await admin.put(`/api/departments/${sales.id}`, { approver_employee_id: mgr.emp.id });
  const s = await makePerson(t.base, admin, { emp_no: "Q11", name_ar: "موظف تجريبي", name_en: "Allowance Tester", join_date: "2020-01-01", department_id: sales.id, opening_days: 20, att_mode: "online" }, "staff");
  assert.equal((await hr.c.post("/api/perm-allowance/apply", { month: "2026-12" })).status, 200);
  const ask = async (b) => { const r = await s.c.post("/api/requests", { reason: "Appointment", ...b }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.request; };
  const ok = async (r) => assert.equal((await mgr.c.post(`/api/requests/${r.id}/approve`, {})).status, 200);
  await ok(await ask({ type: "late", date: "2026-12-01", time: "09:30" }));                         // 0:30
  await ok(await ask({ type: "break", date: "2026-12-02", time: "12:00", end_time: "14:00" }));      // 2:00 → 2:30 used
  const ins = t.db.prepare("INSERT INTO att_checkins(employee_id,kind,at,lat,lng,outside,created_at,source) VALUES(?,?,?,0,0,0,?,'online')");
  ins.run(s.emp.id, "in", "2026-12-01 09:30", "2026-12-01T05:30:00Z"); ins.run(s.emp.id, "out", "2026-12-01 18:00", "2026-12-01T14:00:00Z");

  const open = async (lang, viewport, user, pass) => {
    const ctx = await browser.newContext({ viewport });
    await ctx.addInitScript((l) => { if (!localStorage.getItem("hr_lang_set")) { localStorage.setItem("hr_lang", l); localStorage.setItem("hr_lang_set", "1"); } }, lang);
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    await p.goto(`${t.base}/#/login`);
    await p.fill("#u", user); await p.fill("#p", pass); await p.click("button[type=submit]");
    await p.waitForSelector("header.top");
    if ((await p.getAttribute("html", "lang")) !== lang) { await p.click("header button.lang-btn"); await p.waitForFunction((l) => document.documentElement.lang === l, lang); }
    return p;
  };
  const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
  const noSideways = async (p, what) => {
    const wide = await p.evaluate(() => (document.documentElement.scrollWidth <= innerWidth + 1 ? null
      : [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().left < -1).slice(0, 5).map((e) => `${e.tagName}.${e.className}`).join(" | ")));
    assert.equal(wide, null, `no sideways scroll: ${what}`);
  };
  const phone = { width: 390, height: 844 }, ipad = { width: 820, height: 1180 };

  // staff, Arabic, phone: the form shows the month's figures; over the allowance warns (still allowed); over 2 h is refused
  const st = await open("ar", phone, "q11", "Passw0rd!" + s.emp.id);
  await st.goto(`${t.base}/#/permissions/new?type=late`);
  await st.waitForSelector(".pa-usage .pa-line");
  await st.fill("input[name=date]", "2026-12-22"); await st.dispatchEvent("input[name=date]", "change");
  await st.waitForFunction(() => /2:30/.test(document.querySelector(".pa-usage .pa-line")?.textContent || ""));
  const line = await st.textContent(".pa-usage .pa-line");
  assert.match(line, /2:30/); assert.match(line, /4:00/); assert.match(line, /1:30/); assert.match(line, /المستخدم هذا الشهر/);
  await st.selectOption("select[name=time]", "10:00"); // 1:00 → within
  assert.equal(await st.locator(".pa-over, .pa-long").count(), 0);
  await st.selectOption("select[name=time]", "11:00"); // 2:00 → 0:30 over the allowance: a warning, still allowed
  await st.waitForSelector(".pa-over");
  assert.match(await st.textContent(".pa-over"), /0:30/);
  assert.equal(await st.isDisabled("form button[type=submit]"), false);
  await shot(st, "ar-phone-1-form-over");
  await st.selectOption("select[name=time]", "11:30"); // 2:30 → longer than one permission may be
  await st.waitForSelector(".pa-long a[href='#/leave/new']");
  assert.equal(await st.isDisabled("form button[type=submit]"), true);
  await noSideways(st, "form, phone");
  // My attendance: "Late — with permission", and this month's allowance
  await st.goto(`${t.base}/#/attendance?m=2026-12`);
  await st.waitForSelector('.dd-cards .dd-card[data-date="2026-12-01"] .perm-ok');
  assert.match(await st.textContent('.dd-cards .dd-card[data-date="2026-12-01"] .perm-ok'), /متأخر بإذن/);
  assert.match(await st.textContent(".pa-card"), /1:30/);
  await noSideways(st, "my attendance, phone");
  await shot(st, "ar-phone-2-my-attendance");
  // My permissions: used and remaining
  await st.goto(`${t.base}/#/permissions`);
  await st.waitForSelector(".pa-card .pa-line");
  await noSideways(st, "my permissions, phone");

  // the manager, English, iPad: the same figures when approving
  const pend = await ask({ type: "late", date: "2026-12-22", time: "11:00" }); // 2:00 → 0:30 over
  const m = await open("en", ipad, "q3", "Passw0rd!" + mgr.emp.id);
  await m.goto(`${t.base}/#/approvals`);
  await m.click(".apv-row[data-src=req] .apv-main"); // the row opens to its details
  await m.waitForSelector(".pa-usage .pa-line");
  assert.match(await m.textContent(".pa-usage .pa-line"), /Used this month: 2:30 of 4:00 — remaining 1:30/);
  assert.match(await m.textContent(".pa-over"), /0:30/);
  await shot(m, "en-ipad-3-approvals");
  await m.goto(`${t.base}/#/leave/${pend.id}`);
  await m.waitForSelector(".pa-usage");
  assert.match(await m.textContent(".pa-usage"), /0:30/);
  await ok(pend);

  // HR, English, iPad: the queue of permissions over the allowance; "From annual leave" confirmed; nothing before that
  const before = (await hr.c.get(`/api/employees/${s.emp.id}`)).data.leave.remaining;
  const g = await open("en", ipad, "q2", "Passw0rd!" + hr.emp.id);
  await g.goto(`${t.base}/#/attendance/report`);
  await g.waitForSelector(`.pa-queue .item[data-id="${pend.id}"]`);
  assert.match(await g.textContent(`.pa-queue .item[data-id="${pend.id}"]`), /over 0:30.*Suggested: From annual leave/);
  assert.match(await g.textContent(".att-one thead"), /Approved\s*permissions/);
  await noSideways(g, "attendance report, iPad");
  await shot(g, "en-ipad-4-hr-queue");
  await g.click(`.pa-queue .item[data-id="${pend.id}"] button.ok`);
  await g.waitForSelector("dialog.dialog[open]"); await g.click("dialog.dialog[open] button[type=submit]");
  await g.waitForSelector(`.pa-queue .item[data-id="${pend.id}"]`, { state: "detached" });
  assert.equal(before - (await hr.c.get(`/api/employees/${s.emp.id}`)).data.leave.remaining, 30, "0:30 from annual leave once HR confirmed");
  // the request page: within / over and the classes
  await g.goto(`${t.base}/#/leave/${pend.id}`);
  await g.waitForSelector(".badge.b-approved");
  assert.match(await g.textContent("main"), /Within monthly allowance/); assert.match(await g.textContent("main"), /within 1:30 · over 0:30/);
  // the permissions report: within / over / remaining, the settings card and the recalculation preview
  await g.goto(`${t.base}/#/reports`);
  await g.waitForSelector(".att-pcard .pc-grid");
  const card = await g.textContent(".att-pcard");
  assert.match(card, /Within allowance/); assert.match(card, /Over allowance/); assert.match(card, /Remaining this month/);
  await g.waitForSelector("#perm-allowance input[name=monthly_hours]");
  assert.equal(await g.inputValue("#perm-allowance input[name=monthly_hours]"), "4");
  await g.waitForSelector("#perm-recalc .pa-table tbody tr");
  assert.match(await g.textContent("#perm-recalc"), /Allowance Tester/);
  await noSideways(g, "permissions report, iPad");
  await shot(g, "en-ipad-5-report");
  // a wide screen: the full table, every column inside the page
  await g.setViewportSize({ width: 1440, height: 900 });
  await g.waitForSelector(".perm-grid thead", { state: "visible" });
  const head = await g.textContent(".perm-grid thead");
  assert.match(head, /Within\s*allowance/); assert.match(head, /Over\s*allowance/); assert.match(head, /Remaining\s*this month/);
  await noSideways(g, "permissions report, desktop");
  await shot(g, "en-desktop-5b-report");
  // Arabic, phone: the report and the queue page fit
  const ga = await open("ar", phone, "q2", "Passw0rd!" + hr.emp.id);
  await ga.goto(`${t.base}/#/reports`);
  await ga.waitForSelector("#perm-recalc .pa-table, #perm-recalc .sub");
  await noSideways(ga, "permissions report, phone");
  await shot(ga, "ar-phone-6-report");
  assert.deepEqual(pageErrors, []);
  console.log("e2e permission allowance: ok");
} finally {
  await browser.close();
  await t.close();
}
