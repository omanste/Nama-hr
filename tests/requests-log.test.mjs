// The requests log: waiting for a decision (oldest first, only pending), Return with a comment and the employee sending it
// again, counts per status, filters, 25 a page, the totals per person, one person's history, and who sees what. Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";

let t, admin, hr, head, s1, s2, other, sales, rental;
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-29" });
  admin = await adminClient(t.base);
  sales = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  rental = (await admin.post("/api/departments", { name_ar: "الإيجار", name_en: "Rental" })).data.department;
  head = await makePerson(t.base, admin, { emp_no: "NAMA-401", name_ar: "رئيس المبيعات", name_en: "Sales Head", join_date: "2020-01-01", department_id: sales.id }, "manager");
  await admin.put(`/api/departments/${sales.id}`, { approver_employee_id: head.emp.id });
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-402", name_ar: "موارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
  s1 = await makePerson(t.base, admin, { emp_no: "NAMA-403", name_ar: "سالم التجربة", name_en: "Salim Test", join_date: "2021-01-01", department_id: sales.id, opening_days: 25 }, "staff");
  s2 = await makePerson(t.base, admin, { emp_no: "NAMA-404", name_ar: "منى التجربة", name_en: "Muna Test", join_date: "2021-01-01", department_id: sales.id, opening_days: 25 }, "staff");
  other = await makePerson(t.base, admin, { emp_no: "NAMA-405", name_ar: "خالد الإيجار", name_en: "Khalid Rental", join_date: "2021-01-01", department_id: rental.id, opening_days: 25 }, "staff");
});
after(async () => { await t.close(); });
const leave = (p, start, end = start) => p.c.post("/api/requests", { type: "annual", start, end, reason: "family" });
const setCreated = (id, at) => t.db.prepare("UPDATE leave_requests SET created_at=? WHERE id=?").run(at, id);

test("waiting for my decision: only pending requests sent to me, oldest first, with when they started waiting", async () => {
  const a = (await leave(s1, "2026-12-07")).data.request, b = (await leave(s2, "2026-12-08")).data.request, c = (await leave(s1, "2026-12-09")).data.request;
  setCreated(a.id, "2026-11-27T08:00:00.000Z"); setCreated(b.id, "2026-11-25T08:00:00.000Z"); setCreated(c.id, "2026-11-28T08:00:00.000Z");
  const w = (await head.c.get("/api/requests/awaiting")).data;
  assert.deepEqual(w.items.map((x) => x.id), [b.id, a.id, c.id], "oldest first");
  assert.equal(w.count, 3); assert.ok(w.items.every((x) => x.status === "pending" && x.waiting_since));
  assert.equal((await s1.c.get("/api/requests/awaiting")).data.count, 0, "staff decide nothing");
  // decided ones leave the box
  assert.equal((await head.c.post(`/api/requests/${b.id}/reject`, { comment: "Team is short that week" })).status, 200);
  assert.ok(!(await head.c.get("/api/requests/awaiting")).data.items.some((x) => x.id === b.id));
});

test("Return: a comment is needed; the employee is told, changes the dates and sends it again — pending once more", async () => {
  const r = (await leave(s2, "2026-12-14", "2026-12-15")).data.request;
  assert.equal((await head.c.post(`/api/requests/${r.id}/return`, {})).status, 400, "what to change is needed");
  assert.equal((await s1.c.post(`/api/requests/${r.id}/return`, { comment: "x" })).status, 403, "not theirs to decide");
  const ret = await head.c.post(`/api/requests/${r.id}/return`, { comment: "Please move it one week later" });
  assert.equal(ret.status, 200); assert.equal(ret.data.request.status, "returned");
  assert.ok((await s2.c.get("/api/notifications")).data.items.some((n) => n.link === `#/leave/${r.id}`), "the employee is told");
  assert.equal((await head.c.post(`/api/requests/${r.id}/approve`, {})).status, 409, "a returned request can't be approved");
  // only the owner sends it again, and only a returned one
  assert.equal((await s1.c.post(`/api/requests/${r.id}/resubmit`, { start: "2026-12-21", end: "2026-12-22" })).status, 403);
  const re = await s2.c.post(`/api/requests/${r.id}/resubmit`, { start: "2026-12-21", end: "2026-12-22", reason: "family", note: "Moved as asked" });
  assert.equal(re.status, 200, JSON.stringify(re.data));
  assert.deepEqual([re.data.request.status, re.data.request.start_date, re.data.request.approver_user_id], ["pending", "2026-12-21", head.user.id]);
  assert.equal((await s2.c.post(`/api/requests/${r.id}/resubmit`, { start: "2026-12-21", end: "2026-12-22" })).status, 409, "only once returned");
  const ev = (await s2.c.get(`/api/requests/${r.id}`)).data.events.map((e) => e.action);
  assert.deepEqual(ev.slice(-2), ["returned", "resubmitted"]);
  const back = (await head.c.get("/api/requests/awaiting")).data.items.find((x) => x.id === r.id);
  assert.ok(back, "back in the box");
  assert.ok(back.waiting_since > back.created_at, "waiting counted again from when it was sent again");
});

test("by status: the count of each status, filters, and 25 a page", async () => {
  // 30 more for Muna (made-up rows straight into the table), 2 for Khalid in another department
  const ins = t.db.prepare("INSERT INTO leave_requests(employee_id,type,start_date,end_date,minutes,status,created_at,reason) VALUES(?,?,?,?,?,?,?,?)");
  for (let i = 0; i < 30; i++) ins.run(s2.emp.id, i % 2 ? "early" : "sick", "2026-11-10", "2026-11-10", 60, ["approved", "rejected", "returned"][i % 3], `2026-11-${String(10 + (i % 15)).padStart(2, "0")}T08:00:00.000Z`, "bulk");
  ins.run(other.emp.id, "annual", "2026-11-12", "2026-11-12", 480, "approved", "2026-11-11T08:00:00.000Z", "x");
  ins.run(other.emp.id, "mission", "2026-11-13", "2026-11-13", 480, "pending", "2026-11-12T08:00:00.000Z", "site visit");
  const L = (await hr.c.get("/api/requests/log")).data;
  const db = Object.fromEntries(t.db.prepare("SELECT status, count(*) n FROM leave_requests GROUP BY status").all().map((x) => [x.status, x.n]));
  for (const k of ["pending", "approved", "rejected", "returned"]) assert.equal(L.counts[k], db[k] || 0, k);
  assert.equal(L.counts.all, Object.values(db).reduce((a, b) => a + b, 0));
  assert.equal(L.items.length, 25); assert.equal(L.total, L.counts.all);
  const p2 = (await hr.c.get("/api/requests/log?page=2")).data;
  assert.equal(p2.items.length, L.counts.all - 25); assert.ok(!p2.items.some((x) => L.items.some((y) => y.id === x.id)), "no row twice");
  // status tab, type, department, search, period
  assert.ok((await hr.c.get("/api/requests/log?status=returned")).data.items.every((x) => x.status === "returned"));
  assert.ok((await hr.c.get("/api/requests/log?group=permission&per=all")).data.items.every((x) => ["early", "late"].includes(x.type)));
  assert.deepEqual([...new Set((await hr.c.get(`/api/requests/log?dept=${rental.id}&per=all`)).data.items.map((x) => x.emp_no))], ["NAMA-405"]);
  assert.deepEqual((await hr.c.get("/api/requests/log?q=khalid&per=all")).data.items.map((x) => x.type).sort(), ["annual", "mission"]);
  assert.ok((await hr.c.get("/api/requests/log?from=2026-12-01&to=2026-12-31&per=all")).data.items.every((x) => x.end_date >= "2026-12-01"));
  assert.ok((await hr.c.get("/api/requests/log?per=all&status=rejected")).data.items.some((x) => x.decided_en === "Sales Head"), "who decided");
});

test("by employee: one line per person with their totals; their history with who decided and the comments", async () => {
  const rows = (await hr.c.get("/api/requests/by-employee")).data.items;
  const muna = rows.find((x) => x.emp_no === "NAMA-404");
  const n = (st) => t.db.prepare(`SELECT count(*) n FROM leave_requests WHERE employee_id=?${st ? " AND status=?" : ""}`).get(...(st ? [s2.emp.id, st] : [s2.emp.id])).n;
  assert.deepEqual([muna.total, muna.pending, muna.approved, muna.rejected, muna.returned], [n(), n("pending"), n("approved"), n("rejected"), n("returned")]);
  const h = (await hr.c.get(`/api/requests/history/${s2.emp.id}`)).data;
  assert.equal(h.items.length, n()); assert.ok(h.items[0].created_at >= h.items.at(-1).created_at, "newest first");
  const back = h.items.find((x) => x.events.some((e) => e.action === "returned"));
  assert.ok(back.events.find((e) => e.action === "returned").comment.includes("one week later"), "the comments");
});

test("who sees what: HR everyone; a manager their team; staff only their own", async () => {
  const ids = async (c, path = "/api/requests/log?per=all") => new Set((await c.get(path)).data.items.map((x) => x.emp_no));
  assert.deepEqual([...await ids(hr.c)].sort(), ["NAMA-403", "NAMA-404", "NAMA-405"]);
  assert.deepEqual([...await ids(head.c)].sort(), ["NAMA-403", "NAMA-404"], "the Sales team, not Rental");
  assert.deepEqual([...await ids(s1.c)], ["NAMA-403"], "only their own");
  assert.deepEqual([...await ids(s1.c, "/api/requests/by-employee")], ["NAMA-403"]);
  assert.equal((await s1.c.get(`/api/requests/history/${s2.emp.id}`)).status, 403);
  assert.equal((await s1.c.get(`/api/requests/history/${s1.emp.id}`)).status, 200);
  assert.equal((await head.c.get(`/api/requests/history/${s2.emp.id}`)).status, 200);
  assert.equal((await head.c.get(`/api/requests/history/${other.emp.id}`)).status, 403);
});
