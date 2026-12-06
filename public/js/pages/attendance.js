// Monthly attendance sheet (policy §15): each day against the person's shift, the month's totals, and the person's review.
// Staff see their own; a manager their team; HR everyone (the picker lists who this login may open).
import { api } from "../api.js";
import { t, nm, getLang, tx } from "../i18n.js";
import { h, backLink, select, pageHead, empty, num, dmy, todayIso, toast, errText, confirm, clockText, durText, dateTime, viewFile } from "../ui.js";
import { render as rerender } from "../app.js";
import { checkinPlace, flagLabel } from "../checkin.js";
import { monthlyData, monthlyPdf } from "../att-pdf.js";
import { pdfPreview } from "../pdf-preview.js";
import { currentSource, sourceTabs, sourceSelect, sourceNote, rememberSource } from "../att-source.js";
import { dayRows } from "../day-rows.js";
import { complianceWhy } from "../att-why.js";

const pad = (n) => String(n).padStart(2, "0");
const loc = () => (getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB");
const shiftMonth = (m, n) => { const [y, mo] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; };
const weekday = (iso) => new Intl.DateTimeFormat(loc(), { weekday: "short", timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));
const STATUS_CLASS = { present: "b-approved", missing: "b-pending", absent: "b-rejected", pending: "b-pending", leave: "b-on_leave", mission: "b-on_leave", holiday: "b-on_leave", rest: "", rest_worked: "", holiday_worked: "", no_data: "", today: "", on_duty: "b-approved" };

/** "Shift 2 · 09:00–18:00" */
export const shiftText = (sh) => (sh.flex ? `${t("pdf_flex_short")} · ${clockText(sh.from)}–${clockText(sh.to)} · ${t("hours", { n: num(sh.hours) })}` : `${t("shift_" + sh.no)} · ${clockText(sh.start)}–${clockText(sh.end)}`) + (sh.ramadan ? ` (${t("ramadan")})` : "");

/** The month's totals as tiles. */
export function summaryTiles(s) {
  const tile = (n, l, cls = "") => h("div", { class: `card tile ${cls}` }, h("div", { class: "n" }, n), h("div", { class: "l" }, l));
  return h("div", { class: "grid tiles att-tiles" },
    tile(s.compliance === null ? "—" : `${num(s.compliance)}%`, t("att_compliance"), s.compliance !== null && s.compliance < 80 ? "warn" : ""),
    tile(`${num(s.onTime)} / ${num(s.workDays)}`, t("att_on_time_days")),
    tile(num(s.late), `${t("att_late")} · ${durText(s.lateMin)}`, s.late ? "warn" : ""),
    tile(num(s.early), `${t("att_early")} · ${durText(s.earlyMin)}`, s.early ? "warn" : ""),
    tile(num(s.missing), s.repeatedMissing ? `⚠️ ${t("att_missing")} · ${t("att_missing_repeated")}` : t("att_missing"), s.repeatedMissing ? "bad" : s.missing ? "warn" : ""),
    s.corrPending || s.corrApproved || s.corrRejected ? tile(`${num(s.corrApproved)} ✓ · ${num(s.corrRejected)} ✗`, `${t("lt_correction")}${s.corrPending ? ` · ${t("rs_pending")} ${num(s.corrPending)}` : ""}`) : null,
    tile(num(s.absent), t("att_absent"), s.absent ? "bad" : ""),
    tile(num(s.leave), t("att_leave_days")),
    tile(num(s.mission), t("att_mission_days")),
    s.restWorked ? tile(num(s.restWorked), t("att_rest_worked")) : null,
    tile(s.afterMin ? durText(s.afterMin) : "—", `${t("att_after")} · ${t("att_n_days", { n: num(s.afterDays || 0) })}`),
    s.extraMin ? tile(durText(s.extraMin), t("att_extra")) : null,
    tile(num(s.flagged || 0), `⚠️ ${t("att_flagged")}${s.unverified ? ` · ${t("att_unverified")} ${num(s.unverified)}` : ""}`, s.flagged ? "warn" : ""),
    tile(s.worked || s.onSite ? durText(s.worked ?? s.onSite) : "—", t("att_total_hours")),
    tile(s.onSiteDays ? durText(Math.round(s.onSite / s.onSiteDays)) : "—", t("att_avg_on_site")));
}

/** One online check-in on the sheet: time, site (or outside, with the reason), the photo and the place on a map. */
// one online check-in in the day's full list: ⏱/🏁 time, then the place, the manager's decision, 📷 and 🗺
const checkinChip = (c) => h("div", { class: `ci-chip ${c.outside ? "outside" : ""}` }, h("b", null, c.kind === "in" ? "⏱ " : "🏁 ", c.time), " ", checkinPlace(c));

// «Why is my compliance X%?»: the work days not counted on time, by reason (worst first), each with what it means, what to do
// and — on one's own sheet — the button that does it; the weekday most late days fall on; next month's target.
const WHY_LINK = { late: "#/permissions/new?type=late", early: "#/permissions/new?type=early", missing: "#/attendance/correction", absent: "#/leave/new" };
const WHY_ICON = { late: "⏰", early: "🏃", missing: "✋", absent: "❌", pending: "⏳" };
// the text with its {p} as "65%" in its own left-to-right box (Arabic would otherwise show "%65")
const withPct = (text, n) => { const [a, b = ""] = text.split("\u0001"); return [a, h("bdi", { dir: "ltr" }, `${num(n)}%`), b]; };
function goToDay(date) {
  const el = [...document.querySelectorAll(`.dd-box [data-date="${date}"]`)].find((x) => x.getClientRects().length);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.remove("aw-flash"); void el.offsetWidth; el.classList.add("aw-flash");
}
export function whyCard(d, own) {
  const w = complianceWhy(d.days);
  if (!w.workDays) return null;
  if (!w.lost) return h("section", { class: "card aw-card aw-full" }, h("p", null, t("att_why_full")));
  const flex = d.days.some((x) => x.shift && x.shift.flex);
  const long = (iso) => new Intl.DateTimeFormat(loc(), { weekday: "long", timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));
  const row = (r) => h("li", { class: `aw-row aw-${r.key}` },
    h("div", { class: "aw-top" },
      h("span", { class: "aw-ico", "aria-hidden": "true" }, WHY_ICON[r.key]),
      h("b", null, t("att_why_r_" + r.key)),
      h("span", { class: "aw-n" }, t("att_n_days", { n: num(r.days.length) }), r.minutes ? ` · ${durText(r.minutes)}` : ""),
      h("span", { class: "aw-cost", dir: "ltr" }, `−${num(r.pct)}%`)),
    h("p", { class: "sub" }, r.key === "late" ? (flex ? t("att_why_late_what_flex") : t("att_why_late_what", { n: num(d.grace ?? 15) })) : t(`att_why_${r.key}_what`)),
    h("div", { class: "aw-dates" }, r.days.map((x) => h("button", { type: "button", class: "aw-date", onclick: () => goToDay(x) }, `${dmy(x).slice(0, 5)} ${weekday(x)}`))),
    r.key === "late" && w.pattern ? h("p", { class: "aw-pattern" }, "🔁 ", t("att_why_pattern", { d: long(w.pattern.date), n: num(w.pattern.count) })) : null,
    h("p", { class: "aw-tip" }, "💡 ", t(`att_why_${r.key}_tip`)),
    own && WHY_LINK[r.key] ? h("a", { class: "btn small", href: WHY_LINK[r.key] }, t(`att_why_${r.key}_btn`)) : null);
  return h("section", { class: "card aw-card" },
    h("h2", null, withPct(t(own ? "att_why_title_own" : "att_why_title", { p: "\u0001" }), w.rate)),
    h("p", { class: "aw-head" }, t("att_why_head", { a: num(w.onTime), b: num(w.workDays), c: t("att_n_days", { n: num(w.lost) }) })),
    h("ul", { class: "aw-list" }, w.reasons.map(row)),
    w.target ? h("p", { class: "aw-target" }, "🎯 ", w.target.maxLost ? withPct(t("att_why_target", { p: "\u0001", n: num(w.target.maxLost), w: num(w.workDays) }), w.target.pct) : withPct(t("att_why_target_zero", { p: "\u0001" }), w.target.pct)) : null,
    h("p", { class: "sub" }, t("att_why_rule")),
    own ? h("p", { class: "sub" }, "📝 ", t("att_why_review")) : null);
}

export async function render(el, _p, { me, query, can }) {
  const empId = Number(query.get("emp")) || (me.employee && me.employee.id);
  if (!empId) { el.append(empty(t("no_profile"))); return; }
  const month = /^\d{4}-\d{2}$/.test(query.get("m") || "") ? query.get("m") : todayIso().slice(0, 7);
  const source = currentSource(query);
  const [d, people] = await Promise.all([api.get(`/api/attendance/employee/${empId}?month=${month}&source=${source}`), api.get("/api/attendance/people")]);
  const own = d.own;
  // another month / source: the same view (no new Back step), so Back still returns to where this page was opened from
  const go = (m, e = empId, src = source) => { history.replaceState(history.state, "", `#/attendance?${e !== (me.employee && me.employee.id) ? `emp=${e}&` : ""}m=${m}&source=${src}`); rerender(); };
  const srcTabs = sourceTabs(source, (k) => go(month, empId, k));

  const monthSel = select("month", Array.from({ length: 12 }, (_, i) => [pad(i + 1), new Intl.DateTimeFormat(loc(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, i, 1)))]), month.slice(5), { "aria-label": t("month") });
  const y = Number(month.slice(0, 4)), years = []; for (let k = y - 2; k <= y + 1; k++) years.push(k);
  const yearSel = select("year", years.map((k) => [k, String(k)]), y, { "aria-label": t("year") });
  for (const s of [monthSel, yearSel]) s.addEventListener("change", () => go(`${yearSel.value}-${monthSel.value}`));
  const opts = [...(me.employee ? [[me.employee.id, `${nm(me.employee)} (${t("me_short")})`]] : []), ...people.items.filter((p) => !me.employee || p.id !== me.employee.id).map((p) => [p.id, `${nm(p)} · ${p.emp_no}`])];
  const who = opts.length > 1 ? select("emp", opts, empId, { "aria-label": t("employee") }) : null;
  if (who) who.addEventListener("change", () => go(month, Number(who.value)));

  const notes = [];
  const online = d.days.some((x) => x.checkins && x.checkins.length);
  if (!d.linked.length && !online && d.employee.att_mode === "machine") notes.push(h("div", { class: "note" }, t("att_not_linked")));
  if (d.start && `${month}-01` < d.start) notes.push(h("div", { class: "note" }, t("att_info_before", { d: dmy(d.start) })));
  // a check switched off for this person (photo, Face ID, location): said, so a missing 📷 / 🔐 / 📍 isn't a surprise
  if (d.checksOff && d.checksOff.length) notes.push(h("p", { class: "sub" }, t("ver_off_note", { list: d.checksOff.map((k) => t("ver_" + k)).join(getLang() === "ar" ? "، " : ", ") })));
  if (d.dataTo) notes.push(h("p", { class: "sub" }, t("att_data_to", { d: dmy(d.dataTo) }), " · ", t("att_shift_now"), ": ", h("b", null, t("shift_" + (d.employee.shift || 2)))));

  const reviewBox = h("section", { class: "card" }, h("h2", null, t("att_review_title")),
    d.review ? h("p", null, "✓ ", t("att_reviewed_at", { d: dateTime(d.review.at) }), d.review.note ? h("div", { class: "note", style: { marginTop: "8px" } }, d.review.note) : null) : h("p", { class: "sub" }, t("att_review_hint")),
    own ? h("div", { class: "row" },
      h("button", { class: "btn primary", type: "button", onclick: () => review(null) }, t("att_review_ok")),
      h("button", { class: "btn", type: "button", onclick: async () => { const n = await confirm(t("att_review_note_q"), { input: t("att_review_note"), required: true, okText: t("send") }); if (n) review(n); } }, t("att_review_problem"))) : null);
  async function review(note) {
    try { await api.post(`/api/attendance/employee/${empId}/review`, { month, note }); toast(t("saved")); rerender(); } catch (e) { toast(errText(e), "bad"); }
  }

  // HR / Admin correct a day directly (any day; logged with the reason; the person is told)
  function hrCorrect(x) {
    const ti = h("input", { type: "time", name: "time", value: x.in !== null && x.in !== undefined ? clockText(x.in) : "" });
    const to = h("input", { type: "time", name: "end_time", value: x.out !== null && x.out !== undefined ? clockText(x.out) : "" });
    const why = h("textarea", { name: "reason", rows: 3, required: true });
    const dlg = h("dialog", { class: "dialog" }, h("form", { onsubmit: async (ev) => {
      ev.preventDefault();
      if (!why.value.trim()) { toast(t("reason_required"), "bad"); return; }
      try { await api.post(`/api/attendance/employee/${empId}/correct`, { date: x.date, time: ti.value || null, end_time: to.value || null, reason: why.value.trim() }); dlg.close(); toast(t("saved")); rerender(); }
      catch (er) { toast(errText(er), "bad"); }
    } },
      h("h2", null, `${t("corr_hr_title")} · ${dmy(x.date)}`), h("p", { class: "sub" }, t("corr_hr_hint")),
      h("div", { class: "fields" }, h("label", { class: "field" }, h("span", null, t("corr_in")), ti), h("label", { class: "field" }, h("span", null, t("corr_out")), to),
        h("label", { class: "field full" }, h("span", null, t("reason")), why)),
      h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary" }, t("save")))));
    dlg.addEventListener("close", () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
  }
  el.append(
    own ? null : backLink("#/attendance/report"),
    pageHead(own ? t("my_attendance") : t("att_of", { name: nm(d.employee) }),
      // the PDF in the preview: the month and the source can be changed there
      h("button", { class: "btn primary", type: "button", onclick: () => {
        const m2 = h("input", { type: "month", value: month, dir: "ltr" }), s2 = sourceSelect(source);
        s2.addEventListener("change", () => rememberSource(s2.value));
        pdfPreview({ title: t(own ? "pdf_my" : "pdf_person"), options: [{ label: t("month"), control: m2 }, { label: t("src_label"), control: s2 }],
          make: async (onStep) => monthlyPdf(await monthlyData(m2.value, empId, s2.value), onStep) });
      } }, "📄 ", t(own ? "pdf_my" : "pdf_person")),
      own ? h("a", { class: "btn", href: "#/attendance/correction" }, t("lt_correction")) : null,
      // the external work task is asked for from Permissions and the home page, not here
      !own && (can.viewAll() || me.isApprover) ? h("a", { class: "btn", href: `#/staff/${empId}` }, t("open_profile")) : null),
    h("div", { class: "toolbar cal-nav" },
      h("button", { class: "btn", type: "button", "aria-label": t("prev_month"), onclick: () => go(shiftMonth(month, -1)) }, getLang() === "ar" ? "→" : "←"),
      monthSel, yearSel,
      h("button", { class: "btn", type: "button", "aria-label": t("next_month"), onclick: () => go(shiftMonth(month, 1)) }, getLang() === "ar" ? "←" : "→"),
      who),
    srcTabs,
    sourceNote(source),
    notes,
    summaryTiles(d.summary),
    whyCard(d, own),
    h("section", { class: "card", style: { marginTop: "16px" } },
      h("div", { class: "card-head" }, h("h2", null, t("att_days")), h("span", { class: "sub" }, d.flex && d.days.some((x) => x.shift && x.shift.flex) ? t("att_policy_flex", { a: clockText(d.flex.from), b: clockText(d.flex.to), n: num(d.flex.hours) }) : t("att_policy_note", { n: d.grace ?? 15 }))),
      d.days.length ? dayRows(d.days, { source, own, today: todayIso(), onCorrect: !own && can.edit() ? (x) => hrCorrect(x) : null }) : empty()),
    reviewBox);
}
