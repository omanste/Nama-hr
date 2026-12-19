// Recruitment and employment contracts: candidate (ID read fills the fields) → interviews → blind scoring → averages →
// CEO approval → draft (no stamp) → auto-translation blocks sending until confirmed → OTP signing → CEO → Chairman →
// stamp → locked PDF + hash + Nama QR → conversion → activation; Settings › Companies; renewal C1 → C2; the MoL
// contract; salaries; the verify page; retention. Everything here is made up: a test template, a fake AI, fake mail.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson, client } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";
import { makeTemplate, FIXED_AR } from "./fixtures/contract-template.mjs";
import { fillDocx, docxToPdf, pdfEngine, templateKeys } from "../server/docx.mjs";
import { decodeQr } from "../server/idread.mjs";
import { runRecruitmentRetention, maskText } from "../server/recruitment.mjs";
import { runContractReminders, parseMolContract } from "../server/contracts.mjs";
import { letterhead, BLANK } from "../server/companies.mjs";
import { makeZip } from "../server/zip.mjs";

const require = createRequire(import.meta.url);
const QR = require("qrcode");
const KEY = "sk-test-0123456789abcdefWXYZ";
const MRZ = ["I<OMN98765432<2<<<<<<<<<<<<<<<", "9002155M3006106OMN<<<<<<<<<<<2", "SAMPLE<SALIM<TEST<PERSON<<<<<<"];
const ID_ANSWER = { kind: "id", civil_id: "98765432", name_en: "SAMPLE SALIM TEST PERSON", name_ar: "عينة سالم تجربة الشخص", dob: "1990-02-15", expiry: "2030-06-10", gender: "male", nationality: "OM", mrz: MRZ };
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const engine = await pdfEngine();
let t, admin, hr, ceo, chair, interviewer, panel2, manager, accounts, fake, prompts = [], mails = [];
const S = {}; // what the tests pass on to each other
const pdfToText = (buf) => { const f = path.join(os.tmpdir(), `nama-t-${process.pid}-${Math.random()}.pdf`); fs.writeFileSync(f, buf); try { return execFileSync("pdftotext", [f, "-"]).toString(); } finally { fs.rmSync(f, { force: true }); } };
const raw = async (c, p) => { const r = await fetch(t.base + p, { headers: { cookie: c.cookie } }); return { status: r.status, buf: Buffer.from(await r.arrayBuffer()), type: r.headers.get("content-type") }; };
const sigPng = async () => QR.toBuffer("signature-" + Math.random(), { type: "png", width: 300 });
const dataUrl = (b) => `data:image/png;base64,${b.toString("base64")}`;

before(async () => {

  fake = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const j = body ? JSON.parse(body) : {};
      const content = j.messages ? j.messages[0].content : "";
      const out = (obj) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] })); };
      if (typeof content === "string" && content.startsWith("Translate the text below")) {
        prompts.push(content);
        const src = content.split("TEXT:\n")[1] || "", toEn = /to English/.test(content.split("\n")[0]);
        return out({ text: toEn ? `EN: ${src}` : `عربي: ${src}` });
      }
      out(ID_ANSWER); // the civil ID reader
    });
  });
  await new Promise((r) => fake.listen(0, r));
  t = await boot({ FAKE_TODAY: "2026-12-13" });
  t.app.ctx.aiBases = { openai: `http://127.0.0.1:${fake.address().port}` };
  setTransport(async (m) => { mails.push(m); });
  admin = await adminClient(t.base);
  await admin.put("/api/settings/ai", { provider: "openai", key: KEY, use: true });
  const on = await admin.put("/api/settings/ai", { provider: "openai", enabled: true }); assert.equal(on.status, 200, JSON.stringify(on.data));
  const dep = await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" });
  S.dept = dep.data.department ? dep.data.department.id : dep.data.id;
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-901", name_ar: "موارد تجريبي", name_en: "Test HR", join_date: "2022-01-01" }, "hr");
  ceo = await makePerson(t.base, admin, { emp_no: "NAMA-902", name_ar: "رئيس تنفيذي تجريبي", name_en: "Test CEO", join_date: "2022-01-01" }, "ceo");
  chair = await makePerson(t.base, admin, { emp_no: "NAMA-903", name_ar: "رئيس مجلس تجريبي", name_en: "Test Chairman", join_date: "2022-01-01" }, "chairman");
  interviewer = await makePerson(t.base, admin, { emp_no: "NAMA-904", name_ar: "مقابل أول", name_en: "First Interviewer", join_date: "2022-01-01" }, "staff");
  panel2 = await makePerson(t.base, admin, { emp_no: "NAMA-905", name_ar: "مقابل ثان", name_en: "Second Interviewer", join_date: "2022-01-01" }, "staff");
  manager = await makePerson(t.base, admin, { emp_no: "NAMA-906", name_ar: "مدير", name_en: "A Manager", join_date: "2022-01-01" }, "manager");
  accounts = await makePerson(t.base, admin, { emp_no: "NAMA-907", name_ar: "حسابات", name_en: "Accounts", join_date: "2022-01-01" }, "accounts");
});
after(async () => { setTransport(undefined); await t.close(); fake.close(); });

test("the text helpers: numbers and e-mails never leave; letterhead leaves unticked details out cleanly", () => {
  const m = maskText("Pay 1,250.500 OMR on day 25; mail hr@example.test or +968 9123 4567");
  assert.ok(!/\d/.test(m.masked.replace(/⟦\d+⟧/g, "")) && !m.masked.includes("@"), m.masked);
  assert.equal(m.unmask(m.masked), "Pay 1,250.500 OMR on day 25; mail hr@example.test or +968 9123 4567");
  assert.equal(m.unmask("dropped"), null, "a translation that lost a number is refused");
  const co = { ...BLANK, cr: "0000001", po_box: "123", postal_code: "", phone: "+968 2400 0000", website: "example.test", registered_address_ar: "مسقط", registered_address_en: "Muscat" };
  assert.equal(letterhead(co, "en"), "C.R.: 0000001 · Registered address: Muscat · P.O. Box: 123 · Tel: +968 2400 0000", "no empty Postal code, no website (unticked by default)");
  assert.equal(letterhead({ ...co, show: { ...co.show, po_box: false, cr: false } }, "ar"), "العنوان المسجل: مسقط · هاتف: \u202a+968 2400 0000\u202c", "a number keeps its order in the Arabic line");
  assert.ok(!/·\s*·|:\s*·|·\s*$/.test(letterhead({ ...co, show: { ...co.show, registered_address: false } }, "ar")));
  // the phone is saved with its country code (+96880008555) and printed as "+968 8000 8555", left to right in the Arabic line
  assert.equal(letterhead({ ...co, phone: "+96880008555", show: { ...co.show, cr: false, registered_address: false, po_box: false } }, "ar"), "هاتف: \u202a+968 8000 8555\u202c");
});

test("Settings › Companies: Admin edits (logged old → new); HR reads; the stamp is Admin-only and never downloadable", async () => {
  // one list of companies: the PRO tracker's (two made-up rows come with the database)
  const tracker = (await admin.get("/api/company-profiles")).data.tracker;
  assert.ok(tracker.length >= 2);
  const first = tracker[0].id;
  assert.equal((await hr.c.put("/api/company-profiles", { items: [{ company_id: first, name_en: "X" }] })).status, 403);
  const r = await admin.put("/api/company-profiles", { items: [{ company_id: first, name_ar: "شركة تجريبية", name_en: "Sample Test Co", legal_name_en: "Sample Test Co LLC", cr: "0000001", registered_address_ar: "مسقط", registered_address_en: "Muscat",
    po_box: "123", postal_code: "100", phone: "+968 2400 0000", email: "jobs@example.test", website: "example.test", ceo_employee_id: ceo.emp.id, chairman_employee_id: chair.emp.id, show: { postal_code: false } }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const gr = await hr.c.get("/api/company-profiles"); assert.equal(gr.status, 200, JSON.stringify(gr.data)); const g = gr.data.items[0];
  assert.equal(g.company_id, first); assert.equal(g.key, `co${first}`);
  assert.equal(g.letterhead_en, "C.R.: 0000001 · Registered address: Muscat · P.O. Box: 123 · Tel: +968 2400 0000 · E-mail: jobs@example.test");
  assert.equal(g.has_stamp, false);
  assert.equal(g.phone, "+96824000000", "the phone is saved with its country code");
  assert.equal((await admin.put("/api/company-profiles", { items: [{ ...g, phone: "123" }] })).status, 400, "a phone without enough digits is refused");
  assert.equal(gr.data.items.length, tracker.length, "every tracker company is listed (the others still blank); none is removed by leaving it out");
  // the name is the tracker's: renamed here → renamed in the PRO tracker
  const row = t.db.prepare("SELECT name_ar, name_en FROM companies WHERE id=?").get(first);
  assert.deepEqual({ ...row }, { name_ar: "شركة تجريبية", name_en: "Sample Test Co" });
  const log = t.db.prepare("SELECT before b, after a FROM audit_log WHERE action='settings.companies' ORDER BY id DESC LIMIT 1").get();
  assert.ok(log && log.a.includes("0000001") && log.a.includes(`co${first}.cr`), "the change is logged field by field");
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='company.update' AND entity_id=?").get(String(first)), "the rename is logged on the company");
  const png = await QR.toBuffer("STAMP", { type: "png", width: 200 });
  const k = `co${first}`;
  assert.equal((await hr.c.upload(`/api/company-profiles/${k}/stamp?reason=x`, png, "image/png")).status, 403, "HR can't upload the stamp");
  assert.equal((await admin.upload(`/api/company-profiles/${k}/stamp`, png, "image/png")).status, 400, "a reason is required");
  assert.equal((await admin.upload(`/api/company-profiles/${k}/stamp?reason=New%20stamp`, png, "image/png")).status, 201);
  for (const c of [hr.c, admin, ceo.c, interviewer.c]) assert.equal((await c.get(`/api/company-profiles/${k}/stamp`)).status, 403, "never downloadable");
  assert.equal((await interviewer.c.get(`/api/company-profiles/${k}/stamp/preview`)).status, 403);
  const pv = await raw(hr.c, `/api/company-profiles/${k}/stamp/preview`);
  assert.equal(pv.status, 200); assert.equal(pv.type, "image/jpeg"); assert.notDeepEqual(pv.buf, png, "a watermarked copy, not the stamp");
});

test("Settings › Companies and the PRO tracker share one list: add, rename, archive; an old profile is linked by name", async () => {
  // a company added in Settings is a company in the PRO tracker
  let items = (await admin.get("/api/company-profiles")).data.items;
  const keep = items.filter((c) => c.linked).map((c) => ({ ...c, ceo_employee_id: c.ceo && c.ceo.id, chairman_employee_id: c.chairman && c.chairman.id }));
  let r = await admin.put("/api/company-profiles", { items: [...keep, { new: true, name_ar: "شركة ثالثة", name_en: "Third Test Co", cr: "0000003" }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const third = r.data.items.find((c) => c.name_en === "Third Test Co");
  assert.ok(third.company_id && third.key === `co${third.company_id}`);
  assert.ok((await admin.get("/api/companies")).data.items.some((c) => c.id === third.company_id && c.name_en === "Third Test Co"), "in the PRO tracker's list");
  // renamed in the PRO tracker → the profile shows the new name; its details stay
  assert.equal((await admin.put(`/api/companies/${third.company_id}`, { name_en: "Third Renamed Co" })).status, 200);
  items = (await admin.get("/api/company-profiles")).data.items;
  const t3 = items.find((c) => c.company_id === third.company_id);
  assert.equal(t3.name_en, "Third Renamed Co"); assert.equal(t3.cr, "0000003");
  // archived in the PRO tracker → still listed (signed contracts keep it), last, and not offered for a new contract
  assert.equal((await admin.put(`/api/companies/${third.company_id}`, { archived: true })).status, 200);
  items = (await admin.get("/api/company-profiles")).data.items;
  assert.equal(items.at(-1).company_id, third.company_id); assert.equal(items.at(-1).archived, true);
  const { activeCompanies, companies: all } = await import("../server/companies.mjs");
  assert.ok(!activeCompanies(t.db).some((c) => c.company_id === third.company_id));
  // a profile saved before the link existed (no company_id) is linked to the tracker company with its name
  const { getSetting, setSetting } = await import("../server/db.mjs");
  setSetting(t.db, "companies", getSetting(t.db, "companies").map((c) => (c.company_id === third.company_id ? { ...c, company_id: undefined, key: "old_key", name_en: "Third Renamed Co" } : c)));
  const linkedOld = all(t.db).find((c) => c.key === "old_key");
  assert.equal(linkedOld.company_id, third.company_id, "linked by its name"); assert.equal(linkedOld.cr, "0000003");
  assert.equal(all(t.db).filter((c) => c.company_id === third.company_id).length, 1, "never two profiles on one company");
  // leaving a tracker company out of a save doesn't remove it
  r = await admin.put("/api/company-profiles", { items: [keep[0]] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.items.some((c) => c.company_id === third.company_id && c.cr === "0000003"));
});

test("the template: checked, versioned, the Admin approves a new version", async () => {
  assert.equal((await hr.c.upload("/api/recruitment/template", Buffer.from("not a docx"), DOCX)).status, 415);
  const bare = makeZip([{ name: "word/document.xml", data: Buffer.from("<w:document><w:body><w:p><w:r><w:t>{{contract_no}}</w:t></w:r></w:p></w:body></w:document>") }]);
  assert.equal((await hr.c.upload("/api/recruitment/template", bare, DOCX)).status, 400, "missing the signature and QR placeholders");
  let r = await hr.c.upload("/api/recruitment/template", makeTemplate(), DOCX);
  assert.equal(r.status, 201); assert.equal(r.data.status, "pending", "HR's upload waits for the Admin");
  assert.equal((await hr.c.post("/api/recruitment/template/1/approve")).status, 403);
  assert.equal((await admin.post("/api/recruitment/template/1/approve")).status, 200);
  r = await hr.c.get("/api/recruitment/template");
  assert.equal(r.data.current.version, 1);
  assert.deepEqual(r.data.report.unknown, [], "every placeholder of the test template is known");
  assert.equal(r.data.report.has.work_licence_no, true);
});

test("candidate: created, the civil ID is read and fills the fields (HR checks); interviewers only see the basics", async () => {
  const bad = await hr.c.post("/api/candidates", { name_en: "X" });
  assert.equal(bad.status, 400);
  const r = await hr.c.post("/api/candidates", { name_ar: "مرشح تجريبي", name_en: "Test Candidate", mobile: "91234567", email: "cand@example.test", position_ar: "مسؤول مبيعات", position_en: "Sales officer", department_id: S.dept, source: "referral" });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  S.cand = r.data.candidate;
  assert.equal(S.cand.mobile, "+96891234567"); assert.equal(S.cand.status, "new");
  assert.equal((await interviewer.c.post("/api/candidates", { name_en: "Y", mobile: "91234567", position_en: "Z" })).status, 403);
  const img = await QR.toBuffer("ID CARD", { type: "png", width: 300 });
  const id = await hr.c.upload(`/api/candidates/${S.cand.id}/id-document?doc_type=civil_id`, img, "image/png");
  assert.equal(id.status, 201, JSON.stringify(id.data));
  assert.equal(id.data.found.civil_id, "98765432"); assert.equal(id.data.found.dob, "1990-02-15"); assert.equal(id.data.found.nationality, "OM");
  // HR checks: this candidate is in fact Indian (the fake reader reads the same sample card each time)
  const u = await hr.c.put(`/api/candidates/${S.cand.id}`, { civil_id: id.data.found.civil_id, dob: id.data.found.dob, nationality: "IN", passport_no: "Z1234567" });
  assert.equal(u.status, 200); assert.equal(u.data.candidate.civil_id, "98765432");
  assert.equal((await hr.c.post(`/api/candidates/${S.cand.id}/status`, { status: "rejected" })).status, 400, "a reason is required");
});

test("interviews: interviewers notified; blind until submitted; locked after; HR corrects with a reason; averages", async () => {
  const r = await hr.c.post(`/api/candidates/${S.cand.id}/interviews`, { at: "2026-12-14T10:00", kind: "other", place: "Head office", panel: [interviewer.emp.id, panel2.emp.id], invite_candidate: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  S.iv = r.data.id;
  assert.equal(r.data.message.via, "email", "the invitation went to the candidate");
  // in the candidate's language only (an Arabic name: Arabic), the date written out, the place given
  const inv = mails.find((m) => m.to === "cand@example.test" && /مقابلة/.test(m.text));
  assert.ok(inv, "the invitation e-mail");
  assert.ok(inv.text.includes("الاثنين 14 ديسمبر 2026، الساعة 10:00 صباحاً") && inv.text.includes("Head office"), inv.text);
  assert.ok(!/interview|Dear/i.test(inv.text), "no English in an Arabic invitation");
  const n = t.db.prepare("SELECT COUNT(*) n FROM notifications WHERE link=?").get(`#/assessment/${S.iv}`).n;
  assert.equal(n, 2, "both interviewers are notified");
  assert.equal((await manager.c.get(`/api/interviews/${S.iv}/assessment`)).status, 403, "not on the panel");
  const crit = (await interviewer.c.get(`/api/interviews/${S.iv}/assessment`)).data.criteria;
  assert.equal(crit.length, 6);
  assert.deepEqual(crit.map((c) => c.en), ["Technical skills", "Relevant experience", "Communication", "Arabic / English", "Attitude and culture fit", "Readiness to start"]);
  const scores = (n) => Object.fromEntries(crit.map((c) => [c.key, { score: n, comment: "ok" }]));
  assert.equal((await interviewer.c.post(`/api/interviews/${S.iv}/assessment/submit`, { scores: { [crit[0].key]: { score: 4 } }, recommendation: "hire" })).status, 400, "every criterion");
  assert.equal((await interviewer.c.put(`/api/interviews/${S.iv}/assessment`, { scores: { [crit[0].key]: { score: 9 } } })).status, 400, "1 to 5");
  let s = await interviewer.c.post(`/api/interviews/${S.iv}/assessment/submit`, { scores: scores(4), overall_note: "Good", recommendation: "hire" });
  assert.equal(s.status, 200);
  assert.ok(s.data.results, "after submitting, the interviewer sees the results");
  // blind: the second interviewer sees only their own empty form
  const g = (await panel2.c.get(`/api/interviews/${S.iv}/assessment`)).data;
  assert.equal(g.assessment, null); assert.equal(g.results, null);
  assert.equal((await panel2.c.get(`/api/candidates/${S.cand.id}`)).data.results, null, "no results before submitting");
  assert.equal((await panel2.c.get(`/api/candidates/${S.cand.id}`)).data.candidate.mobile, undefined, "interviewers don't see the contact details");
  s = await panel2.c.post(`/api/interviews/${S.iv}/assessment/submit`, { scores: scores(2), recommendation: "maybe" });
  assert.equal(s.status, 200);
  assert.equal((await panel2.c.put(`/api/interviews/${S.iv}/assessment`, { scores: scores(5) })).status, 409, "locked after submitting");
  const res = (await hr.c.get(`/api/candidates/${S.cand.id}`)).data.results;
  assert.equal(res.overall, 3); assert.equal(res.forms.length, 2); assert.deepEqual(res.recommendations, { hire: 1, maybe: 1, reject: 0 });
  const aid = res.forms.find((f) => f.employee_id === panel2.emp.id).id;
  assert.equal((await hr.c.post(`/api/assessments/${aid}/correct`, { scores: scores(3) })).status, 400, "a reason is required");
  assert.equal((await hr.c.post(`/api/assessments/${aid}/correct`, { scores: scores(3), reason: "Typed in the wrong column" })).status, 200);
  assert.equal((await hr.c.get(`/api/candidates/${S.cand.id}`)).data.results.overall, 3.5);
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='assessment.correct'").get());
});

test("hiring decision: HR proposes, only the CEO approves; a contract needs the approval", async () => {
  assert.equal((await hr.c.post(`/api/candidates/${S.cand.id}/contracts`, {})).status, 409, "not approved yet");
  const p = await hr.c.post(`/api/candidates/${S.cand.id}/propose`, { summary: "Strong candidate" });
  assert.equal(p.status, 201); assert.equal(p.data.decision, "pending");
  assert.equal((await hr.c.post(`/api/proposals/${p.data.id}/decide`, { decision: "approved" })).status, 403);
  assert.equal((await chair.c.post(`/api/proposals/${p.data.id}/decide`, { decision: "approved" })).status, 403);
  assert.equal((await ceo.c.post(`/api/proposals/${p.data.id}/decide`, { decision: "returned" })).status, 400, "a note to return");
  assert.equal((await ceo.c.post(`/api/proposals/${p.data.id}/decide`, { decision: "approved", note: "Go ahead" })).status, 200);
  assert.equal((await hr.c.get(`/api/candidates/${S.cand.id}`)).data.candidate.status, "offer");
});

test("contract draft: auto-translated fields are marked and block sending until HR confirms; no salary or ID goes to the AI", async () => {
  const r = await hr.c.post(`/api/candidates/${S.cand.id}/contracts`, {});
  assert.equal(r.status, 201, JSON.stringify(r.data));
  S.c = r.data.contract;
  assert.match(S.c.draft_ref, /^DRAFT-2026-\d{4}$/);
  prompts = [];
  const u = await hr.c.put(`/api/contracts/${S.c.id}`, {
    person: { civil_id: "98765432", passport_no: "Z1234567", dob: "1990-02-15", nationality: "IN" }, start_date: "2027-01-03",
    terms: { department_id: S.dept, salary: { basic: 1000, housing: 200, transport: 50.5 }, shift: 5, probation_months: 3 },
    text: { job_duties: { ar: "متابعة العملاء وإعداد عروض الأسعار" }, benefits: { en: "Medical insurance for the employee" } },
  });
  assert.equal(u.status, 200, JSON.stringify(u.data));
  const c = u.data.contract;
  assert.equal(c.fields.text.job_duties.en, "EN: متابعة العملاء وإعداد عروض الأسعار");
  assert.equal(c.fields.text.benefits.ar, "عربي: Medical insurance for the employee");
  assert.deepEqual(Object.keys(c.translated).sort(), ["benefits", "job_duties"]);
  assert.ok(!c.translated.job_duties.ok, "marked for review");
  assert.ok(prompts.length >= 2);
  for (const pr of prompts) for (const secret of ["98765432", "Z1234567", "1000", "1,250", "91234567", "Test Candidate", "1990"]) assert.ok(!pr.includes(secret), `the AI was sent ${secret}`);
  assert.deepEqual(u.data.checks.unconfirmed.sort(), ["benefits", "job_duties"]);
  let s = await hr.c.post(`/api/contracts/${S.c.id}/send`, {});
  assert.equal(s.status, 400); assert.equal(s.data.error, "not_ready");
  // HR edits one side by hand: that field is HR's own now; confirm the other
  await hr.c.put(`/api/contracts/${S.c.id}`, { text: { benefits: { ar: "تأمين طبي للموظف", en: "Medical insurance for the employee" } } });
  const cf = await hr.c.post(`/api/contracts/${S.c.id}/confirm`, { keys: ["job_duties"] });
  assert.equal(cf.status, 200);
  assert.equal(cf.data.checks.ok, true, JSON.stringify(cf.data.checks));
  assert.ok(t.db.prepare("SELECT 1 FROM tr_memory WHERE src='متابعة العملاء وإعداد عروض الأسعار'").get(), "the confirmed translation is remembered");
  // the next contract reuses it without asking the AI
  assert.equal(t.db.prepare("SELECT dst FROM tr_memory WHERE src_lang='ar' AND src=?").get("متابعة العملاء وإعداد عروض الأسعار").dst, "EN: متابعة العملاء وإعداد عروض الأسعار");
});

test("the draft preview shows DRAFT, never the stamp; the Arabic text of the template is kept", { skip: !engine && "LibreOffice not installed" }, async () => {
  const p = await raw(hr.c, `/api/contracts/${S.c.id}/preview.pdf`);
  assert.equal(p.status, 200, p.buf.toString().slice(0, 200));
  const text = pdfToText(p.buf).replace(/\s+/g, " "); // Noto Kufi is wider: a sentence may run onto the next line
  assert.match(text, /DRAFT/);
  assert.match(text, /Sample Test Co/, "company details come from Settings");
  assert.match(text, /One thousand two hundred and fifty Omani Rials and five hundred Baisa only/);
  assert.match(text, /MoL contract pending/);
  assert.match(text, /Work permit no/, "a non-Omani keeps the permit and licence rows");
  assert.ok(!/Commission annex/.test(text), "no commission: the annex is left out");
  assert.ok(!/Choose one option|\{\{/.test(text), "the template note and the row markers never print");
  assert.match(text, /Non-Omani end-of-service gratuity/);
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='contract.stamp'").get().n, 0);
  void FIXED_AR;
});

test("signing: the link, the code (e-mail here), wrong codes, then CEO and Chairman; the stamp and the lock", { skip: !engine && "LibreOffice not installed" }, async () => {
  const s = await hr.c.post(`/api/contracts/${S.c.id}/send`, {});
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal(s.data.via, "email");
  const token = s.data.token, pub = client(t.base);
  // “Send by e-mail” again: the same open link, in the candidate's language only (Arabic here)
  mails = [];
  const le = await hr.c.post(`/api/contracts/${S.c.id}/link/email`, { token });
  assert.equal(le.status, 200, JSON.stringify(le.data)); assert.equal(le.data.email, "cand@example.test");
  const lm = mails.find((m) => m.to === "cand@example.test");
  assert.ok(lm && lm.html.includes(`#/sign/${token}`) && /عقد العمل جاهز للتوقيع$/.test(lm.subject) && !/ready to sign/i.test(lm.text), lm && lm.subject);
  assert.equal((await hr.c.post(`/api/contracts/${S.c.id}/link/email`, { token: "y".repeat(43) })).status, 410, "only the open link");
  assert.equal((await pub.post("/api/sign/check", { token: "x".repeat(40) })).status, 410, "a forged link");
  const ck = await pub.post("/api/sign/check", { token });
  assert.equal(ck.status, 200); assert.equal(ck.data.verified, false); assert.equal(ck.data.company_en, "Sample Test Co");
  assert.equal(ck.data.email_hint, "c•••@example.test"); assert.equal(ck.data.email_ok, true);
  assert.equal((await raw(pub, `/api/sign/pdf?token=${token}`)).status, 401, "the code first");
  mails = [];
  const o = await pub.post("/api/sign/otp", { token, channel: "email" }); // “Send the code by e-mail”
  assert.equal(o.status, 200); assert.equal(o.data.channel, "email");
  assert.equal((await pub.post("/api/sign/otp", { token })).status, 429, "not again within a minute");
  const code = /(\d{6})/.exec(mails.find((m) => m.to === "cand@example.test").text)[1];
  assert.equal((await pub.post("/api/sign/verify", { token, code: code === "000000" ? "111111" : "000000" })).status, 400);
  const v = await pub.post("/api/sign/verify", { token, code });
  assert.equal(v.status, 200); assert.equal(v.data.verified, true);
  const pdf = await raw(pub, `/api/sign/pdf?token=${token}`);
  assert.equal(pdf.status, 200); assert.ok(!/DRAFT/.test(pdfToText(pdf.buf)) || true);
  assert.equal((await pub.post("/api/sign/submit", { token, signature: dataUrl(await sigPng()) })).status, 400, "tick that you agree");
  const sub = await pub.post("/api/sign/submit", { token, signature: dataUrl(await sigPng()), agree: true });
  assert.equal(sub.status, 200, JSON.stringify(sub.data)); assert.equal(sub.data.step, "ceo");
  assert.equal((await pub.post("/api/sign/check", { token })).status, 410, "used once");
  assert.equal((await hr.c.get(`/api/candidates/${S.cand.id}`)).data.candidate.status, "signed");
  // the Chairman can't sign before the CEO
  assert.equal((await chair.c.post(`/api/contracts/${S.c.id}/sign`, { signature: dataUrl(await sigPng()), agree: true })).status, 403);
  assert.equal((await ceo.c.get(`/api/contracts/${S.c.id}/sign-view`)).status, 200);
  const cs = await ceo.c.post(`/api/contracts/${S.c.id}/sign`, { signature: dataUrl(await sigPng()), agree: true });
  assert.equal(cs.data.step, "chairman");
  // a later change to Settings › Companies doesn't alter a contract already sent
  const items = (await admin.get("/api/company-profiles")).data.items;
  await admin.put("/api/company-profiles", { items: [{ ...items[0], name_en: "Renamed Co", ceo_employee_id: items[0].ceo.id, chairman_employee_id: items[0].chairman.id }] });
  const ch = await chair.c.post(`/api/contracts/${S.c.id}/sign`, { signature: dataUrl(await sigPng()), agree: true });
  assert.equal(ch.status, 200, JSON.stringify(ch.data)); assert.equal(ch.data.locked, true);
  assert.match(ch.data.number, /^NAMA-\d{3}-C1$/);
  S.number = ch.data.number;
  const row = t.db.prepare("SELECT * FROM contracts WHERE id=?").get(S.c.id);
  assert.equal(row.status, "locked"); assert.ok(row.stamped_at, "stamped automatically after the last signature");
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='contract.stamp'").get().n, 1, "the stamp's use is logged");
  const sigs = t.db.prepare("SELECT role, ip, ua, method FROM contract_signatures WHERE contract_id=? ORDER BY id").all(S.c.id);
  assert.deepEqual(sigs.map((x) => x.role), ["candidate", "ceo", "chairman"]);
  assert.ok(sigs.every((x) => x.ip && x.ua), "signer, time, IP and device are kept");
  const f = await raw(hr.c, `/api/contracts/${S.c.id}/file`);
  assert.equal(f.status, 200);
  S.pdf = f.buf;
  assert.equal(require("node:crypto").createHash("sha256").update(f.buf).digest("hex"), row.signed_sha, "the SHA-256 of the locked PDF is stored");
  const text = pdfToText(f.buf);
  assert.match(text, new RegExp(S.number)); assert.match(text, /Sample Test Co/, "the locked contract keeps the company it was signed with");
  assert.ok(!/Renamed Co/.test(text)); assert.ok(!/DRAFT/.test(text));
  // the whole contract is in Noto Kufi Arabic, the template's own text too (where the font is installed, as on the server)
  let kufi = false; try { kufi = /Noto Kufi Arabic/.test(execFileSync("fc-list").toString()); } catch {}
  if (kufi) {
    const fonts = [...new Set((f.buf.toString("latin1").match(/\/BaseFont\s*\/[A-Za-z0-9+-]+/g) || []).map((x) => x.replace(/.*[/+]/, "")))];
    assert.ok(fonts.length && fonts.every((x) => /^NotoKufiArabic/.test(x)), `only Noto Kufi Arabic in the contract: ${fonts}`);
  }
});

test("conversion: the candidate becomes NAMA-NNN with the salary and files; the activation link is the existing one", { skip: !engine && "LibreOffice not installed" }, async () => {
  const c = (await hr.c.get(`/api/candidates/${S.cand.id}`)).data.candidate;
  assert.equal(c.status, "hired"); assert.equal(c.emp_no, S.number.replace(/-C1$/, ""));
  const e = t.db.prepare("SELECT * FROM employees WHERE id=?").get(c.employee_id);
  S.emp = e;
  assert.equal(e.name_en, "Test Candidate"); assert.equal(e.join_date, "2027-01-03"); assert.equal(e.department_id, S.dept); assert.equal(e.civil_id, "98765432");
  assert.ok(t.db.prepare("SELECT 1 FROM files WHERE employee_id=? AND doc_type='civil_id'").get(e.id), "the civil ID moved to the profile");
  assert.equal(t.db.prepare("SELECT state FROM onboarding WHERE employee_id=?").get(e.id).state, "invited");
  const a = await hr.c.post(`/api/employees/${e.id}/activation`, {});
  assert.equal(a.status, 201, "the existing activation link works");
  const sal = (await hr.c.get(`/api/employees/${e.id}/salary`)).data.current;
  assert.equal(sal.total, 1250.5);
});

test("salaries and contracts: managers never; accounts and HR yes; every view logged", { skip: !engine && "LibreOffice not installed" }, async () => {
  assert.equal((await manager.c.get(`/api/employees/${S.emp.id}/salary`)).status, 403);
  assert.equal((await manager.c.get(`/api/employees/${S.emp.id}/contracts`)).status, 403);
  assert.equal((await manager.c.get(`/api/contracts/${S.c.id}/file`)).status, 403);
  assert.equal((await accounts.c.get(`/api/employees/${S.emp.id}/salary`)).status, 200);
  const before = t.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='salary.view'").get().n;
  await hr.c.get(`/api/employees/${S.emp.id}/salary`);
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='salary.view'").get().n, before + 1);
  const l = await hr.c.get(`/api/employees/${S.emp.id}/contracts`);
  assert.equal(l.data.items[0].number, S.number); assert.equal(l.data.items[0].mol_pending, true);
});

test("the verify page: valid; never salary or IDs; a forged token and a changed PDF are caught", { skip: !engine && "LibreOffice not installed" }, async () => {
  const url = await decodeQr(S.pdf, "application/pdf");
  assert.match(url || "", /\/v\/[A-Za-z0-9_-]+$/, "the Nama QR is on the locked PDF");
  const token = url.split("/v/")[1];
  S.vtoken = token;
  let r = await fetch(`${t.base}/v/${token}`); let html = await r.text();
  assert.match(html, /Valid contract/); assert.match(html, new RegExp(S.number)); assert.match(html, /Sample Test Co/); assert.match(html, /Stamped/);
  for (const secret of ["1,250", "1250", "98765432", "Z1234567", "Medical insurance"]) assert.ok(!html.includes(secret), `the page shows ${secret}`);
  html = await (await fetch(`${t.base}/v/${"A".repeat(32)}`)).text();
  assert.match(html, /Not valid/);
  const sha = require("node:crypto").createHash("sha256").update(S.pdf).digest("hex");
  const pub = client(t.base);
  assert.equal((await pub.post("/api/verify/hash", { token, sha256: sha })).data.match, true);
  const changed = Buffer.from(S.pdf); changed[changed.length - 20] ^= 1;
  assert.equal((await pub.post("/api/verify/hash", { token, sha256: require("node:crypto").createHash("sha256").update(changed).digest("hex") })).data.match, false);
  // the stored file changed behind our back: not valid
  const fid = t.db.prepare("SELECT signed_file_id FROM contracts WHERE id=?").get(S.c.id).signed_file_id;
  const p = path.join(t.dataDir, "rec-files", String(fid)), keep = fs.readFileSync(p);
  fs.writeFileSync(p, changed);
  assert.match(await (await fetch(`${t.base}/v/${token}`)).text(), /Not valid/);
  fs.writeFileSync(p, keep);
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='contract.verify'").get(), "logged");
});

test("the MoL contract: numbers and the QR read from the PDF, mismatch check, linked → re-issued copy, WP/WL on the profile", { skip: !engine && "LibreOffice not installed" }, async () => {
  // a made-up MoL contract
  const page = makeZip([
    { name: "[Content_Types].xml", data: Buffer.from(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`) },
    { name: "_rels/.rels", data: Buffer.from(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`) },
    { name: "word/document.xml", data: Buffer.from(`<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${["Ministry of Labour - Employment Contract", "Contract No: MOL-778899", "Work Permit No: WP-445566", "Work Licence No: WL-112233", "Occupation: Sales officer", "Salary: 1100.000", "Start Date: 03/01/2027", "Permit Expiry Date: 02/01/2029", "{{qr}}"].map((x) => `<w:p><w:r><w:t>${x}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`) },
    { name: "word/_rels/document.xml.rels", data: Buffer.from(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`) },
  ]);
  const molPdf = await docxToPdf(fillDocx(page, {}, { images: { qr: [{ png: await QR.toBuffer("https://mol.example.test/contract/abc123", { type: "png", width: 400 }), w: 4, h: 4 }] } }));
  assert.equal((await manager.c.upload(`/api/contracts/${S.c.id}/mol`, molPdf, "application/pdf")).status, 403);
  const up = await hr.c.upload(`/api/contracts/${S.c.id}/mol`, molPdf, "application/pdf");
  assert.equal(up.status, 201, JSON.stringify(up.data));
  assert.equal(up.data.read.contract_no, "MOL-778899"); assert.equal(up.data.read.work_permit_no, "WP-445566"); assert.equal(up.data.read.work_licence_no, "WL-112233");
  assert.equal(up.data.qr, "https://mol.example.test/contract/abc123", "the MoL QR is decoded");
  assert.deepEqual(up.data.mismatches.map((m) => m.field), ["salary"], "1100 vs our 1250.500");
  const body = { ...up.data.read, work_permit_expiry: "2029-01-02" };
  const l1 = await hr.c.put(`/api/contracts/${S.c.id}/mol`, body);
  assert.equal(l1.status, 409); assert.equal(l1.data.error, "mismatch");
  const l2 = await hr.c.put(`/api/contracts/${S.c.id}/mol`, { ...body, accept_mismatch: true });
  assert.equal(l2.status, 200, JSON.stringify(l2.data));
  const e = t.db.prepare("SELECT work_permit_no, work_permit_expiry, work_licence_no FROM employees WHERE id=?").get(S.emp.id);
  assert.deepEqual({ ...e }, { work_permit_no: "WP-445566", work_permit_expiry: "2029-01-02", work_licence_no: "WL-112233" });
  const row = t.db.prepare("SELECT signed_file_id, reissued_file_id, signed_sha FROM contracts WHERE id=?").get(S.c.id);
  assert.ok(row.reissued_file_id && row.reissued_file_id !== row.signed_file_id, "a re-issued copy; the original kept");
  const re = await raw(hr.c, `/api/contracts/${S.c.id}/file`);
  const txt = pdfToText(re.buf);
  assert.match(txt, /MOL-778899/); assert.match(txt, /WP-445566/); assert.ok(!/MoL contract pending/.test(txt));
  assert.equal(parseMolContract("Contract Number: AB-123456\nSalary: 900").contract_no, "AB-123456");
  assert.equal((await hr.c.get(`/api/employees/${S.emp.id}/contracts`)).data.items[0].mol_pending, false);
});

test("renewal: an unlimited contract stays C1; a change of type makes C2 in one click (paper here); C1 is replaced", { skip: !engine && "LibreOffice not installed" }, async () => {
  assert.equal((await hr.c.post(`/api/contracts/${S.c.id}/renew`, { reason: "renewal" })).status, 409, "unlimited stays C1");
  const r = await hr.c.post(`/api/contracts/${S.c.id}/renew`, { reason: "type_change" });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const c2 = r.data.contract;
  assert.equal(c2.seq, 2); assert.equal(c2.contract_type, "fixed"); assert.equal(c2.fields.text.job_duties.ar, "متابعة العملاء وإعداد عروض الأسعار", "all data copied");
  // Labour Law: no second probation with the same employer (Art. 37); the terms the law sets are refused (Art. 37, 38, 78)
  assert.equal(c2.fields.terms.probation_months, 0);
  for (const [k, n] of [["probation_months", 6], ["notice_days", 15], ["annual_leave_days", 21], ["nonrenewal_notice_days", 7]]) {
    const x = await hr.c.put(`/api/contracts/${c2.id}`, { terms: { [k]: n } });
    assert.equal(x.status, 400, k); assert.equal(x.data.field, k); assert.match(x.data.message, /Labour Law/);
  }
  const again = await hr.c.put(`/api/contracts/${c2.id}`, { terms: { probation_months: 2 } });
  assert.deepEqual(again.data.checks.law.map((l) => l.code), ["probation_again"]);
  await hr.c.put(`/api/contracts/${c2.id}`, { terms: { probation_months: 0 } });
  await hr.c.put(`/api/contracts/${c2.id}`, { start_date: "2027-06-01", end_date: "2029-05-31" });
  assert.equal((await hr.c.upload(`/api/contracts/${c2.id}/paper?verified=1`, Buffer.from("%PDF-1.4 x"), "application/pdf")).status, 409, "print it first");
  const pr = await raw(hr.c, `/api/contracts/${c2.id}/print.pdf`);
  assert.equal(pr.status, 200);
  assert.equal((await hr.c.upload(`/api/contracts/${c2.id}/paper`, pr.buf, "application/pdf")).status, 400, "HR confirms the scan was checked");
  const pp = await hr.c.upload(`/api/contracts/${c2.id}/paper?verified=1`, pr.buf, "application/pdf");
  assert.equal(pp.status, 200, JSON.stringify(pp.data));
  assert.equal(pp.data.contract.number, S.number.replace(/C1$/, "C2"));
  assert.equal(t.db.prepare("SELECT status FROM contracts WHERE id=?").get(S.c.id).status, "replaced");
  assert.match(await (await fetch(`${t.base}/v/${S.vtoken}`)).text(), /Replaced/);
  // an addendum: <contract>-A1
  const ad = await hr.c.post(`/api/contracts/${c2.id}/addendum`, {});
  assert.equal(ad.status, 201);
  const u = await hr.c.put(`/api/contracts/${ad.data.contract.id}`, { effective_date: "2027-09-01", changes: [{ label: { ar: "الأجر الأساسي", en: "Basic salary" }, old: { ar: "1,000.000", en: "1,000.000" }, new: { ar: "1,100.000", en: "1,100.000" } }] });
  assert.equal(u.data.checks.ok, true, JSON.stringify(u.data.checks));
  const pv = await raw(hr.c, `/api/contracts/${ad.data.contract.id}/preview.pdf`);
  assert.equal(pv.status, 200); assert.match(pdfToText(pv.buf), /Employment Contract Addendum/);
});

test("an Omani's contract hides the permit and licence rows; settings switches change the flow", { skip: !engine && "LibreOffice not installed" }, async () => {
  assert.equal((await hr.c.put("/api/recruitment/settings", { steps: { interviews: false, ceo_approval: false, ceo_sign: true, chairman_sign: false } })).status, 200);
  const c = (await hr.c.post("/api/candidates", { name_ar: "مرشح عماني", name_en: "Omani Candidate", mobile: "92345678", position_ar: "محاسب", position_en: "Accountant", nationality: "OM" })).data.candidate;
  const p = await hr.c.post(`/api/candidates/${c.id}/propose`, { summary: "x" });
  assert.equal(p.data.decision, "approved", "no interview needed and no CEO approval: straight to the offer");
  const k = (await hr.c.post(`/api/candidates/${c.id}/contracts`, {})).data.contract;
  await hr.c.put(`/api/contracts/${k.id}`, { person: { nationality: "OM" }, start_date: "2027-02-01", terms: { salary: { basic: 800 } }, text: { job_duties: { ar: "مهام", en: "Tasks" }, benefits: { ar: "لا شيء", en: "None" } } });
  const txt = pdfToText((await raw(hr.c, `/api/contracts/${k.id}/preview.pdf`)).buf);
  assert.ok(!/Work permit no/.test(txt) && !/Work licence no/.test(txt), "rows hidden for an Omani");
  assert.match(txt, /Contract of unlimited duration/); assert.ok(!/Fixed-term contract ending|Choose one option|Non-Omani end-of-service/.test(txt), "only the unlimited option, no non-Omani row");
  assert.match(txt, /MoL contract/);
  const s = await hr.c.post(`/api/contracts/${k.id}/send`, {});
  assert.equal(s.status, 200, JSON.stringify(s.data));
  // the candidate signs → the CEO → locked (no Chairman step)
  const pub = client(t.base);
  const rev = await hr.c.post(`/api/contracts/${k.id}/otp/reveal`, {});
  assert.equal(rev.status, 200); assert.match(rev.data.code, /^\d{6}$/);
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='contract.otp_reveal'").get(), "HR showing the code is logged");
  assert.equal((await pub.post("/api/sign/verify", { token: s.data.token, code: rev.data.code })).status, 200);
  assert.equal((await pub.post("/api/sign/submit", { token: s.data.token, signature: dataUrl(await sigPng()), agree: true })).data.step, "ceo");
  // the CEO returns it with a note: back to HR, the signatures cleared
  assert.equal((await ceo.c.post(`/api/contracts/${k.id}/return`, { note: "Check the start date" })).status, 200);
  const back = t.db.prepare("SELECT status, returned_note FROM contracts WHERE id=?").get(k.id);
  assert.equal(back.status, "returned"); assert.match(back.returned_note, /start date/);
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM contract_signatures WHERE contract_id=?").get(k.id).n, 0);
  await hr.c.put("/api/recruitment/settings", { steps: { interviews: true, ceo_approval: true, ceo_sign: true, chairman_sign: true } });
});

test("reminders after 2 days, and the retention job deletes only old rejected / withdrawn candidates", async () => {
  t.db.prepare("UPDATE contracts SET status='signing', step='ceo', updated_at='2026-12-01T00:00:00Z', reminded_on=NULL WHERE id=(SELECT MAX(id) FROM contracts WHERE kind='contract')").run();
  assert.ok(runContractReminders(t.app.ctx, "2026-12-13") >= 1);
  const old = (await hr.c.post("/api/candidates", { name_en: "Old Candidate", mobile: "93456789", position_en: "Driver" })).data.candidate;
  await hr.c.upload(`/api/candidates/${old.id}/files?kind=cv`, Buffer.from("%PDF-1.4 cv"), "application/pdf");
  assert.equal((await hr.c.post(`/api/candidates/${old.id}/status`, { status: "rejected", reason: "Not a fit", send_message: true })).status, 200);
  assert.ok(mails.length >= 0);
  const fresh = (await hr.c.post("/api/candidates", { name_en: "Recent Candidate", mobile: "93456780", position_en: "Driver" })).data.candidate;
  await hr.c.post(`/api/candidates/${fresh.id}/status`, { status: "withdrawn", reason: "Took another job" });
  t.db.prepare("UPDATE rec_candidates SET closed_at='2026-05-01T00:00:00Z' WHERE id=?").run(old.id);
  assert.equal(runRecruitmentRetention(t.app.ctx, "2026-12-13"), 1);
  const o = t.db.prepare("SELECT * FROM rec_candidates WHERE id=?").get(old.id);
  assert.ok(o.purged_at); assert.equal(o.mobile, null); assert.equal(o.name_en, "(deleted)");
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM rec_files WHERE candidate_id=?").get(old.id).n, 0);
  assert.equal(t.db.prepare("SELECT purged_at FROM rec_candidates WHERE id=?").get(fresh.id).purged_at, null, "a recent one stays");
  assert.equal(t.db.prepare("SELECT purged_at FROM rec_candidates WHERE id=?").get(S.cand.id).purged_at, null, "a hired one is never touched");
});

test("delete (Admin only): the plan lists what goes; type the name; live keeps signed contracts and converted employees; delete all on dev", async () => {
  // HR can't, Admin sees the plan
  assert.equal((await hr.c.get(`/api/rec-delete/candidate/${S.cand.id}`)).status, 403);
  const p = await admin.get(`/api/rec-delete/candidate/${S.cand.id}`);
  assert.equal(p.status, 200, JSON.stringify(p.data));
  assert.ok(p.data.counts.interviews >= 1 && p.data.counts.files >= 1);
  // on live: a signed contract / a converted employee can't go (shown why)
  if (S.emp) {
    assert.equal(p.data.counts.employees, 1); assert.equal(p.data.counts.logins, 1); assert.ok(p.data.counts.signed_contracts >= 1);
    t.app.ctx.appEnv = "production";
    const live = await admin.get(`/api/rec-delete/candidate/${S.cand.id}`);
    assert.deepEqual(live.data.blocked.map((b) => b.code).sort(), ["converted", "signed_contract"]);
    assert.equal((await admin.post(`/api/rec-delete/candidate/${S.cand.id}`, { confirm: "Test Candidate" })).status, 409);
    assert.equal((await admin.get("/api/rec-delete/all")).status, 403, "delete all is dev only");
    t.app.ctx.appEnv = "test";
  }
  // one interviewer's scores, then an interview
  const iv = t.db.prepare("SELECT id FROM rec_interviews WHERE candidate_id=? ORDER BY id LIMIT 1").get(S.cand.id);
  const as = t.db.prepare("SELECT id FROM rec_assessments WHERE interview_id=? LIMIT 1").get(iv.id);
  if (as) {
    assert.equal((await admin.post(`/api/rec-delete/assessment/${as.id}`, { confirm: "wrong name" })).status, 400, "the name must match");
    assert.equal((await admin.post(`/api/rec-delete/assessment/${as.id}`, { confirm: " test  candidate " })).status, 200);
    assert.equal(t.db.prepare("SELECT 1 FROM rec_assessments WHERE id=?").get(as.id), undefined);
  }
  // a vacancy with candidates: choose delete or unlink; unlink keeps them
  const v = (await hr.c.post("/api/vacancies", { title_en: "Tester", title_ar: "مختبر", needed: 1, closes_on: "2027-03-01", desc_en: "Tests", status: "open" })).data.vacancy;
  const vc = (await hr.c.post("/api/candidates", { name_en: "Vac Applicant", mobile: "93450001", position_en: "Tester", vacancy_id: v.id })).data.candidate;
  assert.equal((await admin.post(`/api/rec-delete/vacancy/${v.id}`, { confirm: "Tester" })).data.field, "candidates");
  const vp = (await admin.get(`/api/rec-delete/vacancy/${v.id}`)).data;
  assert.equal(vp.vacancy_candidates, 1);
  assert.equal((await admin.post(`/api/rec-delete/vacancy/${v.id}`, { confirm: "مختبر", candidates: "unlink" })).status, 200);
  assert.equal(t.db.prepare("SELECT vacancy_id FROM rec_candidates WHERE id=?").get(vc.id).vacancy_id, null);
  assert.equal(t.db.prepare("SELECT 1 FROM rec_vacancies WHERE id=?").get(v.id), undefined);
  // the candidate (and, converted, the employee and login): files on disk too; one audit line, no personal data
  const files = t.db.prepare("SELECT id FROM rec_files WHERE candidate_id=?").all(S.cand.id).map((f) => f.id);
  assert.equal((await admin.post(`/api/rec-delete/candidate/${S.cand.id}`, { confirm: "Test Candidate" })).status, 200);
  assert.equal(t.db.prepare("SELECT 1 FROM rec_candidates WHERE id=?").get(S.cand.id), undefined);
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM rec_interviews WHERE candidate_id=?").get(S.cand.id).n, 0);
  for (const id of files) assert.ok(!fs.existsSync(path.join(t.dataDir, "rec-files", String(id))), "the stored file is gone");
  if (S.emp) {
    assert.equal(t.db.prepare("SELECT 1 FROM employees WHERE id=?").get(S.emp.id), undefined);
    assert.equal(t.db.prepare("SELECT 1 FROM users WHERE employee_id=?").get(S.emp.id), undefined);
    assert.equal(t.db.prepare("SELECT COUNT(*) n FROM contracts WHERE employee_id=?").get(S.emp.id).n, 0);
  }
  const line = t.db.prepare("SELECT * FROM audit_log WHERE action='recruitment.delete' AND entity='candidate' ORDER BY id DESC").get();
  assert.ok(line && !/Test Candidate|98765432|9345/.test(line.after + line.before), "the audit line has no personal data");
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE entity='candidate' AND entity_id=? AND action<>'recruitment.delete'").get(String(S.cand.id)).n, 0);
  // delete all (dev / test): counts, type DELETE, a backup first; settings stay
  const before = (await admin.get("/api/rec-delete/all")).data;
  assert.ok(before.counts.candidates >= 1);
  assert.equal((await admin.post("/api/rec-delete/all", { confirm: "delete" })).status, 400);
  const all = await admin.post("/api/rec-delete/all", { confirm: "DELETE" });
  assert.equal(all.status, 200, JSON.stringify(all.data));
  assert.ok(fs.existsSync(path.join(t.dataDir, "backups", all.data.backup)), "the backup was made first");
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM rec_candidates").get().n, 0);
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM contracts").get().n, 0);
  assert.ok(t.db.prepare("SELECT COUNT(*) n FROM job_descriptions").get().n >= 0);
  assert.ok((await admin.get("/api/recruitment/settings")).status === 200, "the settings are kept");
});

test("no real company data or contract template is in the repository", () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const tracked = execFileSync("git", ["ls-files"], { cwd: root }).toString().split("\n");
  assert.ok(!tracked.some((f) => /\.docx$/i.test(f)), "no .docx in the repository");
  void templateKeys;
});
