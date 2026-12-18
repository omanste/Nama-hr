// One table rule for the whole portal (every list or report table, now and new): on a computer each record is one line —
// nothing wraps except the small line under a name — the page uses the full screen width, a long text ends with "…"
// and its full text is in the tooltip, and the action buttons stay on one line in their column. Phones get one card per
// row (the CSS in app.css turns any .table-wrap table into cards). It runs by itself on every ".table-wrap" table the
// app draws (app.js watches the page), so a new page follows it without doing anything.
// Not touched: a table that manages its own layout (SELF below or class "lt-own") and a table you type into (an edit
// grid with inputs). A detail page (a profile, a request, a candidate…) keeps its normal width.
import { onResize } from "./ui.js";

const SELF = ".lt-own, .att-grid, .ol-wrap, .tl-path-wrap, .sl-wrap, .dd-wrap";
// detail and form pages keep the normal page width (their small tables still get the one-line rule)
const NARROW = new Set(["profile", "family", "candidate", "contract-edit", "contract-sign", "request", "voice-item", "assessment", "apply", "careers",
  "home", "guides", "permission-new", "request-new", "trip-new", "voice-new", "onboard-wizard", "onboard-new", "activate", "password", "login", "profile-edit"]);
const MIN = 64; // a column is never cut narrower than this (px)
const phone = () => matchMedia("(max-width: 640px)").matches;
const ACT = "button, a.btn, input, select, textarea, .badge, img, svg"; // cells with these are never cut (actions stay whole)

const qualifies = (wrap) => !wrap.matches(SELF) && !wrap.closest(SELF) && wrap.querySelector("table") &&
  !wrap.querySelector("tbody input:not([type=checkbox]):not([type=radio]), tbody select, tbody textarea");

/** Wrap a text cell's content once, so it can end with "…" (the cell itself can't, in a table that takes its content's width). */
function prepare(table) {
  for (const tr of [...(table.tHead ? table.tHead.rows : []), ...(table.tBodies[0] ? table.tBodies[0].rows : [])]) {
    for (const td of tr.cells) {
      if (td.colSpan > 1 || td.dataset.lt) continue;
      td.dataset.lt = td.querySelector(ACT) || !td.textContent.trim() ? "keep" : "cut";
      if (td.dataset.lt === "cut") { const d = document.createElement("div"); d.className = "lt-cut"; d.append(...td.childNodes); td.append(d); }
    }
  }
}

/** Fit one table: no caps if it fits; otherwise cap the widest text columns just enough (never under MIN), then give every
 * cut cell its full text as a tooltip. */
export function fitTable(wrap) {
  const table = wrap.querySelector("table");
  if (!table || !wrap.isConnected) return;
  wrap.classList.add("lt");
  prepare(table);
  const cuts = [...table.querySelectorAll("td[data-lt=cut] > .lt-cut, th[data-lt=cut] > .lt-cut")];
  for (const c of cuts) c.style.maxWidth = "";
  if (phone() || !wrap.offsetParent) return;
  const excess = wrap.scrollWidth - wrap.clientWidth;
  if (excess > 1) {
    const widest = new Map(); // column → its widest text
    for (const c of cuts) { const i = c.parentElement.cellIndex; widest.set(i, Math.max(widest.get(i) || 0, c.scrollWidth)); }
    const ws = [...widest.values()].filter((w) => w > MIN).sort((a, b) => b - a);
    // the highest cap C that removes the excess: sum of (w - C) over the columns wider than C
    let cap = MIN;
    for (let lo = MIN, hi = ws[0] || MIN; lo <= hi;) {
      const mid = Math.floor((lo + hi) / 2), cut = ws.reduce((s, w) => s + Math.max(0, w - mid), 0);
      if (cut >= excess + 2) { cap = mid; lo = mid + 1; } else hi = mid - 1;
    }
    for (const c of cuts) if ((widest.get(c.parentElement.cellIndex) || 0) > cap) c.style.maxWidth = `${cap}px`;
  }
  for (const c of cuts) {
    const td = c.parentElement, own = td.dataset.ltTitle !== undefined || (td.title && !td.dataset.ltAuto);
    if (own) continue;
    if (c.scrollWidth > c.clientWidth + 1 || [...c.children].some((x) => x.scrollWidth > x.clientWidth + 1)) {
      td.title = c.innerText.replace(/\s*\n+\s*/g, " · ").trim(); td.dataset.ltAuto = "1";
    } else if (td.dataset.ltAuto) { td.removeAttribute("title"); delete td.dataset.ltAuto; }
  }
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
