// The document tracker (متابعة الوثائق) and the PRO duty: access by duty (documents only), the rows and boxes, the renewal
// status and renewals (staff, family, companies), the company documents with their history, and the reminders' timing.
// Made-up people, numbers and companies only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { runDocAlerts, alertStage, trackerItems } from "../server/doc-tracker.mjs";
import { FAMILY_ALERTS } from "../server/family.mjs";
import { setSetting } from "../server/db.mjs";

const TODAY = "2026-12-11";
const PDF = Buffer.from("%PDF-1.4 test");
let t, admin, hr, pro, staff, other, ceo, chair;
before(async () => {
  t = await boot({ FAKE_TODAY: TODAY });
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-801", name_ar: "موارد", join_date: "2020-01-01" }, "hr");
  pro = await makePerson(t.base, admin, { emp_no: "NAMA-802", name_ar: "مندوب", name_en: "Sample Pro", join_date: "2020-01-01" }, "staff");
  // a civil ID in 10 days, a passport in 50 days
  staff = await makePerson(t.base, admin, { emp_no: "NAMA-803", name_ar: "موظف", name_en: "Sample Staff", join_date: "2021-01-01",
    civil_id: "90000001", civil_id_expiry: "2026-12-21", passport_no: "X0000001", passport_expiry: "2027-01-30" }, "staff");
  other = await makePerson(t.base, admin, { emp_no: "NAMA-804", name_ar: "آخر", name_en: "Other Staff", join_date: "2021-01-01" }, "staff");
  ceo = await makePerson(t.base, admin, { emp_no: "NAMA-805", name_ar: "تنفيذي", join_date: "2020-01-01" }, "ceo");
  chair = await makePerson(t.base, admin, { emp_no: "NAMA-806", name_ar: "رئيس", join_date: "2020-01-01" }, "chairman");
});
after(async () => { await t.close(); });

const tracker = async (c = pro.c) => (await c.get("/api/doc-tracker")).data;
const rowOf = (d, key) => d.items.find((x) => x.key === key);

test("access by duty: the PRO duty ticked on a profile opens the tracker and company documents — documents only", async () => {
  // who sees what, as /api/me tells the screens
  assert.deepEqual((await hr.c.get("/api/me")).data.docs, { people: true, company: false, companyEdit: false }, "HR: no company documents");
  assert.deepEqual((await admin.get("/api/me")).data.docs, { people: true, company: true, companyEdit: true });
  assert.deepEqual((await ceo.c.get("/api/me")).data.docs, { people: false, company: true, companyEdit: false }, "the CEO: view only");
  assert.deepEqual((await chair.c.get("/api/me")).data.docs, { people: false, company: true, companyEdit: false }, "the Chairman: view only");
  assert.equal((await hr.c.get("/api/company-docs")).status, 403, "HR never sees company documents");
  assert.equal((await hr.c.get("/api/companies")).status, 403);
  // before the duty: no tracker
  assert.equal((await pro.c.get("/api/doc-tracker")).status, 403);
  assert.equal((await pro.c.get("/api/company-docs")).status, 403);
  assert.equal((await pro.c.get("/api/me")).data.pro, false);
  // HR and Admin always see it
  assert.equal((await hr.c.get("/api/doc-tracker")).status, 200);
  assert.equal((await admin.get("/api/doc-tracker")).status, 200);
  assert.equal((await hr.c.get("/api/me")).data.pro, true);
  // only HR / Admin tick the duty (staff can't give it to themselves)
  assert.equal((await pro.c.put(`/api/employees/${pro.emp.id}`, { pro_duty: true })).status, 403);
  assert.equal((await hr.c.put(`/api/employees/${pro.emp.id}`, { pro_duty: "1" })).status, 200);
  assert.equal((await pro.c.get("/api/me")).data.pro, true);
  assert.deepEqual((await pro.c.get("/api/me")).data.docs, { people: true, company: true, companyEdit: true });
  assert.equal((await pro.c.get("/api/doc-tracker")).status, 200);
  // the person keeps their role: still staff, nothing about leave, attendance, pay or other people's profiles
  assert.equal((await pro.c.get("/api/me")).data.user.role, "staff");
  assert.equal((await pro.c.get(`/api/employees/${staff.emp.id}`)).status, 403, "no profile (bank, salary, leave)");
  assert.equal((await pro.c.get(`/api/attendance/employee/${staff.emp.id}?month=2026-12`)).status, 403, "no attendance");
  assert.equal((await pro.c.get("/api/requests?scope=all")).status, 403, "no one else's leave");
  assert.equal((await pro.c.get("/api/family-visas")).status, 403, "the HR family list stays HR's");
  // the tracker's rows carry document fields only — no salary, bank or leave
  const row = rowOf(await tracker(), `civil:${staff.emp.id}`);
  for (const k of ["salary", "basic_salary", "iban", "bank_name", "remaining", "dob", "mobile"]) assert.ok(!(k in row), k);
  // files: the PRO opens identity documents and company files — not a certificate or a medical note
  const cert = (await hr.c.upload(`/api/employees/${staff.emp.id}/files?kind=doc&doc_type=certificate&name=cert.pdf`, PDF, "application/pdf")).data.file;
  const pass = (await hr.c.upload(`/api/employees/${staff.emp.id}/files?kind=doc&doc_type=passport&name=pass.pdf&expiry=2027-01-30`, PDF, "application/pdf")).data.file;
  assert.equal((await pro.c.get(`/api/files/${cert.id}`)).status, 403);
  assert.equal((await pro.c.get(`/api/files/${pass.id}`)).status, 200);
  // and may upload only a civil ID, passport or visa to someone else's profile
  assert.equal((await pro.c.upload(`/api/employees/${staff.emp.id}/files?kind=doc&doc_type=certificate&name=x.pdf`, PDF, "application/pdf")).status, 403);
  assert.equal((await other.c.get("/api/doc-tracker")).status, 403, "other staff: no");
  // unticked: the access goes with it (changing the person needs no code change)
  assert.equal((await hr.c.put(`/api/employees/${pro.emp.id}`, { pro_duty: "0" })).status, 200);
  assert.equal((await pro.c.get("/api/doc-tracker")).status, 403);
  assert.equal((await pro.c.get(`/api/files/${pass.id}`)).status, 403);
  assert.equal((await hr.c.put(`/api/employees/${pro.emp.id}`, { pro_duty: "1" })).status, 200);
});

test("company documents: Admin and the PRO add and edit; only Admin extends the companies; HR and staff can't", async () => {
  const cos = (await pro.c.get("/api/companies")).data.items;
  assert.deepEqual(cos.map((c) => c.name_en), ["Nama", "Opal"]);
  const nama = cos[0];
  assert.equal((await pro.c.post("/api/companies", { name_en: "No" })).status, 403, "the companies list: Admin");
  assert.equal((await hr.c.post("/api/companies", { name_en: "No" })).status, 403);
  const added = await admin.post("/api/companies", { name_ar: "شركة تجريبية", name_en: "Sample Co" });
  assert.equal(added.status, 201);
  assert.equal((await staff.c.post("/api/companies", { name_en: "No" })).status, 403);
  assert.equal((await pro.c.post("/api/company-docs", { company_id: nama.id, doc_type: "cr" })).status, 400, "expiry needed");
  assert.equal((await pro.c.post("/api/company-docs", { company_id: nama.id, doc_type: "nope", expiry_date: "2027-01-01" })).status, 400);
  assert.equal((await pro.c.post("/api/company-docs", { company_id: nama.id, doc_type: "cr", issue_date: "2027-02-01", expiry_date: "2027-01-01" })).status, 400, "issue after expiry");
  // an expired commercial registration and a lease far away
  const cr = await pro.c.post("/api/company-docs", { company_id: nama.id, doc_type: "cr", number: "CR-0001", issue_date: "2025-12-01", expiry_date: "2026-12-01", notes: "test" });
  assert.equal(cr.status, 201);
  assert.equal((await hr.c.post("/api/company-docs", { company_id: nama.id, doc_type: "lease", expiry_date: "2027-06-29" })).status, 403, "HR: no company documents");
  assert.equal((await ceo.c.post("/api/company-docs", { company_id: nama.id, doc_type: "lease", expiry_date: "2027-06-29" })).status, 403, "the CEO: view only");
  const lease = await admin.post("/api/company-docs", { company_id: added.data.company.id, doc_type: "lease", number: "L-7", expiry_date: "2027-06-29" });
  assert.equal(lease.status, 201);
  assert.equal((await staff.c.post("/api/company-docs", { company_id: nama.id, doc_type: "cr", expiry_date: "2027-01-01" })).status, 403);
  // edit
  const ed = await pro.c.put(`/api/company-docs/${cr.data.document.id}`, { notes: "renewal papers at the ministry" });
  assert.equal(ed.status, 200); assert.equal(ed.data.document.notes, "renewal papers at the ministry"); assert.equal(ed.data.document.number, "CR-0001");
  // the file
  const up = await pro.c.upload(`/api/company-docs/${cr.data.document.id}/file?name=cr.pdf`, PDF, "application/pdf");
  assert.equal(up.status, 201); assert.equal(up.data.document.file_id, up.data.file.id);
  assert.equal((await pro.c.get(`/api/files/${up.data.file.id}`)).status, 200);
  assert.equal((await staff.c.get(`/api/files/${up.data.file.id}`)).status, 403, "staff can't open a company file");
  assert.equal((await hr.c.get(`/api/files/${up.data.file.id}`)).status, 403, "nor HR");
  const list = (await pro.c.get("/api/company-docs")).data.items;
  assert.equal(list.length, 2);
});

test("the list and the boxes: staff, family members (with their code) and companies; days left in colour", async () => {
  // a family member's used visa in 80 days (its code: NAMA-803-F1, sponsored by NAMA-803)
  const dep = (await hr.c.post(`/api/employees/${staff.emp.id}/dependents`, { relation: "son", name_en: "Sample Kid", passport_no: "K0000001", passport_expiry: "2029-01-01" })).data.dependent;
  t.db.prepare("INSERT INTO dependent_visas(dependent_id,visa_no,expiry_date,status,created_at) VALUES(?,?,?,?,?)").run(dep.id, "71000001", "2027-03-01", "used", "2026-12-01T00:00:00Z");
  const d = await tracker();
  const civil = rowOf(d, `civil:${staff.emp.id}`), pass = rowOf(d, `passport:${staff.emp.id}`), visa = rowOf(d, `fam:visa:${dep.id}`);
  assert.equal(civil.days, 10); assert.equal(civil.tone, "red"); assert.equal(civil.number, "90000001"); assert.equal(civil.code, "NAMA-803"); assert.equal(civil.owner_kind, "employee");
  assert.equal(pass.days, 50); assert.equal(pass.tone, "amber");
  assert.equal(visa.days, 80); assert.equal(visa.tone, "amber"); assert.equal(visa.code, "NAMA-803-F1"); assert.equal(visa.emp_no, "NAMA-803"); assert.equal(visa.owner_kind, "family");
  assert.equal(rowOf(d, `fam:pass:${dep.id}`).tone, "green");
  const cr = d.items.find((x) => x.owner_kind === "company" && x.doc_type === "cr"), lease = d.items.find((x) => x.doc_type === "lease");
  assert.equal(cr.days, -10); assert.equal(cr.tone, "red"); assert.equal(cr.owner_en, "Nama");
  assert.equal(lease.days, 200); assert.equal(lease.tone, "green");
  // boxes: expired · within 30 · within 60 · within 90 (the 200-day lease is in none of them)
  assert.equal(d.boxes.expired, 1);
  assert.equal(d.boxes.d30, 1);
  assert.equal(d.boxes.d60, 2);
  assert.equal(d.boxes.d90, 3);
  // the PRO's Home box: within 30 days (and the ones already expired)
  const s = (await pro.c.get("/api/doc-tracker/summary")).data;
  assert.equal(s.soon, 2); assert.equal(s.expired, 1);
});

test("HR sees staff and family documents only; the CEO and the Chairman see company documents only, view and download", async () => {
  const H = await tracker(hr.c);
  assert.ok(H.items.length && H.items.every((x) => x.owner_kind !== "company"), "no company rows for HR");
  assert.deepEqual(H.companies, []);
  assert.equal((await hr.c.get("/api/doc-tracker/summary")).data.expired, 0, "HR's boxes count only what HR sees");
  const cr = (await tracker()).items.find((x) => x.owner_kind === "company" && x.doc_type === "cr");
  assert.equal((await hr.c.put("/api/doc-tracker/status", { key: cr.key, status: "in_renewal" })).status, 404, "HR: not found");
  for (const c of [ceo.c, chair.c]) {
    const C = await tracker(c);
    assert.ok(C.items.length && C.items.every((x) => x.owner_kind === "company"), "company rows only");
    assert.equal((await c.get("/api/doc-tracker/summary")).data.expired, 1);
    const L = (await c.get("/api/company-docs")).data;
    assert.equal(L.can_edit, false); assert.equal(L.can_add_company, false); assert.equal(L.items.length, 2);
    const doc = L.items.find((d) => d.doc_type === "cr");
    assert.equal((await c.get(`/api/company-docs/${doc.id}/history`)).status, 200);
    // view and download: yes; anything else: no
    assert.equal((await c.get(`/api/files/${doc.file_id}`)).status, 200);
    assert.equal((await c.get(`/api/files/${doc.file_id}?download=1`)).status, 200);
    assert.equal((await c.put(`/api/company-docs/${doc.id}`, { notes: "x" })).status, 403);
    assert.equal((await c.post(`/api/company-docs/${doc.id}/renew`, { expiry_date: "2028-01-01" })).status, 403);
    assert.equal((await c.upload(`/api/company-docs/${doc.id}/file?name=x.pdf`, PDF, "application/pdf")).status, 403);
    assert.equal((await c.put("/api/doc-tracker/status", { key: cr.key, status: "in_renewal" })).status, 403);
    assert.equal((await c.post("/api/companies", { name_en: "No" })).status, 403);
    // no staff or family papers
    assert.equal((await c.post(`/api/doc-tracker/employee/${staff.emp.id}/renew`, { doc_type: "passport", expiry: "2036-01-01" })).status, 403);
  }
});

test("every view and download of a company document goes in the audit log", async () => {
  const doc = (await pro.c.get("/api/company-docs")).data.items.find((d) => d.doc_type === "cr");
  const log = (u, action) => t.db.prepare("SELECT count(*) n FROM audit_log WHERE actor_user_id=? AND action=? AND entity='company_document' AND entity_id=?").get(u.user.id, action, String(doc.id)).n;
  const v0 = log(ceo, "company_document.view"), d0 = log(ceo, "company_document.download");
  await ceo.c.get(`/api/files/${doc.file_id}`);
  await ceo.c.get(`/api/files/${doc.file_id}/pages`);
  await ceo.c.get(`/api/files/${doc.file_id}?download=1`);
  assert.equal(log(ceo, "company_document.view"), v0 + 2);
  assert.equal(log(ceo, "company_document.download"), d0 + 1);
  await pro.c.get(`/api/files/${doc.file_id}?download=1`);
  assert.equal(log(pro, "company_document.download"), 1, "the PRO's too");
  // a refused look is not a view
  const before = t.db.prepare("SELECT count(*) n FROM audit_log WHERE action LIKE 'company_document.%'").get().n;
  assert.equal((await hr.c.get(`/api/files/${doc.file_id}`)).status, 403);
  assert.equal(t.db.prepare("SELECT count(*) n FROM audit_log WHERE action LIKE 'company_document.%'").get().n, before);
  // staff files are not company documents: no such entry
  const pass = rowOf(await tracker(), `passport:${staff.emp.id}`);
  await pro.c.get(`/api/files/${pass.file_id}`);
  assert.equal(t.db.prepare("SELECT count(*) n FROM audit_log WHERE action LIKE 'company_document.%'").get().n, before);
});

test("renewal status: not started → in renewal (note + date) → renewed (a company document: the old copy archived, kept in the history)", async () => {
  let d = await tracker();
  const cr = d.items.find((x) => x.owner_kind === "company" && x.doc_type === "cr");
  assert.equal(cr.status, "not_started");
  assert.equal((await pro.c.put("/api/doc-tracker/status", { key: cr.key, status: "done" })).status, 400);
  assert.equal((await staff.c.put("/api/doc-tracker/status", { key: cr.key, status: "in_renewal" })).status, 403);
  const st = await pro.c.put("/api/doc-tracker/status", { key: cr.key, status: "in_renewal", note: "Submitted at the ministry", date: "2026-12-09" });
  assert.equal(st.status, 200); assert.equal(st.data.item.status, "in_renewal"); assert.equal(st.data.item.status_note, "Submitted at the ministry");
  assert.equal(rowOf(await tracker(), cr.key).status_date, "2026-12-09");
  // renewed: a new expiry (must be later), the file — the old copy is archived and the row leaves the 90-day list
  assert.equal((await pro.c.post(`/api/company-docs/${cr.company_doc_id}/renew`, { expiry_date: "2026-11-01" })).status, 400);
  const r = await pro.c.post(`/api/company-docs/${cr.company_doc_id}/renew`, { expiry_date: "2027-12-01", issue_date: "2026-12-10", number: "CR-0001" });
  assert.equal(r.status, 201);
  const up = await pro.c.upload(`/api/company-docs/${r.data.document.id}/file?name=cr-2027.pdf`, PDF, "application/pdf");
  assert.equal(up.status, 201);
  d = await tracker();
  assert.ok(!rowOf(d, cr.key), "the old row is gone");
  const fresh = rowOf(d, `co:${r.data.document.id}`);
  assert.equal(fresh.days, 355); assert.equal(fresh.status, "not_started"); assert.equal(fresh.tone, "green");
  assert.equal(d.boxes.expired, 0);
  // the history: the old copy, with its file, never deleted
  const hist = (await pro.c.get(`/api/company-docs/${r.data.document.id}/history`)).data.history;
  assert.equal(hist.length, 1); assert.equal(hist[0].expiry_date, "2026-12-01"); assert.ok(hist[0].file_id);
  assert.equal((await pro.c.get(`/api/files/${hist[0].file_id}`)).status, 200, "the archived copy can still be opened");
  assert.ok(t.db.prepare("SELECT 1 FROM company_documents WHERE id=? AND archived_at IS NOT NULL").get(cr.company_doc_id));
  assert.equal((await pro.c.get("/api/company-docs")).data.items.find((x) => x.id === r.data.document.id).history, 1);
});

test("renewed for a staff member: the new copy replaces the old one (archived) and the expiry updates everywhere", async () => {
  const before = rowOf(await tracker(), `passport:${staff.emp.id}`);
  assert.ok(before.file_id, "the passport copy on file");
  await pro.c.put("/api/doc-tracker/status", { key: before.key, status: "in_renewal", note: "At the embassy" });
  const up = await pro.c.upload(`/api/employees/${staff.emp.id}/files?kind=doc&doc_type=passport&name=new.pdf&expiry=2036-01-29&replaces=${before.file_id}`, PDF, "application/pdf");
  assert.equal(up.status, 201);
  assert.equal(up.data.current, undefined, "the PRO doesn't get the profile back");
  assert.equal((await pro.c.post(`/api/doc-tracker/employee/${staff.emp.id}/renew`, { doc_type: "passport", expiry: "2026-12-01" })).status, 400, "the new expiry is in the future");
  assert.equal((await pro.c.post(`/api/doc-tracker/employee/${staff.emp.id}/renew`, { doc_type: "certificate", expiry: "2030-01-01" })).status, 400);
  const r = await pro.c.post(`/api/doc-tracker/employee/${staff.emp.id}/renew`, { doc_type: "passport", expiry: "2036-01-29", number: "X0000002", file_id: up.data.file.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // the profile, Home's "expiring" list and the tracker all show the new date
  const e = (await hr.c.get(`/api/employees/${staff.emp.id}`)).data.employee;
  assert.equal(e.passport_expiry, "2036-01-29"); assert.equal(e.passport_no, "X0000002");
  assert.ok(!(await hr.c.get("/api/expiring")).data.items.some((x) => x.employee.id === staff.emp.id && x.what === "passport"));
  const after = rowOf(await tracker(), `passport:${staff.emp.id}`);
  assert.equal(after.expiry, "2036-01-29"); assert.equal(after.status, "not_started", "a renewed document starts again");
  assert.ok(t.db.prepare("SELECT archived_at FROM files WHERE id=?").get(before.file_id).archived_at, "the old copy archived, not deleted");
});

test("renewed for a family member: the residence card through the family's papers; the visa as a renewal (same flow as the Family tab)", async () => {
  const dep = t.db.prepare("SELECT * FROM dependents WHERE employee_id=?").get(staff.emp.id);
  // the PRO uploads the new residence card and sets its new expiry
  const up = await pro.c.upload(`/api/dependents/${dep.id}/files?doc_type=family_civil_id&name=res.pdf`, PDF, "application/pdf");
  assert.equal(up.status, 201);
  assert.equal((await pro.c.put(`/api/dependents/${dep.id}`, { residence_expiry: "2028-03-01", civil_or_residence_no: "90000901" })).status, 200);
  const res = rowOf(await tracker(), `fam:res:${dep.id}`);
  assert.equal(res.expiry, "2028-03-01"); assert.equal(res.number, "90000901");
  assert.equal((await pro.c.get(`/api/dependents/${dep.id}`)).data.can_edit, true);
  // the visa: the PRO saves a reviewed visa as a renewal → the old visa is kept as renewed
  const file = (await pro.c.upload(`/api/employees/${staff.emp.id}/family-visa/read?name=visa.pdf`, PDF, "application/pdf")).data.file;
  const s = await pro.c.post(`/api/employees/${staff.emp.id}/family-visa/save`, { file_id: file.id, dependent_id: dep.id, dependent: {}, visa: { visa_no: "71000002", use_by_date: "2027-03-01" } });
  assert.equal(s.status, 201, JSON.stringify(s.data)); assert.equal(s.data.renewal, true);
  assert.deepEqual(t.db.prepare("SELECT status FROM dependent_visas WHERE dependent_id=? ORDER BY id").all(dep.id).map((v) => v.status), ["renewed", "approved"]);
  // other staff still see nothing of this family
  assert.equal((await other.c.get(`/api/dependents/${dep.id}`)).status, 403);
});

test("alert steps: 90, 60, 30 days, on the day, then weekly — a passport also 6 months ahead; none for a renewed copy", () => {
  const A = { ...FAMILY_ALERTS };
  const st = (days, doc_type = "civil_id") => alertStage({ days, doc_type }, A);
  assert.equal(st(120), null); assert.equal(st(90), "d90"); assert.equal(st(61), "d90"); assert.equal(st(60), "d60"); assert.equal(st(31), "d60");
  assert.equal(st(30), "d30"); assert.equal(st(1), "d30"); assert.equal(st(0), "d0"); assert.equal(st(-1), "d0"); assert.equal(st(-6), "d0");
  assert.equal(st(-7), "w1"); assert.equal(st(-13), "w1"); assert.equal(st(-14), "w2");
  assert.equal(st(150, "passport"), "p183"); assert.equal(st(200, "passport"), null);
  assert.equal(alertStage({ days: -8, doc_type: "cr" }, { ...A, weekly_after: false }), null);
});

test("reminders: the PRO and HR at each step, the person for their own and their family's papers, a company's to the PRO and Admin only — once per step", async () => {
  const adminUser = (await admin.get("/api/me")).data.user;
  const ctx = t.app.ctx, n = (u, like) => t.db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND body_en LIKE ?").get(u.user.id, like).n;
  const o = await makePerson(t.base, admin, { emp_no: "NAMA-850", name_ar: "منبه", name_en: "Alert Person", join_date: "2021-01-01", civil_id: "90000850", civil_id_expiry: "2027-04-30" }, "staff");
  const dep = (await hr.c.post(`/api/employees/${o.emp.id}/dependents`, { relation: "wife", name_en: "Alert Spouse", passport_no: "K0000850", passport_expiry: "2030-01-01", residence_expiry: "2027-04-30" })).data.dependent;
  const co = (await pro.c.post("/api/company-docs", { company_id: 2, doc_type: "insurance", number: "INS-850", expiry_date: "2027-04-30" })).data.document;
  const civil = () => n(o, "%Civil ID%"), proCivil = () => n(pro, "%Alert Person: Civil ID%"), hrCivil = () => n(hr, "%Alert Person: Civil ID%");
  const fam = () => n(o, "NAMA-850-F1 · Alert Spouse's residence%"), proFam = () => n(pro, "NAMA-850-F1 · Alert Spouse: Residence%");
  const coOf = (u) => n(u, "%Opal: Insurance%"), coPro = () => coOf(pro), coStaff = () => n(o, "%Insurance%");
  const steps = [["2027-01-01", 0], ["2027-01-30", 1], ["2027-02-15", 1], ["2027-03-01", 2], ["2027-03-31", 3], ["2027-04-15", 3], ["2027-04-30", 4], ["2027-05-03", 4], ["2027-05-07", 5], ["2027-05-14", 6]];
  for (const [day, want] of steps) {
    runDocAlerts(ctx, day);
    runDocAlerts(ctx, day); // twice the same day: no repeat
    assert.equal(civil(), want, `own civil ID ${day}`);
    assert.equal(proCivil(), want, `PRO ${day}`); assert.equal(hrCivil(), want, `HR ${day}`);
    assert.equal(fam(), want, `own family ${day}`); assert.equal(proFam(), want, `PRO family ${day}`);
    assert.equal(coPro(), want, `PRO company ${day}`);
    assert.equal(coOf({ user: adminUser }), want, `Admin company ${day}`);
    assert.equal(coOf(hr), 0, `HR: no company reminders ${day}`);
  }
  assert.equal(coStaff(), 0, "a company's documents: the PRO and Admin only");
  // the reminder names the expiry and says renew; the PRO's opens the tracker
  const last = t.db.prepare("SELECT * FROM notifications WHERE user_id=? AND body_en LIKE '%Alert Person: Civil ID%' ORDER BY id DESC").get(pro.user.id);
  assert.match(last.body_en, /expired on 30\/04\/2027 — please renew/); assert.match(last.link, /^#\/doc-tracker/);
  // renewed (a new expiry): the weekly reminders stop; the new date starts its own steps later
  t.db.prepare("UPDATE employees SET civil_id_expiry='2032-04-30' WHERE id=?").run(o.emp.id);
  runDocAlerts(ctx, "2027-05-21");
  assert.equal(civil(), 6);
  // the use-by of a visa not used yet stays with the family check (not twice)
  t.db.prepare("INSERT INTO dependent_visas(dependent_id,visa_no,use_by_date,status,created_at) VALUES(?,?,?,?,?)").run(dep.id, "72000850", "2027-06-10", "approved", "2027-05-01T00:00:00Z");
  const before = n(o, "%visa%");
  runDocAlerts(ctx, "2027-05-22");
  assert.equal(n(o, "%visa%"), before, "the use-by date: the family check's reminders");
  assert.ok(trackerItems(t.db, "2027-05-22").some((x) => x.key === `fam:use:${dep.id}` && x.alert === false), "listed on the tracker");
  assert.ok(co);
});

test("the first run on a portal that already sent the earlier reminders records today's steps without sending them again", async () => {
  const t2 = await boot({ FAKE_TODAY: TODAY });
  try {
    const a2 = await adminClient(t2.base);
    const p = await makePerson(t2.base, a2, { emp_no: "NAMA-860", name_ar: "قديم", name_en: "Earlier Person", join_date: "2021-01-01", civil_id: "90000860", civil_id_expiry: "2026-12-20" }, "staff");
    // the earlier reminder (30 days) was sent before this version
    setSetting(t2.db, "expiry_notified", { [`civil:${p.emp.id}:2026-12-20:30`]: "2026-11-20" });
    const mine = () => t2.db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND body_en LIKE '%Civil ID%'").get(p.user.id).n;
    assert.equal(runDocAlerts(t2.app.ctx, TODAY), 0); assert.equal(mine(), 0, "nothing again on the first run");
    runDocAlerts(t2.app.ctx, "2026-12-20"); assert.equal(mine(), 1, "then the next step (the expiry day)");
  } finally { await t2.close(); }
});
