// End-to-end (Playwright): secure sign-in, phase 1. Admin signs in with the username as before; the Users page shows the
// sign-in ID and password state, sends a set-password link, the e-mail check; the person opens the link, chooses a
// password (show / hide, strength), signs in with the company e-mail and "Remember me"; "Forgot password?" gives the same
// answer; My profile › Security changes the password. Screenshots go to E2E_SHOTS when set. Test data only.
// Run: npm run test:e2e
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson, ADMIN } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const SHOTS = process.env.E2E_SHOTS || null;
const mails = [];
setTransport(async (m) => { mails.push(m); });
const t = await boot({ FAKE_TODAY: "2026-12-19" });
const browser = await chromium.launch();
const shot = async (pg, name) => { if (SHOTS) await pg.screenshot({ path: `${SHOTS}/${name}.png` }); };
try {
  const admin = await adminClient(t.base);
  await admin.put("/api/me/lang", { lang: "en" });
  const sara = await makePerson(t.base, admin, { emp_no: "T-201", name_ar: "سارة التجربة", name_en: "Sara Sample", email: "sara.sample@nama.example", join_date: "2024-01-01" }, "staff");
  await makePerson(t.base, admin, { emp_no: "T-202", name_ar: "بدون بريد", name_en: "Omar Sample", join_date: "2024-01-01" }, "staff");
  t.db.prepare("UPDATE users SET pw_kind='old' WHERE id=?").run(sara.user.id); // like staff on dev before the change
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await ctx.addInitScript(() => { if (!localStorage.getItem("hr_lang")) localStorage.setItem("hr_lang", "en"); });
  const pg = await ctx.newPage(); const errs = []; pg.on("pageerror", (e) => errs.push(e.message));

  // Admin: the username, as before
  await pg.goto(`${t.base}/#/login`); await pg.waitForSelector("#u");
  assert.equal(await pg.getAttribute("#u", "autocomplete"), "username");
  assert.equal(await pg.getAttribute("#p", "autocomplete"), "current-password");
  await shot(pg, "login");
  await pg.fill("#u", ADMIN.username); await pg.fill("#p", "NewAdmin#2026"); await pg.click("button[type=submit]");
  await pg.waitForSelector("header.top");

  // Users: sign-in ID, password state, the e-mail check, a link to Sara
  await pg.goto(`${t.base}/#/users`); await pg.waitForSelector("tr[data-user=t-201]");
  assert.equal(await pg.textContent("tr[data-user=t-201] .login-id"), "sara.sample@nama.example");
  assert.equal(await pg.textContent("tr[data-user=t-202] .login-id"), "T-202");
  assert.equal(await pg.locator("tr[data-user=admin] input[type=checkbox]").count(), 0, "no link for Admin");
  await pg.click("#email-check-btn"); await pg.waitForSelector("#email-check .ec-missing");
  assert.match(await pg.textContent("#email-check .ec-missing"), /T-202/);
  await pg.goBack(); await pg.waitForSelector("tr[data-user=t-201]"); // the check is a page of its own: Back to the list
  await pg.check("tr[data-user=t-201] input[type=checkbox]"); await pg.check("tr[data-user=t-202] input[type=checkbox]");
  mails.length = 0;
  await pg.click("#send-links"); await pg.waitForSelector("#link-results table");
  const res = await pg.textContent("#link-results");
  assert.match(res, /1 sent · 1 not sent/); assert.match(res, /no company e-mail/);
  await shot(pg, "users");
  const link = t.app.ctx.sentLinks.find((l) => l.kind === "set").token;
  assert.equal(mails.length, 1);

  // Sara opens the link (another browser), chooses a password, then signs in with her e-mail and Remember me
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  await ctx2.addInitScript(() => { if (!localStorage.getItem("hr_lang")) localStorage.setItem("hr_lang", "ar"); });
  const p2 = await ctx2.newPage(); p2.on("pageerror", (e) => errs.push(e.message));
  await p2.goto(`${t.base}/#/password-link/${link}`); await p2.waitForSelector("#pn");
  assert.equal(await p2.getAttribute("#pn", "autocomplete"), "new-password");
  await p2.fill("#pn", "short"); assert.equal(await p2.getAttribute(".pw-strength", "data-score"), "0");
  await p2.fill("#pn", "Desert-Rose#2026x"); assert.equal(await p2.getAttribute(".pw-strength", "data-score"), "3");
  await p2.click(".pw-wrap:has(#pn) .pw-eye"); assert.equal(await p2.getAttribute("#pn", "type"), "text");
  await p2.fill("#pf", "Desert-Rose#2026x");
  await shot(p2, "set-password");
  await p2.click("button[type=submit]"); await p2.waitForSelector("#link-done");
  await p2.click("#go-sign-in"); await p2.waitForSelector("#u");
  assert.equal(await p2.inputValue("#u"), "sara.sample@nama.example", "the sign-in ID is filled in");
  await p2.fill("#p", "Desert-Rose#2026x"); await p2.check("#remember"); await p2.click("button[type=submit]");
  await p2.waitForSelector("header.top");
  const kept = await p2.evaluate(() => Object.entries(localStorage).filter(([, v]) => String(v).includes("Desert-Rose")).length);
  assert.equal(kept, 0, "the password is never kept in the browser");
  // the link is used up
  const p3 = await ctx2.newPage(); await p3.goto(`${t.base}/#/password-link/${link}`); await p3.waitForSelector("#link-bad");

  // My profile › Security: change the password
  await p2.goto(`${t.base}/#/me?sec=security`); await p2.waitForSelector(".security-card #pc");
  assert.equal(await p2.textContent("#my-login-id"), "sara.sample@nama.example");
  await p2.fill("#pc", "Desert-Rose#2026x"); await p2.fill("#pn", "sara.sample-2026"); await p2.fill("#pf", "sara.sample-2026");
  await p2.click(".security-card button[type=submit]"); await p2.waitForSelector(".security-card .form-error:not(:empty)");
  await p2.fill("#pn", "Night-Garden#2026"); await p2.fill("#pf", "Night-Garden#2026");
  await shot(p2, "security");
  await p2.click(".security-card button[type=submit]");
  await p2.waitForFunction(() => document.querySelector("#pc") && document.querySelector("#pc").value === "");

  // Forgot password: the same answer for a real and an unknown account
  const p4 = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
  await p4.addInitScript(() => localStorage.setItem("hr_lang", "en"));
  await p4.goto(`${t.base}/#/login`); await p4.waitForSelector("#forgot-link"); await p4.click("#forgot-link");
  await p4.waitForSelector("#fw"); await p4.fill("#fw", "nobody@nama.example"); await p4.click("button[type=submit]");
  const a1 = await (await p4.waitForSelector("#forgot-done")).textContent();
  await p4.goto(`${t.base}/#/login`); await p4.goto(`${t.base}/#/forgot`); await p4.waitForSelector("#fw");
  await p4.fill("#fw", "T-201"); await p4.click("button[type=submit]");
  assert.equal(await (await p4.waitForSelector("#forgot-done")).textContent(), a1);
  await shot(p4, "forgot");
  // wrong password: one plain message
  await p4.goto(`${t.base}/#/login`); await p4.waitForSelector("#u");
  await p4.fill("#u", "T-201"); await p4.fill("#p", "wrong-wrong-1"); await p4.click("button[type=submit]");
  assert.equal(await (await p4.waitForSelector(".form-error:not(:empty)")).textContent(), "Wrong e-mail, staff ID or password");

  assert.deepEqual(errs, []);
  console.log("e2e sign-in: ok");
} finally { await browser.close(); setTransport(null); await t.close(); }
