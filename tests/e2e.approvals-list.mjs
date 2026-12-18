// End-to-end (Playwright): the Approvals page as a list — one row per request, statistics on top, search and filters,
// a row opens to its details, several approved at once, and what was decided stays under «تم البت فيها».
// Desktop dark (Arabic) and phone light: no sideways scroll. Made-up data.
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
const t = await boot({ PUBLIC_URL: "", FAKE_TODAY: "2026-10-26" });
const browser = await chromium.launch();
const pageErrors = [];
const sideways = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const shot = (p, n) => (SHOTS ? p.screenshot({ path: path.join(SHOTS, n + ".png"), fullPage: true }) : null);
const rows = (p) => p.locator(".apv-list .apv-row").count();
// every row puts the date, the status and the buttons in the same place, whatever its buttons are
// (the heading row's cells start where the row cells do)
const columnsLineUp = (p) => p.evaluate(() => {
  const edge = (e) => Math.round(e.getBoundingClientRect().right); // Arabic: a column starts on its right
  const cols = [["who", "emp"], ["type", "type"], ["when", "when"], ["st", "st"], ["actions", "act"]];
  if (document.querySelector(".apv-th-dec, .apv-main > .apv-dec")) return false; // the decision is shown inside Status (no separate column)
  const fits = [...document.querySelectorAll(".apv-list .apv-actions")].every((e) => e.scrollWidth <= e.clientWidth + 1);
  return fits && cols.every(([cell, th]) => {
    const xs = new Set([...document.querySelectorAll(`.apv-list .apv-main > .apv-${cell}`)].map(edge));
    const head = document.querySelector(`.apv-thead .apv-th-${th}`);
    return xs.size === 1 && head && Math.abs(edge(head) - [...xs][0]) <= 1;
  });
});
setTransport(async () => {});
try {
  const admin = await adminClient(t.base);
  const dept = (await admin.post("/api/departments", { name_ar: "التشغيل", name_en: "Operations" })).data.department;
  const mgr = await makePerson(t.base, admin, { emp_no: "NAMA-971", name_ar: "مديرة تجريبية", name_en: "Sample Manager", department_id: dept.id, join_date: "2020-01-01" }, "staff");
  const a = await makePerson(t.base, admin, { emp_no: "NAMA-972", name_ar: "سالم التجريبي", name_en: "Salem Sample", department_id: dept.id, join_date: "2022-01-01", opening_days: 20 }, "staff");
  const b = await makePerson(t.base, admin, { emp_no: "NAMA-973", name_ar: "منى التجريبية", name_en: "Mona Sample", department_id: dept.id, join_date: "2022-01-01", opening_days: 20 }, "staff");
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  const ask = async (who, body) => { const r = await who.c.post("/api/requests", body); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.request; };
  const r1 = await ask(a, { type: "annual", start: "2026-11-02", end: "2026-11-03", reason: "سفر عائلي إلى صلالة" });
  const r2 = await ask(b, { type: "annual", start: "2026-11-09", end: "2026-11-10", reason: "مناسبة عائلية" });
  const r3 = await ask(a, { type: "late", date: "2026-11-04", time: "10:00", reason: "موعد في المستشفى" });
  const r4 = await ask(b, { type: "sick", start: "2026-10-27", end: "2026-10-27", reason: "زكام" }); // the certificate is missing: decided on its own
  // one waiting for a week
  t.db.prepare("UPDATE leave_requests SET created_at=? WHERE id=?").run("2026-10-19T08:00:00.000Z", r2.id);

  // ---- desktop, dark, Arabic
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, colorScheme: "dark", deviceScaleFactor: SHOTS ? 2 : 1 });
  const m = await ctx.newPage(); m.on("pageerror", (e) => pageErrors.push(e.message));
  await m.goto(`${t.base}/#/login`); await m.fill("#u", mgr.user.username); await m.fill("#p", "Passw0rd!" + mgr.emp.id); await m.click("button[type=submit]"); await m.waitForSelector("header.top");
  await m.goto(`${t.base}/#/approvals`);
  await m.waitForSelector(".apv-row");
  assert.equal(await rows(m), 4);
  assert.equal(await m.textContent("[data-kpi=waiting] b"), "4");
  assert.equal(await m.textContent("[data-kpi=late] b"), "1");
  // oldest first: the one waiting a week is on top, in orange
  assert.equal(await m.getAttribute(".apv-row >> nth=0", "data-row"), `r${r2.id}`);
  assert.ok(await m.locator(`.apv-row[data-row=r${r2.id}].late`).count());
  // sick leave without its certificate can't be ticked
  assert.equal(await m.locator(`.apv-row[data-row=r${r4.id}] input[data-ap=pick]`).isDisabled(), true);
  await shot(m, "apv-desktop-dark-1-list");
  assert.ok(await columnsLineUp(m), "pending rows line up");
  // sort by a column heading: name A–Z, then Z–A; the sort list follows
  const names = () => m.$$eval(".apv-list .apv-main .apv-who .title", (els) => els.map((e) => e.textContent));
  await m.click(".apv-thead [data-sort=emp]");
  assert.equal(await m.getAttribute(".apv-thead [data-sort=emp]", "aria-sort"), "ascending");
  assert.deepEqual(await names(), [...(await names())].sort((a, b) => a.localeCompare(b, "ar")));
  await m.click(".apv-thead [data-sort=emp]");
  assert.equal(await m.inputValue("[data-f=sort]"), "emp_desc");
  assert.deepEqual(await names(), [...(await names())].sort((a, b) => b.localeCompare(a, "ar")));
  await m.click(".apv-thead [data-sort=when]");
  assert.equal(await m.inputValue("[data-f=sort]"), "start");
  await m.selectOption("[data-f=sort]", "old");
  assert.equal(await m.getAttribute(".apv-thead [data-sort=when]", "aria-sort"), "none");

  // search and filters (kept in the address)
  await m.fill("[data-f=q]", "سالم");
  assert.equal(await rows(m), 2);
  assert.match(await m.evaluate(() => location.hash), /q=/);
  await m.selectOption("[data-f=type]", "late");
  assert.equal(await rows(m), 1);
  await m.click("[data-f=clear]");
  assert.equal(await rows(m), 4);
  await m.click("[data-kpi=late]");
  assert.equal(await rows(m), 1);
  await m.click("[data-kpi=waiting]");

  // a row opens to its details
  // the type sits above the name; the reason is not in the closed row, only in its details
  assert.equal(await m.locator(`.apv-row[data-row=r${r1.id}] .apv-main > .apv-type`).count(), 1);
  assert.doesNotMatch(await m.textContent(`.apv-row[data-row=r${r1.id}] .apv-main`), /صلالة/);
  await m.click(`.apv-row[data-row=r${r1.id}] .apv-main`);
  await m.waitForSelector(`.apv-row[data-row=r${r1.id}] .apv-details`);
  assert.match(await m.textContent(`.apv-row[data-row=r${r1.id}] .apv-details`), /صلالة/);
  await shot(m, "apv-desktop-dark-2-open");

  // approve two at once
  await m.click(`.apv-row[data-row=r${r1.id}] input[data-ap=pick]`);
  await m.click(`.apv-row[data-row=r${r3.id}] input[data-ap=pick]`);
  assert.match(await m.textContent("[data-ap=bulk]"), /2/);
  await m.click("[data-ap=bulk]");
  await m.waitForSelector("dialog[open]");
  await m.click("dialog[open] button[type=submit]");
  await m.waitForFunction(() => document.querySelectorAll(".apv-list .apv-row").length === 2);
  for (const id of [r1.id, r3.id]) assert.equal(t.db.prepare("SELECT status FROM leave_requests WHERE id=?").get(id).status, "approved");

  // reject one: it moves to «Decided», with the reason
  await m.click(`.apv-row[data-row=r${r2.id}] button[data-ap=reject]`);
  await m.fill("dialog[open] textarea, dialog[open] input", "ضغط العمل في هذا الأسبوع");
  await m.click("dialog[open] button[type=submit]");
  await m.waitForFunction(() => document.querySelectorAll(".apv-list .apv-row").length === 1);
  assert.equal(await m.textContent("[data-kpi=approved] b"), "2");
  assert.equal(await m.textContent("[data-kpi=rejected] b"), "1");
  await m.click("[data-tab=decided]");
  assert.equal(await rows(m), 3);
  await m.click("[data-kpi=rejected]");
  assert.equal(await rows(m), 1);
  await m.click(`.apv-row[data-row=d${r2.id}] .apv-main`);
  assert.match(await m.textContent(`.apv-row[data-row=d${r2.id}] .apv-details`), /ضغط العمل/);
  await shot(m, "apv-desktop-dark-3-decided");
  assert.equal(await sideways(m), false, "no sideways scroll (desktop)");
  // back later: the same view from the address
  await m.reload(); await m.waitForSelector(".apv-row");
  assert.equal(await rows(m), 1);
  // waiting and decided rows together still line up: a decision doesn't move the columns
  await m.click("[data-f=clear]"); await m.click("[data-tab=all]");
  await m.waitForFunction(() => document.querySelectorAll(".apv-list .apv-row").length === 4);
  assert.ok(await columnsLineUp(m), "rows line up in «All»");
  await shot(m, "apv-desktop-dark-4-all");
  await ctx.close();

  // ---- phone, light
  const pc = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const p = await pc.newPage(); p.on("pageerror", (e) => pageErrors.push(e.message));
  await p.goto(`${t.base}/#/login`); await p.fill("#u", mgr.user.username); await p.fill("#p", "Passw0rd!" + mgr.emp.id); await p.click("button[type=submit]"); await p.waitForSelector("header.top");
  await p.goto(`${t.base}/#/approvals?tab=all`);
  await p.waitForSelector(".apv-row");
  assert.equal(await rows(p), 4);
  assert.equal(await sideways(p), false, "no sideways scroll (phone)");
  assert.equal(await p.isVisible(".apv-thead"), false, "phone: cards, no heading row");
  await shot(p, "apv-phone-light");
  await pc.close();

  assert.deepEqual(pageErrors, []);
  console.log("e2e approvals list: ok");
} finally {
  await browser.close(); await t.close();
}
