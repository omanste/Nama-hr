// Users ‹ Excel import: a preview first (nothing saved), new and updated logins, passwords untouched, the last admin stays.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson, client } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";

let t, admin, p, mails = [];
before(async () => {
  t = await boot({ PUBLIC_URL: "https://hr.example.test" });
  setTransport(async (m) => { mails.push(m); });
  admin = await adminClient(t.base);
  p = await makePerson(t.base, admin, { emp_no: "NAMA-991", name_ar: "موظف تجريبي", join_date: "2022-01-01" }, "staff");
  await admin.post("/api/employees", { emp_no: "NAMA-992", name_ar: "جديد بالبريد", join_date: "2022-01-01", email: "new992@example.test" });
  await admin.post("/api/employees", { emp_no: "NAMA-993", name_ar: "جديد بلا عنوان", join_date: "2022-01-01" });
});
after(async () => { setTransport(undefined); await t.close(); });

test("the list has the password status, never a hash", async () => {
  const r = await admin.get("/api/users");
  const u = r.data.items.find((x) => x.username === p.user.username);
  assert.ok(u.pw_chosen_at, "chose a password at the first sign-in");
  assert.ok(r.data.items.every((x) => !("pw_hash" in x) && !("pw_salt" in x)));
});

test("preview, then apply: new, updated and errors; passwords untouched", async () => {
  const before = t.db.prepare("SELECT pw_hash FROM users WHERE id=?").get(p.user.id).pw_hash;
  const rows = [
    { username: p.user.username, role: "manager", active: "yes", emp_no: "NAMA-991" },
    { username: "new992", role: "staff", active: "yes", emp_no: "nama-992" },
    { username: "new993", role: "", active: "", emp_no: "NAMA-993" },
    { username: "bad", role: "boss", active: "yes" },
  ];
  const dry = await admin.post("/api/users/import", { rows });
  assert.equal(dry.status, 200, JSON.stringify(dry.data));
  assert.deepEqual(dry.data.counts, { new: 2, update: 1, same: 0, error: 1 });
  assert.match(dry.data.rows.find((r) => r.username === "bad").error, /unknown role/);
  assert.equal(t.db.prepare("SELECT count(*) n FROM users WHERE username LIKE 'new99%'").get().n, 0, "the preview saves nothing");
  assert.equal((await admin.post("/api/users/import", { rows, dry: false })).status, 400, "not with errors");
  const r = await admin.post("/api/users/import", { rows: rows.slice(0, 3), dry: false, send_links: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(t.db.prepare("SELECT role FROM users WHERE id=?").get(p.user.id).role, "manager");
  assert.equal(t.db.prepare("SELECT pw_hash FROM users WHERE id=?").get(p.user.id).pw_hash, before, "an import never changes a password");
  const c992 = r.data.created.find((c) => c.username === "new992"), c993 = r.data.created.find((c) => c.username === "new993");
  assert.equal(c992.link, "email"); assert.equal(c992.tempPassword, null);
  assert.ok(mails.some((m) => m.to === "new992@example.test" && /#\/reset\//.test(m.text)));
  assert.ok(c993.tempPassword, "no address: the one-time password is shown to Admin");
  assert.equal((await client(t.base).post("/api/login", { username: "new993", password: c993.tempPassword })).data.mustChange, true);
  // the same file again: nothing to change
  const again = await admin.post("/api/users/import", { rows: rows.slice(0, 3) });
  assert.deepEqual(again.data.counts, { new: 0, update: 0, same: 3, error: 0 });
});

test("deactivating ends sessions; the last admin and your own access stay; staff can't import", async () => {
  const s = await client(t.base).post("/api/login", { username: p.user.username, password: "Passw0rd!" + p.emp.id });
  assert.equal(s.status, 200);
  const r = await admin.post("/api/users/import", { rows: [{ username: p.user.username, active: "no" }, { username: "admin", role: "staff" }], dry: true });
  assert.match(r.data.rows[1].error, /own admin/);
  await admin.post("/api/users/import", { rows: [{ username: p.user.username, active: "no" }], dry: false });
  assert.equal(t.db.prepare("SELECT count(*) n FROM sessions WHERE user_id=?").get(p.user.id).n, 0);
  const other = await makePerson(t.base, admin, { emp_no: "NAMA-994", name_ar: "موظف", join_date: "2022-01-01" }, "staff");
  assert.equal((await other.c.post("/api/users/import", { rows: [{ username: "x1" }] })).status, 403);
  const adminId = t.db.prepare("SELECT id FROM users WHERE username='admin'").get().id;
  assert.equal(t.db.prepare("SELECT count(*) n FROM users WHERE role='admin' AND active=1").get().n, 1);
  assert.equal((await admin.put(`/api/users/${adminId}`, { active: false })).status, 400);
});
