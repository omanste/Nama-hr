// One table rule for the whole portal (every list or report table, now and new): on a computer each record is one line —
// nothing wraps except the small line under a name — the page uses the full screen width, and the action buttons stay on
// one line in their column. Columns take their content's width: headings on one line (the sort arrow beside the text),
// the name in full (only on a screen really too narrow, after free text has given way, it wraps to two lines — never "…"),
// facts (status, dates, times, durations, numbers, IDs) are never cut; only long free text ends with "…" (full text in the tooltip). A
// click on a row opens its full details under it (what was cut, and what the page or the request adds). Phones get one card per
// row (the CSS in app.css turns any .table-wrap table into cards). It runs by itself on every ".table-wrap" table the
// app draws (app.js watches the page), so a new page follows it without doing anything.
// Not touched: a table that manages its own layout (SELF below or class "lt-own") and a table you type into (an edit
// grid with inputs). A detail page (a profile, a request, a candidate…) keeps its normal width.
import { onResize } from "./ui.js";

const SELF = ".lt-own, .att-grid, .ol-wrap, .tl-path-wrap, .sl-wrap, .dd-wrap";
// detail and form pages keep the normal page width (their small tables still get the one-line rule)
const NARROW = new Set(["profile", "family", "candidate", "contract-edit", "contract-sign", "request", "voice-item", "assessment", "apply", "careers",
  "home", "guides", "permission-new", "request-new", "trip-new", "voice-new", "onboard-wizard", "onboard-new", "activate", "password", "login", "profile-edit"]);
const MIN = 64; // a free-text column is never cut narrower than this (px)
const NAME_MIN = 120; // …that gives way (wrapping to two lines) only when nothing else can
const phone = () => matchMedia("(max-width: 640px)").matches;
// cells with these are never cut (actions, status badges, fields stay whole)
const ACT = "button, a.btn, input, select, textarea, .badge, svg";
// the name of a person: an avatar or a link to the profile
const NAME = ".avatar, img.av, a[href^='#/staff/'], .rl-who, .dt-who, .sl-nm, .pt-bn";
// facts are never cut: dates, times, durations, numbers, IDs (e.g. 18/12/2026, 09:15, 1:25, 3 days, NAMA-881, #42, 12.500)
const FACT = /^[#\d\s/:.,\-–—+×%()←→↔·]*\d[#\d\s/:.,\-–—+×%()←→↔·]*$/;
const FACT_WORDS = /^(\d[\d.,:]*\s*(يوم|أيام|ساعة|ساعات|س|د|دقيقة|دقائق|days?|hours?|hrs?|h|m|min|mins|minutes?|ر\.ع|OMR)?\s*)+$/i;
const ID = /^[A-Z]{2,6}-?\d{1,6}$/;
// a column headed with one of these holds people (no avatar or profile link needed)
const NAME_HEADS = new Set(["الموظف", "Employee", "الاسم", "Name", "الموظفون", "Staff member", "المرشح", "Candidate", "الشخص", "Person"]);
const EMPTY = /^[\s—–\-]*$/;
const NOCLICK = "button, a, input, select, label, textarea, summary, .lt-actions, [data-no-expand]";

const qualifies = (wrap) => !wrap.matches(SELF) && !wrap.closest(SELF) && wrap.querySelector("table") &&
  !wrap.querySelector("tbody input:not([type=checkbox]):not([type=radio]), tbody select, tbody textarea");

const bodyRows = (table) => (table.tBodies[0] ? [...table.tBodies[0].rows].filter((r) => !r.classList.contains("lt-more")) : []);
const headRow = (table) => (table.tHead && table.tHead.rows.length ? table.tHead.rows[table.tHead.rows.length - 1] : null);
/** What a cell holds: "name", "fact" (never cut), "text" (may be cut) or "empty". */
function cellKind(td) {
  const txt = td.textContent.replace(/\s+/g, " ").trim();
  if (td.querySelector(NAME)) return "name";
  if (td.querySelector(ACT)) return "fact";
  if (EMPTY.test(txt)) return "empty";
  if (td.classList.contains("num") || FACT.test(txt) || FACT_WORDS.test(txt) || ID.test(txt)) return "fact";
  return "text";
}
/** Each column's kind, from its body cells (a th with data-lt-col="fact|name|text" decides for its column). */
function columnKinds(table) {
  const head = headRow(table), rows = bodyRows(table), n = head ? head.cells.length : Math.max(0, ...rows.map((r) => r.cells.length));
  const out = [];
  for (let i = 0; i < n; i++) {
    const own = head && head.cells[i] && head.cells[i].dataset.ltCol;
    const ks = rows.map((r) => (r.cells.length === n && r.cells[i] ? cellKind(r.cells[i]) : null)).filter(Boolean);
    const full = ks.filter((k) => k !== "empty");
    const byHead = head && head.cells[i] && NAME_HEADS.has(head.cells[i].textContent.replace(/\s+/g, " ").trim()) ? "name" : "";
    const kind = own || byHead || (full.some((k) => k === "name") ? "name" : full.length && full.filter((k) => k === "fact").length >= full.length * 0.7 ? "fact" : full.length ? "text" : "fact");
    out.push({ kind, sparse: ks.length >= 3 && ks.filter((k) => k === "empty").length > ks.length * 0.6 });
  }
  return out;
}

/** Wrap a cell's content once, so it can end with "…" (the cell itself can't, in a table that takes its content's width).
 *  Fact columns and cells with buttons / badges / fields are never wrapped, so they are never cut. */
function prepare(table) {
  const kinds = columnKinds(table);
  table._ltKinds = kinds;
  const head = headRow(table);
  const cutOne = (td, cut) => {
    if (td.dataset.lt === "cut" && !cut) { const c = td.querySelector(":scope > .lt-cut"); if (c) { td.append(...c.childNodes); c.remove(); } }
    td.dataset.lt = cut ? "cut" : "keep";
    if (cut && !td.querySelector(":scope > .lt-cut")) { const d = document.createElement("div"); d.className = "lt-cut"; d.append(...td.childNodes); td.append(d); }
  };
  if (head) for (const th of head.cells) if (th.colSpan === 1) cutOne(th, false); // a heading is never cut (one line)
  for (const tr of bodyRows(table)) {
    if (tr.cells.length !== kinds.length) continue; // a group or "nothing found" row
    [...tr.cells].forEach((td, i) => {
      if (td.colSpan > 1) return;
      const k = kinds[i] ? kinds[i].kind : "text";
      td.classList.toggle("lt-fact", k === "fact");
      td.classList.toggle("lt-name", k === "name");
      const cut = k !== "fact" && !EMPTY.test(td.textContent) && !td.querySelector("button, a.btn, input, select, textarea, .lt-actions") && (k === "name" || !td.querySelector(".badge"));
      cutOne(td, cut);
    });
  }
}

/** Fit one table. Every column takes its content's width (headings on one line); if the table is wider than its box,
 *  only free text gives way (never under MIN), then the name wraps to two lines (never under NAME_MIN, never "…").
 *  Facts (dates, times, numbers, IDs, status) and headings are never cut; if they alone don't fit, the table scrolls
 *  inside its box. Every cut cell gets its full text as a tooltip. */
export function fitTable(wrap) {
  const table = wrap.querySelector("table");
  if (!table || !wrap.isConnected) return;
  wrap.classList.add("lt");
  prepare(table);
  const kinds = table._ltKinds || [];
  const cuts = [...table.querySelectorAll("td[data-lt=cut] > .lt-cut, th[data-lt=cut] > .lt-cut")];
  for (const c of cuts) { c.style.maxWidth = ""; c.style.minWidth = ""; c.classList.remove("lt-wrap"); }
  setupRows(wrap, table);
  if (phone() || !wrap.offsetParent) { markRows(table); return; }
  const head = headRow(table), rows = bodyRows(table).filter((r) => r.cells.length === kinds.length);
  const capOf = new Map(); // a .lt-cut → its max width (none: headings are never cut)
  const headW = (th) => { const r = document.createRange(); r.selectNodeContents(th); return Math.ceil(r.getBoundingClientRect().width); };
  // too wide: water-fill over what may give way
  const excess = wrap.scrollWidth - wrap.clientWidth;
  if (excess > 1) {
    const items = []; // { cells, w, min }
    kinds.forEach((k, i) => {
      const th = head && head.cells[i], hw = th && th.colSpan === 1 ? headW(th) : 0; // a heading is never cut: its column no narrower
      const own = rows.map((r) => r.cells[i] && r.cells[i].querySelector(":scope > .lt-cut")).filter(Boolean);
      const w = (c) => Math.min(capOf.get(c) || Infinity, c.scrollWidth);
      if (k.kind === "text" && own.length) items.push({ cells: own, w: Math.max(...own.map(w)), min: Math.max(MIN, hw) });
      else if (k.kind === "name" && own.length) items.push({ name: true, cells: own, w: Math.max(...own.map(w)), min: Math.max(NAME_MIN, hw) });
    });
    // free text gives way first; the name (wrapping to two lines) only when that can't free enough
    const fill = (list, need) => {
      const cutAt = (cap) => list.reduce((s, x) => s + Math.max(0, x.w - Math.max(cap, x.min)), 0);
      let cap = 0;
      for (let lo = 0, hi = Math.max(0, ...list.map((x) => x.w)); lo <= hi;) {
        const mid = Math.floor((lo + hi) / 2);
        if (cutAt(mid) >= need + 2) { cap = mid; lo = mid + 1; } else hi = mid - 1;
      }
      for (const x of list) { const m = Math.max(cap, x.min); if (x.w > m) for (const c of x.cells) { c.style.maxWidth = `${m}px`; if (x.name) { c.classList.add("lt-wrap"); c.style.minWidth = `${m}px`; } } }
      return cutAt(cap);
    };
    const names = items.filter((x) => x.name), rest = items.filter((x) => !x.name);
    const freed = fill(rest, excess);
    if (names.length && freed < excess + 2) fill(names, excess - freed);
  }
  // a screen really too narrow (e.g. an iPad upright) and still too wide: headings of two or more words wrap to two
  // lines (never cut) before the table scrolls; on a computer they stay on one line
  if (head) {
    for (const th of head.cells) th.classList.remove("lt-hwrap");
    if (wrap.scrollWidth - wrap.clientWidth > 1) for (const th of head.cells) if (th.colSpan === 1 && /\S\s+\S/.test(th.textContent.trim())) th.classList.add("lt-hwrap");
  }
  for (const c of cuts) {
    const td = c.parentElement, own = td.dataset.ltTitle !== undefined || (td.title && !td.dataset.ltAuto);
    if (own) continue;
    if (c.scrollWidth > c.clientWidth + 1 || [...c.children].some((x) => x.scrollWidth > x.clientWidth + 1)) {
      td.title = c.innerText.replace(/\s*\n+\s*/g, " · ").trim(); td.dataset.ltAuto = "1";
    } else if (td.dataset.ltAuto) { td.removeAttribute("title"); delete td.dataset.ltAuto; }
  }
  markRows(table);
}

/* ---- a row opens its full details under it: what the page gives (table.ltDetail(tr) or a request: tr data-req),
   and anything cut from the row. A click on a button, link, tick box or field doesn't open it. */
let reqDetail = null; // loaded the first time a request row opens
const isCut = (td) => { const c = td.querySelector(":scope > .lt-cut"); return !!c && (c.scrollWidth > c.clientWidth + 1 || [...c.children].some((x) => x.scrollWidth > x.clientWidth + 1)); };
const canOpen = (table, tr) => !tr.hasAttribute("data-lt-click") && !tr.closest("[data-lt-click]") && (!!table.ltDetail || !!tr.dataset.req || [...tr.cells].some(isCut) || tr.classList.contains("lt-open"));
function markRows(table) {
  const head = headRow(table), n = head ? head.cells.length : 0;
  for (const tr of bodyRows(table)) {
    if (tr.cells.length !== n) continue;
    const on = canOpen(table, tr);
    tr.classList.toggle("lt-x", on);
    if (on) { tr.tabIndex = 0; tr.setAttribute("aria-expanded", String(tr.classList.contains("lt-open"))); }
    else { tr.removeAttribute("aria-expanded"); tr.removeAttribute("tabindex"); }
  }
}
async function toggleRow(table, tr) {
  const next = tr.nextElementSibling;
  if (next && next.classList.contains("lt-more")) { next.remove(); tr.classList.remove("lt-open"); tr.setAttribute("aria-expanded", "false"); return; }
  const head = headRow(table);
  const heads = head ? [...head.cells].map((th) => th.textContent.trim()) : [];
  const cut = [...tr.cells].map((td, i) => [heads[i], td]).filter(([, td]) => isCut(td));
  const box = document.createElement("div"); box.className = "lt-detail";
  if (cut.length) {
    const dl = document.createElement("dl"); dl.className = "facts";
    for (const [k, td] of cut) {
      const d = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = k || ""; dd.textContent = td.querySelector(":scope > .lt-cut").innerText.replace(/\s*\n+\s*/g, " · ").trim(); dd.dir = "auto";
      d.append(dt, dd); dl.append(d);
    }
    box.append(dl);
  }
  const more = document.createElement("tr"); more.className = "lt-more";
  const td = document.createElement("td"); td.colSpan = Math.max(1, tr.cells.length); td.append(box); more.append(td);
  tr.after(more); tr.classList.add("lt-open"); tr.setAttribute("aria-expanded", "true");
  const add = async (make) => {
    const slot = document.createElement("div"); slot.className = "lt-detail-more"; box.append(slot);
    try { const n = await make(); if (n) slot.replaceChildren(n); else slot.remove(); } catch (e) { slot.textContent = String((e && e.message) || e); }
  };
  if (table.ltDetail) await add(() => table.ltDetail(tr));
  if (tr.dataset.req) await add(async () => { if (!reqDetail) reqDetail = (await import("./req-detail.js")).requestDetail; return reqDetail(tr.dataset.req); });
  if (!box.childNodes.length) box.append(document.createTextNode("—"));
}
/** A table that keeps its own layout (SELF) but opens its rows with the page's details: table.ltDetail = (tr) => Node. */
export function expandableRows(table) { setupRows(null, table); markRows(table); }
function setupRows(wrap, table) {
  if (table.dataset.ltRows) return;
  table.dataset.ltRows = "1";
  const pick = (e) => {
    if (e.target.closest(NOCLICK)) return null;
    const tr = e.target.closest("tr");
    if (!tr || !tr.parentElement || tr.parentElement.tagName !== "TBODY" || tr.closest("table") !== table || tr.classList.contains("lt-more")) return null;
    return tr.classList.contains("lt-x") ? tr : null;
  };
  table.addEventListener("click", (e) => { const tr = pick(e); if (tr && !(window.getSelection && String(window.getSelection()).length)) toggleRow(table, tr); });
  table.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches("tr.lt-x")) { e.preventDefault(); toggleRow(table, e.target); } });
}

/** Every qualifying table in root: set it up once (it refits whenever its width changes), and widen the page. */
export function lineTables(root, pageName) {
  const main = document.getElementById("main");
  const widen = (x) => { if (main && main.contains(x) && !x.closest("dialog") && !NARROW.has(pageName)) main.classList.add("page-wide"); };
  // a list that draws its own one-line layout (SELF, or a grid marked data-lt-wide such as Approvals) still takes the full width
  for (const x of root.querySelectorAll(`${SELF}, [data-lt-wide]`)) if (x.matches(".table-wrap, [data-lt-wide]")) widen(x);
  for (const wrap of root.querySelectorAll(".table-wrap")) {
    if (!qualifies(wrap)) continue;
    widen(wrap);
    if (wrap.dataset.ltOn) { if (wrap.querySelector("tbody td:not([data-lt]):not([colspan])")) fitTable(wrap); continue; } // new rows in a table already set up
    wrap.dataset.ltOn = "1";
    onResize(wrap, () => fitTable(wrap));
    requestAnimationFrame(() => fitTable(wrap));
    if (document.fonts) document.fonts.ready.then(() => requestAnimationFrame(() => fitTable(wrap)));
  }
}

/** A table that keeps its own fixed layout (colgroup): every column as wide as its widest value, headings on one line;
 *  the room left goes to the columns in `extra`; on a screen really too narrow the columns in `give` ([index, min px], in
 *  that order) give way first ("…", full text in the tooltip), then the name column wraps to two lines (class
 *  "lt-wrapnames" on the table) — a name is never cut. opts: { name, give: [[i, min]…], extra: [i…], nameMin } */
export function fitColumns(table, { name = 0, give = [], extra = [name], nameMin = NAME_MIN } = {}) {
  if (!table || !table.isConnected || phone()) return;
  const cols = [...table.querySelectorAll(":scope > colgroup > col")], head = headRow(table), room = table.parentElement.clientWidth;
  if (!cols.length || !head || !room || head.cells.length !== cols.length) return;
  table.classList.remove("lt-wrapnames");
  table.classList.add("lt-measure"); // every column its content's width for a moment
  const w = [...head.cells].map((th) => Math.ceil(th.getBoundingClientRect().width));
  table.classList.remove("lt-measure");
  const total = w.reduce((a, b) => a + b, 0);
  if (total <= room) { const left = room - total, n = extra.length || 1; extra.forEach((i, k) => { w[i] += Math.floor(left / n) + (k === 0 ? left % n : 0); }); }
  else {
    let over = total - room;
    for (const [i, min] of give) { const g = Math.min(over, Math.max(0, w[i] - min)); w[i] -= g; over -= g; }
    if (over > 0) { const g = Math.min(over, Math.max(0, w[name] - nameMin)); w[name] -= g; if (g > 0) table.classList.add("lt-wrapnames"); }
  }
  cols.forEach((c, i) => { c.style.width = `${w[i]}px`; });
}
