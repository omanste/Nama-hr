/* Hospitality · الضيافة (called "pantry" in the code and data): staff order drinks (or ask for a task) from the hospitality staff.
 *  - Menu: items with a picture (or an icon), types (e.g. Arabic / Turkish coffee), sugar and milk options — Admin and HR edit it.
 *  - Orders: items with quantity, type, sugar (none / little / normal / extra), milk and a note; the place (from the person's
 *    last order, else their department); "for a meeting / guests" with the number of people. Status New → Accepted → On the
 *    way → Delivered (or Cancelled by the person while New, or Not available with a reason). A 1–5 rating after delivery.
 *  - Office boys (role "pantry"): every new order reaches all of them; the first to accept takes it (the others see who).
 *  - Reports (Admin, HR, the CEO, the Chairman): totals, by department, person, item, office boy (handled, minutes to accept
 *    and to deliver, rating), hour and weekday, meeting orders; each box opens its list.
 *  - An evening summary by e-mail to HR and Admin, when Admin turns it on (setting "pantry_daily_email"). */
import { tx, getSetting, setSetting, nowIso } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { notify } from "./notify.mjs";
import { storeUpload } from "./files.mjs";
import { envName } from "./updates.mjs";
import { findPerson } from "./orgchart.mjs";
import { rerouteFor } from "./requests.mjs";
import { registerPantrySpeed, speedTargets } from "./pantry-speed.mjs";

const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
const bad = (m, field) => Object.assign(new HttpError(400, "invalid", m), field ? { field } : {});
export const SUGAR = ["none", "little", "normal", "extra"];
const MENU_EDIT = ["hr", "admin"];
export const REPORT_ROLES = ["hr", "admin", "ceo", "chairman"];
export const LIVE_ROLES = ["hr", "admin"];
const iso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
const mins = (a, b) => (a && b ? Math.max(0, (Date.parse(b) - Date.parse(a)) / 60000) : null);

const pantryUsers = (db) => db.prepare("SELECT id FROM users WHERE role='pantry' AND active=1").all().map((u) => u.id);
const itemRow = (db, id) => db.prepare("SELECT * FROM pantry_items WHERE id=?").get(id);
// the delivery places (HR and Admin keep the list): [{ id, ar, en }]. Until they save one, the list starts from the
// departments (each in Arabic and English), a meeting room and reception — so staff always have places to choose from
export function defaultPlaces(db) {
  const depts = db.prepare("SELECT id, name_ar, name_en FROM departments WHERE active=1 ORDER BY coalesce(chart_order, 999), name_en, id").all()
    .map((d) => ({ id: `d-${d.id}`, ar: d.name_ar || d.name_en, en: d.name_en || d.name_ar }));
  const has = (re) => depts.some((d) => re.test(`${d.ar} ${d.en}`));
  return [...depts, ...(has(/meeting|اجتماع/i) ? [] : [{ id: "p-meeting", ar: "قاعة الاجتماعات", en: "Meeting room" }]),
    ...(has(/recep|استقبال/i) ? [] : [{ id: "p-reception", ar: "الاستقبال", en: "Reception" }])];
}
export const placesOf = (db) => { const v = getSetting(db, "pantry_places", null); return Array.isArray(v) ? v : defaultPlaces(db); };
const placeById = (db, id) => (id ? placesOf(db).find((p) => p.id === id) || null : null);
const parseTypes = (s) => { try { return JSON.parse(s || "null") || []; } catch { return []; } };
const menuView = (x) => ({ ...x, types: parseTypes(x.types), sugar: !!x.sugar, milk: !!x.milk, active: !!x.active });

/** An order with its items, the person and department, and who took it. */
export function orderView(db, id) {
  const o = db.prepare(`SELECT o.*, e.emp_no, e.name_ar, e.name_en, d.name_ar dept_ar, d.name_en dept_en, au.username taker_username, ae.name_ar taker_ar, ae.name_en taker_en
    FROM pantry_orders o JOIN employees e ON e.id=o.employee_id LEFT JOIN departments d ON d.id=e.department_id
    LEFT JOIN users au ON au.id=o.accepted_by LEFT JOIN employees ae ON ae.id=au.employee_id WHERE o.id=?`).get(id);
  if (!o) return null;
  const pl = placeById(db, o.place_id); // a place from the list: its name in both languages, as it is called now
  return { ...o, place_ar: pl ? pl.ar || pl.en : o.place, place_en: pl ? pl.en || pl.ar : o.place, items: db.prepare("SELECT i.*, m.icon FROM pantry_order_items i LEFT JOIN pantry_items m ON m.id=i.item_id WHERE i.order_id=? ORDER BY i.id").all(id) };
}
const listOrders = (db, where, args, order = "o.created_at DESC", limit = 500) => db.prepare(`SELECT o.id FROM pantry_orders o JOIN employees e ON e.id=o.employee_id
  WHERE ${where.join(" AND ") || "1=1"} ORDER BY ${order} LIMIT ${limit}`).all(...args).map((r) => orderView(db, r.id));
const summaryOf = (o, L = "ar") => o.items.map((i) => `${i.qty > 1 ? `${i.qty}× ` : ""}${(L === "ar" ? i.name_ar || i.name_en : i.name_en || i.name_ar) || ""}${i.variant ? ` (${L === "ar" ? i.variant_ar || i.variant : i.variant})` : ""}`).join("، ");
const who = (o) => ({ ar: o.name_ar || o.name_en, en: o.name_en || o.name_ar });

export function registerPantry(api, ctx) {
  const { db } = ctx;
  const sess = (req) => req.sess;
  const isPantry = (s) => s.user.role === "pantry";
  const mayReport = (s) => REPORT_ROLES.includes(s.user.role);

  // ---------------------------------------------------------------- the menu
  api.get("/api/pantry/menu", (req, res) => {
    const all = MENU_EDIT.includes(req.sess.user.role) && req.query.get("all") === "1";
    const items = db.prepare(`SELECT * FROM pantry_items ${all ? "" : "WHERE active=1"} ORDER BY sort, id`).all().map(menuView);
    const e = req.sess.employee;
    const dept = e && e.department_id ? db.prepare("SELECT name_ar, name_en FROM departments WHERE id=?").get(e.department_id) : null;
    // where the next order starts: the last place chosen, else one matching what was written last time, else the department
    const places = placesOf(db), inList = (id) => (id && places.some((p) => p.id === id) ? id : null);
    const byName = e && e.pantry_place ? places.find((p) => [p.ar, p.en].includes(e.pantry_place)) : null;
    const lastId = e ? inList(e.pantry_place_id) || (byName && byName.id) || (!e.pantry_place && e.department_id ? inList(`d-${e.department_id}`) : null) : null;
    send(req, res, 200, { items, places, place_id: lastId, place: e ? e.pantry_place || (dept ? dept.name_ar || dept.name_en : "") : "", canEdit: MENU_EDIT.includes(req.sess.user.role) });
  });
  // the delivery places: HR and Admin add, rename, order and remove them (an order keeps its place's name)
  api.put("/api/pantry/places", async (req, res) => {
    if (!MENU_EDIT.includes(req.sess.user.role)) throw forbidden();
    const b = await readJson(req);
    if (!Array.isArray(b.places) || b.places.length > 100) throw bad("places must be a list", "places");
    const seen = new Set();
    const places = b.places.map((x, i) => {
      const ar = String((x && x.ar) || "").trim().slice(0, 60), en = String((x && x.en) || "").trim().slice(0, 60);
      if (!ar && !en) throw bad(`Place ${i + 1}: a name is needed`, "places");
      let id = /^[a-z0-9-]{3,40}$/.test(String((x && x.id) || "")) ? String(x.id) : `p-${Date.now().toString(36)}-${i}`;
      if (seen.has(id)) id = `p-${Date.now().toString(36)}-${i}`;
      seen.add(id);
      return { id, ar, en };
    });
    const before = placesOf(db);
    setSetting(db, "pantry_places", places);
    audit(db, req.sess.user.id, "pantry.places", "setting", null, before, places);
    send(req, res, 200, { places });
  });
  const cleanItem = (b, cur = null) => {
    const v = {};
    for (const k of ["name_ar", "name_en", "icon"]) if (k in b) v[k] = String(b[k] ?? "").trim().slice(0, k === "icon" ? 8 : 60);
    if (!cur && !v.name_ar && !v.name_en) throw bad("A name is required", "name_ar");
    if ("kind" in b) { if (!["drink", "food", "task"].includes(b.kind)) throw bad("unknown kind", "kind"); v.kind = b.kind; }
    if ("types" in b) {
      if (!Array.isArray(b.types) || b.types.length > 20) throw bad("types must be a list", "types");
      v.types = JSON.stringify(b.types.map((x) => ({ ar: String(x.ar || "").trim().slice(0, 40), en: String(x.en || "").trim().slice(0, 40) })).filter((x) => x.ar || x.en));
    }
    for (const k of ["sugar", "milk", "active"]) if (k in b) v[k] = b[k] ? 1 : 0;
    if ("sort" in b) v.sort = Number(b.sort) || 0;
    return v;
  };
  const editor = (req) => { if (!MENU_EDIT.includes(req.sess.user.role)) throw forbidden(); };
  api.post("/api/pantry/menu", async (req, res) => {
    editor(req);
    const v = { ...cleanItem(await readJson(req)), created_at: nowIso() };
    if (!("sort" in v)) v.sort = (db.prepare("SELECT max(sort) m FROM pantry_items").get().m || 0) + 1;
    const cols = Object.keys(v);
    const id = db.prepare(`INSERT INTO pantry_items(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`).run(...cols.map((c) => v[c])).lastInsertRowid;
    audit(db, req.sess.user.id, "pantry.item_add", "pantry_item", id, null, itemRow(db, id));
    send(req, res, 201, { item: menuView(itemRow(db, id)) });
  });
  api.put("/api/pantry/menu/:id", async (req, res) => {
    editor(req);
    const cur = itemRow(db, Number(req.params.id)); if (!cur) throw new HttpError(404, "not_found", "No such item");
    const v = cleanItem(await readJson(req), cur), cols = Object.keys(v);
    if (cols.length) db.prepare(`UPDATE pantry_items SET ${cols.map((c) => `${c}=?`).join(",")} WHERE id=?`).run(...cols.map((c) => v[c]), cur.id);
    audit(db, req.sess.user.id, "pantry.item_edit", "pantry_item", cur.id, cur, itemRow(db, cur.id));
    send(req, res, 200, { item: menuView(itemRow(db, cur.id)) });
  });
  api.post("/api/pantry/menu/:id/photo", async (req, res) => {
    editor(req);
    const cur = itemRow(db, Number(req.params.id)); if (!cur) throw new HttpError(404, "not_found", "No such item");
    const f = await storeUpload(ctx, req, { employeeId: null, kind: "pantry" });
    db.prepare("UPDATE pantry_items SET photo_file_id=? WHERE id=?").run(f.id, cur.id);
    audit(db, req.sess.user.id, "pantry.item_photo", "pantry_item", cur.id, { photo_file_id: cur.photo_file_id }, { photo_file_id: f.id });
    send(req, res, 200, { item: menuView(itemRow(db, cur.id)) });
  });

  // ---------------------------------------------------------------- ordering (staff)
  api.post("/api/pantry/orders", async (req, res) => {
    const s = sess(req); if (!s.employee) throw bad("Your login is not linked to a staff profile");
    const b = await readJson(req);
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 15) throw bad("Choose at least one item", "items");
    const lines = b.items.map((x) => {
      const it = itemRow(db, Number(x.item_id)); if (!it || !it.active) throw bad("This item is no longer on the menu", "items");
      const qty = Number(x.qty || 1); if (!Number.isInteger(qty) || qty < 1 || qty > 50) throw bad("Quantity 1 to 50", "qty");
      const note = String(x.note || "").trim().slice(0, 300);
      if (it.kind === "task" && !note) throw bad("Write what you need", "note");
      const types = parseTypes(it.types), variant = String(x.variant || "").trim();
      const ty = variant ? types.find((t) => t.ar === variant || t.en === variant) : null;
      if (variant && types.length && !ty) throw bad("Unknown type", "variant");
      const sugar = it.sugar ? (SUGAR.includes(x.sugar) ? x.sugar : "normal") : null;
      return { it, qty, note, variant: ty ? ty.en || ty.ar : variant || null, variant_ar: ty ? ty.ar || ty.en : variant || null, sugar, milk: it.milk && x.milk ? 1 : 0 };
    });
    // a place from the list (kept by its id), or one written in ("Other place")
    const pl = b.place_id ? placeById(db, String(b.place_id)) : null;
    if (b.place_id && !pl) throw bad("This place is no longer on the list", "place");
    const place = pl ? pl.ar || pl.en : String(b.place || "").trim().slice(0, 120); if (!place) throw bad("Where should it be brought?", "place");
    const placeId = pl ? pl.id : null;
    const guests = b.for_meeting ? Number(b.guests || 0) : null;
    if (b.for_meeting && !(Number.isInteger(guests) && guests >= 1 && guests <= 200)) throw bad("How many people? 1 to 200", "guests");
    const id = tx(db, () => {
      const o = db.prepare("INSERT INTO pantry_orders(employee_id,user_id,place,place_id,note,for_meeting,guests,status,created_at) VALUES(?,?,?,?,?,?,?,'new',?)")
        .run(s.employee.id, s.user.id, place, placeId, String(b.note || "").trim().slice(0, 300) || null, b.for_meeting ? 1 : 0, guests, nowIso()).lastInsertRowid;
      const li = db.prepare("INSERT INTO pantry_order_items(order_id,item_id,name_ar,name_en,kind,variant,variant_ar,qty,sugar,milk,note) VALUES(?,?,?,?,?,?,?,?,?,?,?)");
      for (const l of lines) li.run(o, l.it.id, l.it.name_ar, l.it.name_en, l.it.kind, l.variant, l.variant_ar, l.qty, l.sugar, l.milk, l.note || null);
      db.prepare("UPDATE employees SET pantry_place=?, pantry_place_id=? WHERE id=?").run(place, placeId, s.employee.id); // the next order starts here
      audit(db, s.user.id, "pantry.order", "pantry_order", o, null, { place, items: lines.map((l) => [l.it.id, l.qty]) });
      return o;
    });
    const o = orderView(db, id), w = who(o);
    notify(ctx, pantryUsers(db), { action: true, ref: `pantry:${o.id}`, title_ar: `☕ طلب جديد من ${w.ar}`, title_en: `☕ New order from ${w.en}`, body_ar: `${summaryOf(o, "ar")} — ${o.place_ar}`, body_en: `${summaryOf(o, "en")} — ${o.place_en}`, link: "#/pantry", inAppOnly: true });
    send(req, res, 201, { order: o });
  });
  // my orders (newest first), for the live status
  api.get("/api/pantry/my", (req, res) => {
    const s = sess(req); if (!s.employee) return send(req, res, 200, { items: [] });
    send(req, res, 200, { items: listOrders(db, ["o.employee_id=?"], [s.employee.id], "o.created_at DESC", 30), now: nowIso() });
  });
  const mine = (req) => {
    const o = orderView(db, Number(req.params.id)); if (!o) throw new HttpError(404, "not_found", "No such order");
    if (!req.sess.employee || req.sess.employee.id !== o.employee_id) throw forbidden();
    return o;
  };
  api.post("/api/pantry/orders/:id/cancel", (req, res) => {
    const o = mine(req);
    const r = db.prepare("UPDATE pantry_orders SET status='cancelled', cancelled_at=? WHERE id=? AND status='new'").run(nowIso(), o.id);
    if (!r.changes) throw new HttpError(409, "taken", "The hospitality staff have already taken it — it can no longer be cancelled");
    audit(db, req.sess.user.id, "pantry.cancel", "pantry_order", o.id, { status: o.status }, { status: "cancelled" });
    send(req, res, 200, { order: orderView(db, o.id) });
  });
  api.post("/api/pantry/orders/:id/rate", async (req, res) => {
    const o = mine(req), b = await readJson(req), stars = Number(b.stars);
    if (o.status !== "delivered") throw new HttpError(409, "not_delivered", "Rate it once it has been delivered");
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw bad("1 to 5 stars", "stars");
    db.prepare("UPDATE pantry_orders SET rating=?, rating_note=?, rated_at=? WHERE id=?").run(stars, String(b.note || "").trim().slice(0, 300) || null, nowIso(), o.id);
    send(req, res, 200, { order: orderView(db, o.id) });
  });

  // ---------------------------------------------------------------- the office boy
  const boy = (req) => { if (!isPantry(req.sess)) throw forbidden(); };
  api.get("/api/pantry/queue", (req, res) => {
    boy(req);
    const open = listOrders(db, ["o.status IN ('new','accepted','on_way')"], [], "o.created_at ASC", 200);
    const today = db.prepare("SELECT date('now','+4 hours') d").get().d; // Muscat
    const done = listOrders(db, ["o.status IN ('delivered','unavailable','cancelled')", "date(o.created_at,'+4 hours')=?"], [today], "coalesce(o.delivered_at,o.unavailable_at,o.cancelled_at) DESC", 50);
    send(req, res, 200, { open, done, me: req.sess.user.id, now: nowIso() });
  });
  // HR and Admin: the live board — open orders, done today, the office boys and the set-up notes
  api.get("/api/pantry/live", (req, res) => {
    if (!LIVE_ROLES.includes(req.sess.user.role)) throw forbidden();
    const open = listOrders(db, ["o.status IN ('new','accepted','on_way')"], [], "o.created_at ASC", 200);
    const today = db.prepare("SELECT date('now','+4 hours') d").get().d;
    const done = listOrders(db, ["o.status IN ('delivered','unavailable','cancelled')", "date(o.created_at,'+4 hours')=?"], [today], "coalesce(o.delivered_at,o.unavailable_at,o.cancelled_at) DESC", 50);
    const boys = db.prepare(`SELECT u.id, u.username, e.id employee_id, e.emp_no, e.name_ar, e.name_en,
        (SELECT count(*) FROM pantry_orders o WHERE o.accepted_by=u.id AND o.status IN ('accepted','on_way')) holding,
        (SELECT count(*) FROM pantry_orders o WHERE o.accepted_by=u.id AND o.status='delivered' AND date(o.created_at,'+4 hours')=?) delivered
      FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.role='pantry' AND u.active=1 ORDER BY e.emp_no, u.username`).all(today);
    send(req, res, 200, { open, done, boys, report: (getSetting(db, "pantry_staff_report", null) || []).filter((n) => n.code === "no_hr_manager" || !(n.emp_no && db.prepare( // a note goes once it is sorted out
      "SELECT 1 FROM users u JOIN employees e ON e.id=u.employee_id WHERE e.emp_no=? AND u.role='pantry' AND u.active=1").get(n.emp_no))), now: nowIso() });
  });
  // a step: accept (the first one wins), on the way, delivered (only who took it), not available (with a reason)
  const STEP = { accept: ["new", "accepted", "accepted_at"], on_way: ["accepted", "on_way", "on_way_at"], delivered: ["on_way", "delivered", "delivered_at"] };
  api.post("/api/pantry/orders/:id/:step", async (req, res) => {
    const step = req.params.step;
    if (!STEP[step] && step !== "unavailable") throw new HttpError(404, "not_found", "Unknown step");
    boy(req);
    const o = orderView(db, Number(req.params.id)); if (!o) throw new HttpError(404, "not_found", "No such order");
    const me = req.sess.user.id, now = nowIso();
    if (step === "unavailable") {
      const reason = String((await readJson(req)).reason || "").trim().slice(0, 300); if (!reason) throw bad("Say why", "reason");
      if (!["new", "accepted", "on_way"].includes(o.status) || (o.accepted_by && o.accepted_by !== me)) throw new HttpError(409, "taken", "This order is no longer yours to change");
      db.prepare("UPDATE pantry_orders SET status='unavailable', unavailable_at=?, unavailable_reason=?, accepted_by=coalesce(accepted_by,?) WHERE id=?").run(now, reason, me, o.id);
    } else {
      const [from, to, col] = STEP[step];
      const r = step === "accept"
        ? db.prepare(`UPDATE pantry_orders SET status='accepted', accepted_at=?, accepted_by=? WHERE id=? AND status='new'`).run(now, me, o.id)
        : db.prepare(`UPDATE pantry_orders SET status=?, ${col}=? WHERE id=? AND status=? AND accepted_by=?`).run(to, now, o.id, from, me);
      if (!r.changes) {
        const cur = orderView(db, o.id);
        throw Object.assign(new HttpError(409, "taken", cur.accepted_by && cur.accepted_by !== me ? `Already taken by ${cur.taker_en || cur.taker_ar || cur.taker_username}` : "This order has moved on"), { extra: { order: cur } });
      }
    }
    const after = orderView(db, o.id);
    audit(db, me, `pantry.${step}`, "pantry_order", o.id, { status: o.status }, { status: after.status });
    const T = { accept: ["✅ تم استلام طلبك", "✅ Your order was accepted"], on_way: ["🚶 طلبك في الطريق", "🚶 Your order is on the way"], delivered: ["☕ تم توصيل طلبك", "☕ Your order was delivered"],
      unavailable: ["⚠️ طلبك غير متوفر", "⚠️ Your order is not available"] }[step];
    const by = { ar: after.taker_ar || after.taker_en || after.taker_username || "", en: after.taker_en || after.taker_ar || after.taker_username || "" };
    notify(ctx, [o.user_id], { title_ar: T[0], title_en: T[1], body_ar: `${summaryOf(after, "ar")}${by.ar ? ` — ${by.ar}` : ""}${step === "unavailable" ? ` — ${after.unavailable_reason}` : ""}`,
      body_en: `${summaryOf(after, "en")}${by.en ? ` — ${by.en}` : ""}${step === "unavailable" ? ` — ${after.unavailable_reason}` : ""}`, link: "#/pantry", inAppOnly: step !== "unavailable" });
    send(req, res, 200, { order: after });
  });

  // ---------------------------------------------------------------- reports
  api.get("/api/pantry/report", (req, res) => {
    if (!mayReport(req.sess)) throw forbidden();
    const from = req.query.get("from"), to = req.query.get("to");
    if (!iso(from) || !iso(to) || from > to) throw bad("Choose the period");
    send(req, res, 200, pantryReport(db, from, to));
  });
  // a box's list: orders in the period, narrowed by department, person, item, office boy, hour, weekday, meeting or status
  api.get("/api/pantry/orders", (req, res) => {
    if (!mayReport(req.sess)) throw forbidden();
    const q = req.query, from = q.get("from"), to = q.get("to");
    if (!iso(from) || !iso(to)) throw bad("Choose the period");
    const where = ["date(o.created_at,'+4 hours') BETWEEN ? AND ?"], args = [from, to];
    if (q.get("dept")) { if (q.get("dept") === "none") where.push("e.department_id IS NULL"); else { where.push("e.department_id=?"); args.push(Number(q.get("dept"))); } }
    if (q.get("employee")) { where.push("o.employee_id=?"); args.push(Number(q.get("employee"))); }
    if (q.get("boy")) { where.push("o.accepted_by=?"); args.push(Number(q.get("boy"))); }
    if (q.get("item")) { where.push("o.id IN (SELECT order_id FROM pantry_order_items WHERE coalesce(item_id,-1)=?)"); args.push(Number(q.get("item"))); }
    if (q.get("hour")) { where.push("CAST(strftime('%H', o.created_at, '+4 hours') AS INTEGER)=?"); args.push(Number(q.get("hour"))); }
    if (q.get("weekday")) { where.push("CAST(strftime('%w', o.created_at, '+4 hours') AS INTEGER)=?"); args.push(Number(q.get("weekday"))); }
    if (q.get("meeting") === "1") where.push("o.for_meeting=1");
    if (q.get("status")) { where.push("o.status=?"); args.push(q.get("status")); }
    send(req, res, 200, { items: listOrders(db, where, args, "o.created_at DESC", 2000), targets: speedTargets(db), now: nowIso() });
  });
  // the office boy's work, for his HR file (and him)
  api.get("/api/pantry/work/:employeeId", (req, res) => {
    const emp = Number(req.params.employeeId);
    const own = req.sess.employee && req.sess.employee.id === emp;
    if (!own && !["hr", "admin", "ceo", "chairman"].includes(req.sess.user.role)) throw forbidden();
    const u = db.prepare("SELECT id FROM users WHERE employee_id=? AND role='pantry'").get(emp);
    if (!u) return send(req, res, 200, { pantry: false });
    const month = String(req.query.get("month") || "").match(/^\d{4}-\d{2}$/) ? req.query.get("month") : null;
    const m = month || db.prepare("SELECT strftime('%Y-%m','now','+4 hours') m").get().m;
    send(req, res, 200, { pantry: true, month: m, ...boyStats(db, u.id, `${m}-01`, `${m}-31`) });
  });

  // Reports › Response & speed: the report, the targets and the "not accepted in time" alert
  registerPantrySpeed(api, ctx, mayReport);

  // dev only, once: the office boys NAMA-027 and NAMA-028, in a Pantry department under the HR Manager
  if (envName(ctx.appEnv) === "dev" && !getSetting(db, "pantry_staff_done", false)) {
    try { const r = seedPantryStaff(ctx); console.log(`pantry: office boys set up — ${JSON.stringify(r.notes)}`); }
    catch (e) { console.error("pantry: office boys set-up failed", e.message); }
  }
  // the evening summary to HR and Admin (Admin's switch)
  if (ctx.env.NO_JOBS !== "1") {
    let sent = null;
    const tick = () => {
      try {
        const now = new Date(Date.now() + 4 * 36e5), day = now.toISOString().slice(0, 10), hm = now.toISOString().slice(11, 16);
        if (sent === day || hm < (ctx.env.PANTRY_SUMMARY_TIME || "18:00") || getSetting(db, "pantry_daily_email", false) !== true) return;
        sent = day; dailySummary(ctx, day);
      } catch (e) { console.error("pantry summary failed:", e.message); }
    };
    ctx.timers.push(setInterval(tick, 5 * 60e3).unref());
  }
}

/** Orders handled by an office boy between two days: count, minutes to accept and to deliver (averages), rating. */
export function boyStats(db, userId, from, to) {
  const rows = db.prepare(`SELECT * FROM pantry_orders WHERE accepted_by=? AND date(created_at,'+4 hours') BETWEEN ? AND ?`).all(userId, from, to);
  const avg = (xs) => { const v = xs.filter((x) => x !== null); return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null; };
  const delivered = rows.filter((o) => o.status === "delivered"), rated = delivered.filter((o) => o.rating);
  return { handled: rows.length, delivered: delivered.length, unavailable: rows.filter((o) => o.status === "unavailable").length,
    avgAccept: avg(rows.map((o) => mins(o.created_at, o.accepted_at))), avgDeliver: avg(delivered.map((o) => mins(o.created_at, o.delivered_at))),
    rating: rated.length ? Math.round((rated.reduce((a, o) => a + o.rating, 0) / rated.length) * 10) / 10 : null, ratings: rated.length };
}

/** Everything the report page shows for a period (dates in Muscat). */
export function pantryReport(db, from, to) {
  const W = "date(o.created_at,'+4 hours') BETWEEN ? AND ?", A = [from, to];
  const all = db.prepare(`SELECT o.*, e.department_id FROM pantry_orders o JOIN employees e ON e.id=o.employee_id WHERE ${W}`).all(...A);
  const items = db.prepare(`SELECT i.* FROM pantry_order_items i JOIN pantry_orders o ON o.id=i.order_id WHERE ${W} AND o.status<>'cancelled'`).all(...A);
  const by = (sql) => db.prepare(sql).all(...A);
  return {
    from, to,
    total: { orders: all.length, items: items.reduce((a, i) => a + i.qty, 0), delivered: all.filter((o) => o.status === "delivered").length,
      cancelled: all.filter((o) => o.status === "cancelled").length, unavailable: all.filter((o) => o.status === "unavailable").length,
      open: all.filter((o) => ["new", "accepted", "on_way"].includes(o.status)).length, meeting: all.filter((o) => o.for_meeting).length,
      guests: all.reduce((a, o) => a + (o.guests || 0), 0), rating: (() => { const r = all.filter((o) => o.rating); return r.length ? Math.round(r.reduce((a, o) => a + o.rating, 0) / r.length * 10) / 10 : null; })() },
    departments: by(`SELECT e.department_id id, d.name_ar, d.name_en, count(*) orders FROM pantry_orders o JOIN employees e ON e.id=o.employee_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE ${W} GROUP BY e.department_id ORDER BY orders DESC`),
    staff: by(`SELECT e.id, e.emp_no, e.name_ar, e.name_en, count(*) orders FROM pantry_orders o JOIN employees e ON e.id=o.employee_id WHERE ${W} GROUP BY e.id ORDER BY orders DESC, e.emp_no LIMIT 15`),
    items: by(`SELECT i.item_id id, max(i.name_ar) name_ar, max(i.name_en) name_en, sum(i.qty) qty, count(DISTINCT o.id) orders FROM pantry_order_items i JOIN pantry_orders o ON o.id=i.order_id
      WHERE ${W} AND o.status<>'cancelled' GROUP BY i.item_id ORDER BY qty DESC`),
    boys: db.prepare(`SELECT u.id, u.username, e.name_ar, e.name_en FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.role='pantry' OR u.id IN (SELECT accepted_by FROM pantry_orders o WHERE ${W})`).all(...A)
      .map((u) => ({ ...u, ...boyStats(db, u.id, from, to) })),
    hours: by(`SELECT CAST(strftime('%H', o.created_at, '+4 hours') AS INTEGER) hour, count(*) orders FROM pantry_orders o WHERE ${W} GROUP BY hour ORDER BY hour`),
    weekdays: by(`SELECT CAST(strftime('%w', o.created_at, '+4 hours') AS INTEGER) weekday, count(*) orders FROM pantry_orders o WHERE ${W} GROUP BY weekday ORDER BY weekday`),
  };
}

function dailySummary(ctx, day) {
  const { db } = ctx, R = pantryReport(db, day, day);
  if (!R.total.orders) return;
  const ids = db.prepare("SELECT id FROM users WHERE role IN ('hr','admin') AND active=1").all().map((u) => u.id);
  const busy = [...R.hours].sort((a, b) => b.orders - a.orders)[0];
  const boys = R.boys.filter((b) => b.handled).map((b) => [b.name_ar || b.username, b.name_en || b.username, b.handled, b.avgDeliver]);
  const depts = R.departments.slice(0, 5).map((d) => [d.name_ar || d.name_en || "—", d.name_en || d.name_ar || "—", d.orders]);
  notify(ctx, ids, {
    title_ar: `ملخص الضيافة ليوم ${day}`, title_en: `Hospitality summary for ${day}`,
    body_ar: `${R.total.orders} طلب، ${R.total.items} صنف، تم توصيل ${R.total.delivered}، اجتماعات ${R.total.meeting}. الأقسام: ${depts.map((d) => `${d[0]} ${d[2]}`).join("، ")}. موظفو الضيافة: ${boys.map((b) => `${b[0]} ${b[2]}${b[3] !== null ? ` (${b[3]} د)` : ""}`).join("، ")}.${busy ? ` أكثر ساعة: ${busy.hour}:00.` : ""}`,
    body_en: `${R.total.orders} orders, ${R.total.items} items, ${R.total.delivered} delivered, ${R.total.meeting} for meetings. Departments: ${depts.map((d) => `${d[1]} ${d[2]}`).join(", ")}. Hospitality staff: ${boys.map((b) => `${b[1]} ${b[2]}${b[3] !== null ? ` (${b[3]} min)` : ""}`).join(", ")}.${busy ? ` Busiest hour: ${busy.hour}:00.` : ""}`,
    link: "#/pantry/reports",
  });
}

/** Once: put the office boys (NAMA-027, NAMA-028) in a Pantry department under the HR Manager, with her as their direct
 * manager, and switch their staff accounts to the Office boy role (same username and password). Never creates an account
 * and never changes a higher role: those are noted for HR. Every change is in the activity log. */
export function seedPantryStaff(ctx, empNos = ["NAMA-027", "NAMA-028"]) {
  const { db } = ctx, now = nowIso(), notes = [], reroute = [];
  const hrm = findPerson(db, "nibras");
  if (!hrm) notes.push({ code: "no_hr_manager" });
  tx(db, () => {
    let d = db.prepare("SELECT * FROM departments WHERE lower(coalesce(name_en,'')) IN ('pantry','hospitality') OR name_ar IN ('البانتري','الضيافة') ORDER BY active DESC, id LIMIT 1").get();
    if (!d) {
      const r = db.prepare("INSERT INTO departments(name_ar,name_en,active) VALUES('الضيافة','Hospitality',1)").run();
      d = db.prepare("SELECT * FROM departments WHERE id=?").get(r.lastInsertRowid);
      audit(db, null, "department.create", "department", d.id, null, { name_en: "Hospitality", name_ar: "الضيافة" });
    }
    if (hrm && d.parent_employee_id !== hrm) {
      db.prepare("UPDATE departments SET parent_employee_id=?, active=1 WHERE id=?").run(hrm, d.id);
      audit(db, null, "department.update", "department", d.id, { parent_employee_id: d.parent_employee_id }, { parent_employee_id: hrm });
    }
    for (const no of empNos) {
      const e = db.prepare("SELECT id, department_id, manager_employee_id FROM employees WHERE emp_no=? AND status IN ('active','on_leave')").get(no);
      if (!e) { notes.push({ code: "not_found", emp_no: no }); continue; }
      const after = { department_id: d.id, ...(hrm && hrm !== e.id ? { manager_employee_id: hrm } : {}) };
      const cols = Object.keys(after).filter((c) => after[c] !== e[c]);
      if (cols.length) {
        db.prepare(`UPDATE employees SET ${cols.map((c) => `${c}=?`).join(",")},updated_at=? WHERE id=?`).run(...cols.map((c) => after[c]), now, e.id);
        audit(db, null, "employee.update", "employee", e.id, Object.fromEntries(cols.map((c) => [c, e[c]])), Object.fromEntries(cols.map((c) => [c, after[c]])));
        if (cols.includes("manager_employee_id")) reroute.push(e.id);
      }
      const users = db.prepare("SELECT id, role FROM users WHERE employee_id=? AND active=1").all(e.id);
      if (!users.length) { notes.push({ code: "no_account", emp_no: no }); continue; }
      for (const u of users) {
        if (u.role === "pantry") continue;
        if (u.role !== "staff") { notes.push({ code: "other_role", emp_no: no, role: u.role }); continue; }
        db.prepare("UPDATE users SET role='pantry' WHERE id=?").run(u.id);
        audit(db, null, "user.update", "user", u.id, { role: u.role }, { role: "pantry" });
        notes.push({ code: "switched", emp_no: no });
      }
    }
    setSetting(db, "pantry_staff_report", notes.filter((n) => n.code !== "switched"));
    setSetting(db, "pantry_staff_done", true);
  });
  for (const id of reroute) rerouteFor(ctx, id); // their waiting requests go to the HR Manager
  return { notes, department: true };
}
