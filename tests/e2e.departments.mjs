// End-to-end (Playwright): Departments — one read-only list (the Departments page and Settings › Organization), ✏️ opens
// the department's edit page (Back, Save); turning one off while staff are in it says who and offers to move them; the
// System Admin deletes from the edit page only (deleted / archived / refused with the reasons and the move); an inactive
// department that still has staff is flagged; leaving with unsaved changes asks first. Admin in Arabic on a phone, HR in
// English on a laptop.
// Made-up people and departments. Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson, ADMIN } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const t = await boot({ FAKE_TODAY: "2026-12-12" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const hr = await makePerson(t.base, admin, { emp_no: "D1", name_ar: "الموارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  const mk = async (name_ar, name_en) => (await admin.post("/api/departments", { name_ar, name_en })).data.department;
  const unused = await mk("قسم تجريبي فارغ", "Empty Test Dept");
  const old = await mk("قسم قديم", "Old Dept");
  const p = await makePerson(t.base, admin, { emp_no: "D2", name_ar: "موظف سابق", join_date: "2020-01-01", department_id: old.id });
  await admin.put(`/api/employees/${p.emp.id}`, { status: "resigned", last_working_day: "2026-11-30" });
  const busy = await mk("قسم مشغول", "Busy Dept");
  await makePerson(t.base, admin, { emp_no: "D3", name_ar: "عضو", join_date: "2020-01-01", department_id: busy.id });

  const open = async (lang, viewport, user, pass) => {
    const ctx = await browser.newContext({ viewport });
    await ctx.addInitScript((l) => localStorage.setItem("hr_lang", l), lang);
    const pg = await ctx.newPage();
    pg.on("pageerror", (e) => pageErrors.push(e.message));
    await pg.goto(`${t.base}/#/login`);
    await pg.fill("#u", user); await pg.fill("#p", pass); await pg.click("button[type=submit]");
    await pg.waitForSelector("header.top");
    if ((await pg.getAttribute("html", "lang")) !== lang) { await pg.click("header button.lang-btn"); await pg.waitForFunction((l) => document.documentElement.lang === l, lang); }
    return pg;
  };
  const shot = async (pg, name) => { if (SHOTS) { await pg.waitForTimeout(300); await pg.screenshot({ path: `${SHOTS}/${name}.png` }); } };
  const tr = (id) => `.dept-table tr[data-id="${id}"]`;
  const at = (pg, hash) => pg.waitForFunction((x) => location.hash === x, hash, { timeout: 8000 }).catch(async (e) => {
    console.log("DBG", await pg.evaluate(() => location.hash + " | " + (document.querySelector("dialog[open]")?.innerText || "") + " | " + (document.querySelector(".dept-del-out")?.innerText || "") + " / " + (document.querySelector("#toast")?.innerText || ""))); throw e; });

  // HR, English, laptop: the list is read-only; ✏️ opens the edit page (Back, Save); HR never sees Delete
  const h = await open("en", { width: 1366, height: 900 }, "d1", "Passw0rd!" + hr.emp.id);
  await h.goto(`${t.base}/#/departments`);
  await h.waitForSelector(".dept-table tbody tr");
  assert.equal(await h.locator(".dept-table input, .dept-table select").count(), 0, "no open fields in the rows");
  assert.equal(await h.textContent(`${tr(busy.id)} td:nth-child(5) a`), "1");
  assert.equal(await h.getAttribute(`${tr(busy.id)} td:nth-child(5) a`, "href"), `#/staff?dept=${busy.id}&status=all`);
  assert.ok(await h.$eval(".dept-wrap", (w) => w.scrollWidth <= w.clientWidth + 1), "laptop: every column fits");
  await shot(h, "en-laptop-1-list");
  await h.click(`${tr(busy.id)} [data-act=edit]`);
  await h.waitForSelector(".dept-edit input[name=name_en]");
  assert.match(h.url(), new RegExp(`#/departments/${busy.id}$`));
  assert.equal(await h.locator(".dept-edit [data-act=delete]").count(), 0, "HR sees no Delete");
  await h.fill(".dept-edit input[name=name_en]", "Busy Department");
  // turning it off while someone is still in it: who, and the offer to move them
  await h.uncheck(".dept-edit input[name=active]");
  await h.waitForSelector(".dept-warn:not([hidden]) .dept-who li");
  assert.match(await h.textContent(".dept-warn"), /1 staff/);
  await h.check(".dept-edit input[name=active]");
  await h.click(".dept-edit [data-act=save]");
  await at(h, "#/departments");
  assert.equal(t.db.prepare("SELECT name_en FROM departments WHERE id=?").get(busy.id).name_en, "Busy Department");
  // a new department from «+ New department»
  await h.click("[data-act=add]");
  await h.waitForSelector(".dept-edit input[name=name_ar]");
  await h.fill(".dept-edit input[name=name_ar]", "قسم أُضيف من الحاسوب");
  await h.click(".dept-edit [data-act=save]");
  await at(h, "#/departments");
  assert.ok(t.db.prepare("SELECT 1 FROM departments WHERE name_ar='قسم أُضيف من الحاسوب'").get());

  // System Admin, Arabic, phone: Delete inside the edit page only
  const a = await open("ar", { width: 390, height: 844 }, ADMIN.username, "NewAdmin#2026");
  await a.goto(`${t.base}/#/settings/org`);
  await a.waitForSelector(".dept-table tbody tr");
  assert.equal(await a.locator(".dept-table [data-act=delete]").count(), 0, "no Delete in the list");
  // a never-used department: the dialog says it will be deleted
  await a.click(`${tr(unused.id)} [data-act=edit]`);
  await a.waitForSelector(".dept-edit [data-act=delete]");
  assert.match(a.url(), new RegExp(`#/settings/org/dept/${unused.id}$`));
  await a.click(".dept-edit [data-act=delete]");
  await a.waitForSelector("dialog[open] .dialog-msg");
  assert.match(await a.textContent("dialog[open] .dialog-msg"), /قسم تجريبي فارغ/);
  assert.match(await a.textContent("dialog[open] .dialog-msg"), /سيُحذف نهائياً/);
  await shot(a, "ar-phone-2-confirm-delete");
  await a.click("dialog[open] button[type=submit]");
  await at(a, "#/settings?tab=org");
  assert.equal(t.db.prepare("SELECT 1 FROM departments WHERE id=?").get(unused.id), undefined, "never used: deleted");
  // used before: archived
  await a.waitForSelector(tr(old.id));
  await a.click(`${tr(old.id)} [data-act=edit]`);
  await a.click(".dept-edit [data-act=delete]");
  await a.waitForSelector("dialog[open] .dialog-msg");
  assert.match(await a.textContent("dialog[open] .dialog-msg"), /سيُؤرشف/);
  await a.click("dialog[open] button[type=submit]");
  await at(a, "#/settings?tab=org");
  assert.ok(t.db.prepare("SELECT archived_at FROM departments WHERE id=?").get(old.id).archived_at, "used before: archived");
  // in use: refused with the reason, and the offer to move the staff
  await a.waitForSelector(tr(busy.id));
  await a.click(`${tr(busy.id)} [data-act=edit]`);
  await a.click(".dept-edit [data-act=delete]");
  await a.waitForSelector(".dept-refuse");
  assert.match(await a.textContent(".dept-refuse"), /1 موظف/);
  assert.ok(await a.isVisible(".dept-refuse [data-act=move]"), "offers to move them");
  await shot(a, "ar-phone-3-refused");
  // unsaved edits: leaving asks first; «Cancel» keeps the page
  await a.fill(".dept-edit input[name=name_ar]", "قسم مشغول جداً");
  await a.evaluate(() => { location.hash = "#/"; });
  await a.waitForSelector("dialog[open] .dialog-msg");
  assert.match(await a.textContent("dialog[open] .dialog-msg"), /تغييرات لم تُحفظ/);
  await a.click("dialog[open] .btn:not(.danger):not(.primary)");
  assert.match(a.url(), new RegExp(`#/settings/org/dept/${busy.id}$`));
  // move the staff, then turn it off: the list flags nothing
  const target = (await admin.get("/api/departments")).data.items.find((x) => x.name_ar === "قسم أُضيف من الحاسوب");
  await a.selectOption(".dept-refuse select[name=move_to]", String(target.id));
  await a.click(".dept-refuse [data-act=move]");
  await a.waitForSelector("dialog[open] .dialog-msg");
  await a.click("dialog[open] button[type=submit]");
  await a.waitForFunction(() => document.querySelector("#toast.show")?.textContent.includes("نُقل"));
  assert.equal(t.db.prepare("SELECT count(*) n FROM employees WHERE department_id=? AND status='active'").get(target.id).n, 1);
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='employee.update' AND after LIKE ?").get(`%"department_id":${target.id}%`), "the move is audited");
  await a.waitForSelector(".dept-edit input[name=active]");
  await a.uncheck(".dept-edit input[name=active]");
  assert.ok(await a.isHidden(".dept-warn"), "nobody left: no warning");
  await a.click(".dept-edit [data-act=save]");
  await at(a, "#/settings?tab=org");
  await a.waitForSelector(tr(busy.id));
  assert.equal(await a.locator(`${tr(busy.id)} .dept-flag`).count(), 0);
  assert.ok(await a.$eval("body", (b) => b.scrollWidth <= innerWidth + 1), "phone: no sideways scroll");
  // an inactive department that still has staff is flagged
  await admin.put(`/api/departments/${target.id}`, { active: false });
  await a.reload();
  await a.waitForSelector(`${tr(target.id)} .dept-flag`);
  assert.match(await a.textContent(".dept-flags"), /قسم أُضيف من الحاسوب/);
  await shot(a, "ar-phone-4-flag");
  await a.evaluate(() => { location.hash = "#/"; });
  await a.waitForFunction(() => location.hash === "#/" && !document.querySelector("dialog[open]"));
  assert.deepEqual(pageErrors, []);
  console.log("e2e departments: ok");
} finally {
  await browser.close();
  await t.close();
}
