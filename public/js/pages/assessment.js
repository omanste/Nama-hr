// تقييم المقابلة · Interview assessment: the interviewer scores each criterion 1–5 with a comment, an overall note and a
// recommendation (hire · maybe · reject). Saved as a draft until submitted; then locked (only HR can correct it, with a
// reason). Blind: the others' forms show only after submitting, and only to those Settings allow.
import { api } from "../api.js";
import { t, nm } from "../i18n.js";
import { h, field, toast, errText, pageHead, backLink, dateTime, confirm } from "../ui.js";
import { render as redraw } from "../app.js";
import { candName, posName, whenText, resultsView, reqNote } from "../rec-common.js";

export async function render(el, params) {
  const d = await api.get(`/api/interviews/${Number(params.id)}/assessment`);
  const i = d.interview, a = d.assessment, locked = !!(a && a.submitted_at);
  const cName = (c) => nm({ name_ar: c.ar, name_en: c.en });
  const scores = (a && a.scores) || {};
  el.append(backLink("#/recruitment"), pageHead(t("rc_assessment")),
    h("p", { class: "sub" }, h("b", { dir: "auto" }, candName(i)), " · ", posName(i), " · ", whenText(i.at), i.place ? ` · ${i.place}` : ""),
    i.status === "cancelled" ? h("div", { class: "note bad" }, t("rc_iv_cancelled")) : null,
    locked ? h("div", { class: "note", "data-locked": "1" }, t("rc_form_locked", { n: dateTime(a.submitted_at) }),
      a.corrected_at ? h("div", null, t("rc_corrected", { n: a.correction_reason || "" })) : null) : h("p", { class: "sub" }, t("rc_assess_hint")),
    !locked && i.status !== "cancelled" ? reqNote() : null);
  const star = () => (locked ? null : h("span", { class: "req", "aria-hidden": "true" }, " *"));

  // one row per criterion: 1–5 as buttons (big enough for a phone) and a comment
  const rows = d.criteria.map((c) => {
    let val = (scores[c.key] || {}).score || null;
    const btns = [1, 2, 3, 4, 5].map((n) => h("button", { type: "button", class: `btn small${val === n ? " primary" : ""}`, "data-score": n, "aria-pressed": String(val === n), disabled: locked,
      style: { minWidth: "42px" }, onclick: () => { val = val === n ? null : n; card.classList.remove("invalid"); btns.forEach((b, j) => { b.classList.toggle("primary", val === j + 1); b.setAttribute("aria-pressed", String(val === j + 1)); }); } }, String(n)));
    const com = h("input", { value: (scores[c.key] || {}).comment || "", dir: "auto", placeholder: t("rc_comment"), disabled: locked, "aria-label": `${cName(c)} · ${t("rc_comment")}` });
    const card = h("div", { class: "card", "data-criterion": c.key });
    return { c, get: () => ({ score: val, comment: com.value }), el: card.append(
      h("b", null, cName(c), star()), h("div", { class: "row", role: "group", "aria-label": cName(c), style: { gap: "6px", margin: "8px 0", flexWrap: "wrap" } }, btns), com) || card };
  });
  const note = h("textarea", { name: "overall_note", rows: 4, dir: "auto", disabled: locked }, (a && a.overall_note) || "");
  let rec = (a && a.recommendation) || null;
  const recBtns = ["hire", "maybe", "reject"].map((k) => h("button", { type: "button", class: `btn${rec === k ? " primary" : ""}`, "data-rec": k, "aria-pressed": String(rec === k), disabled: locked,
    onclick: () => { rec = k; recBox.classList.remove("invalid"); recBtns.forEach((b) => { const on = b.dataset.rec === k; b.classList.toggle("primary", on); b.setAttribute("aria-pressed", String(on)); }); } }, t("rc_rec_" + k)));
  const recBox = h("div", { class: "rc-rec", "data-field": "recommendation" }, h("div", null, h("b", null, t("rc_recommendation"), star())),
    h("div", { class: "row", style: { gap: "8px", margin: "8px 0", flexWrap: "wrap" } }, recBtns));
  const err = h("div", { class: "form-error", role: "alert" });
  const body = () => ({ scores: Object.fromEntries(rows.map((r) => [r.c.key, r.get()])), overall_note: note.value, recommendation: rec });
  const save = async () => { err.textContent = ""; try { await api.put(`/api/interviews/${i.id}/assessment`, body()); toast(t("rc_draft_saved")); } catch (e) { err.textContent = errText(e); } };
  const submit = async () => {
    err.textContent = "";
    const b = body();
    // the first criterion without a score, or no recommendation: named and marked red
    el.querySelectorAll(".invalid").forEach((x) => x.classList.remove("invalid"));
    const miss = rows.find((r) => !r.get().score);
    if (miss) { err.textContent = t("rc_need_score", { f: cName(miss.c) }); miss.el.classList.add("invalid"); miss.el.scrollIntoView({ block: "center" }); return; }
    if (!b.recommendation) { err.textContent = t("rc_choose_rec"); recBox.classList.add("invalid"); recBox.scrollIntoView({ block: "center" }); return; }
    if (!(await confirm(t("rc_submit_q")))) return;
    try { await api.post(`/api/interviews/${i.id}/assessment/submit`, b); toast(t("rc_submitted")); redraw(); } catch (e) { err.textContent = errText(e); }
  };
  el.append(h("div", { class: "list" }, rows.map((r) => r.el)),
    h("section", { class: "card" }, field(t("rc_overall_note"), note, { full: true }),
      recBox,
      err,
      !locked && i.status !== "cancelled" ? h("div", { class: "row end" },
        h("button", { class: "btn", type: "button", "data-act": "save", onclick: save }, t("rc_save_draft")),
        h("button", { class: "btn primary", type: "button", "data-act": "submit", onclick: submit }, "📨 ", t("rc_submit"))) : null));
  // after submitting: the results, when Settings allow this person to see them
  if (locked && d.results) el.append(h("section", { class: "card", "data-card": "results" }, h("h2", null, t("rc_results")), resultsView(d.results)));
}
