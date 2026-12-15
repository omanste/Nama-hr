// Off-site backups (Settings › Backup, Admin): destinations (Backblaze B2, S3-compatible, SFTP, Google Drive, OneDrive)
// with sealed keys, schedules (what / where / when / copies kept), runs (once per scheduled time, one retry, Admin told
// when it fails). Every storage service is a fake local server here — nothing real is called.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { signV4 } from "../server/offsite/s3.mjs";
import { lastSlot, nextSlot, runDueOffsite, b2KeyIdProblem, hintFor } from "../server/offsite.mjs";
import { fakeS3, fakeSftp, fakeDrives } from "./fake-storage.mjs";

const AK = "AKIATESTKEY000001", SK = "test/Secret+Key/0123456789abcdefWXYZ";
const B2ID = "0031a2b3c4d5e6f0000000001", B2KEY = "K003TestApplicationKey0123WXYZ";
let t, admin, hr, s3, b2, sftp, drives;
const settle = () => t.app.ctx.offsiteLast;

before(async () => {
  s3 = await fakeS3({ accessKey: AK, secretKey: SK, region: "eu-west-1" });
  b2 = await fakeS3({ accessKey: B2ID, secretKey: B2KEY, region: "eu-central-003" });
  sftp = await fakeSftp({ username: "backup", password: "sftp-Pass-2026" });
  drives = await fakeDrives({ clientId: "client-id-123456.apps", clientSecret: "client-SECRET-xyz-9876" });
  t = await boot({ FAKE_TODAY: "2026-12-11" });
  Object.assign(t.app.ctx, { offsiteBases: { ...drives.bases, b2: b2.url }, offsiteS3: { partSize: 64 * 1024, multipartOver: 100 * 1024 }, offsiteChunk: 256 * 1024 });
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-901", name_ar: "موارد", name_en: "HR Person", join_date: "2022-01-01" }, "hr");
  await makePerson(t.base, admin, { emp_no: "NAMA-902", name_ar: "موظف تجربة", name_en: "Test Staff", join_date: "2023-03-01" });
});
after(async () => { await t.close(); s3.close(); b2.close(); sftp.close(); drives.close(); });

test("SigV4 signs as AWS documents it (GET object example)", () => {
  const h = signV4({ method: "GET", url: "https://examplebucket.s3.amazonaws.com/test.txt", headers: { range: "bytes=0-9" },
    payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", accessKey: "AKIAIOSFODNN7EXAMPLE",
    secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1", now: new Date("2013-05-24T00:00:00Z") });
  assert.equal(h.authorization, "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
});

test("schedule times are worked out in Muscat time", () => {
  const at = (iso) => Date.parse(iso);
  // 2026-12-11 is a Friday; 01:00 UTC = 05:00 Muscat
  assert.equal(lastSlot({ freq: "daily", time: "02:00" }, at("2026-12-11T01:00:00Z")), "2026-12-11 02:00");
  assert.equal(lastSlot({ freq: "daily", time: "06:00" }, at("2026-12-11T01:00:00Z")), "2026-12-10 06:00");
  assert.equal(lastSlot({ freq: "weekly", weekday: 0, time: "03:00" }, at("2026-12-11T01:00:00Z")), "2026-12-06 03:00");
  assert.equal(nextSlot({ freq: "weekly", weekday: 0, time: "03:00" }, at("2026-12-11T01:00:00Z")), "2026-12-13 03:00");
  assert.equal(lastSlot({ freq: "monthly", monthday: 28, time: "01:30" }, at("2026-12-11T01:00:00Z")), "2026-11-28 01:30");
  assert.equal(nextSlot({ freq: "monthly", monthday: 1, time: "01:30" }, at("2026-12-11T01:00:00Z")), "2027-01-01 01:30");
});

test("only Admin sees or changes off-site backups", async () => {
  for (const [m, p] of [["get", "/api/admin/offsite"], ["put", "/api/admin/offsite/dest"], ["put", "/api/admin/offsite/schedule"], ["get", "/api/admin/offsite/runs"]])
    assert.equal((await hr.c[m](p, m === "get" ? undefined : {})).status, 403, `${m} ${p}`);
  const r = await admin.get("/api/admin/offsite");
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.destinations, []); assert.deepEqual(r.data.schedules, []);
  assert.match(r.data.redirect_uri, /\/api\/admin\/offsite\/oauth\/callback$/);
});

let b2Id, s3Id, sftpId, gId, oId;
test("Backblaze B2: checked, keys sealed and never sent back; a blank key keeps the saved one", async () => {
  let r = await admin.put("/api/admin/offsite/dest", { type: "b2", name: "Backblaze", config: { endpoint: "s3.eu-central-003.amazonaws.com", bucket: "nama-hr-backups", key_id: B2ID } });
  assert.equal(r.status, 400); assert.equal(r.data.field, "endpoint");
  r = await admin.put("/api/admin/offsite/dest", { type: "b2", name: "Backblaze", config: { endpoint: "https://s3.eu-central-003.backblazeb2.com/", bucket: "nama-hr-backups", key_id: B2ID } });
  assert.equal(r.status, 400); assert.equal(r.data.field, "app_key", "the application key is needed");
  r = await admin.put("/api/admin/offsite/dest", { type: "b2", name: "Backblaze", config: { endpoint: "https://s3.eu-central-003.backblazeb2.com/", bucket: "nama-hr-backups", key_id: B2ID, folder: "hr/" }, secrets: { app_key: B2KEY } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  b2Id = r.data.saved;
  const d = r.data.destinations.find((x) => x.id === b2Id);
  assert.equal(d.config.endpoint, "s3.eu-central-003.backblazeb2.com"); assert.equal(d.config.folder, "hr"); assert.equal(d.config.sse, true);
  assert.deepEqual(d.secrets.app_key, { saved: true, last4: "WXYZ", usable: true });
  assert.ok(!JSON.stringify(r.data).includes(B2KEY), "the key never comes back");
  const stored = t.db.prepare("SELECT value FROM settings WHERE key='offsite_destinations'").get().value;
  assert.ok(!stored.includes(B2KEY), "only the sealed key is in the database");
  // rename, key left blank: kept
  r = await admin.put("/api/admin/offsite/dest", { id: b2Id, name: "Backblaze (EU)", config: { ...d.config }, secrets: { app_key: "" } });
  assert.equal(r.status, 200); assert.equal(r.data.destinations[0].secrets.app_key.saved, true);
  // test: a file sent, found and deleted, encrypted at rest
  r = await admin.post(`/api/admin/offsite/dest/${b2Id}/test`);
  assert.equal(r.data.ok, true, JSON.stringify(r.data));
  assert.equal(b2.objects.size, 0, "the test file is deleted");
  assert.ok(b2.log.some((x) => x.method === "PUT" && x.bucket === "nama-hr-backups" && x.key.startsWith("hr/nama-hr-test-test-") && x.sse === "AES256"));
});

test("Backblaze keyID: the master key or a swapped key is refused on save, with what to do", async () => {
  assert.equal(b2KeyIdProblem(B2ID), null);
  assert.equal(b2KeyIdProblem("0031a2b3c4d5"), "b2_master");
  assert.equal(b2KeyIdProblem(B2KEY), "b2_swapped");
  assert.equal(b2KeyIdProblem("abc-123"), "b2_keyid");
  const cfg = { endpoint: "s3.eu-central-003.backblazeb2.com", bucket: "nama-hr-backups" };
  let r = await admin.put("/api/admin/offsite/dest", { type: "b2", name: "Master", config: { ...cfg, key_id: "0031a2b3c4d5" }, secrets: { app_key: B2KEY } });
  assert.equal(r.status, 400); assert.equal(r.data.field, "key_id"); assert.match(r.data.message, /Master Application Key/);
  r = await admin.put("/api/admin/offsite/dest", { type: "b2", name: "Swapped", config: { ...cfg, key_id: B2KEY }, secrets: { app_key: B2ID } });
  assert.equal(r.status, 400); assert.equal(r.data.field, "key_id"); assert.match(r.data.message, /applicationKey/);
});

test("a destination saved earlier with the master keyID: Test says so before calling Backblaze", async () => {
  const L = JSON.parse(t.db.prepare("SELECT value FROM settings WHERE key='offsite_destinations'").get().value);
  const d = L.find((x) => x.id === b2Id), was = d.config.key_id;
  d.config.key_id = "0031a2b3c4d5";
  t.db.prepare("UPDATE settings SET value=? WHERE key='offsite_destinations'").run(JSON.stringify(L));
  (await import("../server/db.mjs")).clearSettingsCache(t.db);
  const before = b2.log.length;
  const r = await admin.post(`/api/admin/offsite/dest/${b2Id}/test`);
  assert.equal(r.data.ok, false); assert.equal(r.data.code, "b2_master"); assert.equal(r.data.step, "connect");
  assert.equal(b2.log.length, before, "nothing was sent to the storage");
  d.config.key_id = was;
  t.db.prepare("UPDATE settings SET value=? WHERE key='offsite_destinations'").run(JSON.stringify(L));
  (await import("../server/db.mjs")).clearSettingsCache(t.db);
});

test("Test names the step that failed and what to check; uploads work on an Object Lock bucket", async () => {
  b2.mode.objectLock = true;
  let r = await admin.post(`/api/admin/offsite/dest/${b2Id}/test`);
  assert.equal(r.data.ok, true, JSON.stringify(r.data));
  b2.mode.denyList = true;
  r = await admin.post(`/api/admin/offsite/dest/${b2Id}/test`);
  assert.equal(r.data.ok, false); assert.equal(r.data.step, "list"); assert.equal(r.data.hint, "access_rw");
  b2.mode.denyList = false; b2.mode.objectLock = false;
  assert.equal(hintFor({ code: "auth", remote: "InvalidAccessKeyId" }, "upload"), "keyid");
  assert.equal(hintFor({ code: "auth", remote: "SignatureDoesNotMatch" }, "upload"), "signature");
  assert.equal(hintFor({ code: "store", remote: "NoSuchBucket" }, "upload"), "bucket");
  assert.equal(hintFor({ code: "auth", remote: "AccessDenied" }, "upload"), "access");
  assert.equal(hintFor({ code: "network" }, "connect"), "network");
});

test("a wrong key fails the test with the storage's own message", async () => {
  let r = await admin.put("/api/admin/offsite/dest", { type: "s3", name: "Wrong", config: { endpoint: s3.url, region: "eu-west-1", bucket: "bk", access_key: AK }, secrets: { secret_key: "not-the-right-secret-123" } });
  const id = r.data.saved;
  r = await admin.post(`/api/admin/offsite/dest/${id}/test`);
  assert.equal(r.data.ok, false); assert.equal(r.data.code, "auth"); assert.match(r.data.message, /SignatureDoesNotMatch/);
  assert.equal((await admin.del(`/api/admin/offsite/dest/${id}`)).status, 200);
});

test("S3-compatible, SFTP (host key pinned), Google Drive and OneDrive (sign-in) all pass their test", async () => {
  let r = await admin.put("/api/admin/offsite/dest", { type: "s3", name: "MinIO", config: { endpoint: s3.url, region: "eu-west-1", bucket: "bk", access_key: AK, folder: "nama" }, secrets: { secret_key: SK } });
  s3Id = r.data.saved;
  assert.equal((await admin.post(`/api/admin/offsite/dest/${s3Id}/test`)).data.ok, true);

  r = await admin.put("/api/admin/offsite/dest", { type: "sftp", name: "Office NAS", config: { host: "127.0.0.1", port: sftp.port, username: "backup", folder: "backups/hr" }, secrets: { password: "wrong-pass" } });
  sftpId = r.data.saved;
  r = await admin.post(`/api/admin/offsite/dest/${sftpId}/test`);
  assert.equal(r.data.ok, false); assert.equal(r.data.code, "auth");
  await admin.put("/api/admin/offsite/dest", { id: sftpId, name: "Office NAS", config: { host: "127.0.0.1", port: sftp.port, username: "backup", folder: "backups/hr" }, secrets: { password: "sftp-Pass-2026" } });
  r = await admin.post(`/api/admin/offsite/dest/${sftpId}/test`);
  assert.equal(r.data.ok, true, JSON.stringify(r.data));
  assert.match(r.data.host_fp, /^SHA256:/, "the server's key is pinned");
  assert.ok(sftp.dirs.has("/home/backups/hr"), "the folder is made");
  const pinned = (await admin.get("/api/admin/offsite")).data.destinations.find((x) => x.id === sftpId).config.host_fp;
  assert.equal(pinned, r.data.host_fp);
  // a changed host key stops it
  const saved = JSON.parse(t.db.prepare("SELECT value FROM settings WHERE key='offsite_destinations'").get().value);
  saved.find((x) => x.id === sftpId).config.host_fp = "SHA256:somethingElse";
  t.db.prepare("UPDATE settings SET value=? WHERE key='offsite_destinations'").run(JSON.stringify(saved));
  (await import("../server/db.mjs")).clearSettingsCache(t.db);
  r = await admin.post(`/api/admin/offsite/dest/${sftpId}/test`);
  assert.equal(r.data.ok, false); assert.equal(r.data.code, "host_key");
  saved.find((x) => x.id === sftpId).config.host_fp = pinned;
  t.db.prepare("UPDATE settings SET value=? WHERE key='offsite_destinations'").run(JSON.stringify(saved));
  (await import("../server/db.mjs")).clearSettingsCache(t.db);

  for (const [type, name] of [["gdrive", "Google Drive"], ["onedrive", "OneDrive"]]) {
    r = await admin.put("/api/admin/offsite/dest", { type, name, config: { client_id: "client-id-123456.apps", folder: "Nama HR backups" }, secrets: { client_secret: "client-SECRET-xyz-9876" } });
    const id = r.data.saved;
    if (type === "gdrive") gId = id; else oId = id;
    assert.equal((await admin.post(`/api/admin/offsite/dest/${id}/test`)).data.message, "Click «Connect» and sign in first");
    // «Connect»: off to the provider with a state …
    const go = await fetch(`${t.base}/api/admin/offsite/dest/${id}/oauth/start`, { headers: { cookie: admin.cookie }, redirect: "manual" });
    assert.equal(go.status, 302);
    const loc = new URL(go.headers.get("location"));
    assert.equal(loc.searchParams.get("client_id"), "client-id-123456.apps");
    assert.match(loc.searchParams.get("scope"), type === "gdrive" ? /drive\.file/ : /Files\.ReadWrite/);
    const state = loc.searchParams.get("state");
    // … a wrong state is refused, then the right one with the code
    let back = await fetch(`${t.base}/api/admin/offsite/oauth/callback?state=nope&code=good-code`, { headers: { cookie: admin.cookie }, redirect: "manual" });
    assert.match(back.headers.get("location"), /oauth=expired/);
    back = await fetch(`${t.base}/api/admin/offsite/oauth/callback?state=${state}&code=good-code`, { headers: { cookie: admin.cookie }, redirect: "manual" });
    assert.match(back.headers.get("location"), /#\/settings\/backup\?oauth=ok/);
    const d = (await admin.get("/api/admin/offsite")).data.destinations.find((x) => x.id === id);
    assert.equal(d.connected, true); assert.ok(d.config.account);
    assert.ok(!JSON.stringify(d).includes("ref-"), "the sign-in token never comes back");
    r = await admin.post(`/api/admin/offsite/dest/${id}/test`);
    assert.equal(r.data.ok, true, `${type}: ${JSON.stringify(r.data)}`);
  }
});

test("schedules: checked; counted from when they're saved; a destination in use can't be deleted", async () => {
  let r = await admin.put("/api/admin/offsite/schedule", { name: "Nightly", contents: "everything", dest_id: b2Id, freq: "daily", time: "02:00", keep: 3 });
  assert.equal(r.data.field, "contents");
  r = await admin.put("/api/admin/offsite/schedule", { name: "Nightly", contents: "both", dest_id: b2Id, freq: "monthly", monthday: 31, time: "02:00", keep: 3 });
  assert.equal(r.data.field, "monthday");
  r = await admin.put("/api/admin/offsite/schedule", { name: "Nightly", contents: "both", dest_id: b2Id, freq: "daily", time: "02:00", keep: 2 });
  assert.equal(r.status, 200);
  const s = r.data.schedules[0];
  assert.ok(s.since && s.next, "counted from now, with the next time shown");
  assert.equal((await admin.del(`/api/admin/offsite/dest/${b2Id}`)).data.error, "in_use");
  // saved after today's 02:00: nothing runs for it until tomorrow
  assert.deepEqual(runDueOffsite(t.app.ctx, Date.now()), []);
});

test("Run now: the full backup and the HR backup are sent; older copies beyond «keep» are removed", async () => {
  const s = (await admin.get("/api/admin/offsite")).data.schedules[0];
  for (let i = 0; i < 3; i++) {
    const r = await admin.post(`/api/admin/offsite/schedule/${s.id}/run`);
    assert.equal(r.status, 200);
    await settle();
    await new Promise((res) => setTimeout(res, 1100)); // file names carry the time to the second
  }
  const runs = (await admin.get("/api/admin/offsite/runs")).data.items;
  assert.equal(runs.length, 3);
  assert.ok(runs.every((x) => x.status === "ok"), JSON.stringify(runs.map((x) => x.error)));
  assert.ok(runs[0].bytes > 1000);
  const keys = [...b2.objects.keys()];
  assert.equal(keys.length, 4, "keep 2: the two latest of each kind");
  assert.ok(keys.every((k) => k.startsWith(`hr/nama-hr-test-${s.id}-`)));
  assert.ok(keys.some((k) => k.endsWith(".db")) && keys.some((k) => k.endsWith(".zip")));
  assert.ok(b2.objects.get(keys.find((k) => k.endsWith(".db"))).subarray(0, 15).toString() === "SQLite format 3");
  assert.ok(b2.log.some((x) => x.query.includes("uploads")), "the bigger file went up in parts");
  assert.equal(fs.readdirSync(path.join(t.dataDir, "backups")).filter((f) => f.startsWith("offsite-")).length, 0, "no files left on the server");
  const hist = t.db.prepare("SELECT count(*) n FROM hr_backups WHERE kind='auto'").get().n;
  assert.equal(hist, 3, "the HR backups show in the HR backup history");
});

test("each kind of destination takes a real run", async () => {
  for (const [id, check] of [[s3Id, () => [...s3.objects.keys()].some((k) => k.startsWith("nama/") && k.endsWith(".zip"))],
    [sftpId, () => [...sftp.files.keys()].some((k) => k.startsWith("/home/backups/hr/nama-hr-") && k.endsWith(".zip"))],
    [gId, () => [...drives.files.values()].some((f) => f.done && f.name.endsWith(".zip") && f.parent)],
    [oId, () => [...drives.files.values()].some((f) => f.done && f.name.endsWith(".zip") && f.dir === "Nama HR backups")]]) {
    const r = await admin.put("/api/admin/offsite/schedule", { name: `To ${id}`, contents: "hr", dest_id: id, freq: "weekly", weekday: 0, time: "03:00", keep: 5 });
    const sid = r.data.saved;
    await admin.post(`/api/admin/offsite/schedule/${sid}/run`); await settle();
    const run = (await admin.get("/api/admin/offsite/runs")).data.items[0];
    assert.equal(run.status, "ok", `${run.dest_type}: ${run.error}`);
    assert.ok(check(), `${run.dest_type}: the file is there`);
    await admin.del(`/api/admin/offsite/schedule/${sid}`);
  }
});

test("full backup without media: a smaller .db with the data only, sent over SFTP", async () => {
  const r = await admin.put("/api/admin/offsite/schedule", { name: "Data only", contents: "full_nomedia", dest_id: sftpId, freq: "daily", time: "04:00", keep: 2 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  await admin.post(`/api/admin/offsite/schedule/${r.data.saved}/run`); await settle();
  const run = (await admin.get("/api/admin/offsite/runs")).data.items[0];
  assert.equal(run.status, "ok", run.error); assert.equal(run.contents, "full_nomedia");
  const key = [...sftp.files.keys()].find((k) => /-data-\d{8}-\d{6}\.db$/.test(k));
  assert.ok(key, "the data-only file is there");
  const { DatabaseSync } = await import("node:sqlite");
  const tmp = path.join(t.dataDir, "check-nomedia.db"); fs.writeFileSync(tmp, sftp.files.get(key).data || sftp.files.get(key));
  const d = new DatabaseSync(tmp);
  try {
    assert.equal(d.prepare("SELECT count(*) n FROM sqlite_master WHERE name='backup_files'").get().n, 0, "no documents table");
    assert.equal(d.prepare("SELECT value FROM backup_info WHERE key='media'").get().value, "0");
    assert.ok(d.prepare("SELECT count(*) n FROM employees").get().n >= 1);
  } finally { d.close(); fs.rmSync(tmp, { force: true }); }
  await admin.del(`/api/admin/offsite/schedule/${r.data.saved}`);
});

test("on its schedule: runs once for its time, tries once more after a failure, and tells Admin", async () => {
  const s = (await admin.get("/api/admin/offsite")).data.schedules[0];
  // pretend it was saved two days ago
  const L = JSON.parse(t.db.prepare("SELECT value FROM settings WHERE key='offsite_schedules'").get().value);
  L[0].since = "2026-01-01 00:00";
  t.db.prepare("UPDATE settings SET value=? WHERE key='offsite_schedules'").run(JSON.stringify(L));
  (await import("../server/db.mjs")).clearSettingsCache(t.db);
  const now = Date.parse("2026-12-11T00:00:00Z"); // 04:00 Muscat, after 02:00
  assert.equal(runDueOffsite(t.app.ctx, now).length, 1); await settle();
  assert.equal(runDueOffsite(t.app.ctx, now + 60e3).length, 0, "done for today's 02:00");
  const row = t.db.prepare("SELECT * FROM offsite_runs ORDER BY id DESC LIMIT 1").get();
  assert.equal(row.slot, "2026-12-11 02:00"); assert.equal(row.status, "ok"); assert.equal(row.trigger, "schedule");
  // the next day the storage refuses: failed, Admin told, tried once more, then left for the day after
  b2.close();
  const nextDay = now + 24 * 3600e3;
  assert.equal(runDueOffsite(t.app.ctx, nextDay).length, 1); await settle();
  let last = t.db.prepare("SELECT * FROM offsite_runs ORDER BY id DESC LIMIT 1").get();
  assert.equal(last.status, "failed"); assert.match(last.error, /Can't reach/);
  const note = t.db.prepare("SELECT n.* FROM notifications n JOIN users u ON u.id=n.user_id WHERE u.role='admin' ORDER BY n.id DESC LIMIT 1").get();
  assert.equal(note.title_en, "Off-site backup failed"); assert.equal(note.link, "#/settings/backup");
  assert.equal(runDueOffsite(t.app.ctx, nextDay + 60e3).length, 1, "tried once more"); await settle();
  assert.equal(runDueOffsite(t.app.ctx, nextDay + 120e3).length, 0, "then waits for the next time");
  const hrNotes = t.db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND title_en='Off-site backup failed'").get(hr.user.id).n;
  assert.equal(hrNotes, 0, "only Admin is told");
});

test("the HR backup never carries the off-site settings", async () => {
  const r = await admin.get("/api/admin/hr-backup?type=settings");
  assert.equal(r.status, 200);
  const txt = typeof r.data === "string" ? r.data : JSON.stringify(r.data);
  assert.ok(!txt.includes("offsite_destinations") && !txt.includes("offsite_schedules"));
});
