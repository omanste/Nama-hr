// Recruitment: interview places, job vacancies (auto-close by date and by the number hired, counts by stage) and the
// public application link (no sign-in; reCAPTCHA, limits, file checks, duplicates; a candidate «Public link» with a
// reference number; HR told). Everything here is made up: no real person, document or key.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { resetLimits } from "../server/vacancies.mjs";

let t, admin, hr, panel;
const S = {};
const PDF = Buffer.from("%PDF-1.4\n% made-up test file\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
/** A request from outside, without a session (each "device" by its own address). */
const pub = async (method, p, body, { ip = "203.0.113.10", type } = {}) => {
  const headers = { "x-forwarded-for": ip };
  let payload = body;
  if (body !== undefined && !Buffer.isBuffer(body)) { headers["content-type"] = "application/json"; payload = JSON.stringify(body); }
  else if (type) headers["content-type"] = type;
  const r = await fetch(t.base + p, { method, headers, body: payload });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.arrayBuffer(), type: ct };
};
const upload = (token, kind, buf, type, ip) => pub("POST", `/api/apply/${token}/file?kind=${kind}&name=${kind}.${type === PDF_T ? "pdf" : "png"}`, buf, { ip, type });
const PDF_T = "application/pdf";
/** A complete application, uploads included. */
async function apply(token, fields = {}, ip = "203.0.113.20") {
  const cv = await upload(token, "cv", PDF, PDF_T, ip);
  const id = await upload(token, "civil_id", PNG, "image/png", ip);
  assert.equal(cv.status, 201, JSON.stringify(cv.data)); assert.equal(id.status, 201, JSON.stringify(id.data));
  return pub("POST", `/api/apply/${token}`, { name_en: "Test Applicant", mobile: "+96891000001", email: "applicant@example.test", civil_id: "11111111",
    cv_key: cv.data.key, id_key: id.data.key, answers: {}, privacy: true, ...fields }, { ip });
}

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-13" });
  admin = await adminClient(t.base);
  const dep = await admin.post("/api/departments", { name_ar: "قسم تجريبي", name_en: "Test department" });
  S.dept = dep.data.department ? dep.data.department.id : dep.data.id;
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-951", name_ar: "موارد تجريبي", name_en: "Test HR", join_date: "2022-01-01" }, "hr");
  panel = await makePerson(t.base, admin, { emp_no: "NAMA-952", name_ar: "مقابل تجريبي", name_en: "Test Panel", join_date: "2022-01-01" }, "staff");
  const jd = await hr.c.post("/api/job-descriptions", { title_ar: "محاسب", title_en: "Accountant", department_id: S.dept, data: {} });
  S.job = jd.data.item.id;
  // the ID reader (no AI here): a made-up civil ID
  t.app.ctx.readIdBuffer = async () => ({ name_en: "TEST APPLICANT", name_ar: "متقدم تجريبي", civil_id: "11111111", nationality: "OM", dob: "1995-01-01", gender: "male" });
});
after(async () => { resetLimits(); await t.close(); });

test("interview places: Arabic and English, one default, chosen in the interview form or «Other place»", async () => {
  let r = await hr.c.put("/api/recruitment/settings", { places: [{ ar: "", en: "" }] });
  assert.equal(r.status, 400); assert.equal(r.data.field, "place_0");
  r = await hr.c.put("/api/recruitment/settings", { places: [{ ar: "المكتب أ", en: "Office A", default: true }, { ar: "المكتب ب", en: "Office B", default: true }] });
  assert.equal(r.status, 400, "only one default"); assert.equal(r.data.field, "places");
  r = await hr.c.put("/api/recruitment/settings", { places: [{ ar: "المكتب أ", en: "Office A", default: true }, { ar: "المكتب ب", en: "Office B" }, { ar: "قديم", en: "Old", active: false }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const s = (await hr.c.get("/api/recruitment/settings")).data.settings;
  assert.equal(s.places.length, 3); assert.ok(s.places.every((p) => p.id));
  S.places = s.places;

  const c = await hr.c.post("/api/candidates", { name_en: "Made Up Candidate", mobile: "+96891000009", position_en: "Tester" });
  assert.equal(c.status, 201); S.cand = c.data.candidate.id;
  const iv = (b) => hr.c.post(`/api/candidates/${S.cand}/interviews`, { at: "2026-12-20T10:00", panel: [panel.emp.id], ...b });
  r = await iv({ place_id: "" });
  assert.equal(r.status, 400); assert.equal(r.data.field, "place_id"); assert.equal(r.data.error, "required");
  r = await iv({ place_id: S.places[2].id });
  assert.equal(r.status, 400, "a disabled place can't be chosen"); assert.equal(r.data.field, "place_id");
  r = await iv({ place_id: "other" });
  assert.equal(r.status, 400); assert.equal(r.data.field, "place");
  r = await iv({ place_id: S.places[0].id, online_link: "https://meet.example.test/abc" });
  assert.equal(r.status, 201);
  let i = t.db.prepare("SELECT place, place_id, online_link FROM rec_interviews WHERE id=?").get(r.data.id);
  assert.deepEqual({ ...i }, { place: "المكتب أ · Office A", place_id: S.places[0].id, online_link: "https://meet.example.test/abc" });
  r = await iv({ place_id: "other", place: "A hotel hall" });
  i = t.db.prepare("SELECT place, place_id FROM rec_interviews WHERE id=?").get(r.data.id);
  assert.deepEqual({ ...i }, { place: "A hotel hall", place_id: "other" });
});

test("a missed field is named: the error says which field (not just «invalid value»)", async () => {
  let r = await hr.c.post("/api/candidates", { name_en: "Someone Made Up", position_en: "Tester" });
  assert.equal(r.status, 400); assert.equal(r.data.field, "mobile"); assert.equal(r.data.error, "required");
  r = await hr.c.post("/api/candidates", { mobile: "+96891000010", position_en: "Tester" });
  assert.equal(r.data.field, "name_ar");
  r = await hr.c.post("/api/vacancies", { title_en: "X" });
  assert.equal(r.status, 400); assert.equal(r.data.field, "closes_on"); assert.equal(r.data.error, "required");
  r = await hr.c.post("/api/vacancies", { closes_on: "2027-01-31" });
  assert.equal(r.data.field, "job_id");
  r = await hr.c.post("/api/vacancies", { job_id: S.job, title_en: "Accountant", closes_on: "2027-01-31", status: "open" });
  assert.equal(r.data.field, "desc_ar", "a vacancy is opened with its description");
});

test("vacancies: draft → open (a link and a QR code), candidates linked, counts by stage", async () => {
  let r = await hr.c.post("/api/vacancies", { job_id: S.job, title_ar: "محاسب", title_en: "Accountant", department_id: S.dept, needed: 1, closes_on: "2027-01-31",
    desc_ar: "وصف تجريبي", desc_en: "A made-up description", quals_en: "Made-up qualifications", questions: [{ ar: "متى تستطيع البدء؟", en: "When can you start?", required: true }, { en: "Anything else?" }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const v = r.data.vacancy;
  assert.equal(v.status, "draft"); assert.equal(v.link, null); assert.equal(v.token, null);
  S.vac = v.id; S.qid = v.questions[0].id;
  assert.equal((await hr.c.get(`/api/vacancies/${S.vac}/qr.png`)).status, 409, "no QR code before it is open");
  r = await hr.c.put(`/api/vacancies/${S.vac}`, { status: "open" });
  assert.equal(r.status, 200); assert.match(r.data.vacancy.link, /\/#\/apply\/[\w-]{10,}$/);
  S.token = r.data.vacancy.token;
  const qr = await fetch(`${t.base}/api/vacancies/${S.vac}/qr.png`, { headers: { cookie: hr.c.cookie } });
  assert.equal(qr.status, 200); assert.equal(qr.headers.get("content-type"), "image/png");
  assert.equal((await panel.c.get("/api/vacancies")).status, 403, "staff do not see the vacancies");

  // a candidate added by hand, linked to the open vacancy: the position and the department come from it
  r = await hr.c.post("/api/candidates", { name_en: "Hand Added", mobile: "+96891000011", vacancy_id: S.vac });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.candidate.position_en, "Accountant"); assert.equal(r.data.candidate.department_id, S.dept);
  S.hand = r.data.candidate.id;
  // an existing candidate without a vacancy is kept and can be linked later
  r = await hr.c.put(`/api/candidates/${S.cand}`, { vacancy_id: S.vac });
  assert.equal(r.status, 200); assert.equal(r.data.candidate.vacancy_id, S.vac);
  const list = (await hr.c.get("/api/vacancies")).data.items.find((x) => x.id === S.vac);
  assert.equal(list.total, 2); assert.equal(list.counts.new, 1); assert.equal(list.counts.interviewing, 1);
  const filtered = await hr.c.get(`/api/candidates?vacancy=${S.vac}`);
  assert.equal(filtered.data.items.length, 2);
});

test("the public page shows the job only — nothing internal — and takes the applicant's own form", async () => {
  resetLimits();
  let r = await pub("GET", `/api/apply/${S.token}`);
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.data).sort(), ["closes_on", "company", "desc_ar", "desc_en", "max_mb", "open", "quals_ar", "quals_en", "questions", "recaptcha_site_key", "title_ar", "title_en"]);
  assert.equal(r.data.open, true); assert.equal(r.data.questions.length, 2);
  assert.equal((await pub("GET", "/api/apply/not-a-real-token-123")).status, 404);

  // files: type and size
  r = await upload(S.token, "cv", Buffer.from("x"), "text/plain");
  assert.equal(r.status, 415);
  r = await upload(S.token, "civil_id", Buffer.alloc(11 * 1024 * 1024, 1), PDF_T);
  assert.equal(r.status, 413);
  r = await upload(S.token, "civil_id", PNG, "image/png");
  assert.equal(r.status, 201);
  assert.deepEqual(r.data.found, { name_en: "TEST APPLICANT", name_ar: "متقدم تجريبي", civil_id: "11111111", nationality: "OM", dob: "1995-01-01" }, "only the fields the applicant fills");

  // a required question, then the privacy notice
  r = await apply(S.token, { privacy: false }, "203.0.113.21");
  assert.equal(r.status, 400); assert.equal(r.data.field, `q_${S.qid}`);
  r = await apply(S.token, { privacy: false, answers: { [S.qid]: "In one month" } }, "203.0.113.21");
  assert.equal(r.data.field, "privacy");
  r = await pub("POST", `/api/apply/${S.token}`, { name_en: "No Files", mobile: "+96891000002", email: "a@example.test", civil_id: "2", privacy: true, answers: { [S.qid]: "x" } });
  assert.equal(r.data.field, "cv");

  r = await apply(S.token, { answers: { [S.qid]: "In one month" } }, "203.0.113.22");
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual(Object.keys(r.data), ["ref_no"]); assert.equal(r.data.ref_no, "APP-2026-0001");
  const c = t.db.prepare("SELECT * FROM rec_candidates WHERE ref_no=?").get("APP-2026-0001");
  assert.equal(c.source, "public_link"); assert.equal(c.status, "new"); assert.equal(c.online, 1); assert.equal(c.vacancy_id, S.vac);
  assert.equal(c.position_en, "Accountant"); assert.equal(JSON.parse(c.answers)[0].answer, "In one month");
  const files = t.db.prepare("SELECT kind FROM rec_files WHERE candidate_id=? ORDER BY kind").all(c.id).map((f) => f.kind);
  assert.deepEqual(files, ["civil_id", "cv"]);
  const n = t.db.prepare("SELECT * FROM notifications WHERE user_id=? AND link=?").get(hr.user.id, `#/candidate/${c.id}`);
  assert.ok(n, "HR is told"); assert.match(n.body_en, /APP-2026-0001/);
  S.online = c.id;

  // the same person again (same mobile, or same ID) → a friendly message, nothing about the earlier application
  r = await apply(S.token, { answers: { [S.qid]: "x" } }, "203.0.113.23");
  assert.equal(r.status, 409); assert.equal(r.data.error, "already_applied");
  r = await apply(S.token, { mobile: "+96891000003", answers: { [S.qid]: "x" } }, "203.0.113.24");
  assert.equal(r.status, 409, "same civil ID on the same vacancy");
  const view = (await hr.c.get(`/api/candidates/${S.online}`)).data.candidate;
  assert.equal(view.ref_no, "APP-2026-0001"); assert.equal(view.vacancy_en, "Accountant");
});

test("limits per IP and per mobile; reCAPTCHA when the keys are saved (the secret never shown)", async () => {
  resetLimits();
  const tries = [];
  for (let i = 0; i < 11; i++) tries.push((await pub("POST", `/api/apply/${S.token}`, { privacy: true }, { ip: "198.51.100.7" })).status);
  assert.deepEqual(tries.slice(0, 10).filter((s) => s === 429), []); assert.equal(tries[10], 429);
  resetLimits();

  let r = await hr.c.put("/api/recruitment/settings", { recaptcha: { site_key: "site-key-made-up-0123456789", secret: "secret-made-up-0123456789AbCd" } });
  assert.equal(r.status, 200);
  const s = (await hr.c.get("/api/recruitment/settings")).data.settings.recaptcha;
  assert.deepEqual(s, { site_key: "site-key-made-up-0123456789", secret_saved: true, secret_last4: "AbCd" });
  assert.ok(!JSON.stringify(t.db.prepare("SELECT value FROM settings WHERE key='recruitment'").get()).includes("secret-made-up"), "the secret is stored encrypted");
  assert.equal((await pub("GET", `/api/apply/${S.token}`)).data.recaptcha_site_key, "site-key-made-up-0123456789");
  let asked = null;
  t.app.ctx.recaptchaVerify = async (secret, response) => { asked = secret; return response === "good-token"; };
  r = await apply(S.token, { mobile: "+96891000004", civil_id: "44444444", answers: { [S.qid]: "x" } }, "203.0.113.30");
  assert.equal(r.status, 400); assert.equal(r.data.field, "captcha");
  r = await apply(S.token, { mobile: "+96891000004", civil_id: "44444444", answers: { [S.qid]: "x" }, captcha: "bad-token" }, "203.0.113.30");
  assert.equal(r.data.error, "captcha");
  r = await apply(S.token, { mobile: "+96891000004", civil_id: "44444444", answers: { [S.qid]: "x" }, captcha: "good-token" }, "203.0.113.30");
  assert.equal(r.status, 201); assert.equal(asked, "secret-made-up-0123456789AbCd");
  // per mobile: 3 a day
  for (const ip of ["203.0.113.31", "203.0.113.32"]) await apply(S.token, { mobile: "+96891000005", civil_id: "5" + ip.slice(-2), answers: { [S.qid]: "x" }, captcha: "good-token" }, ip);
  r = await apply(S.token, { mobile: "+96891000005", civil_id: "59", answers: { [S.qid]: "x" }, captcha: "good-token" }, "203.0.113.33");
  r = await apply(S.token, { mobile: "+96891000005", civil_id: "58", answers: { [S.qid]: "x" }, captcha: "good-token" }, "203.0.113.34");
  assert.equal(r.status, 429);
  await hr.c.put("/api/recruitment/settings", { recaptcha: { clear: true } });
  delete t.app.ctx.recaptchaVerify;
  resetLimits();
});

test("closes by itself: the closing date passed, or the number needed hired; HR reopens; the link says «closed»", async () => {
  t.app.ctx.fakeToday = "2027-02-01";
  let v = (await hr.c.get(`/api/vacancies/${S.vac}`)).data.vacancy;
  assert.equal(v.status, "closed"); assert.equal(v.closed_reason, "date");
  let r = await pub("GET", `/api/apply/${S.token}`);
  assert.equal(r.data.open, false);
  r = await pub("POST", `/api/apply/${S.token}`, { privacy: true }, { ip: "203.0.113.41" });
  assert.equal(r.status, 409); assert.equal(r.data.error, "applications_closed");
  assert.equal((await hr.c.put(`/api/candidates/${S.hand}`, { vacancy_id: S.vac })).status, 200, "the link it already has stays");
  r = await hr.c.put(`/api/vacancies/${S.vac}`, { status: "open" });
  assert.equal(r.status, 400); assert.equal(r.data.error, "date_passed");
  r = await hr.c.put(`/api/vacancies/${S.vac}`, { status: "open", closes_on: "2027-03-31" });
  assert.equal(r.status, 200); assert.equal(r.data.vacancy.status, "open"); assert.equal(r.data.vacancy.token, S.token, "the same link works again");

  t.db.prepare("UPDATE rec_candidates SET status='hired' WHERE id=?").run(S.hand);
  v = (await hr.c.get("/api/vacancies")).data.items.find((x) => x.id === S.vac);
  assert.equal(v.status, "closed"); assert.equal(v.closed_reason, "hired");
  r = await hr.c.put(`/api/vacancies/${S.vac}`, { status: "open" });
  assert.equal(r.data.error, "all_hired");
  r = await hr.c.put(`/api/vacancies/${S.vac}`, { status: "open", needed: 2 });
  assert.equal(r.status, 200); assert.equal(r.data.vacancy.status, "open");
  // a closed vacancy can't take a new candidate
  await hr.c.put(`/api/vacancies/${S.vac}`, { status: "closed" });
  const c = await hr.c.post("/api/candidates", { name_en: "Late Candidate", mobile: "+96891000012", vacancy_id: S.vac });
  assert.equal(c.status, 400); assert.equal(c.data.error, "vacancy_closed");
  t.app.ctx.fakeToday = "2026-12-13";
});
