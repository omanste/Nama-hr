/* Admin › System health: how the server is doing, for the System Admin only.
 * - Response times: every API call is counted by its route pattern ("GET /api/employees/:id") in hourly buckets in
 *   memory, written to health_hourly every 5 minutes (so a deploy loses at most 5 minutes) and kept 7 days.
 * - Background jobs: each scheduled job runs through job(name, fn), which keeps its last run, how long it took and its
 *   last error (setting "jobs_status", written with the timings, not on every run).
 * - Log housekeeping (daily): sign-in log and message log kept 1 year, the audit log kept in full (the owner's decision,
 *   18/12/2026), the copies taken before a database update kept 30 days (the newest always kept). */
import fs from "node:fs";
import path from "node:path";
import { getSetting, setSetting } from "./db.mjs";
import { send, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";

export const SLOW_MS = 500; // a call slower than this is counted as slow
export const KEEP_DAYS = 7; // hourly timings
export const LOG_KEEP_DAYS = 365; // sign-in log and message log
export const MIGRATION_COPY_DAYS = 30; // backups/before-migration-*.db

const hourOf = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 13); // "2026-12-18T10" (UTC)

export function createHealth(ctx) {
  const { db } = ctx;
  const buckets = new Map(); // "hour\troute" → { n, total, max, slow, errors }
  let jobs = {};
  try { jobs = getSetting(db, "jobs_status", {}) || {}; } catch { jobs = {}; }
  let jobsDirty = false;
  const startedAt = Date.now();

  function record(route, ms, status) {
    const k = hourOf() + "\t" + route;
    let b = buckets.get(k);
    if (!b) buckets.set(k, (b = { n: 0, total: 0, max: 0, slow: 0, errors: 0 }));
    b.n++; b.total += ms; if (ms > b.max) b.max = ms;
    if (ms >= SLOW_MS) b.slow++;
    if (status >= 500) b.errors++;
  }

  function flush() {
    if (buckets.size) {
      const up = db.prepare(`INSERT INTO health_hourly(hour,route,n,total_ms,max_ms,slow,errors) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(hour,route) DO UPDATE SET n=n+excluded.n, total_ms=total_ms+excluded.total_ms, max_ms=max(max_ms,excluded.max_ms),
        slow=slow+excluded.slow, errors=errors+excluded.errors`);
      const rows = [...buckets]; buckets.clear();
      db.exec("BEGIN");
      try { for (const [k, b] of rows) { const [h, r] = k.split("\t"); up.run(h, r, b.n, Math.round(b.total * 10) / 10, Math.round(b.max * 10) / 10, b.slow, b.errors); } db.exec("COMMIT"); }
      catch (e) { try { db.exec("ROLLBACK"); } catch {} throw e; }
    }
    db.prepare("DELETE FROM health_hourly WHERE hour<?").run(hourOf(Date.now() - KEEP_DAYS * 864e5));
    if (jobsDirty) { jobsDirty = false; setSetting(db, "jobs_status", jobs); }
  }

  /** Run a scheduled job and keep how it went. Works for plain and async jobs; never throws (the error is kept and logged). */
  function job(name, fn) {
    const t0 = Date.now();
    const done = (err) => {
      const j = jobs[name] || (jobs[name] = { runs: 0, errors: 0 });
      j.last_at = new Date(t0).toISOString(); j.ms = Date.now() - t0; j.runs++; j.ok = !err;
      if (err) { j.errors++; j.last_error = String(err.message || err).slice(0, 300); j.last_error_at = j.last_at; console.error(`${name} failed:`, err.message || err); }
      jobsDirty = true;
    };
    try {
      const out = fn();
      if (out && typeof out.then === "function") return out.then((v) => { done(null); return v; }, (e) => { done(e); });
      done(null); return out;
    } catch (e) { done(e); return undefined; }
  }

  return { record, flush, job, jobs: () => jobs, startedAt, pending: () => buckets.size };
}

/** Delete sign-in and message log rows older than a year, and old copies taken before database updates (the newest stays).
 * The audit log is kept in full. One audit line with the counts when anything was removed. */
export function runLogRetention(ctx, today) {
  const { db } = ctx;
  const cutoff = new Date(Date.parse(today + "T00:00:00Z") - LOG_KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  const logins = db.prepare("DELETE FROM login_log WHERE at<?").run(cutoff).changes;
  const messages = db.prepare("DELETE FROM message_log WHERE at<?").run(cutoff).changes;
  const copies = [];
  const dir = path.join(ctx.dataDir, "backups");
  try {
    const old = Date.parse(today + "T00:00:00Z") - MIGRATION_COPY_DAYS * 864e5;
    const list = fs.readdirSync(dir).filter((f) => /^before-migration-.*\.db$/.test(f))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const x of list.slice(1)) if (x.t < old) { fs.rmSync(path.join(dir, x.f), { force: true }); copies.push(x.f); }
  } catch (e) { if (e.code !== "ENOENT") throw e; }
  const out = { logins, messages, migration_copies: copies.length };
  if (logins || messages || copies.length) audit(db, null, "logs.retention", "system", null, null, { ...out, before: cutoff, files: copies });
  return out;
}

function dbSize(ctx) {
  const { db } = ctx;
  const p = db.prepare("PRAGMA page_count").get().page_count * db.prepare("PRAGMA page_size").get().page_size;
  let wal = 0; try { wal = fs.statSync(path.join(ctx.dataDir, "hr.db-wal")).size; } catch {}
  return { bytes: p, wal_bytes: wal };
}

function disk(dir) {
  try { const s = fs.statfsSync(dir); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; }
}

function lastBackups(ctx) {
  const dir = path.join(ctx.dataDir, "backups");
  let nightly = null, copies = 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (/^before-migration-/.test(f)) { copies++; continue; }
      const m = /^hr-(\d{4}-\d{2}-\d{2})\.db$/.exec(f);
      if (m && (!nightly || m[1] > nightly.date)) nightly = { date: m[1], size: fs.statSync(path.join(dir, f)).size, at: fs.statSync(path.join(dir, f)).mtime.toISOString() };
    }
  } catch {}
  const hr = ctx.db.prepare("SELECT kind, type, at FROM hr_backups WHERE kind IN ('backup','auto') ORDER BY id DESC LIMIT 1").get() || null;
  return { nightly, hr: hr ? { ...hr } : null, migration_copies: copies };
}

const GROWING = ["audit_log", "login_log", "message_log", "notifications", "att_punches", "att_checkins", "att_locations", "files"];

export function healthReport(ctx) {
  const { db, health } = ctx;
  health.flush(); // the last minutes too
  const since = hourOf(Date.now() - 23 * 3600e3); // this hour and the 23 before it
  const rows = db.prepare("SELECT route, sum(n) n, sum(total_ms) total, max(max_ms) max, sum(slow) slow, sum(errors) errors FROM health_hourly WHERE hour>=? GROUP BY route").all(since)
    .map((r) => ({ route: r.route, calls: r.n, avg_ms: Math.round((r.total / r.n) * 10) / 10, max_ms: r.max, slow: r.slow, errors: r.errors }));
  const hours = db.prepare("SELECT hour, sum(n) n, sum(total_ms) total, sum(errors) errors FROM health_hourly WHERE hour>=? GROUP BY hour ORDER BY hour").all(since)
    .map((h) => ({ hour: h.hour + ":00:00Z", calls: h.n, avg_ms: Math.round((h.total / h.n) * 10) / 10, errors: h.errors }));
  const have = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
  const tables = Object.fromEntries(GROWING.filter((t) => have.has(t)).map((t) => [t, db.prepare(`SELECT count(*) n FROM ${t}`).get().n]));
  const mem = process.memoryUsage();
  const jobs = Object.entries(health.jobs()).map(([name, j]) => ({ name, ...j })).sort((a, b) => (a.name < b.name ? -1 : 1));
  return {
    at: new Date().toISOString(),
    server: { started_at: new Date(health.startedAt).toISOString(), uptime_s: Math.round(process.uptime()), node: process.version, env: ctx.appEnv, version: ctx.appVersion ? ctx.appVersion() : null,
      memory: { rss: mem.rss, heap_used: mem.heapUsed, heap_total: mem.heapTotal } },
    database: { ...dbSize(ctx), tables },
    disk: disk(ctx.dataDir),
    backups: lastBackups(ctx),
    jobs,
    routes: rows.sort((a, b) => b.calls - a.calls),
    slowest: [...rows].sort((a, b) => b.avg_ms - a.avg_ms).slice(0, 10),
    hours,
    totals: { calls: rows.reduce((s, r) => s + r.calls, 0), slow: rows.reduce((s, r) => s + r.slow, 0), errors: rows.reduce((s, r) => s + r.errors, 0) },
    slow_ms: SLOW_MS,
  };
}

export function registerHealth(api, ctx) {
  ctx.health = createHealth(ctx);
  ctx.timers.push(setInterval(() => { try { ctx.health.flush(); } catch (e) { console.error("health flush failed", e.message); } }, 5 * 60e3).unref());
  api.get("/api/admin/health", (req, res) => {
    if (!req.sess || req.sess.user.role !== "admin") throw new HttpError(403, "forbidden", "Only the System Admin can see System health");
    send(req, res, 200, healthReport(ctx));
  });
}
