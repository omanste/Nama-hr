/* Off-site backups (Settings › Backup, Admin): backups made on a schedule and sent to storage outside this server —
 * Backblaze B2, any S3-compatible storage, an SFTP server, Google Drive or OneDrive.
 *  - Destinations (setting "offsite_destinations"): where to send. Keys, passwords and sign-in tokens are sealed
 *    (AES-256-GCM, the same master key as the AI keys) and never sent back to the browser.
 *  - Schedules (setting "offsite_schedules"): what (the full backup .db, the HR backup .zip with or without the
 *    check-in photos, or both), where, how often (daily / weekly / monthly at a time, Muscat) and how many copies to keep
 *    there; older copies this schedule made are deleted after each good upload.
 *  - Each run is a row in offsite_runs. A scheduled time is run once; a run that fails is tried once more on the next
 *    check, and Admin is notified. Runs go one at a time. Nothing here changes the nightly copy kept on the server. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { getSetting, setSetting, nowIso } from "./db.mjs";
import { send, sendRaw, readJson, HttpError } from "./http.mjs";
import { can } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { notify } from "./notify.mjs";
import { seal, unseal } from "./ai.mjs";
import { fullBackup } from "./backup.mjs";
import { backupFile, recordBackup, SECTIONS } from "./hrbackup.mjs";
import { s3Store, StoreError } from "./offsite/s3.mjs";
import { sftpStore } from "./offsite/sftp.mjs";
import { gdriveStore, onedriveStore, authUrl, tokenCall, BASES as DRIVE_BASES } from "./offsite/drives.mjs";

export const TYPES = ["b2", "s3", "sftp", "gdrive", "onedrive"];
// the fields each type keeps: config (shown in Settings) and secrets (sealed, never shown)
const FIELDS = {
  b2: { config: ["endpoint", "bucket", "key_id", "folder", "sse"], secrets: ["app_key"] },
  s3: { config: ["endpoint", "region", "bucket", "access_key", "folder", "path_style", "sse"], secrets: ["secret_key"] },
  sftp: { config: ["host", "port", "username", "folder", "host_fp"], secrets: ["password", "private_key", "passphrase"] },
  gdrive: { config: ["client_id", "folder", "folder_id", "account", "connected_at"], secrets: ["client_secret", "refresh_token"] },
  onedrive: { config: ["client_id", "tenant", "folder", "account", "connected_at"], secrets: ["client_secret", "refresh_token"] },
};
const SERVER_SET = new Set(["host_fp", "folder_id", "account", "connected_at", "refresh_token"]); // set by the portal, not typed in
export const CONTENTS = ["full", "full_nomedia", "hr", "hr_photos", "both"]; // full_nomedia: the full .db without documents and photos
const FREQS = ["daily", "weekly", "monthly"];

const bad = (field, msg) => Object.assign(new HttpError(400, "invalid", msg), { field });
const dests = (db) => getSetting(db, "offsite_destinations", []);
const schedules = (db) => getSetting(db, "offsite_schedules", []);
const newId = (p) => p + crypto.randomBytes(4).toString("hex");

/* ------------------------------------------------------------------ time (Muscat) ------------------------------------------------------------------ */

const local = (ms) => new Date(ms + 4 * 3600e3); // read with the UTC getters
const fmt = (d) => d.toISOString().slice(0, 16).replace("T", " ");
export const muscatNow = (ms = Date.now()) => fmt(local(ms));
function fits(s, d) { return s.freq === "daily" || (s.freq === "weekly" && d.getUTCDay() === s.weekday) || (s.freq === "monthly" && d.getUTCDate() === s.monthday); }
const at = (L, back, s) => { const [hh, mm] = s.time.split(":").map(Number); return new Date(Date.UTC(L.getUTCFullYear(), L.getUTCMonth(), L.getUTCDate() - back, hh, mm)); };
/** The latest scheduled time at or before now ("YYYY-MM-DD HH:MM", Muscat), or null. */
export function lastSlot(s, ms = Date.now()) {
  const L = local(ms);
  for (let back = 0; back <= 62; back++) { const d = at(L, back, s); if (d <= L && fits(s, d)) return fmt(d); }
  return null;
}
/** The next scheduled time after now. */
export function nextSlot(s, ms = Date.now()) {
  const L = local(ms);
  for (let ahead = 0; ahead <= 62; ahead++) { const d = at(L, -ahead, s); if (d > L && fits(s, d)) return fmt(d); }
  return null;
}

/* ------------------------------------------------------------------ destinations ------------------------------------------------------------------ */

/** What the browser may see: the settings and, for each secret, only whether it is saved (and its last 4 characters). */
function destPublic(ctx, d) {
  const secrets = {};
  for (const k of FIELDS[d.type].secrets) {
    const box = d.secrets && d.secrets[k];
    secrets[k] = box ? { saved: true, last4: k === "refresh_token" || k === "private_key" ? null : box.last4, usable: unseal(ctx, box) !== null } : { saved: false };
  }
  return { id: d.id, name: d.name, type: d.type, config: d.config, secrets, connected: !!(d.secrets && d.secrets.refresh_token) };
}

const clean = (v) => String(v ?? "").trim();
const folderOk = (f) => /^[\w .\-/()]{0,200}$/u.test(f) && !f.split("/").includes("..");
const localHost = (h) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(h);

/** Check and normalise a destination's settings for its type (throws a field error). */
function checkConfig(type, c) {
  const o = {};
  const folder = clean(c.folder).replace(/^\/+(?=.)/, (m) => (type === "sftp" ? m : "")).replace(/\/+$/, "");
  if (!folderOk(folder)) throw bad("folder", "Use letters, numbers, spaces, - _ . / only");
  o.folder = folder;
  if (type === "b2") {
    let ep = clean(c.endpoint).replace(/^https?:\/\//, "").replace(/\/+$/, "");
    if (!/^s3\.[a-z0-9-]+\.backblazeb2\.com$/.test(ep)) throw bad("endpoint", "Copy the bucket's Endpoint from Backblaze, e.g. s3.eu-central-003.backblazeb2.com");
    o.endpoint = ep;
    o.bucket = clean(c.bucket);
    if (!/^[a-zA-Z0-9-]{6,63}$/.test(o.bucket)) throw bad("bucket", "Enter the bucket name");
    o.key_id = clean(c.key_id);
    const why = b2KeyIdProblem(o.key_id);
    if (why) throw Object.assign(new HttpError(400, why, B2_KEY_MSG[why]), { field: "key_id" }); // its own code: the page words it in Arabic too
    o.sse = c.sse !== false;
  } else if (type === "s3") {
    let u;
    try { u = new URL(/^https?:\/\//.test(clean(c.endpoint)) ? clean(c.endpoint) : `https://${clean(c.endpoint)}`); } catch { throw bad("endpoint", "Enter the endpoint, e.g. https://s3.eu-west-1.amazonaws.com"); }
    if (u.protocol !== "https:" && !localHost(u.host)) throw bad("endpoint", "The endpoint must start with https://");
    o.endpoint = u.origin;
    o.region = clean(c.region) || "us-east-1";
    if (!/^[a-z0-9-]{2,40}$/.test(o.region)) throw bad("region", "Enter the region, e.g. eu-west-1 (R2: auto)");
    o.bucket = clean(c.bucket);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9.\-_]{1,62}$/.test(o.bucket)) throw bad("bucket", "Enter the bucket name");
    o.access_key = clean(c.access_key);
    if (!/^[\w+/=-]{8,128}$/.test(o.access_key)) throw bad("access_key", "Enter the access key ID");
    o.path_style = c.path_style !== false;
    o.sse = !!c.sse;
  } else if (type === "sftp") {
    o.host = clean(c.host);
    if (!/^[a-zA-Z0-9.-]{1,253}$|^\[[0-9a-fA-F:]+\]$/.test(o.host)) throw bad("host", "Enter the server name or IP address");
    o.port = Number(c.port || 22);
    if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) throw bad("port", "Enter a port between 1 and 65535");
    o.username = clean(c.username);
    if (!/^[\w.@-]{1,64}$/.test(o.username)) throw bad("username", "Enter the username");
  } else {
    o.client_id = clean(c.client_id);
    if (!/^[\w.\-]{8,200}$/.test(o.client_id)) throw bad("client_id", "Enter the client ID");
    if (type === "onedrive") { o.tenant = clean(c.tenant) || "common"; if (!/^[\w.-]{2,64}$/.test(o.tenant)) throw bad("tenant", "Enter common, consumers, organizations or your tenant ID"); }
    o.folder = folder || "Nama HR backups";
  }
  return o;
}

/* Backblaze's S3 API takes only an application key: its keyID is 25 hex characters (e.g. 0031a2b3c4d5e6f0000000001).
 * The Master Application Key's keyID (12 characters) is refused as "Malformed Access Key Id", and so is the
 * applicationKey (it starts with K) pasted in the keyID box. */
export function b2KeyIdProblem(id) {
  if (/^K[0-9A-Za-z+/]{20,}$/.test(id)) return "b2_swapped";
  if (/^[0-9a-f]{12}$/i.test(id)) return "b2_master";
  if (!/^[0-9a-f]{24,26}$/i.test(id)) return "b2_keyid";
  return null;
}
const B2_KEY_MSG = {
  b2_master: "This is the Master Application Key, which Backblaze's S3 API doesn't accept — create an Application Key for this bucket and use its keyID",
  b2_swapped: "This is the applicationKey — the keyID is the other value (25 characters, starting with 00)",
  b2_keyid: "The keyID of an application key is 25 characters, e.g. 0031a2b3c4d5e6f0000000001",
};

function checkSecret(k, v) {
  if (k === "private_key") {
    if (!/^-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(v.trim())) throw bad(k, "Paste the whole private key, from -----BEGIN … to -----END …");
    return v.trim() + "\n";
  }
  if (v.length > 400 || (k !== "password" && k !== "passphrase" && /\s/.test(v))) throw bad(k, "This doesn't look right — copy it again");
  return v;
}

/** The store to talk to for a destination (throws a StoreError when it can't be used yet). */
async function openStore(ctx, d, { saveFp = false } = {}) {
  const S = (k) => { const box = d.secrets && d.secrets[k]; if (!box) return null; const v = unseal(ctx, box); if (v === null) throw new StoreError("The saved key can't be read on this server (a restored backup?) — enter it again", "auth"); return v; };
  const c = d.config, B = { ...DRIVE_BASES, ...(ctx.offsiteBases || {}) };
  if (d.type === "b2" || d.type === "s3") {
    if (d.type === "b2") { const why = b2KeyIdProblem(c.key_id); if (why) throw new StoreError(B2_KEY_MSG[why], why); }
    const secret = S(d.type === "b2" ? "app_key" : "secret_key");
    if (!secret) throw new StoreError("Save the secret key first", "auth");
    const b2 = d.type === "b2";
    return s3Store({ endpoint: b2 ? (B.b2 || `https://${c.endpoint}`) : c.endpoint, region: b2 ? c.endpoint.split(".")[1] : c.region, bucket: c.bucket, folder: c.folder,
      accessKey: b2 ? c.key_id : c.access_key, secretKey: secret, pathStyle: b2 ? true : c.path_style, sse: !!c.sse, ...(ctx.offsiteS3 || {}) });
  }
  if (d.type === "sftp") {
    const password = S("password"), privateKey = S("private_key");
    if (!password && !privateKey) throw new StoreError("Save a password or a private key first", "auth");
    const st = await sftpStore({ host: c.host, port: c.port, username: c.username, password, privateKey, passphrase: S("passphrase"), folder: c.folder, hostFp: c.host_fp });
    if (!c.host_fp && st.seenFp && saveFp) updateDest(ctx, d.id, (x) => { x.config.host_fp = st.seenFp; });
    return st;
  }
  // Google Drive / OneDrive: a fresh access token from the saved sign-in
  const refresh = S("refresh_token"), secret = S("client_secret");
  if (!refresh) throw new StoreError("Click «Connect» and sign in first", "auth");
  const token = async () => {
    const j = await tokenCall(d.type, B, { clientId: c.client_id, clientSecret: secret, tenant: c.tenant, refreshToken: refresh });
    if (j.refresh_token && j.refresh_token !== refresh) updateDest(ctx, d.id, (x) => { x.secrets.refresh_token = seal(ctx, j.refresh_token); }); // Microsoft hands out a new one
    return j.access_token;
  };
  if (d.type === "gdrive") return gdriveStore({ token, folder: c.folder, folderId: c.folder_id, bases: B, chunk: ctx.offsiteChunk, onFolderId: (id) => updateDest(ctx, d.id, (x) => { x.config.folder_id = id; }) });
  return onedriveStore({ token, folder: c.folder, bases: B, chunk: ctx.offsiteChunk });
}

function updateDest(ctx, id, fn) {
  const L = dests(ctx.db), d = L.find((x) => x.id === id);
  if (d) { fn(d); setSetting(ctx.db, "offsite_destinations", L); }
}

/** What to check, for a storage error: a key of the os_hint_* texts (or null). */
export function hintFor(e, step) {
  const r = (e && e.remote) || "";
  if (e && e.code && e.code.startsWith("b2_")) return null; // the message says it already
  if (e && e.code === "network") return "network";
  if (r === "InvalidAccessKeyId") return "keyid";
  if (r === "SignatureDoesNotMatch" || r === "AuthorizationHeaderMalformed") return "signature";
  if (r === "NoSuchBucket") return "bucket";
  if (r === "AccessDenied" || r === "403") return step === "list" || step === "delete" ? "access_rw" : "access";
  if (r === "InvalidRequest" || r === "InvalidDigest" || r === "BadDigest") return "lock";
  return null;
}

/* ------------------------------------------------------------------ runs ------------------------------------------------------------------ */

let chain = Promise.resolve();
const queue = (fn) => (chain = chain.then(fn, fn));

const stamp = (ms = Date.now()) => local(ms).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-"); // 20261211-020000 (Muscat)
const namePrefix = (ctx, s, kind) => `nama-hr-${ctx.appEnv}-${s.id}-${kind}-`;

/** Start a run (queued behind any other); returns the run id. */
export function startRun(ctx, s, { trigger, slot = null, by = null }) {
  const d = dests(ctx.db).find((x) => x.id === s.dest_id);
  const r = ctx.db.prepare("INSERT INTO offsite_runs(schedule_id,schedule_name,dest_id,dest_name,dest_type,contents,slot,trigger,status,started_at,by_user_id) VALUES(?,?,?,?,?,?,?,?,'running',?,?)")
    .run(s.id, s.name, s.dest_id, d ? d.name : null, d ? d.type : null, s.contents, slot, trigger, nowIso(), by);
  const id = Number(r.lastInsertRowid);
  const done = queue(() => runOne(ctx, id, s, d));
  ctx.offsiteLast = done;
  return id;
}

async function runOne(ctx, id, s, d) {
  const { db } = ctx;
  const dir = path.join(ctx.dataDir, "backups"); // made next to the nightly copies (same disk), deleted once sent
  fs.mkdirSync(dir, { recursive: true });
  const made = [];
  let store = null;
  try {
    if (!d) throw new StoreError("Its destination was deleted — choose another one", "store");
    db.prepare("UPDATE offsite_runs SET started_at=? WHERE id=?").run(nowIso(), id);
    const when = stamp();
    // 1. make the files
    if (s.contents === "full" || s.contents === "both") {
      const name = `${namePrefix(ctx, s, "full")}${when}.db`;
      made.push({ kind: "full", name, file: fullBackup(ctx, `offsite-${id}-${name}`) });
    }
    if (s.contents === "full_nomedia") {
      const name = `${namePrefix(ctx, s, "data")}${when}.db`;
      made.push({ kind: "data", name, file: fullBackup(ctx, `offsite-${id}-${name}`, { media: false }) });
    }
    if (!["full", "full_nomedia"].includes(s.contents)) {
      const f = backupFile(ctx, { type: "full", photos: s.contents === "hr_photos", by: `scheduled: ${s.name}` });
      const name = `${namePrefix(ctx, s, "hr")}${when}.zip`;
      const to = path.join(dir, `offsite-${id}-${name}`); fs.writeFileSync(to, f.body);
      recordBackup(ctx, "auto", "full", SECTIONS, f.header.counts, null, null);
      made.push({ kind: "hr", name, file: to });
    }
    // 2. send them, then 3. keep the latest copies this schedule made
    store = await openStore(ctx, d, { saveFp: true });
    let bytes = 0;
    for (const m of made) { const size = fs.statSync(m.file).size; await store.put(m.name, m.file, size); bytes += size; }
    const removed = [];
    for (const m of made) {
      const L = (await store.list(namePrefix(ctx, s, m.kind))).sort((a, b) => (a.name < b.name ? 1 : -1));
      for (const old of L.slice(Math.max(1, s.keep || 7))) { await store.del(old); removed.push(old.name); }
    }
    db.prepare("UPDATE offsite_runs SET status='ok', finished_at=?, bytes=?, files=?, error=NULL WHERE id=?").run(nowIso(), bytes, JSON.stringify({ sent: made.map((m) => m.name), removed }), id);
  } catch (e) {
    const msg = String((e && e.message) || e).slice(0, 500);
    db.prepare("UPDATE offsite_runs SET status='failed', finished_at=?, error=? WHERE id=?").run(nowIso(), msg, id);
    console.error(`Off-site backup "${s.name}" failed: ${msg}`);
    const run = db.prepare("SELECT trigger FROM offsite_runs WHERE id=?").get(id);
    if (run && run.trigger === "schedule") {
      const admins = db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").all().map((u) => u.id);
      notify(ctx, admins, { title_ar: "فشل النسخ الاحتياطي الخارجي", title_en: "Off-site backup failed", body_ar: `${s.name}: ${msg}`, body_en: `${s.name}: ${msg}`, link: "#/settings/backup" });
    }
  } finally {
    try { if (store) store.close(); } catch { /* already closed */ }
    for (const f of fs.readdirSync(dir)) if (f.startsWith(`offsite-${id}-`)) fs.rmSync(path.join(dir, f), { force: true });
  }
}

/** Start every schedule whose time has come and that hasn't run for that time (a failed run is tried once more). */
export function runDueOffsite(ctx, ms = Date.now()) {
  const started = [];
  for (const s of schedules(ctx.db)) {
    if (!s.enabled) continue;
    const slot = lastSlot(s, ms);
    if (!slot || slot < (s.since || "")) continue;
    const rows = ctx.db.prepare("SELECT status FROM offsite_runs WHERE schedule_id=? AND slot=? AND trigger='schedule'").all(s.id, slot);
    if (rows.some((r) => r.status !== "failed") || rows.length >= 2) continue;
    if (ctx.db.prepare("SELECT 1 FROM offsite_runs WHERE schedule_id=? AND status='running'").get(s.id)) continue; // «Run now» still going
    started.push(startRun(ctx, s, { trigger: "schedule", slot }));
  }
  return started;
}

/* ------------------------------------------------------------------ API ------------------------------------------------------------------ */

function originOf(ctx, req) {
  if (ctx.env.PUBLIC_URL) return ctx.env.PUBLIC_URL.replace(/\/+$/, "");
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() || (localHost(host) ? "http" : "https");
  return `${proto}://${host}`;
}
const CALLBACK = "/api/admin/offsite/oauth/callback";

export function registerOffsite(api, ctx) {
  const { db } = ctx;
  const need = (sess) => { if (!can(sess, "settings.edit")) throw new HttpError(403, "forbidden", "You do not have permission for this"); };
  const pending = new Map(); // OAuth state → { destId, userId, redirect, exp }
  // a run cut off by a restart is closed as failed (it is tried again on the next check)
  db.prepare("UPDATE offsite_runs SET status='failed', finished_at=?, error='Stopped: the server restarted during the backup' WHERE status='running'").run(nowIso());

  const view = (req) => {
    const D = dests(db).map((d) => destPublic(ctx, d));
    const S = schedules(db).map((s) => ({ ...s, next: s.enabled ? nextSlot(s) : null,
      last: db.prepare("SELECT id, status, started_at, finished_at, error FROM offsite_runs WHERE schedule_id=? ORDER BY id DESC LIMIT 1").get(s.id) || null }));
    return { destinations: D, schedules: S, redirect_uri: originOf(ctx, req) + CALLBACK, now: muscatNow(), env: ctx.appEnv };
  };
  api.get("/api/admin/offsite", (req, res) => { need(req.sess); send(req, res, 200, view(req)); });

  // a destination: add (no id) or edit; a blank secret keeps the saved one, clear:[…] removes them
  api.put("/api/admin/offsite/dest", async (req, res) => {
    need(req.sess);
    const b = await readJson(req), L = dests(db);
    let d = b.id ? L.find((x) => x.id === b.id) : null;
    if (b.id && !d) throw new HttpError(404, "not_found", "This destination is no longer there");
    const type = d ? d.type : b.type;
    if (!TYPES.includes(type)) throw bad("type", "Choose where to send the backups");
    const name = clean(b.name);
    if (!name || name.length > 60) throw bad("name", "Give it a name (up to 60 characters)");
    const cfg = checkConfig(type, b.config || {});
    const before = d ? destPublic(ctx, d) : null;
    if (!d) { d = { id: newId("d"), type, config: {}, secrets: {} }; L.push(d); }
    // a different server or account: the pinned host key, the Drive folder and the sign-in no longer apply
    const keep = { ...d.config };
    if (type === "sftp" && (keep.host !== cfg.host || keep.port !== cfg.port)) delete keep.host_fp;
    if ((type === "gdrive" || type === "onedrive") && keep.client_id && keep.client_id !== cfg.client_id) { delete keep.account; delete keep.connected_at; delete keep.folder_id; delete d.secrets.refresh_token; }
    if (type === "gdrive" && keep.folder !== cfg.folder) delete keep.folder_id;
    d.name = name;
    d.config = { ...Object.fromEntries(Object.entries(keep).filter(([k]) => SERVER_SET.has(k))), ...cfg };
    for (const k of Array.isArray(b.clear) ? b.clear : []) if (FIELDS[type].secrets.includes(k)) delete d.secrets[k];
    for (const [k, v] of Object.entries(b.secrets || {})) {
      if (!FIELDS[type].secrets.includes(k) || SERVER_SET.has(k) || v == null || String(v) === "") continue;
      d.secrets[k] = seal(ctx, checkSecret(k, String(v)));
    }
    if (type === "b2" && !d.secrets.app_key) throw bad("app_key", "Enter the applicationKey");
    if (type === "s3" && !d.secrets.secret_key) throw bad("secret_key", "Enter the secret access key");
    if (type === "sftp" && !d.secrets.password && !d.secrets.private_key) throw bad("password", "Enter a password or a private key");
    if ((type === "gdrive" || type === "onedrive") && !d.secrets.client_secret) throw bad("client_secret", "Enter the client secret");
    setSetting(db, "offsite_destinations", L);
    const after = destPublic(ctx, d);
    audit(db, req.sess.user.id, before ? "offsite.dest_edit" : "offsite.dest_add", "settings", d.id, before && { name: before.name, type, config: before.config }, { name: after.name, type, config: after.config, secrets: Object.keys(after.secrets).filter((k) => after.secrets[k].saved) });
    send(req, res, 200, { ...view(req), saved: d.id });
  });

  api.delete("/api/admin/offsite/dest/:id", (req, res) => {
    need(req.sess);
    const L = dests(db), d = L.find((x) => x.id === req.params.id);
    if (!d) throw new HttpError(404, "not_found", "This destination is no longer there");
    const used = schedules(db).filter((s) => s.dest_id === d.id);
    if (used.length) throw new HttpError(400, "in_use", `Used by the schedule «${used.map((s) => s.name).join("», «")}» — change or delete it first`);
    setSetting(db, "offsite_destinations", L.filter((x) => x.id !== d.id));
    audit(db, req.sess.user.id, "offsite.dest_delete", "settings", d.id, { name: d.name, type: d.type }, null);
    send(req, res, 200, view(req));
  });

  // test: send a small file, find it, delete it; an SFTP server's key is pinned on the first good test
  api.post("/api/admin/offsite/dest/:id/test", async (req, res) => {
    need(req.sess);
    const d = dests(db).find((x) => x.id === req.params.id);
    if (!d) throw new HttpError(404, "not_found", "This destination is no longer there");
    const t0 = Date.now(), tmp = path.join(os.tmpdir(), `nama-offsite-test-${crypto.randomBytes(4).toString("hex")}.txt`);
    let store = null, step = "connect", sent = null;
    try {
      fs.writeFileSync(tmp, `Nama HR portal — off-site backup test, ${nowIso()}\n`);
      store = await openStore(ctx, d, { saveFp: true });
      const name = `nama-hr-${ctx.appEnv}-test-${stamp()}.txt`;
      step = "upload"; await store.put(name, tmp, fs.statSync(tmp).size); sent = name;
      step = "list"; const found = (await store.list(name)).find((f) => f.name === name);
      if (!found) throw new StoreError("The test file was sent but can't be found there", "store");
      step = "delete"; await store.del(found);
      const fresh = dests(db).find((x) => x.id === d.id);
      send(req, res, 200, { ok: true, ms: Date.now() - t0, host_fp: fresh && fresh.config.host_fp || null });
    } catch (e) {
      // the test file went up but a later step failed: try to remove it anyway (by name; Drive/OneDrive need its id)
      if (sent && store && (d.type === "b2" || d.type === "s3" || d.type === "sftp")) { try { await store.del({ name: sent }); } catch { /* the key can't delete: it stays */ } }
      const message = String(e.message || e).slice(0, 400);
      console.error(`Off-site test failed: ${d.type} "${d.name}" at ${step}: ${message}`); // no keys in it: they never go into a message
      send(req, res, 200, { ok: false, ms: Date.now() - t0, code: e.code || "store", step, hint: hintFor(e, step), message });
    } finally { try { if (store) store.close(); } catch { /* closed */ } fs.rmSync(tmp, { force: true }); }
  });

  // Google Drive / OneDrive sign-in: off to the provider, back to the callback with a code → the sealed refresh token
  api.get("/api/admin/offsite/dest/:id/oauth/start", (req, res) => {
    need(req.sess);
    const d = dests(db).find((x) => x.id === req.params.id);
    if (!d || (d.type !== "gdrive" && d.type !== "onedrive")) throw new HttpError(404, "not_found", "This destination is no longer there");
    const state = crypto.randomBytes(18).toString("hex"), redirect = originOf(ctx, req) + CALLBACK;
    for (const [k, v] of pending) if (v.exp < Date.now()) pending.delete(k);
    pending.set(state, { destId: d.id, userId: req.sess.user.id, redirect, exp: Date.now() + 15 * 60e3 });
    const B = { ...DRIVE_BASES, ...(ctx.offsiteBases || {}) };
    sendRaw(req, res, 302, Buffer.alloc(0), "text/plain", { Location: authUrl(d.type, B, { clientId: d.config.client_id, tenant: d.config.tenant, redirect, state }) });
  });
  api.get(CALLBACK, async (req, res) => {
    need(req.sess);
    const back = (q) => sendRaw(req, res, 302, Buffer.alloc(0), "text/plain", { Location: `/#/settings/backup?${q}` });
    const p = pending.get(String(req.query.get("state") || ""));
    if (!p || p.exp < Date.now() || p.userId !== req.sess.user.id) return back("oauth=expired");
    pending.delete(req.query.get("state"));
    const d = dests(db).find((x) => x.id === p.destId);
    if (!d) return back("oauth=expired");
    if (req.query.get("error")) return back(`oauth=refused&dest=${d.id}`);
    try {
      const B = { ...DRIVE_BASES, ...(ctx.offsiteBases || {}) };
      const j = await tokenCall(d.type, B, { clientId: d.config.client_id, clientSecret: unseal(ctx, d.secrets.client_secret), tenant: d.config.tenant, redirect: p.redirect, code: String(req.query.get("code") || "") });
      if (!j.refresh_token) throw new StoreError("No lasting sign-in was given — remove the portal's access in your account, then connect again", "auth");
      let account = null;
      try {
        const u = d.type === "gdrive" ? `${B.googleApi}/about?fields=user(emailAddress)` : `${B.graph}/me/drive?$select=owner`;
        const r = await fetch(u, { headers: { authorization: `Bearer ${j.access_token}` }, signal: AbortSignal.timeout(15000) });
        const k = await r.json();
        account = d.type === "gdrive" ? k.user && k.user.emailAddress : k.owner && k.owner.user && (k.owner.user.email || k.owner.user.displayName);
      } catch { /* the name is only shown on the card */ }
      updateDest(ctx, d.id, (x) => { x.secrets.refresh_token = seal(ctx, j.refresh_token); x.config.account = account || null; x.config.connected_at = nowIso(); delete x.config.folder_id; });
      audit(db, req.sess.user.id, "offsite.dest_connect", "settings", d.id, null, { name: d.name, type: d.type, account });
      back(`oauth=ok&dest=${d.id}`);
    } catch (e) {
      console.error(`Off-site sign-in failed: ${e.message}`);
      back(`oauth=failed&dest=${d.id}`);
    }
  });

  // a schedule: add (no id) or edit
  api.put("/api/admin/offsite/schedule", async (req, res) => {
    need(req.sess);
    const b = await readJson(req), L = schedules(db);
    let s = b.id ? L.find((x) => x.id === b.id) : null;
    if (b.id && !s) throw new HttpError(404, "not_found", "This schedule is no longer there");
    const name = clean(b.name);
    if (!name || name.length > 60) throw bad("name", "Give it a name (up to 60 characters)");
    if (!CONTENTS.includes(b.contents)) throw bad("contents", "Choose what to back up");
    if (!dests(db).some((d) => d.id === b.dest_id)) throw bad("dest_id", "Choose where to send it");
    if (!FREQS.includes(b.freq)) throw bad("freq", "Choose how often");
    const time = clean(b.time);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw bad("time", "Choose the time");
    const weekday = Number(b.weekday ?? 0), monthday = Number(b.monthday ?? 1), keep = Number(b.keep ?? 7);
    if (b.freq === "weekly" && !(Number.isInteger(weekday) && weekday >= 0 && weekday <= 6)) throw bad("weekday", "Choose the day");
    if (b.freq === "monthly" && !(Number.isInteger(monthday) && monthday >= 1 && monthday <= 28)) throw bad("monthday", "Choose a day from 1 to 28");
    if (!(Number.isInteger(keep) && keep >= 1 && keep <= 365)) throw bad("keep", "Keep between 1 and 365 copies");
    const next = { name, enabled: b.enabled !== false, contents: b.contents, dest_id: b.dest_id, freq: b.freq, time, weekday: b.freq === "weekly" ? weekday : null, monthday: b.freq === "monthly" ? monthday : null, keep };
    const before = s ? { ...s } : null;
    // counted from now: a schedule (or a new time) never runs at once for a time that has already passed
    const timing = !s || s.freq !== next.freq || s.time !== next.time || s.weekday !== next.weekday || s.monthday !== next.monthday || (!s.enabled && next.enabled);
    if (!s) { s = { id: newId("s"), created_at: nowIso() }; L.push(s); }
    Object.assign(s, next, timing ? { since: muscatNow() } : {});
    setSetting(db, "offsite_schedules", L);
    audit(db, req.sess.user.id, before ? "offsite.schedule_edit" : "offsite.schedule_add", "settings", s.id, before, s);
    send(req, res, 200, { ...view(req), saved: s.id });
  });

  api.delete("/api/admin/offsite/schedule/:id", (req, res) => {
    need(req.sess);
    const L = schedules(db), s = L.find((x) => x.id === req.params.id);
    if (!s) throw new HttpError(404, "not_found", "This schedule is no longer there");
    setSetting(db, "offsite_schedules", L.filter((x) => x.id !== s.id));
    audit(db, req.sess.user.id, "offsite.schedule_delete", "settings", s.id, s, null);
    send(req, res, 200, view(req));
  });

  api.post("/api/admin/offsite/schedule/:id/run", (req, res) => {
    need(req.sess);
    const s = schedules(db).find((x) => x.id === req.params.id);
    if (!s) throw new HttpError(404, "not_found", "This schedule is no longer there");
    if (db.prepare("SELECT 1 FROM offsite_runs WHERE schedule_id=? AND status='running'").get(s.id)) throw new HttpError(409, "running", "This schedule is already running");
    const id = startRun(ctx, s, { trigger: "manual", by: req.sess.user.id });
    audit(db, req.sess.user.id, "offsite.run_now", "settings", s.id, null, { name: s.name, run: id });
    send(req, res, 200, { ok: true, run: id });
  });

  api.get("/api/admin/offsite/runs", (req, res) => {
    need(req.sess);
    const items = db.prepare("SELECT r.*, u.username FROM offsite_runs r LEFT JOIN users u ON u.id=r.by_user_id ORDER BY r.id DESC LIMIT 50").all()
      .map((r) => ({ ...r, files: r.files ? JSON.parse(r.files) : null }));
    send(req, res, 200, { items });
  });

  // the clock: every minute, start what is due (not in tests: they call runDueOffsite with a set time)
  if (ctx.env.NO_JOBS !== "1") {
    const tick = () => { try { runDueOffsite(ctx); } catch (e) { console.error("off-site backup check failed:", e); } };
    ctx.timers.push(setInterval(tick, 60e3).unref());
  }
}
