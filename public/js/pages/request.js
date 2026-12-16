import { api } from "../api.js";
import { usageBox, hmx } from "../perm-allowance.js";
import { t, nm, getLang } from "../i18n.js";
import { h, badge, when, amountText, dateTime, daysText, confirm, toast, errText, backLink, dmy, field, isPermission, isAttendanceReq, viewFile, num, balText, todayIso } from "../ui.js";
import { render as rerender, refreshMe } from "../app.js";
import { compApproveDialog, compCard, compOf } from "../comp-ui.js";
import { countryName } from "../countries.js";

export async function decide(id, action, req = null) {
  let comment = "", extra = {};
  // extra time (its end) and compensation (extra time, a trip's rest days / holidays): the approver's choice
  if (action === "approve" && req && (req.type === "overtime" || compOf(req))) {
    const v = await compApproveDialog(req, t("approve")); if (!v) return false;
    comment = v.comment; extra = { ...(v.end_time ? { end_time: v.end_time } : {}), ...(v.comp ? { comp: v.comp } : {}) };
  }
  else if (action === "reject") { comment = await confirm(t("reject"), { input: t(req && req.type === "break" ? "comment_optional" : "reject_reason"), required: !(req && req.type === "break"), okText: t("reject"), danger: true }); if (comment === null) return false; }
  else if (action === "approve") { comment = await confirm(t("approve_q"), { input: t("comment_optional"), okText: t("approve") }); if (comment === null) return false; }
  else if (action === "return") { comment = await confirm(t("return_q"), { input: t("return_reason"), required: true, okText: t("return_req"), danger: true }); if (comment === null) return false; }
  else { comment = await confirm(t("cancel_q"), { input: t("cancel_reason"), okText: t("cancel_request"), danger: true }); if (comment === null) return false; }
  try {
    await api.post(`/api/requests/${id}/${action}`, { comment, ...extra });
    toast(t({ approve: "approved_ok", reject: "rejected_ok", cancel: "cancelled_ok", return: "returned_ok" }[action]));
    await refreshMe();
    return true;
  } catch (er) { toast(errText(er), "bad"); return false; }
}

async function postpone(r) {
  const input = h("input", { type: "date", min: r.start_date, required: true });
  const comment = h("textarea", { rows: 2, placeholder: t("comment_optional") });
  const err = h("div", { class: "form-error" });
  const dlg = h("dialog", { class: "dialog" }, h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault();
    try { await api.post(`/api/requests/${r.id}/postpone`, { start: input.value, comment: comment.value.trim() }); dlg.close(); toast(t("postponed_ok")); await refreshMe(); rerender(); }
    catch (er) { err.textContent = errText(er); }
  } }, h("h2", null, t("postpone")), field(t("postpone_to"), input), comment, err,
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("postpone")))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal(); input.focus();
}

/** HR (policy §8): how an approved permission is treated — or (§5) whether a fingerprint correction is confirmed. */
function classifyBox(r, classes, suggestion = null) {
  const comment = h("input", { placeholder: t("comment_optional"), maxlength: 500 });
  const pick = (c) => async () => {
    if (c === "leave" && !(await confirm(t("pc_leave_q"), { okText: t("confirm") }))) return;
    try { await api.post(`/api/requests/${r.id}/hr`, { class: c, comment: comment.value.trim(), ...(end && end.value ? { end_time: end.value } : {}) }); toast(t("saved")); await refreshMe(); rerender(); } catch (e) { toast(errText(e), "bad"); }
  };
  const end = r.type === "overtime" ? h("input", { type: "time", value: r.end_time || "" }) : null;
  const confirmKind = ["correction", "overtime"].includes(r.type);
  return h("section", { class: "card" }, h("h2", null, t(confirmKind ? "hr_confirm_title" : "hr_classify_title")),
    h("p", { class: "sub" }, r.over_min > 0 ? t("pa_classify_hint", { n: hmx(r.over_min) }) : t(r.type === "overtime" ? "ot_hr_hint" : confirmKind ? "hr_confirm_hint" : "hr_classify_hint")),
    end ? field(t("ot_end_approved"), end) : null,
    h("div", { class: "row" }, classes.map((c) => h("button", { class: `btn ${r.hr_class === c ? "primary" : c === "refused" ? "danger" : ""}`, type: "button", "aria-pressed": String(r.hr_class === c), onclick: pick(c) }, t("pc_" + c), suggestion === c ? ` · ${t("pa_suggested")}` : ""))),
    h("div", { style: { marginTop: "10px" } }, comment));
}

// my own permission, external task, remote work or trip: back to its tab on Permissions (with no earlier page in this tab)
const PERM_TAB_TYPES = ["early", "late", "break", "mission", "remote", "trip"];

export async function render(el, params, { me, can }) {
  const d = await api.get(`/api/requests/${params.id}`);
  const r = d.request;
  const own = me.employee && me.employee.id === r.employee_id;
  const tripAhead = r.type === "trip" && r.status === "approved" && r.start_date > todayIso() && (own || can.edit()); // a trip not yet started
  const canCancel = (r.status === "pending" && (own || can.edit())) || (r.status === "approved" && (can.admin() || r.approver_user_id === me.user.id)) || tripAhead;
  const canChangeTrip = r.type === "trip" && r.status === "approved" && (own || can.edit());
  const act = (action) => async () => { if (await decide(r.id, action, r)) rerender(); };
  const row = (k, v) => h("div", null, h("dt", null, t(k)), h("dd", null, v || "—"));
  el.append(
    backLink(own ? (PERM_TAB_TYPES.includes(r.type) ? `#/permissions?type=${r.type}` : isAttendanceReq(r.type) ? "#/attendance" : "#/leave") : d.canDecide ? "#/approvals" : "#/requests"),
    h("div", { class: "page-head" }, h("h1", null, t("lt_" + r.type)), badge(r.status)),
    r.status === "returned" ? returnedNote(r, d, own) : null,
    h("section", { class: "card" }, h("dl", { class: "facts" },
      row("employee", can.staffList() ? h("a", { href: `#/staff/${r.employee_id}` }, nm(r)) : nm(r)),
      row("date", when(r)), r.type === "correction" ? null : row("amount", amountText(r)),
      r.type === "mission" && r.details ? row("mission_place", JSON.parse(r.details).place) : null,
      ...(r.type === "mission" ? missionRows(r, row, can) : []),
      ...(r.type === "trip" ? tripRows(r, row, can) : []),
      // the monthly permission allowance: within it "Within monthly allowance"; the minutes over it — HR's class or waiting
      ...(isPermission(r.type) && r.allow_min !== null && r.allow_min !== undefined ? [
        row("pa_this_req", h("span", { class: "num" }, r.allow_min ? t("pa_within_n", { n: hmx(r.allow_min) }) : null, r.allow_min && r.over_min ? " · " : null, r.over_min ? t("pa_over_n", { n: hmx(r.over_min) }) : null)),
        row("hr_classification", h("span", null, r.allow_min ? h("span", { class: "badge b-approved" }, t("pc_allowance")) : null, r.allow_min && r.over_min ? " " : null,
          r.over_min ? (r.hr_class && r.hr_class !== "allowance" ? h("span", { class: "badge b-approved" }, t("pc_" + r.hr_class)) : h("span", { class: "badge b-pending" }, t("pa_waiting_hr", { s: t("pc_leave") }))) : null))]
        : [d.classes && r.hr_class ? row("hr_classification", h("span", { class: "badge b-approved" }, t("pc_" + r.hr_class))) : null]),
      r.type === "overtime" && r.over_12h ? h("div", { class: "note warn", style: { gridColumn: "1/-1" } }, t("ot_over12", { n: (r.day_span_min / 60).toFixed(1) }), " — ", t("ot_over12_hint")) : null,
      ...earlyRows(r, row),
      ["annual", "emergency", "umrah"].includes(r.type) ? row("current_balance", balText(r.balance)) : null,
      isPermission(r.type) && d.deducted > 0 ? row("deducted_from_annual", t("hours", { n: d.deducted / 60 })) : null,
      r.type === "comp_day" ? row("comp_choice", t(r.comp_choice === "pay" ? "comp_pay" : "comp_leave")) : null,
      r.relation ? row(r.type === "patient_care" ? "patient_relation" : "relation", r.type === "bereavement" ? t("rel_" + r.relation) : r.relation) : null,
      r.event_date ? row(r.type === "bereavement" ? "death_date" : r.type === "childcare" ? "child_birth_date" : r.type === "marriage" ? "marriage_date" : "birth_date", dmy(r.event_date)) : null,
      row("approver", d.approver ? `${[d.approver, d.altApprover].filter(Boolean).map((x) => nm(x) || x.username).join(getLang() === "en" ? " or " : " أو ")} · ${t("route_" + r.route_reason)}`
        : r.route_reason === "hr_final" ? t("route_hr_final") : "—"),
      // decided: who did it (with two approvers, the other one sees this and has nothing left to do)
      d.decider && ["approved", "rejected", "returned"].includes(r.status) ? row("decided_by", h("span", null, h("span", { class: `badge b-${r.status}` }, t("rs_" + r.status)), " ", nm(d.decider) || d.decider.username, r.decided_at ? h("span", { class: "muted" }, ` · ${dateTime(r.decided_at)}`) : null)) : null,
      row("submitted_at", dateTime(r.created_at)),
      r.reason ? h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("reason")), h("dd", null, r.reason)) : null),
      // the person's month (the manager sees the same figures as the form)
      d.usage ? h("div", { style: { marginTop: "14px" } }, usageBox(d.usage, r.status === "pending" ? r.minutes : 0, { pending: false })) : null,
      d.files.length ? h("div", { style: { marginTop: "14px" } }, h("h3", null, t("attachments")),
        d.files.map((f) => h("div", { class: "row" }, h("a", { href: `/api/files/${f.id}`, target: "_blank", rel: "noopener", onclick: (ev) => { ev.preventDefault(); viewFile(f); } }, f.name),
          h("button", { class: "btn small", type: "button", onclick: () => viewFile(f) }, "👁 ", t("view"))))) : null,
      // sick leave: the certificate is needed before approval (Art. 47); other leaves: the document is optional
      d.needsProof || d.proofMissing ? h("div", { class: "note", style: { marginTop: "14px" } }, t(d.needsProof ? "proof_needed" : "lvp_not_attached"),
        own || can.edit() ? h("label", { class: "btn small", style: { marginInlineStart: "10px", cursor: "pointer" } }, t("attach_proof"),
          h("input", { type: "file", hidden: true, accept: "application/pdf,image/png,image/jpeg,image/webp", onchange: async (ev) => {
            const f = ev.target.files[0]; if (!f) return;
            try { await api.upload(`/api/requests/${r.id}/files?name=${encodeURIComponent(f.name)}`, f); toast(t("saved")); rerender(); } catch (er) { toast(errText(er), "bad"); }
          } })) : null) : null,
      d.sickPay ? h("div", { style: { marginTop: "14px" } }, h("h3", null, t("sick_pay")),
        h("dl", { class: "facts" }, Object.entries(d.sickPay).filter(([, n]) => n).sort((a, b) => b[0] - a[0]).map(([p, n]) => h("div", null, h("dt", null, t("pay_pct", { p })), h("dd", { class: "num" }, t("days", { n })))))) : null),
    d.canDecide || canCancel ? h("div", { class: "row" },
      d.canDecide ? h("button", { class: "btn ok", type: "button", onclick: act("approve") }, t("approve")) : null,
      d.canDecide ? h("button", { class: "btn danger", type: "button", onclick: act("reject") }, t("reject")) : null,
      d.canDecide ? h("button", { class: "btn", type: "button", onclick: act("return") }, "↩ ", t("return_req")) : null,
      d.canPostpone ? h("button", { class: "btn", type: "button", onclick: () => postpone(r) }, t("postpone")) : null,
      canCancel ? h("button", { class: "btn", type: "button", onclick: act("cancel") }, t("cancel_request")) : null) : null,
    canChangeTrip ? h("div", { class: "row" }, h("button", { class: "btn", type: "button", onclick: () => tripChangeDialog(r) }, "✎ ", t("trip_change"))) : null,
    compCard(r, d, { own, onDone: async () => { await refreshMe(); rerender(); } }),
    // Admin only: correct a final decision (approved ↔ rejected), with a reason — logged, the balance follows
    can.admin() && ["approved", "rejected"].includes(r.status) ? h("div", { class: "row" }, h("button", { class: "btn small", type: "button", onclick: () => correctDialog(r) }, "✎ ", t("req_correct"))) : null,
    d.canClassify ? classifyBox(r, d.classes, d.suggestion) : null,
    h("section", { class: "card" }, h("h2", null, t("history")),
      h("ol", { class: "timeline" }, d.events.map((e) => h("li", null, h("div", null,
        h("div", null, h("b", null, (e.actor_name && (nm({ name_ar: e.actor_name, name_en: e.actor_name_en }))) || e.actor_username || "—"), " · ", t("ev_" + e.action)),
        h("div", { class: "sub" }, dateTime(e.at)), e.comment ? h("div", null, e.comment) : null))))));
}

/** Early leave: the approved time, when the person really checked out, and the minutes used (or "Not used"). */
function earlyRows(r, row) {
  if (r.type !== "early") return [];
  let x = {}; try { x = JSON.parse(r.details || "{}") || {}; } catch { x = {}; }
  const out = [row("el_planned", r.early_time)];
  if (r.status === "approved" && x.actual_out) {
    out.push(row("el_actual", x.actual_out));
    out.push(row("el_used", x.not_used ? h("span", { class: "badge b-cancelled" }, t("el_not_used")) : t("minutes_n", { n: num(x.used_min || 0) })));
    if (x.unapproved_min) out.push(row("el_unapproved", h("span", { class: "badge b-rejected" }, "⚠️ ", t("minutes_n", { n: num(x.unapproved_min) }))));
  }
  return out;
}
/** Admin: correct an approved or rejected request to the other decision, with a reason. */
function correctDialog(r) {
  const to = r.status === "approved" ? "rejected" : "approved";
  const reason = h("textarea", { rows: 3, required: true, placeholder: t("req_correct_reason") });
  const errBox = h("div", { class: "form-error" });
  const dlg = h("dialog", { class: "dialog" }, h("form", { class: "form", onsubmit: async (ev) => {
    ev.preventDefault();
    try { await api.post(`/api/requests/${r.id}/correct`, { to, reason: reason.value.trim() }); dlg.close(); toast(t("saved")); rerender(); } catch (e) { errBox.textContent = errText(e); }
  } }, h("h2", null, t("req_correct")), h("p", { class: "sub" }, t(to === "approved" ? "req_correct_to_approved" : "req_correct_to_rejected")),
    field(t("req_correct_reason"), reason), errBox,
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary" }, t("req_correct")))));
  dlg.addEventListener("close", () => dlg.remove()); document.body.append(dlg); dlg.showModal();
}

/** A business trip: where, inside / outside Oman, the travel days, its days and nights, the rest days inside it and the
 * allowance (HR/Admin may correct it). */
function tripRows(r, row, can) {
  const x = JSON.parse(r.details || "{}");
  const out = [row("trip_destination", `${x.city || ""} · ${countryName(x.country, getLang())}`), row("trip_where", t(x.outside_oman ? "trip_outside" : "trip_inside")),
    row("trip_travel", `${dmy(x.depart_date)} → ${dmy(x.return_date)}`), row("allow_days", t("allow_n_days", { n: num(x.days || 0) })), row("allow_nights", num(x.nights || 0)),
    row("trip_rest_days", x.rest_days && x.rest_days.length ? x.rest_days.map(dmy).join(" · ") : "—")];
  if (x.extends) out.push(row("trip_extends", h("a", { href: `#/leave/${x.extends}` }, `#${x.extends}`)));
  if (r.status === "approved" && x.rates) out.push(row("allow_amount", h("span", null, h("b", null, `${Number(x.allowance || 0).toFixed(3)} ${t("omr")}`),
    h("div", { class: "muted", style: { unicodeBidi: "isolate" } }, h("bdi", null, `${num(x.days_outside ?? x.days ?? 0)} ${t("allow_days_short")} × ${x.rates.day}`), " + ", h("bdi", null, `${num(x.nights || 0)} ${t("allow_nights_short")} × ${x.rates.night}`)),
    x.allowance_note ? h("div", { class: "muted" }, "✎ ", x.allowance_note) : null,
    can.edit() ? h("button", { class: "btn small", type: "button", style: { marginInlineStart: "8px" }, onclick: () => allowanceDialog(r, { ...x, outside_muscat: true, days_outside: x.days_outside ?? x.days }) }, t("allow_correct")) : null)));
  return out;
}
/** Shorten an approved trip (applied now) or extend it (a new request through the same approvals). */
function tripChangeDialog(r) {
  const end = h("input", { type: "date", name: "end", value: r.end_date, min: r.start_date });
  const reason = h("textarea", { name: "reason", rows: 2, maxlength: 500 });
  const errBox = h("div", { class: "form-error" });
  const dlg = h("dialog", { class: "dialog" }, h("form", { class: "form", onsubmit: async (ev) => {
    ev.preventDefault();
    if (!reason.value.trim()) { errBox.textContent = t("required"); reason.focus(); return; }
    try {
      const o = await api.post(`/api/requests/${r.id}/trip-change`, { end: end.value, reason: reason.value.trim() });
      dlg.close();
      if (o.extension) { toast(t("trip_extend_sent")); location.hash = `#/leave/${o.extension.id}`; } else { toast(t("saved")); rerender(); }
    } catch (er) { errBox.textContent = errText(er); }
  } }, h("h2", null, t("trip_change")), h("p", { class: "sub" }, t("trip_change_hint")),
    field(t("trip_new_end"), end, { req: true }), field(t("trip_change_reason"), reason, { req: true }), errBox,
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("save")))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}

/** An external task's days, outside Muscat, nights and allowance; HR/Admin may correct the allowance. */
function missionRows(r, row, can) {
  const x = JSON.parse(r.details || "{}"), days = x.days || 1;
  const out = [row("allow_days", t("allow_n_days", { n: num(days) })), row("mission_outside_muscat", x.outside_muscat ? t("yes") : t("no"))];
  if (x.outside_muscat) out.push(row("allow_nights", num(x.nights || 0)));
  if (r.status === "approved") out.push(row("allow_amount", h("span", null, h("b", null, `${Number(x.allowance || 0).toFixed(3)} ${t("omr")}`),
    // how it was worked out, on its own line, left to right: "3 days × 5 + 2 nights × 12.5"
    x.rates ? h("div", { class: "muted", style: { unicodeBidi: "isolate" } }, h("bdi", null, `${num(x.days_outside || 0)} ${t("allow_days_short")} × ${x.rates.day}`), " + ", h("bdi", null, `${num(x.nights || 0)} ${t("allow_nights_short")} × ${x.rates.night}`)) : null,
    x.allowance_note ? h("div", { class: "muted" }, "✎ ", x.allowance_note) : null,
    can.edit() ? h("button", { class: "btn small", type: "button", style: { marginInlineStart: "8px" }, onclick: () => allowanceDialog(r, x) }, t("allow_correct")) : null)));
  return out;
}
function allowanceDialog(r, x) {
  const outside = h("input", { type: "checkbox", checked: !!x.outside_muscat });
  const days = h("input", { type: "number", min: "0", step: "1", value: x.days_outside ?? x.days ?? 1 });
  const nights = h("input", { type: "number", min: "0", step: "1", value: x.nights || 0 });
  const amount = h("input", { type: "number", min: "0", step: "0.001", placeholder: t("allow_amount_auto") });
  const note = h("textarea", { rows: 2, required: true });
  const errBox = h("div", { class: "form-error" });
  const dlg = h("dialog", { class: "dialog" }, h("form", { class: "form", onsubmit: async (ev) => {
    ev.preventDefault();
    if (!note.value.trim()) { errBox.textContent = t("required"); return; }
    try {
      await api.post(`/api/requests/${r.id}/allowance`, { outside_muscat: outside.checked, days_outside: Number(days.value || 0), nights: Number(nights.value || 0), amount: amount.value === "" ? null : Number(amount.value), note: note.value.trim() });
      dlg.close(); toast(t("saved")); rerender();
    } catch (er) { errBox.textContent = errText(er); }
  } },
    h("h2", null, t("allow_correct")),
    h("label", { class: "row", style: { gap: "8px", alignItems: "center" } }, outside, t("mission_outside_muscat")),
    h("div", { class: "fields" }, field(t("allow_days_out"), days), field(t("allow_nights"), nights), field(t("allow_amount_manual"), amount, { hint: t("allow_amount_manual_hint") })),
    field(t("adjust_reason"), note, { full: true }), errBox,
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("save")))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}

/** A returned request: what the reviewer asked to change; its owner changes it and sends it again from here. */
function returnedNote(r, d, own) {
  const ev = [...d.events].reverse().find((e) => e.action === "returned");
  const who = ev ? (nm({ name_ar: ev.actor_name, name_en: ev.actor_name_en }) || ev.actor_username) : "";
  return h("div", { class: "note warn rl-returned" },
    h("b", null, "↩ ", t("returned_box")), ev ? h("div", { class: "sub" }, t("returned_by", { name: who, d: dateTime(ev.at) })) : null,
    ev && ev.comment ? h("p", { style: { margin: "6px 0" } }, h("bdi", { dir: "auto" }, ev.comment)) : null,
    own ? h("button", { class: "btn primary", type: "button", onclick: () => resubmitDialog(r) }, "✎ ", t("resubmit_btn")) : null);
}
/** Change a returned request and send it again: the dates (leave), the date and times (permissions, breaks, corrections,
 * external tasks), the reason; checked like a new request, then it waits for approval again. */
function resubmitDialog(r) {
  const x = JSON.parse(r.details || "{}");
  const D = (v) => h("input", { type: "date", value: v || "" }), T = (v) => h("input", { type: "time", step: 1800, value: v || "" });
  const range = !["early", "late", "break", "correction", "mission", "overtime", "trip"].includes(r.type);
  const f = { start: D(r.start_date), end: D(r.end_date), date: D(r.start_date), endDate: D(r.end_date), time: T(r.early_time), endTime: T(r.end_time),
    place: h("input", { value: (r.type === "trip" ? x.city : x.place) || "" }), reason: h("textarea", { rows: 3 }), note: h("textarea", { rows: 2 }), depart: D(x.depart_date), ret: D(x.return_date) };
  f.reason.value = r.reason || "";
  const fields = range ? [field(t("start_date"), f.start), field(t("end_date"), f.end)]
    : r.type === "overtime" ? [field(t("ot_end_approved"), f.endTime)]
    : r.type === "trip" ? [field(t("trip_from"), f.start), field(t("trip_to"), f.end), field(t("trip_city"), f.place), field(t("trip_depart"), f.depart), field(t("trip_return"), f.ret)]
    : r.type === "mission" ? [field(t("start_date"), f.date), field(t("end_date"), f.endDate), field(t("holiday_from"), f.time), field(t("holiday_to"), f.endTime), field(t("mission_place"), f.place)]
    : [field(t("date"), f.date), field(t(r.type === "correction" ? "att_in" : "holiday_from"), f.time), ["break", "correction"].includes(r.type) ? field(t(r.type === "correction" ? "att_out" : "holiday_to"), f.endTime) : null];
  const errBox = h("div", { class: "form-error" });
  const dlg = h("dialog", { class: "dialog" }, h("form", { class: "form", onsubmit: async (ev) => {
    ev.preventDefault();
    const body = { reason: f.reason.value.trim(), note: f.note.value.trim(), relation: r.relation, event_date: r.event_date, comp_choice: r.comp_choice };
    if (range) Object.assign(body, { start: f.start.value, end: f.end.value, date: f.start.value });
    else Object.assign(body, { date: f.date.value, time: f.time.value || null, end_time: f.endTime.value || null });
    if (r.type === "overtime") Object.assign(body, { date: r.start_date, time: r.early_time });
    if (r.type === "trip") Object.assign(body, { start: f.start.value, end: f.end.value, country: x.country, city: f.place.value.trim(), outside_oman: !!x.outside_oman, depart_date: f.depart.value, return_date: f.ret.value });
    if (r.type === "mission") Object.assign(body, { end_date: f.endDate.value || f.date.value, place: f.place.value.trim(), outside_muscat: !!x.outside_muscat, overnight: !!x.overnight });
    try { await api.post(`/api/requests/${r.id}/resubmit`, body); dlg.close(); toast(t("resubmitted_ok")); rerender(); } catch (er) { errBox.textContent = errText(er); }
  } },
    h("h2", null, t("resubmit_btn")), h("div", { class: "fields" }, fields.filter(Boolean)), field(t("reason"), f.reason, { full: true }), field(t("resubmit_note"), f.note, { full: true }), errBox,
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("resubmit_btn")))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}
