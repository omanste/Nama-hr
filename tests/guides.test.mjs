// User guides: each role sees its guides (HR, the CEO, the Chairman and Admin see all four); another role's guide is
// refused; a guide's content can't change without a new version (the hash); a new version rings the bell for exactly
// the people who read it (the first launch: once each). Made-up people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { loadGuides, contentHash, announceGuides, GUIDE_IDS } from "../server/guides.mjs";

let t, admin, P = {};
before(async () => {
  t = await boot({ FAKE_TODAY: "2026-11-29" });
  admin = await adminClient(t.base);
  const mk = (no, en, role, extra = {}) => makePerson(t.base, admin, { emp_no: no, name_ar: en, name_en: en, join_date: "2022-01-01", ...extra }, role);
  P.hr = await mk("NAMA-701", "HR One", "hr");
  P.ceo = await mk("NAMA-702", "Chief", "ceo");
  P.chair = await mk("NAMA-703", "Chair", "chairman");
  P.mgr = await mk("NAMA-704", "Manager Role", "manager");
  P.lead = await mk("NAMA-705", "Team Lead", "staff"); // manages someone, but a staff account
  P.staff = await mk("NAMA-706", "Plain Staff", "staff", { manager_employee_id: P.lead.emp.id });
  P.boy = await mk("NAMA-707", "Office Boy", "pantry");
  P.acc = await mk("NAMA-708", "Accounts", "accounts");
});
after(async () => { await t.close(); });
const ids = async (p) => (await p.c.get("/api/guides")).data.items.map((g) => g.id).sort();

test("each role sees its guides; HR, the CEO, the Chairman and Admin see all", async () => {
  const all = [...GUIDE_IDS].sort();
  assert.deepEqual(await ids(P.staff), ["staff"]);
  assert.deepEqual(await ids(P.boy), ["pantry", "staff"]);
  assert.deepEqual(await ids(P.mgr), ["manager", "staff"]);
  assert.deepEqual(await ids(P.lead), ["manager", "staff"], "someone's direct manager gets the manager guide");
  assert.deepEqual(await ids(P.acc), ["staff"]);
  for (const p of [P.hr, P.ceo, P.chair]) assert.deepEqual(await ids(p), all);
  assert.deepEqual((await admin.get("/api/guides")).data.items.map((g) => g.id).sort(), all);
  const one = (await P.staff.c.get("/api/guides")).data.items[0];
  assert.ok(one.version && /^\d{4}-\d{2}-\d{2}$/.test(one.updated) && one.whatsNew.length && one.steps > 10 && one.title.ar && one.title.en);
});

test("a guide opens for its readers only", async () => {
  const g = (await P.boy.c.get("/api/guides/pantry")).data.guide;
  assert.equal(g.id, "pantry"); assert.ok(g.parts.length === 2 && g.parts[0].steps[0].title.en);
  assert.equal((await P.staff.c.get("/api/guides/pantry")).status, 403);
  assert.equal((await P.staff.c.get("/api/guides/hr")).status, 403);
  assert.equal((await P.mgr.c.get("/api/guides/hr")).status, 403);
  assert.equal((await P.hr.c.get("/api/guides/manager")).status, 200);
  assert.equal((await P.staff.c.get("/api/guides/nope")).status, 404);
});

test("every guide is complete in both languages, and its hash matches (else: npm run guide:bump)", () => {
  const guides = loadGuides();
  assert.deepEqual(guides.map((g) => g.id), GUIDE_IDS);
  for (const g of guides) {
    assert.equal(g.hash, contentHash(g), `Guide "${g.id}" changed — run: npm run guide:bump ${g.id} "What changed | ما الذي تغيّر"`);
    assert.match(g.version, /^\d+\.\d+$/); assert.match(g.updated, /^\d{4}-\d{2}-\d{2}$/);
    const both = (o, where) => assert.ok(o && o.ar && o.en, `${g.id}: ${where} needs Arabic and English`);
    both(g.title, "title"); both(g.sub, "sub"); g.whatsNew.forEach((w, i) => both(w, `what's new ${i + 1}`));
    for (const s of [...g.intro, ...g.parts.flatMap((p) => p.steps)]) {
      both(s.title, "a step title");
      for (const b of s.blocks) {
        if (b.text) both(b.text, `${s.title.en}: text`);
        if (b.items) assert.equal(b.items.ar.length, b.items.en.length, `${g.id} / ${s.title.en}: the same number of buttons in both languages`);
      }
    }
  }
});

test("the bell: once each on the first launch; then only the readers of a guide whose version moved; nothing when nothing moved", () => {
  const ctx = t.app.ctx, db = t.db;
  const count = (p) => db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND link LIKE '#/hr-updates/guides%'").get(p.user.id).n;
  db.prepare("DELETE FROM settings WHERE key='guide_versions'").run();
  db.prepare("DELETE FROM notifications WHERE link LIKE '#/hr-updates/guides%'").run();
  const guides = loadGuides();
  announceGuides(ctx, guides);
  for (const p of Object.values(P)) assert.equal(count(p), 1, "one each: the guides are here");
  assert.equal(announceGuides(ctx, guides).length, 0, "a restart with no change: nothing");
  const next = (v) => { const [a, b] = v.split(".").map(Number); return `${a}.${b + 1}`; }; // one past the current version, whatever it is
  const pv = next(guides.find((g) => g.id === "pantry").version);
  const bumped = guides.map((g) => (g.id === "pantry" ? { ...g, version: pv, whatsNew: [{ ar: "جديد", en: "New" }] } : g));
  const sent = announceGuides(ctx, bumped);
  const got = new Set(sent.map((x) => x.user));
  for (const p of [P.boy, P.hr, P.ceo, P.chair]) assert.ok(got.has(p.user.id), "pantry readers are told");
  for (const p of [P.staff, P.mgr, P.lead, P.acc]) assert.ok(!got.has(p.user.id), "the others aren't");
  const n = db.prepare("SELECT title_en, link FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 1").get(P.boy.user.id);
  assert.equal(n.title_en, `📘 Your guide was updated: Pantry guide (v${pv})`); assert.equal(n.link, "#/hr-updates/guides/pantry");
});
