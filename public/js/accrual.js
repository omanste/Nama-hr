// Daily annual leave accrual: Admin's settings card and the switch from the yearly credit (preview → HR confirms the
// older staff's balances → Admin applies). Used by Settings › Leave (Admin) and the Leave balances page (HR, Admin).
import { api } from "./api.js";
import { t, nm } from "./i18n.js";
import { h, field, select, toast, errText, confirm, num, dmy, balText, balDays, daysOf, todayIso } from "./ui.js";
import { render as rerender } from "./app.js";

const tomorrow = () => { const d = new Date(todayIso() + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const box = (checked) => h("input", { type: "checkbox", checked, style: { width: "22px", height: "22px", minHeight: "0", flex: "none" } });

/** Settings › Leave: days a year, the cap, the warning, unpaid days, whole / half-day use. */
export function accrualSettingsCard(settings, save) {
  const s = settings.leave_accrual || {};
  const perYear = h("input", { type: "number", min: 1, max: 60, step: "0.5", value: s.days_per_year ?? 30 });
  const cap = h("input", { type: "number", min: 1, max: 365, step: "0.5", value: s.cap_days ?? 60 });
  const warn = h("input", { type: "number", min: 0, max: 365, step: "0.5", value: s.warn_days ?? 55 });
  const unpaid = box(s.skip_unpaid !== false);
  const step = select("request_step", [["whole", t("acc_step_whole")], ["half", t("acc_step_half")]], s.request_step || "whole");
  return h("section", { class: "card", id: "leave-accrual" }, h("h2", null, t("acc_settings")),
    h("p", { class: "sub" }, s.mode === "daily" ? t("acc_mode_daily", { d: dmy(s.switch_date) }) : t("acc_mode_yearly")),
    h("div", { class: "fields" },
      field(t("acc_days_year"), perYear, { hint: t("acc_days_year_hint") }), field(t("acc_cap"), cap, { hint: t("acc_cap_hint") }),
      field(t("acc_warn"), warn, { hint: t("acc_warn_hint") }), field(t("acc_step"), step, { hint: t("acc_step_hint") })),
    h("label", { class: "row", style: { gap: "10px", alignItems: "center", marginTop: "10px" } }, unpaid, h("b", null, t("acc_skip_unpaid"))),
    h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: () => save(() => api.put("/api/settings", {
      leave_accrual: { days_per_year: Number(perYear.value), cap_days: Number(cap.value), warn_days: Number(warn.value), skip_unpaid: unpaid.checked, request_step: step.value } })) }, t("save"))));
}

const GROUPS = { this_year: "acc_g_this_year", before: "acc_g_before", no_join: "acc_g_no_join" };

/** The switch-over card: preview per person, HR confirms (or adjusts) the older staff's balances, Admin applies. */
export function switchCard({ me, settings }) {
  const s = settings.leave_accrual || {};
  const card = h("section", { class: "card acc-switch", id: "accrual-switch", "data-export": "nama-leave-switch" }, h("h2", null, t("acc_switch_title")));
  if (s.mode === "daily") { card.append(h("p", { class: "sub" }, t("acc_mode_daily", { d: dmy(s.switch_date) }))); return card; }
  const isAdmin = me.user.role === "admin";
  const date = h("input", { type: "date", name: "switch_date", value: tomorrow(), min: tomorrow() });
  const body = h("div", null, h("p", { class: "sub" }, t("loading")));
  card.append(h("p", { class: "sub" }, t("acc_switch_hint")),
    h("div", { class: "row", style: { gap: "10px", alignItems: "end", flexWrap: "wrap" } }, field(t("acc_switch_date"), date, { hint: t("acc_switch_date_hint") })), body);

  async function load() {
    let pv;
    try { pv = await api.get(`/api/accrual/preview?date=${date.value}`); } catch (e) { body.replaceChildren(h("div", { class: "note bad" }, errText(e))); return; }
    const picks = new Map();
    const count = (g) => pv.rows.filter((r) => r.group === g).length;
    const confirmSel = async (ids, yes) => {
      const note = yes ? await confirm(t("acc_confirm_q", { n: num(ids.length) }), { input: t("acc_confirm_note"), okText: t("acc_confirm") }) : "";
      if (note === null) return;
      try { await api.post("/api/accrual/confirm", { ids, confirmed: yes, note: note || undefined }); toast(t("saved")); load(); } catch (e) { toast(errText(e), "bad"); }
    };
    const adjust = async (r) => {
      const v = await confirm(`${t("acc_adjust")} · ${nm(r.employee)} · ${balText(r.current)}`, { input: t("acc_adjust_to"), required: true, okText: t("acc_adjust") });
      if (v === null) return;
      const to = Number(String(v).replace(",", "."));
      if (!Number.isFinite(to) || to < 0) { toast(t("acc_adjust_bad"), "bad"); return; }
      const minutes = Math.round(to * 480) - Math.round(r.current);
      if (!minutes) return;
      const reason = await confirm(t("acc_adjust_reason_q", { from: num(balDays(r.current)), to: num(to) }), { input: t("decision_reason"), required: true, okText: t("save") });
      if (reason === null) return;
      try { await api.post(`/api/employees/${r.employee.id}/adjust`, { minutes, note: `${t("acc_adjust_note")}: ${reason}` }); toast(t("saved")); load(); } catch (e) { toast(errText(e), "bad"); }
    };
    const rows = pv.rows.map((r) => {
      const pick = r.group === "before" ? box(false) : null;
      if (pick) picks.set(r.employee.id, pick);
      return h("tr", { class: r.reaches ? "acc-reach" : null, "data-emp": r.employee.emp_no },
        h("td", null, pick), h("td", null, h("a", { href: `#/staff/${r.employee.id}` }, nm(r.employee)), h("div", { class: "muted" }, r.employee.emp_no, " · ", nm(r.employee, "dept") || "—")),
        h("td", null, t(GROUPS[r.group]), r.employee.join_date ? h("div", { class: "muted" }, dmy(r.employee.join_date)) : null),
        h("td", { class: "num" }, num(balDays(r.current))),
        h("td", { class: "num" }, r.group === "this_year" ? num(balDays(r.newBalance)) : "—"),
        h("td", { class: "num", style: { color: r.diff < 0 ? "var(--bad)" : r.diff > 0 ? "var(--ok)" : null } }, r.diff ? (r.diff > 0 ? "+" : "") + num(daysOf(r.diff)) : "—"),
        h("td", { class: "num" }, r.from ? dmy(r.from) : h("span", { class: "badge b-pending" }, t("acc_need_join"))),
        h("td", { class: "num" }, num(balDays(r.in30))),
        h("td", null, r.reaches ? h("span", { class: "badge b-rejected" }, t("acc_reaches", { n: num(pv.settings.cap_days) })) : "—"),
        h("td", null, r.group !== "before" ? "—" : r.confirmed
          ? h("span", { class: "row", style: { gap: "6px" } }, h("span", { class: "badge b-approved" }, "✓ ", t("acc_confirmed")), h("button", { class: "btn small", type: "button", onclick: () => confirmSel([r.employee.id], false) }, t("acc_undo")))
          : h("span", { class: "row", style: { gap: "6px" } }, h("button", { class: "btn small ok", type: "button", onclick: () => confirmSel([r.employee.id], true) }, t("acc_confirm")),
            h("button", { class: "btn small", type: "button", onclick: () => adjust(r) }, t("acc_adjust")))));
    });
    const apply = async () => {
      const ok = await confirm(t("acc_apply_q", { d: dmy(pv.date), a: num(count("this_year")), b: num(count("before")), c: num(count("no_join")) }), { danger: true, okText: t("acc_apply") });
      if (ok === null || ok === false) return;
      try { const r = await api.post("/api/accrual/apply", { date: pv.date }); toast(t("acc_applied", { f: r.backup || "" })); rerender(); } catch (e) { toast(errText(e), "bad"); }
    };
    body.replaceChildren(...[
      h("div", { class: "row acc-sum", style: { gap: "8px 16px", flexWrap: "wrap", margin: "10px 0" } },
        ...Object.keys(GROUPS).map((g) => h("span", { class: "chip" }, t(GROUPS[g]), ": ", h("b", null, num(count(g))))),
        h("span", { class: "chip" }, t("acc_reaching", { n: num(pv.settings.cap_days) }), ": ", h("b", null, num(pv.rows.filter((r) => r.reaches).length)))),
      count("no_join") ? h("div", { class: "note" }, t("acc_no_join_list", { n: num(count("no_join")) })) : null,
      h("div", { class: "table-wrap" }, h("table", { class: "acc-table" },
        h("thead", null, h("tr", null, ["", "employee", "acc_group", "acc_current", "acc_new", "acc_diff", "acc_from", "acc_in30", "acc_cap_col", "acc_status"].map((k) => h("th", null, k ? t(k) : "")))),
        h("tbody", null, rows))),
      h("div", { class: "row", style: { gap: "10px", marginTop: "12px", flexWrap: "wrap" } },
        h("button", { class: "btn", type: "button", onclick: () => { const ids = [...picks].filter(([, b]) => b.checked).map(([id]) => id); if (ids.length) confirmSel(ids, true); else toast(t("acc_pick"), "bad"); } }, t("acc_confirm_selected")),
        h("span", { class: "grow" }),
        pv.ready ? h("span", { class: "badge b-approved" }, t("acc_ready")) : h("span", { class: "badge b-pending" }, t("acc_to_confirm", { n: num(pv.toConfirm) })),
        isAdmin ? h("button", { class: "btn primary", type: "button", disabled: !pv.ready, onclick: apply }, t("acc_apply")) : h("span", { class: "sub" }, t("acc_admin_applies")))].filter(Boolean));
  }
  date.addEventListener("change", load);
  load();
  return card;
}
