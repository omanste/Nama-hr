// The approved job titles file (رفع الملف المعتمد): the page sends the rows of the two sheets; the preview says for each
// row what would happen and why; "Apply" makes a backup, adds/completes the approved titles, gives each person the title
// (and the department when it changed), keeps the old text. Rejected / undecided / unknown rows are skipped; a row with
// a management note waits until HR confirms it. HR and Admin only. Made-up data only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { boot, adminClient, makePerson } from "./helpers.mjs";

let t, admin, hr, staff, ops, fin, p1, p2, p3;
const emp = (id) => ({ ...t.db.prepare("SELECT job_id, job_title, job_title_old, department_id FROM employees WHERE id=?").get(id) });
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-14" });
  admin = await adminClient(t.base);
  ops = (await admin.post("/api/departments", { name_ar: "العمليات", name_en: "Operations" })).data.department;
  fin = (await admin.post("/api/departments", { name_ar: "المالية", name_en: "Finance" })).data.department;
  hr = await makePerson(t.base, admin, { emp_no: "JF1", name_ar: "موارد", join_date: "2020-01-01" }, "hr");
  staff = await makePerson(t.base, admin, { emp_no: "JF2", name_ar: "موظف", join_date: "2020-01-01" }, "staff");
  await hr.c.post("/api/job-descriptions", { title_ar: "منسق عمليات", title_en: "Operations coordinator", department_id: ops.id });
  p1 = (await hr.c.post("/api/employees", { name_ar: "تجربة أ", emp_no: "JF10", job_title: "منسق", department_id: ops.id })).data.employee.id;
  p2 = (await hr.c.post("/api/employees", { name_ar: "تجربة ب", emp_no: "JF11", job_title: "كاتب حسابات", department_id: ops.id })).data.employee.id;
  p3 = (await hr.c.post("/api/employees", { name_ar: "تجربة ج", emp_no: "JF12", job_title: "مساعد" })).data.employee.id;
});
after(async () => { await t.close(); });

const file = () => ({
  titles: [
    { row: 2, dept: "العمليات", dept_en: "Operations", ar: "منسق عمليات", en: "Operations Coordinator", decision: "موافق" },
    { row: 3, dept: "المالية", dept_en: "Finance", ar: "محاسب", en: "Accountant", decision: "موافق مع تعديل" },
    { row: 4, dept: "المالية", dept_en: "Finance", ar: "مدير مالي", en: "Finance manager", decision: "غير موافق" },
    { row: 5, dept: "المالية", dept_en: "Finance", ar: "أمين صندوق", en: "Cashier", decision: "" },
    { row: 6, dept: "قسم لا يوجد", dept_en: "Nowhere", ar: "س", en: "X", decision: "موافق" },
    { row: 7, dept: "العمليات", dept_en: "Operations", ar: "مساعد إداري", en: "Admin assistant", decision: "موافق", note: "يغيّر إلى سكرتير" },
  ],
  people: [
    { row: 2, emp_no: "JF10", dept: "العمليات", ar: "منسق عمليات", en: "Operations Coordinator" },
    { row: 3, emp_no: "JF11", dept: "المالية", dept_en: "Finance", ar: "محاسب", en: "Accountant" },
    { row: 4, emp_no: "JF12", dept: "العمليات", ar: "مساعد إداري", en: "Admin assistant" },
    { row: 5, emp_no: "NOPE9", dept: "المالية", ar: "محاسب", en: "Accountant" },
    { row: 6, emp_no: "JF2", dept: "المالية", ar: "مدير مالي", en: "Finance manager" },
    { row: 7, emp_no: "JF1", dept: "", ar: "", en: "" },
  ],
});
const by = (list, row) => list.find((x) => x.row === row);

test("HR and Admin only; an empty file is refused", async () => {
  assert.equal((await staff.c.post("/api/job-titles/approved/preview", file())).status, 403);
  assert.equal((await staff.c.post("/api/job-titles/approved/apply", file())).status, 403);
  assert.equal((await hr.c.post("/api/job-titles/approved/preview", { titles: [], people: [] })).status, 400);
});

test("the preview says what each row would do, and changes nothing", async () => {
  const before = emp(p1);
  const r = await hr.c.post("/api/job-titles/approved/preview", file());
  assert.equal(r.status, 200);
  const T = r.data.titles, P = r.data.people;
  assert.equal(by(T, 2).outcome, "update", "same title, English capital letter changed");
  assert.equal(by(T, 3).outcome, "create");
  assert.equal(by(T, 4).outcome, "rejected");
  assert.equal(by(T, 5).outcome, "undecided");
  assert.deepEqual([by(T, 6).outcome, by(T, 6).reason], ["error", "unknown_department"]);
  assert.equal(by(T, 7).outcome, "check", "a management note waits for HR");
  assert.equal(by(P, 2).outcome, "change");
  assert.equal(by(P, 3).outcome, "change"); assert.equal(by(P, 3).dept_change, true);
  assert.deepEqual([by(P, 4).outcome, by(P, 4).reason], ["error", "title_not_approved"], "its title still waits to be confirmed");
  assert.deepEqual([by(P, 5).outcome, by(P, 5).reason], ["error", "unknown_employee"]);
  assert.deepEqual([by(P, 6).outcome, by(P, 6).reason], ["error", "title_not_approved"], "a rejected title is not given");
  assert.equal(by(P, 7).outcome, "not_set");
  assert.deepEqual(r.data.summary.titles, { create: 1, update: 1, same: 0, rejected: 1, undecided: 1, check: 1, error: 1 });
  assert.equal(r.data.summary.people.dept_change, 1);
  assert.deepEqual(emp(p1), before);
  // confirming the noted row makes it (and the person waiting on it) apply
  const c = await hr.c.post("/api/job-titles/approved/preview", { ...file(), confirmed: ["t:7"] });
  assert.equal(by(c.data.titles, 7).outcome, "create");
  assert.equal(by(c.data.people, 4).outcome, "change");
  // the same title twice in a department
  const d = await hr.c.post("/api/job-titles/approved/preview", { titles: [file().titles[1], { ...file().titles[1], row: 9 }], people: [] });
  assert.deepEqual([by(d.data.titles, 9).outcome, by(d.data.titles, 9).reason], ["error", "duplicate"]);
});

test("apply: a backup first, titles added and completed, people get the title and department, the old text kept", async () => {
  const r = await admin.post("/api/job-titles/approved/apply", { ...file(), confirmed: ["t:7"], file_name: "approved.xlsx" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.titles_created, r.data.titles_updated, r.data.people, r.data.departments_changed], [2, 1, 3, 2]);
  assert.ok(fs.existsSync(path.join(t.dataDir, "backups", r.data.backup)), "the backup file is there");
  const coord = t.db.prepare("SELECT * FROM job_descriptions WHERE title_ar='منسق عمليات'").get();
  assert.equal(coord.title_en, "Operations Coordinator");
  const acc = t.db.prepare("SELECT * FROM job_descriptions WHERE title_ar='محاسب'").get();
  assert.equal(acc.department_id, fin.id);
  assert.deepEqual(emp(p1), { job_id: coord.id, job_title: "Operations Coordinator | منسق عمليات", job_title_old: "منسق", department_id: ops.id });
  assert.deepEqual(emp(p2), { job_id: acc.id, job_title: "Accountant | محاسب", job_title_old: "كاتب حسابات", department_id: fin.id });
  assert.equal(emp(p3).department_id, ops.id);
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM job_descriptions WHERE title_ar IN ('مدير مالي','أمين صندوق')").get().n, 0, "rejected and undecided are not added");
  const a = t.db.prepare("SELECT after FROM audit_log WHERE action='job_titles.file'").get();
  assert.equal(JSON.parse(a.after).file, "approved.xlsx");
  // the same file again: nothing left to apply
  const again = await admin.post("/api/job-titles/approved/apply", { ...file(), confirmed: ["t:7"] });
  assert.equal(again.status, 409);
});
