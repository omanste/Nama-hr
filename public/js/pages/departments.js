// The Departments page (HR and Admin): the same departments list as Settings › Organization (read-only rows, ✏️ opens
// the department's edit page under it), and the job titles list next to it.
import { t } from "../i18n.js";
import { pageHead } from "../ui.js";
import { departmentsList, departmentEdit } from "../departments.js";
import { jobTitlesCard } from "../job-titles.js";

export async function render(el, p, { me }) {
  if (!["hr", "admin"].includes(me.user.role)) throw { status: 403 };
  if (p.dept) { el.append(pageHead(t("departments")), await departmentEdit({ id: p.dept, me, backHref: "#/departments" })); return; }
  // the job titles list sits next to the departments (each title belongs to one)
  el.append(pageHead(t("departments")), await departmentsList({ editHref: (id) => `#/departments/${id}` }), await jobTitlesCard({ me }));
}
