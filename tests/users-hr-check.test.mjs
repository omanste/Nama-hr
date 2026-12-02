// Users & permissions › Check against HR: an account shows the name and number of the profile it is linked to; the check
// lists accounts on a profile that has left or on a second record of the same person (→ corrected by linking the current
// profile), accounts with no profile or no clear match (listed only), and logins that look like another number (listed
// only). Apply: a backup first, only the profile link changes, each change logged; Admin only. Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";

let t, admin, hr, mgr, staff, ids = {};
const user = (username, empId, role = "staff") => {
  const r = t.db.prepare("INSERT INTO users(username,employee_id,role,pw_hash,pw_salt,pw_iter,must_change,created_at) VALUES(?,?,?,'h','s',1,0,datetime())").run(username, empId, role);
  return Number(r.lastInsertRowid);
};
const emp = async (f) => (await admin.post("/api/employees", { join_date: "2020-01-01", ...f })).data.employee;
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-03" });
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-701", name_ar: "موارد", name_en: "HR Person" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "NAMA-702", name_ar: "مدير", name_en: "A Manager" }, "manager");
  staff = await makePerson(t.base, admin, { emp_no: "NAMA-703", name_ar: "موظف", name_en: "A Staffer" }, "staff");
  // 1) an old record (left) and the current one of the same person: the account is on the old one
  const oldI = await emp({ emp_no: "NAMA-090", name_ar: "إسحاق بن هلال الاختبار", name_en: "Ishaq bin Hilal Testman" });
  t.db.prepare("UPDATE employees SET status='terminated' WHERE id=?").run(oldI.id);
  const curI = await emp({ emp_no: "NAMA-028", name_ar: "اسحاق هلال الاختبار", name_en: "Ishaq Hilal Testman" });
  ids.ishaq = user("ishaq.t", oldI.id); ids.curI = curI.id;
  // 2) two current records of the same person; the login is the number of the right one
  const a1 = await emp({ emp_no: "NAMA-040", name_ar: "عبدالرحمن التجربة", name_en: "Abdulrahman Trial" });
  const a2 = await emp({ emp_no: "NAMA-041", name_ar: "عبد الرحمن التجربة", name_en: "Abdul Rahman Trial" });
  ids.abd = user("nama-041", a1.id); ids.a2 = a2.id;
  // 3) a login that looks like another number, on the right profile
  const z = await emp({ emp_no: "NAMA-050", name_ar: "زيد", name_en: "Zaid Example" });
  ids.zaid = user("nama-099", z.id);
  // 4) no profile at all
  ids.none = user("reception.desk", null);
  // 5) two current namesakes, the login says nothing: ambiguous
  const m1 = await emp({ emp_no: "NAMA-060", name_ar: "مريم المثال", name_en: "Maryam Example" });
  await emp({ emp_no: "NAMA-061", name_ar: "مريم المثال", name_en: "Maryam Example" });
  ids.maryam = user("maryam.e", m1.id);
});
after(async () => { await t.close(); });

test("only the system admin: HR, managers and staff get 403", async () => {
  for (const p of [hr, mgr, staff]) {
    assert.equal((await p.c.get("/api/users/hr-check")).status, 403);
    assert.equal((await p.c.post("/api/users/hr-check/apply", { ids: [ids.ishaq] })).status, 403);
  }
});

test("the report: who will be corrected, who is listed only", async () => {
  const r = (await admin.get("/api/users/hr-check")).data;
  const fix = Object.fromEntries(r.fix.map((x) => [x.id, x]));
  assert.equal(fix[ids.ishaq].account.emp_no, "NAMA-090"); assert.equal(fix[ids.ishaq].hr.emp_no, "NAMA-028"); assert.equal(fix[ids.ishaq].reason, "left_profile");
  assert.equal(fix[ids.abd].hr.emp_no, "NAMA-041", "the login picks the right one of two records"); assert.equal(fix[ids.abd].reason, "duplicate");
  assert.deepEqual(r.fix.map((x) => x.id).sort(), [ids.ishaq, ids.abd].sort(), "nothing else is corrected");
  assert.ok(r.loginDiffers.some((x) => x.id === ids.zaid && x.hr.emp_no === "NAMA-050"), "a login that isn't the number: listed only");
  assert.ok(r.unmatched.some((x) => x.id === ids.none && x.reason === "no_profile"));
  assert.ok(r.unmatched.some((x) => x.id === ids.maryam && x.reason === "ambiguous"));
});

test("apply: a backup first, only the profile link changes, logged; the rest of every account is identical", async () => {
  const snap = () => t.db.prepare("SELECT * FROM users ORDER BY id").all();
  const before = snap();
  const backups = t.db.prepare("SELECT count(*) n FROM hr_backups").get().n;
  // the admin applies what they saw, plus an id that is not in the list (ignored)
  const r = await admin.post("/api/users/hr-check/apply", { ids: [ids.ishaq, ids.abd, ids.zaid, ids.maryam] });
  assert.equal(r.status, 200);
  assert.equal(r.data.applied.length, 2); assert.equal(r.data.nothingElseChanged, true); assert.ok(r.data.backup);
  assert.equal(t.db.prepare("SELECT count(*) n FROM hr_backups").get().n, backups + 1, "the backup is in the history");
  const after = snap();
  for (const b of before) {
    const a = after.find((x) => x.id === b.id);
    const { employee_id: be, ...br } = b, { employee_id: ae, ...ar } = a;
    assert.deepEqual(ar, br, `account ${b.username}: nothing but the profile link changes`);
    if (b.id === ids.ishaq) assert.equal(ae, ids.curI);
    else if (b.id === ids.abd) assert.equal(ae, ids.a2);
    else assert.equal(ae, be);
  }
  const users = (await admin.get("/api/users")).data.items;
  const ish = users.find((u) => u.id === ids.ishaq);
  assert.deepEqual([ish.emp_no, ish.name_en, ish.username], ["NAMA-028", "Ishaq Hilal Testman", "ishaq.t"], "shows HR's name and number; same login");
  const log = t.db.prepare("SELECT before, after FROM audit_log WHERE action='user.relink_to_hr' AND entity_id=?").get(String(ids.ishaq));
  assert.equal(JSON.parse(log.before).emp_no, "NAMA-090"); assert.equal(JSON.parse(log.after).emp_no, "NAMA-028");
  // once corrected, they're no longer in the list; applying again changes nothing
  assert.equal((await admin.get("/api/users/hr-check")).data.fix.length, 0);
  assert.equal((await admin.post("/api/users/hr-check/apply", { ids: [ids.ishaq] })).status, 400);
});
