/* WhatsApp for the portal's notifications (Settings › WhatsApp, Admin): the notifications that also go by e-mail (leave and
 * permission decisions, approvals waiting, HR matters…) are also sent by WhatsApp to the person's mobile, with one approved
 * template, through Meta's WhatsApp Cloud API or through iOmniHub — Admin chooses which, and can switch at any time.
 *  - iOmniHub: its customer API, exactly as Nama CRM uses it — server liveapi.iomnihub.ai (can be changed), every call
 *    carries the x-tenant-id and x-api-key headers (both sealed, never logged or sent back), the WABA id and the sender
 *    number come from "Load WABA" (GET /tenant-waba/client), templates are read by name and language from
 *    /tenant/whatsapp-template/client/get-template and sent with /tenant/whatsapp-message/client/send-template-message
 *    {whatsappNumber, to, templateName, bodyVariables}.
 *  - The setting "whatsapp": {enabled, provider: "meta"|"iomnihub", audience: "all"|"managers", meta:{…}, iomni:{…}}.
 *    Tokens and keys are sealed (server/ai.mjs seal: AES-256-GCM, master key outside the database); never sent back.
 *  - The general template (Utility): "nama_notification" in Arabic (ar) and "nama_notification_en" in English (en):
 *    {{1}} the title, {{2}} the text, {{3}} the link to open. Notifications and the password reset link use it.
 *  - Templates by purpose (setting "whatsapp".purposes): the onboarding link, the contract to review and sign, and the
 *    signing code each have their own approved template in Arabic and English (exact name and language code), what
 *    fills each body {{n}}, and the value of the URL / copy-code button. Not set up → the general template is used.
 *  - Each person can turn WhatsApp off for themselves (Notifications page). A failed message is logged ("whatsapp_log",
 *    the last 100) and never stops the action that caused it. iOmniHub has no delivery updates; Meta's are not used here. */
import { getSetting, setSetting } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { can, isApprover } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { seal, unseal } from "./ai.mjs";
import { whenText } from "./when-text.mjs";
import { NOTICE_GROUPS, noticeMode, noticePrefs, defaultChannels, channelsFor, waOffFrom } from "./notice-groups.mjs";
import { mailReady } from "./notify.mjs";

export const WA_PROVIDERS = ["meta", "iomnihub"];
export const IOMNI_BASE = "https://liveapi.iomnihub.ai";
const BASE = { meta: "https://graph.facebook.com", iomnihub: IOMNI_BASE };
const base = (ctx, p) => ((ctx.waBases && ctx.waBases[p]) || BASE[p]).replace(/\/$/, "");
const ioBase = (ctx, s) => ((ctx.waBases && ctx.waBases.iomnihub) || s.iomni.base || IOMNI_BASE).replace(/\/$/, "");
const digits = (x) => String(x || "").replace(/\D/g, "");
const MANAGER_ROLES = ["hr", "admin", "ceo", "chairman", "manager"];
/** The approved general template: one name per language (Meta and iOmniHub alike). */
export const GENERAL = { ar: { name: "nama_notification", lang: "ar" }, en: { name: "nama_notification_en", lang: "en" } };
const OLD_GENERAL = /^hr_notification(_ar|_en)?$/; // the old name, never approved: replaced by the one above
export const TEMPLATE = {
  name: GENERAL.ar.name, nameEn: GENERAL.en.name,
  ar: "📢 {{1}}\n{{2}}\n\nافتح بوابة الموارد البشرية: {{3}}",
  en: "📢 {{1}}\n{{2}}\n\nOpen the HR portal: {{3}}",
};

/** The purposes with their own templates. values: what a {{n}} or the button can hold (the sender fills them). */
export const PURPOSES = {
  onboarding: { values: ["name", "username", "link", "hours"],
    def: { ar: { name: "nama_onboarding_link", lang: "ar_MA" }, en: { name: "nama_onboarding_link_en", lang: "en" }, body: ["name", "link"], button: "" } },
  contract: { values: ["name", "ref", "company", "link", "token"],
    def: { ar: { name: "nama_contract_review", lang: "ar" }, en: { name: "nama_contract_review_en", lang: "en" }, body: ["name", "ref"], button: "token" } },
  otp: { values: ["code", "minutes"], auth: true, // Authentication template: the code in the body and on the copy-code button
    def: { ar: { name: "nama_signing_otp", lang: "ar" }, en: { name: "nama_signing_otp_en", lang: "en" }, body: ["code"], button: "code" } },
  // to candidates: in their own language only, never the general template (it carries a portal link)
  interview_invite: { values: ["name", "job", "when", "place"], only: true,
    def: { ar: { name: "nama_interview_invite", lang: "ar" }, en: { name: "nama_interview_invite_en", lang: "en" }, body: ["name", "job", "when", "place"], button: "" } },
  interview_reminder: { values: ["name", "job", "when", "place"], only: true,
    def: { ar: { name: "nama_interview_reminder", lang: "ar" }, en: { name: "nama_interview_reminder_en", lang: "en" }, body: ["name", "job", "when", "place"], button: "" } },
  interview_cancelled: { values: ["name", "job", "when"], only: true,
    def: { ar: { name: "nama_interview_cancelled", lang: "ar" }, en: { name: "nama_interview_cancelled_en", lang: "en" }, body: ["name", "job", "when"], button: "" } },
  application_update: { values: ["name", "job"], only: true, // the polite rejection
    def: { ar: { name: "nama_application_update", lang: "ar" }, en: { name: "nama_application_update_en", lang: "en" }, body: ["name", "job"], button: "" } },
};
const NAME_RE = /^[a-z0-9_]{1,512}$/, LANG_RE = /^[a-z]{2,3}(_[A-Z]{2})?$/;
/** A purpose's templates as saved, with the defaults for anything not saved yet. */
export function purposeOf(s, k) {
  const d = PURPOSES[k].def, x = (s.purposes || {})[k] || {};
  const side = (l) => ({ name: (x[l] && x[l].name !== undefined ? x[l].name : d[l].name) || "", lang: (x[l] && x[l].lang) || d[l].lang });
  return { ar: side("ar"), en: side("en"), body: Array.isArray(x.body) ? x.body : d.body, button: x.button !== undefined ? x.button : d.button };
}
/** The saved settings; the general template defaults to nama_notification (ar) / nama_notification_en (en), and the
 * old never-approved name (hr_notification) is read as those. */
const raw = (db) => {
  const s = getSetting(db, "whatsapp", {}) || {}, meta = { ...(s.meta || {}) }, iomni = { ...(s.iomni || {}) };
  if (!meta.template || OLD_GENERAL.test(meta.template)) meta.template = GENERAL.ar.name;
  if (!meta.templateEn || OLD_GENERAL.test(meta.templateEn)) meta.templateEn = GENERAL.en.name;
  for (const [l, k] of [["ar", "Ar"], ["en", "En"]]) if (!iomni[`tpl${k}Name`] || OLD_GENERAL.test(iomni[`tpl${k}Name`])) { iomni[`tpl${k}Name`] = GENERAL[l].name; iomni[`tpl${k}Lang`] = GENERAL[l].lang; }
  return { enabled: !!s.enabled, provider: s.provider === "iomnihub" ? "iomnihub" : "meta", audience: s.audience === "managers" ? "managers" : "all", meta, iomni, purposes: s.purposes || {} };
};
/** The general template in use: its name and language code for Arabic and English. */
export function generalOf(s) {
  if (s.provider === "iomnihub") return { ar: { name: s.iomni.tplArName || "", lang: s.iomni.tplArLang || "ar" }, en: { name: s.iomni.tplEnName || "", lang: s.iomni.tplEnLang || "en" } };
  return { ar: { name: s.meta.template || "", lang: s.meta.langAr || "ar" }, en: { name: s.meta.templateEn || s.meta.template || "", lang: s.meta.langEn || "en" } };
}
const metaReady = (ctx, s) => !!(s.meta.phoneId && unseal(ctx, s.meta.token) && s.meta.template);
const iomniReady = (ctx, s) => !!(unseal(ctx, s.iomni.tenant) && unseal(ctx, s.iomni.key) && digits(s.iomni.sender).length >= 8 && (s.iomni.tplArName || s.iomni.tplEnName));
const readyOf = (ctx, s) => (s.provider === "iomnihub" ? iomniReady(ctx, s) : metaReady(ctx, s));
/** The saved settings and whether WhatsApp can send now (Settings › WhatsApp & E-mail). */
export const waRaw = (db) => raw(db);
export const waReady = (ctx) => { try { const s = raw(ctx.db); return s.enabled && readyOf(ctx, s); } catch { return false; } };
const hint = (box) => (box && box.last4 ? `••••${box.last4}` : "");

/** What the browser may see: never a token or key. */
export function waPublic(ctx) {
  const s = raw(ctx.db);
  return { enabled: s.enabled, provider: s.provider, audience: s.audience, ready: s.enabled && readyOf(ctx, s), metaReady: metaReady(ctx, s), iomniReady: iomniReady(ctx, s),
    meta: { phoneId: s.meta.phoneId || "", template: s.meta.template || "", templateEn: s.meta.templateEn || "", langAr: s.meta.langAr ?? "ar", langEn: s.meta.langEn ?? "en", version: s.meta.version || "", tokenHint: hint(s.meta.token) },
    iomni: { tenantHint: hint(s.iomni.tenant), keyHint: hint(s.iomni.key), base: s.iomni.base || "", defaultBase: IOMNI_BASE, wabaId: s.iomni.wabaId || "", sender: s.iomni.sender || "",
      tplArName: s.iomni.tplArName || "", tplArLang: s.iomni.tplArLang || "", tplEnName: s.iomni.tplEnName || "", tplEnLang: s.iomni.tplEnLang || "" },
    purposes: Object.fromEntries(Object.keys(PURPOSES).map((k) => [k, { ...purposeOf(s, k), values: PURPOSES[k].values, auth: !!PURPOSES[k].auth, default: PURPOSES[k].def }])),
    template: TEMPLATE, log: waLog(ctx.db) };
}

export class WaError extends Error { constructor(code, message) { super(message); this.code = code; } }
async function call(url, opts, who) {
  let r;
  try { r = await fetch(url, { ...opts, signal: AbortSignal.timeout(30000) }); }
  catch (e) { throw new WaError("network", `Could not reach ${who}: ${(e.cause && e.cause.code) || e.message}`); }
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { j = null; }
  const why = (j && ((j.error && (j.error.message || (typeof j.error === "string" && j.error))) || j.detail || j.message)) || text.slice(0, 160) || r.statusText;
  if (r.status === 401 || r.status === 403 || (j && j.error && j.error.code === 190)) throw new WaError("bad_key", `${who} refused the ${who === "Meta" ? "access token" : "API key"} (${r.status}): ${why}`);
  if (!r.ok || (j && (j.success === false || (j.extra && j.extra.success === false)))) throw new WaError("refused", `${who} refused the message (${r.status}): ${why}`);
  return j || {};
}
const clean = (t) => String(t == null || t === "" ? "-" : t).replace(/[\n\t]+/g, " ").replace(/ {4,}/g, "   ").slice(0, 700);
/** Take any secret out of a text before it is shown or logged. */
const scrub = (t, secrets) => secrets.filter((x) => x && x.length >= 4).reduce((m, x) => m.split(x).join("…"), String(t || ""));

/** One call to iOmniHub's customer API: the tenant ID and API key go in headers only (never in the address, the log or
 * an error message). */
async function ioCall(ctx, s, method, path, body) {
  const tenant = unseal(ctx, s.iomni.tenant), key = unseal(ctx, s.iomni.key);
  if (!tenant || !key) throw new WaError("not_set_up", "Save the iOmniHub tenant ID and API key first");
  let r;
  try {
    r = await fetch(ioBase(ctx, s) + path, { method, signal: AbortSignal.timeout(30000), body: body === undefined ? undefined : JSON.stringify(body),
      headers: { accept: "application/json", "x-tenant-id": tenant, "x-api-key": key, ...(body === undefined ? {} : { "content-type": "application/json" }) } });
  } catch (e) { throw new WaError("network", `Could not reach iOmniHub: ${(e.cause && e.cause.code) || e.message}`); }
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { j = null; }
  const code = String((j && j.code) || ""), why = scrub((j && (j.description || j.message)) || text.slice(0, 160) || r.statusText, [tenant, key]);
  const tag = `${r.status}${code ? " · " + code : ""}`;
  if (r.status === 401 || r.status === 403 || /^AUTH|^Z4033|^ZAS/.test(code)) throw new WaError("bad_key", `iOmniHub refused the tenant ID and API key (${tag}): ${why} — check the tenant ID and API key`);
  if (!r.ok) throw new WaError("refused", `iOmniHub refused (${tag}): ${why}${code === "Z4002" ? " — a required value is missing (check the template variables)" : code === "Z4042" ? " — not found (check the template name and the WABA id)" : ""}`);
  return j == null ? {} : j;
}
const maxVar = (t) => { let m = 0; for (const x of String(t || "").matchAll(/\{\{\s*(\d+)\s*\}\}/g)) m = Math.max(m, Number(x[1])); return m; };
function normTpl(t) {
  const comps = Array.isArray(t.components) ? t.components : [], find = (re) => comps.find((c) => re.test(String(c.type || ""))) || {};
  const body = find(/^BODY$/i), btn = find(/^BUTTONS$/i);
  return { id: String(t.id ?? ""), name: String(t.name || ""), language: String(t.language || ""), status: String(t.status || "").toUpperCase(), category: String(t.messageType || ""),
    active: t.active !== false, deleted: !(t.deleted == null || t.deleted === "" || t.deleted === "0" || t.deleted === 0 || t.deleted === false),
    body: String(body.text || ""), vars: maxVar(body.text), buttons: (btn.buttons || []).map((b) => ({ type: String(b.type || ""), text: String(b.text || ""), url: String(b.url || "") })) };
}
const approved = (t) => t.status === "APPROVED" && t.active && !t.deleted;
/** The WABA's templates (name, exact language code, status, body, buttons), read page by page; kept 10 minutes. */
export async function ioTemplates(ctx, s, fresh = false) {
  if (!s.iomni.wabaId) throw new WaError("no_waba", "Add the WABA id first (use “Load WABA from iOmni”)");
  const cache = (ctx.waTplCache ||= new Map()), ck = `${ioBase(ctx, s)}|${s.iomni.wabaId}`, hit = cache.get(ck);
  if (!fresh && hit && hit.at > Date.now() - 600e3) return hit.items;
  const all = [];
  for (let off = 0, guard = 0; guard < 20; guard++) {
    const j = await ioCall(ctx, s, "POST", "/tenant/whatsapp-template/client/get-template", { wabaId: Number(s.iomni.wabaId) || s.iomni.wabaId, query: { count: true, size: 100, offset: off, orderBy: [{ property: "id", direction: "DESC" }] } });
    const rows = Array.isArray(j.data) ? j.data : Array.isArray(j) ? j : [];
    all.push(...rows); off += rows.length;
    if (!rows.length || off >= (Number(j.count) || 0)) break;
  }
  const items = all.map(normTpl).filter((t) => t.name);
  cache.set(ck, { at: Date.now(), items });
  return items;
}
/** A template by its exact name and exact language code; it must be approved. */
async function ioFind(ctx, s, name, lang) {
  const same = (await ioTemplates(ctx, s)).filter((t) => t.name === name && !t.deleted);
  if (!same.length) throw new WaError("no_template", `The template "${name}" is not on iOmniHub (WABA ${s.iomni.wabaId})`);
  const t = same.find((x) => x.language === lang);
  if (!t) throw new WaError("wrong_language", `The template "${name}" is on iOmniHub in ${same.map((x) => x.language || "?").join(", ")}, not in ${lang}`);
  if (!approved(t)) throw new WaError("not_approved", `The template "${name}" (${lang}) is ${t.status || "not approved"}${t.active ? "" : ", inactive"} — only approved templates can be sent`);
  return t;
}
async function ioSend(ctx, s, { phone, name, vars = [], buttons = [] }) {
  if (digits(s.iomni.sender).length < 8) throw new WaError("not_set_up", "Add the iOmniHub sender number (use “Load WABA from iOmni”)");
  const body = { whatsappNumber: digits(s.iomni.sender), to: phone, templateName: name };
  if (vars.length) body.bodyVariables = vars;
  if (buttons.length) body.buttonVariables = buttons;
  const j = await ioCall(ctx, s, "POST", "/tenant/whatsapp-message/client/send-template-message", body);
  return { id: String(j.referenceId || j.id || ""), via: "iomnihub" };
}

/** Send the template to one number ("+968…" or digits) in a language; params fill {{1}}, {{2}}, … Returns {id, via}. */
export async function waSend(ctx, { to, lang = "ar", params = [] }, s = raw(ctx.db)) {
  const phone = String(to || "").replace(/\D/g, "");
  if (phone.length < 8) throw new WaError("no_phone", "No valid mobile number");
  if (s.provider === "iomnihub") {
    const useEn = (lang === "en" && s.iomni.tplEnName) || !s.iomni.tplArName;
    const name = useEn ? s.iomni.tplEnName : s.iomni.tplArName, code = useEn ? s.iomni.tplEnLang || "en" : s.iomni.tplArLang || "ar";
    if (!name) throw new WaError("not_set_up", "iOmniHub is not set up (choose the general template)");
    // approved in that exact language? (otherwise the caller sends the e-mail)
    if (s.iomni.wabaId) await ioFind(ctx, s, name, code);
    return ioSend(ctx, s, { phone, name, vars: params.map(clean) });
  }
  const token = unseal(ctx, s.meta.token);
  if (!s.meta.phoneId || !token || !s.meta.template) throw new WaError("not_set_up", "Meta is not set up (phone number ID, token and template)");
  const code = lang === "en" ? s.meta.langEn || s.meta.langAr || "en" : s.meta.langAr || s.meta.langEn || "ar";
  const v = s.meta.version ? "/" + String(s.meta.version).replace(/^\/|\/$/g, "") : "";
  const j = await call(`${base(ctx, "meta")}${v}/${encodeURIComponent(s.meta.phoneId)}/messages`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ messaging_product: "whatsapp", to: phone, type: "template", template: { name: lang === "en" ? s.meta.templateEn || s.meta.template : s.meta.template, language: { code }, components: [{ type: "body", parameters: params.map((p) => ({ type: "text", text: clean(p) })) }] } }) }, "Meta");
  return { id: ((j.messages || [])[0] || {}).id || "", via: "meta" };
}

const pick = (v, lang) => (v && typeof v === "object" ? v[lang] ?? v.ar ?? v.en ?? "" : v);
/** Send a purpose's own template (onboarding · contract · otp) in the person's language. values: {name, link, code…};
 * a value may be {ar, en}. When the purpose has no template for the provider in use, the general template is sent with
 * `fallback` (what the general notification shows) — exactly as before. Returns {id, via, template}. */
export async function waSendPurpose(ctx, purpose, { to, lang = "ar", values = {}, fallback = [], strict = false, noGeneral = false }, s = raw(ctx.db)) {
  // a candidate purpose (interview invitation and reminder): only the template in the person's own language — never the
  // other language, never the general template; when it can't go, the caller uses e-mail
  const only = !!PURPOSES[purpose].only;
  const p = purposeOf(s, purpose), side = p[lang] && p[lang].name ? p[lang] : only ? null : p[lang === "en" ? "ar" : "en"];
  if (only && !side) throw new WaError("no_template", `No ${lang === "en" ? "English" : "Arabic"} template is set for this message`);
  const general = async () => ({ ...(await waSend(ctx, { to, lang, params: fallback }, s)), template: "general" });
  if (!side || !side.name) return general();
  try { return await sendPurpose(ctx, s, p, side, to, values); }
  catch (e) {
    // the purpose template isn't on the channel yet, or the provider refused it: the message still goes, with the
    // general template (the Settings test is strict, so it shows the real reason); never for a candidate purpose
    // with noGeneral (a message that also goes by e-mail): the reason is logged and e-mail takes over
    if (strict || only || noGeneral || e.code === "no_phone" || e.code === "not_set_up") throw e;
    console.error(`WhatsApp ${purpose} template "${side.name}" failed (${e.message}) — sent with the general template`);
    return general();
  }
}
async function sendPurpose(ctx, s, p, side, to, values) {
  const L = side === p.ar ? "ar" : "en";
  const phone = String(to || "").replace(/\D/g, "");
  if (phone.length < 8) throw new WaError("no_phone", "No valid mobile number");
  const body = p.body.map((k) => clean(pick(values[k], L))), button = p.button ? String(pick(values[p.button], L) ?? "").slice(0, 200) : "";
  if (p.button && !button) throw new WaError("no_button_value", `Nothing to put on the template's button (${p.button})`);
  if (s.provider === "iomnihub") {
    if (!unseal(ctx, s.iomni.tenant) || !unseal(ctx, s.iomni.key)) throw new WaError("not_set_up", "iOmniHub is not set up (tenant ID and API key)");
    // the exact name in the exact language code, approved — checked against the WABA's templates before sending
    if (s.iomni.wabaId) await ioFind(ctx, s, side.name, side.lang);
    // the URL button's variable (the signing token) or the copy-code button (the code)
    const r = await ioSend(ctx, s, { phone, name: side.name, vars: body, buttons: button ? [button] : [] });
    return { ...r, template: side.name };
  }
  const token = unseal(ctx, s.meta.token);
  if (!s.meta.phoneId || !token) throw new WaError("not_set_up", "Meta is not set up (phone number ID and token)");
  const v = s.meta.version ? "/" + String(s.meta.version).replace(/^\/|\/$/g, "") : "";
  const components = [];
  if (body.length) components.push({ type: "body", parameters: body.map((x) => ({ type: "text", text: x })) });
  // the URL button's variable; an Authentication template's copy-code button takes the code the same way
  if (button) components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: button }] });
  const j = await call(`${base(ctx, "meta")}${v}/${encodeURIComponent(s.meta.phoneId)}/messages`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ messaging_product: "whatsapp", to: phone, type: "template", template: { name: side.name, language: { code: side.lang }, components } }) }, "Meta");
  return { id: ((j.messages || [])[0] || {}).id || "", via: "meta", template: side.name };
}

/** The WhatsApp rows of the one message log (server/messages.mjs), newest first, as the WhatsApp card shows them. */
function waLog(db) {
  try { return db.prepare("SELECT at, ok, via, title, reason error, test FROM message_log WHERE channel='whatsapp' ORDER BY id DESC LIMIT 20").all().map((r) => ({ ...r, ok: !!r.ok, test: !!r.test })); }
  catch { return []; }
}
function logSend(ctx, row) {
  try {
    ctx.db.prepare("INSERT INTO message_log(at,type,channel,to_addr,ok,reason,via,title,by_user_id,test) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run(new Date().toISOString(), row.type || (row.test ? "test" : "general"), "whatsapp", row.to || null, row.ok ? 1 : 0, row.error || null, row.via || null, row.title || null, row.user_id || null, row.test ? 1 : 0);
  } catch (e) { console.error(`message log: ${e.message}`); }
}
/** Who is sent WhatsApp: on, set up, the person hasn't turned it off, has a mobile, and is in the audience Admin chose. */
export function waRecipient(ctx, userId, s = raw(ctx.db)) {
  if (!s.enabled || !readyOf(ctx, s)) return null;
  const r = ctx.db.prepare("SELECT u.id, u.role, u.lang, e.id emp_id, e.mobile, e.personal_phone, e.wa_off FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.id=? AND u.active=1").get(userId);
  if (!r || r.wa_off) return null;
  if (s.audience === "managers" && !MANAGER_ROLES.includes(r.role) && !isApprover(ctx.db, r.emp_id)) return null;
  const to = String(r.mobile || r.personal_phone || "").replace(/\D/g, "");
  return to.length >= 8 ? { to, lang: r.lang === "en" ? "en" : "ar" } : null;
}
/** Called by notify() for the notifications that also go by e-mail. Never throws; failures are logged. */
export function waNotify(ctx, ids, msg) { // (kept for compatibility; server/messages.mjs delivers notifications now)
  let s; try { s = raw(ctx.db); } catch { return; }
  if (!s.enabled || !readyOf(ctx, s)) return;
  const url = (ctx.env.PUBLIC_URL || "").replace(/\/$/, "") + "/" + (msg.link || "");
  for (const id of ids) {
    let who; try { who = waRecipient(ctx, id, s); } catch { who = null; }
    if (!who) continue;
    const en = who.lang === "en";
    const params = [en ? msg.title_en : msg.title_ar, (en ? msg.body_en : msg.body_ar) || "-", url];
    const job = waSend(ctx, { to: who.to, lang: who.lang, params }, s)
      .then((r) => logSend(ctx, { user_id: id, via: r.via, ok: true, id: r.id, title: params[0] }))
      .catch((e) => { console.error(`WhatsApp to user ${id} failed: ${e.message}`); try { logSend(ctx, { user_id: id, via: s.provider, ok: false, error: String(e.message).slice(0, 200), title: params[0] }); } catch {} });
    if (ctx.waJobs) ctx.waJobs.push(job); // tests wait for these
  }
}

export function registerWhatsapp(api, ctx) {
  const { db } = ctx;
  const need = (sess) => { if (!can(sess, "settings.edit")) throw new HttpError(403, "forbidden", "You do not have permission for this"); };
  const invalid = (field, message) => Object.assign(new HttpError(400, "invalid", message), { field });

  api.get("/api/settings/whatsapp", (req, res) => { need(req.sess); send(req, res, 200, waPublic(ctx)); });
  api.put("/api/settings/whatsapp", async (req, res) => {
    need(req.sess);
    const b = await readJson(req), cur = getSetting(db, "whatsapp", {}) || {}, before = waPublic(ctx);
    const next = { ...cur, meta: { ...(cur.meta || {}) }, iomni: { ...(cur.iomni || {}) } };
    if ("provider" in b) { if (!WA_PROVIDERS.includes(b.provider)) throw invalid("provider", "Choose Meta or iOmniHub"); next.provider = b.provider; }
    if ("audience" in b) next.audience = b.audience === "managers" ? "managers" : "all";
    if ("enabled" in b) next.enabled = !!b.enabled;
    const m = b.meta || {};
    for (const [k, n] of [["phoneId", 40], ["template", 80], ["templateEn", 80], ["langAr", 10], ["langEn", 10], ["version", 12]]) if (k in m) next.meta[k] = String(m[k] ?? "").trim().slice(0, n);
    if (next.meta.phoneId && !/^\d{5,}$/.test(next.meta.phoneId)) throw invalid("phoneId", "The phone number ID is a number from Meta (not the phone number itself)");
    for (const k of ["template", "templateEn"]) if (next.meta[k] && !/^[a-z0-9_]+$/.test(next.meta[k])) throw invalid(k, "The template name uses lowercase letters, numbers and underscores, exactly as in Meta");
    if (m.token) { const tk = String(m.token).trim(); if (tk.length < 20 || /\s/.test(tk)) throw invalid("token", "This doesn't look like a Meta access token — copy it again"); next.meta.token = seal(ctx, tk); }
    if (m.clearToken) delete next.meta.token;
    const io = b.iomni || {};
    for (const k of ["channelId", "channelName", "tplAr", "tplEn"]) delete next.iomni[k]; // the old open-API settings (api.iomnihub.ai) are not used any more
    if ("base" in io) {
      const v = String(io.base ?? "").trim().replace(/\/+$/, "");
      if (v && !/^https:\/\/[a-z0-9.-]+(:\d{2,5})?$/i.test(v)) throw invalid("base", `The server address is like ${IOMNI_BASE}`);
      next.iomni.base = v === IOMNI_BASE ? "" : v;
    }
    if ("wabaId" in io) { const v = String(io.wabaId ?? "").trim(); if (v && !/^\d{1,20}$/.test(v)) throw invalid("wabaId", "The WABA id is a number (use “Load WABA from iOmni”)"); next.iomni.wabaId = v; }
    if ("sender" in io) { const v = digits(io.sender).slice(0, 20); if (v && v.length < 8) throw invalid("sender", "The sender number is the WhatsApp number with its country code, e.g. 96824000000"); next.iomni.sender = v; }
    for (const l of ["Ar", "En"]) {
      if (`tpl${l}Name` in io) { const v = String(io[`tpl${l}Name`] ?? "").trim(); if (v && !NAME_RE.test(v)) throw invalid(`tpl${l}Name`, "Choose the template from the list"); next.iomni[`tpl${l}Name`] = v; }
      if (`tpl${l}Lang` in io) { const v = String(io[`tpl${l}Lang`] ?? "").trim(); if (v && !/^[a-z]{2,3}([_-][A-Za-z]{2,4})?$/.test(v)) throw invalid(`tpl${l}Lang`, "Choose the template from the list"); next.iomni[`tpl${l}Lang`] = v; }
    }
    if (io.tenant) { const k = String(io.tenant).trim(); if (k.length < 4 || k.length > 100 || /\s/.test(k)) throw invalid("tenant", "This doesn't look like an iOmniHub tenant ID — copy it again"); next.iomni.tenant = seal(ctx, k); }
    if (io.clearTenant) delete next.iomni.tenant;
    if (io.key) { const k = String(io.key).trim(); if (k.length < 8 || /\s/.test(k)) throw invalid("key", "This doesn't look like an iOmniHub API key — copy it again"); next.iomni.key = seal(ctx, k); }
    if (io.clearKey) delete next.iomni.key;
    if (Object.keys(io).length) ctx.waTplCache && ctx.waTplCache.clear();
    if (b.purposes && typeof b.purposes === "object") {
      next.purposes = Object.fromEntries(Object.entries(cur.purposes || {}).filter(([k]) => PURPOSES[k]));
      for (const [k, x] of Object.entries(b.purposes)) {
        if (!PURPOSES[k] || !x || typeof x !== "object") continue;
        const was = purposeOf({ purposes: next.purposes }, k), out = { ...was };
        for (const l of ["ar", "en"]) if (x[l]) {
          const name = String(x[l].name ?? was[l].name).trim(), lang = String(x[l].lang ?? was[l].lang).trim();
          if (name && !NAME_RE.test(name)) throw invalid(`${k}_${l}_name`, "The template name uses lowercase letters, numbers and underscores, exactly as approved");
          if (!LANG_RE.test(lang)) throw invalid(`${k}_${l}_lang`, "The language code is as approved, e.g. ar, ar_MA, en or en_US");
          out[l] = { name, lang };
        }
        if (Array.isArray(x.body)) {
          if (x.body.length > 10 || x.body.some((v) => !PURPOSES[k].values.includes(v))) throw invalid(`${k}_body`, "Choose what each variable holds from the list");
          out.body = x.body;
        }
        if ("button" in x) { if (x.button && !PURPOSES[k].values.includes(x.button)) throw invalid(`${k}_button`, "Choose what the button holds from the list"); out.button = x.button || ""; }
        next.purposes[k] = out;
      }
      ctx.waTplCache && ctx.waTplCache.clear();
    }
    if (next.purposes) next.purposes = Object.fromEntries(Object.entries(next.purposes).filter(([k]) => PURPOSES[k])); // e.g. the rejected password reset template
    setSetting(db, "whatsapp", next);
    const s = raw(db);
    if (s.enabled && !readyOf(ctx, s)) next.enabled = false; // nothing to send with yet: stays off (the screen says what's missing)
    setSetting(db, "whatsapp", next);
    const after = waPublic(ctx);
    const brief = (x) => ({ enabled: x.enabled, provider: x.provider, audience: x.audience, meta: { ...x.meta }, iomni: { ...x.iomni },
      purposes: Object.fromEntries(Object.entries(x.purposes).map(([k, v]) => [k, { ar: v.ar, en: v.en, body: v.body, button: v.button }])) });
    audit(db, req.sess.user.id, "settings.whatsapp", "settings", null, brief(before), brief(after));
    send(req, res, 200, after);
  });
  // iOmniHub: "Load WABA from iOmni" (the tenant's WhatsApp accounts) and the WABA's templates, with the saved tenant ID and key
  const ioErr = (e) => (e instanceof WaError ? new HttpError(e.code === "not_set_up" || e.code === "no_waba" ? 400 : 502, e.code === "not_set_up" ? "no_key" : "iomnihub", e.message) : e);
  api.post("/api/settings/whatsapp/iomnihub/waba", async (req, res) => {
    need(req.sess);
    let j; try { j = await ioCall(ctx, raw(db), "GET", "/tenant-waba/client"); } catch (e) { throw ioErr(e); }
    const items = (Array.isArray(j) ? j : Array.isArray(j.data) ? j.data : []).map((w) => ({ id: String(w.id ?? ""), sender: digits(String(w.phoneCode || "") + String(w.phone || "")),
      team: String(w.teamName || w.facebookBusinessName || ""), verification: String(w.whatsappVerificationStatus || ""), quality: String(w.whatsappQualityRatings || ""), limit: String(w.messagingLimit || "") })).filter((w) => /^\d+$/.test(w.id));
    if (items.length === 1) { // one WhatsApp account: filled in straight away
      const cur = getSetting(db, "whatsapp", {}) || {};
      setSetting(db, "whatsapp", { ...cur, iomni: { ...(cur.iomni || {}), wabaId: items[0].id, sender: items[0].sender } });
      ctx.waTplCache && ctx.waTplCache.clear();
      audit(db, req.sess.user.id, "settings.whatsapp", "settings", null, { wabaId: (cur.iomni || {}).wabaId || null }, { wabaId: items[0].id, sender: items[0].sender });
    }
    send(req, res, 200, { items, settings: waPublic(ctx) });
  });
  api.get("/api/settings/whatsapp/iomnihub/templates", async (req, res) => {
    need(req.sess);
    let items; try { items = await ioTemplates(ctx, raw(db), req.query.get("refresh") === "1"); } catch (e) { throw ioErr(e); }
    send(req, res, 200, { items: items.filter((t) => !t.deleted).map((t) => ({ ...t, approved: approved(t) })) });
  });
  // a test message to one number through the provider in use (Admin's own mobile)
  api.post("/api/settings/whatsapp/test", async (req, res) => {
    need(req.sess);
    const b = await readJson(req), lang = b.lang === "en" ? "en" : "ar", s = raw(db);
    if (!readyOf(ctx, s)) throw new HttpError(400, "not_set_up", "Finish setting up this provider first");
    const url = (ctx.env.PUBLIC_URL || "").replace(/\/$/, "") + "/#/notifications";
    const params = lang === "en" ? ["Test message from the HR portal", "If you can read this, WhatsApp notifications work.", url] : ["رسالة تجريبية من بوابة الموارد البشرية", "إذا وصلتك هذه الرسالة فإشعارات واتساب تعمل.", url];
    // a purpose's own template, with sample values (never a real link, token or code)
    const purpose = PURPOSES[b.purpose] ? b.purpose : null;
    const sample = { job: { ar: "وظيفة تجريبية", en: "Test position" }, when: { ar: whenText("2026-12-14T10:00", "ar"), en: whenText("2026-12-14T10:00", "en") },
      place: { ar: "مكان تجريبي — https://maps.google.com/?q=23.58,58.38", en: "Test place — https://maps.google.com/?q=23.58,58.38" }, name: { ar: "موظف تجريبي", en: "Test person" }, username: "test.user", link: url, hours: "48", ref: "DRAFT-0000-0000", company: { ar: "شركة تجريبية", en: "Test company" }, token: "TEST-TOKEN", code: "123456", minutes: "10" };
    const to = String(b.to || "").replace(/\D/g, "");
    try { const r = purpose ? await waSendPurpose(ctx, purpose, { to: b.to, lang, values: sample, fallback: params, strict: true }, s) : await waSend(ctx, { to: b.to, lang, params }, s); logSend(ctx, { user_id: req.sess.user.id, to, via: r.via, ok: true, id: r.id, title: purpose ? `${purpose} · ${r.template}` : params[0], test: true }); send(req, res, 200, { ok: true, via: r.via, id: r.id, template: r.template || null }); }
    catch (e) { const msg = scrub(e.message, [unseal(ctx, s.iomni.key), unseal(ctx, s.iomni.tenant), unseal(ctx, s.meta.token)]); logSend(ctx, { user_id: req.sess.user.id, to, via: s.provider, ok: false, error: msg.slice(0, 200), test: true }); send(req, res, 200, { ok: false, code: e.code || "error", error: msg.slice(0, 300) }); }
  });
  // each person: how my notifications reach me besides the portal — WhatsApp and e-mail for each group, my own choice,
  // else the company default Admin set for the group; WhatsApp only for those it can reach (audience, mobile, set up)
  const meState = (req) => {
    const s = raw(db), emp = req.sess.employee;
    const row = emp ? db.prepare("SELECT mobile, personal_phone, email, wa_off, notice_prefs FROM employees WHERE id=?").get(emp.id) : null;
    const audienceOk = !!emp && (s.audience === "all" || MANAGER_ROLES.includes(req.sess.user.role) || isApprover(db, emp.id));
    const phone = row ? String(row.mobile || row.personal_phone || "") : "";
    const hasEmail = !!row && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(row.email || "").trim()), box = mailReady(ctx);
    const prefs = noticePrefs(row && row.notice_prefs);
    return { available: s.enabled && readyOf(ctx, s) && audienceOk, off: !!(row && row.wa_off), phone: phone ? `…${phone.replace(/\D/g, "").slice(-4)}` : "",
      groups: NOTICE_GROUPS, prefs, off_groups: waOffFrom(row && row.notice_prefs),
      // the company default (what Admin chose) and what I get, for each group
      group_modes: Object.fromEntries(NOTICE_GROUPS.map((g) => [g, noticeMode(db, g)])),
      defaults: Object.fromEntries(NOTICE_GROUPS.map((g) => [g, defaultChannels(db, g)])),
      channels: Object.fromEntries(NOTICE_GROUPS.map((g) => [g, channelsFor(db, row && row.notice_prefs, g)])),
      whatsapp_on: !!(s.enabled && readyOf(ctx, s)),
      email_available: hasEmail && box, email_why: !box ? "no_mailbox" : !hasEmail ? "no_email" : null };
  };
  api.get("/api/me/whatsapp", (req, res) => send(req, res, 200, meState(req)));
  api.put("/api/me/whatsapp", async (req, res) => {
    const emp = req.sess.employee; if (!emp) throw new HttpError(400, "invalid", "No staff profile");
    const b = await readJson(req);
    const cur = db.prepare("SELECT wa_off, notice_prefs FROM employees WHERE id=?").get(emp.id) || {};
    const off = "off" in b ? !!b.off : !!cur.wa_off;
    let prefs = b.reset ? {} : noticePrefs(cur.notice_prefs);
    // my choice per group: {group: {wa, email}}; a value equal to the company default is dropped (it follows Admin again)
    if (b.prefs && typeof b.prefs === "object") {
      for (const [g, c] of Object.entries(noticePrefs(b.prefs))) {
        const d = defaultChannels(db, g), next = { ...(prefs[g] || {}), ...c };
        for (const k of ["wa", "email"]) if (next[k] === d[k]) delete next[k];
        if (Object.keys(next).length) prefs[g] = next; else delete prefs[g];
      }
    }
    // the older form: the full list of groups I turned WhatsApp off for
    if (Array.isArray(b.off_groups)) {
      const offs = new Set(b.off_groups.filter((g) => NOTICE_GROUPS.includes(g)));
      for (const g of NOTICE_GROUPS) {
        const p = { ...(prefs[g] || {}) };
        if (offs.has(g)) p.wa = false; else if (p.wa === false) delete p.wa;
        if (offs.has(g) && defaultChannels(db, g).wa === false) delete p.wa;
        if (Object.keys(p).length) prefs[g] = p; else delete prefs[g];
      }
    }
    const json = Object.keys(prefs).length ? JSON.stringify(prefs) : null;
    db.prepare("UPDATE employees SET wa_off=?, notice_prefs=?, wa_off_groups=NULL WHERE id=?").run(off ? 1 : 0, json, emp.id);
    audit(db, req.sess.user.id, "me.whatsapp", "employee", emp.id, { wa_off: !!cur.wa_off, prefs: noticePrefs(cur.notice_prefs) }, { wa_off: off, prefs });
    send(req, res, 200, { ok: true, ...meState(req) });
  });
}
