// HR: Family visas — every family member and their current visa: staff no. and name, family member, relationship,
// nationality, visa type and number, use-by date, visa expiry, residence expiry, passport expiry, status, days left
// (red ≤ 7, orange ≤ 30, green). Filters, search (names and full numbers), sort, Excel and PDF.
import { api } from "../api.js";
import { t, nm, getLang } from "../i18n.js";
import { h, select, dmy, num, toast, errText, empty, pageHead, todayIso } from "../ui.js";
import { keepFilters, keepQuery, qget } from "../nav.js";
import { countryName } from "../countries.js";
import { relationText } from "../relation.js";
import { saveXlsx } from "../xlsx-out.js";
import { pdfPreview } from "../pdf-preview.js";
import { letterPage, logoData, makePdf } from "../att-pdf.js";
import { statePill, daysPill, codeTag, depName, visaType, VISA_STATES } from "../family.js";

const WITHIN = ["7", "30", "60", "90"];
export async function render(el, params, { me, can, query }) {
  if (!can.edit()) { el.append(empty(t("forbidden"))); return; }
  let data = await api.get("/api/family-visas");
  const rel = data.relations;
  const depts = [...new Map(data.items.filter((x) => x.department_id).map((x) => [x.department_id, nm({ name_ar: x.dept_ar, name_en: x.dept_en })])).entries()];
  const nats = [...new Set(data.items.map((x) => x.nationality).filter(Boolean))].map((c) => [c, countryName(c, getLang())]).sort((a, b) => a[1].localeCompare(b[1]));
  const q = h("input", { type: "search", value: qget(query, "q"), placeholder: t("fam_search"), "aria-label": t("fam_search"), dir: "auto" });
  const st = select("status", [["", t("fam_all_status")], ...VISA_STATES.map((s) => [s, t("fam_vs_" + s)])], qget(query, "status"));
  const within = select("within", [["", t("fam_any_date")], ...WITHIN.map((d) => [d, t("fam_within", { n: d })]), ["expired", t("fam_vs_expired")]], qget(query, "within"));
  const dept = select("dept", [["", t("fam_all_depts")], ...depts.map(([id, n]) => [String(id), n])], qget(query, "dept"));
  const nat = select("nat", [["", t("fam_all_nats")], ...nats], qget(query, "nat"));
  const relSel = select("rel", [["", t("fam_all_rel")], ...rel.filter((r) => !r.other).map((r) => [r.key, getLang() === "ar" ? r.ar : r.en]), ["other", t("fam_rel_other")]], qget(query, "rel"));
  const showOff = h("input", { type: "checkbox", checked: qget(query, "off") === "1" });
  let sortKey = qget(query, "sort", "days"), sortDir = qget(query, "dir", "asc") === "desc" ? -1 : 1;

  // the family member's code first; the sponsoring employee (code and name) in a column of their own
  const coll = new Intl.Collator("en", { numeric: true }); // NAMA-105-F2 before NAMA-105-F10
  const COLS = [
    ["code", "fam_code", (x) => x.code || ""],
    ["dep", "fam_c_member", (x) => depName(x)],
    ["rel", "fam_f_relation", (x) => relationText(x.relation, rel)],
    ["nat", "fam_f_nationality", (x) => countryName(x.nationality, getLang())],
    ["type", "fam_c_type", (x) => visaType(x.visa)],
    ["visa_no", "fam_f_visa_no", (x) => (x.visa && x.visa.visa_no) || ""],
    ["use_by", "fam_f_use_by_date", (x) => (x.visa && x.visa.use_by_date) || ""],
    ["expiry", "fam_f_expiry_date", (x) => (x.visa && x.visa.expiry_date) || ""],
    ["res", "fam_f_residence_expiry", (x) => x.residence_expiry || ""],
    ["pass", "fam_f_passport_expiry", (x) => x.passport_expiry || ""],
    ["status", "fam_c_status", (x) => (x.visa ? t("fam_vs_" + x.visa.state) : "")],
    ["days", "fam_c_days", (x) => x.days_left],
    ["emp", "fam_c_sponsor", (x) => `${x.emp_no || ""} ${nm({ name_ar: x.emp_name_ar, name_en: x.emp_name_en })}`.trim()],
  ];
  const DATE_COLS = ["use_by", "expiry", "res", "pass"];
  const DAYS_AT = COLS.findIndex(([k]) => k === "days");
  const stateOf = (x) => (x.visa ? x.visa.state : null);
  const filtered = () => data.items.filter((x) => {
    if (!showOff.checked && x.status !== "active") return false;
    if (st.value && stateOf(x) !== st.value) return false;
    if (within.value === "expired" && !(stateOf(x) === "expired" || (x.days_left !== null && x.days_left < 0))) return false;
    if (within.value && within.value !== "expired" && !(x.days_left !== null && x.days_left >= 0 && x.days_left <= Number(within.value))) return false;
    if (dept.value && String(x.department_id) !== dept.value) return false;
    if (nat.value && x.nationality !== nat.value) return false;
    if (relSel.value && (relSel.value === "other" ? !String(x.relation).startsWith("other") : x.relation !== relSel.value)) return false;
    return true;
  }).sort((a, b) => {
    const c = COLS.find(([k]) => k === sortKey) || COLS[COLS.length - 1];
    const va = c[2](a), vb = c[2](b);
    if (va === vb) return 0;
    if (va === null || va === "" || va === undefined) return 1; // empty last
    if (vb === null || vb === "" || vb === undefined) return -1;
    return (typeof va === "number" ? va - vb : sortKey === "code" ? coll.compare(va, vb) : String(va).localeCompare(String(vb))) * sortDir;
  });

  const count = h("span", { class: "sub" });
  const tableBox = h("div", { class: "table-wrap fam-table" });
  const draw = () => {
    keepQuery({ sort: sortKey === "days" ? null : sortKey, dir: sortDir < 0 ? "desc" : null });
    const rows = filtered();
    count.textContent = t("fam_count", { n: num(rows.length) });
    if (!rows.length) { tableBox.replaceChildren(empty()); return; }
    // on screen: 8 columns that fit the page (related facts share a cell; long text wraps); the exports keep all 12
    const sortTh = (k, label, cls) => h("th", { class: cls || null, "aria-sort": sortKey === k ? (sortDir > 0 ? "ascending" : "descending") : null },
      h("button", { type: "button", class: "th-sort", onclick: () => { if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = 1; } draw(); } },
        label, sortKey === k ? (sortDir > 0 ? " ▲" : " ▼") : ""));
    const sub = (...parts) => h("div", { class: "fam-sub" }, parts.filter(Boolean).join(" · "));
    tableBox.replaceChildren(h("table", null,
      h("thead", null, h("tr", null,
        sortTh("code", t("fam_c_member")), sortTh("type", t("fam_c_visa"), "fam-visa"),
        ...DATE_COLS.map((k) => sortTh(k, t(COLS.find((c) => c[0] === k)[1]), "fam-date")),
        sortTh("days", `${t("fam_c_status")} · ${t("fam_c_days")}`), sortTh("emp", t("fam_c_sponsor")))),
      h("tbody", null, rows.map((x) => h("tr", { class: x.status !== "active" ? "fam-off" : null },
        h("td", null, codeTag(x.code), h("div", null, h("a", { href: `#/family/${x.id}`, dir: "auto" }, depName(x))), sub(relationText(x.relation, rel), countryName(x.nationality, getLang()))),
        h("td", { class: "fam-visa" }, visaType(x.visa) || "—", x.visa && x.visa.visa_no ? h("div", { class: "fam-sub num", dir: "ltr" }, x.visa.visa_no) : null),
        ...DATE_COLS.map((k) => { const v = COLS.find((c) => c[0] === k)[2](x); return h("td", { class: "num fam-date" }, v ? dmy(v) : "—"); }),
        h("td", null, h("div", { class: "fam-state" }, statePill(stateOf(x)), x.status !== "active" ? h("span", { class: "badge" }, t("fam_st_" + x.status)) : null, daysPill(x.days_left))),
        h("td", { class: "fam-sponsor" }, h("span", { class: "dep-code", dir: "ltr" }, x.emp_no || "—"), h("div", null, h("a", { href: `#/staff/${x.employee_id}?tab=family` }, nm({ name_ar: x.emp_name_ar, name_en: x.emp_name_en })))))))));
  };
  // the search looks at the full passport, civil and visa numbers on the server
  let qt = null;
  q.addEventListener("input", () => { clearTimeout(qt); qt = setTimeout(async () => { try { data = await api.get(`/api/family-visas?q=${encodeURIComponent(q.value.trim())}`); draw(); } catch (er) { toast(errText(er), "bad"); } }, 300); });
  for (const s of [st, within, dept, nat, relSel, showOff]) s.addEventListener("change", draw);
  keepFilters([[q, "q"], [st, "status"], [within, "within"], [dept, "dept"], [nat, "nat"], [relSel, "rel"], [showOff, "off", "0"]]);

  const exportRows = () => {
    const head = COLS.map(([, label]) => t(label));
    const rows = filtered().map((x) => COLS.map(([k, , f]) => { const v = f(x); return DATE_COLS.includes(k) ? (v ? dmy(v) : "") : k === "days" ? (v === null ? "" : v) : v || ""; }));
    return { head, rows };
  };
  const subtitle = () => [st.value ? t("fam_vs_" + st.value) : null, within.value ? (within.value === "expired" ? t("fam_vs_expired") : t("fam_within", { n: within.value })) : null,
    dept.value ? dept.selectedOptions[0].textContent : null, nat.value ? nat.selectedOptions[0].textContent : null, relSel.value ? relSel.selectedOptions[0].textContent : null,
    showOff.checked ? t("fam_show_off") : null, q.value.trim() ? `🔍 ${q.value.trim()}` : null].filter(Boolean).join(" · ") || t("fam_all_status");
  const fileName = (ext) => `nama-family-visas-${todayIso()}.${ext}`;
  async function exportXlsx() {
    try { const X = exportRows(); await saveXlsx([{ name: t("fam_list_title").slice(0, 30), rows: [X.head, ...X.rows] }], fileName("xlsx")); } catch (er) { toast(errText(er), "bad"); }
  }
  function exportPdf() {
    pdfPreview({ title: t("fam_list_title"), make: async (onStep) => {
      const X = exportRows(), logo = await logoData(), PER = 20, pages = [];
      const head = { title: t("fam_list_title"), period: subtitle(), range: "", generated: new Date().toISOString(), by: nm(me.employee) || me.user.username, note: t("pdf_confidential") };
      const css = h("style", null, ".rl td,.rl th{font-size:9px;padding:3px 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:22px}.rl th{white-space:normal;line-height:1.2;background:#eef3f2;color:#154540}.rl{table-layout:auto;width:100%;border-collapse:collapse}.rl tr:nth-child(even) td{background:#f7f9f8}.d7{color:#b42318;font-weight:700}.d30{color:#b54708;font-weight:700}.dok{color:#067647}");
      for (let i = 0; i < Math.max(1, X.rows.length); i += PER) {
        const part = X.rows.slice(i, i + PER);
        pages.push(letterPage(head, logo, [css.cloneNode(true), h("h2", null, subtitle(), h("small", null, ` ${num(X.rows.length)}`)),
          h("table", { class: "rl" }, h("thead", null, h("tr", null, X.head.map((x) => h("th", null, x)))),
            h("tbody", null, part.map((r) => h("tr", null, r.map((c, j) => h("td", j === DAYS_AT && c !== "" ? { class: c <= 7 ? "d7" : c <= 30 ? "d30" : "dok" } : null, String(c ?? "")))))))]));
      }
      return makePdf(pages, fileName("pdf"), onStep);
    } });
  }

  // records in Staff that may really be family members (added with «Add employee» by mistake): listed only, nothing changes
  const suspects = h("div");
  api.get("/api/family-visas/suspects").then((r) => {
    if (!r.items.length) return;
    const why = (w) => h("span", { class: `badge ${w.reason === "no_work_data" ? "b-muted" : "b-pending"}` }, t("fam_sus_" + w.reason),
      w.matches && w.matches.length ? `: ${w.matches.map((m) => `${m.code || ""} ${depName(m)}`.trim()).join("، ")}` : w.text ? `: ${w.text}` : "");
    suspects.replaceChildren(h("details", { class: "card fam-sus", open: r.items.some((x) => x.strong) },
      h("summary", null, h("b", null, t("fam_sus_title")), " ", h("span", { class: "badge" }, num(r.items.length))),
      h("p", { class: "sub" }, t("fam_sus_hint")),
      h("ul", { class: "list" }, r.items.map((x) => h("li", null,
        h("a", { href: `#/staff/${x.id}` }, h("span", { class: "dep-code", dir: "ltr" }, x.emp_no || "—"), " ", nm(x)),
        x.status !== "active" ? h("span", { class: "muted" }, " · ", t("st_" + x.status)) : null,
        h("div", { class: "why" }, x.why.map(why)))))));
  }).catch(() => {});

  el.append(
    pageHead(t("fam_list_title"),
      h("button", { class: "btn", type: "button", onclick: exportXlsx }, "📊 ", t("ol_export_xlsx")),
      h("button", { class: "btn", type: "button", onclick: exportPdf }, "📄 ", t("ol_export_pdf"))),
    h("p", { class: "sub" }, t("fam_list_hint")),
    h("div", { class: "filters row fam-filters" }, q, st, within, dept, nat, relSel, h("label", { class: "row" }, showOff, " ", t("fam_show_off")), count),
    tableBox, suspects);
  if (q.value) { try { data = await api.get(`/api/family-visas?q=${encodeURIComponent(q.value.trim())}`); } catch {} }
  draw();
}
