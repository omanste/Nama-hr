/* The HR mailbox through Microsoft 365 (Settings › WhatsApp & E-mail, Admin only) — the same way as Nama CRM's
 * "Admin › System email": Nama's Microsoft 365 has SMTP sign-in switched off, so e-mail goes through Microsoft Graph.
 *  - "Sign in with Microsoft" connects ONE mailbox (e.g. the HR mailbox): OAuth 2.0 authorization code, delegated
 *    Mail.Send, User.Read and offline_access. Only the refresh token is kept, sealed (server/ai.mjs seal: AES-256-GCM with
 *    AI_SECRET); the access token lives in memory only. Nothing secret is logged or sent back to the browser.
 *  - Messages go through /me/sendMail, so they appear in that mailbox's Sent Items.
 *  - The app's values come from the server's environment only (Dokploy): MS_CLIENT_ID, MS_TENANT_ID, MS_CLIENT_SECRET,
 *    MS_REDIRECT_URI (https://<host>/api/ms/callback). Tests point ctx.msBases at a fake server.
 *  - Server SMTP (SMTP_HOST…) stays only as the last fallback (server/notify.mjs). */
import crypto from "node:crypto";
import { getSetting, setSetting, nowIso } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { can } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { seal, unseal } from "./ai.mjs";

export const MS_SCOPE = "offline_access https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/User.Read";
export const DEFAULT_FROM_NAME = "الموارد البشرية - نماء · Nama HR";
const KEY = "ms_mail";

const cfg = (ctx) => {
  const e = ctx.env || {}, b = ctx.msBases || {};
  return { id: e.MS_CLIENT_ID || "", tenant: e.MS_TENANT_ID || "organizations", secret: e.MS_CLIENT_SECRET || "", redirect: e.MS_REDIRECT_URI || "",
    login: (b.login || "https://login.microsoftonline.com").replace(/\/$/, ""), graph: (b.graph || "https://graph.microsoft.com").replace(/\/$/, "") };
};
/** Are the app's values set on this server (Dokploy)? */
export const msConfigured = (ctx) => { const c = cfg(ctx); return !!(c.id && c.secret); };
const box = (db) => getSetting(db, KEY, null) || null;
/** Is a mailbox connected and usable (not waiting for "Sign in again")? */
export const msReady = (ctx) => { try { const b = box(ctx.db); return !!(msConfigured(ctx) && b && b.refresh && !b.broken); } catch { return false; } };
export const fromName = (db) => (box(db) || {}).from_name || DEFAULT_FROM_NAME;

function redirectOf(ctx, req) {
  const c = cfg(ctx);
  if (c.redirect) return c.redirect;
  const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim(), host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  return `${proto}://${host}/api/ms/callback`;
}
async function token(ctx, params) {
  const c = cfg(ctx);
  let r;
  try {
    r = await fetch(`${c.login}/${encodeURIComponent(c.tenant)}/oauth2/v2.0/token`, { method: "POST", signal: AbortSignal.timeout(30000),
      headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, scope: MS_SCOPE, ...params }).toString() });
  } catch (e) { throw Object.assign(new Error(`Could not reach Microsoft: ${(e.cause && e.cause.code) || e.message}`), { code: "network" }); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw Object.assign(new Error(String(j.error_description || j.error || `HTTP ${r.status}`).split("\r\n")[0].slice(0, 240)), { code: j.error || "refused" });
  return j;
}
/** A fresh access token (kept in memory only); a refused refresh marks the mailbox "Sign in again". */
async function access(ctx) {
  const b = box(ctx.db);
  if (!b || !b.refresh) throw Object.assign(new Error("No Microsoft mailbox is connected"), { code: "no_mailbox" });
  const mem = ctx.msAccess;
  if (mem && mem.at === b.at && mem.exp > Date.now() + 60e3) return mem.token;
  const refresh = unseal(ctx, b.refresh);
  if (!refresh) { setSetting(ctx.db, KEY, { ...b, broken: "The saved sign-in can't be read on this server — sign in again" }); throw Object.assign(new Error("Sign in with Microsoft again (Settings › WhatsApp & E-mail)"), { code: "sign_in_again" }); }
  let j;
  try { j = await token(ctx, { grant_type: "refresh_token", refresh_token: refresh }); }
  catch (e) {
    if (e.code !== "network") setSetting(ctx.db, KEY, { ...b, broken: e.message.slice(0, 200) });
    throw Object.assign(new Error(`Microsoft sign-in expired — Admin presses “Sign in again” (${e.message.slice(0, 120)})`), { code: e.code === "network" ? "network" : "sign_in_again" });
  }
  // Microsoft may hand out a new refresh token: keep only the newest, sealed
  if (j.refresh_token && j.refresh_token !== refresh) setSetting(ctx.db, KEY, { ...b, refresh: seal(ctx, j.refresh_token) });
  ctx.msAccess = { at: b.at, token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return j.access_token;
}

/** Send one e-mail from the connected mailbox. m: {to, subject, html, text, attachments:[{filename, content, contentType, cid}]}. */
export async function msSend(ctx, m) {
  const c = cfg(ctx), b = box(ctx.db), tok = await access(ctx);
  const to = (Array.isArray(m.to) ? m.to : String(m.to || "").split(/[,;]/)).map((x) => String(x).trim()).filter(Boolean);
  const message = { subject: m.subject, body: { contentType: "HTML", content: m.html || String(m.text || "").replace(/[&<>]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[x])).replace(/\n/g, "<br>") },
    toRecipients: to.map((address) => ({ emailAddress: { address } })),
    // the display name staff and candidates see; the address is the connected mailbox itself
    from: { emailAddress: { address: b.email, name: b.from_name || DEFAULT_FROM_NAME } },
    attachments: (m.attachments || []).map((a) => ({ "@odata.type": "#microsoft.graph.fileAttachment", name: a.filename, contentType: a.contentType || "application/octet-stream",
      contentBytes: Buffer.from(a.content).toString("base64"), ...(a.cid ? { isInline: true, contentId: a.cid } : {}) })) };
  const post = async (msg) => {
    try {
      return await fetch(`${c.graph}/v1.0/me/sendMail`, { method: "POST", signal: AbortSignal.timeout(30000), headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ message: msg, saveToSentItems: true }) });
    } catch (e) { throw Object.assign(new Error(`Could not reach Microsoft: ${(e.cause && e.cause.code) || e.message}`), { code: "network" }); }
  };
  let r = await post(message);
  // a tenant that refuses the display name ("send as"): the message still goes, with the mailbox's own name
  if (r.status === 403) { const t = await r.clone().text().catch(() => ""); if (/SendAs|SendOnBehalf/i.test(t)) { const { from, ...plain } = message; r = await post(plain); } }
  if (!r.ok) {
    const t = await r.text().catch(() => ""); let why = t.slice(0, 200);
    try { const j = JSON.parse(t); why = (j.error && (j.error.message || j.error.code)) || why; } catch {}
    if (r.status === 401) ctx.msAccess = null;
    throw Object.assign(new Error(`Microsoft refused the e-mail (${r.status}): ${why}`), { code: "refused" });
  }
  return { via: "microsoft" };
}

/** What the browser may see: never a token. */
export function msPublic(ctx) {
  const b = box(ctx.db) || {};
  return { configured: msConfigured(ctx), connected: !!b.refresh, ready: msReady(ctx), email: b.email || "", account_name: b.name || "", from_name: b.from_name || DEFAULT_FROM_NAME,
    default_from_name: DEFAULT_FROM_NAME, connected_at: b.at || null, broken: b.broken || null, smtp: !!(ctx.env && ctx.env.SMTP_HOST),
    missing: ["MS_CLIENT_ID", "MS_TENANT_ID", "MS_CLIENT_SECRET", "MS_REDIRECT_URI"].filter((k) => !(ctx.env || {})[k]) };
}

export function registerMsMail(api, ctx) {
  const { db } = ctx;
  const states = (ctx.msStates ||= new Map());
  const isAdmin = (sess) => sess && sess.user.role === "admin";
  const needAdmin = (sess) => { if (!isAdmin(sess)) throw new HttpError(403, "forbidden", "Only the System Admin can change the HR mailbox"); };
  const back = (res, q) => { res.writeHead(302, { Location: `/#/settings/whatsapp?${q}` }); res.end(); };

  api.get("/api/settings/email", (req, res) => {
    if (!can(req.sess, "settings.edit")) throw new HttpError(403, "forbidden", "You do not have permission for this");
    send(req, res, 200, { ...msPublic(ctx), admin: isAdmin(req.sess) });
  });
  // "Sign in with Microsoft" / "Sign in again": the browser goes to Microsoft and comes back to /api/ms/callback
  api.get("/api/ms/start", (req, res) => {
    if (!isAdmin(req.sess)) return back(res, `ms=err&m=${encodeURIComponent("Only the System Admin can connect the HR mailbox")}`);
    if (!msConfigured(ctx)) return back(res, `ms=err&m=${encodeURIComponent("Microsoft sign-in is not set up on this server yet (MS_CLIENT_ID and MS_CLIENT_SECRET)")}`);
    for (const [k, v] of states) if (v.exp < Date.now()) states.delete(k);
    const st = crypto.randomBytes(24).toString("base64url"), redirect = redirectOf(ctx, req), c = cfg(ctx);
    states.set(st, { by: req.sess.user.id, exp: Date.now() + 15 * 60e3, redirect });
    const q = new URLSearchParams({ client_id: c.id, response_type: "code", redirect_uri: redirect, response_mode: "query", scope: MS_SCOPE, state: st, prompt: "select_account" });
    res.writeHead(302, { Location: `${c.login}/${encodeURIComponent(c.tenant)}/oauth2/v2.0/authorize?${q}` }); res.end();
  });
  // no login needed here (Microsoft sends the browser back): the one-time state says who started it
  api.get("/api/ms/callback", async (req, res) => {
    const st = req.query.get("state") || "", s0 = states.get(st);
    states.delete(st);
    if (!s0 || s0.exp < Date.now()) return back(res, `ms=err&m=${encodeURIComponent("The sign-in link expired — try again")}`);
    if (req.query.get("error")) return back(res, `ms=err&m=${encodeURIComponent(String(req.query.get("error_description") || req.query.get("error")).split("\r\n")[0].slice(0, 300))}`);
    try {
      const j = await token(ctx, { grant_type: "authorization_code", code: req.query.get("code") || "", redirect_uri: s0.redirect });
      if (!j.refresh_token) throw new Error("Microsoft did not give a refresh token (is offline_access allowed?)");
      const me = await (await fetch(`${cfg(ctx).graph}/v1.0/me`, { headers: { authorization: `Bearer ${j.access_token}` }, signal: AbortSignal.timeout(30000) })).json().catch(() => ({}));
      const email = String(me.mail || me.userPrincipalName || "").toLowerCase();
      if (!email) throw new Error("Microsoft did not say which mailbox this is");
      const was = box(db) || {}, at = nowIso();
      setSetting(db, KEY, { email, name: String(me.displayName || ""), refresh: seal(ctx, j.refresh_token), at, by: s0.by, from_name: was.from_name || DEFAULT_FROM_NAME });
      ctx.msAccess = { at, token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
      audit(db, s0.by, "settings.email_connect", "settings", null, was.email ? { email: was.email } : null, { email }); // never a token
      return back(res, `ms=ok&e=${encodeURIComponent(email)}`);
    } catch (e) { return back(res, `ms=err&m=${encodeURIComponent(String(e.message || e).slice(0, 300))}`); }
  });
  api.put("/api/settings/email", async (req, res) => {
    needAdmin(req.sess);
    const b = await readJson(req), cur = box(db);
    if (!cur) throw new HttpError(409, "no_mailbox", "Connect the HR mailbox first");
    const name = String(b.from_name ?? "").replace(/[\r\n"<>]/g, " ").trim().slice(0, 80) || DEFAULT_FROM_NAME;
    setSetting(db, KEY, { ...cur, from_name: name });
    audit(db, req.sess.user.id, "settings.email_name", "settings", null, { from_name: cur.from_name || DEFAULT_FROM_NAME }, { from_name: name });
    send(req, res, 200, { ...msPublic(ctx), admin: true });
  });
  api.delete("/api/settings/email", (req, res) => {
    needAdmin(req.sess);
    const cur = box(db);
    setSetting(db, KEY, null); ctx.msAccess = null;
    audit(db, req.sess.user.id, "settings.email_disconnect", "settings", null, cur ? { email: cur.email } : null, null);
    send(req, res, 200, { ...msPublic(ctx), admin: true });
  });
}
