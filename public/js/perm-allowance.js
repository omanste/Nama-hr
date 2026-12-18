// The monthly permission allowance on the screens: "Used this month: 2:30 of 4:00 — remaining 1:30", the warning when a
// request goes over it, the settings card (HR and Admin) and the recalculation of a month (preview, then apply).
import { api } from "./api.js";
import { t, nm } from "./i18n.js";
import { h, field, toast, errText, confirm, num, todayIso } from "./ui.js";

/** 150 → "2:30" */
export const hmx = (m) => { const v = Math.max(0, Math.round(m || 0)); return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`; };
export const usageText = (u) => t("pa_used_line", { used: hmx(u.used), of: hmx(u.monthly_min), left: hmx(u.remaining) });

/** The month's figures, and what this request would do: within / over the allowance, or too long for one permission. */
export function usageBox(u, thisMin = 0, { pending = true } = {}) {
  if (!u || !u.active) return null;
  const free = Math.max(0, u.monthly_min - u.used - (pending ? u.pending || 0 : 0));
  const over = Math.max(0, thisMin - free);
  return h("div", { class: "pa-usage" },
    h("p", { class: "pa-line num" }, "⏱ ", usageText(u)),
    pending && u.pending ? h("p", { class: "sub" }, t("pa_pending", { n: hmx(u.pending) })) : null,
    thisMin > u.max_min ? h("div", { class: "note bad pa-long" }, t("pa_too_long", { n: hmx(u.max_min) }), " ", h("a", { href: "#/leave/new" }, t("pa_ask_leave")))
      : over > 0 ? h("div", { class: "note warn pa-over" }, t("pa_over_warn", { n: hmx(over) })) : null);
}

/** HR and Admin: the allowance a month and the longest single permission. */
export function allowanceCard(settings, after) {
  const s = settings.perm_allowance || { monthly_min: 240, max_min: 120 };
  const monthly = h("input", { type: "number", name: "monthly_hours", min: 0, max: 40, step: "0.25", value: s.monthly_min / 60 });
  const max = h("input", { type: "number", name: "max_hours", min: 0.25, max: 8, step: "0.25", value: s.max_min / 60 });
  return h("section", { class: "card", id: "perm-allowance" }, h("h2", null, t("pa_title")), h("p", { class: "sub" }, t("pa_hint")),
    h("div", { class: "fields" }, field(t("pa_monthly"), monthly, { hint: t("pa_monthly_hint") }), field(t("pa_max"), max, { hint: t("pa_max_hint") })),
    h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: async () => {
      try { await api.put("/api/settings/permissions", { monthly_hours: Number(monthly.value), max_hours: Number(max.value) }); toast(t("saved")); if (after) after(); }
      catch (e) { toast(errText(e), "bad"); }
    } }, t("save"))));
}

/** Recalculate a month with the rule: preview per person, then apply (a backup is taken first). */
export function recalcCard() {
  const month = h("input", { type: "month", name: "pa_month", value: todayIso().slice(0, 7), max: todayIso().slice(0, 7) });
  const body = h("div");
  const card = h("section", { class: "card", id: "perm-recalc", "data-export": "nama-permission-recalc" }, h("h2", null, t("pa_recalc")), h("p", { class: "sub" }, t("pa_recalc_hint")),
    h("div", { class: "fields" }, field(t("month"), month)), body);
  async function load() {
    let pv;
    try { pv = await api.get(`/api/perm-allowance/preview?month=${month.value}`); } catch (e) { body.replaceChildren(h("div", { class: "note bad" }, errText(e))); return; }
    const apply = async () => {
      if (await confirm(t("pa_apply_q", { m: month.value }), { okText: t("pa_apply") }) !== true) return;
      try { const r = await api.post("/api/perm-allowance/apply", { month: month.value }); toast(t("pa_applied", { n: num(r.changed), f: r.backup || "" })); load(); } catch (e) { toast(errText(e), "bad"); }
    };
    body.replaceChildren(...[
      pv.applied ? h("div", { class: "note ok" }, t("pa_is_applied")) : null,
      pv.rows.length ? h("div", { class: "table-wrap" }, h("table", { class: "pa-table" },
        h("thead", null, h("tr", null, ["employee", "pa_c_used", "pa_c_within", "pa_c_over", "pa_c_to_hr", "pa_c_worked", "att_compliance"].map((k) => h("th", null, t(k))))),
        h("tbody", null, pv.rows.map((r) => h("tr", null,
          h("td", null, nm(r.employee), h("div", { class: "muted" }, r.employee.emp_no)),
          h("td", { class: "num" }, hmx(r.used)), h("td", { class: "num" }, hmx(r.within)), h("td", { class: "num" }, r.over ? hmx(r.over) : "—"),
          h("td", { class: "num" }, r.toHr.length ? num(r.toHr.length) : "—"),
          h("td", { class: "num" }, r.before ? `${hmx(r.before.worked)} → ${hmx(r.after.worked)}` : "—"),
          h("td", { class: "num" }, r.after && r.after.compliance !== null ? `${num(r.after.compliance)}%` : "—")))))) : h("p", { class: "sub" }, t("pa_none")),
      h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: apply }, pv.applied ? t("pa_reapply") : t("pa_apply")))].filter(Boolean));
  }
  month.addEventListener("change", load);
  load();
  return card;
}
