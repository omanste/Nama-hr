/* WhatsApp for the portal's notifications (Settings › WhatsApp, Admin): the notifications that also go by e-mail (leave and
 * permission decisions, approvals waiting, HR matters…) are also sent by WhatsApp to the person's mobile, with one approved
 * template, through Meta's WhatsApp Cloud API or through iOmniHub — Admin chooses which, and can switch at any time.
 *  - The setting "whatsapp": {enabled, provider: "meta"|"iomnihub", audience: "all"|"managers", meta:{…}, iomni:{…}}.
 *    Tokens and keys are sealed (server/ai.mjs seal: AES-256-GCM, master key outside the database); never sent back.
 *  - Template ("hr_notification", Utility, Arabic and English): {{1}} the title, {{2}} the text, {{3}} the link to open.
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

export const WA_PROVIDERS = ["meta", "iomnihub"];
const BASE = { meta: "https://graph.facebook.com", iomnihub: "https://api.iomnihub.ai" };
const base = (ctx, p) => ((ctx.waBases && ctx.waBases[p]) || BASE[p]).replace(/\/$/, "");
const MANAGER_ROLES = ["hr", "admin", "ceo", "chairman", "manager"];
export const TEMPLATE = {
  name: "hr_notification",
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
};
const NAME_RE = /^[a-z0-9_]{1,512}$/, LANG_RE = /^[a-z]{2,3}(_[A-Z]{2})?$/;
/** A purpose's templates as saved, with the defaults for anything not saved yet. */
export function purposeOf(s, k) {
  const d = PURPOSES[k].def, x = (s.purposes || {})[k] || {};
  const side = (l) => ({ name: (x[l] && x[l].name !== undefined ? x[l].name : d[l].name) || "", lang: (x[l] && x[l].lang) || d[l].lang });
  return { ar: side("ar"), en: side("en"), body: Array.isArray(x.body) ? x.body : d.body, button: x.button !== undefined ? x.button : d.button };
}
const raw = (db) => { const s = getSetting(db, "whatsapp", {}) || {}; return { enabled: !!s.enabled, provider: s.provider === "iomnihub" ? "iomnihub" : "meta", audience: s.audience === "managers" ? "managers" : "all", meta: s.meta || {}, iomni: s.iomni || {}, purposes: s.purposes || {} }; };
const metaReady = (ctx, s) => !!(s.meta.phoneId && unseal(ctx, s.meta.token) && s.meta.template);
const iomniReady = (ctx, s) => !!(unseal(ctx, s.iomni.key) && s.iomni.channelId && (s.iomni.tplAr || s.iomni.tplEn));
const readyOf = (ctx, s) => (s.provider === "iomnihub" ? iomniReady(ctx, s) : metaReady(ctx, s));
const hint = (box) => (box && box.last4 ? `••••${box.last4}` : "");

/** What the browser may see: never a token or key. */
export function waPublic(ctx) {
  const s = raw(ctx.db);
  return { enabled: s.enabled, provider: s.provider, audience: s.audience, ready: s.enabled && readyOf(ctx, s), metaReady: metaReady(ctx, s), iomniReady: iomniReady(ctx, s),
    meta: { phoneId: s.meta.phoneId || "", template: s.meta.template || "", langAr: s.meta.langAr ?? "ar", langEn: s.meta.langEn ?? "en", version: s.meta.version || "", tokenHint: hint(s.meta.token) },
    iomni: { keyHint: hint(s.iomni.key), channelId: s.iomni.channelId || "", channelName: s.iomni.channelName || "", tplAr: s.iomni.tplAr || "", tplArName: s.iomni.tplArName || "", tplEn: s.iomni.tplEn || "", tplEnName: s.iomni.tplEnName || "" },
    purposes: Object.fromEntries(Object.keys(PURPOSES).map((k) => [k, { ...purposeOf(s, k), values: PURPOSES[k].values, auth: !!PURPOSES[k].auth, default: PURPOSES[k].def }])),
    template: TEMPLATE, log: (getSetting(ctx.db, "whatsapp_log", []) || []).slice(0, 20) };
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

/** Send the template to one number ("+968…" or digits) in a language; params fill {{1}}, {{2}}, … Returns {id, via}. */
export async function waSend(ctx, { to, lang = "ar", params = [] }, s = raw(ctx.db)) {
  const phone = String(to || "").replace(/\D/g, "");
  if (phone.length < 8) throw new WaError("no_phone", "No valid mobile number");
  if (s.provider === "iomnihub") {
    const key = unseal(ctx, s.iomni.key);
    if (!key || !s.iomni.channelId || !(s.iomni.tplAr || s.iomni.tplEn)) throw new WaError("not_set_up", "iOmniHub is not set up (API key, channel and template)");
    const u = new URL(`${base(ctx, "iomnihub")}/stable/open/whatsapp/send-template-message`); u.searchParams.set("api_key", key);
    const j = await call(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ template_id: lang === "en" ? s.iomni.tplEn || s.iomni.tplAr : s.iomni.tplAr || s.iomni.tplEn,
      channel_id: s.iomni.channelId, customer_phone: "+" + phone, attributes: Object.fromEntries(params.map((p, i) => [String(i + 1), clean(p)])) }) }, "iOmniHub");
    return { id: ((((j.extra || {}).report || {}).messages || [])[0] || {}).id || j.id || "", via: "iomnihub" };
  }
  const token = unseal(ctx, s.meta.token);
  if (!s.meta.phoneId || !token || !s.meta.template) throw new WaError("not_set_up", "Meta is not set up (phone number ID, token and template)");
  const code = lang === "en" ? s.meta.langEn || s.meta.langAr || "en" : s.meta.langAr || s.meta.langEn || "ar";
  const v = s.meta.version ? "/" + String(s.meta.version).replace(/^\/|\/$/g, "") : "";
  const j = await call(`${base(ctx, "meta")}${v}/${encodeURIComponent(s.meta.phoneId)}/messages`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ messaging_product: "whatsapp", to: phone, type: "template", template: { name: s.meta.template, language: { code }, components: [{ type: "body", parameters: params.map((p) => ({ type: "text", text: clean(p) })) }] } }) }, "Meta");
  return { id: ((j.messages || [])[0] || {}).id || "", via: "meta" };
}

/** iOmniHub knows a template by its id: look it up by its exact name (and language, when the list gives one) in the
 * channel's templates — cached 10 minutes. */
async function ioTemplate(ctx, s, name, lang) {
  const cache = (ctx.waTplCache ||= new Map()), ck = `${s.iomni.channelId}`;
  let hit = cache.get(ck);
  if (!hit || hit.at < Date.now() - 600e3) {
    const u = new URL(`${base(ctx, "iomnihub")}/stable/open/whatsapp/get-template-list`); u.searchParams.set("api_key", unseal(ctx, s.iomni.key)); u.searchParams.set("platform_id", s.iomni.channelId);
    const j = await call(u, { method: "GET" }, "iOmniHub");
    hit = { at: Date.now(), items: Array.isArray(j) ? j : j.data || [] }; cache.set(ck, hit);
  }
  const same = hit.items.filter((x) => x.name === name);
  const t = same.find((x) => !(x.language || x.lang) || (x.language || x.lang) === lang) || same[0];
  if (!t) throw new WaError("no_template", `The template "${name}" is not in the iOmniHub channel`);
  return t;
}
const pick = (v, lang) => (v && typeof v === "object" ? v[lang] ?? v.ar ?? v.en ?? "" : v);
/** Send a purpose's own template (onboarding · contract · otp) in the person's language. values: {name, link, code…};
 * a value may be {ar, en}. When the purpose has no template for the provider in use, the general template is sent with
 * `fallback` (what the general notification shows) — exactly as before. Returns {id, via, template}. */
export async function waSendPurpose(ctx, purpose, { to, lang = "ar", values = {}, fallback = [], strict = false }, s = raw(ctx.db)) {
  const p = purposeOf(s, purpose), side = p[lang] && p[lang].name ? p[lang] : p[lang === "en" ? "ar" : "en"];
  const general = async () => ({ ...(await waSend(ctx, { to, lang, params: fallback }, s)), template: "general" });
  if (!side || !side.name) return general();
  try { return await sendPurpose(ctx, s, p, side, to, values); }
  catch (e) {
    // the purpose template isn't on the channel yet, or the provider refused it: the message still goes, with the
    // general template (the Settings test is strict, so it shows the real reason)
    if (strict || e.code === "no_phone" || e.code === "not_set_up") throw e;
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
    const key = unseal(ctx, s.iomni.key);
    if (!key || !s.iomni.channelId) throw new WaError("not_set_up", "iOmniHub is not set up (API key and channel)");
    const tpl = await ioTemplate(ctx, s, side.name, side.lang);
    const vars = Object.fromEntries(body.map((v, i) => [String(i + 1), v]));
    if (!button) {
      const u = new URL(`${base(ctx, "iomnihub")}/stable/open/whatsapp/send-template-message`); u.searchParams.set("api_key", key);
      const j = await call(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ template_id: String(tpl.id), channel_id: s.iomni.channelId, customer_phone: "+" + phone, attributes: vars }) }, "iOmniHub");
      return { id: ((((j.extra || {}).report || {}).messages || [])[0] || {}).id || j.id || "", via: "iomnihub", template: side.name };
    }
    // a button variable (the signing link's token, the copy-code button): iOmniHub's send with body and button variables
    const f = new FormData();
    f.set("template_id", String(tpl.id)); f.set("channel_id", s.iomni.channelId); f.set("customer_phone", "+" + phone); f.set("header_type", "none");
    f.set("body_vars", JSON.stringify(vars)); f.set("button_vars", JSON.stringify({ 1: button }));
    const u = new URL(`${base(ctx, "iomnihub")}/stable/open/whatsapp/send-template`); u.searchParams.set("api_key", key);
    const j = await call(u, { method: "POST", body: f }, "iOmniHub");
    return { id: j.id || "", via: "iomnihub", template: side.name };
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

function logSend(ctx, row) {
  const L = getSetting(ctx.db, "whatsapp_log", []) || [];
  setSetting(ctx.db, "whatsapp_log", [{ at: new Date().toISOString(), ...row }, ...L].slice(0, 100));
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
export function waNotify(ctx, ids, msg) {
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
  ctx.whatsapp = (ids, msg) => waNotify(ctx, ids, msg);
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
    for (const [k, n] of [["phoneId", 40], ["template", 80], ["langAr", 10], ["langEn", 10], ["version", 12]]) if (k in m) next.meta[k] = String(m[k] ?? "").trim().slice(0, n);
    if (next.meta.phoneId && !/^\d{5,}$/.test(next.meta.phoneId)) throw invalid("phoneId", "The phone number ID is a number from Meta (not the phone number itself)");
    if (next.meta.template && !/^[a-z0-9_]+$/.test(next.meta.template)) throw invalid("template", "The template name uses lowercase letters, numbers and underscores, exactly as in Meta");
    if (m.token) { const tk = String(m.token).trim(); if (tk.length < 20 || /\s/.test(tk)) throw invalid("token", "This doesn't look like a Meta access token — copy it again"); next.meta.token = seal(ctx, tk); }
    if (m.clearToken) delete next.meta.token;
    const io = b.iomni || {};
    for (const [k, n] of [["channelId", 30], ["channelName", 120], ["tplAr", 30], ["tplArName", 120], ["tplEn", 30], ["tplEnName", 120]]) if (k in io) next.iomni[k] = String(io[k] ?? "").trim().slice(0, n);
    for (const k of ["channelId", "tplAr", "tplEn"]) if (next.iomni[k] && !/^\d{1,30}$/.test(next.iomni[k])) throw invalid(k, "Choose the iOmniHub channel and templates from the lists");
    if (io.key) { const k = String(io.key).trim(); if (k.length < 8 || /\s/.test(k)) throw invalid("key", "This doesn't look like an iOmniHub API key — copy it again from Team settings"); next.iomni.key = seal(ctx, k); }
    if (io.clearKey) delete next.iomni.key;
    if (b.purposes && typeof b.purposes === "object") {
      next.purposes = { ...(cur.purposes || {}) };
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
    const s = { enabled: !!next.enabled, provider: next.provider === "iomnihub" ? "iomnihub" : "meta", meta: next.meta, iomni: next.iomni };
    if (s.enabled && !readyOf(ctx, s)) next.enabled = false; // nothing to send with yet: stays off (the screen says what's missing)
    setSetting(db, "whatsapp", next);
    const after = waPublic(ctx);
    const brief = (x) => ({ enabled: x.enabled, provider: x.provider, audience: x.audience, meta: { ...x.meta }, iomni: { ...x.iomni },
      purposes: Object.fromEntries(Object.entries(x.purposes).map(([k, v]) => [k, { ar: v.ar, en: v.en, body: v.body, button: v.button }])) });
    audit(db, req.sess.user.id, "settings.whatsapp", "settings", null, brief(before), brief(after));
    send(req, res, 200, after);
  });
  // iOmniHub: the team's WhatsApp channels and a channel's templates, with the saved key
  const ioGet = async (path, query) => {
    const key = unseal(ctx, raw(db).iomni.key);
    if (!key) throw new HttpError(400, "no_key", "Save the iOmniHub API key first");
    const u = new URL(base(ctx, "iomnihub") + path); u.searchParams.set("api_key", key); for (const [k, v] of Object.entries(query || {})) u.searchParams.set(k, String(v));
    try { return await call(u, { method: "GET" }, "iOmniHub"); } catch (e) { throw new HttpError(502, "iomnihub", e.message); }
  };
  const list = (j) => (Array.isArray(j) ? j : j.data || []);
  api.get("/api/settings/whatsapp/iomnihub/channels", async (req, res) => {
    need(req.sess);
    const j = await ioGet("/stable/open/whatsapp/get-platform-list");
    send(req, res, 200, { items: list(j).map((x) => ({ id: String(x.id), title: String(x.title || ""), number: String(x.number || "") })) });
  });
  api.get("/api/settings/whatsapp/iomnihub/templates", async (req, res) => {
    need(req.sess);
    const ch = String(req.query.get("channel") || raw(db).iomni.channelId || "");
    if (!/^\d+$/.test(ch)) throw new HttpError(400, "invalid", "Choose the channel first");
    const j = await ioGet("/stable/open/whatsapp/get-template-list", { platform_id: ch });
    send(req, res, 200, { items: list(j).map((x) => ({ id: String(x.id), name: String(x.name || ""), status: String(x.status || ""), body: String(x.body || ""), vars: (x.attributes || []).length,
      language: String(x.language || x.lang || ""), buttons: (x.buttons || []).map((y) => ({ type: String(y.type || ""), title: String(y.title || ""), value: String(y.value || "") })) })) });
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
    const sample = { name: { ar: "موظف تجريبي", en: "Test person" }, username: "test.user", link: url, hours: "48", ref: "DRAFT-0000-0000", company: { ar: "شركة تجريبية", en: "Test company" }, token: "TEST-TOKEN", code: "123456", minutes: "10" };
    try { const r = purpose ? await waSendPurpose(ctx, purpose, { to: b.to, lang, values: sample, fallback: params, strict: true }, s) : await waSend(ctx, { to: b.to, lang, params }, s); logSend(ctx, { user_id: req.sess.user.id, via: r.via, ok: true, id: r.id, title: purpose ? `${purpose} · ${r.template}` : params[0], test: true }); send(req, res, 200, { ok: true, via: r.via, id: r.id, template: r.template || null }); }
    catch (e) { const key = unseal(ctx, s.provider === "iomnihub" ? s.iomni.key : s.meta.token) || "\u0000"; const msg = String(e.message || "").split(key).join("…"); logSend(ctx, { user_id: req.sess.user.id, via: s.provider, ok: false, error: msg.slice(0, 200), test: true }); send(req, res, 200, { ok: false, code: e.code || "error", error: msg.slice(0, 300) }); }
  });
  // each person: WhatsApp for my notifications (on unless I turn it off)
  api.get("/api/me/whatsapp", (req, res) => {
    const s = raw(db), emp = req.sess.employee;
    const row = emp ? db.prepare("SELECT mobile, personal_phone, wa_off FROM employees WHERE id=?").get(emp.id) : null;
    const audienceOk = !!emp && (s.audience === "all" || MANAGER_ROLES.includes(req.sess.user.role) || isApprover(db, emp.id));
    const phone = row ? String(row.mobile || row.personal_phone || "") : "";
    send(req, res, 200, { available: s.enabled && readyOf(ctx, s) && audienceOk, off: !!(row && row.wa_off), phone: phone ? `…${phone.replace(/\D/g, "").slice(-4)}` : "" });
  });
  api.put("/api/me/whatsapp", async (req, res) => {
    const emp = req.sess.employee; if (!emp) throw new HttpError(400, "invalid", "No staff profile");
    const b = await readJson(req);
    db.prepare("UPDATE employees SET wa_off=? WHERE id=?").run(b.off ? 1 : 0, emp.id);
    audit(db, req.sess.user.id, "me.whatsapp", "employee", emp.id, null, { wa_off: !!b.off });
    send(req, res, 200, { ok: true, off: !!b.off });
  });
}
