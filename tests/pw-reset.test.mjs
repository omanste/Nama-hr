// Forgot password: a one-time link (30 minutes) by e-mail / WhatsApp; the same answer for any name; used once; sessions end.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson, client } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";

let t, admin, p, mails = [];
const linkOf = (m) => /#\/reset\/([A-Za-z0-9_-]+)/.exec(m.text || m.html || "")[1];
before(async () => {
  t = await boot({ PUBLIC_URL: "https://hr.example.test" });
  setTransport(async (m) => { mails.push(m); });
  admin = await adminClient(t.base);
  p = await makePerson(t.base, admin, { emp_no: "NAMA-981", name_ar: "موظفة تجريبية", name_en: "Test Staff", join_date: "2022-01-01", email: "staff981@example.test", mobile: "+96891000981" }, "staff");
});
after(async () => { setTransport(undefined); await t.close(); });

test("an unknown name gets the same answer and nothing is sent", async () => {
  const n = mails.length;
  const r = await client(t.base).post("/api/password/forgot", { who: "nobody-here" });
  assert.equal(r.status, 200); assert.equal(r.data.ok, true);
  assert.equal(mails.length, n);
});

test("by e-mail, staff number or username: a link that works once, signs in and ends the other sessions", async () => {
  for (const who of ["staff981@example.test", "nama-981"]) {
    const n = mails.length;
    assert.equal((await client(t.base).post("/api/password/forgot", { who })).status, 200);
    assert.equal(mails.length, n + 1, who);
  }
  const m = mails.at(-1);
  assert.equal(m.to, "staff981@example.test");
  assert.match(m.text, /https:\/\/hr\.example\.test\/#\/reset\//);
  const token = linkOf(m);
  // the older link was replaced by the newer one
  assert.equal((await client(t.base).post("/api/password/reset/check", { token: linkOf(mails.at(-2)) })).status, 410);
  const chk = await client(t.base).post("/api/password/reset/check", { token });
  assert.equal(chk.status, 200); assert.equal(chk.data.username, p.user.username);
  const c = client(t.base);
  assert.equal((await c.post("/api/password/reset", { token, password: "short" })).status, 400);
  const r = await c.post("/api/password/reset", { token, password: "MyNewPass#981" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await c.get("/api/me")).status, 200, "signed in");
  assert.equal((await p.c.get("/api/me")).status, 401, "the old session ended");
  assert.equal((await client(t.base).post("/api/password/reset", { token, password: "Another#9811" })).status, 410, "used once");
  assert.equal((await client(t.base).post("/api/login", { username: p.user.username, password: "MyNewPass#981" })).status, 200);
  assert.ok(mails.some((x) => /changed/i.test(x.subject) || /تغيير/.test(x.subject)), "told that the password changed");
  const aud = t.db.prepare("SELECT action, after FROM audit_log WHERE action IN ('user.reset_link','password.reset_self')").all();
  assert.ok(aud.length >= 3);
  assert.ok(aud.every((a) => !String(a.after || "").includes(token)), "never the token in the log");
});

test("an expired link and a switched-off login", async () => {
  await client(t.base).post("/api/password/forgot", { who: "staff981@example.test" });
  const token = linkOf(mails.at(-1));
  t.db.prepare("UPDATE pw_resets SET expires_at=? WHERE used_at IS NULL AND revoked_at IS NULL").run("2000-01-01T00:00:00.000Z");
  assert.equal((await client(t.base).post("/api/password/reset", { token, password: "Expired#9811" })).status, 410);
  assert.equal((await admin.put(`/api/users/${p.user.id}`, { active: false })).status, 200);
  const n = mails.length;
  await client(t.base).post("/api/password/forgot", { who: "staff981@example.test" });
  assert.equal(mails.length, n, "no link for a switched-off login");
  assert.equal((await admin.post(`/api/users/${p.user.id}/reset-link`)).status, 409);
  assert.equal((await admin.put(`/api/users/${p.user.id}`, { active: true })).status, 200);
});

test("Admin sends the link from Users; staff can't; at most 3 links an hour per person", async () => {
  const s = await admin.post(`/api/users/${p.user.id}/reset-link`);
  assert.equal(s.status, 200, JSON.stringify(s.data)); assert.equal(s.data.via, "email");
  const other = await makePerson(t.base, admin, { emp_no: "NAMA-982", name_ar: "زميل", join_date: "2022-01-01" }, "staff");
  assert.equal((await other.c.post(`/api/users/${p.user.id}/reset-link`)).status, 403);
  t.db.prepare("DELETE FROM pw_resets").run();
  const n = mails.length;
  for (let i = 0; i < 5; i++) assert.equal((await client(t.base).post("/api/password/forgot", { who: "+968 9100 0981" })).status, 200);
  assert.equal(mails.length, n + 3, "the mobile finds the account; 3 an hour");
  // the address limit: 10 requests an hour, whatever name is typed
  let last; for (let i = 0; i < 3; i++) last = await client(t.base).post("/api/password/forgot", { who: "x" + i });
  assert.equal(last.status, 429);
});
