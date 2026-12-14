// Reading a company document (commercial registration, municipality licence, Chamber of Commerce certificate, lease,
// insurance …) to fill the "Add document" form: its type, number, issue date and expiry date. Nothing is saved here —
// the values are suggestions HR checks before saving. Order: the PDF's own text; else the AI chosen in Settings › AI;
// else our own OCR (English and Arabic) of the photo or the scanned page.
import { pdfLayoutText, ocr } from "./idread.mjs";
import { aiActive, aiReadCompanyDoc } from "./ai.mjs";
import { pdfPage1 } from "./family.mjs";

const isIsoDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  "يناير": 1, "فبراير": 2, "مارس": 3, "أبريل": 4, "ابريل": 4, "إبريل": 4, "مايو": 5, "يونيو": 6, "يوليو": 7, "أغسطس": 8, "اغسطس": 8, "سبتمبر": 9, "أكتوبر": 10, "اكتوبر": 10, "نوفمبر": 11, "ديسمبر": 12 };
const iso = (y, m, d) => { const s = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`; return isIsoDay(s) ? s : null; };
// a date as printed: 12/05/2027, 12-05-2027, 12.05.2027, 2027-05-12, 2027/05/12, 12 May 2027, 12 مايو 2027
const DATE_RE = new RegExp(`(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})|(\\d{1,2})[-/.](\\d{1,2})[-/.](\\d{4})|(\\d{1,2})[\\s-]+(${Object.keys(MONTHS).join("|")})[a-z]*[\\s,-]+(\\d{4})`, "gi");
/** Every date in a piece of text, in order: [{ iso, at }]. */
function datesIn(s) {
  const out = [];
  for (const m of String(s).matchAll(DATE_RE)) {
    const d = m[1] ? iso(m[1], m[2], m[3]) : m[4] ? iso(m[6], m[5], m[4]) : iso(m[9], MONTHS[m[8].toLowerCase().slice(0, 3)] || MONTHS[m[8]], m[7]);
    if (d && d >= "1950-01-01" && d <= "2100-12-31") out.push({ iso: d, at: m.index, end: m.index + m[0].length });
  }
  return out;
}
/** The text cleaned for reading: Arabic letter shapes joined (NFKC), direction marks out, Arabic-Indic digits as 0-9. */
export function cleanText(text) {
  return String(text || "").normalize("NFKC").replace(/[‎‏‪-‮⁦-⁩]/g, "")
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0))
    .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/[ً-ْـ]/g, "");
}

// the document's kind, from its title words (the earliest one found wins: a CR certificate may mention the Chamber further down)
const KINDS = [
  ["cr", /commercial\s+regist|C\.?\s*R\.?\s+(?:no|number|certificate)|السجل\s+التجاري|سجل\s+تجاري|شهادة\s+السجل/i],
  ["chamber", /chamber\s+of\s+commerce|غرفة\s+(?:تجارة|التجارة)|عضوية\s+الغرفة/i],
  ["municipality", /municipal|بلدية|ترخيص\s+بلدي/i],
  ["tourism", /tourism|real[\s-]+estate\s+(?:licen|broker)|سياح|الوساطة\s+العقارية|ترخيص\s+عقاري/i],
  ["lease", /lease|tenancy|rent(?:al)?\s+(?:contract|agreement)|عقد\s+(?:ال)?ايجار|ايجار/i],
  ["insurance", /insurance|policy\s+(?:no|number|schedule)|تامين|وثيقة\s+التامين/i],
];
export function kindOf(text) {
  let best = null;
  for (const [k, re] of KINDS) { const m = re.exec(text); if (m && (!best || m.index < best.at)) best = { k, at: m.index }; }
  return best ? best.k : null;
}

// labels (English and Arabic, after cleanText) for each value
const L = {
  expiry: [/expir[a-z]*\s*(?:date|on)?/i, /valid\s+(?:until|till|up\s*to|to)/i, /end\s+date/i, /period\s+to|\bto\s*date/i,
    /تاريخ\s+(?:ال)?انتهاء/, /تاريخ\s+(?:ال)?انقضاء/, /ينتهي\s+في/, /صالح(?:ة)?\s+(?:حتي|لغاية|الي)/, /الي\s+تاريخ/],
  issue: [/(?:issu|regist(?:ration|ered))[a-z]*\s*(?:date|on)/i, /date\s+of\s+(?:issue|registration)/i, /start\s+date|commencement\s+date|period\s+from|from\s+date|effective\s+date/i,
    /تاريخ\s+(?:ال)?اصدار/, /تاريخ\s+(?:ال)?تسجيل/, /تاريخ\s+(?:ال)?قيد/, /تاريخ\s+(?:ال)?بدء|تاريخ\s+(?:ال)?بداية|من\s+تاريخ/],
  number: {
    cr: [/commercial\s+regist[a-z]*\s*(?:no|number|#)\.?/i, /\bC\.?\s*R\.?\s*(?:no|number|#)\.?/i, /رقم\s+(?:ال)?سجل(?:\s+(?:ال)?تجاري)?/, /(?:ال)?سجل\s+(?:ال)?تجاري\s+رقم/],
    chamber: [/membership\s*(?:no|number|#)\.?/i, /رقم\s+(?:ال)?عضوية/],
    insurance: [/policy\s*(?:no|number|#)\.?/i, /رقم\s+(?:ال)?وثيقة/],
    lease: [/(?:contract|agreement|lease)\s*(?:no|number|#)\.?/i, /رقم\s+(?:ال)?عقد/],
    any: [/(?:licen[cs]e|permit|certificate|reference|document)\s*(?:no|number|#)\.?/i, /رقم\s+(?:ال)?(?:ترخيص|رخصة|شهادة|تصريح)/],
  },
};
const NUM_RE = /(?<![\d/.-])[A-Z]{0,4}[-/]?\d[\dA-Z/-]{2,19}(?![\d/.-]*\d{4})/g;
/** A number printed near a label: on its line after it (or before it — Arabic lines can come out reversed), else on the next line. */
function numberNear(lines, i, m) {
  const line = lines[i];
  const tryIn = (s) => { for (const n of String(s).toUpperCase().matchAll(NUM_RE)) { const v = n[0].replace(/^[-/]+|[-/]+$/g, ""); if (datesIn(v).length) continue; if (/\d{3,}/.test(v) || /^\d{3,}$/.test(v)) return v; } return null; };
  return tryIn(line.slice(m.index + m[0].length).replace(/^\s*[:.#\-–]?\s*/, "")) || tryIn(line.slice(0, m.index).split(/\s{3,}/).at(-1)) || tryIn((lines[i + 1] || "").trim().split(/\s{3,}/)[0]);
}
/** A date printed near a label: the nearest on its line (after, then before), else the first on the next line. */
function dateNear(lines, i, m) {
  const line = lines[i];
  const after = datesIn(line.slice(m.index + m[0].length))[0];
  if (after && after.at < 60) return after.iso;
  const before = datesIn(line.slice(0, m.index)).at(-1);
  if (before && m.index - before.end < 40) return before.iso;
  if (after) return after.iso;
  const next = datesIn(lines[i + 1] || "")[0];
  return next ? next.iso : null;
}
function byLabel(lines, labels, near) {
  for (const re of labels) {
    for (const [i, line] of lines.entries()) {
      const m = re.exec(line);
      if (m) { const v = near(lines, i, m); if (v) return v; }
    }
  }
  return null;
}

/** The values a company document's text gives: { doc_type, number, issue_date, expiry_date } (only those found). */
export function parseCompanyDoc(raw, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const text = cleanText(raw);
  const lines = text.split(/\r?\n/);
  const out = {};
  const kind = kindOf(text);
  if (kind) out.doc_type = kind;
  const expiry = byLabel(lines, L.expiry, dateNear);
  let issue = byLabel(lines, L.issue, dateNear);
  if (expiry) out.expiry_date = expiry;
  if (issue && (!expiry || issue < expiry)) out.issue_date = issue;
  // no labels found (a scan read badly): a document of a known kind with one date in the past and one ahead
  if (!out.expiry_date && kind) {
    const all = [...new Set(datesIn(text).map((d) => d.iso))].sort();
    const ahead = all.filter((d) => d > today), past = all.filter((d) => d <= today);
    if (ahead.length === 1 && past.length <= 1) { out.expiry_date = ahead[0]; if (past[0] && !out.issue_date) out.issue_date = past[0]; }
  }
  const number = byLabel(lines, [...(L.number[kind] || []), ...L.number.any, ...Object.values(L.number).flat()], numberNear);
  if (number) out.number = number;
  return out;
}

/** The AI's answer, checked: a known kind, a plausible number, real dates (issue before expiry). */
export function checkCompanyAnswer(ans) {
  if (!ans || typeof ans !== "object") return {};
  const out = {};
  if (["cr", "municipality", "chamber", "tourism", "lease", "insurance", "other"].includes(ans.kind)) out.doc_type = ans.kind;
  const n = String(ans.number ?? "").trim().replace(/\s+/g, " ");
  if (/\d/.test(n) && n.length >= 2 && n.length <= 40 && /^[\w/.\- ]+$/u.test(n)) out.number = n;
  if (isIsoDay(ans.expiry_date)) out.expiry_date = ans.expiry_date;
  if (isIsoDay(ans.issue_date) && (!out.expiry_date || ans.issue_date < out.expiry_date)) out.issue_date = ans.issue_date;
  const b = String(ans.branch ?? "").trim();
  if (b && b.length <= 60) out.description = b;
  return out;
}

const enough = (f) => f && (f.expiry_date || (f.number && f.issue_date));
/** Read an uploaded company document. Returns { found, by } — found may be empty when nothing could be read. */
export async function readCompanyDoc(ctx, body, mime) {
  const pdf = mime === "application/pdf", today = ctx.today ? ctx.today() : undefined;
  let best = { found: {}, by: null };
  const better = (found, by) => { if (Object.keys(found).length > Object.keys(best.found).length || (enough(found) && !enough(best.found))) best = { found, by }; };
  if (pdf) {
    const text = await pdfLayoutText(body, 3);
    if (text && text.replace(/\s/g, "").length > 40) { better(parseCompanyDoc(text, { today }), "text"); if (enough(best.found)) return best; }
  }
  const ai = aiActive(ctx);
  if (ai) {
    try { const a = await aiReadCompanyDoc(ctx, body, mime, ai); better({ ...best.found, ...checkCompanyAnswer(a.ans) }, a.by); if (enough(best.found)) return best; }
    catch (e) { console.error(`company document AI reading (${e.code || "error"}): ${e.message}`); }
  }
  if (ctx.env?.OCR !== "off") {
    try {
      const img = pdf ? await pdfPage1(body) : body;
      if (img) better(parseCompanyDoc(`${await ocr(img)}\n${await ocr(img, { lang: "ara" })}`, { today }), "local");
    } catch (e) { console.error(`company document OCR: ${e.message}`); }
  }
  return best;
}
