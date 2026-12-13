/* Amounts in words, dates and periods — in Arabic and in English — for the employment contract. */

const EN_ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen",
  "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function en3(n) {
  const h = Math.floor(n / 100), r = n % 100, out = [];
  if (h) out.push(`${EN_ONES[h]} hundred`);
  if (r) out.push(r < 20 ? EN_ONES[r] : EN_TENS[Math.floor(r / 10)] + (r % 10 ? `-${EN_ONES[r % 10]}` : ""));
  return out.join(" and ");
}
/** 1250 → "one thousand two hundred and fifty". */
export function numberEn(n) {
  n = Math.floor(Math.abs(Number(n) || 0));
  if (n === 0) return "zero";
  const parts = [];
  for (const [size, word] of [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"], [1, ""]]) {
    const g = Math.floor(n / size) % 1000;
    if (g) parts.push(word ? `${en3(g)} ${word}` : en3(g));
  }
  return parts.join(" ");
}

const AR_ONES = ["", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة", "عشرة", "أحد عشر", "اثنا عشر", "ثلاثة عشر", "أربعة عشر",
  "خمسة عشر", "ستة عشر", "سبعة عشر", "ثمانية عشر", "تسعة عشر"];
const AR_TENS = ["", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
const AR_HUNDREDS = ["", "مائة", "مائتان", "ثلاثمائة", "أربعمائة", "خمسمائة", "ستمائة", "سبعمائة", "ثمانمائة", "تسعمائة"];
function ar3(n) {
  const h = Math.floor(n / 100), r = n % 100, out = [];
  if (h) out.push(AR_HUNDREDS[h]);
  if (r) out.push(r < 20 ? AR_ONES[r] : (r % 10 ? `${AR_ONES[r % 10]} و${AR_TENS[Math.floor(r / 10)]}` : AR_TENS[Math.floor(r / 10)]));
  return out.join(" و");
}
// thousands / millions: one, two (dual), 3–10 (plural), 11 and more (singular, accusative)
const SCALE = { 1e3: ["ألف", "ألفان", "آلاف", "ألف"], 1e6: ["مليون", "مليونان", "ملايين", "مليون"], 1e9: ["مليار", "ملياران", "مليارات", "مليار"] };
function arScale(g, size) {
  const [one, two, few, many] = SCALE[size];
  if (g === 1) return one;
  if (g === 2) return two;
  if (g >= 3 && g <= 10) return `${ar3(g)} ${few}`;
  return `${ar3(g)} ${many}`;
}
/** 1250 → "ألف ومائتان وخمسون". */
export function numberAr(n) {
  n = Math.floor(Math.abs(Number(n) || 0));
  if (n === 0) return "صفر";
  const parts = [];
  for (const size of [1e9, 1e6, 1e3, 1]) {
    const g = Math.floor(n / size) % 1000;
    if (g) parts.push(size === 1 ? ar3(g) : arScale(g, size));
  }
  return parts.join(" و");
}

/** An amount in Omani rials (3 decimals) in words: { ar, en }. */
export function omrInWords(amount) {
  const fils = Math.round((Number(amount) || 0) * 1000);
  const rials = Math.floor(fils / 1000), baisa = fils % 1000;
  const en = `${cap(numberEn(rials))} Omani Rial${rials === 1 ? "" : "s"}${baisa ? ` and ${numberEn(baisa)} Baisa` : ""} only`;
  const ar = `فقط ${numberAr(rials)} ريال عماني${baisa ? ` و${numberAr(baisa)} بيسة` : ""} لا غير`;
  return { ar, en };
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** 1250.5 → "1,250.500". */
export const omr = (n) => (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

const AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const EN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2027-01-15" → { ar: "15 يناير 2027", en: "15 January 2027" } (empty strings for no date). */
export function dateBoth(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  if (!m) return { ar: "", en: "" };
  const d = Number(m[3]), mo = Number(m[2]) - 1;
  return { ar: `${d} ${AR_MONTHS[mo]} ${m[1]}`, en: `${d} ${EN_MONTHS[mo]} ${m[1]}` };
}

// Arabic counted nouns: 1, 2 (dual), 3–10 (plural), 11+ (singular, accusative)
const UNITS = {
  day: { en: ["day", "days"], ar: ["يوم", "يومان", "أيام", "يوماً"] },
  month: { en: ["month", "months"], ar: ["شهر", "شهران", "أشهر", "شهراً"] },
  year: { en: ["year", "years"], ar: ["سنة", "سنتان", "سنوات", "سنة"] },
  hour: { en: ["hour", "hours"], ar: ["ساعة", "ساعتان", "ساعات", "ساعة"] },
  minute: { en: ["minute", "minutes"], ar: ["دقيقة", "دقيقتان", "دقائق", "دقيقة"] },
};
/** 3, "month" → { ar: "3 أشهر", en: "3 months" }. */
export function periodBoth(n, unit) {
  const u = UNITS[unit], k = Number(n);
  if (!u || !Number.isFinite(k)) return { ar: "", en: "" };
  const ar = k === 1 ? u.ar[0] : k === 2 ? u.ar[1] : `${k} ${k >= 3 && k <= 10 ? u.ar[2] : u.ar[3]}`;
  return { ar, en: `${k} ${k === 1 ? u.en[0] : u.en[1]}` };
}

const AR_DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const EN_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Day numbers (0 = Sunday) → { ar: "من الأحد إلى الخميس", en: "Sunday to Thursday" } for a run, else a list. */
export function daysBoth(days) {
  const ds = [...new Set(days)].sort((a, b) => a - b);
  if (!ds.length) return { ar: "", en: "" };
  const run = ds.length > 2 && ds.every((d, i) => i === 0 || d === ds[i - 1] + 1);
  if (run) return { ar: `من ${AR_DAYS[ds[0]]} إلى ${AR_DAYS[ds.at(-1)]}`, en: `${EN_DAYS[ds[0]]} to ${EN_DAYS[ds.at(-1)]}` };
  return { ar: ds.map((d) => AR_DAYS[d]).join(" و"), en: ds.map((d) => EN_DAYS[d]).join(" and ") };
}
