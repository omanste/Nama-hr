// Secure sign-in, phase 1: e-mail or staff ID sign-in, Admin unchanged, the lock, Remember me, temporary passwords that
// expire, the password rule, set-password and reset links, "password changed" e-mails, the company e-mail checks.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, client, adminClient, makePerson, login } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";
import { checkNewPassword } from "../server/pw-rules.mjs";

let t, admin, mails = [], ana, ben, noMail;
const linkOf = (userId, kind) => [...t.app.ctx.sentLinks].reverse().find((l) => l.userId === userId && l.kind === kind);
before(async () => {
  setTransport(async (m) => { mails.push(m); });
  t = await boot();
  admin = await adminClient(t.base);
  ana = await makePerson(t.base, admin, { emp_no: "S-101", name_ar: "أنا", name_en: "Ana Tester", email: "ana.t@nama.example", join_date: "2024-01-01" }, "staff");
  ben = await makePerson(t.base, admin, { emp_no: "S-102", name_ar: "بن", name_en: "Ben Tester", email: "ben.t@nama.example", join_date: "2024-01-01" }, "manager");
  noMail = await makePerson(t.base, admin, { emp_no: "S-103", name_ar: "بلا بريد", name_en: "No Mail", join_date: "2024-01-01" }, "staff");
});
after(async () => { setTransport(null); await t.close(); });

test("the password rule: 10+ characters, not common, not the person's e-mail / staff ID / name", () => {
  const who = { email: "ana.t@nama.example", emp_no: "S-101", name_en: "Ana Tester", name_ar: "أنا", username: "s-101" };
  for (const bad of ["short1!", "password123", "Password2026!", "1234567890", "aaaaaaaaaaaa", "qwerty12345", "ana.t@nama.example", "my-ana.t-2026", "S-101-secret!", "Tester#20266"])
    assert.throws(() => checkNewPassword(bad, who), /weak_password|at least|common|must not/, bad);
  for (const ok of ["Blue-River#2026x", "three green camels", "Kh@reef-season-9"]) checkNewPassword(ok, who);
});

test("staff sign in with their company e-mail (any case) or staff ID; the old username still works as the staff ID", async () => {
  for (const login of ["ana.t@nama.example", "ANA.T@Nama.Example", "S-101", "s-101"]) {
    const r = await client(t.base).post("/api/login", { login, password: "Passw0rd!" + ana.emp.id });
    assert.equal(r.status, 200, login);
  }
  const wrong = await client(t.base).post("/api/login", { login: "ana.t@nama.example", password: "nope-nope-nope" });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.data.message, "Wrong e-mail, staff ID or password");
  const unknown = await client(t.base).post("/api/login", { login: "nobody@nama.example", password: "nope-nope-nope" });
  assert.deepEqual([unknown.status, unknown.data.message], [401, wrong.data.message]); // the same answer: it doesn't say which is wrong
});

test("Admin signs in with the username exactly as before, and keeps the earlier password rule", async () => {
  const c = client(t.base);
  assert.equal((await c.post("/api/login", { username: "admin", password: "NewAdmin#2026" })).status, 200);
  assert.equal((await c.get("/api/me")).data.user.role, "admin");
  assert.equal((await c.post("/api/me/password", { current: "NewAdmin#2026", next: "NewAdmin#2027" })).status, 200);
  assert.equal((await c.post("/api/me/password", { current: "NewAdmin#2027", next: "NewAdmin#2026" })).status, 200);
  admin = await login(t.base, "admin", "NewAdmin#2026"); // the change signed out Admin's other sessions
});

test("5 wrong passwords lock the account 15 minutes; 30 from one address lock the address, but never Admin", async () => {
  const c = client(t.base);
  for (let i = 0; i < 5; i++) assert.equal((await c.post("/api/login", { login: "S-102", password: "wrong-wrong" })).status, 401);
  const r = await c.post("/api/login", { login: "ben.t@nama.example", password: "Passw0rd!" + ben.emp.id }); // the same account by its e-mail
  assert.deepEqual([r.status, r.data.error], [429, "locked"]);
  // the address: 30 wrong tries of made-up names
  for (let i = 0; i < 30; i++) await c.post("/api/login", { login: `x${i}@nama.example`, password: "wrong-wrong" });
  assert.equal((await c.post("/api/login", { login: "S-101", password: "Passw0rd!" + ana.emp.id })).status, 429);
  assert.equal((await c.post("/api/login", { username: "admin", password: "NewAdmin#2026" })).status, 200, "Admin is never held by the address lock");
  t.app.ctx.loginFails.clear();
});

test("Remember me: the session lasts 15 days instead of the idle time", async () => {
  const c = client(t.base);
  await c.post("/api/login", { login: "S-101", password: "Passw0rd!" + ana.emp.id, remember: true });
  const s = t.db.prepare("SELECT max_ms FROM sessions ORDER BY rowid DESC LIMIT 1").get();
  assert.equal(s.max_ms, 15 * 864e5);
  const r = await client(t.base).post("/api/login", { login: "S-101", password: "Passw0rd!" + ana.emp.id });
  assert.match(r.headers.get("set-cookie"), /Max-Age=43200/);
});

test("a temporary password: typed by Admin (the rule), shown once, must be changed, ends after 48 hours", async () => {
  assert.equal((await admin.post(`/api/users/${noMail.user.id}/reset`, { password: "short" })).status, 400);
  assert.equal((await admin.post(`/api/users/${noMail.user.id}/reset`, { password: "Temp-Pass#4821" })).status, 200);
  const u = t.db.prepare("SELECT pw_kind, must_change FROM users WHERE id=?").get(noMail.user.id);
  assert.deepEqual([u.pw_kind, u.must_change], ["temp", 1]);
  assert.equal((await client(t.base).post("/api/login", { login: "S-103", password: "Temp-Pass#4821" })).data.mustChange, true);
  t.db.prepare("UPDATE users SET pw_set_at=? WHERE id=?").run(new Date(Date.now() - 49 * 3600e3).toISOString(), noMail.user.id);
  const r = await client(t.base).post("/api/login", { login: "S-103", password: "Temp-Pass#4821" });
  assert.deepEqual([r.status, r.data.error], [403, "temp_expired"]);
  const list = (await admin.get("/api/users")).data.items.find((x) => x.id === noMail.user.id);
  assert.deepEqual([list.pw, list.temp_expired, list.login], ["temp", true, "S-103"]);
});

test("set-password links: Admin sends them by e-mail; no e-mail → listed as not sent; Admin accounts never", async () => {
  mails.length = 0;
  t.db.prepare("UPDATE users SET pw_kind='old' WHERE id=?").run(ana.user.id); // like the staff on dev: a password from before this change
  assert.equal((await admin.get("/api/users")).data.items.find((x) => x.id === ana.user.id).pw, "old");
  const adminId = t.db.prepare("SELECT id FROM users WHERE username='admin'").get().id;
  const r = await admin.post("/api/users/set-links", { ids: [ana.user.id, noMail.user.id, adminId] });
  assert.equal(r.status, 200);
  const by = Object.fromEntries(r.data.results.map((x) => [x.id, x]));
  assert.equal(by[ana.user.id].ok, true);
  assert.deepEqual([by[noMail.user.id].ok, by[noMail.user.id].error], [false, "no_email"]);
  assert.deepEqual([by[adminId].ok, by[adminId].error], [false, "admin"]);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, "ana.t@nama.example");
  const link = linkOf(ana.user.id, "set");
  assert.ok(mails[0].html.includes(`#/password-link/${link.token}`));
  assert.equal(t.db.prepare("SELECT count(*) n FROM pw_links WHERE token_hash=?").get(link.token).n, 0, "only the hash is kept");
  assert.equal((await admin.get("/api/users")).data.items.find((x) => x.id === ana.user.id).pw, "link");
  // staff can't send links
  assert.equal((await ana.c.post("/api/users/set-links", { all: true })).status, 403);
});

test("the link: checked, the rule applies, good once, signs out everywhere, e-mails 'password changed', no auto sign-in", async () => {
  const { token } = linkOf(ana.user.id, "set");
  const anon = client(t.base);
  const chk = await anon.post("/api/password/link/check", { token });
  assert.deepEqual([chk.data.ok, chk.data.kind, chk.data.login], [true, "set", "ana.t@nama.example"]);
  assert.equal((await anon.post("/api/password/link", { token, password: "Ana Tester 2026!" })).status, 400); // her name
  mails.length = 0;
  const ok = await anon.post("/api/password/link", { token, password: "Blue-River#2026x" });
  assert.deepEqual([ok.status, ok.data.login], [200, "ana.t@nama.example"]);
  assert.equal(ok.headers.get("set-cookie"), null, "not signed in");
  assert.equal((await ana.c.get("/api/me")).status, 401, "signed out everywhere");
  assert.equal(mails.length, 1);
  assert.match(mails[0].subject, /تم تغيير كلمة المرور|Your password was changed/);
  assert.equal((await anon.post("/api/password/link", { token, password: "Other-River#2026x" })).status, 410, "good once");
  assert.equal((await anon.post("/api/password/link/check", { token })).data.ok, false);
  ana.c = await login(t.base, "ana.t@nama.example", "Blue-River#2026x");
  assert.equal(t.db.prepare("SELECT pw_kind FROM users WHERE id=?").get(ana.user.id).pw_kind, "own");
});

test("a newer link cancels the older one; an expired link doesn't work", async () => {
  await admin.post("/api/users/set-links", { ids: [ben.user.id] });
  const first = linkOf(ben.user.id, "set").token;
  await admin.post("/api/users/set-links", { ids: [ben.user.id] });
  const second = linkOf(ben.user.id, "set").token;
  assert.notEqual(first, second);
  assert.equal((await client(t.base).post("/api/password/link/check", { token: first })).data.ok, false);
  t.db.prepare("UPDATE pw_links SET expires_at=? WHERE user_id=? AND used_at IS NULL AND revoked_at IS NULL").run(new Date(Date.now() - 1000).toISOString(), ben.user.id);
  assert.equal((await client(t.base).post("/api/password/link", { token: second, password: "Green-Hill#2026x" })).status, 410);
});

test("Forgot password: the same answer always; a 30-minute link to the company e-mail; 3 an hour per account; not for Admin", async () => {
  mails.length = 0;
  const anon = client(t.base);
  const answers = [];
  for (const who of ["ben.t@nama.example", "nobody@nama.example", "S-103", "admin"]) answers.push((await anon.post("/api/password/forgot", { who })).data);
  for (const a of answers) assert.deepEqual(a, answers[0]);
  assert.equal(mails.length, 1, "only Ben (he has an e-mail); nothing for unknown, no-e-mail or Admin");
  assert.equal(mails[0].to, "ben.t@nama.example");
  const l = t.db.prepare("SELECT kind, created_at, expires_at FROM pw_links WHERE user_id=? ORDER BY id DESC LIMIT 1").get(ben.user.id);
  assert.equal(l.kind, "reset");
  assert.equal(Date.parse(l.expires_at) - Date.parse(l.created_at), 30 * 60e3);
  await anon.post("/api/password/forgot", { who: "S-102" });
  await anon.post("/api/password/forgot", { who: "S-102" });
  await anon.post("/api/password/forgot", { who: "S-102" });
  assert.equal(mails.length, 3, "3 an hour for one account");
  const { token } = linkOf(ben.user.id, "reset");
  assert.equal((await anon.post("/api/password/link", { token, password: "Green-Hill#2026x" })).status, 200);
  assert.equal((await client(t.base).post("/api/login", { login: "S-102", password: "Green-Hill#2026x" })).status, 200);
});

test("changing my password: the rule, the current one first, other devices signed out, an e-mail", async () => {
  const other = await login(t.base, "S-102", "Green-Hill#2026x");
  const me = await login(t.base, "ben.t@nama.example", "Green-Hill#2026x");
  mails.length = 0;
  assert.equal((await me.post("/api/me/password", { current: "wrong", next: "Yellow-Sun#2026x" })).status, 403);
  assert.equal((await me.post("/api/me/password", { current: "Green-Hill#2026x", next: "ben.t-2026-pass" })).status, 400);
  assert.equal((await me.post("/api/me/password", { current: "Green-Hill#2026x", next: "Yellow-Sun#2026x" })).status, 200);
  assert.equal((await me.get("/api/me")).status, 200);
  assert.equal((await other.get("/api/me")).status, 401);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, "ben.t@nama.example");
});

test("a company e-mail belongs to one person: a second one is refused; the e-mail check lists missing and shared", async () => {
  const r = await admin.post("/api/employees", { emp_no: "S-104", name_ar: "مكرر", email: "Ana.T@nama.example", join_date: "2024-01-01" });
  assert.deepEqual([r.status, r.data.error, r.data.emp_no], [409, "duplicate_email", "S-101"]);
  // an older duplicate (from before the check) is shown, and signs in neither person by e-mail
  const now = new Date().toISOString();
  t.db.prepare("INSERT INTO employees(emp_no,name_ar,email,status,created_at,updated_at) VALUES('S-105','قديم','ben.t@nama.example','active',?,?)").run(now, now);
  const ec = (await admin.get("/api/users/email-check")).data;
  assert.ok(ec.missing.some((p) => p.emp_no === "S-103"));
  assert.ok(ec.duplicate.some((d) => d.email === "ben.t@nama.example" && d.people.length === 2));
  assert.equal((await client(t.base).post("/api/login", { login: "ben.t@nama.example", password: "Yellow-Sun#2026x" })).status, 401);
  assert.equal((await client(t.base).post("/api/login", { login: "S-102", password: "Yellow-Sun#2026x" })).status, 200, "the staff ID still works");
  assert.equal((await ana.c.get("/api/users/email-check")).status, 403);
});
