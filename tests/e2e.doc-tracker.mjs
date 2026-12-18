// End-to-end (Playwright): the document tracker. HR ticks the PRO duty on a profile (English, iPad); the PRO (Arabic,
// phone) sees «وثائق تنتهي خلال 30 يوماً» on Home, opens the tracker (cards on the phone), taps a box, searches a family
// member's code, starts a renewal, adds a company document and downloads the Excel. Made-up people only.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const t = await boot({ FAKE_TODAY: "2026-12-11" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const hr = await makePerson(t.base, admin, { emp_no: "NAMA-701", name_ar: "الموارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  const pro = await makePerson(t.base, admin, { emp_no: "NAMA-702", name_ar: "مندوب العلاقات", name_en: "Sample Pro", join_date: "2020-01-01" }, "staff");
  const s = await makePerson(t.base, admin, { emp_no: "NAMA-703", name_ar: "موظف الوثائق", name_en: "Doc Staff", join_date: "2021-01-01",
    civil_id: "90000703", civil_id_expiry: "2026-12-25", passport_no: "Z0000703", passport_expiry: "2027-02-20" }, "staff");
  const ceo = await makePerson(t.base, admin, { emp_no: "NAMA-704", name_ar: "الرئيس التنفيذي", name_en: "Sample CEO", join_date: "2020-01-01" }, "ceo");
  const dep = (await hr.c.post(`/api/employees/${s.emp.id}/dependents`, { relation: "son", name_en: "Sample Child", name_ar: "طفل تجريبي", residence_expiry: "2026-12-01" })).data.dependent;
  assert.ok(dep.id);

  const open = async (lang, viewport, user, pass) => {
    const ctx = await browser.newContext({ viewport, acceptDownloads: true });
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

  // HR, English, iPad: ticks the PRO duty on the profile (the person keeps their role and department)
  const h = await open("en", ipad, "nama-701", "Passw0rd!" + hr.emp.id);
  await h.goto(`${t.base}/#/staff/${pro.emp.id}/edit`);
  await h.waitForSelector("select[name=pro_duty]");
  assert.match(await h.textContent("main"), /PRO \(Public Relations Officer\)/);
  await h.selectOption("select[name=pro_duty]", "1");
  await shot(h, "en-ipad-1-pro-duty");
  await h.click("form button[type=submit]");
  await h.waitForFunction(() => !location.hash.endsWith("/edit"));
  await h.waitForSelector(".profile-head");
  assert.match(await h.textContent(".profile-head"), /PRO/, "the profile shows the duty");
  assert.equal((await admin.get(`/api/employees/${pro.emp.id}`)).data.employee.pro_duty, 1);

  // the PRO, Arabic, phone: the Home box, then the tracker as cards
  const p = await open("ar", phone, "nama-702", "Passw0rd!" + pro.emp.id);
  await p.waitForSelector("[data-dt-home]");
  assert.match(await p.textContent("[data-dt-home]"), /وثائق تنتهي خلال 30 يوماً/);
  assert.equal((await p.textContent("[data-dt-home] .n")).trim(), "2", "the civil ID in 14 days and the expired residence card");
  await shot(p, "ar-phone-2-home");
  await p.click("[data-dt-home]");
  await p.waitForSelector(".dt-boxes [data-box=expired]");
  assert.ok(await p.isVisible(".dt-cards"), "phone: cards"); assert.ok(!(await p.isVisible(".dt-table")), "phone: no table");
  assert.equal(await p.locator(".dt-card").count(), 2, "from Home: expired and within 30 days");
  await shot(p, "ar-phone-3-tracker");
  // the boxes: within 30 days (not the expired one), then expired
  await p.click(".dt-boxes [data-box=d30]");
  assert.equal(await p.locator(".dt-card").count(), 1);
  await p.click(".dt-boxes [data-box=d30]"); // off again → expired and within 90 days
  assert.equal(await p.locator(".dt-card").count(), 3);
  await p.click(".dt-boxes [data-box=expired]");
  assert.equal(await p.locator(".dt-card").count(), 1);
  assert.match(await p.textContent(".dt-card"), /NAMA-703-F1/);
  assert.match(await p.textContent(".dt-card"), /بطاقة الإقامة/);
  // search by the family member's code without dashes
  await p.click(".dt-boxes [data-box=expired]");
  await p.fill(".dt-filters input[type=search]", "703f1");
  await p.waitForFunction(() => document.querySelectorAll(".dt-card").length === 1);
  // start the renewal with a note
  await p.click(".dt-card [data-act=status]");
  await p.fill("dialog textarea[name=note]", "قُدّم الطلب في شرطة عُمان السلطانية");
  await p.click("dialog button[type=submit]");
  await p.waitForFunction(() => /قيد التجديد/.test(document.querySelector(".dt-card")?.innerText || ""));
  await shot(p, "ar-phone-4-in-renewal");

  // company documents: add a commercial registration for Nama
  await p.click(".dt-tabs a[href*='tab=company']");
  await p.waitForSelector("[data-act=add-doc]");
  assert.equal(await p.locator("[data-act=add-company]").count(), 0, "the companies list: Admin only");
  // a made-up CR certificate (a PDF with text): choosing it fills the number and the dates, marked for checking
  const mk = await browser.newPage();
  await mk.setContent(`<html><body style="font-family:sans-serif"><h1>Commercial Registration Certificate</h1><h2 dir="rtl">شهادة السجل التجاري</h2>
    <p>Commercial Registration No. : 1234567</p><p>Company Name : Example Trading LLC</p><p>Registration Date : 05/03/2019</p><p>Expiry Date : 20/01/2027</p></body></html>`);
  const crPdf = await mk.pdf({ format: "A4" }); await mk.close();
  await p.click("[data-act=add-doc]");
  await p.selectOption("dialog select[name=doc_type]", "other");
  await p.setInputFiles("dialog input[name=file]", { name: "sample-cr.pdf", mimeType: "application/pdf", buffer: crPdf });
  await p.waitForFunction(() => /قُرئ من الملف|تعذّرت/.test(document.querySelector("dialog .read-status")?.textContent || ""), null, { timeout: 60000 });
  assert.equal(await p.inputValue("dialog input[name=number]"), "1234567");
  assert.equal(await p.inputValue("dialog input[name=issue_date]"), "2019-03-05");
  assert.equal(await p.inputValue("dialog input[name=expiry_date]"), "2027-01-20");
  assert.equal(await p.inputValue("dialog select[name=doc_type]"), "other", "a field the user changed is never overwritten");
  assert.equal(await p.locator("dialog .auto-filled").count(), 3);
  await shot(p, "ar-phone-5a-company-read");
  await p.selectOption("dialog select[name=doc_type]", "cr");
  await p.click("dialog button[type=submit]");
  await p.waitForSelector(".dt-co-doc");
  assert.match(await p.textContent(".dt-company"), /السجل التجاري/);
  await shot(p, "ar-phone-5-company");

  // the CEO, English, phone: company documents only — view and download, no add / edit / renew
  const c = await open("en", phone, "nama-704", "Passw0rd!" + ceo.emp.id);
  await c.goto(`${t.base}/#/doc-tracker`);
  await c.waitForSelector(".dt-boxes [data-box=expired]");
  await c.click(".dt-boxes [data-box=all]");
  assert.equal(await c.locator(".dt-card").count(), 1, "the company document only");
  assert.match(await c.textContent(".dt-card"), /Commercial registration/);
  assert.equal(await c.locator(".dt-card [data-act=status], .dt-card [data-act=renew]").count(), 0, "view only");
  await c.goto(`${t.base}/#/doc-tracker?tab=company`);
  await c.waitForSelector(".dt-co-doc");
  assert.equal(await c.locator("[data-act=add-doc], [data-act=add-company]").count(), 0);
  assert.equal(await c.locator(".dt-co-doc button").count(), 0, "no edit or renew");
  await shot(c, "en-phone-8-ceo-company");

  // HR, English, computer: the table (staff and family only — no company documents), and the Excel of what is shown
  await h.setViewportSize({ width: 1366, height: 900 });
  await h.goto(`${t.base}/#/doc-tracker`);
  await h.waitForSelector(".dt-table table");
  assert.ok(await h.isVisible(".dt-table"));
  assert.equal(await h.locator(".dt-tabs a[href*='tab=company']").count(), 0, "HR: no company tab");
  await h.click(".dt-boxes [data-box=all]");
  assert.doesNotMatch(await h.textContent(".dt-table"), /Commercial registration/);
  await h.click(".dt-boxes [data-box=all]");
  assert.match(await h.textContent(".dt-table"), /In renewal/);
  // every view (each box, all documents) uses the same one-line row and the same column widths; the buttons on one line,
  // in the same place on every row; the count at the table heading; Excel / PDF on the title's line
  const layout = () => h.evaluate(() => ({
    cols: [...document.querySelectorAll(".dt-table thead th")].map((th) => Math.round(th.getBoundingClientRect().width)),
    tall: [...document.querySelectorAll(".dt-table tbody tr")].filter((r) => r.getBoundingClientRect().height > 80).length,
    typeWrap: [...document.querySelectorAll(".dt-table td.dt-type")].some((td) => { const c = td.querySelector(".lt-cut") || td; return c.scrollHeight > parseFloat(getComputedStyle(c).lineHeight || "20") * 1.6; }),
    btnLines: [...document.querySelectorAll(".dt-table .dt-actions")].map((a) => new Set([...a.children].map((b) => Math.round(b.getBoundingClientRect().top))).size),
    btnX: [...document.querySelectorAll(".dt-table .dt-actions")].map((a) => [...a.children].map((b) => Math.round(b.getBoundingClientRect().left)).join(",")),
    count: document.querySelector(".lt-head .lt-count")?.textContent || "",
    exportInHead: !!document.querySelector(".page-head button") && /Excel/.test(document.querySelector(".page-head").textContent),
    sideways: document.querySelector(".dt-table").scrollWidth > document.querySelector(".dt-table").clientWidth + 1 }));
  let ref = null;
  for (const b of ["expired", "d30", "d60", "d90", "all"]) {
    await h.click(`.dt-boxes [data-box=${b}]`);
    await h.waitForFunction((k) => document.querySelector(`.dt-boxes [data-box=${k}]`).getAttribute("aria-pressed") === "true" && document.querySelector(".dt-table.lt, .dt-table ~ .empty, main .empty"), b);
    await h.waitForTimeout(100);
    const L = await layout();
    if (!(await h.locator(".dt-table tbody tr").count())) continue;
    assert.equal(L.tall, 0, `${b}: one line per document`); assert.equal(L.typeWrap, false, `${b}: the type never wraps`);
    assert.ok(L.btnLines.every((n) => n === 1), `${b}: the buttons on one line`);
    assert.equal(new Set(L.btnX).size, 1, `${b}: the buttons in the same place on every row`);
    assert.ok(L.exportInHead, "Excel / PDF on the title's line"); assert.match(L.count, /^\d+ documents?$|^1 document$/);
    assert.equal(L.sideways, false, `${b}: no sideways scroll`);
    if (ref) assert.deepEqual(L.cols, ref, `${b}: the same columns as the other views`); else ref = L.cols;
  }
  await h.click(".dt-boxes [data-box=all]");
  await shot(h, "en-desktop-6-tracker");
  // the PRO, Arabic, a wide screen: the same row with the buttons' names
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.goto(`${t.base}/#/doc-tracker?box=all`);
  await p.waitForSelector(".dt-table.lt");
  assert.ok(await p.evaluate(() => [...document.querySelectorAll(".dt-table .dt-actions")].every((a) => new Set([...a.children].map((b) => Math.round(b.getBoundingClientRect().top))).size === 1)));
  assert.match(await p.textContent(".lt-head .lt-count"), /^(وثيقة واحدة|وثيقتان|\d+ وثائق|\d+ وثيقة)$/);
  await shot(p, "ar-desktop-6-tracker");
  await h.click("button:has-text('Excel')");
  await h.waitForSelector("dialog select[name=lang]");
  await h.selectOption("dialog select[name=lang]", "en");
  const [dl] = await Promise.all([h.waitForEvent("download"), h.click("dialog button[type=submit]")]);
  assert.match(dl.suggestedFilename(), /^nama-documents-en-.*\.xlsx$/);
  // the PDF of the same view, in Arabic (from the English page)
  await h.click("button:has-text('Export PDF')");
  await h.waitForSelector("dialog.pdfv .pdfv-pages img", { timeout: 60000 });
  const first = await h.getAttribute("dialog.pdfv .pdfv-pages img", "src");
  await h.selectOption("dialog.pdfv select[name=lang]", "ar");
  await h.waitForFunction((src) => { const i = document.querySelector("dialog.pdfv .pdfv-pages img"); return i && i.src !== src; }, first, { timeout: 60000 });
  await shot(h, "en-desktop-7-pdf-ar");

  assert.deepEqual(pageErrors, [], "no page errors");
  console.log("e2e document tracker: ok");
} finally {
  await browser.close();
  await t.close();
}
