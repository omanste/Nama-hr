// End-to-end (Playwright): the organization chart — a box placed by hand follows the box above it when the tree changes;
// a box that would cover another goes back to its automatic place with a message (and the older offsets are rewritten);
// HR works in drafts only (no live editing, Apply is Admin's by default); applying a draft keeps a version; Versions:
// view, compare with live, Admin restores. Made-up people and departments. Run: npm run test:e2e (SHOTS=<dir> saves screenshots)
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
  const mk = (no, en, ar, role, extra = {}) => makePerson(t.base, admin, { emp_no: no, name_en: en, name_ar: ar, join_date: "2020-01-01", ...extra }, role);
  const chair = await mk("OC1", "Chair Test", "رئيس تجريبي", "chairman");
  const ceo = await mk("OC2", "Ceo Test", "تنفيذي تجريبي", "ceo");
  await admin.put("/api/settings", { managers_approver_employee_id: ceo.emp.id, chairman_employee_id: chair.emp.id });
  const hr = await mk("OC3", "Hr Test", "موارد تجريبية", "hr", { manager_employee_id: ceo.emp.id });
  const sm = await mk("OC4", "Sales Boss", "مدير مبيعات تجريبي", "manager", { manager_employee_id: ceo.emp.id });
  const dept = async (en, ar) => (await admin.post("/api/org-chart/save", { ops: [{ op: "dept_create", tmp: "n1", body: { name_en: en, name_ar: ar, parent_employee_id: sm.emp.id } }] })).data.departments.find((d) => d.name_en === en);
  const sales = await dept("Sales Test", "مبيعات تجريبية"), rental = await dept("Rental Test", "إيجار تجريبي"), contracts = await dept("Contracts Test", "عقود تجريبية");
  for (const [no, en, d] of [["OC5", "Seller One", sales], ["OC6", "Renter One", rental], ["OC7", "Clerk One", contracts]]) await mk(no, en, en, "staff", { department_id: d.id, manager_employee_id: sm.emp.id });
  const save = async (ops) => { const r = await admin.post("/api/org-chart/save", { ops }); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };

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
  const chartAt = async (pg) => { await pg.goto(`${t.base}/#/`); await pg.goto(`${t.base}/#/org-chart`); await pg.waitForSelector(".oc .oc-dbox"); await pg.waitForTimeout(400); };
  // a box's corner from the corner of another (unzoomed)
  const rel = (pg, k, base) => pg.evaluate(([k, base]) => {
    const oc = document.querySelector(".oc"), z = Number(oc.style.zoom || 1), a = document.querySelector(`[data-key="${k}"]`).getBoundingClientRect(), b = document.querySelector(`[data-key="${base}"]`).getBoundingClientRect();
    return [Math.round((a.left - b.left) / z), Math.round((a.top - b.top) / z)];
  }, [k, base]);
  const layout = () => JSON.parse(t.db.prepare("SELECT value FROM settings WHERE key='org_layout'").get()?.value || "{}");

  // ---- Admin, Arabic, laptop: a box placed by hand follows the box above it when the tree changes
  const a = await open("ar", { width: 1440, height: 900 }, ADMIN.username, "NewAdmin#2026");
  const ck = "d" + contracts.id, sk = "e" + sm.emp.id;
  await save([{ op: "pos", key: ck, at: { p: sk, x: 420, y: 260 } }]);
  await chartAt(a);
  assert.deepEqual(await rel(a, ck, sk), [420, 260], "placed from the corner of the box above");
  await save([{ op: "dept_create", tmp: "n1", body: { name_en: "New Test Dept", name_ar: "قسم جديد تجريبي", parent_employee_id: sm.emp.id } }]); // the tree changes
  await chartAt(a);
  assert.deepEqual(await rel(a, ck, sk), [420, 260], "still in the same place next to its manager");
  assert.equal(await a.locator(".oc-done:has-text('لمكانه التلقائي')").count(), 0);
  await shot(a, "ar-1440-1-placed");
  // the chart area fills the screen: the page's full width and the rest of the screen's height, opened fitted to it
  await a.evaluate(() => localStorage.setItem("oc_view_1", JSON.stringify({ z: 1.5, compact: true })));
  await chartAt(a);
  const area = await a.evaluate(() => { const w = document.querySelector(".oc-wrap").getBoundingClientRect(), m = document.getElementById("main").getBoundingClientRect(), oc = document.querySelector(".oc");
    return { bottom: w.bottom, width: w.width, main: m.width, zoom: Number(oc.style.zoom || 1), fits: oc.getBoundingClientRect().width <= w.width + 1, wide: document.getElementById("main").classList.contains("page-wide") }; });
  assert.ok(area.wide && area.width >= area.main - 60, `the page's full width (${area.width} of ${area.main})`);
  assert.ok(area.bottom > 900 - 40 && area.bottom <= 900, `down to the bottom of the screen (${area.bottom})`);
  assert.ok(area.fits && area.zoom <= 1, "opened fitted to the screen");
  assert.equal(await a.evaluate(() => localStorage.getItem("oc_view_1")), null, "the view once kept on the device is removed");
  // the earlier toolbar: no icon toolbar, Edit menu, folding, focus, views, colour edge or minimap
  for (const sel of [".oc-menu", ".oc-help-btn", ".oc-mini", ".oc-fold", ".oc-focusbar", ".oc-box[data-c]", ".oc.oc-compact", ".oc-av"]) assert.equal(await a.locator(sel).count(), 0, `no ${sel}`);

  // a hand-placed box that lands on another box goes back to its automatic place, with the message; saved
  await save([{ op: "pos", key: ck, at: { p: sk, x: 0, y: 0 } }]); // right on top of its manager
  await chartAt(a);
  await a.waitForSelector(".oc-done:has-text('أُعيد صندوق «عقود تجريبية» لمكانه التلقائي')");
  await a.waitForFunction(() => !document.querySelector(".oc-off"));
  for (let i = 0; i < 20 && layout()[ck]; i++) await a.waitForTimeout(100);
  assert.equal(layout()[ck], undefined, "the offset is dropped");
  await shot(a, "ar-1440-2-back-auto");
  // an older offset (from the box's place in the tree) is rewritten relative to the box above
  await save([{ op: "pos", key: ck, dx: 0, dy: 900 }]);
  await chartAt(a);
  for (let i = 0; i < 20 && Array.isArray(layout()[ck]); i++) await a.waitForTimeout(100);
  assert.equal(layout()[ck].p, sk, "now kept from the box above");
  await save([{ op: "pos", key: ck, at: null }]);

  // ---- HR, English, laptop: the live chart is view only; drafts; Apply is Admin's
  const h = await open("en", { width: 1366, height: 900 }, "oc3", "Passw0rd!" + hr.emp.id);
  await chartAt(h);
  assert.equal(await h.locator(".oc-box[draggable=true]").count(), 0, "nothing to drag on the live chart");
  assert.match(await h.textContent(".oc-hint"), /only Admin changes it/);
  await h.click(".oc-mode button:has-text('Draft')");
  await h.waitForSelector(".oc-mode select");
  await h.selectOption(".oc-mode select", "new");
  await h.fill("dialog[open] textarea", "Plan Test"); await h.click("dialog[open] button[type=submit]");
  await h.waitForSelector(".oc-draft:has-text('Plan Test')");
  const d = (await admin.get("/api/org-chart/drafts")).data.items.find((x) => x.name === "Plan Test");
  const cur = (await hr.c.get(`/api/org-chart/drafts/${d.id}`)).data.draft;
  const clerk = t.db.prepare("SELECT id FROM employees WHERE emp_no='OC7'").get().id;
  assert.equal((await hr.c.put(`/api/org-chart/drafts/${d.id}`, { ops: [{ op: "move", employee_id: clerk, department_id: sales.id }], version: cur.version })).status, 200);
  await h.reload(); await h.waitForSelector(".oc-draft:has-text('Plan Test')");
  assert.equal(await h.locator(".oc-draft button:has-text('Apply')").count(), 0, "HR doesn't apply");
  assert.match(await h.textContent(".oc-draft"), /Admin applies it/);
  await shot(h, "en-1366-3-hr-draft");

  // ---- Admin applies it: a version is kept; Versions › View › Compare › Restore
  assert.equal((await admin.post(`/api/org-chart/drafts/${d.id}/apply`, {})).status, 200);
  assert.equal(t.db.prepare("SELECT department_id FROM employees WHERE id=?").get(clerk).department_id, sales.id);
  await chartAt(a);
  await a.click(".oc-morebtn").catch(() => {});
  await a.click("button:has-text('النسخ')");
  await a.waitForSelector("dialog[open] .oc-log-item:has-text('قبل تطبيق «Plan Test»')");
  await shot(a, "ar-1440-4-versions");
  await a.click("dialog[open] button:has-text('عرض')");
  await a.waitForSelector(".oc-draft:has-text('النسخة 1')");
  assert.equal(await a.locator(".oc-box[draggable=true]").count(), 0, "a version is view only");
  await a.click(".oc-draft button:has-text('مقارنة بالحالي')");
  await a.waitForSelector("dialog[open] .oc-log-item:has-text('Clerk One')");
  await shot(a, "ar-1440-5-compare");
  await a.click("dialog[open] button:has-text('إغلاق')").catch(() => a.keyboard.press("Escape"));
  await a.click(".oc-draft button:has-text('استرجاع')");
  await a.click("dialog[open] button[type=submit]");
  await a.waitForFunction(() => !document.querySelector(".oc-draft"));
  assert.equal(t.db.prepare("SELECT department_id FROM employees WHERE id=?").get(clerk).department_id, contracts.id, "restored");
  assert.equal(t.db.prepare("SELECT count(*) n FROM org_versions").get().n, 2, "the chart before the restore is kept too");
  await shot(a, "ar-1440-6-restored");

  // Settings › Org chart: who applies drafts
  await a.goto(`${t.base}/#/settings/org`);
  await a.waitForSelector("input[name=org_apply_hr]");
  await a.check("input[name=org_apply_hr]");
  await a.click("#org-chart button.primary");
  for (let i = 0; i < 20 && !(JSON.parse(t.db.prepare("SELECT value FROM settings WHERE key='org_apply_roles'").get()?.value || "[]")).includes("hr"); i++) await a.waitForTimeout(100);
  assert.equal((await hr.c.get("/api/org-chart")).data.canApply, true, "HR may apply once Admin allows it");
  await shot(a, "ar-1440-7-settings");
  assert.deepEqual(pageErrors, []);
  console.log("e2e org chart: ok");
} finally {
  await browser.close();
  await t.close();
}
