// WhatsApp for the portal's notifications (Settings › WhatsApp): Admin only; tokens and keys sealed and never returned;
// Meta or iOmniHub, each keeping its settings; notify() sends WhatsApp for the notifications that go by e-mail (never for
// in-app-only ones), in each person's language, to their mobile — not to someone who turned it off, nor outside the audience;
// a failed message never breaks the action. Meta and iOmniHub are fake local servers here — no real message is sent.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { notify } from "../server/notify.mjs";

const TOKEN = "EAAG-test-token-0123456789-abcd", KEY = "IO-test-key-9876";
let t, admin, staff, mgr, fake, seen = [], down = false;
before(async () => {
  fake = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => { b += c; });
    req.on("end", () => {
      const u = new URL(req.url, "http://x"), out = (code, o) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      if (down) return out(500, { error: { message: "boom" } });
      if (u.pathname.startsWith("/meta/")) {
        if (req.headers.authorization !== `Bearer ${TOKEN}`) return out(401, { error: { message: "Invalid OAuth access token", code: 190 } });
        seen.push({ via: "meta", path: u.pathname, body: JSON.parse(b) }); return out(200, { messages: [{ id: "wamid.M" + seen.length }] });
      }
      if (u.searchParams.get("api_key") !== KEY) return out(401, { detail: "Invalid api key provided." });
      if (u.pathname.endsWith("/get-platform-list")) return out(200, [{ id: 1022, title: "Nama HR", number: "+968 2400 0000" }]);
      if (u.pathname.endsWith("/get-template-list")) return out(200, [{ id: 601, name: "hr_notification_ar", status: "APPROVED", body: "📢 {{1}}", attributes: [{ attribute: "1" }, { attribute: "2" }, { attribute: "3" }] }, { id: 602, name: "hr_notification_en", status: "APPROVED", body: "📢 {{1}}", attributes: [{ attribute: "1" }, { attribute: "2" }, { attribute: "3" }] }]);
      if (u.pathname.endsWith("/send-template-message")) { seen.push({ via: "iomnihub", body: JSON.parse(b) }); return out(200, { id: "log1", status: "success", extra: { success: true, report: { messages: [{ id: "wamid.I" + seen.length }] } } }); }
      out(404, { error: "not found", success: false });
    });
  });
  await new Promise((r) => fake.listen(0, r));
  const b = `http://127.0.0.1:${fake.address().port}`;
  t = await boot({ FAKE_TODAY: "2026-11-30", PUBLIC_URL: "https://hr.example.test" });
  t.app.ctx.waBases = { meta: `${b}/meta`, iomnihub: `${b}/io` }; t.app.ctx.waJobs = [];
  admin = await adminClient(t.base);
  staff = await makePerson(t.base, admin, { emp_no: "NAMA-901", name_ar: "موظف", name_en: "Staff Person", join_date: "2022-01-01", mobile: "+96890000901" }, "staff");
  mgr = await makePerson(t.base, admin, { emp_no: "NAMA-902", name_ar: "مدير", name_en: "Manager Person", join_date: "2022-01-01", mobile: "+96890000902" }, "manager");
  await mgr.c.put("/api/me/lang", { lang: "en" });
});
after(async () => { await t.close(); fake.close(); });
const flush = async () => { await Promise.all(t.app.ctx.waJobs || []); t.app.ctx.waJobs = []; };
const MSG = { title_ar: "تمت الموافقة على إجازتك", title_en: "Your leave was approved", body_ar: "من 1 إلى 3 ديسمبر", body_en: "1 to 3 December", link: "#/leave/1" };

test("only Admin sees or changes the WhatsApp settings; it starts off", async () => {
  for (const c of [staff.c, mgr.c]) {
    assert.equal((await c.get("/api/settings/whatsapp")).status, 403);
    assert.equal((await c.put("/api/settings/whatsapp", { enabled: true })).status, 403);
    assert.equal((await c.post("/api/settings/whatsapp/test", { to: "+96890000000" })).status, 403);
  }
  const s = (await admin.get("/api/settings/whatsapp")).data;
  assert.equal(s.enabled, false); assert.equal(s.provider, "meta"); assert.equal(s.ready, false); assert.match(s.template.ar, /\{\{3\}\}/);
  assert.equal((await staff.c.get("/api/me/whatsapp")).data.available, false);
});

test("Meta: the token is sealed and never comes back; turning on needs it set up", async () => {
  let r = await admin.put("/api/settings/whatsapp", { enabled: true });
  assert.equal(r.data.enabled, false, "nothing to send with yet: stays off");
  assert.equal((await admin.put("/api/settings/whatsapp", { meta: { phoneId: "+968 9000" } })).status, 400);
  r = await admin.put("/api/settings/whatsapp", { meta: { phoneId: "123456789012", template: "hr_notification", token: TOKEN }, enabled: true });
  assert.equal(r.status, 200); assert.equal(r.data.ready, true); assert.equal(r.data.meta.tokenHint, "••••abcd");
  assert.ok(!JSON.stringify(r.data).includes(TOKEN));
  const stored = t.db.prepare("SELECT value FROM settings WHERE key='whatsapp'").get().value;
  assert.ok(!stored.includes(TOKEN), "the database holds only the sealed token");
});

test("notify() sends WhatsApp in each person's language — not for in-app-only notices", async () => {
  seen = [];
  notify(t.app.ctx, [staff.user.id, mgr.user.id], MSG); await flush();
  assert.equal(seen.length, 2);
  const toStaff = seen.find((x) => x.body.to === "96890000901"), toMgr = seen.find((x) => x.body.to === "96890000902");
  assert.equal(toStaff.body.template.language.code, "ar"); assert.equal(toStaff.body.template.components[0].parameters[0].text, MSG.title_ar);
  assert.equal(toMgr.body.template.language.code, "en"); assert.equal(toMgr.body.template.components[0].parameters[2].text, "https://hr.example.test/#/leave/1");
  assert.equal(toStaff.path, "/meta/123456789012/messages");
  seen = []; notify(t.app.ctx, [staff.user.id], { ...MSG, inAppOnly: true }); await flush();
  assert.equal(seen.length, 0, "in-app-only notices don't go by WhatsApp");
});

test("a person can turn it off; the audience can be HR and managers only", async () => {
  const me = (await staff.c.get("/api/me/whatsapp")).data;
  assert.equal(me.available, true); assert.equal(me.off, false); assert.equal(me.phone, "…0901");
  await staff.c.put("/api/me/whatsapp", { off: true });
  seen = []; notify(t.app.ctx, [staff.user.id, mgr.user.id], MSG); await flush();
  assert.deepEqual(seen.map((x) => x.body.to), ["96890000902"], "not to someone who turned it off");
  await staff.c.put("/api/me/whatsapp", { off: false });
  await admin.put("/api/settings/whatsapp", { audience: "managers" });
  seen = []; notify(t.app.ctx, [staff.user.id, mgr.user.id], MSG); await flush();
  assert.deepEqual(seen.map((x) => x.body.to), ["96890000902"], "managers only");
  assert.equal((await staff.c.get("/api/me/whatsapp")).data.available, false);
  await admin.put("/api/settings/whatsapp", { audience: "all" });
});

test("iOmniHub: channels and templates from its API, then switching keeps Meta's settings", async () => {
  assert.equal((await admin.get("/api/settings/whatsapp/iomnihub/channels")).status, 400, "no key yet");
  let r = await admin.put("/api/settings/whatsapp", { iomni: { key: "IO-wrong-key-0000" } });
  assert.equal(r.data.iomni.keyHint, "••••0000"); assert.equal(r.data.provider, "meta", "editing iOmniHub doesn't switch to it");
  r = await admin.get("/api/settings/whatsapp/iomnihub/channels"); assert.equal(r.status, 502); assert.match(r.data.message, /API key/);
  await admin.put("/api/settings/whatsapp", { iomni: { key: KEY } });
  assert.equal((await admin.get("/api/settings/whatsapp/iomnihub/channels")).data.items[0].id, "1022");
  const tp = (await admin.get("/api/settings/whatsapp/iomnihub/templates?channel=1022")).data.items;
  assert.equal(tp.length, 2); assert.equal(tp[0].vars, 3);
  assert.equal((await admin.put("/api/settings/whatsapp", { iomni: { channelId: "Nama" } })).status, 400);
  r = await admin.put("/api/settings/whatsapp", { provider: "iomnihub", iomni: { channelId: "1022", channelName: "Nama HR", tplAr: "601", tplArName: "hr_notification_ar", tplEn: "602", tplEnName: "hr_notification_en" } });
  assert.equal(r.data.provider, "iomnihub"); assert.equal(r.data.ready, true); assert.equal(r.data.meta.tokenHint, "••••abcd", "Meta's settings stay for later");
  seen = []; notify(t.app.ctx, [staff.user.id, mgr.user.id], MSG); await flush();
  const ar = seen.find((x) => x.body.customer_phone === "+96890000901"), en = seen.find((x) => x.body.customer_phone === "+96890000902");
  assert.equal(ar.via, "iomnihub"); assert.equal(ar.body.template_id, "601"); assert.equal(ar.body.channel_id, "1022"); assert.equal(ar.body.attributes["1"], MSG.title_ar);
  assert.equal(en.body.template_id, "602"); assert.equal(en.body.attributes["3"], "https://hr.example.test/#/leave/1");
  const test2 = (await admin.post("/api/settings/whatsapp/test", { to: "+968 9000 0009", lang: "en" })).data;
  assert.equal(test2.ok, true); assert.equal(test2.via, "iomnihub");
});

test("a provider failure is logged and never breaks the action", async () => {
  down = true; seen = [];
  assert.doesNotThrow(() => notify(t.app.ctx, [staff.user.id], MSG)); await flush();
  const s = (await admin.get("/api/settings/whatsapp")).data;
  assert.equal(s.log[0].ok, false); assert.match(s.log[0].error, /refused/);
  const r = (await admin.post("/api/settings/whatsapp/test", { to: "+96890000009" })).data;
  assert.equal(r.ok, false); assert.ok(!String(r.error).includes(KEY), "the error doesn't show the key");
  down = false;
  const audit = t.db.prepare("SELECT before AS b, after AS a FROM audit_log WHERE action='settings.whatsapp'").all();
  assert.ok(audit.length >= 4 && audit.every((x) => !String(x.b + x.a).includes(TOKEN) && !String(x.b + x.a).includes(KEY)), "the audit log never holds a token or key");
});
