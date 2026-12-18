// Attendance report (policy §18): by department without names for management; HR and managers also see their people.
// HR's queue (sick leave to verify, permissions over the monthly allowance to classify) sits underneath.
import { api } from "../api.js";
import { t, nm } from "../i18n.js";
import { keepQuery } from "../nav.js";
import { h, clear, select, field, pageHead, empty, num, dmy, todayIso, toast, errText, durText, when, amountText, onResize, confirm } from "../ui.js";
import { monthlyData, monthlyPdf, downloadXlsx, srcLabel, letterPage, logoData, makePdf } from "../att-pdf.js";
import { saveXlsx } from "../xlsx-out.js";
import { pdfPreview } from "../pdf-preview.js";
import { currentSource, rememberSource, sourceTabs, sourceSelect, sourceNote } from "../att-source.js";

/** The monthly report window (HR and managers, §7): a month, the whole pack or one person, the punch source, then PDF (a
 * preview where the same choices can be changed) or Excel. */
export async function monthlyDialog(defaultMonth, source = currentSource()) {
  const { items } = await api.get("/api/attendance/people");
  const month = h("input", { type: "month", name: "month", value: defaultMonth, dir: "ltr", required: true });
  const whoOpts = [["", t("pdf_scope_all")], ...items.map((p) => [p.id, `${nm(p)} · ${p.emp_no}`])];
  const who = select("employee", whoOpts, "");
  const src = sourceSelect(source);
  const msg = h("p", { class: "sub", "aria-live": "polite" });
  const close = () => { dlg.close(); dlg.remove(); };
  const pdf = () => {
    if (!/^\d{4}-\d{2}$/.test(month.value)) { month.focus(); return; }
    // the preview has the same three choices; changing one redraws it
    const m2 = h("input", { type: "month", value: month.value, dir: "ltr" }), w2 = select("employee", whoOpts, who.value), s2 = sourceSelect(src.value);
    s2.addEventListener("change", () => rememberSource(s2.value));
    close();
    pdfPreview({ title: t("pdf_title"), options: [{ label: t("month"), control: m2 }, { label: t("pdf_scope"), control: w2 }, { label: t("src_label"), control: s2 }],
      make: async (onStep) => {
        const D = await monthlyData(m2.value, w2.value || null, s2.value);
        if (!D.people.length) throw new Error(t("att_no_data"));
        return monthlyPdf(D, onStep);
      } });
  };
  const xlsx = async (b) => {
    if (!/^\d{4}-\d{2}$/.test(month.value)) { month.focus(); return; }
    b.disabled = true;
    try { msg.textContent = t("loading"); const D = await monthlyData(month.value, who.value || null, src.value); if (!D.people.length) { msg.textContent = t("att_no_data"); return; } await downloadXlsx(D); msg.textContent = "✓"; }
    catch (e) { msg.textContent = ""; toast(errText(e), "bad"); } finally { b.disabled = false; }
  };
  src.addEventListener("change", () => rememberSource(src.value));
  const dlg = h("dialog", { class: "dialog" },
    h("h2", null, t("pdf_title")), h("p", { class: "sub" }, t("att_by_person_note")),
    h("div", { class: "fields" }, field(t("month"), month), field(t("pdf_scope"), who), field(t("src_label"), src)),
    msg, h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: close }, t("close")),
      h("button", { class: "btn primary", type: "button", onclick: pdf }, "📄 ", t("pdf_download_pdf")),
      h("button", { class: "btn", type: "button", onclick: (e) => xlsx(e.currentTarget) }, "⬇ ", t("pdf_download_xlsx"))));
  dlg.addEventListener("cancel", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

const pad = (n) => String(n).padStart(2, "0");
const addDays = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
function period(key) {
  const d = todayIso(), y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
  if (key === "last_week") { const end = addDays(d, -new Date(d + "T00:00:00Z").getUTCDay() - 1); return [addDays(end, -6), end]; }
  if (key === "this_week") return [addDays(d, -new Date(d + "T00:00:00Z").getUTCDay()), d];
  if (key === "last_month") { const ly = m === 1 ? y - 1 : y, lm = m === 1 ? 12 : m - 1; return [`${ly}-${pad(lm)}-01`, `${ly}-${pad(lm)}-${lastDay(ly, lm)}`]; }
  return [`${y}-${pad(m)}-01`, d];
}
const pct = (x) => (x === null || x === undefined ? "—" : `${num(x)}%`);

export async function render(el, _p, { me, can, query }) {
  if (!["hr", "admin", "ceo", "chairman", "consultant", "accounts"].includes(me.user.role) && !me.isApprover && !me.hasTeam) throw { status: 403 };
  const depts = can.viewAll() ? (await api.get("/api/departments")).items : [];
  // the period, department and source are kept in the address, so Back (from a person) comes back to the same view
  const qp = ["last_week", "this_week", "this_month", "last_month"].includes(query.get("p")) ? query.get("p") : null;
  const [f0, t0] = qp ? period(qp) : query.get("from") ? [query.get("from"), query.get("to") || query.get("from")] : period("last_week");
  const from = h("input", { type: "date", value: f0 }), to = h("input", { type: "date", value: t0 });
  const quick = select("period", [["last_week", t("last_week")], ["this_week", t("this_week")], ["this_month", t("this_month")], ["last_month", t("last_month")], ["custom", t("custom_period")]], qp || (query.get("from") ? "custom" : "last_week"));
  const dept = depts.length ? select("department_id", [["", `${t("f_department")}: ${t("all")}`], ...depts.map((d) => [d.id, nm(d)])], query.get("dept") || "") : null;
  // which punches count: the fingerprint machine, the online check-ins, or both (kept apart while both are on trial)
  let source = currentSource(query);
  const srcTabs = h("div");
  const drawTabs = () => srcTabs.replaceChildren(sourceTabs(source, (k) => { source = k; keepQuery({ source: k }); drawTabs(); load(); }));
  drawTabs();
  const out = h("div"), queue = h("div");
  // HR / Admin: older check-ins whose source couldn't be told (they count nowhere until sorted out)
  const unclear = can.edit() ? await api.get("/api/attendance/punch-sources").catch(() => null) : null;
  // Excel and PDF of the report on screen: the same two tables (by department, by person) with the same columns, for the
  // same period, department and source
  const plain = (v) => (v === null || v === undefined ? "" : typeof v === "object" ? v.textContent.trim() : String(v));
  const heads = () => COLS.map(([k]) => t(k).replace(/\n/g, " ").replace(/- /g, ""));
  const exportData = () => {
    const r = shown; if (!r) return null;
    return { r,
      dept: { head: [t("f_department"), t("att_staff_col"), ...heads()], rows: r.departments.map((d) => [nm(d) || t("no_department"), d.staff, ...COLS.map(([, f]) => plain(f(d)))]) },
      people: { head: [t("emp_no_short"), t("employee"), ...heads()], rows: r.people.map((p) => [p.employee.emp_no, nm(p.employee), ...COLS.map(([, f]) => plain(f(p)))]) } };
  };
  const subtitle = (r) => [`${dmy(r.from)} – ${dmy(r.to)}`, dept && dept.value ? dept.selectedOptions[0].textContent : null, srcLabel(source)].filter(Boolean).join(" · ");
  const fileBase = (r) => `nama-attendance-report-${r.from}_${r.to}`;
  const xlsBtn = h("button", { class: "btn", type: "button", "data-act": "xlsx" }, "⬇ ", t("ol_export_xlsx"));
  const pdfBtn = h("button", { class: "btn", type: "button", "data-act": "pdf" }, "📄 ", t("ol_export_pdf"));
  xlsBtn.onclick = async () => {
    const X = exportData(); if (!X) return;
    xlsBtn.disabled = true;
    try { await saveXlsx([{ name: t("att_by_department"), rows: [X.dept.head, ...X.dept.rows] }, ...(X.people.rows.length ? [{ name: t("att_by_person"), rows: [X.people.head, ...X.people.rows] }] : [])], `${fileBase(X.r)}.xlsx`); }
    catch (e) { toast(errText(e), "bad"); } finally { xlsBtn.disabled = false; }
  };
  pdfBtn.onclick = () => {
    if (!shown) return;
    pdfPreview({ title: t("nav_att_report"), make: async (onStep) => {
      const X = exportData(), logo = await logoData(), pages = [], PER = 20;
      const head = { title: t("nav_att_report"), period: subtitle(X.r), range: "", generated: new Date().toISOString(), by: nm(me.employee) || me.user.username, note: t("pdf_confidential") };
      const css = ".rl{width:100%;border-collapse:collapse;table-layout:auto}.rl td,.rl th{font-size:7.5px;padding:3px 3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:20px;text-align:center}.rl th{white-space:normal;line-height:1.15;background:#eef3f2;color:#154540}.rl td.s{text-align:start;max-width:150px}.rl tr:nth-child(even) td{background:#f7f9f8}h2{font-size:12px;margin:6px 0}";
      const part = (title, T, nameAt) => { for (let i = 0; i < Math.max(1, T.rows.length); i += PER) pages.push(letterPage(head, logo, [h("style", null, css), h("h2", null, title),
        h("table", { class: "rl" }, h("thead", null, h("tr", null, T.head.map((x) => h("th", null, x)))),
          h("tbody", null, T.rows.slice(i, i + PER).map((row) => h("tr", null, row.map((c, j) => h("td", { class: j === nameAt ? "s" : null }, typeof c === "number" ? num(c) : String(c ?? ""))))))) ])); };
      part(t("att_by_department"), X.dept, 0);
      if (X.people.rows.length) part(t("att_by_person"), X.people, 1);
      return makePdf(pages, `${fileBase(X.r)}.pdf`, onStep);
    } });
  };

  // short two-line headers and compact cells, so every column fits in the card without scrolling (phones: one card per person)
  let shown = null; // the report on screen (its period): a person's % opens «Why…?» for this same period, so the figures match
  const whyPct = (s) => (s.exemptAll ? h("span", { class: "badge" }, t("as_exempt")) : s.employee && shown && s.compliance !== null && s.compliance < 100
    ? h("a", { class: "aw-pct", href: `#/attendance/why?emp=${s.employee.id}&from=${shown.from}&to=${shown.to}&source=${source}&back=report`, title: t("att_why_link") }, pct(s.compliance)) : pct(s.compliance));
  const COLS = [["att_h_work", (s) => num(s.workDays)], ["att_h_compliance", whyPct],
    ["att_h_late", (s) => pair(s.late, s.lateMin)], ["att_h_early", (s) => pair(s.early, s.earlyMin)],
    ["att_h_short", (s) => (s.short ? pair(s.short, s.shortMin) : "—")], // Fully flexible: days short of their hours
    ["att_h_missing", (s) => (s.missing >= 3 ? h("b", { class: "bad-text", title: t("att_missing_repeated") }, "⚠️ ", num(s.missing)) : num(s.missing))],
    ["att_h_corr", (s) => (s.corrApproved || s.corrRejected || s.corrPending ? h("span", { class: "pair1", title: t("att_corr_title") }, h("b", null, num(s.corrApproved || 0)), h("small", null, ` ✓ · ${num(s.corrRejected || 0)} ✗${s.corrPending ? ` · ${num(s.corrPending)} ⏳` : ""}`)) : "—")], ["att_h_absent", (s) => num(s.absent)], ["att_h_pending", (s) => num(s.pending)],
    ["att_h_leave", (s) => num(s.leave)], ["att_h_mission", (s) => num(s.mission)], ["att_h_outside", (s) => num(s.outside || 0)],
    ["att_h_after", (s) => (s.afterMin ? pair(s.afterDays, s.afterMin) : "—")], ["att_h_extra", (s) => (s.extraMin ? durText(s.extraMin) : "—")],
    ["att_h_perm", (s) => permCell(s)], ["att_h_flagged", (s) => (s.flagged ? h("span", { class: "pair1 bad-text", title: s.unverified ? `${t("att_unverified")} ${num(s.unverified)}` : "" }, "⚠️ ", h("b", null, num(s.flagged)), s.unverified ? h("small", null, ` · ${num(s.unverified)}`) : null) : "—")], ["att_h_hours", (s) => (s.worked || s.onSite ? durText(s.worked ?? s.onSite) : "—")]];
  // "3" over "1:25": how many times, then how long
  // "3 · 1:25" on one line: how many times, then how long
  // approved permission hours: within the monthly allowance, then "+ over it" (working time either way, not a violation)
  function permCell(s) {
    if (!s.permMin) return "—";
    const ruled = s.permWithin || s.permOver;
    return h("span", { class: "pair1", title: ruled ? `${t("pa_within_n", { n: durText(s.permWithin) })} · ${t("pa_over_n", { n: durText(s.permOver) })}` : "" },
      h("b", null, durText(ruled ? s.permWithin : s.permMin)), s.permOver ? h("small", { class: "bad-text" }, ` +${durText(s.permOver)}`) : null);
  }
  function pair(n, min) { return n ? h("span", { class: "pair1" }, h("b", null, num(n)), h("small", null, ` · ${durText(min)}`)) : "—"; }
  const cells = (s) => COLS.map(([, f]) => h("td", { class: "num" }, f(s)));
  // one line per row: fixed columns (the name as wide as the longest name as drawn), every row the same height
  const grid = (first, rows, withNo = false) => h("div", { class: "table-wrap keep-table att-grid att-one-wrap" }, h("table", { class: "att-one" },
    h("colgroup", null, withNo ? h("col", { style: "width:70px" }) : null, h("col", { class: "nm-col" }), COLS.map(() => h("col"))),
    h("thead", null, h("tr", null, withNo ? h("th", { class: "num" }, t("emp_no_short")) : null, h("th", { class: "name-col" }, first), COLS.map(([k]) => h("th", { class: "num" }, t(k))))),
    h("tbody", null, rows)));
  // after drawing: size the name column; when the table can't fit this screen even with a smaller font, the cards instead
  function fit() {
    for (const tb of out.querySelectorAll("table.att-one")) {
      const sec = tb.closest("section"); sec.classList.remove("att-narrow"); tb.classList.remove("att-wrapnames");
      const cells = [...tb.querySelectorAll("td.name-col")]; if (!cells.length || !tb.offsetParent) continue;
      // each figure column as wide as its widest value (headers may wrap), at least 40 px
      const cols = [...tb.querySelectorAll("col")], first = cols.findIndex((c) => c.classList.contains("nm-col")) + 1;
      // … and as wide as the longest word of its header (headers wrap between words, never inside one)
      const ths = [...tb.querySelectorAll("thead th")].slice(first), ctx2 = (fit.c ||= document.createElement("canvas").getContext("2d"));
      const headW = (th) => { const cs = getComputedStyle(th); ctx2.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; return Math.ceil(Math.max(...th.textContent.split(/\s+/).map((w) => ctx2.measureText(w).width))) + 10; };
      const cellW = (c) => { if (!c) return 0; const x = c.firstElementChild; if (x) return x.getBoundingClientRect().width + 10; const cs = getComputedStyle(c); ctx2.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; return Math.ceil(ctx2.measureText(c.textContent).width) + 10; };
      const widths = COLS.map((_, i) => Math.max(36, ths[i] ? headW(ths[i]) : 0, ...[...tb.querySelectorAll("tbody tr")].map((r) => cellW(r.cells[first + i]))));
      widths.forEach((w, i) => { cols[first + i].style.width = `${w}px`; });
      const no = first > 1 ? 70 : 0;
      const room = tb.parentElement.clientWidth - widths.reduce((a, b) => a + b, 0) - no;
      let px = 13.5, need = 0;
      for (;;) { tb.style.setProperty("--att-name", `${px}px`); need = Math.ceil(Math.max(...cells.map((td) => td.firstChild.scrollWidth)) + 14); if (need <= room || px <= 10.5) break; px -= 0.5; }
      // a very long name on a small screen: the name column takes the room there is and the name ends with "…" (the full
      // name in its tooltip) — one line per row, the table stays (cards only on a phone)
      if (need > room) need = Math.max(110, room);
      tb.querySelector("col.nm-col").style.width = `${need}px`;
    }
  }
  if (document.fonts) document.fonts.addEventListener("loadingdone", () => { if (out.isConnected) requestAnimationFrame(fit); });
  // phones: a card per row — the name, then the figures as small labelled boxes
  const cardOf = (title, sub, s) => h("div", { class: "card att-pcard" }, h("div", { class: "pc-head" }, title, sub ? h("div", { class: "muted" }, sub) : null),
    h("div", { class: "pc-grid" }, COLS.map(([k, f]) => h("div", null, h("span", null, t(k)), h("b", null, f(s))))));

  const personSub = (p) => `${p.employee.emp_no} · ${t("shift_" + (p.employee.shift ?? 2))}`;
  async function load() {
    const custom = quick.value === "custom";
    keepQuery({ p: custom || quick.value === "last_week" ? null : quick.value, from: custom ? from.value : null, to: custom ? to.value : null, dept: dept && dept.value });
    const qs = new URLSearchParams({ from: from.value, to: to.value });
    if (dept && dept.value) qs.set("department_id", dept.value);
    qs.set("source", source);
    let r;
    try { r = await api.get(`/api/attendance/report?${qs}`); shown = r; } catch (e) { clear(out).append(empty(errText(e))); return; }
    const T = r.total;
    clear(out).append(...[
      sourceNote(source),
      unclear && unclear.unclear.length ? h("details", { class: "note warn" }, h("summary", null, "⚠️ ", t("src_unclear", { n: num(unclear.unclear.length) })),
        h("ul", null, unclear.unclear.slice(0, 50).map((c) => h("li", null, `${c.emp_no} · ${nm(c)} · ${dmy(c.at.slice(0, 10))} ${c.at.slice(11, 16)} (${t(c.kind === "in" ? "att_in" : "att_out")})`)))) : null,
      h("p", { class: "sub" }, `${dmy(r.from)} – ${dmy(r.to)} · `, t("att_report_note"), r.dataTo && source !== "online" ? ` · ${t("att_data_to", { d: dmy(r.dataTo) })}` : ""),
      r.start && r.from < r.start ? h("div", { class: "note", style: { marginBottom: "12px" } }, t("att_info_before", { d: dmy(r.start) })) : null,
      h("div", { class: "grid tiles" },
        h("div", { class: `card tile ${T.compliance !== null && T.compliance < 80 ? "warn" : ""}` }, h("div", { class: "n" }, pct(T.compliance)), h("div", { class: "l" }, t("att_compliance"))),
        h("div", { class: "card tile" }, h("div", { class: "n" }, num(T.late || 0)), h("div", { class: "l" }, t("att_late"), " · ", durText(T.lateMin || 0))),
        T.short || T.hoursOnlyDays ? h("div", { class: "card tile" }, h("div", { class: "n" }, num(T.short || 0)), h("div", { class: "l" }, t("att_short"), " · ", durText(T.shortMin || 0))) : null,
        h("div", { class: "card tile" }, h("div", { class: "n" }, T.afterMin ? durText(T.afterMin) : "—"), h("div", { class: "l" }, t("att_after"), " · ", t("att_n_days", { n: num(T.afterDays || 0) }))),
        h("div", { class: "card tile" }, h("div", { class: "n" }, num(T.absent || 0)), h("div", { class: "l" }, t("att_absent"))),
        h("div", { class: "card tile" }, h("div", { class: "n" }, num(T.missing || 0)), h("div", { class: "l" }, t("att_missing"))),
        h("div", { class: "card tile" }, h("div", { class: "n" }, num(r.openRequests)), h("div", { class: "l" }, t("att_open_requests"))),
        h("div", { class: "card tile" }, h("div", { class: "n" }, r.correctionHours === null ? "—" : t("hours", { n: num(r.correctionHours) })), h("div", { class: "l" }, t("att_corr_time")))),
      h("section", { class: "card", style: { marginTop: "16px" } }, h("h2", null, t("att_by_department")),
        r.departments.length ? [grid(t("f_department"), r.departments.map((d) => h("tr", null, h("td", { class: "name-col", title: `${nm(d) || t("no_department")} · ${t("att_n_staff", { n: num(d.staff) })}` }, h("span", null, h("b", null, nm(d) || t("no_department")), h("span", { class: "muted" }, ` · ${num(d.staff)}${d.exemptStaff ? ` · ${t("ar_exempt_n", { n: num(d.exemptStaff) })}` : ""}`))), cells(d)))),
          h("div", { class: "att-cards" }, r.departments.map((d) => cardOf(h("b", null, nm(d) || t("no_department")), t("att_n_staff", { n: num(d.staff) }), d)))] : empty(t("att_no_data"))),
      r.people.length ? h("section", { class: "card", style: { marginTop: "16px" } }, h("h2", null, t("att_by_person")), h("p", { class: "sub" }, t("att_by_person_note")),
        grid(t("employee"), r.people.map((p) => h("tr", { class: p.missing >= 3 ? "att-rep-miss" : null }, h("td", { class: "num mono" }, p.employee.emp_no), h("td", { class: "name-col", title: `${nm(p.employee)}${personSub(p) ? ` · ${personSub(p)}` : ""}` }, personLink(p)), cells(p))), true),
        h("div", { class: "att-cards" }, r.people.map((p) => cardOf(personLink(p), personSub(p), p)))) : null].filter(Boolean));
    // the person's sheet for this same period, so its figures are the report's
    function personLink(p) { return h("a", { href: `#/attendance?emp=${p.employee.id}&from=${r.from}&to=${r.to}&source=${source}` }, nm(p.employee)); }
    // measured whenever a table shows on screen or changes size (not only once after drawing)
    out.querySelectorAll(".att-one-wrap").forEach((w) => onResize(w, fit));
    requestAnimationFrame(fit);
  }

  async function loadQueue() {
    if (!can.edit()) return;
    const { items, over = [] } = await api.get("/api/attendance/hr-queue");
    // permissions over the monthly allowance: still approved (working time); HR confirms "from annual leave" (suggested) or
    // opens the request to choose unpaid / special paid. Nothing is deducted until HR confirms.
    const confirmLeave = (r) => async (ev) => {
      ev.preventDefault();
      if (await confirm(t("pa_confirm_leave_q", { n: durText(r.over_min) }), { okText: t("confirm") }) !== true) return;
      try { await api.post(`/api/requests/${r.id}/hr`, { class: "leave" }); toast(t("saved")); loadQueue(); } catch (e) { toast(errText(e), "bad"); }
    };
    clear(queue).append(over.length ? h("section", { class: "card pa-queue", style: { marginTop: "16px" } },
      h("h2", null, t("pa_queue"), h("span", { class: "pill" }, over.length)), h("p", { class: "sub" }, t("pa_queue_hint")),
      h("div", { class: "list" }, over.map((r) => h("div", { class: "item", "data-id": r.id },
        h("span", { class: "badge b-pending" }, t("lt_" + r.type)),
        h("div", { class: "grow" }, h("div", { class: "title" }, h("a", { href: `#/leave/${r.id}` }, nm(r)), " · ", r.emp_no), h("div", { class: "meta" }, when(r), " · ", t("pa_over_n", { n: durText(r.over_min) }), " · ", t("pa_suggestion", { s: t("pc_leave") }))),
        h("div", { class: "row" }, h("button", { class: "btn small ok", type: "button", onclick: confirmLeave(r) }, "✓ ", t("pc_leave")), h("a", { class: "btn small", href: `#/leave/${r.id}` }, t("pa_other_class"))))))) : "",
      h("section", { class: "card", style: { marginTop: "16px" } },
      h("h2", null, t("att_hr_queue"), items.length ? h("span", { class: "pill" }, items.length) : null), h("p", { class: "sub" }, t("att_hr_queue_hint")),
      items.length ? h("div", { class: "list" }, items.map((r) => h("a", { class: "item", href: `#/leave/${r.id}` },
        h("span", { class: "badge b-pending" }, t("lt_" + r.type)),
        h("div", { class: "grow" }, h("div", { class: "title" }, nm(r)), h("div", { class: "meta" }, when(r), r.type !== "correction" ? ` · ${amountText(r)}` : ""))))) : empty(t("att_queue_empty"))));
  }

  quick.addEventListener("change", () => { if (quick.value !== "custom") { [from.value, to.value] = period(quick.value); load(); } });
  for (const i of [from, to]) i.addEventListener("change", () => { quick.value = "custom"; if (from.value && to.value && from.value <= to.value) load(); else toast(t("err_end_before_start"), "bad"); });
  if (dept) dept.addEventListener("change", load);

  // HR / Admin and managers with people of their own (§7): the monthly PDF / Excel
  const canMonthly = ["hr", "admin"].includes(me.user.role) || me.isApprover || me.hasTeam;
  const lastMonth = (() => { const d = todayIso(); return d.slice(8) <= "05" ? period("last_month")[0].slice(0, 7) : d.slice(0, 7); })();
  el.append(pageHead(t("nav_att_report"),
    canMonthly ? h("button", { class: "btn primary", type: "button", onclick: () => monthlyDialog(lastMonth, source).catch((e) => toast(errText(e), "bad")) }, "📄 ", t("pdf_btn")) : null, h("a", { class: "btn", href: "#/attendance/online" }, "📍 ", t("nav_att_online")), ["hr", "admin", "accounts", "ceo", "chairman"].includes(me.user.role) ? h("a", { class: "btn", href: "#/attendance/allowances" }, "💰 ", t("nav_allowances")) : null, ["hr", "admin", "accounts", "ceo", "chairman"].includes(me.user.role) ? h("a", { class: "btn", href: "#/attendance/overtime" }, "⏱ ", t("nav_overtime")) : null, can.edit() ? h("a", { class: "btn", href: "#/attendance/upload" }, "⬆ ", t("nav_att_upload")) : null, xlsBtn, pdfBtn),
    srcTabs,
    h("section", { class: "card" }, h("div", { class: "fields" }, field(t("period"), quick), field(t("holiday_from"), from), field(t("holiday_to"), to), dept ? field(t("f_department"), dept) : null)),
    out, queue);
  await Promise.all([load(), loadQueue()]);
}
