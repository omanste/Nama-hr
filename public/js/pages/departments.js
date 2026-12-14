// The Departments page (HR and Admin): every department with its Manager and Department head.
import { t } from "../i18n.js";
import { pageHead } from "../ui.js";
import { render as rerender } from "../app.js";
import { departmentsCard } from "../departments.js";
import { jobTitlesCard } from "../job-titles.js";

export async function render(el, _p, { me }) {
  if (!["hr", "admin"].includes(me.user.role)) throw { status: 403 };
  // the job titles list sits next to the departments (each title belongs to one)
  el.append(pageHead(t("departments")), await departmentsCard({ onSaved: () => rerender(), me }), await jobTitlesCard());
}
