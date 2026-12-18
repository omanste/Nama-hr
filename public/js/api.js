// JSON API client. Errors throw {status, error, message, field}; a 401 sends the user to the sign-in page.

/* A new deploy while the page is open: every API answer carries the server's build version (X-App-Version); this page's
 * own version is the ?v=… stamped on its files. When they differ the page is stale — app.js reloads it at a safe moment. */
let APP_VERSION = null;
try { APP_VERSION = new URL(import.meta.url).searchParams.get("v"); } catch { /* unstamped */ }
let newVersion = null;
const noteVersion = (res) => { const v = res && res.headers && res.headers.get("x-app-version"); if (APP_VERSION && v && v !== APP_VERSION) newVersion = v; };
/** The server's newer version, or null while this page is current. */
export const staleVersion = () => newVersion;
/** Ask the server's version now (after the app comes back to the screen). */
export async function checkVersion() { try { noteVersion(await fetch("/api/health", { credentials: "same-origin", cache: "no-store" })); } catch { /* offline */ } return newVersion; }

async function call(method, path, body, headers = {}) {
  const opts = { method, headers: { ...headers }, credentials: "same-origin" };
  if (body instanceof Blob || body instanceof ArrayBuffer) opts.body = body;
  else if (body !== undefined) { opts.headers["content-type"] = "application/json"; opts.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(path, opts); }
  catch { throw { status: 0, error: "offline", message: "offline" }; }
  noteVersion(res);
  // the answer cut off on the way (a weak phone connection): a clear "try again", not the browser's raw "Load failed"
  let data = null;
  try { data = (res.headers.get("content-type") || "").includes("json") ? await res.json() : null; }
  catch { throw { status: 0, error: "offline", message: "offline" }; }
  if (!res.ok) {
    const err = { status: res.status, ...(data || { error: "error" }) };
    if (res.status === 401 && !path.endsWith("/api/login")) { if (location.hash !== "#/login") location.hash = "#/login"; }
    if (res.status === 403 && err.error === "must_change_password") location.hash = "#/password";
    throw err;
  }
  return data;
}
/* The same GET asked twice while a page draws (two parts of one page that each need the staff list; the header and the
 * home card both asking for today's check-ins) goes to the server once: a call still on its way is shared, and an answer
 * is reused for 3 seconds while the same page draws. Moving to another page, and any change (POST, PUT, DELETE, upload),
 * forgets the kept answers at once, so a new page and what a person just saved are always read fresh. Each part gets its own copy of the answer, so one part changing its list never changes
 * another's. */
const inflight = new Map(), recent = new Map();
const FRESH_MS = 3000;
const copy = (d) => (d && typeof d === "object" ? structuredClone(d) : d);
let changes = 0; // bumped by every change, so an answer that was on its way during a change isn't kept
function get(path, { fresh = false } = {}) { // fresh: always ask the server (a progress poll)
  const r = recent.get(path);
  if (!fresh && r && Date.now() - r.at < FRESH_MS) return Promise.resolve(copy(r.data));
  let e = fresh ? null : inflight.get(path);
  if (!e) {
    const gen = changes;
    e = { q: call("GET", path).then((d) => { if (gen === changes) recent.set(path, { at: Date.now(), data: copy(d) }); return d; }) };
    inflight.set(path, e);
    const done = () => { if (inflight.get(path) === e) inflight.delete(path); };
    e.q.then(done, done);
    return e.q;
  }
  return e.q.then(copy);
}
/** Forget the kept answers (app.js: each new page). */
export function forgetAnswers() { changes++; recent.clear(); }
function change(method, path, body, headers) {
  changes++; recent.clear(); inflight.clear();
  return call(method, path, body, headers).finally(() => { changes++; recent.clear(); });
}
export const api = {
  get,
  post: (p, b = {}) => change("POST", p, b),
  put: (p, b = {}) => change("PUT", p, b),
  del: (p) => change("DELETE", p),
  upload: (p, file, headers = {}) => change("POST", p, file, { "content-type": file.type || "application/octet-stream", ...headers }),
};
