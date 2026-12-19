// Users & permissions › Align usernames with staff IDs: a staff account's username is its employee's staff ID in lower
// case. The preview lists old → new and the problems (no employee, two accounts on one employee, a duplicate staff ID, a
// new name held by another account) and changes nothing; Apply takes a backup, renames in two passes (a cycle of names
// works), keeps sessions, passwords and everything tied to the account, and logs each rename. Admin accounts keep their
// username. From now on: a new staff account gets the staff ID as its username, and a changed staff ID is followed.
// Made-up people only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson, login } from "./helpers.mjs";

let t, admin, hr, ids = {}, s5;
const user = (username, empId, role = "staff") => Number(t.db.prepare("INSERT INTO users(username,employee_id,role,pw_hash,pw_salt,pw_iter,must_change,created_at) VALUES(?,?,?,'h','s',1,0,datetime())").run(username, empId, role).lastInsertRowid);
const emp = async (f) => (await admin.post("/api/employees", { join_date: "2020-01-01", ...f })).data.employee;
const nameOf = (id) => t.db.prepare("SELECT username FROM users WHERE id=?").get(id).username;
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-19" });
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-701", name_ar: "موارد", name_en: "HR Person" }, "hr");
  // a cycle: nama-001 is on NAMA-005, nama-005 on NAMA-014, nama-014 on NAMA-001 (a real sign-in on the second one)
  s5 = await makePerson(t.base, admin, { emp_no: "NAMA-014", name_ar: "موظفة تجريبية", name_en: "Test Fourteen" }, "staff");
  const e1 = await emp({ emp_no: "NAMA-001", name_ar: "أول", name_en: "Test One" });
  const e5 = await emp({ emp_no: "NAMA-005", name_ar: "خامس", name_en: "Test Five" });
  ids.on5 = user("tmp-x", e5.id); ids.on14 = s5.user.id; ids.on1 = user("tmp-y", e1.id);
  t.db.prepare("UPDATE users SET username='nama-001' WHERE id=?").run(ids.on5);
  t.db.prepare("UPDATE users SET username='nama-005' WHERE id=?").run(ids.on14);
  t.db.prepare("UPDATE users SET username='nama-014' WHERE id=?").run(ids.on1);
  // Admin linked to an employee keeps its name; an account with no employee is listed only
  const ea = await emp({ emp_no: "SCNM-03", name_ar: "مسؤول", name_en: "Admin Person" });
  ids.adm = user("owner.test", ea.id, "admin");
  ids.kiosk = user("reception.desk", null);
  // two accounts on one employee
  const e2 = await emp({ emp_no: "NAMA-020", name_ar: "عشرون", name_en: "Test Twenty" });
  ids.twoA = user("twenty.a", e2.id); ids.twoB = user("twenty.b", e2.id);
  // a duplicate staff ID (old data, written directly)
  const e3 = await emp({ emp_no: "NAMA-030", name_ar: "ثلاثون", name_en: "Test Thirty" });
  const e3b = await emp({ emp_no: "NAMA-031", name_ar: "ثلاثون ب", name_en: "Test Thirty B" });
  t.db.prepare("UPDATE employees SET emp_no='NAMA/030' WHERE id=?").run(e3.id); // both become "nama030"
  t.db.prepare("UPDATE employees SET emp_no='NAMA030' WHERE id=?").run(e3b.id);
  ids.dup = user("thirty", e3.id);
  // the new name is held by an account that isn't renamed (no employee)
  const e4 = await emp({ emp_no: "NAMA-040", name_ar: "أربعون", name_en: "Test Forty" });
  ids.held = user("forty", e4.id); user("nama-040", null);
});
after(async () => { await t.close(); });

test("only the system admin", async () => {
  assert.equal((await hr.c.get("/api/users/align")).status, 403);
  assert.equal((await hr.c.post("/api/users/align/apply", { renames: [] })).status, 403);
});

test("preview: old → new and the problems; nothing changes", async () => {
  const before = t.db.prepare("SELECT id, username FROM users ORDER BY id").all();
  const r = (await admin.get("/api/users/align")).data;
  const ren = Object.fromEntries(r.renames.map((x) => [x.id, x]));
  assert.equal(ren[ids.on5].to, "nama-005"); assert.equal(ren[ids.on5].username, "nama-001"); assert.equal(ren[ids.on5].name_en, "Test Five");
  assert.equal(ren[ids.on14].to, "nama-014"); assert.equal(ren[ids.on1].to, "nama-001");
  const prob = Object.fromEntries(r.problems.map((x) => [x.id, x.problem]));
  assert.equal(prob[ids.kiosk], "no_employee"); assert.equal(prob[ids.twoA], "two_accounts"); assert.equal(prob[ids.twoB], "two_accounts");
  assert.equal(prob[ids.dup], "duplicate_staff_id"); assert.equal(prob[ids.held], "name_taken");
  assert.ok(r.admins.some((x) => x.id === ids.adm) && !ren[ids.adm] && !prob[ids.adm], "Admin: unchanged");
  assert.ok(!ren[hr.user.id] && r.aligned >= 1, "already aligned: not listed");
  assert.deepEqual(t.db.prepare("SELECT id, username FROM users ORDER BY id").all(), before);
});

test("apply: a backup, two passes, each rename logged; sign-in, sessions and the rest unchanged", async () => {
  const r = (await admin.get("/api/users/align")).data;
  assert.equal((await admin.post("/api/users/align/apply", { renames: [{ id: ids.on5, to: "something-else" }] })).status, 400, "only what was previewed");
  const other = () => t.db.prepare("SELECT * FROM users ORDER BY id").all().map(({ username, ...x }) => JSON.stringify(x)).join("\n");
  const was = other();
  const out = await admin.post("/api/users/align/apply", { renames: r.renames.map((x) => ({ id: x.id, to: x.to })) });
  assert.equal(out.status, 200); assert.ok(out.data.backup); assert.equal(out.data.nothingElseChanged, true);
  assert.equal(nameOf(ids.on5), "nama-005"); assert.equal(nameOf(ids.on14), "nama-014"); assert.equal(nameOf(ids.on1), "nama-001");
  assert.equal(nameOf(ids.adm), "owner.test"); assert.equal(nameOf(ids.kiosk), "reception.desk"); assert.equal(nameOf(ids.held), "forty");
  assert.equal(other(), was, "nothing else about any account changed");
  const log = t.db.prepare("SELECT before, after FROM audit_log WHERE action='user.rename' AND entity_id=?").get(String(ids.on14));
  assert.match(log.before, /nama-005/); assert.match(log.after, /nama-014/);
  assert.equal((await s5.c.get("/api/me")).status, 200, "the open session still works");
  await login(t.base, "NAMA-014", "Passw0rd!" + s5.emp.id); // sign-in by staff ID, the same password
  assert.equal((await admin.get("/api/users/align")).data.renames.length, 0, "nothing left to rename");
});

test("a new staff account: the username is the staff ID, whatever is typed; Admin keeps the typed name", async () => {
  const e = await emp({ emp_no: "NAMA-077", name_ar: "سبعة", name_en: "Test Seventy Seven" });
  const r = await admin.post("/api/users", { username: "my.choice", role: "staff", employee_id: e.id });
  assert.equal(r.status, 201); assert.equal(r.data.user.username, "nama-077");
  const ea = await emp({ emp_no: "NAMA-078", name_ar: "ثمانية", name_en: "Test Seventy Eight" });
  assert.equal((await admin.post("/api/users", { username: "boss.admin", role: "admin", employee_id: ea.id })).data.user.username, "boss.admin");
  assert.equal((await admin.post("/api/users", { username: "front.desk", role: "staff" })).data.user.username, "front.desk", "no employee: as typed");
});

test("HR changes a staff ID: the username follows, logged", async () => {
  const e = await emp({ emp_no: "NAMA-088", name_ar: "ثمانون", name_en: "Test Eighty Eight" });
  const u = (await admin.post("/api/users", { role: "staff", employee_id: e.id })).data.user;
  assert.equal(u.username, "nama-088");
  assert.equal((await admin.put(`/api/employees/${e.id}`, { emp_no: "NAMA-089" })).status, 200);
  assert.equal(nameOf(u.id), "nama-089");
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='user.rename' AND entity_id=? AND after LIKE '%nama-089%'").get(String(u.id)));
});
