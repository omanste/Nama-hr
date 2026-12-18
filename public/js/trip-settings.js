// Settings › Business trips & compensation: the approval chain, who decides each kind of compensation, the options and the
// default, replacement leave (hours or days, how long it stays valid), rest days inside a trip, check-ins during a trip, the
// pay limit for a second approval, and the mission allowance rates (set on the Allowances page). Admin edits; HR, the CEO
// and the Chairman view. Every change is logged old → new and applies to new requests only.
import { api } from "./api.js";
import { t, nm } from "./i18n.js";
import { h, field, select, toast, errText, dateTime, confirm } from "./ui.js";
import { refreshMe } from "./app.js";

const sw = (name, on, disabled) => h("input", { type: "checkbox", name, checked: !!on, disabled, style: { width: "22px", height: "22px", minHeight: "0", flex: "none" } });
const swRow = (box, label, hint) => h("label", { class: "verify-row" }, box, h("span", null, h("b", null, label), hint ? h("div", { class: "sub" }, hint) : null));
const valText = (k, v) => (typeof v === "boolean" ? t(v ? "ts_on" : "ts_off") : /deciders\.\w+\.(leave|pay|none)$/.test(k) ? t("ts_who_" + v) : k === "default_option" ? t("ck_" + v) : k === "leave_unit" ? t("ts_unit_" + v) : k === "pay_limit_approver" ? t("role_" + v) : String(v));
const keyText = (k) => { const m = k.match(/^deciders\.(\w+)\.(\w+)$/); return m ? `${t("ts_case_" + m[1])} · ${t("ck_" + m[2])}` : t("ts_k_" + k.replace(/\./g, "_")); };

/** The card (loads itself). */
export function tripSettingsCard() {
  const card = h("section", { class: "card ts-card", id: "trips", "data-own-save": "1", "data-export": "nama-trip-settings" }, h("h2", null, t("ts_title")), h("p", { class: "sub" }, t("ts_hint")), h("p", { class: "sub" }, t("loading")));
  api.get("/api/settings/trips").then((d) => draw(card, d)).catch((e) => card.replaceChildren(...[h("h2", null, t("ts_title")), h("div", { class: "note bad" }, errText(e))].filter((x) => x != null)));
  return card;
}

function draw(card, d) {
  const r = d.rules, ro = !d.editable;
  // the compensation switch: off until the method is decided (approvals as before; trips without compensation)
  const compSw = sw("comp_enabled", d.comp_enabled, ro);
  const chainIn = sw("chain_inside_ceo", r.chain.inside_ceo, ro), chainOut = sw("chain_outside_ceo", r.chain.outside_ceo, ro);
  // Labour Law Art. 71–72: "no compensation" is not offered; rest days worked inside a trip always count (Art. 72)
  const opt = Object.fromEntries(["leave", "pay"].map((k) => [k, sw(`opt_${k}`, r.options[k], ro)]));
  const def = select("default_option", ["leave", "pay"].map((k) => [k, t("ck_" + k)]), r.default_option, { disabled: ro });
  const unit = select("leave_unit", [["days", t("ts_unit_days")], ["hours", t("ts_unit_hours")]], r.leave_unit, { disabled: ro });
  const months = h("input", { type: "number", name: "leave_valid_months", min: 0, max: 36, step: 1, value: r.leave_valid_months, disabled: ro, style: { maxWidth: "120px" } });
  const auto = sw("auto_accept", r.auto_accept, ro);
  const checkin = select("checkin_required", [["no", t("ts_checkin_no")], ["yes", t("ts_checkin_yes")]], r.checkin_required ? "yes" : "no", { disabled: ro });
  const limit = h("input", { type: "number", name: "pay_limit", min: 0, step: "0.001", inputmode: "decimal", value: r.pay_limit, disabled: ro, style: { maxWidth: "160px" } });
  const limitBy = select("pay_limit_approver", [["chairman", t("role_chairman")], ["ceo", t("role_ceo")]], r.pay_limit_approver, { disabled: ro });
  const who = {};
  const decRows = ["inside", "outside", "overtime"].map((c) => h("tr", null, h("th", { scope: "row" }, t("ts_case_" + c)),
    ...["leave", "pay"].map((k) => { who[`${c}.${k}`] = select(`dec_${c}_${k}`, d.choices[k].map((v) => [v, t((k === "pay" ? "ts_prop_" : "ts_who_") + v)]), r.deciders[c][k], { disabled: ro, "aria-label": `${t("ts_case_" + c)} · ${t("ck_" + k)}` }); return h("td", { "data-label": t("ck_" + k) }, who[`${c}.${k}`]); })));
  const err = h("div", { class: "form-error" });
  const save = h("button", { class: "btn primary", type: "button", onclick: async () => {
    err.textContent = "";
    // turning it off settles what still waits for a compensation decision as before (asked first)
    if (d.comp_enabled && !compSw.checked && !(await confirm(t("ts_comp_off_q"), { okText: t("ts_comp_off_ok"), danger: true }))) return;
    const body = { comp_enabled: compSw.checked, chain: { inside_ceo: chainIn.checked, outside_ceo: chainOut.checked }, options: { ...Object.fromEntries(Object.entries(opt).map(([k, b]) => [k, b.checked])), none: false }, default_option: def.value,
      leave_unit: unit.value, leave_valid_months: Number(months.value), checkin_required: checkin.value === "yes", auto_accept: auto.checked, pay_limit: Number(limit.value || 0), pay_limit_approver: limitBy.value,
      deciders: Object.fromEntries(["inside", "outside", "overtime"].map((c) => [c, Object.fromEntries(["leave", "pay"].map((k) => [k, who[`${c}.${k}`].value]))])) };
    try { const o = await api.put("/api/settings/trips", body); toast(o.changed.length ? t("saved") : t("ts_nothing")); if (o.changed.includes("comp_enabled")) await refreshMe(); card.classList.remove("dirty"); card.querySelector(".st-dirty")?.remove(); draw(card, await api.get("/api/settings/trips")); }
    catch (e) { err.textContent = errText(e); }
  } }, t("save"));
  const sub = (k) => h("h3", null, t(k));
  card.replaceChildren(h("h2", null, t("ts_title")), h("p", { class: "sub" }, t("ts_hint")),
    ...(ro ? [h("p", { class: "note" }, t("ts_view_only"))] : []),
    h("div", { class: "verify-list ts-comp-switch" }, swRow(compSw, t("ts_comp_enabled"), t(d.comp_enabled ? "ts_comp_enabled_on" : "ts_comp_enabled_off"))),
    sub("ts_chain"), h("p", { class: "sub" }, t("ts_chain_hint")),
    h("div", { class: "verify-list" }, swRow(chainIn, t("ts_chain_inside"), t("ts_chain_base")), swRow(chainOut, t("ts_chain_outside"), t("ts_chain_base"))),
    sub("ts_options"), h("div", { class: "verify-list" }, swRow(opt.pay, t("ck_pay")), swRow(opt.leave, t("ck_leave"))), h("p", { class: "sub" }, t("ts_no_none")),
    h("div", { class: "fields" }, field(t("ts_default"), def)),
    sub("ts_deciders"), h("p", { class: "sub" }, t("ts_deciders_hint")),
    h("div", { class: "table-wrap" }, h("table", { class: "ts-table" }, h("thead", null, h("tr", null, h("th", null, ""), ...["leave", "pay"].map((k) => h("th", null, t("ck_" + k))))), h("tbody", null, decRows))),
    h("div", { class: "fields" }, field(t("ts_limit"), limit, { hint: t("ts_limit_hint") }), field(t("ts_limit_by"), limitBy)),
    sub("ts_leave"), h("div", { class: "fields" }, field(t("ts_unit"), unit), field(t("ts_months"), months, { hint: t("ts_months_hint") })),
    sub("ts_trip"), h("div", { class: "verify-list" }, h("p", { class: "sub" }, t("ts_rest_always")), swRow(auto, t("ts_auto"), t("ts_auto_hint"))),
    h("div", { class: "fields" }, field(t("ts_checkin"), checkin)),
    sub("allow_rates"), h("p", null, t("allow_day_rate"), ": ", h("b", null, `${Number(d.rates.day).toFixed(3)} ${t("omr")}`), " · ", t("allow_night_rate"), ": ", h("b", null, `${Number(d.rates.night).toFixed(3)} ${t("omr")}`),
      " · ", h("a", { href: "#/attendance/allowances" }, t("ts_rates_link"))),
    h("p", { class: "note" }, t("ts_new_only")),
    ro ? null : h("div", null, err, h("div", { class: "row end", style: { marginTop: "12px" } }, save)),
    d.history.length ? h("details", { class: "ts-history" }, h("summary", null, t("ts_history"), ` (${d.history.length})`),
      h("ul", { class: "plain" }, d.history.map((x) => h("li", null, h("div", { class: "sub" }, dateTime(x.at), " · ", nm(x.by) || x.by.username || "—"),
        ...Object.keys(x.after).map((k) => h("div", null, keyText(k), ": ", h("s", null, valText(k, x.before[k])), " → ", h("b", null, valText(k, x.after[k])))))))) : null);
  if (!ro) for (const ev of ["input", "change"]) card.addEventListener(ev, () => { if (!card.classList.contains("dirty")) { card.classList.add("dirty"); card.querySelector("h2")?.append(h("span", { class: "badge b-pending st-dirty" }, t("st_unsaved"))); } });
}
