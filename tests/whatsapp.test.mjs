// WhatsApp for the portal's notifications (Settings › WhatsApp): Admin only; tokens and keys sealed and never returned;
// Meta or iOmniHub, each keeping its settings; notify() sends WhatsApp for the notifications that go by e-mail (never for
// in-app-only ones), in each person's language, to their mobile — not to someone who turned it off, nor outside the audience;
// a failed message never breaks the action. Meta and iOmniHub are fake local servers here — no real message is sent.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { notify } from "../server/notify.mjs";
import { waSendPurpose } from "../server/whatsapp.mjs";

const TOKEN = "EAAG-test-token-0123456789-abcd", KEY = "IO-test-key-9876", TENANT = "T-test-tenant-3456";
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
      // iOmniHub's customer API: the tenant ID and the key in headers, never in the address
      if (u.search) return out(400, { code: "Z4000", message: "no query expected" });
      if (req.headers["x-tenant-id"] !== TENANT || req.headers["x-api-key"] !== KEY) return out(401, { code: "AUTH4012", message: "Token not found", description: "bad key" });
      const tpl = (id, name, language, body, extra) => ({ id, name, language, status: "APPROVED", active: true, deleted: "0", messageType: "UTILITY", components: [{ type: "BODY", text: body }, ...(extra || [])] });
      const URLBTN = [{ type: "BUTTONS", buttons: [{ type: "URL", text: "راجع ووقّع", url: "https://hr.example.test/#/sign/{{1}}" }] }];
      const TPL = [tpl(601, "nama_notification", "ar", "📢 {{1}} {{2}} {{3}}"), tpl(602, "nama_notification_en", "en", "📢 {{1}} {{2}} {{3}}"),
        tpl(701, "nama_onboarding_link", "ar_MA", "أهلاً {{1}} {{2}}"), tpl(702, "nama_onboarding_link_en", "en", "Hi {{1}} {{2}}"),
        tpl(703, "nama_contract_review", "ar", "{{1}} {{2}}", URLBTN), tpl(704, "nama_contract_review_en", "en_US", "{{1}} {{2}}", URLBTN),
        { ...tpl(705, "nama_signing_otp", "ar", "{{1}}", [{ type: "BUTTONS", buttons: [{ type: "OTP", text: "نسخ الرمز" }] }]), messageType: "AUTHENTICATION" }];
      if (u.pathname === "/io/tenant-waba/client" && req.method === "GET") return out(200, [{ id: 14, phone: "90000099", phoneCode: 968, teamName: "Nama HR", whatsappVerificationStatus: "VERIFIED" }]);
      if (u.pathname === "/io/tenant/whatsapp-template/client/get-template" && req.method === "POST") {
        const q = JSON.parse(b), off = q.query.offset || 0; seen.push({ via: "sync", body: q });
        return out(200, { count: TPL.length, data: TPL.slice(off, off + 4) }); // pages of 4: the sync reads every page
      }
      if (u.pathname === "/io/tenant/whatsapp-message/client/send-template-message") { seen.push({ via: "iomnihub", body: JSON.parse(b) }); return out(200, { id: 3900 + seen.length, referenceId: "wamid.I" + seen.length, messageStatus: "accepted" }); }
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
  r = await admin.put("/api/settings/whatsapp", { meta: { phoneId: "123456789012", template: "nama_notification", token: TOKEN }, enabled: true });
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

test("portal notifications by group: Admin chooses WhatsApp / E-mail / Both / Portal only; each person turns WhatsApp off for a group", async () => {
  const st = (await admin.get("/api/settings/messages")).data.notice_groups;
  assert.deepEqual(st.map((x) => x.group), ["checkin", "requests", "attendance", "profile", "recruitment", "other"]);
  assert.ok(st.every((x) => x.mode === "both"), "as the general messages until Admin chooses");
  assert.equal((await staff.c.put("/api/settings/messages", { notice_groups: { checkin: "portal" } })).status, 403);
  const bad = await admin.put("/api/settings/messages", { notice_groups: { checkin: "fax" } });
  assert.equal(bad.status, 400); assert.equal(bad.data.field, "group.checkin");
  // Portal only: nothing sent, the notification is still in the portal
  await admin.put("/api/settings/messages", { notice_groups: { checkin: "portal" } });
  const CI = { title_ar: "⚠️ سجّل حضوره — خارج مواقع العمل", title_en: "⚠️ checked in — outside work site", link: "#/approvals", group: "checkin" };
  seen = []; notify(t.app.ctx, [staff.user.id], CI); await flush();
  assert.equal(seen.length, 0, "portal only: no WhatsApp");
  assert.ok(t.db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND title_en=?").get(staff.user.id, CI.title_en), "still in the portal");
  seen = []; notify(t.app.ctx, [staff.user.id], MSG); await flush();
  assert.equal(seen.length, 1, "another group (requests, from its link) still goes");
  // e-mail only for a group: no WhatsApp
  await admin.put("/api/settings/messages", { notice_groups: { checkin: "both", requests: "email" } });
  seen = []; notify(t.app.ctx, [staff.user.id], MSG); await flush();
  assert.equal(seen.length, 0, "requests by e-mail only");
  await admin.put("/api/settings/messages", { notice_groups: { requests: "both" } });
  // a person turns WhatsApp off for check-in alerts only
  const me = (await staff.c.get("/api/me/whatsapp")).data;
  assert.deepEqual(me.off_groups, []); assert.equal(me.groups.length, 6);
  const r = await staff.c.put("/api/me/whatsapp", { off_groups: ["checkin", "nonsense"] });
  assert.deepEqual(r.data.off_groups, ["checkin"]); assert.equal(r.data.off, false);
  seen = []; notify(t.app.ctx, [staff.user.id, mgr.user.id], CI); await flush();
  assert.deepEqual(seen.map((x) => x.body.to), ["96890000902"], "not to the person who turned check-in alerts off");
  seen = []; notify(t.app.ctx, [staff.user.id], MSG); await flush();
  assert.equal(seen.length, 1, "their other groups still come");
  assert.equal((await staff.c.put("/api/me/whatsapp", { off: true })).data.off_groups[0], "checkin", "turning all off keeps the groups");
  await staff.c.put("/api/me/whatsapp", { off: false, off_groups: [] });
});

test("iOmniHub customer API: tenant ID and key sealed and never returned, Load WABA, templates; switching keeps Meta's settings", async () => {
  assert.equal((await admin.post("/api/settings/whatsapp/iomnihub/waba", {})).status, 400, "nothing saved yet");
  let r = await admin.put("/api/settings/whatsapp", { iomni: { tenant: TENANT, key: "IO-wrong-key-0000" } });
  assert.equal(r.data.iomni.keyHint, "••••0000"); assert.equal(r.data.iomni.tenantHint, "••••3456"); assert.equal(r.data.provider, "meta", "editing iOmniHub doesn't switch to it");
  assert.equal(r.data.iomni.defaultBase, "https://liveapi.iomnihub.ai"); assert.ok(!JSON.stringify(r.data).includes(TENANT));
  r = await admin.post("/api/settings/whatsapp/iomnihub/waba", {}); assert.equal(r.status, 502); assert.match(r.data.message, /tenant ID and API key/); assert.ok(!r.data.message.includes("IO-wrong-key"));
  await admin.put("/api/settings/whatsapp", { iomni: { key: KEY } });
  r = await admin.post("/api/settings/whatsapp/iomnihub/waba", {});
  assert.equal(r.data.items[0].id, "14"); assert.equal(r.data.settings.iomni.wabaId, "14"); assert.equal(r.data.settings.iomni.sender, "96890000099", "one WABA: id and sender filled in");
  assert.equal((await admin.put("/api/settings/whatsapp", { iomni: { wabaId: "abc" } })).status, 400);
  assert.equal((await admin.put("/api/settings/whatsapp", { iomni: { base: "http://evil.test" } })).status, 400, "the server is https only");
  seen = [];
  const tp = (await admin.get("/api/settings/whatsapp/iomnihub/templates?refresh=1")).data.items;
  assert.equal(tp.length, 7, "every page read"); assert.equal(seen.filter((x) => x.via === "sync").length, 2); assert.equal(seen[0].body.wabaId, 14);
  assert.equal(tp.find((x) => x.name === "nama_onboarding_link").language, "ar_MA"); assert.equal(tp.find((x) => x.name === "nama_contract_review").buttons[0].type, "URL");
  r = await admin.put("/api/settings/whatsapp", { provider: "iomnihub", iomni: { tplArName: "nama_notification", tplArLang: "ar", tplEnName: "nama_notification_en", tplEnLang: "en" } });
  assert.equal(r.data.provider, "iomnihub"); assert.equal(r.data.ready, true); assert.equal(r.data.meta.tokenHint, "••••abcd", "Meta's settings stay for later");
  seen = []; notify(t.app.ctx, [staff.user.id, mgr.user.id], MSG); await flush();
  const ar = seen.find((x) => x.body.to === "96890000901"), en = seen.find((x) => x.body.to === "96890000902");
  assert.equal(ar.via, "iomnihub"); assert.equal(ar.body.whatsappNumber, "96890000099"); assert.equal(ar.body.templateName, "nama_notification"); assert.equal(ar.body.bodyVariables[0], MSG.title_ar);
  assert.equal(en.body.templateName, "nama_notification_en"); assert.equal(en.body.bodyVariables[2], "https://hr.example.test/#/leave/1");
  const test2 = (await admin.post("/api/settings/whatsapp/test", { to: "+968 9000 0009", lang: "en" })).data;
  assert.equal(test2.ok, true); assert.equal(test2.via, "iomnihub");
  const stored = t.db.prepare("SELECT value FROM settings WHERE key='whatsapp'").get().value;
  assert.ok(!stored.includes(KEY) && !stored.includes(TENANT), "the database holds only the sealed key and tenant ID");
});

test("templates by purpose: the approved names and language codes are there by default; names and codes are checked", async () => {
  const s = (await admin.get("/api/settings/whatsapp")).data;
  assert.deepEqual(s.purposes.onboarding.ar, { name: "nama_onboarding_link", lang: "ar_MA" });
  assert.deepEqual(s.purposes.onboarding.en, { name: "nama_onboarding_link_en", lang: "en" });
  assert.deepEqual(s.purposes.contract.ar, { name: "nama_contract_review", lang: "ar" }); assert.equal(s.purposes.contract.button, "token");
  assert.deepEqual(s.purposes.otp.en, { name: "nama_signing_otp_en", lang: "en" }); assert.equal(s.purposes.otp.button, "code"); assert.equal(s.purposes.otp.auth, true);
  assert.equal((await admin.put("/api/settings/whatsapp", { purposes: { otp: { ar: { name: "Nama OTP" } } } })).status, 400);
  assert.equal((await admin.put("/api/settings/whatsapp", { purposes: { otp: { en: { lang: "english" } } } })).status, 400);
  assert.equal((await admin.put("/api/settings/whatsapp", { purposes: { contract: { button: "salary" } } })).status, 400);
  const r = await admin.put("/api/settings/whatsapp", { purposes: { contract: { body: ["name", "ref", "company"] } } });
  assert.deepEqual(r.data.purposes.contract.body, ["name", "ref", "company"]); assert.equal(r.data.purposes.contract.ar.name, "nama_contract_review", "the rest stays");
  await admin.put("/api/settings/whatsapp", { purposes: { contract: { body: ["name", "ref"] } } });
});

const VALS = { name: { ar: "مرشح", en: "Candidate" }, ref: "DRAFT-2026-0001", company: { ar: "شركة", en: "Company" }, link: "https://hr.example.test/#/sign/TOKEN123", token: "TOKEN123", code: "424242", minutes: "10", username: "new.person", hours: "48" };
test("Meta: each purpose sends its own template with its exact language code; the URL / copy-code button carries the token / code", async () => {
  await admin.put("/api/settings/whatsapp", { provider: "meta" });
  seen = [];
  await waSendPurpose(t.app.ctx, "onboarding", { to: "+96890000901", lang: "ar", values: VALS });
  await waSendPurpose(t.app.ctx, "contract", { to: "+96890000901", lang: "en", values: VALS });
  await waSendPurpose(t.app.ctx, "otp", { to: "+96890000901", lang: "ar", values: VALS });
  const [on, ct, otp] = seen.map((x) => x.body.template);
  assert.equal(on.name, "nama_onboarding_link"); assert.equal(on.language.code, "ar_MA");
  assert.deepEqual(on.components, [{ type: "body", parameters: [{ type: "text", text: "مرشح" }, { type: "text", text: VALS.link }] }], "no button");
  assert.equal(ct.name, "nama_contract_review_en"); assert.equal(ct.language.code, "en"); assert.equal(ct.components[0].parameters[0].text, "Candidate");
  assert.deepEqual(ct.components[1], { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "TOKEN123" }] });
  assert.equal(otp.name, "nama_signing_otp"); assert.equal(otp.language.code, "ar");
  assert.equal(otp.components[0].parameters[0].text, "424242"); assert.equal(otp.components[1].parameters[0].text, "424242");
  // a template left empty → the general template, with what the general notification shows
  await admin.put("/api/settings/whatsapp", { purposes: { onboarding: { ar: { name: "" } , en: { name: "" } } } });
  seen = []; const r = await waSendPurpose(t.app.ctx, "onboarding", { to: "+96890000901", lang: "ar", values: VALS, fallback: ["T", "B", "L"] });
  assert.equal(r.template, "general"); assert.equal(seen[0].body.template.name, "nama_notification"); assert.equal(seen[0].body.template.components[0].parameters[2].text, "L");
  await admin.put("/api/settings/whatsapp", { purposes: { onboarding: { ar: { name: "nama_onboarding_link" }, en: { name: "nama_onboarding_link_en" } } } });
});

test("iOmniHub: each purpose's template is checked by exact name and language code, sent with body and button variables; otherwise the general one", async () => {
  await admin.put("/api/settings/whatsapp", { provider: "iomnihub" });
  seen = [];
  await waSendPurpose(t.app.ctx, "onboarding", { to: "+96890000901", lang: "ar", values: VALS });
  let m = seen.find((x) => x.via === "iomnihub").body;
  assert.deepEqual(m, { whatsappNumber: "96890000099", to: "96890000901", templateName: "nama_onboarding_link", bodyVariables: ["مرشح", VALS.link] }, "no button: exactly the CRM's request");
  seen = []; await waSendPurpose(t.app.ctx, "contract", { to: "+96890000901", lang: "ar", values: VALS });
  m = seen.find((x) => x.via === "iomnihub").body;
  assert.equal(m.templateName, "nama_contract_review"); assert.deepEqual(m.bodyVariables, ["مرشح", "DRAFT-2026-0001"]); assert.deepEqual(m.buttonVariables, ["TOKEN123"]);
  seen = []; await waSendPurpose(t.app.ctx, "otp", { to: "+96890000901", lang: "ar", values: VALS });
  m = seen.find((x) => x.via === "iomnihub").body; assert.deepEqual(m.bodyVariables, ["424242"]); assert.deepEqual(m.buttonVariables, ["424242"]);
  // nama_contract_review_en is approved in en_US, not en: the exact code is checked, so the general English template goes
  seen = []; let r = await waSendPurpose(t.app.ctx, "contract", { to: "+96890000902", lang: "en", values: VALS, fallback: ["Contract", "DRAFT", "L"] });
  assert.equal(r.template, "general"); assert.equal(seen.find((x) => x.via === "iomnihub").body.templateName, "nama_notification_en");
  // nama_signing_otp_en isn't on the WABA yet: the code still goes, with the general English template
  seen = []; r = await waSendPurpose(t.app.ctx, "otp", { to: "+96890000902", lang: "en", values: VALS, fallback: ["Code", "424242", " "] });
  assert.equal(r.template, "general"); assert.equal(seen.find((x) => x.via === "iomnihub").body.bodyVariables[1], "424242");
  // the Settings test for a purpose is strict: it shows why, and uses sample values only
  let x = (await admin.post("/api/settings/whatsapp/test", { to: "+968 9000 0009", lang: "en", purpose: "contract" })).data;
  assert.equal(x.ok, false); assert.match(x.error, /en_US, not in en/);
  x = (await admin.post("/api/settings/whatsapp/test", { to: "+968 9000 0009", lang: "en", purpose: "otp" })).data;
  assert.equal(x.ok, false); assert.match(x.error, /nama_signing_otp_en/);
  seen = []; x = (await admin.post("/api/settings/whatsapp/test", { to: "+968 9000 0009", lang: "ar", purpose: "contract" })).data;
  assert.equal(x.ok, true); assert.equal(x.template, "nama_contract_review"); assert.deepEqual(seen.find((y) => y.via === "iomnihub").body.buttonVariables, ["TEST-TOKEN"]);
});

test("a provider failure is logged and never breaks the action", async () => {
  down = true; seen = [];
  assert.doesNotThrow(() => notify(t.app.ctx, [staff.user.id], MSG)); await flush();
  const s = (await admin.get("/api/settings/whatsapp")).data;
  assert.equal(s.log[0].ok, false); assert.match(s.log[0].error, /refused/);
  const r = (await admin.post("/api/settings/whatsapp/test", { to: "+96890000009" })).data;
  assert.equal(r.ok, false); assert.ok(!String(r.error).includes(KEY) && !String(r.error).includes(TENANT), "the error doesn't show the key or tenant ID");
  down = false;
  const audit = t.db.prepare("SELECT before AS b, after AS a FROM audit_log WHERE action='settings.whatsapp'").all();
  assert.ok(audit.length >= 4 && audit.every((x) => !String(x.b + x.a).includes(TOKEN) && !String(x.b + x.a).includes(KEY) && !String(x.b + x.a).includes(TENANT)), "the audit log never holds a token, key or tenant ID");
  const log = JSON.stringify(t.db.prepare("SELECT * FROM message_log WHERE channel='whatsapp'").all());
  assert.ok(!log.includes(KEY) && !log.includes(TENANT), "the WhatsApp log never holds the key or tenant ID");
});
