// End-to-end (Playwright): recruitment and the employment contract. HR (English, computer) sees the candidate; an
// interviewer (Arabic, phone) scores 1–5 and submits; the CEO approves the hiring proposal; HR opens the contract draft;
// the candidate (Arabic, phone) opens the link, gets the code (e-mail here), reads, draws the signature and signs; the
// CEO and then the Chairman sign in the portal; the contract is locked and the profile shows the Contracts tab;
// Settings › Companies and Settings › Recruitment open for Admin. A made-up template, company and people only.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";
import { makeTemplate } from "./fixtures/contract-template.mjs";
import { pdfEngine } from "../server/docx.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const engine = await pdfEngine();
const mails = [];
setTransport(async (m) => { mails.push(m); });
const t = await boot({ FAKE_TODAY: "2026-12-13" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const dep = await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" });
  const deptId = dep.data.department ? dep.data.department.id : dep.data.id;
  const mk = (no, ar, en, role) => makePerson(t.base, admin, { emp_no: no, name_ar: ar, name_en: en, join_date: "2022-01-01" }, role);
  const hr = await mk("NAMA-901", "موارد تجريبي", "Test HR", "hr");
  const ceo = await mk("NAMA-902", "رئيس تنفيذي تجريبي", "Test CEO", "ceo");
  const chair = await mk("NAMA-903", "رئيس مجلس تجريبي", "Test Chairman", "chairman");
  const iv = await mk("NAMA-904", "مقابل تجريبي", "Test Interviewer", "staff");
  const pass = (p) => "Passw0rd!" + p.emp.id;

  // set-up through the API: the company profile, the template (Admin's first upload is approved), the candidate
  const first = (await admin.get("/api/company-profiles")).data.tracker[0].id;
  let r = await admin.put("/api/company-profiles", { items: [{ company_id: first, name_ar: "شركة تجريبية", name_en: "Sample Test Co", legal_name_en: "Sample Test Co LLC", cr: "0000001",
    registered_address_ar: "مسقط", registered_address_en: "Muscat", phone: "+968 2400 0000", email: "jobs@example.test", ceo_employee_id: ceo.emp.id, chairman_employee_id: chair.emp.id }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await admin.upload("/api/recruitment/template", makeTemplate(), DOCX);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await hr.c.post("/api/candidates", { name_ar: "مرشح تجريبي", name_en: "Test Candidate", mobile: "91234567", email: "cand@example.test", position_ar: "مسؤول مبيعات", position_en: "Sales officer", department_id: deptId, source: "referral" });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const cand = r.data.candidate;
  r = await hr.c.post(`/api/candidates/${cand.id}/interviews`, { at: "2026-12-14T10:00", kind: "other", place: "Head office", panel: [iv.emp.id] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const ivId = r.data.id;

  const open = async (lang, viewport) => {
    const ctx = await browser.newContext({ viewport });
    await ctx.addInitScript((l) => localStorage.setItem("hr_lang", l), lang);
    await ctx.route("https://wa.me/**", (x) => x.fulfill({ status: 200, contentType: "text/html", body: "<p>WhatsApp</p>" }));
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    return p;
  };
  const signIn = async (p, user, pw, lang) => {
    await p.goto(`${t.base}/#/login`);
    await p.fill("#u", user); await p.fill("#p", pw); await p.click("button[type=submit]");
    await p.waitForSelector("header.top");
    if ((await p.getAttribute("html", "lang")) !== lang) { await p.click("header button.lang-btn"); await p.waitForFunction((l) => document.documentElement.lang === l, lang); }
  };
  const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
  const draw = async (p) => {
    const box = await (await p.waitForSelector("canvas.sign-pad-canvas")).boundingBox();
    await p.mouse.move(box.x + 20, box.y + box.height / 2); await p.mouse.down();
    for (let i = 1; i <= 10; i++) await p.mouse.move(box.x + 20 + i * 20, box.y + box.height / 2 + (i % 2 ? 15 : -15));
    await p.mouse.up();
  };
  const phone = { width: 390, height: 844 }, desk = { width: 1366, height: 900 };

  // 1. HR, English, computer: the Recruitment menu and the candidate list
  const h = await open("en", desk);
  await signIn(h, "nama-901", pass(hr), "en");
  assert.ok(await h.isVisible("nav a[href='#/recruitment']"), "the Recruitment menu");
  await h.goto(`${t.base}/#/recruitment`);
  await h.waitForSelector("[data-act=add-candidate]");
  await h.waitForSelector(`text=Test Candidate`);
  for (const k of ["vacancies", "candidates", "interviews", "contracts", "settings"]) assert.ok(await h.isVisible(`[data-tab=${k}]`), k);
  await shot(h, "en-desktop-1-candidates");
  await h.goto(`${t.base}/#/candidate/${cand.id}`);
  await h.waitForSelector("text=Sales officer");
  await shot(h, "en-desktop-2-candidate");

  // 1b. required fields: the red * and the note from the start; a missed field is named and marked red
  await h.goto(`${t.base}/#/recruitment`);
  await h.click("[data-act=add-candidate]");
  await h.waitForSelector("dialog[open] [data-req-note]");
  assert.ok(await h.isVisible("dialog[open] [data-field=mobile] label .req"), "the red * on the mobile");
  await h.fill("dialog[open] input[name=name_en]", "Form Check");
  await h.click("dialog[open] button[type=submit]");
  await h.waitForSelector("dialog[open] [data-field=mobile].invalid");
  assert.match(await h.textContent("dialog[open] .form-error"), /Enter the mobile/);
  await shot(h, "en-desktop-2b-required");
  await h.click("dialog[open] button.btn:not(.primary)");

  // 1b+. the interview form: the type is required, and each type shows only its fields (online → the meeting link)
  await h.goto(`${t.base}/#/candidate/${cand.id}`);
  await h.click("[data-act=schedule]");
  await h.waitForSelector("dialog[open] select[name=kind]");
  assert.ok(!(await h.isVisible("dialog[open] input[name=online_link]")) && !(await h.isVisible("dialog[open] input[name=place]")), "nothing before the type");
  await h.fill("dialog[open] input[name=at]", "2026-12-15T10:00");
  await h.click("dialog[open] button[type=submit]");
  await h.waitForSelector("dialog[open] [data-field=kind].invalid");
  await h.selectOption("dialog[open] select[name=kind]", "online");
  assert.ok(await h.isVisible("dialog[open] input[name=online_link]") && !(await h.isVisible("dialog[open] input[name=place]")), "online: only the link");
  await h.click("dialog[open] button[type=submit]");
  await h.waitForSelector("dialog[open] [data-field=online_link].invalid");
  await h.selectOption("dialog[open] select[name=kind]", "other");
  assert.ok(await h.isVisible("dialog[open] input[name=place]") && await h.isVisible("dialog[open] input[name=maps_url]") && !(await h.isVisible("dialog[open] input[name=online_link]")), "other: the place and its Maps link");
  await shot(h, "en-desktop-2b-interview-type");
  await h.click("dialog[open] button.btn:not(.primary)");
  // change the time or place of a scheduled interview: the form opens filled with what it has
  await h.click("[data-act=move-interview]");
  await h.waitForSelector("dialog[open] select[name=kind]");
  assert.equal(await h.inputValue("dialog[open] select[name=kind]"), "other");
  assert.equal(await h.inputValue("dialog[open] input[name=place]"), "Head office");
  assert.equal(await h.inputValue("dialog[open] input[name=at]"), "2026-12-14T10:00");
  await h.click("dialog[open] button.btn:not(.primary)");
  await h.click("[data-act=cancel-interview]");
  await h.waitForSelector("dialog[open] input[name=notify_candidate]");
  await h.click("dialog[open] button.btn:not(.primary)");

  // 1c. Vacancies (before Candidates): a vacancy from the job titles list, opened → its link and QR code
  r = await hr.c.post("/api/job-descriptions", { title_ar: "محاسب", title_en: "Accountant", department_id: deptId, data: {} });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  await h.goto(`${t.base}/#/recruitment?tab=vacancies`);
  // the top buttons follow the tab: «New vacancy» here, no «Add candidate» and no Excel / PDF; the job descriptions stay
  await h.waitForSelector("[data-act=new-vacancy]");
  assert.equal(await h.$$eval("[data-act=add-candidate], [data-act=xlsx], [data-act=pdf]", (x) => x.length), 0);
  assert.ok(await h.$("[data-act=jobs]"));
  await h.click("[data-act=new-vacancy]");
  // a full page (not a dialog), with Back at the top
  await h.waitForURL(/#\/vacancy\/new$/);
  const F = "[data-card=vacancy-form]";
  await h.waitForSelector(`${F} select[name=job_id]`);
  assert.equal(await h.$$eval("dialog[open]", (x) => x.length), 0, "not a dialog");
  assert.ok(await h.$(".view > a.back"), "Back at the top");
  await h.click(`${F} button[type=submit]`);
  await h.waitForSelector(`${F} [data-field=job_id].invalid`);
  assert.match(await h.textContent(`${F} .form-error`), /Choose the job/);
  await h.selectOption(`${F} select[name=job_id]`, String(r.data.item.id));
  assert.equal(await h.inputValue(`${F} input[name=title_en]`), "Accountant", "the job fills the title");
  await h.fill(`${F} input[name=closes_on]`, "2027-01-31");
  await h.fill(`${F} textarea[name=desc_en]`, "Keep the books (made-up description).");
  await h.fill(`${F} textarea[name=quals_en]`, "A made-up degree.");
  await h.selectOption(`${F} select[name=status]`, "open");
  await h.click(`${F} button[type=submit]`);
  // saved → the vacancy's page: its data, link and QR, and its applicants
  await h.waitForURL(/#\/vacancy\/\d+$/);
  await h.waitForSelector("[data-card=link] [data-link] input");
  const link = await h.inputValue("[data-card=link] [data-link] input");
  assert.match(link, /#\/apply\/[\w-]+$/);
  await h.waitForSelector("[data-card=applicants]");
  await shot(h, "en-desktop-2c-vacancy-page");
  // Edit and Save on the page
  await h.click("[data-card=vacancy] [data-act=edit]");
  await h.fill(`${F} input[name=needed]`, "2");
  await h.click(`${F} button[type=submit]`);
  await h.waitForFunction(() => document.querySelector("[data-card=vacancy] [data-hired]")?.textContent.trim() === "0/2");
  // the Vacancies tab: a card per vacancy (hired / needed, applicants, closing date, status, Copy link and QR); open / closed / all
  await h.goto(`${t.base}/#/recruitment?tab=vacancies`);
  await h.waitForSelector("[data-vacancy] [data-act=copy-link]");
  assert.equal((await h.textContent("[data-vacancy] [data-hired]")).trim(), "0/2");
  assert.ok(await h.$("[data-vacancy] [data-act=qr]"));
  await h.click("[data-show=closed]");
  await h.waitForSelector("[data-card=vacancies] .empty");
  await h.click("[data-show=all]");
  await h.waitForSelector("[data-vacancy]");
  await h.click("[data-vacancy] .vac-facts");
  await h.waitForURL(/#\/vacancy\/\d+$/);
  await h.goto(`${t.base}/#/recruitment?tab=vacancies`);
  await h.waitForSelector("[data-vacancy]");
  await shot(h, "en-desktop-2c-vacancies");

  // 1d. the applicant, Arabic, phone, dark mode: the public link — the ID read fills the details, then the thank-you screen
  t.app.ctx.readIdBuffer = async () => ({ name_ar: "متقدم تجريبي", name_en: "TEST APPLICANT", civil_id: "11111111", nationality: "OM", dob: "1995-01-01" });
  {
    const ctx = await browser.newContext({ viewport: phone, colorScheme: "dark" });
    await ctx.addInitScript(() => localStorage.setItem("hr_lang", "ar"));
    const ap = await ctx.newPage();
    ap.on("pageerror", (e) => pageErrors.push(e.message));
    await ap.goto(link.replace(/^https?:\/\/[^/]+/, t.base));
    await ap.waitForSelector(".ap-form [data-req-note]");
    assert.match(await ap.textContent(".ap-job h1"), /محاسب/);
    await ap.click("[data-act=submit]");
    await ap.waitForSelector("[data-field=id_doc].invalid");
    await ap.setInputFiles("[data-up=id] input[type=file]", { name: "id.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex") });
    await ap.waitForFunction(() => document.querySelector("input[name=civil_id]").value === "11111111");
    await ap.setInputFiles("[data-up=cv] input[type=file]", { name: "cv.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 made-up") });
    await ap.waitForSelector("[data-field=cv] .badge.b-approved");
    await ap.fill("input[name=mobile]", "91000001");
    await ap.fill("input[name=email]", "applicant@example.test");
    await ap.check("input[name=privacy]");
    await shot(ap, "ar-phone-2d-apply");
    await ap.click("[data-act=submit]");
    await ap.waitForSelector("[data-apply=done] [data-ref]");
    assert.match(await ap.textContent("[data-ref]"), /^APP-2026-\d{4}$/);
    await shot(ap, "ar-phone-2e-apply-done");
    await ctx.close();
  }
  const online = (await hr.c.get("/api/candidates?source=public_link")).data.items;
  assert.equal(online.length, 1); assert.equal(online[0].online, 1); assert.equal(online[0].civil_id, "11111111");
  await h.goto(`${t.base}/#/recruitment?tab=candidates`);
  await h.waitForSelector("[data-status=new][data-online='1']");

  // 2. the interviewer, Arabic, phone: scores 1–5 for each criterion and submits
  const i = await open("ar", phone);
  await signIn(i, "nama-904", pass(iv), "ar");
  await i.goto(`${t.base}/#/assessment/${ivId}`);
  await i.waitForSelector("[data-criterion]");
  for (const c of await i.$$eval("[data-criterion]", (xs) => [...new Set(xs.map((x) => x.dataset.criterion))])) await i.click(`[data-criterion="${c}"] [data-score="4"]`);
  await i.click("[data-rec=hire]");
  await shot(i, "ar-phone-3-assessment");
  await i.click("[data-act=submit]");
  await i.click("dialog[open] button[type=submit]");
  await i.waitForFunction(async () => !document.querySelector("[data-act=submit]"));
  const a = (await iv.c.get(`/api/interviews/${ivId}/assessment`)).data.assessment;
  assert.ok(a && a.submitted_at, "submitted"); assert.equal(a.recommendation, "hire");
  await shot(i, "ar-phone-4-assessment-locked");

  // 3. HR proposes; the CEO approves on the Recruitment page
  r = await hr.c.post(`/api/candidates/${cand.id}/propose`, { summary: "Strong candidate" });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const c = await open("en", desk);
  await signIn(c, "nama-902", pass(ceo), "en");
  await c.goto(`${t.base}/#/recruitment`);
  await c.waitForSelector("[data-act=approve]");
  await shot(c, "en-desktop-5-ceo-proposal");
  await c.click("[data-act=approve]");
  await c.click("dialog[open] button[type=submit]");
  await c.waitForFunction(() => !document.querySelector("[data-act=approve]"));
  assert.equal((await hr.c.get(`/api/candidates/${cand.id}`)).data.candidate.status, "offer");

  // 4. HR drafts the contract and opens it
  r = await hr.c.post(`/api/candidates/${cand.id}/contracts`, {});
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const k = r.data.contract;
  r = await hr.c.put(`/api/contracts/${k.id}`, {
    person: { civil_id: "98765432", passport_no: "Z1234567", dob: "1990-02-15", nationality: "IN" }, start_date: "2027-01-03",
    terms: { department_id: deptId, salary: { basic: 1000, housing: 200, transport: 50.5 }, shift: 5, probation_months: 3 },
    text: { job_duties: { ar: "متابعة العملاء", en: "Following up clients" }, benefits: { ar: "تأمين طبي", en: "Medical insurance" } } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.checks.ok, true, JSON.stringify(r.data.checks));
  await h.goto(`${t.base}/#/contract/${k.id}`);
  await h.waitForSelector(`text=${k.draft_ref}`);
  await shot(h, "en-desktop-6-contract-draft");

  if (!engine) console.log("# SKIP signing: LibreOffice not installed");
  else {
    r = await hr.c.post(`/api/contracts/${k.id}/send`, {});
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const token = r.data.token;

    // 5. the candidate, Arabic, phone: the link, the code, read, sign
    const p = await open("ar", phone);
    await p.goto(`${t.base}/#/sign/${token}`);
    await p.waitForSelector(".ct-sign-card");
    mails.length = 0;
    await p.click(".ct-sign-card button.btn.block:not([type=submit])");
    await p.waitForFunction(() => /\S/.test(document.querySelector(".ct-sign-card [aria-live]")?.textContent || ""));
    const code = /(\d{6})/.exec(mails.find((m) => m.to === "cand@example.test").text)[1];
    await p.fill("input[name=code]", code);
    await shot(p, "ar-phone-7-code");
    await p.click(".ct-sign-card button[type=submit]");
    await draw(p);
    await p.check("#ct-agree");
    await shot(p, "ar-phone-8-sign");
    await p.click(".ct-sign-card button.btn.primary.block");
    await p.waitForFunction(() => !document.querySelector("canvas.sign-pad-canvas"));
    await shot(p, "ar-phone-9-signed");

    // 6. the CEO, then the Chairman, sign in the portal
    for (const [pg, who] of [[c, null], [await open("ar", phone), chair]]) {
      if (who) await signIn(pg, "nama-903", pass(chair), "ar");
      await pg.goto(`${t.base}/#/contract-sign/${k.id}`);
      await pg.waitForSelector("canvas.sign-pad-canvas");
      await draw(pg);
      await pg.check("#ct-agree");
      await pg.click("button.btn.primary:has-text('✍️')");
      await pg.waitForFunction(() => !document.querySelector("canvas.sign-pad-canvas"), null, { timeout: 120000 });
      await shot(pg, who ? "ar-phone-11-chairman-signed" : "en-desktop-10-ceo-signed");
    }
    const done = (await hr.c.get(`/api/contracts/${k.id}`)).data.contract;
    assert.equal(done.status, "locked", JSON.stringify({ status: done.status, step: done.step }));
    assert.match(done.number, /^NAMA-\d{3}-C1$/);

    // 7. the new employee's profile: the Contracts tab
    await h.goto(`${t.base}/#/staff/${done.employee_id}?tab=contracts`);
    await h.waitForSelector(`text=${done.number}`);
    await shot(h, "en-desktop-12-profile-contracts");
    // the public verify page says "not valid" for a made-up token
    const v = await (await fetch(`${t.base}/v/${"A".repeat(32)}`)).text();
    assert.match(v, /Not valid/);
  }

  // 8. Admin: Settings › Companies (letterhead preview) and Settings › Recruitment
  const ad = await open("en", desk);
  await signIn(ad, "admin", "NewAdmin#2026", "en");
  {
    await ad.goto(`${t.base}/#/settings/companies`);
    await ad.waitForSelector("text=Sample Test Co");
    await shot(ad, "en-desktop-13-settings-companies");
    await ad.goto(`${t.base}/#/settings/recruitment`);
    await ad.waitForSelector(".rset-wrap section.card h2");
    await shot(ad, "en-desktop-14-settings-recruitment");
  }

  // 9. Candidates: the full name shows while there is room; the top buttons follow the tab
  {
    const long = (await admin.post("/api/candidates", { name_en: "Abdulrahman Mohammed Salim Al-Madeup", mobile: "93450077", position_en: "Driver" })).data.candidate;
    await ad.goto(`${t.base}/#/recruitment?tab=candidates`);
    await ad.waitForSelector(`[data-candidate="${long.id}"]`);
    await ad.waitForTimeout(300);
    // the name is no longer held to a fixed width: it takes the room there is, and gives way only after the free-text columns
    const fit = await ad.$eval(`[data-candidate="${long.id}"]`, (tr) => {
      const c = tr.cells[0].querySelector(".lt-cut") || tr.cells[0];
      const text = [...tr.closest("table").tHead.rows[0].cells].map((th, i) => [th, tr.cells[i]]).filter(([, td]) => td && !td.classList.contains("lt-fact") && !td.classList.contains("lt-name") && td.querySelector(".lt-cut"));
      return { cut: c.scrollWidth - c.clientWidth, shown: c.clientWidth, textAtMin: text.every(([, td]) => parseInt(td.querySelector(".lt-cut").style.maxWidth || "0", 10) === 64) };
    });
    assert.ok(fit.shown > 220, `the name takes more than the old fixed 220px (${fit.shown})`);
    assert.ok(fit.cut <= 1 || fit.textAtMin, `the name is cut only after the free text gave all it can (${JSON.stringify(fit)})`);
    assert.ok(await ad.$("[data-act=add-candidate]") && await ad.$("[data-act=xlsx]"), "Add candidate and Excel on Candidates");
    assert.equal(await ad.$$eval("[data-act=new-vacancy]", (x) => x.length), 0, "no New vacancy on Candidates");
    await ad.goto(`${t.base}/#/recruitment?tab=interviews`);
    await ad.waitForSelector("[data-tab=interviews].active");
    assert.equal(await ad.$$eval("[data-act=add-candidate], [data-act=new-vacancy]", (x) => x.length), 0);
    assert.ok(await ad.$("[data-act=jobs]"), "the job descriptions on every tab");
  }

  // 10. a vacancy's page: «Add candidate» links the new one to it; Admin deletes one by one (what goes, type the name)
  {
    const vac = (await admin.get("/api/vacancies")).data.items.find((v) => v.status === "open");
    await ad.goto(`${t.base}/#/vacancy/${vac.id}`);
    await ad.click("[data-card=applicants] [data-act=add-candidate]");
    await ad.waitForSelector("dialog[open] select[name=vacancy_id]");
    assert.equal(await ad.inputValue("dialog[open] select[name=vacancy_id]"), String(vac.id), "linked to this vacancy");
    await ad.fill("dialog[open] input[name=name_en]", "Linked Madeup Applicant");
    await ad.fill("dialog[open] input[name=mobile]", "93450088");
    await ad.click("dialog[open] button[type=submit]");
    await ad.waitForURL(/#\/candidate\/\d+$/);
    const linked = Number(ad.url().split("/").pop());
    assert.equal((await admin.get(`/api/candidates/${linked}`)).data.candidate.vacancy_id, vac.id);
    // delete the candidate: the dialog lists what goes; the name must be typed
    await ad.click("[data-act=delete-candidate]");
    await ad.waitForSelector("dialog[data-dialog=rec-delete] [data-del-list] li");
    await ad.fill("dialog[open] input[name=confirm]", "Someone Else");
    await ad.click("dialog[open] [data-act=confirm-delete]");
    await ad.waitForFunction(() => /Type the name/.test(document.querySelector("dialog[open] .form-error")?.textContent || ""));
    await shot(ad, "en-desktop-15-delete-candidate");
    await ad.fill("dialog[open] input[name=confirm]", "Linked Madeup Applicant");
    await ad.click("dialog[open] [data-act=confirm-delete]");
    await ad.waitForURL(/tab=candidates/);
    assert.equal((await admin.get(`/api/candidates/${linked}`)).status, 404);
    // the vacancy: its candidates — delete them too, or keep them unlinked
    await ad.goto(`${t.base}/#/vacancy/${vac.id}`);
    await ad.click("[data-act=delete-vacancy]");
    await ad.waitForSelector("dialog[open] [data-choice]");
    assert.ok(await ad.$eval("dialog[open] [data-act=confirm-delete]", (b) => b.disabled), "choose first");
    await ad.check("dialog[open] input[name=candidates][value=unlink]");
    await ad.waitForSelector("dialog[open] [data-item=unlinked]");
    await shot(ad, "en-desktop-16-delete-vacancy");
    await ad.fill("dialog[open] input[name=confirm]", "Accountant");
    await ad.click("dialog[open] [data-act=confirm-delete]");
    await ad.waitForURL(/tab=vacancies/);
    assert.equal((await admin.get(`/api/vacancies/${vac.id}`)).status, 404);
    // HR sees no delete buttons
    await h.goto(`${t.base}/#/recruitment?tab=candidates`);
    await h.waitForSelector("[data-candidate]");
    assert.equal(await h.$$eval("[data-act^=delete-]", (x) => x.length), 0, "HR: no delete");
  }

  // 11. Recruitment › Settings (dev): delete all recruitment test data — counts, type DELETE, a backup first
  {
    await ad.goto(`${t.base}/#/recruitment?tab=settings`);
    await ad.waitForSelector("[data-card=delete-all] [data-count=candidates]");
    assert.ok(Number(await ad.textContent("[data-card=delete-all] [data-count=candidates]")) >= 1);
    await ad.click("[data-act=delete-all]");
    await ad.waitForSelector("dialog[open] [data-del-list]");
    await shot(ad, "en-desktop-17-delete-all");
    await ad.fill("dialog[open] input[name=confirm]", "DELETE");
    await ad.click("dialog[open] button[type=submit]");
    await ad.waitForFunction(() => document.querySelector("[data-card=delete-all] [data-count=candidates]")?.textContent.trim() === "0");
    assert.equal((await admin.get("/api/candidates")).data.items.length, 0);
    assert.ok((await admin.get("/api/job-descriptions")).data.items.length >= 1, "the job descriptions stay");
  }
  assert.deepEqual(pageErrors, [], "no script errors on any page");
  console.log("e2e recruitment: ok");
} finally {
  setTransport(undefined);
  await browser.close();
  await t.close();
}
