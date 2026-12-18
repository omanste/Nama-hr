// One layout for every list in Settings (the pattern of Departments and Holidays): the add form on one line (or a
// "+ New" button), then a read-only table — every value in full on one line — with ✏️ at the end of each row; ✏️ opens the
// item's edit page in the same card ("Back" at the top, Save; Delete inside it, only for who may delete). Each add, edit
// and delete is saved at once; on a refusal the list goes back to what it was. Leaving the page with changes asks first.
import { t, getLang } from "./i18n.js";
import { h, field, toast, errText, confirm } from "./ui.js";
import { guardLeave } from "./app.js";

const open = new Set(); // edit pages open on this page (for the "leave without saving?" question)
const watch = () => guardLeave(() => [...open].some((x) => x.el.isConnected && x.dirty()));
export const backArrow = () => (getLang() === "ar" ? "→ " : "← ");

/** A field: { key, label, hint, req, type ("text"|"number"|"url"|"date"|"check"|"select"), dir, attrs, options: [[v, label]…],
 *  make(value, item) → element (optional, instead of type), read(el) → value (optional), wide (a wider field) }. */
function control(f, item) {
  const v = item ? item[f.key] : f.default;
  if (f.make) return f.make(v, item || null);
  if (f.type === "check") return h("input", { type: "checkbox", name: f.key, checked: v === undefined ? !!f.default : !!v, class: "le-check" });
  if (f.type === "select") return h("select", { name: f.key }, (f.options || []).map(([k, l]) => h("option", { value: k, selected: String(k) === String(v ?? "") }, l)));
  return h("input", { name: f.key, type: f.type || "text", value: v ?? "", dir: f.dir || "auto", ...(f.attrs || {}) });
}
const valueOf = (f, el) => (f.read ? f.read(el) : f.type === "check" ? el.checked : f.type === "number" ? (el.value === "" ? null : Number(el.value)) : el.value.trim());
const fieldBox = (f, el) => {
  if (f.type === "check") return h("label", { class: "field le-checkfield", "data-field": f.key }, h("span", { class: "le-checkrow" }, el, h("b", null, f.label)), f.hint ? h("div", { class: "hint" }, f.hint) : null);
  const box = field(f.label, el, { hint: f.hint, req: f.req });
  if (f.wide) box.classList.add("le-wide");
  return box;
};

/**
 * opts: {
 *   items, columns: [{ label, value(item) → text|node, cls, dir }], fields (see above), title(item) → the edit page's title,
 *   addInline (true: the add form on one line above the table; false: a "+ New" button that opens an empty edit page),
 *   addLabel, newTitle, save(nextList, { op, item, prev }) → promise (the whole list), check(item, list, prev) → error text,
 *   canEdit (default true), canDelete(item) → true | false | "reason", deleteQ(item), emptyText, extra(inputs, item) → nodes on the edit page,
 *   newItem() → the starting values of a new item
 * } → { el, set(items) }
 */
export function listEditor(o) {
  let list = [...(o.items || [])];
  const canEdit = o.canEdit !== false;
  const listBox = h("div", { class: "le-list" }), editBox = h("div", { class: "le-edit", hidden: true });
  const tableBox = h("div");
  const commit = async (next, info, okMsg) => {
    const prev = list; list = next; drawTable();
    try { await o.save(list, info); toast(okMsg || t("saved")); return true; }
    catch (e) { list = prev; drawTable(); toast(errText(e), "bad"); return false; }
  };

  // the add form on one line: each field with its label above and hint under it, the button in line with the fields
  let addForm = null;
  if (canEdit && o.addInline) {
    const inputs = Object.fromEntries(o.fields.map((f) => [f.key, control(f, o.newItem ? o.newItem() : null)]));
    const err = h("div", { class: "form-error", role: "alert" });
    const add = async () => {
      err.textContent = "";
      const item = { ...(o.newItem ? o.newItem() : {}), ...Object.fromEntries(o.fields.map((f) => [f.key, valueOf(f, inputs[f.key])])) };
      const miss = o.fields.find((f) => f.req && (item[f.key] === "" || item[f.key] == null));
      if (miss) { err.textContent = t("required") + ": " + miss.label; inputs[miss.key].focus(); return; }
      const bad = o.check && o.check(item, list, null);
      if (bad) { err.textContent = bad; return; }
      if (await commit([...list, item], { op: "add", item })) for (const f of o.fields) { const el = inputs[f.key]; if (f.type === "check") el.checked = !!f.default; else if (!f.make) el.value = f.default ?? ""; }
    };
    addForm = h("div", null, h("div", { class: "add-form le-add" }, o.fields.map((f) => fieldBox(f, inputs[f.key])),
      h("div", { class: "field add-btn" }, h("label", { "aria-hidden": "true" }, "\u00a0"), h("button", { class: "btn primary", type: "button", "data-act": "le-add", onclick: add }, "+ ", o.addLabel || t("le_add")))), err);
  }
  const newBtn = canEdit && !o.addInline ? h("button", { class: "btn primary", type: "button", "data-act": "le-new", onclick: () => edit(-1) }, "+ ", o.addLabel || t("le_add")) : null;

  function drawTable() {
    tableBox.replaceChildren(list.length ? h("div", { class: "table-wrap le-table" }, h("table", null,
      h("thead", null, h("tr", null, [...o.columns.map((c) => h("th", null, c.label)), canEdit ? h("th", null, "") : null])),
      h("tbody", null, list.map((x, i) => h("tr", { "data-i": i },
        ...o.columns.map((c) => { const v = c.value(x); return h("td", { class: c.cls || null, dir: c.dir || null }, v === "" || v == null ? "—" : v); }),
        canEdit ? h("td", { class: "dept-act" }, h("button", { class: "btn small", type: "button", "data-act": "edit", title: t("edit"), "aria-label": `${t("edit")}: ${o.title(x)}`, onclick: () => edit(i) }, "✏️")) : null)))))
      : h("p", { class: "sub le-empty" }, o.emptyText || t("none")));
  }

  // one item's edit page: Back at the top, its fields, Save; Delete inside it
  function edit(i) {
    const isNew = i < 0, cur = isNew ? (o.newItem ? o.newItem() : {}) : list[i];
    const inputs = Object.fromEntries(o.fields.map((f) => [f.key, control(f, cur)]));
    const err = h("div", { class: "form-error", role: "alert" });
    const read = () => ({ ...cur, ...Object.fromEntries(o.fields.map((f) => [f.key, valueOf(f, inputs[f.key])])) });
    const start = JSON.stringify(read());
    const me = { el: editBox, dirty: () => !editBox.hidden && JSON.stringify(read()) !== start };
    const close = () => { open.delete(me); editBox.hidden = true; listBox.hidden = false; editBox.replaceChildren(); };
    const tryClose = async () => { if (me.dirty() && !(await confirm(t("unsaved_leave_q"), { okText: t("unsaved_leave_ok"), danger: true }))) return; close(); };
    const can = !isNew && o.canDelete ? o.canDelete(cur) : false;
    editBox.replaceChildren(
      h("div", { class: "dept-top" }, h("button", { class: "btn small", type: "button", "data-act": "back", onclick: tryClose }, backArrow(), t("back")),
        h("h3", null, isNew ? (o.newTitle || o.addLabel || t("le_add")) : o.title(cur))),
      h("div", { class: "add-form le-form" }, o.fields.map((f) => fieldBox(f, inputs[f.key]))),
      o.extra ? h("div", { class: "le-extra" }, o.extra(inputs, isNew ? null : cur)) : null,
      err,
      h("div", { class: "row dept-save le-save" },
        can === true ? h("button", { class: "btn danger", type: "button", "data-act": "delete", onclick: async () => {
          if ((await confirm(o.deleteQ ? o.deleteQ(cur) : t("delete") + "?", { danger: true, okText: t("delete") })) !== true) return;
          if (await commit(list.filter((_, j) => j !== i), { op: "delete", item: cur }, t("le_deleted"))) close();
        } }, t("delete")) : typeof can === "string" ? h("span", { class: "sub le-nodel" }, can) : null,
        h("span", { class: "grow" }),
        h("button", { class: "btn", type: "button", onclick: tryClose }, t("cancel")),
        h("button", { class: "btn primary", type: "button", "data-act": "save", onclick: async () => {
          err.textContent = "";
          const item = read();
          const miss = o.fields.find((f) => f.req && (item[f.key] === "" || item[f.key] == null));
          if (miss) { err.textContent = t("required") + ": " + miss.label; inputs[miss.key].focus(); return; }
          const bad = o.check && o.check(item, list, isNew ? null : cur);
          if (bad) { err.textContent = bad; return; }
          const next = isNew ? [...list, item] : list.map((x, j) => (j === i ? item : x));
          if (await commit(next, { op: isNew ? "add" : "edit", item, prev: isNew ? null : cur })) close();
        } }, t("save"))));
    listBox.hidden = true; editBox.hidden = false;
    open.add(me); watch();
    (editBox.querySelector(".le-form input:not([type=checkbox]), .le-form select") || editBox.querySelector("button"))?.focus();
  }

  drawTable();
  listBox.append(...[addForm, newBtn ? h("div", { class: "row le-top" }, newBtn) : null, tableBox].filter(Boolean));
  return { el: h("div", { class: "le" }, listBox, editBox), set: (items) => { list = [...items]; drawTable(); }, value: () => list };
}
