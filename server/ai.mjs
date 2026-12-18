/* AI for the ID reader (Settings › AI & ID reader, Admin only): OpenRouter, OpenAI, Gemini or Claude reads an ID card,
 * passport or visa (photo or PDF). Off by default; when it is off, fails or times out, the reader on our own server
 * (Tesseract, server/idread.mjs) reads it as before. Read values stay suggestions the person or HR confirms.
 *  - The settings live in the setting "ai": {enabled, provider, model: {<provider>: id}, keys: {<provider>: sealed}}.
 *    Each key is sealed with AES-256-GCM. The master key is AI_SECRET when set, else a random file DATA_DIR/.ai-master,
 *    so a backup (or a copy of the database) carries no usable key. A key is never sent back to the browser.
 *  - What the AI says is checked: the "<<<" lines it copies go through our own check digits (only those values count as
 *    verified), dates must be real, numbers the right length, names in the right alphabet. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { getSetting, setSetting } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { can } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { parseMrz } from "./idread.mjs";
import { toCountryCode } from "../public/js/countries.js";
import { PROVIDERS, recommendedFor, defaultModel } from "./ai-models.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TIMEOUT = 30000;
export const BASES = {
  openrouter: "https://openrouter.ai/api/v1",
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  anthropic: "https://api.anthropic.com/v1",
};
const base = (ctx, p) => (ctx.aiBases && ctx.aiBases[p]) || BASES[p];

// ---------- keys ----------
function masterKey(ctx) {
  if (ctx.env.AI_SECRET) return crypto.createHash("sha256").update(String(ctx.env.AI_SECRET)).digest();
  const file = path.join(ctx.dataDir, ".ai-master");
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString("base64"), { mode: 0o600 });
  return Buffer.from(fs.readFileSync(file, "utf8").trim(), "base64");
}
export function seal(ctx, plain) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", masterKey(ctx), iv);
  const data = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return { v: 1, iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64"), last4: String(plain).slice(-4) };
}
export function unseal(ctx, box) {
  if (!box || !box.data) return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", masterKey(ctx), Buffer.from(box.iv, "base64"));
    d.setAuthTag(Buffer.from(box.tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(box.data, "base64")), d.final()]).toString("utf8");
  } catch { return null; } // sealed on another server (a restored backup): the key has to be entered again here
}

const raw = (db) => ({ enabled: false, provider: "gemini", model: {}, keys: {}, ...getSetting(db, "ai", {}) });
/** What the browser may see: never a key, only whether one is saved (and its last 4 characters). */
export function aiPublic(ctx) {
  const s = raw(ctx.db);
  const keys = Object.fromEntries(PROVIDERS.map((p) => [p, s.keys[p] ? { saved: true, last4: s.keys[p].last4, usable: unseal(ctx, s.keys[p]) !== null } : { saved: false }]));
  return { enabled: !!s.enabled, provider: s.provider, model: Object.fromEntries(PROVIDERS.map((p) => [p, s.model[p] || defaultModel(p)])), keys,
    active: aiActive(ctx) ? { provider: s.provider, model: s.model[s.provider] || defaultModel(s.provider) } : null };
}
/** The provider, model and key to read with — or null when AI is off or has no usable key. */
export function aiActive(ctx) {
  const s = raw(ctx.db);
  if (!s.enabled || !PROVIDERS.includes(s.provider)) return null;
  const key = unseal(ctx, s.keys[s.provider]);
  return key ? { provider: s.provider, model: s.model[s.provider] || defaultModel(s.provider), key } : null;
}

// ---------- calling the providers ----------
const ID_PROMPT = `You read identity documents for an HR system in Oman: a civil ID card (front or back), a passport or a visa.
Return ONLY one JSON object, no other text, with these keys (leave out any you cannot read clearly; never guess):
"kind": "id" | "passport" | "visa",
"civil_id": the civil number (digits only),
"card_no": the ID card number,
"passport_no", "visa_no",
"name_en": the full name in English as printed (given names first),
"name_ar": the full name in Arabic as printed,
"dob": date of birth "YYYY-MM-DD",
"expiry": expiry date "YYYY-MM-DD",
"gender": "male" | "female",
"nationality": ISO 3166-1 alpha-2 code (e.g. "OM"),
"mrz": the machine-readable lines (the lines with "<<<") exactly as printed, one string per line, as an array.`;

export class AiError extends Error { constructor(code, message) { super(message); this.code = code; } }
async function call(url, opts) {
  let r;
  try { r = await fetch(url, { ...opts, signal: AbortSignal.timeout(TIMEOUT) }); }
  catch (e) { throw new AiError(e.name === "TimeoutError" ? "timeout" : "network", e.name === "TimeoutError" ? "The AI took too long to answer" : `Could not reach the AI provider (${e.message})`); }
  const text = await r.text();
  let body; try { body = JSON.parse(text); } catch { body = null; }
  if (!r.ok) {
    const msg = (body && (body.error?.message || body.error?.status || body.message)) || text.slice(0, 200) || `HTTP ${r.status}`;
    const code = r.status === 401 || r.status === 403 ? "bad_key" : r.status === 402 ? "no_credit" : r.status === 429 ? "rate_limited" : r.status === 404 ? "bad_model" : "provider_error";
    throw new AiError(code, String(msg));
  }
  return body;
}
const b64 = (buf) => Buffer.from(buf).toString("base64");

/** Ask the provider to read the document; returns the raw text of its answer. */
async function ask(ctx, { provider, model, key }, buffer, mime, PROMPT = ID_PROMPT) {
  const pdf = mime === "application/pdf", data = b64(buffer);
  if (provider === "openai" || provider === "openrouter") {
    const part = pdf ? { type: "file", file: { filename: "document.pdf", file_data: `data:application/pdf;base64,${data}` } } : { type: "image_url", image_url: { url: `data:${mime};base64,${data}` } };
    const headers = { "content-type": "application/json", authorization: `Bearer ${key}` };
    if (provider === "openrouter") Object.assign(headers, { "HTTP-Referer": "https://hr.nama.omanste.com", "X-Title": "Nama HR" });
    const body = await call(`${base(ctx, provider)}/chat/completions`, { method: "POST", headers,
      body: JSON.stringify({ model, messages: [{ role: "user", content: [{ type: "text", text: PROMPT }, part] }], response_format: { type: "json_object" } }) });
    return body?.choices?.[0]?.message?.content || "";
  }
  if (provider === "gemini") {
    const body = await call(`${base(ctx, provider)}/models/${encodeURIComponent(model)}:generateContent`, { method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: PROMPT }, { inline_data: { mime_type: mime, data } }] }], generationConfig: { responseMimeType: "application/json", temperature: 0 } }) });
    return (body?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  }
  if (provider === "anthropic") {
    const block = pdf ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } } : { type: "image", source: { type: "base64", media_type: mime, data } };
    const body = await call(`${base(ctx, provider)}/messages`, { method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2026-10-21" },
      body: JSON.stringify({ model, max_tokens: 4000, messages: [{ role: "user", content: [block, { type: "text", text: PROMPT }] }] }) });
    if (body?.stop_reason === "refusal") throw new AiError("refused", "The AI declined to read this document");
    return (body?.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  }
  throw new AiError("bad_provider", "Unknown AI provider");
}

/** Ask the provider a text-only question (no file); returns the raw text of its answer. */
async function askText(ctx, { provider, model, key }, prompt) {
  if (provider === "openai" || provider === "openrouter") {
    const headers = { "content-type": "application/json", authorization: `Bearer ${key}` };
    if (provider === "openrouter") Object.assign(headers, { "HTTP-Referer": "https://hr.nama.omanste.com", "X-Title": "Nama HR" });
    const body = await call(`${base(ctx, provider)}/chat/completions`, { method: "POST", headers,
      body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], response_format: { type: "json_object" } }) });
    return body?.choices?.[0]?.message?.content || "";
  }
  if (provider === "gemini") {
    const body = await call(`${base(ctx, provider)}/models/${encodeURIComponent(model)}:generateContent`, { method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0 } }) });
    return (body?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  }
  if (provider === "anthropic") {
    const body = await call(`${base(ctx, provider)}/messages`, { method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2026-10-21" },
      body: JSON.stringify({ model, max_tokens: 4000, messages: [{ role: "user", content: prompt }] }) });
    if (body?.stop_reason === "refusal") throw new AiError("refused", "The AI declined to translate this text");
    return (body?.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  }
  throw new AiError("bad_provider", "Unknown AI provider");
}

/** Translate HR/legal wording between Arabic and English for the employment contract. Only the given text (and the
 * glossary terms) is sent — the caller never passes names, ID numbers or amounts. `glossary`: [{ ar, en }].
 * Returns the translated text; throws AiError (or `off` when no provider is set up). */
export async function aiTranslate(ctx, text, from, to, glossary = [], active = aiActive(ctx)) {
  if (!active) throw new AiError("off", "AI is not set up in Settings › AI");
  const src = String(text || "").slice(0, 6000);
  if (!src.trim()) return "";
  const lang = { ar: "Arabic (Modern Standard, formal, as used in Omani employment contracts)", en: "English (formal, as used in employment contracts)" };
  const terms = glossary.filter((g) => g && g.ar && g.en).slice(0, 200).map((g) => `- ${g[from]} => ${g[to]}`).join("\n");
  const prompt = `Translate the text below from ${lang[from]} to ${lang[to]} for an HR employment contract in Oman.
Keep the meaning exact, keep line breaks and list order, do not add or drop anything, do not explain.
${terms ? `Always use these terms:\n${terms}\n` : ""}Return ONLY a JSON object: {"text": "<the translation>"}.

TEXT:
${src}`;
  const ans = jsonFrom(await askText(ctx, active, prompt));
  const out = ans && typeof ans.text === "string" ? ans.text.trim() : "";
  if (!out) throw new AiError("bad_answer", "The AI did not return a translation");
  return out.slice(0, 8000);
}

/** Laws & regulations watch: compare law articles with the company rules. `input`: { source: {name,type,number},
 * articles: [{no, kind, text, old?}], rules: [{key, label_en, value, where}] } — law text and policy settings only, never
 * anything about a person. Returns [{ no, summary_ar, summary_en, effective_date, conflicts: [{ rule_key, law_requires_ar,
 * law_requires_en, suggested_ar, suggested_en, suggested_value }] }]; the caller checks every rule_key and value. */
export async function aiLawCompare(ctx, input, active = aiActive(ctx)) {
  if (!active) throw new AiError("off", "AI is not set up in Settings › AI");
  const rules = input.rules.map((r) => ({ key: r.key, rule: r.label_en, value: r.value, can_change_in_settings: r.where !== "code" }));
  const prompt = `You are an employment-law analyst for a private company in the Sultanate of Oman.
Below are articles of: ${input.source.name} (${input.source.type}${input.source.number ? ` no. ${input.source.number}` : ""}), and the company's HR rules as stored in its HR portal.
For EACH article: summarise in one short sentence (Arabic and English) what it says or what changed (kind: added / changed / removed / initial / upload; "old" is the previous text),
then list every company rule that does NOT comply with it (a conflict). Only real conflicts that this article creates; none when the rule already complies or the article is unrelated to these rules.
For each conflict give the rule "key" exactly as listed, what the law requires (Arabic and English), the suggested change (Arabic and English) and, when the rule is a single number,
true/false or HH:MM, "suggested_value" as that exact JSON value (else null). If the article states when it takes effect, "effective_date" as YYYY-MM-DD, else null.
Return ONLY JSON: {"results":[{"no":"<article no as given>","summary_ar":"","summary_en":"","effective_date":null,"conflicts":[{"rule_key":"","law_requires_ar":"","law_requires_en":"","suggested_ar":"","suggested_en":"","suggested_value":null}]}]}

COMPANY RULES:
${JSON.stringify(rules)}

ARTICLES:
${JSON.stringify(input.articles)}`;
  const ans = jsonFrom(await askText(ctx, active, prompt));
  if (!ans || !Array.isArray(ans.results)) throw new AiError("bad_answer", "The AI did not return a comparison");
  const nos = new Set(input.articles.map((a) => a.no));
  return ans.results.filter((r) => r && nos.has(String(r.no))).map((r) => ({ no: String(r.no), summary_ar: String(r.summary_ar || "").slice(0, 600), summary_en: String(r.summary_en || "").slice(0, 600),
    effective_date: typeof r.effective_date === "string" ? r.effective_date : null, conflicts: Array.isArray(r.conflicts) ? r.conflicts : [] }));
}

// ---------- checking what the AI says ----------
const realDate = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
const AR = /^[ء-ي]+$/, EN = /^[A-Za-z'’-]+$/;
const words = (s) => String(s || "").trim().split(/\s+/).filter(Boolean);
/** The first JSON object in a reply (some models wrap it in ``` fences or a sentence). */
export function jsonFrom(text) {
  const s = String(text || ""), i = s.indexOf("{"), j = s.lastIndexOf("}");
  if (i < 0 || j <= i) return null;
  try { return JSON.parse(s.slice(i, j + 1)); } catch { return null; }
}
/** The AI's answer → the reader's values (the same keys as readDocument), keeping only what passes the checks. */
export function checkRead(ans) {
  if (!ans || typeof ans !== "object") return {};
  const out = {};
  if (["id", "passport", "visa"].includes(ans.kind)) out.kind = ans.kind;
  const digits = (v, min, max) => { const d = String(v ?? "").replace(/\s/g, ""); return new RegExp(`^\\d{${min},${max}}$`).test(d) ? d : undefined; };
  const docNo = (v) => { const d = String(v ?? "").replace(/\s/g, "").toUpperCase(); return /^[A-Z0-9]{5,12}$/.test(d) ? d : undefined; };
  out.civil_id = digits(ans.civil_id, 7, 9);
  out.card_no = docNo(ans.card_no); out.passport_no = docNo(ans.passport_no); out.visa_no = docNo(ans.visa_no);
  if (realDate(ans.dob)) out.dob = ans.dob;
  if (realDate(ans.expiry)) out.expiry = ans.expiry;
  if (["male", "female"].includes(String(ans.gender || "").toLowerCase())) out.gender = String(ans.gender).toLowerCase();
  if (ans.nationality) { const n = String(ans.nationality).trim(); const c = /^[A-Za-z]{2}$/.test(n) ? n.toUpperCase() : toCountryCode(n); if (/^[A-Z]{2}$/.test(c || "")) out.nationality = c; }
  const en = words(ans.name_en); if (en.length >= 2 && en.length <= 8 && en.every((w) => EN.test(w))) out.name_en = en.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(" ");
  const ar = words(String(ans.name_ar || "").replace(/[ً-ْـ]/g, "")); if (ar.length >= 2 && ar.length <= 13 && ar.every((w) => AR.test(w))) out.name_ar = ar.join(" ");
  // the "<<<" lines: our own check digits decide what counts as verified, and they win over the AI's own reading
  const mrzText = Array.isArray(ans.mrz) ? ans.mrz.join("\n") : typeof ans.mrz === "string" ? ans.mrz : "";
  const mrz = mrzText ? parseMrz(mrzText) : {};
  const verified = [];
  for (const [k, v] of Object.entries(mrz)) {
    if (k === "name_cut" || v === undefined) continue;
    if (k === "kind") { out.kind ||= v; continue; }
    if (k === "name_en") { if (!out.name_en) out.name_en = v; continue; } // the printed name is fuller than the coded one
    if (["gender", "nationality"].includes(k)) { out[k] ||= v; continue; } // no check digit of their own
    out[k] = v; verified.push(k);
  }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  out.verified = verified;
  return out;
}

/** Read a document with the AI that is on. Returns {found, by} or throws AiError. */
export async function aiReadDocument(ctx, buffer, mime, active = aiActive(ctx)) {
  if (!active) throw new AiError("off", "AI is off");
  const text = await ask(ctx, active, buffer, mime);
  const ans = jsonFrom(text);
  if (!ans) throw new AiError("bad_answer", "The AI's answer was not readable");
  return { found: checkRead(ans), by: `ai:${active.provider}/${active.model}` };
}

// a family member's Royal Oman Police visa: the AI copies the printed labels and values, and our own parser (with its
// checks) reads them — the same as for the PDF's own text
const VISA_PROMPT = `This is a Royal Oman Police "Visa Confirmation" (e-Visa) for an HR system in Oman.
Return ONLY one JSON object: {"lines": [...]} where each item is one printed line copied exactly, in the form
"Label : value" for these labels when present: Visa Grant Date, Visa Use By Date, Visa Application No, Visa Number,
Visa Expiry Date, Family Name, Given Name(s), Gender, Nationality, Occupation Name, Travel Document Number,
Travel Document Expiry Date, Length of Stay in Oman, Number of Entries, Sponsor Name, Sponsor Address, Printed on;
plus the visa type line as printed (e.g. "14A - Relative Joining Visa (RESIDENT)") and its Arabic name as printed.
Leave a value empty when it is blank on the document; never guess.`;
/** Read a family visa with the AI that is on: its printed lines, parsed like the PDF's own text. Returns {text, by}. */
export async function aiReadVisa(ctx, buffer, mime, active = aiActive(ctx)) {
  if (!active) throw new AiError("off", "AI is off");
  const ans = jsonFrom(await ask(ctx, active, buffer, mime, VISA_PROMPT));
  if (!ans || !Array.isArray(ans.lines)) throw new AiError("bad_answer", "The AI's answer was not readable");
  return { text: ans.lines.map((l) => String(l).replace(/\s*:\s*/, " : ")).join("\n"), by: `ai:${active.provider}/${active.model}` };
}

// a company document (commercial registration, municipality licence, chamber certificate, lease, insurance …): its
// type, number and dates. Our own check (company-read.mjs) keeps only real dates and a plausible number.
const COMPANY_PROMPT = `This is a company document from Oman for an HR system's document tracker: a commercial registration
(CR) certificate, a municipality licence, a Chamber of Commerce certificate, a real-estate / tourism licence, a lease
(tenancy) contract, an insurance policy, or another licence. Return ONLY one JSON object, no other text, with these keys
(leave out any you cannot read clearly; never guess):
"kind": "cr" | "municipality" | "chamber" | "tourism" | "lease" | "insurance" | "other",
"number": the document's own number as printed (the CR number for a CR, the licence / membership / contract / policy number otherwise),
"issue_date": the date it was issued or registered (or the start of its period), as YYYY-MM-DD,
"expiry_date": the date it expires (or the end of its period), as YYYY-MM-DD,
"branch": a branch or place it is for, if the document names one (short).`;
/** Read a company document with the AI that is on. Returns {ans, by} (the raw answer, checked by the caller) or throws AiError. */
export async function aiReadCompanyDoc(ctx, buffer, mime, active = aiActive(ctx)) {
  if (!active) throw new AiError("off", "AI is off");
  const ans = jsonFrom(await ask(ctx, active, buffer, mime, COMPANY_PROMPT));
  if (!ans) throw new AiError("bad_answer", "The AI's answer was not readable");
  return { ans, by: `ai:${active.provider}/${active.model}` };
}

/** The provider's model list (ids), for the picker. Returns null when it can't be read. */
async function liveModels(ctx, provider, key) {
  try {
    if (provider === "openrouter") {
      const b = await call(`${base(ctx, provider)}/models`, { headers: key ? { authorization: `Bearer ${key}` } : {} });
      return (b.data || []).filter((m) => !m.architecture?.input_modalities || m.architecture.input_modalities.includes("image")).map((m) => ({ id: m.id, name: m.name || m.id }));
    }
    if (!key) return null;
    if (provider === "openai") {
      const b = await call(`${base(ctx, provider)}/models`, { headers: { authorization: `Bearer ${key}` } });
      return (b.data || []).map((m) => m.id).filter((id) => /^(gpt-|o\d)/.test(id) && !/(audio|realtime|transcribe|tts|search|image|embedding|instruct|-\d{4}-\d{2}-\d{2}$)/.test(id)).map((id) => ({ id, name: id }));
    }
    if (provider === "gemini") {
      const b = await call(`${base(ctx, provider)}/models?pageSize=200`, { headers: { "x-goog-api-key": key } });
      return (b.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent") && /gemini/.test(m.name) && !/(embedding|image|tts|audio|live)/.test(m.name))
        .map((m) => ({ id: m.name.replace(/^models\//, ""), name: m.displayName || m.name }));
    }
    if (provider === "anthropic") {
      const b = await call(`${base(ctx, provider)}/models?limit=100`, { headers: { "x-api-key": key, "anthropic-version": "2026-10-21" } });
      return (b.data || []).map((m) => ({ id: m.id, name: m.display_name || m.id }));
    }
  } catch { return null; }
  return null;
}

/** Plain words for an AI error (English | Arabic). */
const ERR = {
  bad_key: ["The key was refused — check it was copied in full, and that it is still active.", "رُفض المفتاح — تأكد من نسخه كاملاً وأنه ما زال فعّالاً."],
  no_credit: ["The account has no credit — add credit on the provider's billing page.", "لا يوجد رصيد في الحساب — أضف رصيداً من صفحة الفوترة لدى المزوّد."],
  rate_limited: ["Too many requests or the free limit was reached — try again in a minute, or add billing.", "طلبات كثيرة أو انتهى الحد المجاني — حاول بعد دقيقة، أو فعّل الفوترة."],
  bad_model: ["This model was not found for your account — choose another model.", "هذا النموذج غير متاح لحسابك — اختر نموذجاً آخر."],
  timeout: ["The AI took too long to answer — try again, or choose a faster model.", "تأخر الذكاء الاصطناعي في الرد — حاول مجدداً أو اختر نموذجاً أسرع."],
  network: ["The server could not reach the provider.", "تعذّر على الخادم الوصول إلى المزوّد."],
  bad_answer: ["The AI answered, but not in the expected form — choose another model.", "أجاب الذكاء الاصطناعي بصيغة غير متوقعة — اختر نموذجاً آخر."],
  refused: ["The AI declined to read the card.", "رفض الذكاء الاصطناعي قراءة البطاقة."],
  provider_error: ["The provider returned an error.", "أعاد المزوّد خطأً."],
};

export function registerAi(api, ctx) {
  const { db } = ctx;
  const need = (sess) => { if (!can(sess, "settings.edit")) throw new HttpError(403, "forbidden", "You do not have permission for this"); };
  const provOf = (p) => { if (!PROVIDERS.includes(p)) throw Object.assign(new HttpError(400, "invalid", "Choose a provider"), { field: "provider" }); return p; };

  api.get("/api/settings/ai", (req, res) => { need(req.sess); send(req, res, 200, aiPublic(ctx)); });

  api.put("/api/settings/ai", async (req, res) => {
    need(req.sess);
    const b = await readJson(req), s = raw(db), before = aiPublic(ctx);
    const p = provOf(b.provider || s.provider);
    const was = s.provider;
    if ("model" in b) {
      const m = String(b.model || "").trim();
      if (!/^[\w.:/@-]{2,120}$/.test(m)) throw Object.assign(new HttpError(400, "invalid", "Enter a model name"), { field: "model" });
      s.model = { ...s.model, [p]: m };
    }
    if (b.clear_key) { const k = { ...s.keys }; delete k[p]; s.keys = k; }
    if (b.key) {
      const k = String(b.key).trim();
      if (k.length < 16 || k.length > 400 || /\s/.test(k)) throw Object.assign(new HttpError(400, "invalid", "This doesn't look like an API key — copy it again"), { field: "key" });
      s.keys = { ...s.keys, [p]: seal(ctx, k) };
    }
    // "provider" is the one being edited; "use" makes it the one that reads IDs
    if (b.use) s.provider = p;
    if ("enabled" in b) s.enabled = !!b.enabled;
    if (b.clear_key && s.provider === p) s.enabled = false; // its key is gone: nothing to read with
    if (s.enabled && !unseal(ctx, s.keys[s.provider])) throw Object.assign(new HttpError(400, "no_key", "Save this provider's API key first"), { field: "key" });
    setSetting(db, "ai", s);
    const after = aiPublic(ctx);
    audit(db, req.sess.user.id, "settings.ai", "settings", null, { enabled: before.enabled, provider: was, edited: p, model: before.model[p], key: before.keys[p].saved ? `…${before.keys[p].last4}` : null },
      { enabled: after.enabled, provider: after.provider, edited: p, model: after.model[p], key: after.keys[p].saved ? `…${after.keys[p].last4}` : null });
    send(req, res, 200, after);
  });

  api.get("/api/settings/ai/models", async (req, res) => {
    need(req.sess);
    const p = provOf(req.query.get("provider"));
    const live = await liveModels(ctx, p, unseal(ctx, raw(db).keys[p]));
    const ids = live ? live.map((m) => m.id) : null;
    const reco = recommendedFor(p, ids);
    const names = Object.fromEntries((live || []).map((m) => [m.id, m.name]));
    const recoIds = new Set(reco.map((r) => r.id));
    send(req, res, 200, { provider: p, live: !!live, recommended: reco.map((r) => ({ ...r, name: names[r.id] || r.id })),
      others: (live || []).filter((m) => !recoIds.has(m.id)).sort((a, b) => a.id.localeCompare(b.id)).slice(0, 400) });
  });

  // read the made-up sample card with the provider and model on screen (a saved key needed); nothing is stored
  api.post("/api/settings/ai/test", async (req, res) => {
    need(req.sess);
    const b = await readJson(req), s = raw(db);
    const p = provOf(b.provider || s.provider);
    const key = unseal(ctx, s.keys[p]);
    if (!key) throw Object.assign(new HttpError(400, "no_key", "Save this provider's API key first"), { field: "key" });
    const model = String(b.model || s.model[p] || defaultModel(p));
    const t0 = Date.now();
    try {
      const r = await aiReadDocument(ctx, fs.readFileSync(path.join(HERE, "ai-sample.png")), "image/png", { provider: p, model, key });
      send(req, res, 200, { ok: true, ms: Date.now() - t0, model, found: r.found });
    } catch (e) {
      const code = e instanceof AiError ? e.code : "provider_error";
      const [en, ar] = ERR[code] || ERR.provider_error;
      send(req, res, 200, { ok: false, ms: Date.now() - t0, model, code, message_en: en, message_ar: ar, detail: String(e.message || "").split(key).join("…").slice(0, 300) });
    }
  });
}
