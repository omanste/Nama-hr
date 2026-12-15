// My notifications: each person chooses WhatsApp and e-mail for each group of notifications; until they change one, the
// company default Admin set for the group applies. "WhatsApp: managers only" still holds. The portal keeps everything.
// WhatsApp goes to a fake local server and e-mail to a test transport — nothing real is sent. Made-up people only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { notify, setTransport } from "../server/notify.mjs";
import { channelsFor, noticePrefs } from "../server/notice-groups.mjs";

const TOKEN = "EAAG-test-token-prefs-0123456789";
let t, admin, staff, mgr, fake, wa = [], mail = [];
before(async () => {
  fake = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => { b += c; });
    req.on("end", () => { wa.push(JSON.parse(b || "{}").to); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ messages: [{ id: "wamid.P" + wa.length }] })); });
  });
  await new Promise((r) => fake.listen(0, r));
  t = await boot({ FAKE_TODAY: "2026-12-15", PUBLIC_URL: "https://hr.example.test" });
  t.app.ctx.waBases = { meta: `http://127.0.0.1:${fake.address().port}/meta` }; t.app.ctx.waJobs = [];
  setTransport(async (m) => { mail.push(m.to); return { messageId: "m" + mail.length }; });
  admin = await adminClient(t.base);
  staff = await makePerson(t.base, admin, { emp_no: "NP-1", name_ar: "موظف", name_en: "Staff Person", join_date: "2022-01-01", mobile: "+96890000951", email: "staff.np1@example.com" }, "staff");
  mgr = await makePerson(t.base, admin, { emp_no: "NP-2", name_ar: "مدير", name_en: "Manager Person", join_date: "2022-01-01", mobile: "+96890000952", email: "mgr.np2@example.com" }, "manager");
  await admin.put("/api/settings/whatsapp", { enabled: true, provider: "meta", audience: "all", meta: { token: TOKEN, phoneId: "1234567890", template: "nama_notification" } });
});
after(async () => { setTransport(undefined); await t.close(); fake.close(); });
const flush = async () => { await Promise.all(t.app.ctx.waJobs || []); t.app.ctx.waJobs = []; };
const REQ = { title_ar: "تمت الموافقة", title_en: "Approved", body_ar: "-", body_en: "-", link: "#/leave/1" }; // group: requests
const send = async (ids, msg = REQ) => { wa = []; mail = []; notify(t.app.ctx, ids, msg); await flush(); return { wa: [...wa], mail: [...mail] }; };

test("the company default applies until I change it; then my own WhatsApp / e-mail choice per group", async () => {
  assert.equal((await admin.get("/api/settings/whatsapp")).data.ready, true, "WhatsApp set up (fake)");
  await admin.put("/api/settings/messages", { notice_groups: { requests: "whatsapp" } });
  let me = (await staff.c.get("/api/me/whatsapp")).data;
  assert.deepEqual(me.defaults.requests, { wa: true, email: false }); assert.deepEqual(me.channels.requests, { wa: true, email: false });
  assert.equal(me.email_available, true); assert.deepEqual(me.prefs, {});
  assert.deepEqual(await send([staff.user.id]), { wa: ["96890000951"], mail: [] }, "default: WhatsApp only");

  // e-mail on as well
  me = (await staff.c.put("/api/me/whatsapp", { prefs: { requests: { email: true } } })).data;
  assert.deepEqual(me.channels.requests, { wa: true, email: true }); assert.deepEqual(me.prefs, { requests: { email: true } });
  assert.deepEqual(await send([staff.user.id]), { wa: ["96890000951"], mail: ["staff.np1@example.com"] });
  // WhatsApp off, e-mail on
  await staff.c.put("/api/me/whatsapp", { prefs: { requests: { wa: false } } });
  assert.deepEqual(await send([staff.user.id]), { wa: [], mail: ["staff.np1@example.com"] });
  assert.deepEqual((await staff.c.get("/api/me/whatsapp")).data.off_groups, ["requests"], "the older field still answers");
  // both off: nothing sent, still in the portal
  await staff.c.put("/api/me/whatsapp", { prefs: { requests: { email: false } } });
  assert.deepEqual(await send([staff.user.id]), { wa: [], mail: [] });
  assert.ok(t.db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND title_en='Approved'").get(staff.user.id), "the portal keeps it");
  // a value equal to the default is not kept as my own (it follows Admin again)
  // (e-mail off and WhatsApp on are both this group's default, so nothing of mine is left)
  me = (await staff.c.put("/api/me/whatsapp", { prefs: { requests: { wa: true } } })).data;
  assert.deepEqual(me.prefs, {});
  // others still get the default
  assert.deepEqual(await send([mgr.user.id]), { wa: ["96890000952"], mail: [] });
  // back to the company default
  me = (await staff.c.put("/api/me/whatsapp", { reset: true })).data;
  assert.deepEqual(me.prefs, {}); assert.equal(t.db.prepare("SELECT notice_prefs FROM employees WHERE id=?").get(staff.emp.id).notice_prefs, null);
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='me.whatsapp' AND entity_id=?").get(String(staff.emp.id)), "logged");
});

test("Admin's 'portal only' for a group: a person can still turn e-mail on for themselves", async () => {
  await admin.put("/api/settings/messages", { notice_groups: { requests: "portal" } });
  assert.deepEqual(await send([staff.user.id, mgr.user.id]), { wa: [], mail: [] });
  await staff.c.put("/api/me/whatsapp", { prefs: { requests: { email: true } } });
  assert.deepEqual(await send([staff.user.id, mgr.user.id]), { wa: [], mail: ["staff.np1@example.com"] });
  await staff.c.put("/api/me/whatsapp", { reset: true });
  await admin.put("/api/settings/messages", { notice_groups: { requests: "both" } });
});

test("'WhatsApp: managers only' still holds; e-mail is open to everyone; all my WhatsApp off wins", async () => {
  await admin.put("/api/settings/whatsapp", { audience: "managers" });
  await staff.c.put("/api/me/whatsapp", { prefs: { other: { wa: true, email: true } } });
  const OTHER = { title_ar: "خبر", title_en: "News", body_ar: "-", body_en: "-", link: "#/" };
  const r = await send([staff.user.id, mgr.user.id], OTHER);
  assert.deepEqual(r.wa, ["96890000952"], "WhatsApp: the manager only"); assert.deepEqual(r.mail.sort(), ["mgr.np2@example.com", "staff.np1@example.com"]);
  assert.equal((await staff.c.get("/api/me/whatsapp")).data.available, false, "the staff member sees WhatsApp locked");
  await admin.put("/api/settings/whatsapp", { audience: "all" });
  await mgr.c.put("/api/me/whatsapp", { off: true });
  assert.deepEqual((await send([mgr.user.id], OTHER)).wa, [], "all my WhatsApp off");
  await mgr.c.put("/api/me/whatsapp", { off: false });
});

test("choices are cleaned; the older WhatsApp-off groups carry over", () => {
  assert.deepEqual(noticePrefs('{"requests":{"wa":"yes","email":true},"fax":{"wa":true},"other":[]}'), { requests: { email: true } });
  assert.deepEqual(noticePrefs("not json"), {});
  // the migration: wa_off_groups ["checkin"] → {checkin: {wa: false}}
  const db = t.db;
  db.prepare("UPDATE employees SET notice_prefs=NULL, wa_off_groups=? WHERE id=?").run('["checkin","nonsense"]', staff.emp.id);
  const run = (r) => { let gs = []; try { gs = JSON.parse(r.wa_off_groups) || []; } catch {} return JSON.stringify(Object.fromEntries(gs.map((g) => [String(g), { wa: false }]))); };
  const migrated = noticePrefs(run(db.prepare("SELECT wa_off_groups FROM employees WHERE id=?").get(staff.emp.id)));
  assert.deepEqual(migrated, { checkin: { wa: false } });
  assert.deepEqual(channelsFor(db, JSON.stringify(migrated), "checkin").wa, false);
  db.prepare("UPDATE employees SET wa_off_groups=NULL WHERE id=?").run(staff.emp.id);
});
