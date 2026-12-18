// UI texts: t("key", {n: 3}) fills {n}. The texts themselves are in i18n-dict.js (Arabic first); the page loads only
// its own language (/js/i18n-dict.<ar|en>.js, made by the server) and the other one quietly afterwards — anything that
// needs the other language at once (an export in Arabic or English, switching language) waits for ensureLang/ensureBoth.
const T = { ar: null, en: null }; // key → text, per language
const inBrowser = typeof window !== "undefined" && typeof document !== "undefined";
let lang = "ar";
try { if (inBrowser && localStorage.getItem("hr_lang") === "en") lang = "en"; } catch {}
const loading = {};
/** Load one language's texts (once). */
export function ensureLang(l) {
  l = l === "en" ? "en" : "ar";
  if (T[l]) return Promise.resolve();
  if (!loading[l]) {
    loading[l] = inBrowser
      ? import(`./i18n-dict.${l}.js`).then((m) => { T[l] = m.S; })
      : import("./i18n-dict.js").then(({ D }) => { // tests (Node): the full dictionary
        for (const [i, k] of [[0, "ar"], [1, "en"]]) T[k] = Object.fromEntries(Object.entries(D).map(([key, v]) => [key, v[i]]));
      });
    loading[l] = loading[l].catch((e) => { loading[l] = null; throw e; });
  }
  return loading[l];
}
/** Both languages (both(), a file that may be in either language). */
export const ensureBoth = () => Promise.all([ensureLang("ar"), ensureLang("en")]);
await ensureLang(lang);
// the other language a moment after the page is drawn, so switching or exporting in it is instant
if (inBrowser) setTimeout(() => { ensureLang(lang === "ar" ? "en" : "ar").catch(() => {}); }, 4000);
const texts = () => T[lang] || T.ar || T.en || {};

export const getLang = () => lang;
/** Switch the page's language. Await it (or ensureLang first): the texts of a language not loaded yet arrive with it. */
export function setLang(l) {
  lang = l === "en" ? "en" : "ar";
  const ready = ensureLang(lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  try { localStorage.setItem("hr_lang", lang); } catch {}
  return ready;
}
export function t(key, vars) {
  const e = texts()[key];
  let s = e !== undefined ? e : key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
  return s;
}
export const has = (key) => key in texts();
/** Run fn with the texts in another language (for an export in Arabic or English), without changing the page.
 * The language must be loaded: await ensureLang(l) first. */
export function withLang(l, fn) {
  const was = lang;
  lang = l === "en" ? "en" : "ar";
  try { return fn(); } finally { lang = was; }
}
/** Pick the name in the current language, falling back to the other. */
// Fixed answers from the staff questionnaire, so a profile reads in one language.
const ANSWERS = {
  "less than 1 year": "أقل من سنة", "1–3 years": "1–3 سنوات", "4–6 years": "4–6 سنوات", "7–10 years": "7–10 سنوات", "more than 10 years": "أكثر من 10 سنوات",
  arabic: "العربية", english: "الإنجليزية", hindi: "الهندية", urdu: "الأردية", indian: "الهندية", malayalam: "المالايالامية", bengali: "البنغالية",
  tagalog: "الفلبينية", filipino: "الفلبينية", french: "الفرنسية", persian: "الفارسية", farsi: "الفارسية", swahili: "السواحلية", german: "الألمانية", turkish: "التركية",
  yes: "نعم", no: "لا", "not sure": "غير متأكد", "not applicable": "لا ينطبق",
  // the default contract types (Settings)
  unlimited: "غير محدد المدة", limited: "محدد المدة", probation: "فترة تجربة", "part-time": "دوام جزئي",
};
const AR_TO_EN = Object.fromEntries(Object.entries(ANSWERS).map(([en, ar]) => [ar, en.replace(/^\w/, (c) => c.toUpperCase())]));
const isArabic = (x) => /[\u0621-\u064A]/.test(x); // Arabic letters (not the Arabic comma or digits, which show up in English text too)
function oneItem(x, L) {
  const parts = x.split(/\s*\|\s*/).filter(Boolean);
  if (parts.length === 2) { // "English | عربي"
    const ar = parts.find(isArabic), en = parts.find((y) => !isArabic(y));
    return L === "ar" ? ar || parts[1] : en || parts[0];
  }
  if (L === "ar") return ANSWERS[x.toLowerCase()] || x;
  return AR_TO_EN[x] || x;
}
/** Show free text in a language (the current one by default): picks one side of "English | عربي" pairs and translates the fixed questionnaire answers. */
export function tx(value, L = lang) {
  if (value === null || value === undefined || value === "") return "";
  const s = String(value);
  // a whole field written in both languages: "English text | النص العربي" — split at the last " | " that has only English
  // before it (and Arabic after), so a "|" typed inside either text doesn't break the pair
  let pair = null;
  for (const m of s.matchAll(/\s+\|\s+/g)) {
    const en = s.slice(0, m.index), ar = s.slice(m.index + m[0].length);
    if (isArabic(en)) break;
    if (en.trim() && isArabic(ar)) pair = [en, ar];
  }
  if (pair) return L === "ar" ? pair[1] : pair[0];
  if (!s.includes("|") && !Object.keys(ANSWERS).some((k) => s.toLowerCase().includes(k)) && !Object.keys(AR_TO_EN).some((k) => s.includes(k))) return s;
  return s.split("\n").map((line) => {
    const items = line.split(/\s*[,،]\s*/);
    const out = items.map((y) => (y.trim() ? oneItem(y.trim(), L) : y));
    // a line with nothing to translate stays exactly as written (its own commas too)
    if (out.every((y, i) => y === items[i] || y === items[i].trim())) return line;
    return out.join(L === "ar" ? "، " : ", ");
  }).join("\n");
}
/** For the edit form: the Arabic and the English version of a stored value (text written in one language only fills that one). */
export function splitLangs(value) {
  if (value === null || value === undefined || value === "") return { ar: "", en: "" };
  const ar = tx(value, "ar"), en = tx(value, "en");
  if (ar !== en) return { ar, en };
  return isArabic(String(value)) ? { ar: String(value), en: "" } : { ar: "", en: String(value) };
}
/** Store both languages as "English | عربي" (or just the one that was filled). */
export const joinLangs = (ar, en) => { ar = String(ar || "").trim(); en = String(en || "").trim(); return ar && en ? `${en} | ${ar}` : ar || en; };
export const nm = (o, base = "name") => (o ? (lang === "ar" ? o[`${base}_ar`] || o[`${base}_en`] : o[`${base}_en`] || o[`${base}_ar`]) || "" : "");
/** Both translations of a key, e.g. to recognise either language in an uploaded file. */
export const both = (key) => (key in texts() ? [(T.ar || {})[key], (T.en || {})[key]] : [key]); // after ensureBoth()
