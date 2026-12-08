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
export const api = {
  get: (p) => call("GET", p),
  post: (p, b = {}) => call("POST", p, b),
  put: (p, b = {}) => call("PUT", p, b),
  del: (p) => call("DELETE", p),
  upload: (p, file, headers = {}) => call("POST", p, file, { "content-type": file.type || "application/octet-stream", ...headers }),
};
