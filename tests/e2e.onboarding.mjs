// End-to-end (Playwright): paperless onboarding. HR (English, computer) adds a new employee with the basics, the Send
// window opens with the WhatsApp message (wa.me); the new person (Arabic, phone) opens the activation link, chooses a
// password, sees the banner, completes the wizard (civil ID, photo, contact) and sends it; HR returns it with a note,
// the person corrects and resends, HR approves. No real WhatsApp is opened (wa.me is answered locally). Made-up people only.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const ID = new URL("./fixtures/fake-id-front.jpg", import.meta.url).pathname;
const t = await boot({ FAKE_TODAY: "2026-12-11" });
const browser = await chromium.launch();
const pageErrors = [];
try {
  const admin = await adminClient(t.base);
  const hr = await makePerson(t.base, admin, { emp_no: "NAMA-501", name_ar: "الموارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  const dept = (await admin.get("/api/departments")).data.items[0];
  // the job title is chosen from the list (filtered by the department)
  const job = (await admin.post("/api/job-descriptions", { title_ar: "تنفيذي مبيعات", title_en: "Sales executive", department_id: dept.id })).data.item;

  const open = async (lang, viewport) => {
    const ctx = await browser.newContext({ viewport, acceptDownloads: true });
    await ctx.addInitScript((l) => localStorage.setItem("hr_lang", l), lang);
    await ctx.route("https://wa.me/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<p>WhatsApp</p>" }));
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    return p;
  };
  const signIn = async (p, user, pass, lang) => {
    await p.goto(`${t.base}/#/login`);
    await p.fill("#u", user); await p.fill("#p", pass); await p.click("button[type=submit]");
    await p.waitForSelector("header.top");
    if ((await p.getAttribute("html", "lang")) !== lang) { await p.click("header button.lang-btn"); await p.waitForFunction((l) => document.documentElement.lang === l, lang); }
  };
  const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
  const phone = { width: 390, height: 844 };

  // 1. HR, English, computer: New employee — the basics only
  const h = await open("en", { width: 1366, height: 900 });
  await signIn(h, "nama-501", "Passw0rd!" + hr.emp.id, "en");
  await h.goto(`${t.base}/#/staff/new`);
  await h.waitForSelector("form.ob-new");
  await h.fill("input[name=name_ar]", "موظف تجريبي");
  await h.fill("input[name=name_en]", "Sample Starter");
  await h.fill("input[name=mobile]:not([type=hidden])", "90000555");
  await h.fill("input[name=email]", "sample.starter@example.test");
  await h.selectOption("select[name=department_id]", String(dept.id));
  await h.fill(".jt-pick input[type=search]", "sales");
  await h.selectOption("select[name=job_id]", String(job.id));
  await h.fill("input[name=join_date]", "2026-12-14");
  await shot(h, "en-desktop-1-new-employee");
  await h.click("form.ob-new button[type=submit]");
  // the profile, with the Send window open
  await h.waitForSelector("dialog[open] .ob-msg");
  const msg = await h.textContent("dialog[open] .ob-msg");
  const link = /https?:\/\/\S+#\/activate\/[A-Za-z0-9_-]+/.exec(msg)[0];
  assert.match(msg, /Welcome to Nama/); assert.match(msg, /أهلاً بك في نماء/); assert.match(msg, /48/);
  await shot(h, "en-desktop-2-send");
  const [pop] = await Promise.all([h.waitForEvent("popup"), h.click("dialog[open] [data-act=wa]")]);
  const waUrl = pop.url();
  assert.ok(waUrl.startsWith("https://wa.me/96890000555?text="), waUrl);
  assert.ok(decodeURIComponent(waUrl.split("?text=")[1]).includes(link.split("#")[1]), "the link in the WhatsApp message");
  await pop.close();
  await h.waitForSelector("dialog[open] .ob-sent div");
  await h.click("dialog[open] button[type=submit]");
  await h.waitForSelector(".ob-activation[data-ob=sent]");
  assert.match(await h.textContent(".ob-activation"), /WhatsApp/);
  await shot(h, "en-desktop-3-profile-sent");

  // 2. the new person, Arabic, phone: the activation link
  const p = await open("ar", phone);
  await p.goto(t.base + "/" + link.slice(link.indexOf("#")));
  await p.waitForSelector("#pn");
  assert.equal(await p.inputValue("#pu"), (await h.textContent(".ob-activation dd")).trim());
  await shot(p, "ar-phone-4-activate");
  await p.fill("#pn", "BlueLagoon#2026"); await p.fill("#pf", "BlueLagoon#2026");
  await p.click("form button[type=submit]");
  await p.waitForSelector(".ob-progress");
  await shot(p, "ar-phone-5-wizard");
  // every other page: the banner until it is sent
  await p.goto(`${t.base}/#/`);
  await p.waitForSelector(".ob-banner");
  await shot(p, "ar-phone-6-banner");
  await p.click(".ob-banner a");
  await p.waitForSelector("form[data-step=id]");
  // a) civil ID: front uploaded (reading is off in tests: typed), checked
  await p.setInputFiles("input[data-role=civil_front]:not([capture])", ID);
  await p.waitForFunction(() => /📄/.test(document.querySelector("[data-field=civil_front] .ob-file")?.textContent || ""));
  await p.fill("input[name=civil_id]", "90000555");
  await p.fill("input[name=civil_id_expiry]", "2030-01-01");
  await p.selectOption("select[name=nationality]", "OM");
  await p.click("form[data-step=id] [data-act=next]");
  // b) passport: optional for an Omani
  await p.waitForSelector("form[data-step=passport]");
  await p.click("form[data-step=passport] [data-act=next]");
  // c) photo
  await p.waitForSelector("form[data-step=photo]");
  await p.setInputFiles("input[data-role=photo]:not([capture])", ID);
  await p.waitForSelector(".ob-photo img");
  await p.click("form[data-step=photo] [data-act=next]");
  // d) contact
  await p.waitForSelector("form[data-step=contact]");
  await p.fill("input[name=address]", "Way 1234, Al Khuwair");
  await p.fill("input[name=emergency_name]", "Sample Parent");
  await p.selectOption("select[name=emergency_relation__pick]", "father");
  await p.fill("input[name=emergency_phone]:not([type=hidden])", "90000556");
  await shot(p, "ar-phone-7-contact");
  await p.click("form[data-step=contact] [data-act=next]");
  // e) family, f) bank: optional
  await p.waitForSelector("form[data-step=family]");
  await p.click("form[data-step=family] [data-act=next]");
  await p.waitForSelector("form[data-step=bank]");
  await p.click("form[data-step=bank] [data-act=next]");
  await p.waitForSelector("[data-step=review] [data-act=submit]:not([disabled])");
  await shot(p, "ar-phone-8-review");
  await p.click("[data-step=review] [data-act=submit]");
  await p.waitForSelector(".ob-done");
  assert.equal(await p.locator(".ob-banner").count(), 0);

  // 3. HR: Profiles to review — return with a note
  await h.goto(`${t.base}/#/onboarding`);
  await h.waitForSelector(".ob-review");
  assert.match(await h.textContent(".ob-review"), /90000555/);
  await shot(h, "en-desktop-9-review");
  await h.click(".ob-review [data-act=return]");
  await h.fill("dialog[open] textarea", "Please add the back of the civil ID");
  await h.click("dialog[open] button[type=submit]");
  await h.waitForSelector(".ob-review", { state: "detached" });

  // the person: the note, corrects (adds the back) and sends again
  await p.goto(`${t.base}/#/`);
  await p.waitForSelector(".ob-banner.bad");
  assert.match(await p.textContent(".ob-banner"), /back of the civil ID/);
  await p.click(".ob-banner a");
  await p.waitForSelector("[data-ob=returned]");
  await p.click(".ob-steps [data-step=id]");
  await p.setInputFiles("input[data-role=civil_back]:not([capture])", ID);
  await p.waitForFunction(() => /📄/.test(document.querySelector("[data-field=civil_back] .ob-file")?.textContent || ""));
  await p.click("form[data-step=id] [data-act=next]");
  await p.click(".ob-steps [data-step=review]");
  await p.click("[data-step=review] [data-act=submit]");
  await p.waitForSelector(".ob-done");

  // HR approves: saved to the profile
  await h.goto(`${t.base}/#/onboarding?tab=review`);
  await h.waitForSelector(".ob-review");
  await h.click(".ob-review [data-act=approve]");
  await h.click("dialog[open] button[type=submit]");
  await h.waitForSelector(".ob-review", { state: "detached" });
  const emp = t.db.prepare("SELECT * FROM employees WHERE name_en='Sample Starter'").get();
  assert.equal(emp.civil_id, "90000555"); assert.equal(emp.nationality, "OM"); assert.equal(emp.emergency_phone, "+96890000556"); assert.ok(emp.photo_file_id);
  await p.goto(`${t.base}/#/me`);
  await p.waitForSelector(".profile-head");
  assert.equal(await p.locator(".ob-banner").count(), 0);

  assert.deepEqual(pageErrors, [], "no page errors");
  console.log("e2e onboarding: ok");
} finally {
  await browser.close();
  await t.close();
}
