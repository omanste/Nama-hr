// Family member codes (<employee's staff ID>-F<n>: NAMA-105-F1), their numbering, the search, the family tree, the
// migration that numbered the family members already listed, and the check for staff records that may be family members.
// Made-up people only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../server/db.mjs";
import { depCode, expiryTone, nearestExpiry, familyTree, suspectedFamilyRecords } from "../server/family.mjs";
import { getEmployee } from "../server/employees.mjs";

let t, admin, hr, emp;
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-11" });
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-900", name_ar: "موارد", join_date: "2020-01-01" }, "hr");
  emp = await makePerson(t.base, admin, { emp_no: "NAMA-105", name_ar: "موظف العائلة", name_en: "Family Owner", join_date: "2021-01-01" }, "staff");
});
after(async () => { await t.close(); });

const add = async (who, empId, b) => {
  const r = await who.c.post(`/api/employees/${empId}/dependents`, { relation: "son", name_en: "Kid", ...b });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.dependent;
};
const listOf = async (empId) => (await hr.c.get(`/api/employees/${empId}/dependents`)).data;

test("code format: <staff ID>-F<n>; nothing without a staff ID or a number", () => {
  assert.equal(depCode("NAMA-105", 1), "NAMA-105-F1");
  assert.equal(depCode("NAMA-105", 12), "NAMA-105-F12");
  assert.equal(depCode("", 1), null);
  assert.equal(depCode("NAMA-105", null), null);
});

test("numbering: per employee from 1, never reused after a removal; the code follows a changed staff ID", async () => {
  const a = await add(emp, emp.emp.id, { relation: "wife", name_en: "Sample Spouse" });
  const b = await add(hr, emp.emp.id, { relation: "son", name_en: "Sample Son" });
  assert.equal(a.family_no, 1); assert.equal(b.family_no, 2);
  // another employee starts at 1 again
  const o = await makePerson(t.base, admin, { emp_no: "NAMA-106", name_ar: "آخر", join_date: "2021-01-01" }, "staff");
  assert.equal((await add(hr, o.emp.id, { name_en: "Other Kid" })).family_no, 1);
  // F1 removed (an employee's own addition undone by HR deletes nothing; here the record is taken out completely)
  t.db.prepare("DELETE FROM dependents WHERE id=?").run(a.id);
  const c = await add(hr, emp.emp.id, { relation: "daughter", name_en: "Sample Daughter" });
  assert.equal(c.family_no, 3, "F1 is never given again");
  // even when the highest number is the one removed
  t.db.prepare("DELETE FROM dependents WHERE id=?").run(c.id);
  const d = await add(hr, emp.emp.id, { relation: "daughter", name_en: "Sample Daughter Two" });
  assert.equal(d.family_no, 4);
  // the codes in the lists and on the member's page
  const items = (await listOf(emp.emp.id)).items;
  assert.deepEqual(items.map((x) => x.code), ["NAMA-105-F2", "NAMA-105-F4"]);
  assert.equal((await hr.c.get(`/api/dependents/${b.id}`)).data.dependent.code, "NAMA-105-F2");
  // the staff ID changes → the code follows
  assert.equal((await admin.put(`/api/employees/${emp.emp.id}`, { emp_no: "NAMA-205" })).status, 200);
  assert.equal((await hr.c.get(`/api/dependents/${b.id}`)).data.dependent.code, "NAMA-205-F2");
  assert.equal((await admin.put(`/api/employees/${emp.emp.id}`, { emp_no: "NAMA-105" })).status, 200);
  // the database refuses two members with the same number under one employee
  assert.throws(() => t.db.prepare("UPDATE dependents SET family_no=2 WHERE id=?").run(d.id), /UNIQUE/);
});

test("a cancelled family member keeps their code (and the employee leaving keeps it too)", async () => {
  const k = await add(hr, emp.emp.id, { name_en: "Sample Leaver" });
  assert.equal((await hr.c.post(`/api/dependents/${k.id}/status`, { status: "cancelled", reason: "test" })).status, 200);
  const all = (await hr.c.get("/api/family-visas")).data.items;
  assert.equal(all.find((x) => x.id === k.id).code, `NAMA-105-F${k.family_no}`);
});

test("search: the full code, part of it, any case, with spaces or without the dashes", async () => {
  const q = async (s) => (await hr.c.get(`/api/family-visas?q=${encodeURIComponent(s)}`)).data.items.map((x) => x.code);
  assert.deepEqual(await q("NAMA-105-F2"), ["NAMA-105-F2"]);
  assert.deepEqual(await q("nama-105-f4"), ["NAMA-105-F4"]);
  assert.deepEqual(await q("105-F4"), ["NAMA-105-F4"]);
  assert.deepEqual(await q("NAMA 105 F2"), ["NAMA-105-F2"]);
  assert.deepEqual(await q("105f2"), ["NAMA-105-F2"]);
  assert.ok((await q("NAMA-105-F")).length >= 2, "part of a code: every family member of NAMA-105");
  assert.deepEqual(await q("NAMA-105-F99"), []);
  assert.equal((await emp.c.get("/api/family-visas?q=NAMA-105-F2")).status, 403, "HR and Admin only");
});

test("tree: nearest of visa / residence / passport; green > 90, amber 31–90, red ≤ 30 or expired", async () => {
  assert.equal(expiryTone(91), "green"); assert.equal(expiryTone(90), "amber"); assert.equal(expiryTone(31), "amber");
  assert.equal(expiryTone(30), "red"); assert.equal(expiryTone(0), "red"); assert.equal(expiryTone(-5), "red"); assert.equal(expiryTone(null), null);
  const today = "2026-12-11";
  assert.deepEqual(nearestExpiry({ residence_expiry: "2027-06-01", passport_expiry: "2027-02-01" }, null, today), { what: "passport", date: "2027-02-01", days: 52, tone: "amber" });
  assert.equal(nearestExpiry({ residence_expiry: "2027-06-01" }, { status: "used", expiry_date: "2026-12-20" }, today).what, "visa");
  assert.deepEqual(nearestExpiry({}, { status: "approved", use_by_date: "2026-12-01" }, today), { what: "use_by", date: "2026-12-01", days: -10, tone: "red" });
  assert.equal(nearestExpiry({}, null, today), null);

  const o = await makePerson(t.base, admin, { emp_no: "NAMA-120", name_ar: "صاحب الشجرة", name_en: "Tree Owner", job_title: "Engineer", join_date: "2021-01-01" }, "staff");
  const w = await add(hr, o.emp.id, { relation: "wife", name_en: "Tree Wife", residence_expiry: "2027-06-30" }); // 201 days
  const s = await add(hr, o.emp.id, { relation: "son", name_en: "Tree Son", passport_expiry: "2027-01-20" }); // 40 days
  const g = await add(hr, o.emp.id, { relation: "daughter", name_en: "Tree Daughter", residence_expiry: "2026-12-30" }); // 19 days
  t.db.prepare("INSERT INTO dependent_visas(dependent_id,visa_no,use_by_date,status,created_at) VALUES(?,?,?,?,?)").run(g.id, "70000099", "2026-12-25", "approved", "2026-12-01T00:00:00Z");
  const tree = (await listOf(o.emp.id)).tree;
  assert.deepEqual(tree.employee, { id: o.emp.id, emp_no: "NAMA-120", name_ar: "صاحب الشجرة", name_en: "Tree Owner", job_title: "Engineer", photo_file_id: null });
  assert.deepEqual(tree.members.map((m) => [m.code, m.relation, m.nearest && m.nearest.what, m.nearest && m.nearest.days, m.nearest && m.nearest.tone]), [
    ["NAMA-120-F1", "wife", "residence", 201, "green"],
    ["NAMA-120-F2", "son", "passport", 40, "amber"],
    ["NAMA-120-F3", "daughter", "use_by", 14, "red"]]);
  assert.deepEqual(tree.members.map((m) => m.id), [w.id, s.id, g.id]);
  // the same data straight from the helper; identity only — nothing about attendance, leave, shifts or sign-in
  const direct = familyTree(t.db, getEmployee(t.db, o.emp.id), today);
  assert.deepEqual(direct, tree);
  for (const m of tree.members) assert.deepEqual(Object.keys(m).sort(), ["code", "family_no", "gender", "id", "name_ar", "name_en", "nearest", "photo_file_id", "relation", "status"]);
  // a cancelled member goes after the active ones
  await hr.c.post(`/api/dependents/${w.id}/status`, { status: "cancelled", reason: "test" });
  assert.equal((await listOf(o.emp.id)).tree.members.at(-1).id, w.id);
});

test("identity only: no employee feature can point at a family member", () => {
  // the only tables that know a family member are the family's own, their papers and the profile-change list
  const tables = t.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  const withDep = tables.filter((n) => t.db.prepare(`PRAGMA table_info(${n})`).all().some((c) => c.name === "dependent_id"));
  assert.deepEqual(withDep.sort(), ["dependent_visas", "files", "profile_changes"]);
  const depCols = t.db.prepare("PRAGMA table_info(dependents)").all().map((c) => c.name);
  for (const c of ["user_id", "username", "shift", "department_id", "manager_employee_id", "att_mode", "join_date"]) assert.ok(!depCols.includes(c), c);
});

test("alerts and notifications start with the family member's code", async () => {
  const { runDocAlerts } = await import("../server/doc-tracker.mjs");
  const o = await makePerson(t.base, admin, { emp_no: "NAMA-130", name_ar: "منبه", join_date: "2021-01-01" }, "staff");
  await add(hr, o.emp.id, { name_en: "Alert Code Kid", passport_no: "Q1234567", passport_expiry: "2027-03-01" });
  runDocAlerts(t.app.ctx, "2026-12-11");
  const mine = t.db.prepare("SELECT body_en, body_ar FROM notifications WHERE user_id=? ORDER BY id").all(o.user.id);
  assert.ok(mine.length >= 1);
  assert.match(mine[0].body_en, /^NAMA-130-F1 · Alert Code Kid's passport expires/);
  assert.match(mine[0].body_ar, /^NAMA-130-F1 · /);
  const hrs = t.db.prepare("SELECT body_en FROM notifications WHERE user_id=? AND body_en LIKE 'NAMA-130-F1%'").all(hr.user.id);
  assert.equal(hrs.length, 1); assert.match(hrs[0].body_en, /— منبه$/, "HR also sees the sponsoring employee");
});

test("staff records that may be family members: listed with the reasons, nothing changed", async () => {
  const o = await makePerson(t.base, admin, { emp_no: "NAMA-140", name_ar: "الكفيل", join_date: "2021-01-01" }, "staff");
  await add(hr, o.emp.id, { relation: "wife", name_en: "Mistaken Spouse", name_ar: "زوجة بالخطأ", passport_no: "M7654321" });
  // added through «Add employee» by mistake: same passport, a family word in the job title, a child
  const m1 = (await admin.post("/api/employees", { emp_no: "NAMA-141", name_ar: "زوجة بالخطأ", name_en: "Mistaken Spouse", passport_no: "M7654321" })).data.employee;
  const m2 = (await admin.post("/api/employees", { emp_no: "NAMA-142", name_ar: "ابن", job_title: "ابن الموظف", join_date: "2024-01-01" })).data.employee;
  const m3 = (await admin.post("/api/employees", { emp_no: "NAMA-143", name_ar: "طفل", dob: "2015-05-05", join_date: "2024-01-01", job_title: "Assistant" })).data.employee;
  const before = t.db.prepare("SELECT count(*) n FROM employees").get().n;
  const r = await hr.c.get("/api/family-visas/suspects");
  assert.equal(r.status, 200);
  const by = Object.fromEntries(r.data.items.map((x) => [x.emp_no, x.why.map((w) => w.reason)]));
  assert.deepEqual(by["NAMA-141"].filter((x) => x !== "no_work_data"), ["same_passport", "same_name"]);
  assert.equal(r.data.items.find((x) => x.emp_no === "NAMA-141").why[0].matches[0].code, "NAMA-140-F1");
  assert.deepEqual(by["NAMA-142"], ["family_word"]);
  assert.deepEqual(by["NAMA-143"], ["under_18"]);
  assert.ok(!("NAMA-105" in by) && !("NAMA-900" in by), "real staff with work data are not listed");
  assert.ok(r.data.items.findIndex((x) => x.emp_no === "NAMA-141") < r.data.items.findIndex((x) => !x.strong) || r.data.items.every((x) => x.strong), "strong reasons first");
  assert.equal(t.db.prepare("SELECT count(*) n FROM employees").get().n, before, "nothing moved or deleted");
  assert.ok([m1, m2, m3].every((e) => getEmployee(t.db, e.id)));
  assert.equal((await emp.c.get("/api/family-visas/suspects")).status, 403);
  assert.deepEqual(suspectedFamilyRecords(t.db, "2026-12-11").map((x) => x.emp_no), r.data.items.map((x) => x.emp_no));
});

test("migration 65: a copy of the database first; the members already listed numbered per employee in the order added", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nama-hr-mig-"));
  try {
    let db = openDb(dir);
    // back to how the database was before migration 65 (made-up records)
    db.exec(`DROP INDEX dep_family_no; ALTER TABLE dependents DROP COLUMN family_no; ALTER TABLE employees DROP COLUMN family_seq;
      DELETE FROM schema_migrations WHERE version=65;`);
    const now = "2026-01-01T00:00:00Z";
    const e1 = Number(db.prepare("INSERT INTO employees(emp_no,name_ar,created_at,updated_at) VALUES('NAMA-501','أ',?,?)").run(now, now).lastInsertRowid);
    const e2 = Number(db.prepare("INSERT INTO employees(emp_no,name_ar,created_at,updated_at) VALUES('NAMA-502','ب',?,?)").run(now, now).lastInsertRowid);
    const dep = (e, name, at, status = "active") => Number(db.prepare("INSERT INTO dependents(employee_id,relation,name_en,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .run(e, "son", name, status, at, at).lastInsertRowid);
    const late = dep(e1, "Added third", "2026-03-01T00:00:00Z");
    const first = dep(e1, "Added first", "2026-01-01T00:00:00Z");
    const other = dep(e2, "Other employee", "2026-02-01T00:00:00Z");
    const mid = dep(e1, "Added second (cancelled)", "2026-02-01T00:00:00Z", "cancelled");
    db.close();
    db = openDb(dir);
    const no = (id) => db.prepare("SELECT family_no FROM dependents WHERE id=?").get(id).family_no;
    assert.deepEqual([no(first), no(mid), no(late), no(other)], [1, 2, 3, 1]);
    assert.equal(db.prepare("SELECT family_seq FROM employees WHERE id=?").get(e1).family_seq, 3);
    assert.equal(db.prepare("SELECT family_seq FROM employees WHERE id=?").get(e2).family_seq, 1);
    const copies = fs.readdirSync(path.join(dir, "backups")).filter((f) => /^before-migration-65-.*\.db$/.test(f));
    assert.equal(copies.length, 1, "copied before the migration");
    db.close();
    // the copy is the database as it was: no family numbers yet
    const copy = new DatabaseSync(path.join(dir, "backups", copies[0]));
    assert.ok(!copy.prepare("PRAGMA table_info(dependents)").all().some((c) => c.name === "family_no"));
    assert.equal(copy.prepare("SELECT count(*) n FROM dependents").get().n, 4);
    copy.close();
    // nothing to migrate: no new copy
    openDb(dir).close();
    assert.equal(fs.readdirSync(path.join(dir, "backups")).length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
