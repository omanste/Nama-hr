// Laws & regulations watch: sources (link / file), dated versions, the AI's comparison with the company rules (law text and
// policy settings only — never anything about a person), the path legal advisor → HR → CEO, reminders and unreachable
// sources. The law site and the AI are fake local servers here; the law text is made up.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { parseLawHtml, parseLawText, diffArticles, articleNo, policySnapshot, workingDaysBetween, runLawCheck, runLawReminders, weeklyDue } from "../server/law-watch.mjs";
import { getSetting, setSetting } from "../server/db.mjs";

const KEY = "sk-test-0123456789abcdefWXYZ";
const page = (title, arts, notes = "") => `<html><body><h1 class="entry-title">${title}</h1><figure><table><tr><td><strong>معدل لغاية:</strong></td></tr></table></figure>
<div class="entry-content"><p>بعد الاطلاع على <a href="/p/2020/rd2020001/">المرسوم السلطاني رقم ١ / ٢٠٢٠</a></p>
<h3>المادة الأولى</h3><p>يعمل بأحكام القانون المرفق.</p><h3>قانون تجريبي</h3>
${arts.map(([n, t]) => `<h3>المادة (${n})</h3><p>${t}</p>`).join("\n")}
<hr />${notes}<!--[googlesitekit-end-of-content]--></div></body></html>`;
let site = {}, down = false;
const LAW = () => page("قانون تجريبي (معدل)", site.law, `<p><a href="#_ftnref1" name="_ftn1">[1]</a> عدلت بموجب <a href="/p/2027/md2027001/">القرار الوزاري رقم ١ / ٢٠٢٧</a>.</p>`);

let t, admin, hr, ceo, adv, staff, lawSrv, ai, prompts = [];
before(async () => {
  site.law = [["٣٧", "تكون فترة التجربة ثلاثة أشهر."], ["٧٠", "ساعات العمل ثمان في اليوم."], ["٧١", "يستحق العامل أجراً إضافياً لا يقل عن ٢٥٪."]];
  site.md = [["١", "قرار تجريبي بشأن تنظيم ساعات العمل."]];
  lawSrv = http.createServer((req, res) => {
    if (down) { res.writeHead(503); return res.end("down"); }
    const html = req.url.startsWith("/p/2023/l2023053") ? LAW() : req.url.startsWith("/p/2023/rd2023052") ? page("قانون الحماية التجريبي", [["١", "نص تجريبي للحماية الاجتماعية."]])
      : req.url.startsWith("/p/2027/md2027001") ? page("قرار وزاري تجريبي", site.md) : null;
    res.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" }); res.end(html || "nope");
  });
  // the AI: a conflict on article 71 (overtime by day: a setting) and on article 37 (probation: a rule in the code)
  ai = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const prompt = JSON.parse(body).contents[0].parts[0].text;
      prompts.push(prompt);
      const arts = JSON.parse(prompt.slice(prompt.indexOf("ARTICLES:") + 9));
      const results = arts.map((a) => ({ no: a.no, summary_ar: `ملخص ${a.no}`, summary_en: `Summary ${a.no}`, effective_date: null,
        conflicts: a.no === "71" && /٥٠٪/.test(a.text) ? [{ rule_key: "overtime.rate_day", law_requires_en: "at least 50%", suggested_en: "1.5", suggested_value: 1.5 }]
          : /شهرين/.test(a.text) ? [{ rule_key: "contract.probation_months", law_requires_en: "2 months at most", suggested_en: "2 months", suggested_value: 2 },
            { rule_key: "made.up.rule", law_requires_en: "x" }] : [] }));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ results }) }] } }] }));
    });
  });
  await Promise.all([new Promise((r) => lawSrv.listen(0, r)), new Promise((r) => ai.listen(0, r))]);
  t = await boot({ FAKE_TODAY: "2026-12-17" });
  const lb = `http://127.0.0.1:${lawSrv.address().port}`;
  t.app.ctx.lawFetch = (url, o) => fetch(String(url).replace("https://qanoon.om", lb), o);
  t.app.ctx.aiBases = { gemini: `http://127.0.0.1:${ai.address().port}/gemini` };
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-901", name_ar: "موارد تجريبي", name_en: "Test HR", join_date: "2022-01-01" }, "hr");
  ceo = await makePerson(t.base, admin, { emp_no: "NAMA-902", name_ar: "رئيس تجريبي", name_en: "Test CEO", join_date: "2022-01-01", basic_salary: 4321 }, "ceo");
  adv = await makePerson(t.base, admin, { emp_no: "NAMA-903", name_ar: "مستشار تجريبي", name_en: "Test Advisor", join_date: "2022-01-01" }, "staff");
  staff = await makePerson(t.base, admin, { emp_no: "NAMA-904", name_ar: "موظف تجريبي", name_en: "Test Staff", join_date: "2022-01-01" }, "staff");
});
after(async () => { await t.close(); lawSrv.close(); ai.close(); });

test("reading a law page: articles, numbers, decree articles and only the amendment / decision links", () => {
  assert.equal(articleNo("المادة (٢٢٢) مكررا ١"), "222 مكررا 1");
  assert.equal(articleNo("المادة الثالثة"), "إصدار 3");
  assert.equal(articleNo("الباب الأول"), null);
  const r = parseLawHtml(LAW(), "https://qanoon.om/p/2023/l2023053/");
  assert.equal(r.title, "قانون تجريبي (معدل)");
  assert.deepEqual(r.articles.map((a) => a.no), ["إصدار 1", "37", "70", "71"]);
  assert.deepEqual(r.links.map((l) => l.url), ["https://qanoon.om/p/2027/md2027001/"], "the preamble's references are not followed");
  assert.deepEqual(parseLawText("مقدمة\nالمادة (١)\nنص أول\nمادة 2\nنص ثان\nسطر").map((a) => [a.no, a.text]), [["1", "نص أول"], ["2", "نص ثان\nسطر"]]);
  const d = diffArticles([{ no: "1", text: "أ" }, { no: "2", text: "ب" }], [{ no: "1", text: "أ " }, { no: "2", text: "ج" }, { no: "3", text: "د" }]);
  assert.deepEqual(d.map((x) => `${x.kind}:${x.no}`), ["changed:2", "added:3"]);
});

test("the company rules sent to the AI hold no data about any person", () => {
  const s = JSON.stringify(policySnapshot(t.db));
  for (const x of ["NAMA-90", "تجريبي", "Test CEO", "4321"]) assert.ok(!s.includes(x), x);
  const keys = policySnapshot(t.db).map((r) => r.key);
  for (const k of ["leave.hajj", "leave.umrah", "hours.shifts", "overtime.rate_day", "hours.rest_days", "contract.probation_months", "contract.notice_days", "end_of_service", "comp.enabled"]) assert.ok(keys.includes(k), k);
});

test("Admin only manages the sources and the advisor; the two laws are there to start with", async () => {
  const s = (await admin.get("/api/law/sources")).data.sources;
  assert.deepEqual(s.map((x) => x.number), ["53/2023", "52/2023"]);
  for (const c of [hr.c, ceo.c]) { assert.equal((await c.post("/api/law/check", {})).status, 403); assert.equal((await c.put("/api/law/advisor", { employee_id: adv.emp.id })).status, 403); }
  assert.equal((await staff.c.get("/api/law/alerts")).status, 403);
  assert.equal((await admin.put("/api/law/advisor", { employee_id: staff.emp.id + 999 })).status, 400);
  assert.equal((await admin.put("/api/law/advisor", { employee_id: adv.emp.id })).status, 200);
  assert.equal((await adv.c.get("/api/law/alerts")).status, 200, "the advisor reaches the law alerts");
  assert.equal((await adv.c.get("/api/law/sources")).status, 403, "…and not the settings");
  assert.equal((await adv.c.get("/api/employees")).status, 403, "…nor anyone's data");
});

test("first check with AI off: baselines saved, the decision linked from the page is followed, one alert per source to review", async () => {
  const r = await admin.post("/api/law/check", {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const src = (await admin.get("/api/law/sources")).data.sources;
  assert.equal(src.length, 3);
  const md = src.find((x) => x.url.endsWith("/md2027001/"));
  assert.equal(md.doc_type, "decision"); assert.ok(md.parent_id);
  assert.ok(src.every((x) => x.versions.length === 1 && x.versions[0].baseline));
  const al = (await admin.get("/api/law/alerts")).data.alerts;
  assert.equal(al.length, 3); assert.ok(al.every((a) => a.kind === "summary" && !a.ai_available && a.status === "advisor"));
  assert.ok((await admin.get("/api/law/status")).data.last_check);
  // nothing changed: a second check adds nothing
  await admin.post("/api/law/check", {});
  assert.equal((await admin.get("/api/law/alerts")).data.alerts.length, 3);
  // close those three (HR ignores, with a reason) to keep the next tests clear
  for (const a of al) {
    assert.equal((await adv.c.post(`/api/law/alerts/${a.id}/step`, { action: "no_conflict", comment: "لا تعارض" })).status, 200);
    assert.equal((await hr.c.post(`/api/law/alerts/${a.id}/step`, { action: "ignore" })).status, 400, "a reason is required");
    assert.equal((await hr.c.post(`/api/law/alerts/${a.id}/step`, { action: "ignore", comment: "خط الأساس فقط" })).data.alert.status, "ignored");
  }
});

test("a changed article: new version, AI compares it with the rules, alert to Admin, HR, CEO and the advisor", async () => {
  await admin.put("/api/settings/ai", { provider: "gemini", key: KEY });
  assert.equal((await admin.put("/api/settings/ai", { provider: "gemini", enabled: true })).status, 200);
  site.law[2][1] = "يستحق العامل أجراً إضافياً لا يقل عن ٥٠٪.";
  site.law.push(["٧٢", "مادة جديدة تجريبية."]);
  prompts = [];
  const r = await admin.post("/api/law/check", {});
  assert.equal(r.data.results.find((x) => x.alerts.length).alerts.length, 2, "the changed and the new article");
  assert.ok(prompts.length >= 1);
  for (const x of ["NAMA-90", "Test", "تجريبي (", "4321", "موارد تجريبي"]) assert.ok(!prompts.join("").includes(x), `no person's data in the AI request: ${x}`);
  const al = (await admin.get("/api/law/alerts")).data.alerts.filter((a) => a.status === "advisor");
  const a71 = al.find((a) => a.article_no === "71"), a72 = al.find((a) => a.article_no === "72");
  assert.equal(a71.kind, "changed"); assert.equal(a71.conflicts, 1); assert.equal(a72.kind, "added"); assert.equal(a72.conflicts, 0);
  const full = (await adv.c.get(`/api/law/alerts/${a71.id}`)).data.alert;
  assert.match(full.old_text, /٢٥٪/); assert.match(full.article_text, /٥٠٪/);
  assert.deepEqual(full.ai.conflicts[0].target, { setting: "overtime_rate_day", value: 1.5 });
  assert.equal(full.ai.conflicts[0].current, 1.25);
  assert.ok(full.mine);
  const n = t.db.prepare("SELECT user_id FROM notifications WHERE link='#/law' AND created_at>=?").all(new Date(Date.now() - 60e3).toISOString()).map((x) => x.user_id);
  for (const p of [hr, ceo, adv]) assert.ok(n.includes(p.user.id), p.emp.name_en); // two alerts: one notice, to the list
  const v = (await admin.get("/api/law/sources")).data.sources.find((s) => s.number === "53/2023").versions;
  assert.equal(v.length, 2); assert.equal(v[0].baseline, false);
});

test("the path: advisor → HR → CEO; approving applies the setting (audited); nothing changes before", async () => {
  const a = (await admin.get("/api/law/alerts")).data.alerts.find((x) => x.article_no === "71" && x.status === "advisor");
  const step = (c, b) => c.post(`/api/law/alerts/${a.id}/step`, b);
  assert.equal((await step(hr.c, { action: "impact", comment: "x" })).status, 403, "not HR's step yet");
  assert.equal((await step(ceo.c, { action: "approve" })).status, 403);
  assert.equal((await step(adv.c, { action: "opinion" })).status, 400, "an opinion is required");
  const f = await adv.c.upload("/api/law/files?name=opinion.pdf", Buffer.from("%PDF-1.4 test"), "application/pdf");
  assert.equal(f.status, 201);
  assert.equal((await step(adv.c, { action: "opinion", comment: "التعارض قائم: الحد الأدنى ٥٠٪", file_id: f.data.file.id })).data.alert.status, "hr");
  assert.equal((await step(hr.c, { action: "impact", comment: "يؤثر على حساب الإضافي", effective_date: "2027-01-01", changes: [{ setting: "overtime_rate_day", value: 1.1 }] })).status, 400, "below the law's minimum");
  let r = await step(hr.c, { action: "impact", comment: "يؤثر على حساب الإضافي", proposed_text: "رفع المضاعف", effective_date: "2027-01-01" });
  assert.equal(r.data.alert.status, "ceo");
  assert.equal(r.data.alert.effective_date, "2027-01-01");
  assert.equal(getSetting(t.db, "overtime_rate_day", 1.25), 1.25, "nothing changed before the CEO's approval");
  // the CEO returns it once, HR sends it again
  assert.equal((await step(ceo.c, { action: "return" })).status, 400);
  assert.equal((await step(ceo.c, { action: "return", comment: "وضح الأثر" })).data.alert.status, "hr");
  r = await step(hr.c, { action: "impact", comment: "الأثر: كل العمل الإضافي النهاري", effective_date: "2027-01-01" });
  const view = (await ceo.c.get(`/api/law/alerts/${a.id}`)).data.alert;
  assert.deepEqual(view.changes, [{ setting: "overtime_rate_day", value: 1.5, from: 1.25 }], "the CEO sees exactly which setting changes");
  assert.equal(view.steps.filter((s) => s.step === "advisor")[0].file_name, "opinion.pdf");
  r = await step(ceo.c, { action: "approve", comment: "موافق" });
  assert.equal(r.data.alert.status, "done");
  assert.equal(getSetting(t.db, "overtime_rate_day", 1.25), 1.5);
  const au = t.db.prepare("SELECT * FROM audit_log WHERE action='law.apply'").get();
  assert.equal(JSON.parse(au.before).overtime_rate_day, 1.25); assert.equal(JSON.parse(au.after).overtime_rate_day, 1.5);
  assert.equal((await step(ceo.c, { action: "approve" })).status, 409, "closed");
});

test("a rule in the code: approved → needs a system update, Admin gets the order text, then Done", async () => {
  site.law[0][1] = "تكون فترة التجربة شهرين.";
  await admin.post("/api/law/check", {});
  const a = (await admin.get("/api/law/alerts")).data.alerts.find((x) => x.article_no === "37");
  const full = (await admin.get(`/api/law/alerts/${a.id}`)).data.alert;
  assert.equal(full.ai.conflicts.length, 1, "a rule the portal doesn't have is dropped");
  assert.equal(full.ai.conflicts[0].code_rule, true); assert.match(full.ai.conflicts[0].order_text, /contract\.probation_months/);
  await adv.c.post(`/api/law/alerts/${a.id}/step`, { action: "opinion", comment: "قائم" });
  await hr.c.post(`/api/law/alerts/${a.id}/step`, { action: "impact", comment: "العقود الجديدة" });
  const r = await ceo.c.post(`/api/law/alerts/${a.id}/step`, { action: "approve" });
  assert.equal(r.data.alert.status, "needs_update");
  assert.ok(t.db.prepare("SELECT 1 FROM notifications n JOIN users u ON u.id=n.user_id WHERE u.role='admin' AND n.link=? AND n.action=1").get(`#/law/${a.id}`));
  assert.equal((await hr.c.post(`/api/law/alerts/${a.id}/step`, { action: "done" })).status, 403);
  assert.equal((await admin.post(`/api/law/alerts/${a.id}/step`, { action: "done", comment: "تم التحديث" })).data.alert.status, "done");
});

test("advisor on leave: HR takes the step and the advisor is told; HR can return to the advisor; CEO rejects with a reason", async () => {
  const a = (await admin.get("/api/law/alerts")).data.alerts.find((x) => x.article_no === "72");
  assert.equal((await hr.c.post(`/api/law/alerts/${a.id}/step`, { action: "opinion", comment: "x" })).status, 403);
  t.db.prepare("INSERT INTO leave_requests(employee_id,type,start_date,end_date,minutes,status,created_at) VALUES(?,?,?,?,?,?,?)").run(adv.emp.id, "annual", "2026-12-16", "2026-12-20", 3 * 480, "approved", "2026-12-01T00:00:00Z");
  assert.ok((await hr.c.get(`/api/law/alerts/${a.id}`)).data.alert.as_hr_for_advisor);
  assert.equal((await hr.c.post(`/api/law/alerts/${a.id}/step`, { action: "no_conflict", comment: "لا تعارض" })).data.alert.status, "hr");
  assert.ok(t.db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND title_en LIKE 'HR took%'").get(adv.user.id));
  assert.equal((await hr.c.post(`/api/law/alerts/${a.id}/step`, { action: "return", comment: "يحتاج رأي المستشار" })).data.alert.status, "advisor");
  t.db.prepare("DELETE FROM leave_requests WHERE employee_id=?").run(adv.emp.id);
  await adv.c.post(`/api/law/alerts/${a.id}/step`, { action: "no_conflict", comment: "لا تعارض" });
  await hr.c.post(`/api/law/alerts/${a.id}/step`, { action: "impact", comment: "لا أثر" });
  assert.equal((await ceo.c.post(`/api/law/alerts/${a.id}/step`, { action: "reject" })).status, 400);
  const r = (await ceo.c.post(`/api/law/alerts/${a.id}/step`, { action: "reject", comment: "غير منطبق" })).data.alert;
  assert.equal(r.status, "rejected");
  assert.deepEqual(r.steps.map((s) => s.action), ["no_conflict", "return", "no_conflict", "impact", "reject"]);
});

test("an uploaded file: a new source compared once; a newer version shows what changed", async () => {
  const docx = (await import("../server/docx.mjs"));
  const word = makeDocx(["قرار تجريبي", "المادة (١)", "يمنح العامل يوم راحة.", "المادة (٢)", "تكون فترة التجربة شهرين."]);
  assert.deepEqual(docx.fixedText(word).filter(Boolean).slice(0, 2), ["قرار تجريبي", "المادة (١)"]);
  assert.equal((await admin.upload("/api/law/sources/file?name=x", Buffer.from("x"), "text/plain")).status, 415);
  const q = new URLSearchParams({ name: "قرار تجريبي", doc_type: "decision", number: "9/2027", issued_date: "2027-01-02" });
  let r = await admin.upload(`/api/law/sources/file?${q}`, word, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.articles, 2);
  const a = (await admin.get(`/api/law/alerts/${r.data.alerts[0]}`)).data.alert;
  assert.equal(a.kind, "upload"); assert.equal(a.article_no, "2"); assert.equal(r.data.alerts.length, 1, "only the article in conflict");
  r = await admin.upload(`/api/law/sources/${r.data.source.id}/upload`, makeDocx(["المادة (١)", "يمنح العامل يومي راحة.", "المادة (٢)", "تكون فترة التجربة شهرين."]), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(r.data.changed, true); assert.equal(r.data.alerts.length, 1);
  assert.equal((await admin.get(`/api/law/alerts/${r.data.alerts[0]}`)).data.alert.kind, "changed");
});

test("a source not reachable 2 weekly checks in a row alerts Admin once", async () => {
  down = true;
  await runLawCheck(t.app.ctx, { scheduled: true });
  assert.ok(!t.db.prepare("SELECT 1 FROM notifications WHERE title_en LIKE 'A law source can%'").get());
  await runLawCheck(t.app.ctx, { scheduled: true });
  await runLawCheck(t.app.ctx, { scheduled: true });
  const n = t.db.prepare("SELECT DISTINCT n.user_id, u.role FROM notifications n JOIN users u ON u.id=n.user_id WHERE n.title_en LIKE 'A law source can%' AND n.body_en LIKE '%Labour%'").all();
  assert.deepEqual(n.map((x) => x.role), ["admin"]);
  assert.equal(t.db.prepare("SELECT count(*) c FROM notifications WHERE title_en LIKE 'A law source can%' AND body_en LIKE '%Labour%'").get().c, 1);
  assert.ok((await admin.get("/api/law/status")).data.unreachable.length >= 1);
  down = false;
  await runLawCheck(t.app.ctx, { scheduled: true });
  assert.equal((await admin.get("/api/law/status")).data.unreachable.length, 0);
});

test("reminder after more than 3 working days (Fri/Sat and holidays don't count), then every 3 working days; weekly check due on Sunday", () => {
  assert.equal(workingDaysBetween(t.db, "2026-12-17", "2026-12-22"), 3, "Thu → Tue: Sun, Mon, Tue");
  const id = t.db.prepare("INSERT INTO law_alerts(source_id,kind,status,holder_since,created_at) VALUES(1,'added','hr','2026-12-17',?)").run(new Date().toISOString()).lastInsertRowid;
  assert.equal(runLawReminders(t.app.ctx, "2026-12-22"), 0);
  assert.ok(runLawReminders(t.app.ctx, "2026-12-23") >= 1);
  assert.ok(t.db.prepare("SELECT 1 FROM notifications WHERE link=? AND title_en LIKE 'Reminder%'").get(`#/law/${id}`));
  assert.equal(runLawReminders(t.app.ctx, "2026-12-24"), 0, "not again the next day");
  setSetting(t.db, "law_last_weekly", "2026-12-13");
  assert.equal(weeklyDue(t.db, "2026-12-17"), false);
  assert.equal(weeklyDue(t.db, "2026-12-20"), true);
  assert.equal(weeklyDue(t.db, "2026-12-22"), true, "a missed Sunday runs the next day");
  setSetting(t.db, "law_last_weekly", "2026-12-20");
  assert.equal(weeklyDue(t.db, "2026-12-22"), false);
});

// a minimal Word file (stored zip) with one paragraph per line — made-up text
function makeDocx(lines) {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${lines.map((l) => `<w:p><w:r><w:t>${l}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`;
  const files = [["[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`], ["word/document.xml", xml]];
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const parts = [], central = []; let off = 0;
  for (const [name, text] of files) {
    const data = Buffer.from(text), nm = Buffer.from(name), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc(data), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc(data), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nm, data); central.push(c, nm); off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}
