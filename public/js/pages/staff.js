import { keepQuery, keepFilters } from "../nav.js";
import { api } from "../api.js";
import { t, nm, tx, getLang } from "../i18n.js";
import { h, clear, select, pageHead, badge, avatar, empty, dmy, num, toast, onResize } from "../ui.js";
import { letterPage, logoData, makePdf } from "../att-pdf.js";
import { pdfPreview } from "../pdf-preview.js";
import { saveXlsx } from "../xlsx-out.js";
import { expandableRows } from "../table-line.js";

const STATUSES = ["active", "on_leave", "resigned", "terminated", "disabled"];
// the columns, in this order everywhere (screen, Excel, PDF) — Status always last: [key, label]
const COLS = [["emp_no", "f_emp_no"], ["name", "sl_name"], ["dept", "f_department"], ["job", "f_job_title"], ["join", "sl_join"], ["remaining", "sl_remaining"], ["status", "f_status"]];
const CENTER = new Set(["emp_no", "join", "remaining", "status"]);
const STATUS_W = 196; // the live status column at least this wide; wider when a status needs it (never cut)
const NAME_W = 220, NAME_MIN = 160; // the name column: a fixed, sensible width (name, avatar, tag)
// the Excel export: the screen's columns, with "reports to" (the small line under Department) as its own column next to it
const XCOLS = [...COLS.slice(0, 3), ["reports", "sl_reports_to"], ...COLS.slice(3)];
const SORT_KEY = "nama.staffSort";
const loadSort = () => { try { const v = JSON.parse(localStorage.getItem(SORT_KEY)); if (v && COLS.some(([k]) => k === v.key)) return v; } catch {} return { key: "emp_no", dir: 1 }; };
const saveSort = (v) => { try { localStorage.setItem(SORT_KEY, JSON.stringify(v)); } catch {} };

/** HR / Admin: the phone and relationship conversion report, and what still needs a look (each with a link to the person). */
async function phoneReport() {
  let r; try { r = await api.get("/api/admin/phone-report"); } catch { return null; }
  if (!r.report && !r.phones.length && !r.relations.length) return null;
  const R = r.report || { phones: {}, relations: {} };
  const who = (x) => h("a", { href: `#/staff/${x.id}/edit` }, `${x.emp_no} · ${nm(x)}`);
  const left = r.phones.length + r.relations.length;
  return h("details", { class: `card ph-report${left ? " warn" : ""}`, open: left > 0 && left <= 20 },
    h("summary", null, h("b", null, t("ph_report")), left ? h("span", { class: "pill" }, left) : " ✓"),
    r.report ? h("p", { class: "sub" }, t("ph_report_counts", { c: R.phones.converted || 0, o: R.phones.ok || 0, r: R.phones.review || 0, rc: R.relations.converted || 0, ro: R.relations.ok || 0, rr: R.relations.review || 0 })) : null,
    r.phones.length ? [h("h3", null, t("ph_review_phones")), h("ul", null, r.phones.map((x) => h("li", null, who(x), ` — ${t("f_" + x.field)}: `, h("span", { dir: "ltr" }, x.value))))] : null,
    r.relations.length ? [h("h3", null, t("ph_review_rel")), h("ul", null, r.relations.map((x) => h("li", null, who(x), ` — «${x.value}»`)))] : null,
    !left ? h("p", { class: "sub" }, t("ph_none_left")) : null);
}

export async function render(el, _p, { can, query }) {
  if (!can.edit()) throw { status: 403 };
  const L = getLang(), other = L === "ar" ? "en" : "ar";
  // one name per row, in the language of the screen; the other language (tagged) only when it is missing
  const nameOf = (e) => { const own = String(e[`name_${L}`] || "").trim(), alt = String(e[`name_${other}`] || "").trim(); return own ? { text: own, tag: "" } : { text: alt, tag: alt ? `(${other.toUpperCase()})` : "" }; };
  const deptOf = (e) => (L === "ar" ? e.dept_ar || e.dept_en : e.dept_en || e.dept_ar) || "";
  const two = (e, k) => (L === "ar" ? e[`${k}_ar`] || e[`${k}_en`] : e[`${k}_en`] || e[`${k}_ar`]) || "";
  const repOf = (e) => two(e, "reports");
  const jobOf = (e) => tx(e.job_title) || "";
  // whole days, rounded down: 44.41 shows as 44
  const daysLeft = (e) => { const v = (e.remaining || 0) / D; return v < 0 ? Math.ceil(v - 1e-6) : Math.floor(v + 1e-6); };
  let R = await api.get("/api/staff-list"), D = R.day || 480;
  const sel = (name, opts, value, label) => select(name, opts, value, { "aria-label": label });
  const status = sel("status", [["current", `${t("filter_status")}: ${t("sl_current")}`], ["", `${t("filter_status")}: ${t("all")}`], ...STATUSES.map((s) => [s, `${t("filter_status")}: ${t("st_" + s)}`])], (query.get("status") === "all" ? "" : query.get("status") ?? "current"), t("filter_status"));
  const depts = [...new Map(R.items.filter((e) => e.department_id).map((e) => [e.department_id, deptOf(e)])).entries()].sort((a, b) => a[1].localeCompare(b[1], L));
  const dept = sel("dept", [["", `${t("filter_dept")}: ${t("all")}`], ...depts.map(([id, n]) => [String(id), n])], query.get("dept") || "", t("filter_dept"));
  const jobs = [...new Set(R.items.map(jobOf).filter(Boolean))].sort((a, b) => a.localeCompare(b, L));
  const job = sel("job", [["", `${t("sl_filter_job")}: ${t("all")}`], ...jobs.map((j) => [j, j])], query.get("job") || "", t("sl_filter_job"));
  const q = h("input", { type: "search", placeholder: t("sl_search"), "aria-label": t("sl_search"), value: query.get("q") || "" });
  // the sort: from the address first (Back returns to it), else the one this device used last
  const qSort = /^-?[a-z_]+$/.test(query.get("sort") || "") && COLS.some(([k]) => k === query.get("sort").replace(/^-/, "")) ? { key: query.get("sort").replace(/^-/, ""), dir: query.get("sort").startsWith("-") ? -1 : 1 } : null;
  let sort = qSort || loadSort(), nowF = query.get("now") || "";
  const out = h("div", { class: "sl-out" });
  onResize(out, () => fit()); // measured when the list shows on screen or changes size, not only once
  const fold = (v) => String(v || "").toLowerCase().replace(/[\u064B-\u0652\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");
  function shown() {
    const s = fold(q.value.trim());
    return R.items.filter((e) => (status.value === "current" ? ["active", "on_leave"].includes(e.status) : !status.value || e.status === status.value)
      && (!dept.value || String(e.department_id) === dept.value) && (!job.value || jobOf(e) === job.value)
      && (!s || [e.name_ar, e.name_en, e.emp_no].some((v) => fold(v).includes(s))) && (!nowF || (live(e) && live(e).code === nowF)));
  }
  const coll = new Intl.Collator(L === "ar" ? "ar" : "en", { numeric: true, sensitivity: "base" }); // NAMA-2 before NAMA-10
  const value = (e, k) => ({ emp_no: e.emp_no, name: nameOf(e).text, dept: deptOf(e), job: jobOf(e), join: e.join_date, remaining: e.remaining, status: STATUSES.indexOf(e.status) })[k];
  const sorted = (list) => [...list].sort((a, b) => {
    const x = value(a, sort.key), y = value(b, sort.key), blank = (v) => v === null || v === undefined || v === "";
    if (blank(x) || blank(y)) return blank(x) - blank(y); // empty values last, either way
    const r = typeof x === "number" && typeof y === "number" ? x - y : coll.compare(String(x), String(y));
    return (r || coll.compare(String(a.emp_no), String(b.emp_no))) * sort.dir;
  });
  const setSort = (key) => { sort = { key, dir: sort.key === key ? -sort.dir : 1 }; saveSort(sort); keepQuery({ sort: `${sort.dir < 0 ? "-" : ""}${sort.key}` }); draw(); };
  // the text of each cell, the same for the screen and the files
  // the live status: where a current person is right now (from today's attendance); others keep their employment status
  const NOW_CLASS = { on_duty: "b-approved", checked_out: "b-disabled", on_break: "b-pending", excused: "b-on_leave", on_leave: "b-on_leave", mission: "b-mission", trip: "b-mission", remote: "b-mission",
    holiday: "b-disabled", rest: "b-disabled", not_in: "b-pending", absent: "b-rejected", pending: "b-pending",
    missing_in: "b-pending", no_record: "b-disabled", exempt: "b-disabled", unknown: "b-disabled", no_checkout: "b-pending" };
  const live = (e) => (["active", "on_leave"].includes(e.status) && e.now && NOW_CLASS[e.now.code] ? e.now : null);
  const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const nowText = (n, full) => t("now_" + n.code) + (n.code === "on_duty" || n.code === "excused" ? (n.in !== undefined && n.in !== null ? ` ${hm(n.in)}` : "") : n.code === "checked_out" ? ` ${hm(n.out)}` : n.code === "on_break" && n.since ? ` ${n.since}` : "")
    + (n.code === "on_duty" && n.where ? ` · ${placeText(n, full)}` : ""); // the latest "Update location": in the office (which site), outside, an external task
  // "في المكتب الرئيسي منذ 10:40" / "في المكتب (تقريبي) منذ …" / "خارج المكتب منذ 09:25" / "مهمة خارجية منذ …"
  const placeText = (n, full) => {
    const site = n.site ? (L === "ar" ? n.site.name_ar || n.site.name_en : n.site.name_en || n.site.name_ar) : "";
    const label = n.where === "office_approx" ? (full && site ? `${t("adl_st_office")} (${site}${L === "ar" ? "، " : ", "}${t("adl_approx_word")})` : t("adl_st_office_approx")) : n.where === "office" ? (site ? t("adl_in_site", { s: site }) : t("adl_st_office")) : t("adl_st_" + n.where); // approximate: the site name only in the tooltip, to keep the cell at two lines
    return `${label}${n.since && !(n.in !== undefined && n.in !== null && hm(n.in) === n.since) ? ` ${t("now_since", { t: n.since })}` : ""}`; // no "since" when it is the check-in time itself
  };
  const statusText = (e) => (live(e) ? nowText(live(e)) : t("st_" + e.status));
  // the tooltip: always the full status (it may wrap in the cell), then any detail
  const tipOf = (e, n) => [nowText(n, true), n.code === "no_checkout" ? `${t("att_in")} ${hm(n.in)} · ${t("now_expected_out", { t: hm(n.expectedOut) })}` : n.code === "no_record" ? t("now_no_record_tip", { d: n.lastUpload ? dmy(n.lastUpload) : "—" }) : null, R.clock ? t("now_as_of", { t: R.clock }).replace(/:\s*$/, "") : null].filter(Boolean).join("\n");
  const statusBadge = (e) => (live(e) ? h("span", { class: `badge ${NOW_CLASS[live(e).code]}`, title: tipOf(e, live(e)) }, nowText(live(e))) : badge(e.status, "st_"));
  const cellText = (e, k) => k === "emp_no" ? e.emp_no || "—" : k === "name" ? (nameOf(e).text ? nameOf(e).text + (nameOf(e).tag ? ` ${nameOf(e).tag}` : "") : "—")
    : k === "dept" ? deptOf(e) || "—" : k === "reports" ? repOf(e) || "—" : k === "head" ? two(e, "head") || "—" : k === "mgr" ? two(e, "mgr") || "—"
    : k === "job" ? jobOf(e) || "—" : k === "join" ? dmy(e.join_date) : k === "remaining" ? t("days", { n: num(daysLeft(e)) }) : statusText(e);
  function draw() {
    const list = sorted(shown());
    const counts = Object.fromEntries(STATUSES.map((s) => [s, list.filter((e) => e.status === s).length]));
    // and right now: how many are on duty, out, on leave, on a task… (as of the time shown)
    const nowCounts = {}; for (const e of list) { const n = live(e); if (n) nowCounts[n.code] = (nowCounts[n.code] || 0) + 1; }
    const nowLine = R.clock || Object.keys(nowCounts).length ? h("div", { class: "sl-now" }, h("span", { class: "muted sl-asof" }, t("now_as_of", { t: R.clock || "" })),
      Object.keys(NOW_CLASS).filter((k) => nowCounts[k]).map((k) => h("button", { type: "button", class: `badge ${NOW_CLASS[k]}${nowF === k ? " on" : ""}`, onclick: () => { nowF = nowF === k ? "" : k; keepQuery({ now: nowF }); draw(); } }, `${t("now_" + k)} · ${num(nowCounts[k])}`))) : null;
    const summary = h("div", null, h("p", { class: "sub sl-count" }, t("sl_total", { n: num(list.length) }), " · ", STATUSES.filter((s) => counts[s]).map((s) => `${t("st_" + s)} ${num(counts[s])}`).join(" · ")), nowLine);
    if (!list.length) return clear(out).append(summary, empty());
    if (matchMedia("(max-width: 640px)").matches) { // cards only on a phone
      clear(out).append(summary, h("div", { class: "list sl-cards" }, list.map((e) => h("a", { class: "item", href: `#/staff/${e.id}` }, // no photo here: the whole width for the name
        h("div", { class: "grow" }, h("div", { class: "title sl-nm" }, h("span", null, nameOf(e).text || "—"), nameOf(e).tag ? h("small", { class: "sl-tag" }, nameOf(e).tag) : null),
          h("div", { class: "meta" }, [e.emp_no, deptOf(e), jobOf(e)].filter(Boolean).join(" · ")),
          repOf(e) ? h("div", { class: "meta" }, `${t("sl_reports_to")}: ${repOf(e)}`) : null,
          h("div", { class: "meta row", style: { gap: "6px" } }, statusBadge(e), `${t("sl_join")}: ${dmy(e.join_date)} · ${cellText(e, "remaining")}`))))));
      // a name too long for the card: a slightly smaller font, never cut or broken
      const shrink = () => out.querySelectorAll(".sl-cards .sl-nm").forEach((n) => { n.style.fontSize = ""; n.style.whiteSpace = ""; let px = parseFloat(getComputedStyle(n).fontSize); while (n.scrollWidth > n.clientWidth + 1 && px > 12) { px -= 0.5; n.style.fontSize = `${px}px`; } if (n.scrollWidth > n.clientWidth + 1) n.style.whiteSpace = "normal"; }); // a very long name wraps rather than shrinking out of reach
      requestAnimationFrame(shrink); setTimeout(shrink, 900); if (document.fonts) document.fonts.ready.then(() => requestAnimationFrame(shrink));
      return;
    }
    const th = ([k, label]) => h("th", { class: CENTER.has(k) ? "c" : null, "aria-sort": sort.key === k ? (sort.dir > 0 ? "ascending" : "descending") : "none" },
      h("button", { class: "th-sort", type: "button", onclick: () => setSort(k) }, t(label), h("span", { class: "arrow", "aria-hidden": "true" }, sort.key === k ? (sort.dir > 0 ? "▲" : "▼") : "↕")));
    clear(out).append(summary, h("div", { class: "table-wrap sl-wrap" }, h("table", { class: "sl-table" },
      h("colgroup", null, h("col", { style: "width:104px" }), h("col", { style: "width:240px" }), h("col"), h("col"), h("col", { style: "width:108px" }), h("col", { style: "width:104px" }), h("col", { style: `width:${STATUS_W}px` }), h("col", { style: "width:62px" })),
      h("thead", null, h("tr", null, COLS.map(th), h("th", null, ""))),
      h("tbody", null, list.map((e) => h("tr", { "data-emp": e.id },
        h("td", { class: "c mono" }, e.emp_no || "—"),
        h("td", { class: "sl-nm" }, h("a", { href: `#/staff/${e.id}`, title: [nameOf(e).text, nameOf(e).tag].filter(Boolean).join(" ") }, avatar(e, 28), h("span", { class: "sl-nmt" }, nameOf(e).text || "—"), nameOf(e).tag ? h("small", { class: "sl-tag" }, nameOf(e).tag) : null)),
        h("td", { class: "cut", title: [deptOf(e), repOf(e) && `${t("sl_reports_to")}: ${repOf(e)}`].filter(Boolean).join("\n") }, deptOf(e) || "—", repOf(e) ? h("small", { class: "sl-rep" }, "↳ ", repOf(e)) : null), h("td", { class: "cut", title: jobOf(e) }, jobOf(e) || "—"),
        h("td", { class: "c" }, dmy(e.join_date)), h("td", { class: "c" }, cellText(e, "remaining")), h("td", { class: "c sl-st", title: live(e) ? tipOf(e, live(e)) : statusText(e) }, statusBadge(e)),
        h("td", { class: "c" }, h("a", { class: "btn small", href: `#/staff/${e.id}/edit`, title: t("edit"), "aria-label": t("edit") }, "✎"))))))));
    // a click on a row (not on the name link or the edit button) opens the full details under it
    const tbl = out.querySelector(".sl-table"), byId = new Map(list.map((e) => [String(e.id), e]));
    tbl.ltDetail = (tr) => {
      const e = byId.get(tr.dataset.emp); if (!e) return null;
      const row = (k, v) => (v ? h("div", null, h("dt", null, t(k)), h("dd", { dir: "auto" }, v)) : null);
      return h("dl", { class: "facts" }, row("employee", [nameOf(e).text, nameOf(e).tag].filter(Boolean).join(" ")), row("emp_no_short", e.emp_no),
        row("f_department", deptOf(e)), row("sl_reports_to", repOf(e)), row("f_job_title", jobOf(e)),
        row("status", live(e) ? tipOf(e, live(e)) : statusText(e)));
    };
    expandableRows(tbl);
    requestAnimationFrame(fit);
  }
  // the portal font arrives after the first drawing (and is wider): measure again then
  if (document.fonts) document.fonts.addEventListener("loadingdone", () => { if (out.isConnected) requestAnimationFrame(fit); });
  // the Name column as wide as the widest name as drawn (avatar and tag included); if that leaves Department and Job title
  // too little room on this screen, the names get a slightly smaller font — never a second line, never cut
  function fit() {
    const tb = out.querySelector(".sl-table"); if (!tb) return;
    const col = tb.querySelectorAll("col")[1], cells = [...tb.querySelectorAll("td.sl-nm")]; if (!cells.length) return;
    const cs = getComputedStyle(cells[0]), pad = parseFloat(cs.paddingInlineStart) + parseFloat(cs.paddingInlineEnd);
    const room = tb.parentElement.clientWidth - (104 + 108 + 104 + STATUS_W + 62) - 2 * 120; // the other columns, and at least 120 px each for Department and Job title
    // the status column: as wide as the widest status shown (a status is never cut)
    const stCol = tb.querySelectorAll("col")[6], badges = [...tb.querySelectorAll("td.sl-st .badge")];
    const stW = Math.max(STATUS_W, Math.ceil(Math.max(0, ...badges.map((b) => b.scrollWidth))) + 20);
    if (stCol) stCol.style.width = `${stW}px`;
    // the name: a fixed width (as wide as the widest name, at most NAME_W); a longer name ends with "…" (full name in its
    // tooltip and in the row's details) — the room left goes to Department and Job title
    tb.style.setProperty("--sl-name", "14px");
    const need = Math.ceil(Math.max(...cells.map((td) => td.firstChild.scrollWidth)) + pad + 2);
    col.style.width = `${Math.max(NAME_MIN, Math.min(need, NAME_W, room + (STATUS_W - stW)))}px`;
    // Department and Job title share what is left by their content (an empty column doesn't take half)
    const [cD, cJ] = [2, 3].map((i) => tb.querySelectorAll("col")[i]);
    const left = tb.parentElement.clientWidth - (104 + parseFloat(col.style.width) + 108 + 104 + stW + 62);
    const needOf = (i) => Math.ceil(Math.max(60, ...[...tb.querySelectorAll(`tbody tr:not(.lt-more) > td:nth-child(${i + 1})`)].map((td) => [...td.childNodes].reduce((w, n) => Math.max(w, n.nodeType === 1 ? n.scrollWidth : (() => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().width; })()), 0)))) + 20;
    const nD = needOf(2), nJ = needOf(3);
    if (cD && cJ && left > 0) {
      const j = nD + nJ <= left ? nJ + Math.floor((left - nD - nJ) / 2) : Math.max(100, Math.min(nJ, Math.round(left * nJ / (nD + nJ))));
      cJ.style.width = `${j}px`; cD.style.width = `${Math.max(100, left - j)}px`;
    }
  }
  // a family member's code typed in the search (NAMA-105-F1, or part of it such as 105-F1): family members are not on
  // this list, so the match is shown above it with a link to the family member
  const famHint = h("div", { class: "fam-hint", hidden: true });
  let famTimer;
  const famLookup = () => {
    clearTimeout(famTimer);
    const v = q.value.trim();
    if (!/-?\s*F\s*\d+\s*$/i.test(v) || !/\d.*F/i.test(v)) { famHint.hidden = true; return; }
    famTimer = setTimeout(async () => {
      try {
        const r = await api.get(`/api/family-visas?q=${encodeURIComponent(v)}`);
        const hits = r.items.filter((x) => x.code).slice(0, 5);
        famHint.replaceChildren(...(hits.length ? [h("span", { class: "sub" }, t("fam_staff_hint")), ...hits.map((x) => h("a", { class: "btn small", href: `#/family/${x.id}` },
          h("span", { class: "dep-code", dir: "ltr" }, x.code), " ", (L === "ar" ? x.name_ar || x.name_en : x.name_en || x.name_ar) || ""))] : []));
        famHint.hidden = !hits.length;
      } catch { famHint.hidden = true; }
    }, 250);
  };
  let timer;
  q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(draw, 150); famLookup(); });
  for (const s of [status, dept, job]) s.addEventListener("change", draw);
  // the filters and search in the address, so Back (from a profile) returns to the same list
  status.addEventListener("change", () => keepQuery({ status: status.value === "current" ? null : status.value || "all" }));
  keepFilters([[dept, "dept"], [job, "job"], [q, "q"]]);
  addEventListener("resize", () => { if (out.isConnected) { clearTimeout(timer); timer = setTimeout(draw, 150); } });
  const stamp = () => new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10); // Muscat date
  const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (x) { toast(x.message || String(x), "error"); } finally { btn.disabled = false; } };
  const xlsBtn = h("button", { class: "btn", type: "button" }, t("sl_export_xlsx"));
  const pdfBtn = h("button", { class: "btn", type: "button" }, t("sl_export_pdf"));
  xlsBtn.onclick = () => busy(xlsBtn, async () => {
    const list = sorted(shown());
    await saveXlsx([{ name: t("sl_title_short"), center: XCOLS.map(([k], i) => (CENTER.has(k) ? i : -1)).filter((i) => i >= 0), rows: [XCOLS.map(([, l]) => t(l)), ...list.map((e) => XCOLS.map(([k]) => cellText(e, k)))] }], `nama-staff-list-${stamp()}.xlsx`);
  });
  // the preview: the status filter can be changed in it (the page's other filters apply)
  pdfBtn.onclick = () => {
    const st = select("status", [...status.options].map((o) => [o.value, o.textContent]), status.value);
    pdfPreview({ title: t("sl_title_short"), options: [{ label: t("filter_status"), control: st }],
      make: (onStep) => { status.value = st.value; draw(); return staffPdf(sorted(shown()), { R, cellText, nameOf, stamp, onStep }); } });
  };
  const report = await phoneReport();
  const miss = R.missing || {}, missList = [["department", "sl_miss_dept"], ["job_title", "sl_miss_job"], ["join_date", "sl_miss_join"], ["name_ar", "sl_miss_name_ar"], ["name_en", "sl_miss_name_en"]].filter(([k]) => miss[k]);
  el.append(pageHead(t("staff_title"), h("div", { class: "row" }, xlsBtn, pdfBtn)), report,
    missList.length ? h("details", { class: "card sl-missing" }, h("summary", null, t("sl_missing_title")), h("p", { class: "sub" }, missList.map(([k, l]) => t(l, { n: num(miss[k]) })).join(" · "))) : null,
    h("div", { class: "toolbar" }, q, status, dept, job), famHint, out);
  draw(); famLookup();
  // the live statuses refresh every minute while the list is open (filters, sort and scroll stay as they are)
  const tick = setInterval(async () => {
    if (!out.isConnected) { clearInterval(tick); return; }
    if (document.hidden) return;
    try { R = await api.get("/api/staff-list"); D = R.day || D; if (out.isConnected) draw(); } catch { /* try again next minute */ }
  }, 60000);
}

/** The PDF: the letterhead, the totals by status, then the table (same columns and rules as the screen), page numbers. */
async function staffPdf(list, { R, cellText, nameOf, stamp, onStep }) {
  const logo = await logoData();
  const head = { title: `${t("sl_pdf_title")}`, period: dmy(stamp()), range: "", generated: R.generated_at || new Date().toISOString(), by: nm(R.by), note: t("sl_confidential") };
  const counts = STATUSES.map((s) => [s, list.filter((e) => e.status === s).length]).filter(([, n]) => n);
  // the Name column fits the longest name at the PDF's font; very long names get a slightly smaller font, never two lines
  const c = document.createElement("canvas").getContext("2d");
  let px = 11; const w = () => { c.font = `600 ${px}px 'Plex PDF', sans-serif`; return Math.max(...list.map((e) => c.measureText(cellText(e, "name")).width), 80) + 16; };
  let nameW = w(); while (nameW > 380 && px > 8.5) { px -= 0.5; nameW = w(); }
  const PER = 18, pages = [];
  for (let i = 0; i < Math.max(1, list.length); i += PER) {
    const chunk = list.slice(i, i + PER);
    pages.push(letterPage(head, logo, [
      h("style", null, `.sl td,.sl th{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;vertical-align:middle;height:24px}.sl th{white-space:normal;line-height:1.2}.sl td.n{font-size:${px}px;overflow:visible;text-overflow:clip;font-weight:600}.sl .c{text-align:center}.sl .s{text-align:start;padding-inline:6px}.sl .b{display:inline-block;border-radius:9px;padding:1px 8px;font-size:9.5px}.sl .b-active{background:#DDF1E5;color:#1F7A4D}.sl .b-on_leave{background:#DDE8F3;color:#2C5C8A}.sl .b-resigned{background:#FBEBCF;color:#A86500}.sl .b-terminated{background:#FBE1DE;color:#B42318}.sl .b-disabled{background:#eef1f0;color:#5b6b68}.sl small{color:#8a9794;font-weight:400;margin-inline-start:4px}.stc{display:flex;gap:14px;flex-wrap:wrap;margin:4px 0 8px;font-size:11px}.stc b{font-size:13px;margin-inline-end:4px}`),
      h("h2", null, t("sl_total", { n: num(list.length) }), list.length > PER ? h("small", null, `${num(i + 1)}–${num(Math.min(i + PER, list.length))} / ${num(list.length)}`) : null),
      h("div", { class: "stc" }, counts.map(([s, n]) => h("span", null, h("b", null, num(n)), t("st_" + s)))),
      h("table", { class: "sl", style: "table-layout:fixed;width:100%" },
        h("colgroup", null, h("col", { style: "width:80px" }), h("col", { style: `width:${Math.ceil(nameW)}px` }), h("col"), h("col"), h("col", { style: "width:82px" }), h("col", { style: "width:84px" }), h("col", { style: "width:96px" })),
        h("thead", null, h("tr", null, COLS.map(([k, l]) => h("th", { class: CENTER.has(k) ? "c" : "s" }, t(l))))),
        h("tbody", null, chunk.map((e) => h("tr", null, COLS.map(([k]) => k === "status" ? h("td", { class: "c" }, h("span", { class: `b b-${e.status}` }, cellText(e, "status")))
          : k === "name" ? h("td", { class: "s n" }, nameOf(e).text || "—", nameOf(e).tag ? h("small", null, nameOf(e).tag) : null)
          : h("td", { class: CENTER.has(k) ? "c" : "s" }, cellText(e, k))))))),
    ]));
  }
  return makePdf(pages, `nama-staff-list-${stamp()}.pdf`, onStep);
}
