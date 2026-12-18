// Departments (HR and Admin), one component used in Settings › Organization and on the Departments page:
// - the list: read-only rows, each value in full on one line (Arabic name, English name, Manager, Department head, the
//   employees — a link to the Staff list of that department —, «head sees team», active), ✏️ to edit, «+ New department»
//   at the top, Excel / PDF; an inactive department that still has employees is flagged;
// - the edit page (Back at the top, Save): every field; turning a department off while people are still in it says who
//   and offers to move them; the System Admin deletes from here only — refused with the reasons (people → move them,
//   waiting requests → decide them first), else deleted (never used) or archived (used before), after confirming.
import { api } from "./api.js";
import { t, nm, getLang } from "./i18n.js";
import { h, select, field, toast, errText, confirm } from "./ui.js";
import { guardLeave, render as rerender } from "./app.js";

const L = (o, k) => (getLang() === "ar" ? o[`${k}_ar`] || o[`${k}_en`] : o[`${k}_en`] || o[`${k}_ar`]) || "";
// once a closed confirm box has taken its own history step away (else that step would undo a page change made now)
const afterDialog = (fn) => { const go = () => (history.state && history.state.dlg ? setTimeout(go, 20) : fn()); go(); };
const deptName = (d) => (getLang() === "ar" ? d.name_ar || d.name_en : d.name_en || d.name_ar) || "—";

/** The list. `editHref(id)` → the edit page's address (id "new" for a new department). */
export async function departmentsList({ editHref }) {
  const { items } = await api.get("/api/departments");
  const go = (id) => { location.hash = editHref(id); };
  const flagged = items.filter((d) => !d.active && d.staff_count > 0);
  const body = h("tbody", null, items.map((d) => h("tr", { "data-id": d.id, class: !d.active ? "dept-off" : null },
    h("td", { "data-label": t("dept_name_ar") }, d.name_ar || "—"),
    h("td", { "data-label": t("dept_name_en"), dir: "ltr" }, d.name_en || "—"),
    h("td", { "data-label": t("dept_manager") }, L(d, "approver_name") || "—"),
    h("td", { "data-label": t("dept_head") }, L(d, "head_name") || "—"),
    h("td", { class: "num", "data-label": t("nav_staff") }, d.staff_count
      ? h("a", { href: `#/staff?dept=${d.id}&status=all`, class: !d.active ? "dept-flag-n" : null, title: t("dept_open_staff", { name: deptName(d) }) }, String(d.staff_count)) : "0"),
    h("td", { "data-label": t("dept_head_team_short") }, d.head_team !== 0 ? "✓" : "—"),
    // an inactive department that still has staff is flagged
    h("td", { "data-label": t("active") }, !d.active && d.staff_count > 0
      ? h("span", { class: "badge b-rejected dept-flag", title: t("dept_flag_hint") }, "⚠ ", t("dept_flag"))
      : h("span", { class: `badge ${d.active ? "b-approved" : "b-cancelled"}` }, t(d.active ? "active" : "inactive"))),
    h("td", { class: "dept-act" }, h("button", { class: "btn small", type: "button", "data-act": "edit", title: t("edit"), "aria-label": `${t("edit")}: ${deptName(d)}`, onclick: () => go(d.id) }, "✏️")))));
  return h("section", { class: "card dept-card", id: "departments", "data-own-save": "", "data-export": "nama-departments" },
    h("div", { class: "dept-top" }, h("h2", null, t("departments")),
      h("button", { class: "btn small primary", type: "button", "data-act": "add", onclick: () => go("new") }, "+ ", t("dept_new_btn"))),
    h("p", { class: "sub" }, t("dept_hint")),
    flagged.length ? h("div", { class: "note bad dept-flags", role: "status" }, t("dept_flags_note", { list: flagged.map((d) => `${deptName(d)} — ${t("staff_n", { n: d.staff_count })}`).join("، ") })) : null,
    h("div", { class: "table-wrap lt-own dept-wrap" }, h("table", { class: "dept-table" },
      h("thead", null, h("tr", null, [t("dept_name_ar"), t("dept_name_en"), t("dept_manager"), t("dept_head"), t("nav_staff"), t("dept_head_team_short"), t("active"), ""].map((x, i) => h("th", { class: i === 4 ? "num" : null }, x)))),
      body)),
    items.length ? null : h("p", { class: "empty" }, t("no_results")));
}

/** One department's edit page (id or "new"); `backHref` is the list. */
export async function departmentEdit({ id, me, backHref }) {
  const isNew = id === "new";
  const isAdmin = me && me.user && me.user.role === "admin";
  const [emps, one, all] = await Promise.all([api.get("/api/employees?status=active"), isNew ? null : api.get(`/api/departments/${id}`), api.get("/api/departments")]);
  const d = isNew ? { head_team: 1, active: 1 } : one.department;
  const staff = isNew ? [] : one.staff;
  const people = [["", t("dept_nobody")], ...emps.items.map((e) => [e.id, `${nm(e)} (${e.emp_no})`])];
  const box = (checked, name) => h("input", { type: "checkbox", name, checked, style: { width: "22px", height: "22px", minHeight: "0", flex: "none" } });
  const ar = h("input", { name: "name_ar", value: d.name_ar || "", required: true });
  const en = h("input", { name: "name_en", value: d.name_en || "", dir: "ltr" });
  const mgr = select("approver", people, d.approver_employee_id ?? "");
  const head = select("head", people, d.head_employee_id ?? "");
  const team = box(d.head_team !== 0, "head_team"), active = box(d.active === undefined || !!d.active, "active");
  const read = () => ({ name_ar: ar.value.trim(), name_en: en.value.trim(), approver_employee_id: mgr.value ? Number(mgr.value) : null,
    head_employee_id: head.value ? Number(head.value) : null, head_team: team.checked, active: active.checked });
  const orig = JSON.stringify(read());
  let saved = false;
  const dirty = () => !saved && JSON.stringify(read()) !== orig;
  // back to the list
  const back = () => afterDialog(() => { location.hash = backHref; });
  const err = h("div", { class: "field-err", role: "alert" });

  // the people still in it, and moving them to another active department
  const who = (list) => h("ul", { class: "dept-who" }, list.map((e) => h("li", null, h("a", { href: `#/staff/${e.id}` }, getLang() === "ar" ? e.name_ar || e.name_en : e.name_en || e.name_ar), " ", h("span", { class: "muted", dir: "ltr" }, e.emp_no))));
  const movePanel = () => {
    const targets = all.items.filter((x) => x.id !== d.id && x.active).map((x) => [x.id, deptName(x)]);
    const to = select("move_to", [["", t("dept_move_pick")], ...targets], "");
    const btn = h("button", { class: "btn", type: "button", "data-act": "move", onclick: async () => {
      if (!to.value) { toast(t("dept_move_pick"), "bad"); to.focus(); return; }
      const name = to.selectedOptions[0].textContent;
      if ((await confirm(t("dept_move_q", { n: staff.length, to: name }))) !== true) return;
      btn.disabled = true;
      try { const r = await api.post(`/api/departments/${d.id}/move`, { to: Number(to.value) }); saved = true; afterDialog(() => rerender().then(() => toast(t("dept_moved", { n: r.moved, to: name })))); }
      catch (e) { btn.disabled = false; toast(errText(e), "bad"); }
    } }, t("dept_move_btn"));
    return h("div", { class: "dept-move" }, field(t("dept_move_to"), to), btn);
  };
  const warn = h("div", { class: "note bad dept-warn", hidden: true, role: "status" });
  const drawWarn = () => {
    const show = !isNew && !active.checked && staff.length > 0;
    warn.hidden = !show;
    if (show) warn.replaceChildren(h("b", null, t("dept_deact_warn", { n: staff.length })), who(staff), movePanel());
  };
  active.addEventListener("change", drawWarn);

  const saveBtn = h("button", { class: "btn primary", type: "button", "data-act": "save", onclick: async () => {
    err.textContent = "";
    const v = read();
    if (!v.name_ar) { err.textContent = t("dept_need_name_ar"); ar.focus(); return; }
    if (!isNew && !v.active && d.active && staff.length && (await confirm(t("dept_deact_q", { n: staff.length }), { danger: true })) !== true) return;
    saveBtn.disabled = true;
    try {
      if (isNew) await api.post("/api/departments", v); else await api.put(`/api/departments/${d.id}`, v);
      saved = true; toast(t("saved")); back();
    } catch (e) { saveBtn.disabled = false; err.textContent = e.field === "name_ar" && e.error === "invalid" ? t("dept_need_name_ar") : ["approver_employee_id", "head_employee_id"].includes(e.field) ? t("dept_bad_person") : errText(e); }
  } }, t("save"));

  // delete (System Admin, an existing department): the reasons first; a head / Manager is cleared with the delete
  const reasonText = (x) => {
    if (x.reason === "staff") return t("dept_r_staff_move", { n: x.n });
    if (x.reason === "requests") return t("dept_r_requests", { n: x.n });
    if (x.reason === "position") return t("dept_r_position", { n: x.n, names: (x.names || []).map((p) => (getLang() === "ar" ? p.ar : p.en)).join("، ") });
    return t("dept_r_" + x.reason);
  };
  const delOut = h("div", { class: "dept-del-out", "aria-live": "polite" });
  const delBtn = isAdmin && !isNew ? h("button", { class: "btn danger", type: "button", "data-act": "delete", onclick: async () => {
    delOut.replaceChildren();
    let c;
    try { c = await api.get(`/api/departments/${d.id}/delete-check`); } catch (e) { toast(errText(e), "bad"); return; }
    const reasons = (c.reasons || []).filter((x) => x.reason !== "head" && x.reason !== "manager");
    if (reasons.length) {
      delOut.replaceChildren(h("div", { class: "note bad dept-refuse" }, h("b", null, t("dept_cant_delete", { name: deptName(d) })),
        h("ul", { class: "dept-reasons" }, reasons.map((x) => h("li", null, reasonText(x),
          x.reason === "requests" ? h("span", null, " ", h("a", { href: "#/approvals" }, t("dept_open_approvals"))) : null))),
        reasons.some((x) => x.reason === "staff") && staff.length ? h("div", null, who(staff), movePanel()) : null));
      delOut.scrollIntoView({ block: "nearest" });
      return;
    }
    const action = c.action === "refuse" ? (c.used && (c.used.past_staff || c.used.positions || c.used.history) ? "archive" : "delete") : c.action;
    const ok = await confirm(h("span", null, h("b", null, t("dept_del_title", { name: deptName(d) })), h("br"), t(action === "archive" ? "dept_will_archive" : "dept_will_delete")),
      { okText: t(action === "archive" ? "dept_del_ok_archive" : "dept_del_ok_delete"), danger: true });
    if (ok !== true) return;
    try {
      const clear = d.approver_employee_id || d.head_employee_id ? [{ id: d.id, approver_employee_id: null, head_employee_id: null }] : [];
      await api.post("/api/departments/batch", { update: clear, delete: [d.id] });
      saved = true; toast(t(action === "archive" ? "dept_archived" : "dept_deleted")); back();
    } catch (e) {
      const reasons2 = e.errors && e.errors[0] && e.errors[0].reasons;
      delOut.replaceChildren(h("div", { class: "note bad" }, reasons2 ? reasons2.map(reasonText).join(" ") : errText(e)));
    }
  } }, t("dept_delete")) : null;

  const page = h("section", { class: "card dept-edit", "data-own-save": "" },
    h("div", { class: "dept-top" }, h("a", { class: "btn small", href: backHref, "data-act": "back" }, getLang() === "ar" ? "→ " : "← ", t("back")),
      h("h2", null, isNew ? t("dept_new_title") : t("dept_edit_title", { name: deptName(d) }))),
    h("div", { class: "fields" }, field(t("dept_name_ar"), ar, { req: true }), field(t("dept_name_en"), en),
      field(t("dept_manager"), mgr, { hint: t("dept_manager_hint") }), field(t("dept_head"), head, { hint: t("dept_head_hint") })),
    h("label", { class: "row dept-check" }, team, h("span", null, t("dept_head_team"))),
    h("label", { class: "row dept-check" }, active, h("span", null, t("active"))),
    isNew ? null : h("p", { class: "sub" }, staff.length ? h("a", { href: `#/staff?dept=${d.id}&status=all` }, t("dept_has_staff", { n: staff.length })) : t("dept_no_staff"),
      one.open_requests ? ` · ${t("dept_r_requests", { n: one.open_requests })}` : ""),
    warn, err,
    h("div", { class: "row dept-save" }, delBtn, h("span", { class: "grow" }), h("a", { class: "btn", href: backHref }, t("cancel")), saveBtn),
    delOut);
  drawWarn();
  guardLeave(() => page.isConnected && dirty());
  return page;
}
