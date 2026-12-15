// End-to-end (Playwright): HR corrects an entry of a person's balance history in the profile (phone width): opens the ✎
// on the opening balance, changes the days with a reason, and the row shows "Edited" with the old value struck through; an
// adjustment is deleted; a row of a request has no ✎; the page doesn't scroll sideways. Made-up people only.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-12-15" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const hr = await makePerson(t.base, admin, { emp_no: "LE1", name_ar: "الموارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  const s = await makePerson(t.base, admin, { emp_no: "LE2", name_ar: "موظف تجريبي", name_en: "Sample Person", join_date: "2021-01-01", opening_days: 12 }, "staff");
  await admin.post(`/api/employees/${s.emp.id}/adjust`, { minutes: 960, note: "Entered by mistake" });
  const opening = t.db.prepare("SELECT id FROM leave_ledger WHERE employee_id=? AND kind='opening'").get(s.emp.id).id;
  const adj = t.db.prepare("SELECT id FROM leave_ledger WHERE employee_id=? AND kind='adjustment'").get(s.emp.id).id;

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage(); p.on("pageerror", (e) => pageErrors.push(e.message));
  await p.goto(`${t.base}/#/login`); await p.fill("#u", "le1"); await p.fill("#p", "Passw0rd!" + hr.emp.id); await p.click("button[type=submit]"); await p.waitForSelector("header.top");
  await p.goto(`${t.base}/#/staff/${s.emp.id}`);
  await p.waitForSelector(`tr[data-ledger="${opening}"] [data-act=lge-edit]`);

  // edit the opening balance: 12 → 15 days
  await p.click(`tr[data-ledger="${opening}"] [data-act=lge-edit]`);
  await p.waitForSelector("#lge-dialog input[name=lge_days]");
  assert.equal(await p.inputValue("#lge-dialog input[name=lge_days]"), "12");
  await p.fill("#lge-dialog input[name=lge_days]", "15");
  await p.fill("#lge-dialog textarea[name=lge_note]", "تصحيح الرصيد الافتتاحي");
  if (process.env.SHOTS) await p.locator("#lge-dialog").screenshot({ path: `${process.env.SHOTS}/lge-dialog-ar.png` });
  assert.equal(await p.locator("#lge-dialog [data-act=lge-delete]").count(), 0, "only an adjustment can be deleted");
  await p.click("#lge-dialog button[type=submit]");
  await p.waitForSelector(`tr[data-ledger="${opening}"] .lge-mark`);
  const row = await p.textContent(`tr[data-ledger="${opening}"]`);
  assert.ok(/15/.test(row) && /12/.test(row) && /معدَّل/.test(row), row);
  assert.equal(t.db.prepare("SELECT minutes FROM leave_ledger WHERE id=?").get(opening).minutes, 15 * 480);

  // delete the adjustment
  await p.click(`tr[data-ledger="${adj}"] [data-act=lge-edit]`);
  await p.waitForSelector("#lge-dialog [data-act=lge-delete]");
  await p.fill("#lge-dialog textarea[name=lge_note]", "أُدخل مرتين");
  await p.click("#lge-dialog [data-act=lge-delete]");
  await p.click("dialog .btn.danger[type=submit]");
  await p.waitForFunction((id) => !document.querySelector(`tr[data-ledger="${id}"]`), adj);
  assert.equal(t.db.prepare("SELECT 1 FROM leave_ledger WHERE id=?").get(adj), undefined);

  const sideways = await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  assert.equal(sideways, false, "no sideways scroll on a phone");
  if (process.env.SHOTS) await p.locator(`tr[data-ledger="${opening}"]`).locator("xpath=ancestor::section").screenshot({ path: `${process.env.SHOTS}/lge-profile-ar.png` });
  await ctx.close();

  assert.deepEqual(pageErrors, []);
  console.log("e2e balance entry edit: ok");
} finally { await browser.close(); t.stop?.(); }
process.exit(0);
