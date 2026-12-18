// End-to-end (Playwright): the day's location updates and the late check-out. On a phone: checked in at the office, the
// card shows "In the office" and the "Update location" button; an update from outside asks for a reason and the card
// then shows "Outside the office"; after hours "I'm still working" pauses the reminders (no reason); the late check-out
// asks what it was (overtime → the compensation preference) and why; the attendance record's 🧭 opens the day's
// timeline. On a desktop in dark mode the manager sees the update in the day's card. No sideways scroll. Made-up data.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const OFFICE = { latitude: 23.588, longitude: 58.3829 }, FAR = { latitude: 23.6, longitude: 58.4 };
const t = await boot({ FAKE_TODAY: "2026-11-03" }); // a Tuesday
const browser = await chromium.launch();
const pageErrors = [];
const sideways = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
try {
  const admin = await adminClient(t.base);
  const dept = (await admin.post("/api/departments", { name_ar: "قسم تجريبي", name_en: "Sample dept" })).data.department;
  const mgr = await makePerson(t.base, admin, { emp_no: "DL1", name_ar: "مدير تجريبي", name_en: "Sample Manager", join_date: "2020-01-01", department_id: dept.id }, "manager");
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  const s = await makePerson(t.base, admin, { emp_no: "DL2", name_ar: "موظف تجريبي", name_en: "Sample Person", join_date: "2022-01-01", department_id: dept.id, shift: 2, manager_employee_id: mgr.emp.id }, "staff");
  await admin.put("/api/settings", { att_sites: [{ name_ar: "المكتب التجريبي", name_en: "Sample office", lat: OFFICE.latitude, lng: OFFICE.longitude, radius_m: 150 }] });
  // this person is checked by location only (no camera in a headless browser)
  t.db.prepare("UPDATE employees SET verify_photo='off', verify_faceid='off', verify_location='on' WHERE id=?").run(s.emp.id);
  // the late check-out preference is a compensation choice, off by default for now
  assert.equal((await admin.put("/api/settings/trips", { comp_enabled: true })).status, 200);
  await s.c.post("/api/attendance/checkin/consent", {});
  t.app.ctx.fakeClock = "08:40";
  assert.equal((await s.c.upload(`/api/attendance/checkin?kind=in&lat=${OFFICE.latitude}&lng=${OFFICE.longitude}&acc=10&device=e2e`, new Uint8Array(0), "image/jpeg")).status, 201);

  // ---- phone, light
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, geolocation: OFFICE, permissions: ["geolocation"] });
  const p = await ctx.newPage(); p.on("pageerror", (e) => pageErrors.push(e.message));
  await p.goto(`${t.base}/#/login`); await p.fill("#u", "dl2"); await p.fill("#p", "Passw0rd!" + s.emp.id); await p.click("button[type=submit]"); await p.waitForSelector("header.top");
  await p.goto(`${t.base}/#/`);
  await p.waitForSelector(".checkin-card .ci-loc-btn");
  assert.match(await p.textContent(".checkin-card .ci-here"), /في المكتب/);

  // an update from outside: a reason first
  t.app.ctx.fakeClock = "11:15";
  await ctx.setGeolocation(FAR);
  await p.click(".checkin-card .ci-loc-btn");
  await p.waitForSelector("dialog textarea");
  assert.match(await p.textContent("dialog h2"), /خارج المكتب/);
  await p.fill("dialog textarea", "زيارة عميل تجريبي");
  await p.click("dialog button[type=submit]");
  await p.waitForSelector(".checkin-card .ci-here-outside");
  const l = t.db.prepare("SELECT * FROM att_locations WHERE employee_id=?").get(s.emp.id);
  assert.equal(l.status, "outside"); assert.equal(l.reason, "زيارة عميل تجريبي"); assert.equal(l.approval, "pending");
  if (process.env.SHOTS) await p.locator(".checkin-card").screenshot({ path: `${process.env.SHOTS}/adl-card-outside-ar.png` });
  assert.equal(await sideways(p), false, "no sideways scroll on a phone");

  // ---- HR on a desktop: the staff list says where the person is (one line, the full text in the tooltip) and refreshes every minute
  {
    const hc = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const hp = await hc.newPage(); hp.on("pageerror", (e) => pageErrors.push(e.message));
    await hp.clock.install();
    await hp.goto(`${t.base}/#/login`); await hp.fill("#u", "admin"); await hp.fill("#p", "NewAdmin#2026"); await hp.click("button[type=submit]"); await hp.waitForSelector("header.top");
    await hp.goto(`${t.base}/#/staff`);
    const cell = hp.locator(".sl-table tr:has-text('DL2') td.sl-st");
    await cell.locator(".badge:has-text('خارج المكتب منذ 11:15')").waitFor();
    await hp.clock.runFor(100); // the fake clock holds animation frames: let the list measure its columns (as a browser does at once)
    // one table rule: the status stays on one line inside its column (a longer one ends with "…"; the full text is the tooltip)
    assert.ok(await cell.evaluate((td) => td.scrollWidth <= td.clientWidth + 1 && td.querySelector(".badge").getBoundingClientRect().height < 30), "the status stays on one line in its column");
    assert.match(await cell.locator(".badge").getAttribute("title"), /خارج المكتب منذ 11:15/);
    // back at the office: the list shows it on the next minute, without reloading the page
    t.app.ctx.fakeClock = "11:40";
    assert.equal((await s.c.upload(`/api/attendance/location?lat=${OFFICE.latitude}&lng=${OFFICE.longitude}&acc=10&device=e2e`, new Uint8Array(0), "image/jpeg")).status, 201);
    await hp.clock.runFor(61000);
    await cell.locator(".badge:has-text('في المكتب التجريبي منذ 11:40')").waitFor();
    assert.match(await hp.textContent(".sl-asof"), /11:40/);
    if (process.env.SHOTS) await hp.screenshot({ path: `${process.env.SHOTS}/adl-staff-list-ar.png` });
    // the online check-in log: the last place first, the check-in place under it; 🧭 opens the day's timeline
    await hp.goto(`${t.base}/#/attendance/online?from=2026-11-03&to=2026-11-03`);
    const lc = hp.locator(".ol-one tr:has-text('DL2') td.loc");
    await lc.locator("span:has-text('المكتب التجريبي · 11:40')").waitFor();
    if (process.env.SHOTS) await hp.locator(".ol-one").screenshot({ path: `${process.env.SHOTS}/adl-online-log-ar.png` });
    // the page fills the screen; each day on one line
    assert.ok(await hp.evaluate(() => document.querySelector(".ol-one").getBoundingClientRect().width > document.querySelector("main").clientWidth * 0.9), "full width");
    assert.ok(await hp.evaluate(() => [...document.querySelectorAll(".ol-one tr.ol-day")].every((tr) => tr.getBoundingClientRect().height < 60)), "one line a day");
    // 🧭 opens the day's path as a row under the day: one line per event, HR also distance / radius / accuracy / why
    await lc.locator("button.ol-tl").click();
    await hp.waitForSelector(".ol-one tr.ol-path .tl-path.hr");
    assert.equal(await hp.locator(".ol-one tr.ol-path tr.tl-row").count(), 3);
    assert.equal(await hp.locator(".ol-one tr.ol-path tr.tl-row .tl-why").count(), 3);
    assert.match(await hp.textContent(".ol-one tr.ol-path thead"), /المسافة/);
    assert.ok(await hp.evaluate(() => { const w = document.querySelector(".ol-one tr.ol-path .tl-path-wrap"); return w.scrollWidth <= w.clientWidth + 1; }), "every event on one line, the map in view");
    if (process.env.SHOTS) await hp.screenshot({ path: `${process.env.SHOTS}/adl-online-path-ar.png` });
    await lc.locator("button.ol-tl").click();
    assert.equal(await hp.locator(".ol-one tr.ol-path").count(), 0, "again: closes it");
    // the Excel file: the day's row, then its path events as rows (HR: distance and accuracy)
    const [dl] = await Promise.all([hp.waitForEvent("download"), hp.click("button:has-text('Excel')")]);
    const xml = execFileSync("unzip", ["-p", await dl.path()]).toString();
    for (const ev of ["↳ 08:40", "↳ 11:15", "↳ 11:40"]) assert.ok(xml.includes(ev), `Excel path row ${ev}`);
    assert.ok(xml.includes("±10") && xml.includes("زيارة عميل تجريبي"), "Excel: accuracy and reason");
    // the PDF: the same layout (the preview renders the pages)
    await hp.click("button:has-text('PDF')");
    await hp.waitForSelector("dialog.pdfv .pdfv-pages img", { timeout: 60000 });
    if (process.env.SHOTS) await hp.locator("dialog.pdfv .pdfv-pages img").first().screenshot({ path: `${process.env.SHOTS}/adl-online-pdf-ar.png` });
    await hp.keyboard.press("Escape");
    await hc.close();
  }

  // after hours: "I'm still working" asks nothing and pauses the reminders
  t.app.ctx.fakeClock = "18:45";
  await ctx.setGeolocation(OFFICE);
  await p.goto(`${t.base}/#/attendance`); await p.goto(`${t.base}/#/`);
  await p.waitForSelector(".checkin-card .ci-btn:has-text('ما زلت في العمل')");
  await p.click(".checkin-card .ci-btn:has-text('ما زلت في العمل')");
  await p.waitForSelector(".checkin-card .note:has-text('19:45')");
  assert.equal(await p.locator("dialog").count(), 0, "no reason asked");

  // the late check-out: what it was (overtime → the preference) and why
  t.app.ctx.fakeClock = "19:10";
  await p.click(".checkin-card .ci-btn.gold");
  await p.waitForSelector("dialog select[name=adl_type]");
  assert.equal(await p.isVisible("dialog select[name=adl_pref]"), false);
  await p.selectOption("dialog select[name=adl_type]", "overtime");
  assert.equal(await p.isVisible("dialog select[name=adl_pref]"), true);
  await p.selectOption("dialog select[name=adl_pref]", "leave");
  await p.fill("dialog textarea[name=adl_reason]", "تسليم تقرير تجريبي");
  if (process.env.SHOTS) await p.locator("dialog").screenshot({ path: `${process.env.SHOTS}/adl-late-dialog-ar.png` });
  await p.click("dialog button[type=submit]");
  await p.waitForSelector(".checkin-card .ci-btn.primary");
  const r = t.db.prepare("SELECT * FROM leave_requests WHERE employee_id=? AND type='overtime'").get(s.emp.id);
  assert.equal(r.minutes, 70); assert.equal(r.reason, "تسليم تقرير تجريبي"); assert.equal(JSON.parse(r.details).comp.pref.choice, "leave");

  // the attendance record: 🧭 the day's timeline (check-in → update → check-out)
  await p.goto(`${t.base}/#/attendance?m=2026-11`);
  await p.waitForSelector(".dd-cards .tl-chip");
  await p.click(".dd-cards .tl-chip");
  await p.waitForSelector("dialog.tl-dialog .tl-path");
  assert.equal(await p.locator("dialog.tl-dialog tr.tl-row").count(), 4);
  assert.equal(await p.locator("dialog.tl-dialog .tl-path.hr").count(), 0, "distance, radius, accuracy: HR only");
  assert.equal(await p.locator("dialog.tl-dialog .tl-why").count(), 0);
  const tl = await p.textContent("dialog.tl-dialog");
  assert.ok(/08:40/.test(tl) && /11:15/.test(tl) && /19:10/.test(tl) && /زيارة عميل تجريبي/.test(tl) && /عمل إضافي/.test(tl), tl);
  if (process.env.SHOTS) await p.locator("dialog.tl-dialog").screenshot({ path: `${process.env.SHOTS}/adl-timeline-ar.png` });
  assert.equal(await sideways(p), false);
  await ctx.close();

  // ---- desktop, dark: the manager sees the update in the day's card and accepts it
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark" });
  const m = await ctx2.newPage(); m.on("pageerror", (e) => pageErrors.push(e.message));
  await m.goto(`${t.base}/#/login`); await m.fill("#u", "dl1"); await m.fill("#p", "Passw0rd!" + mgr.emp.id); await m.click("button[type=submit]"); await m.waitForSelector("header.top");
  await m.goto(`${t.base}/#/approvals`);
  // one row for the person's day; opening it shows the check-ins and the location update
  await m.click(".apv-row[data-src=ci] .apv-main");
  await m.waitForSelector(".apv-details .ci-entry:has-text('تحديث الموقع')");
  if (process.env.SHOTS) await m.locator(".apv-row[data-src=ci]").first().screenshot({ path: `${process.env.SHOTS}/adl-approvals-dark.png` });
  await m.click(".apv-details .ci-entry:has-text('تحديث الموقع') .btn.ok");
  await m.click("dialog .btn.primary[type=submit], dialog button[type=submit]");
  await m.waitForFunction(() => !document.querySelector("dialog[open]") && ![...document.querySelectorAll(".ci-entry")].some((e) => e.textContent.includes("تحديث الموقع")));
  assert.equal(t.db.prepare("SELECT approval FROM att_locations WHERE id=?").get(l.id).approval, "approved");
  assert.equal(await sideways(m), false);
  // HR opens the person's day: the location check lists each reading (distance, radius, accuracy, why)
  {
    const hc = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const hp = await hc.newPage(); hp.on("pageerror", (e) => pageErrors.push(e.message));
    await hp.goto(`${t.base}/#/login`); await hp.fill("#u", "admin"); await hp.fill("#p", "NewAdmin#2026"); await hp.click("button[type=submit]"); await hp.waitForSelector("header.top");
    await hp.goto(`${t.base}/#/attendance?emp=${s.emp.id}&m=2026-11`);
    await hp.click(".tl-chip >> nth=0");
    await hp.waitForSelector("dialog.tl-dialog .tl-path.hr");
    assert.equal(await hp.locator("dialog.tl-dialog tr.tl-row").count(), 4);
    assert.match(await hp.textContent("dialog.tl-dialog .tl-path"), /المكتب التجريبي/);
    assert.match(await hp.textContent("dialog.tl-dialog .tl-path"), /±10/, "the reading's accuracy");
    assert.ok(await hp.evaluate(() => document.querySelector("dialog.tl-dialog").getBoundingClientRect().width > 900), "a wide window");
    if (process.env.SHOTS) await hp.locator("dialog.tl-dialog").screenshot({ path: `${process.env.SHOTS}/adl-location-check-ar.png` });
    await hc.close();
  }
  await ctx2.close();

  assert.deepEqual(pageErrors, []);
  console.log("e2e day locations: ok");
} finally { await browser.close(); t.stop?.(); }
process.exit(0);
