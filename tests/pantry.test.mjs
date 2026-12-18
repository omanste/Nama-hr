// The pantry: the menu (Admin / HR edit it), a staff order with options, every office boy told, the first to accept takes
// it, each step reaches the person, cancel while New, "not available" with a reason, the rating, the reports and who may
// do what, the office boy's work for his file, and the pantry in the HR backup. Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { seedPantryStaff } from "../server/pantry.mjs";

let t, admin, hr, ceo, s1, s2, boy1, boy2, dept, menu;
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-29" });
  admin = await adminClient(t.base);
  dept = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-501", name_ar: "موارد", name_en: "HR One", join_date: "2020-01-01" }, "hr");
  ceo = await makePerson(t.base, admin, { emp_no: "NAMA-502", name_ar: "التنفيذي", name_en: "Chief", join_date: "2020-01-01" }, "ceo");
  s1 = await makePerson(t.base, admin, { emp_no: "NAMA-503", name_ar: "سالم", name_en: "Salim Test", join_date: "2021-01-01", department_id: dept.id }, "staff");
  s2 = await makePerson(t.base, admin, { emp_no: "NAMA-504", name_ar: "منى", name_en: "Muna Test", join_date: "2021-01-01", department_id: dept.id }, "staff");
  boy1 = await makePerson(t.base, admin, { emp_no: "NAMA-505", name_ar: "عامل أول", name_en: "Pantry One", join_date: "2022-01-01" }, "pantry");
  boy2 = await makePerson(t.base, admin, { emp_no: "NAMA-506", name_ar: "عامل ثان", name_en: "Pantry Two", join_date: "2022-01-01" }, "pantry");
  menu = (await s1.c.get("/api/pantry/menu")).data;
});
after(async () => { await t.close(); });
const item = (en) => menu.items.find((x) => x.name_en === en);
const order = (p, b) => p.c.post("/api/pantry/orders", b);

test("the menu: tea, coffee (types), water, juice, other drinks, other task; the place starts at the department; Admin and HR edit it", async () => {
  assert.deepEqual(menu.items.map((x) => x.name_en), ["Tea", "Coffee", "Water", "Juice", "Other drinks", "Other task"]);
  assert.ok(item("Coffee").types.some((x) => x.en === "Turkish coffee") && item("Coffee").sugar && item("Coffee").milk);
  assert.equal(menu.place, "المبيعات");
  assert.equal((await s1.c.post("/api/pantry/menu", { name_en: "Cake" })).status, 403);
  const add = await hr.c.post("/api/pantry/menu", { name_ar: "كيك", name_en: "Cake", icon: "🍰", kind: "food" });
  assert.equal(add.status, 201);
  const jpg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
  const ph = await hr.c.upload(`/api/pantry/menu/${add.data.item.id}/photo?name=cake.jpg`, jpg, "image/jpeg");
  assert.equal(ph.status, 200); assert.ok(ph.data.item.photo_file_id);
  assert.equal((await s1.c.get(`/api/files/${ph.data.item.photo_file_id}`)).status, 200, "everyone sees the menu picture");
  assert.equal((await hr.c.put(`/api/pantry/menu/${add.data.item.id}`, { active: false })).status, 200);
  assert.ok(!(await s1.c.get("/api/pantry/menu")).data.items.some((x) => x.name_en === "Cake"), "hidden from the menu");
});

let o1;
test("an order with options reaches every office boy; the first to accept takes it; each step reaches the person", async () => {
  assert.equal((await order(s1, { items: [{ item_id: item("Other task").id }], place: "x" })).status, 400, "a task says what is needed");
  assert.equal((await order(s1, { items: [{ item_id: item("Tea").id }], place: "Room 2", for_meeting: true })).status, 400, "how many people");
  const r = await order(s1, { items: [{ item_id: item("Coffee").id, qty: 2, variant: "Turkish coffee", sugar: "little", milk: true, note: "hot" },
    { item_id: item("Water").id, qty: 3 }], place: "Meeting room 1", for_meeting: true, guests: 5 });
  assert.equal(r.status, 201, JSON.stringify(r.data)); o1 = r.data.order;
  assert.deepEqual(o1.items.map((i) => [i.name_en, i.qty, i.variant, i.sugar, i.milk]), [["Coffee", 2, "Turkish coffee", "little", 1], ["Water", 3, null, null, 0]]);
  assert.equal(o1.items[0].variant_ar, (item("Coffee").types.find((x) => x.en === "Turkish coffee") || {}).ar);
  assert.ok(o1.items[0].variant_ar && o1.items[0].variant_ar !== "Turkish coffee");
  assert.deepEqual([o1.status, o1.for_meeting, o1.guests, o1.place], ["new", 1, 5, "Meeting room 1"]);
  for (const b of [boy1, boy2]) assert.ok((await b.c.get("/api/notifications")).data.items.some((n) => n.link === "#/pantry" && /Salim/.test(n.title_en)), "every office boy told");
  assert.equal((await s1.c.get("/api/pantry/menu")).data.place, "Meeting room 1", "the next order starts at the last place");
  // both tap Accept: one wins, the other is told who took it
  const [a, b] = await Promise.all([boy1.c.post(`/api/pantry/orders/${o1.id}/accept`), boy2.c.post(`/api/pantry/orders/${o1.id}/accept`)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const loser = a.status === 409 ? a : b, winner = a.status === 200 ? boy1 : boy2, other = winner === boy1 ? boy2 : boy1;
  assert.match(loser.data.message, /Already taken by Pantry (One|Two)/);
  assert.equal((await other.c.post(`/api/pantry/orders/${o1.id}/on_way`)).status, 409, "only who took it moves it on");
  assert.equal((await winner.c.post(`/api/pantry/orders/${o1.id}/on_way`)).status, 200);
  assert.equal((await winner.c.post(`/api/pantry/orders/${o1.id}/delivered`)).status, 200);
  const mine = (await s1.c.get("/api/pantry/my")).data.items.find((x) => x.id === o1.id);
  assert.equal(mine.status, "delivered"); assert.ok(mine.accepted_at && mine.on_way_at && mine.delivered_at, "each step has its time");
  const titles = (await s1.c.get("/api/notifications")).data.items.map((n) => n.title_en);
  for (const x of ["accepted", "on the way", "delivered"]) assert.ok(titles.some((tt) => tt.includes(x)), x);
  // a rating once delivered
  assert.equal((await s1.c.post(`/api/pantry/orders/${o1.id}/rate`, { stars: 6 })).status, 400);
  assert.equal((await s1.c.post(`/api/pantry/orders/${o1.id}/rate`, { stars: 5, note: "Thank you" })).status, 200);
  assert.equal((await s2.c.post(`/api/pantry/orders/${o1.id}/rate`, { stars: 1 })).status, 403, "only one's own");
});

test("cancel only while New; not available needs a reason and tells the person", async () => {
  const a = (await order(s2, { items: [{ item_id: item("Tea").id, sugar: "none" }], place: "Desk 4" })).data.order;
  assert.equal((await s1.c.post(`/api/pantry/orders/${a.id}/cancel`)).status, 403);
  assert.equal((await s2.c.post(`/api/pantry/orders/${a.id}/cancel`)).status, 200);
  assert.equal((await boy1.c.post(`/api/pantry/orders/${a.id}/accept`)).status, 409, "a cancelled order can't be taken");
  const b = (await order(s2, { items: [{ item_id: item("Juice").id, variant: "Mango" }], place: "Desk 4" })).data.order;
  assert.equal((await boy2.c.post(`/api/pantry/orders/${b.id}/accept`)).status, 200);
  assert.equal((await s2.c.post(`/api/pantry/orders/${b.id}/cancel`)).status, 409, "taken: too late to cancel");
  assert.equal((await boy2.c.post(`/api/pantry/orders/${b.id}/unavailable`, {})).status, 400);
  assert.equal((await boy2.c.post(`/api/pantry/orders/${b.id}/unavailable`, { reason: "No mango juice left" })).status, 200);
  const n = (await s2.c.get("/api/notifications")).data.items.find((x) => /not available/.test(x.title_en));
  assert.ok(n && n.body_en.includes("No mango juice left"));
});

test("the queue: open orders oldest first, for office boys only", async () => {
  const x = (await order(s1, { items: [{ item_id: item("Other task").id, note: "Bring printer paper" }], place: "Reception" })).data.order;
  const y = (await order(s2, { items: [{ item_id: item("Tea").id }], place: "Desk 4" })).data.order;
  // y sent a second before x (the same day, whatever the time the tests run)
  t.db.prepare("UPDATE pantry_orders SET created_at=? WHERE id=?").run(new Date(Date.parse(x.created_at) - 1000).toISOString(), y.id);
  const q = (await boy1.c.get("/api/pantry/queue")).data;
  assert.deepEqual(q.open.map((o) => o.id).slice(0, 2), [y.id, x.id]);
  for (const c of [s1.c, hr.c, admin]) assert.equal((await c.get("/api/pantry/queue")).status, 403);
  assert.equal((await hr.c.post(`/api/pantry/orders/${x.id}/accept`)).status, 403);
});

test("reports for Admin, HR and management: totals, departments, people, items, office boys, hours, meetings; each box's list", async () => {
  const day = new Date(Date.now() + 4 * 36e5).toISOString().slice(0, 10);
  for (const c of [s1.c, boy1.c]) assert.equal((await c.get(`/api/pantry/report?from=${day}&to=${day}`)).status, 403);
  const R = (await ceo.c.get(`/api/pantry/report?from=${day}&to=${day}`)).data;
  const n = t.db.prepare("SELECT count(*) n FROM pantry_orders").get().n;
  assert.equal(R.total.orders, n); assert.equal(R.total.meeting, 1); assert.equal(R.total.guests, 5); assert.equal(R.total.cancelled, 1); assert.equal(R.total.unavailable, 1);
  assert.equal(R.departments.find((d) => d.name_en === "Sales").orders, n);
  assert.equal(R.items.find((i) => i.name_en === "Water").qty, 3);
  const winner = R.boys.find((b) => b.delivered === 1);
  assert.ok(winner && winner.rating === 5 && winner.avgAccept !== null && winner.avgDeliver !== null);
  assert.equal(R.boys.length, 2);
  const list = (await hr.c.get(`/api/pantry/orders?from=${day}&to=${day}&meeting=1`)).data.items;
  assert.deepEqual(list.map((o) => o.id), [o1.id]);
  assert.equal((await hr.c.get(`/api/pantry/orders?from=${day}&to=${day}&item=${item("Water").id}`)).data.items.length, 1);
  // his work, for his HR file
  const w = (await hr.c.get(`/api/pantry/work/${(winner.id === boy1.user.id ? boy1 : boy2).emp.id}`)).data;
  assert.equal(w.pantry, true); assert.equal(w.delivered, 1); assert.equal(w.rating, 5);
  assert.equal((await s1.c.get(`/api/pantry/work/${boy1.emp.id}`)).status, 403);
});

test("the office boy's menu: pantry, his profile and his attendance — not the rest; the pantry is in the HR backup", async () => {
  const me = (await boy1.c.get("/api/me")).data;
  assert.equal(me.user.role, "pantry");
  assert.equal((await boy1.c.get("/api/staff-list")).status, 403);
  const zip = await fetch(t.base + "/api/admin/hr-backup?type=full", { headers: { cookie: admin.cookie } });
  assert.equal(zip.status, 200);
  const { readZip } = await import("../server/zip.mjs");
  const j = JSON.parse(readZip(Buffer.from(await zip.arrayBuffer())).get("backup.json").toString());
  assert.ok(j.pantry.items.length >= 7 && j.pantry.orders.length >= 5);
  assert.ok(j.pantry.orders.some((o) => o.employee === "NAMA-503" && o.items.some((i) => i.variant === "Turkish coffee")));
});

test("once: NAMA-027 and NAMA-028 go to the Hospitality department under the HR Manager; a staff account becomes Hospitality staff, none is created", async () => {
  const nib = await makePerson(t.base, admin, { emp_no: "NAMA-520", name_ar: "نبراس خالد", name_en: "Nibras Khalid", join_date: "2019-01-01" }, "hr");
  const a = await makePerson(t.base, admin, { emp_no: "NAMA-027", name_ar: "عامل الشاي", name_en: "Tea Boy", join_date: "2023-01-01", department_id: dept.id }, "staff");
  const b = await makePerson(t.base, admin, { emp_no: "NAMA-028", name_ar: "عامل القهوة", name_en: "Coffee Boy", join_date: "2023-01-01" });
  const users = t.db.prepare("SELECT count(*) n FROM users").get().n;
  const r = seedPantryStaff(t.app.ctx);
  assert.deepEqual(r.notes.map((n) => [n.code, n.emp_no]), [["switched", "NAMA-027"], ["no_account", "NAMA-028"]]);
  const d = t.db.prepare("SELECT * FROM departments WHERE name_en='Hospitality'").get();
  assert.equal(d.parent_employee_id, nib.emp.id, "the Pantry department sits under the HR Manager");
  for (const e of [a.emp, b.emp]) {
    const row = t.db.prepare("SELECT department_id, manager_employee_id FROM employees WHERE id=?").get(e.id);
    assert.deepEqual([row.department_id, row.manager_employee_id], [d.id, nib.emp.id]);
  }
  assert.equal(t.db.prepare("SELECT role FROM users WHERE id=?").get(a.user.id).role, "pantry");
  assert.equal(t.db.prepare("SELECT count(*) n FROM users").get().n, users, "no account created");
  assert.equal((await a.c.get("/api/pantry/queue")).status, 200, "same sign-in, now the office boy's screen");
  // the live board for HR shows him and the note about NAMA-028; staff and the office boy can't open it
  const L = await nib.c.get("/api/pantry/live");
  assert.equal(L.status, 200);
  assert.ok(L.data.boys.some((x) => x.emp_no === "NAMA-027"));
  assert.deepEqual(L.data.report.map((n) => [n.code, n.emp_no]), [["no_account", "NAMA-028"]]);
  assert.ok(Array.isArray(L.data.open) && Array.isArray(L.data.done));
  assert.equal((await s1.c.get("/api/pantry/live")).status, 403);
  assert.equal((await a.c.get("/api/pantry/live")).status, 403);
  assert.equal((await ceo.c.get("/api/pantry/live")).status, 403);
  // once HR creates NAMA-028's Office boy account, its note goes and he is on the board
  await admin.post("/api/users", { username: "nama-028", role: "pantry", employee_id: b.emp.id });
  const L2 = (await nib.c.get("/api/pantry/live")).data;
  assert.deepEqual(L2.report, []); assert.equal(L2.boys.filter((x) => ["NAMA-027", "NAMA-028"].includes(x.emp_no)).length, 2);
  // never twice (the dev start-up checks the setting)
  t.db.prepare("UPDATE employees SET department_id=? WHERE id=?").run(dept.id, a.emp.id);
  assert.equal(t.db.prepare("SELECT value FROM settings WHERE key='pantry_staff_done'").get()?.value, "true");
});

test("delivery places: HR and Admin keep the list; staff choose one (or write another); the name shows in each language and follows a rename", async () => {
  // before HR saves a list: the departments (both languages), a meeting room and reception; a new person starts at their department
  const s3 = await makePerson(t.base, admin, { emp_no: "NAMA-530", name_ar: "جديد", name_en: "New Sales", join_date: "2024-01-01", department_id: dept.id }, "staff");
  const m0 = (await s3.c.get("/api/pantry/menu")).data;
  const d0 = m0.places.find((p) => p.id === `d-${dept.id}`);
  assert.deepEqual([d0.ar, d0.en], ["المبيعات", "Sales"]);
  assert.ok(m0.places.some((p) => p.en === "Meeting room") && m0.places.some((p) => p.en === "Reception"));
  assert.equal(m0.place_id, `d-${dept.id}`); assert.equal(m0.canEdit, false);
  assert.equal((await hr.c.get("/api/pantry/menu")).data.canEdit, true);
  const od = (await order(s3, { items: [{ item_id: item("Tea").id }], place_id: `d-${dept.id}` })).data.order;
  assert.deepEqual([od.place_ar, od.place_en], ["المبيعات", "Sales"], "the department as a place, in both languages");
  await s3.c.post(`/api/pantry/orders/${od.id}/cancel`, {});
  assert.equal((await s1.c.put("/api/pantry/places", { places: [{ ar: "x", en: "x" }] })).status, 403, "staff can't edit");
  assert.equal((await boy1.c.put("/api/pantry/places", { places: [] })).status, 403, "nor the office boy");
  assert.equal((await hr.c.put("/api/pantry/places", { places: [{ ar: "", en: "" }] })).status, 400, "a name is needed");
  const r = await hr.c.put("/api/pantry/places", { places: [{ ar: "قاعة الاجتماعات 1", en: "Meeting room 1" }, { ar: "الاستقبال", en: "Reception" }] });
  assert.equal(r.status, 200); const [mr, rec] = r.data.places; assert.ok(mr.id && rec.id && mr.id !== rec.id);
  assert.equal((await admin.put("/api/pantry/places", { places: r.data.places })).status, 200, "Admin too");
  assert.deepEqual((await s1.c.get("/api/pantry/menu")).data.places.map((p) => p.en), ["Meeting room 1", "Reception"]);
  const tea = item("Tea").id;
  assert.equal((await order(s1, { items: [{ item_id: tea }], place_id: "p-nope" })).status, 400, "a place no longer on the list");
  const o = (await order(s1, { items: [{ item_id: tea }], place_id: mr.id })).data.order;
  assert.deepEqual([o.place_id, o.place_ar, o.place_en], [mr.id, "قاعة الاجتماعات 1", "Meeting room 1"]);
  assert.equal((await s1.c.get("/api/pantry/menu")).data.place_id, mr.id, "the next order starts at the same place");
  assert.ok((await boy1.c.get("/api/notifications")).data.items.some((n) => /Meeting room 1/.test(n.body_en) && /قاعة الاجتماعات 1/.test(n.body_ar)));
  // renamed: the order shows the new name; "Other place" still works and clears the remembered list choice
  await hr.c.put("/api/pantry/places", { places: [{ id: mr.id, ar: "قاعة مجلس الإدارة", en: "Board room" }, rec] });
  assert.equal((await boy1.c.get("/api/pantry/queue")).data.open.find((x) => x.id === o.id).place_en, "Board room");
  const w = (await order(s1, { items: [{ item_id: tea }], place: "Roof terrace" })).data.order;
  assert.deepEqual([w.place_id, w.place_en, w.place_ar], [null, "Roof terrace", "Roof terrace"]);
  assert.equal((await s1.c.get("/api/pantry/menu")).data.place_id, null);
  for (const x of [o, w]) await s1.c.post(`/api/pantry/orders/${x.id}/cancel`, {});
});

test("the rename: Pantry is Hospitality · الضيافة in both languages (labels only — the role and the data stay)", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("../public/js/i18n-dict.js", import.meta.url), "utf8");
  const pair = (k) => { const m = new RegExp(`\\b${k}: \\[("[^"]*"), ("[^"]*")\\]`).exec(src); return m && [JSON.parse(m[1]), JSON.parse(m[2])]; };
  assert.deepEqual(pair("pt_order"), ["اطلب ضيافة", "Order hospitality"]);
  assert.deepEqual(pair("pt_nav"), ["الضيافة", "Hospitality"]);
  assert.deepEqual(pair("pt_reports"), ["تقارير الضيافة", "Hospitality reports"]);
  assert.deepEqual(pair("role_pantry"), ["موظف الضيافة", "Hospitality staff"]);
  assert.ok(!/بانتري|[Oo]ffice boy/.test(src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n")), "no old label left");
  // an existing department still called Pantry is renamed by the migration; the role "pantry" is unchanged
  assert.ok(t.db.prepare("SELECT 1 FROM users WHERE role='pantry'").get(), "the role and its accounts stay");
});
