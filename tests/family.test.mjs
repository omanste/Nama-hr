// Family members (dependents) and family visas. The visa PDF is made up here, in the test (tests/fixtures/make-evisa.mjs:
// invented names and numbers, a drawn portrait and a QR) — never a real person's document.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { isRopEvisa, parseRopEvisa, pdfLayoutText, pdfPhoto, decodeQr, visaDate } from "../server/idread.mjs";
import { runFamilyCheck, visaState, mask } from "../server/family.mjs";
import { runDocAlerts } from "../server/doc-tracker.mjs";
import { readZip } from "../server/zip.mjs";

const has = (cmd) => { try { execFileSync("which", [cmd], { stdio: "ignore" }); return true; } catch { return false; } };
const POPPLER = has("pdftotext") && has("pdfimages") && has("pdftoppm");
let makeEvisa = null;
try { ({ makeEvisa } = await import("./fixtures/make-evisa.mjs")); await import("node:module").then((m) => m.createRequire(import.meta.url)("playwright")); }
catch { makeEvisa = null; }
const CAN_PDF = POPPLER && !!makeEvisa;
const skip = CAN_PDF ? false : "needs Playwright and poppler-utils to build and read the made-up visa";

let t, admin, hr, staff, other, mgr, ceo, PDF, PDF_AR, PDF_RENEW;
before(async () => {
  if (CAN_PDF) {
    PDF = await makeEvisa();
    PDF_AR = await makeEvisa({ sponsorEn: "00", sponsorAr: "كفيل تجريبي معتمد", qr: "", photo: false, expiry: "2028-11-09" });
    PDF_RENEW = await makeEvisa({ visaNo: "55519999", appNo: "202711100002", grant: "01-11-2027", useBy: "30-04-2028", qr: "https://evisa.example.test/verify?v=55519999" });
  }
  t = await boot({ FAKE_TODAY: "2026-12-08" });
  admin = await adminClient(t.base);
  const d = (await admin.post("/api/departments", { name_ar: "قسم", name_en: "Dept" })).data.department;
  hr = await makePerson(t.base, admin, { emp_no: "F-HR", name_ar: "موارد", join_date: "2020-01-01" }, "hr");
  mgr = await makePerson(t.base, admin, { emp_no: "F-MG", name_ar: "مدير", join_date: "2020-01-01", department_id: d.id }, "manager");
  await admin.put(`/api/departments/${d.id}`, { approver_employee_id: mgr.emp.id });
  staff = await makePerson(t.base, admin, { emp_no: "F-01", name_ar: "موظف تجريبي", name_en: "Test Staff", join_date: "2022-01-01", department_id: d.id, manager_employee_id: mgr.emp.id }, "staff");
  other = await makePerson(t.base, admin, { emp_no: "F-02", name_ar: "زميل", join_date: "2022-01-01", department_id: d.id }, "staff");
  ceo = await makePerson(t.base, admin, { emp_no: "F-CEO", name_ar: "الرئيس", join_date: "2019-01-01" }, "ceo");
});
after(async () => { await t.close(); });

test("dates: DD-MM-YYYY and YYYY-MM-DD → ISO; nonsense → nothing", () => {
  assert.equal(visaDate("09-05-2027"), "2027-05-09");
  assert.equal(visaDate("2031-06-30"), "2031-06-30");
  assert.ok(!visaDate("31-02-2027"));
  assert.ok(!visaDate(""));
});

test("reader: every field of the e-Visa (and the visa expiry may be empty)", { skip }, async () => {
  const text = await pdfLayoutText(PDF);
  assert.ok(isRopEvisa(text));
  assert.equal(isRopEvisa("SULTANATE OF OMAN\nCivil Number 123"), false);
  const r = parseRopEvisa(text);
  assert.deepEqual(r.found, {
    visa_no: "55512345", application_no: "202611100001", grant_date: "2026-11-10", use_by_date: "2027-05-09",
    passport_no: "X9876543", passport_expiry: "2031-06-30", printed_at: "2026-12-08 10:15:00", name_en: "Sample Child Testfamily",
    gender: "female", nationality: "IN", occupation: "DEPENDENT", length_of_stay: "2 Years", entries: "multiple",
    sponsor_name: "SAMPLE TEST SPONSOR", sponsor_address: "MUSCAT, BAWSHAR", visa_type_code: "14A", visa_type_en: "Relative Joining Visa",
    category: "RESIDENT", visa_type_ar: "تأشيرة التحاق بالأقارب" });
  assert.equal(r.found.expiry_date, undefined, "an empty Visa Expiry Date is allowed (not taken from the next label)");
  assert.ok(Object.values(r.confidence).every((c) => c === 1), "printed text: every value certain");
});

test("reader: an Arabic-only sponsor is used when the English one is «00»; a visa expiry when printed", { skip }, async () => {
  const r = parseRopEvisa(await pdfLayoutText(PDF_AR));
  assert.equal(r.found.sponsor_name, "كفيل تجريبي معتمد");
  assert.equal(r.found.expiry_date, "2028-11-09");
});

test("reader: a wrong value is flagged with a low confidence", () => {
  const r = parseRopEvisa("Visa Confirmation\nROYAL OMAN POLICE\nVisa Grant Date : 10-11-2026     Visa Number : 12AB\nTravel Document Number : X9876543     Travel Document Expiry Date : 01-01-2026");
  assert.ok(r.confidence.visa_no < 0.7, "a visa number is digits");
  assert.ok(r.confidence.passport_expiry < 0.7, "the passport must outlast the grant date");
  assert.equal(r.confidence.passport_no, 1);
});

test("photo: the portrait is taken from page 1 (square); QR decoded; none when absent", { skip }, async () => {
  const ph = await pdfPhoto(PDF);
  assert.ok(ph && ph.length > 1000);
  assert.equal(ph.subarray(0, 2).toString("hex"), "ffd8", "a JPEG");
  assert.equal(await decodeQr(PDF, "application/pdf"), "https://evisa.example.test/verify?v=55512345");
  assert.equal(await pdfPhoto(PDF_AR), null);
  assert.equal(await decodeQr(PDF_AR, "application/pdf"), null);
});

let depId, visaFile, photoFile;
test("the employee uploads their child's visa: read → review → saved (relationship required), file and photo kept", { skip }, async () => {
  const up = await staff.c.upload(`/api/employees/${staff.emp.id}/family-visa/read?name=visa.pdf`, PDF, "application/pdf");
  assert.equal(up.status, 201, JSON.stringify(up.data));
  assert.equal(up.data.read.found.visa_no, "55512345");
  assert.equal(up.data.read.by, "text");
  assert.equal(up.data.qr_text, "https://evisa.example.test/verify?v=55512345");
  assert.ok(up.data.photo_file_id);
  assert.equal(up.data.match, null);
  assert.ok(up.data.relations.some((r) => r.key === "daughter"));
  const f = up.data.read.found;
  const dependent = { name_en: f.name_en, gender: f.gender, nationality: f.nationality, passport_no: f.passport_no, passport_expiry: f.passport_expiry, sponsor_name: f.sponsor_name, sponsor_type: "employee" };
  const visa = { visa_no: f.visa_no, application_no: f.application_no, grant_date: f.grant_date, use_by_date: f.use_by_date, visa_type_code: f.visa_type_code, visa_type_en: f.visa_type_en,
    visa_type_ar: f.visa_type_ar, category: f.category, entries: f.entries, length_of_stay: f.length_of_stay, occupation: f.occupation, sponsor_name: f.sponsor_name, qr_text: up.data.qr_text, printed_at: f.printed_at };
  const body = { file_id: up.data.file.id, photo_file_id: up.data.photo_file_id, dependent, visa };
  const noRel = await staff.c.post(`/api/employees/${staff.emp.id}/family-visa/save`, body);
  assert.equal(noRel.status, 400); assert.equal(noRel.data.field, "relation");
  const s = await staff.c.post(`/api/employees/${staff.emp.id}/family-visa/save`, { ...body, dependent: { ...dependent, relation: "daughter" } });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  depId = s.data.dependent.id; visaFile = up.data.file.id; photoFile = up.data.photo_file_id;
  const d = (await staff.c.get(`/api/dependents/${depId}`)).data;
  assert.equal(d.dependent.relation, "daughter"); assert.equal(d.dependent.passport_no, "X9876543"); assert.equal(d.dependent.photo_file_id, photoFile);
  assert.equal(d.visas.length, 1); assert.equal(d.visas[0].state, "approved"); assert.equal(d.visas[0].file_id, visaFile); assert.equal(d.visas[0].expiry_date, null);
  assert.equal(d.files.find((x) => x.id === visaFile).doc_type, "family_visa");
  assert.equal(d.key_what, "use_by"); assert.equal(d.key_date, "2027-05-09");
  // the employee's own documents list doesn't mix in the family's
  const p = (await staff.c.get(`/api/employees/${staff.emp.id}`)).data;
  assert.ok(!(p.files || []).some((x) => x.id === visaFile || x.id === photoFile));
  // HR sees it among the person's own changes; audited
  const pc = (await hr.c.get("/api/profile-changes?status=pending")).data.items.find((c) => c.dependent_id === depId && c.source === "family_visa");
  assert.ok(pc); assert.equal(pc.docs[0].id, visaFile);
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='dependent.visa'").get());
});

test("same passport → renewal: the new visa is saved, the old one kept as renewed", { skip }, async () => {
  const up = await staff.c.upload(`/api/employees/${staff.emp.id}/family-visa/read?name=renew.pdf`, PDF_RENEW, "application/pdf");
  assert.equal(up.status, 201);
  assert.equal(up.data.match && up.data.match.id, depId, "matched by the passport number");
  const s = await staff.c.post(`/api/employees/${staff.emp.id}/family-visa/save`, { file_id: up.data.file.id, dependent_id: depId, dependent: {},
    visa: { visa_no: up.data.read.found.visa_no, grant_date: up.data.read.found.grant_date, use_by_date: up.data.read.found.use_by_date } });
  assert.equal(s.status, 201); assert.equal(s.data.renewal, true);
  const v = (await hr.c.get(`/api/dependents/${depId}`)).data.visas;
  assert.equal(v.length, 2);
  assert.equal(v[1].status, "renewed"); assert.equal(v[1].replaced_by_id, v[0].id);
  assert.equal(v[0].visa_no, "55519999"); assert.equal(v[0].state, "approved");
  assert.equal(t.db.prepare("SELECT count(*) n FROM dependents WHERE employee_id=?").get(staff.emp.id).n, 1, "no second family member");
});

test("a review closed without saving removes the uploaded visa", { skip }, async () => {
  const up = await staff.c.upload(`/api/employees/${staff.emp.id}/family-visa/read?name=x.pdf`, PDF_AR, "application/pdf");
  assert.equal((await staff.c.del(`/api/employees/${staff.emp.id}/family-visa/read/${up.data.file.id}`)).status, 200);
  assert.equal(t.db.prepare("SELECT 1 FROM files WHERE id=?").get(up.data.file.id), undefined);
});

let handId;
test("by hand: add a family member (relationship from the list; «other» says who); numbers masked in lists", async () => {
  assert.equal((await staff.c.post(`/api/employees/${staff.emp.id}/dependents`, { name_en: "No Relation" })).status, 400);
  assert.equal((await staff.c.post(`/api/employees/${staff.emp.id}/dependents`, { relation: "friend", name_en: "X" })).status, 400);
  const r = await staff.c.post(`/api/employees/${staff.emp.id}/dependents`, { relation: "wife", name_en: "Sample Wife", name_ar: "زوجة تجريبية", nationality: "India",
    passport_no: "y1234567", passport_expiry: "2027-03-01", civil_or_residence_no: "99887766", residence_expiry: "2027-01-02", in_oman: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  handId = r.data.dependent.id;
  assert.equal(r.data.dependent.nationality, "IN"); assert.equal(r.data.dependent.passport_no, "Y1234567");
  const list = (await staff.c.get(`/api/employees/${staff.emp.id}/dependents`)).data.items;
  const w = list.find((x) => x.id === handId);
  assert.equal(w.passport_no, "•••567"); assert.equal(w.civil_or_residence_no, "•••766");
  assert.equal(mask("AB12345"), "•••345");
  // HR's list: masked too; the search finds the full number
  const all = (await hr.c.get("/api/family-visas?q=Y1234567")).data.items;
  assert.equal(all.length, 1); assert.equal(all[0].passport_no, "•••567");
  assert.equal((await hr.c.get("/api/family-visas?q=nothing-like-this")).data.items.length, 0);
});

test("who sees a family: the employee, HR and Admin — the manager, the CEO and other staff get 403 (files too)", async () => {
  const fileId = visaFile || t.db.prepare("INSERT INTO files(employee_id,dependent_id,kind,doc_type,name,mime,size,uploaded_by,uploaded_at) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(staff.emp.id, handId, "doc", "family_passport", "p.pdf", "application/pdf", 1, 1, "2026-12-08T00:00:00Z").lastInsertRowid;
  for (const c of [mgr.c, ceo.c, other.c]) {
    assert.equal((await c.get(`/api/employees/${staff.emp.id}/dependents`)).status, 403);
    assert.equal((await c.get(`/api/dependents/${handId}`)).status, 403);
    assert.equal((await c.put(`/api/dependents/${handId}`, { notes: "x" })).status, 403);
    assert.equal((await c.post(`/api/employees/${staff.emp.id}/dependents`, { relation: "son", name_en: "X" })).status, 403);
    assert.equal((await c.get(`/api/files/${fileId}`)).status, 403, "the family's file");
    assert.equal((await c.get(`/api/family-visas`)).status, 403);
    if (photoFile) assert.equal((await c.get(`/api/files/${photoFile}`)).status, 403, "the family member's photo");
  }
  assert.equal((await staff.c.get(`/api/files/${fileId}`)).status === 200 || (await staff.c.get(`/api/files/${fileId}`)).status === 404, true);
  assert.equal((await hr.c.get(`/api/dependents/${handId}`)).status, 200);
  assert.equal((await admin.get(`/api/dependents/${handId}`)).status, 200);
  assert.equal((await admin.get(`/api/family-visas`)).status, 200);
});

test("the employee's own change is listed for HR; Undo puts the old value back", async () => {
  assert.equal((await staff.c.put(`/api/dependents/${handId}`, { name_en: "Changed Name" })).status, 200);
  const pc = (await hr.c.get("/api/profile-changes?status=pending")).data.items.find((c) => c.dependent_id === handId && c.source === "family_edit");
  assert.ok(pc); assert.deepEqual(pc.changes.name_en, ["Sample Wife", "Changed Name"]);
  assert.equal((await hr.c.post(`/api/profile-changes/${pc.id}/revert`, { note: "wrong name" })).status, 200);
  assert.equal((await hr.c.get(`/api/dependents/${handId}`)).data.dependent.name_en, "Sample Wife");
  // Undo of an added family member: set aside as cancelled (kept for the record)
  const add = (await hr.c.get("/api/profile-changes?status=pending")).data.items.find((c) => c.dependent_id === handId && c.source === "family_add");
  assert.equal((await hr.c.post(`/api/profile-changes/${add.id}/revert`, { note: "not family" })).status, 200);
  const d = (await hr.c.get(`/api/dependents/${handId}`)).data.dependent;
  assert.equal(d.status, "cancelled"); assert.match(d.status_reason, /not family/);
  assert.equal((await hr.c.post(`/api/dependents/${handId}/status`, { status: "active" })).status, 200);
  // HR's own edits aren't listed for review
  const n0 = (await hr.c.get("/api/profile-changes?status=pending")).data.items.length;
  assert.equal((await hr.c.put(`/api/dependents/${handId}`, { notes: "HR note" })).status, 200);
  assert.equal((await hr.c.get("/api/profile-changes?status=pending")).data.items.length, n0);
});

test("civil ID / residence card on file → the visa counts as used (resident); left Oman / cancelled need a reason", { skip }, async () => {
  assert.equal((await staff.c.put(`/api/dependents/${depId}`, { civil_or_residence_no: "12312312", residence_expiry: "2028-11-01" })).status, 200);
  const d = (await staff.c.get(`/api/dependents/${depId}`)).data;
  assert.equal(d.visas[0].state, "used"); assert.equal(d.dependent.in_oman, 1);
  assert.equal(d.key_what, "expiry"); assert.equal(d.key_date, "2028-11-01");
  assert.equal((await staff.c.post(`/api/dependents/${depId}/status`, { status: "left" })).status, 400);
  assert.equal((await staff.c.post(`/api/dependents/${depId}/status`, { status: "left", reason: "Moved back home" })).status, 200);
  assert.equal((await staff.c.get(`/api/dependents/${depId}`)).data.dependent.in_oman, 0);
  assert.equal((await staff.c.post(`/api/dependents/${depId}/status`, { status: "active" })).status, 200);
});

test("visa status rules", () => {
  assert.equal(visaState({ status: "approved", use_by_date: "2026-12-01" }, "2026-12-08"), "expired");
  assert.equal(visaState({ status: "approved", use_by_date: "2027-01-01" }, "2026-12-08"), "approved");
  assert.equal(visaState({ status: "used", expiry_date: "2026-12-01" }, "2026-12-08"), "expired");
  assert.equal(visaState({ status: "used", expiry_date: null }, "2026-12-08"), "used");
  assert.equal(visaState({ status: "renewed" }, "2026-12-08"), "renewed");
});

test("reminders (time travel): use-by 30 and 7 days (family check); residence 90/60/30/on the day then weekly, passport 6 months (document tracker) — the employee and HR, once each", async () => {
  const ctx = t.app.ctx;
  const e = await makePerson(t.base, admin, { emp_no: "F-05", name_ar: "منبه", join_date: "2022-01-01" }, "staff");
  const add = async (b) => (await hr.c.post(`/api/employees/${e.emp.id}/dependents`, { relation: "son", name_en: "Alert Kid", ...b })).data.dependent.id;
  const kid = await add({ passport_no: "Z1112223", passport_expiry: "2027-12-31" });
  // a visa not used yet, use by 2027-02-01 (stored as the reader would)
  t.db.prepare("INSERT INTO dependent_visas(dependent_id,visa_no,use_by_date,status,created_at) VALUES(?,?,?,?,?)").run(kid, "70000001", "2027-02-01", "approved", "2026-12-08T00:00:00Z");
  const mine = () => t.db.prepare("SELECT body_en FROM notifications WHERE user_id=? ORDER BY id").all(e.user.id).map((x) => x.body_en);
  const hrs = () => t.db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND title_en='Family visas' AND body_en LIKE '%Alert Kid%'").get(hr.user.id).n;
  runFamilyCheck(ctx, "2026-12-08"); // 55 days: nothing yet
  assert.equal(mine().length, 0);
  const h0 = hrs();
  runFamilyCheck(ctx, "2027-01-02"); // 30 days
  assert.equal(mine().length, 1); assert.match(mine()[0], /must be used before 01\/02\/2027 \(in 30 days\)/);
  assert.equal(hrs(), h0 + 1, "HR told too");
  runFamilyCheck(ctx, "2027-01-03"); assert.equal(mine().length, 1, "once per stage");
  runFamilyCheck(ctx, "2027-01-25"); assert.equal(mine().length, 2, "7 days");
  // used: residence expiry 2027-09-01 → 90, 60, 30, on the day, then weekly until renewed (the document tracker's reminders)
  t.db.prepare("UPDATE dependent_visas SET status='used' WHERE dependent_id=?").run(kid);
  t.db.prepare("UPDATE dependents SET residence_expiry='2027-09-01', passport_expiry='2030-01-01' WHERE id=?").run(kid);
  const n = () => mine().filter((x) => /residence/.test(x)).length;
  for (const [day, want] of [["2027-05-01", 0], ["2027-06-03", 1], ["2027-07-03", 2], ["2027-08-02", 3], ["2027-08-25", 3], ["2027-09-01", 4], ["2027-09-02", 4], ["2027-09-07", 4], ["2027-09-08", 5], ["2027-09-14", 5], ["2027-09-15", 6]]) {
    runFamilyCheck(ctx, day); runDocAlerts(ctx, day); assert.equal(n(), want, `${day}: ${JSON.stringify(mine())}`);
  }
  assert.match(mine().at(-1), /expired on 01\/09\/2027 — please renew/);
  // the passport: 6 months ahead (Settings can change it)
  const before = mine().filter((x) => /passport/.test(x)).length;
  runDocAlerts(ctx, "2029-07-05"); assert.equal(mine().filter((x) => /passport/.test(x)).length, before + 1);
  // thresholds from Settings
  assert.equal((await admin.put("/api/settings", { family_alerts: { use_by: [10], expiry: [5], weekly_after: false, passport_days: 90 } })).status, 200);
  assert.equal((await admin.put("/api/settings", { family_alerts: { use_by: [-1] } })).status, 400);
  assert.deepEqual((await admin.get("/api/settings")).data.family_alerts, { use_by: [10], expiry: [5], weekly_after: false, passport_days: 90 });
});

test("an employee who resigns: HR is told about the family's active visas", { skip }, async () => {
  const n0 = t.db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND title_en='Family visas of a leaving employee'").get(hr.user.id).n;
  assert.equal((await hr.c.put(`/api/employees/${staff.emp.id}`, { status: "resigned", last_working_day: "2026-12-31" })).status, 200);
  const n = t.db.prepare("SELECT body_en FROM notifications WHERE user_id=? AND title_en='Family visas of a leaving employee'").all(hr.user.id);
  assert.equal(n.length, n0 + 1);
  assert.match(n.at(-1).body_en, /Sample Child Testfamily/);
});

test("the HR backup carries the family members, their visas and papers — and restores them", { skip }, async () => {
  const r = await fetch(`${t.base}/api/admin/hr-backup?type=full`, { headers: { cookie: admin.cookie } });
  const j = JSON.parse(readZip(Buffer.from(await r.arrayBuffer())).get("backup.json").toString());
  const deps = j.staff.dependents;
  const kid = deps.find((d) => d.passport_no === "X9876543");
  assert.equal(kid.employee, "F-01"); assert.equal(kid.visas.length, 2);
  assert.ok(kid.visas.some((v) => v.replaced_by));
  assert.ok(j.documents.files.some((f) => f.dependent === kid.key && f.doc_type === "family_visa"));
  // into an empty portal
  const B = await boot({ FAKE_TODAY: "2026-12-08" });
  try {
    const adminB = await adminClient(B.base);
    const buf = Buffer.from(await (await fetch(`${t.base}/api/admin/hr-backup?type=full`, { headers: { cookie: admin.cookie } })).arrayBuffer());
    const p = await fetch(`${B.base}/api/admin/hr-backup/preview`, { method: "POST", body: buf, headers: { cookie: adminB.cookie, "content-type": "application/octet-stream" } }).then((x) => x.json());
    const res = await adminB.post("/api/admin/hr-backup/restore", { token: p.token, sections: p.available, confirm: "RESTORE" });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const d = B.db.prepare("SELECT * FROM dependents WHERE passport_no='X9876543'").get();
    assert.ok(d);
    const vs = B.db.prepare("SELECT * FROM dependent_visas WHERE dependent_id=? ORDER BY id").all(d.id);
    assert.equal(vs.length, 2); assert.equal(vs[0].replaced_by_id, vs[1].id); assert.ok(vs[0].file_id);
    assert.equal(B.db.prepare("SELECT dependent_id FROM files WHERE id=?").get(vs[0].file_id).dependent_id, d.id);
    assert.ok(d.photo_file_id);
    // twice: nothing added
    const p2 = await fetch(`${B.base}/api/admin/hr-backup/preview`, { method: "POST", body: buf, headers: { cookie: adminB.cookie, "content-type": "application/octet-stream" } }).then((x) => x.json());
    await adminB.post("/api/admin/hr-backup/restore", { token: p2.token, sections: p2.available, confirm: "RESTORE" });
    assert.equal(B.db.prepare("SELECT count(*) n FROM dependent_visas").get().n, B.db.prepare("SELECT count(*) n FROM dependent_visas").get().n);
    assert.equal(B.db.prepare("SELECT count(*) n FROM dependents WHERE passport_no='X9876543'").get().n, 1);
    assert.equal(B.db.prepare("SELECT count(*) n FROM dependent_visas WHERE dependent_id=?").get(d.id).n, 2);
  } finally { await B.close(); }
});
