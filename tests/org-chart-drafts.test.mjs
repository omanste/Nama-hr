// Organization chart drafts: named plans that change nothing in profiles, departments, managers or approvals until
// applied; autosaved (a change made elsewhere in between is refused); the review lists every change with whose requests
// would go to someone else; Apply takes only the ticked changes at once (one log entry, Undo, the others notified);
// Discard; Admin, HR, the CEO and the Chairman only. Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";

let t, admin, hr, ceo, chair, boss, other, a, b, sales, draft;
const emp = (id) => t.db.prepare("SELECT * FROM employees WHERE id=?").get(id);
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-01" });
  admin = await adminClient(t.base);
  const mk = (no, en, ar, role, extra = {}) => makePerson(t.base, admin, { emp_no: no, name_en: en, name_ar: ar, join_date: "2020-01-01", opening_days: 20, ...extra }, role);
  chair = await mk("NAMA-951", "Chair Person", "رئيس المجلس", "chairman");
  ceo = await mk("NAMA-952", "Chief Exec", "الرئيس التنفيذي", "ceo");
  await admin.put("/api/settings", { managers_approver_employee_id: ceo.emp.id, chairman_employee_id: chair.emp.id });
  sales = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  hr = await mk("NAMA-953", "Hr Lead", "موارد", "hr", { manager_employee_id: ceo.emp.id });
  boss = await mk("NAMA-954", "Old Boss", "المدير القديم", "manager", { manager_employee_id: ceo.emp.id });
  other = await mk("NAMA-955", "New Boss", "المدير الجديد", "manager", { manager_employee_id: ceo.emp.id });
  a = await mk("NAMA-956", "Staff A", "موظف أ", "staff", { department_id: sales.id, manager_employee_id: boss.emp.id });
  b = await mk("NAMA-957", "Staff B", "موظف ب", "staff", { department_id: sales.id, manager_employee_id: boss.emp.id });
});
after(async () => { await t.close(); });

test("only Admin, HR, the CEO and the Chairman work with drafts", async () => {
  for (const c of [boss.c, a.c]) {
    assert.equal((await c.get("/api/org-chart/drafts")).status, 403);
    assert.equal((await c.post("/api/org-chart/drafts", { name: "x" })).status, 403);
  }
  for (const c of [admin, hr.c, ceo.c, chair.c]) assert.equal((await c.get("/api/org-chart/drafts")).status, 200);
  assert.equal((await ceo.c.get("/api/org-chart")).data.canDraft, true);
  assert.equal((await ceo.c.get("/api/org-chart")).data.canEdit, false, "Live changes stay Admin and HR");
});

test("a draft changes nothing until applied; autosave; a change made elsewhere in between is refused", async () => {
  const r = await ceo.c.post("/api/org-chart/drafts", { name: "Plan 2027" });
  assert.equal(r.status, 201); draft = r.data.draft;
  const ops = [
    { op: "person", id: a.emp.id, body: { manager_employee_id: other.emp.id } },
    { op: "dept_create", tmp: "n1", body: { name_en: "Marketing", name_ar: "التسويق", parent_employee_id: ceo.emp.id } },
    { op: "move", employee_id: b.emp.id, department_id: "n1" },
    { op: "person", id: b.emp.id, body: { also: [hr.emp.id] } },
  ];
  const s = await ceo.c.put(`/api/org-chart/drafts/${draft.id}`, { ops, version: draft.version });
  assert.equal(s.status, 200);
  assert.equal(s.data.people.find((p) => p.id === a.emp.id).manager_employee_id, other.emp.id, "the draft view shows it");
  assert.ok(s.data.departments.some((d) => d.name_en === "Marketing"));
  // nothing real changed
  assert.equal(emp(a.emp.id).manager_employee_id, boss.emp.id);
  assert.ok(!t.db.prepare("SELECT 1 FROM departments WHERE name_en='Marketing'").get());
  const req = await a.c.post("/api/requests", { type: "annual", start: "2026-12-21", end: "2026-12-21" });
  assert.equal(req.data.request.approver_user_id, boss.user.id, "approvals still go to the real manager");
  // a stale save (someone else saved in between) is refused
  assert.equal((await hr.c.put(`/api/org-chart/drafts/${draft.id}`, { ops: [], version: draft.version })).status, 409);
  // a change that can't be made is refused with its number
  const bad = await hr.c.put(`/api/org-chart/drafts/${draft.id}`, { ops: [...ops, { op: "person", id: a.emp.id, body: { manager_employee_id: 999999 } }], version: s.data.draft.version });
  assert.equal(bad.status, 400); assert.equal(bad.data.index, 4);
  draft = s.data.draft;
  // kept: listed, and opened again later
  const list = (await chair.c.get("/api/org-chart/drafts")).data.items;
  assert.ok(list.some((d) => d.id === draft.id && d.name === "Plan 2027" && d.count === 4));
  assert.equal((await hr.c.get(`/api/org-chart/drafts/${draft.id}`)).data.draft.ops.length, 4);
});

test("the review: every change, from → to, and whose requests would go to someone else", async () => {
  const r = (await hr.c.post(`/api/org-chart/drafts/${draft.id}/review`, {})).data.rows;
  assert.equal(r.length, 4);
  assert.equal(r[0].type, "person"); assert.equal(r[0].before.manager.en, "Old Boss"); assert.equal(r[0].after.manager.en, "New Boss");
  assert.deepEqual(r[0].effects.map((e) => [e.who.en, e.to && e.to.en]), [["Staff A", "New Boss"]], "requests will go to the new manager");
  assert.equal(r[1].type, "department"); assert.equal(r[1].after.en, "Marketing");
  assert.equal(r[2].after.department.en, "Marketing");
  assert.deepEqual(r[3].after.also.map((x) => x.en), ["Hr Lead"]);
});

test("Apply: only the ticked changes, at once, one log entry, the others told; Undo puts it back", async () => {
  const n0 = t.db.prepare("SELECT count(*) n FROM org_saves").get().n;
  // who applies: Admin only by default; Admin lets the CEO apply too (Settings › Org chart)
  assert.equal((await ceo.c.post(`/api/org-chart/drafts/${draft.id}/apply`, { keep: [0] })).status, 403, "Admin only by default");
  assert.equal((await hr.c.post(`/api/org-chart/drafts/${draft.id}/apply`, { keep: [0] })).status, 403);
  assert.equal((await ceo.c.get("/api/org-chart")).data.canApply, false);
  assert.equal((await hr.c.put("/api/settings", { org_apply_roles: ["hr"] })).status, 403, "only Admin changes who applies");
  assert.equal((await admin.put("/api/settings", { org_apply_roles: ["staff"] })).status, 400);
  assert.equal((await admin.put("/api/settings", { org_apply_roles: ["ceo"] })).status, 200);
  assert.equal((await ceo.c.get("/api/org-chart")).data.canApply, true);
  const v0 = t.db.prepare("SELECT count(*) n FROM org_versions").get().n;
  const r = await ceo.c.post(`/api/org-chart/drafts/${draft.id}/apply`, { keep: [0, 1, 2] }); // the dotted line unticked
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(emp(a.emp.id).manager_employee_id, other.emp.id);
  const mk = t.db.prepare("SELECT * FROM departments WHERE name_en='Marketing'").get();
  assert.ok(mk); assert.equal(emp(b.emp.id).department_id, mk.id);
  assert.deepEqual(r.data.people.find((p) => p.id === b.emp.id).also, [], "the unticked change was dropped");
  assert.equal(t.db.prepare("SELECT count(*) n FROM org_saves").get().n, n0 + 1, "one entry in the change log");
  // the live chart before it is kept as a version (with the draft's name and who applied it)
  const ver = t.db.prepare("SELECT * FROM org_versions ORDER BY id DESC").get();
  assert.equal(t.db.prepare("SELECT count(*) n FROM org_versions").get().n, v0 + 1);
  assert.equal(ver.reason, "apply"); assert.equal(ver.draft_name, "Plan 2027"); assert.equal(ver.user_id, ceo.user.id);
  assert.equal(JSON.parse(ver.snapshot).people.find((p) => p.id === a.emp.id).manager_employee_id, boss.emp.id, "the chart before");
  const log = (await admin.get("/api/org-chart/log")).data.items[0];
  assert.equal(log.changes[0].type, "draft"); assert.equal(log.changes[0].name, "Plan 2027");
  // the waiting request moved to the new manager
  const w = t.db.prepare("SELECT approver_user_id FROM leave_requests WHERE employee_id=? AND status='pending'").get(a.emp.id);
  assert.equal(w.approver_user_id, other.user.id);
  for (const u of [admin.userId, hr.user.id, chair.user.id].filter(Boolean)) assert.ok(t.db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND body_en LIKE '%applied draft ''Plan 2027''%'").get(u), "told");
  assert.ok(!t.db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND body_en LIKE '%applied draft%'").get(ceo.user.id), "not the one who applied");
  assert.equal((await ceo.c.get(`/api/org-chart/drafts/${draft.id}`)).status, 404, "an applied draft is closed");
  // Undo: the opposite changes, by whoever may apply (saved as a version first)
  assert.equal((await hr.c.post("/api/org-chart/drafts/undo", { ops: r.data.undo, name: "Plan 2027" })).status, 403);
  const u = await ceo.c.post("/api/org-chart/drafts/undo", { ops: r.data.undo, name: "Plan 2027" });
  assert.equal(u.status, 200, JSON.stringify(u.data));
  assert.equal(emp(a.emp.id).manager_employee_id, boss.emp.id);
  assert.equal(emp(b.emp.id).department_id, sales.id);
  assert.ok(!t.db.prepare("SELECT 1 FROM departments WHERE name_en='Marketing' AND active=1").get(), "the new department removed");
  assert.equal(t.db.prepare("SELECT reason FROM org_versions ORDER BY id DESC").get().reason, "undo");
  await admin.put("/api/settings", { org_apply_roles: [] });
});

test("Discard throws the draft away; a change that no longer fits is pointed out in the review", async () => {
  const d = (await hr.c.post("/api/org-chart/drafts", { name: "Try" })).data.draft;
  await hr.c.put(`/api/org-chart/drafts/${d.id}`, { ops: [{ op: "person", id: b.emp.id, body: { manager_employee_id: other.emp.id } }], version: d.version });
  // the person leaves meanwhile: the change no longer fits
  t.db.prepare("UPDATE employees SET status='terminated' WHERE id=?").run(b.emp.id);
  const rows = (await hr.c.post(`/api/org-chart/drafts/${d.id}/review`, {})).data.rows;
  assert.ok(rows[0].error, "marked");
  assert.equal((await hr.c.get(`/api/org-chart/drafts/${d.id}`)).data.problem.index, 0);
  t.db.prepare("UPDATE employees SET status='active' WHERE id=?").run(b.emp.id);
  assert.equal((await hr.c.del(`/api/org-chart/drafts/${d.id}`)).status, 200);
  assert.ok(!(await hr.c.get("/api/org-chart/drafts")).data.items.some((x) => x.id === d.id));
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='org.draft.discard'").get());
});
