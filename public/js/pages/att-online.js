// Online check-in log: who checked in and out from the portal, when and where — one line per person per day (the first
// check-in and the last check-out), with the place, the manager's decision for outside the work sites, the photo and the map.
import { keepQuery, keepFilters, qget } from "../nav.js";
import { api } from "../api.js";
import { t, nm } from "../i18n.js";
import { h, clear, select, field, pageHead, empty, num, dmy, todayIso, errText, durText, toast, onResize } from "../ui.js";
import { checkinPlace, flagLabel } from "../checkin.js";
import { letterPage, logoData, makePdf, measurePage } from "../att-pdf.js";
import { saveXlsx } from "../xlsx-out.js";
import { pdfPreview } from "../pdf-preview.js";
import { icons, timelineDialog, pathTable, pathText, nowMinFor } from "../day-rows.js";

/** The export's columns, Status last: [label, value(row)]. Names in the screen's language. */
const nameOf = (e) => (document.documentElement.lang === "en" ? e.name_en || e.name_ar : e.name_ar || e.name_en) || "";
const locText = (c) => (!c ? "" : c.outside ? `${t("ol_outside")}${c.distance ? ` · ${num(c.distance)} m` : (c.flags || []).some((f) => f.code === "outside" && f.km) ? ` · ${(c.flags.find((f) => f.code === "outside")).km} km` : ""}`
  : `${t("ol_inside")}${c.site && (c.site.name_en || c.site.name_ar) ? ` · ${document.documentElement.lang === "en" ? c.site.name_en || c.site.name_ar : c.site.name_ar || c.site.name_en}` : ""}`);
const methodText = (c) => { if (!c) return ""; const k = c.checks || {}; return [k.faceid || c.verified ? t("ol_m_faceid") : "", k.photo || c.photo_file_id ? t("ol_m_photo") : ""].filter(Boolean).join(" + ") || "—"; };
const flagText = (c) => (c && c.flags && c.flags.length ? c.flags.map(flagLabel).join(", ") : "");
const decisionText = (c) => (!c ? "" : c.flags && c.flags.length && c.flag_status ? t("ci_flag_" + c.flag_status) : c.approval ? t("ci_appr_" + c.approval) : "");
const statusText = (x) => { const cs = [x.in, x.out].filter(Boolean);
  if (cs.some((c) => c.approval === "rejected" || c.flag_status === "rejected")) return t("ol_st_rejected");
  if (cs.some((c) => c.approval === "pending" || c.flag_status === "open")) return t("ol_st_waiting");
  return x.in && x.out ? t("ol_st_ok") : t("ol_st_incomplete"); };
// the last "Update location" of the day: the site (approximate), outside (how far) or an external task, and its time
const kmText = (m) => (m === null || m === undefined ? "" : m >= 1000 ? `${num(Math.round(m / 100) / 10)} ${document.documentElement.lang === "en" ? "km" : "كم"}` : `${num(m)} ${document.documentElement.lang === "en" ? "m" : "م"}`);
const lastPlace = (l) => { if (!l) return ""; const L = document.documentElement.lang === "en" ? "en" : "ar";
  const site = l.site ? (L === "en" ? l.site.name_en || l.site.name_ar : l.site.name_ar || l.site.name_en) : "";
  const p = l.status === "office" ? `${site || t("adl_st_office")}${l.approx ? ` (${t("adl_approx_word")})` : ""}` : l.status === "task" ? t("adl_st_task") : [t("ol_outside_short"), kmText(l.distance)].filter(Boolean).join(" · ");
  return `${p} · ${l.time}`; };
const lastText = (x) => (x.last ? `${lastPlace(x.last)}${x.loc_count > 1 ? ` (${t("ol_updates", { n: num(x.loc_count) })})` : ""}` : "—");
const both = (x, f) => [x.in && f(x.in), x.out && f(x.out)].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" / ");
const dept = (e) => (document.documentElement.lang === "en" ? e.dept_en || e.dept_ar : e.dept_ar || e.dept_en) || "—";

const weekday = (iso) => new Intl.DateTimeFormat(document.documentElement.lang === "en" ? "en-GB" : "ar-OM", { weekday: "short", timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));

export async function render(el, _p, { me, can, query }) {
  document.getElementById("main")?.classList.add("page-wide"); // the full screen width on desktop: each day on one line
  if (!["hr", "admin", "ceo", "chairman", "consultant", "accounts"].includes(me.user.role) && !me.isApprover && !me.hasTeam) throw { status: 403 };
  const today = todayIso();
  const [depts, people] = await Promise.all([can.viewAll() ? api.get("/api/departments").then((r) => r.items) : [], api.get("/api/attendance/people").then((r) => r.items).catch(() => [])]);
  const from = h("input", { type: "date", value: query.get("from") || today.slice(0, 8) + "01" }), to = h("input", { type: "date", value: query.get("to") || today });
  const dept = depts.length ? select("dept", [["", t("all")], ...depts.map((d) => [d.id, nm(d)])], query.get("dept") || "") : null;
  const emp = select("emp", [["", t("all")], ...people.map((p) => [p.id, `${nm(p)} · ${p.emp_no}`])], query.get("emp") || "");
  const flag = select("flag", [["", t("ol_flag_all")], ["flagged", t("ol_flag_flagged")], ["unverified", t("ol_flag_unverified")]], query.get("flag") || "");
  const out = h("div");
  const qsOf = (f = from.value, tt = to.value, fl = flag.value) => { const q = new URLSearchParams({ from: f, to: tt, path: "1" }); if (dept && dept.value) q.set("dept", dept.value); if (emp.value) q.set("emp", emp.value); if (fl) q.set("flag", fl); return q; };
  const fileBase = (f, tt) => `nama-online-checkin-log-${f}-${tt}`;
  // the files take what the filters select: the period, department, employee and alerts (a manager only ever gets their team)
  const filterOf = (f = from.value, tt = to.value, fl = flag.value) => ({ from: f, to: tt, one: !!emp.value,
    dept: dept && dept.value ? dept.selectedOptions[0].textContent : t("all"), emp: emp.value ? emp.selectedOptions[0].textContent : t("all"),
    flag: [...flag.options].find((o) => o.value === fl)?.textContent || t("ol_flag_all") });
  const fileData = async (f, tt, fl) => { const q = qsOf(f, tt, fl); if (f === tt && !emp.value && !fl) q.set("roster", "1"); return report(await api.get(`/api/attendance/checkins?${q}`), filterOf(f, tt, fl), today); };
  const xlsBtn = h("button", { class: "btn", type: "button", onclick: async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { const R = await fileData(from.value, to.value, flag.value); await saveXlsx(logSheets(R, can.edit()), `${fileBase(R.from, R.to)}.xlsx`); }
    catch (x) { toast(errText(x), "bad"); } finally { b.disabled = false; }
  } }, "⬇ ", t("ol_export_xlsx"));
  const pdfBtn = h("button", { class: "btn primary", type: "button", onclick: () => {
    const pf = h("input", { type: "date", value: from.value }), pt = h("input", { type: "date", value: to.value });
    const pfl = select("flag", [...flag.options].map((o) => [o.value, o.textContent]), flag.value);
    pdfPreview({ title: t("nav_att_online"), options: [{ label: t("holiday_from"), control: pf }, { label: t("holiday_to"), control: pt }, { label: t("ol_flag_filter"), control: pfl }],
      make: async (onStep) => logPdf(await fileData(pf.value, pt.value, pfl.value), onStep, can.edit()) });
  } }, "📄 ", t("ol_export_pdf"));

  const cell = (c) => (c ? h("td", { class: "punch" }, h("b", null, c.time), h("div", { class: "punch-src" }, checkinPlace(c))) : h("td", { "data-label": "" }));
  async function load() {
    const qs = qsOf();
    let r;
    try { r = await api.get(`/api/attendance/checkins?${qs}`); } catch (e) { clear(out).append(empty(errText(e))); return; }
    const outside = r.rows.filter((x) => (x.in && x.in.outside) || (x.out && x.out.outside)).length;
    const waiting = r.rows.filter((x) => [x.in, x.out].some((c) => c && (c.approval === "pending" || c.flag_status === "open"))).length;
    clear(out).append(
      h("div", { class: "grid tiles" },
        h("div", { class: "card tile" }, h("div", { class: "n" }, num(r.rows.length)), h("div", { class: "l" }, t("ol_days"))),
        h("div", { class: "card tile" }, h("div", { class: "n" }, num(new Set(r.rows.map((x) => x.employee.id)).size)), h("div", { class: "l" }, t("ol_people"))),
        h("div", { class: `card tile ${outside ? "warn" : ""}` }, h("div", { class: "n" }, num(outside)), h("div", { class: "l" }, t("ci_outside"))),
        h("div", { class: `card tile ${waiting ? "warn" : ""}` }, h("div", { class: "n" }, num(waiting)), h("div", { class: "l" }, t("ci_appr_pending")))),
      h("section", { class: "card", style: { marginTop: "16px" } },
        h("p", { class: "sub" }, `${dmy(r.from)} – ${dmy(r.to)} · `, t("ol_note")),
        r.rows.length ? logRows(r.rows, { check: can.edit() }) : empty(t("ol_none"))));
  }
  for (const c of [from, to, dept, emp, flag].filter(Boolean)) c.addEventListener("change", load);
  keepFilters([[from, "from", today.slice(0, 8) + "01"], [to, "to", today], [dept, "dept"], [emp, "emp"], [flag, "flag"]]); // Back returns to the same log
  el.append(pageHead(t("nav_att_online"), h("a", { class: "btn", href: "#/attendance/report" }, t("nav_att_report")), xlsBtn, pdfBtn),
    h("section", { class: "card" }, h("div", { class: "fields" }, field(t("holiday_from"), from), field(t("holiday_to"), to), dept ? field(t("f_department"), dept) : null, field(t("employee"), emp), field(t("ol_flag_filter"), flag))),
    out);
  await load();
}

/* ---- The files (PDF and Excel), grouped by what the filters select:
 *  · all employees, a range of days → a summary page (one row per employee, ordered by staff ID, with a totals row), then
 *    one report per employee, each on a new page: a header (name, staff ID, department, period), the same figures, the days;
 *  · all employees, one day → one table for that day, one row per employee by staff ID; those with no online check-in
 *    that day at the end ("No record");
 *  · one employee → that employee's report.
 * A day that needs attention gets a light tint and the reason in words in the status column (never colour alone). */
const REASONS = ["missing", "face", "outside", "pending"];
const TINT = { missing: "red", face: "red", outside: "amber", pending: "blue" };
const TINT_HEX = { red: "FDE2E1", amber: "FFF1D6", blue: "E3EEFC" };
const FACE = /^(faceid_failed|faceid_failed_photo|unverified)$/;
const byNo = (a, b) => String(a.emp_no || "").localeCompare(String(b.emp_no || ""), "en", { numeric: true }) || nameOf(a).localeCompare(nameOf(b), "ar");
/** Why a day needs attention: no check-out (a past day), face check failed, outside the work sites, pending approval. */
function reasonsOf(x, today) {
  const cs = [x.in, x.out].filter(Boolean), r = new Set();
  if (x.in && !x.out && x.date < today) r.add("missing");
  if (cs.some((c) => (c.flags || []).some((f) => FACE.test(f.code)))) r.add("face");
  if (cs.some((c) => c.outside) || (x.last && x.last.status === "outside")) r.add("outside");
  if (cs.some((c) => c.approval === "pending" || c.flag_status === "open")) r.add("pending");
  return REASONS.filter((k) => r.has(k));
}
/** The status column: the reasons first, then the day's status, the other alerts, the decision and the check method. */
function statusCell(x, why) {
  const other = (c) => (c && c.flags ? c.flags.filter((f) => f.code !== "outside" && !FACE.test(f.code)).map(flagLabel).join(", ") : "");
  const st = statusText(x);
  return [...why.map((k) => t("ol_r_" + k)), why.length && st !== t("ol_st_rejected") ? null : st, both(x, other), both(x, decisionText), both(x, methodText)]
    .filter((v) => v && v !== "—").filter((v, i, a) => a.indexOf(v) === i).join(" · ");
}
const figuresOf = (days) => ({ days: days.length, minutes: days.reduce((n, d) => n + (d.x.minutes || 0), 0),
  outside: days.filter((d) => d.why.includes("outside")).length, missing: days.filter((d) => d.why.includes("missing")).length, pending: days.filter((d) => d.why.includes("pending")).length });
const FIG = [["ol_days", (f) => num(f.days)], ["ol_s_hours", (f) => durText(f.minutes)], ["ol_s_outside", (f) => num(f.outside)], ["ol_s_missing", (f) => num(f.missing)], ["ol_s_pending", (f) => num(f.pending)]];
/** The report: { from, to, mode: "range" | "day" | "one", filters, people: [{ e, days, fig }], none: [employees], total } */
function report(r, filt, today) {
  const people = new Map();
  for (const x of r.rows) {
    if (!people.has(x.employee.id)) people.set(x.employee.id, { e: x.employee, days: [] });
    const why = reasonsOf(x, today);
    people.get(x.employee.id).days.push({ x, why, tint: why.length ? TINT[why[0]] : null });
  }
  const list = [...people.values()].sort((a, b) => byNo(a.e, b.e));
  for (const p of list) { p.days.sort((a, b) => (a.x.date < b.x.date ? -1 : a.x.date > b.x.date ? 1 : 0)); p.fig = figuresOf(p.days); }
  const none = (r.roster || []).filter((e) => !people.has(e.id)).sort(byNo);
  const mode = filt.one ? "one" : r.from === r.to ? "day" : "range";
  return { from: r.from, to: r.to, mode, filt, people: list, none, total: figuresOf(list.flatMap((p) => p.days)), generated_at: r.generated_at, by: r.by };
}
const periodOf = (R) => (R.from === R.to ? `${dmy(R.from)} ${weekday(R.from)}` : `${dmy(R.from)} – ${dmy(R.to)}`);
const filtersLine = (R) => [`${t("ol_f_period")}: ${periodOf(R)}`, `${t("f_department")}: ${R.filt.dept}`, `${t("employee")}: ${R.filt.emp}`, `${t("ol_flag_filter")}: ${R.filt.flag}`].join(" · ");
// an employee's days: Date · In · Out · Hours · Location · Status, the day's path under each day
const DAY_COLS = ["date", "att_in", "att_out", "pdf_hours", "ol_c_loc", "ol_c_notes"];
const locCell = (x) => [x.last ? lastText(x) : null, both(x, locText) || "—"].filter(Boolean).join(" · ");
const hrs = (x) => (x.minutes !== null && x.minutes !== undefined ? durText(x.minutes) : "—");
const dayCells = (d) => [`${dmy(d.x.date)} ${weekday(d.x.date)}`, d.x.in ? d.x.in.time : "—", d.x.out ? d.x.out.time : "—", hrs(d.x), locCell(d.x), statusCell(d.x, d.why)];
const dayPath = (x, check) => pathText(x, { check }).map((e) => [`↳ ${e.time}`, e.action, "", e.dur || "—", [e.place, e.distance, e.radius, e.accuracy].filter(Boolean).join(" · "), [e.status, e.note].filter(Boolean).join(" · ")]);
// one day, all employees: Staff ID · Name · Department · In · Out · Hours · Location · Status
const ONE_COLS = ["emp_no_short", "employee", "f_department", "att_in", "att_out", "pdf_hours", "ol_c_loc", "ol_c_notes"];
const oneCells = (p, d) => [p.e.emp_no, nameOf(p.e), dept(p.e), d.x.in ? d.x.in.time : "—", d.x.out ? d.x.out.time : "—", hrs(d.x), locCell(d.x), statusCell(d.x, d.why)];
const onePath = (x, check) => pathText(x, { check }).map((e) => ["", `↳ ${e.time} · ${e.action}`, "", "", "", e.dur || "—", [e.place, e.distance, e.radius, e.accuracy].filter(Boolean).join(" · "), [e.status, e.note].filter(Boolean).join(" · ")]);
const SUM_COLS = ["emp_no_short", "employee", "f_department", "ol_days", "ol_s_hours", "ol_s_outside", "ol_s_missing", "ol_s_pending"];
const sumCells = (e, f) => [e ? e.emp_no : "", e ? nameOf(e) : t("ol_s_total"), e ? dept(e) : "", ...FIG.map(([, v]) => v(f))];

/** The PDF. Every cell on one line — headings, times, hours, dates, staff IDs and names — except Location and Status,
 * which wrap at spaces; a table still too wide gets a 1px smaller font (columns are never dropped). */
const PDF_CSS = `.olx{table-layout:auto;width:100%}.olx th{white-space:nowrap;vertical-align:middle;padding:5px 6px}
.olx td{white-space:nowrap;overflow:visible;height:auto;font-size:9.5px;padding:3px 6px;vertical-align:middle}
.olx td.s{text-align:start}.olx td.w{white-space:normal;overflow-wrap:normal;word-break:normal;text-align:start;line-height:1.3;min-width:90px}
.olx.sm td{font-size:8.5px}.olx.sm th{font-size:8.5px}
.olx tr.day td{font-weight:600;border-top:1px solid #9aa}.olx tr.ev td{font-size:8.5px;color:#444;font-weight:400}.olx.sm tr.ev td{font-size:7.5px}
.olx tbody tr.t-red td{background:#fde2e1!important}.olx tbody tr.t-amber td{background:#fff1d6!important}.olx tbody tr.t-blue td{background:#e3eefc!important}
.olx tr.none td{color:#7a8885;font-weight:400}
.flt{font-size:10.5px;color:#3d4d4a;margin:10px 0 0}
.lg{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:9.5px;color:#3d4d4a;margin:6px 0 0;align-items:center}
.lg i{display:inline-block;width:14px;height:10px;border:1px solid #c9d2cf;border-radius:2px;vertical-align:middle;margin-inline-end:4px}
.lg .t-red{background:#fde2e1}.lg .t-amber{background:#fff1d6}.lg .t-blue{background:#e3eefc}
.who2{margin:12px 0 0}.who2 b{font-size:16px;font-weight:600;color:#154540;margin-inline-end:14px}.who2 span{color:#3d4d4a;margin-inline-end:12px;white-space:nowrap}
.sumt{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-top:8px}.sumt .tile{padding:6px 10px}.sumt .tile b{font-size:15px}`;
const legend = () => h("div", { class: "lg" }, h("b", null, `${t("ol_legend")}:`),
  [["red", "ol_r_missing"], ["red", "ol_r_face"], ["amber", "ol_r_outside"], ["blue", "ol_r_pending"]].map(([c, k]) => h("span", null, h("i", { class: `t-${c}` }), t(k))));
const WRAP = { day: [4, 5], one: [6, 7] };
const pdfTable = (cols, wrap, rows) => h("table", { class: "olx" },
  h("thead", null, h("tr", null, cols.map((k, j) => h("th", { class: wrap.includes(j) ? "s" : null }, t(k))))),
  h("tbody", null, rows.map((l) => h("tr", { class: [l.cls, l.tint ? `t-${l.tint}` : null].filter(Boolean).join(" ") || null },
    l.cells.map((v, j) => h("td", { class: wrap.includes(j) ? "w" : [1, 2].includes(j) && cols === ONE_COLS || (cols === SUM_COLS && [1, 2].includes(j)) ? "s" : null }, v))))));
async function logPdf(R, onStep, check = false) {
  const logo = await logoData();
  const head = (note) => ({ title: t("ol_pdf_title"), period: periodOf(R), range: "", generated: R.generated_at || new Date().toISOString(), by: nm(R.by), note });
  const conf = t("pdf_confidential"), pages = [];
  const empPage = (p) => letterPage(head(`${nameOf(p.e)} · ${conf}`), logo, [h("style", null, PDF_CSS),
    h("div", { class: "who2" }, h("b", null, nameOf(p.e)), h("span", null, `${t("emp_no_short")}: ${p.e.emp_no}`), h("span", null, `${t("f_department")}: ${dept(p.e)}`), h("span", null, `${t("ol_f_period")}: ${periodOf(R)}`)),
    h("div", { class: "sumt" }, FIG.map(([k, v]) => h("div", { class: "tile" }, h("b", null, v(p.fig)), h("span", null, t(k))))),
    h("p", { class: "flt" }, filtersLine(R)), legend(),
    h("h2", null, t("ol_days"), h("small", null, num(p.days.length))),
    pdfTable(DAY_COLS, WRAP.day, p.days.flatMap((d) => [{ cls: "day", tint: d.tint, cells: dayCells(d) }, ...dayPath(d.x, check).map((cells) => ({ cls: "ev", cells }))]))]);
  if (R.mode === "one") pages.push(...(R.people.length ? R.people.map(empPage) : [letterPage(head(conf), logo, [h("style", null, PDF_CSS), h("p", { class: "flt" }, filtersLine(R)), h("h2", null, t("ol_none"))])]));
  else if (R.mode === "day") {
    const lines = R.people.flatMap((p) => p.days.flatMap((d) => [{ cls: "day", tint: d.tint, cells: oneCells(p, d) }, ...onePath(d.x, check).map((cells) => ({ cls: "ev", cells }))]))
      .concat(R.none.map((e) => ({ cls: "none", cells: [e.emp_no, nameOf(e), dept(e), "—", "—", "—", "—", t("ol_no_record")] })));
    pages.push(letterPage(head(conf), logo, [h("style", null, PDF_CSS), h("p", { class: "flt" }, filtersLine(R)), legend(),
      h("h2", null, t("ol_day_title", { d: periodOf(R) }), h("small", null, `${num(R.people.length)} · ${t("ol_no_record")}: ${num(R.none.length)}`)),
      pdfTable(ONE_COLS, WRAP.one, lines)]));
  } else {
    pages.push(letterPage(head(conf), logo, [h("style", null, PDF_CSS), h("p", { class: "flt" }, filtersLine(R)),
      h("h2", null, t("ol_sum_title"), h("small", null, num(R.people.length))),
      pdfTable(SUM_COLS, [], [...R.people.map((p) => ({ cells: sumCells(p.e, p.fig) })), { cls: "tot", cells: sumCells(null, R.total) }]), legend()]));
    pages.push(...R.people.map(empPage));
  }
  // a table wider than the page (its one-line columns alone) gets its font 1px smaller
  for (const pg of pages) await measurePage(pg, (el) => { for (const tb of el.querySelectorAll("table.olx")) if (tb.getBoundingClientRect().width > el.getBoundingClientRect().width - 60 + 1) tb.classList.add("sm"); }, PDF_CSS);
  return makePdf(pages, `nama-online-checkin-log-${R.from}-${R.to}.pdf`, onStep);
}

/** Excel, grouped as the PDF: a summary sheet and one sheet per employee (a range), one sheet (one day), or the one
 * employee's sheet. The same tints, the reason in words in the status column. */
function logSheets(R, check = false) {
  const sheetName = (() => { const used = new Set(); return (s) => { let n = String(s).replace(/[\\/?*[\]:]/g, " ").slice(0, 31), i = 2; while (used.has(n)) n = `${String(s).slice(0, 27)} (${i++})`; used.add(n); return n; }; })();
  const empSheet = (p) => {
    const top = [[nameOf(p.e)], [`${t("emp_no_short")}: ${p.e.emp_no}`, `${t("f_department")}: ${dept(p.e)}`, `${t("ol_f_period")}: ${periodOf(R)}`], [filtersLine(R)],
      FIG.map(([k]) => t(k)), FIG.map(([, v]) => v(p.fig)), [`${t("ol_legend")}:`, t("ol_r_missing"), t("ol_r_face"), t("ol_r_outside"), t("ol_r_pending")], []];
    const rows = [...top, DAY_COLS.map((k) => t(k))], tints = {};
    for (const d of p.days) { if (d.tint) tints[rows.length] = TINT_HEX[d.tint]; rows.push(dayCells(d)); rows.push(...dayPath(d.x, check)); }
    return { name: sheetName(`${p.e.emp_no} ${nameOf(p.e)}`), head: top.length, center: [1, 2, 3], rows, tints };
  };
  if (R.mode === "one") return R.people.length ? R.people.map(empSheet) : [{ name: t("nav_att_online"), rows: [DAY_COLS.map((k) => t(k))] }];
  if (R.mode === "day") {
    const rows = [ONE_COLS.map((k) => t(k))], tints = {};
    for (const p of R.people) for (const d of p.days) { if (d.tint) tints[rows.length] = TINT_HEX[d.tint]; rows.push(oneCells(p, d)); rows.push(...onePath(d.x, check)); }
    for (const e of R.none) rows.push([e.emp_no, nameOf(e), dept(e), "—", "—", "—", "—", t("ol_no_record")]);
    return [{ name: sheetName(t("ol_day_title", { d: dmy(R.from) })), center: [0, 3, 4, 5], rows, tints }];
  }
  return [{ name: sheetName(t("ol_sum_sheet")), center: [0, 3, 4, 5, 6, 7], rows: [SUM_COLS.map((k) => t(k)), ...R.people.map((p) => sumCells(p.e, p.fig)), sumCells(null, R.total)] }, ...R.people.map(empSheet)];
}

/** One line per person per day, all employees or one: Date | No. | Name | Department | In | Out | Hours | Location — a
 * fixed-width table that fills the screen; a long name, department or place ends with "…" (the full text in its tooltip).
 * Each time has small icons (🔐 Face ID, 📷 photo, 🗺️ map, ⚠️ flag, ⏳ waiting). 🧭 opens the day's path as a row under
 * the day: every event on one line. Phones get a compact card per row (🧭 opens the path in a wide window). */
function logRows(rows, { check = false } = {}) {
  const L = document.documentElement.lang === "en" ? "en" : "ar";
  const fid = (c) => (c.checks && c.checks.faceid) || c.verified ? h("span", { class: "ico", title: t("ol_m_faceid"), "aria-label": t("ol_m_faceid") }, "🔐") : null;
  const time = (c) => (c ? [h("b", { class: "tm" }, c.time), fid(c), ...icons({ ...c, site_ar: null, site_en: null, outside: false }, null, false).filter((i) => !/📍/.test(i.textContent))] : "—");
  // short in the table: the site's name inside; "Outside · 11.1 km" outside (the full text is in the tooltip and the files)
  const km = (c) => { const m = c.distance ?? (((c.flags || []).find((f) => f.code === "outside") || {}).km ?? null) * (c.distance ? 1 : 1000); return m ? (m >= 1000 ? `${num(Math.round(m / 100) / 10)} ${L === "en" ? "km" : "كم"}` : `${num(m)} ${L === "en" ? "m" : "م"}`) : ""; };
  const short = (c) => (!c ? "" : c.outside ? [t("ol_outside_short"), km(c)].filter(Boolean).join(" · ") : (c.site && (L === "en" ? c.site.name_en || c.site.name_ar : c.site.name_ar || c.site.name_en)) || t("ol_inside"));
  // the last place first (after an "Update location"), with the check-in place under it when it was different
  const where = (x) => (x.last ? lastPlace(x.last) : both(x, short) || "—");
  const atIn = (x) => (x.last && both(x, short) && !lastPlace(x.last).startsWith(both(x, short)) ? t("ol_at_in", { p: both(x, short) }) : null);
  const bad = (x) => (x.last ? x.last.status === "outside" : (x.in && x.in.outside) || (x.out && x.out.outside));
  const hasPath = (x) => (x.checkins && x.checkins.length) || (x.locations && x.locations.length);
  const tipOf = (x) => `${t("adl_timeline")}${x.loc_count ? ` · ${t("ol_updates", { n: num(x.loc_count) })}` : ""}`;
  // 🧭 in the table: the day's path as a row right under the day (again: closes it)
  const toggle = (btn, tr, x) => {
    const open = tr.nextElementSibling && tr.nextElementSibling.classList.contains("ol-path");
    if (open) { tr.nextElementSibling.remove(); btn.setAttribute("aria-expanded", "false"); tr.classList.remove("ol-open"); return; }
    tr.after(h("tr", { class: "ol-path" }, h("td", { colspan: 8 }, pathTable(x, { check, nowMin: nowMinFor(x.date) }))));
    btn.setAttribute("aria-expanded", "true"); tr.classList.add("ol-open");
  };
  const tlBtn = (x, onclick) => (hasPath(x) ? h("button", { type: "button", class: "ico ol-tl", title: tipOf(x), "aria-label": t("adl_timeline"), "aria-expanded": "false", onclick }, "🧭") : null);
  const whereFull = (x) => [x.last ? `${t("ol_c_last")}: ${lastText(x)}` : null, both(x, locText) || "—", x.count > 2 ? t("ol_count", { n: num(x.count) }) : null].filter(Boolean).join("\n");
  const more = (x) => (x.count > 2 ? ` · ${t("ol_count", { n: num(x.count) })}` : "");
  const hours = (x) => (x.minutes !== null && x.minutes !== undefined ? durText(x.minutes) : "—");
  const row = (x) => {
    const tr = h("tr", { class: "ol-day" },
      h("td", { class: "dt", title: `${dmy(x.date)} ${weekday(x.date)}` }, h("b", null, dmy(x.date).slice(0, 5)), " ", h("span", { class: "muted" }, weekday(x.date))),
      h("td", { class: "c mono" }, x.employee.emp_no),
      h("td", { class: "nm", title: nameOf(x.employee) }, h("a", { href: `#/attendance?emp=${x.employee.id}&m=${x.date.slice(0, 7)}&source=online` }, nameOf(x.employee))),
      h("td", { class: "dp", title: dept(x.employee) }, dept(x.employee)),
      h("td", { class: "c tmc" }, time(x.in)), h("td", { class: "c tmc" }, time(x.out), x.count > 2 ? h("small", { class: "ol-n", title: t("ol_count", { n: num(x.count) }) }, `×${num(x.count)}`) : null), h("td", { class: "c" }, hours(x)),
      h("td", { class: `loc${bad(x) ? " bad-text" : ""}`, title: whereFull(x) }, h("div", { class: "ol-lc" }, h("span", null, where(x)), tlBtn(x, (e) => toggle(e.currentTarget, tr, x))), atIn(x) ? h("small", { class: "ol-atin" }, atIn(x)) : null));
    return tr;
  };
  const table = h("div", { class: "table-wrap ol-wrap" }, h("table", { class: "ol-one" },
    h("colgroup", null, ["ol-w-dt", "ol-w-no", "ol-w-nm", "ol-w-dp", "ol-w-tm", "ol-w-tm", "ol-w-hr", "ol-w-loc"].map((c) => h("col", { class: c }))),
    h("thead", null, h("tr", null, [t("date"), t("emp_no_short"), t("employee"), t("f_department"), t("att_in"), t("att_out"), t("pdf_hours"), t("ol_c_loc")]
      .map((k, i) => h("th", { class: [1, 4, 5, 6].includes(i) ? "c" : null, title: k }, k)))),
    h("tbody", null, rows.map(row))));
  const cards = h("div", { class: "ol-cards" }, rows.map((x) => h("div", { class: "dd-card" },
    // the name on its own line (the whole width; a slightly smaller font if long — never cut), the date under it
    h("div", { class: "ol-cname" }, nameOf(x.employee)), h("div", { class: "muted" }, `${dmy(x.date).slice(0, 5)} ${weekday(x.date)}`),
    h("div", { class: "dd-times" }, h("span", null, h("small", null, t("att_in")), " ", time(x.in)), h("span", null, h("small", null, t("att_out")), " ", time(x.out)), h("span", null, h("small", null, t("pdf_hours")), " ", hours(x))),
    h("div", { class: "sub" }, `${x.employee.emp_no} · ${dept(x.employee)} · ${where(x)}${more(x)}`, tlBtn(x, () => timelineDialog(x, { check }))), atIn(x) ? h("div", { class: "sub ol-atin" }, atIn(x)) : null)));
  const box = h("div", null, table, cards);
  const shrink = () => box.querySelectorAll(".ol-cname").forEach((n) => { if (!n.offsetParent) return; n.style.fontSize = ""; let px = parseFloat(getComputedStyle(n).fontSize); n.style.whiteSpace = ""; while (n.scrollWidth > n.clientWidth + 1 && px > 12) { px -= 0.5; n.style.fontSize = `${px}px`; } if (n.scrollWidth > n.clientWidth + 1) n.style.whiteSpace = "normal"; }); // never smaller than 12px: a very long name wraps
  onResize(box, shrink); requestAnimationFrame(shrink);
  return box;
}
