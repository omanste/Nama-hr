/* Nama HR Portal — self-hosted server (no third-party services).
 * Designed by Eng. Hassan Al Riyami · تصميم م. حسن الريامي
 *
 * One Node.js process: JSON API under /api, static app from /public, SQLite in DATA_DIR/hr.db,
 * uploads in DATA_DIR/uploads, nightly backups in DATA_DIR/backups. Optional SMTP for e-mail.
 */
import { setFlexDefault } from "./shifts.mjs";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "./db.mjs";
import { router, makeStatic, send, fail, HttpError } from "./http.mjs";
/** Read and discard the rest of a request body (capped, with a time limit). */
const drain = (req, limit) => new Promise((resolve) => {
  let n = 0; const done = () => { clearTimeout(timer); resolve(); };
  const timer = setTimeout(done, 15000);
  req.on("data", (c) => { n += c.length; if (n > limit) { req.destroy(); done(); } });
  req.on("end", done); req.on("error", done); req.on("close", done);
  req.resume();
});
import { registerModules } from "./modules.mjs";
import { todayMuscat } from "./leave.mjs";
import { stopOcr } from "./idread.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function startServer({ dataDir, port = 3000, env = process.env } = {}) {
  const DATA = path.resolve(dataDir || env.DATA_DIR || path.join(ROOT, "data"));
  for (const d of ["", "uploads", "backups"]) fs.mkdirSync(path.join(DATA, d), { recursive: true });
  const db = openDb(DATA);
  const ctx = { db, env, dataDir: DATA, appEnv: env.APP_ENV || "production", timers: [] };
  // tests may pin "today" (APP_ENV=test only); everyone else uses the Muscat calendar date
  setFlexDefault(env.FLEX_DEFAULT !== "off");
  ctx.fakeToday = ctx.appEnv === "test" ? env.FAKE_TODAY || null : null;
  ctx.today = () => ctx.fakeToday || todayMuscat();
  // the time of day in Muscat, "HH:MM" (tests may pin it through ctx.fakeClock)
  ctx.clock = () => ctx.fakeClock || new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Muscat", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  const api = router();
  // pdf: whether LibreOffice (the contract PDFs) is installed — checked once at start
  let pdfOk = null;
  import("./docx.mjs").then((m) => m.pdfEngine()).then((x) => { pdfOk = !!x; }).catch(() => { pdfOk = false; });
  api.get("/api/health", (req, res) => send(req, res, 200, { ok: true, env: ctx.appEnv, version: ctx.appVersion ? ctx.appVersion() : null, pdf: pdfOk }));
  await registerModules(api, ctx);
  // once: phone numbers to the full international format, relationships to the list (after a full HR backup)
  try {
    const { convertOnce } = await import("./phone.mjs"), { backupFile } = await import("./hrbackup.mjs");
    const r = convertOnce(ctx, () => {
      const f = backupFile(ctx, { type: "full", photos: true, by: "system (before the phone conversion)" });
      const dir = path.join(DATA, "hr-backups"); fs.mkdirSync(dir, { recursive: true });
      const name = f.name.replace("nama-hr-full-", "nama-hr-before-phones-"); fs.writeFileSync(path.join(dir, name), f.body);
      db.prepare("INSERT INTO hr_backups(kind,type,sections,counts,env,file,by_user_id,at) VALUES('auto','full',?,?,?,?,NULL,?)").run(JSON.stringify(["settings", "staff", "attendance", "requests", "calendar", "documents"]), JSON.stringify(f.header.counts), ctx.appEnv, name, new Date().toISOString());
      return name;
    });
    if (r) console.log(`phone conversion: ${JSON.stringify({ phones: r.phones, relations: r.relations })}`);
    // relationships saved as words ("Brother") → their language-neutral key ("brother"), once
    const n = (await import("./phone.mjs")).relationKeysOnce(db);
    if (n) console.log(`relationship keys: ${n} records`);
  } catch (e) { console.error(`phone conversion: ${e.message}`); }
  // what changed in the HR portal: the changelog shipped with this build, for this environment (and this deploy)
  try {
    const { syncChangelog, registerUpdates } = await import("./updates.mjs");
    registerUpdates(api, ctx);
    const r = syncChangelog(ctx, { file: env.CHANGELOG_FILE || path.join(ROOT, "CHANGELOG-HR.md"), root: ROOT });
    if (r.added || r.stamped) console.log(`HR updates: ${r.added} new, ${r.stamped} recorded for ${r.env} (${r.version})`);
  } catch (e) { console.error(`HR updates: ${e.message}`); }
  const serveStatic = makeStatic(path.join(ROOT, "public"), { watch: (env.APP_ENV || "") === "test" || !!env.STATIC_WATCH });
  ctx.appVersion = serveStatic.version;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    try {
      if (url.pathname.startsWith("/api/")) {
        const t0 = performance.now();
        // System health: each answered call is timed under its route pattern (server/health.mjs)
        res.once("finish", () => { if (req.route && ctx.health) ctx.health.record(req.route, performance.now() - t0, res.statusCode); });
        res.setHeader("X-App-Version", serveStatic.version()); // an open page sees a new deploy and moves to it (public/js/api.js)
        if (req.method !== "GET" && req.method !== "HEAD" && req.headers.origin) {
          let host = ""; try { host = new URL(req.headers.origin).host; } catch {}
          if (host !== req.headers.host) return fail(req, res, 403, "bad_origin", "Cross-site request refused");
        }
        if (ctx.guard && (await ctx.guard(req, res, url.pathname)) === false) return;
        const m = api.match(req.method, url.pathname);
        if (!m) return fail(req, res, 404, "not_found", "Unknown API route");
        req.params = m.params; req.query = url.searchParams; req.route = `${req.method === "HEAD" ? "GET" : req.method} ${m.pattern}`;
        return await m.handler(req, res, ctx);
      }
      if (req.method !== "GET" && req.method !== "HEAD") return fail(req, res, 405, "method_not_allowed");
      // the Nama QR on a contract: the public verify page (valid · replaced · not valid)
      if (url.pathname.startsWith("/v/") && ctx.verifyPage) return ctx.verifyPage(req, res, decodeURIComponent(url.pathname.slice(3)));
      return await serveStatic(req, res);
    } catch (e) {
      // an error answered while the request's file is still arriving: take in the rest first (up to the upload limit),
      // or a phone drops the connection and shows "Load failed" instead of the answer
      if (!req.complete && !req.destroyed && e.status !== 413) await drain(req, 12 * 1024 * 1024);
      if (e instanceof HttpError) return send(req, res, e.status, { error: e.code, message: e.message, ...(e.field ? { field: e.field } : {}), ...(e.extra || {}) });
      console.error(e);
      if (!res.headersSent) fail(req, res, 500, "server_error", "Unexpected server error");
    }
  });
  await new Promise((r) => server.listen(port, r));
  return {
    server, db, ctx,
    async close() { try { ctx.health?.flush(); } catch {} ctx.timers.forEach(clearInterval); ctx.timers.forEach(clearTimeout); await new Promise((r) => server.close(r)); server.closeAllConnections?.(); await stopOcr(); db.close(); },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  startServer({ port }).then((app) => {
    console.log(`Nama HR (${process.env.APP_ENV || "production"}) listening on :${port}`);
    // Docker stops the container with SIGTERM; close the database cleanly instead of being killed
    const stop = async () => { app.server.closeAllConnections?.(); await app.close(); process.exit(0); };
    process.once("SIGTERM", stop); process.once("SIGINT", stop);
  });
}
