// The password reset link by WhatsApp: Meta rejected a template of its own, so it goes with the approved general template
// — nama_notification (ar) / nama_notification_en (en), picked by the person's language: {{1}} the title, {{2}} the
// username and how long the link works, {{3}} the link. Template not approved or WhatsApp refused → the e-mail goes,
// and Settings › WhatsApp & E-mail warns next to the row. Meta and iOmniHub are fake local servers — nothing real is sent.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";
import { waParams } from "../server/pwreset.mjs";

const TOKEN = "EAAG-test-token-0123456789-abcd", KEY = "IO-test-key-9876", TENANT = "T-test-tenant-3456";
let t, admin, ar, en, fake, seen = [], mails = [], status = "APPROVED", metaDown = false;
before(async () => {
  fake = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => { b += c; });
    req.on("end", () => {
      const u = new URL(req.url, "http://x"), out = (code, o) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      if (u.pathname.startsWith("/meta/")) {
        if (metaDown) return out(400, { error: { message: "(#132001) Template name does not exist in the translation", code: 132001 } });
        seen.push({ via: "meta", body: JSON.parse(b) }); return out(200, { messages: [{ id: "wamid.M" + seen.length }] });
      }
      if (req.headers["x-tenant-id"] !== TENANT || req.headers["x-api-key"] !== KEY) return out(401, { code: "AUTH4012", message: "bad key" });
      const tpl = (id, name, language) => ({ id, name, language, status, active: true, deleted: "0", messageType: "UTILITY", components: [{ type: "BODY", text: "📢 {{1}} {{2}} {{3}}" }] });
      if (u.pathname === "/io/tenant/whatsapp-template/client/get-template") return out(200, { count: 2, data: [tpl(1, "nama_notification", "ar"), tpl(2, "nama_notification_en", "en")] });
      if (u.pathname === "/io/tenant/whatsapp-message/client/send-template-message") { seen.push({ via: "iomnihub", body: JSON.parse(b) }); return out(200, { referenceId: "wamid.I" + seen.length }); }
      out(404, { error: "not found" });
    });
  });
  await new Promise((r) => fake.listen(0, r));
  const b = `http://127.0.0.1:${fake.address().port}`;
  t = await boot({ PUBLIC_URL: "https://hr.example.test" });
  setTransport(async (m) => { mails.push(m); });
  t.app.ctx.waBases = { meta: `${b}/meta`, iomnihub: `${b}/io` };
  admin = await adminClient(t.base);
  ar = await makePerson(t.base, admin, { emp_no: "NAMA-991", name_ar: "موظفة تجريبية", name_en: "Test Staff", join_date: "2022-01-01", email: "s991@example.test", mobile: "+96891000991" }, "staff");
  en = await makePerson(t.base, admin, { emp_no: "NAMA-992", name_ar: "موظف تجريبي", name_en: "Sample Person", join_date: "2022-01-01", email: "s992@example.test", mobile: "+96891000992" }, "staff");
  await en.c.put("/api/me/lang", { lang: "en" });
});
after(async () => { setTransport(undefined); await t.close(); fake.close(); });

test("the old template names are gone: the general template is nama_notification / nama_notification_en", async () => {
  // a setting saved with the old name and the rejected purpose reads as the approved general template
  t.db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('whatsapp',?)").run(JSON.stringify({ meta: { template: "hr_notification" }, purposes: { password_reset: { ar: { name: "nama_password_reset", lang: "ar" } } } }));
  const s = (await admin.get("/api/settings/whatsapp")).data;
  assert.equal(s.meta.template, "nama_notification"); assert.equal(s.meta.templateEn, "nama_notification_en");
  assert.equal(s.template.name, "nama_notification"); assert.equal(s.template.nameEn, "nama_notification_en");
  assert.ok(!("password_reset" in s.purposes), "no template of its own");
  const m = (await admin.get("/api/settings/messages")).data.types.find((x) => x.type === "password_reset");
  assert.equal(m.general, true);
  assert.deepEqual(m.template, { ar: { name: "nama_notification", lang: "ar" }, en: { name: "nama_notification_en", lang: "en" } });
  assert.ok(!JSON.stringify(s).includes("nama_password_reset"));
  // saving drops the rejected purpose from the stored setting too
  assert.equal((await admin.put("/api/settings/whatsapp", { purposes: { onboarding: { body: ["name", "link"] } } })).status, 200);
  assert.ok(!t.db.prepare("SELECT value FROM settings WHERE key='whatsapp'").get().value.includes("nama_password_reset"));
});

test("Meta: the link goes with nama_notification in Arabic and nama_notification_en in English, with the three values", async () => {
  assert.equal((await admin.put("/api/settings/whatsapp", { provider: "meta", meta: { phoneId: "123456789012", token: TOKEN }, enabled: true })).status, 200);
  seen = []; mails = [];
  let r = await admin.post(`/api/users/${ar.user.id}/reset-link`);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.via, "both");
  let tp = seen.at(-1).body.template;
  assert.equal(tp.name, "nama_notification"); assert.equal(tp.language.code, "ar");
  let v = tp.components[0].parameters.map((x) => x.text);
  assert.equal(v[0], "إعادة تعيين كلمة المرور");
  assert.equal(v[1], `اسم المستخدم: ${ar.user.username} — الرابط يعمل مرة واحدة وصالح 30 دقيقة`);
  assert.match(v[2], /^https:\/\/hr\.example\.test\/#\/reset\/[A-Za-z0-9_-]{30,}$/);
  assert.equal(mails.length, 1, "the e-mail as before");

  r = await admin.post(`/api/users/${en.user.id}/reset-link`);
  tp = seen.at(-1).body.template; v = tp.components[0].parameters.map((x) => x.text);
  assert.equal(tp.name, "nama_notification_en"); assert.equal(tp.language.code, "en");
  assert.deepEqual(v.slice(0, 2), ["Password reset", `Username: ${en.user.username} — the link works once and is valid for 30 minutes`]);
  // whole hours read as hours, as the template text has it
  assert.equal(waParams("ar", "x", "L", 120)[1], "اسم المستخدم: x — الرابط يعمل مرة واحدة وصالح 2 ساعة");
  assert.equal(waParams("en", "x", "L", 60)[1], "Username: x — the link works once and is valid for 1 hour");
});

test("WhatsApp only: Meta refuses → the e-mail goes automatically, and the row warns about the last WhatsApp", async () => {
  await admin.put("/api/settings/messages", { channels: { password_reset: "whatsapp" } });
  metaDown = true; mails = [];
  const r = await admin.post(`/api/users/${ar.user.id}/reset-link`);
  metaDown = false;
  assert.equal(r.data.via, "email"); assert.equal(mails.length, 1);
  const row = (await admin.get("/api/settings/messages")).data.types.find((x) => x.type === "password_reset");
  assert.equal(row.last_wa.ok, false); assert.match(row.last_wa.reason, /132001/);
  const log = t.db.prepare("SELECT reason FROM message_log WHERE channel='email' AND type='password_reset' ORDER BY id DESC LIMIT 1").get();
  assert.match(log.reason, /sent by e-mail instead/);
});

test("iOmniHub: the template not approved → not sent by WhatsApp, the e-mail goes; the check flags the general template", async () => {
  assert.equal((await admin.put("/api/settings/whatsapp", { provider: "iomnihub", iomni: { tenant: TENANT, key: KEY, wabaId: "14", sender: "96890000099" }, enabled: true })).status, 200);
  status = "PENDING"; seen = []; mails = [];
  const r = await admin.post(`/api/users/${en.user.id}/reset-link`);
  assert.equal(r.data.via, "email"); assert.equal(mails.length, 1);
  assert.ok(!seen.some((x) => x.via === "iomnihub"), "nothing sent with a template that isn't approved");
  const chk = (await admin.get("/api/settings/messages/templates")).data;
  assert.deepEqual(chk.rows.filter((x) => x.purpose === "general").map((x) => [x.name, x.code, x.status]), [["nama_notification", "ar", "waiting"], ["nama_notification_en", "en", "waiting"]]);
  assert.ok(!chk.rows.some((x) => x.purpose === "password_reset"));
  // approved: it goes by WhatsApp, in English
  status = "APPROVED"; t.app.ctx.waTplCache && t.app.ctx.waTplCache.clear(); seen = [];
  await admin.put("/api/settings/messages", { channels: { password_reset: "both" } });
  t.db.prepare("DELETE FROM pw_resets").run();
  const ok = await admin.post(`/api/users/${en.user.id}/reset-link`);
  assert.equal(ok.data.via, "both");
  const sent = seen.find((x) => x.via === "iomnihub").body;
  assert.equal(sent.templateName, "nama_notification_en"); assert.equal(sent.bodyVariables[0], "Password reset");
});
