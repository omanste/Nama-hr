/* Google Drive and OneDrive for off-site backups. Both sign in once with OAuth (Admin clicks «Connect»); the refresh
 * token is kept sealed and swapped for a short-lived access token before each run. Uploads go in chunks read from disk.
 *  - Google Drive: scope drive.file — the portal sees only the files and folder it made itself.
 *  - OneDrive: Files.ReadWrite + offline_access, the signed-in account's own drive. */
import fs from "node:fs";
import { StoreError } from "./s3.mjs";

export const BASES = {
  googleAuth: "https://accounts.google.com/o/oauth2/v2/auth",
  googleToken: "https://oauth2.googleapis.com/token",
  googleApi: "https://www.googleapis.com/drive/v3",
  googleUpload: "https://www.googleapis.com/upload/drive/v3",
  msLogin: "https://login.microsoftonline.com",
  graph: "https://graph.microsoft.com/v1.0",
};
export const SCOPES = { gdrive: "https://www.googleapis.com/auth/drive.file", onedrive: "offline_access Files.ReadWrite" };

export function authUrl(type, b, { clientId, tenant, redirect, state }) {
  if (type === "gdrive") {
    const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", scope: SCOPES.gdrive, access_type: "offline", prompt: "consent", state });
    return `${b.googleAuth}?${q}`;
  }
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", scope: SCOPES.onedrive, response_mode: "query", prompt: "select_account", state });
  return `${b.msLogin}/${encodeURIComponent(tenant || "common")}/oauth2/v2.0/authorize?${q}`;
}

/** code or refresh_token → { access_token, refresh_token?, expires_in } */
export async function tokenCall(type, b, { clientId, clientSecret, tenant, redirect, code, refreshToken }) {
  const url = type === "gdrive" ? b.googleToken : `${b.msLogin}/${encodeURIComponent(tenant || "common")}/oauth2/v2.0/token`;
  const form = new URLSearchParams({ client_id: clientId, client_secret: clientSecret,
    ...(code ? { grant_type: "authorization_code", code, redirect_uri: redirect } : { grant_type: "refresh_token", refresh_token: refreshToken }),
    ...(type === "onedrive" ? { scope: SCOPES.onedrive } : {}) });
  let r;
  try { r = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form, signal: AbortSignal.timeout(30000) }); }
  catch (e) { throw new StoreError(`Can't reach the sign-in service: ${e.cause?.code || e.message}`, "network"); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new StoreError(`Sign-in refused: ${j.error_description || j.error || r.status} — connect again`, "auth");
  return j;
}

async function api(method, url, token, { json, body, headers = {}, ok = [200, 201, 204] } = {}) {
  let r;
  try {
    r = await fetch(url, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(json ? { "content-type": "application/json" } : {}), ...headers },
      body: json ? JSON.stringify(json) : body, redirect: "manual", signal: AbortSignal.timeout(10 * 60e3) }); // Google answers 308 for "go on"
  } catch (e) { throw new StoreError(`Can't reach ${new URL(url).host}: ${e.cause?.code || e.message}`, "network"); }
  if (!ok.includes(r.status)) {
    const j = await r.json().catch(() => ({}));
    const msg = (j.error && (j.error.message || j.error)) || r.statusText;
    throw new StoreError(`${r.status} ${typeof msg === "string" ? msg : JSON.stringify(msg)}`, r.status === 401 || r.status === 403 ? "auth" : "store");
  }
  return r;
}

/** Send a file in chunks to an upload URL with Content-Range (Google: 308 = go on; OneDrive: 202 = go on). */
async function chunked(uploadUrl, file, size, chunk, token) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(chunk);
    for (let pos = 0; pos < size || size === 0; pos += chunk) {
      const len = size ? fs.readSync(fd, buf, 0, Math.min(chunk, size - pos), pos) : 0;
      const range = size ? `bytes ${pos}-${pos + len - 1}/${size}` : "bytes */0";
      await api("PUT", uploadUrl, token, { body: buf.subarray(0, len), headers: { "content-range": range, "content-length": String(len) }, ok: [200, 201, 202, 308] });
      if (!size) break;
    }
  } finally { fs.closeSync(fd); }
}

/** opts: { token: async () => accessToken, folder, folderId, onFolderId(id), bases, chunk } */
export async function gdriveStore(opts) {
  const b = opts.bases, tok = await opts.token();
  const chunk = opts.chunk || 8 * 1024 * 1024; // a multiple of 256 KiB
  const name = (opts.folder || "Nama HR backups").trim();
  let folderId = opts.folderId;
  if (folderId) { const r = await api("GET", `${b.googleApi}/files/${encodeURIComponent(folderId)}?fields=id,trashed`, tok, { ok: [200, 404] }); const j = r.status === 200 ? await r.json() : null; if (!j || j.trashed) folderId = null; }
  if (!folderId) {
    const q = `name='${name.replace(/['\\]/g, "\\$&")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    const found = await (await api("GET", `${b.googleApi}/files?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`, tok)).json();
    folderId = found.files && found.files[0] ? found.files[0].id
      : (await (await api("POST", `${b.googleApi}/files?fields=id`, tok, { json: { name, mimeType: "application/vnd.google-apps.folder" } })).json()).id;
    if (opts.onFolderId) opts.onFolderId(folderId);
  }
  return {
    async put(fileName, file, size) {
      const start = await api("POST", `${b.googleUpload}/files?uploadType=resumable&fields=id`, tok,
        { json: { name: fileName, parents: [folderId] }, headers: { "x-upload-content-type": "application/octet-stream", "x-upload-content-length": String(size) } });
      const loc = start.headers.get("location");
      if (!loc) throw new StoreError("Google Drive didn't start the upload", "store");
      await chunked(loc, file, size, chunk, tok);
    },
    async list(prefix) {
      const out = []; let page = null;
      do {
        const q = `'${folderId}' in parents and trashed=false and name contains '${prefix.replace(/['\\]/g, "\\$&")}'`;
        const j = await (await api("GET", `${b.googleApi}/files?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name,size,createdTime)&pageSize=1000${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`, tok)).json();
        for (const f of j.files || []) if (f.name.startsWith(prefix)) out.push({ id: f.id, name: f.name, size: Number(f.size || 0), time: f.createdTime });
        page = j.nextPageToken;
      } while (page);
      return out;
    },
    async del(item) { await api("DELETE", `${b.googleApi}/files/${encodeURIComponent(item.id)}`, tok, { ok: [200, 204, 404] }); },
    close() {},
  };
}

export async function onedriveStore(opts) {
  const b = opts.bases, tok = await opts.token();
  const chunk = opts.chunk || 10 * 1024 * 1024; // a multiple of 320 KiB
  const folder = (opts.folder || "Nama HR backups").split("/").map((s) => s.trim()).filter(Boolean);
  const pathOf = (parts) => parts.map(encodeURIComponent).join("/");
  // the folder, made level by level if missing
  for (let i = 1; i <= folder.length; i++) {
    const r = await api("GET", `${b.graph}/me/drive/root:/${pathOf(folder.slice(0, i))}`, tok, { ok: [200, 404] });
    if (r.status === 404) {
      const parent = i === 1 ? `${b.graph}/me/drive/root/children` : `${b.graph}/me/drive/root:/${pathOf(folder.slice(0, i - 1))}:/children`;
      await api("POST", parent, tok, { json: { name: folder[i - 1], folder: {}, "@microsoft.graph.conflictBehavior": "fail" }, ok: [200, 201, 409] });
    }
  }
  const dir = pathOf(folder);
  return {
    async put(fileName, file, size) {
      const s = await (await api("POST", `${b.graph}/me/drive/root:/${dir}/${encodeURIComponent(fileName)}:/createUploadSession`, tok,
        { json: { item: { "@microsoft.graph.conflictBehavior": "replace" } } })).json();
      if (!s.uploadUrl) throw new StoreError("OneDrive didn't start the upload", "store");
      await chunked(s.uploadUrl, file, size, chunk, null); // the upload URL carries its own permission
    },
    async list(prefix) {
      const out = [];
      let url = `${b.graph}/me/drive/root:/${dir}:/children?$top=999&$select=id,name,size,createdDateTime`;
      while (url) {
        const j = await (await api("GET", url, tok)).json();
        for (const f of j.value || []) if (f.name.startsWith(prefix)) out.push({ id: f.id, name: f.name, size: Number(f.size || 0), time: f.createdDateTime });
        url = j["@odata.nextLink"] || null;
      }
      return out;
    },
    async del(item) { await api("DELETE", `${b.graph}/me/drive/items/${encodeURIComponent(item.id)}`, tok, { ok: [200, 204, 404] }); },
    close() {},
  };
}
