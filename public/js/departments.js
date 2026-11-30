// Departments (HR and Admin): add, rename and edit each department — its Manager (approves the team's requests) and its
// Department head (sees the team and approves first, then the Manager), either of which may be empty, and whether the
// head gets the team view. Used on the Departments page and in Settings › Organization.
import { api } from "./api.js";
import { t, nm } from "./i18n.js";
import { h, select, toast, errText } from "./ui.js";

export async function departmentsCard({ onSaved } = {}) {
  const [depts, emps] = await Promise.all([api.get("/api/departments"), api.get("/api/employees?status=active")]);
  const people = [["", t("dept_nobody")], ...emps.items.map((e) => [e.id, `${nm(e)} (${e.emp_no})`])];
  const save = async (fn) => { try { await fn(); toast(t("saved")); if (onSaved) onSaved(); } catch (e) { toast(errText(e), "bad"); } };
  const box = (attrs) => h("input", { type: "checkbox", style: { width: "20px", height: "20px", minHeight: "0", flex: "none" }, ...attrs });

  const row = (d) => {
    const ar = h("input", { value: d.name_ar, "aria-label": t("dept_name_ar") });
    const en = h("input", { value: d.name_en, dir: "ltr", "aria-label": t("dept_name_en") });
    const mgr = select("approver", people, d.approver_employee_id, { "aria-label": t("dept_manager") });
    const head = select("head", people, d.head_employee_id, { "aria-label": t("dept_head") });
    const team = box({ checked: d.head_team !== 0, "aria-label": t("dept_head_team"), title: t("dept_head_team") });
    const active = box({ checked: !!d.active, "aria-label": t("active") });
    return h("tr", null, h("td", { "data-label": t("dept_name_ar") }, ar), h("td", { "data-label": t("dept_name_en") }, en),
      h("td", { "data-label": t("dept_manager") }, mgr), h("td", { "data-label": t("dept_head") }, head),
      h("td", { class: "c", "data-label": t("dept_head_team_short") }, team),
      h("td", { class: "num", "data-label": t("nav_staff") }, t("staff_n", { n: d.staff_count })),
      h("td", { "data-label": t("active") }, active),
      h("td", null, h("button", { class: "btn small primary", type: "button", onclick: () => save(() => api.put(`/api/departments/${d.id}`, {
        name_ar: ar.value, name_en: en.value, approver_employee_id: mgr.value ? Number(mgr.value) : null, head_employee_id: head.value ? Number(head.value) : null,
        head_team: team.checked, active: active.checked })) }, t("save"))));
  };
  const newAr = h("input", { placeholder: t("dept_name_ar") }), newEn = h("input", { placeholder: t("dept_name_en"), dir: "ltr" });
  const newMgr = select("new_approver", people, "", { "aria-label": t("dept_manager") }), newHead = select("new_head", people, "", { "aria-label": t("dept_head") });
  return h("section", { class: "card", id: "departments" }, h("h2", null, t("departments")),
    h("p", { class: "sub" }, t("dept_hint")),
    h("div", { class: "table-wrap" }, h("table", { class: "dept-table" },
      h("thead", null, h("tr", null, [t("dept_name_ar"), t("dept_name_en"), t("dept_manager"), t("dept_head"), t("dept_head_team_short"), t("nav_staff"), t("active"), ""].map((x) => h("th", null, x)))),
      h("tbody", null, depts.items.map(row),
        h("tr", { class: "dept-new" }, h("td", null, newAr), h("td", null, newEn), h("td", null, newMgr), h("td", null, newHead), h("td", { colspan: 3 }),
          h("td", null, h("button", { class: "btn small", type: "button", onclick: () => save(() => api.post("/api/departments", { name_ar: newAr.value, name_en: newEn.value,
            approver_employee_id: newMgr.value ? Number(newMgr.value) : null, head_employee_id: newHead.value ? Number(newHead.value) : null })) }, "+ ", t("add_department"))))))),
    h("p", { class: "note" }, t("dept_move_hint")));
}
