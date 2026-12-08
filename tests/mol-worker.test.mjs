// The Ministry of Labour "Registering Worker Details" PDF: read on upload, shown next to the profile, saved once ticked.
// tests/fixtures/fake-mol-worker.pdf is made up (no real person) — make-mol-worker.mjs builds it.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { parseMolWorker, isMolWorker } from "../server/idread.mjs";
import { expiringItems } from "../server/jobs.mjs";

const PDF = fs.readFileSync(new URL("./fixtures/fake-mol-worker.pdf", import.meta.url));
// what pdftotext gives for the ministry's own file: label, then value; the Arabic page after a form feed
const TEXT = ["Registering Worker Details", "Worker Details", "Civil Number", "", "98765432", "", "Visa Number", "", "45678901", "", "Name", "",
  "SAMPLE TEST WORKER PERSON", "", "ROP Card Expiry Date", "", "14/03/2028", "", "Gender", "", "Female", "", "Visa Expiry Date", "", "14/03/2027",
  "Nationality", "", "India", "Passport Number", "", "z1234567", "Birth Date", "", "05/07/1990", "Arrival Date", "", "20/03/2025",
  "Passport Expiry Date", "", "30/09/2031", "Employer Details", "CR Number", "1112223", "Work Permit Details", "Labour Authorisation Number", "12/345678",
  "Issue Date", "10/03/2025", "Work Permit Number", "7654321", "Expiry Date", "09/03/2027", "Work Permit Status Date", "Skill Level", "High skill",
  "Occupation", "2411010101 - Accountant", "\f", "بيانات العامل", "اسم العامل", "سالمة عاملة تجريبية مؤقتة", "المهنة", " - 2411010101محاسب"].join("\n");

test("reader: every value of the worker-details page, as printed (dd/mm/yyyy → ISO, the occupation without its code)", () => {
  assert.ok(isMolWorker(TEXT));
  assert.equal(isMolWorker("SULTANATE OF OMAN\nCivil Number: 98765432"), false, "a civil ID card is not the ministry's page");
  const r = parseMolWorker(TEXT);
  assert.deepEqual({ ...r, verified: undefined }, {
    civil_id: "98765432", name_en: "Sample Test Worker Person", gender: "female", nationality: "IN", dob: "1990-07-05", civil_id_expiry: "2028-03-14",
    passport_no: "Z1234567", passport_expiry: "2031-09-30", visa_no: "45678901", visa_expiry: "2027-03-14", arrival_date: "2025-03-20",
    work_permit_no: "7654321", work_permit_expiry: "2027-03-09", name_ar: "سالمة عاملة تجريبية مؤقتة", mol_occupation: "Accountant | محاسب",
    kind: "mol_worker", verified: undefined });
  assert.equal(r.verified.length, 15, "printed text, not a scan: every value is marked as exact");
  // an empty value (Work Permit Status Date) doesn't take the next label's value
  assert.equal(parseMolWorker("Worker Details\nCivil Number\nName\nX Y\n").civil_id, undefined);
  assert.equal(parseMolWorker("nothing here"), null);
});

let t, admin, hr, staff;
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-08" });
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "H1", name_ar: "الموارد", join_date: "2020-01-01" }, "hr");
  staff = await makePerson(t.base, admin, { emp_no: "S1", name_ar: "موظف", join_date: "2024-03-01" }, "staff");
});
after(async () => { await t.close(); });

test("uploading the worker-details PDF reads the personal data; only the ticked values are saved, and HR sees the person's own changes", async () => {
  await admin.put(`/api/employees/${staff.emp.id}`, { name_en: "Typed Name", passport_no: "OLD0001" });
  const up = await staff.c.upload(`/api/employees/${staff.emp.id}/files?kind=doc&doc_type=mol_worker&name=worker.pdf`, PDF, "application/pdf");
  assert.equal(up.status, 201);
  if (!up.data.read) return; // this machine has no pdftotext (the server image installs it)
  const r = up.data.read;
  assert.equal(r.read_by, "mol");
  assert.equal(r.civil_id, "98765432"); assert.equal(r.name_ar, "سالم عامل تجريبي مؤقت"); assert.equal(r.work_permit_expiry, "2027-03-09");
  assert.equal(r.mol_occupation, "Accountant | محاسب");
  assert.equal(up.data.current.name_en, "Typed Name", "nothing is saved before it's confirmed");
  assert.equal(up.data.file.expiry, "2027-03-09", "the work permit's expiry is the document's date (reminders)");
  // the person leaves the passport number unticked
  const fields = ["civil_id", "name_en", "name_ar", "gender", "nationality", "dob", "civil_id_expiry", "visa_no", "visa_expiry", "arrival_date",
    "work_permit_no", "work_permit_expiry", "mol_occupation"];
  assert.equal((await staff.c.post(`/api/files/${up.data.file.id}/apply`, { fields })).status, 200);
  const e = (await staff.c.get(`/api/employees/${staff.emp.id}`)).data.employee;
  assert.equal(e.name_en, "Sample Test Worker Person"); assert.equal(e.passport_no, "OLD0001");
  assert.equal(e.visa_no, "45678901"); assert.equal(e.arrival_date, "2025-03-20"); assert.equal(e.work_permit_no, "7654321");
  assert.equal(e.work_permit_expiry, "2027-03-09"); assert.equal(e.nationality, "IN"); assert.equal(e.gender, "male");
  // HR verifies what a person changed on their own profile
  const pending = (await hr.c.get(`/api/profile-changes`)).data;
  assert.ok(JSON.stringify(pending).includes("work_permit_no"));
  // read again later: same values
  const again = await hr.c.post(`/api/files/${up.data.file.id}/reread`, {});
  assert.equal(again.status, 200); assert.equal(again.data.read.visa_no, "45678901");
});

test("HR can type the new fields by hand; dates are checked; the work permit is reminded before it lapses", async () => {
  assert.equal((await hr.c.put(`/api/employees/${staff.emp.id}`, { arrival_date: "20/03/2025" })).status, 400);
  assert.equal((await hr.c.put(`/api/employees/${staff.emp.id}`, { visa_no: "11112222", mol_occupation: "Driver | سائق" })).status, 200);
  // the person types theirs in the ID details (HR verifies)
  assert.equal((await staff.c.put(`/api/employees/${staff.emp.id}/identity`, { work_permit_no: "8888888" })).status, 200);
  const e = (await hr.c.get(`/api/employees/${staff.emp.id}`)).data.employee;
  assert.equal(e.visa_no, "11112222"); assert.equal(e.mol_occupation, "Driver | سائق"); assert.equal(e.work_permit_no, "8888888");
  const soon = expiringItems(t.db, "2027-02-20");
  assert.ok(soon.some((x) => x.what === "mol_worker" && x.expiry === "2027-03-09"), "the work permit appears among the documents expiring soon");
});

test("a PDF that isn't the ministry's page reads nothing as worker details", async () => {
  const pdf = fs.readFileSync(new URL("./fixtures/fake-passport.pdf", import.meta.url));
  const up = await hr.c.upload(`/api/employees/${staff.emp.id}/files?kind=doc&doc_type=mol_worker&name=x.pdf`, pdf, "application/pdf");
  assert.equal(up.status, 201); assert.equal(up.data.read, null);
});
