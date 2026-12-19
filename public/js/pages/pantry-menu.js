// Pantry › Menu tab (Admin and HR) — drawn under the pantry page's tabs (#/pantry?tab=menu; #/pantry/menu opens it): each item's picture (or an icon), names in Arabic and English, kind (drink / food / task),
// its types (one per line: "English | عربي"), whether sugar and milk are asked, its place in the list, on the menu or not.
import { api } from "../api.js";
import { t } from "../i18n.js";
import { h, toast, errText, field, select, dmy, todayIso } from "../ui.js";
import { nm } from "../i18n.js";
import { saveXlsx } from "../xlsx-out.js";
import { pdfPreview } from "../pdf-preview.js";
import { letterPage, logoData, makePdf } from "../att-pdf.js";
import { icon, placesEditor } from "../pantry.js";
import { render as rerender } from "../app.js";

// the old address: the Menu tab of the pantry page
export async function render(el, _p, { me }) {
  if (!["hr", "admin"].includes(me.user.role)) throw { status: 403 };
  location.replace(`${location.pathname}${location.search}#/pantry?tab=menu`);
}

export async function menuEditor(el) {
  const { items, places } = await api.get("/api/pantry/menu?all=1");
  const typesText = (ts) => (ts || []).map((x) => [x.en, x.ar].filter(Boolean).join(" | ")).join("\n");
  const parseTypes = (s) => s.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const [en, ar] = l.split("|").map((x) => x.trim()); return { en: en || "", ar: ar || en || "" }; });
  function editor(it) {
    const f = { name_ar: h("input", { value: it.name_ar || "", dir: "rtl" }), name_en: h("input", { value: it.name_en || "", dir: "ltr" }), icon: h("input", { value: it.icon || "", maxlength: 8, style: { width: "80px" } }),
      kind: select("kind", ["drink", "food", "task"].map((k) => [k, t("pt_kind_" + k)]), it.kind || "drink"), types: h("textarea", { rows: 4, dir: "auto" }),
      sugar: h("input", { type: "checkbox", checked: !!it.sugar }), milk: h("input", { type: "checkbox", checked: !!it.milk }), active: h("input", { type: "checkbox", checked: it.id ? !!it.active : true }),
      sort: h("input", { type: "number", value: it.sort ?? "", style: { width: "80px" } }) };
    f.types.value = typesText(it.types);
    const body = () => ({ name_ar: f.name_ar.value, name_en: f.name_en.value, icon: f.icon.value, kind: f.kind.value, types: parseTypes(f.types.value), sugar: f.sugar.checked, milk: f.milk.checked, active: f.active.checked, sort: Number(f.sort.value) || 0 });
    const photo = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true, onchange: async (e) => {
      const file = e.target.files[0]; if (!file || !it.id) return;
      try { await api.upload(`/api/pantry/menu/${it.id}/photo?name=${encodeURIComponent(file.name)}`, file); toast(t("saved")); rerender(); } catch (er) { toast(errText(er), "bad"); }
    } });
    return h("section", { class: `card pt-edit${it.id && !it.active ? " off" : ""}` },
      h("div", { class: "row", style: { gap: "12px", alignItems: "center" } }, icon(it, 56),
        it.id ? h("label", { class: "btn small" }, "📷 ", t("pt_photo"), photo) : null, h("b", { class: "grow" }, it.id ? `${it.name_en || ""} · ${it.name_ar || ""}` : t("pt_add_item"))),
      h("div", { class: "fields" }, field(t("oc_name_ar"), f.name_ar), field(t("oc_name_en"), f.name_en), field(t("pt_icon"), f.icon), field(t("pt_kind"), f.kind), field(t("pt_order_n"), f.sort),
        field(t("pt_types"), f.types, { full: true })),
      h("div", { class: "row", style: { gap: "18px", flexWrap: "wrap" } }, h("label", { class: "row", style: { gap: "6px" } }, f.sugar, t("pt_sugar")), h("label", { class: "row", style: { gap: "6px" } }, f.milk, t("pt_milk")),
        h("label", { class: "row", style: { gap: "6px" } }, f.active, t("pt_on_menu")),
        h("span", { class: "grow" }), h("button", { class: "btn primary", type: "button", onclick: async () => {
          try { if (it.id) await api.put(`/api/pantry/menu/${it.id}`, body()); else await api.post("/api/pantry/menu", body()); toast(t("saved")); rerender(); } catch (er) { toast(errText(er), "bad"); }
        } }, t("save"))));
  }
  el.append(placesEditor(places, () => rerender()), ...items.map(editor), editor({}));
}

// Excel / PDF of the menu: one line per item, in the menu's order
async function menuRows() {
  const { items } = await api.get("/api/pantry/menu?all=1");
  const yes = (b) => (b ? "✓" : "—");
  return [[t("pt_order_n"), t("oc_name_ar"), t("oc_name_en"), t("pt_kind"), t("pt_types"), t("pt_sugar"), t("pt_milk"), t("pt_on_menu")],
    ...items.map((it) => [it.sort ?? "", it.name_ar || "", it.name_en || "", t("pt_kind_" + (it.kind || "drink")), (it.types || []).map((x) => nm({ name_ar: x.ar, name_en: x.en })).join("، "), yes(it.sugar), yes(it.milk), yes(it.active)])];
}
export async function menuXlsx() {
  try { await saveXlsx([{ name: t("pt_menu_edit").slice(0, 30), rows: await menuRows() }], `nama-hospitality-menu-${todayIso()}.xlsx`); } catch (e) { toast(errText(e), "bad"); }
}
export function menuPdf(me) {
  pdfPreview({ title: t("pt_menu_edit"), make: async (onStep) => {
    const [hd, ...body] = await menuRows(), logo = await logoData();
    const head = { title: t("pt_menu_edit"), period: dmy(todayIso()), range: "", generated: new Date().toISOString(), by: nm(me.employee) || me.user.username, note: t("pdf_confidential") };
    const css = h("style", null, ".pm td,.pm th{font-size:10px;padding:3px 6px;border-bottom:1px solid #e3e8e6;text-align:start;vertical-align:top}.pm thead th{background:#eef3f2;color:#154540}.pm{width:100%;border-collapse:collapse}");
    return makePdf([letterPage(head, logo, [css, h("table", { class: "pm" }, h("thead", null, h("tr", null, hd.map((c) => h("th", null, c)))), h("tbody", null, body.map((r) => h("tr", null, r.map((c) => h("td", null, String(c)))))))])], `nama-hospitality-menu-${todayIso()}.pdf`, onStep);
  } });
}
