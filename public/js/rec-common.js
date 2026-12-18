// التوظيف · Recruitment: what the recruitment screens share — the status badges, names, a form dialog and the file picker.
import { api } from "./api.js";
import { t, getLang } from "./i18n.js";
import { h, toast, errText, field } from "./ui.js";

export const STATUSES = ["new", "interviewing", "shortlisted", "offer", "signed", "hired", "rejected", "withdrawn"];
export const SOURCES = ["ad", "referral", "walk_in", "other", "public_link"];
export const HAND_SOURCES = SOURCES.filter((s) => s !== "public_link"); // HR adding a candidate by hand
const TONE = { new: "b-muted", interviewing: "b-pending", shortlisted: "b-mission", offer: "b-active", signed: "b-approved", hired: "b-approved", rejected: "b-rejected", withdrawn: "b-cancelled" };
const C_TONE = { draft: "b-muted", returned: "b-returned", signing: "b-pending", locked: "b-approved", replaced: "b-cancelled", void: "b-cancelled" };

const pick = (o, base) => (o ? (getLang() === "ar" ? o[`${base}_ar`] || o[`${base}_en`] : o[`${base}_en`] || o[`${base}_ar`]) || "" : "");
export const candName = (c) => pick(c, "name") || "—";
export const posName = (c) => pick(c, "position");
export const deptName = (c) => pick(c, "dept");

/** The candidate's stage; a new one who applied by the vacancy's link: «New — online application». */
export const statusBadge = (s, online = false) => h("span", { class: `badge ${TONE[s] || "b-muted"}`, "data-status": s, ...(online && s === "new" ? { "data-online": "1" } : {}) },
  t(online && s === "new" ? "rc_st_new_online" : "rc_st_" + s));
/** The contract's state: a draft, with the candidate / CEO / Chairman, locked… */
export function contractState(c) {
  const st = c.status === "signing" && c.step ? `rc_step_${c.step}` : `rc_cst_${c.status}`;
  return h("span", { class: `badge ${c.status === "signing" && c.step === "lock_failed" ? "b-rejected" : C_TONE[c.status] || "b-muted"}`, "data-cstatus": c.status }, t(st));
}
export const contractNo = (c) => c.number || c.draft_ref || `#${c.id}`;
/** "2026-12-14T10:30" (Muscat, as typed) → "14/12/2026 10:30" */
export const whenText = (at) => (at ? `${String(at).slice(0, 10).split("-").reverse().join("/")} ${String(at).slice(11, 16)}`.trim() : "—");

// ---------- required fields: the red * from the start, the note at the top, and errors that name the field ----------
/** «الحقول المعلّمة بـ * إلزامية · Fields marked * are required», at the top of a form with required fields. */
export const reqNote = () => h("p", { class: "req-note", "data-req-note": "" }, h("span", { class: "req", "aria-hidden": "true" }, "* "), t("rc_req_note"));
/** A form field with a name for its errors; either: other fields that also fill it ("name_en"); choice: a list to choose from. */
export function rfield(label, control, { name, either, choice, ...o } = {}) {
  const el = field(label, control, o);
  if (name) el.dataset.field = name;
  if (either) el.dataset.either = either;
  if (choice) el.dataset.choice = "1";
  return el;
}
const ctrlsOf = (el) => [...el.querySelectorAll("input:not([type=search]):not([type=hidden]),select,textarea")];
const labelOf = (el) => {
  const l = el && el.querySelector(":scope > label");
  if (!l) return "";
  const c = l.cloneNode(true); c.querySelectorAll(".req").forEach((x) => x.remove());
  return c.textContent.trim();
};
const filledCtrl = (c) => (c.type === "checkbox" || c.type === "radio" ? c.checked : String(c.value || "").trim() !== "");
function isFilled(el, form) {
  if (el.dataset.filled) return el.dataset.filled === "1"; // set by the page (an uploaded file…)
  const cs = ctrlsOf(el);
  if (cs.some((c) => c.type === "checkbox" || c.type === "radio")) return cs.some(filledCtrl);
  if (cs.some(filledCtrl)) return true;
  return String(el.dataset.either || "").split(/\s+/).filter(Boolean).some((n) => { const o = form.querySelector(`[name="${n}"]`); return !!(o && filledCtrl(o)); });
}
/** The message that names the field: «اختر الوظيفة · Choose the job», «أدخل رقم الهاتف · Enter the mobile». */
export function needText(el, empty = true) {
  let f = labelOf(el);
  if (!f) return t("required");
  if (getLang() !== "ar" && /^[A-Z][a-z]/.test(f)) f = f[0].toLowerCase() + f.slice(1);
  if (!empty) return t("rc_check_f", { f });
  const c = ctrlsOf(el)[0];
  const choose = el.dataset.choice || (c && (c.tagName === "SELECT" || ["checkbox", "radio", "file", "date", "datetime-local"].includes(c.type)));
  return t(choose ? "rc_need_choose" : "rc_need_enter", { f });
}
export function clearMarks(form) {
  form.querySelectorAll(".invalid").forEach((f) => { f.classList.remove("invalid"); const e = f.querySelector(":scope > .field-err"); if (e) e.textContent = ""; });
}
/** Mark one field red with its message (and bring it into view). */
export function markField(form, name, msg) {
  clearMarks(form);
  const el = form.querySelector(`[data-field="${CSS.escape(name)}"]`);
  if (!el) return false;
  el.classList.add("invalid");
  const e = el.querySelector(":scope > .field-err"); if (e) e.textContent = msg;
  el.scrollIntoView({ block: "center" });
  const c = ctrlsOf(el)[0] || el.querySelector("button,label.btn"); if (c && c.focus) c.focus({ preventScroll: true });
  return true;
}
/** Before sending: the first required field left empty is named and marked red. Returns its message, or null. */
export function checkRequired(form) {
  clearMarks(form);
  for (const el of form.querySelectorAll(".field")) {
    if (!el.querySelector(":scope > label .req") || el.closest("[hidden]")) continue;
    if (isFilled(el, form)) continue;
    const msg = needText(el);
    markField(form, el.dataset.field, msg);
    return msg;
  }
  return null;
}
/** A server error: when it says which field, that field is named and marked red; else the usual text. */
export function fieldError(form, e) {
  let msg = errText(e);
  const el = e && e.field && form ? form.querySelector(`[data-field="${CSS.escape(e.field)}"]`) : null;
  if (el) {
    if (["invalid", "required", "incomplete"].includes(e.error)) msg = needText(el, !isFilled(el, form));
    markField(form, e.field, msg);
  }
  return msg;
}
/** A list with nothing in it: say so, and link to where it is added. */
export const emptyList = (key, href, linkKey) => h("div", { class: "note warn rc-empty-list", "data-empty-list": key }, t(key), " ",
  href ? h("a", { href, onclick: () => document.querySelectorAll("dialog[open]").forEach((d) => d.close()) }, t(linkKey), " ›") : null);
/** A field with a note under it (an empty list's link…). */
export const withNote = (el, note) => { if (note) el.insertBefore(note, el.querySelector(":scope > .field-err")); return el; };
export const vacName = (v) => pick(v, "title") || "—";
/** Red marks go away as soon as the field is changed. */
export function liveMarks(form) {
  const off = (ev) => { const f = ev.target.closest && ev.target.closest(".invalid"); if (f) { f.classList.remove("invalid"); const e = f.querySelector(":scope > .field-err"); if (e) e.textContent = ""; } };
  form.addEventListener("input", off); form.addEventListener("change", off);
  return form;
}

/** A form in a dialog: save(form) throws to show the error; closes when it succeeds. Required fields (req) show a red *
 * and the note at the top; one left empty, or refused by the server, is named and marked red. */
export function recDialog(title, fields, save, { note, okText = t("save"), wide = true } = {}) {
  const err = h("div", { class: "form-error", role: "alert" });
  const ok = h("button", { class: "btn primary", type: "submit" }, okText);
  const form = h("form", { class: "form", novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    err.textContent = "";
    const miss = checkRequired(form);
    if (miss) { err.textContent = miss; return; }
    if (!form.reportValidity()) return;
    ok.disabled = true;
    try { const keep = await save(form); if (keep !== false) { dlg.close(); toast(t("saved")); } }
    catch (er) { err.textContent = fieldError(form, er); }
    finally { ok.disabled = false; }
  } }, h("h2", null, title), note ? h("p", { class: "sub" }, note) : null, h("div", { class: "fields" }, fields), err,
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), ok));
  if (form.querySelector(".field > label .req")) form.querySelector("h2").after(reqNote());
  liveMarks(form);
  const dlg = h("dialog", { class: wide ? "dialog wide" : "dialog" }, form);
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
  return dlg;
}

/** The same form on a page (not a dialog): the required marks, the checks and errors that name the field; Save and Cancel. */
export function recForm(fields, save, { onCancel, okText = t("save") } = {}) {
  const err = h("div", { class: "form-error", role: "alert" });
  const ok = h("button", { class: "btn primary", type: "submit", "data-act": "save" }, okText);
  const form = h("form", { class: "form rec-page-form", novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    err.textContent = "";
    const miss = checkRequired(form);
    if (miss) { err.textContent = miss; return; }
    if (!form.reportValidity()) return;
    ok.disabled = true;
    try { await save(form); } catch (er) { err.textContent = fieldError(form, er); } finally { ok.disabled = false; }
  } }, h("div", { class: "fields" }, fields), err,
    h("div", { class: "row end" }, onCancel ? h("button", { class: "btn", type: "button", "data-act": "cancel", onclick: onCancel }, t("cancel")) : null, ok));
  if (form.querySelector(".field > label .req")) form.prepend(reqNote());
  liveMarks(form);
  return form;
}

/** A button that opens the file picker (and the camera on phones when `camera`). */
export function fileButton(label, accept, onFile, { primary = false, camera = false, attrs = {} } = {}) {
  const input = (a) => h("input", { type: "file", hidden: true, accept, ...a, onchange: async (ev) => {
    const f = ev.target.files[0]; ev.target.value = ""; if (!f) return;
    try { await onFile(f); } catch (e) { toast(errText(e), "bad"); }
  } });
  return h("span", { class: "row", style: { gap: "6px" } },
    h("label", { class: `btn small${primary ? " primary" : ""}`, ...attrs }, label, input({})),
    camera ? h("label", { class: "btn small" }, "📷 ", t("scan_camera"), input({ accept: "image/*", capture: "environment" })) : null);
}

/** What was sent to the candidate: WhatsApp / e-mail, or a WhatsApp link for HR to send by hand. */
export function messageNote(m) {
  if (!m) return null;
  // "Send by e-mail" next to WhatsApp: the same message, straight from the HR mailbox, in the candidate's language
  const mail = m.candidate_id ? h("button", { class: "btn small", type: "button", "data-act": "msg-email", disabled: !m.email_ok,
    title: m.email_ok ? m.email : t(m.email ? "em_why_no_mailbox" : "msg_no_email"), onclick: async () => {
      mail.disabled = true;
      try { await api.post(`/api/candidates/${m.candidate_id}/message`, { kind: m.kind, interview_id: m.interview_id }); toast(t("msg_email_sent", { e: m.email })); }
      catch (e) { toast(errText(e), "bad"); } finally { mail.disabled = !m.email_ok; }
    } }, "✉️ ", t("msg_send_email")) : null;
  return h("div", { class: `note ${m.via ? "" : "warn"}`, "data-msg": m.via || "manual" },
    m.via ? t(m.via === "whatsapp" ? "rc_msg_wa" : m.via === "both" ? "rc_msg_both" : "rc_msg_email") : t("rc_msg_manual"), " ",
    m.wa_url ? h("a", { class: "btn small", href: m.wa_url, target: "_blank", rel: "noopener" }, "💬 ", t("rc_msg_open_wa")) : null, " ", mail,
    m.candidate_id ? h("div", { class: "sub", dir: "auto" }, "✉️ ", m.email ? (m.email_ok ? m.email : `${m.email} — ${t("em_why_no_mailbox")}`) : t("msg_no_email")) : null);
}

/** Averages per criterion, the recommendations and the forms side by side. */
export function resultsView(r, { onCorrect, onDelete } = {}) {
  if (!r) return null;
  const crit = r.criteria || [];
  const cName = (c) => (getLang() === "ar" ? c.ar || c.en : c.en || c.ar);
  const sc = (v) => (v === null || v === undefined ? "—" : String(v));
  const who = (f) => (getLang() === "ar" ? f.name_ar || f.name_en : f.name_en || f.name_ar) || "—";
  return h("div", { class: "rc-results" },
    h("div", { class: "row", style: { gap: "8px 16px", flexWrap: "wrap" } },
      h("div", null, h("span", { class: "sub" }, t("rc_overall"), ": "), h("b", { "data-overall": sc(r.overall) }, sc(r.overall)), " / 5"),
      ["hire", "maybe", "reject"].map((k) => h("div", null, h("span", { class: "sub" }, t("rc_rec_" + k), ": "), h("b", null, String(r.recommendations[k] || 0))))),
    h("div", { class: "table-wrap keep-table", style: { overflowX: "auto" } }, h("table", null,
      h("thead", null, h("tr", null, h("th", null, t("rc_criterion")), h("th", null, t("rc_average")), (r.forms || []).map((f) => h("th", null, who(f))))),
      h("tbody", null,
        crit.map((c) => h("tr", null, h("td", null, cName(c)), h("td", { class: "num" }, h("b", null, sc(r.averages[c.key]))),
          (r.forms || []).map((f) => { const s = f.scores[c.key] || {}; return h("td", { class: "num", title: s.comment || "" }, sc(s.score), s.comment ? h("div", { class: "fam-sub", dir: "auto" }, s.comment) : null); }))),
        h("tr", null, h("td", null, t("rc_recommendation")), h("td", null, ""), (r.forms || []).map((f) => h("td", null, f.recommendation ? t("rc_rec_" + f.recommendation) : "—"))),
        h("tr", null, h("td", null, t("rc_overall_note")), h("td", null, ""), (r.forms || []).map((f) => h("td", { dir: "auto" }, f.overall_note || "—",
          f.corrected_at ? h("div", { class: "fam-sub" }, t("rc_corrected", { n: f.correction_reason || "" })) : null,
          onCorrect ? h("div", null, h("button", { class: "btn small", type: "button", "data-act": "correct", onclick: () => onCorrect(f) }, "✏️ ", t("rc_correct"))) : null,
          onDelete ? h("div", null, h("button", { class: "btn small danger", type: "button", "data-act": "delete-assessment", onclick: () => onDelete(f) }, "🗑 ", t("rd_title_assessment"))) : null)))))));
}

// ---------- delete for good (Admin only) ----------
const DEL_ITEMS = ["vacancies", "candidates", "unlinked", "interviews", "assessments", "proposals", "contracts", "signed_contracts", "signatures", "salaries", "messages", "files", "employees", "logins", "employee_files"];
/** Delete a vacancy, candidate, interview, panel scores, contract, messages log or file: lists everything that goes with it,
 * a vacancy asks what happens to its candidates, and the Admin types the name. On live, what can't go says why. */
export async function deleteDialog(type, id, { done } = {}) {
  let choice = "";
  const load = async () => api.get(`/api/rec-delete/${type}/${id}${choice === "unlink" ? "?candidates=unlink" : ""}`);
  let p;
  try { p = await load(); } catch (e) { toast(errText(e), "bad"); return; }
  const list = h("ul", { class: "rc-del-list", "data-del-list": "" });
  const why = h("div");
  const name = h("input", { name: "confirm", dir: "auto", autocomplete: "off", "aria-label": t("rd_type_name") });
  const err = h("div", { class: "form-error", role: "alert" });
  const ok = h("button", { class: "btn danger", type: "submit", "data-act": "confirm-delete" }, "🗑 ", t("rd_delete"));
  const draw = () => {
    list.replaceChildren(...DEL_ITEMS.filter((k) => p.counts[k]).map((k) => h("li", { "data-item": k }, t("rd_i_" + k, { n: p.counts[k] }))),
      ...(p.employees || []).map((e) => h("li", { "data-emp": e.emp_no }, t("rd_emp", { no: e.emp_no, name: pick(e, "name"), login: e.username || "—" }))));
    if (!list.children.length) list.append(h("li", null, t("rd_i_only")));
    why.replaceChildren(...(p.blocked || []).map((b) => h("div", { class: "note bad", "data-blocked": b.code }, t("rd_block_" + b.code, { no: b.emp_no || "" }))));
    ok.disabled = !!(p.blocked || []).length || (type === "vacancy" && p.vacancy_candidates > 0 && !choice);
  };
  const choiceBox = type === "vacancy" && p.vacancy_candidates ? h("fieldset", { class: "rc-del-choice", "data-choice": "" }, h("legend", null, t("rd_vac_cands", { n: p.vacancy_candidates })),
    ...["delete", "unlink"].map((v) => h("label", { class: "rc-del-opt" },
      h("input", { type: "radio", name: "candidates", value: v, style: { width: "20px", height: "20px", minHeight: "0", flex: "none" }, onchange: async () => { choice = v; p = await load(); draw(); } }), t("rd_vac_" + v)))) : null;
  const what = [pick(p, "title"), p.file].filter(Boolean).join(" · ");
  const form = h("form", { class: "form", novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault(); err.textContent = "";
    ok.disabled = true;
    try {
      await api.post(`/api/rec-delete/${type}/${id}`, { confirm: name.value, ...(choice ? { candidates: choice } : {}) });
      dlg.close(); toast(t("rd_done"));
      if (done) done();
    } catch (e) { err.textContent = errText(e); ok.disabled = false; }
  } }, h("h2", null, t("rd_title_" + type)), what ? h("p", { dir: "auto" }, h("b", null, what)) : null,
    h("p", { class: "sub" }, t("rd_goes")), list, choiceBox, why,
    p.env !== "production" ? h("p", { class: "sub", "data-env": p.env }, t("rd_dev_note")) : null,
    field(t("rd_type_name"), name, { full: true, hint: t("rd_type_hint", { name: (p.confirm_names || [p.confirm]).join(t("rd_or")) }) }), err,
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), ok));
  const dlg = h("dialog", { class: "dialog", "data-dialog": "rec-delete" }, form);
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
  draw();
  return dlg;
}
/** The 🗑 button that opens it (Admin only; nothing for anyone else). */
export const deleteButton = (me, type, id, done, { label = true } = {}) => (me && me.user && me.user.role === "admin"
  ? h("button", { class: "btn small danger", type: "button", "data-act": `delete-${type}`, title: t("rd_title_" + type), "aria-label": t("rd_title_" + type),
    onclick: (e) => { e.preventDefault(); e.stopPropagation(); deleteDialog(type, id, { done }); } }, "🗑", label ? [" ", t("rd_delete")] : null) : null);
