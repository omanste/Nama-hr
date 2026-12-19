// Paperless onboarding: the short "new employee" form (no password anywhere), the activation link (one-time, hashed,
// 48 hours, a new one replaces the old), sending it (wa.me message, e-mail, the WhatsApp API), the "Complete your profile"
// draft and its required steps, HR approving or returning it, and the reminders. Made-up people and numbers only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { boot, adminClient, makePerson, client } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";
import { runOnboardingReminders } from "../server/onboarding.mjs";

const TODAY = "2026-12-11";
const KEY = "IO-test-key-9876", TENANT = "T-test-tenant-3456";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
const PDF = Buffer.from("%PDF-1.4 test");
let t, admin, hr, staff, mails = [], fake, seen = [], dept;
before(async () => {
  fake = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => { b += c; });
    req.on("end", () => {
      const u = new URL(req.url, "http://x"), out = (code, o) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      if (req.headers["x-tenant-id"] !== TENANT || req.headers["x-api-key"] !== KEY) return out(401, { code: "AUTH4012", message: "Token not found" });
      if (u.pathname.endsWith("/send-template-message")) { seen.push(JSON.parse(b)); return out(200, { id: 1, referenceId: "wamid.1", messageStatus: "accepted" }); }
      out(404, { error: "not found" });
    });
  });
  await new Promise((r) => fake.listen(0, r));
  t = await boot({ FAKE_TODAY: TODAY, PUBLIC_URL: "https://hr.example.test" });
  t.app.ctx.waBases = { iomnihub: `http://127.0.0.1:${fake.address().port}/io` }; t.app.ctx.waJobs = [];
  setTransport(async (m) => { mails.push(m); });
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-601", name_ar: "موارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  staff = await makePerson(t.base, admin, { emp_no: "NAMA-602", name_ar: "موظف", name_en: "Staff Person", join_date: "2020-01-01" }, "staff");
  dept = (await admin.get("/api/departments")).data.items[0];
});
after(async () => { setTransport(undefined); await t.close(); fake.close(); });

let mailNo = 0; // one company e-mail per person: each new starter gets their own
const BASICS = () => ({ name_ar: "موظف جديد", name_en: "New Starter", mobile: "+96890000777", email: `new.starter${++mailNo}@example.test`, department_id: dept.id,
  job_title: "Sales | المبيعات", join_date: "2026-12-14", shift: 6 });
const newEmployee = async (extra = {}) => { const r = await hr.c.post("/api/onboarding/employees", { ...BASICS(), ...extra }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };
const issue = async (empId) => { const r = await hr.c.post(`/api/employees/${empId}/activation`); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };
const activate = async (token, password = "MyOwnPass#1") => { const c = client(t.base); const r = await c.post("/api/activate", { token, password }); return { c, r }; };
const auditText = () => JSON.stringify(t.db.prepare("SELECT * FROM audit_log").all());

test("new employee: the basics only; the login is created with no password shown, typed or logged", async () => {
  assert.equal((await staff.c.post("/api/onboarding/employees", BASICS())).status, 403);
  assert.equal((await hr.c.post("/api/onboarding/employees", { ...BASICS(), mobile: "" })).data.field, "mobile");
  assert.equal((await hr.c.post("/api/onboarding/employees", { ...BASICS(), mobile: "+96812" })).data.field, "mobile");
  assert.equal((await hr.c.post("/api/onboarding/employees", { ...BASICS(), job_title: "" })).data.field, "job_id", "the job title is chosen from the list");
  const r = await hr.c.post("/api/onboarding/employees", BASICS());
  assert.equal(r.status, 201);
  assert.match(r.data.employee.emp_no, /^NAMA-\d+$/);
  assert.equal(r.data.user.username, r.data.employee.emp_no.toLowerCase());
  const text = JSON.stringify(r.data);
  assert.ok(!/password/i.test(text), "no password in the answer");
  assert.equal(r.data.employee.mobile, "+96890000777"); assert.equal(r.data.employee.shift, 6); assert.equal(r.data.employee.job_title, "Sales | المبيعات");
  // nobody can sign in before activating (no password exists that anyone knows)
  for (const pw of ["", "2026", r.data.employee.emp_no, "Passw0rd!"]) assert.equal((await client(t.base).post("/api/login", { username: r.data.user.username, password: pw })).status, 401);
  assert.ok(!/tempPassword|"password"/.test(auditText()));
  const st = (await hr.c.get(`/api/employees/${r.data.employee.id}/onboarding`)).data.onboarding;
  assert.equal(st.status, "not_sent");
});

test("the activation link: random, stored only as a hash, single-use, 48 hours; a new one replaces the old one", async () => {
  const { employee: e, user } = await newEmployee();
  assert.equal((await staff.c.post(`/api/employees/${e.id}/activation`)).status, 403);
  const a = await issue(e.id);
  assert.match(a.link, /^https:\/\/hr\.example\.test\/#\/activate\/[A-Za-z0-9_-]{40,}$/);
  const hours = (Date.parse(a.expires_at) - Date.now()) / 3600e3; assert.ok(hours > 47.9 && hours <= 48, "48 hours");
  // only the hash is kept; the token is nowhere in the database or the audit log
  const rows = t.db.prepare("SELECT * FROM activation_tokens WHERE user_id=?").all(user.id);
  assert.equal(rows.length, 1); assert.match(rows[0].token_hash, /^[0-9a-f]{64}$/); assert.notEqual(rows[0].token_hash, a.token);
  assert.ok(!auditText().includes(a.token));
  assert.equal((await hr.c.get(`/api/employees/${e.id}/onboarding`)).data.onboarding.status, "sent");
  // a new link: the old one stops working
  const b = await issue(e.id);
  assert.equal((await client(t.base).post("/api/activate/check", { token: a.token })).status, 410);
  const chk = await client(t.base).post("/api/activate/check", { token: b.token });
  assert.equal(chk.status, 200); assert.equal(chk.data.username, user.username);
  // the password rules; then activated and signed in
  assert.equal((await activate(b.token, "short")).r.status, 400);
  const { c, r } = await activate(b.token);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const me = (await c.get("/api/me")).data;
  assert.equal(me.user.username, user.username); assert.equal(me.user.mustChange, false); assert.equal(me.onboarding.state, "active");
  // used once only
  assert.equal((await activate(b.token, "Another#Pass2")).r.status, 410);
  assert.equal((await client(t.base).post("/api/activate/check", { token: b.token })).status, 410);
  // the chosen password works; it is in no log
  assert.equal((await client(t.base).post("/api/login", { username: user.username, password: "MyOwnPass#1" })).status, 200);
  assert.ok(!auditText().includes("MyOwnPass#1"));
  assert.equal((await hr.c.get(`/api/employees/${e.id}/onboarding`)).data.onboarding.status, "activated");
  assert.equal((await hr.c.post(`/api/employees/${e.id}/activation`)).status, 409, "already activated");
  // nonsense tokens
  assert.equal((await client(t.base).post("/api/activate/check", { token: "x" })).status, 410);
});

test("an expired link is refused and shows as expired with Resend", async () => {
  const { employee: e } = await newEmployee();
  const a = await issue(e.id);
  t.db.prepare("UPDATE activation_tokens SET expires_at=? WHERE id=?").run(new Date(Date.now() - 1000).toISOString(), a.token_id);
  assert.equal((await activate(a.token)).r.status, 410);
  assert.equal((await hr.c.get(`/api/employees/${e.id}/onboarding`)).data.onboarding.status, "expired");
  const L = (await hr.c.get("/api/onboarding?list=activation")).data;
  assert.equal(L.items.find((x) => x.employee_id === e.id).status, "expired"); assert.ok(L.counts.expired >= 1);
  const b = await issue(e.id); // Resend
  assert.equal((await activate(b.token)).r.status, 200);
});

test("sending: the wa.me link and its message, e-mail, the WhatsApp API — each send recorded (who, how, when)", async () => {
  const { employee: e, user } = await newEmployee();
  const a = await issue(e.id);
  assert.ok(a.wa_url.startsWith("https://wa.me/96890000777?text="));
  const text = decodeURIComponent(a.wa_url.split("?text=")[1]);
  for (const s of ["أهلاً بك في نماء", "Welcome to Nama", user.username, a.link, "48", "contact HR", "الموارد البشرية"]) assert.ok(text.includes(s), s);
  assert.equal(a.email_ok, true); assert.equal(a.api_ok, false);
  // WhatsApp (HR's own): recorded
  assert.equal((await hr.c.post(`/api/employees/${e.id}/activation/send`, { token: a.token, channel: "whatsapp" })).status, 200);
  // e-mail: the same message, in the person's language only (Arabic here), with the activation button
  assert.equal((await hr.c.post(`/api/employees/${e.id}/activation/send`, { token: a.token, channel: "email" })).status, 200);
  const m = mails.find((x) => x.to === e.email);
  assert.ok(m && m.text.includes(a.link) && m.text.includes(user.username) && /مرحباً بك في نماء$/.test(m.subject), m && m.subject);
  assert.ok(!m.text.includes("Welcome to Nama") && m.html.includes('dir="rtl"') && m.html.includes(a.link), "Arabic only, right to left");
  // the WhatsApp API: only when set up
  assert.equal((await hr.c.post(`/api/employees/${e.id}/activation/send`, { token: a.token, channel: "api" })).status, 409);
  assert.equal((await admin.put("/api/settings/whatsapp", { provider: "iomnihub", iomni: { tenant: TENANT, key: KEY, sender: "96890000099", tplArName: "hr_notification_ar", tplArLang: "ar" }, enabled: true })).data.ready, true);
  assert.equal((await hr.c.post(`/api/employees/${e.id}/activation/send`, { token: a.token, channel: "api" })).status, 200);
  assert.equal(seen.at(-1).to, "96890000777"); assert.equal(seen.at(-1).whatsappNumber, "96890000099");
  assert.equal(seen.at(-1).templateName, "nama_onboarding_link", "the onboarding template"); assert.equal(seen.at(-1).bodyVariables[1], a.link);
  // a wrong or old token can't be used to send
  assert.equal((await hr.c.post(`/api/employees/${e.id}/activation/send`, { token: "nope".repeat(10), channel: "whatsapp" })).status, 410);
  const s = (await hr.c.get(`/api/employees/${e.id}/onboarding`)).data.onboarding.sends;
  assert.deepEqual(s.map((x) => x.channel).sort(), ["api", "email", "whatsapp"]);
  assert.ok(s.every((x) => x.by_username === "nama-601" && x.at && x.ok === 1));
  assert.ok(!auditText().includes(a.token));
  await admin.put("/api/settings/whatsapp", { enabled: false });
});

/** A new person, activated and signed in: { e, c } */
async function activated(extra = {}) {
  const { employee: e } = await newEmployee(extra);
  const a = await issue(e.id);
  const { c, r } = await activate(a.token);
  assert.equal(r.status, 200);
  return { e, c };
}
const up = async (c, e, q, buf = PDF, type = "application/pdf") => { const r = await c.upload(`/api/employees/${e.id}/files?${q}`, buf, type); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.file; };
async function fillAll(c, e, { omani = true } = {}) {
  const front = await up(c, e, "kind=doc&doc_type=civil_id&name=front.pdf"), back = await up(c, e, "kind=doc&doc_type=civil_id&name=back.pdf");
  let r = await c.put("/api/onboarding/me/step/id", { done: true, files: { civil_front: front.id, civil_back: back.id },
    values: { civil_id: "90000777", civil_id_expiry: "2030-05-01", dob: "1995-02-03", gender: "male", nationality: omani ? "OM" : "IN", name_en: "New Starter", name_ar: "موظف جديد" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const photo = await up(c, e, "kind=photo&name=me.png", PNG, "image/png");
  r = await c.put("/api/onboarding/me/step/photo", { done: true, files: { photo: photo.id } }); assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await c.put("/api/onboarding/me/step/contact", { done: true, values: { address: "Way 1234, Al Khuwair", personal_email: "starter@example.test",
    emergency_name: "Sample Parent", emergency_relation: "father", emergency_phone: "+96890000778" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return { front, photo };
}

test("Complete your profile: a draft (the profile isn't touched), required steps, passport for non-Omanis, one pending change", async () => {
  const { e, c } = await activated();
  let me = (await c.get("/api/onboarding/me")).data;
  assert.equal(me.state, "active"); assert.deepEqual(me.required, ["id", "passport", "photo", "contact"], "nationality unknown yet: passport too");
  assert.equal((await staff.c.get("/api/onboarding/me")).status, 404, "nothing to complete for existing staff");
  // nothing yet: submit refused, naming the first missing step
  let s = await c.post("/api/onboarding/me/submit");
  assert.equal(s.status, 400); assert.equal(s.data.error, "steps_missing");
  // a step can't be marked done half-filled
  assert.equal((await c.put("/api/onboarding/me/step/contact", { done: true, values: { address: "Somewhere" } })).data.error, "step_incomplete");
  assert.equal((await c.put("/api/onboarding/me/step/contact", { values: { emergency_phone: "+9681" } })).data.field, "emergency_phone", "the phone is checked");
  // the bank step: the usual checks (an IBAN that isn't valid is refused)
  assert.equal((await c.put("/api/onboarding/me/step/bank", { values: { bank_iban: "OM00 1234" } })).data.field, "bank_iban");
  const { photo } = await fillAll(c, e, { omani: false });
  // a non-Omani: the passport is still needed
  me = (await c.get("/api/onboarding/me")).data;
  assert.deepEqual(me.required, ["id", "passport", "photo", "contact"]);
  assert.equal((await c.post("/api/onboarding/me/submit")).data.field, "passport");
  const pass = await up(c, e, "kind=doc&doc_type=passport&name=pass.pdf");
  assert.equal((await c.put("/api/onboarding/me/step/passport", { done: true, files: { passport: pass.id }, values: { passport_no: "P0000777", passport_expiry: "2031-01-01" } })).status, 200);
  // a file of the wrong kind is refused
  assert.equal((await c.put("/api/onboarding/me/step/passport", { files: { passport: photo.id } })).data.field, "passport");
  // the profile itself hasn't changed: no civil ID, no photo yet
  const before = t.db.prepare("SELECT civil_id, photo_file_id, address FROM employees WHERE id=?").get(e.id);
  assert.deepEqual({ ...before }, { civil_id: null, photo_file_id: null, address: null });
  s = await c.post("/api/onboarding/me/submit");
  assert.equal(s.status, 200, JSON.stringify(s.data));
  const pcs = t.db.prepare("SELECT * FROM profile_changes WHERE employee_id=?").all(e.id);
  assert.equal(pcs.length, 1, "one pending change"); assert.equal(pcs[0].source, "onboarding"); assert.equal(pcs[0].status, "pending");
  const ch = JSON.parse(pcs[0].changes);
  assert.deepEqual(ch.civil_id, [null, "90000777"]); assert.deepEqual(ch.photo_file_id, [null, photo.id]); assert.equal(ch.nationality[1], "IN");
  // the general "profile changes" list leaves it to the New employees page
  assert.ok(!(await hr.c.get("/api/profile-changes")).data.items.some((x) => x.employee_id === e.id));
  assert.equal((await hr.c.post(`/api/profile-changes/${pcs[0].id}/confirm`)).status, 409);
  assert.equal((await c.put("/api/onboarding/me/step/contact", { values: { address: "x" } })).status, 409, "with HR: no more edits");
  assert.equal((await c.get("/api/me")).data.onboarding.state, "submitted");
});

test("an Omani skips the passport; HR returns with a note → the person fixes and resubmits → HR approves and the profile is saved", async () => {
  const { e, c } = await activated({ name_en: "Omani Starter", mobile: "+96890000779", email: "" });
  const { photo } = await fillAll(c, e, { omani: true });
  assert.deepEqual((await c.get("/api/onboarding/me")).data.required, ["id", "photo", "contact"]);
  assert.equal((await c.post("/api/onboarding/me/submit")).status, 200);
  assert.ok((await hr.c.get("/api/me")).data.pendingOnboarding >= 1);
  const R = (await hr.c.get("/api/onboarding?list=review")).data.items.find((x) => x.employee_id === e.id);
  assert.ok(R, "in the review list"); assert.equal(R.draft.values.civil_id, "90000777"); assert.ok(R.files.some((f) => f.id === photo.id), "with the documents");
  assert.equal((await staff.c.get("/api/onboarding?list=review")).status, 403);
  assert.equal((await staff.c.post(`/api/onboarding/${e.id}/approve`)).status, 403);
  // returned: a note is needed; the person is told and can edit again
  assert.equal((await hr.c.post(`/api/onboarding/${e.id}/return`, {})).data.field, "note");
  assert.equal((await hr.c.post(`/api/onboarding/${e.id}/return`, { note: "The civil ID back side is blurred" })).status, 200);
  const me = (await c.get("/api/me")).data;
  assert.equal(me.onboarding.state, "returned"); assert.equal(me.onboarding.note, "The civil ID back side is blurred");
  assert.equal(t.db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND body_en LIKE '%blurred%'").get(me.user.id).n, 1);
  assert.equal((await hr.c.post(`/api/onboarding/${e.id}/approve`)).status, 409, "nothing to approve while it's with the person");
  const back2 = await up(c, e, "kind=doc&doc_type=civil_id&name=back2.pdf");
  assert.equal((await c.put("/api/onboarding/me/step/id", { files: { civil_back: back2.id } })).status, 200);
  assert.equal((await c.post("/api/onboarding/me/submit")).status, 200);
  assert.equal(t.db.prepare("SELECT count(*) n FROM profile_changes WHERE employee_id=? AND source='onboarding'").get(e.id).n, 2);
  // approved: the values and the photo are on the profile
  assert.equal((await hr.c.post(`/api/onboarding/${e.id}/approve`)).status, 200);
  const emp = t.db.prepare("SELECT * FROM employees WHERE id=?").get(e.id);
  assert.equal(emp.civil_id, "90000777"); assert.equal(emp.nationality, "OM"); assert.equal(emp.photo_file_id, photo.id); assert.equal(emp.emergency_relation, "father");
  assert.equal(emp.emergency_phone, "+96890000778"); assert.equal(emp.address, "Way 1234, Al Khuwair");
  assert.equal((await c.get("/api/me")).data.onboarding.state, "approved");
  assert.equal(t.db.prepare("SELECT status FROM profile_changes WHERE employee_id=? ORDER BY id DESC").get(e.id).status, "confirmed");
  // from now on the usual rules: the person's own change goes to HR to verify (a normal profile change)
  assert.equal((await c.put(`/api/employees/${e.id}/contact`, { address: "Way 99" })).status, 200);
  assert.equal(t.db.prepare("SELECT count(*) n FROM profile_changes WHERE employee_id=? AND source='contact' AND status='pending'").get(e.id).n, 1);
  // a photo upload now updates the profile at once (as before)
  const p2 = await up(c, e, "kind=photo&name=me2.png", PNG, "image/png");
  assert.equal(t.db.prepare("SELECT photo_file_id FROM employees WHERE id=?").get(e.id).photo_file_id, p2.id);
});

test("reminders: not submitted 3 days after activation → the person is reminded once, then weekly; HR sees the days waiting", async () => {
  const { e, c } = await activated({ name_en: "Slow Starter", mobile: "+96890000780" });
  const uid = (await c.get("/api/me")).data.user.id;
  const n = () => t.db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND link='#/onboarding/me'").get(uid).n;
  const run = (d) => runOnboardingReminders(t.app.ctx, d);
  run("2026-12-13"); assert.equal(n(), 0, "2 days: not yet");
  run("2026-12-14"); assert.equal(n(), 1, "3 days");
  run("2026-12-14"); assert.equal(n(), 1, "once a day at most");
  run("2026-12-20"); assert.equal(n(), 1);
  run("2026-12-21"); assert.equal(n(), 2, "a week later");
  t.app.ctx.fakeToday = "2026-12-16";
  const I = (await hr.c.get("/api/onboarding?list=incomplete")).data.items.find((x) => x.employee_id === e.id);
  assert.equal(I.days_waiting, 5); assert.equal(I.status, "activated");
  t.app.ctx.fakeToday = TODAY;
  // submitted: no more reminders
  await fillAll(c, e);
  await c.post("/api/onboarding/me/submit");
  run("2026-12-30"); assert.equal(n(), 2);
});
