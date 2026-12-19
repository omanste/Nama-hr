// End-to-end (Playwright): Users › "Align usernames with staff IDs" opens as a page (#/users?view=align) with Back: the
// accounts to rename (old → new, the employee), the problems (not changed) and the Admin accounts (unchanged); nothing
// changes until Apply; after Apply every staff username is its staff ID. Adding a staff account: the username is the
// staff ID, filled in and not typed; for Admin it is typed. Made-up people only. SHOTS=<dir> saves screenshots.
// Run: npm run test:e2e
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { boot, adminClient } from "./helpers.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-12-19" });
const browser = await chromium.launch();
const SHOTS = process.env.SHOTS;
try {
  const admin = await adminClient(t.base);
  const emp = async (no, ar) => (await admin.post("/api/employees", { emp_no: no, name_ar: ar, name_en: "Test " + no, join_date: "2021-01-01" })).data.employee;
  const user = (username, empId, role = "staff") => Number(t.db.prepare("INSERT INTO users(username,employee_id,role,pw_hash,pw_salt,pw_iter,must_change,created_at) VALUES(?,?,?,'h','s',1,0,datetime())").run(username, empId, role).lastInsertRowid);
  // usernames that point at other staff IDs (as found on dev), one already right, an Admin and an account with no employee
  const P = [["NAMA-005", "منى بنت سالم التجريبية", "nama-001"], ["NAMA-014", "سالم بن ناصر التجريبي", "nama-005"], ["NAMA-001", "فاطمة بنت خلفان التجريبية", "nama-014"],
    ["NAMA-022", "أحمد التجريبي", "ahmed.t"], ["NAMA-030", "خالد بن حمد التجريبي", "nama-030"]];
  const e = {};
  for (const [no, ar, un] of P) { e[no] = await emp(no, ar); user(`tmp-${no}`, e[no].id); }
  for (const [no, , un] of P) t.db.prepare("UPDATE users SET username=? WHERE employee_id=?").run(un, e[no].id);
  const ea = await emp("SCNM-90", "مسؤول نظام تجريبي"); user("sys.test", ea.id, "admin");
  user("reception.desk", null);
  const e2 = await emp("NAMA-040", "عبدالله التجريبي"); user("abdullah.a", e2.id); user("abdullah.b", e2.id);
  await emp("NAMA-077", "موظف جديد تجريبي");

  const c = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await c.addInitScript(() => localStorage.setItem("hr_lang", "ar"));
  const p = await c.newPage(); const errs = []; p.on("pageerror", (x) => errs.push(x.message));
  await p.goto(`${t.base}/#/login`); await p.waitForSelector("#u");
  await p.fill("#u", "admin"); await p.fill("#p", "NewAdmin#2026"); await p.click("form button[type=submit]"); await p.waitForSelector("header.top");
  await p.goto(`${t.base}/#/users`); await p.waitForSelector(".users-table");
  const names = () => t.db.prepare("SELECT username FROM users ORDER BY id").all().map((x) => x.username).join(",");
  const before = names();
  await p.click("#align-btn"); await p.waitForSelector("#align-users");
  assert.equal(await p.evaluate(() => location.hash), "#/users?view=align");
  const rows = (cls) => p.$$eval(`.${cls} tbody tr`, (trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent.trim())));
  const ren = await rows("ua-renames");
  assert.deepEqual(ren.map((r) => [r[0], r[1]]).sort(), [["ahmed.t", "nama-022"], ["nama-001", "nama-005"], ["nama-005", "nama-014"], ["nama-014", "nama-001"]].sort());
  assert.ok(ren.find((r) => r[0] === "nama-001")[2].includes("منى بنت سالم التجريبية"), "the employee's name");
  const prob = await rows("ua-problems");
  assert.ok(prob.some((r) => r[0] === "reception.desk" && /غير مرتبط بموظف/.test(r[3])));
  assert.ok(prob.some((r) => r[0] === "abdullah.a" && /حسابان على موظف واحد/.test(r[3])));
  assert.ok((await rows("ua-admins")).some((r) => r[0] === "sys.test"), "Admin listed as unchanged");
  assert.equal(names(), before, "the preview changes nothing");
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/align-preview.png`, fullPage: true });
  // Apply (confirm), then the list shows the new names
  await p.click("#align-apply"); await p.click("dialog[open] button.primary, dialog[open] button.danger");
  await p.waitForFunction(() => document.querySelector("#align-users") && !document.querySelector(".ua-renames") && document.querySelector("#align-apply").disabled);
  assert.equal(t.db.prepare("SELECT username FROM users WHERE employee_id=?").get(e["NAMA-005"].id).username, "nama-005");
  assert.equal(t.db.prepare("SELECT username FROM users WHERE employee_id=?").get(e["NAMA-022"].id).username, "nama-022");
  assert.equal(t.db.prepare("SELECT username FROM users WHERE employee_id=?").get(ea.id).username, "sys.test");
  // adding a staff account: the username is the staff ID, not typed; for Admin it is typed
  await p.click(".back"); await p.waitForSelector(".users-table");
  const form = p.locator("form:has(input[name=username])");
  await form.locator("select[name=employee_id]").selectOption({ label: "موظف جديد تجريبي (NAMA-077)" });
  assert.equal(await form.locator("input[name=username]").inputValue(), "nama-077");
  assert.equal(await form.locator("input[name=username]").evaluate((i) => i.readOnly), true);
  if (SHOTS) { await form.scrollIntoViewIfNeeded(); await p.screenshot({ path: `${SHOTS}/align-add.png` }); }
  await form.locator("select[name=role]").selectOption("admin");
  assert.equal(await form.locator("input[name=username]").evaluate((i) => i.readOnly), false, "Admin: typed");
  assert.deepEqual(errs, []);
  console.log("e2e users align: ok");
} finally { await browser.close(); await t.close(); }
