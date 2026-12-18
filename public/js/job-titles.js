// المسميات الوظيفية · Job titles: the one fixed list (title in Arabic and English, department, job description, active /
// archived). HR and Admin edit it (Settings › Organisation, Departments, Recruitment › Job descriptions — the same list);
// every person's job is chosen from it with jobPicker (filtered by the chosen department, with a search). A title in use
// can't be deleted (archive it): archived titles aren't offered for new choices but still show on existing records.
import { api } from "./api.js";
import { t, nm, tx } from "./i18n.js";
import { h, select, field, toast, errText, empty, confirm } from "./ui.js";
import { rfield, reqNote, checkRequired, fieldError, liveMarks } from "./rec-common.js";

let cache = null;
/** The list (cached for the page's pickers; dropped after a change). */
export async function jobTitles(fresh = false) {
  if (!cache || fresh) cache = api.get("/api/job-titles").catch((e) => { cache = null; throw e; });
  return cache;
}
export const forgetJobTitles = () => { cache = null; };
const norm = (s) => String(s || "").toLowerCase().replace(/[ً-ٟـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim();

/** The job title field: a search box and the list, filtered by the department chosen in `dept` (a <select>, optional).
 * `cur`: {job_id, job_title} of the record (an archived or not-yet-matched title still shows). Returns the field; its
 * select is named `job_id`. */
export function jobPicker(items, { dept = null, cur = {}, req = false, label = t("f_job_title"), name = "job_id" } = {}) {
  const sel = h("select", { name });
  const q = h("input", { type: "search", placeholder: t("jt_search"), "aria-label": t("jt_search"), autocomplete: "off", class: "jt-search" });
  const hint = h("div", { class: "hint" });
  const curId = cur.job_id ? Number(cur.job_id) : null;
  let moved = false; // the record's own title (even archived, or in another department) shows until the department is changed
  const fill = () => {
    const d = dept && dept.value ? Number(dept.value) : null, s = norm(q.value), keep = sel.value || (curId ? String(curId) : "");
    const mine = (j) => j.id === curId && !moved;
    const list = items.filter((j) => (j.active || mine(j)) && (!d || j.department_id === d || mine(j))
      && (!s || norm(j.title_ar).includes(s) || norm(j.title_en).includes(s)));
    sel.replaceChildren(h("option", { value: "" }, list.length ? "—" : t("jt_none_dept")),
      ...list.map((j) => h("option", { value: j.id }, nm(j, "title"), j.active ? "" : ` (${t("jt_archived")})`)));
    sel.value = list.some((j) => String(j.id) === keep) ? keep : "";
    hint.textContent = !curId && cur.job_title ? t("jt_old_text", { text: tx(cur.job_title) }) : !d && dept ? t("jt_pick_dept") : "";
  };
  q.addEventListener("input", fill);
  if (dept) dept.addEventListener("change", () => { moved = true; if (sel.value && !items.some((j) => String(j.id) === sel.value && j.department_id === Number(dept.value))) sel.value = ""; fill(); });
  fill();
  const f = field(label, sel, { req });
  f.dataset.field = name;
  f.classList.add("jt-pick");
  sel.before(q);
  f.querySelector(".field-err").before(hint);
  return f;
}

/** The list with its editor: HR and Admin. */
export async function jobTitlesCard({ heading = true } = {}) {
  const card = h("section", { class: "card jt-card", id: "job-titles", "data-export": "nama-job-titles", "data-export-title": t("jt_title") });
  const [d, deps, jd] = await Promise.all([jobTitles(true), api.get("/api/departments").catch(() => ({ items: [] })), api.get("/api/job-descriptions")]);
  const full = new Map(jd.items.map((j) => [j.id, j]));
  const q = h("input", { type: "search", placeholder: t("jt_search"), "aria-label": t("jt_search"), autocomplete: "off" });
  const depF = select("jt_dept", [["", t("jt_all_depts")], ...deps.items.map((x) => [x.id, nm(x)])], "");
  const showArch = h("input", { type: "checkbox", style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } });
  const box = h("div");
  const draw = () => {
    const s = norm(q.value), dd = depF.value ? Number(depF.value) : null;
    const list = d.items.filter((j) => (showArch.checked || j.active) && (!dd || j.department_id === dd) && (!s || norm(j.title_ar).includes(s) || norm(j.title_en).includes(s)));
    box.replaceChildren(list.length ? h("div", { class: "table-wrap" }, h("table", null,
      h("thead", null, h("tr", null, ["jt_title_ar", "jt_title_en", "rc_department", "jt_used", "rc_c_status", ""].map((k) => h("th", null, k ? t(k) : "")))),
      h("tbody", null, list.map((j) => h("tr", { "data-jt": j.id },
        h("td", { "data-label": t("jt_title_ar") }, h("b", { dir: "rtl" }, j.title_ar || "—")),
        h("td", { "data-label": t("jt_title_en") }, h("span", { dir: "ltr" }, j.title_en || "—")),
        h("td", { "data-label": t("rc_department") }, nm({ name_ar: j.dept_ar, name_en: j.dept_en }) || h("span", { class: "badge b-pending" }, t("jt_no_dept"))),
        h("td", { "data-label": t("jt_used"), class: "num" }, j.used ? t("jt_used_n", { e: j.used.employees, v: j.used.vacancies }) : "—"),
        h("td", { "data-label": t("rc_c_status") }, h("span", { class: `badge ${j.active ? "b-approved" : "b-cancelled"}` }, t(j.active ? "rc_jd_active" : "jt_archived"))),
        h("td", null, d.can_edit ? h("div", { class: "row" }, h("button", { class: "btn small", type: "button", "data-act": "edit", onclick: () => edit(j) }, "✏️ ", t("edit")),
          h("button", { class: "btn small", type: "button", "data-act": j.active ? "archive" : "restore", onclick: () => setActive(j, !j.active) }, t(j.active ? "jt_archive" : "jt_restore")),
          h("button", { class: "btn small danger", type: "button", "data-act": "delete", onclick: () => del(j) }, "🗑 ", t("delete"))) : null)))))) : empty(t("jt_none")));
  };
  for (const x of [q, depF, showArch]) x.addEventListener(x === q ? "input" : "change", draw);
  const reload = async () => { const n = await jobTitles(true); d.items = n.items; d.unmatched = n.unmatched; const f = await api.get("/api/job-descriptions"); full.clear(); for (const j of f.items) full.set(j.id, j); head(); draw(); };
  const setActive = async (j, on) => {
    if (!on && j.used && j.used.employees && (await confirm(t("jt_archive_q", { n: j.used.employees }), { okText: t("jt_archive") })) === null) return;
    try { const cur = full.get(j.id); await api.put(`/api/job-descriptions/${j.id}`, { ...cur, active: on }); toast(t("saved")); await reload(); } catch (e) { toast(errText(e), "bad"); }
  };
  const del = async (j) => {
    const u = j.used || {};
    if (u.employees || u.vacancies || u.candidates) { toast(t("jt_in_use", { e: u.employees || 0, v: u.vacancies || 0 }), "bad"); return; }
    if ((await confirm(t("jt_delete_q", { name: nm(j, "title") }), { okText: t("delete"), danger: true })) === null) return;
    try { await api.del(`/api/job-titles/${j.id}`); toast(t("saved")); await reload(); } catch (e) { toast(errText(e), "bad"); }
  };
  const top = h("div");
  const head = () => top.replaceChildren(...[
    heading ? h("h2", null, t("jt_title")) : null, h("p", { class: "sub" }, t("jt_hint")),
    d.unmatched ? h("div", { class: "note", "data-unmatched": d.unmatched }, "⚠️ ", t("jt_unmatched_n", { n: d.unmatched }), " ", h("a", { href: "#/job-titles/match" }, t("jt_match_open"))) : null,
    h("div", { class: "row jt-tools" }, q, depF, h("label", { class: "row", style: { gap: "6px" } }, showArch, t("jt_show_archived")),
      d.can_edit ? h("a", { class: "btn", href: "#/job-titles/match", "data-act": "approved-file-link" }, "📥 ", t("jf_title")) : null,
      d.can_edit ? h("button", { class: "btn primary", type: "button", "data-act": "new-jt", onclick: () => edit(null) }, "➕ ", t("jt_new")) : null)].filter(Boolean));
  head(); draw();
  card.append(top, box);

  function edit(j0) {
    const j = j0 ? full.get(j0.id) : null;
    const data = JSON.parse(JSON.stringify((j && j.data) || {}));
    const tAr = h("input", { name: "title_ar", value: (j && j.title_ar) || "", dir: "rtl", maxlength: 120 }), tEn = h("input", { name: "title_en", value: (j && j.title_en) || "", dir: "ltr", maxlength: 120 });
    const dep = select("department_id", [["", "—"], ...deps.items.filter((x) => !x.archived_at || (j && j.department_id === x.id)).map((x) => [x.id, nm(x)])], (j && j.department_id) || "");
    const active = h("input", { type: "checkbox", checked: !j || j.active !== 0, style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } });
    const err = h("div", { class: "form-error", role: "alert" });
    const rows = jd.keys.map((k) => {
      const v = data[k] || (data[k] = { ar: "", en: "" });
      const mark = h("span", { class: "badge b-pending", "data-auto": k, hidden: !v.auto }, t("rc_auto_mark"));
      const area = (side) => {
        const ta = h("textarea", { rows: 2, dir: side === "ar" ? "rtl" : "ltr", lang: side, "data-side": side, "aria-label": `${t("rc_jdk_" + k)} · ${side === "ar" ? "العربية" : "English"}` }, v[side] || "");
        ta.addEventListener("input", () => { v[side] = ta.value; if (v.auto === side) { v.auto = null; mark.hidden = true; } });
        return ta;
      };
      const ar = area("ar"), en = area("en");
      const tr = h("button", { class: "btn small", type: "button", "data-act": "translate", onclick: async () => {
        const from = v.ar && !v.en ? "ar" : v.en && !v.ar ? "en" : null;
        if (!from) { toast(t("rc_tr_one_side"), "bad"); return; }
        const to = from === "ar" ? "en" : "ar";
        tr.disabled = true;
        try {
          const r = await api.post("/api/translate", { text: v[from], from, to });
          v[to] = r.text; (to === "ar" ? ar : en).value = r.text;
          v.auto = r.source === "memory" ? null : to; mark.hidden = !v.auto;
        } catch (e) { toast(errText(e), "bad"); } finally { tr.disabled = false; }
      } }, "🌐 ", t("rc_translate"));
      const ok = h("button", { class: "btn small", type: "button", onclick: () => { if (v.ar && v.en) { v.auto = null; mark.hidden = true; } } }, "✓ ", t("rc_confirm_tr"));
      return h("div", { class: "field full", "data-jdkey": k },
        h("div", { class: "row" }, h("label", { class: "grow" }, h("b", null, t("rc_jdk_" + k))), mark, tr, ok),
        h("div", { class: "grid", style: { gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,260px),1fr))", gap: "8px" } }, ar, en));
    });
    const form = liveMarks(h("form", { class: "form", novalidate: true, onsubmit: async (ev) => {
      ev.preventDefault(); err.textContent = "";
      const miss = checkRequired(form);
      if (miss) { err.textContent = miss; return; }
      try {
        const b = { title_ar: tAr.value, title_en: tEn.value, department_id: dep.value || null, data, active: active.checked };
        if (j) await api.put(`/api/job-descriptions/${j.id}`, b); else await api.post("/api/job-descriptions", b);
        dlg.close(); toast(t("saved")); await reload();
      } catch (e) { err.textContent = fieldError(form, e); }
    } }, h("h2", null, j ? nm(j, "title") : t("jt_new")), reqNote(),
      h("div", { class: "fields" }, rfield(t("rc_jd_title_ar"), tAr, { req: true }), rfield(t("rc_jd_title_en"), tEn, { req: true }), rfield(t("rc_department"), dep, { req: true, choice: true }),
        h("label", { class: "row", style: { gap: "8px" } }, active, t("rc_jd_active")),
        h("h3", { class: "full" }, t("jt_desc")), rows),
      err, h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("save")))));
    const dlg = h("dialog", { class: "dialog wide" }, form);
    dlg.addEventListener("close", () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
  }
  return card;
}
