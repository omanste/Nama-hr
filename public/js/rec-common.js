// التوظيف · Recruitment: what the recruitment screens share — the status badges, names, a form dialog and the file picker.
import { t, getLang } from "./i18n.js";
import { h, toast, errText } from "./ui.js";

export const STATUSES = ["new", "interviewing", "shortlisted", "offer", "signed", "hired", "rejected", "withdrawn"];
export const SOURCES = ["ad", "referral", "walk_in", "other"];
const TONE = { new: "b-muted", interviewing: "b-pending", shortlisted: "b-mission", offer: "b-active", signed: "b-approved", hired: "b-approved", rejected: "b-rejected", withdrawn: "b-cancelled" };
const C_TONE = { draft: "b-muted", returned: "b-returned", signing: "b-pending", locked: "b-approved", replaced: "b-cancelled", void: "b-cancelled" };

const pick = (o, base) => (o ? (getLang() === "ar" ? o[`${base}_ar`] || o[`${base}_en`] : o[`${base}_en`] || o[`${base}_ar`]) || "" : "");
export const candName = (c) => pick(c, "name") || "—";
export const posName = (c) => pick(c, "position");
export const deptName = (c) => pick(c, "dept");

export const statusBadge = (s) => h("span", { class: `badge ${TONE[s] || "b-muted"}`, "data-status": s }, t("rc_st_" + s));
/** The contract's state: a draft, with the candidate / CEO / Chairman, locked… */
export function contractState(c) {
  const st = c.status === "signing" && c.step ? `rc_step_${c.step}` : `rc_cst_${c.status}`;
  return h("span", { class: `badge ${c.status === "signing" && c.step === "lock_failed" ? "b-rejected" : C_TONE[c.status] || "b-muted"}`, "data-cstatus": c.status }, t(st));
}
export const contractNo = (c) => c.number || c.draft_ref || `#${c.id}`;
/** "2026-12-14T10:30" (Muscat, as typed) → "14/12/2026 10:30" */
export const whenText = (at) => (at ? `${String(at).slice(0, 10).split("-").reverse().join("/")} ${String(at).slice(11, 16)}`.trim() : "—");

/** A form in a dialog: save(form) throws to show the error; closes when it succeeds. */
export function recDialog(title, fields, save, { note, okText = t("save"), wide = true } = {}) {
  const err = h("div", { class: "form-error", role: "alert" });
  const ok = h("button", { class: "btn primary", type: "submit" }, okText);
  const form = h("form", { class: "form", onsubmit: async (ev) => {
    ev.preventDefault();
    if (!form.reportValidity()) return;
    ok.disabled = true; err.textContent = "";
    try { const keep = await save(form); if (keep !== false) { dlg.close(); toast(t("saved")); } }
    catch (er) { err.textContent = errText(er); }
    finally { ok.disabled = false; }
  } }, h("h2", null, title), note ? h("p", { class: "sub" }, note) : null, h("div", { class: "fields" }, fields), err,
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), ok));
  const dlg = h("dialog", { class: wide ? "dialog wide" : "dialog" }, form);
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
  return dlg;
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
  return h("div", { class: `note ${m.via ? "" : "warn"}`, "data-msg": m.via || "manual" },
    m.via ? t(m.via === "whatsapp" ? "rc_msg_wa" : "rc_msg_email") : t("rc_msg_manual"), " ",
    m.wa_url ? h("a", { class: "btn small", href: m.wa_url, target: "_blank", rel: "noopener" }, "💬 ", t("rc_msg_open_wa")) : null);
}

/** Averages per criterion, the recommendations and the forms side by side. */
export function resultsView(r, { onCorrect } = {}) {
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
          onCorrect ? h("div", null, h("button", { class: "btn small", type: "button", "data-act": "correct", onclick: () => onCorrect(f) }, "✏️ ", t("rc_correct"))) : null)))))));
}
