// The public careers page (#/careers): every vacancy still taking applications, newest first, nothing internal; the
// switch in Settings › Recruitment; the page's QR code for HR only. Everything here is made up.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { resetLimits } from "../server/vacancies.mjs";

let t, admin, hr, staff;
const S = {};
const pub = async (p, ip = "203.0.113.40") => {
  const r = await fetch(t.base + p, { headers: { "x-forwarded-for": ip } });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : await r.arrayBuffer(), type: ct };
};

before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-13" });
  admin = await adminClient(t.base);
  const dep = await admin.post("/api/departments", { name_ar: "قسم تجريبي", name_en: "Test department" });
  S.dept = dep.data.department ? dep.data.department.id : dep.data.id;
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-961", name_ar: "موارد تجريبي", name_en: "Test HR", join_date: "2022-01-01" }, "hr");
  staff = await makePerson(t.base, admin, { emp_no: "NAMA-962", name_ar: "موظف تجريبي", name_en: "Test Staff", join_date: "2022-01-01" }, "staff");
});
after(async () => { resetLimits(); await t.close(); });

const vac = (b) => hr.c.post("/api/vacancies", { title_ar: "وظيفة تجريبية", title_en: "Test job", desc_ar: "وصف", needed: 2, closes_on: "2027-01-31", department_id: S.dept, questions: [], ...b });

test("careers: only open vacancies, newest first, nothing internal; empty → none", async () => {
  let r = await pub("/api/careers");
  assert.equal(r.status, 200); assert.equal(r.data.on, true, "on by default"); assert.deepEqual(r.data.items, []);

  const a = await vac({ title_en: "Open older", status: "open" });
  const b = await vac({ title_en: "Open newer", status: "open", department_id: null });
  await vac({ title_en: "Draft one" });
  const c = await vac({ title_en: "Closed one", status: "open" });
  assert.equal(a.status, 201); assert.equal(c.status, 201);
  await hr.c.put(`/api/vacancies/${c.data.vacancy.id}`, { status: "closed" });
  // one past its closing date (still «open» in the table until it is closed)
  const d = await vac({ title_en: "Past date", status: "open" });
  t.app.ctx.db.prepare("UPDATE rec_vacancies SET closes_on='2026-12-01' WHERE id=?").run(d.data.vacancy.id);
  t.app.ctx.db.prepare("UPDATE rec_vacancies SET created_at='2026-01-01T00:00:00Z' WHERE id=?").run(a.data.vacancy.id);

  r = await pub("/api/careers");
  assert.deepEqual(r.data.items.map((v) => v.title_en), ["Open newer", "Open older"]);
  const first = r.data.items[1];
  assert.deepEqual(Object.keys(first).sort(), ["closes_on", "dept_ar", "dept_en", "needed", "title_ar", "title_en", "token"]);
  assert.equal(first.dept_en, "Test department"); assert.equal(first.needed, 2);
  assert.equal(first.token, a.data.vacancy.token, "the token opens the vacancy's own application page");
  assert.equal(r.data.items[0].dept_en, null);
  const raw = JSON.stringify(r.data);
  for (const word of ["counts", "total", "online", "hired", "desc_", "created_by", "\"id\""]) assert.ok(!raw.includes(word), `nothing internal: ${word}`);
  assert.ok("name_ar" in r.data.company && "phone" in r.data.company);
  assert.equal((await pub(`/api/apply/${first.token}`)).status, 200);
});

test("careers: the switch in Settings › Recruitment; HR sees the link and the QR code", async () => {
  let r = await hr.c.get("/api/vacancies");
  assert.equal(r.data.careers.on, true); assert.match(r.data.careers.link, /\/#\/careers$/);
  const qr = await hr.c.get("/api/recruitment/careers-qr.png");
  assert.equal(qr.status, 200);
  assert.equal((await staff.c.get("/api/recruitment/careers-qr.png")).status, 403, "HR only");
  assert.equal((await pub("/api/recruitment/careers-qr.png")).status, 401);

  r = await hr.c.put("/api/recruitment/settings", { careers: { on: false } });
  assert.equal(r.status, 200);
  assert.equal((await hr.c.get("/api/recruitment/settings")).data.settings.careers.on, false);
  r = await pub("/api/careers");
  assert.equal(r.data.on, false); assert.deepEqual(r.data.items, [], "off: nothing listed");
  assert.equal((await pub("/api/careers/logo")).status, 404);
  assert.equal((await hr.c.get("/api/vacancies")).data.careers.on, false);
  await hr.c.put("/api/recruitment/settings", { careers: { on: true } });
  assert.equal((await pub("/api/careers")).data.on, true);
});

test("careers: limited per address", async () => {
  resetLimits();
  let last;
  for (let i = 0; i < 121; i++) last = await pub("/api/careers", "203.0.113.77");
  assert.equal(last.status, 429);
  assert.equal((await pub("/api/careers", "203.0.113.78")).status, 200, "another address is not affected");
});
