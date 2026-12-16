// Monthly attendance sheet (policy §15): each day against the person's shift, the month's totals, and the person's review.
// Staff see their own; a manager their team; HR everyone (the picker lists who this login may open).
import { usageBox } from "../perm-allowance.js";
import { api } from "../api.js";
import { t, nm, getLang, tx } from "../i18n.js";
import { h, backLink, select, pageHead, empty, num, dmy, todayIso, toast, errText, confirm, clockText, durText, dateTime, viewFile } from "../ui.js";
import { render as rerender } from "../app.js";
import { checkinPlace, flagLabel } from "../checkin.js";
import { monthlyData, monthlyPdf } from "../att-pdf.js";
import { pdfPreview } from "../pdf-preview.js";
import { currentSource, sourceTabs, sourceSelect, sourceNote, rememberSource } from "../att-source.js";
import { dayRows } from "../day-rows.js";

const pad = (n) => String(n).padStart(2, "0");
const loc = () => (getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB");
const shiftMonth = (m, n) => { const [y, mo] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; };
const weekday = (iso) => new Intl.DateTimeFormat(loc(), { weekday: "short", timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));
const STATUS_CLASS = { present: "b-approved", missing: "b-pending", absent: "b-rejected", pending: "b-pending", leave: "b-on_leave", mission: "b-on_leave", trip: "b-on_leave", holiday: "b-on_leave", rest: "", rest_worked: "", holiday_worked: "", exempt: "", no_data: "", today: "", on_duty: "b-approved" };

/** "Shift 2 · 09:00–18:00" */
export const shiftText = (sh) => (sh.hoursOnly ? `${t("shift_8")} · ${t("hours", { n: num(sh.need / 60) })} · ${clockText(sh.from)}–${clockText(sh.to)}` : sh.flex ? `${t("pdf_flex_short")} · ${clockText(sh.from)}–${clockText(sh.to)} · ${t("hours", { n: num(sh.hours) })}` : `${t("shift_" + sh.no)} · ${clockText(sh.start)}–${clockText(sh.end)}`) + (sh.ramadan ? ` (${t("ramadan")})` : "");

/** Every day judged in the period was on the Fully flexible shift (no late / early to show). */
export const onlyHours = (s) => !!s.hoursOnlyDays && s.hoursOnlyDays >= s.present && !s.late && !s.early;
/** The month's totals as tiles. */
export function summaryTiles(s, whyHref = null) {
  const tile = (n, l, cls = "") => h("div", { class: `card tile ${cls}` }, h("div", { class: "n" }, n), h("div", { class: "l" }, l));
  const cTxt = s.compliance === null ? "—" : `${num(s.compliance)}%`, cCls = s.compliance !== null && s.compliance < 80 ? "warn" : "";
  // below 100%: the tile opens «Why is my compliance…?» (the reasons and what to do)
  const compliance = whyHref && s.compliance !== null && s.compliance < 100
    ? h("a", { class: `card tile aw-tile ${cCls}`, href: whyHref }, h("div", { class: "n" }, cTxt), h("div", { class: "l" }, t("att_compliance")), h("div", { class: "aw-tap" }, t("att_why_tap")))
    : tile(cTxt, t("att_compliance"), cCls);
  return h("div", { class: "grid tiles att-tiles" },
    compliance,
    tile(`${num(s.onTime)} / ${num(s.workDays)}`, t("att_on_time_days")),
    // Fully flexible all month: «Short hours» (and the month's total) instead of late / left early
    onlyHours(s) ? null : tile(num(s.late), `${t("att_late")} · ${durText(s.lateMin)}`, s.late ? "warn" : ""),
    onlyHours(s) ? null : tile(num(s.early), `${t("att_early")} · ${durText(s.earlyMin)}`, s.early ? "warn" : ""),
    s.short || s.hoursOnlyDays ? tile(num(s.short || 0), `${t("att_short")} · ${durText(s.shortMin || 0)}`, s.short ? "warn" : "") : null,
    tile(num(s.missing), s.repeatedMissing ? `⚠️ ${t("att_missing")} · ${t("att_missing_repeated")}` : t("att_missing"), s.repeatedMissing ? "bad" : s.missing ? "warn" : ""),
    s.corrPending || s.corrApproved || s.corrRejected ? tile(`${num(s.corrApproved)} ✓ · ${num(s.corrRejected)} ✗`, `${t("lt_correction")}${s.corrPending ? ` · ${t("rs_pending")} ${num(s.corrPending)}` : ""}`) : null,
    tile(num(s.absent), t("att_absent"), s.absent ? "bad" : ""),
    tile(num(s.leave), t("att_leave_days")),
    tile(num(s.mission), t("att_mission_days")),
    s.trip ? tile(num(s.trip), t("att_trip_days")) : null,
    s.restWorked ? tile(num(s.restWorked), t("att_rest_worked")) : null,
    tile(s.afterMin ? durText(s.afterMin) : "—", `${t("att_after")} · ${t("att_n_days", { n: num(s.afterDays || 0) })}`),
    s.extraMin ? tile(durText(s.extraMin), t("att_extra")) : null,
    // approved permissions (late / early / break): working time, not a violation — within / over the monthly allowance
    s.permMin ? tile(durText(s.permMin), `${t("pa_tile")}${s.permWithin || s.permOver ? ` · ${t("pa_within_n", { n: durText(s.permWithin) })}${s.permOver ? ` · ${t("pa_over_n", { n: durText(s.permOver) })}` : ""}` : ""}`, "pa-tile") : null,
    tile(num(s.flagged || 0), `⚠️ ${t("att_flagged")}${s.unverified ? ` · ${t("att_unverified")} ${num(s.unverified)}` : ""}`, s.flagged ? "warn" : ""),
    tile(s.worked || s.onSite ? durText(s.worked ?? s.onSite) : "—", t("att_total_hours")),
    tile(s.onSiteDays ? durText(Math.round(s.onSite / s.onSiteDays)) : "—", t("att_avg_on_site")));
}

/** One online check-in on the sheet: time, site (or outside, with the reason), the photo and the place on a map. */
// one online check-in in the day's full list: ⏱/🏁 time, then the place, the manager's decision, 📷 and 🗺
const checkinChip = (c) => h("div", { class: `ci-chip ${c.outside ? "outside" : ""}` }, h("b", null, c.kind === "in" ? "⏱ " : "🏁 ", c.time), " ", checkinPlace(c));

// a date picked on «Why is my compliance…?» (?day=): the sheet opens at that day, highlighted for a moment
function goToDay(date) {
  const el = [...document.querySelectorAll(`.dd-box [data-date="${date}"]`)].find((x) => x.getClientRects().length);
  if (!el) return false;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.remove("aw-flash"); void el.offsetWidth; el.classList.add("aw-flash");
  return true;
}

export async function render(el, _p, { me, query, can }) {
  const empId = Number(query.get("emp")) || (me.employee && me.employee.id);
  if (!empId) { el.append(empty(t("no_profile"))); return; }
  // a period (opened from the attendance report: the report's own from–to, so the figures are the report's) or a month
  const iso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : null);
  const period = iso(query.get("from")) && iso(query.get("to")) && query.get("from") <= query.get("to") ? { from: query.get("from"), to: query.get("to") } : null;
  const month = period ? period.to.slice(0, 7) : /^\d{4}-\d{2}$/.test(query.get("m") || "") ? query.get("m") : todayIso().slice(0, 7);
  const source = currentSource(query);
  const [d, people] = await Promise.all([api.get(`/api/attendance/employee/${empId}?${period ? `from=${period.from}&to=${period.to}` : `month=${month}`}&source=${source}`), api.get("/api/attendance/people")]);
  const own = d.own;
  // the monthly permission allowance: used and remaining this month (when the rule applies to it)
  const usage = period ? null : await api.get(`/api/perm-allowance/usage?month=${month}&employee_id=${empId}`).then((x) => x.usage).catch(() => null);
  // another month / source: the same view (no new Back step), so Back still returns to where this page was opened from
  // the source tabs keep the report's period; the month and person pickers open a month
  const goSrc = (k) => { if (!period) return go(month, empId, k); history.replaceState(history.state, "", `#/attendance?${empId !== (me.employee && me.employee.id) ? `emp=${empId}&` : ""}from=${period.from}&to=${period.to}&source=${k}`); rerender(); };
  const go = (m, e = empId, src = source) => { history.replaceState(history.state, "", `#/attendance?${e !== (me.employee && me.employee.id) ? `emp=${e}&` : ""}m=${m}&source=${src}`); rerender(); };
  const srcTabs = sourceTabs(source, goSrc);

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
  if (d.dataTo) notes.push(h("p", { class: "sub" }, t("att_data_to", { d: dmy(d.dataTo) }), " · ", t("att_shift_now"), ": ", h("b", null, t("shift_" + (d.employee.shift ?? 2)))));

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
    usage && usage.active ? h("section", { class: "card pa-card" }, h("h2", null, t("pa_title")), usageBox(usage, 0)) : null,
    summaryTiles(d.summary, `#/attendance/why?${own ? "" : `emp=${empId}&`}${period ? `from=${period.from}&to=${period.to}` : `m=${month}`}&source=${source}&back=sheet`),
    // the tiles are for this month: a report for a week or another period can show another %
    period
      ? h("div", { class: "note aw-period-note" }, t("att_period_note", { a: dmy(period.from), b: dmy(period.to) }), " ",
          h("button", { class: "btn small", type: "button", onclick: () => go(month) }, t("att_whole_month")))
      : h("p", { class: "sub aw-month-note" }, t("att_month_rate_note", { m: new Intl.DateTimeFormat(loc(), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`)) })),
    h("section", { class: "card", style: { marginTop: "16px" } },
      h("div", { class: "card-head" }, h("h2", null, t("att_days")), h("span", { class: "sub" }, d.days.some((x) => x.shift && x.shift.hoursOnly) && !d.days.some((x) => x.shift && !x.shift.hoursOnly && x.status !== "no_data")
        ? t("att_policy_hours", { n: (() => { const sh = d.days.find((x) => x.shift && x.shift.hoursOnly).shift; return `${Math.floor(sh.need / 60)}:${String(sh.need % 60).padStart(2, "0")}`; })() }) : d.flex && d.days.some((x) => x.shift && x.shift.flex) ? t("att_policy_flex", { a: clockText(d.flex.from), b: clockText(d.flex.to), n: num(d.flex.hours) }) : t("att_policy_note", { n: d.grace ?? 15 }))),
      d.days.length ? dayRows(d.days, { source, own, today: todayIso(), onCorrect: !own && can.edit() ? (x) => hrCorrect(x) : null, check: !own && can.edit() }) : empty()),
    period ? null : reviewBox); // the review is of a month
  const day = query.get("day");
  if (/^\d{4}-\d{2}-\d{2}$/.test(day || "")) { let n = 0; const tryGo = () => { if (!(el.isConnected && goToDay(day)) && ++n < 40) setTimeout(tryGo, 50); }; tryGo(); }
}
