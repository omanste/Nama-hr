// التوظيف · Recruitment: HR — the candidates (search, filters, status boxes, Excel / PDF, add), the interviews and the
// contracts in progress with their signing state; the interviewers, the CEO and the Chairman — only what waits for them
// (forms to fill, hiring proposals to decide, contracts to sign).
import { recruitmentTab } from "../rec-settings.js";
import { api } from "../api.js";
import { t, nm, getLang, withLang, ensureLang } from "../i18n.js";
import { h, select, field, num, toast, errText, empty, pageHead, dmy } from "../ui.js";
import { keepQuery, keepFilters, qget } from "../nav.js";
import { saveXlsx } from "../xlsx-out.js";
import { pdfPreview } from "../pdf-preview.js";
import { exportButtons } from "../table-export.js";
import { letterPage, logoData, makePdf } from "../att-pdf.js";
import { render as redraw } from "../app.js";
import { STATUSES, SOURCES, HAND_SOURCES, candName, posName, deptName, statusBadge, contractState, contractNo, whenText, recDialog, resultsView, rfield, emptyList, withNote, vacName, deleteButton } from "../rec-common.js";
import { vacanciesTab } from "../vacancies.js";

export async function render(el, params, { me, query }) {
  const R = me.recruitment || {};
  if (!R.show) { el.append(empty(t("forbidden"))); return; }
  const hr = !!R.is_hr;
  const TABS = hr ? ["vacancies", "candidates", "interviews", "contracts", "settings"] : ["mine"];
  const tab = TABS.includes(qget(query, "tab")) ? qget(query, "tab") : hr ? "candidates" : TABS[0];
  const exportSlot = h("div", { class: "row" }); // Excel / PDF of the candidates tab: at the top, on the title's line
  // the top buttons follow the tab: «Add candidate» and Excel / PDF on Candidates, «New vacancy» on Vacancies; the job descriptions on every tab
  el.append(pageHead(t("rec_nav"), hr ? h("a", { class: "btn", href: "#/recruitment/jobs", "data-act": "jobs" }, "📋 ", t("rc_jobs")) : null,
    hr && tab === "candidates" ? h("button", { class: "btn primary", type: "button", "data-act": "add-candidate", onclick: () => addCandidate() }, "➕ ", t("rc_add")) : null,
    hr && tab === "vacancies" ? h("a", { class: "btn primary", href: "#/vacancy/new", "data-act": "new-vacancy" }, "➕ ", t("rc_vac_new")) : null, exportSlot));
  if (hr) el.append(h("div", { class: "tabs", role: "tablist" }, TABS.map((k) =>
    h("a", { class: `tab ${tab === k ? "active" : ""}`, href: `#/recruitment?tab=${k}`, role: "tab", "aria-selected": String(tab === k), "data-tab": k }, t("rc_tab_" + k)))));
  const body = h("div");
  el.append(body);
  // what waits for this person, on every tab (HR who is also an interviewer, the CEO…)
  await waiting(body, R);
  if (tab === "vacancies") return vacanciesTab(body, query);
  if (tab === "candidates") return candidatesTab(body, me, query, exportSlot);
  if (tab === "interviews") return interviewsTab(body, me, exportSlot);
  if (tab === "contracts") return contractsTab(body, me, exportSlot);
  // Settings › Recruitment for HR too (the template upload waits for Admin's approval; Settings itself is Admin-only)
  if (tab === "settings") { body.append(recruitmentTab()); if (me.user.role === "admin") body.append(await deleteAllCard()); }
}

/** Add a candidate; from a vacancy's page (preset.vacancy_id) the new candidate is linked to that vacancy. */
export async function addCandidate(preset = {}) {
  const [deps, vacs] = await Promise.all([api.get("/api/departments").catch(() => ({ items: [] })), api.get("/api/vacancies").catch(() => ({ items: [] }))]);
  const inp = (name, attrs = {}) => h("input", { name, dir: "auto", ...attrs });
  const src = select("source", HAND_SOURCES.map((s) => [s, t("rc_src_" + s)]), "ad");
  const dep = select("department_id", [["", "—"], ...deps.items.map((d) => [d.id, nm(d)])], "");
  const open = vacs.items.filter((v) => v.status === "open");
  const vac = select("vacancy_id", [["", t("rc_vac_none")], ...open.map((v) => [v.id, vacName(v)])], preset.vacancy_id || "");
  const notes = h("textarea", { name: "notes", rows: 3, dir: "auto" });
  recDialog(t("rc_add"), [
    rfield(t("rc_name_ar"), inp("name_ar", { dir: "rtl" }), { req: true, either: "name_en", hint: t("rc_either_hint") }), field(t("rc_name_en"), inp("name_en", { dir: "ltr" })),
    field(t("rc_mobile"), inp("mobile", { type: "tel", dir: "ltr" }), { req: true }), field(t("rc_email"), inp("email", { type: "email", dir: "ltr" })),
    field(t("rc_lang"), select("lang", [["", t("rc_lang_auto")], ["ar", "العربية"], ["en", "English"]], ""), { hint: t("rc_lang_hint") }),
    withNote(field(t("rc_vacancy"), vac, { hint: t("rc_vacancy_hint"), full: true }), !open.length && emptyList("rc_no_open_vac", "#/recruitment?tab=vacancies", "rc_go_vacancies")),
    rfield(t("rc_position_ar"), inp("position_ar", { dir: "rtl" }), { req: true, either: "position_en vacancy_id", hint: t("rc_position_hint") }), field(t("rc_position_en"), inp("position_en", { dir: "ltr" })),
    withNote(field(t("rc_department"), dep), !deps.items.length && emptyList("rc_no_depts", "#/departments", "rc_go_departments")),
    field(t("rc_source"), src), field(t("rc_source_note"), inp("source_note")),
    field(t("rc_notes"), notes, { full: true })], async (form) => {
    const b = Object.fromEntries(new FormData(form).entries());
    const r = await api.post("/api/candidates", b);
    location.hash = `#/candidate/${r.candidate.id}`;
  });
}

/** Forms to fill, hiring proposals for the CEO, contracts to sign. */
async function waiting(body, R) {
  const parts = [];
  if (R.assess || !R.is_hr) {
    const iv = await api.get("/api/interviews?mine=1").catch(() => ({ items: [] }));
    const todo = iv.items.filter((i) => !i.my_submitted_at && i.status !== "cancelled"), done = iv.items.filter((i) => i.my_submitted_at);
    if (todo.length || !R.is_hr) parts.push(h("section", { class: "card", "data-box": "assess" }, h("h2", null, t("rc_to_assess"), " ", h("span", { class: "badge b-pending" }, num(todo.length))),
      todo.length ? interviewList(todo, true) : empty(t("rc_none_to_assess")),
      done.length ? h("details", null, h("summary", null, t("rc_assessed"), ` (${num(done.length)})`), interviewList(done, true)) : null));
  }
  if (R.is_ceo) {
    const p = await api.get("/api/proposals?pending=1").catch(() => ({ items: [] }));
    parts.push(h("section", { class: "card", "data-box": "proposals" }, h("h2", null, t("rc_proposals"), " ", h("span", { class: "badge b-pending" }, num(p.items.length))),
      p.items.length ? h("div", { class: "list" }, p.items.map((x) => proposalCard(x))) : empty(t("rc_none_proposals"))));
  }
  if (R.to_sign || R.is_ceo || R.is_chairman) {
    const s = await api.get("/api/contracts-to-sign").catch(() => ({ items: [] }));
    if (s.items.length || !R.is_hr) parts.push(h("section", { class: "card", "data-box": "to-sign" }, h("h2", null, t("rc_to_sign"), " ", h("span", { class: "badge b-pending" }, num(s.items.length))),
      s.items.length ? h("div", { class: "list" }, s.items.map((c) => h("a", { class: "card row", href: `#/contract-sign/${c.id}`, "data-contract": c.id, style: { textDecoration: "none", color: "inherit" } },
        h("div", { class: "grow" }, h("b", { dir: "auto" }, candName(c)), h("div", { class: "fam-sub" }, c.draft_ref, " · ", t(c.kind === "addendum" ? "rc_kind_addendum" : "rc_kind_contract"))),
        h("span", { class: "btn small primary" }, "✍️ ", t("rc_sign_now"))))) : empty(t("rc_none_to_sign"))));
  }
  body.append(...parts);
}

function proposalCard(p) {
  const decide = (decision) => {
    const note = h("textarea", { name: "note", rows: 3, dir: "auto", required: decision === "returned" });
    recDialog(t(decision === "approved" ? "rc_approve" : "rc_return"), [field(t(decision === "approved" ? "rc_note_optional" : "rc_return_why"), note, { full: true, req: decision === "returned" })], async () => {
      await api.post(`/api/proposals/${p.id}/decide`, { decision, note: note.value });
      redraw();
    }, { okText: t(decision === "approved" ? "rc_approve" : "rc_return"), wide: false });
  };
  return h("div", { class: "card", "data-proposal": p.id },
    h("div", { class: "row" }, h("div", { class: "grow" }, h("a", { href: `#/candidate/${p.candidate_id}` }, h("b", { dir: "auto" }, candName(p))), h("div", { class: "fam-sub" }, posName(p))),
      p.results && p.results.overall !== null ? h("span", { class: "badge b-active" }, `${p.results.overall} / 5`) : null),
    p.summary ? h("p", { dir: "auto", style: { whiteSpace: "pre-line" } }, p.summary) : null,
    p.results ? h("details", null, h("summary", null, t("rc_results")), resultsView(p.results)) : null,
    h("div", { class: "row end" },
      h("button", { class: "btn", type: "button", "data-act": "return", onclick: () => decide("returned") }, "↩️ ", t("rc_return")),
      h("button", { class: "btn primary", type: "button", "data-act": "approve", onclick: () => decide("approved") }, "✅ ", t("rc_approve"))));
}

function interviewList(items, mine) {
  return h("div", { class: "table-wrap" }, h("table", null,
    h("thead", null, h("tr", null, ["rc_c_candidate", "rc_c_when", "rc_c_place", mine ? "rc_c_my_form" : "rc_c_forms", ""].map((k) => h("th", null, k ? t(k) : "")))),
    h("tbody", null, items.map((i) => h("tr", { "data-interview": i.id },
      h("td", null, h("b", { dir: "auto" }, candName(i)), h("div", { class: "fam-sub" }, posName(i))),
      h("td", { class: "num" }, whenText(i.at), i.status === "cancelled" ? h("div", null, h("span", { class: "badge b-cancelled" }, t("rc_iv_cancelled"))) : null),
      h("td", { dir: "auto" }, i.online_link ? h("a", { href: i.online_link, target: "_blank", rel: "noopener" }, t("rc_online")) : i.place || "—"),
      h("td", null, mine ? (i.my_submitted_at ? h("span", { class: "badge b-approved" }, t("rc_submitted")) : h("span", { class: "badge b-pending" }, t("rc_not_submitted")))
        : `${num(i.submitted_n)} / ${num(i.panel_n)}`),
      h("td", null, h("div", { class: "row" },
        i.on_panel ? h("a", { class: `btn small${i.my_submitted_at ? "" : " primary"}`, href: `#/assessment/${i.id}` }, i.my_submitted_at ? t("view") : t("rc_fill_form")) : null,
        !mine ? h("a", { class: "btn small", href: `#/candidate/${i.candidate_id}` }, t("rc_open")) : null)))))));
}

// ---------- HR: candidates ----------
/** The candidates: boxes, filters, the table, Excel / PDF. On a vacancy's page (only.vacancy) the same table, that vacancy's applicants only. */
export async function candidatesTab(body, me, query, exportSlot, only = {}) {
  let data = await api.get(only.vacancy ? `/api/candidates?vacancy=${only.vacancy}` : "/api/candidates");
  if (only.vacancy) data.counts = data.items.reduce((o, c) => ({ ...o, [c.status]: (o[c.status] || 0) + 1 }), {});
  const admin = me.user.role === "admin";
  const vacs = await api.get("/api/vacancies").catch(() => ({ items: [] }));
  let box = qget(query, "box");
  const q = h("input", { type: "search", value: qget(query, "q"), placeholder: t("rc_search"), "aria-label": t("rc_search"), dir: "auto" });
  const stSel = select("status", [["", t("rc_all_status")], ...STATUSES.map((s) => [s, t("rc_st_" + s)])], qget(query, "status"));
  const srcSel = select("source", [["", t("rc_all_sources")], ...SOURCES.map((s) => [s, t("rc_src_" + s)])], qget(query, "source"));
  const positions = () => [...new Set(data.items.map(posName).filter(Boolean))].sort();
  const posSel = select("position", [["", t("rc_all_positions")], ...positions().map((p) => [p, p])], qget(query, "position"));
  const vacSel = select("vacancy", [["", t("rc_all_vacancies")], ["none", t("rc_vac_none")], ...vacs.items.map((v) => [v.id, vacName(v)])], only.vacancy ? String(only.vacancy) : qget(query, "vacancy"));
  const count = h("span", { class: "sub" });
  const boxes = h("div", { class: "grid tiles", "data-boxes": "" });
  const list = h("div");
  const fold = (v) => String(v || "").toLowerCase();
  const filtered = () => {
    const s = fold(q.value.trim());
    return data.items.filter((c) => {
      if (box === "open" && ["hired", "rejected", "withdrawn"].includes(c.status)) return false;
      if (box && box !== "open" && c.status !== box) return false;
      if (stSel.value && c.status !== stSel.value) return false;
      if (srcSel.value && c.source !== srcSel.value) return false;
      if (posSel.value && posName(c) !== posSel.value) return false;
      if (vacSel.value && (vacSel.value === "none" ? c.vacancy_id : String(c.vacancy_id || "") !== vacSel.value)) return false;
      if (s && ![c.name_ar, c.name_en, c.mobile, c.email, c.position_ar, c.position_en].some((v) => fold(v).includes(s))) return false;
      return true;
    });
  };
  const BOX = ["new", "interviewing", "shortlisted", "offer", "signed", "hired"];
  const drawBoxes = () => boxes.replaceChildren(...BOX.map((k) => h("button", { class: "card tile", type: "button", "data-box": k, "aria-pressed": String(box === k),
    onclick: () => { box = box === k ? "" : k; keepQuery({ box: box || null }); draw(); } }, h("div", { class: "n" }, num(data.counts[k] || 0)), h("div", { class: "l" }, t("rc_st_" + k)))));
  const draw = () => {
    drawBoxes();
    const rows = filtered();
    count.textContent = t("rc_count", { n: num(rows.length) });
    if (!rows.length) { list.replaceChildren(empty(t("rc_none"))); return; }
    list.replaceChildren(h("div", { class: "table-wrap" }, h("table", null,
      h("thead", null, h("tr", null, ["rc_c_candidate", "rc_c_position", "rc_department", "rc_mobile", "rc_source", "rc_c_status", "rc_c_added"].map((k) => h("th", null, t(k))), admin ? h("th", null, "") : null)),
      h("tbody", null, rows.map((c) => h("tr", { "data-candidate": c.id },
        h("td", null, h("a", { href: `#/candidate/${c.id}` }, h("b", { dir: "auto" }, candName(c)))),
        h("td", { dir: "auto" }, posName(c) || "—", c.vacancy_id ? h("div", { class: "fam-sub" }, "📌 ", t("rc_vacancy"), c.ref_no ? ` · ${c.ref_no}` : "") : null), h("td", null, deptName(c) || "—"),
        h("td", { dir: "ltr", class: "num" }, c.mobile || "—"), h("td", null, t("rc_src_" + c.source)),
        h("td", null, statusBadge(c.status, c.online), c.status === "hired" && c.emp_no ? h("div", { class: "fam-sub", dir: "ltr" }, `→ ${c.emp_no}`) : null,
          // the reason is free text: in the tooltip (and the row's details), so the status column stays narrow
          c.status_reason ? h("span", { class: "rc-why", title: c.status_reason, "aria-label": c.status_reason, "data-reason": "" }, " ⓘ") : null),
        h("td", { class: "num" }, dmy(c.created_at)),
        admin ? h("td", null, h("div", { class: "lt-actions" }, deleteButton(me, "candidate", c.id, () => redraw(), { label: false }))) : null))))));
  };
  let qt = null;
  q.addEventListener("input", () => { clearTimeout(qt); qt = setTimeout(draw, 200); });
  for (const s of [stSel, srcSel, posSel, vacSel]) s.addEventListener("change", draw);
  keepFilters([[q, "q"], [stSel, "status"], [srcSel, "source"], [posSel, "position"], ...(only.vacancy ? [] : [[vacSel, "vacancy"]])]);

  // Excel and PDF of what is shown, in Arabic or English
  const langSel = () => select("lang", [["ar", "العربية"], ["en", "English"]], getLang());
  const exportRows = () => ({
    head: ["rc_c_candidate", "rc_c_position", "rc_vacancy", "rc_department", "rc_mobile", "rc_source", "rc_c_status", "rc_c_added"].map((k) => t(k)),
    rows: filtered().map((c) => [candName(c), posName(c), c.vacancy_id ? c.ref_no || "📌" : "", deptName(c), c.mobile || "", t("rc_src_" + c.source),
      t("rc_st_" + c.status) + (c.status === "hired" && c.emp_no ? ` → ${c.emp_no}` : "") + (c.status_reason ? ` (${c.status_reason})` : ""), dmy(c.created_at)]),
  });
  const subtitle = () => [box === "open" ? t("rc_open_only") : box ? t("rc_st_" + box) : t("rc_all_status"), ...[stSel, srcSel, posSel, vacSel].filter((s) => s.value).map((s) => s.selectedOptions[0].textContent),
    q.value.trim() ? `“${q.value.trim()}”` : null].filter(Boolean).join(" · ");
  const fileName = (ext, L) => `${withLang(L, () => t("rc_candidates"))}-${new Date().toISOString().slice(0, 10)}.${ext}`;
  const exportXlsx = () => {
    const ls = langSel();
    recDialog(t("rc_export_xlsx"), [field(t("rc_export_lang"), ls)], async () => {
      const L = ls.value;
      await ensureLang(L); // the export's language may not be loaded yet
      const X = withLang(L, exportRows);
      await saveXlsx([{ name: withLang(L, () => t("rc_candidates")).slice(0, 30), rows: [X.head, ...X.rows] }], fileName("xlsx", L));
    }, { okText: t("download"), wide: false });
  };
  const exportPdf = () => {
    const ls = langSel();
    pdfPreview({ title: t("rc_candidates"), options: [{ label: t("rc_export_lang"), control: ls }], make: async (onStep) => {
      const L = ls.value, logo = await logoData();
      await ensureLang(L);
      return withLang(L, () => {
        const X = exportRows(), PER = 18, pages = [];
        const head = { title: t("rc_candidates"), period: subtitle(), range: "", generated: new Date().toISOString(), by: nm(me.employee) || me.user.username, note: t("pdf_confidential") };
        const css = h("style", null, ".rl td,.rl th{font-size:9px;padding:3px 4px;height:22px}.rl th{background:#eef3f2;color:#154540}.rl{width:100%;border-collapse:collapse}.rl td{border-bottom:1px solid #e3e8e7}");
        for (let i = 0; i < Math.max(1, X.rows.length); i += PER) {
          const part = X.rows.slice(i, i + PER);
          const pg = letterPage(head, logo, [css.cloneNode(true), h("h2", null, subtitle(), h("small", null, ` ${num(X.rows.length)}`)),
            h("table", { class: "rl" }, h("thead", null, h("tr", null, X.head.map((x) => h("th", null, x)))),
              h("tbody", null, part.map((r) => h("tr", null, r.map((c) => h("td", null, String(c ?? "")))))))]);
          pg.setAttribute("dir", L === "ar" ? "rtl" : "ltr"); pg.setAttribute("lang", L);
          pages.push(pg);
        }
        return makePdf(pages, fileName("pdf", L), onStep);
      });
    } });
  };
  if (exportSlot) exportSlot.append(h("button", { class: "btn", type: "button", "data-act": "xlsx", onclick: () => exportXlsx() }, "📊 ", t("rc_export_xlsx")),
    h("button", { class: "btn", type: "button", "data-act": "pdf", onclick: () => exportPdf() }, "📄 ", t("rc_export_pdf")));
  body.append(h("section", { class: "card" }, boxes,
    h("div", { class: "filters row" }, q, stSel, srcSel, posSel, vacs.items.length && !only.vacancy ? vacSel : null,
      h("button", { class: "btn small", type: "button", "aria-pressed": String(box === "open"), onclick: () => { box = box === "open" ? "" : "open"; keepQuery({ box: box || null }); draw(); } }, t("rc_open_only")),
      count),
    list));
  draw();
}

// ---------- HR: interviews ----------
async function interviewsTab(body, me, exportSlot) {
  const data = await api.get("/api/interviews");
  const today = new Date().toISOString().slice(0, 10);
  const next = data.items.filter((i) => i.status !== "cancelled" && String(i.at).slice(0, 10) >= today).reverse();
  const past = data.items.filter((i) => !next.includes(i));
  const up = next.length ? interviewList(next, false) : empty(t("rc_none")), old = past.length ? interviewList(past, false) : empty(t("rc_none"));
  body.append(h("section", { class: "card" }, h("h2", null, t("rc_iv_upcoming")), up),
    h("section", { class: "card" }, h("h2", null, t("rc_iv_past")), old));
  // Excel / PDF at the top: the two tables as shown
  exportButtons(exportSlot, { title: t("rc_tab_interviews"), file: "nama-interviews", me,
    parts: () => [{ title: t("rc_iv_upcoming"), table: up.querySelector("table") }, { title: t("rc_iv_past"), table: old.querySelector("table") }] });
}

// ---------- HR: contracts in progress ----------
async function contractsTab(body, me, exportSlot) {
  let data;
  try { data = await api.get("/api/contracts"); } catch (e) { body.append(h("div", { class: "note bad" }, errText(e))); return; }
  const stSel = select("status", [["", t("rc_all_status")], ...["draft", "returned", "signing", "locked", "replaced", "void"].map((s) => [s, t("rc_cst_" + s)])], "");
  const molOnly = h("input", { type: "checkbox", style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } });
  const molN = data.items.filter((c) => c.mol_pending).length;
  const progress = data.items.filter((c) => ["draft", "returned", "signing"].includes(c.status)).length;
  const list = h("div");
  const draw = () => {
    const rows = data.items.filter((c) => (!stSel.value || c.status === stSel.value) && (!molOnly.checked || c.mol_pending));
    if (!rows.length) { list.replaceChildren(empty(t("rc_none"))); return; }
    list.replaceChildren(h("div", { class: "table-wrap" }, h("table", null,
      h("thead", null, h("tr", null, ["rc_c_number", "rc_c_candidate", "rc_c_type", "rc_c_start", "rc_c_status", "rc_c_mol"].map((k) => h("th", null, t(k))))),
      h("tbody", null, rows.map((c) => h("tr", { "data-contract": c.id },
        h("td", { dir: "ltr" }, h("a", { href: `#/contract/${c.id}` }, h("b", null, contractNo(c)))),
        h("td", null, h("span", { dir: "auto" }, candName(c)), c.emp_no ? h("div", { class: "fam-sub", dir: "ltr" }, c.emp_no) : null),
        h("td", null, t(c.kind === "addendum" ? "rc_kind_addendum" : "rc_kind_contract"), c.contract_type ? h("div", { class: "fam-sub" }, t("rc_ctype_" + c.contract_type)) : null),
        h("td", { class: "num" }, dmy(c.start_date)),
        h("td", null, contractState(c)),
        h("td", null, c.mol_pending ? h("span", { class: "badge b-pending", "data-mol": "pending" }, t("rc_mol_pending")) : c.mol_file_id ? h("span", { class: "badge b-approved" }, t("rc_mol_linked")) : "—")))))));
  };
  stSel.addEventListener("change", draw); molOnly.addEventListener("change", draw);
  // Excel / PDF at the top: the table as shown (its status filter and «labour ministry pending» applied)
  exportButtons(exportSlot, { title: t("rc_tab_contracts"), file: "nama-contracts", me,
    subtitle: () => [stSel.value ? stSel.selectedOptions[0].textContent : t("rc_all_status"), molOnly.checked ? t("rc_mol_pending") : null].filter(Boolean).join(" · "),
    parts: () => [{ title: t("rc_tab_contracts"), table: list.querySelector("table") }] });
  body.append(h("div", { class: "grid tiles" },
    h("div", { class: "card tile" }, h("div", { class: "n" }, num(progress)), h("div", { class: "l" }, t("rc_in_progress"))),
    h("div", { class: `card tile ${molN ? "warn" : "good"}`, "data-box": "mol" }, h("div", { class: "n" }, num(molN)), h("div", { class: "l" }, t("rc_mol_pending")))),
    h("section", { class: "card" }, h("p", { class: "sub" }, t("rc_contracts_hint")),
      h("div", { class: "filters row" }, stSel, h("label", { class: "row", style: { gap: "6px" } }, molOnly, t("rc_mol_pending"))), list));
  draw();
}

// ---------- Admin, dev only: delete all recruitment test data ----------
async function deleteAllCard() {
  let d;
  try { d = await api.get("/api/rec-delete/all"); } catch { return h("span"); } // live: not offered
  const KEYS = ["vacancies", "candidates", "interviews", "assessments", "contracts", "employees", "files", "messages"];
  const run = () => {
    const word = h("input", { name: "confirm", dir: "ltr", autocomplete: "off", "aria-label": t("rd_all_type") });
    recDialog(t("rd_all_title"), [h("ul", { class: "rc-del-list", "data-del-list": "" }, KEYS.map((k) => h("li", { "data-item": k }, t("rd_all_" + k), ": ", h("b", null, num(d.counts[k] || 0))))),
      ...(d.blocked || []).map((b) => h("div", { class: "note bad", "data-blocked": b.code }, t("rd_block_" + b.code, { no: b.emp_no || "" }))),
      h("p", { class: "sub" }, t("rd_all_kept")),
      field(t("rd_all_type"), word, { full: true, req: true })], async () => {
      const r = await api.post("/api/rec-delete/all", { confirm: word.value });
      toast(t("rd_all_done", { file: r.backup }));
      redraw();
    }, { okText: t("rd_delete"), note: t("rd_all_backup") }).querySelector("button[type=submit]").classList.replace("primary", "danger");
  };
  return h("section", { class: "card", "data-card": "delete-all" }, h("h2", null, "🗑 ", t("rd_all_title")), h("p", { class: "sub" }, t("rd_all_hint")),
    h("div", { class: "row", style: { flexWrap: "wrap", gap: "6px 14px" } }, KEYS.map((k) => h("span", null, h("span", { class: "sub" }, t("rd_all_" + k), ": "), h("b", { "data-count": k }, num(d.counts[k] || 0))))),
    h("div", { class: "row end" }, h("button", { class: "btn danger", type: "button", "data-act": "delete-all", onclick: run }, "🗑 ", t("rd_all_btn"))));
}
