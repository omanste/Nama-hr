// «Why is my compliance X%?» — opened from the compliance tile on the attendance sheet: the work days not counted on time,
// by reason (worst first), each with what it means, what to do and — on one's own month — the button that does it; the
// weekday most late days fall on; next month's target. «Back» returns to the sheet (same month and source); a date opens
// the sheet at that day.
import { api } from "../api.js";
import { t, nm, getLang } from "../i18n.js";
import { h, empty, num, dmy, todayIso, durText } from "../ui.js";
import { currentSource } from "../att-source.js";
import { complianceWhy } from "../att-why.js";
import { canGoBack } from "../nav.js";

const loc = () => (getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB");
const weekday = (iso, style = "short") => new Intl.DateTimeFormat(loc(), { weekday: style, timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));
const WHY_LINK = { late: "#/permissions/new?type=late", early: "#/permissions/new?type=early", missing: "#/attendance/correction", absent: "#/leave/new" };
const WHY_ICON = { late: "⏰", early: "🏃", short: "⏳", missing: "✋", absent: "❌", pending: "⏳" };
// the text with its {p} as "65%" in its own left-to-right box (Arabic would otherwise show "%65")
const withPct = (text, n) => { const [a, b = ""] = text.split("\u0001"); return [a, h("bdi", { dir: "ltr" }, `${num(n)}%`), b]; };

/** The reasons, the target and the rule (null with no work days). */
export function whyCard(d, own, { onDay = null } = {}) {
  const w = complianceWhy(d.days);
  if (!w.workDays) return null;
  if (!w.lost) return h("section", { class: "card aw-card aw-full" }, h("p", null, t("att_why_full")));
  const flex = d.days.some((x) => x.shift && x.shift.flex);
  const row = (r) => h("li", { class: `aw-row aw-${r.key}` },
    h("div", { class: "aw-top" },
      h("span", { class: "aw-ico", "aria-hidden": "true" }, WHY_ICON[r.key]),
      h("b", null, t("att_why_r_" + r.key)),
      h("span", { class: "aw-n" }, t("att_n_days", { n: num(r.days.length) }), r.minutes ? ` · ${durText(r.minutes)}` : ""),
      h("span", { class: "aw-cost", dir: "ltr" }, `−${num(r.pct)}%`)),
    h("p", { class: "sub" }, r.key === "late" ? (flex ? t("att_why_late_what_flex") : t("att_why_late_what", { n: num(d.grace ?? 15) })) : t(`att_why_${r.key}_what`)),
    h("div", { class: "aw-dates" }, r.days.map((x) => h("button", { type: "button", class: "aw-date", onclick: onDay ? () => onDay(x) : null }, `${dmy(x).slice(0, 5)} ${weekday(x)}`))),
    r.key === "late" && w.pattern ? h("p", { class: "aw-pattern" }, "🔁 ", t("att_why_pattern", { d: weekday(w.pattern.date, "long"), n: num(w.pattern.count) })) : null,
    h("p", { class: "aw-tip" }, "💡 ", t(`att_why_${r.key}_tip`)),
    own && WHY_LINK[r.key] ? h("a", { class: "btn small", href: WHY_LINK[r.key] }, t(`att_why_${r.key}_btn`)) : null);
  return h("section", { class: "card aw-card" },
    h("p", { class: "aw-head" }, t("att_why_head", { a: num(w.onTime), b: num(w.workDays), c: t("att_n_days", { n: num(w.lost) }) })),
    h("ul", { class: "aw-list" }, w.reasons.map(row)),
    w.target ? h("p", { class: "aw-target" }, "🎯 ", w.target.maxLost ? withPct(t("att_why_target", { p: "\u0001", n: num(w.target.maxLost), w: num(w.workDays) }), w.target.pct) : withPct(t("att_why_target_zero", { p: "\u0001" }), w.target.pct)) : null,
    h("p", { class: "sub" }, t("att_why_rule")),
    own ? h("p", { class: "sub" }, "📝 ", t("att_why_review")) : null);
}

export async function render(el, _p, { me, query }) {
  const empId = Number(query.get("emp")) || (me.employee && me.employee.id);
  if (!empId) { el.append(empty(t("no_profile"))); return; }
  const month = /^\d{4}-\d{2}$/.test(query.get("m") || "") ? query.get("m") : todayIso().slice(0, 7);
  const source = currentSource(query);
  // a period (opened from the attendance report: the report's own from–to, so the % is the same) or a month (the sheet)
  const iso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : null);
  const pFrom = iso(query.get("from")), pTo = iso(query.get("to"));
  const period = pFrom && pTo ? { from: pFrom, to: pTo } : null;
  const d = await api.get(`/api/attendance/employee/${empId}?${period ? `from=${period.from}&to=${period.to}` : `month=${month}`}&source=${source}`);
  const own = d.own;
  const sheetOf = (m) => `#/attendance?${own ? "" : `emp=${empId}&`}m=${m}&source=${source}`;
  const sheet = period ? `#/attendance?${own ? "" : `emp=${empId}&`}from=${period.from}&to=${period.to}&source=${source}` : sheetOf(month);
  // back: to the report when opened from it, else to the sheet; the browser's Back when that page is the one before (it
  // keeps its place and period), else open it
  const back = query.get("back") === "report" ? "report" : query.get("back") === "sheet" ? "sheet" : null;
  const backHref = back === "report" ? "#/attendance/report" : sheet;
  const toSheet = (e) => { if (back && canGoBack()) { e.preventDefault(); history.back(); } };
  const backText = back === "report" ? t("att_why_back_report") : own ? t("att_why_back") : t("att_why_back_name", { name: nm(d.employee) });
  const monthName = period ? t("att_why_period", { a: dmy(period.from), b: dmy(period.to) })
    : new Intl.DateTimeFormat(loc(), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
  const w = complianceWhy(d.days);
  el.append(
    h("a", { class: "back", href: backHref, onclick: toSheet }, h("span", { "aria-hidden": "true" }, getLang() === "ar" ? "→ " : "← "), backText),
    h("div", { class: "page-head" }, h("h1", null, w.rate === null ? t("att_compliance") : withPct(t(own ? "att_why_title_own" : "att_why_title", { p: "\u0001" }), w.rate))),
    h("p", { class: "sub aw-month" }, own ? monthName : `${nm(d.employee)} · ${monthName}`),
    whyCard(d, own, { onDay: (x) => { location.hash = `${(period ? sheet : sheetOf(x.slice(0, 7))).slice(1)}&day=${x}`; } }) || empty(t("att_why_none")),
    h("div", { class: "row aw-back-row" }, h("a", { class: "btn primary big", href: backHref, onclick: toSheet }, getLang() === "ar" ? "→ " : "← ", back === "report" ? t("att_why_back_report") : t("att_why_back_table"))));
}
