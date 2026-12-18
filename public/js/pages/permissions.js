// My permissions (#/permissions): one row of tabs — All · Early leave · Late arrival · Personal break · External work task ·
// Remote work · Business trip — each with its count. The tab filters everything under it: the "New request" button opens
// that type's form (inside Permissions), the monthly allowance shows only for the permission types, and the table lists
// only that type with its own columns (cards on a phone). The tab is kept in the address (?type=) and remembered per person.
import { keepQuery, keepTab, keepFilters, qget } from "../nav.js";
import { usageBox } from "../perm-allowance.js";
import { api } from "../api.js";
import { t, getLang } from "../i18n.js";
import { h, clear, select, pageHead, empty, num, dmy, daysText, todayIso, badge, PERMISSIONS } from "../ui.js";
import { countryName } from "../countries.js";
import { summary } from "./requests.js";

export const PERM_TABS = ["all", "early", "late", "break", "mission", "remote", "trip"];
const STATUSES = ["pending", "approved", "rejected", "cancelled"];
const pad = (n) => String(n).padStart(2, "0");
const monthName = (m) => new Intl.DateTimeFormat(getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, m - 1, 1)));
const tabKey = (me) => `hr_perm_tab_${me.user.id}`;
const remembered = (me) => { try { return localStorage.getItem(tabKey(me)); } catch { return null; } };
const remember = (me, v) => { try { localStorage.setItem(tabKey(me), v); } catch { /* private window: not kept */ } };
/** The tab a link or the last visit asks for; All otherwise. */
export const pickTab = (query, me) => [query.get("type"), remembered(me)].find((v) => PERM_TABS.includes(v)) || "all";

const ltr = (s) => `⁦${s}⁩`; // times and dates read left to right in Arabic too
const span = (r) => (r.start_date === r.end_date ? dmy(r.start_date) : `${dmy(r.start_date)} – ${dmy(r.end_date)}`);
const dayCount = (r) => Math.round((Date.parse(r.end_date + "T00:00:00Z") - Date.parse(r.start_date + "T00:00:00Z")) / 864e5) + 1;
const det = (r) => { if (!r.details) return {}; if (typeof r.details === "object") return r.details; try { return JSON.parse(r.details) || {}; } catch { return {}; } };
const fromTo = (r) => (r.early_time ? ltr(`${r.early_time}–${r.end_time || "…"}`) : "—");
const hoursText = (r) => t("hours", { n: num(Math.round((r.minutes / 60) * 100) / 100) });
const where = (r) => { const d = det(r); return [d.country ? countryName(d.country, getLang()) : null, d.city].filter(Boolean).join(" · ") || "—"; };
const detail = (r) => (r.type === "early" ? t("leave_at", { t: r.early_time }) : r.type === "late" ? t("arrive_at", { t: r.early_time }) : r.type === "break" ? fromTo(r)
  : r.type === "mission" ? [fromTo(r), det(r).place].filter(Boolean).join(" · ") : r.type === "trip" ? where(r) : daysText(r.minutes));

/** The columns of each tab: [label key, cell(r)]; the status is always last. */
const COLS = {
  all: [["ptab_c_type", (r) => t("lt_" + r.type)], ["ptab_c_date", (r) => span(r)], ["ptab_c_detail", detail]],
  early: [["ptab_c_date", (r) => dmy(r.start_date)], ["ptab_c_time", (r) => ltr(r.early_time || "—")], ["ptab_c_minutes", (r) => num(r.minutes)]],
  late: [["ptab_c_date", (r) => dmy(r.start_date)], ["ptab_c_time", (r) => ltr(r.early_time || "—")], ["ptab_c_minutes", (r) => num(r.minutes)]],
  break: [["ptab_c_date", (r) => dmy(r.start_date)], ["ptab_c_fromto", fromTo], ["ptab_c_minutes", (r) => num(r.minutes)]],
  mission: [["ptab_c_date", (r) => span(r)], ["ptab_c_fromto", fromTo], ["ptab_c_place", (r) => det(r).place || "—"], ["ptab_c_hours", hoursText]],
  remote: [["ptab_c_dates", (r) => span(r)], ["ptab_c_days", (r) => t("days", { n: num(dayCount(r)) })]],
  trip: [["ptab_c_dates", (r) => span(r)], ["ptab_c_where", where], ["ptab_c_days", (r) => t("days", { n: num(dayCount(r)) })]],
};
/** The tab's table: a heading row and one row per request (a card on a narrow screen, the fields in the same order). */
function table(tab, items) {
  const cols = COLS[tab];
  const box = h("div", { class: `ptab-table ptab-${tab}` });
  box.style.setProperty("--ptab-cols", `${cols.map(() => "minmax(0,1fr)").join(" ")} 140px`);
  box.append(
    h("div", { class: "ptab-thead", role: "row" }, cols.map(([k]) => h("div", { role: "columnheader" }, t(k))), h("div", { role: "columnheader" }, t("ptab_c_status"))),
    h("div", { class: "ptab-list" }, items.map((r) => h("a", { class: "ptab-row", href: `#/leave/${r.id}`, "data-type": r.type },
      cols.map(([k, cell], i) => h("div", { class: `ptab-cell${i === 0 ? " ptab-first" : ""}`, "data-label": t(k) }, cell(r))),
      h("div", { class: "ptab-cell ptab-st" }, badge(r.status))))));
  return box;
}

export async function render(el, _p, { query, me }) {
  let tab = pickTab(query, me);
  remember(me, tab);
  const status = select("status", [["", `${t("status")}: ${t("all")}`], ...STATUSES.map((s) => [s, t("rs_" + s)])], qget(query, "status"));
  const now = todayIso(), thisYear = Number(now.slice(0, 4));
  const years = []; for (let y = thisYear + 1; y >= thisYear - 5; y--) years.push(y);
  const yearSel = select("year", [["", `${t("year")}: ${t("all")}`], ...years.map((y) => [y, String(y)])], qget(query, "year", String(thisYear)));
  const monthSel = select("month", [["", `${t("month")}: ${t("all")}`], ...Array.from({ length: 12 }, (_, i) => [i + 1, monthName(i + 1)])], qget(query, "month", String(Number(now.slice(5, 7)))));
  // this month's permission allowance (used / remaining): on the permission tabs only
  const usage = me.employee ? await api.get("/api/perm-allowance/usage").then((x) => x.usage).catch(() => null) : null;
  const tabs = h("div", { class: "ptab-tabs", role: "tablist", "aria-label": t("my_permissions") });
  // New request: on a type's tab, that type's form directly; on All, a short list of the types to choose from
  const newLink = h("a", { class: "btn primary ptab-new" }, "+ ", t("new_request"));
  const newMenu = h("details", { class: "ptab-newmenu" }, h("summary", { class: "btn primary ptab-new" }, "+ ", t("new_request")),
    h("div", { class: "ptab-menu", role: "menu" }, PERM_TABS.filter((k) => k !== "all").map((k) => h("a", { role: "menuitem", href: `#/permissions/new?type=${k}` }, t("lt_" + k)))));
  const newBtn = me.employee ? h("span", { class: "ptab-newwrap" }) : null;
  const head = h("div"), out = h("div");
  let perm = [], all = []; // perm: early/late/break, tasks and trips (the summary, as before); all: those plus remote work

  const drawTabs = () => tabs.replaceChildren(...PERM_TABS.map((k) => {
    const n = k === "all" ? all.length : all.filter((r) => r.type === k).length;
    return h("button", { type: "button", role: "tab", "data-tab": k, "aria-selected": String(k === tab), onclick: () => setTab(k) },
      h("span", null, t(k === "all" ? "all" : "lt_" + k)), h("span", { class: "ptab-n" }, num(n)));
  }));
  const drawBody = () => {
    if (newBtn) { newLink.setAttribute("href", `#/permissions/new?type=${tab}`); newMenu.open = false; newBtn.replaceChildren(tab === "all" ? newMenu : newLink); }
    const permTab = tab === "all" || PERMISSIONS.includes(tab);
    clear(head).append(...(permTab ? [usage && usage.active ? h("section", { class: "card pa-card" }, h("h2", null, t("pa_title")), usageBox(usage, 0)) : null, summary(perm, true, me.employee)] : []).filter(Boolean));
    const shown = tab === "all" ? all : all.filter((r) => r.type === tab);
    clear(out).append(shown.length ? table(tab, shown) : empty());
  };
  function setTab(k) {
    tab = k; remember(me, k); keepTab({ type: k === "all" ? null : k });
    drawTabs(); drawBody();
    showTab();
  }
  const load = async () => {
    monthSel.disabled = !yearSel.value;
    const qs = new URLSearchParams({ scope: "mine" });
    if (status.value) qs.set("status", status.value);
    if (yearSel.value) {
      const y = yearSel.value, m = monthSel.value;
      qs.set("from", m ? `${y}-${pad(m)}-01` : `${y}-01-01`);
      qs.set("to", m ? `${y}-${pad(m)}-${new Date(Date.UTC(y, m, 0)).getUTCDate()}` : `${y}-12-31`);
    }
    const [a, b] = await Promise.all([api.get(`/api/requests?${qs}&kind=permission`), api.get(`/api/requests?${qs}&kind=attendance`)]);
    perm = a.items;
    all = [...a.items, ...b.items.filter((r) => r.type === "remote")].sort((x, y) => (x.created_at < y.created_at ? 1 : x.created_at > y.created_at ? -1 : y.id - x.id));
    drawTabs(); drawBody();
    showTab();
  };
  // the chosen tab in sight (a phone shows only part of the row)
  const showTab = () => { const b = tabs.querySelector("[aria-selected=true]"); if (b) tabs.scrollLeft += b.getBoundingClientRect().left - tabs.getBoundingClientRect().left - (tabs.clientWidth - b.offsetWidth) / 2; };
  for (const s of [status, yearSel, monthSel]) s.addEventListener("change", load);
  keepFilters([[status, "status"], [yearSel, "year", String(thisYear)], [monthSel, "month", String(Number(now.slice(5, 7)))]]);
  keepQuery({ type: tab === "all" ? null : tab });
  el.append(pageHead(t("my_permissions"), newBtn), h("div", { class: "ptab-bar" }, tabs),
    h("div", { class: "toolbar" }, yearSel, monthSel), head,
    h("h2", { style: { margin: "18px 0 8px" } }, t("history")),
    h("div", { class: "toolbar" }, status), out);
  await load();
  // a phone scrolls the page under the fixed top bar: the tabs stick right below it
  requestAnimationFrame(() => { const top = document.querySelector("header.top"); if (top) el.style.setProperty("--ptab-top", `${top.offsetHeight}px`); showTab(); });
}
