/* An interview's date and time, written out in one language for messages (WhatsApp, e-mail, notifications):
 * "الاثنين 14 ديسمبر 2026، الساعة 10:00 صباحاً" / "Monday 14 December 2026, 10:00 AM". `at` is the stored local
 * (Muscat) "YYYY-MM-DDTHH:MM"; it is read as written, never shifted by a time zone. */
const DAYS = { ar: ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"], en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] };
const MONTHS = { ar: ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] };
export function whenText(at, lang = "ar") {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(at || ""));
  if (!m) return String(at || "");
  const [, y, mo, d, hh, mm] = m, L = lang === "en" ? "en" : "ar";
  const day = DAYS[L][new Date(Date.UTC(+y, +mo - 1, +d)).getUTCDay()], date = `${day} ${Number(d)} ${MONTHS[L][+mo - 1]} ${y}`;
  if (hh === undefined) return date;
  const h24 = Number(hh), h12 = h24 % 12 || 12, time = `${h12}:${mm}`;
  return L === "ar" ? `${date}، الساعة ${time} ${h24 < 12 ? "صباحاً" : "مساءً"}` : `${date}, ${time} ${h24 < 12 ? "AM" : "PM"}`;
}
