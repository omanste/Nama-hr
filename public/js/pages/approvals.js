import { api } from "../api.js";
import { alertRows } from "../law-settings.js";
import { usageBox } from "../perm-allowance.js";
import { t, nm, getLang } from "../i18n.js";
import { onResize, h, when, amountText, daysText, pageHead, empty, select, field, dmy, toast, errText, todayIso, confirm, viewFile, avatar, balText, showFieldError } from "../ui.js";
import { countryOptions, countryName } from "../countries.js";
import { segField } from "./trip-new.js";
import { compOf, prefText } from "../comp-ui.js";
import { render as rerender, refreshMe } from "../app.js";
import { decide } from "./request.js";
import { newStep } from "../nav.js";
import { flagLabel } from "../checkin.js";

// leaves that ask for a supporting document (Art. 84) — optional, except the medical certificate for sick leave (Art. 47)
const PROOF = new Set(["sick", "bereavement", "marriage", "paternity", "maternity", "hajj", "umrah", "exam", "patient_care"]);

const DAY_MS = 86400000;
const LATE_DAYS = 3; // waiting longer than this: shown in orange and counted on its own
// whole days since it was sent, by the portal's today (the same day the rest of the portal uses)
const ageDays = (since) => (since ? Math.max(0, Math.round((Date.parse(todayIso()) - Date.parse(since.slice(0, 10))) / DAY_MS)) : 0);
const monthOf = (iso) => (iso || "").slice(0, 7);

/** Check-ins outside the work sites: Accepted / Not accepted, one or all of the day (a reason to reject an older one). */
async function askCheckins(items, action) {
  const flagged = items.every((c) => c.flag_status === "open");
  const many = items.length > 1;
  const note = await confirm(t(action === "approve" ? (many ? "ci_all_accept_q" : flagged ? "ci_flag_accept_q" : "approve_q") : many ? "ci_all_reject_q" : flagged ? "ci_flag_reject_q" : "ci_reject_q"),
    { input: t(action === "reject" && !flagged ? "reject_reason" : "ci_flag_comment"), required: action === "reject" && !flagged, okText: t(action === "approve" ? (many ? "ci_accept_all" : flagged ? "ci_flag_accept" : "approve") : many ? "ci_reject_all" : flagged ? "ci_flag_reject" : "reject"), danger: action !== "approve" });
  if (note === null) return;
  const bad = await sendCheckins(items, action, note);
  if (!bad) toast(t("saved"));
  rerender();
}
async function sendCheckins(items, action, note) {
  let bad = 0;
  // a location update during the day has its own address; it sits in the same day row
  for (const c of items) { try { await api.post(`/api/attendance/${c.type === "loc" ? "locations" : "checkins"}/${c.id}/${action}`, { note }); } catch (e) { bad++; toast(errText(e), "bad"); } }
  return bad;
}

const near = (c) => (c.outside && c.nearest ? t("ci_nearest", { name: getLang() === "en" ? c.nearest.name_en || c.nearest.name_ar : c.nearest.name_ar || c.nearest.name_en, km: ((c.distance || 0) / 1000).toFixed(1) }) : "");
function ciEntry(c, pending) {
  const st = c.flag_status && c.flag_status !== "open" ? c.flag_status : c.approval;
  return h("div", { class: "ci-entry" },
    h("div", { class: "grow" },
      h("div", { class: "meta" }, h("b", null, c.type === "loc" ? "📍 " : "", t(c.type === "loc" ? "adl_update_short" : c.kind === "in" ? "ci_check_in" : "ci_check_out"), ` ${c.at.slice(11, 16)}`), near(c) ? ` · ${near(c)}` : "",
        !pending && st ? h("span", { class: `badge ${st === "rejected" ? "b-rejected" : "b-approved"}`, style: { marginInlineStart: "8px" } }, t(st === "rejected" ? "apv_st_rejected" : "apv_st_approved")) : null),
      c.flags && c.flags.length ? h("div", { class: "ci-flag" }, "⚠️ ", c.flags.map(flagLabel).join(getLang() === "ar" ? "، " : ", ")) : null,
      c.reason ? h("div", { dir: "auto" }, "“", c.reason, "”") : null,
      !pending && c.decision_note ? h("div", { class: "meta" }, t("apv_my_note"), ": ", c.decision_note) : null),
    h("div", { class: "row doc-actions" },
      c.photo_file_id ? h("button", { class: "btn small", type: "button", onclick: () => viewFile({ id: c.photo_file_id, name: `${nm(c)} · ${c.at}`, mime: "image/jpeg" }) }, "📷 ", t("ci_photo")) : null,
      c.lat !== null && c.lat !== undefined ? h("a", { class: "btn small", href: `https://maps.google.com/?q=${c.lat},${c.lng}`, target: "_blank", rel: "noopener" }, "🗺 ", t("ci_map")) : null,
      pending ? h("button", { class: "btn small danger", type: "button", onclick: () => askCheckins([c], "reject") }, t(c.flag_status === "open" ? "ci_flag_reject" : "reject")) : null,
      pending ? h("button", { class: "btn small ok", type: "button", onclick: () => askCheckins([c], "approve") }, t(c.flag_status === "open" ? "ci_flag_accept" : "approve")) : null));
}

/** Decided by me: approved / passed on to the next step / rejected / returned, or a compensation step. */
function myStatus(r) {
  const a = r.my_action || "";
  if (a.startsWith("comp_")) return "comp";
  if (["approved_by_head", "approved_to_hr", "approved_first"].includes(a)) return "passed";
  return { approved: "approved", rejected: "rejected", returned: "returned" }[a] || r.status;
}

/** Every item on the page as one row: a request, a compensation decision, or a day of check-ins outside the sites. */
function buildRows({ items, comp, outside, decided, ciDone }) {
  const rows = [];
  for (const r of items) rows.push({ key: `r${r.id}`, src: "req", r, pending: true, status: "pending", type: r.type, emp: r, since: r.created_at, start: r.start_date,
    sick: r.route_reason === "hr_final" && r.type === "sick",
    // extra time and compensation need the approver's choice; sick leave its certificate: those are decided one by one
    bulk: r.type !== "overtime" && !compOf(r) && !(r.type === "sick" && !r.file_count) });
  for (const x of comp) rows.push({ key: `c${x.id}`, src: "comp", r: x, pending: true, status: "pending", type: "comp", emp: x, since: x.decided_at || x.start_date, start: x.start_date, bulk: false });
  const group = (list, pending) => {
    const g = new Map();
    for (const c of list) { const k = `${c.employee_id}|${c.at.slice(0, 10)}`; if (!g.has(k)) g.set(k, []); g.get(k).push(c); }
    for (const [k, cs] of g) {
      const st = pending ? "pending" : cs.some((c) => (c.flag_status === "rejected" || c.approval === "rejected")) ? "rejected" : "approved";
      rows.push({ key: `${pending ? "p" : "d"}${k}`, src: "ci", cs, pending, status: st, type: "checkin", emp: cs[0], since: cs[0].at, start: cs[0].at.slice(0, 10),
        decidedAt: pending ? null : cs.map((c) => c.decided_at || "").sort().pop(), bulk: pending });
    }
  };
  group(outside, true);
  for (const r of decided) rows.push({ key: `d${r.id}`, src: "req", r, pending: false, status: myStatus(r), type: r.type, emp: r, since: r.created_at, start: r.start_date, decidedAt: r.my_at, bulk: false });
  group(ciDone, false);
  return rows;
}

/** Numbers and dates read left to right, also inside Arabic text. */
const ltr = (s) => (s && !/[\u0600-\u06FF]/.test(s) ? h("bdi", { dir: "ltr" }, s) : s);
const typeLabel = (type) => (type === "comp" ? t("apv_type_comp") : type === "checkin" ? t("apv_type_ci") : t("lt_" + type));
const STATUS_BADGE = { pending: "b-pending", approved: "b-approved", passed: "b-approved", rejected: "b-rejected", returned: "b-muted", comp: "b-approved", cancelled: "b-muted" };

function rowWhen(x) {
  if (x.src === "ci") return dmy(x.start);
  return when(x.r);
}
function rowAmount(x) {
  if (x.src === "ci") return t("apv_ci_count", { n: x.cs.length });
  if (x.src === "comp") return x.r.type === "overtime" ? amountText(x.r) : t("comp_trip_basis", { n: (x.r.rest_days || []).length });
  return amountText(x.r);
}

/** Columns sized by their content (one table rule): each column as wide as its widest cell on the screen — the name a
 *  fixed width (it gives way first, down to 120px) — so the status, the dates and the buttons are never cut. When even
 *  that is too wide, the list scrolls sideways inside its box. Phones and narrow boxes use the card layout (CSS). */
const NAME_MIN = 120; // on a really narrow screen the name may shrink to this (it then wraps to two lines, never "…")
/** The columns (a computer): the name as wide as the longest name (avatar, full name, staff number under it); the type,
 *  the date and time with its details, and the status each as wide as their widest value, side by side with no gap;
 *  the room left goes before the action buttons, which stay together at the end. Headings on one line. */
function fitCols(table) {
  if (!table.isConnected || table.clientWidth < 880) { table.style.removeProperty("--apv-cols"); table.classList.remove("apv-wrapname"); return; }
  const mains = [...table.querySelectorAll(".apv-main")];
  if (!mains.length) return;
  table.classList.remove("apv-wrapname");
  table.classList.add("apv-measure"); // every track max-content for a moment, to read each cell's own width
  const cls = [".apv-who", ".apv-type", ".apv-when", ".apv-st", ".apv-actions"];
  const w = cls.map((c) => Math.ceil(Math.max(0, ...mains.map((m) => { const e = m.querySelector(`:scope > ${c}`); return e ? e.getBoundingClientRect().width : 0; }))));
  const head = [...table.querySelectorAll(".apv-thead > .apv-th")].map((e) => Math.ceil(e.getBoundingClientRect().width));
  table.classList.remove("apv-measure");
  const cols = w.map((x, i) => Math.max(x, head[i] || 0));
  const cs = getComputedStyle(mains[0]), gap = parseFloat(cs.columnGap) || 0;
  const fixed = 18 + 12 + gap * 6 + parseFloat(cs.paddingInlineStart) + parseFloat(cs.paddingInlineEnd) + 2; // the tick, the ▾, the gaps, the padding
  const room = table.clientWidth - fixed;
  const sum = cols.reduce((a, b) => a + b, 0);
  if (sum > room) { const give = Math.min(sum - room, cols[0] - NAME_MIN); if (give > 0) { cols[0] -= give; table.classList.add("apv-wrapname"); } }
  table.style.setProperty("--apv-cols", `18px ${cols[0]}px ${cols[1]}px ${cols[2]}px ${cols[3]}px minmax(${cols[4]}px, 1fr) 12px`);
}

/** 18/12 this year, 18/12/2025 another year. */
const shortDay = (d) => (d && d.slice(0, 4) === todayIso().slice(0, 4) ? dmy(d).replace(/[/.-]\d{4}$/, "") : dmy(d));

/** The details under a row (opened by clicking it). */
function rowDetails(x, me, days) {
  if (x.src === "ci") {
    const hr = ["hr", "admin"].includes(me.user.role);
    return h("div", { class: "apv-details" }, x.cs.map((c) => ciEntry(c, x.pending)),
      x.pending && hr ? h("div", { class: "row" }, h("button", { class: "btn small", type: "button", onclick: () => tripFromCheckins(x.cs[0], days(x.cs[0].employee_id)) }, "✈️ ", t("ci_to_trip"))) : null);
  }
  const r = x.r;
  // the date, length, status and decision are in the row's columns; the details add only what the row doesn't show
  if (x.src === "comp") return h("div", { class: "apv-details" }, h("dl", { class: "facts" },
    r.place ? h("div", null, h("dt", null, t("trip_destination")), h("dd", null, r.place)) : null,
    h("div", null, h("dt", null, t("status")), h("dd", null, r.stage === "ceo" ? `${t("comp_st_ceo")} · ${Number(r.proposal.amount).toFixed(3)}` : r.stage === "chair" ? t("comp_st_chair") : t("comp_st_decide"))),
    h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("pref_box")), h("dd", null, prefText(r.pref)))),
    h("p", { class: "sub" }, t("comp_queue_hint")));
  return h("div", { class: "apv-details" },
    h("dl", { class: "facts" },
      ["annual", "emergency", "umrah"].includes(r.type) ? h("div", null, h("dt", null, t("current_balance")), h("dd", null, balText(r.balance))) : null,
      r.type === "trip" ? tripFacts(r) : null,
      compOf(r) ? h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("pref_box")), h("dd", null, prefText(compOf(r).pref))) : null,
      r.reason ? h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("reason")), h("dd", { dir: "auto" }, r.reason)) : null,
      // where the request is now, only when it moved on after my decision (e.g. I approved, it waits for HR)
      !x.pending && r.status !== x.status ? h("div", null, h("dt", null, t("apv_now_status")), h("dd", null, h("span", { class: `badge ${STATUS_BADGE[r.status] || "b-muted"}` }, t("rs_" + r.status)))) : null,
      !x.pending && x.decidedAt ? h("div", null, h("dt", null, t("apv_decided_on")), h("dd", { class: "num" }, `${dmy(x.decidedAt.slice(0, 10))} ${x.decidedAt.slice(11, 16)}`.trim())) : null,
      !x.pending && r.my_comment ? h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("apv_my_note")), h("dd", { dir: "auto" }, r.my_comment)) : null),
    x.pending && r.usage ? usageBox(r.usage, r.minutes, { pending: false }) : null, // the person's monthly permission allowance
    x.pending && x.sick ? h("p", { class: "sub" }, "🩺 ", t("sick_to_verify_hint")) : null);
}

/** The buttons at the end of a row. */
function rowActions(x) {
  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  const open = h("a", { class: "btn small", href: `#/leave/${x.src === "ci" ? "" : x.r.id}`, onclick: (e) => e.stopPropagation() }, t("apv_open"));
  if (x.src === "ci") {
    if (!x.pending) return h("div", { class: "apv-actions" });
    return h("div", { class: "apv-actions" },
      h("button", { class: "btn small ok", type: "button", onclick: stop(() => askCheckins(x.cs, "approve")) }, t(x.cs.length > 1 ? "ci_accept_all" : x.cs[0].flag_status === "open" ? "ci_flag_accept" : "approve")),
      h("button", { class: "btn small danger", type: "button", onclick: stop(() => askCheckins(x.cs, "reject")) }, t(x.cs.length > 1 ? "ci_reject_all" : x.cs[0].flag_status === "open" ? "ci_flag_reject" : "reject")));
  }
  if (x.src === "comp") return h("div", { class: "apv-actions" }, h("a", { class: "btn small primary", href: `#/leave/${x.r.id}`, onclick: (e) => e.stopPropagation() }, "⚖️ ", t("apv_decide_comp")));
  if (!x.pending) return h("div", { class: "apv-actions" }, open);
  const r = x.r, go = (a) => stop(async () => { if (await decide(r.id, a, r)) rerender(); });
  return h("div", { class: "apv-actions" },
    h("button", { class: "btn small ok", type: "button", "data-ap": "approve", onclick: go("approve") }, t("approve")),
    h("button", { class: "btn small danger", type: "button", "data-ap": "reject", onclick: go("reject") }, t("reject")),
    h("button", { class: "btn small", type: "button", "data-ap": "return", title: t("return_req"), "aria-label": t("return_req"), onclick: go("return") }, "↩", h("span", { class: "apv-bl" }, " ", t("return_req"))));
}

/** HR: the person's waiting check-ins outside the work sites (a date range) become one business trip request. */
function tripFromCheckins(c, days) {
  const start = h("input", { type: "date", name: "start", value: days[0] }), end = h("input", { type: "date", name: "end", value: days[days.length - 1] });
  const country = h("select", { name: "country" }, h("option", { value: "" }, t("rc_kind_choose")), countryOptions(getLang()).map(([k, n]) => h("option", { value: k }, n)));
  const city = h("input", { name: "city", maxlength: 100 }), reason = h("textarea", { name: "reason", rows: 2, maxlength: 1000 });
  let outside = null;
  const btns = [["inside", false], ["outside", true]].map(([k, v]) => h("button", { type: "button", "aria-pressed": "false", "data-v": k, onclick: () => pick(v) }, t("trip_" + k)));
  const pick = (v) => { outside = v; for (const b of btns) b.setAttribute("aria-pressed", String((b.dataset.v === "outside") === v)); };
  country.addEventListener("change", () => { if (country.value) pick(country.value !== "OM"); });
  const form = h("form", { class: "form", novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    const miss = [[!country.value, "country"], [!city.value.trim(), "city"], [outside === null, "outside_oman"], [!reason.value.trim(), "reason"]].find(([x]) => x);
    if (miss) { showFieldError(form, miss[1], t("required")); return; }
    try {
      const o = await api.post("/api/trips/from-checkins", { employee_id: c.employee_id, start: start.value, end: end.value, country: country.value, city: city.value.trim(), outside_oman: outside, reason: reason.value.trim() });
      dlg.close(); toast(t("ci_trip_made", { n: o.linked })); location.hash = `#/leave/${o.request.id}`;
    } catch (er) { if (!(er.field && showFieldError(form, er.field, errText(er)))) toast(errText(er), "bad"); }
  } }, h("h2", null, "✈️ ", t("ci_to_trip")), h("p", { class: "sub" }, nm(c), " · ", t("ci_to_trip_hint")),
    h("div", { class: "fields" }, field(t("trip_from"), start, { req: true }), field(t("trip_to"), end, { req: true }), field(t("trip_country"), country, { req: true }), field(t("trip_city"), city, { req: true }),
      segField("outside_oman", t("trip_where"), btns, { req: true }), field(t("trip_purpose"), reason, { full: true, req: true })),
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("ci_to_trip"))));
  const dlg = h("dialog", { class: "dialog" }, form);
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}

function coverSection(cover, me) {
  const mine = cover.items.filter((c) => c.approver_user_id === me.user.id);
  const forOthers = cover.items.filter((c) => c.deputy_user_id === me.user.id);
  const notes = forOthers.map((c) => h("div", { class: "note", style: { marginBottom: "8px" } }, t("covering_for", { name: nm({ name_ar: c.approver_name_ar, name_en: c.approver_name_en }) || c.approver_username }), ` · ${dmy(c.start_date)} – ${dmy(c.end_date)}`));
  if (!cover.candidates) return notes.length ? h("section", { class: "card" }, notes) : null;
  const who = select("deputy", cover.candidates.map((u) => [u.id, nm(u) || u.username]), "");
  const start = h("input", { type: "date", value: todayIso() }), end = h("input", { type: "date", value: todayIso() });
  return h("section", { class: "card" }, h("h2", null, t("cover_title")), h("p", { class: "sub" }, t("cover_hint")),
    notes,
    mine.length ? h("div", { class: "list", style: { marginBottom: "12px" } }, mine.map((c) => h("div", { class: "item" },
      h("div", { class: "grow" }, h("div", { class: "title" }, nm({ name_ar: c.deputy_name_ar, name_en: c.deputy_name_en }) || c.deputy_username), h("div", { class: "meta" }, `${dmy(c.start_date)} – ${dmy(c.end_date)}`)),
      h("button", { class: "btn small danger", type: "button", onclick: async () => { try { await api.del(`/api/cover/${c.id}`); rerender(); } catch (e) { toast(errText(e), "bad"); } } }, t("delete"))))) : null,
    h("form", { class: "fields", onsubmit: async (e) => {
      e.preventDefault();
      try { await api.post("/api/cover", { deputy_user_id: Number(who.value), start: start.value, end: end.value }); toast(t("saved")); rerender(); } catch (er) { toast(errText(er), "bad"); }
    } }, field(t("deputy"), who), field(t("start_date"), start), field(t("end_date"), end),
      h("div", { class: "field", style: { alignSelf: "end" } }, h("button", { class: "btn primary", type: "submit" }, t("add_cover")))));
}

/** A trip on its approval card: where to, inside / outside Oman. */
function tripFacts(r) {
  let x = {}; try { x = JSON.parse(r.details || "{}"); } catch {}
  return h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("trip_destination")), h("dd", null, `${x.city || ""} · ${countryName(x.country, getLang())} · ${t(x.outside_oman ? "trip_outside" : "trip_inside")}`));
}

/** Approve the ticked rows: plain requests and days of check-ins (extra time, compensation and sick leave stay one by one). */
async function bulkApprove(rows) {
  const comment = await confirm(t("apv_bulk_q", { n: rows.length }), { input: t("comment_optional"), okText: t("apv_bulk_ok") });
  if (comment === null) return;
  let ok = 0, bad = 0;
  for (const x of rows) {
    try {
      if (x.src === "ci") { if (await sendCheckins(x.cs, "approve", comment)) bad++; else ok++; }
      else { await api.post(`/api/requests/${x.r.id}/approve`, { comment }); ok++; }
    } catch (e) { bad++; toast(`${nm(x.emp)}: ${errText(e)}`, "bad"); }
  }
  toast(bad ? t("apv_bulk_some", { ok, bad }) : t("apv_bulk_done", { n: ok }), bad ? "bad" : undefined);
  await refreshMe();
  rerender();
}

const SORTS = ["old", "new", "emp", "emp_desc", "start", "start_desc", "status", "status_desc"];
// the column headings that sort the list (a second click turns the order round)
const COL_SORT = { emp: "emp", when: "start", st: "status" };
const TABS = ["pending", "decided", "all"];

export async function render(el, _p, { me, query }) {
  const [{ items }, cover, outside, comp, decided, ciDone] = await Promise.all([api.get("/api/requests?scope=approvals"), api.get("/api/cover"),
    api.get("/api/attendance/checkins/pending").catch(() => ({ items: [] })), api.get("/api/comp/pending").catch(() => ({ items: [] })),
    api.get("/api/requests?scope=decided").catch(() => ({ items: [] })), api.get("/api/attendance/checkins/decided").catch(() => ({ items: [] }))]);
  const rows = buildRows({ items, comp: comp.items, outside: outside.items, decided: decided.items, ciDone: ciDone.items });
  const ciDays = (empId) => [...new Set(outside.items.filter((x) => x.employee_id === empId).map((x) => x.at.slice(0, 10)))].sort();

  // the filters live in the address, so a filtered view can be shared or come back after a refresh
  const q = query || new URLSearchParams();
  const st = { tab: TABS.includes(q.get("tab")) ? q.get("tab") : "pending", q: q.get("q") || "", type: q.get("type") || "", status: q.get("status") || "",
    from: q.get("from") || "", to: q.get("to") || "", sort: SORTS.includes(q.get("sort")) ? q.get("sort") : "", late: q.get("late") === "1" };
  const open = new Set(), picked = new Set();
  const save = () => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(st)) if (v && !(k === "tab" && v === "pending")) p.set(k, v === true ? "1" : v);
    history.replaceState(history.state, "", `#/approvals${p.toString() ? "?" + p : ""}`);
  };

  // statistics: what waits for me now, and what I decided this month
  const month = todayIso().slice(0, 7);
  const pend = rows.filter((x) => x.pending), done = rows.filter((x) => !x.pending && monthOf(x.decidedAt) === month);
  const kpis = [
    ["waiting", pend.length, { tab: "pending", status: "", late: false }, ""],
    ["late", pend.filter((x) => ageDays(x.since) > LATE_DAYS).length, { tab: "pending", status: "", late: true }, "warn"],
    ["approved", done.filter((x) => ["approved", "passed", "comp"].includes(x.status)).length, { tab: "decided", status: "approved", late: false }, "ok"],
    ["rejected", done.filter((x) => x.status === "rejected").length, { tab: "decided", status: "rejected", late: false }, "bad"],
    ["returned", done.filter((x) => x.status === "returned").length, { tab: "decided", status: "returned", late: false }, ""]];
  const kpiBox = h("div", { class: "apv-kpis" }, kpis.map(([k, n, set, tone]) => h("button", { type: "button", class: `apv-kpi ${tone}`, "data-kpi": k,
    onclick: () => { Object.assign(st, set, { type: "", q: "", from: "", to: "" }); syncInputs(); draw(); } },
    h("b", null, String(n)), h("span", null, t("apv_k_" + k)))));

  // tabs
  const tabs = h("div", { class: "seg apv-tabs", role: "tablist" }, TABS.map((k) => h("button", { type: "button", role: "tab", "data-tab": k,
    onclick: () => { if (st.tab !== k) newStep(); st.tab = k; st.late = false; if (k === "pending") st.status = ""; draw(); } }, t("apv_tab_" + k), " ", h("span", { class: "badge", "data-count": k }))));

  // the filter bar
  const search = h("input", { type: "search", placeholder: t("apv_search"), "data-f": "q", value: st.q, oninput: () => { st.q = search.value.trim(); draw(); } });
  const typeSel = h("select", { "data-f": "type", onchange: () => { st.type = typeSel.value; draw(); } });
  const statusSel = h("select", { "data-f": "status", onchange: () => { st.status = statusSel.value; draw(); } },
    h("option", { value: "" }, t("apv_status_all")), ["pending", "approved", "passed", "rejected", "returned"].map((k) => h("option", { value: k }, t("apv_st_" + k))));
  const fromIn = h("input", { type: "date", "data-f": "from", value: st.from, "aria-label": t("apv_from"), onchange: () => { st.from = fromIn.value; draw(); } });
  const toIn = h("input", { type: "date", "data-f": "to", value: st.to, "aria-label": t("apv_to"), onchange: () => { st.to = toIn.value; draw(); } });
  const sortSel = h("select", { "data-f": "sort", onchange: () => { st.sort = sortSel.value; draw(); } }, SORTS.map((k) => h("option", { value: k }, t("apv_sort_" + k))));
  const clear = h("button", { class: "btn small", type: "button", "data-f": "clear", onclick: () => { Object.assign(st, { q: "", type: "", status: "", from: "", to: "", sort: "", late: false }); syncInputs(); draw(); } }, t("apv_clear"));
  const syncInputs = () => { search.value = st.q; fromIn.value = st.from; toIn.value = st.to; };
  // on a phone the filters fold behind one button, so the requests come first
  const more = h("button", { class: "btn small apv-more-btn", type: "button", "data-f": "more", "aria-expanded": "false", onclick: () => { const on = bar.classList.toggle("show"); more.setAttribute("aria-expanded", String(on)); } });
  const bar = h("div", { class: "apv-bar" }, h("div", { class: "apv-search" }, search, more),
    h("label", { class: "apv-f" }, h("span", null, t("apv_type")), typeSel), h("label", { class: "apv-f" }, h("span", null, t("status")), statusSel),
    h("label", { class: "apv-f" }, h("span", null, t("apv_from")), fromIn), h("label", { class: "apv-f" }, h("span", null, t("apv_to")), toIn),
    h("label", { class: "apv-f" }, h("span", null, t("apv_sort")), sortSel), clear);

  // bulk approval
  const bulkBtn = h("button", { class: "btn ok small", type: "button", "data-ap": "bulk", disabled: true, onclick: () => bulkApprove(rows.filter((x) => picked.has(x.key))) });
  const all = h("input", { type: "checkbox", "data-ap": "all", "aria-label": t("apv_select_all"), onchange: () => { for (const x of shown()) if (x.bulk) all.checked ? picked.add(x.key) : picked.delete(x.key); draw(); } });
  const bulkBar = h("div", { class: "apv-bulk" }, h("label", { class: "row" }, all, h("span", null, t("apv_select_all"))), bulkBtn, h("span", { class: "muted small-note" }, t("apv_bulk_hint")));

  const list = h("div", { class: "apv-list", role: "list" });
  // the column headings (they stay on top while the list scrolls; name, date and status sort the list)
  const colHead = (k) => {
    const label = t("apv_col_" + k), sk = COL_SORT[k];
    if (!sk) return h("div", { class: `apv-th apv-th-${k}` }, label);
    return h("button", { type: "button", class: `apv-th apv-th-${k} apv-sort`, "data-sort": k,
      onclick: () => { st.sort = st.sort === sk ? sk + "_desc" : sk; draw(); } }, label, h("span", { class: "apv-arrow", "aria-hidden": "true" }));
  };
  const thead = h("div", { class: "apv-thead", role: "presentation" }, h("span"), ...["emp", "type", "when", "st", "act"].map(colHead), h("span"));
  const table = h("div", { class: "apv-table", "data-lt-wide": "" }, thead, list); // the full page width (one table rule)
  const count = h("p", { class: "muted apv-count" });

  const matches = (x, skipStatus) => {
    if (st.tab === "pending" && !x.pending) return false;
    if (st.tab === "decided" && x.pending) return false;
    if (st.late && !(x.pending && ageDays(x.since) > LATE_DAYS)) return false;
    if (st.type && x.type !== st.type) return false;
    if (!skipStatus && st.status && !(x.status === st.status || (st.status === "approved" && x.status === "comp"))) return false;
    if (st.from && (x.start || "") < st.from) return false;
    if (st.to && (x.start || "") > st.to) return false;
    if (st.q) {
      const s = st.q.toLowerCase(), e = x.emp;
      if (![e.name_ar, e.name_en, e.emp_no].some((v) => String(v || "").toLowerCase().includes(s))) return false;
    }
    return true;
  };
  const sorter = () => {
    const k = st.sort || (st.tab === "decided" ? "new" : "old");
    const at = (x) => (x.pending ? x.since : x.decidedAt) || "";
    const cmp = (f) => (a, b) => (f(a) < f(b) ? -1 : f(a) > f(b) ? 1 : 0);
    const by = { old: cmp(at), emp: (a, b) => nm(a.emp).localeCompare(nm(b.emp), getLang()), start: cmp((x) => x.start || ""),
      status: (a, b) => t("apv_st_" + a.status).localeCompare(t("apv_st_" + b.status), getLang()) };
    if (k === "new") return (a, b) => by.old(b, a);
    if (k.endsWith("_desc")) { const f = by[k.slice(0, -5)]; return (a, b) => f(b, a); }
    return by[k];
  };
  const shown = () => rows.filter((x) => matches(x)).sort(sorter());

  const myName = nm(me.employee || {}) || me.user.username; // the Decision column: everything in «Decided» was decided by me
  const rowEl = (x) => {
    const age = x.pending ? ageDays(x.since) : 0;
    const isOpen = open.has(x.key);
    const toggle = () => { isOpen ? open.delete(x.key) : open.add(x.key); draw(); };
    const tick = x.pending ? h("input", { type: "checkbox", "data-ap": "pick", disabled: !x.bulk, checked: picked.has(x.key), title: x.bulk ? t("apv_select") : t("apv_bulk_no"), "aria-label": t("apv_select"),
      onclick: (e) => e.stopPropagation(), onchange: (e) => { e.target.checked ? picked.add(x.key) : picked.delete(x.key); draw(); } }) : h("span");
    // one Status column: «Pending · waiting 3 days», after the decision «Approved · name · 18/12» (the decision merged in)
    const statusText = x.pending ? (age > 0 ? t("apv_waiting_days", { n: age }) : t("apv_today"))
      : x.decidedAt ? [h("span", { class: "apv-dn" }, myName), h("span", { class: "apv-nw" }, " · ", ltr(shortDay(x.decidedAt.slice(0, 10))))] : "";
    const tags = [
      x.src === "req" && x.pending && PROOF.has(x.r.type) && !x.r.file_count ? h("span", { class: x.r.type === "sick" ? "badge b-rejected" : "badge b-muted" }, t("proof_missing")) : null,
      x.src === "req" && x.pending && x.r.first_approved_by ? h("span", { class: "badge b-approved" }, "✓ ", t("first_approved")) : null,
      x.sick ? h("span", { class: "badge b-pending" }, "🩺 ", t("apv_sick_verify")) : null];
    return h("div", { class: `apv-row${isOpen ? " open" : ""}${x.pending && age > LATE_DAYS ? " late" : ""}`, role: "listitem", "data-row": x.key, "data-src": x.src },
      h("div", { class: "apv-main", tabindex: 0, "aria-expanded": String(isOpen), onclick: toggle, onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } } },
        tick,
        h("div", { class: "apv-who" }, avatar({ ...x.emp, photo_file_id: x.emp.emp_photo || x.emp.photo_file_id }, 28),
          h("div", { class: "grow", title: [nm(x.emp), x.emp.emp_no].filter(Boolean).join(" · ") }, h("div", { class: "title" }, nm(x.emp)), h("div", { class: "meta" }, ltr(x.emp.emp_no || "")))),
        h("div", { class: "apv-type", title: [typeLabel(x.type), ...tags.filter(Boolean).map((b) => b.textContent)].join(" · ") }, h("span", { class: `badge apv-t apv-t-${x.src}` }, typeLabel(x.type)), ...tags.filter(Boolean)),
        h("div", { class: "apv-when", title: [rowWhen(x), rowAmount(x)].filter(Boolean).join(" · ") }, ...String(rowWhen(x) || "").split(" · ").map((p) => h("div", { class: "apv-nw" }, ltr(p))), h("div", { class: "meta" }, ltr(rowAmount(x)))),
        h("div", { class: "apv-st", title: [t("apv_st_" + x.status), x.pending ? statusText : x.decidedAt ? `${myName} · ${dmy(x.decidedAt.slice(0, 10))} ${x.decidedAt.slice(11, 16)}` : ""].filter(Boolean).join(" · ") }, h("span", { class: `badge ${STATUS_BADGE[x.status] || "b-muted"}` }, t("apv_st_" + x.status)),
          statusText ? h("div", { class: `meta apv-stm${x.pending && age > LATE_DAYS ? " apv-late" : ""}`, title: x.decidedAt ? `${myName} · ${dmy(x.decidedAt.slice(0, 10))} ${x.decidedAt.slice(11, 16)}`.trim() : null }, statusText) : null),
        rowActions(x),
        h("span", { class: "apv-chev", "aria-hidden": "true" }, "▾")),
      isOpen ? rowDetails(x, me, ciDays) : null);
  };

  const draw = () => {
    save();
    for (const b of tabs.querySelectorAll("[data-tab]")) b.setAttribute("aria-pressed", String(b.dataset.tab === st.tab));
    for (const s of tabs.querySelectorAll("[data-count]")) s.textContent = rows.filter((x) => s.dataset.count === "all" || (s.dataset.count === "pending") === x.pending).length;
    for (const b of kpiBox.querySelectorAll("[data-kpi]")) {
      const k = b.dataset.kpi;
      b.setAttribute("aria-pressed", String(k === "late" ? st.late : k === "waiting" ? st.tab === "pending" && !st.late && !st.status : st.tab === "decided" && st.status === k));
    }
    // the type list: only the types there are in this tab
    const types = [...new Set(rows.filter((x) => (st.tab === "all" || (st.tab === "pending") === x.pending)).map((x) => x.type))];
    if (st.type && !types.includes(st.type)) types.push(st.type);
    typeSel.replaceChildren(h("option", { value: "" }, t("apv_type_all")), ...types.map((k) => [k, typeLabel(k)]).sort((a, b) => a[1].localeCompare(b[1], getLang())).map(([k, n]) => h("option", { value: k }, n)));
    typeSel.value = st.type; statusSel.value = st.status; sortSel.value = st.sort || (st.tab === "decided" ? "new" : "old");
    statusSel.closest(".apv-f").hidden = st.tab === "pending";
    const vis = shown();
    for (const k of [...picked]) if (!vis.some((x) => x.key === k && x.bulk)) picked.delete(k);
    bulkBtn.disabled = !picked.size; bulkBtn.textContent = t("apv_bulk", { n: picked.size });
    const can = vis.filter((x) => x.bulk);
    all.checked = !!can.length && can.every((x) => picked.has(x.key)); all.disabled = !can.length;
    bulkBar.hidden = st.tab === "decided" || !rows.some((x) => x.pending && x.bulk);
    count.textContent = t("apv_count", { n: vis.length });
    const active = [st.type, st.status, st.from, st.to, st.sort].filter(Boolean).length;
    more.textContent = `⚙ ${t("apv_filters")}${active ? ` (${active})` : ""}`;
    for (const b of thead.querySelectorAll("[data-sort]")) {
      const sk = COL_SORT[b.dataset.sort], dir = st.sort === sk ? "ascending" : st.sort === sk + "_desc" ? "descending" : "none";
      b.setAttribute("aria-sort", dir); b.querySelector(".apv-arrow").textContent = dir === "ascending" ? " ▲" : dir === "descending" ? " ▼" : "";
    }
    thead.hidden = !vis.length;
    list.replaceChildren(...(vis.length ? vis.map(rowEl) : [empty(st.tab === "pending" && !st.q && !st.type && !st.late ? t("no_approvals") : t("apv_none_match"))]));
    fitCols(table);
  };
  onResize(table, () => fitCols(table));
  // the portal font arrives after the first drawing (and is wider): measure again then
  if (document.fonts) { document.fonts.ready.then(() => fitCols(table)); document.fonts.addEventListener("loadingdone", () => fitCols(table)); }

  // laws & regulations alerts waiting for me (legal advisor → HR → CEO; Admin for a system update)
  const law = me && me.law && me.law.mine ? await api.get("/api/law/alerts?mine=1").catch(() => null) : null;
  el.append(pageHead(t("nav_approvals")),
    law && law.alerts.length ? h("section", { class: "card", "data-apv": "law" }, h("h2", null, "⚖️ ", t("law_title")), h("p", { class: "sub" }, t("law_apv_hint")), alertRows(law.alerts)) : null,
    kpiBox,
    h("section", { class: "card apv-card" }, h("div", { class: "apv-head" }, tabs, count), bar, bulkBar, table),
    coverSection(cover, me));
  draw();
}
