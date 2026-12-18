// End-to-end (Playwright): laws & regulations watch. Admin (desktop) opens Settings › Laws & regulations, picks the legal
// advisor and presses "Check now": the first comparison raises an alert for an article in conflict. The advisor (phone)
// finds it in Approvals and confirms the conflict; HR writes the impact; the CEO (desktop, dark) sees exactly which setting
// changes and approves — only then does the setting change. No sideways scroll. Fake law site and AI; made-up text.
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { getSetting } from "../server/db.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const KEY = "sk-test-0123456789abcdefWXYZ";
const page = (title, arts) => `<html><body><h1 class="entry-title">${title}</h1><div class="entry-content">
${arts.map(([n, x]) => `<h3>المادة (${n})</h3><p>${x}</p>`).join("\n")}<!--[googlesitekit-end-of-content]--></div></body></html>`;
const lawSrv = http.createServer((req, res) => {
  const html = req.url.includes("l2023053") ? page("قانون تجريبي", [["٧٠", "ساعات العمل ثمان في اليوم."], ["٧١", "يستحق العامل أجراً إضافياً لا يقل عن ٥٠٪ نهاراً."]])
    : page("قانون تجريبي آخر", [["١", "نص تجريبي."]]);
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(html);
});
const ai = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => { body += c; });
  req.on("end", () => {
    const prompt = JSON.parse(body).contents[0].parts[0].text, arts = JSON.parse(prompt.slice(prompt.indexOf("ARTICLES:") + 9));
    const results = arts.map((a) => ({ no: a.no, summary_ar: "الحد الأدنى للأجر الإضافي النهاري ٥٠٪", summary_en: "Daytime overtime at least 50%", effective_date: null,
      conflicts: /٥٠٪/.test(a.text) ? [{ rule_key: "overtime.rate_day", law_requires_ar: "أجر إضافي لا يقل عن ٥٠٪", law_requires_en: "at least 50%", suggested_ar: "رفع المضاعف إلى 1.5", suggested_en: "Raise to 1.5", suggested_value: 1.5 }] : [] }));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ results }) }] } }] }));
  });
});
await Promise.all([new Promise((r) => lawSrv.listen(0, r)), new Promise((r) => ai.listen(0, r))]);
const t = await boot({ FAKE_TODAY: "2026-12-17" });
const lb = `http://127.0.0.1:${lawSrv.address().port}`;
t.app.ctx.lawFetch = (url, o) => fetch(String(url).replace("https://qanoon.om", lb), o);
t.app.ctx.aiBases = { gemini: `http://127.0.0.1:${ai.address().port}/gemini` };
const browser = await chromium.launch();
const pageErrors = [];
const sideways = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const signIn = async (p, u, pw) => { await p.goto(`${t.base}/#/login`); await p.fill("#u", u); await p.fill("#p", pw); await p.click("button[type=submit]"); await p.waitForSelector("header.top"); };
try {
  const admin = await adminClient(t.base);
  const hr = await makePerson(t.base, admin, { emp_no: "LW1", name_ar: "موارد تجريبية", name_en: "Sample HR", join_date: "2022-01-01" }, "hr");
  const ceo = await makePerson(t.base, admin, { emp_no: "LW2", name_ar: "رئيس تجريبي", name_en: "Sample CEO", join_date: "2020-01-01" }, "ceo");
  const adv = await makePerson(t.base, admin, { emp_no: "LW3", name_ar: "مستشار تجريبي", name_en: "Sample Advisor", join_date: "2022-01-01" }, "staff");
  await admin.put("/api/settings/ai", { provider: "gemini", key: KEY });
  assert.equal((await admin.put("/api/settings/ai", { provider: "gemini", enabled: true })).status, 200);

  // ---- Admin, desktop: the tab, the advisor, Check now
  const ac = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const a = await ac.newPage(); a.on("pageerror", (e) => pageErrors.push(e.message));
  await signIn(a, "admin", "NewAdmin#2026");
  await a.goto(`${t.base}/#/settings/law`);
  await a.waitForSelector("#law-sources tr[data-src]");
  assert.equal(await a.locator("#law-sources tr[data-src]").count(), 2, "the two laws to start with");
  // a source's page: ✏️ in the row, Back at the top, no Delete (switched off instead)
  await a.click("#law-sources tr[data-src] [data-act=edit]");
  await a.waitForSelector("#law-sources [data-act=back]");
  assert.equal(await a.locator("#law-sources [data-act=delete]").count(), 0);
  await a.click("#law-sources [data-act=back]");
  await a.waitForSelector("#law-sources tr[data-src]");
  assert.match(await a.textContent("#law-status"), /لم يُفحص بعد/);
  await a.selectOption("select[name=law_advisor]", String(adv.emp.id));
  await a.click("[data-law-act=advisor]");
  await a.waitForFunction(() => document.querySelector("select[name=law_advisor]")?.value !== "");
  await a.click("[data-law-act=check]");
  await a.waitForSelector("#law-alerts .law-row");
  assert.equal(await a.locator("#law-alerts .law-row").count(), 1, "one article in conflict");
  assert.doesNotMatch(await a.textContent("#law-status"), /لم يُفحص بعد/);
  assert.equal(getSetting(t.db, "overtime_rate_day", 1.25), 1.25);
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/law-settings-ar.png`, fullPage: true });
  assert.equal(await sideways(a), false);
  const id = t.db.prepare("SELECT id FROM law_alerts").get().id;

  // ---- the advisor, phone: Approvals → the alert → opinion
  const pc = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await pc.newPage(); p.on("pageerror", (e) => pageErrors.push(e.message));
  await signIn(p, adv.user.username, "Passw0rd!" + adv.emp.id);
  await p.goto(`${t.base}/#/approvals`);
  await p.waitForSelector("[data-apv=law] .law-row");
  assert.equal(await sideways(p), false);
  await p.click("[data-apv=law] .law-row");
  await p.waitForSelector("[data-law=act]");
  assert.match(await p.textContent("[data-law=ai-note]"), /يُؤكد مع المستشار القانوني/);
  assert.match(await p.textContent("[data-law=conflicts]"), /1\.25/);
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/law-alert-advisor-ar.png`, fullPage: true });
  assert.equal(await sideways(p), false);
  await p.fill("textarea[name=law_comment]", "التعارض قائم: المادة تشترط ٥٠٪ على الأقل");
  await p.click("[data-law-step=opinion]");
  await p.waitForFunction(() => !document.querySelector("[data-law=act]"));
  assert.equal(t.db.prepare("SELECT status FROM law_alerts WHERE id=?").get(id).status, "hr");
  await pc.close();

  // ---- HR: the impact
  const hc = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const hp = await hc.newPage(); hp.on("pageerror", (e) => pageErrors.push(e.message));
  await signIn(hp, hr.user.username, "Passw0rd!" + hr.emp.id);
  await hp.goto(`${t.base}/#/law/${id}`);
  await hp.waitForSelector("[data-law=act] textarea[name=law_comment]");
  await hp.fill("textarea[name=law_comment]", "يؤثر على حساب العمل الإضافي النهاري لكل الموظفين");
  await hp.fill("input[name=law_eff]", "2027-01-01");
  await hp.click("[data-law-step=impact]");
  await hp.waitForFunction(() => !document.querySelector("[data-law=act]"));
  await hc.close();

  // ---- the CEO, desktop dark: sees the exact change, approves
  const cc = await browser.newContext({ viewport: { width: 1366, height: 900 }, colorScheme: "dark" });
  const cp = await cc.newPage(); cp.on("pageerror", (e) => pageErrors.push(e.message));
  await signIn(cp, ceo.user.username, "Passw0rd!" + ceo.emp.id);
  await cp.goto(`${t.base}/#/law/${id}`);
  await cp.waitForSelector("[data-law=changes]");
  assert.match(await cp.textContent("[data-law=changes]"), /overtime_rate_day[\s\S]*1\.25[\s\S]*1\.5/);
  assert.equal(await cp.locator("[data-law=steps] li").count(), 2, "the advisor's and HR's steps");
  if (process.env.SHOTS) await cp.screenshot({ path: `${process.env.SHOTS}/law-alert-ceo-dark.png`, fullPage: true });
  await cp.click("[data-law-step=approve]");
  await cp.click("dialog button[type=submit]");
  await cp.waitForFunction(() => !document.querySelector("[data-law=act]"));
  assert.equal(t.db.prepare("SELECT status FROM law_alerts WHERE id=?").get(id).status, "done");
  assert.equal(getSetting(t.db, "overtime_rate_day", 1.25), 1.5);
  assert.equal(await sideways(cp), false);
  await cc.close(); await ac.close();

  assert.deepEqual(pageErrors, []);
  console.log("e2e law watch: ok");
} finally { await browser.close(); lawSrv.close(); ai.close(); }
process.exit(0);
