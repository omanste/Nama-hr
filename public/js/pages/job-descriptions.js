// المسميات الوظيفية · Job titles (Recruitment › Job descriptions): the same one list as Settings › Organisation — the
// title in Arabic and English, the department and the job description a contract copies. HR and Admin.
import { t } from "../i18n.js";
import { pageHead, backLink } from "../ui.js";
import { jobTitlesCard } from "../job-titles.js";

export async function render(el, params, { me }) {
  if (!(me.recruitment && me.recruitment.is_hr)) throw { status: 403 };
  el.append(backLink("#/recruitment"), pageHead(t("jt_title")), await jobTitlesCard({ heading: false, me }));
}
