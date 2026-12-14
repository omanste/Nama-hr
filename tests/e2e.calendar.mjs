// End-to-end (Playwright): the calendar's staff items — day cells show only icon + count badges (no names) next to the
// unchanged occasions; a tap on a day opens the full list grouped by type with the same colours (a side panel on an iPad,
// a bottom sheet on a phone); the legend hides / shows a type (remembered); the pending filter; light and dark mode;
// Arabic and English. Made-up people. Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const t = await boot({ FAKE_TODAY: "2026-12-01" });
const browser = await chromium.launch();
const pageErrors = [];
const D = "2026-12-08", CELL = '.cal-cell[aria-label="08/12/2026"]';
try {
  const admin = await adminClient(t.base);
  const sales = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  const ops = (await admin.post("/api/departments", { name_ar: "العمليات", name_en: "Operations" })).data.department;
  const hr = await makePerson(t.base, admin, { emp_no: "E2", name_ar: "الموارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  const mgr = await makePerson(t.base, admin, { emp_no: "E3", name_ar: "مدير المبيعات", name_en: "Sales Manager", join_date: "2020-01-01" }, "manager");
  await admin.put(`/api/departments/${sales.id}`, { approver_employee_id: mgr.emp.id });
  const P = (no, ar, en, dept) => ({ emp_no: no, name_ar: ar, name_en: en, join_date: "2020-01-01", department_id: dept, manager_employee_id: dept === sales.id ? mgr.emp.id : null, opening_days: 30, att_mode: "online" });
  const s1 = await makePerson(t.base, admin, P("E11", "موظفة مسافرة", "Away Tester", sales.id), "staff");
  const s2 = await makePerson(t.base, admin, P("E12", "موظف من البيت", "Home Tester", sales.id), "staff");
  const s3 = await makePerson(t.base, admin, P("E13", "موظف متأخر", "Late Tester", sales.id), "staff");
  const s4 = await makePerson(t.base, admin, P("E14", "موظف مستأذن", "Early Tester", sales.id), "staff");
  const o1 = await makePerson(t.base, admin, P("E21", "موظف العمليات", "Ops Tester", ops.id), "staff");
  const ask = async (p, b) => { const r = await p.c.post("/api/requests", b); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.request; };
  const ok = async (by, r) => assert.equal((await by.post(`/api/requests/${r.id}/approve`, {})).status, 200);
  await ok(mgr.c, await ask(s1, { type: "annual", start: "2026-12-07", end: "2026-12-10", reason: "Travel" }));
  await ok(mgr.c, await ask(s2, { type: "remote", date: D, end_date: D, reason: "Home delivery" }));
  await ok(mgr.c, await ask(s3, { type: "late", date: D, time: "10:00", reason: "Doctor" }));
  await ok(mgr.c, await ask(s3, { type: "mission", date: D, time: "11:00", end_time: "13:00", place: "Client office", reason: "Visit" }));
  await ask(s4, { type: "early", date: D, time: "15:00", reason: "Family" }); // pending
  await ok(admin, await ask(o1, { type: "annual", start: D, end: D, reason: "x" }));
  // an occasion on the same day (must look as before) and a late check-in without permission
  await admin.post("/api/calendar/entries", { kind: "event", start: D, end: D, name: "Team lunch", visibility: "company" });
  const ins = t.db.prepare("INSERT INTO att_checkins(employee_id,kind,at,lat,lng,outside,created_at,source) VALUES(?,?,?,?,?,?,?,'online')");
  ins.run(s4.emp.id, "in", `${D} 09:50`, 0, 0, 0, `${D}T05:50:00Z`); ins.run(s4.emp.id, "out", `${D} 17:30`, 0, 0, 0, `${D}T13:30:00Z`);
  t.app.ctx.fakeToday = "2026-12-09"; t.app.ctx.fakeClock = "09:00";

  const open = async (lang, viewport, user, pass, scheme = "light") => {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme });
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
  const phone = { width: 390, height: 844 }, ipad = { width: 820, height: 1180 };
  const badges = (p) => p.$$eval(`${CELL} .cbd`, (bs) => Object.fromEntries(bs.map((b) => [b.dataset.g + (b.classList.contains("pend") ? "-pending" : ""), b.textContent.replace(/\D/g, "")])));

  // HR, English, iPad: icon + count only, no names; the occasion as before
  const h = await open("en", ipad, "e2", "Passw0rd!" + hr.emp.id);
  await h.goto(`${t.base}/#/calendar?m=2026-12&d=2026-12-01`);
  await h.waitForSelector(`${CELL} .cal-badges`);
  assert.deepEqual(await badges(h), { leave: "2", remote: "1", late: "2", mission: "1" }, "approved only by default; late = permitted + without permission");
  const cellText = await h.textContent(CELL);
  assert.doesNotMatch(cellText, /Tester/, "no names in the day cell");
  assert.match(cellText, /Team lunch/); assert.equal(await h.locator(`${CELL} .tag.ev`).count(), 1, "the occasion bar is unchanged");
  assert.equal(await h.locator(".cal-grid .tag.lv").count(), 0, "no name chips");
  // the colours: the type's own, never an occasion's
  const col = (p, g) => p.$eval(`${CELL} .cbd[data-g=${g}]`, (b) => getComputedStyle(b).color);
  assert.equal(await col(h, "leave"), "rgb(46, 125, 91)"); assert.equal(await col(h, "remote"), "rgb(79, 70, 229)");
  assert.equal(await col(h, "late"), "rgb(224, 122, 18)"); assert.equal(await col(h, "mission"), "rgb(139, 94, 52)");
  // the pending filter: the waiting early leave shows as a dashed badge
  await h.selectOption(".cal-filters select[name=pend]", "all");
  await h.waitForSelector(`${CELL} .cbd.pend[data-g=perm]`);
  assert.equal((await badges(h))["perm-pending"], "1");
  assert.equal(await h.$eval(`${CELL} .cbd.pend`, (b) => getComputedStyle(b).borderStyle), "dashed");
  await shot(h, "en-ipad-1-month");
  // a tap on the day: the full list beside the month, grouped, with the same colours
  await h.click(CELL);
  await h.waitForSelector(".cal-detail .cal-grp");
  const groups = await h.$$eval(".cal-detail .cal-grp", (gs) => gs.map((g) => g.dataset.g));
  assert.deepEqual(groups, ["leave", "remote", "late", "perm", "mission"]);
  const lv = await h.textContent(".cal-detail .cal-grp[data-g=leave]");
  assert.match(lv, /Away Tester · E11/); assert.match(lv, /Sales/); assert.match(lv, /Annual leave · 07\/12\/2026 – 10\/12\/2026 · 4 days/); assert.match(lv, /Approved by Sales Manager/);
  assert.match(lv, /Ops Tester/);
  const late = await h.textContent(".cal-detail .cal-grp[data-g=late]");
  assert.match(late, /arrive 10:00/); assert.match(late, /Late without permission/); assert.match(late, /50 min late \(arrived 09:50\)|min late \(arrived 09:50\)/);
  assert.match(await h.textContent(".cal-detail .cal-grp[data-g=mission]"), /Client office · 11:00–13:00/);
  assert.match(await h.textContent(".cal-detail .cal-grp[data-g=perm]"), /Pending/);
  assert.match(await h.textContent(".cal-detail .cal-occ"), /Team lunch/, "the occasions first");
  assert.equal(await h.$eval(".cal-detail .cal-grp[data-g=remote] .cal-grp-head", (e) => getComputedStyle(e).color), "rgb(79, 70, 229)", "same colour as the badge");
  // both boxes in the same frame: tapping a day scrolls its panel into view smoothly, so two separate reads can fall mid-scroll
  const [gb, db] = await h.evaluate(() => [".cal-card", ".cal-detail"].map((s) => document.querySelector(s).getBoundingClientRect().toJSON()));
  assert.ok(db.top >= gb.bottom - 1 && Math.abs(db.width - gb.width) < 3, "the day's events under the month on an iPad, as wide as it");
  await shot(h, "en-ipad-2-day-panel");
  // the legend: hide Leave (remembered), then show it again
  await h.click(".cal-legend-staff button[data-g=leave]");
  assert.equal(await h.locator(`${CELL} .cbd[data-g=leave]`).count(), 0);
  assert.equal(await h.locator(".cal-detail .cal-grp[data-g=leave]").count(), 0);
  await h.reload(); await h.waitForSelector(`${CELL} .cal-badges`);
  assert.equal(await h.locator(`${CELL} .cbd[data-g=leave]`).count(), 0, "remembered");
  assert.equal(await h.getAttribute(".cal-legend-staff button[data-g=leave]", "aria-pressed"), "false");
  await shot(h, "en-ipad-3-legend-off");
  await h.click(".cal-legend-staff button[data-g=leave]");
  await h.waitForSelector(`${CELL} .cbd[data-g=leave]`);

  // the manager, Arabic, phone: the team only; at most 2 badges and "+"; a bottom sheet
  const m = await open("ar", phone, "e3", "Passw0rd!" + mgr.emp.id);
  await m.goto(`${t.base}/#/calendar?m=2026-12&d=2026-12-01`);
  await m.waitForSelector(`${CELL} .cal-badges`);
  assert.deepEqual(await badges(m), { leave: "1", remote: "1", late: "2", mission: "1" }, "the team only");
  const visible = await m.$$eval(`${CELL} .cbd`, (bs) => bs.filter((b) => getComputedStyle(b).display !== "none").length);
  assert.equal(visible, 2, "a phone shows the 2 biggest");
  assert.ok(await m.isVisible(`${CELL} .cbd-more`), "and +");
  assert.equal(await m.$eval(".cal-detail", (e) => e.getBoundingClientRect().top >= innerHeight - 2), true, "the sheet is closed");
  await shot(m, "ar-phone-4-month");
  await m.click(CELL);
  await m.waitForFunction(() => { const e = document.querySelector(".cal-detail.open"); return e && Math.abs(e.getBoundingClientRect().bottom - innerHeight) < 3; });
  const sheet = await m.textContent(".cal-detail");
  assert.match(sheet, /إجازة/); assert.match(sheet, /عمل عن بعد/); assert.match(sheet, /تأخير حضور/); assert.match(sheet, /مهمة خارجية/); assert.match(sheet, /تأخير بدون استئذان/);
  assert.doesNotMatch(sheet, /موظف العمليات/, "not another team");
  await shot(m, "ar-phone-5-day-sheet");
  await m.click(".cal-detail .cal-sheet-x");
  await m.waitForFunction(() => !document.querySelector(".cal-detail.open"));

  // a staff member: their own only; dark mode keeps the type colours (lighter) and the occasions
  const st = await open("ar", phone, "e13", "Passw0rd!" + s3.emp.id, "dark");
  await st.goto(`${t.base}/#/calendar?m=2026-12&d=2026-12-01`);
  await st.waitForSelector(`${CELL} .cal-badges`);
  assert.deepEqual(await badges(st), { late: "1", mission: "1" }, "staff: their own");
  assert.equal(await col(st, "late"), "rgb(245, 165, 74)", "dark mode colour");
  await shot(st, "ar-phone-6-staff-dark");
  const sd = await open("en", ipad, "e2", "Passw0rd!" + hr.emp.id, "dark");
  await sd.goto(`${t.base}/#/calendar?m=2026-12&d=${D}`);
  await sd.waitForSelector(".cal-detail .cal-grp");
  await shot(sd, "en-ipad-7-dark");
  // the week view uses the same badges
  await sd.goto(`${t.base}/#/calendar?m=2026-12&d=${D}&v=week`);
  await sd.waitForSelector(".cal-grid.cal-week .cbd[data-g=leave]");
  assert.doesNotMatch(await sd.textContent(".cal-grid.cal-week"), /Tester/);
  // the profile's Requests tab: each fact on one line (Arabic, desktop), the reason on its own line
  const pr = await open("ar", { width: 1600, height: 1000 }, "e2", "Passw0rd!" + hr.emp.id, "dark");
  await pr.goto(`${t.base}/#/staff/${s3.emp.id}?tab=requests`);
  await pr.waitForSelector(".rq-item dl.rq-facts dd");
  const lines = await pr.$$eval(".rq-item dl.rq-facts > div:not(.rq-reason) dd", (ds) => ds.map((d) => Math.round(d.getBoundingClientRect().height / parseFloat(getComputedStyle(d).lineHeight || "24"))));
  assert.ok(lines.length >= 4 && lines.every((n) => n === 1), "one line per fact: " + lines);
  const sameRow = await pr.$eval(".rq-item dl.rq-facts", (dl) => { const ds = [...dl.children].filter((x) => !x.classList.contains("rq-reason")); return new Set(ds.map((d) => Math.round(d.getBoundingClientRect().top))).size; });
  assert.equal(sameRow, 1, "the facts side by side");
  await shot(pr, "ar-desktop-8-profile-requests");
  // a wide computer screen: the day's events under the month too, never beside it
  await pr.goto(`${t.base}/#/calendar?m=2026-12&d=2026-12-01`);
  await pr.waitForSelector(`${CELL} .cal-badges`);
  await pr.click(CELL); await pr.waitForSelector(".cal-detail .cal-grp");
  const [cg, cd] = await pr.$$eval(".cal-card, .cal-detail", (es) => es.map((e) => e.getBoundingClientRect().toJSON()));
  assert.ok(cd.top >= cg.bottom - 1 && Math.abs(cd.width - cg.width) < 3, "desktop: the day's events under the month, as wide as it");
  await pr.setViewportSize(phone); await pr.waitForTimeout(100);
  assert.equal(await pr.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, "no sideways scroll on a phone");
  assert.deepEqual(pageErrors, []);
  console.log("e2e calendar: ok");
} finally {
  await browser.close();
  await t.close();
}
