/* Small HTTP toolkit: JSON responses, body reading, static files and a pattern router. */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import vm from "node:vm";

const MIME = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".mjs": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".pdf": "application/pdf", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
export const SEC = {
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "X-Frame-Options": "SAMEORIGIN",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=(self)", // camera and location for online check-in, on our own pages only
  "Content-Security-Policy": "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/; object-src 'none'; frame-src 'self' https://www.google.com https://maps.google.com; frame-ancestors 'self'; base-uri 'self'",
};

export class HttpError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

export function sendRaw(req, res, code, buf, type, extra = {}) {
  const h = { "Content-Type": type, "Cache-Control": "no-store", ...SEC, ...extra };
  if (buf.length > 1024 && /json|text|javascript|css|svg/.test(type) && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
    buf = zlib.gzipSync(buf); h["Content-Encoding"] = "gzip"; h["Vary"] = "Accept-Encoding";
  }
  h["Content-Length"] = buf.length;
  res.writeHead(code, h);
  res.end(req.method === "HEAD" ? undefined : buf);
}
export const send = (req, res, code, obj) => sendRaw(req, res, code, Buffer.from(JSON.stringify(obj)), "application/json; charset=utf-8");
export const fail = (req, res, code, error, message) => send(req, res, code, { error, message: message || error });

export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on("data", (c) => { n += c.length; if (n > limit) { reject(new HttpError(413, "too_large", "File or request too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
export async function readJson(req, limit = 5 * 1024 * 1024) {
  const b = await readBody(req, limit);
  // a JSON type can't be sent cross-site without a CORS preflight, which this server never grants
  if (b.length && !/^application\/json\b/i.test(req.headers["content-type"] || "")) throw new HttpError(415, "unsupported_type", "Send JSON (application/json)");
  try { const v = JSON.parse(b.toString("utf8") || "{}"); return v && typeof v === "object" ? v : {}; }
  catch { throw new HttpError(400, "bad_json", "Invalid JSON body"); }
}

/* Static files, served from memory. At start every file in public/ is read once, with its gzip copy and an ETag. A
 * build version (a hash of all of them) is stamped on the app's own files: index.html loads /js/app.js?v=…, every
 * import inside the JavaScript gets the same ?v=…, and those versioned files may be kept by the browser for a year
 * (a new deploy has a new version, so nobody keeps old code). index.html itself is always checked again (a tiny 304
 * when unchanged). In tests the files are re-read when they change on disk. */
const COMPRESSIBLE = /\.(html|js|mjs|css|json|webmanifest|svg)$/;
const LONG = /\.(woff2|png|jpg|jpeg|webp|ico)$/;
/** Every module /js/app.js loads before it can start: the static imports ("from './x.js'"), followed through each file.
 * index.html asks for all of them at once (modulepreload), instead of the browser finding them one level at a time —
 * on a phone each level is another round trip. Imports made later (import("./x.js"): the pages) are not included. */
export function startupModules(raw, entry = "/js/app.js") {
  const out = [], seen = new Set([entry]), todo = [entry];
  while (todo.length) {
    const rel = todo.shift(), b = raw.get(rel);
    if (!b) continue;
    out.push(rel);
    const text = b.toString("utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const m of text.matchAll(/(?:^|[\s;}])(?:import|export)\s+(?:[\w*{}\s,$]+\s+from\s+)?["'](\.{1,2}\/[^"']+?\.js)["']/g)) {
      const dep = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1]));
      if (!seen.has(dep)) { seen.add(dep); todo.push(dep); }
    }
  }
  return out;
}
/** The UI texts (public/js/i18n-dict.js, key: [Arabic, English]) as one file per language, so a page downloads only the
 * language it shows (public/js/i18n.js loads /js/i18n-dict.<ar|en>.js). */
export function langFiles(dictBuf) {
  const box = { D: null };
  vm.runInNewContext(dictBuf.toString("utf8").replace(/^\s*export\s+const\s+D\s*=/m, "D ="), box, { timeout: 5000 });
  const out = {};
  for (const [i, l] of [[0, "ar"], [1, "en"]]) {
    const S = Object.fromEntries(Object.entries(box.D).map(([k, v]) => [k, v[i]]));
    out[l] = Buffer.from(`// made by the server from i18n-dict.js: the ${l === "ar" ? "Arabic" : "English"} texts only\nexport const S = ${JSON.stringify(S)};\n`, "utf8");
  }
  return out;
}
function stampVersion(rel, text, v, preload = []) {
  if (rel.startsWith("/vendor/")) return text;
  if (/\.m?js$/.test(rel)) // relative imports: from "./x.js", import("./x.js"), import(`./pages/${p}.js`)
    return text.replace(/((?:\bfrom|\bimport)\s*\(?\s*)(["'`])(\.{1,2}\/[^"'`]*?\.js)\2/g, (_, a, q, spec) => `${a}${q}${spec}?v=${v}${q}`);
  if (rel === "/index.html") {
    const core = preload.map((m) => `<link rel="modulepreload" href="${m}?v=${v}">`).join("\n");
    return text.replace(/(src|href)="\/(js\/app\.js|js\/theme\.js|app\.css|fonts\.css)"/g, `$1="/$2?v=${v}"`).replace("</head>", `${core}\n</head>`);
  }
  return text;
}
export function makeStatic(publicDir, { watch = false } = {}) {
  const root = path.resolve(publicDir);
  let files = new Map(), version = "", loadedAt = 0, brReady = Promise.resolve();
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
  function load() {
    const raw = new Map();
    for (const f of walk(root)) raw.set("/" + path.relative(root, f).split(path.sep).join("/"), fs.readFileSync(f));
    const dict = raw.get("/js/i18n-dict.js");
    if (dict) for (const [l, b] of Object.entries(langFiles(dict))) raw.set(`/js/i18n-dict.${l}.js`, b);
    const h = crypto.createHash("sha256");
    for (const [k, b] of [...raw].sort(([a], [b]) => (a < b ? -1 : 1))) h.update(k).update(b);
    version = h.digest("hex").slice(0, 10);
    const preload = startupModules(raw);
    const next = new Map();
    for (const [rel, b0] of raw) {
      const type = MIME[path.extname(rel).toLowerCase()] || "application/octet-stream";
      const body = COMPRESSIBLE.test(rel) ? Buffer.from(stampVersion(rel, b0.toString("utf8"), version, preload), "utf8") : b0;
      const gz = COMPRESSIBLE.test(rel) && body.length > 1024 ? zlib.gzipSync(body, { level: 9 }) : null;
      next.set(rel, { body, gz, br: null, type, etag: `"${crypto.createHash("sha1").update(body).digest("base64url").slice(0, 16)}"` });
    }
    files = next;
    loadedAt = Date.now();
    // Brotli (about a fifth smaller than gzip) at its best setting takes a few seconds for all the files, so the copies
    // are made in the background, one file at a time, off the main thread; until a file's copy is ready it goes as gzip
    brReady = (async () => {
      for (const [, f] of next) {
        if (!f.gz || files !== next) continue;
        f.br = await new Promise((ok) => zlib.brotliCompress(f.body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: f.body.length } }, (e, b) => ok(e ? null : b)));
      }
    })();
  }
  const newest = () => walk(root).reduce((m, f) => Math.max(m, fs.statSync(f).mtimeMs), 0);
  load();
  async function serveStatic(req, res) {
    let rel, url;
    try { url = new URL(req.url, "http://x"); rel = path.posix.normalize(decodeURIComponent(url.pathname)); } catch { return fail(req, res, 400, "bad_path"); }
    if (rel === "/" || rel === "") rel = "/index.html";
    if (rel.includes("\0") || rel.split("/").includes("..")) return fail(req, res, 403, "forbidden");
    if (watch && newest() > loadedAt) load(); // tests / development: files changed on disk
    const f = files.get(rel);
    if (!f) return fail(req, res, 404, "not_found");
    const versioned = url.searchParams.get("v") === version;
    const cache = versioned ? "public, max-age=31536000, immutable" : LONG.test(rel) || rel.startsWith("/vendor/") ? "public, max-age=604800" : "no-cache";
    const h = { "Content-Type": f.type, "Cache-Control": cache, ETag: f.etag, Vary: "Accept-Encoding", ...SEC };
    if ((req.headers["if-none-match"] || "").split(/\s*,\s*/).includes(f.etag)) { res.writeHead(304, h); return res.end(); }
    let buf = f.body;
    const ae = req.headers["accept-encoding"] || "";
    if (f.br && /\bbr\b/.test(ae)) { buf = f.br; h["Content-Encoding"] = "br"; }
    else if (f.gz && /\bgzip\b/.test(ae)) { buf = f.gz; h["Content-Encoding"] = "gzip"; }
    h["Content-Length"] = buf.length;
    res.writeHead(200, h);
    res.end(req.method === "HEAD" ? undefined : buf);
  }
  // the build version the pages carry as ?v=… (an open page compares it with the server's to move to a new deploy)
  serveStatic.version = () => version;
  serveStatic.brReady = () => brReady; // resolves when every Brotli copy is made (tests)
  return serveStatic;
}

/** Pattern router: "/api/employees/:id" → req.params.id */
export function router() {
  const routes = [];
  const add = (method) => (pattern, handler) => {
    const keys = [];
    const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "/?$");
    routes.push({ method, re, keys, handler, pattern });
  };
  return {
    get: add("GET"), post: add("POST"), put: add("PUT"), delete: add("DELETE"),
    match(method, pathname) {
      for (const r of routes) {
        if (r.method !== method && !(method === "HEAD" && r.method === "GET")) continue;
        const m = r.re.exec(pathname);
        if (m) return { handler: r.handler, pattern: r.pattern, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
      }
      return null;
    },
  };
}
