// Compensation on a request (extra time, a business trip's rest days / holidays): the employee's preference (a request,
// not a decision), the approver's choice when approving (as requested, or another compensation — never a bare "no"),
// the decision after approval (HR / the manager; the CEO approves pay; the Chairman above the limit) and the history.
import { api } from "./api.js";
import { t, nm } from "./i18n.js";
import { h, field, select, toast, errText, dateTime, num } from "./ui.js";

const parse = (s) => { try { return JSON.parse(s || "{}") || {}; } catch { return {}; } };
// Settings › Business trips & compensation › “Compensation choices”: off (the default) until the method is decided —
// approving works as before, with no compensation choice and no preference; decisions already made still show
let ON = false;
export const setCompOn = (v) => { ON = v === true; };
export const compIsOn = () => ON;
export const compOf = (r) => { const c = parse(r.details).comp; return c && c.needed && ON ? c : null; };
const omr = (n) => `${Number(n || 0).toFixed(3)} ${t("omr")}`;
const unitText = (u, q) => t(u === "hours" ? "comp_n_hours" : "comp_n_days", { n: num(q) });
/** "Replacement leave · 2 days" / "Overtime pay · 30.000 OMR" / "No compensation". */
export function compText(x, unit) {
  if (!x || !x.kind) return "—";
  if (x.kind === "leave") return `${t("ck_leave")}${x.qty ? ` · ${unitText(x.unit || unit, x.qty)}` : ""}`;
  if (x.kind === "pay") return `${t("ck_pay")}${x.amount ? ` · ${omr(x.amount)}` : ""}`;
  return t("ck_none");
}
export const prefText = (p) => (p ? `${t("pref_" + p.choice)}${p.comment ? ` — “${p.comment}”` : ""}` : t("pref_unset"));

/** The compensation choice fields (kind, days / hours, amount, reason) — used when approving and when deciding. */
function choiceFields(c, { suggested, asRequested = true, start = null }) {
  // Labour Law Art. 71–72: work done is paid or given as time off — never "no compensation" (if it didn't happen: reject)
  const opts = ["leave", "pay"].filter((k) => c.rules.options[k] !== false);
  const pref = c.pref && c.pref.choice !== "any" && opts.includes(c.pref.choice) ? c.pref.choice : null;
  let mode = asRequested && pref ? "as" : "other";
  const kind = select("comp_kind", opts.map((k) => [k, t("ck_" + k)]), start && start.kind && opts.includes(start.kind) ? start.kind : pref && opts.includes(c.rules.default_option) && c.rules.default_option !== pref ? c.rules.default_option : opts.find((k) => k !== pref) || opts[0]);
  const qty = h("input", { type: "number", name: "comp_qty", min: "0.5", step: "0.5", inputmode: "decimal", value: (start && start.qty) || suggested || "" });
  const amount = h("input", { type: "number", name: "comp_amount", min: "0", step: "0.001", inputmode: "decimal", value: (start && start.amount) || "" });
  const reason = h("textarea", { name: "comp_reason", rows: 2, maxlength: 500 });
  const qtyF = field(t(c.rules.leave_unit === "hours" ? "comp_hours" : "comp_days"), qty, { req: true, hint: suggested ? t("comp_suggested", { n: num(suggested) }) : null });
  const amtF = field(t("comp_amount"), amount, { req: true, hint: t("comp_amount_hint") });
  const reasonF = field(t("comp_reason"), reason, { full: true });
  const other = h("div", { class: "fields" }, field(t("comp_kind"), kind), qtyF, amtF, reasonF);
  const sync = () => {
    other.hidden = mode === "as";
    qtyF.hidden = kind.value !== "leave"; amtF.hidden = kind.value !== "pay";
    reasonF.querySelector("label").replaceChildren(t("comp_reason"), kind.value === "none" ? h("span", { class: "req", "aria-hidden": "true" }, " *") : "");
  };
  kind.addEventListener("change", sync);
  const modes = pref && asRequested ? h("div", { class: "seg comp-mode", role: "radiogroup" }, [["as", t("comp_as_requested", { x: t("ck_" + pref) })], ["other", t("comp_other")]].map(([k, l]) =>
    h("button", { type: "button", role: "radio", "aria-pressed": String(k === mode), onclick: (e) => { mode = k; for (const b of e.currentTarget.parentElement.children) b.setAttribute("aria-pressed", String(b === e.currentTarget)); sync(); } }, l))) : null;
  sync();
  return {
    el: h("div", { class: "comp-fields" }, modes, other),
    value: () => mode === "as" ? { kind: "as_requested" } : { kind: kind.value, qty: kind.value === "leave" ? qty.value : null, amount: kind.value === "pay" ? amount.value : null, reason: reason.value.trim() },
    check: () => mode === "as" ? null : kind.value === "leave" && !(Number(qty.value) > 0) ? "comp_qty" : kind.value === "pay" && !(Number(amount.value) > 0) ? "comp_amount" : kind.value === "none" && !reason.value.trim() ? "comp_reason" : null,
  };
}

/** The employee's preference, shown at the top for whoever decides. */
export const prefBox = (c) => h("div", { class: "note comp-pref" }, h("b", null, t("pref_box")), h("div", null, prefText(c.pref)));

/** Approving extra time or a trip: the end time (extra time) and the compensation. Resolves {comment, comp, end_time} or null. */
export function compApproveDialog(r, title) {
  const c = compOf(r);
  return new Promise((resolve) => {
    const end = r.type === "overtime" ? h("input", { type: "time", name: "end_time", value: r.end_time || "" }) : null;
    const note = h("input", { maxlength: 500, placeholder: t("comment_optional") });
    const cf = c ? choiceFields(c, { suggested: suggestedOf(r, c) }) : null;
    const err = h("div", { class: "form-error" });
    const form = h("form", { class: "form", novalidate: true, onsubmit: (ev) => {
      ev.preventDefault();
      if (end && !end.value) { err.textContent = t("required"); return; }
      const miss = cf && cf.check();
      if (miss) { err.textContent = t(miss === "comp_reason" ? "comp_reason_needed" : "required"); form.querySelector(`[name=${miss}]`)?.focus(); return; }
      const v = { comment: note.value.trim(), ...(end ? { end_time: end.value } : {}), ...(cf ? { comp: cf.value() } : {}) };
      dlg.close(); resolve(v);
    } },
      h("h2", null, title), r.type === "overtime" ? h("p", { class: "sub" }, t("ot_from", { t: r.early_time }), r.reason ? h("div", null, "“", r.reason, "”") : null) : null,
      end ? field(t("ot_end_approved"), end, { hint: t("ot_end_hint") }) : null,
      c ? prefBox(c) : null, c ? h("h3", null, t("comp_title")) : null, c ? h("p", { class: "sub" }, t("comp_approve_hint")) : null, cf ? cf.el : null,
      field(t("comment_optional"), note), err,
      h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("approve"))));
    const dlg = h("dialog", { class: "dialog" }, form);
    dlg.addEventListener("close", () => { dlg.remove(); resolve(null); });
    document.body.append(dlg); dlg.showModal();
  });
}
const suggestedOf = (r, c) => {
  const d = parse(r.details);
  if (r.type === "trip") { const n = (d.rest_days || []).length; return c.rules.leave_unit === "days" ? n : n * 8; }
  return c.rules.leave_unit === "hours" ? Math.round((r.minutes / 60) * 2) / 2 : Math.round((r.minutes / 480) * 2) / 2;
};

/** The compensation card on a request: preference, each step, where it stands, the final decision; the decision box for
 * whoever acts now; the employee changes the preference while it waits. */
export function compCard(r, d, { own, onDone }) {
  const c = parse(r.details).comp;
  if (!c) return null;
  // compensation on hold: a trip's rest days / holidays are recorded on the request for later
  if (!c.needed || (!ON && !c.final)) return c.on_hold && r.type === "trip" ? h("p", { class: "note comp-hold" }, t("comp_on_hold_trip", { n: num((parse(r.details).rest_days || []).length) })) : null;
  const unit = c.rules.leave_unit;
  const stageText = { request: t("comp_st_request"), decide: t("comp_st_decide"), ceo: t("comp_st_ceo"), chair: t("comp_st_chair"), deciding: t("comp_st_deciding"), final: t("comp_st_final") }[c.stage] || "";
  const who = (id) => { const p = ((d.comp && d.comp.people) || {})[id]; return p ? nm(p) || p.username : ""; };
  const rows = [];
  rows.push(h("div", { class: "comp-row" }, h("span", { class: "badge" }, t("pref_box")), " ", prefText(c.pref),
    own && ["pending", "returned"].includes(r.status) ? h("button", { class: "btn small", type: "button", style: { marginInlineStart: "8px" }, onclick: () => prefDialog(r, c, onDone) }, "✎ ", t("pref_change")) : null));
  for (const s of c.steps || []) rows.push(h("div", { class: "comp-row" }, h("span", { class: "badge b-pending" }, t("comp_role_" + s.role)), " ", who(s.by), " · ", s.as_requested ? t("comp_as_asked") : compText(s, unit),
    s.reason ? h("div", { class: "muted" }, "“", s.reason, "”") : null, h("div", { class: "muted" }, dateTime(s.at))));
  for (const l of (c.log || []).filter((x) => ["pay_proposed", "pay_ceo_approved", "pay_ceo_returned", "pay_chair_approved", "pay_chair_returned", "reopened"].includes(x.action)))
    rows.push(h("div", { class: "comp-row" }, h("span", { class: "badge" }, t("comp_log_" + l.action)), " ", who(l.by), l.amount ? ` · ${omr(l.amount)}` : "", l.reason ? h("div", { class: "muted" }, "“", l.reason, "”") : null, h("div", { class: "muted" }, dateTime(l.at))));
  const fin = c.final ? h("div", { class: "note ok comp-final" }, h("b", null, t("comp_final"), ": "), compText(c.final, unit),
    c.final.reason ? h("div", null, "“", c.final.reason, "”") : null,
    c.final.expires ? h("div", { class: "muted" }, t("comp_expires", { d: c.final.expires.split("-").reverse().join("/") })) : null,
    c.expired && c.expired.minutes ? h("div", { class: "muted" }, t("comp_expired")) : null,
    c.pref && c.pref.choice !== "any" && c.final.kind !== c.pref.choice ? h("div", { class: "muted" }, t("comp_req_vs", { a: t("pref_" + c.pref.choice), b: t("ck_" + c.final.kind) })) : null) : null;
  return h("section", { class: "card comp-card" }, h("h2", null, t("comp_title"), " ", h("span", { class: `badge ${c.stage === "final" ? "b-approved" : "b-pending"}` }, stageText)),
    h("p", { class: "sub" }, r.type === "trip" ? t("comp_trip_basis", { n: num((parse(r.details).rest_days || []).length) }) : t("comp_ot_basis")),
    ...rows, fin, d.comp && d.comp.actor ? decideBox(r, c, d, onDone) : null);
}

function decideBox(r, c, d, onDone) {
  const actor = d.comp.actor;
  const err = h("div", { class: "form-error" });
  if (actor === "decide") {
    const cf = choiceFields(c, { suggested: d.comp.suggested, asRequested: false, start: c.proposed });
    return h("div", { class: "comp-decide" }, h("h3", null, t("comp_decide_title")), h("p", { class: "sub" }, t("comp_decide_hint")), cf.el, err,
      h("div", { class: "row end" }, h("button", { class: "btn primary", type: "button", onclick: async () => {
        const miss = cf.check(); if (miss) { err.textContent = t(miss === "comp_reason" ? "comp_reason_needed" : "required"); return; }
        try { await api.post(`/api/requests/${r.id}/comp`, { comp: cf.value() }); toast(t("saved")); onDone(); } catch (e) { err.textContent = errText(e); }
      } }, t("comp_save"))));
  }
  const reason = h("input", { maxlength: 500, placeholder: t("comp_back_reason") });
  const act = (action) => async () => {
    if (action === "reject" && !reason.value.trim()) { err.textContent = t("comp_back_reason"); reason.focus(); return; }
    try { await api.post(`/api/requests/${r.id}/comp`, { action, reason: reason.value.trim() }); toast(t("saved")); onDone(); } catch (e) { err.textContent = errText(e); }
  };
  return h("div", { class: "comp-decide" }, h("h3", null, t(actor === "ceo" ? "comp_ceo_title" : "comp_chair_title")),
    h("p", null, t("comp_proposed_by"), " ", h("b", null, omr(c.proposal && c.proposal.amount)), c.proposal && c.proposal.reason ? ` — “${c.proposal.reason}”` : ""),
    actor === "chair" ? h("p", { class: "sub" }, t("comp_over_limit", { n: omr(c.rules.pay_limit) })) : null,
    reason, err, h("div", { class: "row", style: { marginTop: "8px", flexWrap: "wrap", gap: "6px" } },
      h("button", { class: "btn ok", type: "button", onclick: act("approve") }, t("comp_approve_pay")), h("button", { class: "btn", type: "button", onclick: act("reject") }, "↩ ", t("comp_send_back"))));
}

function prefDialog(r, c, onDone) {
  let choice = c.pref ? c.pref.choice : null;
  const keys = ["leave", "pay", "any"].filter((k) => k === "any" || c.rules.options[k] !== false);
  const comment = h("input", { maxlength: 500, value: (c.pref && c.pref.comment) || "", placeholder: t("comment_optional") });
  const err = h("div", { class: "form-error" });
  const dlg = h("dialog", { class: "dialog" }, h("form", { class: "form", onsubmit: async (ev) => {
    ev.preventDefault();
    if (!choice) { err.textContent = t("required"); return; }
    try { await api.post(`/api/requests/${r.id}/preference`, { choice, comment: comment.value.trim() }); dlg.close(); toast(t("saved")); onDone(); } catch (e) { err.textContent = errText(e); }
  } }, h("h2", null, t("pref_title")), h("p", { class: "sub" }, t("pref_hint")),
    h("div", { class: "seg", role: "group" }, keys.map((k) => h("button", { type: "button", "aria-pressed": String(k === choice), onclick: (e) => { choice = k; for (const b of e.currentTarget.parentElement.children) b.setAttribute("aria-pressed", String(b === e.currentTarget)); } }, t("pref_" + k)))),
    field(t("pref_comment"), comment), err,
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("save")))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}
