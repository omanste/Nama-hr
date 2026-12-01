// The Notifications page: only your own; 20 at a time with filters and a count per filter; "waiting for your approval"
// closes by itself ("Done") once the request is decided, cancelled or moved to someone else; mark one / all read; read
// ones go after 30 days, unread after 90. Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { notify, cleanNotifications } from "../server/notify.mjs";

let t, admin, mgr, other, staff, dept;
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-12-01" });
  admin = await adminClient(t.base);
  dept = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  mgr = await makePerson(t.base, admin, { emp_no: "NAMA-971", name_ar: "مدير", name_en: "The Manager", join_date: "2020-01-01" }, "manager");
  other = await makePerson(t.base, admin, { emp_no: "NAMA-972", name_ar: "مدير آخر", name_en: "Other Manager", join_date: "2020-01-01" }, "manager");
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  staff = await makePerson(t.base, admin, { emp_no: "NAMA-973", name_ar: "موظف", name_en: "Staff", join_date: "2020-01-01", department_id: dept.id, opening_days: 20 }, "staff");
});
after(async () => { await t.close(); });
const list = async (p, q = "") => (await p.c.get(`/api/notifications${q}`)).data;

test("only your own notifications; paging 20 at a time; filters with counts", async () => {
  for (let i = 0; i < 25; i++) notify(t.app.ctx, [staff.user.id], { title_ar: `ت ${i}`, title_en: `Note ${i}`, link: i % 2 ? "#/attendance" : "#/me", inAppOnly: true });
  notify(t.app.ctx, [mgr.user.id], { title_ar: "خاص", title_en: "Private to the manager", link: "#/", inAppOnly: true });
  const a = await list(staff);
  assert.equal(a.items.length, 20); assert.equal(a.more, true);
  assert.ok(a.items.every((n) => n.user_id === staff.user.id), "never someone else's");
  assert.ok(!a.items.some((n) => n.title_en === "Private to the manager"));
  const b = await list(staff, `?before=${a.items[19].id}`);
  assert.ok(b.items.length >= 5 && b.items.every((n) => n.id < a.items[19].id), "the next page");
  assert.equal(a.counts.attendance, 12); assert.equal(a.counts.profile >= 13, true);
  const att = await list(staff, "?filter=attendance");
  assert.ok(att.items.length && att.items.every((n) => n.category === "attendance"));
  assert.equal((await mgr.c.post("/api/notifications/read", { ids: a.items.map((n) => n.id) })).data.unread >= 1, true, "can't mark someone else's");
  assert.equal((await list(staff)).counts.unread >= 25, true, "still unread for their owner");
});

test("mark one, then all, read", async () => {
  const a = await list(staff, "?filter=unread");
  const r = await staff.c.post("/api/notifications/read", { ids: [a.items[0].id] });
  assert.equal(r.data.unread, a.counts.unread - 1);
  assert.equal((await staff.c.post("/api/notifications/read", { all: true })).data.unread, 0);
  assert.equal((await list(staff, "?filter=unread")).items.length, 0);
});

test("'waiting for your approval' needs action, and closes by itself once handled or moved", async () => {
  const r = (await staff.c.post("/api/requests", { type: "annual", start: "2026-12-14", end: "2026-12-14" })).data.request;
  let m = await list(mgr, "?filter=action");
  const n = m.items.find((x) => x.link === `#/leave/${r.id}`);
  assert.ok(n && n.action === 1 && !n.done_at, "in “Needs your action”"); assert.equal(m.counts.action, 1);
  // moved to someone else: closed for the first manager, open for the new one
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: other.emp.id });
  await admin.put(`/api/employees/${staff.emp.id}`, { manager_employee_id: other.emp.id });
  const moved = t.db.prepare("SELECT approver_user_id FROM leave_requests WHERE id=?").get(r.id).approver_user_id;
  assert.equal(moved, other.user.id, "the waiting request moved to the new manager");
  {
    m = await list(mgr);
    const x = m.items.find((y) => y.ref === `req:${r.id}`);
    assert.ok(x.done_at && x.read_at, "Done for the manager it left"); assert.equal(m.counts.action, 0);
    assert.equal((await list(other, "?filter=action")).counts.action, 1, "waiting for the new one");
  }
  // decided: closed for whoever was waiting
  const approver = moved === other.user.id ? other : mgr;
  await approver.c.post(`/api/requests/${r.id}/approve`, {});
  const after = await list(approver);
  assert.equal(after.counts.action, 0);
  assert.ok(after.items.filter((y) => y.ref === `req:${r.id}`).every((y) => y.done_at), "Done");
  // the employee's own notices are information, never "Done"
  assert.ok((await list(staff)).items.filter((y) => y.link === `#/leave/${r.id}`).every((y) => !y.action));
});

test("clean-up: read ones go after 30 days, unread after 90", () => {
  const ins = t.db.prepare("INSERT INTO notifications(user_id,title_ar,title_en,created_at,read_at) VALUES(?,?,?,?,?)");
  const day = (d) => new Date(Date.parse("2026-12-01T08:00:00Z") - d * 864e5).toISOString();
  const ids = [ins.run(staff.user.id, "a", "read 31 days", day(40), day(31)).lastInsertRowid, ins.run(staff.user.id, "b", "read 10 days", day(12), day(10)).lastInsertRowid,
    ins.run(staff.user.id, "c", "unread 91 days", day(91), null).lastInsertRowid, ins.run(staff.user.id, "d", "unread 60 days", day(60), null).lastInsertRowid];
  cleanNotifications(t.db, new Date("2026-12-01T08:00:00Z"));
  const left = new Set(t.db.prepare(`SELECT id FROM notifications WHERE id IN (${ids.join(",")})`).all().map((x) => x.id));
  assert.deepEqual([...ids].map((i) => left.has(Number(i))), [false, true, false, true]);
});
