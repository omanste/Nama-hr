// موظف جديد / New employee (HR, Admin): the basics only — the record and its login are created with no password; the
// employee gets an activation link (WhatsApp, e-mail) and completes their own profile. The full form stays one link away.
import { api } from "../api.js";
import { t, nm } from "../i18n.js";
import { jobTitles, jobPicker } from "../job-titles.js";
import { h, field, select, toast, errText, showFieldError, backLink, emailInput } from "../ui.js";

export async function render(el, _p, { me, can }) {
  if (!can.edit()) throw { status: 403 };
  const [depts, emps, jobs] = await Promise.all([api.get("/api/departments"), api.get("/api/employees"), jobTitles(true)]);
  const deptSel = select("department_id", [["", "—"], ...depts.items.filter((d) => !d.archived_at).map((d) => [d.id, nm(d)])], "");
  const inp = (name, attrs = {}) => h("input", { name, ...attrs });
  const shiftOpts = [[5, t("shift_5_full")], [6, t("shift_6_full")], [7, t("shift_7_full")], [8, t("shift_8_full")], [0, t("shift_0_full")]];
  const err = h("div", { class: "form-error", role: "alert" });
  const btn = h("button", { class: "btn primary", type: "submit" }, t("ob_create"));
  const form = h("form", { class: "form ob-new", novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    err.textContent = "";
    form.querySelectorAll(".field-err").forEach((x) => { x.textContent = ""; });
    // a phone box shares its name with the hidden full number: read the visible box (its value is the full number)
    const v = (n) => { const els = [...form.querySelectorAll(`[name="${n}"]`)]; const el = els.find((x) => x.type !== "hidden") || els[0]; return el ? String(el.value || "").trim() : ""; };
    const body = { name_ar: v("name_ar"), name_en: v("name_en"), mobile: v("mobile"), email: v("email") || null, department_id: v("department_id") ? Number(v("department_id")) : null,
      job_id: v("job_id") ? Number(v("job_id")) : null, manager_employee_id: v("manager_employee_id") ? Number(v("manager_employee_id")) : null,
      shift: Number(v("shift")), join_date: v("join_date") };
    btn.disabled = true;
    try {
      const r = await api.post("/api/onboarding/employees", body);
      toast(t("ob_created", { u: r.user.username }));
      location.hash = `#/staff/${r.employee.id}?activate=1`;
    } catch (er) {
      btn.disabled = false;
      if (!(er.field && showFieldError(form, er.field, errText(er)))) err.textContent = errText(er);
    }
  } },
    h("section", { class: "card" }, h("div", { class: "fields" },
      field(t("f_name_ar"), inp("name_ar", { dir: "rtl", maxlength: 120 }), { req: true }),
      field(t("f_name_en"), inp("name_en", { dir: "ltr", maxlength: 120 })),
      field(t("f_mobile"), inp("mobile", { type: "tel", dir: "ltr", inputmode: "tel", placeholder: "+968 9123 4567", required: true }), { req: true, hint: t("ob_mobile_hint") }),
      field(t("f_email"), emailInput("email", ""), { hint: t("ob_email_hint") }),
      field(t("f_department_id"), deptSel, { req: true }),
      // the job title from the list, filtered by the department
      jobPicker(jobs.items, { dept: deptSel, req: true }),
      field(t("f_manager_employee_id"), select("manager_employee_id", [["", "—"], ...emps.items.filter((x) => !["resigned", "terminated", "disabled"].includes(x.status)).map((x) => [x.id, `${nm(x)} (${x.emp_no})`])], "")),
      field(t("f_shift"), select("shift", shiftOpts, 5)),
      field(t("f_join_date"), inp("join_date", { type: "date" }), { req: true }))),
    err,
    h("div", { class: "row end" }, h("a", { class: "btn", href: "#/staff/new/full" }, t("ob_full_form")), btn));
  el.append(backLink("#/staff"), h("h1", null, t("ob_new_title")), h("p", { class: "sub" }, t("ob_new_sub")), form);
}
