// Interview invitations and reminders to candidates: the interview type is required (a set place with its Google Maps
// link · online with the meeting link · another place), the candidate's own language only, the date written out, its own
// WhatsApp templates (never the general template, never a portal link), e-mail with the same content; a reminder the day
// before to the candidate and the interviewers — not for a cancelled interview; a moved interview gets a new invitation.
// Meta is a fake local server here and every person, number and place is made up.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";
import { runInterviewReminders } from "../server/recruitment.mjs";
import { whenText } from "../server/when-text.mjs";

const TOKEN = "EAAG-test-token-0123456789-wxyz", MAPS = "https://maps.google.com/?q=23.5880,58.3829";
let t, admin, hr, panel, fake, seen = [], mails = [];
const S = {};
before(async () => {
  fake = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => { b += c; });
    req.on("end", () => { seen.push(JSON.parse(b)); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ messages: [{ id: "wamid.T" + seen.length }] })); });
  });
  await new Promise((r) => fake.listen(0, r));
  t = await boot({ FAKE_TODAY: "2026-12-13", PUBLIC_URL: "https://hr.example.test" });
  t.app.ctx.waBases = { meta: `http://127.0.0.1:${fake.address().port}/meta` }; t.app.ctx.waJobs = [];
  setTransport(async (m) => { mails.push(m); });
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-971", name_ar: "موارد تجريبي", name_en: "Test HR", join_date: "2022-01-01" }, "hr");
  panel = await makePerson(t.base, admin, { emp_no: "NAMA-972", name_ar: "مقابل تجريبي", name_en: "Test Panel", join_date: "2022-01-01" }, "staff");
  const r = await hr.c.put("/api/recruitment/settings", { places: [{ ar: "المكتب الرئيسي", en: "Head office", maps: MAPS, default: true }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  S.place = (await hr.c.get("/api/recruitment/settings")).data.settings.places[0];
  const ar = await hr.c.post("/api/candidates", { name_ar: "مرشحة تجريبية", name_en: "Test Candidate A", mobile: "+96891000101", email: "a@example.test", position_ar: "محاسبة", position_en: "Accountant" });
  const en = await hr.c.post("/api/candidates", { name_ar: "مرشح تجريبي", name_en: "Test Candidate B", mobile: "+96891000102", email: "b@example.test", position_ar: "مهندس", position_en: "Engineer", lang: "en" });
  S.ar = ar.data.candidate; S.en = en.data.candidate;
  assert.equal(S.en.lang, "en");  // these tests check WhatsApp on its own (Settings › WhatsApp & E-mail: "WhatsApp"); "Both" is checked at the end
  const ch = await admin.put("/api/settings/messages", { channels: { interview_invite: "whatsapp", interview_reminder: "whatsapp", interview_cancelled: "whatsapp", application_update: "whatsapp" } });
  assert.equal(ch.status, 200, JSON.stringify(ch.data));
});
after(async () => { setTransport(undefined); await t.close(); fake.close(); });
const iv = (cand, b) => hr.c.post(`/api/candidates/${cand.id}/interviews`, { at: "2026-12-14T10:00", panel: [panel.emp.id], ...b });

test("the date and time are written out in each language", () => {
  assert.equal(whenText("2026-12-14T10:00", "ar"), "الاثنين 14 ديسمبر 2026، الساعة 10:00 صباحاً");
  assert.equal(whenText("2026-12-14T10:00", "en"), "Monday 14 December 2026, 10:00 AM");
  assert.equal(whenText("2026-12-15T16:30", "en"), "Tuesday 15 December 2026, 4:30 PM");
  assert.equal(whenText("2026-12-15T12:00", "ar"), "الثلاثاء 15 ديسمبر 2026، الساعة 12:00 مساءً");
});

test("the interview type is required and each type needs its own field: never an interview without a place or a link", async () => {
  let r = await iv(S.ar, { place: "Somewhere" });
  assert.equal(r.status, 400); assert.equal(r.data.field, "kind"); assert.equal(r.data.error, "required");
  r = await iv(S.ar, { kind: "place" });
  assert.equal(r.data.field, "place_id");
  r = await iv(S.ar, { kind: "online" });
  assert.equal(r.data.field, "online_link"); assert.equal(r.data.error, "required");
  r = await iv(S.ar, { kind: "online", online_link: "teams meeting" });
  assert.equal(r.data.field, "online_link", "a link starts with https://");
  r = await iv(S.ar, { kind: "other" });
  assert.equal(r.data.field, "place");
  r = await iv(S.ar, { kind: "other", place: "قاعة فندق تجريبية", maps_url: "not a link" });
  assert.equal(r.data.field, "maps_url");
  // a Google Maps link on each set place, checked
  r = await hr.c.put("/api/recruitment/settings", { places: [{ ...S.place, maps: "maps.google.com" }] });
  assert.equal(r.status, 400); assert.equal(r.data.field, "place_maps_0");
  // only what the type needs is kept
  r = await iv(S.ar, { kind: "place", place_id: S.place.id, online_link: "https://meet.example.test/x", place: "ignored" });
  assert.equal(r.status, 201);
  assert.deepEqual({ ...t.db.prepare("SELECT kind, place, place_id, online_link, maps_url, invited_at FROM rec_interviews WHERE id=?").get(r.data.id) },
    { kind: "place", place: "المكتب الرئيسي · Head office", place_id: S.place.id, online_link: null, maps_url: null, invited_at: null });
  t.db.prepare("DELETE FROM rec_panel WHERE interview_id=?").run(r.data.id); t.db.prepare("DELETE FROM rec_interviews WHERE id=?").run(r.data.id);
});

test("WhatsApp: the candidate's own language and its own template; {{3}} the date written out, {{4}} place + Maps link / meeting link", async () => {
  await admin.put("/api/settings/whatsapp", { provider: "meta", meta: { phoneId: "123456789012", template: "nama_notification", token: TOKEN }, enabled: true });
  seen = []; mails = [];
  let r = await iv(S.ar, { kind: "place", place_id: S.place.id, invite_candidate: true });
  assert.equal(r.status, 201, JSON.stringify(r.data)); S.ivAr = r.data.id;
  assert.equal(r.data.message.via, "whatsapp");
  let m = seen.find((x) => x.to === "96891000101").template;
  assert.equal(m.name, "nama_interview_invite"); assert.equal(m.language.code, "ar");
  assert.deepEqual(m.components, [{ type: "body", parameters: ["مرشحة تجريبية", "محاسبة", "الاثنين 14 ديسمبر 2026، الساعة 10:00 صباحاً", `المكتب الرئيسي — ${MAPS}`].map((text) => ({ type: "text", text })) }], "no button, no portal link");
  assert.ok(!seen.some((x) => x.template.name === "nama_notification" && x.to === "96891000101"), "never the general template");
  assert.equal(mails.filter((x) => x.to === "a@example.test").length, 0, "WhatsApp went: no e-mail");
  // the wa.me text for HR: Arabic only
  assert.ok(!/Dear|interview/i.test(r.data.message.text));

  seen = [];
  r = await iv(S.en, { kind: "online", online_link: "https://teams.example.test/meet/123", invite_candidate: true });
  assert.equal(r.status, 201); S.ivEn = r.data.id;
  m = seen.find((x) => x.to === "96891000102").template;
  assert.equal(m.name, "nama_interview_invite_en"); assert.equal(m.language.code, "en");
  assert.deepEqual(m.components[0].parameters.map((p) => p.text), ["Test Candidate B", "Engineer", "Monday 14 December 2026, 10:00 AM", "https://teams.example.test/meet/123"]);

  seen = [];
  r = await iv(S.en, { at: "2026-12-16T09:00", kind: "other", place: "Test hotel hall", maps_url: "https://maps.google.com/?q=1,2", invite_candidate: true });
  assert.equal(seen.find((x) => x.to === "96891000102").template.components[0].parameters[3].text, "Test hotel hall — https://maps.google.com/?q=1,2");
  S.ivOther = r.data.id;

  // the interviewers: the same written-out date, in their notification
  const n = t.db.prepare("SELECT body_ar, body_en FROM notifications WHERE link=?").get(`#/assessment/${S.ivAr}`);
  assert.ok(n.body_ar.includes("الاثنين 14 ديسمبر 2026، الساعة 10:00 صباحاً") && n.body_ar.includes("المكتب الرئيسي"), n.body_ar);
  assert.ok(n.body_en.includes("Monday 14 December 2026, 10:00 AM") && n.body_en.includes("Head office"), n.body_en);
});

test("no template in the candidate's language: never the other language nor the general template — e-mail in their language", async () => {
  await admin.put("/api/settings/whatsapp", { purposes: { interview_invite: { en: { name: "" } } } });
  seen = []; mails = [];
  const r = await iv(S.en, { at: "2026-12-17T11:00", kind: "other", place: "Test office", invite_candidate: true });
  assert.equal(r.data.message.via, "email");
  assert.equal(seen.filter((x) => x.to === "96891000102").length, 0, "no WhatsApp at all to the candidate");
  const mail = mails.find((x) => x.to === "b@example.test");
  assert.match(mail.subject, /Interview invitation$/);
  assert.ok(mail.text.includes("Thursday 17 December 2026, 11:00 AM") && mail.text.includes("Test office") && mail.text.includes("Engineer"), mail.text);
  assert.ok(!/[؀-ۿ]/.test(mail.text + mail.html), "no Arabic in an English e-mail");
  assert.ok(!mail.text.includes("hr.example.test"), "no portal link");
  await admin.put("/api/settings/whatsapp", { purposes: { interview_invite: { en: { name: "nama_interview_invite_en" } } } });
  t.db.prepare("UPDATE rec_interviews SET status='cancelled' WHERE id=?").run(r.data.id);
});

test("the reminder the day before: the candidate (its own template) and the interviewers; not when cancelled; once", async () => {
  // tomorrow is 14 December: the Arabic candidate's (invited) and the English candidate's online one
  await hr.c.put(`/api/interviews/${S.ivEn}`, { status: "cancelled" });
  seen = [];
  const n = await runInterviewReminders(t.app.ctx, "2026-12-13");
  assert.equal(n, 1, "the cancelled interview is not reminded");
  const m = seen.find((x) => x.to === "96891000101").template;
  assert.equal(m.name, "nama_interview_reminder"); assert.equal(m.language.code, "ar");
  assert.equal(m.components[0].parameters[2].text, "الاثنين 14 ديسمبر 2026، الساعة 10:00 صباحاً");
  assert.ok(!seen.some((x) => x.to === "96891000102"), "nothing to the cancelled one");
  const note = t.db.prepare("SELECT body_ar, body_en FROM notifications WHERE title_en='Reminder: job interview tomorrow' AND link=?").get(`#/assessment/${S.ivAr}`);
  assert.ok(note && note.body_en.includes("Monday 14 December 2026, 10:00 AM"), "the interviewers are reminded");
  seen = [];
  assert.equal(await runInterviewReminders(t.app.ctx, "2026-12-13"), 0, "once only");
  assert.equal(seen.length, 0);
});

test("a moved interview: a new invitation, and the reminder for its new day", async () => {
  seen = [];
  const r = await hr.c.put(`/api/interviews/${S.ivOther}`, { at: "2026-12-18T13:00" });
  assert.equal(r.status, 200); assert.equal(r.data.message.via, "whatsapp");
  const m = seen.find((x) => x.to === "96891000102").template;
  assert.equal(m.name, "nama_interview_invite_en");
  assert.equal(m.components[0].parameters[2].text, "Friday 18 December 2026, 1:00 PM");
  // a new place given: the type is checked again
  assert.equal((await hr.c.put(`/api/interviews/${S.ivOther}`, { kind: "online" })).data.field, "online_link");
  seen = [];
  assert.equal(await runInterviewReminders(t.app.ctx, "2026-12-15"), 0, "not reminded for the old day");
  assert.equal(await runInterviewReminders(t.app.ctx, "2026-12-17"), 1);
  assert.equal(seen.find((x) => x.to === "96891000102").template.name, "nama_interview_reminder_en");
});

test("Settings › WhatsApp: the two interview templates by default, each with a Send test (sample values only)", async () => {
  const s = (await admin.get("/api/settings/whatsapp")).data;
  assert.deepEqual(s.purposes.interview_invite.ar, { name: "nama_interview_invite", lang: "ar" });
  assert.deepEqual(s.purposes.interview_invite.en, { name: "nama_interview_invite_en", lang: "en" });
  assert.deepEqual(s.purposes.interview_reminder.ar, { name: "nama_interview_reminder", lang: "ar" });
  assert.deepEqual(s.purposes.interview_reminder.en, { name: "nama_interview_reminder_en", lang: "en" });
  assert.deepEqual(s.purposes.interview_reminder.body, ["name", "job", "when", "place"]);
  seen = [];
  const x = (await admin.post("/api/settings/whatsapp/test", { to: "+968 9000 0009", lang: "en", purpose: "interview_reminder" })).data;
  assert.equal(x.ok, true); assert.equal(x.template, "nama_interview_reminder_en");
  assert.deepEqual(seen[0].template.components[0].parameters.map((p) => p.text).slice(0, 3), ["Test person", "Test position", "Monday 14 December 2026, 10:00 AM"]);
});

test("moving: the panel is told; HR can untick the new invitation; a cancelled interview can't be moved", async () => {
  seen = [];
  let r = await hr.c.put(`/api/interviews/${S.ivOther}`, { at: "2026-12-19T09:30", kind: "place", place_id: S.place.id, invite_candidate: false });
  assert.equal(r.status, 200); assert.equal(r.data.message, null, "unticked: no new invitation");
  assert.equal(seen.filter((x) => x.to === "96891000102").length, 0);
  const n = t.db.prepare("SELECT body_en FROM notifications WHERE title_en='A job interview was moved' AND link=? ORDER BY id DESC").get(`#/assessment/${S.ivOther}`);
  assert.ok(n && n.body_en.includes("Saturday 19 December 2026, 9:30 AM") && n.body_en.includes("Head office"), "the panel is told the new time and place");
  r = await hr.c.put(`/api/interviews/${S.ivEn}`, { at: "2026-12-20T10:00" });
  assert.equal(r.status, 409, "the cancelled interview stays cancelled");
});

test("cancellation: the candidate is told in their language only when HR ticks it", async () => {
  const a = await iv(S.ar, { at: "2026-12-21T10:00", kind: "place", place_id: S.place.id, invite_candidate: true });
  const b = await iv(S.ar, { at: "2026-12-22T10:00", kind: "place", place_id: S.place.id, invite_candidate: true });
  seen = [];
  let r = await hr.c.put(`/api/interviews/${a.data.id}`, { status: "cancelled" });
  assert.equal(r.data.message, null); assert.equal(seen.length, 0, "not ticked: nothing sent");
  r = await hr.c.put(`/api/interviews/${b.data.id}`, { status: "cancelled", notify_candidate: true });
  assert.equal(r.data.message.via, "whatsapp");
  const m = seen.find((x) => x.to === "96891000101").template;
  assert.equal(m.name, "nama_interview_cancelled"); assert.equal(m.language.code, "ar");
  assert.deepEqual(m.components[0].parameters.map((p) => p.text), ["مرشحة تجريبية", "محاسبة", "الثلاثاء 22 ديسمبر 2026، الساعة 10:00 صباحاً"]);
});

test("rejection: its own template in the candidate's language, never the general one; e-mail in their language otherwise", async () => {
  seen = []; mails = [];
  let r = await hr.c.post(`/api/candidates/${S.en.id}/status`, { status: "rejected", reason: "Made-up reason", send_message: true });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.message.via, "whatsapp");
  const m = seen.find((x) => x.to === "96891000102").template;
  assert.equal(m.name, "nama_application_update_en"); assert.equal(m.language.code, "en");
  assert.deepEqual(m.components[0].parameters.map((p) => p.text), ["Test Candidate B", "Engineer"]);
  assert.ok(!seen.some((x) => x.template.name === "nama_notification"), "never the general template");
  // no Arabic rejection template: e-mail, Arabic only
  await admin.put("/api/settings/whatsapp", { purposes: { application_update: { ar: { name: "" } } } });
  seen = [];
  r = await hr.c.post(`/api/candidates/${S.ar.id}/status`, { status: "rejected", reason: "Made-up reason", send_message: true });
  assert.equal(r.data.message.via, "email"); assert.equal(seen.length, 0);
  const mail = mails.find((x) => x.to === "a@example.test");
  assert.ok(mail.text.includes("محاسبة") && !/Dear|position/i.test(mail.text), mail.text);
});

test("Both (the default): WhatsApp and the same text by e-mail in the candidate's language; “Send by e-mail” again; one log", async () => {
  await admin.put("/api/settings/messages", { channels: { interview_invite: "both", interview_reminder: "both", interview_cancelled: "both", application_update: "both" } });
  const c = (await hr.c.post("/api/candidates", { name_ar: "مرشح ثالث تجريبي", name_en: "Test Candidate C", mobile: "+96891000103", email: "c@example.test", position_ar: "مصمم", position_en: "Designer", lang: "en" })).data.candidate;
  seen = []; mails = [];
  let r = await iv(c, { at: "2026-12-21T09:00", kind: "place", place_id: S.place.id, invite_candidate: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.message.via, "both");
  assert.equal(seen.find((x) => x.to === "96891000103").template.name, "nama_interview_invite_en");
  const mail = mails.find((x) => x.to === "c@example.test");
  assert.match(mail.subject, /Interview invitation$/);
  assert.ok(mail.text.includes("Monday 21 December 2026, 9:00 AM") && mail.html.includes('dir="ltr"') && !/[؀-ۿ]/.test(mail.text + mail.html), "English only, left to right");
  assert.equal(r.data.message.email, "c@example.test"); assert.equal(r.data.message.email_ok, true);
  // “Send by e-mail”: the same invitation, by e-mail only
  seen = []; mails = [];
  r = await hr.c.post(`/api/candidates/${c.id}/message`, { kind: "invite", interview_id: r.data.id });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.message.via, "email");
  assert.equal(seen.length, 0, "no WhatsApp"); assert.equal(mails.filter((x) => x.to === "c@example.test").length, 1);
  // WhatsApp can't go (Meta refuses): the e-mail goes and the log says why
  await admin.put("/api/settings/messages", { channels: { application_update: "whatsapp" } });
  t.app.ctx.waBases = { meta: "http://127.0.0.1:9/nowhere" };
  mails = [];
  r = await hr.c.post(`/api/candidates/${c.id}/status`, { status: "rejected", reason: "Made-up reason", send_message: true });
  assert.equal(r.data.message.via, "email");
  assert.ok(mails.find((x) => x.to === "c@example.test"), "e-mail instead of WhatsApp");
  t.app.ctx.waBases = { meta: `http://127.0.0.1:${fake.address().port}/meta` };
  const log = (await admin.get("/api/settings/messages/log?type=application_update")).data.items;
  assert.ok(log.find((x) => x.channel === "whatsapp" && !x.ok && /reach|refused/i.test(x.reason)), JSON.stringify(log));
  assert.ok(log.find((x) => x.channel === "email" && x.ok && x.to === "c@example.test" && /instead/.test(x.reason)), "the e-mail row says why");
  // no address: “Send by e-mail” refuses with a clear reason
  const d = (await hr.c.post("/api/candidates", { name_en: "Test Candidate D", mobile: "+96891000104", position_en: "Driver", lang: "en" })).data.candidate;
  r = await hr.c.post(`/api/candidates/${d.id}/message`, { kind: "reject" });
  assert.equal(r.status, 400); assert.equal(r.data.field, "email");
});
