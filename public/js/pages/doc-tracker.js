// متابعة الوثائق / Document tracker — the PRO (whoever holds the duty on their profile), HR and Admin: every document that
// expires — staff (civil ID, passport, visa), their family members (visa, residence card, passport) and the companies —
// with the days left in colour (red ≤ 30 or expired, amber 31–90, green over 90), boxes that filter (expired · 30 · 60 ·
// 90 days), filters and a search, the renewal status (not started → in renewal → renewed: the new document and its new
// expiry; the old copy is archived and the row leaves the list), and Excel / PDF of what is shown, in Arabic or English.
// A second tab keeps the companies' documents (add, edit, renew, history). Phones get cards instead of the table.
import { api } from "../api.js";
import { t, nm, getLang, withLang, ensureLang } from "../i18n.js";
import { h, select, field, dmy, num, toast, errText, empty, pageHead, todayIso, busy, onResize } from "../ui.js";
import { fitColumns } from "../table-line.js";
import { keepFilters, keepQuery, qget } from "../nav.js";
import { saveXlsx } from "../xlsx-out.js";
import { pdfPreview } from "../pdf-preview.js";
import { letterPage, logoData, makePdf } from "../att-pdf.js";
import { formDialog, uploadVisaButton, FAM_ACCEPT } from "../family.js";

const BOXES = ["expired", "d30", "d60", "d90"];
const KINDS = ["employee", "family", "company"];
const COMPANY_TYPES = ["cr", "municipality", "chamber", "tourism", "lease", "insurance", "other"];
const TONE = { red: "b-rejected", amber: "b-pending", green: "b-approved" };
const ACCEPT = FAM_ACCEPT;

const ownerName = (x) => (getLang() === "ar" ? x.owner_ar || x.owner_en : x.owner_en || x.owner_ar) || "—";
const sponsorName = (x) => (getLang() === "ar" ? x.emp_ar || x.emp_en : x.emp_en || x.emp_ar) || "";
const deptName = (x) => (x.department_id ? nm({ name_ar: x.dept_ar, name_en: x.dept_en }) : "");
const companyName = (c) => (c ? nm(c) : "");
// "Employee · Department" (a family member: also the sponsor) — the small line under the owner's name
const ownerInfo = (x) => [t("dt_kind_" + x.owner_kind), x.owner_kind === "family" ? `${t("fam_c_sponsor")}: ${x.emp_no} ${sponsorName(x)}` : null, deptName(x)].filter(Boolean).join(" · ");
// "وثيقة واحدة · وثيقتان · 5 وثائق · 12 وثيقة"
const countText = (n) => (n === 1 ? t("dt_count_1") : n === 2 ? t("dt_count_2") : getLang() === "ar" && n >= 3 && n <= 10 ? t("dt_count_few", { n: num(n) }) : t("dt_count", { n: num(n) }));
export const docTypeText = (x) => t("dtk_" + x.doc_type) + (x.title ? ` · ${x.title}` : "");
const daysText = (d) => (d < 0 ? t("fam_days_past", { n: num(-d) }) : d === 0 ? t("fam_today") : t("in_days", { n: num(d) }));
const daysPill = (x) => h("span", { class: `badge ${TONE[x.tone] || ""}`, "data-tone": x.tone }, daysText(x.days));
const statusText = (x) => t("dt_st_" + x.status);
const statusPill = (x) => h("span", { class: `badge ${x.status === "in_renewal" ? "b-pending" : "b-muted"}` }, statusText(x),
  x.status === "in_renewal" && x.status_date ? ` · ${dmy(x.status_date)}` : "");
// a box: expired · within 30 / 60 / 90 days · all; "soon" (from Home): expired or within 30 days; none: expired or within 90
const inBox = (x, box) => box === "expired" ? x.days < 0 : box === "all" ? true : box === "soon" ? x.days <= 30 : /^d\d+$/.test(box || "") ? x.days >= 0 && x.days <= Number(box.slice(1)) : x.days <= 90;
const fold = (v) => String(v || "").toLowerCase().replace(/[\s-]/g, "");

export async function render(el, params, { me, query }) {
  // who sees what: staff and family papers — Admin, HR, the PRO; company documents — Admin and the PRO (add, edit, renew),
  // the CEO and the Chairman (view and download only); HR never sees company documents (the server enforces the same)
  const D = me.docs || {};
  if (!D.people && !D.company) { el.append(empty(t("forbidden"))); return; }
  const tab = D.company && qget(query, "tab", "docs") === "company" ? "company" : "docs";
  const exportSlot = h("div", { class: "row dt-export" }); // Excel / PDF: at the top, on the title's line (the tracker tab fills it)
  el.append(pageHead(t("dt_title"), exportSlot),
    h("div", { class: "tabs dt-tabs", role: "tablist" },
      h("a", { class: `tab ${tab === "docs" ? "active" : ""}`, href: "#/doc-tracker", role: "tab", "aria-selected": String(tab === "docs") }, t("dt_tab_docs")),
      D.company ? h("a", { class: `tab ${tab === "company" ? "active" : ""}`, href: "#/doc-tracker?tab=company", role: "tab", "aria-selected": String(tab === "company") }, t("dt_tab_company")) : null));
  if (tab === "company") return companyTab(el, me);
  return trackerTab(el, me, query, exportSlot);
}

// ---------- the tracker ----------
async function trackerTab(el, me, query, exportSlot) {
  let data = await api.get("/api/doc-tracker");
  const D = me.docs || {};
  const canEdit = (x) => (x.owner_kind === "company" ? D.companyEdit : D.people); // the CEO / Chairman: view only
  const body = h("div");
  el.append(h("p", { class: "sub" }, t("dt_hint")), body);
  let box = qget(query, "box");
  const q = h("input", { type: "search", value: qget(query, "q"), placeholder: t("dt_search"), "aria-label": t("dt_search"), dir: "auto" });
  const opts = (items, key, label) => [...new Map(items.filter((x) => x[key]).map((x) => [String(x[key]), label(x)])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const types = [...new Set(data.items.map((x) => x.doc_type))];
  const typeSel = select("type", [["", t("dt_all_types")], ...types.map((k) => [k, t("dtk_" + k)])], qget(query, "type"));
  const kindSel = select("kind", [["", t("dt_all_owners")], ...KINDS.filter((k) => (k === "company" ? D.company : D.people)).map((k) => [k, t("dt_kind_" + k)])], qget(query, "kind"));
  const coSel = select("company", [["", t("dt_all_companies")], ...data.companies.map((c) => [String(c.id), companyName(c)])], qget(query, "company"));
  const deptSel = select("dept", [["", t("fam_all_depts")], ...opts(data.items, "department_id", deptName)], qget(query, "dept"));
  const empSel = select("emp", [["", t("dt_all_staff")], ...opts(data.items, "employee_id", (x) => `${x.emp_no || ""} ${sponsorName(x)}`.trim())], qget(query, "emp"));
  const stSel = select("status", [["", t("fam_all_status")], ["not_started", t("dt_st_not_started")], ["in_renewal", t("dt_st_in_renewal")]], qget(query, "status"));
  const count = h("span", { class: "lt-count dt-count" }), heading = h("h2", null);
  const boxesEl = h("div", { class: "grid tiles dt-boxes" });
  const listBox = h("div");

  const filtered = () => {
    const s = q.value.trim().toLowerCase(), sf = fold(s);
    return data.items.filter((x) => {
      if (!inBox(x, box)) return false;
      if (typeSel.value && x.doc_type !== typeSel.value) return false;
      if (kindSel.value && x.owner_kind !== kindSel.value) return false;
      if (coSel.value && String(x.company_id) !== coSel.value) return false;
      if (deptSel.value && String(x.department_id) !== deptSel.value) return false;
      if (empSel.value && String(x.employee_id) !== empSel.value) return false;
      if (stSel.value && x.status !== stSel.value) return false;
      if (s && ![x.owner_ar, x.owner_en, x.emp_ar, x.emp_en, x.code, x.number, x.emp_no, x.title].some((v) => v && (String(v).toLowerCase().includes(s) || (sf && fold(v).includes(sf))))) return false;
      return true;
    });
  };
  const drawBoxes = () => {
    const B = data.boxes;
    boxesEl.replaceChildren(...BOXES.map((k) => h("button", { class: `card tile ${k === "expired" || k === "d30" ? (B[k] ? "alert" : "good") : B[k] ? "warn" : "good"}`, type: "button",
      "data-box": k, "aria-pressed": String(box === k), onclick: () => { box = box === k ? "" : k; keepQuery({ box: box || null }); draw(); } },
      h("div", { class: "n" }, num(B[k])), h("div", { class: "l" }, t("dt_box_" + k)))),
      h("button", { class: "card tile", type: "button", "data-box": "all", "aria-pressed": String(box === "all"),
        onclick: () => { box = box === "all" ? "" : "all"; keepQuery({ box: box || null }); draw(); } }, h("div", { class: "n" }, num(data.items.length)), h("div", { class: "l" }, t("dt_box_all"))));
  };
  const reload = async () => { data = await api.get("/api/doc-tracker"); draw(); };
  let measureRows = () => []; // the rows of the documents not in this view (for measuring the columns)
  const draw = () => {
    drawBoxes();
    const rows = filtered();
    heading.textContent = !box ? t("dt_default_view") : t("dt_box_" + box);
    count.textContent = countText(rows.length);
    if (!rows.length) { listBox.replaceChildren(empty(t("dt_none"))); return; }
    // the owner: the ID chip and the full name on one line, then "Employee · Department" under it
    const who = (x) => h("div", { class: "dt-who" },
      h("div", { class: "dt-who-1" }, x.code ? h("span", { class: "dep-code", dir: "ltr" }, x.code) : null, x.code ? " " : null, h("b", { dir: "auto" }, ownerName(x))),
      h("div", { class: "fam-sub" }, ownerInfo(x)));
    const fileLink = (x) => (x.file_id ? h("a", { class: "btn small dt-a3", href: `/api/files/${x.file_id}`, target: "_blank", rel: "noopener", "data-act": "view", title: t("view") }, "📄", h("span", { class: "dt-lbl" }, " ", t("view"))) : null);
    // the same three buttons in the same place on every row (an empty place keeps its width, so the columns line up):
    // ▶️ Start renewal (in progress: ✏️ Status) · ✅ Renewed · 📄 View
    const gap = (cls) => h("span", { class: `btn small lt-gap ${cls}`, "aria-hidden": "true" });
    const actions = (x) => h("div", { class: "lt-actions dt-actions" },
      canEdit(x) ? h("button", { class: "btn small dt-a1", type: "button", "data-act": "status", title: t(x.status === "in_renewal" ? "dt_edit_status" : "dt_start"), onclick: () => statusDialog(x, reload) },
        x.status === "in_renewal" ? "✏️" : "▶️", h("span", { class: "dt-lbl" }, " ", t(x.status === "in_renewal" ? "dt_edit_status" : "dt_start"))) : gap("dt-a1"),
      canEdit(x) ? h("button", { class: "btn small primary dt-a2", type: "button", "data-act": "renew", title: t("dt_renewed"), onclick: () => renewDialog(x, data, reload) }, "✅", h("span", { class: "dt-lbl" }, " ", t("dt_renewed"))) : gap("dt-a2"),
      fileLink(x) || gap("dt-a3"));
    const rowOf = (x) => h("tr", { "data-key": x.key },
        h("td", { class: "dt-owner", title: [`${x.code || ""} ${ownerName(x)}`.trim(), ownerInfo(x)].filter(Boolean).join("\n") }, who(x)),
        h("td", { class: "dt-type", title: docTypeText(x) }, docTypeText(x)), h("td", { class: "num", dir: "ltr" }, x.number || "—"),
        h("td", { class: "num" }, dmy(x.expiry)), h("td", null, daysPill(x)),
        h("td", { class: "dt-st", title: [statusText(x), x.status_note].filter(Boolean).join(" — ") }, statusPill(x), x.status_note ? h("div", { class: "fam-sub", dir: "auto" }, x.status_note) : null),
        h("td", { class: "dt-act" }, actions(x)));
    // the column widths come from every document (not only this view), so each box and filter keeps the same columns
    const shown = new Set(rows);
    measureRows = () => data.items.filter((x) => !shown.has(x)).map(rowOf);
    // every view (each box, every filter): the same one-line row and the same column widths; phones: one card per document
    const table = h("div", { class: "table-wrap dt-table" }, h("table", { class: "dt-fixed" },
      h("colgroup", null, ["dt-w-owner", "dt-w-type", "dt-w-no", "dt-w-exp", "dt-w-days", "dt-w-st", "dt-w-act"].map((c) => h("col", { class: c }))),
      h("thead", null, h("tr", null, ["dt_c_owner", "dt_c_type", "dt_c_number", "dt_c_expiry", "dt_c_days", "dt_c_status", "ct_actions"].map((k) => h("th", null, t(k))))),
      h("tbody", null, rows.map(rowOf))));
    const cards = h("div", { class: "dt-cards list" }, rows.map((x) => h("div", { class: "card dt-card", "data-key": x.key },
      h("div", { class: "row dt-card-head" }, h("div", { class: "grow" }, who(x)), daysPill(x)),
      h("div", { class: "dt-card-body" },
        h("div", null, h("span", { class: "sub" }, t("dt_c_type"), ": "), docTypeText(x)),
        h("div", null, h("span", { class: "sub" }, t("dt_c_number"), ": "), h("span", { dir: "ltr" }, x.number || "—")),
        h("div", null, h("span", { class: "sub" }, t("dt_c_expiry"), ": "), dmy(x.expiry)),
        h("div", null, h("span", { class: "sub" }, t("dt_c_status"), ": "), statusPill(x), x.status_note ? h("div", { class: "fam-sub", dir: "auto" }, x.status_note) : null)),
      actions(x))));
    listBox.replaceChildren(table, cards);
    fit();
  };
  // the columns: each as wide as its widest value, the owner's name in full; the room left goes to the name and the type
  // (measured over every document: the other views' rows join the table for the moment of measuring, before any paint)
  const fit = () => {
    const tb = listBox.querySelector(".dt-fixed"); if (!tb || !tb.isConnected) return;
    const more = measureRows(); tb.tBodies[0].append(...more);
    try { fitColumns(tb, { name: 0, give: [[5, 110], [1, 100]], extra: [0, 1] }); } finally { for (const r of more) r.remove(); }
  };
  onResize(listBox, fit);
  if (document.fonts) { document.fonts.ready.then(fit); document.fonts.addEventListener("loadingdone", fit); }
  let qt = null;
  q.addEventListener("input", () => { clearTimeout(qt); qt = setTimeout(draw, 200); });
  for (const s of [typeSel, kindSel, coSel, deptSel, empSel, stSel]) s.addEventListener("change", draw);
  keepFilters([[q, "q"], [typeSel, "type"], [kindSel, "kind"], [coSel, "company"], [deptSel, "dept"], [empSel, "emp"], [stSel, "status"]]);

  // Excel and PDF of what is shown, in Arabic or English
  const exportRows = () => {
    // the screen's columns (the owner's line under the name as its own column), in the view, boxes and filters shown
    const head = ["dt_c_owner", "dt_c_owner_info", "dt_c_type", "dt_c_number", "dt_c_expiry", "dt_c_days", "dt_c_status"].map((k) => t(k));
    const rows = filtered().map((x) => [`${x.code ? x.code + " " : ""}${ownerName(x)}`, ownerInfo(x), docTypeText(x), x.number || "", dmy(x.expiry), x.days,
      [statusText(x) + (x.status === "in_renewal" && x.status_date ? ` · ${dmy(x.status_date)}` : ""), x.status_note].filter(Boolean).join(" — ")]);
    return { head, rows };
  };
  const subtitle = () => [box ? t("dt_box_" + box) : t("dt_default_view"), ...[typeSel, kindSel, coSel, deptSel, empSel, stSel].filter((s) => s.value).map((s) => s.selectedOptions[0].textContent),
    q.value.trim() ? `“${q.value.trim()}”` : null].filter(Boolean).join(" · ");
  const fileName = (ext, L) => `nama-documents-${L}-${todayIso()}.${ext}`;
  const langSel = () => select("lang", [["ar", "العربية"], ["en", "English"]], getLang());
  async function exportXlsx() {
    const L = await pickLang(); if (!L) return;
    try {
      await ensureLang(L); // the export's language may not be loaded yet
      const X = withLang(L, exportRows);
      await saveXlsx([{ name: withLang(L, () => t("dt_title")).slice(0, 30), rows: [X.head, ...X.rows] }], fileName("xlsx", L));
    } catch (er) { toast(errText(er), "bad"); }
  }
  function exportPdf() {
    const ls = langSel();
    pdfPreview({ title: t("dt_title"), options: [{ label: t("dt_export_lang"), control: ls }], make: async (onStep) => {
      const L = ls.value, logo = await logoData();
      await ensureLang(L);
      return withLang(L, () => {
        const X = exportRows(), PER = 18, pages = [];
        const head = { title: t("dt_title"), period: subtitle(), range: "", generated: new Date().toISOString(), by: nm(me.employee) || me.user.username, note: t("pdf_confidential") };
        const css = h("style", null, ".rl td,.rl th{font-size:9px;padding:3px 4px;overflow:hidden;text-overflow:ellipsis;height:22px}.rl th{line-height:1.2;background:#eef3f2;color:#154540}.rl{table-layout:auto;width:100%;border-collapse:collapse}.rl td{border-bottom:1px solid #e3e8e7}.rl .red{color:#b42318;font-weight:600}.rl .amber{color:#c98a00;font-weight:600}.rl .green{color:#067647}");
        const tone = (d) => (d <= 30 ? "red" : d <= 90 ? "amber" : "green");
        for (let i = 0; i < Math.max(1, X.rows.length); i += PER) {
          const part = X.rows.slice(i, i + PER);
          const pg = letterPage(head, logo, [css.cloneNode(true), h("h2", null, subtitle(), h("small", null, ` ${num(X.rows.length)}`)),
            h("table", { class: "rl" }, h("thead", null, h("tr", null, X.head.map((x) => h("th", null, x)))),
              h("tbody", null, part.map((r) => h("tr", null, r.map((c, j) => h("td", j === 5 ? { class: tone(c) } : null, j === 5 ? daysText(c) : String(c ?? "")))))))]);
          pg.setAttribute("dir", L === "ar" ? "rtl" : "ltr"); pg.setAttribute("lang", L);
          pages.push(pg);
        }
        return makePdf(pages, fileName("pdf", L), onStep);
      });
    } });
  }
  function pickLang() {
    return new Promise((resolve) => {
      const ls = langSel(); let v = null;
      const dlg = formDialog(t("ol_export_xlsx"), [field(t("dt_export_lang"), ls)], async () => { v = ls.value; }, { wide: false, okText: t("download") });
      dlg.addEventListener("close", () => resolve(v));
    });
  }

  exportSlot.append(h("button", { class: "btn", type: "button", onclick: exportXlsx }, "📊 ", t("ol_export_xlsx")),
    h("button", { class: "btn", type: "button", onclick: exportPdf }, "📄 ", t("ol_export_pdf")));
  body.append(boxesEl,
    h("div", { class: "filters row fam-filters dt-filters" }, q, typeSel, kindSel, D.company ? coSel : null, D.people ? deptSel : null, D.people ? empSel : null, stSel),
    h("div", { class: "lt-head" }, heading, count),
    listBox);
  draw();
}

/** Not started ↔ in renewal, with a note and the date it was started. */
function statusDialog(x, done) {
  const st = select("status", [["in_renewal", t("dt_st_in_renewal")], ["not_started", t("dt_st_not_started")]], x.status === "in_renewal" ? "in_renewal" : "in_renewal");
  const note = h("textarea", { name: "note", rows: 3, maxlength: 500, dir: "auto" }, x.status_note || "");
  const date = h("input", { type: "date", name: "date", value: x.status_date || todayIso() });
  formDialog(`${docTypeText(x)} · ${ownerName(x)}`, [field(t("dt_c_status"), st), field(t("dt_status_date"), date), field(t("dt_c_note"), note, { full: true })], async () => {
    await api.put("/api/doc-tracker/status", { key: x.key, status: st.value, note: note.value, date: date.value });
    done();
  }, { wide: false });
}

/** Renewed: the new document and its new expiry — for a staff member, a family member (the visa goes through the same
 * reading and check as the Family tab) or a company. The old copy is kept (archived). */
function renewDialog(x, data, done) {
  if (x.owner_kind === "family" && ["fam_visa", "fam_use_by"].includes(x.doc_type)) {
    // the new visa: uploaded, read and checked side by side, then saved as a renewal of this family member's visa
    const dlg = h("dialog", { class: "dialog" }, h("form", { class: "form", method: "dialog" },
      h("h2", null, `${t("dt_renew_title")} · ${docTypeText(x)}`), h("p", { class: "sub" }, x.code || "", " ", ownerName(x)), h("p", { class: "note" }, t("dt_renew_visa_hint")),
      uploadVisaButton({ id: x.employee_id }, () => { dlg.close(); done(); }, { label: t("fam_upload_visa"),
        renewFor: { id: x.dependent_id, name_ar: x.owner_ar, name_en: x.owner_en, relation: x.relation } }),
      h("div", { class: "row end" }, h("button", { class: "btn", type: "submit" }, t("cancel")))));
    dlg.addEventListener("close", () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
    return;
  }
  const file = h("input", { type: "file", name: "file", accept: ACCEPT, required: x.owner_kind !== "company" || !x.file_id });
  const expiry = h("input", { type: "date", name: "expiry", required: true });
  const number = h("input", { name: "number", value: x.number || "", dir: "ltr", maxlength: 60 });
  const issue = x.owner_kind === "company" ? h("input", { type: "date", name: "issue_date" }) : null;
  const status = h("div", { class: "read-status", "aria-live": "polite" });
  if (x.owner_kind === "company") readOnChoose(file, status, { number: [number, t("dt_c_number")], issue_date: [issue, t("dt_issue_date")], expiry_date: [expiry, t("dt_new_expiry")] });
  formDialog(`${t("dt_renew_title")} · ${docTypeText(x)}`, [
    h("p", { class: "sub full" }, x.code ? h("span", { class: "dep-code", dir: "ltr" }, x.code) : null, " ", ownerName(x), " · ", t("dt_old_expiry", { d: dmy(x.expiry) })),
    field(t("dt_new_file"), file, { full: true, req: true, hint: x.owner_kind === "company" ? status : null }), field(t("dt_new_expiry"), expiry, { req: true }), issue ? field(t("dt_issue_date"), issue) : null,
    field(t("dt_c_number"), number, { hint: t("dt_number_hint") }), h("p", { class: "note full" }, t("dt_renew_note"))].filter(Boolean), async () => {
    const f = file.files[0];
    if (expiry.value <= todayIso()) throw Object.assign(new Error(t("dt_expiry_future")), { field: null });
    const wait = busy(t("uploading"), [[0, t("busy_upload")]]);
    try {
      if (x.owner_kind === "employee") {
        const qs = new URLSearchParams({ kind: "doc", doc_type: x.doc_type, name: f.name || `${x.doc_type}.pdf`, expiry: expiry.value });
        if (x.file_id) qs.set("replaces", x.file_id); // the old copy is archived
        const up = await api.upload(`/api/employees/${x.employee_id}/files?${qs}`, f);
        await api.post(`/api/doc-tracker/employee/${x.employee_id}/renew`, { doc_type: x.doc_type, expiry: expiry.value, number: number.value, file_id: up.file.id });
      } else if (x.owner_kind === "family") {
        const res = x.doc_type === "residence";
        await api.upload(`/api/dependents/${x.dependent_id}/files?${new URLSearchParams({ doc_type: res ? "family_civil_id" : "family_passport", name: f.name || "document.pdf", expiry: expiry.value })}`, f);
        await api.put(`/api/dependents/${x.dependent_id}`, res ? { residence_expiry: expiry.value, ...(number.value.trim() ? { civil_or_residence_no: number.value.trim() } : {}) }
          : { passport_expiry: expiry.value, ...(number.value.trim() ? { passport_no: number.value.trim() } : {}) });
      } else {
        const r = await api.post(`/api/company-docs/${x.company_doc_id}/renew`, { expiry_date: expiry.value, issue_date: issue.value || null, number: number.value });
        if (f) await api.upload(`/api/company-docs/${r.document.id}/file?name=${encodeURIComponent(f.name || "document.pdf")}`, f);
      }
    } finally { wait.close(); }
    done();
  });
}

/** Choosing a company document's file reads it on the server (type, number, dates) and fills those fields to be checked;
 * a field the user has changed in this form is never overwritten. fields: { key: [control, label] }. */
function readOnChoose(file, status, fields) {
  const edited = new Set();
  for (const [k, [el]] of Object.entries(fields)) {
    if (!el) continue;
    const mark = () => { edited.add(k); el.classList.remove("auto-filled"); };
    el.addEventListener("input", mark); el.addEventListener("change", (e) => { if (e.isTrusted) mark(); });
  }
  file.addEventListener("change", async () => {
    const f = file.files[0];
    status.textContent = "";
    if (!f) return;
    status.textContent = t("dt_reading");
    let found = {};
    try { found = (await api.upload("/api/company-docs/read", f)).found || {}; } catch { found = {}; }
    if (file.files[0] !== f) return; // another file was chosen meanwhile
    const got = [];
    for (const [k, [el, label]] of Object.entries(fields)) {
      const v = found[k];
      if (!el || !v || edited.has(k)) continue;
      if (el.tagName === "SELECT" && ![...el.options].some((o) => o.value === v)) continue;
      el.value = v; el.classList.add("auto-filled"); got.push(label);
    }
    status.textContent = got.length ? t("dt_read_done", { list: got.join(getLang() === "ar" ? "، " : ", ") }) : t("dt_read_none");
  });
}

// ---------- the companies' documents ----------
async function companyTab(el, me) {
  const box = h("div");
  el.append(h("p", { class: "sub" }, t("dt_company_hint")), box);
  const load = async () => {
    const r = await api.get("/api/company-docs");
    const edit = r.can_edit, addCompany = r.can_add_company; // Admin / the PRO edit; only Admin extends the companies list
    const add = !edit ? null : h("button", { class: "btn primary", type: "button", "data-act": "add-doc", onclick: () => docDialog(null, r.companies, load) }, "＋ ", t("dt_add_doc"));
    const addCo = !addCompany ? null : h("button", { class: "btn", type: "button", "data-act": "add-company", onclick: () => companyDialog(load) }, "＋ ", t("dt_add_company"));
    const byCo = r.companies.map((c) => [c, r.items.filter((d) => d.company_id === c.id)]);
    // Admin: the same companies' contract details (letterhead, stamp, signatories) are in Settings › Companies
    const details = addCompany ? h("a", { class: "btn", href: "#/settings?tab=companies", "data-act": "company-details" }, "🏛️ ", t("dt_company_details")) : null;
    box.replaceChildren(edit || addCompany ? h("div", { class: "row end" }, details, addCo, add) : h("p", { class: "note" }, t("dt_view_only")),
      ...byCo.map(([c, docs]) => h("section", { class: "card dt-company", "data-company": c.id },
        h("div", { class: "card-head" }, h("h2", null, companyName(c), " ", h("span", { class: "badge" }, num(docs.length))),
          addCompany ? h("button", { class: "btn small", type: "button", onclick: () => companyDialog(load, c) }, "✏️ ", t("edit")) : null),
        docs.length ? h("div", { class: "list" }, docs.map((d) => h("div", { class: "item dt-co-doc", "data-doc": d.id },
          h("div", { class: "grow" },
            h("div", { class: "title" }, t("dtk_" + d.doc_type), d.title ? ` · ${d.title}` : ""),
            h("div", { class: "meta" }, [d.number ? `${t("dt_c_number")}: ${d.number}` : null, d.issue_date ? `${t("dt_issue_date")}: ${dmy(d.issue_date)}` : null,
              `${t("dt_c_expiry")}: ${dmy(d.expiry_date)}`].filter(Boolean).join(" · ")),
            d.notes ? h("div", { class: "fam-sub", dir: "auto" }, d.notes) : null),
          h("div", { class: "row dt-actions" },
            d.days !== null ? h("span", { class: `badge ${TONE[d.tone] || ""}` }, daysText(d.days)) : null,
            d.file_id ? h("a", { class: "btn small", href: `/api/files/${d.file_id}`, target: "_blank", rel: "noopener" }, "📄 ", t("view")) : null,
            d.file_id ? h("a", { class: "btn small", href: `/api/files/${d.file_id}?download=1`, "data-act": "download" }, "⬇️ ", t("download")) : null,
            !edit ? null : h("button", { class: "btn small", type: "button", onclick: () => docDialog(d, r.companies, load) }, "✏️ ", t("edit")),
            !edit ? null : h("button", { class: "btn small primary", type: "button", onclick: () => renewDialog({ owner_kind: "company", company_doc_id: d.id, doc_type: d.doc_type, title: d.title,
              number: d.number, expiry: d.expiry_date, file_id: d.file_id, owner_ar: c.name_ar, owner_en: c.name_en }, null, load) }, "🔄 ", t("renew")),
            d.history ? h("button", { class: "btn small", type: "button", onclick: () => historyDialog(d) }, "🗂 ", t("dt_history"), " ", h("span", { class: "badge" }, num(d.history))) : null))))
          : empty(t("dt_no_company_docs")))));
  };
  await load();
}

function companyDialog(done, c = null) {
  const ar = h("input", { name: "name_ar", value: c ? c.name_ar : "", dir: "rtl", maxlength: 120 });
  const en = h("input", { name: "name_en", value: c ? c.name_en : "", dir: "ltr", maxlength: 120 });
  formDialog(c ? t("dt_edit_company") : t("dt_add_company"), [field(t("f_name_ar"), ar), field(t("f_name_en"), en)], async () => {
    if (c) await api.put(`/api/companies/${c.id}`, { name_ar: ar.value, name_en: en.value });
    else await api.post("/api/companies", { name_ar: ar.value, name_en: en.value });
    done();
  }, { wide: false });
}

function docDialog(d, companies, done) {
  const co = select("company_id", companies.map((c) => [String(c.id), companyName(c)]), d ? String(d.company_id) : String((companies[0] || {}).id || ""));
  const type = select("doc_type", COMPANY_TYPES.map((k) => [k, t("dtk_" + k)]), d ? d.doc_type : "cr");
  const title = h("input", { name: "title", value: d ? d.title || "" : "", dir: "auto", maxlength: 120 });
  const number = h("input", { name: "number", value: d ? d.number || "" : "", dir: "ltr", maxlength: 60 });
  const issue = h("input", { type: "date", name: "issue_date", value: d ? d.issue_date || "" : "" });
  const expiry = h("input", { type: "date", name: "expiry_date", value: d ? d.expiry_date || "" : "", required: true });
  const notes = h("textarea", { name: "notes", rows: 3, maxlength: 1000, dir: "auto" }, d ? d.notes || "" : "");
  const file = h("input", { type: "file", name: "file", accept: ACCEPT });
  const status = h("div", { class: "read-status", "aria-live": "polite" });
  readOnChoose(file, status, { doc_type: [type, t("dt_c_type")], number: [number, t("dt_c_number")], issue_date: [issue, t("dt_issue_date")],
    expiry_date: [expiry, t("dt_c_expiry")], description: [title, t("dt_doc_title")] });
  formDialog(d ? t("dt_edit_doc") : t("dt_add_doc"), [field(t("dt_company"), co, { req: true }), field(t("dt_c_type"), type, { req: true }),
    // the file first: choosing it reads the document and fills the fields below
    field(t("dt_file"), file, { full: true, hint: h("span", null, d && d.file_id ? t("dt_file_replace_hint") : t("dt_file_read_hint"), status) }),
    field(t("dt_doc_title"), title, { hint: t("dt_doc_title_hint") }),
    field(t("dt_c_number"), number), field(t("dt_issue_date"), issue), field(t("dt_c_expiry"), expiry, { req: true }),
    field(t("dt_c_note"), notes, { full: true })], async () => {
    const b = { company_id: Number(co.value), doc_type: type.value, title: title.value, number: number.value, issue_date: issue.value || null, expiry_date: expiry.value, notes: notes.value };
    const r = d ? await api.put(`/api/company-docs/${d.id}`, b) : await api.post("/api/company-docs", b);
    const f = file.files[0];
    if (f) await api.upload(`/api/company-docs/${r.document.id}/file?name=${encodeURIComponent(f.name || "document.pdf")}`, f);
    done();
  });
}

async function historyDialog(d) {
  const r = await api.get(`/api/company-docs/${d.id}/history`);
  const dlg = h("dialog", { class: "dialog" }, h("form", { class: "form", method: "dialog" },
    h("h2", null, t("dt_history"), " · ", t("dtk_" + d.doc_type)),
    h("div", { class: "list" }, r.history.map((o) => h("div", { class: "item" }, h("div", { class: "grow" },
      h("div", { class: "title" }, `${t("dt_c_expiry")}: ${dmy(o.expiry_date)}`, o.number ? ` · ${o.number}` : ""),
      h("div", { class: "meta" }, t("doc_replaced_on", { d: dmy(o.archived_at) }))),
      o.file_id ? h("a", { class: "btn small", href: `/api/files/${o.file_id}`, target: "_blank", rel: "noopener" }, "📄 ", t("view")) : null))),
    h("div", { class: "row end" }, h("button", { class: "btn primary", type: "submit" }, t("close")))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}
