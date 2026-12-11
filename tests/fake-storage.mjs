// Fake storage servers for the off-site backup tests (no real Backblaze, S3, SFTP, Google or Microsoft is called):
//  - fakeS3: an S3 API (path style) that checks each request's SigV4 signature and keeps objects in memory
//  - fakeSftp: an SSH/SFTP server (ssh2) with files in memory
//  - fakeDrives: Google's and Microsoft's sign-in, Drive and Graph endpoints, enough for the backup flow
import http from "node:http";
import crypto from "node:crypto";
import ssh2 from "ssh2";
import { signV4 } from "../server/offsite/s3.mjs";

const { Server, utils } = ssh2;
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const body = (req) => new Promise((r) => { const c = []; req.on("data", (x) => c.push(x)); req.on("end", () => r(Buffer.concat(c))); });
const listen = (srv) => new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));

export async function fakeS3({ accessKey, secretKey, region = "us-east-1" }) {
  const objects = new Map(), uploads = new Map(), log = [];
  const mode = { objectLock: false, denyList: false, masterKey: null }; // switched by the tests
  const srv = http.createServer(async (req, res) => {
    const buf = await body(req);
    const u = new URL(req.url, `http://${req.headers.host}`);
    const out = (code, xml = "", h = {}) => { res.writeHead(code, { "content-type": "application/xml", ...h }); res.end(xml); };
    const err = (code, c, m) => out(code, `<?xml version="1.0"?><Error><Code>${c}</Code><Message>${m}</Message></Error>`);
    // the signature: the same request signed with the known secret must give the same Authorization
    const auth = req.headers.authorization || "";
    const m = /Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=(\w+)/.exec(auth);
    if (m && /^[0-9a-f]{12}$/.test(m[1])) return err(403, "InvalidAccessKeyId", "Malformed Access Key Id"); // like Backblaze with a master key
    if (!m || m[1] !== accessKey) return err(403, "InvalidAccessKeyId", "The key is not valid");
    if (sha(buf) !== req.headers["x-amz-content-sha256"]) return err(400, "XAmzContentSHA256Mismatch", "The body doesn't match its hash");
    const signed = Object.fromEntries(m[4].split(";").filter((k) => k !== "host" && k !== "x-amz-date" && k !== "x-amz-content-sha256").map((k) => [k, req.headers[k]]));
    const d = req.headers["x-amz-date"];
    const now = new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${d.slice(9, 11)}:${d.slice(11, 13)}:${d.slice(13, 15)}Z`);
    const again = signV4({ method: req.method, url: u.toString(), headers: signed, payloadHash: req.headers["x-amz-content-sha256"], accessKey, secretKey, region: m[3], now });
    if (again.authorization !== auth || m[3] !== region) return err(403, "SignatureDoesNotMatch", "The signature is wrong");
    const [, bucket, ...rest] = u.pathname.split("/");
    const key = rest.map(decodeURIComponent).join("/");
    log.push({ method: req.method, bucket, key, query: u.search, sse: req.headers["x-amz-server-side-encryption"] || null, size: buf.length });
    if (req.method === "PUT" && mode.objectLock && req.headers["content-md5"] !== crypto.createHash("md5").update(buf).digest("base64"))
      return err(400, "InvalidRequest", "Content-MD5 OR x-amz-checksum- HTTP header is required for Put Object requests with Object Lock parameters");
    if (req.method === "GET" && !key && mode.denyList) return err(403, "AccessDenied", "not entitled");
    if (req.method === "GET" && !key) {
      const prefix = u.searchParams.get("prefix") || "";
      const items = [...objects].filter(([k]) => k.startsWith(prefix)).sort();
      return out(200, `<ListBucketResult><IsTruncated>false</IsTruncated>${items.map(([k, v]) => `<Contents><Key>${k.replace(/&/g, "&amp;")}</Key><Size>${v.length}</Size><LastModified>2026-12-11T00:00:00.000Z</LastModified></Contents>`).join("")}</ListBucketResult>`);
    }
    if (req.method === "POST" && u.searchParams.has("uploads")) { const id = crypto.randomBytes(6).toString("hex"); uploads.set(id, { key, parts: new Map() }); return out(200, `<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`); }
    if (req.method === "PUT" && u.searchParams.has("partNumber")) { const up = uploads.get(u.searchParams.get("uploadId")); up.parts.set(Number(u.searchParams.get("partNumber")), buf); return out(200, "", { etag: `"${sha(buf).slice(0, 16)}"` }); }
    if (req.method === "POST" && u.searchParams.has("uploadId")) { const up = uploads.get(u.searchParams.get("uploadId")); objects.set(up.key, Buffer.concat([...up.parts].sort((a, b) => a[0] - b[0]).map((p) => p[1]))); uploads.delete(u.searchParams.get("uploadId")); return out(200, "<CompleteMultipartUploadResult/>"); }
    if (req.method === "DELETE" && u.searchParams.has("uploadId")) { uploads.delete(u.searchParams.get("uploadId")); return out(204); }
    if (req.method === "PUT") { objects.set(key, buf); return out(200); }
    if (req.method === "DELETE") { objects.delete(key); return out(204); }
    err(400, "NotImplemented", req.method);
  });
  const port = await listen(srv);
  return { url: `http://127.0.0.1:${port}`, objects, uploads, log, mode, close: () => srv.close() };
}

export async function fakeSftp({ username, password }) {
  const hostKey = utils.generateKeyPairSync("ed25519").private;
  const files = new Map(), dirs = new Set(["/"]);
  const STATUS = utils.sftp.STATUS_CODE, OPEN = utils.sftp.OPEN_MODE;
  const abs = (p) => (p.startsWith("/") ? p : "/home/" + p).replace(/\/+$/, "") || "/";
  dirs.add("/home");
  const srv = new Server({ hostKeys: [hostKey] }, (client) => {
    client.on("authentication", (ctx) => (ctx.method === "password" && ctx.username === username && ctx.password === password ? ctx.accept() : ctx.reject(["password"])));
    client.on("ready", () => client.on("session", (accept) => accept().on("sftp", (acc) => {
      const sftp = acc(), handles = new Map(); let n = 0;
      const H = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(++n); handles.set(n, v); return b; };
      const get = (b) => handles.get(b.readUInt32BE(0));
      const attrs = (size, dir) => ({ mode: dir ? 0o40755 : 0o100644, uid: 0, gid: 0, size, atime: 1765400000, mtime: 1765400000 });
      sftp.on("OPEN", (id, p, flags) => { const f = abs(p); if (flags & OPEN.WRITE) { files.set(f, Buffer.alloc(0)); return sftp.handle(id, H({ f })); } if (!files.has(f)) return sftp.status(id, STATUS.NO_SUCH_FILE); sftp.handle(id, H({ f })); });
      sftp.on("WRITE", (id, h, off, data) => { const x = get(h); const cur = files.get(x.f); const nb = Buffer.alloc(Math.max(cur.length, off + data.length)); cur.copy(nb); data.copy(nb, off); files.set(x.f, nb); sftp.status(id, STATUS.OK); });
      sftp.on("FSTAT", (id, h) => { const x = get(h); sftp.attrs(id, attrs(files.get(x.f)?.length || 0)); });
      sftp.on("CLOSE", (id, h) => { handles.delete(h.readUInt32BE(0)); sftp.status(id, STATUS.OK); });
      const stat = (id, p) => { const f = abs(p); if (dirs.has(f)) return sftp.attrs(id, attrs(0, true)); if (files.has(f)) return sftp.attrs(id, attrs(files.get(f).length)); sftp.status(id, STATUS.NO_SUCH_FILE); };
      sftp.on("STAT", stat); sftp.on("LSTAT", stat);
      sftp.on("MKDIR", (id, p) => { dirs.add(abs(p)); sftp.status(id, STATUS.OK); });
      sftp.on("REMOVE", (id, p) => { const f = abs(p); if (!files.delete(f)) return sftp.status(id, STATUS.NO_SUCH_FILE); sftp.status(id, STATUS.OK); });
      sftp.on("RENAME", (id, a, b) => { files.set(abs(b), files.get(abs(a))); files.delete(abs(a)); sftp.status(id, STATUS.OK); });
      sftp.on("OPENDIR", (id, p) => { const d = abs(p); if (!dirs.has(d)) return sftp.status(id, STATUS.NO_SUCH_FILE); sftp.handle(id, H({ d, done: false })); });
      sftp.on("READDIR", (id, h) => {
        const x = get(h); if (x.done) return sftp.status(id, STATUS.EOF); x.done = true;
        const list = [...files].filter(([f]) => f.slice(0, f.lastIndexOf("/")) === x.d).map(([f, b]) => { const name = f.slice(f.lastIndexOf("/") + 1); return { filename: name, longname: name, attrs: attrs(b.length) }; });
        sftp.name(id, list);
      });
      sftp.on("REALPATH", (id, p) => sftp.name(id, [{ filename: abs(p), longname: abs(p), attrs: attrs(0, true) }]));
    })));
    client.on("error", () => {});
  });
  const port = await listen(srv);
  return { port, files, dirs, close: () => srv.close() };
}

export async function fakeDrives({ clientId, clientSecret }) {
  const files = new Map(), log = []; let n = 0;
  const access = "acc-" + crypto.randomBytes(6).toString("hex");
  const state = { refreshIssued: 0, failToken: false };
  const srv = http.createServer(async (req, res) => {
    const buf = await body(req);
    const u = new URL(req.url, `http://${req.headers.host}`);
    const j = (code, o, h = {}) => { res.writeHead(code, { "content-type": "application/json", ...h }); res.end(o === undefined ? "" : JSON.stringify(o)); };
    log.push(`${req.method} ${u.pathname}`);
    if (u.pathname === "/google/token" || /^\/ms\/[^/]+\/oauth2\/v2.0\/token$/.test(u.pathname)) {
      const f = new URLSearchParams(buf.toString());
      if (state.failToken || f.get("client_id") !== clientId || f.get("client_secret") !== clientSecret) return j(400, { error: "invalid_client", error_description: "Client authentication failed" });
      if (f.get("grant_type") === "authorization_code" && f.get("code") !== "good-code") return j(400, { error: "invalid_grant" });
      state.refreshIssued++;
      return j(200, { access_token: access, expires_in: 3600, refresh_token: `ref-${state.refreshIssued}` });
    }
    if (u.pathname.startsWith("/upload-session/")) {
      const id = u.pathname.split("/")[2], f = files.get(id);
      const [, a, , total] = /bytes (\d+)-(\d+)\/(\d+)/.exec(req.headers["content-range"]).map(Number);
      f.data = Buffer.concat([f.data.subarray(0, a), buf]); f.size = f.data.length;
      if (f.size < total) return j(id.startsWith("g") ? 308 : 202, id.startsWith("g") ? undefined : { nextExpectedRanges: [`${f.size}-`] }, id.startsWith("g") ? { range: `bytes=0-${f.size - 1}` } : {});
      f.done = true; return j(201, { id, name: f.name });
    }
    if (req.headers.authorization !== `Bearer ${access}`) return j(401, { error: { message: "Invalid Credentials" } });
    const base = `http://${req.headers.host}`;
    // Google Drive
    if (u.pathname === "/gapi/about") return j(200, { user: { emailAddress: "backups@example.test" } });
    if (u.pathname === "/gapi/files" && req.method === "GET") {
      const q = u.searchParams.get("q");
      if (q.includes("google-apps.folder")) return j(200, { files: [...files.values()].filter((f) => f.folder && q.includes(`name='${f.name}'`)).map((f) => ({ id: f.id })) });
      const parent = /'([^']+)' in parents/.exec(q)[1], part = /name contains '([^']*)'/.exec(q)[1];
      return j(200, { files: [...files.values()].filter((f) => f.done && f.parent === parent && f.name.includes(part)).map((f) => ({ id: f.id, name: f.name, size: String(f.size), createdTime: "2026-12-11T00:00:00Z" })) });
    }
    if (u.pathname === "/gapi/files" && req.method === "POST") { const m = JSON.parse(buf); const id = `gf${++n}`; files.set(id, { id, name: m.name, folder: true, done: true }); return j(200, { id }); }
    if (u.pathname.startsWith("/gapi/files/") && req.method === "GET") { const f = files.get(u.pathname.split("/")[3]); return f ? j(200, { id: f.id, trashed: false }) : j(404, { error: { message: "File not found" } }); }
    if (u.pathname.startsWith("/gapi/files/") && req.method === "DELETE") { files.delete(u.pathname.split("/")[3]); return j(204); }
    if (u.pathname === "/gup/files") { const m = JSON.parse(buf); const id = `g${++n}`; files.set(id, { id, name: m.name, parent: m.parents[0], data: Buffer.alloc(0), size: 0 }); return j(200, {}, { location: `${base}/upload-session/${id}` }); }
    // Microsoft Graph (OneDrive)
    if (u.pathname === "/graph/me/drive") return j(200, { owner: { user: { displayName: "Backups Owner" } } });
    let m;
    if ((m = /^\/graph\/me\/drive\/root:\/(.+?)(:\/children)?$/.exec(u.pathname)) && req.method === "GET") {
      const p = decodeURIComponent(m[1]);
      if (!m[2]) return [...files.values()].some((f) => f.folder && f.path === p) ? j(200, { id: "x" }) : j(404, { error: { message: "itemNotFound" } });
      return j(200, { value: [...files.values()].filter((f) => f.done && !f.folder && f.dir === p).map((f) => ({ id: f.id, name: f.name, size: f.size, createdDateTime: "2026-12-11T00:00:00Z" })) });
    }
    if (u.pathname === "/graph/me/drive/root/children" || (m = /^\/graph\/me\/drive\/root:\/(.+):\/children$/.exec(u.pathname))) {
      const parent = m && m[1] ? decodeURIComponent(m[1]) : "", b0 = JSON.parse(buf); const id = `of${++n}`;
      files.set(id, { id, name: b0.name, folder: true, done: true, path: parent ? `${parent}/${b0.name}` : b0.name }); return j(201, { id });
    }
    if ((m = /^\/graph\/me\/drive\/root:\/(.+)\/([^/]+):\/createUploadSession$/.exec(u.pathname))) {
      const id = `o${++n}`; files.set(id, { id, name: decodeURIComponent(m[2]), dir: decodeURIComponent(m[1]), data: Buffer.alloc(0), size: 0 });
      return j(200, { uploadUrl: `${base}/upload-session/${id}` });
    }
    if ((m = /^\/graph\/me\/drive\/items\/(.+)$/.exec(u.pathname)) && req.method === "DELETE") { files.delete(m[1]); return j(204); }
    j(404, { error: { message: `no fake for ${req.method} ${u.pathname}` } });
  });
  const port = await listen(srv);
  const b = `http://127.0.0.1:${port}`;
  return { bases: { googleAuth: `${b}/google/auth`, googleToken: `${b}/google/token`, googleApi: `${b}/gapi`, googleUpload: `${b}/gup`, msLogin: `${b}/ms`, graph: `${b}/graph` },
    files, log, state, close: () => srv.close() };
}
