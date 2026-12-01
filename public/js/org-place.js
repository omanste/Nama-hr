// A person's place on the organization chart, for the "Organization chart" tab of their profile (HR, Admin and
// management): their main managers up to the top (solid lines), their department, the person (gold), anyone they also
// report to (dotted, chart only), then who reports to them and the departments they manage. Read-only; "Open in the
// organization chart" shows their box on the full chart.
import { api } from "./api.js";
import { t, nm, tx } from "./i18n.js";
import { h, num } from "./ui.js";
import { addCss } from "./pages/org-chart.js";

export async function orgPlace(empId) {
  addCss();
  const D = await api.get("/api/org-chart");
  const byId = new Map(D.people.map((x) => [x.id, x]));
  const p = byId.get(empId);
  const open = h("div", { class: "row end", style: { marginTop: "12px" } },
    h("a", { class: "btn", href: `#/org-chart?find=${empId}` }, "🗂️ ", t("op_open")));
  if (!p) return h("section", { class: "card" }, h("p", { class: "sub" }, t("op_not_on_chart")), open);
  const title = (x) => (x.ext ? nm(x, "title") : tx(x.job_title || ""));
  const card = (x, cls) => h(x.open && x.id !== empId ? "a" : "div", { class: `oc-box ${cls}`, href: x.open && x.id !== empId ? `#/staff/${x.id}` : null },
    h("b", null, nm(x) || "—"), title(x) ? h("span", null, title(x)) : null, x.ext ? h("span", { class: "oc-tag" }, t("oc_external")) : null);
  const line = (also = false) => h("div", { class: `op-line${also ? " also" : ""}` });
  // the main managers, up to the top (a top person with no manager sits under the Chairman)
  const chain = [], seen = new Set([p.id]);
  for (let m = byId.get(p.manager_employee_id); m && !seen.has(m.id); m = byId.get(m.manager_employee_id)) { chain.unshift(m); seen.add(m.id); }
  const chair = D.people.find((x) => x.top && x.role === "chairman");
  if (chair && !seen.has(chair.id) && (chain[0] || p).top) chain.unshift(chair);
  const dept = D.departments.find((d) => d.id === p.department_id);
  const head = dept && dept.head_employee_id && dept.head_employee_id !== p.id ? byId.get(dept.head_employee_id) : null;
  const also = (p.also || []).map((id) => byId.get(id)).filter(Boolean);
  const reports = [...D.people.filter((x) => x.manager_employee_id === p.id), ...D.externals.filter((x) => x.reports_to[0] === p.id).map((x) => ({ ...x, ext: true }))];
  const led = D.departments.filter((d) => d.parent_employee_id === p.id && d.id !== p.department_id);
  const count = (d) => D.people.filter((x) => x.department_id === d.id).length;
  const col = h("div", { class: "op-col" });
  chain.forEach((m) => col.append(card(m, m.top ? "k-top" : "k-mgr"), line()));
  if (dept) col.append(h("div", { class: "oc-dbox" }, h("b", null, nm(dept)), h("span", null, t("oc_people_n", { n: num(count(dept)) }))), line());
  if (head) col.append(h("div", { class: "op-label" }, t("oc_head_f")), card(head, "k-staff"), line());
  col.append(card(p, `${p.top ? "k-top" : reports.length || led.length ? "k-mgr" : "k-staff"} me`));
  if (also.length) col.append(line(true), h("div", { class: "op-label" }, t("oc_also")), h("div", { class: "op-row" }, also.map((m) => card(m, "op-also"))));
  if (led.length) col.append(line(), h("div", { class: "op-label" }, t("op_depts")),
    h("div", { class: "op-row" }, led.map((d) => h("div", { class: "oc-dbox" }, h("b", null, nm(d)), h("span", null, t("oc_people_n", { n: num(count(d)) }))))));
  col.append(...[reports.length ? line() : null, h("div", { class: "op-label" }, reports.length ? t("op_reports", { n: num(reports.length) }) : t("op_no_reports")),
    reports.length ? h("div", { class: "op-row" }, reports.map((x) => card(x, x.ext ? "k-ext" : "k-staff"))) : null].filter(Boolean));
  return h("section", { class: "card" }, h("div", { class: "op" }, col), open);
}
