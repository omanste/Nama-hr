// The HR mailbox through Microsoft 365 (Settings › WhatsApp & E-mail): "Sign in with Microsoft" (OAuth, Mail.Send,
// User.Read, offline_access), only the refresh token kept and sealed, e-mail sent with /me/sendMail from the connected
// mailbox with the display name and the logo inline; Admin only; "Sign in again" when Microsoft refuses the saved sign-in;
// Disconnect. Microsoft is a fake local server here; every address and token is made up.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { notify, setTransport } from "../server/notify.mjs";

const REFRESH = "made-up-refresh-token-0123456789", ACCESS = "made-up-access-token-abcdef";
let t, admin, hr, fake, port, seen = [], refuse = false;
before(async () => {
  fake = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => { b += c; });
    req.on("end", () => {
      const u = new URL(req.url, "http://x"), json = (code, o) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      seen.push({ path: u.pathname, body: b, auth: req.headers.authorization || "" });
      if (u.pathname.endsWith("/oauth2/v2.0/token")) {
        const p = new URLSearchParams(b);
        if (refuse && p.get("grant_type") === "refresh_token") return json(400, { error: "invalid_grant", error_description: "AADSTS70000: made-up refusal" });
        return json(200, { access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600 });
      }
      if (u.pathname === "/graph/v1.0/me") return json(200, { mail: "HR.Box@example.test", displayName: "Test HR mailbox" });
      if (u.pathname === "/graph/v1.0/me/sendMail") { res.writeHead(202); return res.end(); }
      json(404, {});
    });
  });
  await new Promise((r) => fake.listen(0, r)); port = fake.address().port;
  t = await boot({ MS_CLIENT_ID: "made-up-client-id", MS_TENANT_ID: "made-up-tenant", MS_CLIENT_SECRET: "made-up-secret", MS_REDIRECT_URI: "https://hr.example.test/api/ms/callback", PUBLIC_URL: "https://hr.example.test" });
  t.app.ctx.msBases = { login: `http://127.0.0.1:${port}/login`, graph: `http://127.0.0.1:${port}/graph` };
  setTransport(undefined);
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-981", name_ar: "موارد تجريبي", name_en: "Test HR", join_date: "2022-01-01", email: "hr.person@example.test" }, "hr");
});
after(async () => { await t.close(); fake.close(); });
const raw = (p, cookie) => fetch(t.base + p, { redirect: "manual", headers: cookie ? { cookie } : {} });

test("not connected: e-mail can't go, and the screen says which server values are missing", async () => {
  const s = (await admin.get("/api/settings/email")).data;
  assert.equal(s.configured, true); assert.equal(s.connected, false); assert.equal(s.admin, true);
  assert.deepEqual(s.missing, []);
  assert.equal((await hr.c.get("/api/settings/email")).status, 403, "Settings only");
});

test("Sign in with Microsoft: Admin only; the state is checked; only the refresh token is kept, sealed", async () => {
  // HR can't start it
  let r = await raw("/api/ms/start", hr.c.cookie);
  assert.equal(r.status, 302); assert.match(r.headers.get("location"), /ms=err/);
  r = await raw("/api/ms/start", admin.cookie);
  const loc = new URL(r.headers.get("location"));
  assert.equal(loc.pathname, "/login/made-up-tenant/oauth2/v2.0/authorize");
  assert.equal(loc.searchParams.get("client_id"), "made-up-client-id");
  assert.equal(loc.searchParams.get("redirect_uri"), "https://hr.example.test/api/ms/callback");
  assert.equal(loc.searchParams.get("scope"), "offline_access https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/User.Read");
  // a made-up state is refused
  r = await raw("/api/ms/callback?code=abc&state=not-a-state");
  assert.match(r.headers.get("location"), /ms=err/);
  // Microsoft sends the browser back (no login needed for this address)
  r = await raw(`/api/ms/callback?code=made-up-code&state=${loc.searchParams.get("state")}`);
  assert.equal(r.headers.get("location"), "/#/settings/whatsapp?ms=ok&e=hr.box%40example.test");
  // the same state can't be used twice
  r = await raw(`/api/ms/callback?code=made-up-code&state=${loc.searchParams.get("state")}`);
  assert.match(r.headers.get("location"), /ms=err/);
  const s = (await admin.get("/api/settings/email")).data;
  assert.equal(s.connected, true); assert.equal(s.ready, true); assert.equal(s.email, "hr.box@example.test");
  assert.equal(s.from_name, "الموارد البشرية - نماء · Nama HR");
  assert.ok(!JSON.stringify(s).includes(REFRESH) && !JSON.stringify(s).includes(ACCESS), "no token to the browser");
  const stored = t.db.prepare("SELECT value FROM settings WHERE key='ms_mail'").get().value;
  assert.ok(!stored.includes(REFRESH) && !stored.includes(ACCESS), "the refresh token is sealed and the access token isn't stored");
  const audit = JSON.stringify(t.db.prepare("SELECT * FROM audit_log WHERE action LIKE 'settings.email%'").all());
  assert.ok(audit.includes("hr.box@example.test") && !audit.includes(REFRESH));
});

test("sending: /me/sendMail from the mailbox, its display name, the person's language; the test e-mail", async () => {
  // the display name (Admin)
  assert.equal((await hr.c.put("/api/settings/email", { from_name: "X" })).status, 403);
  assert.equal((await admin.put("/api/settings/email", { from_name: "الموارد البشرية - نماء · Nama HR" })).status, 200);
  seen = [];
  assert.equal((await hr.c.post("/api/settings/email/test", { to: "x@example.test" })).status, 403);
  const r = await admin.post("/api/settings/email/test", { lang: "en", to: "hr.person@example.test" });
  assert.equal(r.data.ok, true, JSON.stringify(r.data)); assert.equal(r.data.via, "microsoft"); assert.equal(r.data.to, "hr.person@example.test");
  const call = seen.find((x) => x.path === "/graph/v1.0/me/sendMail");
  assert.equal(call.auth, `Bearer ${ACCESS}`);
  const m = JSON.parse(call.body);
  assert.equal(m.saveToSentItems, true);
  assert.equal(m.message.from.emailAddress.address, "hr.box@example.test"); assert.equal(m.message.from.emailAddress.name, "الموارد البشرية - نماء · Nama HR");
  assert.deepEqual(m.message.toRecipients, [{ emailAddress: { address: "hr.person@example.test" } }]);
  assert.match(m.message.subject, /^\[test\] Test e-mail from the HR portal$/);
  assert.ok(m.message.body.content.includes('dir="ltr"') && !/[؀-ۿ]/.test(m.message.body.content.replace(/الموارد البشرية - نماء · Nama HR/g, "")));
  // a general notification goes by e-mail too (Both), in the person's language
  seen = []; t.app.ctx.waJobs = [];
  notify(t.app.ctx, [hr.user.id], { title_ar: "إشعار تجريبي", title_en: "Test notice", body_ar: "نص تجريبي", body_en: "Made-up text", link: "#/notifications" });
  await Promise.all(t.app.ctx.waJobs);
  const n = JSON.parse(seen.find((x) => x.path === "/graph/v1.0/me/sendMail").body).message;
  assert.match(n.subject, /إشعار تجريبي$/); assert.ok(n.body.content.includes('dir="rtl"') && n.body.content.includes("https://hr.example.test/#/notifications") && !n.body.content.includes("Test notice"));
  const log = (await admin.get("/api/settings/messages/log?channel=email")).data.items;
  assert.ok(log.find((x) => x.type === "general" && x.ok && x.via === "microsoft" && x.to === "hr.person@example.test"));
});

test("Microsoft refuses the saved sign-in: “Sign in again”, the message is logged as failed; Disconnect", async () => {
  t.app.ctx.msAccess = null; refuse = true;
  const r = await admin.post("/api/settings/email/test", { lang: "ar", to: "hr.person@example.test" });
  assert.equal(r.data.ok, false); assert.match(r.data.error, /Sign in again|sign-in/i);
  let s = (await admin.get("/api/settings/email")).data;
  assert.equal(s.ready, false); assert.ok(s.broken);
  refuse = false;
  assert.equal((await hr.c.del("/api/settings/email")).status, 403);
  s = (await admin.del("/api/settings/email")).data;
  assert.equal(s.connected, false);
  assert.equal(t.db.prepare("SELECT value FROM settings WHERE key='ms_mail'").get().value, "null");
});

test("the channel per message type: WhatsApp, E-mail or Both (default Both), checked", async () => {
  let r = (await admin.get("/api/settings/messages")).data;
  assert.deepEqual(r.types.map((x) => x.type), ["onboarding", "password_reset", "contract", "otp", "interview_invite", "interview_reminder", "interview_cancelled", "application_update", "general"]);
  assert.ok(r.types.every((x) => x.mode === "both"));
  assert.deepEqual(r.types.find((x) => x.type === "interview_cancelled").template, { ar: { name: "nama_interview_cancelled", lang: "ar" }, en: { name: "nama_interview_cancelled_en", lang: "en" } });
  assert.equal((await admin.put("/api/settings/messages", { channels: { otp: "fax" } })).status, 400);
  assert.equal((await admin.put("/api/settings/messages", { channels: { otp: "email" } })).data.channels.otp, "email");
  const tpl = (await admin.get("/api/settings/messages/templates")).data;
  assert.equal(tpl.rows.length, 16); // 8 purposes × Arabic and English assert.ok(tpl.rows.every((x) => x.name && x.code));
});
