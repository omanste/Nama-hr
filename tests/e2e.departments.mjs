// End-to-end (Playwright): the Departments page — changes wait on the page until the one «Save changes (n)»; the
// System Admin deletes (the dialog says delete or archive), HR never sees Delete; a bad row stops the whole save and
// shows its error; leaving with unsaved changes asks first. Admin in Arabic on a phone, HR in English on a laptop.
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

  // HR, English, laptop: add / edit, never Delete
  const h = await open("en", { width: 1366, height: 900 }, "d1", "Passw0rd!" + hr.emp.id);
  await h.goto(`${t.base}/#/departments`);
  await h.waitForSelector(".dept-table tbody tr");
  assert.equal(await h.locator(".dept-table [data-act=delete]").count(), 0, "HR sees no Delete");
  assert.ok(await h.isDisabled(".dept-savebar [data-act=save]"), "nothing changed: Save disabled");
  await h.fill(`${tr(busy.id)} input[name=name_en]`, "Busy Department");
  assert.match(await h.getAttribute(tr(busy.id), "class"), /dept-changed/);
  assert.equal((await h.textContent(".dept-savebar [data-act=save]")).trim(), "Save changes (1)");
  await shot(h, "en-laptop-1-hr-pending");
  await h.click(".dept-savebar [data-act=save]");
  await h.waitForSelector("#toast.show");
  assert.equal((await h.textContent("#toast")).trim(), "Changes saved");
  assert.equal(t.db.prepare("SELECT name_en FROM departments WHERE id=?").get(busy.id).name_en, "Busy Department");

  // System Admin, Arabic, phone
  const a = await open("ar", { width: 390, height: 844 }, ADMIN.username, "NewAdmin#2026");
  await a.goto(`${t.base}/#/departments`);
  await a.waitForSelector(".dept-table tbody tr");
  // a never-used department: the dialog says it will be deleted
  await a.click(`${tr(unused.id)} [data-act=delete]`);
  await a.waitForSelector("dialog[open] .dialog-msg");
  assert.match(await a.textContent("dialog[open] .dialog-msg"), /قسم تجريبي فارغ/);
  assert.match(await a.textContent("dialog[open] .dialog-msg"), /سيُحذف نهائياً/);
  await shot(a, "ar-phone-2-confirm-delete");
  await a.click("dialog[open] button[type=submit]");
  assert.match(await a.getAttribute(tr(unused.id), "class"), /dept-deleted/);
  // used before: archive
  await a.click(`${tr(old.id)} [data-act=delete]`);
  await a.waitForSelector("dialog[open] .dialog-msg");
  assert.match(await a.textContent("dialog[open] .dialog-msg"), /سيُؤرشف/);
  await a.click("dialog[open] button[type=submit]");
  // undo one, then delete it again
  await a.click(`${tr(old.id)} [data-act=undo]`);
  assert.doesNotMatch(await a.getAttribute(tr(old.id), "class") || "", /dept-deleted/);
  await a.click(`${tr(old.id)} [data-act=delete]`);
  await a.waitForSelector("dialog[open] .dialog-msg");
  await a.click("dialog[open] button[type=submit]");
  // in use: refused, with the reason
  await a.click(`${tr(busy.id)} [data-act=delete]`);
  await a.waitForSelector("dialog.dept-refuse[open]");
  assert.match(await a.textContent("dialog.dept-refuse"), /1 موظف/);
  await shot(a, "ar-phone-3-refused");
  await a.click("dialog.dept-refuse button[type=submit]");
  // a new row, marked «جديد», left without a name: the whole save stops, the error on that row
  await a.click("[data-act=add]");
  assert.match(await a.textContent(".dept-new-row"), /جديد/);
  assert.equal((await a.textContent(".dept-savebar [data-act=save]")).trim(), "حفظ التغييرات (3)");
  // the save bar is part of the Departments box, at its bottom — not floating over the rows
  const bar = await a.$eval(".dept-savebar", (el) => { const r = el.getBoundingClientRect(), c = el.closest("section.card").getBoundingClientRect(), t = el.closest("section.card").querySelector(".table-wrap").getBoundingClientRect();
    return { pos: getComputedStyle(el).position, atBottom: Math.abs(c.bottom - r.bottom) < 2, belowTable: r.top >= t.bottom }; });
  assert.ok(bar.pos === "static" && bar.atBottom && bar.belowTable, `save bar at the bottom of the box: ${JSON.stringify(bar)}`);
  await a.$eval(".dept-savebar", (el) => el.scrollIntoView({ block: "end" }));
  assert.ok(await a.$eval("body", (b) => b.scrollWidth <= innerWidth + 1), "phone: no sideways scroll");
  await shot(a, "ar-phone-4-pending");
  await a.click(".dept-savebar [data-act=save]");
  await a.waitForSelector(".dept-new-row .dept-err:not(:empty)");
  assert.match(await a.textContent("#toast"), /لم يُحفظ شيء/);
  assert.ok(t.db.prepare("SELECT 1 FROM departments WHERE id=?").get(unused.id), "nothing saved");
  await shot(a, "ar-phone-5-row-error");
  // leaving with unsaved changes asks first; «Cancel» keeps the page
  await a.evaluate(() => { location.hash = "#/"; });
  await a.waitForSelector("dialog[open] .dialog-msg");
  assert.match(await a.textContent("dialog[open] .dialog-msg"), /تغييرات لم تُحفظ/);
  await a.click("dialog[open] .btn:not(.danger):not(.primary)");
  assert.match(a.url(), /#\/departments/);
  assert.ok(await a.isVisible(".dept-new-row"), "the pending changes are still there");
  // name the new row, save everything at once
  await a.fill(".dept-new-row input[name=name_ar]", "قسم أُضيف من الهاتف");
  await a.click(".dept-savebar [data-act=save]");
  await a.waitForFunction(() => document.querySelector("#toast.show")?.textContent.includes("تم حفظ التغييرات"));
  await a.waitForSelector(".dept-table tbody tr");
  assert.equal(t.db.prepare("SELECT 1 FROM departments WHERE id=?").get(unused.id), undefined, "never used: deleted");
  assert.ok(t.db.prepare("SELECT archived_at FROM departments WHERE id=?").get(old.id).archived_at, "used before: archived");
  assert.ok(t.db.prepare("SELECT 1 FROM departments WHERE name_ar='قسم أُضيف من الهاتف'").get());
  assert.equal(await a.locator(tr(old.id)).count(), 0, "the archived one is gone from the page");
  assert.ok(await a.isDisabled(".dept-savebar [data-act=save]"));
  await shot(a, "ar-phone-6-saved");
  // nothing pending now: leaving doesn't ask
  await a.evaluate(() => { location.hash = "#/"; });
  await a.waitForFunction(() => location.hash === "#/" && !document.querySelector("dialog[open]"));
  assert.deepEqual(pageErrors, []);
  console.log("e2e departments: ok");
} finally {
  await browser.close();
  await t.close();
}
