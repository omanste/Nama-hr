// App shell: session, layout (header, sidebar / bottom bar), hash router.
import { setCompOn } from "./comp-ui.js";
import { outChip } from "./checkin.js";
import { watchPhones } from "./phone.js";
import { watchIosFixed } from "./ios-fixed.js";
import { api, staleVersion, checkVersion, forgetAnswers } from "./api.js";
import { t, setLang, getLang, nm, has } from "./i18n.js";
import { h, clear, errText, empty, confirm } from "./ui.js";
import { refreshPush, maybeAskForPush } from "./push.js";
import { enterEntry, leaveEntry, restoreEntry, watchOpens, scrollPageTo } from "./nav.js";
import { lineTables } from "./table-line.js";
import { cardExports } from "./table-export.js";

const ROUTES = [
  ["/login", "login", { bare: true }],
  ["/password", "password", { bare: true }],
  ["/activate/:token", "activate", { bare: true, public: true }],
  ["/forgot", "forgot", { bare: true, public: true }],
  ["/password-link/:token", "password-link", { bare: true, public: true }],
  ["/onboarding/me", "onboard-wizard"],
  ["/onboarding", "onboarding"],
  ["/", "home"],
  ["/me", "profile", { me: true }],
  ["/staff", "staff"],
  ["/staff/new", "onboard-new"],
  ["/staff/new/full", "profile-edit"],
  ["/staff/:id", "profile"],
  ["/staff/:id/edit", "profile-edit"],
  ["/leave", "requests", { scope: "mine", kind: "leave" }],
  ["/requests", "requests-log", { scope: "all" }],
  ["/team", "requests-log", { scope: "team" }],
  ["/leave/new", "request-new"],
  ["/permissions", "permissions"], // one row of tabs: every permission type, external task, remote work and business trip
  ["/permissions/new", "permission-new"],
  ["/reports", "reports"],
  ["/voice", "voice"],
  ["/voice/new", "voice-new"],
  ["/voice/:id", "voice-item"],
  ["/leave/:id", "request"],
  ["/approvals", "approvals"],
  ["/law", "law"], // القوانين واللوائح: alerts (Admin, HR, the CEO, the legal advisor)
  ["/law/:id", "law"],
  ["/notifications", "notifications"],
  ["/import", "import"],
  ["/settings", "settings"],
  ["/settings/:tab", "settings"],
  ["/settings/:tab/dept/:dept", "settings"], // a department's edit page, under the Settings tabs
  ["/hr-backup", "hr-backup"],
  ["/users", "users"],
  ["/audit", "audit"],
  ["/system-health", "system-health"], // Admin only: server, database, backups, jobs, response times
  ["/cap-reviews", "cap-reviews"],
  ["/leave-balances", "leave-balances"],
  ["/calendar", "calendar"],
  ["/attendance", "attendance"],
  ["/attendance/why", "att-why-page"],
  ["/attendance/correction", "att-request", { kind: "correction" }],
  // these forms open inside Permissions now (its tabs); the old addresses still work
  ["/attendance/mission", "go", { to: "/permissions/new", type: "mission" }],
  ["/attendance/remote", "go", { to: "/permissions", type: "remote" }],
  ["/trip/new", "go", { to: "/permissions/new", type: "trip" }],
  ["/trip-rules", "trip-rules"],
  ["/attendance/report", "att-report"],
  ["/attendance/online", "att-online"],
  ["/attendance/allowances", "att-allow"],
  ["/attendance/overtime", "att-overtime"],
  ["/attendance/upload", "att-upload"],
  ["/profile-changes", "profile-changes"],
  ["/family/:id", "family"],
  ["/family-visas", "family-visas"],
  ["/doc-tracker", "doc-tracker"],
  ["/hr-updates", "updates"],
  ["/hr-updates/guides", "guides"],
  ["/hr-updates/guides/:id", "guides"],
  ["/org-chart", "org-chart"],
  ["/departments", "departments"],
  ["/departments/:dept", "departments"], // a department's edit page
  ["/pantry", "pantry"],
  ["/pantry/menu", "pantry-menu"],
  ["/pantry/reports", "pantry-reports"],
  ["/menu", "menu"],
  // التوظيف · Recruitment: candidates, interviews, contracts; the candidate signs from a link (no login)
  ["/recruitment", "recruitment"],
  ["/recruitment/jobs", "job-descriptions"],
  ["/job-titles/match", "job-match"],
  ["/vacancy/:id", "vacancy"], // a vacancy: new (a full page), or its page (details, edit, link and QR, its applicants)
  ["/candidate/:id", "candidate"],
  ["/assessment/:id", "assessment"],
  ["/contract/:id", "contract-edit"],
  ["/contract-sign/:id", "contract-sign"],
  ["/sign/:token", "contract-sign", { bare: true, public: true, candidate: true }],
  ["/apply/:token", "apply", { bare: true, public: true }], // a vacancy's public application link
  ["/careers", "careers", { bare: true, public: true }], // الوظائف · Careers: every open vacancy (on/off in Settings › Recruitment)
].map(([pattern, page, opts = {}]) => {
  const keys = [];
  const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "$");
  return { re, keys, page, opts };
});

const VIEW_ALL = ["hr", "accounts", "ceo", "chairman", "consultant", "admin"];
export const state = { me: null };
export const can = {
  viewAll: () => VIEW_ALL.includes(state.me?.user.role),
  edit: () => ["hr", "admin"].includes(state.me?.user.role),
  admin: () => state.me?.user.role === "admin",
  approve: () => state.me && (state.me.isApprover || ["ceo", "chairman", "admin", "hr"].includes(state.me.user.role) || state.me.pendingApprovals > 0),
  staffList: () => can.viewAll() || !!state.me?.isApprover,
};

function navItems() {
  const me = state.me;
  // every role gets the same staff pages (Home with check-in, leave, permissions, attendance, profile); a role only adds
  // its work screens — the office boy's is Pantry orders, right after Home
  const items = [["#/", "nav_home", "home"]];
  if (me.user.role === "pantry") items.push(["#/pantry", "pt_nav_queue", "cup"]);
  // the Chairman has no leave in the portal; he and the CEO are outside the fingerprint policy
  if (me.employee && !me.noLeave) items.push(["#/leave", "nav_leave", "leave"], ["#/permissions", "nav_permissions", "clock"]);
  if (me.employee && !me.attendanceExempt) items.push(["#/attendance", "nav_attendance", "finger"]);
  if (can.approve()) items.push(["#/approvals", "nav_approvals", "check", me.pendingApprovals]);
  if (me.employee || ["hr", "ceo", "chairman", "admin"].includes(me.user.role)) items.push(["#/voice", "nav_voice", "chat", me.voiceInbox]);
  if (can.edit()) items.push(["#/staff", "nav_staff", "people"]); // the Staff tab: HR and Admin only
  if (me.law && me.law.view) items.push(["#/law", "law_nav", "book", me.law.mine]); // laws & regulations: alerts (the legal advisor sees only these)
  if (can.edit()) items.push(["#/onboarding", "ob_list_title", "user", me.pendingOnboarding]); // new employees: activation, incomplete, to review
  if (me.orgChart && me.orgChart.view) items.push(["#/org-chart", "nav_org", "org"]); // Admin, HR, management; staff when Admin allows
  if (can.edit()) items.push(["#/departments", "departments", "org"]); // HR and Admin: departments, their Manager and Department head
  if (can.edit()) items.push(["#/family-visas", "fam_list_title", "people"]); // HR and Admin: the staff's family members and their visas
  if (me.recruitment && me.recruitment.show) items.push(["#/recruitment", "rec_nav", "people", me.recruitment.total]); // HR; the interviewers, the CEO and the Chairman: what waits for them
  if (me.docs && (me.docs.people || me.docs.company)) items.push(["#/doc-tracker", "dt_title", "list"]); // the PRO duty, HR, Admin (and the CEO / Chairman for company documents)
  items.push(["#/calendar", "nav_calendar", "leave"]); // everyone: holidays, occasions, birthdays and their own leave
  if (can.viewAll()) items.push(["#/requests", "rl_title", "list"]); // the requests log (HR / Admin: everyone)
  else if (me.isApprover || me.hasTeam) items.push(["#/team", "rl_title", "list"]); // a manager: their team
  if (can.viewAll() || me.isApprover || me.hasTeam) items.push(["#/reports", "nav_reports", "chart"]); // the Permissions report (and Staff Voice figures)
  if (["hr", "admin", "ceo", "chairman", "consultant", "accounts"].includes(me.user.role) || me.isApprover) items.push(["#/attendance/report", "nav_att_report", "chart", me.pendingHr]);
  if (["hr", "admin", "ceo", "chairman", "consultant", "accounts"].includes(me.user.role) || me.isApprover || me.hasTeam) items.push(["#/attendance/online", "nav_att_online", "finger"]);
  if (["hr", "admin", "accounts", "ceo", "chairman"].includes(me.user.role)) items.push(["#/attendance/allowances", "nav_allowances", "list"], ["#/attendance/overtime", "nav_overtime", "clock"], ["#/leave-balances", "lb_title", "leave"]);
  if (can.edit()) items.push(["#/profile-changes", "nav_profile_changes", "check", me.pendingProfileChanges], ["#/cap-reviews", "nav_cap_reviews", "clock", me.pendingCapReviews], ["#/import", "nav_import", "upload"]);
  // HR system updates: the updates log (HR and Admin) and the user guides (everyone — each sees their role's guides)
  items.push(can.edit() ? ["#/hr-updates", "nav_hr_updates", "book"] : ["#/hr-updates/guides", "gd_title", "book"]);
  if (["hr", "admin"].includes(me.user.role)) items.push(["#/pantry", "pt_nav_queue", "cup"]); // the live pantry orders
  if (["hr", "admin", "ceo", "chairman"].includes(me.user.role)) items.push(["#/pantry/reports", "pt_reports", "cup"]); // pantry reports (and the menu for HR / Admin)
  if (can.admin()) items.push(["#/settings", "nav_settings", "gear"], ["#/users", "nav_users", "key"], ["#/hr-backup", "nav_hr_backup", "upload"]);
  if (can.admin()) items.push(["#/audit", "nav_audit", "clock"]); // the system audit log: Admin only
  if (can.admin()) items.push(["#/system-health", "nav_system_health", "chart"]); // System health: Admin only
  if (me.employee) items.push(["#/me", "nav_me", "user"]); // my profile is always the last entry
  return items;
}
export const menuItems = navItems;

const ICONS = {
  home: "M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z", leave: "M7 3v3M17 3v3M4 8h16M5 5h14v16H5z", user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 9a8 8 0 0 1 16 0",
  check: "M4 12l5 5L20 6", cup: "M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8zm13 2h1.5a2.5 2.5 0 0 1 0 5H17M7 3v2M10 3v2M13 3v2", org: "M9.5 3h5v4h-5zM3 17h5v4H3zm6.5 0h5v4h-5zM16 17h5v4h-5zM12 7v5M5.5 17v-5h13v5M12 12v5", people: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 10a7 7 0 0 1 14 0M17 3.5a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-4-6.3",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01", book: "M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5zm0 16a2 2 0 0 1 2-2h13v2H6a2 2 0 0 1-2-2zM8 7h7M8 11h5", upload: "M12 16V4m0 0-5 5m5-5 5 5M4 20h16", gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm8-3 2-1-2-4-2 .5-1.5-1L16 4h-4l-.5 2.5-1.5 1L8 7 6 11l2 1-.1 1.5L6 15l2 4 2-.5 1.5 1L12 22h4l.5-2.5 1.5-1 2 .5 2-4-2-1z",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  finger: "M12 11v4a6 6 0 0 1-1 3.5M8.5 21A9 9 0 0 0 9 13v-2a3 3 0 0 1 6 0v1M15.5 20a14 14 0 0 0 .5-4M5 17.5A8 8 0 0 0 6 13v-2a6 6 0 0 1 11-3.3M19 16v-3a6 6 0 0 0-.4-2",
  chat: "M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12zM8 11h8M8 14h5",
  key: "M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7z", clock: "M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", bell: "M6 17V11a6 6 0 1 1 12 0v6l2 2H4zM10 21h4", more: "M5 12h.01M12 12h.01M19 12h.01",
};
export const icon = (name, size = 20) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("width", size); svg.setAttribute("height", size); svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor"); svg.setAttribute("stroke-width", "1.8"); svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", ICONS[name] || ""); svg.append(p);
  return svg;
};

let pushChecked = false;
// a tapped pop-up that couldn't navigate the open window asks it to go there
if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.go) location.hash = e.data.go; });
export async function loadMe() {
  state.me = await api.get("/api/me");
  setCompOn(state.me.comp_on); // compensation choices on/off (Settings › Business trips & compensation)
  if (!pushChecked) { pushChecked = true; refreshPush(); } // keep this device's pop-ups current
  // not on for this device yet: offer it (after the page has drawn; not while the password must be changed)
  if (!state.me.user.mustChange) setTimeout(() => maybeAskForPush(), 1500);
  if (state.me.user.lang && state.me.user.lang !== getLang()) await setLang(state.me.user.lang); // its texts may still be loading
  return state.me;
}

let unread = 0;
async function pollNotifications() {
  if (!state.me || state.me.user.mustChange) return;
  try {
    const n = await api.get("/api/notifications?limit=1");
    if (n.unread !== unread) window.dispatchEvent(new CustomEvent("hr:notifications", { detail: n.unread }));
    unread = n.unread;
    const b = document.querySelector(".bell .count");
    if (b) { b.textContent = unread > 9 ? "9+" : unread; b.hidden = !unread; }
  } catch {}
}
setInterval(pollNotifications, 60000);
// back on the screen (the phone unlocked, the tab chosen again): the bell catches up at once
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pollNotifications(); });

function header() {
  const me = state.me;
  return h("header", { class: "top" },
    h("div", { class: "topbar" },
      h("a", { class: "mark", href: "#/", "aria-label": t("company") },
        h("img", { src: "/logo-wordmark.png", alt: t("company"), height: 36 }),
        h("span", { class: "app" }, t("app_name"))),
      me.env === "dev" || me.env === "test" ? h("span", { class: "dev" }, t("dev_badge")) : null,
      h("span", { class: "spacer" }),
      me.employee && !me.attendanceExempt ? outChip() : null,
      // order from the pantry, from any page (not for the office boy himself)
      me.employee && me.user.role !== "pantry" ? h("button", { class: "hbtn pantry-btn", type: "button", title: t("pt_order"), "aria-label": t("pt_order"), onclick: () => import("./pantry.js").then((m) => m.openOrder()) },
        "☕", h("span", { class: "hide-phone" }, " ", t("pt_order"))) : null,
      h("a", { class: "hbtn bell", href: "#/notifications", "aria-label": t("nav_notifications") }, icon("bell"), h("span", { class: "count", hidden: !unread }, unread)),
      // on a phone the theme and the language move to «More» (the top bar has no room for them)
      themeButton("hbtn hide-narrow"),
      // the language: «EN» / «ع» on a phone, the full name on a wider screen
      h("button", { class: "hbtn lang-btn", type: "button", onclick: toggleLang, lang: getLang() === "ar" ? "en" : "ar", title: t("lang_toggle"), "aria-label": t("lang_toggle") },
        h("span", { class: "lang-short" }, getLang() === "ar" ? "EN" : "ع"), h("span", { class: "lang-long" }, t("lang_toggle"))),
      h("div", { class: "who" },
        h("span", { class: "who-name" }, nm(me.employee) || me.user.username, h("span", { class: "role" }, t("role_" + me.user.role))),
        h("a", { class: "hbtn hide-phone", href: state.me && state.me.employee ? "#/me?sec=security" : "#/password", title: t("change_password"), "aria-label": t("change_password") }, "🔑"),
        h("button", { class: "hbtn", type: "button", onclick: signOut }, t("sign_out")))));
}

// The side menu keeps where it was scrolled when a page opens (it is drawn again with the page): the same scroll
// position, and the active item is brought into view (centred, gently) only when it is outside the visible part —
// after a refresh or a link, never when the clicked item is already visible.
const MENU_Y = "hr_menu_y";
function keptMenuY(root) {
  const side = root.querySelector("nav.side");
  if (side) return side.scrollTop;
  try { const y = Number(sessionStorage.getItem(MENU_Y)); return Number.isFinite(y) ? y : 0; } catch { return 0; }
}
function keepMenu(root, y) {
  const side = root.querySelector("nav.side");
  if (!side) return;
  side.addEventListener("scroll", () => { try { sessionStorage.setItem(MENU_Y, String(side.scrollTop)); } catch { /* private mode */ } }, { passive: true });
  const place = () => {
    if (!side.isConnected || !side.clientHeight) return;
    side.scrollTop = y;
    const a = side.querySelector('a[aria-current="page"]');
    if (!a) return;
    const s = side.getBoundingClientRect(), r = a.getBoundingClientRect();
    if (r.top < s.top || r.bottom > s.bottom) side.scrollTo({ top: side.scrollTop + (r.top - s.top) - (side.clientHeight - r.height) / 2, behavior: "smooth" });
  };
  place();
}

function sidebar(path) {
  return h("nav", { class: "side", "aria-label": "main" },
    navItems().map(([href, key, ic, count]) => h("a", { href, "aria-current": isCurrent(href, path) ? "page" : null }, icon(ic), h("span", null, t(key)), count ? h("span", { class: "pill" }, count) : null)));
}
function bottomBar(path) {
  const items = navItems();
  // whoever approves gets Approvals second on the bar (with its count); Permission then lives under More (and on Home)
  const appr = items.find(([href]) => href === "#/approvals");
  const primary = appr ? [items[0], appr, ...items.filter(([href]) => href !== "#/" && href !== "#/approvals" && href !== "#/permissions")].slice(0, 4) : items.slice(0, 4);
  // anything waiting inside More shows as a count on More
  const hidden = items.filter((x) => !primary.includes(x)).reduce((n, x) => n + (Number(x[3]) || 0), 0);
  return h("nav", { class: "bottom", "aria-label": "main" },
    primary.map(([href, key, ic, count]) => h("a", { href, "aria-current": isCurrent(href, path) ? "page" : null, "aria-label": t(key) }, h("span", { class: "ic" }, icon(ic, 22), count ? h("span", { class: "dot" }, count) : null), h("span", null, t(has(key + "_short") ? key + "_short" : key)))),
    h("a", { href: "#/menu", "aria-current": path === "/menu" ? "page" : null, "aria-label": t("nav_more") }, h("span", { class: "ic" }, icon("more", 22), hidden ? h("span", { class: "dot" }, hidden) : null), h("span", null, t("nav_more"))));
}
const matches = (href, path) => { const p = href.slice(1); return p === "/" ? path === "/" : path === p || path.startsWith(p + "/"); };
// the most specific menu entry wins (My attendance vs Attendance reports)
const isCurrent = (href, path) => matches(href, path) && !navItems().some(([o]) => o.length > href.length && matches(o, path));

/** Sun / moon button: switches light and dark (kept on this device). */
export function themeButton(cls) {
  const dark = () => window.hrTheme && window.hrTheme.current() === "dark";
  const label = () => t(dark() ? "theme_light" : "theme_dark");
  const b = h("button", { class: cls, type: "button", "aria-label": label(), title: label(), onclick: () => {
    window.hrTheme && window.hrTheme.toggle();
    b.textContent = dark() ? "☀️" : "🌙"; b.setAttribute("aria-label", label()); b.title = label();
  } }, dark() ? "☀️" : "🌙");
  return b;
}

export async function toggleLang() {
  const next = getLang() === "ar" ? "en" : "ar";
  await setLang(next); // the other language's texts, if they haven't arrived yet
  if (state.me) { state.me.user.lang = next; api.put("/api/me/lang", { lang: next }).catch(() => {}); }
  render();
}
export async function signOut() {
  try { await api.post("/api/logout"); } catch {}
  state.me = null;
  location.hash = "#/login";
}

function match(path) {
  for (const r of ROUTES) {
    const m = r.re.exec(path);
    if (m) return { ...r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

let renderSeq = 0;
export async function render() {
  const seq = ++renderSeq;
  forgetAnswers(); // a new page reads everything fresh (another person may have changed it)
  const root = document.getElementById("app");
  const path = (location.hash.replace(/^#/, "") || "/").split("?")[0];
  const route = match(path);
  if (route && route.opts.public) state.me = null; // the activation link: whoever was signed in on this browser, it's someone new
  if (!state.me && path !== "/login" && !(route && route.opts.public)) {
    try { await loadMe(); } catch (e) { if (e.status === 401) { location.hash = "#/login"; return; } if (e.error !== "must_change_password") { root.replaceChildren(h("div", { class: "empty" }, errText(e))); return; } }
  }
  if (state.me && state.me.user.mustChange && path !== "/password" && path !== "/login") { location.hash = "#/password"; return; }
  // someone still completing their first profile: where it stands may have changed (HR returned or approved it)
  else if (state.me && state.me.onboarding && state.me.onboarding.state !== "approved" && !(route && route.opts.public)) { try { await loadMe(); } catch {} }
  if (!route) { location.hash = "#/"; return; }
  const back = enterEntry(); // a view seen before (Back / Forward): its scroll and the opened row come back
  const main = h("main", { id: "main", tabindex: "-1" }, h("div", { class: "loading" }, t("loading")));
  pageName = route.page;
  watchOpens(main);
  const menuY = keptMenuY(root);
  if (route.opts.bare || !state.me) root.replaceChildren(h("div", { class: "bare" }, main));
  else root.replaceChildren(header(), h("div", { class: "shell" }, sidebar(path), main), bottomBar(path));
  document.documentElement.classList.toggle("has-shell", !(route.opts.bare || !state.me)); // the menu and the content scroll apart (computer)
  document.documentElement.classList.toggle("st-fixed", route.page === "settings" && !!state.me && !route.opts.bare); // Settings: the tabs stay put, only the content under them scrolls
  keepMenu(root, menuY);
  document.title = `${t("app_name")} · ${t("company")}`;
  try {
    const mod = await import(`./pages/${route.page}.js`);
    if (seq !== renderSeq) return;
    const view = h("div", { class: "view" });
    // pages pass optional sections as null; never render them as text
    view.append = (...xs) => Element.prototype.append.apply(view, xs.flat().filter((x) => x !== null && x !== undefined && x !== false));
    await mod.render(view, route.params, { me: state.me, can, opts: route.opts, query: new URLSearchParams(location.hash.split("?")[1] || "") });
    if (seq !== renderSeq) return;
    // a new person who hasn't sent their profile to HR yet: a reminder on every page
    const ob = state.me && state.me.onboarding;
    if (ob && ["active", "returned"].includes(ob.state) && path !== "/onboarding/me" && !route.opts.bare)
      view.prepend(h("div", { class: `note ob-banner ${ob.state === "returned" ? "bad" : ""}`, role: "status" },
        h("span", { class: "grow" }, ob.state === "returned" ? t("ob_banner_returned", { n: ob.note || "" }) : t("ob_banner")),
        h("a", { class: "btn small primary", href: "#/onboarding/me" }, t("ob_banner_btn"))));
    clear(main).append(view);
    if (!route.opts.bare) main.focus({ preventScroll: true });
    if (!(back && restoreEntry(main))) scrollPageTo(0);
  } catch (e) {
    if (seq !== renderSeq) return;
    console.error(e);
    clear(main).append(e && e.status === 403 ? empty(t("forbidden")) : e && e.status === 404 ? empty(t("not_found")) : empty(errText(e)));
  }
  pollNotifications();
}

// Every page with options at the top (tabs, sections, report kinds): its title and that bar of options stay at the top
// while the content under them scrolls; an option opens its content below the bar (the page draws it there) and is in
// the address (keepTab / the route). Settings keeps its own fixed tabs (st-fixed).
const TOPBAR = "[role=tablist], .st-bar, .page-tabs";
function pageBar(view) {
  if (!view || !view.isConnected || document.documentElement.classList.contains("st-fixed") || view.querySelector(":scope > .page-bar")) return;
  const kids = [...view.children];
  const isBar = (x) => x.matches(TOPBAR) || (!x.matches("section, .card, .table-wrap") && x.querySelector(TOPBAR) && !x.querySelector("table, section.card"));
  let head = kids.findIndex((x) => x.classList.contains("page-head"));
  // the bar: right under the title (a short note or a filter line may sit between), not a box of content; a page whose
  // title is a large box (a profile) keeps only its bar of options at the top
  let bar = head < 0 ? -1 : kids.findIndex((x, i) => i > head && i <= head + 3 && isBar(x));
  if (bar < 0) { bar = kids.findIndex((x, i) => i <= 3 && x.matches(TOPBAR)); head = bar; }
  if (bar < 0) return;
  const wrap = h("div", { class: "page-bar" });
  kids[head].before(wrap);
  wrap.append(...kids.slice(head, bar + 1));
}
// A sticky bar is "stuck" once the page has scrolled and the bar sits at the top of its scrolling area; only then does it
// paint the band above it (app.css .stuck), so it never covers the content above a bar still in its place.
const STICKY = ".page-bar, .apv-card>.apv-head";
function markStuck() {
  for (const b of document.querySelectorAll(STICKY)) {
    let box = b.parentElement;
    while (box && box !== document.body && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    const scroller = box && box !== document.body ? box : document.scrollingElement;
    // a sticky bar stops under the scrolling area's top padding (the gap the band covers)
    const top = (scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top + scroller.clientTop) + (parseFloat(getComputedStyle(scroller).paddingTop) || 0);
    b.classList.toggle("stuck", scroller.scrollTop > 0 && b.getBoundingClientRect().top <= top + 1);
  }
}
let stuckQueued = false;
const queueStuck = () => { if (!stuckQueued) { stuckQueued = true; requestAnimationFrame(() => { stuckQueued = false; markStuck(); }); } };
document.addEventListener("scroll", queueStuck, { capture: true, passive: true });
addEventListener("resize", queueStuck);
// phones: tables turn into stacked cards, so every cell needs its column name as a label
function labelTables(root) {
  for (const table of root.querySelectorAll(".table-wrap:not(.keep-table) table")) {
    const heads = [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim());
    for (const tr of table.querySelectorAll("tbody tr:not(.lt-more)")) [...tr.children].forEach((td, i) => { if (heads[i] && !td.hasAttribute("data-label")) td.setAttribute("data-label", heads[i]); });
  }
}
// …and on a computer every list table keeps one line per record (the shared table rule in table-line.js)
let ltQueued = false, pageName = "";
new MutationObserver(() => {
  labelTables(document.getElementById("app"));
  pageBar(document.querySelector("#main > .view"));
  queueStuck();
  if (!ltQueued) { ltQueued = true; requestAnimationFrame(() => { ltQueued = false; lineTables(document.getElementById("app"), pageName); cardExports(document.getElementById("app"), state.me); }); }
}).observe(document.getElementById("app"), { childList: true, subtree: true });
// phone ⇄ tablet/desktop (rotation, split screen): pages that pick a layout in code redraw
matchMedia("(min-width: 900px)").addEventListener("change", () => render());

/** Refresh the cached /api/me (e.g. after approvals change the badge) and redraw. */
export async function refreshMe() { try { await loadMe(); } catch {} }

let initialLang = "ar";
try { initialLang = localStorage.getItem("hr_lang") || "ar"; } catch {}
setLang(initialLang);
/* A new version was deployed while this page was open: reload once, at a safe moment — when the person moves to another
 * page (the hash stays, so they land on the page they tapped), or when the app comes back to the screen after a while
 * with nothing typed on the page and no window open. Never twice for the same version (no loop). */
let dirty = false;
document.addEventListener("input", (e) => { if (e.target.closest && e.target.closest("#main, dialog")) dirty = true; }, true);
document.addEventListener("change", (e) => { if (e.target.closest && e.target.closest("#main, dialog")) dirty = true; }, true);
function reloadIfStale() {
  const v = staleVersion(); if (!v) return false;
  try { if (sessionStorage.getItem("hr_reload_to") === v) return false; sessionStorage.setItem("hr_reload_to", v); } catch { return false; }
  leaveEntry(); location.reload(); return true;
}
/* A page with changes not saved yet (the Departments page): guardLeave(() => true while there are any). Moving to another
 * page asks first (no: the address goes back, nothing changes); closing or reloading the tab asks too (the browser's own question). */
let leaveGuard = null, lastHash = location.hash;
export const guardLeave = (fn) => { leaveGuard = fn; };
const mustAsk = () => { try { return !!(leaveGuard && leaveGuard()); } catch { return false; } };
window.addEventListener("beforeunload", (e) => { if (mustAsk()) { e.preventDefault(); e.returnValue = ""; } });
window.addEventListener("hashchange", async () => {
  if (mustAsk()) {
    const to = location.hash;
    history.replaceState(null, "", lastHash || "#/"); // stay on the page while asking
    if (!(await confirm(t("unsaved_leave_q"), { okText: t("unsaved_leave_ok"), danger: true }))) return;
    leaveGuard = null; location.hash = to; return;
  }
  leaveGuard = null; lastHash = location.hash;
  if (reloadIfStale()) return; dirty = false; leaveEntry(); render();
});
let hiddenAt = 0;
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
  if (!hiddenAt || Date.now() - hiddenAt < (window.__hrStaleAfter ?? 5 * 60e3)) return;
  hiddenAt = 0;
  if (!(await checkVersion())) return;
  if (!dirty && !document.querySelector("dialog[open]")) reloadIfStale(); // otherwise: at the next page change
});
// the scroll position is also noted as it changes (a phone may drop the page before "hashchange")
let scrollT = null;
// (on a computer the content area scrolls, not the window: a scroll doesn't bubble, so it is caught on the way down)
document.addEventListener("scroll", (e) => { if (e.target !== document && e.target.id !== "main") return; clearTimeout(scrollT); scrollT = setTimeout(leaveEntry, 250); }, { passive: true, capture: true });
watchPhones(document.body); // every phone field: country + number
watchIosFixed(); // iPhone: the bottom bar back at the bottom after the keyboard closes
render();
