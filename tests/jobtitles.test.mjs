// Job titles (المسميات الوظيفية): one fixed list. Each title has Arabic, English and a department (required), HR and Admin
// edit it (logged old → new); a person's job is chosen from it (job_id) and shown in the reader's language; free texts
// are matched by name (Arabic letter forms too) or wait on the "Match job titles" screen, applied all at once after a
// backup, the old text kept; a title in use can't be deleted (archived instead). Made-up data only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { boot, adminClient, makePerson } from "./helpers.mjs";

let t, admin, hr, staff, sales, maint;
const emp = (id) => ({ ...t.db.prepare("SELECT job_id, job_title, job_title_old FROM employees WHERE id=?").get(id) });
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-14" });
  admin = await adminClient(t.base);
  sales = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  maint = (await admin.post("/api/departments", { name_ar: "الصيانة", name_en: "Maintenance" })).data.department;
  hr = await makePerson(t.base, admin, { emp_no: "JT1", name_ar: "موارد", join_date: "2020-01-01" }, "hr");
  staff = await makePerson(t.base, admin, { emp_no: "JT2", name_ar: "موظف", join_date: "2020-01-01" }, "staff");
});
after(async () => { await t.close(); });

test("a title needs Arabic, English and a department; one per name in a department; HR and Admin edit, logged old → new", async () => {
  let r = await hr.c.post("/api/job-descriptions", { title_ar: "فني صيانة", department_id: maint.id });
  assert.equal(r.status, 400); assert.equal(r.data.field, "title_en");
  r = await hr.c.post("/api/job-descriptions", { title_ar: "فني صيانة", title_en: "Maintenance technician" });
  assert.equal(r.data.field, "department_id");
  assert.equal((await staff.c.post("/api/job-descriptions", { title_ar: "س", title_en: "X", department_id: maint.id })).status, 403);
  r = await hr.c.post("/api/job-descriptions", { title_ar: "فني صيانة", title_en: "Maintenance technician", department_id: maint.id });
  assert.equal(r.status, 201);
  const dup = await admin.post("/api/job-descriptions", { title_ar: "فنى صيانه", title_en: "Other", department_id: maint.id });
  assert.equal(dup.status, 400, "the same name written another way");
  const id = r.data.item.id;
  r = await admin.put(`/api/job-descriptions/${id}`, { ...r.data.item, title_en: "Maintenance Technician" });
  assert.equal(r.status, 200);
  const a = t.db.prepare("SELECT before, after FROM audit_log WHERE action='jd.update' ORDER BY id DESC").get();
  assert.deepEqual(JSON.parse(a.before), { title_en: "Maintenance technician" });
  assert.equal(JSON.parse(a.after).title_en, "Maintenance Technician");
  // the pickers' list: anyone signed in; the counts for HR / Admin only
  const l = await staff.c.get("/api/job-titles");
  assert.equal(l.status, 200); assert.equal(l.data.items[0].used, undefined);
  assert.ok((await hr.c.get("/api/job-titles")).data.items[0].used);
});

test("a person's job comes from the list: job_id, the text shown in each language; a free text is matched by name or waits", async () => {
  const j = (await hr.c.post("/api/job-descriptions", { title_ar: "مندوب مبيعات", title_en: "Sales representative", department_id: sales.id })).data.item;
  let r = await hr.c.post("/api/employees", { name_ar: "أ", emp_no: "JT10", department_id: sales.id, job_id: j.id });
  assert.equal(r.status, 201);
  assert.deepEqual(emp(r.data.employee.id), { job_id: j.id, job_title: "Sales representative | مندوب مبيعات", job_title_old: null });
  // typed another way ("صيانه" for "صيانة"): matched to the list
  r = await hr.c.post("/api/employees", { name_ar: "ب", emp_no: "JT11", job_title: "فني صيانه" });
  const maintJob = t.db.prepare("SELECT id FROM job_descriptions WHERE title_ar='فني صيانة'").get().id;
  assert.equal(emp(r.data.employee.id).job_id, maintJob);
  // not on the list: kept as written, waiting to be matched
  r = await hr.c.post("/api/employees", { name_ar: "ج", emp_no: "JT12", job_title: "محاسب", department_id: sales.id });
  const c = r.data.employee.id;
  assert.deepEqual(emp(c), { job_id: null, job_title: "محاسب", job_title_old: null });
  await hr.c.post("/api/employees", { name_ar: "د", emp_no: "JT13", job_title: "محاسب" });
  const u = (await hr.c.get("/api/job-titles/unmatched")).data.items;
  assert.equal(u.length, 1); assert.equal(u[0].text, "محاسب"); assert.equal(u[0].count, 2);
  assert.deepEqual(u[0].prefill, { title_ar: "محاسب", title_en: "", department_id: sales.id });
  // a wrong id is refused; a renamed title shows on its people
  assert.equal((await hr.c.put(`/api/employees/${c}`, { job_id: 99999 })).data.field, "job_id");
  await hr.c.put(`/api/job-descriptions/${j.id}`, { title_ar: "مندوب مبيعات أول", title_en: "Senior sales representative", department_id: sales.id, data: {} });
  assert.equal(t.db.prepare("SELECT job_title FROM employees WHERE emp_no='JT10'").get().job_title, "Senior sales representative | مندوب مبيعات أول");
  // New employee: the job title is chosen
  const ob = await hr.c.post("/api/onboarding/employees", { name_ar: "هـ", mobile: "+96891234567", department_id: sales.id, join_date: "2026-12-01" });
  assert.equal(ob.data.field, "job_id");
});

test("archived titles aren't offered for new choices but stay on records; a title in use can't be deleted", async () => {
  const j = (await hr.c.post("/api/job-descriptions", { title_ar: "مشرف", title_en: "Supervisor", department_id: sales.id })).data.item;
  const p = (await hr.c.post("/api/employees", { name_ar: "و", emp_no: "JT20", job_id: j.id })).data.employee;
  const del = await hr.c.del(`/api/job-titles/${j.id}`);
  assert.equal(del.status, 409); assert.equal(del.data.used.employees, 1);
  assert.equal((await hr.c.put(`/api/job-descriptions/${j.id}`, { ...j, active: false })).status, 200);
  assert.equal((await hr.c.post("/api/employees", { name_ar: "ز", emp_no: "JT21", job_id: j.id })).data.field, "job_id", "not for a new choice");
  assert.equal((await hr.c.put(`/api/employees/${p.id}`, { job_id: j.id, name_ar: "و" })).status, 200, "the record keeps it");
  const free = (await hr.c.post("/api/job-descriptions", { title_ar: "مؤقت", title_en: "Temporary", department_id: sales.id })).data.item;
  assert.equal((await staff.c.del(`/api/job-titles/${free.id}`)).status, 403);
  assert.equal((await hr.c.del(`/api/job-titles/${free.id}`)).status, 200);
});

test("Match job titles: nothing changes until applied; a backup first; the old text kept; HR and Admin only", async () => {
  assert.equal((await staff.c.get("/api/job-titles/unmatched")).status, 403);
  const before = t.db.prepare("SELECT count(*) n FROM employees WHERE job_title='محاسب' AND job_id IS NULL").get().n;
  assert.equal(before, 2);
  let r = await hr.c.post("/api/job-titles/match", { items: [{ text: "محاسب", create: { title_ar: "محاسب", title_en: "", department_id: sales.id } }] });
  assert.equal(r.status, 400); assert.equal(r.data.field, "items.0.title_en");
  assert.equal(t.db.prepare("SELECT count(*) n FROM employees WHERE job_title='محاسب' AND job_id IS NULL").get().n, 2, "nothing changed");
  r = await hr.c.post("/api/job-titles/match", { items: [{ text: "محاسب", create: { title_ar: "محاسب", title_en: "Accountant", department_id: sales.id } }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.people, 2); assert.equal(r.data.created, 1); assert.equal(r.data.left, 0);
  assert.ok(fs.existsSync(path.join(t.app.ctx.dataDir, "backups", r.data.backup)), "the backup is there");
  const e = t.db.prepare("SELECT job_id, job_title, job_title_old FROM employees WHERE emp_no='JT12'").get();
  assert.ok(e.job_id); assert.equal(e.job_title, "Accountant | محاسب"); assert.equal(e.job_title_old, "محاسب");
  assert.equal(t.db.prepare("SELECT count(*) n FROM audit_log WHERE action='employee.job_match'").get().n, 2);
  // already matched: refused, not applied twice
  assert.equal((await hr.c.post("/api/job-titles/match", { items: [{ text: "محاسب", job_id: e.job_id }] })).status, 400);
});

test("Excel import: titles matched by name; any other is flagged and waits to be matched", async () => {
  const rows = [[1, "استيراد أول", "2024-01-01", "Accountant"], [2, "استيراد ثان", "2024-01-01", "مدير مشروع"]];
  const mapping = { name_ar: 1, join_date: 2, job_title: 3 };
  const r = await hr.c.post("/api/import/preview", { rows, mapping, asOf: "2026-12-14" });
  assert.equal(r.status, 200);
  assert.ok(!r.data.rows[0].warnings.some((w) => w.code === "unmatched_job_title"));
  assert.ok(r.data.rows[1].warnings.some((w) => w.code === "unmatched_job_title"));
  const c = await hr.c.post("/api/import/commit", { rows, mapping, asOf: "2026-12-14" });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  const one = t.db.prepare("SELECT job_id FROM employees WHERE name_ar='استيراد أول'").get(), two = t.db.prepare("SELECT job_id, job_title FROM employees WHERE name_ar='استيراد ثان'").get();
  assert.ok(one.job_id); assert.equal(two.job_id, null); assert.equal(two.job_title, "مدير مشروع");
  assert.equal((await hr.c.get("/api/job-titles/unmatched")).data.items[0].text, "مدير مشروع");
  // no new title made by the import
  assert.equal(t.db.prepare("SELECT count(*) n FROM job_descriptions WHERE title_ar='مدير مشروع'").get().n, 0);
});
