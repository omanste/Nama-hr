// The profile's «العقود · Contracts» tab: the employment contracts in order (C1, C2…) with their addenda (A1…), each with
// its status, its PDF and whether the Ministry of Labour contract is linked (or still pending, with any mismatch); and
// the salary with its history — seen only by HR, Admin, Accounts and the employee (never managers; each view is logged).
import { api } from "./api.js";
import { t, getLang } from "./i18n.js";
import { h, dmy, empty, errText } from "./ui.js";
import { statusBadge, pdfDialog, contractNo, omr, fieldLabel } from "./contract-ui.js";

export async function contractsPanel(e, me) {
  const D = await api.get(`/api/employees/${e.id}/contracts`);
  const box = h("div", { class: "ct-profile" });
  const mains = D.items.filter((c) => c.kind === "contract"), adds = D.items.filter((c) => c.kind === "addendum");
  if (!D.items.length) box.append(empty(t("ct_none")));
  for (const c of mains) {
    const kids = adds.filter((a) => a.parent_id === c.id);
    box.append(h("section", { class: "card ct-item", "data-contract": c.id },
      h("div", { class: "card-head" }, h("h3", null, D.can_edit ? h("a", { href: `#/contract/${c.id}` }, contractNo(c)) : h("span", { dir: "ltr" }, contractNo(c))), statusBadge(c)),
      h("dl", { class: "facts" },
        c.contract_type ? h("div", null, h("dt", null, t("ct_type")), h("dd", null, t(c.contract_type === "fixed" ? "ct_fixed" : "ct_unlimited"))) : null,
        c.start_date ? h("div", null, h("dt", null, t("ct_start_date")), h("dd", null, dmy(c.start_date))) : null,
        c.end_date ? h("div", null, h("dt", null, t("ct_end_date")), h("dd", null, dmy(c.end_date))) : null,
        c.locked_at ? h("div", null, h("dt", null, t("ct_locked_at")), h("dd", null, dmy(c.locked_at))) : null,
        c.status === "locked" || c.mol_data ? h("div", null, h("dt", null, t("ct_mol")), h("dd", null, molText(c))) : null),
      c.mol_data && c.mol_data.mismatches && c.mol_data.mismatches.length ? h("p", { class: "note bad" }, t("ct_mismatch"), ": ", c.mol_data.mismatches.map((m) => fieldLabel(m.field)).join("، ")) : null,
      ["locked", "replaced"].includes(c.status) ? h("div", { class: "row wrap" },
        h("button", { class: "btn small", type: "button", onclick: () => pdfDialog(`/api/contracts/${c.id}/file?which=current`, contractNo(c)) }, "📄 ", t("ct_open_pdf")),
        c.mol_file_id && D.can_mol_file ? h("button", { class: "btn small", type: "button", onclick: () => pdfDialog(`/api/contracts/${c.id}/file?which=mol`, `${contractNo(c)} · ${t("ct_file_mol")}`) }, "📄 ", t("ct_file_mol")) : null,
        c.mol_pending && D.can_mol ? h("a", { class: "btn small", href: `#/contract/${c.id}` }, "⬆️ ", t("ct_mol_upload")) : null) : null,
      kids.length ? h("ul", { class: "ct-addenda" }, kids.map((a) => h("li", null, D.can_edit ? h("a", { href: `#/contract/${a.id}` }, contractNo(a)) : contractNo(a), " ", statusBadge(a),
        a.effective_date ? ` · ${t("ct_f_effective_date")} ${dmy(a.effective_date)}` : "",
        a.status === "locked" ? [" · ", h("a", { href: "#", onclick: (ev) => { ev.preventDefault(); pdfDialog(`/api/contracts/${a.id}/file?which=current`, contractNo(a)); } }, t("ct_open_pdf"))] : null))) : null));
  }
  if (D.candidate_id) box.append(h("p", { class: "sub" }, h("a", { href: `#/candidate/${D.candidate_id}` }, t("ct_candidate_file"))));
  if (D.can_salary) box.append(await salaryCard(e));
  return box;
}

const molText = (c) => !c.mol_data || !c.mol_data.linked
  ? h("span", { class: "badge b-pending" }, t("ct_mol_pending"))
  : h("span", null, h("span", { class: "badge b-approved" }, t("ct_mol_linked")), " ", h("span", { dir: "ltr" }, c.mol_data.contract_no || ""));

async function salaryCard(e) {
  let S;
  try { S = await api.get(`/api/employees/${e.id}/salary`); }
  catch (er) { return er.status === 403 ? null : h("p", { class: "note bad" }, errText(er)); }
  const card = h("section", { class: "card ct-salary" }, h("h2", null, t("ct_salary")), h("p", { class: "sub" }, t("ct_salary_private")));
  if (!S.current) { card.append(empty(t("ct_no_salary"))); return card; }
  const parts = (r) => ["basic", "housing", "transport", "phone", "other"].filter((k) => Number(r[k]) > 0);
  const cur = S.current;
  card.append(h("dl", { class: "facts" },
    parts(cur).map((k) => h("div", null, h("dt", null, k === "other" && (cur.other_name_ar || cur.other_name_en) ? (getLang() === "ar" ? cur.other_name_ar || cur.other_name_en : cur.other_name_en || cur.other_name_ar) : t("ct_sal_" + k)), h("dd", { dir: "ltr" }, omr(cur[k])))),
    h("div", null, h("dt", null, t("ct_total")), h("dd", { dir: "ltr" }, h("b", null, omr(cur.total)))),
    h("div", null, h("dt", null, t("ct_salary_from")), h("dd", null, dmy(cur.effective_date)))));
  if (S.history.length > 1) card.append(h("details", null, h("summary", null, t("ct_salary_history")),
    h("div", { class: "table-wrap" }, h("table", null,
      h("thead", null, h("tr", null, h("th", null, t("ct_salary_from")), h("th", null, t("ct_total")))),
      h("tbody", null, S.history.map((r) => h("tr", null, h("td", null, dmy(r.effective_date)), h("td", { dir: "ltr" }, omr(r.total)))))))));
  return card;
}
