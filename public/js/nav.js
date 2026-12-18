// "Back" returns to exactly where you were. Each history entry is tagged ({ hr: id, d: depth }); a list keeps its tab,
// filters, sort and page in the address (keepQuery / keepFilters, without a new history step); leaving a view saves its
// scroll position and the link that was opened, and coming back to it (the page's Back, the browser's or a phone's
// swipe) puts them back and briefly highlights that row. A pop-up (dialog) is a history step of its own: Back closes it
// and stays on the page.
const KEY = "hr_nav_v1";
let seq = 0, cur = null, curDepth = -1;
const store = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || "{}"); } catch { return {}; } };
const save = (s) => { try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } };
const newId = () => `${Date.now().toString(36)}${(++seq).toString(36)}`;

/** Called by the router before drawing a view: tags the entry; true when we came back to an entry seen before. */
export function enterEntry() {
  const st = history.state;
  if (st && st.hr) {
    cur = st.hr; curDepth = st.d || 0;
    if (st.dlg) { const { dlg, ...rest } = st; history.replaceState(rest, ""); } // a pop-up left behind: this is the page again
    return !!store()[cur];
  }
  cur = newId(); curDepth = curDepth < 0 ? 0 : curDepth + 1;
  history.replaceState({ ...(st || {}), hr: cur, d: curDepth }, "");
  return false;
}
/** Is there an earlier page of the portal in this tab to go back to? */
export const canGoBack = () => !!(history.state && history.state.d > 0);

/** What scrolls the page: once signed in, the content area (#main) scrolls by itself — on a computer beside the menu
 * (each with its own scrollbar on its outer side), on a phone between the top bar and the bottom bar; on the sign-in
 * page and the public pages, the whole window. */
export function pageScroller() {
  const m = document.getElementById("main");
  return m && /auto|scroll/.test(getComputedStyle(m).overflowY) ? m : null;
}
export const pageY = () => { const m = pageScroller(); return m ? m.scrollTop : window.scrollY; };
export function scrollPageTo(y) { const m = pageScroller(); if (m) m.scrollTop = y; else window.scrollTo(0, y); }

/** Remember the scroll position (and the opened link) of the view being left. */
export function leaveEntry() {
  if (!cur) return;
  const s = store(), e = s[cur] || {};
  e.y = pageY(); e.at = Date.now();
  s[cur] = e;
  // keep the store small: the last 80 views
  const keys = Object.keys(s); if (keys.length > 80) keys.sort((a, b) => (s[a].at || 0) - (s[b].at || 0)).slice(0, keys.length - 80).forEach((k) => delete s[k]);
  save(s);
}
function remember(patch) { if (!cur) return; const s = store(); s[cur] = { ...(s[cur] || {}), ...patch, at: Date.now() }; save(s); }

/** After a view is drawn again: back to its scroll position, then highlight the row that was opened. */
export function restoreEntry(main) {
  const e = store()[cur]; if (!e) return false;
  const t0 = Date.now();
  const tryIt = () => {
    const m = pageScroller();
    const tall = (m ? m.scrollHeight - m.clientHeight : document.documentElement.scrollHeight - window.innerHeight) >= (e.y || 0) - 4;
    if (tall || Date.now() - t0 > 3000) {
      scrollPageTo(e.y || 0);
      if (e.open) highlight(main, e.open, t0);
      return;
    }
    setTimeout(tryIt, 80);
  };
  tryIt();
  return true;
}
function highlight(main, href, t0) {
  const a = [...main.querySelectorAll("a[href]")].find((x) => x.getAttribute("href") === href);
  if (!a) { if (Date.now() - t0 < 3000) setTimeout(() => highlight(main, href, t0), 120); return; }
  const row = a.closest("tr, .item, .nt-row, .rq-item, li, .card") || a;
  row.classList.add("back-hit");
  const r = row.getBoundingClientRect();
  if (r.bottom < 0 || r.top > window.innerHeight) row.scrollIntoView({ block: "center" });
  setTimeout(() => row.classList.remove("back-hit"), 2200);
}

/** Note the link a click opens (any link inside the page), so Back can highlight its row. */
export function watchOpens(main) {
  main.addEventListener("click", (ev) => {
    const a = ev.target.closest && ev.target.closest("a[href^='#/']");
    if (a) remember({ open: a.getAttribute("href"), y: pageY() });
  }, true);
}

/** Put part of a view's state into the address (no redraw, no new Back step); empty values are left out. */
export function keepQuery(patch) {
  const [path, qs] = (location.hash.replace(/^#/, "") || "/").split("?");
  const q = new URLSearchParams(qs || "");
  for (const [k, v] of Object.entries(patch)) { if (v === null || v === undefined || v === "" || v === false) q.delete(k); else q.set(k, String(v)); }
  const s = q.toString();
  const url = `${location.pathname}${location.search}#${path}${s ? `?${s}` : ""}`;
  if (url !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(history.state, "", url);
}
/** An option chosen in a page's top bar (its tabs): a Back step of its own, then the address names it — Back / Forward
 * and a shared link open that same option. */
export function newStep() {
  const { dlg, ...st } = history.state || {};
  cur = newId(); curDepth = (curDepth < 0 ? 0 : curDepth) + 1;
  history.pushState({ ...st, hr: cur, d: curDepth }, "", location.href);
}
export function keepTab(patch) { newStep(); keepQuery(patch); }
/** Read a kept value: the default when absent; "-" means "All" (empty) where the default is not empty. */
export const qget = (query, key, def = "") => { const v = query && query.get(key); return v === null || v === undefined ? def : v === "-" ? "" : v; };
/** Keep these controls in the address as they change: [[control, key, defaultValue]…]. */
export function keepFilters(pairs) {
  for (const [el, key, def = ""] of pairs) {
    if (!el) continue;
    const put = () => { const v = el.type === "checkbox" ? (el.checked ? "1" : "0") : el.value; keepQuery({ [key]: String(v) === String(def) ? null : v === "" ? "-" : v }); };
    let tmr = null;
    el.addEventListener("change", put);
    if (el.tagName === "INPUT" && /search|text/.test(el.type)) el.addEventListener("input", () => { clearTimeout(tmr); tmr = setTimeout(put, 250); });
  }
}

/* Pop-ups: Back (or a phone's swipe) closes the open dialog and stays on the page; Esc / ✕ close it as before. */
const opened = [];
const proto = window.HTMLDialogElement && HTMLDialogElement.prototype;
if (proto && !proto.__hrBack) {
  const show = proto.showModal;
  proto.__hrBack = true;
  proto.showModal = function (...a) {
    show.apply(this, a);
    if (this.classList.contains("pdfv") || this.dataset.noBack !== undefined) return; // the PDF preview keeps its own Back
    const n = newId();
    history.pushState({ ...(history.state || {}), dlg: n }, "");
    opened.push({ dlg: this, n });
    this.addEventListener("close", () => {
      const i = opened.findIndex((x) => x.n === n); if (i < 0) return;
      opened.splice(i, 1);
      // closed by its own buttons or Esc: take its history step away (unless a link inside it opened another page)
      setTimeout(() => { if (history.state && history.state.dlg === n) { ignorePop++; history.back(); } }, 0);
    }, { once: true });
  };
}
let ignorePop = 0;
addEventListener("popstate", (ev) => {
  if (ignorePop) { ignorePop--; return; }
  const top = opened[opened.length - 1];
  if (top && (!ev.state || ev.state.dlg !== top.n)) {
    opened.pop();
    const c = new Event("cancel", { cancelable: true });
    top.dlg.dispatchEvent(c); // a confirm box answers "no"
    if (!c.defaultPrevented && top.dlg.open) top.dlg.close();
  }
});
