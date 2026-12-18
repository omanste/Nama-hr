// Speed and System health (performance stage 2): the prepared-statement cache, the log housekeeping (sign-in and message
// logs 1 year, audit log kept in full, pre-update copies 30 days), Admin › System health, Brotli for static files, every
// start-up module preloaded, one language file per page.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { cachePrepared, STMT_CACHE_MAX } from "../server/db.mjs";
import { runLogRetention, createHealth } from "../server/health.mjs";
import { makeStatic, startupModules } from "../server/http.mjs";

let t, admin, hr;
before(async () => {
  t = await boot();
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "PH1", name_ar: "موارد", name_en: "HR Person", join_date: "2020-01-01" }, "hr");
});
after(async () => { await t.close(); });

test("prepared statements: the same SQL gives the same statement; the restore's attached schema is never kept; still right after a table change", () => {
  const db = cachePrepared(new DatabaseSync(":memory:"));
  db.exec("CREATE TABLE x(a INTEGER)");
  const s1 = db.prepare("SELECT count(*) n FROM x"), s2 = db.prepare("SELECT count(*) n FROM x");
  assert.equal(s1, s2);
  db.exec("ATTACH ':memory:' AS b; CREATE TABLE b.y(a)");
  assert.notEqual(db.prepare("SELECT * FROM b.y"), db.prepare("SELECT * FROM b.y"), "SQL on the attached copy is not cached (it is detached after)");
  db.exec("DETACH b");
  db.prepare("INSERT INTO x(a) VALUES(1)").run();
  db.exec("ALTER TABLE x ADD COLUMN c TEXT DEFAULT 'z'");
  assert.deepEqual({ ...db.prepare("SELECT * FROM x").get() }, { a: 1, c: "z" });
  assert.equal(db.prepare("SELECT count(*) n FROM x").get().n, 1);
  for (let i = 0; i < STMT_CACHE_MAX + 50; i++) db.prepare(`SELECT ${i} v`);
  assert.ok(db.__stmtCache.size <= STMT_CACHE_MAX, "the cache has a size limit");
  db.close();
});

test("housekeeping: sign-in and message logs older than a year go, the audit log stays in full, pre-update copies after 30 days (the newest stays)", () => {
  const { db } = t;
  const today = "2026-12-18", old = "2025-12-17T08:00:00.000Z", keep = "2025-12-19T08:00:00.000Z";
  db.prepare("INSERT INTO login_log(user_id,employee_id,at,ip,user_agent) VALUES(1,NULL,?,'x','old'),(1,NULL,?,'x','keep')").run(old, keep);
  db.prepare("INSERT INTO message_log(at,type,channel,to_addr,ok,title) VALUES(?,'t','email','a@example.com',1,'old'),(?,'t','email','a@example.com',1,'keep')").run(old, keep);
  db.prepare("INSERT INTO audit_log(at,actor_user_id,action) VALUES(?,NULL,'very.old')").run("2019-01-01T00:00:00.000Z");
  const dir = path.join(t.dataDir, "backups"); fs.mkdirSync(dir, { recursive: true });
  const day = 864e5, now = Date.parse(today + "T00:00:00Z");
  const copies = { "before-migration-1-a.db": now - 60 * day, "before-migration-2-b.db": now - 40 * day, "before-migration-3-c.db": now - 10 * day };
  for (const [f, at] of Object.entries(copies)) { fs.writeFileSync(path.join(dir, f), "x"); fs.utimesSync(path.join(dir, f), at / 1000, at / 1000); }
  const r = runLogRetention({ db, dataDir: t.dataDir }, today);
  assert.equal(r.logins >= 1 && r.messages >= 1, true);
  assert.equal(db.prepare("SELECT count(*) n FROM login_log WHERE user_agent='old'").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM login_log WHERE user_agent='keep'").get().n, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM message_log WHERE title='old'").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM message_log WHERE title='keep'").get().n, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM audit_log WHERE action='very.old'").get().n, 1, "the audit log is kept in full");
  const left = fs.readdirSync(dir).filter((f) => f.startsWith("before-migration-"));
  assert.deepEqual(left.sort(), ["before-migration-3-c.db"]);
  const line = db.prepare("SELECT after FROM audit_log WHERE action='logs.retention' ORDER BY id DESC").get();
  assert.ok(line, "one audit line with the counts"); assert.equal(JSON.parse(line.after).migration_copies, 2);
  // the newest copy stays even when it's old
  fs.utimesSync(path.join(dir, "before-migration-3-c.db"), (now - 90 * day) / 1000, (now - 90 * day) / 1000);
  runLogRetention({ db, dataDir: t.dataDir }, today);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith("before-migration-")), ["before-migration-3-c.db"]);
});

test("System health: Admin only; route timings by pattern; jobs and their errors kept", async () => {
  assert.equal((await hr.c.get("/api/admin/health")).status, 403);
  await admin.get(`/api/employees/${hr.emp.id}`); await admin.get(`/api/employees/${hr.emp.id}`);
  t.app.ctx.health.job("test_job", () => { throw new Error("boom"); });
  await t.app.ctx.health.job("test_async", async () => 1);
  const r = await admin.get("/api/admin/health");
  assert.equal(r.status, 200);
  const R = r.data;
  for (const k of ["server", "database", "disk", "backups", "jobs", "routes", "slowest", "hours", "totals"]) assert.ok(k in R, k);
  assert.ok(R.server.uptime_s >= 0 && R.server.node.startsWith("v"));
  assert.ok(R.database.bytes > 0 && "audit_log" in R.database.tables);
  const row = R.routes.find((x) => x.route === "GET /api/employees/:id");
  assert.ok(row && row.calls >= 2, "timed under the route pattern, not the id");
  assert.ok(!R.routes.some((x) => /\/api\/employees\/\d/.test(x.route)));
  const j = R.jobs.find((x) => x.name === "test_job");
  assert.equal(j.ok, false); assert.equal(j.last_error, "boom"); assert.equal(j.errors, 1);
  assert.equal(R.jobs.find((x) => x.name === "test_async").ok, true);
  // kept in the database (survives a deploy) and old hours removed
  t.app.ctx.health.flush();
  assert.ok(t.db.prepare("SELECT sum(n) n FROM health_hourly WHERE route='GET /api/employees/:id'").get().n >= 2);
  t.db.prepare("INSERT INTO health_hourly(hour,route,n,total_ms,max_ms) VALUES('2020-01-01T00','GET /x',1,1,1)").run();
  t.app.ctx.health.flush();
  assert.equal(t.db.prepare("SELECT count(*) n FROM health_hourly WHERE hour='2020-01-01T00'").get().n, 0);
  assert.ok(t.db.prepare("SELECT value FROM settings WHERE key='jobs_status'").get(), "job status is saved");
  // a job that throws doesn't throw out of job()
  const h = createHealth({ db: t.db });
  assert.equal(h.job("x", () => { throw new Error("no"); }), undefined);
});

test("static files: Brotli when the browser takes it, gzip otherwise; index.html preloads every start-up module and the texts come per language", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nama-static-"));
  try {
    fs.mkdirSync(path.join(dir, "js"));
    const big = "// " + "x".repeat(3000) + "\n";
    fs.writeFileSync(path.join(dir, "index.html"), '<html><head></head><body><script type="module" src="/js/app.js"></script></body></html>');
    fs.writeFileSync(path.join(dir, "js", "app.js"), big + 'import { a } from "./a.js";\nimport "./b.js";\nconst p = () => import("./later.js");\n');
    fs.writeFileSync(path.join(dir, "js", "a.js"), big + 'export { c as a } from "./c.js";\n');
    fs.writeFileSync(path.join(dir, "js", "b.js"), big); fs.writeFileSync(path.join(dir, "js", "c.js"), big); fs.writeFileSync(path.join(dir, "js", "later.js"), big);
    fs.writeFileSync(path.join(dir, "js", "i18n-dict.js"), 'export const D = {\n  hi: ["مرحبا", "Hello"],\n  bye: ["مع السلامة", "Bye"],\n};\n');
    const serve = makeStatic(dir);
    await serve.brReady();
    const get = (url, ae) => new Promise((ok) => {
      const res = { h: null, body: null, writeHead(code, h) { this.code = code; this.h = h; }, end(b) { this.body = b; ok(this); } };
      serve({ url, method: "GET", headers: ae ? { "accept-encoding": ae } : {} }, res);
    });
    const br = await get("/js/app.js", "gzip, deflate, br");
    assert.equal(br.h["Content-Encoding"], "br");
    assert.match(zlib.brotliDecompressSync(br.body).toString(), /from "\.\/a\.js\?v=/);
    assert.equal((await get("/js/app.js", "gzip")).h["Content-Encoding"], "gzip");
    assert.equal((await get("/js/app.js")).h["Content-Encoding"], undefined);
    const html = (await get("/index.html")).body.toString();
    for (const m of ["app", "a", "b", "c"]) assert.match(html, new RegExp(`<link rel="modulepreload" href="/js/${m}\\.js\\?v=`), m);
    assert.ok(!/later\.js/.test(html), "a page loaded later isn't preloaded");
    const ar = (await get("/js/i18n-dict.ar.js")).body.toString(), en = (await get("/js/i18n-dict.en.js")).body.toString();
    assert.match(ar, /"hi":"مرحبا"/); assert.ok(!/Hello/.test(ar));
    assert.match(en, /"hi":"Hello"/); assert.ok(!/مرحبا/.test(en));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the real app: every start-up module is preloaded; each language file holds every key of the dictionary", async () => {
  const html = await (await fetch(t.base + "/")).text();
  const root = new URL("../public", import.meta.url).pathname;
  const raw = new Map();
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? walk(path.join(d, x.name)) : [path.join(d, x.name)]));
  for (const f of walk(root)) raw.set("/" + path.relative(root, f).split(path.sep).join("/"), fs.readFileSync(f));
  const mods = startupModules(raw);
  assert.ok(mods.includes("/js/i18n.js") && mods.includes("/js/api.js") && mods.length >= 10);
  for (const m of mods) assert.ok(html.includes(`<link rel="modulepreload" href="${m}?v=`), m);
  assert.ok(!mods.includes("/js/pages/profile.js"), "the profile page is not part of start-up (home loads it when needed)");
  const { D } = await import("../public/js/i18n-dict.js");
  for (const l of ["ar", "en"]) {
    const src = await (await fetch(`${t.base}/js/i18n-dict.${l}.js`)).text();
    const S = JSON.parse(src.slice(src.indexOf("{"), src.lastIndexOf("}") + 1));
    assert.deepEqual(Object.keys(S).sort(), Object.keys(D).sort(), l);
    assert.equal(S.app_name, D.app_name[l === "ar" ? 0 : 1]);
  }
});
