// Online check-in log: who checked in and out from the portal, when and where — one line per person per day (the first
// check-in and the last check-out), with the place, the manager's decision for outside the work sites, the photo and the map.
import { keepQuery, keepFilters, qget } from "../nav.js";
import { api } from "../api.js";
import { t, nm } from "../i18n.js";
import { h, clear, select, field, pageHead, empty, num, dmy, todayIso, errText, durText, toast, onResize } from "../ui.js";
import { checkinPlace, flagLabel } from "../checkin.js";
import { letterPage, logoData, makePdf } from "../att-pdf.js";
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
// the same columns as the screen (Date · Staff ID · Employee · Department · In · Out · Hours · Location), then the warnings
const dept = (e) => (document.documentElement.lang === "en" ? e.dept_en || e.dept_ar : e.dept_ar || e.dept_en) || "—";
const notesText = (x) => [statusText(x), both(x, flagText), both(x, decisionText), both(x, methodText)].filter((v) => v && v !== "—").join(" · ");
export const LOG_COLS = [["date", (x) => dmy(x.date)], ["emp_no_short", (x) => x.employee.emp_no], ["employee", (x) => nameOf(x.employee)], ["f_department", (x) => dept(x.employee)],
  ["att_in", (x) => (x.in ? x.in.time : "—")], ["att_out", (x) => (x.out ? x.out.time : "—")], ["pdf_hours", (x) => (x.minutes !== null && x.minutes !== undefined ? durText(x.minutes) : "—")],
  ["ol_c_loc", (x) => [x.last ? lastText(x) : null, both(x, locText) || "—"].filter(Boolean).join(" · ")], ["ol_c_notes", notesText]];
/** Under each day, its path: one line per event in the same columns — "↳ time · action" under Employee, the status under
 * Department, the duration under Hours, the place (HR / Admin: distance, radius, accuracy) under Location, the reason last. */
const pathLines = (x, check) => pathText(x, { check }).map((e) => ["", "", `↳ ${e.time} · ${e.action}`, e.status, "", "", e.dur || "—",
  [e.place, e.distance, e.radius, e.accuracy].filter(Boolean).join(" · "), e.note]);
const fileLines = (rows, check) => rows.flatMap((x) => [{ day: true, cells: LOG_COLS.map(([, f]) => f(x)) }, ...pathLines(x, check).map((cells) => ({ day: false, cells }))]);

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
  const xlsBtn = h("button", { class: "btn", type: "button", onclick: async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { const r = await api.get(`/api/attendance/checkins?${qsOf()}`);
      await saveXlsx([{ name: t("nav_att_online"), center: [0, 1, 4, 5, 6], rows: [LOG_COLS.map(([k]) => t(k)), ...fileLines(r.rows, can.edit()).map((l) => l.cells)] }], `${fileBase(r.from, r.to)}.xlsx`); }
    catch (x) { toast(errText(x), "bad"); } finally { b.disabled = false; }
  } }, "⬇ ", t("ol_export_xlsx"));
  const pdfBtn = h("button", { class: "btn primary", type: "button", onclick: () => {
    const pf = h("input", { type: "date", value: from.value }), pt = h("input", { type: "date", value: to.value });
    const pfl = select("flag", [...flag.options].map((o) => [o.value, o.textContent]), flag.value);
    pdfPreview({ title: t("nav_att_online"), options: [{ label: t("holiday_from"), control: pf }, { label: t("holiday_to"), control: pt }, { label: t("ol_flag_filter"), control: pfl }],
      make: async (onStep) => logPdf(await api.get(`/api/attendance/checkins?${qsOf(pf.value, pt.value, pfl.value)}`), onStep, can.edit()) });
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

/** The PDF: letterhead, From – To, the log in the screen's columns — one line per day, its path events as lines under it. */
async function logPdf(r, onStep, check = false) {
  const logo = await logoData();
  const head = { title: t("ol_pdf_title"), period: `${dmy(r.from)} – ${dmy(r.to)}`, range: "", generated: r.generated_at || new Date().toISOString(), by: nm(r.by), note: t("pdf_confidential") };
  const css = () => h("style", null, `.ol{table-layout:fixed;width:100%}.ol td,.ol th{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;vertical-align:middle;height:20px;font-size:9.5px}.ol th{white-space:normal;line-height:1.2}.ol td.s,.ol th.s{text-align:start;padding-inline:5px}.ol tr.day td{font-weight:600;border-top:1px solid #9aa}.ol tr.ev td{font-size:8.5px;color:#444;height:17px}`);
  const widths = [66, 52, 140, 92, 42, 42, 46, null, 190];
  const lines = fileLines(r.rows, check), PER = 30, pages = [];
  for (let i = 0; i < Math.max(1, lines.length); i += PER) {
    const part = lines.slice(i, i + PER);
    pages.push(letterPage(head, logo, [css(),
      h("h2", null, t("ol_days"), h("small", null, num(r.rows.length))),
      h("table", { class: "ol" }, h("colgroup", null, widths.map((w) => h("col", w ? { style: `width:${w}px` } : null))),
        h("thead", null, h("tr", null, LOG_COLS.map(([k], j) => h("th", { class: [2, 3, 7, 8].includes(j) ? "s" : null }, t(k))))),
        h("tbody", null, part.map((l) => h("tr", { class: l.day ? "day" : "ev" }, l.cells.map((v, j) => h("td", { class: [2, 3, 7, 8].includes(j) ? "s" : null, title: v }, v))))))]));
  }
  return makePdf(pages, `nama-online-checkin-log-${r.from}-${r.to}.pdf`, onStep);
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
