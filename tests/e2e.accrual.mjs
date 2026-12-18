// End-to-end (Playwright): the switch to daily leave accrual — HR (English, iPad) sees the preview on Leave balances and
// confirms the older staff's balances; Admin (English, iPad) applies it in Settings › Leave; a staff member (Arabic,
// phone) then sees the balance in whole days, "accrued this year" and the earning note, and no balance history.
// Made-up people. Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { runLeaveAccrual } from "../server/accrual.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const t = await boot({ FAKE_TODAY: "2026-06-01" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const hr = await makePerson(t.base, admin, { emp_no: "E2", name_ar: "الموارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  const s = await makePerson(t.base, admin, { emp_no: "E1", name_ar: "موظفة جديدة", name_en: "New Joiner", join_date: "2026-06-01" }, "staff");
  await makePerson(t.base, admin, { emp_no: "E3", name_ar: "موظف قديم", name_en: "Earlier Staff", join_date: "2019-03-15", opening_days: 42 });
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
  const okDialog = async (p) => { await p.waitForSelector("dialog.dialog[open]"); await p.click("dialog.dialog[open] button[type=submit]"); await p.waitForSelector("dialog.dialog[open]", { state: "detached" }); };

  // HR, English, iPad: Leave balances → the switch preview; confirm the older staff
  const h = await open("en", ipad, "e2", "Passw0rd!" + hr.emp.id);
  await h.goto(`${t.base}/#/leave-balances`);
  await h.waitForSelector(".acc-table tbody tr");
  const joiner = await h.textContent(`.acc-table tr[data-emp=E1]`);
  assert.match(joiner, /Joined this year/);
  assert.match(await h.textContent(`.acc-table tr[data-emp=E3]`), /Joined before/);
  assert.match(await h.textContent(`.acc-table tr[data-emp=E3]`), /15\/03\/2027/, "earning from the next anniversary");
  assert.match(await h.textContent(".acc-switch"), /Admin applies the switch/);
  await shot(h, "en-ipad-1-switch-preview");
  for (const box of await h.$$(".acc-table input[type=checkbox]")) await box.check();
  await h.click("button >> text=Confirm selected");
  await okDialog(h);
  await h.waitForSelector(".acc-switch >> text=All balances confirmed");
  await shot(h, "en-ipad-2-switch-confirmed");

  // Admin, English, iPad: Settings › Leave → apply
  const a = await open("en", ipad, "admin", "NewAdmin#2026");
  await a.goto(`${t.base}/#/settings/leave`);
  await a.waitForSelector("#leave-accrual");
  await a.waitForSelector(".acc-switch >> text=All balances confirmed");
  await shot(a, "en-ipad-3-settings-leave");
  await a.click(".acc-switch button.primary");
  await okDialog(a);
  await a.waitForSelector(".acc-switch >> text=Daily accrual is on since");
  await shot(a, "en-ipad-4-applied");
  runLeaveAccrual(t.app.ctx, "2026-12-10"); t.app.ctx.fakeToday = "2026-12-10";

  // the staff member, Arabic, phone: whole days, accrued this year, the earning note, no balance history
  const st = await open("ar", phone, "e1", "Passw0rd!" + s.emp.id);
  await st.goto(`${t.base}/#/`);
  await st.waitForSelector(".hero .acc-note");
  const hero = await st.textContent(".hero");
  assert.match(hero, /المستحق هذا العام/);
  assert.match(await st.textContent(".hero .acc-note"), /يُستحق نحو 2\.5 يوم شهرياً/);
  assert.match(await st.textContent(".hero .big"), /^\d+\D/, "the balance in whole days"); // e.g. 15.47 shows as 15
  await shot(st, "ar-phone-5-home-balance");
  await st.goto(`${t.base}/#/me`);
  await st.waitForSelector(".profile-head");
  assert.doesNotMatch(await st.textContent("main"), /حركة الرصيد/, "no balance history for the person");
  await st.goto(`${t.base}/#/leave-balances`);
  await st.waitForTimeout(600);
  assert.equal(await st.locator(".lb-table").count(), 0, "staff can't open the report");

  // HR after the switch: the report with "balance as of", the person's monthly lines in the balance history (Arabic)
  await h.goto(`${t.base}/#/leave-balances?as_of=2027-01-31`);
  await h.waitForSelector(".lb-table tbody tr");
  assert.equal(await h.locator(".acc-switch").count(), 0, "no switch card once applied");
  // the shared table rule on a computer: one line per row, no sideways scroll, a cut heading or cell
  // keeps its full text in the tooltip, and the page uses the full width
  const vp = h.viewportSize();
  await h.setViewportSize({ width: 1280, height: 800 });
  await h.waitForSelector(".table-wrap.lt");
  await h.waitForTimeout(300);
  const R = await h.evaluate(() => { const w = document.querySelector(".table-wrap.lt");
    const cut = [...w.querySelectorAll(".lt-cut")].filter((c) => c.scrollWidth > c.clientWidth + 1);
    return { sideways: w.scrollWidth > w.clientWidth + 1, tall: [...w.querySelectorAll("tbody tr")].some((r) => r.getBoundingClientRect().height > 60),
      untitled: cut.filter((c) => !c.parentElement.title).length, cut: cut.length, wide: document.getElementById("main").classList.contains("page-wide") }; });
  assert.equal(R.sideways, false, "no sideways scroll"); assert.equal(R.tall, false, "one line per row");
  assert.equal(R.untitled, 0, "every cut text has its tooltip"); assert.ok(R.wide, "full width");
  if (process.env.SHOTS) await h.screenshot({ path: `${process.env.SHOTS}/en-laptop-6-leave-balances.png` });
  await h.setViewportSize(vp);
  await shot(h, "en-ipad-6-leave-balances");
  // "Over cap only": the filter keeps only rows with days over the cap (made-up data: nobody is over → the empty note);
  // the column header is there in both the screen and the export
  await h.waitForSelector(".lb-table th >> text=Over cap");
  await h.check("input[name=over]");
  await h.waitForFunction(() => location.hash.includes("over=1"));
  assert.equal(await h.locator(".lb-table tbody tr").count(), 0, "nobody over the cap in this made-up data");
  await h.uncheck("input[name=over]");
  await h.waitForSelector(".lb-table tbody tr");
  const ha = await open("ar", phone, "e2", "Passw0rd!" + hr.emp.id);
  await ha.goto(`${t.base}/#/staff/${s.emp.id}`);
  await ha.waitForSelector(".profile-head");
  assert.match(await ha.textContent("main"), /استحقاق — ديسمبر 2026/);
  await shot(ha, "ar-phone-7-hr-ledger");
  assert.deepEqual(pageErrors, []);
  console.log("e2e accrual: ok");
} finally {
  await browser.close();
  await t.close();
}
