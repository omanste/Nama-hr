/* S3 API client for off-site backups: Backblaze B2 (its S3-compatible API) and any S3-compatible storage (AWS S3,
 * Wasabi, Cloudflare R2, MinIO). Requests are signed with AWS Signature Version 4 here (node:crypto + fetch, no SDK).
 * Large files go up in parts (multipart upload) read from disk one part at a time, so a big backup never sits in memory. */
import fs from "node:fs";
import crypto from "node:crypto";

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");
const hmac = (k, s) => crypto.createHmac("sha256", k).update(s).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
export const EMPTY_HASH = sha256("");

/** Sign a request (AWS SigV4). headers: the headers to send (all are signed); returns them with x-amz-date,
 * x-amz-content-sha256 and Authorization added. host comes from the URL, as fetch will send it. */
export function signV4({ method, url, headers = {}, payloadHash = EMPTY_HASH, accessKey, secretKey, region, service = "s3", now = new Date() }) {
  const u = new URL(url);
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);
  const h = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, " ")])),
    host: u.host, "x-amz-date": amzDate, "x-amz-content-sha256": payloadHash };
  const names = Object.keys(h).sort();
  const canonPath = u.pathname.split("/").map((s) => enc(decodeURIComponent(s))).join("/") || "/";
  const canonQuery = [...u.searchParams].map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  const canonical = [method, canonPath, canonQuery, names.map((n) => `${n}:${h[n]}\n`).join(""), names.join(";"), payloadHash].join("\n");
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac("AWS4" + secretKey, day), region), service), "aws4_request");
  const sig = crypto.createHmac("sha256", key).update(toSign).digest("hex");
  delete h.host; // fetch sets it from the URL
  return { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names.join(";")}, Signature=${sig}` };
}

const xmlText = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const tag = (xml, name) => { const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml); return m ? xmlText(m[1]) : null; };
const escXml = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[c]));

/** code: auth | network | store | host_key …; remote: the storage's own error code (InvalidAccessKeyId, AccessDenied, …) */
export class StoreError extends Error { constructor(message, code, remote = null) { super(message); this.code = code; this.remote = remote; } }

/** opts: { endpoint (https://host), region, bucket, folder, accessKey, secretKey, pathStyle, sse, partSize, multipartOver } */
export function s3Store(opts) {
  const ep = new URL(opts.endpoint);
  const partSize = opts.partSize || 16 * 1024 * 1024;
  const multipartOver = opts.multipartOver ?? 64 * 1024 * 1024;
  const prefix = opts.folder ? opts.folder.replace(/^\/+|\/+$/g, "") + "/" : "";
  const urlFor = (key = "", query = "") => {
    const k = key.split("/").map(enc).join("/");
    const base = opts.pathStyle ? `${ep.origin}/${opts.bucket}/${k}` : `${ep.protocol}//${opts.bucket}.${ep.host}/${k}`;
    return base + (query ? `?${query}` : "");
  };
  async function call(method, url, { body, headers = {}, okCodes = [200] } = {}) {
    if (body && method === "PUT") headers = { ...headers, "content-md5": crypto.createHash("md5").update(body).digest("base64") }; // required when the bucket has Object Lock
    const payloadHash = body ? sha256(body) : EMPTY_HASH;
    const signed = signV4({ method, url, headers, payloadHash, accessKey: opts.accessKey, secretKey: opts.secretKey, region: opts.region });
    let r;
    try { r = await fetch(url, { method, headers: signed, body, signal: AbortSignal.timeout(10 * 60e3) }); }
    catch (e) { throw new StoreError(`Can't reach ${ep.host}: ${e.cause?.code || e.message}`, "network"); }
    const text = await r.text();
    if (!okCodes.includes(r.status)) {
      const code = tag(text, "Code"), msg = tag(text, "Message");
      throw new StoreError(`${r.status} ${code || r.statusText}${msg ? ": " + msg : ""}`, code === "AccessDenied" || code === "InvalidAccessKeyId" || code === "SignatureDoesNotMatch" || r.status === 401 || r.status === 403 ? "auth" : "store", code || String(r.status));
    }
    return { text, headers: r.headers };
  }
  const sse = opts.sse ? { "x-amz-server-side-encryption": "AES256" } : {};

  async function put(name, file, size) {
    const key = prefix + name;
    if (size <= multipartOver) {
      await call("PUT", urlFor(key), { body: fs.readFileSync(file), headers: { "content-type": "application/octet-stream", ...sse } });
      return;
    }
    const { text } = await call("POST", urlFor(key, "uploads="), { headers: { "content-type": "application/octet-stream", ...sse } });
    const uploadId = tag(text, "UploadId");
    if (!uploadId) throw new StoreError("The storage didn't start the upload", "store");
    const parts = [];
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(partSize);
      for (let n = 1, pos = 0; pos < size; n++, pos += partSize) {
        const len = fs.readSync(fd, buf, 0, Math.min(partSize, size - pos), pos);
        const r = await call("PUT", urlFor(key, `partNumber=${n}&uploadId=${enc(uploadId)}`), { body: buf.subarray(0, len) });
        parts.push(`<Part><PartNumber>${n}</PartNumber><ETag>${escXml(r.headers.get("etag") || "")}</ETag></Part>`);
      }
      const done = await call("POST", urlFor(key, `uploadId=${enc(uploadId)}`), { body: Buffer.from(`<CompleteMultipartUpload>${parts.join("")}</CompleteMultipartUpload>`), headers: { "content-type": "application/xml" } });
      if (/<Error>/.test(done.text)) throw new StoreError(tag(done.text, "Message") || "The upload didn't complete", "store");
    } catch (e) {
      await call("DELETE", urlFor(key, `uploadId=${enc(uploadId)}`), { okCodes: [200, 204, 404] }).catch(() => {});
      throw e;
    } finally { fs.closeSync(fd); }
  }

  /** The files whose name starts with namePrefix: [{name, size, time}] */
  async function list(namePrefix) {
    const out = [];
    let token = null;
    do {
      const q = new URLSearchParams({ "list-type": "2", prefix: prefix + namePrefix, ...(token ? { "continuation-token": token } : {}) });
      const { text } = await call("GET", urlFor("", q.toString()));
      for (const m of text.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const key = tag(m[1], "Key");
        out.push({ name: key.slice(prefix.length), size: Number(tag(m[1], "Size") || 0), time: tag(m[1], "LastModified") });
      }
      token = tag(text, "IsTruncated") === "true" ? tag(text, "NextContinuationToken") : null;
    } while (token);
    return out;
  }
  const del = (item) => call("DELETE", urlFor(prefix + item.name), { okCodes: [200, 204, 404] });
  return { put, list, del, close() {} };
}
