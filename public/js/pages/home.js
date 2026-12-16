import { api } from "../api.js";
import { t, nm, tx } from "../i18n.js";
import { leaveSections } from "./profile.js";
import { checkinCard } from "../checkin.js";
import { h, num, daysOf, daysText, balDays, balText, dmy, badge, when, amountText, empty, todayIso, avatar, pager } from "../ui.js";
import { depName, daysPill } from "../family.js";

export const balanceHero = (leave, { apply = true } = {}) => h("section", { class: "card hero", "aria-label": t("bal_available") },
  h("div", { class: "lbl" }, t("bal_available")),
  h("div", { class: "big" }, num(balDays(leave.available)), h("small", null, t("days", { n: "" }).trim())),
  h("div", { class: "lbl" }, t("leave_year", { d: dmy(leave.yearStart) })),
  h("div", { class: "facts" },
    fact("bal_remaining", leave.remaining), fact("bal_entitlement", leave.entitlement), fact("bal_carried", leave.carried),
    fact("bal_used", leave.used), fact("bal_pending", leave.pending), leave.extra ? fact("bal_extra", leave.extra) : null,
    leave.adjustments ? fact("bal_adjustments", leave.adjustments) : null,
    leave.encashed ? fact("bal_encashed", leave.encashed) : null,
    leave.accrual?.mode === "daily" ? fact("bal_accrued_year", leave.accrual.accruedThisYear) : null),
  leave.accrual?.mode === "daily" ? accrualNote(leave) : null,
  apply ? h("div", { class: "row hero-actions" }, h("a", { class: "btn gold", href: "#/leave/new" }, t("apply_leave")), h("a", { class: "btn ghost-light", href: "#/permissions/new" }, t("apply_permission")), h("a", { class: "btn ghost-light", href: "#/permissions/new?type=mission" }, t("lt_mission")), h("a", { class: "btn ghost-light", href: "#/permissions/new?type=trip" }, t("lt_trip"))) : null);
// daily accrual: how it is earned, when earning starts, and the cap warning
const accrualNote = (leave) => {
  const a = leave.accrual, today = todayIso();
  const lines = [a.from && a.from > today ? t("acc_starts", { d: dmy(a.from) }) : a.from ? t("acc_per_month", { n: num(daysOf(a.perMonth)) }) : t("acc_no_join")];
  if (leave.available >= a.cap - 1e-6) lines.push(t("acc_at_cap", { n: num(balDays(a.cap)) }));
  else if (leave.available >= a.warn - 1e-6) lines.push(t("acc_near_cap", { n: num(balDays(a.cap)) }));
  return h("div", { class: "lbl acc-note" }, lines.join(" · "));
};
const fact = (key, min) => h("div", null, h("b", null, num(balDays(min))), h("span", null, t(key)));

export const requestItem = (r, showName = false) => h("a", { class: "item", href: `#/leave/${r.id}` },
  h("div", { class: "grow" },
    h("div", { class: "title" }, showName ? `${nm(r)} · ` : "", t("lt_" + r.type)),
    h("div", { class: "meta" }, when(r), " · ", amountText(r))),
  badge(r.status));


export async function render(el, _p, { me, can }) {
  el.append(h("h1", null, t("hello", { name: nm(me.employee) || me.user.username })));
  const jobs = [];
  // online check-in / check-out: first, it's the day's first thing to do
  if (me.employee && !me.attendanceExempt) jobs.push(checkinCard());
  // the office boy's work screen: his open pantry orders, one tap away
  if (me.user.role === "pantry") jobs.push(api.get("/api/pantry/queue").then((Q) => {
    const fresh = Q.open.filter((o) => o.status === "new").length, mine = Q.open.filter((o) => o.accepted_by === Q.me).length;
    return h("a", { class: "card pt-home", href: "#/pantry" }, h("span", { class: "pt-emoji", "aria-hidden": "true" }, "☕"),
      h("div", { class: "grow" }, h("h2", null, t("pt_nav_queue")), h("div", { class: "sub" }, t("pt_home_new", { n: num(fresh) }), " · ", t("pt_home_mine", { n: num(mine) }))),
      h("span", { class: "btn primary" }, t("pt_home_open")));
  }).catch(() => null));
  // HR / Admin: new employees' profiles waiting for review
  if (me.pendingOnboarding) jobs.push(Promise.resolve(h("a", { class: "card tile alert ob-home", href: "#/onboarding?tab=review", "data-ob-home": "" },
    h("div", { class: "n" }, num(me.pendingOnboarding)), h("div", { class: "l" }, t("ob_home_tile")))));
  // the PRO (and HR / Admin): documents expiring within 30 days (or already expired) — opens the document tracker
  if (me.docs && (me.docs.people || me.docs.company)) jobs.push(api.get("/api/doc-tracker/summary").then((S) => h("a", { class: `card tile dt-home ${S.soon ? "alert" : "good"}`, href: "#/doc-tracker?box=soon", "data-dt-home": "" },
    h("div", { class: "n" }, num(S.soon)), h("div", { class: "l" }, t("dt_home_box")),
    S.expired ? h("div", { class: "sub" }, t("dt_home_expired", { n: num(S.expired) })) : null)).catch(() => null));
  // colleagues' birthdays in the next 5 days (never your own) — so the team can prepare a surprise
  jobs.push(api.get("/api/birthdays/upcoming").then(({ items }) => {
    if (!items.length) return null;
    const today = todayIso();
    const left = (d) => Math.round((Date.parse(d) - Date.parse(today)) / 864e5);
    return h("a", { class: "card bday", href: "#/calendar", style: { display: "block", textDecoration: "none", color: "inherit" } },
      h("h2", null, t("birthdays_soon")),
      h("div", { class: "list" }, items.map((b) => h("div", null, "🎂 ", h("b", null, nm(b)), " · ", dmy(b.date).slice(0, 5), " · ",
        left(b.date) === 0 ? t("today") : left(b.date) === 1 ? t("tomorrow") : t("in_n_days", { n: num(left(b.date)) })))));
  }).catch(() => null));
  // my leave balance, leave by type, permissions and request history
  if (me.employee && !me.noLeave) jobs.push(api.get(`/api/employees/${me.employee.id}`).then((p) => h("div", { class: "grid" }, leaveSections(p, { own: true, limit: 10 }))));
  else jobs.push(Promise.resolve(h("div", { class: "note" }, t("no_profile"))));

  // tiles: tap one to list its records right below (50 a page)
  const panel = h("div");
  const person = (e, meta, href = `#/staff/${e.id}`, extra = null) => h("a", { class: "item", href }, avatar(e, 36), h("div", { class: "grow" }, h("div", { class: "title" }, nm(e)), h("div", { class: "meta" }, meta)), extra);
  const lists = {};
  let current = null;
  function open(key) {
    current = current === key ? null : key;
    for (const b of el.querySelectorAll(".tile[data-key]")) b.setAttribute("aria-pressed", String(b.dataset.key === current));
    if (!current) { panel.replaceChildren(); return; }
    const L = lists[current];
    panel.replaceChildren(h("section", { class: "card" },
      h("div", { class: "card-head" }, h("h2", null, L.title, " ", h("span", { class: "badge" }, num(L.items.length))), L.href ? h("a", { href: L.href }, t("view_all")) : null),
      pager(L.items, L.row)));
  }
  const tileBtn = (key, n, label, cls = "") => h("button", { class: `card tile ${cls}`, type: "button", "data-key": key, "aria-pressed": "false", onclick: () => open(key) }, h("div", { class: "n" }, num(n)), h("div", { class: "l" }, label));
  const reqRow = (r) => requestItem(r, true);
  if (can.viewAll()) {
    jobs.push(Promise.all([api.get("/api/employees"), api.get("/api/requests?scope=all&status=pending"), api.get("/api/expiring"),
      can.approve() ? api.get("/api/requests?scope=approvals") : Promise.resolve({ items: [] }), api.get("/api/cap-reviews?status=pending"),
      can.edit() ? api.get("/api/family-visas").catch(() => null) : Promise.resolve(null)]).then(([emps, pend, exp, appr, caps, fam]) => {
      const active = emps.items.filter((e) => e.status === "active" || e.status === "on_leave");
      const noJoin = active.filter((e) => !e.join_date);
      const under30 = active.filter((e) => e.under_30_in_2y);
      Object.assign(lists, {
        approvals: { title: t("pending_approvals"), items: appr.items, row: reqRow, href: "#/approvals" },
        staff: { title: t("staff_count"), items: active, row: (e) => person(e, [e.emp_no, tx(e.job_title)].filter(Boolean).join(" · "), `#/staff/${e.id}`, h("span", { class: "num" }, balText(e.remaining))), href: "#/staff" },
        pending: { title: t("all_pending"), items: pend.items, row: reqRow, href: "#/requests?status=pending" },
        expiring: { title: t("ids_expiring"), items: exp.items, row: (x) => person(x.employee, [t("dt_" + x.what), dmy(x.expiry)].join(" · "), `#/staff/${x.employee.id}`,
          h("span", { class: `badge ${x.days <= 0 ? "b-rejected" : "b-pending"}` }, x.days <= 0 ? t("doc_expired") : t("in_days", { n: num(x.days) }))) },
        nojoin: { title: t("missing_join"), items: noJoin, row: (e) => person(e, t("no_join_date"), `#/staff/${e.id}/edit`) },
        caps: { title: t("pending_reviews"), items: caps.items, row: (c) => person({ id: c.employee_id, ...c }, `${t("excess")}: ${daysText(c.excess)}`, "#/cap-reviews"), href: "#/cap-reviews" },
        under30: { title: t("under_30_title"), items: under30, row: (e) => person(e, t("under_30_title")) },
      });
      // family visas (HR and Admin): not used yet, and visas / residences expiring within 30 days
      const famLive = fam ? fam.items.filter((x) => x.status === "active") : [];
      const famUnused = famLive.filter((x) => x.visa && x.visa.state === "approved");
      const famSoon = famLive.filter((x) => x.key_what === "expiry" && x.days_left !== null && x.days_left <= 30);
      const famRow = (x) => person({ id: x.employee_id, name_ar: x.emp_name_ar, name_en: x.emp_name_en }, [depName(x), x.key_date ? dmy(x.key_date) : null].filter(Boolean).join(" · "), `#/family/${x.id}`, daysPill(x.days_left));
      if (fam) Object.assign(lists, {
        fam_unused: { title: t("fam_tile_unused"), items: famUnused, row: famRow, href: "#/family-visas?status=approved" },
        fam_soon: { title: t("fam_tile_soon"), items: famSoon, row: famRow, href: "#/family-visas?within=30" },
      });
      const tilesBox = h("div", { class: "grid tiles home-tiles" },
        can.approve() ? tileBtn("approvals", appr.items.length, t("pending_approvals"), appr.items.length ? "warn" : "") : null,
        tileBtn("staff", active.length, t("staff_count")),
        tileBtn("pending", pend.items.length, t("all_pending"), pend.items.length ? "warn" : ""),
        tileBtn("expiring", exp.items.length, t("ids_expiring"), exp.items.length ? "alert" : "good"),
        tileBtn("nojoin", noJoin.length, t("missing_join"), noJoin.length ? "warn" : "good"),
        tileBtn("caps", caps.items.length, t("pending_reviews"), caps.items.length ? "warn" : "good"),
        tileBtn("under30", under30.length, t("under_30_title"), under30.length ? "warn" : "good"),
        fam ? tileBtn("fam_unused", famUnused.length, t("fam_tile_unused"), famUnused.length ? "warn" : "good") : null,
        fam ? tileBtn("fam_soon", famSoon.length, t("fam_tile_soon"), famSoon.length ? "alert" : "good") : null);
      return h("div", { class: "grid" }, tilesBox, h("p", { class: "sub", style: { margin: 0 } }, t("tiles_hint")), panel);
    }));
  } else if (can.approve()) {
    jobs.push(api.get("/api/requests?scope=approvals").then((appr) => {
      lists.approvals = { title: t("pending_approvals"), items: appr.items, row: reqRow, href: "#/approvals" };
      return h("div", { class: "grid" }, h("div", { class: "grid tiles home-tiles" }, tileBtn("approvals", appr.items.length, t("pending_approvals"), appr.items.length ? "warn" : "")), panel);
    }));
  }
  for (const node of await Promise.all(jobs)) if (node) el.append(node);
}
