// Company calendar: a month grid with leave (by what each person may see), official holidays, blocked days,
// company occasions and birthdays. HR and Admin add or remove entries here.
import { keepQuery, keepFilters, qget } from "../nav.js";
import { api } from "../api.js";
import { t, nm, getLang, tx } from "../i18n.js";
import { h, field, select, pageHead, toast, errText, confirm, dmy, todayIso, isPermission, empty } from "../ui.js";

// staff items on the calendar: one badge per type in the day cell (icon + number of people), the people in the day's list
export const STAFF_TYPES = [["leave", "✈", "cal_s_leave"], ["remote", "🏠", "cal_s_remote"], ["late", "⏰", "cal_s_late"], ["perm", "↩", "cal_s_perm"], ["mission", "🚗", "cal_s_mission"]];
export const staffGroup = (type) => (type === "remote" ? "remote" : type === "mission" || type === "trip" ? "mission" : type === "late" ? "late" : type === "early" || type === "break" ? "perm" : "leave");
const ICON = Object.fromEntries(STAFF_TYPES.map(([g, ic]) => [g, ic]));
const hm = (m) => (m === null || m === undefined ? "—" : `${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
import { render as rerender } from "../app.js";

const pad = (n) => String(n).padStart(2, "0");
const loc = () => (getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB");
const shift = (month, n) => { const [y, m] = month.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; };
const inRange = (d, a, b) => d >= a && d <= b;

const VIEWS = ["month", "week", "list"];
const weekStart = (iso) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - d.getUTCDay()); return d.toISOString().slice(0, 10); };
const plusDays = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysText = (n) => (n === 1 ? t("cal_day_1") : t("cal_days_n", { n }));

export async function render(el, _p, { query, me }) {
  const month = /^\d{4}-\d{2}$/.test(query.get("m") || "") ? query.get("m") : todayIso().slice(0, 7);
  const today = todayIso();
  let selected = query.get("d") && query.get("d").startsWith(month) ? query.get("d") : today.startsWith(month) ? today : `${month}-01`;
  // a manager / department head / HR: month, week or list view (staff: the month, as always)
  const view = VIEWS.includes(query.get("v")) ? query.get("v") : "month";
  const wk0 = weekStart(selected), wk1 = plusDays(wk0, 6);
  const data = await api.get(`/api/calendar?month=${month}${view === "week" ? `&from=${wk0}&to=${wk1}` : ""}`);
  const team = !!data.team, mode = team ? view : "month";
  const [y, m] = month.split("-").map(Number);
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0 = Sunday
  const holidays = new Map(data.holidays.map((x) => [x.date, x.name]));
  // the staff types shown (a tap on the legend hides / shows one; remembered for this user on this device)
  const hideKey = `hr_cal_hidden_${me && me.user ? me.user.id : 0}`;
  let hidden = new Set();
  try { hidden = new Set(JSON.parse(localStorage.getItem(hideKey) || "[]")); } catch { /* none */ }

  // another month: the same view (no new Back step)
  const go = (mm, d) => { const q = new URLSearchParams(location.hash.split("?")[1] || ""); q.set("m", mm); if (d) q.set("d", d); else q.delete("d"); history.replaceState(history.state, "", `#/calendar?${q}`); rerender(); };
  const monthSel = select("month", Array.from({ length: 12 }, (_, i) => [pad(i + 1), new Intl.DateTimeFormat(loc(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, i, 1)))]), pad(m), { "aria-label": t("month") });
  const years = []; for (let k = y - 3; k <= y + 2; k++) years.push(k);
  const yearSel = select("year", years.map((k) => [k, String(k)]), y, { "aria-label": t("year") });
  monthSel.addEventListener("change", () => go(`${yearSel.value}-${monthSel.value}`));
  yearSel.addEventListener("change", () => go(`${yearSel.value}-${monthSel.value}`));

  // the team's filters: department, employee, leave type, approved only / with pending
  const pool = [...data.items, ...(data.now || [])];
  const uniq = (pairs) => [...new Map(pairs).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  const deptSel = select("dept", [["", t("cal_all_depts")], ...uniq(pool.filter((r) => r.department_id).map((r) => [String(r.department_id), nm({ name_ar: r.dept_ar, name_en: r.dept_en })]))], qget(query, "dept"), { "aria-label": t("cal_all_depts") });
  const empSel = select("emp", [["", t("cal_all_staff")], ...uniq(pool.map((r) => [String(r.employee_id), nm(r)]))], qget(query, "emp"), { "aria-label": t("cal_all_staff") });
  const typeSel = select("type", [["", t("cal_all_types")], ...uniq(pool.map((r) => [r.type, t("lt_" + r.type)]))], qget(query, "type"), { "aria-label": t("cal_all_types") });
  const pendSel = select("pend", [["approved", t("cal_approved_only")], ["all", t("cal_include_pending")]], qget(query, "pend", "approved"), { "aria-label": t("cal_include_pending") });
  const match = (r, withStatus = true) => (!withStatus || pendSel.value === "all" || r.status === "approved")
    && (!team || ((!deptSel.value || String(r.department_id) === deptSel.value) && (!empSel.value || String(r.employee_id) === empSel.value) && (!typeSel.value || r.type === typeSel.value)));
  const lateRows = () => (data.lateNoPerm || []).filter((r) => (!deptSel.value || String(r.department_id) === deptSel.value) && (!empSel.value || String(r.employee_id) === empSel.value) && (!typeSel.value || typeSel.value === "late"));
  let items = data.items.filter((r) => match(r));
  const leaveMeta = (r) => `${t("lt_" + r.type)} · ${r.start_date === r.end_date ? dmy(r.start_date) : `${dmy(r.start_date)} – ${dmy(r.end_date)}`} · ${daysText(r.days)}`;

  const onDay = (d) => ({
    holiday: holidays.get(d),
    blocked: data.events.filter((e) => e.kind === "blocked" && inRange(d, e.start_date, e.end_date)),
    events: data.events.filter((e) => e.kind === "event" && inRange(d, e.start_date, e.end_date)),
    national: data.events.filter((e) => e.kind === "national" && inRange(d, e.start_date, e.end_date)),
    religious: data.events.filter((e) => e.kind === "religious" && inRange(d, e.start_date, e.end_date)),
    birthdays: data.birthdays.filter((b) => b.date === d),
    off: items.filter((r) => inRange(d, r.start_date, r.end_date)),
    late: lateRows().filter((r) => r.date === d),
  });
  // per staff type: the approved (and late without permission) and the pending items of a day
  const staffOf = (x) => STAFF_TYPES.filter(([g]) => !hidden.has(g)).map(([g, icon, label]) => {
    const rows = x.off.filter((r) => staffGroup(r.type) === g);
    const ok = rows.filter((r) => r.status === "approved"), pend = rows.filter((r) => r.status !== "approved");
    const noPerm = g === "late" ? x.late : [];
    const people = (list) => new Set(list.map((r) => r.employee_id)).size;
    return { g, icon, label, ok, pend, noPerm, n: people([...ok, ...noPerm]), np: people(pend) };
  }).filter((s) => s.n || s.np);

  const grid = h("div", { class: "cal-grid", role: "grid" });
  // the day's full list: a side panel on a computer or iPad, a bottom sheet on a phone (opened by a tap on a day)
  const detail = h("section", { class: "card cal-detail", "aria-live": "polite" });
  const backdrop = h("div", { class: "cal-backdrop", onclick: () => closeSheet() });
  // a phone: the sheet slides up; a computer / iPad: the day's events under the month come into view
  function openSheet() { detail.classList.add("open"); backdrop.classList.add("open"); if (!matchMedia("(max-width:700px)").matches) requestAnimationFrame(() => detail.scrollIntoView({ block: "nearest", behavior: "smooth" })); }
  function closeSheet() { detail.classList.remove("open"); backdrop.classList.remove("open"); }
  function drawGrid() {
    // the day names, and a one-letter form for narrow phones (the full names don't fit 7 columns there)
    const dayName = (i, weekday) => new Intl.DateTimeFormat(loc(), { weekday, timeZone: "UTC" }).format(new Date(Date.UTC(2023, 0, 1 + i)));
    const wk = [0, 1, 2, 3, 4, 5, 6].map((i) => [dayName(i, "short"), dayName(i, "narrow")]);
    const cells = [];
    const week = mode === "week";
    const dates = week ? [0, 1, 2, 3, 4, 5, 6].map((i) => plusDays(wk0, i)) : Array.from({ length: daysIn }, (_, i) => `${month}-${pad(i + 1)}`);
    if (!week) for (let i = 0; i < firstDow; i++) cells.push(h("div", { class: "cal-cell empty", "aria-hidden": "true" }));
    for (const iso of dates) {
      const d = Number(iso.slice(8)), x = onDay(iso), dow = new Date(iso + "T00:00:00Z").getUTCDay();
      const st = staffOf(x);
      const badges = st.flatMap((s) => [s.n ? { g: s.g, n: s.n, pend: false, label: s.label } : null, s.np ? { g: s.g, n: s.np, pend: true, label: s.label } : null]).filter(Boolean);
      const top = new Set([...badges].sort((a, b) => b.n - a.n).slice(0, 2)); // a phone shows the 2 biggest and "+"
      cells.push(h("button", {
        type: "button", class: ["cal-cell", dow === 5 || dow === 6 ? "we" : "", x.holiday ? "hol" : "", x.blocked.length ? "blk" : "", iso === today ? "today" : "", iso === selected ? "sel" : ""].filter(Boolean).join(" "),
        "aria-pressed": String(iso === selected), "aria-label": dmy(iso), onclick: () => { selected = iso; keepQuery({ d: iso }); drawGrid(); drawDetail(); openSheet(); },
      },
        h("span", { class: "dnum" }, week ? h("span", { class: "wk-day" }, new Intl.DateTimeFormat(loc(), { weekday: "long", timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z")), " ") : null, String(d)),
        x.holiday ? h("span", { class: "tag hol" }, tx(x.holiday)) : null,
        x.blocked.map((e) => h("span", { class: "tag blk" }, "⛔ ", tx(e.name))),
        x.national.map((e) => h("span", { class: "tag nat" }, tx(e.name))),
        x.religious.map((e) => h("span", { class: "tag rel" }, tx(e.name))),
        x.events.map((e) => h("span", { class: `tag ev${e.visibility === "personal" ? " mine" : ""}` }, e.visibility === "personal" ? "🔒 " : "★ ", tx(e.name))),
        x.birthdays.map((b) => h("span", { class: "tag bd" }, "🎂 ", nm(b))),
        badges.length ? h("span", { class: "cal-badges" },
          badges.map((b) => h("span", { class: `cbd cbd-${b.g}${b.pend ? " pend" : ""}${top.has(b) ? "" : " x"}`, "data-g": b.g, title: `${t(b.label)}${b.pend ? ` · ${t("rs_pending")}` : ""}: ${b.n}` }, h("span", { "aria-hidden": "true" }, ICON[b.g]), String(b.n))),
          badges.length > 2 ? h("span", { class: "cbd-more", "aria-hidden": "true" }, "+") : null) : null,
        // phones: dots instead of words
        h("span", { class: "dots", "aria-hidden": "true" },
          x.holiday ? h("i", { class: "hol" }) : null, x.blocked.length ? h("i", { class: "blk" }) : null, x.national.length ? h("i", { class: "nat" }) : null,
          x.religious.length ? h("i", { class: "rel" }) : null, x.events.length ? h("i", { class: "ev" }) : null,
          x.birthdays.length ? h("i", { class: "bd" }) : null)));
    }
    grid.className = week ? "cal-grid cal-week" : "cal-grid";
    grid.replaceChildren(...(week ? [] : wk.map(([w, n]) => h("div", { class: "cal-wk", role: "columnheader", title: w }, h("span", { class: "wk-long" }, w), h("span", { class: "wk-short", "aria-hidden": "true" }, n)))), ...cells);
  }
  function drawDetail() {
    const x = onDay(selected);
    const del = (fn) => data.canEdit ? h("button", { class: "btn small danger", type: "button", onclick: fn }, t("delete")) : null;
    const edit = (e, may = data.canEdit) => may ? h("button", { class: "btn small", type: "button", "aria-label": t("edit"), onclick: () => addDialog(selected, data.canEdit, e) }, "✏️") : null;
    const rows = [
      x.holiday ? h("div", { class: "item" }, h("span", { class: "badge b-on_leave" }, t("holiday")), h("div", { class: "grow" }, tx(x.holiday)),
        data.canEdit ? h("button", { class: "btn small", type: "button", "aria-label": t("edit"), onclick: async () => {
          const n = await confirm(t("cal_rename_holiday"), { input: tx(x.holiday), required: true, okText: t("save") });
          if (n) { try { await api.put(`/api/calendar/holidays/${selected}`, { name: n }); toast(t("saved")); rerender(); } catch (er) { toast(errText(er), "bad"); } }
        } }, "✏️") : null,
        del(async () => { if (await confirm(t("delete_q"), { danger: true })) { try { await api.del(`/api/calendar/holidays/${selected}`); toast(t("saved")); rerender(); } catch (e) { toast(errText(e), "bad"); } } })) : null,
      ...[...x.national, ...x.religious].map((e) => h("div", { class: "item" }, h("span", { class: `badge ${e.kind === "national" ? "b-approved" : "b-on_leave"}` }, t("cal_" + e.kind)), h("div", { class: "grow" }, tx(e.name)),
        // a built-in national day: edit this year's, or remove it for every year
        e.fixed ? edit({ ...e, national: true }) : edit(e),
        e.fixed ? del(async () => { if (await confirm(t("cal_national_delete_q"), { danger: true })) { try { await api.del(`/api/calendar/national/${e.start_date}`); toast(t("saved")); rerender(); } catch (er) { toast(errText(er), "bad"); } } })
          : del(async () => { if (await confirm(t("delete_q"), { danger: true })) { try { await api.del(`/api/calendar/entries/${e.id}`); toast(t("saved")); rerender(); } catch (er) { toast(errText(er), "bad"); } } }))),
      ...x.blocked.map((e) => h("div", { class: "item" }, h("span", { class: "badge b-rejected" }, t("cal_blocked")), h("div", { class: "grow" }, tx(e.name), h("div", { class: "meta" }, `${dmy(e.start_date)} – ${dmy(e.end_date)} · ${t("cal_blocked_hint")}`)),
        edit(e), del(async () => { if (await confirm(t("delete_q"), { danger: true })) { try { await api.del(`/api/calendar/entries/${e.id}`); toast(t("saved")); rerender(); } catch (er) { toast(errText(er), "bad"); } } }))),
      ...x.events.map((e) => h("div", { class: "item" }, h("span", { class: `badge ${e.visibility === "personal" ? "" : "b-pending"}` }, t(e.visibility === "personal" ? "cal_personal" : "cal_event")),
        h("div", { class: "grow" }, tx(e.name), h("div", { class: "meta" }, e.start_date === e.end_date ? dmy(e.start_date) : `${dmy(e.start_date)} – ${dmy(e.end_date)}`,
          e.visibility === "company" && e.by_ar !== null && !e.mine ? ` · ${t("cal_added_by", { name: nm({ name_ar: e.by_ar, name_en: e.by_en }) })}` : "")),
        edit(e, e.mine || data.canEdit), (e.mine || data.canEdit) && h("button", { class: "btn small danger", type: "button", onclick: async () => { if (await confirm(t("delete_q"), { danger: true })) { try { await api.del(`/api/calendar/entries/${e.id}`); toast(t("saved")); rerender(); } catch (er) { toast(errText(er), "bad"); } } } }, t("delete")))),
      ...x.birthdays.map((b) => h("div", { class: "item" }, h("span", { class: "badge" }, "🎂"), h("div", { class: "grow" }, t("cal_birthday_of", { name: nm(b) })))),
    ].filter(Boolean);
    const period = (r) => `${r.start_date === r.end_date ? dmy(r.start_date) : `${dmy(r.start_date)} – ${dmy(r.end_date)}`} · ${daysText(r.days)}`;
    const detailOf = (r) => r.type === "late" ? t("arrive_at", { t: r.early_time })
      : r.type === "early" ? `${t("lt_early")} · ${t("leave_at", { t: r.early_time })}`
      : r.type === "break" ? `${t("lt_break")} · ${r.early_time}–${r.end_time || "…"}`
      : r.type === "mission" ? [r.place, `${r.early_time}–${r.end_time || "…"}`, r.start_date === r.end_date ? null : period(r)].filter(Boolean).join(" · ")
      : r.type === "remote" ? `${t("lt_remote")} · ${period(r)}` : `${t("lt_" + r.type)} · ${period(r)}`;
    const person = (r) => [h("div", { class: "title" }, nm(r), h("span", { class: "sub" }, ` · ${r.emp_no || ""}`)), r.dept_ar || r.dept_en ? h("div", { class: "meta" }, nm({ name_ar: r.dept_ar, name_en: r.dept_en })) : null];
    const groups = staffOf(x).map((s) => h("div", { class: `cal-grp g-${s.g}`, "data-g": s.g },
      h("h3", { class: `cal-grp-head cbd-${s.g}` }, h("span", { "aria-hidden": "true" }, s.icon), " ", t(s.label), h("span", { class: "cal-grp-n" }, String(s.n + s.np))),
      h("div", { class: "list" },
        ...[...s.ok, ...s.pend].map((r) => h("a", { class: `item cal-pi ${r.status}`, href: `#/leave/${r.id}` },
          h("span", { class: `badge ${r.status === "approved" ? "b-approved" : "b-pending"}` }, t("rs_" + r.status)),
          h("div", { class: "grow" }, ...person(r), h("div", { class: "meta" }, detailOf(r)),
            r.approved_by ? h("div", { class: "meta" }, t("cal_approved_by", { name: nm(r.approved_by) })) : null))),
        ...s.noPerm.map((r) => h("div", { class: "item cal-pi noperm" }, h("span", { class: "badge b-rejected" }, t("cal_late_noperm")),
          h("div", { class: "grow" }, ...person(r), h("div", { class: "meta" }, t("cal_late_min", { n: r.minutes, t: hm(r.in) }))))))));
    detail.replaceChildren(h("button", { class: "btn small cal-sheet-x", type: "button", "aria-label": t("close"), onclick: closeSheet }, "✕"), h("h2", null, new Intl.DateTimeFormat(loc(), { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(selected + "T00:00:00Z"))),
      ...(rows.length || groups.length ? [rows.length ? h("div", { class: "list cal-occ" }, rows) : null, ...groups].filter(Boolean) : [empty(t("cal_nothing_day"))]));
  }
  // list view: every leave in the month, in date order
  const listBox = h("section", { class: "card cal-list" });
  function drawList() {
    const rows = items.filter((r) => !isPermission(r.type));
    listBox.replaceChildren(h("h2", null, t("cal_view_list"), h("small", { class: "sub" }, ` ${rows.length}`)), rows.length ? h("div", { class: "list" }, rows.map((r) => h("a", { class: `item cal-lv ${r.status}`, href: `#/leave/${r.id}` },
      h("span", { class: `badge ${r.status === "approved" ? "b-approved" : "b-pending"}` }, t("rs_" + r.status)),
      h("div", { class: "grow" }, h("div", { class: "title" }, nm(r), r.dept_ar || r.dept_en ? h("span", { class: "sub" }, ` · ${nm({ name_ar: r.dept_ar, name_en: r.dept_en })}`) : null), h("div", { class: "meta" }, leaveMeta(r)))))) : empty(t("calendar_none")));
  }
  // "On leave now" (managers, department heads, HR): who is away today and the day they are back
  const nowBox = h("section", { class: "card cal-now" });
  function drawNow() {
    const rows = (data.now || []).filter((r) => match(r, false));
    nowBox.replaceChildren(h("h2", null, "🌴 ", t("cal_on_leave_now"), h("small", { class: "sub" }, ` ${rows.length}`)),
      rows.length ? h("div", { class: "list" }, rows.map((r) => h("a", { class: "item", href: `#/leave/${r.id}` },
        h("span", { class: "badge b-approved" }, t("lt_" + r.type)),
        h("div", { class: "grow" }, h("div", { class: "title" }, nm(r)), h("div", { class: "meta" }, `${dmy(r.start_date)} – ${dmy(r.end_date)} · ${daysText(r.days)}`)),
        h("span", { class: "cal-back" }, t("cal_returns_on", { d: dmy(r.returns_on) }))))) : empty(t("cal_nobody_now")));
  }
  const draw = () => { if (mode === "list") drawList(); else { drawGrid(); drawDetail(); } if (team) drawNow(); };
  draw();
  if (team) {
    for (const s of [deptSel, empSel, typeSel]) s.addEventListener("change", () => { items = data.items.filter((r) => match(r)); draw(); });
    keepFilters([[deptSel, "dept"], [empSel, "emp"], [typeSel, "type"]]);
  }
  pendSel.addEventListener("change", () => { items = data.items.filter((r) => match(r)); draw(); });
  keepFilters([[pendSel, "pend", "approved"]]);

  // the legend: the occasions (as before), then the staff types — a tap hides or shows a type
  const staffLegend = h("div", { class: "row cal-legend-staff", role: "group", "aria-label": t("cal_staff") });
  const drawLegend = () => staffLegend.replaceChildren(h("b", { class: "sub" }, t("cal_staff")),
    ...STAFF_TYPES.map(([g, icon, k]) => h("button", { type: "button", class: `cbd cbd-${g} leg${hidden.has(g) ? " off" : ""}`, "data-g": g, "aria-pressed": String(!hidden.has(g)), title: t("cal_legend_toggle"),
      onclick: () => { if (hidden.has(g)) hidden.delete(g); else hidden.add(g); try { localStorage.setItem(hideKey, JSON.stringify([...hidden])); } catch { /* not kept */ } drawLegend(); draw(); } },
      h("span", { "aria-hidden": "true" }, icon), t(k))),
    h("span", { class: "cbd cbd-leave pend leg-key", "aria-hidden": "true" }, "✈", "2"), h("span", { class: "sub" }, t("cal_pending_key")));
  drawLegend();
  const legend = h("div", { class: "cal-legend" },
    h("div", { class: "row sub cal-legend-occ" }, [["hol", "holiday"], ["nat", "cal_national"], ["rel", "cal_religious"], ["blk", "cal_blocked"], ["ev", "cal_event"], ["bd", "cal_birthday"]].map(([c, k]) => h("span", null, h("i", { class: `key ${c}` }), t(k)))),
    staffLegend);
  const setView = (v) => { keepQuery({ v: v === "month" ? null : v }); rerender(); };
  const viewTabs = team ? h("div", { class: "seg cal-views", role: "group", "aria-label": t("cal_view") }, VIEWS.map((v) =>
    h("button", { type: "button", "aria-pressed": String(v === mode), "data-view": v, onclick: () => setView(v) }, t("cal_view_" + v)))) : null;
  const nav = mode === "week"
    ? h("div", { class: "toolbar cal-nav" },
      h("button", { class: "btn", type: "button", "aria-label": t("cal_prev_week"), onclick: () => { const d = plusDays(selected, -7); go(d.slice(0, 7), d); } }, getLang() === "ar" ? "→" : "←"),
      h("b", { class: "cal-range" }, `${dmy(wk0)} – ${dmy(wk1)}`),
      h("button", { class: "btn", type: "button", "aria-label": t("cal_next_week"), onclick: () => { const d = plusDays(selected, 7); go(d.slice(0, 7), d); } }, getLang() === "ar" ? "←" : "→"),
      h("button", { class: "btn", type: "button", onclick: () => go(today.slice(0, 7), today) }, t("today")))
    : h("div", { class: "toolbar cal-nav" },
      h("button", { class: "btn", type: "button", "aria-label": t("prev_month"), onclick: () => go(shift(month, -1)) }, getLang() === "ar" ? "→" : "←"),
      monthSel, yearSel,
      h("button", { class: "btn", type: "button", "aria-label": t("next_month"), onclick: () => go(shift(month, 1)) }, getLang() === "ar" ? "←" : "→"),
      h("button", { class: "btn", type: "button", onclick: () => go(today.slice(0, 7), today) }, t("today")));
  el.append(pageHead(t("nav_calendar"),
      data.canEdit ? h("button", { class: "btn", type: "button", onclick: () => importDialog(y) }, "⬇ ", t("cal_import_oman")) : null,
      h("button", { class: "btn primary", type: "button", onclick: () => addDialog(selected, data.canEdit) }, "+ ", t(data.canEdit ? "cal_add" : "cal_add_event"))),
    team ? nowBox : null,
    h("div", { class: "filters row cal-filters" }, viewTabs, team ? deptSel : null, team ? empSel : null, team ? typeSel : null, pendSel),
    nav,
    mode === "list" ? listBox : h("div", { class: "cal-layout" }, h("section", { class: "card cal-card" }, grid, legend), detail, backdrop));
}

/** HR/Admin add any kind; everyone else adds an event — personal (only they see it) or shared with all staff. */
function addDialog(day, editor, entry = null) {
  const kind = select("kind", editor ? [["blocked", t("cal_blocked")], ["event", t("cal_event")], ["national", t("cal_national")], ["religious", t("cal_religious")], ["holiday", t("holiday")]]
    : [["event", t("cal_event")]], editor ? "blocked" : "event");
  const vis = select("visibility", [["personal", t("cal_vis_personal")], ["company", t("cal_vis_company")]], editor ? "company" : "personal");
  const visField = field(t("cal_visibility"), vis, { full: true });
  const from = h("input", { type: "date", value: entry ? entry.start_date : day, required: true }), to = h("input", { type: "date", value: entry ? entry.end_date : day });
  const name = h("input", { required: true, maxlength: 100, dir: "auto", value: entry ? entry.name : "" });
  if (entry) { // editing: the kind stays; the rest can change
    if (!editor) kind.replaceChildren(h("option", { value: entry.kind }, t("cal_event")));
    kind.value = entry.kind; kind.disabled = true;
    if (entry.visibility) vis.value = entry.visibility;
  }
  const hint = h("p", { class: "sub" });
  const showHint = () => { hint.textContent = kind.value === "event" ? t(vis.value === "personal" ? "cal_hint_personal" : editor ? "cal_hint_event" : "cal_hint_shared") : t("cal_hint_" + kind.value); visField.hidden = kind.value !== "event"; };
  vis.addEventListener("change", showHint);
  kind.addEventListener("change", showHint); showHint();
  const err = h("div", { class: "form-error" });
  const dlg = h("dialog", { class: "dialog" }, h("form", { class: "form", onsubmit: async (ev) => {
    ev.preventDefault();
    const body = { kind: kind.value, start: from.value, end: to.value || from.value, name: name.value.trim(), visibility: vis.value };
    try { await (entry && entry.national ? api.put(`/api/calendar/national/${entry.start_date}`, body) : entry ? api.put(`/api/calendar/entries/${entry.id}`, body) : api.post("/api/calendar/entries", body)); dlg.close(); toast(t("saved")); rerender(); }
    catch (er) { err.textContent = errText(er); }
  } },
    h("h2", null, entry ? t("cal_edit") : t(editor ? "cal_add" : "cal_add_event")),
    entry && entry.national ? h("p", { class: "sub" }, t("cal_national_edit_hint")) : null,
    h("div", { class: "fields" }, editor || entry ? field(t("kind"), kind, { full: true }) : null, visField, field(t("holiday_from"), from), field(t("holiday_to"), to, { hint: t("holiday_to_hint") }), field(t("cal_name"), name, { full: true })),
    hint, err,
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("save")))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal(); name.focus();
}

/** Add the expected religious occasions (Hijri calendar) for a year — and, if ticked, the expected official holidays (days off). */
function importDialog(year) {
  const sel = select("year", [year - 1, year, year + 1].map((k) => [k, String(k)]), year);
  const hol = h("input", { type: "checkbox", name: "holidays" });
  const err = h("div", { class: "form-error" });
  const dlg = h("dialog", { class: "dialog" }, h("form", { class: "form", onsubmit: async (ev) => {
    ev.preventDefault();
    try { const r = await api.post("/api/calendar/import-oman", { year: Number(sel.value), holidays: hol.checked }); dlg.close();
      toast(t("cal_imported", { n: r.added, y: r.year }) + (hol.checked ? ` · ${t("cal_imported_hol", { n: r.holidays })}` : "")); rerender(); }
    catch (er) { err.textContent = errText(er); }
  } },
    h("h2", null, t("cal_import_oman")), h("p", { class: "sub" }, t("cal_import_hint")),
    field(t("year"), sel),
    h("label", { class: "row", style: { alignItems: "flex-start", flexWrap: "nowrap", gap: "10px", margin: "6px 0" } }, hol, h("span", null, h("b", null, t("cal_import_hol")), h("span", { class: "sub", style: { display: "block" } }, t("cal_import_hol_hint")))), err,
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("cal_import")))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}
