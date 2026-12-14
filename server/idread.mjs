/* Reads an ID card or passport photo on Nama's own server (Tesseract, no outside service).
 * Uses the machine-readable zone (the "<<<" lines) when it is visible — its check digits make it reliable —
 * and the printed English labels on the front of the Omani civil ID. Results are suggestions: a person confirms them. */
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { toCountryCode } from "../public/js/countries.js";
import { nameParts, completeFamily, familyFromArabic, arKey, fixConfusedLetters, isKnownName } from "./names-ar.mjs";

const require = createRequire(import.meta.url);
const workers = {}; // one per language: "eng" (labels, "<<<" lines) and "ara" (the Arabic name on the front)
let queue = Promise.resolve();

function worker(lang = "eng") {
  if (!workers[lang]) {
    const { createWorker } = require("tesseract.js");
    const langPath = path.join(path.dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`)), "4.0.0_best_int");
    workers[lang] = createWorker(lang, 1, { langPath, cachePath: path.join(process.env.DATA_DIR || os.tmpdir(), ".ocr"), gzip: true, logger: () => {}, errorHandler: (e) => console.error(`ID reader: ${e}`) })
      .catch((e) => { delete workers[lang]; throw e; });
  }
  return workers[lang];
}

const MRZ_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<";
/** OCR text of an image (jpeg/png/webp); mrz=true reads only the "<<<" alphabet. One image at a time, so a busy day can't exhaust the server. */
export function ocr(buffer, { mrz = false, lang = "eng", sparse = false } = {}) {
  const job = queue.then(async () => {
    const w = await worker(lang);
    await w.setParameters(mrz ? { tessedit_char_whitelist: MRZ_CHARS, tessedit_pageseg_mode: "6", debug_file: "/dev/null" } : { tessedit_char_whitelist: "", tessedit_pageseg_mode: sparse ? "11" : "3", debug_file: "/dev/null" });
    return (await w.recognize(buffer, { rotateAuto: true })).data.text || "";
  });
  queue = job.catch(() => {});
  return job;
}
export async function stopOcr() {
  for (const lang of Object.keys(workers)) { const w = await workers[lang].catch(() => null); delete workers[lang]; if (w) await w.terminate(); }
}

// ---------- machine-readable zone (ICAO 9303) ----------
const VAL = (c) => (c === "<" ? 0 : /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 55);
const check = (s) => String([...s].reduce((sum, c, i) => sum + VAL(c) * [7, 3, 1][i % 3], 0) % 10);
const fixDigits = (s) => s.replace(/[OQD]/g, "0").replace(/[IL]/g, "1").replace(/Z/g, "2").replace(/S/g, "5").replace(/B/g, "8").replace(/G/g, "6");
function yymmdd(s, future) {
  if (!/^\d{6}$/.test(s)) return null;
  const yy = Number(s.slice(0, 2)), mm = s.slice(2, 4), dd = s.slice(4, 6);
  if (mm < "01" || mm > "12" || dd < "01" || dd > "31") return null;
  const now = new Date().getUTCFullYear() % 100;
  const year = future ? 2000 + yy : yy > now ? 1900 + yy : 2000 + yy;
  return `${year}-${mm}-${dd}`;
}
const letters = (s) => s.replace(/0/g, "O").replace(/1/g, "I").replace(/5/g, "S").replace(/8/g, "B");
const words = (s) => s.split("<").filter(Boolean).map((w) => w[0] + w.slice(1).toLowerCase()).join(" ");
/* The name in the "<<<" lines ends at the filler. A scanner often reads part of that filler as letters it confuses with
 * "<" (K, L, C, I, E, X, 1): "FATHA<K<LK<K<K<L". The name stops at "<<<" or at two or more pieces made only of those
 * letters, and a last one- or two-letter word made only of them is dropped too. */
const NOISE = "[KLCIEX1]{1,2}";
export function nameField(line) {
  // the fillers after the name read as K / L / C ("HAMDOUN<<K<LK<LKLK<K…"): no name is made of those letters alone
  let s = String(line).replace(/<<[KLC<]*$/, "").replace(/(?:<+[KLC]{1,4}){2,}<*$/, "").replace(/<{3,}.*$/, "").replace(new RegExp(`(?:<+${NOISE}){2,}<*$`), "").replace(/<+$/, "");
  for (let k = 0; k < 3; k++) s = s.replace(new RegExp(`<+${NOISE}$`), "");
  return s;
}
// ICAO 9303 nationality codes (ISO 3166 alpha-3, plus the few ICAO-only ones) → the alpha-2 codes nationality is stored as
const COUNTRY3 = Object.fromEntries(("OMN:OM ARE:AE SAU:SA KWT:KW QAT:QA BHR:BH YEM:YE EGY:EG JOR:JO SYR:SY LBN:LB IRQ:IQ PSE:PS SDN:SD LBY:LY TUN:TN " +
  "DZA:DZ MAR:MA MRT:MR SOM:SO DJI:DJ COM:KM IND:IN PAK:PK BGD:BD LKA:LK NPL:NP PHL:PH IDN:ID MYS:MY AFG:AF IRN:IR TUR:TR " +
  "GBR:GB GBD:GB GBN:GB GBO:GB GBS:GB GBP:GB USA:US CAN:CA AUS:AU NZL:NZ IRL:IE FRA:FR DEU:DE D:DE ITA:IT ESP:ES PRT:PT NLD:NL BEL:BE " +
  "CHE:CH AUT:AT SWE:SE NOR:NO DNK:DK FIN:FI POL:PL CZE:CZ SVK:SK HUN:HU ROU:RO BGR:BG GRC:GR CYP:CY MLT:MT HRV:HR SVN:SI SRB:RS " +
  "BIH:BA MNE:ME MKD:MK ALB:AL RKS:XK UNK:XK UKR:UA BLR:BY RUS:RU MDA:MD LTU:LT LVA:LV EST:EE ISL:IS LUX:LU LIE:LI MCO:MC AND:AD " +
  "SMR:SM VAT:VA GEO:GE ARM:AM AZE:AZ KAZ:KZ UZB:UZ TKM:TM KGZ:KG TJK:TJ MNG:MN CHN:CN JPN:JP KOR:KR PRK:KP TWN:TW HKG:HK MAC:MO " +
  "VNM:VN THA:TH KHM:KH LAO:LA MMR:MM SGP:SG BRN:BN TLS:TL BTN:BT MDV:MV NGA:NG GHA:GH KEN:KE ETH:ET ERI:ER TZA:TZ UGA:UG RWA:RW " +
  "BDI:BI ZAF:ZA ZWE:ZW ZMB:ZM MWI:MW MOZ:MZ AGO:AO NAM:NA BWA:BW LSO:LS SWZ:SZ MDG:MG MUS:MU SYC:SC CMR:CM CAF:CF TCD:TD NER:NE " +
  "MLI:ML BFA:BF SEN:SN GMB:GM GIN:GN GNB:GW SLE:SL LBR:LR CIV:CI TGO:TG BEN:BJ CPV:CV STP:ST GNQ:GQ GAB:GA COG:CG COD:CD SSD:SS " +
  "MEX:MX GTM:GT BLZ:BZ SLV:SV HND:HN NIC:NI CRI:CR PAN:PA CUB:CU JAM:JM HTI:HT DOM:DO BHS:BS BRB:BB TTO:TT GRD:GD LCA:LC VCT:VC " +
  "DMA:DM ATG:AG KNA:KN BRA:BR ARG:AR CHL:CL PER:PE COL:CO VEN:VE ECU:EC BOL:BO PRY:PY URY:UY GUY:GY SUR:SR FJI:FJ PNG:PG SLB:SB " +
  "VUT:VU WSM:WS TON:TO KIR:KI TUV:TV NRU:NR PLW:PW FSM:FM MHL:MH").split(" ").map((p) => p.split(":")));

function mrzLines(text) {
  return text.toUpperCase().split(/\r?\n/).map((l) => l.replace(/\s+/g, "").replace(/[«‹(\[{]/g, "<").replace(/[^A-Z0-9<]/g, "")).filter((l) => l.length >= 28 && /<</.test(l));
}

/** TD1 (ID cards, 3×30), TD3 (passports, 2×44) or a visa (MRV-A 2×44 / MRV-B 2×36, first letter V).
 * Fields only count when their check digit matches. */
export function parseMrz(text) {
  const L = mrzLines(text);
  const out = {};
  const td3 = L.findIndex((l, i) => /^[PV][A-Z<]/.test(l) && L[i + 1] && L[i + 1].length >= (l[0] === "V" ? 34 : 42));
  if (td3 >= 0) {
    const l1 = L[td3].padEnd(44, "<").slice(0, 44), l2 = L[td3 + 1].padEnd(44, "<").slice(0, 44);
    out.kind = l1[0] === "V" ? "visa" : "passport";
    const [sur, given = ""] = nameField(l1.slice(5)).split("<<");
    out.name_en = words(`${given}<${sur}`);
    const no = l2.slice(0, 9);
    if (check(no) === fixDigits(l2[9])) out.passport_no = no.replace(/</g, "");
    out.nationality = COUNTRY3[letters(l2.slice(10, 13))] || undefined;
    const dob = fixDigits(l2.slice(13, 19)); if (check(dob) === fixDigits(l2[19])) out.dob = yymmdd(dob, false);
    out.gender = { M: "male", F: "female" }[l2[20]];
    const exp = fixDigits(l2.slice(21, 27)); if (check(exp) === fixDigits(l2[27])) out.expiry = yymmdd(exp, true);
    // Omani passports carry the civil number in the personal-number field (with its own check digit)
    if (out.kind === "passport") {
      const pn = fixDigits(l2.slice(28, 42));
      if (/^\d{7,9}<*$/.test(pn) && check(pn) === fixDigits(l2[42])) out.civil_id = pn.replace(/</g, "");
    }
    if (out.kind === "visa") { if (out.passport_no) out.visa_no = out.passport_no; delete out.passport_no; } // a visa's number isn't the passport's
    return clean(out);
  }
  const i = L.findIndex((l) => /^[IAC][A-Z<]/.test(l) && l.length >= 28);
  if (i >= 0 && L[i + 1]) {
    const l1 = L[i].padEnd(30, "<").slice(0, 30), l2 = L[i + 1].padEnd(30, "<").slice(0, 30), l3 = (L[i + 2] || "").padEnd(30, "<").slice(0, 30);
    out.kind = "id";
    const doc = l1.slice(5, 14);
    if (check(doc) === fixDigits(l1[14])) out.card_no = doc.replace(/</g, "");
    const opt = l1.slice(15).replace(/</g, ""); if (/^\d{7,9}$/.test(fixDigits(opt))) out.civil_id = fixDigits(opt);
    // Omani cards: the civil number IS the document number (all digits, check-digit verified) when the optional field is empty
    else if (letters(l1.slice(2, 5)) === "OMN" && out.card_no && /^\d{7,9}$/.test(out.card_no)) out.civil_id = out.card_no;
    const dob = fixDigits(l2.slice(0, 6)); if (check(dob) === fixDigits(l2[6])) out.dob = yymmdd(dob, false);
    out.gender = { M: "male", F: "female" }[l2[7]];
    const exp = fixDigits(l2.slice(8, 14)); if (check(exp) === fixDigits(l2[14])) out.expiry = yymmdd(exp, true);
    out.nationality = COUNTRY3[letters(l2.slice(15, 18))] || undefined;
    // the name: Omani cards write it in its usual order (given names, then the family name); others put the surname first
    // the name ends at the filler: anything after "<<<" is a phone scanner's noise (a "«" read as a letter), not a name
    const nameLine = nameField(l3);
    if (nameLine.replace(/</g, "")) {
      if (letters(l1.slice(2, 5)) === "OMN") out.name_en = words(nameLine);
      else { const [sur, given = ""] = nameLine.split("<<"); out.name_en = words(`${given}<${sur}`); }
      // the line holds 30 letters: a long name fills it to the end and loses its last letters ("AL<JABR" for Al Jabri). It is cut
      // when the name runs to the line's end with no "<" after it — also when the scan dropped or merged a letter or two
      const raw = String(L[i + 2] || "").replace(/[^A-Z<]/g, "").slice(0, 30).replace(/<+$/, "");
      if (nameLine.length >= 30 || (nameLine.length >= 28 && raw === nameLine && /[A-Z]$/.test(String(L[i + 2] || "").replace(/[^A-Z<]/g, "").slice(0, 30)))) out.name_cut = true;
    }
  }
  return clean(out);
}

// ---------- printed front of the Omani civil ID ----------
const dmyIso = (s) => { const m = /(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})/.exec(s); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null; };
function after(text, label) {
  const m = new RegExp(label + "[^\\n\\d]{0,25}([^\\n]*)", "i").exec(text);
  return m ? m[1] : "";
}
export function parseFront(text) {
  const out = {};
  const civil = /civil\s*(?:no|number|n0)\.?\s*[:\-]?\s*(\d[\d\s]{6,10}\d)/i.exec(text);
  if (civil) out.civil_id = civil[1].replace(/\s/g, "");
  out.expiry = dmyIso(after(text, "expiry\\s*date")) || dmyIso(after(text, "date\\s*of\\s*expiry")) || dmyIso(after(text, "valid\\s*(?:until|till|to)"))
    || dmyIso(after(text, "exp(?:iry|\\.)?\\s*(?:date)?")) || undefined;
  out.dob = dmyIso(after(text, "date\\s*of\\s*birth")) || dmyIso(after(text, "birth\\s*date")) || undefined;
  const sex = /\bsex\b[^\n]{0,6}\b([MF])\b/i.exec(text) || /\b(male|female)\b/i.exec(text);
  if (sex) out.gender = /^f/i.test(sex[1]) ? "female" : "male";
  // the printed "NATIONALITY PALESTINIAN" line (the "<<<" lines' code wins when it was read)
  const nat = /nationality\s*[:\-.]?\s*([A-Za-z]{4,}(?:\s[A-Za-z]{4,})?)/i.exec(text);
  if (nat) { const c = toCountryCode(nat[1]) || toCountryCode(nat[1].split(" ")[0]); if (/^[A-Z]{2}$/.test(c || "")) out.nationality = c; }
  if (/sultanate\s+of\s+oman/i.test(text) && /civil/i.test(text)) out.kind = "id";
  return clean(out);
}

// ---------- the Arabic name printed on the front ----------
const AR_WORD = /^[\u0621-\u064A]{2,}$/;
// whole words only: «عمان» from «سلطنة عمان» must not reject the family name «النعماني»
const NOT_NAME = /^(?:و?ال)?(?:سلطنة|عمان|البطاقة|بطاقة|الشخصية|شخصية|المدنية|مدنية|شرطة|السلطانية|المديرية|مديرية|جواز|السفر|سفر|الجنسية|جنسية|تاريخ|الرقم|رقم|الميلاد|ميلاد|الانتهاء|انتهاء|الإصدار|إصدار|الجنس|جنس|ذكر|أنثى)$/;
const LABEL = /(.*?)(?:^|\s|:)ال\s?[اإأآ]\s?س\s?م(?=\s|:|：|$)\s*[:：.\-]?\s*(.*)$/; // الاسم / الإسم / الأسم, as printed or as read
const nameWords = (x) => String(x || "").replace(/[^\u0621-\u064A\s]/g, " ").split(/\s+/).filter(Boolean);
const nameLike = (ws) => ws.length > 0 && ws.every((w) => AR_WORD.test(w)) && !ws.some((w) => NOT_NAME.test(w));
/** The Arabic name next to the "الاسم" label. A card's layout often makes the reader break the name over lines around the
 * label ("شيخة إسحاق عبدالله" / "الاسم الحوقاني"), so the pieces around it are joined in the likely ways and, when the
 * English name is known, the join that matches it (same number of parts, same first name) is taken. */
export function parseArabicName(text, nameEn = null) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.replace(/[\u064B-\u0652\u0640]/g, "").trim()).filter((l) => /[\u0621-\u064A]/.test(l)); // drop vowel marks, tatweel and junk lines
  const parts = nameEn ? nameParts(nameEn) : [];
  const first = parts[0] && parts[0].ar ? arKey(parts[0].ar) : null, last = parts.length && parts.at(-1).ar ? arKey(parts.at(-1).ar) : null;
  let best = null;
  const consider = (ws, base) => {
    const names = ws.filter((w) => !["بن", "بنت"].includes(w)).length; // «بن» / «بنت» between the names don't count
    if (ws.length < 2 || names > 7 || ws.length > 13 || !nameLike(ws)) return;
    let score = base;
    if (parts.length) score += (ws.length === parts.length ? 3 : 0) + (first && arKey(ws[0]) === first ? 3 : 0) + (last && arKey(ws.at(-1)) === last ? 1 : 0);
    if (!best || score > best.score) best = { ws, score };
  };
  for (let i = 0; i < lines.length; i++) {
    const m = LABEL.exec(lines[i]);
    if (!m) continue;
    const after = nameWords(m[2]), before = nameWords(m[1]);
    const prev = i > 0 && nameLike(nameWords(lines[i - 1])) ? nameWords(lines[i - 1]) : [];
    const next = []; // the name-like lines that follow, up to the next label
    for (let k = i + 1; k < Math.min(lines.length, i + 4); k++) { const ws = nameWords(lines[k]); if (!nameLike(ws)) break; next.push(ws); }
    // on its own line with the label first: the plainest reading, preferred when nothing else decides
    consider(after, 2); consider(before, 1);
    for (let k = 1; k <= next.length; k++) { const n = next.slice(0, k).flat(); consider([...after, ...n], k === 1 && !after.length ? 2 : 0); }
    if (prev.length) { consider([...prev, ...after], 0); consider([...prev, ...before, ...after], 0); }
  }
  if (!best) return undefined;
  if (parts.length && best.score < 3) return undefined; // with the English name to check against, a join that doesn't match it isn't trusted
  return best.ws.join(" ");
}

function clean(o) { for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === null || o[k] === "") delete o[k]; return o; }
const ok = (d) => !d || /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));

/** The name printed in full on the card (the "<<<" line may cut it): a line of plain words that starts with the same letters. */
export function fullPrintedName(text, short) {
  const key = (x) => String(x).toUpperCase().replace(/[^A-Z]/g, "");
  const k = key(short); if (k.length < 6) return null;
  let best = null;
  const first = key(String(short).split(/\s+/)[0]), parts = String(short).trim().split(/\s+/).length;
  const lines = String(text || "").split(/\r?\n/);
  // a long name wraps onto the next line ("AZZA HAMMAD HAMDOUN" / "ABDALLAH"): that line joins only when every word on it
  // is a known name (never the nationality or the job printed under it)
  const nameWord = (w) => isKnownName(w) || /^(AL|EL|BIN|BINT)$/i.test(w) || String(completeFamily(w) || "").toUpperCase() === w.toUpperCase();
  // rest: the letters of the coded name the first line lacks ("H" of "AL<H" when the line ends "… HAMED AL") — a next line
  // that goes on with them is the family name ("HARTHY"), even one not on the list
  const wrapped = (i, rest = "") => {
    const nx = (lines.slice(i + 1).find((l) => l.trim()) || "");
    if (nx.includes("<") || /[a-z]/.test(nx.replace(/[^A-Za-z]/g, "").slice(1))) return [];
    const w = nx.replace(/[^A-Za-z' -]/g, " ").split(/\s+/).filter(Boolean);
    if (rest && w.length >= 1 && w.length <= 2 && key(w.join("")).startsWith(rest) && key(w.join("")).length > rest.length) return w;
    return w.length >= 1 && w.length <= 3 && w.every(nameWord) && w.some((x) => x.length >= 3) ? w : [];
  };
  const lastCoded = key(String(short).trim().split(/\s+/).at(-1) || "");
  for (const [i, line] of lines.entries()) {
    if (line.includes("<")) continue;
    const labelled = /^\s*(?:full\s*)?name\b/i.test(line);
    let ws = line.replace(/^\s*(?:full\s*)?name\s*[:\-.]?\s*/i, "").replace(/[^A-Za-z' -]/g, " ").split(/\s+/).filter(Boolean);
    const lk = key(ws.join(""));
    if (ws.length >= 2 && (lk.startsWith(k) || (labelled && key(ws[0]) === first))) ws = [...ws, ...wrapped(i)];
    // the line holds the coded name but its cut last word: the rest of it is on the next line ("… HAMED AL" / "HARTHY")
    else if (ws.length >= 2 && lk.length >= 6 && k.startsWith(lk) && k.length - lk.length <= lastCoded.length) ws = [...ws, ...wrapped(i, k.slice(lk.length))];
    const cand = ws.join(" ");
    if (ws.length < 2 || ws.length > 8) continue;
    // the same letters, longer (the line cut it short) — or the card's "Name" line with the same first name and more names
    // (a phone scanner may misread the "<<<" line itself)
    const ok = (key(cand).startsWith(k) && key(cand).length > k.length) || (labelled && key(ws[0]) === first && ws.length > parts);
    if (ok && (!best || cand.length > best.length)) best = cand;
  }
  if (!best) return null;
  // a scanner sometimes drops a space ("SALIMEXAMPLE"): split a word that starts with one of the coded line's names
  const given = String(short).split(/\s+/).map(key).filter((w) => w.length >= 2);
  // (only on a whole known name: a coded name cut short — "ABDAL" — mustn't split "ABDALLAH")
  best = best.split(" ").flatMap((w) => { const g = given.find((x) => isKnownName(x) && key(w).startsWith(x) && key(w).length - x.length >= 3 && !given.includes(key(w)) && !isKnownName(w)); return g ? [w.slice(0, g.length), w.slice(g.length)] : [w]; })
    // one letter misread on the printed line ("ALl" for "ALI"): the coded line's spelling, which uses a font made for reading
    .map((w) => { const g = given.find((x) => x.length === key(w).length && x.length >= 3 && [...x].filter((c, i) => c !== key(w)[i]).length === 1); return g || w; })
    .map(fixConfusedLetters).join(" ");
  return best.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (_, a, b) => a + b.toUpperCase()); // "'abdallah Al-hoqani" → "'Abdallah Al-Hoqani"
}
/** The Arabic name: after "الاسم", or else the line whose words match the English name spelled in Arabic. */
export function arabicNameFrom(text, nameEn) {
  // a PDF's text layer may hold the Arabic as joined letter shapes (ﺗﻤّﺎﻡ, "presentation forms") with direction marks:
  // NFKC turns them back into ordinary letters
  text = String(text || "").normalize("NFKC").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
  const labelled = parseArabicName(text, nameEn);
  if (labelled) return labelled;
  const parts = nameParts(nameEn); if (parts.length < 2) return undefined;
  const first = parts[0].ar ? arKey(parts[0].ar) : null, last = parts.at(-1).ar ? arKey(parts.at(-1).ar) : null; // either may not be in the list
  const known = parts.map((p) => p.ar && arKey(p.ar)).filter(Boolean);
  for (const line of String(text || "").split(/\r?\n/)) {
    const ws = line.replace(/[\u064B-\u0652\u0640]/g, "").replace(/[^\u0621-\u064A\s]/g, " ").split(/\s+/).filter(Boolean);
    // an unknown first name: the line still matches when two or more of the known names appear in it, in order
    if (!first) {
      const keys = ws.map(arKey); let at = 0, hits = 0;
      for (const k of known) { const i = keys.indexOf(k, at); if (i >= 0) { hits++; at = i + 1; } }
      const names = ws.filter((w) => !["بن", "بنت"].includes(w)).length;
      if (hits >= 2 && hits >= known.length - 1 && names >= parts.length - 1 && names <= 7 && !ws.some((w) => NOT_NAME.test(w))) return ws.join(" ");
      continue;
    }
    const names = ws.filter((w) => !["بن", "بنت"].includes(w)).length; // «بن» / «بنت» between the names don't count
    if (ws.length >= 2 && names <= 7 && ws.length <= 13 && arKey(ws[0]) === first && (!last || arKey(ws.at(-1)) === last) && !ws.some((w) => NOT_NAME.test(w))) return ws.join(" ");
  }
  return undefined;
}

// ---------- cleaned copies for the Arabic name ----------
/* A card's security background (the fine blue pattern) can swamp the Arabic letters: Tesseract then reads only noise. Grey
 * copies with the contrast pushed (the pattern fades, the black print stays), most of them cut to the lower-right part of
 * the card where the labels and their values are printed, read far better. One setting alone is fragile, so a few are read
 * and the name two of them agree on is taken. Needs ImageMagick (magick / convert); without it this step is skipped. */
const VARIANTS = [
  ["-gravity", "SouthEast", "-crop", "70%x55%+0+0", "+repage", "-colorspace", "Gray", "-level", "25%,65%"],
  ["-gravity", "SouthEast", "-crop", "70%x55%+0+0", "+repage", "-colorspace", "Gray", "-level", "20%,70%"],
  ["-gravity", "SouthEast", "-crop", "70%x55%+0+0", "+repage", "-colorspace", "Gray", "-level", "30%,60%"],
  ["-gravity", "SouthEast", "-crop", "70%x55%+0+0", "+repage", "-colorspace", "Gray", "-resize", "75%", "-level", "25%,65%"],
  ["-colorspace", "Gray", "-resize", "150%", "-level", "25%,65%"],
];
let magickCmd; // which ImageMagick command this server has: "magick" (v7), "convert" (v6), or null
async function imageMagick(args) {
  for (const cmd of magickCmd === undefined ? ["magick", "convert"] : magickCmd ? [magickCmd] : []) {
    try { await run(cmd, args, { timeout: 60000 }); magickCmd = cmd; return true; }
    catch (e) { if (e.code !== "ENOENT") throw e; }
  }
  magickCmd = null; return false;
}
/** The Arabic name read from cleaned copies of the picture (see above), or undefined. photo=true first turns a phone photo
 * upright (its orientation setting). read/magick can be replaced in tests. */
export async function arabicFromVariants(buffer, nameEn, { photo = false, read = (b) => ocr(b, { lang: "ara" }), magick = imageMagick } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nama-ar-"));
  try {
    const src = path.join(dir, "in"); fs.writeFileSync(src, buffer);
    const parts = nameParts(nameEn), first = parts[0] && parts[0].ar ? arKey(parts[0].ar) : null;
    const seen = [];
    for (let i = 0; i < VARIANTS.length; i++) {
      const out = path.join(dir, `v${i}.png`);
      if (!(await magick([src, ...(photo ? ["-auto-orient"] : []), ...VARIANTS[i], out]))) return undefined; // no ImageMagick here
      const name = arabicNameFrom(await read(fs.readFileSync(out)), nameEn);
      if (!name) continue;
      if (seen.some((n) => arKey(n) === arKey(name))) return name; // two readings agree
      seen.push(name);
    }
    // no two agree: one with the English name's number of parts and the same first name, else nothing
    return seen.find((n) => { const ws = n.split(" "); return ws.length === parts.length && (!first || arKey(ws[0]) === first); });
  } catch (e) { console.error(`ID reader (cleaned copies): ${e.message}`); return undefined; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** Read a photo; returns {found:{…}, text} — found keys: civil_id, dob, gender, nationality, name_en, name_ar, expiry, passport_no, kind, verified[].
 * arabic=true also reads the Arabic text for the name (an ID card or passport; a second, slower pass). */
export async function readDocument(buffer, { arabic = false } = {}) {
  const text = await ocr(buffer);
  let mrz = parseMrz(text);
  // no usable "<<<" lines on the first pass: read again with only the letters those lines use
  if (!mrz.dob && !mrz.expiry) { const t2 = await ocr(buffer, { mrz: true }); const m2 = parseMrz(t2); if (Object.keys(m2).length > Object.keys(mrz).length) mrz = m2; }
  const front = parseFront(text);
  fixName(mrz, text);
  if (arabic) {
    try {
      // the front of the card: the usual reading, then — if the name wasn't found — one that looks for scattered text (card layouts)
      let ar = arabicNameFrom(await ocr(buffer, { lang: "ara" }), mrz.name_en);
      if (!ar) ar = arabicNameFrom(await ocr(buffer, { lang: "ara", sparse: true }), mrz.name_en);
      if (!ar && mrz.name_en) ar = await arabicFromVariants(buffer, mrz.name_en, { photo: true });
      if (ar) front.name_ar = ar;
    } catch (e) { console.error(`ID reader (Arabic): ${e.message}`); }
  }
  if (mrz.cut_name && front.name_ar) mrz.name_en = completeName(mrz.name_en, { text, nameAr: front.name_ar });
  delete mrz.cut_name;
  const found = { ...front, ...mrz }; // MRZ wins: it is check-digit verified
  // which values the card's own check digits confirm (the rest need a closer look)
  found.verified = Object.keys(mrz).filter((k) => k !== "kind");
  for (const k of ["dob", "expiry"]) if (!ok(found[k])) delete found[k];
  return { found, text };
}

const mrzName = (f) => f.mrz_name || null;
const cap = (w) => w[0].toUpperCase() + w.slice(1).toLowerCase();
/** A name whose last word the "<<<" line cut short ("… Al Maqb"): only that word is finished, from — first that works — the
 * English printed on the card (wrapped lines too), the family name in the Arabic name read from the card, or the family-name
 * list. Nothing is added or reordered. Unchanged when the last word is already a known name or nothing fits. */
export function completeName(nameEn, { text = "", nameAr = "" } = {}) {
  const ws = String(nameEn || "").split(" ").filter(Boolean), frag = ws.at(-1) || "";
  if (ws.length < 2 || frag.length < 2 || isKnownName(frag)) return nameEn;
  // already whole: the word is printed by itself on the card (the newer cards wrap a long English name onto a second
  // line — "… AL" / "OBAIDANI" — so the family name stands alone there); never stretch it from the Arabic ("Obaidanii")
  const printed = String(text || "").split(/\r?\n/).filter((l) => !l.includes("<")).flatMap((l) => l.toUpperCase().split(/[^A-Z]+/));
  if (frag.length >= 4 && printed.includes(frag.toUpperCase())) return nameEn;
  const f = frag.toLowerCase(), others = ws.slice(0, -1).map((w) => w.toUpperCase()).filter((w) => w.length > 2);
  // a. the printed English name: a longer word starting with the cut letters, best on a line with the name's other words
  let best = null;
  for (const line of String(text || "").split(/\r?\n/)) {
    if (line.includes("<")) continue;
    const lw = line.toUpperCase().split(/[^A-Z]+/).filter(Boolean);
    for (const w of lw) {
      if (!w.toLowerCase().startsWith(f) || w.length <= frag.length || w.length > frag.length + 10) continue;
      const score = lw.filter((x) => others.includes(x)).length;
      if (!best || score > best.score) best = { w, score };
    }
  }
  if (best) return [...ws.slice(0, -1), cap(best.w)].join(" ");
  // b / c. the family name in the Arabic name (its last word)
  const arLast = String(nameAr || "").trim().split(/\s+/).at(-1);
  const fromAr = arLast && familyFromArabic(frag, arLast);
  if (fromAr) return [...ws.slice(0, -1), cap(fromAr)].join(" ");
  // d. the one family name in the list it starts
  const done = completeFamily(frag);
  return done ? [...ws.slice(0, -1), cap(done)].join(" ") : nameEn;
}
/** A name the "<<<" line cut short: the full one printed on the card, or its last word finished (see completeName). */
function fixName(mrz, text) {
  if (!mrz.name_en) return;
  const full = fullPrintedName(text, mrz.name_en);
  let done = !!full;
  if (full) mrz.name_en = full;
  else if (mrz.name_cut) { const c = completeName(mrz.name_en, { text }); done = c !== mrz.name_en; mrz.name_en = c; }
  mrz.cut_name = !!mrz.name_cut && !done; // still cut: kept until the Arabic name is read, which can finish it too
  delete mrz.name_cut;
}

/** Which Omani card this text came from (see docs/id-formats.md): the electronic copy issued as a PDF ("نسخة إلكترونية",
 * Arabic in joined letter shapes, a long English name wrapped onto a second line), a phone scan with a text layer, or a
 * photo of the card. Kept with what was read, so a new version shows up in the readings. */
export function idFormat(text) {
  const t = String(text || "").normalize("NFKC").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
  if (/نسخة\s*إلكترونية|ةينورتكلإ\s*ةخسن/.test(t)) return "om-eid-copy";
  if (/IDOMN/.test(t)) return "om-id-scan";
  return null;
}
/** What a PDF's text layer gives: the "<<<" lines, the printed front, the full English name (wrapped lines too, never
 * stretched — "Al Obaidani", not "Al Obaidanii") and the Arabic name. */
export function fromTextLayer(text) {
  const mrz = parseMrz(text), front = parseFront(text);
  fixName(mrz, text);
  const ar = arabicNameFrom(text, mrz.name_en); if (ar) front.name_ar = ar;
  const cut = !!mrz.cut_name; delete mrz.cut_name;
  if (cut && front.name_ar) mrz.name_en = completeName(mrz.name_en, { text, nameAr: front.name_ar });
  const found = { ...front, ...mrz };
  found.verified = Object.keys(mrz).filter((k) => k !== "kind");
  const format = idFormat(text); if (format) found.format = format;
  return { found, cut, mrz };
}

const run = promisify(execFile);

// ---------- Ministry of Labour "Registering Worker Details" (a PDF with real text: English page, then Arabic page) ----------
const MOL_LABELS = ["Civil Number", "Visa Number", "Name", "ROP Card Expiry Date", "Visa Issue Date", "Gender", "Visa Expiry Date", "Nationality",
  "Passport Number", "Birth Date", "Passport Issue Country", "Arrival Date", "Passport Expiry Date", "Passport Issue Date", "CR Number", "Employer Name",
  "Labour Authorisation Number", "Issue Date", "Work Permit Number", "Expiry Date", "Work Permit Status", "Work Permit Duration", "Work Permit Status Date",
  "Skill Level", "Activity", "Occupation", "Work Location"];
const MOL_SECTIONS = ["Registering Worker Details", "Worker Details", "Employer Details", "Work Permit Details"];
const molDate = (v) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(v || "").trim());
  if (!m) return undefined;
  const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return isIsoDay(iso) ? iso : undefined;
};
const isIsoDay = (s) => { const d = new Date(`${s}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };
/** "1234567890 - Accountant" → "Accountant" (the ministry's occupation code is dropped). */
const dropCode = (s) => String(s || "").replace(/^[\s\d-]+/, "").replace(/[\s\d-]+$/, "").replace(/\s+/g, " ").trim();
/** Is this the Ministry of Labour worker-details page? */
export const isMolWorker = (text) => /Registering Worker Details|Work Permit Details/.test(String(text || "")) && /Civil Number/.test(String(text || ""));
/** Read the ministry's worker-details PDF text (pdftotext, with or without -layout). The labels are fixed, so every value is
 * taken as printed: names, numbers and dates (dd/mm/yyyy → yyyy-mm-dd). Keys are the profile columns they fill. */
export function parseMolWorker(text) {
  const all = String(text || "").normalize("NFKC").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
  const [en = "", ...rest] = all.split("\f");
  const tokens = en.split("\n").flatMap((l) => l.split(/\s{2,}/)).map((s) => s.trim()).filter(Boolean);
  // label, then its value (the next piece of text); the bare "Issue Date" / "Expiry Date" are the work permit's — every other
  // date has its own label
  const v = {}, isLabel = (s) => MOL_LABELS.includes(s) || MOL_SECTIONS.includes(s);
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i];
    if (!MOL_LABELS.includes(tk)) continue;
    const next = tokens[i + 1];
    if (next === undefined || isLabel(next)) continue; // printed empty
    let val = next; i++;
    // a long name wraps onto the next line
    if (tk === "Name") while (tokens[i + 1] && !isLabel(tokens[i + 1]) && /^[A-Za-z][A-Za-z' .-]*$/.test(tokens[i + 1])) val += " " + tokens[++i];
    if (v[tk] === undefined) v[tk] = val;
  }
  const out = {};
  const digits = (s) => (/^\d{5,12}$/.test(String(s || "").replace(/\s/g, "")) ? String(s).replace(/\s/g, "") : undefined);
  out.civil_id = digits(v["Civil Number"]);
  const name = String(v.Name || "").replace(/\s+/g, " ").trim();
  if (/^[A-Za-z][A-Za-z' .-]+$/.test(name)) out.name_en = name.split(" ").map((w) => w.split("-").map((p) => (p ? cap(p) : p)).join("-")).join(" ");
  if (/^m(ale)?$/i.test(v.Gender || "")) out.gender = "male"; else if (/^f(emale)?$/i.test(v.Gender || "")) out.gender = "female";
  const nat = v.Nationality && toCountryCode(v.Nationality); if (/^[A-Z]{2}$/.test(nat || "")) out.nationality = nat;
  out.dob = molDate(v["Birth Date"]);
  out.civil_id_expiry = molDate(v["ROP Card Expiry Date"]);
  const pass = String(v["Passport Number"] || "").replace(/\s/g, "").toUpperCase(); if (/^[A-Z0-9]{5,15}$/.test(pass)) out.passport_no = pass;
  out.passport_expiry = molDate(v["Passport Expiry Date"]);
  out.visa_no = digits(v["Visa Number"]);
  out.visa_expiry = molDate(v["Visa Expiry Date"]);
  out.arrival_date = molDate(v["Arrival Date"]);
  const permit = String(v["Work Permit Number"] || "").trim(); if (/^[\d/-]{4,20}$/.test(permit)) out.work_permit_no = permit;
  out.work_permit_expiry = molDate(v["Expiry Date"]);
  // the Arabic page: the worker's name and the occupation, each on the line after its label
  const ar = rest.join("\n").split("\n").map((s) => s.trim()).filter(Boolean);
  const after = (label) => { const i = ar.findIndex((l) => l === label); return i >= 0 ? ar[i + 1] : undefined; };
  const nameAr = String(after("اسم العامل") || "").replace(/\s+/g, " ").trim();
  if (/^[ء-ي ]+$/.test(nameAr) && nameAr.split(" ").length >= 2 && nameAr.split(" ").length <= 8) out.name_ar = nameAr;
  const occEn = dropCode(v.Occupation), occAr = dropCode(after("المهنة"));
  const occ = occEn && /[ء-ي]/.test(occAr) ? `${occEn} | ${occAr}` : occEn || (/[ء-ي]/.test(occAr) ? occAr : "");
  if (occ) out.mol_occupation = occ.slice(0, 120);
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  if (!Object.keys(out).length) return null;
  // printed by the ministry, not scanned: every value is as exact as the document itself
  return { ...out, kind: "mol_worker", verified: Object.keys(out) };
}
/** All the text of a PDF (poppler's pdftotext), pages separated by form feeds; null when poppler isn't installed. */
export async function pdfText(buffer, pages = 3) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nama-pdf-"));
  try {
    const file = path.join(dir, "doc.pdf");
    fs.writeFileSync(file, buffer);
    return (await run("pdftotext", ["-f", "1", "-l", String(pages), file, "-"], { timeout: 20000, maxBuffer: 4 << 20 })).stdout;
  } catch (e) { if (e.code === "ENOENT") return null; return ""; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
/** Read a PDF scan (poppler's pdftotext / pdftoppm, when installed): first its text layer — phone scans usually carry one,
 * with the "<<<" lines — then, if that gave no dates, its first pages as pictures. Returns like readDocument, or null. */
export async function readPdf(buffer, readImage = readDocument, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nama-pdf-"));
  try {
    const file = path.join(dir, "doc.pdf");
    fs.writeFileSync(file, buffer);
    let text = "";
    try { text = (await run("pdftotext", ["-f", "1", "-l", "3", file, "-"], { timeout: 20000, maxBuffer: 4 << 20 })).stdout; }
    catch (e) { if (e.code === "ENOENT") return null; } // no poppler on this server: nothing to read with
    const { found: first, cut, mrz } = fromTextLayer(text);
    if (mrz.expiry || mrz.dob || first.expiry) {
      const found = first;
      // a phone scanner's text layer is English only and may garble the "<<<" lines: read the pages as pictures too —
      // for a cleaner coded name, the full printed name and the Arabic name
      if (opts.arabic) {
        try {
          await run("pdftoppm", ["-png", "-r", "600", "-f", "1", "-l", "2", file, path.join(dir, "a")], { timeout: 90000 });
          let all = text;
          for (const img of fs.readdirSync(dir).filter((f) => /^a.*\.png$/.test(f)).sort()) {
            const buf = fs.readFileSync(path.join(dir, img));
            const t = await ocr(buf); all += "\n" + t;
            // the "<<<" lines read best on a pass that knows only their letters
            const a2 = parseMrz(t), b2 = parseMrz(await ocr(buf, { mrz: true }));
            const m2 = (b2.name_en || "").split(" ").length > (a2.name_en || "").split(" ").length ? b2 : a2;
            if (m2.name_en && (!mrzName(found) || m2.name_en.split(" ").length > mrzName(found).split(" ").length)) found.mrz_name = m2.name_en;
            if (!found.name_ar) found.name_ar = arabicNameFrom(await ocr(buf, { lang: "ara" }), found.name_en) || arabicNameFrom(await ocr(buf, { lang: "ara", sparse: true }), found.name_en)
              || (found.name_en ? await arabicFromVariants(buf, found.name_en) : undefined);
          }
          const full = fullPrintedName(all, mrzName(found) || found.name_en || "");
          if (full && full.split(" ").length >= (found.name_en || "").split(" ").length) found.name_en = full;
          else if (found.mrz_name && found.mrz_name.split(" ").length > (found.name_en || "").split(" ").length) found.name_en = found.mrz_name;
          delete found.mrz_name; if (!found.name_ar) delete found.name_ar;
          if (cut && found.name_en) found.name_en = completeName(found.name_en, { text: all, nameAr: found.name_ar });
        } catch (e) { console.error(`ID reader (PDF pages): ${e.message}`); }
      }
      return { found, text };
    }
    // a scan without a text layer: read its pages as pictures
    try { await run("pdftoppm", ["-png", "-r", "200", "-f", "1", "-l", "2", file, path.join(dir, "p")], { timeout: 60000 }); } catch { return { found: {}, text }; }
    let best = { found: {}, text }, nameAr;
    for (const img of fs.readdirSync(dir).filter((f) => f.endsWith(".png")).sort()) {
      const r = await readImage(fs.readFileSync(path.join(dir, img)), opts);
      nameAr ||= r.found.name_ar; // the front (Arabic name) and the back ("<<<" lines) may be different pages
      if (Object.keys(r.found).length > Object.keys(best.found).length) best = r;
      if (r.found.expiry && (nameAr || !opts.arabic)) break;
    }
    if (nameAr && !best.found.name_ar) best = { ...best, found: { ...best.found, name_ar: nameAr } };
    return best;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---------- Royal Oman Police e-Visa ("Visa Confirmation" PDF): a family member's visa ----------
const EVISA_LABELS = [
  ["Travel Document Expiry Date", "passport_expiry"], ["Travel Document Expiry", "passport_expiry"], ["Travel Document Number", "passport_no"], ["Visa Application No", "application_no"],
  ["Visa Grant Date", "grant_date"], ["Visa Use By Date", "use_by_date"], ["Visa Expiry Date", "expiry_date"], ["Visa Number", "visa_no"],
  ["Given Name(s)", "given_names"], ["Given Names", "given_names"], ["Given Name", "given_names"], ["Family Name", "family_name"],
  ["Gender", "gender"], ["Nationality", "nationality"], ["Occupation Name", "occupation"], ["Length of Stay in Oman", "length_of_stay"],
  ["Number of Entries", "entries"], ["Sponsor Name", "sponsor_name"], ["Sponsor Address", "sponsor_address"], ["Printed on", "printed_at"]];
const EVISA_DATES = ["grant_date", "use_by_date", "expiry_date", "passport_expiry"];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LABEL_RE = new RegExp(`(${EVISA_LABELS.map(([l]) => esc(l)).join("|")})\\s*:?`, "gi");
const labelKey = (l) => (EVISA_LABELS.find(([x]) => x.toLowerCase() === l.toLowerCase()) || [])[1];
const AR = /[ء-ي]/;
/** "10-11-2026", "10/11/2026" or "2026-11-10" → "2026-11-10"; anything else → undefined. */
export function visaDate(v) {
  const s = String(v || "").trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  const iso = m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`
    : (m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s)) ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
  return iso && isIsoDay(iso) ? iso : undefined;
}
// some PDFs give the "لأ / لإ / لآ" ligature back to front ("باألقارب"): put the article right again ("بالأقارب")
const vclean = (s) => String(s || "").normalize("NFKC").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/ا([أإآ])ل/g, "ال$1");
/** Is this text the ROP "Visa Confirmation"? */
export const isRopEvisa = (text) => { const s = vclean(text); return /Visa\s+Confirmation/i.test(s) && /ROYAL\s+OMAN\s+POLICE|Visa\s+Application\s+No/i.test(s); };
const titleCase = (s) => s.split(/\s+/).filter(Boolean).map((w) => w.split("-").map((p) => (p ? cap(p) : p)).join("-")).join(" ");

/** Read the ROP e-Visa text (pdftotext -layout, or OCR text). Each label's value is on its line, up to the next label
 * (or a wide gap); a value printed on the next line is taken too. Returns { found, confidence } — confidence per field:
 * `base` (1 for the PDF's own text, less for OCR / AI), lowered to 0.3 when the value fails its check — or null. */
export function parseRopEvisa(text, { base = 1 } = {}) {
  const lines = vclean(text).split("\n");
  const raw = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], hits = [...line.matchAll(LABEL_RE)];
    hits.forEach((m, j) => {
      const key = labelKey(m[1]); if (!key || raw[key] !== undefined) return;
      const end = j + 1 < hits.length ? hits[j + 1].index : line.length;
      let val = line.slice(m.index + m[0].length, end).replace(/^[\s:]+/, "").split(/\s{3,}/)[0].trim();
      // nothing after the label on its line (and it's the line's last label): the value is on the next line
      if (!val && j === hits.length - 1) { const nx = (lines[i + 1] || "").trim(); if (nx && !new RegExp(LABEL_RE.source, "i").test(nx)) val = nx.split(/\s{3,}/)[0].trim(); }
      raw[key] = val;
    });
  }
  const found = {}, confidence = {};
  const put = (k, v, ok = true) => { if (v === undefined || v === null || v === "") return; found[k] = v; confidence[k] = ok ? base : Math.min(base, 0.3); };
  const digits = (k) => { const v = String(raw[k] || "").replace(/\s/g, ""); if (v) put(k, v, /^\d{4,15}$/.test(v)); };
  digits("visa_no"); digits("application_no");
  for (const k of EVISA_DATES) if (raw[k]) { const d = visaDate(raw[k]); put(k, d || raw[k], !!d); }
  const pass = String(raw.passport_no || "").replace(/\s/g, "").toUpperCase(); if (pass) put("passport_no", pass, /^[A-Z0-9]{6,12}$/.test(pass));
  // printed on: a date and time
  if (raw.printed_at) { const d = visaDate(raw.printed_at), tm = /(\d{1,2}:\d{2}(?::\d{2})?)/.exec(raw.printed_at); put("printed_at", d ? `${d}${tm ? " " + tm[1] : ""}` : raw.printed_at, !!d); }
  const given = String(raw.given_names || "").replace(/\s+/g, " ").trim(), family = String(raw.family_name || "").replace(/\s+/g, " ").trim();
  const name = [given, family].filter(Boolean).join(" ");
  if (name) put("name_en", /^[A-Za-z][A-Za-z' .-]*$/.test(name) ? titleCase(name) : name, /^[A-Za-z][A-Za-z' .-]*$/.test(name));
  const g = String(raw.gender || "").trim();
  if (g) put("gender", /^f/i.test(g) ? "female" : /^m/i.test(g) ? "male" : g, /^(m|f|male|female)$/i.test(g));
  if (raw.nationality) { const c = toCountryCode(raw.nationality.replace(/\s+/g, " ")); put("nationality", /^[A-Z]{2}$/.test(c || "") ? c : raw.nationality, /^[A-Z]{2}$/.test(c || "")); }
  if (raw.occupation) put("occupation", raw.occupation.replace(/\s+/g, " "));
  if (raw.length_of_stay) put("length_of_stay", raw.length_of_stay.replace(/\s+/g, " "));
  if (raw.entries) put("entries", /multi/i.test(raw.entries) ? "multiple" : /single/i.test(raw.entries) ? "single" : raw.entries, /multi|single/i.test(raw.entries));
  // the sponsor: the English name, or the Arabic one when the English is empty or "00"
  const all = lines.join("\n");
  const spEn = String(raw.sponsor_name || "").replace(/\s+/g, " ").trim();
  const arLine = lines.find((l) => /اسم\s*الكفيل/.test(l));
  // the Arabic label and its value may come out in either order ("اسم الكفيل : …" or "… : اسم الكفيل")
  const spAr = arLine ? arLine.replace(/اسم\s*الكفيل/, "  ").split(/\s{3,}|:/).map((x) => x.trim()).find((x) => AR.test(x))
    : (lines.find((l) => /Sponsor Name/i.test(l)) || "").split(/\s{2,}/).find((p) => AR.test(p) && !/[A-Za-z]/.test(p));
  if (spEn && !/^0+$/.test(spEn) && !AR.test(spEn)) put("sponsor_name", spEn);
  else if (spAr && AR.test(spAr)) put("sponsor_name", spAr.replace(/\s+/g, " "));
  else if (spEn && AR.test(spEn)) put("sponsor_name", spEn);
  if (raw.sponsor_address) put("sponsor_address", raw.sponsor_address.replace(/\s+/g, " "));
  // the visa type: its code (14A), name ("Relative Joining Visa") and category ("(RESIDENT)"), and the Arabic name
  const tl = lines.find((l) => /\b\d{1,2}[A-Z]\b[^\n]*[A-Za-z]+ Visa\b/.test(l)) || "";
  const code = /\b(\d{1,2}[A-Z])\b/.exec(tl); if (code) put("visa_type_code", code[1]);
  const en = /\b\d{1,2}[A-Z]\b\s*[-–:]?\s*([A-Za-z][A-Za-z ]*?Visa)\b/.exec(tl) || /([A-Z][A-Za-z ]+ Visa)\b/.exec(tl);
  if (en) put("visa_type_en", en[1].replace(/\s+/g, " ").trim());
  const cat = /\(\s*([A-Z][A-Z ]{2,})\s*\)/.exec(all); if (cat) put("category", cat[1].trim());
  const ar = /(تأشيرة\s+(?!رقم)[ء-ي ]{3,60})/.exec(all);
  if (ar) put("visa_type_ar", ar[1].replace(/\s+/g, " ").trim());
  if (!Object.keys(found).length) return null;
  // the passport must still be valid when the visa is granted
  if (found.passport_expiry && found.grant_date && /^\d{4}-/.test(found.passport_expiry) && found.passport_expiry <= found.grant_date) confidence.passport_expiry = Math.min(base, 0.3);
  return { found, confidence, kind: "rop_evisa" };
}

/** pdftotext with the page layout kept (labels and their values on one line). */
export async function pdfLayoutText(buffer, pages = 2) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nama-pdf-"));
  try {
    const file = path.join(dir, "doc.pdf"); fs.writeFileSync(file, buffer);
    return (await run("pdftotext", ["-layout", "-f", "1", "-l", String(pages), file, "-"], { timeout: 20000, maxBuffer: 4 << 20 })).stdout;
  } catch (e) { if (e.code === "ENOENT") return null; return ""; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** ImageMagick's printed answer (e.g. -format …  info:), or "" when it isn't installed. */
async function magickOut(args) {
  for (const cmd of magickCmd === undefined ? ["magick", "convert"] : magickCmd ? [magickCmd] : []) {
    try { const r = await run(cmd, args, { timeout: 30000 }); magickCmd = cmd; return r.stdout.trim(); }
    catch (e) { if (e.code !== "ENOENT") throw e; }
  }
  return "";
}
/** The person's photo printed on a PDF's first page: its largest colour picture, cut to a square (from the top, where the
 * face is) as a 400×400 JPEG. null when there's none or poppler / ImageMagick are missing. */
export async function pdfPhoto(buffer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nama-img-"));
  try {
    const file = path.join(dir, "doc.pdf"); fs.writeFileSync(file, buffer);
    const list = (await run("pdfimages", ["-list", "-f", "1", "-l", "1", file], { timeout: 20000 })).stdout.split("\n").slice(2)
      .map((l) => l.trim().split(/\s+/)).filter((c) => c.length > 8)
      .map((c, i) => ({ i, type: c[2], w: Number(c[3]), h: Number(c[4]), color: c[5], bpc: Number(c[7]) }));
    // pictures only (no masks, no black-and-white QR code), big enough to be a photo
    const pics = list.filter((x) => x.type === "image" && x.bpc > 1 && x.w >= 60 && x.h >= 60 && Math.max(x.w, x.h) / Math.min(x.w, x.h) < 2.5);
    if (!pics.length) return null;
    await run("pdfimages", ["-png", "-f", "1", "-l", "1", file, path.join(dir, "img")], { timeout: 20000 });
    const imgs = fs.readdirSync(dir).filter((f) => /^img-\d+\.png$/.test(f)).sort();
    // the largest that is a real picture: a QR code or a logo has only a handful of colours
    let best = null;
    for (const x of pics.sort((a, b) => b.w * b.h - a.w * a.h)) {
      if (!imgs[x.i]) continue;
      const colours = Number(await magickOut([path.join(dir, imgs[x.i]), "-format", "%k", "info:"]));
      if (!colours || colours > 64) { best = x; break; }
    }
    if (!best) return null;
    const src = path.join(dir, imgs[best.i]);
    const side = Math.min(best.w, best.h), out = path.join(dir, "photo.jpg");
    if (!(await imageMagick([src, "-gravity", "North", "-crop", `${side}x${side}+0+0`, "+repage", "-resize", "400x400", "-quality", "88", out]))) return null;
    return fs.readFileSync(out);
  } catch (e) { if (e.code === "ENOENT") return null; console.error(`photo from PDF: ${e.message}`); return null; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** A binary PPM (P6) → { data: RGBA, width, height }. */
function ppmToRgba(buf) {
  let pos = 0; const tok = [];
  while (tok.length < 4) {
    while (/\s/.test(String.fromCharCode(buf[pos]))) pos++;
    if (buf[pos] === 35) { while (buf[pos] !== 10) pos++; continue; } // a comment
    let s = ""; while (!/\s/.test(String.fromCharCode(buf[pos]))) s += String.fromCharCode(buf[pos++]);
    tok.push(s);
  }
  pos++;
  const [magic, w, h] = [tok[0], Number(tok[1]), Number(tok[2])];
  if (magic !== "P6") return null;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0, q = pos; p < w * h; p++, q += 3) { data[p * 4] = buf[q]; data[p * 4 + 1] = buf[q + 1]; data[p * 4 + 2] = buf[q + 2]; data[p * 4 + 3] = 255; }
  return { data, width: w, height: h };
}
/** The text of the QR code on a visa (a PDF's first page, or a photo of it) — usually the ROP's link to check the visa.
 * Only read, never opened. null when there's none. */
export async function decodeQr(buffer, mime = "application/pdf") {
  const jsQR = require("jsqr");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nama-qr-"));
  try {
    const src = path.join(dir, mime === "application/pdf" ? "doc.pdf" : "img"); fs.writeFileSync(src, buffer);
    const tries = [];
    if (mime === "application/pdf") {
      for (const r of [150, 300]) { await run("pdftoppm", ["-r", String(r), "-f", "1", "-l", "1", src, path.join(dir, `p${r}`)], { timeout: 60000 }); }
      tries.push(...fs.readdirSync(dir).filter((f) => /^p\d+.*\.ppm$/.test(f)).sort().map((f) => path.join(dir, f)));
    } else {
      for (const [i, size] of [[0, "1600x1600>"], [1, "2600x2600>"]]) {
        const out = path.join(dir, `i${i}.ppm`);
        if (await imageMagick([src + "[0]", "-auto-orient", "-resize", size, out])) tries.push(out);
      }
    }
    for (const f of tries) {
      const img = ppmToRgba(fs.readFileSync(f)); if (!img) continue;
      const code = jsQR(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" });
      if (code && code.data) return code.data.slice(0, 1000);
    }
    return null;
  } catch (e) { if (e.code === "ENOENT") return null; console.error(`QR: ${e.message}`); return null; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
