// Degrees and courses with the year each was obtained: shown as "Bachelor · Marketing · 2008 · 18 years", newest first,
// and edited as small lists (level, specialization, year / course, year).
import { t, getLang } from "./i18n.js";
import { h, select, num, todayIso, dmy } from "./ui.js";
import { splitLangs, joinLangs } from "./i18n.js";

export const LEVELS = ["general", "diploma", "higher_diploma", "bachelor", "master", "phd", "professional", "other"];
export const parseList = (v) => { if (!v) return []; if (Array.isArray(v)) return v; try { const x = JSON.parse(v); return Array.isArray(x) ? x : []; } catch { return []; } };
/** "18 years" / "1 year" / "this year" since a graduation date (full years) or, for older entries, a year. */
export const yearsSince = (year, date = null) => {
  if (!year && !date) return "";
  const today = todayIso();
  const n = date ? Number(today.slice(0, 4)) - Number(date.slice(0, 4)) - (today.slice(5) < date.slice(5, 10) ? 1 : 0) : Number(today.slice(0, 4)) - Number(year);
  // Arabic counts: سنة واحدة · سنتان · 3–10 سنوات · 11+ سنة
  return n <= 0 ? t("q_this_year") : n === 1 ? t("q_one_year") : n === 2 ? t("q_two_years") : n <= 10 ? t("q_few_years", { n: num(n) }) : t("q_n_years", { n: num(n) });
};
const line = (main, year, date = null) => h("li", null, h("span", null, main), year || date ? h("span", { class: "q-year" }, ` · ${date ? dmy(date) : year} · `, h("b", null, yearsSince(year, date))) : null);
/** The list as shown on the profile (a dash when empty). */
export function degreesView(v) {
  const L = parseList(v);
  return L.length ? h("ul", { class: "q-list" }, L.map((d) => line(`${t("dl_" + d.level)} · ${d.field}`, d.year, d.date))) : "—";
}
export function coursesView(v) {
  const L = parseList(v);
  return L.length ? h("ul", { class: "q-list" }, L.map((c) => line(c.name, c.year))) : "—";
}
/** Text for the profile-updates page ("Bachelor · Marketing · 2008; …"). */
export const listText = (k, v) => parseList(v).map((x) => [k === "degrees" ? `${t("dl_" + x.level)} · ${x.field}` : x.name, x.date ? dmy(x.date) : x.year].filter(Boolean).join(" · ")).join("; ");
/** The highest degree in the list ("Master"), for the "Highest qualification" line. */
export const highestDegree = (v) => { const L = parseList(v); if (!L.length) return null; const rank = ["other", "general", "professional", "diploma", "higher_diploma", "bachelor", "master", "phd"];
  const top = [...L].sort((a, b) => rank.indexOf(b.level) - rank.indexOf(a.level))[0]; return `${t("dl_" + top.level)} · ${top.field}`; };

/** An editable list: rows of inputs, "+ Add", ✕ per row; .read() gives the list. */
export function listEditor(kind, value) {
  const box = h("div", { class: "q-edit" });
  const rows = h("div", { class: "q-rows" });
  const year = (v) => h("input", { type: "number", inputmode: "numeric", min: "1950", max: todayIso().slice(0, 4), step: "1", placeholder: t("q_year"), value: v ?? "", "aria-label": t("q_year"), class: "q-y" });
  const add = (x = {}) => {
    const r = kind === "degrees"
      ? h("div", { class: "q-row" }, select("level", LEVELS.map((l) => [l, t("dl_" + l)]), x.level || "bachelor", { "aria-label": t("q_level") }),
          h("input", { value: x.field || "", maxlength: 150, dir: "auto", placeholder: t("f_specialization"), "aria-label": t("f_specialization"), class: "q-f" }),
          // the graduation date (an older entry with a year only starts on 1 January of it, to be corrected)
          h("input", { type: "date", class: "q-d", value: x.date || (x.year ? `${x.year}-01-01` : ""), max: todayIso(), min: "1950-01-01", "aria-label": t("q_grad_date"), title: t("q_grad_date") }))
      : h("div", { class: "q-row" }, h("input", { value: x.name || "", maxlength: 150, dir: "auto", placeholder: t("q_course_name"), "aria-label": t("q_course_name"), class: "q-f" }), year(x.year));
    r.append(h("button", { type: "button", class: "btn small", "aria-label": t("q_remove"), title: t("q_remove"), onclick: () => r.remove() }, "✕"));
    rows.append(r);
  };
  parseList(value).forEach(add);
  box.append(rows, h("button", { type: "button", class: "btn small", onclick: () => add() }, "+ ", t(kind === "degrees" ? "q_add_degree" : "q_add_course")));
  box.read = () => [...rows.children].map((r) => {
    const f = r.querySelector(".q-f").value.trim();
    if (kind === "degrees") { const d = r.querySelector(".q-d").value; if (!f && !d) return null; return { level: r.querySelector("select").value, field: f, date: d || null }; }
    const y = r.querySelector(".q-y").value.trim();
    if (!f && !y) return null;
    return { name: f, year: y ? Number(y) : null };
  }).filter(Boolean);
  return box;
}

/** The languages a person can pick: [code, Arabic, English] — saved in both languages, "Arabic, Hindi | العربية، الهندية". */
export const LANGUAGES = [["ar", "العربية", "Arabic"], ["en", "الإنجليزية", "English"], ["hi", "الهندية", "Hindi"], ["ur", "الأردية", "Urdu"],
  ["bn", "البنغالية", "Bengali"], ["ml", "المالايالامية", "Malayalam"], ["ta", "التاميلية", "Tamil"], ["te", "التيلوغوية", "Telugu"], ["kn", "الكنادية", "Kannada"],
  ["mr", "الماراثية", "Marathi"], ["gu", "الغوجاراتية", "Gujarati"], ["pa", "البنجابية", "Punjabi"], ["si", "السنهالية", "Sinhala"], ["ne", "النيبالية", "Nepali"],
  ["bal", "البلوشية", "Balochi"], ["fa", "الفارسية", "Persian"], ["ps", "البشتوية", "Pashto"], ["tl", "الفلبينية", "Filipino"], ["id", "الإندونيسية", "Indonesian"],
  ["ms", "الملايوية", "Malay"], ["sw", "السواحيلية", "Swahili"], ["so", "الصومالية", "Somali"], ["am", "الأمهرية", "Amharic"], ["tr", "التركية", "Turkish"],
  ["ku", "الكردية", "Kurdish"], ["fr", "الفرنسية", "French"], ["de", "الألمانية", "German"], ["es", "الإسبانية", "Spanish"], ["it", "الإيطالية", "Italian"],
  ["pt", "البرتغالية", "Portuguese"], ["ru", "الروسية", "Russian"], ["zh", "الصينية", "Chinese"], ["ja", "اليابانية", "Japanese"], ["ko", "الكورية", "Korean"],
  ["th", "التايلاندية", "Thai"], ["nl", "الهولندية", "Dutch"]];
// other ways the same language was written before (old entries, free text)
const LANG_ALIASES = { ar: ["عربي", "عربيه", "arabic"], en: ["انجليزي", "انجليزيه", "انكليزي", "انكليزيه", "english"], hi: ["هندي"], ur: ["اردو", "urdu"],
  bn: ["بنغالي", "bangla"], ml: ["مليالم", "malayalam"], tl: ["فلبيني", "تاغالوغ", "tagalog"], fa: ["فارسي", "farsi"], bal: ["بلوشي", "baluchi", "balochi", "baloch"],
  ps: ["بشتو", "pashto", "pushto"], sw: ["سواحيلي"], fr: ["فرنسي"], de: ["الماني"], es: ["اسباني"], ru: ["روسي"], zh: ["صيني", "mandarin"], tr: ["تركي"] };
const langKey = (x) => String(x || "").trim().toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/^ال/, "").replace(/\s*\(.*\)$/, "");
/** "Hindi" / "الهندية" / "هندي" → "hi"; a language not on the list → null. */
export function langCode(x) {
  const k = langKey(x); if (!k) return null;
  for (const [c, a, e] of LANGUAGES) if (langKey(a) === k || e.toLowerCase() === k || (LANG_ALIASES[c] || []).map(langKey).includes(k)) return c;
  return null;
}
/** A saved value → the picked languages: [{ code }] or [{ other: "the name as written" }]. */
export function parseLangs(value) {
  const v = splitLangs(value), list = (s) => String(s || "").split(/[,،;/]\s*|\s+(?:و|and)\s+|\s+و(?=[؀-ۿ])/).map((x) => x.trim()).filter(Boolean);
  const en = list(v.en), ar = list(v.ar), out = [], seen = new Set();
  const src = en.length ? en : ar;
  src.forEach((x, i) => {
    const c = langCode(x) || (en.length && ar[i] && langCode(ar[i])) || null;
    if (c) { if (!seen.has(c)) { seen.add(c); out.push({ code: c }); } }
    else out.push({ other: x });
  });
  // an Arabic-only language the English list doesn't have
  if (en.length) for (const x of ar) { const c = langCode(x); if (c && !seen.has(c)) { seen.add(c); out.push({ code: c }); } }
  return out;
}
/** Languages from a list: one drop-down per language, "+ Add a language" for another, "Other…" to type one that isn't
 * listed. Saved in both languages by itself: "Arabic, English, Hindi | العربية، الإنجليزية، الهندية". */
export function languagesEditor(value) {
  const L = getLang() === "ar" ? 1 : 2;
  const opts = () => {
    const rest = LANGUAGES.slice(2).sort((a, b) => a[L].localeCompare(b[L], getLang()));
    return [["", t("q_lang_pick")], ...[...LANGUAGES.slice(0, 2), ...rest].map((x) => [x[0], x[L]]), ["other", t("q_lang_other")]];
  };
  const rows = h("div", { class: "q-rows" });
  const add = (x = {}) => {
    const sel = h("select", { "aria-label": t("f_languages") }, opts().map(([v, l]) => h("option", { value: v }, l)));
    sel.value = x.other ? "other" : x.code || "";
    const other = h("input", { maxlength: 60, dir: "auto", placeholder: t("q_lang_other_name"), "aria-label": t("q_lang_other_name"), value: x.other || "", class: "q-f" });
    const show = () => { other.hidden = sel.value !== "other"; };
    sel.addEventListener("change", () => { show(); if (sel.value === "other") other.focus(); });
    const r = h("div", { class: "q-row q-lang" }, sel, other, h("button", { type: "button", class: "btn small", "aria-label": t("q_remove"), title: t("q_remove"), onclick: () => r.remove() }, "✕"));
    show(); rows.append(r);
    return sel;
  };
  const picked = parseLangs(value);
  (picked.length ? picked : [{}]).forEach(add);
  const box = h("div", { class: "q-edit" }, rows, h("button", { type: "button", class: "btn small", onclick: () => add().focus() }, "+ ", t("q_add_lang")));
  box.read = () => {
    const ar = [], en = [], seen = new Set();
    for (const r of rows.children) {
      const c = r.querySelector("select").value;
      if (c === "other") { const n = r.querySelector("input").value.trim(); if (n && !seen.has("o:" + n)) { seen.add("o:" + n); ar.push(n); en.push(n); } continue; }
      const l = LANGUAGES.find((x) => x[0] === c);
      if (l && !seen.has(c)) { seen.add(c); ar.push(l[1]); en.push(l[2]); }
    }
    return ar.length ? joinLangs(ar.join("، "), en.join(", ")) : null;
  };
  return box;
}
