// Pantry › Menu (Admin and HR): each item's picture (or an icon), names in Arabic and English, kind (drink / food / task),
// its types (one per line: "English | عربي"), whether sugar and milk are asked, its place in the list, on the menu or not.
import { api } from "../api.js";
import { t } from "../i18n.js";
import { h, toast, errText, pageHead, field, select, backLink } from "../ui.js";
import { icon } from "../pantry.js";
import { render as rerender } from "../app.js";

export async function render(el, _p, { me }) {
  if (!["hr", "admin"].includes(me.user.role)) throw { status: 403 };
  const { items, places } = await api.get("/api/pantry/menu?all=1");
  // the delivery places staff choose from ("Other place" stays for anything not on the list)
  function placesCard() {
    const rows = places.map((p) => ({ ...p }));
    const list = h("div", { class: "pt-places" });
    const draw = () => list.replaceChildren(...(rows.length ? rows.map((r, i) => h("div", { class: "pt-placerow" },
      h("input", { value: r.ar || "", dir: "rtl", maxlength: 60, placeholder: t("pt_place_ar"), "aria-label": t("pt_place_ar"), oninput: (e) => { r.ar = e.target.value; } }),
      h("input", { value: r.en || "", dir: "ltr", maxlength: 60, placeholder: t("pt_place_en"), "aria-label": t("pt_place_en"), oninput: (e) => { r.en = e.target.value; } }),
      h("button", { type: "button", class: "btn small", disabled: i === 0, "aria-label": t("pt_up"), onclick: () => { [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]]; draw(); } }, "↑"),
      h("button", { type: "button", class: "btn small", disabled: i === rows.length - 1, "aria-label": t("pt_down"), onclick: () => { [rows[i + 1], rows[i]] = [rows[i], rows[i + 1]]; draw(); } }, "↓"),
      h("button", { type: "button", class: "btn small danger", "aria-label": t("delete"), onclick: () => { rows.splice(i, 1); draw(); } }, "✕"))) : [h("p", { class: "muted" }, t("pt_places_none"))]));
    draw();
    return h("section", { class: "card" }, h("h2", null, "📍 ", t("pt_places")), h("p", { class: "sub" }, t("pt_places_hint")), list,
      h("div", { class: "row", style: { gap: "10px", marginTop: "10px" } },
        h("button", { type: "button", class: "btn", onclick: () => { rows.push({ ar: "", en: "" }); draw(); list.lastChild.querySelector("input").focus(); } }, "＋ ", t("pt_place_add")),
        h("span", { class: "grow" }),
        h("button", { type: "button", class: "btn primary", onclick: async () => {
          try { await api.put("/api/pantry/places", { places: rows.filter((r) => (r.ar || "").trim() || (r.en || "").trim()) }); toast(t("saved")); rerender(); } catch (er) { toast(errText(er), "bad"); }
        } }, t("save"))));
  }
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
  el.append(backLink("#/pantry/reports"), pageHead(t("pt_menu_edit")), placesCard(), ...items.map(editor), editor({}));
}
