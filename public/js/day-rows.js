// A month of attendance, one line per day (a person's month and My attendance): Date | Check-in | Expected check-out |
// Check-out | Hours | Late | Left early | After hours | Status | Note. Each time is followed by small icons only —
// 📱/👆 where it came from (Combined), 📍 the place (name, inside / outside, distance in a tooltip), 📷 the photo and 🗺️
// the map (both in a small pop-up), ⚠️ when the check-in was flagged. Phones get a compact card per day.
import { t, getLang, tx, nm } from "./i18n.js";
import { h, clockText, durText, dmy, viewFile, num } from "./ui.js";
import { flagLabel } from "./checkin.js";
import { srcIcon } from "./att-source.js";

const loc = () => (getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB");
export const weekday = (iso) => new Intl.DateTimeFormat(loc(), { weekday: "short", timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));
export const STATUS_CLASS = { present: "b-approved", missing: "b-pending", absent: "b-rejected", pending: "b-pending", leave: "b-on_leave", mission: "b-on_leave", holiday: "b-on_leave", rest: "", rest_worked: "", holiday_worked: "", exempt: "", no_data: "", today: "", on_duty: "b-approved" };
/** Days with nothing to time: one short row with the status only. */
export const QUIET = ["rest", "holiday", "no_data", "today", "leave", "mission", "remote"];
export const statusOf = (x) => (x.status === "present" && x.short ? `${t("as_short")} · ${durText(x.short)}` : x.status === "leave" ? t("lt_" + x.leave) : x.status === "missing" ? t(x.missing === "in" ? "as_missing_in" : "as_missing_out") : t("as_" + x.status));
const siteName = (c) => { const s = c.site || { name_ar: c.site_ar, name_en: c.site_en }; return (getLang() === "en" ? s.name_en || s.name_ar : s.name_ar || s.name_en) || ""; };

/** The small map window: the place on a map, and a link to open it in Google Maps. */
export function mapPopup(c) {
  const url = `https://maps.google.com/maps?q=${c.lat},${c.lng}&z=16&output=embed`;
  const dlg = h("dialog", { class: "dialog map-pop" },
    h("div", { class: "viewer-head" }, h("b", null, "🗺️ ", c.time || ""), h("button", { class: "btn small", type: "button", "aria-label": t("close"), onclick: () => dlg.close() }, "✕")),
    h("iframe", { src: url, title: t("ci_map"), loading: "lazy", referrerpolicy: "no-referrer", class: "map-frame" }),
    h("p", { class: "sub" }, c.accuracy ? `±${c.accuracy} m · ` : "", h("a", { href: `https://maps.google.com/?q=${c.lat},${c.lng}`, target: "_blank", rel: "noopener" }, t("ci_map"))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}

/** The icons after a time: source, 📍 (tooltip), 📷, 🗺️, ⚠️. `src` is fingerprint / online / correction. */
export function icons(c, src, combined) {
  const out = [];
  if (combined) out.push(srcIcon(src));
  if (!c) return out;
  const km = ((c.flags || []).find((f) => f.code === "outside") || {}).km;
  const away = c.distance ? `${c.distance} m` : km !== null && km !== undefined ? `${km} km` : "";
  const where = c.outside ? `${t("ol_outside")}${away ? ` · ${away}` : ""}${c.reason ? ` — ${c.reason}` : ""}` : `${siteName(c)}${siteName(c) ? " · " : ""}${t("ol_inside")}`;
  const tip = (b, text) => { b.title = text; b.setAttribute("aria-label", text); return b; };
  if (c.lat !== null && c.lat !== undefined || c.outside || c.site_ar || c.site_en) out.push(tip(h("button", { type: "button", class: `ico${c.outside ? " bad" : ""}`, onclick: (e) => { e.currentTarget.classList.toggle("tip-on"); } }, "📍", h("span", { class: "tip" }, where)), where));
  if (c.photo_file_id) out.push(tip(h("button", { type: "button", class: "ico", onclick: () => viewFile({ id: c.photo_file_id, name: `${t("ci_photo")} · ${c.time || ""}`, mime: "image/jpeg" }) }, "📷"), t("ci_photo")));
  if (c.lat !== null && c.lat !== undefined) out.push(tip(h("button", { type: "button", class: "ico", onclick: () => mapPopup(c) }, "🗺️"), t("ci_map")));
  if (c.flags && c.flags.length) out.push(tip(h("span", { class: "ico warn" }, "⚠️"), c.flags.map(flagLabel).join(" · ") + (c.flag_status ? ` (${t("ci_flag_" + c.flag_status)})` : "")));
  if (c.approval && c.approval !== "approved") out.push(tip(h("span", { class: "ico warn" }, c.approval === "pending" ? "⏳" : "✖"), t("ci_appr_" + c.approval)));
  return out;
}
/** The online check-in behind a shown time (or this kind's own, when it is waiting / refused). */
function checkinAt(x, kind, min) {
  const cis = (x.checkins || []).filter((c) => c.kind === kind);
  const c = kind === "in" ? cis[0] : cis[cis.length - 1];
  const counts = (k) => k.approval !== "pending" && k.approval !== "rejected";
  if (min !== null && min !== undefined) return cis.find((k) => k.time === clockText(min) && counts(k)) || null;
  return c && c.approval && c.approval !== "approved" ? c : null;
}

/** The day's path: check-in → each "Update location" → check-out, with the place, the time, how long there,
 * in the office / outside / external task, the reason and the map. Shown in a small window from the day's 🧭 chip. */
const ST_ICON = { office: "🏢", outside: "🚶", task: "🧳" };
const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export function timelineSteps(x, nowMin = null) {
  const steps = [...(x.checkins || []).map((c) => ({ ...c, step: c.kind, status: c.outside ? "outside" : "office" })), ...(x.locations || []).map((l) => ({ ...l, step: "loc" }))]
    .sort((a, b) => (a.time === b.time ? (a.step === "in" ? -1 : b.step === "in" ? 1 : a.step === "out" ? 1 : -1) : a.time < b.time ? -1 : 1));
  // how long there: up to the next step (the last one, while still checked in today: up to now)
  steps.forEach((st, i) => {
    if (st.step === "out") return;
    const next = steps[i + 1];
    const end = next ? toMin(next.time) : nowMin;
    if (end !== null && end !== undefined && end >= toMin(st.time)) st.dur = end - toMin(st.time);
    if (!next) st.open = true;
  });
  return steps;
}
/** "±25 م · على بعد 180 م من المكتب الرئيسي": the reading's accuracy and the distance to the nearest work site. */
const nearName = (st) => (getLang() === "ar" ? st.near_ar || st.near_en : st.near_en || st.near_ar) || "";
/** Why a reading counted as it did (HR / Admin): inside the radius; within radius + accuracy (up to 100 m); or how far beyond. */
const MARGIN_CAP = 100;
const verdict = (st) => {
  if (st.distance === null || st.distance === undefined || !st.radius) return t("adl_chk_nosite");
  const m = Math.min(Number(st.accuracy) || 0, MARGIN_CAP);
  if (st.distance <= st.radius) return t("adl_chk_inside");
  if (st.distance <= st.radius + m) return t("adl_chk_approx", { r: num(st.radius), m: num(m) });
  return t("adl_chk_outside", { n: num(st.distance - st.radius - m), r: num(st.radius), m: num(m) });
};
const has = (v) => v !== null && v !== undefined;
const actionText = (st) => t(st.step === "in" ? "ci_check_in" : st.step === "out" ? "ci_check_out" : "adl_update_short");
const statusKey = (st) => (st.step === "out" ? (st.outside ? "outside" : "office") : st.status);
const statusText = (st) => t(st.approx ? "adl_st_office_approx" : "adl_st_" + statusKey(st));
const placeOf = (st, check) => (statusKey(st) === "task" ? t("adl_st_task") : siteName(st) || (statusKey(st) === "office" ? nearName(st) || t("adl_st_office") : "—"));
const noteOf = (st) => [st.reason ? `“${st.reason}”` : null, st.extra_type ? `🕘 ${t("adl_type_" + st.extra_type)}${st.extra_note ? ` — “${st.extra_note}”` : ""}` : null].filter(Boolean).join(" · ");
/** The same path as plain text, for the Excel and PDF files: one object per event (HR / Admin also distance, radius, accuracy). */
export function pathText(x, { check = false } = {}) {
  return timelineSteps(x, null).map((st) => ({ time: st.time, action: actionText(st), status: statusText(st) + (st.approval && st.approval !== "approved" ? ` · ${t("ci_appr_" + st.approval)}` : ""),
    place: placeOf(st, check), distance: check && has(st.distance) ? `${t("adl_chk_dist")}: ${num(st.distance)}` : "", radius: check && has(st.radius) ? `${t("adl_chk_radius")}: ${num(st.radius)}` : "",
    accuracy: check && has(st.accuracy) ? `${t("adl_chk_acc")}: ±${num(st.accuracy)}` : "", dur: st.dur !== undefined ? durText(st.dur) : "", note: [noteOf(st), check && has(st.lat) ? `${t("adl_chk_why")}: ${verdict(st)}` : ""].filter(Boolean).join(" · ") }));
}
/** The day's path as one table, one line per event: Time · Action · Status · Place · (HR / Admin: Distance · Radius ·
 * Accuracy) · Duration · Reason / note · Map. HR / Admin also see why each reading counted as it did. */
export function pathTable(x, { check = false, nowMin = null } = {}) {
  const steps = timelineSteps(x, nowMin);
  const action = (st) => [st.step === "in" ? "⏱ " : st.step === "out" ? "🏁 " : `${ST_ICON[st.status] || "📍"} `, actionText(st)];
  const place = (st) => placeOf(st, check);
  const head = ["adl_chk_time", "adl_chk_what", "status", "adl_place", ...(check ? ["adl_chk_dist", "adl_chk_radius", "adl_chk_acc"] : []), "adl_dur", "adl_note", "ci_map"];
  return h("div", { class: "table-wrap keep-table tl-path-wrap" }, h("table", { class: `tl-path${check ? " hr" : ""}` },
    h("thead", null, h("tr", null, head.map((k, i) => h("th", { class: i === 0 || (check && i >= 4 && i <= 6) || k === "adl_dur" || k === "ci_map" ? "c" : null, title: t(k) }, k === "ci_map" ? "🗺️" : t(k))))),
    h("tbody", null, steps.map((st) => {
      const k = statusKey(st), pl = place(st);
      const note = noteOf(st);
      return h("tr", { class: `tl-row tl-${st.step} tl-${k}` },
        h("td", { class: "c num" }, h("b", null, st.time)),
        h("td", { class: "tl-act" }, action(st)),
        h("td", null, h("span", { class: `badge ${k === "office" ? "b-approved" : k === "task" ? "b-on_leave" : "b-pending"}` }, statusText(st)),
          st.approval && st.approval !== "approved" ? h("span", { class: `badge ${st.approval === "pending" ? "b-pending" : "b-rejected"}` }, t("ci_appr_" + st.approval)) : null),
        h("td", { class: "tl-place", title: pl }, h("div", { class: "tl-cut" }, pl)),
        check ? [h("td", { class: "c num" }, has(st.distance) ? num(st.distance) : "—"), h("td", { class: "c num" }, has(st.radius) ? num(st.radius) : "—"), h("td", { class: "c num" }, has(st.accuracy) ? `±${num(st.accuracy)}` : "—")] : null,
        h("td", { class: "c num" }, st.dur !== undefined ? (st.open ? t("adl_for_now", { d: durText(st.dur) }) : durText(st.dur)) : "—"),
        h("td", { class: "tl-note", dir: "auto", title: [note, check && has(st.lat) ? `${t("adl_chk_why")}: ${verdict(st)}` : ""].filter(Boolean).join("\n") }, h("div", { class: "tl-cut" }, note || (check ? "" : "—")),
          check && has(st.lat) ? h("small", { class: "tl-why tl-cut" }, `${t("adl_chk_why")}: ${verdict(st)}`) : null),
        h("td", { class: "c" }, has(st.lat) ? h("button", { type: "button", class: "btn small tl-map", title: t("ci_map"), onclick: () => mapPopup(st) }, "🗺️") : "—"));
    }))),
    check ? h("p", { class: "sub" }, t("adl_chk_note")) : null);
}
export const nowMinFor = (date) => (date === new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10) ? (() => { const d = new Date(Date.now() + 4 * 3600e3); return d.getUTCHours() * 60 + d.getUTCMinutes(); })() : null);
export function timelineDialog(x, { check = false } = {}) {
  const dlg = h("dialog", { class: "dialog tl-dialog" },
    h("div", { class: "viewer-head" }, h("b", null, "🧭 ", t("adl_timeline"), " · ", dmy(x.date)), h("button", { class: "btn small", type: "button", "aria-label": t("close"), onclick: () => dlg.close() }, "✕")),
    pathTable(x, { check, nowMin: nowMinFor(x.date) }));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}

/** The day's chips: requests (external task, permissions, corrections), time away, the break taken, the holiday. */
const back7 = (today) => { const d = new Date(today + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 7); return d.toISOString().slice(0, 10); };
function notes(x, { own, today, onCorrect, check = false }) {
  const chips = x.requests.filter((r) => r.type !== "comp_day").map((r) => h("a", { class: "chip", href: `#/leave/${r.id}` }, t("lt_" + r.type),
    r.type === "overtime" && r.minutes ? ` ${durText(r.minutes)}` : "", r.status === "pending" ? ` · ${t("rs_pending")}` : ""));
  if (x.holiday) chips.push(h("span", { class: "chip" }, tx(x.holiday)));
  // the day's path (location updates during the day, a late check-out's reason): 🧭 opens the timeline
  const lateOut = (x.checkins || []).find((c) => c.extra_type);
  // HR / Admin also open it for a day with only check-ins, to see the location check
  const located = check && (x.checkins || []).some((c) => c.lat !== null && c.lat !== undefined);
  if ((x.locations && x.locations.length) || lateOut || located) chips.push(h("button", { class: "chip act tl-chip", type: "button", onclick: () => timelineDialog(x, { check }) }, "🧭 ", t("adl_timeline"),
    x.locations && x.locations.length ? ` · ${x.locations.length}` : "", (x.locations || []).some((l) => l.status === "outside") ? " 🚶" : ""));
  if (lateOut) chips.push(h("span", { class: "chip", title: lateOut.extra_note || "" }, "🕘 ", t("adl_type_" + lateOut.extra_type)));
  // approved permission time is working time: "Late — with permission" / "Left early — with permission" (not a violation)
  if (x.latePerm) chips.push(h("span", { class: "chip ok perm-ok", "data-k": "late", title: x.permCredit ? t("att_perm_credit", { d: durText(x.permCredit) }) : null }, "✓ ", t("att_late_perm"), " ", durText(x.latePerm)));
  if (x.earlyPerm) chips.push(h("span", { class: "chip ok perm-ok", "data-k": "early", title: x.permCredit ? t("att_perm_credit", { d: durText(x.permCredit) }) : null }, "✓ ", t("att_early_perm"), " ", durText(x.earlyPerm)));
  if (x.away) chips.push(h("span", { class: "chip bad", title: t("att_away_unapproved", { d: durText(x.away) }) }, "⚠️ ", durText(x.away)));
  if (x.nursing) chips.push(h("span", { class: "chip", title: t("f_nursing_hint") }, "🍼 ", t("att_nursing")));
  if (x.breakTaken) chips.push(h("span", { class: "chip", title: t("att_break_taken", { from: x.breakTaken.from, to: x.breakTaken.to || "…", d: durText(x.breakTaken.minutes || 0) }) }, "☕ ", durText(x.breakTaken.minutes || 0)));
  // corrections: approved (by whom), rejected; a day the system closed at 23:59
  if (x.corrected) { const b = x.corrected.by || {}, name = (getLang() === "ar" ? b.ar || b.en : b.en || b.ar) || "";
    chips.push(h("span", { class: "chip ok" }, "✓ ", t(x.corrected.hr ? "corr_done_hr" : "corr_done_by", { name }))); }
  if (x.correctionRejected) chips.push(h("a", { class: "chip bad", href: `#/leave/${x.correctionRejected}` }, "✗ ", t("corr_rejected")));
  if (x.autoClosed) chips.push(h("span", { class: "chip bad", title: t("att_auto_closed_hint") }, "🌙 ", t("att_auto_closed")));
  // staff ask for a correction up to 7 days back; older days: HR
  if (own && !x.info && x.date <= today && !x.correctionPending && (x.status === "missing" || x.status === "absent"))
    chips.push(x.date >= back7(today) ? h("a", { class: "chip act", href: `#/attendance/correction?date=${x.date}` }, t("att_ask_correction")) : h("span", { class: "chip", title: t("corr_too_old") }, t("corr_ask_hr")));
  // HR / Admin correct directly (logged with the reason)
  if (onCorrect && !x.info && x.date <= today && !QUIET.includes(x.status)) chips.push(h("button", { class: "chip act", type: "button", onclick: () => onCorrect(x) }, "✎ ", t("corr_hr_btn")));
  return chips;
}

/** The table (desktop and laptop) and the cards (phones); CSS shows one of them. */
export function dayRows(days, { source = "online", own = false, today, onCorrect = null, check = false }) {
  const combined = source === "combined";
  const time = (x, kind) => {
    const min = kind === "in" ? x.in : x.out, c = checkinAt(x, kind, min);
    const shown = min !== null && min !== undefined ? clockText(min) : c ? c.time : null;
    if (!shown) return null;
    return [h("b", { class: "tm" }, shown), ...icons(c, kind === "in" ? x.inSrc : x.outSrc, combined)];
  };
  const dash = (quiet) => (quiet ? "" : "—");
  const num = (v, cls, quiet) => (v ? h("span", { class: cls }, durText(v)) : dash(quiet));
  const list = days.filter((x) => x.status !== "no_data" || x.date <= today);
  const table = h("div", { class: "table-wrap dd-wrap" }, h("table", { class: "dd" },
    h("colgroup", null, [10, 15, 9, 15, 7, 7, 7, 7, 11, 12].map((w) => h("col", { style: `width:${w}%` }))),
    h("thead", null, h("tr", null, [t("date"), t("att_in"), t("att_expected_out"), t("att_out"), t("pdf_hours"), t("att_late"), t("att_early"), t("att_after"), t("status"), t("dd_note")]
      .map((k, i) => h("th", { class: i >= 1 && i <= 7 ? "c" : null }, k)))),
    h("tbody", null, list.map((x) => {
      const quiet = QUIET.includes(x.status);
      const inn = time(x, "in"), out = time(x, "out");
      return h("tr", { class: quiet ? "q" : null, "data-date": x.date },
        h("td", { class: "dt" }, h("b", null, dmy(x.date).slice(0, 5)), " ", h("span", { class: "muted" }, weekday(x.date))),
        h("td", { class: "c tmc" }, inn || dash(quiet)),
        h("td", { class: "c" }, !quiet && x.expectedOut !== null && x.expectedOut !== undefined ? clockText(x.expectedOut) : ""),
        h("td", { class: "c tmc" }, out || dash(quiet)),
        h("td", { class: "c" }, x.worked || x.onSite ? durText(x.worked ?? x.onSite) : dash(quiet)),
        h("td", { class: "c" }, num(x.late, "bad-text", quiet)), h("td", { class: "c" }, num(x.early, "bad-text", quiet)), h("td", { class: "c" }, num(x.after, "good-text", quiet)),
        h("td", { class: "st" }, h("span", { class: `badge ${x.short ? "b-pending" : STATUS_CLASS[x.status] || ""}` }, statusOf(x))),
        h("td", { class: "nt" }, notes(x, { own, today, onCorrect, check })));
    }))));
  const cards = h("div", { class: "dd-cards" }, list.map((x) => {
    const quiet = QUIET.includes(x.status), inn = time(x, "in"), out = time(x, "out");
    return h("div", { class: `dd-card${quiet ? " q" : ""}`, "data-date": x.date },
      h("div", { class: "dd-top" }, h("b", null, dmy(x.date).slice(0, 5)), h("span", { class: "muted" }, weekday(x.date)), h("span", { class: `badge ${x.short ? "b-pending" : STATUS_CLASS[x.status] || ""}` }, statusOf(x))),
      quiet ? null : h("div", { class: "dd-times" },
        h("span", null, h("small", null, t("att_in")), " ", inn || "—"), h("span", null, h("small", null, t("att_out")), " ", out || "—"),
        x.worked || x.onSite ? h("span", null, h("small", null, t("pdf_hours")), " ", durText(x.worked ?? x.onSite)) : null),
      !quiet && (x.late || x.early || x.after || x.short) ? h("div", { class: "dd-times" }, x.short ? h("span", { class: "bad-text" }, `${t("att_short")} ${durText(x.short)}`) : null, x.late ? h("span", { class: "bad-text" }, `${t("att_late")} ${durText(x.late)}`) : null,
        x.early ? h("span", { class: "bad-text" }, `${t("att_early")} ${durText(x.early)}`) : null, x.after ? h("span", { class: "good-text" }, `${t("att_after")} ${durText(x.after)}`) : null) : null,
      notes(x, { own, today, onCorrect, check }).length ? h("div", { class: "dd-notes" }, notes(x, { own, today, onCorrect, check })) : null);
  }));
  return h("div", { class: "dd-box" }, table, cards);
}
