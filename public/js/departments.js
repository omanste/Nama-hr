// Departments (HR and Admin): add, rename and edit each department — its Manager (approves the team's requests) and its
// Department head (sees the team and approves first, then the Manager), either of which may be empty, and whether the
// head gets the team view. Used on the Departments page and in Settings › Organization.
// Every edit, new row and deletion waits on the page (changed rows highlighted, new rows marked «جديد», deleted rows
// struck through with Undo) until the one «Save changes (n)»: all of it is saved together, or nothing (each row's
// problem shown on that row). Only the System Admin deletes: a department never used is deleted, one used before is
// archived — the dialog says which before he confirms.
import { api } from "./api.js";
import { t, nm, getLang } from "./i18n.js";
import { h, select, toast, errText, confirm } from "./ui.js";
import { guardLeave } from "./app.js";

const FIELDS = ["name_ar", "name_en", "approver_employee_id", "head_employee_id", "head_team", "active"];

export async function departmentsCard({ onSaved, me } = {}) {
  const [depts, emps, who] = await Promise.all([api.get("/api/departments"), api.get("/api/employees?status=active"), me ? Promise.resolve(me) : api.get("/api/me")]);
  const isAdmin = who && who.user && who.user.role === "admin";
  const people = [["", t("dept_nobody")], ...emps.items.map((e) => [e.id, `${nm(e)} (${e.emp_no})`])];
  const box = (attrs) => h("input", { type: "checkbox", style: { width: "20px", height: "20px", minHeight: "0", flex: "none" }, ...attrs });
  const valueOf = (d) => ({ name_ar: d.name_ar || "", name_en: d.name_en || "", approver_employee_id: d.approver_employee_id ?? null,
    head_employee_id: d.head_employee_id ?? null, head_team: d.head_team !== 0, active: d.active === undefined ? true : !!d.active });

  const LABEL = { name_ar: t("dept_name_ar"), name_en: t("dept_name_en"), approver_employee_id: t("dept_manager"), head_employee_id: t("dept_head") };
  const rows = []; // { id | key, orig, el, read(), deleted, isNew }
  let seq = 0;
  const body = h("tbody");
  const saveBtn = h("button", { class: "btn primary", type: "button", disabled: true, "data-act": "save", onclick: () => saveAll() });
  const cancelBtn = h("button", { class: "btn", type: "button", disabled: true, "data-act": "cancel", onclick: () => discard() }, t("cancel"));
  const note = h("p", { class: "sub dept-pending", hidden: true }, t("dept_pending"));

  const changed = (r) => r.isNew || r.deleted || FIELDS.some((k) => String(r.read()[k] ?? "") !== String(r.orig[k] ?? ""));
  const pending = () => rows.filter(changed).length;
  const refresh = () => {
    for (const r of rows) {
      r.el.classList.toggle("dept-changed", !r.isNew && !r.deleted && changed(r));
      r.el.classList.toggle("dept-deleted", !!r.deleted);
    }
    const n = pending();
    saveBtn.textContent = t("dept_save_n", { n });
    saveBtn.disabled = cancelBtn.disabled = n === 0;
    note.hidden = n === 0;
  };

  const rowEl = (d, isNew) => {
    const v = valueOf(d);
    const ar = h("input", { name: "name_ar", value: v.name_ar, "aria-label": t("dept_name_ar"), placeholder: isNew ? t("dept_name_ar") : null });
    const en = h("input", { name: "name_en", value: v.name_en, dir: "ltr", "aria-label": t("dept_name_en"), placeholder: isNew ? t("dept_name_en") : null });
    const mgr = select("approver", people, v.approver_employee_id ?? "", { "aria-label": t("dept_manager") });
    const head = select("head", people, v.head_employee_id ?? "", { "aria-label": t("dept_head") });
    const team = box({ checked: v.head_team, "aria-label": t("dept_head_team"), title: t("dept_head_team") });
    const active = box({ checked: v.active, "aria-label": t("active") });
    const err = h("div", { class: "field-err dept-err", role: "alert" });
    const r = { id: isNew ? null : d.id, key: isNew ? `n${++seq}` : null, isNew, deleted: false, orig: v, err,
      read: () => ({ name_ar: ar.value.trim(), name_en: en.value.trim(), approver_employee_id: mgr.value ? Number(mgr.value) : null,
        head_employee_id: head.value ? Number(head.value) : null, head_team: team.checked, active: active.checked }) };
    const inputs = [ar, en, mgr, head, team, active];
    for (const x of inputs) { x.addEventListener("input", () => { err.textContent = ""; refresh(); }); x.addEventListener("change", refresh); }
    const act = h("td", { class: "dept-act" });
    const drawAct = () => {
      inputs.forEach((x) => { x.disabled = r.deleted; });
      if (isNew) act.replaceChildren(h("span", { class: "badge b-pending" }, t("dept_new")),
        h("button", { class: "btn small", type: "button", "aria-label": t("dept_remove_new"), title: t("dept_remove_new"), onclick: () => { rows.splice(rows.indexOf(r), 1); r.el.remove(); refresh(); } }, "✕"));
      else if (r.deleted) act.replaceChildren(h("span", { class: "badge b-rejected" }, t(r.deleted === "archive" ? "dept_del_ok_archive" : "dept_del_ok_delete")),
        h("button", { class: "btn small", type: "button", "data-act": "undo", onclick: () => { r.deleted = false; drawAct(); refresh(); } }, "↩ ", t("dept_undo")));
      else act.replaceChildren(isAdmin ? h("button", { class: "btn small danger", type: "button", "data-act": "delete", onclick: () => askDelete(r) }, t("dept_delete")) : "");
    };
    r.el = h("tr", { "data-id": r.id || "", "data-key": r.key || "", class: isNew ? "dept-new-row" : null },
      h("td", { "data-label": t("dept_name_ar") }, ar, err), h("td", { "data-label": t("dept_name_en") }, en),
      h("td", { "data-label": t("dept_manager") }, mgr), h("td", { "data-label": t("dept_head") }, head),
      h("td", { class: "c", "data-label": t("dept_head_team_short") }, team),
      h("td", { class: "num", "data-label": t("nav_staff") }, isNew ? "—" : t("staff_n", { n: d.staff_count })),
      h("td", { "data-label": t("active") }, active), act);
    r.name = () => (getLang() === "ar" ? ar.value || en.value : en.value || ar.value) || "—";
    r.focus = () => ar.focus();
    r.drawAct = drawAct;
    drawAct();
    return r;
  };

  // delete (System Admin): what will happen — refused (why), archived or deleted — before he confirms
  const reasonText = (x) => {
    const who = x.name ? `${getLang() === "ar" ? x.name.ar : x.name.en}${x.name.emp_no ? ` (${x.name.emp_no})` : ""}` : "—";
    if (x.reason === "staff") return t("dept_r_staff", { n: x.n });
    if (x.reason === "position") return t("dept_r_position", { n: x.n, names: (x.names || []).map((p) => (getLang() === "ar" ? p.ar : p.en)).join("، ") });
    if (x.reason === "head" || x.reason === "manager") return t("dept_r_" + x.reason, { name: who });
    return t("dept_r_" + x.reason);
  };
  const tell = (title, lines) => new Promise((resolve) => {
    const dlg = h("dialog", { class: "dialog dept-refuse" }, h("form", { method: "dialog", onsubmit: (e) => { e.preventDefault(); dlg.close(); } },
      h("p", { class: "dialog-msg" }, h("b", null, title)), h("ul", { class: "dept-reasons" }, lines.map((l) => h("li", null, l))),
      h("div", { class: "row end" }, h("button", { class: "btn primary", type: "submit" }, t("close")))));
    dlg.addEventListener("close", () => { dlg.remove(); resolve(); });
    document.body.append(dlg); dlg.showModal();
  });
  async function askDelete(r) {
    let c;
    try { c = await api.get(`/api/departments/${r.id}/delete-check`); } catch (e) { toast(errText(e), "bad"); return; }
    // a head / Manager already set to «nobody» on the page counts as cleared (they are saved together)
    const now = r.read();
    const reasons = (c.reasons || []).filter((x) => !(x.reason === "head" && !now.head_employee_id) && !(x.reason === "manager" && !now.approver_employee_id));
    if (reasons.length) { await tell(t("dept_cant_delete", { name: r.name() }), reasons.map(reasonText)); return; }
    const action = c.action === "refuse" ? (c.used.past_staff || c.used.positions || c.used.history ? "archive" : "delete") : c.action;
    const ok = await confirm(h("span", null, h("b", null, t("dept_del_title", { name: r.name() })), h("br"), t(action === "archive" ? "dept_will_archive" : "dept_will_delete"), " ", t("dept_del_after_save")),
      { okText: t(action === "archive" ? "dept_del_ok_archive" : "dept_del_ok_delete"), danger: true });
    if (ok !== true) return;
    r.deleted = action; r.err.textContent = "";
    r.drawAct(); refresh();
  }

  const addRow = () => { const r = rowEl({ head_team: 1, active: 1 }, true); rows.push(r); body.append(r.el); refresh(); r.focus(); };

  async function saveAll() {
    for (const r of rows) r.err.textContent = "";
    const payload = { create: [], update: [], delete: [] };
    for (const r of rows) {
      if (!changed(r)) continue;
      if (r.isNew) payload.create.push({ key: r.key, ...r.read() });
      else {
        // a deleted row: its head / Manager cleared on the page are saved with it (so the delete is allowed)
        if (!r.deleted || FIELDS.some((k) => String(r.read()[k] ?? "") !== String(r.orig[k] ?? ""))) payload.update.push({ id: r.id, ...r.read() });
        if (r.deleted) payload.delete.push(r.id);
      }
    }
    saveBtn.disabled = cancelBtn.disabled = true;
    try {
      await api.post("/api/departments/batch", payload);
      rows.length = 0; // nothing pending any more: leaving is fine
      toast(t("dept_saved_all"));
      if (onSaved) onSaved();
    } catch (e) {
      refresh();
      if (e.error !== "invalid_rows" || !Array.isArray(e.errors)) { toast(errText(e), "bad"); return; }
      for (const x of e.errors) {
        const r = rows.find((y) => (x.key ? y.key === x.key : y.id === x.id));
        if (!r) continue;
        r.err.textContent = x.reasons && x.reasons.length ? `${t("dept_cant_delete", { name: r.name() })} ${x.reasons.map(reasonText).join(" ")}`
          : x.field === "name_ar" && x.error === "invalid" ? t("dept_need_name_ar")
          : ["approver_employee_id", "head_employee_id"].includes(x.field) ? `${LABEL[x.field]}: ${t("dept_bad_person")}`
          : [LABEL[x.field], errText(x)].filter(Boolean).join(": ");
      }
      const first = rows.find((r) => r.err.textContent);
      if (first) first.el.scrollIntoView({ block: "center", behavior: "smooth" });
      toast(t("dept_fix_rows"), "bad");
    }
  }
  async function discard() {
    if (!pending() || !(await confirm(t("dept_discard_q"), { danger: true }))) return;
    rows.length = 0;
    const fresh = await departmentsCard({ onSaved, me: who });
    card.replaceWith(fresh);
  }

  for (const d of depts.items) { const r = rowEl(d, false); rows.push(r); body.append(r.el); }
  const card = h("section", { class: "card", id: "departments", "data-own-save": "", "data-export": "nama-departments" }, h("h2", null, t("departments")),
    h("p", { class: "sub" }, t("dept_hint")),
    h("div", { class: "table-wrap" }, h("table", { class: "dept-table" },
      h("thead", null, h("tr", null, [t("dept_name_ar"), t("dept_name_en"), t("dept_manager"), t("dept_head"), t("dept_head_team_short"), t("nav_staff"), t("active"), ""].map((x) => h("th", null, x)))),
      body)),
    h("div", { class: "row" }, h("button", { class: "btn small", type: "button", "data-act": "add", onclick: addRow }, "+ ", t("add_department"))),
    h("p", { class: "note" }, t("dept_move_hint")),
    h("div", { class: "dept-savebar" }, note, h("div", { class: "row end" }, cancelBtn, saveBtn)));
  refresh();
  guardLeave(() => card.isConnected && pending() > 0);
  return card;
}
