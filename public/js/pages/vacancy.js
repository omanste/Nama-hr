// الوظيفة الشاغرة · A vacancy (Recruitment, HR): «New vacancy» opens here as a full page; a vacancy's page shows all its
// data with Edit and Save, publish / close / reopen, its application link and QR code, and «Applicants for this vacancy»
// (the Candidates table, that vacancy only) with «Add candidate», which links the new candidate to this vacancy. Back at
// the top goes to the page before (a new vacancy: the Vacancies tab). Admin: delete the vacancy.
import { api } from "../api.js";
import { t, nm } from "../i18n.js";
import { h, toast, errText, empty, pageHead, backLink, num, dmy } from "../ui.js";
import { render as redraw } from "../app.js";
import { vacName, deleteButton } from "../rec-common.js";
import { vacancyForm, vBadge, linkBox } from "../vacancies.js";
import { candidatesTab, addCandidate } from "./recruitment.js";

export async function render(el, params, { me, query }) {
  const R = me.recruitment || {};
  if (!R.is_hr) { el.append(empty(t("forbidden"))); return; }
  const isNew = params.id === "new";
  const [jds, deps] = await Promise.all([api.get("/api/job-descriptions").catch(() => ({ items: [] })), api.get("/api/departments").catch(() => ({ items: [] }))]);
  const ctx = { jds: jds.items, deps: deps.items };
  const toList = "#/recruitment?tab=vacancies";

  if (isNew) {
    el.append(backLink(toList), pageHead(t("rc_vac_new")),
      h("section", { class: "card", "data-card": "vacancy-form" }, vacancyForm(null, ctx, {
        onSaved: (v) => { location.replace(`#/vacancy/${v.id}`); },
        onCancel: () => { location.hash = toList; } })));
    return;
  }

  const d = await api.get(`/api/vacancies/${Number(params.id)}`);
  const v = d.vacancy;
  const view = h("div");
  const setStatus = (status) => async () => {
    try { await api.put(`/api/vacancies/${v.id}`, { status }); toast(t("saved")); redraw(); }
    catch (e) { if (e.field) edit({ status, error: e }); else toast(errText(e), "bad"); }
  };
  const editBtn = h("button", { class: "btn small", type: "button", "data-act": "edit", onclick: () => edit() }, "✏️ ", t("edit"));
  const row = (k, val, attrs = {}) => h("div", null, h("span", { class: "sub" }, t(k), ": "), h("span", attrs, val || "—"));
  const text = (k, ar, en) => (ar || en ? h("div", { class: "vac-text" }, h("h3", null, t(k)),
    ar ? h("p", { dir: "rtl", lang: "ar", style: { whiteSpace: "pre-line" } }, ar) : null, en ? h("p", { dir: "ltr", lang: "en", style: { whiteSpace: "pre-line" } }, en) : null) : null);
  const details = () => h("section", { class: "card", "data-card": "vacancy" },
    h("div", { class: "card-head" }, h("h2", null, t("rc_details")), h("div", { class: "row", style: { flexWrap: "wrap", gap: "8px" } },
      v.status === "draft" ? h("button", { class: "btn small primary", type: "button", "data-act": "open", onclick: setStatus("open") }, "🚀 ", t("rc_vac_publish")) : null,
      v.status === "open" ? h("button", { class: "btn small", type: "button", "data-act": "close", onclick: setStatus("closed") }, t("rc_vac_close")) : null,
      v.status === "closed" ? h("button", { class: "btn small", type: "button", "data-act": "reopen", onclick: setStatus("open") }, "↩️ ", t("rc_vac_reopen")) : null,
      editBtn)),
    v.status === "closed" && v.closed_reason ? h("div", { class: "fam-sub", "data-closed": v.closed_reason }, t("rc_vac_closed_" + v.closed_reason)) : null,
    h("div", { class: "fields" },
      row("rc_jd_title_ar", v.title_ar, { dir: "rtl" }), row("rc_jd_title_en", v.title_en, { dir: "ltr" }),
      row("rc_department", nm({ name_ar: v.dept_ar, name_en: v.dept_en })),
      row("rc_vac_hired_needed", `${num(v.hired)}/${num(v.needed)}`, { dir: "ltr", "data-hired": v.hired }),
      row("rc_vac_applicants_l", num(v.total), { "data-applicants": v.total }),
      row("rc_vac_closes_on", v.closes_on ? dmy(v.closes_on) : ""),
      row("rc_c_status", null)),
    text("rc_vac_desc", v.desc_ar, v.desc_en), text("rc_vac_quals", v.quals_ar, v.quals_en),
    (v.questions || []).length ? h("div", null, h("h3", null, t("rc_vac_questions")), h("ol", null, v.questions.map((q) =>
      h("li", { dir: "auto" }, nm({ name_ar: q.ar, name_en: q.en }), q.required ? h("span", { class: "req" }, " *") : null)))) : null);
  const drawView = () => {
    const card = details();
    // the status as a badge on its line
    const st = card.querySelector(".fields > div:last-child > span:last-child"); if (st) st.replaceChildren(vBadge(v.status));
    view.replaceChildren(card);
  };
  const edit = (opts = {}) => {
    view.replaceChildren(h("section", { class: "card", "data-card": "vacancy-form" }, h("h2", null, "✏️ ", t("edit")),
      vacancyForm(v, ctx, { ...opts, onSaved: () => redraw(), onCancel: () => drawView() })));
    view.scrollIntoView({ block: "start" });
  };

  // the applicants: the Candidates table, this vacancy only; «Add candidate» links the new one to it
  const applicants = h("div");
  el.append(backLink(toList),
    pageHead(vacName(v), vBadge(v.status), deleteButton(me, "vacancy", v.id, () => { location.hash = toList; })),
    h("p", { class: "sub" }, [nm({ name_ar: v.dept_ar, name_en: v.dept_en }), v.closes_on ? `${t("rc_vac_closes")} ${dmy(v.closes_on)}` : null].filter(Boolean).join(" · ")),
    view,
    v.status === "open" && v.link ? h("section", { class: "card", "data-card": "link" }, h("h2", null, "🔗 ", t("rc_vac_link")), linkBox(v)) : null,
    h("section", { class: "card", "data-card": "applicants" },
      h("div", { class: "card-head" }, h("h2", null, t("rc_vac_applicants_for"), " ", h("span", { class: "badge b-muted" }, num(v.total))),
        h("button", { class: "btn primary", type: "button", "data-act": "add-candidate", disabled: v.status !== "open", title: v.status !== "open" ? t("rc_vac_add_open_only") : "",
          onclick: () => addCandidate({ vacancy_id: v.id }) }, "➕ ", t("rc_add"))),
      v.status !== "open" ? h("p", { class: "sub" }, t("rc_vac_add_open_only")) : null,
      applicants));
  drawView();
  await candidatesTab(applicants, me, query, null, { vacancy: v.id });
}
