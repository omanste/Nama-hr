// End-to-end (Playwright): HR adds an own check-in location in a person's profile (name, coordinates, radius, until)
// and it shows on the card; the person sees it in their own profile, read-only (no add / edit / delete), on a phone,
// with no sideways scrolling. Made-up people and places only.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-12-15" });
const browser = await chromium.launch();
const pageErrors = [];
const login = async (p, user, pass) => {
  await p.goto(`${t.base}/#/login`); await p.fill("#u", user); await p.fill("#p", pass); await p.click("button[type=submit]"); await p.waitForSelector("header.top");
};
try {
  const admin = await adminClient(t.base);
  const hr = await makePerson(t.base, admin, { emp_no: "CS1", name_ar: "الموارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  const s = await makePerson(t.base, admin, { emp_no: "CS2", name_ar: "موظف ميداني", name_en: "Field Person", join_date: "2020-01-01" }, "staff");

  // HR, computer, Arabic: add a location
  const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await c1.newPage(); p.on("pageerror", (e) => pageErrors.push(e.message));
  await login(p, "cs1", "Passw0rd!" + hr.emp.id);
  await p.goto(`${t.base}/#/staff/${s.emp.id}`);
  await p.waitForSelector("#checkin-sites:not([hidden]) [data-act=cs-add]");
  assert.match(await p.textContent("#checkin-sites [data-act=cs-add]"), /إضافة موقع/, "its own label (not another page's)");
  await p.click("#checkin-sites [data-act=cs-add]");
  if (process.env.SHOTS) await p.locator("#checkin-sites").screenshot({ path: `${process.env.SHOTS}/cs-form-ar.png` });
  await p.fill("input[name=cs_name_ar]", "موقع المشروع التجريبي"); await p.fill("input[name=cs_name_en]", "Sample project site");
  await p.fill("input[name=cs_lat]", "23.6"); await p.fill("input[name=cs_lng]", "58.4"); await p.fill("input[name=cs_radius_m]", "250");
  await p.fill("input[name=cs_until]", "2027-06-30");
  await p.click("#checkin-sites [data-act=cs-save]");
  await p.waitForFunction(() => /موقع المشروع التجريبي/.test(document.querySelector("#checkin-sites .list").textContent));
  const saved = JSON.parse(t.db.prepare("SELECT checkin_sites FROM employees WHERE id=?").get(s.emp.id).checkin_sites);
  assert.deepEqual([saved.length, saved[0].lat, saved[0].lng, saved[0].radius_m, saved[0].until], [1, 23.6, 58.4, 250, "2027-06-30"]);
  const card = await p.evaluate(() => document.querySelector("#checkin-sites").textContent);
  assert.ok(/30\/06\/2027/.test(card) && /250/.test(card), card);
  if (process.env.SHOTS) await p.locator("#checkin-sites").screenshot({ path: `${process.env.SHOTS}/cs-hr-ar.png` });
  await c1.close();

  // the person, phone, English: read-only in their own profile
  const c2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const q = await c2.newPage(); q.on("pageerror", (e) => pageErrors.push(e.message));
  await login(q, "cs2", "Passw0rd!" + s.emp.id);
  if ((await q.getAttribute("html", "lang")) !== "en") { await q.click("header button.lang-btn"); await q.waitForFunction(() => document.documentElement.lang === "en"); }
  await q.goto(`${t.base}/#/me`);
  await q.waitForSelector("#checkin-sites:not([hidden])");
  const r = await q.evaluate(() => ({ text: document.querySelector("#checkin-sites").textContent, buttons: document.querySelectorAll("#checkin-sites button").length,
    sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 }));
  assert.ok(/Sample project site/.test(r.text), r.text); assert.equal(r.buttons, 0, "read-only for the person"); assert.equal(r.sideways, false);
  if (process.env.SHOTS) await q.locator("#checkin-sites").screenshot({ path: `${process.env.SHOTS}/cs-staff-en.png` });
  await c2.close();

  assert.deepEqual(pageErrors, []);
  console.log("e2e own check-in locations: ok");
} finally { await browser.close(); t.stop?.(); }
process.exit(0);
