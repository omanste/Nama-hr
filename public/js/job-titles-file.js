// رفع الملف المعتمد · Upload the approved file (HR, Admin): the job titles proposal management approved in Excel.
// The page reads the two sheets ("القائمة المقترحة": the titles with "موافقة الإدارة"; "مطابقة الموظفين": each person's
// proposed department and title), shows what would change and what is skipped and why, and applies it after a backup.
// A row with a management note is applied only when HR ticks that its title cells were updated.
import { api } from "./api.js";
import { t, nm } from "./i18n.js";
import { h, toast, errText, confirm, num } from "./ui.js";
import { forgetJobTitles } from "./job-titles.js";

let xlsxLoaded;
const loadXlsx = () => (xlsxLoaded ||= new Promise((resolve, reject) => {
  if (window.XLSX) return resolve(window.XLSX);
  const s = document.createElement("script"); s.src = "/vendor/xlsx.full.min.js"; s.onload = () => resolve(window.XLSX); s.onerror = () => { xlsxLoaded = null; reject(new Error("xlsx")); }; document.head.append(s);
}));
const norm = (v) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const TITLE_COLS = { dept: ["القسم"], dept_en: ["department"], ar: ["المسمى المقترح (عربي)", "المسمى المقترح"], en: ["job title (english)", "job title"], decision: ["موافقة الإدارة"], note: ["تعديل الإدارة (إن وجد)", "تعديل الإدارة"] };
const PEOPLE_COLS = { emp_no: ["الرقم الوظيفي"], dept: ["القسم المقترح"], dept_en: ["department"], ar: ["المسمى المقترح"], en: ["job title"], note: ["تعديل الإدارة (إن وجد)", "تعديل الإدارة"] };
/** Each wanted column's index in a header row (exact name first, then a name that starts with it). */
function columns(head, want) {
  const hs = head.map(norm), out = {};
  for (const [k, names] of Object.entries(want)) {
    let i = -1;
    for (const n of names) { i = hs.indexOf(norm(n)); if (i >= 0) break; }
    if (i < 0) for (const n of names) { i = hs.findIndex((x) => x.startsWith(norm(n))); if (i >= 0) break; }
    out[k] = i;
  }
  return out;
}
/** The file's rows: the titles sheet and the people sheet, found by their headers. */
export function readApproved(XLSX, wb) {
  let titles = null, people = null;
  for (const name of wb.SheetNames) {
    const grid = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: "", blankrows: false });
    if (!grid.length) continue;
    const head = grid[0], hs = head.map(norm);
    const cell = (r, i) => (i >= 0 ? String(r[i] ?? "").trim() : "");
    if (!titles && hs.includes(norm("موافقة الإدارة"))) {
      const c = columns(head, TITLE_COLS);
      titles = grid.slice(1).map((r, i) => ({ row: i + 2, dept: cell(r, c.dept), dept_en: cell(r, c.dept_en), ar: cell(r, c.ar), en: cell(r, c.en), decision: cell(r, c.decision), note: cell(r, c.note) }));
    } else if (!people && hs.includes(norm("الرقم الوظيفي")) && hs.includes(norm("المسمى المقترح"))) {
      const c = columns(head, PEOPLE_COLS);
      people = grid.slice(1).map((r, i) => ({ row: i + 2, emp_no: cell(r, c.emp_no), dept: cell(r, c.dept), dept_en: cell(r, c.dept_en), ar: cell(r, c.ar), en: cell(r, c.en), note: cell(r, c.note) }));
    }
  }
  return { titles: titles || [], people: people || [] };
}

const BADGE = { create: "b-approved", update: "b-pending", same: "", change: "b-approved", rejected: "b-cancelled", undecided: "b-cancelled", not_set: "b-cancelled", check: "b-pending", error: "b-rejected" };

/** The card: choose the file → what would change → Apply. */
export function approvedFileCard() {
  const box = h("div");
  const err = h("div", { class: "form-error", role: "alert" });
  let rows = null, fileName = "";
  const confirmed = new Set();
  const fileIn = h("input", { type: "file", accept: ".xlsx,.xls", "aria-label": t("jf_choose"), "data-act": "approved-file" });
  fileIn.addEventListener("change", async () => {
    err.textContent = ""; box.replaceChildren(h("p", { class: "sub" }, t("loading")));
    const f = fileIn.files && fileIn.files[0];
    if (!f) { box.replaceChildren(); return; }
    try {
      const XLSX = await loadXlsx();
      const wb = XLSX.read(new Uint8Array(await f.arrayBuffer()), { type: "array" });
      rows = readApproved(XLSX, wb); fileName = f.name; confirmed.clear();
      if (!rows.titles.length && !rows.people.length) { box.replaceChildren(); err.textContent = t("jf_not_this_file"); return; }
      await preview();
    } catch (e) { box.replaceChildren(); err.textContent = e && e.message === "xlsx" ? t("jf_read_failed") : errText(e); }
  });
  async function preview() {
    const p = await api.post("/api/job-titles/approved/preview", { ...rows, confirmed: [...confirmed] });
    draw(p);
  }
  const outcome = (x) => h("span", { class: `badge ${BADGE[x.outcome] || ""}` }, t("jf_o_" + x.outcome), x.reason ? ` · ${t("jf_r_" + x.reason)}` : "");
  const tick = (x) => x.outcome === "check" || confirmed.has(x.key) ? h("label", { class: "row jf-tick" },
    h("input", { type: "checkbox", checked: confirmed.has(x.key), style: { width: "20px", height: "20px", minHeight: "0", flex: "none" }, onchange: async (e) => { if (e.target.checked) confirmed.add(x.key); else confirmed.delete(x.key); try { await preview(); } catch (er) { toast(errText(er), "bad"); } } }),
    t("jf_tick")) : null;
  function draw(p) {
    const S = p.summary, dn = (id) => nm(p.depts.find((d) => d.id === id) || {});
    const chips = (list) => h("div", { class: "row jf-chips" }, list.filter(([, n]) => n).map(([k, n]) => h("span", { class: "badge" }, t(k), " ", num(n))));
    const apply = h("button", { class: "btn primary", type: "button", "data-act": "apply-file", disabled: !(S.titles.create + S.titles.update + S.people.change), onclick: async () => {
      if ((await confirm(t("jf_apply_q", { t: num(S.titles.create + S.titles.update), p: num(S.people.change) }), { okText: t("jf_apply") })) === null) return;
      apply.disabled = true;
      try {
        const r = await api.post("/api/job-titles/approved/apply", { ...rows, confirmed: [...confirmed], file_name: fileName });
        forgetJobTitles();
        toast(t("jf_done", { c: num(r.titles_created), u: num(r.titles_updated), p: num(r.people) }));
        box.replaceChildren(h("div", { class: "note ok", "data-applied": "1" }, "✓ ", t("jf_done", { c: num(r.titles_created), u: num(r.titles_updated), p: num(r.people) }), h("div", { class: "sub" }, t("jf_backup", { name: r.backup }))));
        fileIn.value = "";
      } catch (e) { apply.disabled = false; err.textContent = errText(e); }
    } }, t("jf_apply"));
    box.replaceChildren(
      h("h3", null, t("jf_titles"), " (", num(p.titles.length), ")"),
      chips([["jf_o_create", S.titles.create], ["jf_o_update", S.titles.update], ["jf_o_same", S.titles.same], ["jf_o_check", S.titles.check], ["jf_o_rejected", S.titles.rejected], ["jf_o_undecided", S.titles.undecided], ["jf_o_error", S.titles.error]]),
      p.titles.length ? h("div", { class: "table-wrap" }, h("table", { class: "jf-table" },
        h("thead", null, h("tr", null, ["jf_row", "rc_department", "jt_title_ar", "jt_title_en", "jf_result"].map((k) => h("th", null, t(k))))),
        h("tbody", null, p.titles.map((x) => h("tr", { "data-row": x.key, "data-outcome": x.outcome },
          h("td", { "data-label": t("jf_row"), class: "num" }, x.row),
          h("td", { "data-label": t("rc_department") }, x.dept_id ? dn(x.dept_id) : x.dept || x.dept_en || "—"),
          h("td", { "data-label": t("jt_title_ar") }, h("b", { dir: "rtl" }, x.ar || "—"), x.before && x.before.title_ar !== x.ar ? h("div", { class: "sub" }, t("jt_was", { text: x.before.title_ar || "—" })) : null),
          h("td", { "data-label": t("jt_title_en") }, h("span", { dir: "ltr" }, x.en || "—"), x.before && x.before.title_en !== x.en ? h("div", { class: "sub", dir: "ltr" }, t("jt_was", { text: x.before.title_en || "—" })) : null),
          h("td", { "data-label": t("jf_result") }, outcome(x), x.note ? h("div", { class: "sub", dir: "auto" }, "📝 ", x.note) : null, tick(x))))))) : null,
      h("h3", null, t("jf_people"), " (", num(p.people.length), ")"),
      chips([["jf_o_change", S.people.change], ["jf_dept_moves", S.people.dept_change], ["jf_o_same", S.people.same], ["jf_o_check", S.people.check], ["jf_o_not_set", S.people.not_set], ["jf_o_error", S.people.error]]),
      p.people.length ? h("div", { class: "table-wrap" }, h("table", { class: "jf-table" },
        h("thead", null, h("tr", null, ["f_emp_no", "sl_name", "jf_now", "jf_new", "jf_result"].map((k) => h("th", null, t(k))))),
        h("tbody", null, p.people.map((x) => h("tr", { "data-row": x.key, "data-outcome": x.outcome },
          h("td", { "data-label": t("f_emp_no"), dir: "ltr" }, x.emp_no),
          h("td", { "data-label": t("sl_name") }, x.who ? nm(x.who) : "—"),
          h("td", { "data-label": t("jf_now") }, x.before ? [x.before.job_title ? h("span", { dir: "auto" }, x.before.job_title) : "—", x.dept_change ? h("div", { class: "sub" }, dn(x.before.department_id) || "—") : null] : "—"),
          h("td", { "data-label": t("jf_new") }, x.target ? [h("b", null, nm({ name_ar: x.target.ar, name_en: x.target.en })), x.dept_change ? h("div", { class: "sub" }, "→ ", dn(x.dept_id)) : null] : (x.ar || x.en || "—")),
          h("td", { "data-label": t("jf_result") }, outcome(x), x.note ? h("div", { class: "sub", dir: "auto" }, "📝 ", x.note) : null, tick(x))))))) : null,
      h("p", { class: "note" }, "💾 ", t("jm_backup_note")),
      h("div", { class: "row end" }, apply));
  }
  return h("section", { class: "card jf-card", id: "approved-file" },
    h("h2", null, "📥 ", t("jf_title")), h("p", { class: "sub" }, t("jf_hint")),
    h("div", { class: "field" }, h("label", null, t("jf_choose")), fileIn), err, box);
}
