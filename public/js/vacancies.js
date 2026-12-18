// الوظائف الشاغرة · Vacancies (Recruitment › Vacancies, HR): the title (from the job titles list), the department, the
// number needed, the description and the qualifications in Arabic and English (auto-translated; HR confirms), the closing
// date and the status (draft · open · closed). Each vacancy shows its applicants by stage; an open one has a public
// application link and a QR code (copy / download) for social media, the website and posters. It closes by itself when
// the number needed is hired or the closing date has passed; HR can reopen it. At the top: the careers page's one fixed
// link and QR code (copy / download), when the page is on (Settings › Recruitment).
import { jobPicker } from "./job-titles.js";
import { api } from "./api.js";
import { t, nm } from "./i18n.js";
import { h, select, field, toast, errText, empty, num, dmy } from "./ui.js";
import { recForm, rfield, emptyList, withNote, vacName, fieldError } from "./rec-common.js";
import { keepQuery } from "./nav.js";

export const V_TONE = { draft: "b-muted", open: "b-approved", closed: "b-cancelled" };
export const vBadge = (s) => h("span", { class: `badge ${V_TONE[s] || "b-muted"}`, "data-vstatus": s }, t("rc_vst_" + s));
const todayIso = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Muscat" }).format(new Date());

export async function vacanciesTab(body, query) {
  const d = await api.get("/api/vacancies");
  // open (drafts too) · closed · all; the choice stays in the address
  let show = ["open", "closed", "all"].includes(query && query.get && query.get("show")) ? query.get("show") : "open";
  const isShown = (v) => show === "all" || (show === "closed" ? v.status === "closed" : v.status !== "closed");
  const list = h("div");
  const filter = h("div", { class: "seg", role: "group", "aria-label": t("rc_vac_show"), "data-filter": "" });
  const draw = () => {
    filter.replaceChildren(...["open", "closed", "all"].map((k) => h("button", { class: `btn small${show === k ? " primary" : ""}`, type: "button", "aria-pressed": String(show === k), "data-show": k,
      onclick: () => { show = k; keepQuery({ show: k === "open" ? null : k }); draw(); } }, t("rc_vac_show_" + k), " ", h("span", { class: "badge b-muted" }, num(d.items.filter((v) => k === "all" || (k === "closed" ? v.status === "closed" : v.status !== "closed")).length)))));
    const rows = d.items.filter(isShown);
    list.replaceChildren(rows.length ? h("div", { class: "vac-list" }, rows.map((v) => vacancyCard(v))) : empty(t(d.items.length ? "rc_vac_none_here" : "rc_vac_none_yet")));
  };
  body.append(h("section", { class: "card", "data-card": "vacancies" },
    h("h2", null, t("rc_tab_vacancies"), " ", h("span", { class: "badge b-muted" }, num(d.items.length))),
    h("p", { class: "sub" }, t("rc_vac_hint")),
    d.careers ? careersBox(d.careers) : null,
    d.unlinked ? h("p", { class: "sub", "data-unlinked": d.unlinked }, t("rc_vac_unlinked", { n: num(d.unlinked) }), " ",
      h("a", { href: "#/recruitment?tab=candidates&vacancy=none" }, t("rc_vac_see_unlinked"), " ›")) : null,
    h("div", { class: "row", style: { flexWrap: "wrap", gap: "8px", marginTop: "10px" } }, filter),
    list));
  draw();
}

/** One vacancy on the list: title, department, hired / needed, applicants, closing date, status; Copy link and QR. The card opens the vacancy. */
function vacancyCard(v) {
  const open = () => { location.hash = `#/vacancy/${v.id}`; };
  return h("article", { class: "card vac-card", "data-vacancy": v.id, tabindex: 0, role: "link", "aria-label": vacName(v), onclick: (e) => { if (!e.target.closest("button, a")) open(); },
    onkeydown: (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); open(); } } },
    h("div", { class: "row", style: { gap: "8px", alignItems: "flex-start" } },
      h("div", { class: "grow" }, h("a", { href: `#/vacancy/${v.id}`, class: "vac-title" }, h("b", { dir: "auto" }, vacName(v))),
        h("div", { class: "fam-sub" }, nm({ name_ar: v.dept_ar, name_en: v.dept_en }) || "—")),
      vBadge(v.status)),
    h("div", { class: "vac-facts" },
      h("div", null, h("span", { class: "sub" }, t("rc_vac_hired_needed")), h("b", { "data-hired": v.hired, dir: "ltr" }, `${num(v.hired)}/${num(v.needed)}`)),
      h("div", null, h("span", { class: "sub" }, t("rc_vac_applicants_l")), h("b", { "data-applicants": v.total }, num(v.total))),
      h("div", null, h("span", { class: "sub" }, t("rc_vac_closes_on")), h("b", null, v.closes_on ? dmy(v.closes_on) : "—"))),
    v.status === "closed" && v.closed_reason ? h("div", { class: "fam-sub", "data-closed": v.closed_reason }, t("rc_vac_closed_" + v.closed_reason)) : null,
    v.status === "open" && v.link ? h("div", { class: "row", style: { gap: "6px", flexWrap: "wrap", marginTop: "auto", paddingTop: "8px" } },
      h("button", { class: "btn small", type: "button", "data-act": "copy-link", onclick: () => copyLink(v.link) }, "📋 ", t("rc_vac_copy")),
      h("button", { class: "btn small", type: "button", "data-act": "qr", onclick: () => downloadQr(v) }, "⬇ ", t("rc_vac_qr_short"))) : null);
}

const copyLink = async (link, input = null) => {
  try { await navigator.clipboard.writeText(link); toast(t("rc_vac_copied")); }
  catch { if (input) { input.focus(); input.select(); document.execCommand && document.execCommand("copy"); toast(t("rc_vac_copied")); } else toast(link); }
};
async function downloadQr(v, qrUrl = `/api/vacancies/${v.id}/qr.png`) {
  try {
    const r = await fetch(qrUrl, { credentials: "same-origin" });
    if (!r.ok) throw new Error();
    const url = URL.createObjectURL(await r.blob());
    const a = h("a", { href: url, download: `${(v.title_en || "vacancy").replace(/[^\w-]+/g, "-").toLowerCase()}-qr.png` });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch { toast(t("error"), "bad"); }
}

/** The careers page: one fixed link and its QR code (copy, download, open). */
function careersBox(c) {
  if (!c.on) return h("div", { class: "note", "data-careers-box": "off" }, "🌐 ", t("rc_careers_off"));
  return h("div", { "data-careers-box": "on" }, h("h3", { style: { margin: "10px 0 0" } }, "🌐 ", t("rc_careers")), h("p", { class: "sub", style: { margin: "2px 0 0" } }, t("rc_careers_hint")),
    linkBox({ id: "careers", link: c.link, title_en: "careers" }, "/api/recruitment/careers-qr.png"));
}

/** The public link and its QR code: copy, download, open. */
export function linkBox(v, qrUrl = `/api/vacancies/${v.id}/qr.png`) {
  const input = h("input", { value: v.link, readonly: true, dir: "ltr", "aria-label": t("rc_vac_link"), onfocus: (e) => e.target.select() });
  return h("div", { class: "vac-link", "data-link": "" },
    h("div", { class: "vac-link-row" },
      h("img", { class: "vac-qr", src: qrUrl, alt: t("rc_vac_qr"), width: 96, height: 96, loading: "lazy" }),
      h("div", { class: "grow" }, h("label", { class: "sub" }, "🔗 ", t("rc_vac_link")), input,
        h("div", { class: "row", style: { gap: "6px", flexWrap: "wrap", marginTop: "6px" } },
          h("button", { class: "btn small", type: "button", "data-act": "copy-link", onclick: () => copyLink(v.link, input) }, "📋 ", t("rc_vac_copy")),
          h("button", { class: "btn small", type: "button", "data-act": "qr", onclick: () => downloadQr(v, qrUrl) }, "⬇ ", t("rc_vac_qr_dl")),
          h("a", { class: "btn small", href: v.link, target: "_blank", rel: "noopener" }, "↗ ", t("rc_vac_open_link"))))));
}

/** Arabic and English side by side, with «Translate» (the empty side from the filled one) and «Confirm translation». */
function biPair(name, v = {}) {
  const st = { auto: null };
  const mark = h("span", { class: "badge b-pending", hidden: true, "data-auto": name }, t("rc_auto_mark"));
  const ar = h("textarea", { name: `${name}_ar`, rows: 4, dir: "rtl", lang: "ar", "aria-label": `${t("rc_vac_" + name)} · العربية`, placeholder: "العربية" }, v[`${name}_ar`] || "");
  const en = h("textarea", { name: `${name}_en`, rows: 4, dir: "ltr", lang: "en", "aria-label": `${t("rc_vac_" + name)} · English`, placeholder: "English" }, v[`${name}_en`] || "");
  for (const [side, ta] of [["ar", ar], ["en", en]]) ta.addEventListener("input", () => { if (st.auto === side) { st.auto = null; mark.hidden = true; } });
  const tr = h("button", { class: "btn small", type: "button", "data-act": "translate", onclick: async () => {
    const from = ar.value.trim() && !en.value.trim() ? "ar" : en.value.trim() && !ar.value.trim() ? "en" : null;
    if (!from) { toast(t("rc_tr_one_side"), "bad"); return; }
    const to = from === "ar" ? "en" : "ar";
    tr.disabled = true;
    try {
      const r = await api.post("/api/translate", { text: (from === "ar" ? ar : en).value, from, to });
      (to === "ar" ? ar : en).value = r.text;
      st.auto = r.source === "memory" ? null : to; st.from = from; mark.hidden = !st.auto;
    } catch (e) { toast(errText(e), "bad"); } finally { tr.disabled = false; }
  } }, "🌐 ", t("rc_translate"));
  const ok = h("button", { class: "btn small", type: "button", "data-act": "confirm-tr", onclick: () => {
    if (st.auto && ar.value.trim() && en.value.trim()) { st.confirmed = { from: st.from, src: (st.from === "ar" ? ar : en).value, dst: (st.from === "ar" ? en : ar).value }; st.auto = null; mark.hidden = true; }
  } }, "✓ ", t("rc_confirm_tr"));
  const box = h("div", { class: "vac-pair" }, h("div", { class: "vac-pair-cols" }, ar, en), h("div", { class: "row", style: { gap: "6px", flexWrap: "wrap" } }, mark, tr, ok));
  return { box, st, ar, en };
}

/** The questions the applicant answers (optional, set per vacancy). */
function questionsEditor(list = []) {
  const rows = h("div", { class: "rset-rows", "data-questions": "" });
  const row = (q = {}) => {
    const req = h("input", { type: "checkbox", name: "q_required", checked: !!q.required, style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } });
    const r = h("div", { class: "rset-row vac-q", "data-q": q.id || "" },
      h("input", { name: "q_ar", value: q.ar || "", dir: "rtl", placeholder: t("rc_vac_q_ar"), "aria-label": t("rc_vac_q_ar") }),
      h("input", { name: "q_en", value: q.en || "", dir: "ltr", placeholder: t("rc_vac_q_en"), "aria-label": t("rc_vac_q_en") }),
      h("label", { class: "row rset-mini" }, req, t("rc_vac_q_required")),
      h("button", { class: "btn small", type: "button", "aria-label": t("delete"), title: t("delete"), onclick: () => r.remove() }, "✕"));
    rows.append(r);
  };
  list.forEach(row);
  const read = () => [...rows.children].map((r) => ({ id: r.dataset.q || undefined, ar: r.querySelector("[name=q_ar]").value.trim(), en: r.querySelector("[name=q_en]").value.trim(), required: r.querySelector("[name=q_required]").checked })).filter((q) => q.ar || q.en);
  return { el: h("div", null, rows, h("button", { class: "btn small", type: "button", "data-act": "add-question", onclick: () => row() }, "＋ ", t("rc_vac_q_add"))), read };
}

/** Add or edit a vacancy, on its own page (not a dialog): Save and Cancel under the form. onSaved(vacancy) after saving. */
export function vacancyForm(v, { jds, deps }, { status, error, onSaved, onCancel } = {}) {
  v = v || { status: "draft", needed: 1, questions: [] };
  const jobs = jds.filter((j) => j.active !== 0 || Number(j.id) === Number(v.job_id));
  const dep = select("department_id", [["", "—"], ...deps.map((x) => [x.id, nm(x)])], v.department_id || "");
  // the job title from the list (filtered by the department, with a search); the vacancy's title is the job's
  const jobF = jobPicker(jds, { dept: dep, cur: { job_id: v.job_id }, req: true, label: t("rc_vac_job") }), job = jobF.querySelector("select");
  jobF.classList.add("full");
  const tAr = h("input", { name: "title_ar", value: v.title_ar || "", dir: "rtl", readonly: true }), tEn = h("input", { name: "title_en", value: v.title_en || "", dir: "ltr", readonly: true });
  job.addEventListener("change", () => {
    const j = jobs.find((x) => String(x.id) === job.value);
    if (!j) return;
    tAr.value = j.title_ar || ""; tEn.value = j.title_en || "";
    if (j.department_id) dep.value = String(j.department_id);
  });
  const needed = h("input", { name: "needed", type: "number", min: 1, max: 500, step: 1, inputmode: "numeric", value: v.needed || 1, dir: "ltr" });
  const closes = h("input", { name: "closes_on", type: "date", min: todayIso(), value: v.closes_on || "" });
  const st = select("status", ["draft", "open", "closed"].filter((s) => v.id || s !== "closed").map((s) => [s, t("rc_vst_" + s)]), status || v.status);
  const desc = biPair("desc", v), quals = biPair("quals", v), qs = questionsEditor(v.questions || []);
  const form = recForm([
    withNote(field(t("rc_department"), dep), !deps.length && emptyList("rc_no_depts", "#/departments", "rc_go_departments")),
    withNote(jobF, !jobs.length && emptyList("rc_no_jobs", "#/recruitment/jobs", "rc_go_jobs")),
    field(t("rc_jd_title_ar"), tAr), field(t("rc_jd_title_en"), tEn),
    field(t("rc_vac_needed"), needed, { req: true }),
    field(t("rc_vac_closes_on"), closes, { req: true, hint: t("rc_vac_closes_hint") }),
    field(t("rc_c_status"), st, { hint: t("rc_vac_status_hint") }),
    rfield(t("rc_vac_desc"), desc.box, { name: "desc_ar", req: true, full: true }),
    rfield(t("rc_vac_quals"), quals.box, { name: "quals_ar", full: true }),
    rfield(t("rc_vac_questions"), qs.el, { name: "questions", full: true, hint: t("rc_vac_questions_hint") }),
  ], async () => {
    // publishing with a translation not yet checked: HR confirms it first
    const pending = [["desc_ar", desc], ["quals_ar", quals]].find(([, p]) => p.st.auto);
    if (st.value === "open" && pending) throw { error: "unconfirmed", field: pending[0], message: t("rc_vac_confirm_first") };
    const b = { job_id: job.value || null, title_ar: tAr.value, title_en: tEn.value, department_id: dep.value || null, needed: Number(needed.value), closes_on: closes.value || null,
      status: st.value, desc_ar: desc.ar.value, desc_en: desc.en.value, quals_ar: quals.ar.value, quals_en: quals.en.value, questions: qs.read() };
    const r = v.id ? await api.put(`/api/vacancies/${v.id}`, b) : await api.post("/api/vacancies", b);
    // the translations HR confirmed are remembered for next time
    for (const p of [desc, quals]) if (p.st.confirmed) api.post("/api/translate/confirm", p.st.confirmed).catch(() => {});
    toast(t("saved"));
    if (onSaved) onSaved(r.vacancy);
  }, { onCancel });
  if (error) form.querySelector(".form-error").textContent = fieldError(form, error);
  return form;
}
