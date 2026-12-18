// Ordering from the pantry (the ☕ button in the header, on every page): the menu with pictures, each item's options
// (type, quantity, sugar, milk, a note — a task says what is needed), the place (from the last order or the department),
// "for a meeting / guests" with the number of people. Then "My orders" with the live status (it refreshes on its own):
// New → Accepted → On the way → Delivered (or Cancelled / Not available), cancel while New, a 1–5 rating after delivery.
import { api } from "./api.js";
import { t, getLang, nm } from "./i18n.js";
import { h, toast, errText, confirm, num } from "./ui.js";

export const L2 = (o, base = "name") => (getLang() === "en" ? o[`${base}_en`] || o[`${base}_ar`] : o[`${base}_ar`] || o[`${base}_en`]) || "";
const typeName = (x) => (getLang() === "en" ? x.en || x.ar : x.ar || x.en);
export const STATUS_CLASS = { new: "b-pending", accepted: "b-on_leave", on_way: "b-on_leave", delivered: "b-approved", cancelled: "b-cancelled", unavailable: "b-rejected" };
export const statusBadge = (s) => h("span", { class: `badge ${STATUS_CLASS[s] || ""}` }, t("ps_" + s));
const clock = (iso) => (iso ? new Intl.DateTimeFormat(getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Muscat" }).format(new Date(iso)) : "");
export const timeOf = clock;
/** "2× Coffee (Turkish coffee) · sugar little · milk — hot" */
/** An order's place in the reader's language (a place from the list), else as it was written. */
export const placeText = (o) => (getLang() === "ar" ? o.place_ar || o.place : o.place_en || o.place) || "";
export function lineText(i) {
  const bits = [`${i.qty > 1 ? `${num(i.qty)}× ` : ""}${L2(i)}${i.variant ? ` (${getLang() === "ar" ? i.variant_ar || i.variant : i.variant})` : ""}`];
  if (i.sugar) bits.push(`${t("pt_sugar")}: ${t("pt_sugar_" + i.sugar)}`);
  if (i.milk) bits.push(t("pt_milk"));
  return bits.join(" · ") + (i.note ? ` — ${i.note}` : "");
}
export const icon = (it, size = 44) => (it.photo_file_id
  ? h("img", { class: "pt-pic", src: `/api/files/${it.photo_file_id}?w=192`, alt: "", width: size, height: size, style: { width: `${size}px`, height: `${size}px` } })
  : h("span", { class: "pt-emoji", style: { fontSize: `${Math.round(size * 0.7)}px` }, "aria-hidden": "true" }, it.icon || "☕"));
/** The steps with their times: New 9:02 → Accepted 9:03 → On the way 9:07 → Delivered 9:10. */
export function steps(o) {
  const S = [["new", o.created_at], ["accepted", o.accepted_at], ["on_way", o.on_way_at], ["delivered", o.delivered_at]];
  if (o.status === "cancelled") S.splice(1, 3, ["cancelled", o.cancelled_at]);
  if (o.status === "unavailable") S.splice(S.findIndex(([, at]) => !at) >= 1 ? S.findIndex(([, at]) => !at) : 1, 9, ["unavailable", o.unavailable_at]);
  return h("ol", { class: "pt-steps" }, S.map(([k, at]) => h("li", { class: at ? "done" : "" }, h("b", null, t("ps_" + k)), at ? h("small", null, clock(at)) : null)));
}

/** My orders, newest first, refreshing on their own while shown. Returns { el, refresh, stop }. */
export function myOrders({ table = false } = {}) {
  const el = h("div", { class: "pt-mine" });
  let timer = null;
  async function refresh() {
    if (!el.isConnected && timer) { stop(); return; }
    try {
      const { items } = await api.get("/api/pantry/my");
      el.replaceChildren(...(!items.length ? [h("p", { class: "muted" }, t("pt_no_orders"))] : table ? [mineTable(items)] : items.map(card)));
    } catch { /* the next refresh tries again */ }
  }
  function card(o) {
    const taker = nm({ name_ar: o.taker_ar, name_en: o.taker_en }) || o.taker_username;
    return h("div", { class: "card pt-card" },
      h("div", { class: "card-head" }, h("b", null, clock(o.created_at), " · ", placeText(o)), statusBadge(o.status)),
      h("ul", { class: "pt-lines" }, o.items.map((i) => h("li", null, lineText(i)))),
      o.for_meeting ? h("div", { class: "sub" }, "👥 ", t("pt_guests", { n: num(o.guests || 0) })) : null,
      steps(o),
      taker && o.status !== "new" ? h("div", { class: "sub" }, t("pt_taken_by", { name: taker })) : null,
      o.status === "unavailable" && o.unavailable_reason ? h("div", { class: "note bad" }, "⚠️ ", o.unavailable_reason) : null,
      h("div", { class: "row end" },
        o.status === "new" ? h("button", { class: "btn small danger", type: "button", onclick: async () => {
          if (!(await confirm(t("pt_cancel_q"), { danger: true, okText: t("pt_cancel") }))) return;
          try { await api.post(`/api/pantry/orders/${o.id}/cancel`); refresh(); } catch (e) { toast(errText(e), "bad"); refresh(); }
        } }, t("pt_cancel")) : null,
        o.status === "delivered" ? stars(o) : null));
  }
  // the #/pantry page on a computer: one line per order (phones: the table's cards); the steps and any reason in the row's tooltip
  function mineTable(items) {
    const stepText = (o) => [["new", o.created_at], ["accepted", o.accepted_at], ["on_way", o.on_way_at], ["delivered", o.delivered_at], ["cancelled", o.cancelled_at], ["unavailable", o.unavailable_at]]
      .filter(([, at]) => at).map(([k, at]) => `${t("ps_" + k)} ${clock(at)}`).join(" → ");
    return h("div", { class: "table-wrap pt-mine-table" }, h("table", null,
      h("thead", null, h("tr", null, [t("pt_ordered_at"), t("pt_order_col"), t("pt_place"), t("pt_by"), t("pt_status"), t("ct_actions")].map((x) => h("th", null, x)))),
      h("tbody", null, items.map((o) => {
        const taker = nm({ name_ar: o.taker_ar, name_en: o.taker_en }) || o.taker_username;
        return h("tr", { title: [stepText(o), o.status === "unavailable" ? o.unavailable_reason : null].filter(Boolean).join("\n") },
          h("td", null, clock(o.created_at)),
          h("td", { title: o.items.map(lineText).join("\n") }, o.items.map(lineText).join(getLang() === "ar" ? "، " : ", ")),
          h("td", null, [placeText(o), o.for_meeting ? `👥 ${num(o.guests || 0)}` : null].filter(Boolean).join(" · ") || "—"),
          h("td", null, (o.status !== "new" && taker) || "—"),
          h("td", null, statusBadge(o.status)),
          h("td", null, h("div", { class: "lt-actions" },
            o.status === "new" ? h("button", { class: "btn small danger", type: "button", onclick: async () => {
              if (!(await confirm(t("pt_cancel_q"), { danger: true, okText: t("pt_cancel") }))) return;
              try { await api.post(`/api/pantry/orders/${o.id}/cancel`); refresh(); } catch (e) { toast(errText(e), "bad"); refresh(); }
            } }, t("pt_cancel")) : o.status === "delivered" ? stars(o) : h("span", { class: "muted" }, "—"))));
      }))));
  }
  function stars(o) {
    if (o.rating) return h("span", { class: "pt-stars", title: t("pt_rating") }, "★".repeat(o.rating) + "☆".repeat(5 - o.rating));
    return h("span", { class: "pt-stars pick", "aria-label": t("pt_rate") }, h("small", null, t("pt_rate"), " "), [1, 2, 3, 4, 5].map((n) => h("button", { type: "button", class: "star", "aria-label": `${n}`, onclick: async () => {
      try { await api.post(`/api/pantry/orders/${o.id}/rate`, { stars: n }); toast(t("pt_rated")); refresh(); } catch (e) { toast(errText(e), "bad"); }
    } }, "☆")));
  }
  const stop = () => { clearInterval(timer); timer = null; };
  refresh(); timer = setInterval(refresh, 8000);
  return { el, refresh, stop };
}

/** HR and Admin: the delivery places staff choose from ("Other place…" stays for anywhere not listed) — on the Pantry menu
 * page and from the order window. onSaved(places) runs after a save. */
export function placesEditor(places, onSaved) {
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
        try { const r = await api.put("/api/pantry/places", { places: rows.filter((r) => (r.ar || "").trim() || (r.en || "").trim()) }); toast(t("saved")); onSaved(r.places); } catch (er) { toast(errText(er), "bad"); }
      } }, t("save"))));
}

/** The order window. */
export async function openOrder() {
  document.querySelectorAll("dialog.pt-dlg").forEach((d) => d.close());
  const menu = await api.get("/api/pantry/menu").catch((e) => { toast(errText(e), "bad"); return null; });
  if (!menu) return;
  const cart = [];
  // where to: a place from HR's list (in the reader's language), or "Other place…" written in; it starts at the last
  // order's place, else the person's department. HR and Admin can edit the list from here.
  const place = h("input", { value: menu.place_id ? "" : menu.place || "", maxlength: 120, "aria-label": t("pt_place_other"), placeholder: t("pt_place_other_hint") });
  const placeSel = h("select", { "aria-label": t("pt_place") });
  const pName = (p) => (getLang() === "ar" ? p.ar || p.en : p.en || p.ar);
  const sync = () => { place.hidden = placeSel.hidden || placeSel.value !== ""; };
  function fillPlaces(keep) {
    const places = menu.places || [];
    placeSel.replaceChildren(...places.map((p) => h("option", { value: p.id }, pName(p))), h("option", { value: "" }, t("pt_place_other")));
    placeSel.hidden = !places.length;
    const want = keep !== undefined ? keep : menu.place_id || (menu.place ? "" : places[0] && places[0].id) || "";
    placeSel.value = places.some((p) => p.id === want) ? want : places.length && !place.value ? places[0].id : "";
    sync();
  }
  placeSel.addEventListener("change", () => { sync(); if (!place.hidden) place.focus(); });
  fillPlaces();
  const editPlaces = menu.canEdit ? h("button", { type: "button", class: "btn small", onclick: () => {
    const d = h("dialog", { class: "dialog wide" }, h("div", { class: "viewer-head" }, h("span", { style: { flex: 1 } }), h("button", { class: "btn small", type: "button", "aria-label": t("close"), onclick: () => d.close() }, "✕")),
      placesEditor(menu.places || [], (saved) => { const keep = placeSel.value; menu.places = saved; fillPlaces(keep); d.close(); }));
    d.addEventListener("close", () => d.remove()); document.body.append(d); d.showModal();
  } }, "✏️ ", t("pt_places_edit")) : null;
  const meeting = h("input", { type: "checkbox" }), people = h("input", { type: "number", min: 1, max: 200, value: 2, inputmode: "numeric", hidden: true, "aria-label": t("pt_people"), style: { width: "90px" } });
  meeting.addEventListener("change", () => { people.hidden = !meeting.checked; });
  const cartBox = h("div", { class: "pt-cart" }), config = h("div", { class: "pt-config" });
  const drawCart = () => cartBox.replaceChildren(h("h3", null, t("pt_cart")), cart.length ? h("ul", { class: "pt-lines" }, cart.map((c, i) => h("li", null, h("span", { class: "grow" }, lineText({ ...c, name_ar: c.it.name_ar, name_en: c.it.name_en, variant: c.variantName })),
    h("button", { type: "button", class: "btn small", "aria-label": t("delete"), onclick: () => { cart.splice(i, 1); drawCart(); } }, "✕")))) : h("p", { class: "muted" }, t("pt_cart_empty")));
  // one item's options
  function pick(it) {
    let qty = 1, sugar = "normal";
    const qtyOut = h("b", { class: "pt-qty" }, "1");
    const step = (d) => { qty = Math.min(50, Math.max(1, qty + d)); qtyOut.textContent = num(qty); };
    const types = it.types || [];
    const typeSel = types.length ? h("select", { "aria-label": t("pt_type") }, types.map((x, i) => h("option", { value: i }, typeName(x)))) : null;
    const sugarBox = it.sugar ? h("div", { class: "seg pt-sugar", role: "radiogroup", "aria-label": t("pt_sugar") }, ["none", "little", "normal", "extra"].map((k) =>
      h("button", { type: "button", class: `btn small${k === sugar ? " on" : ""}`, onclick: (e) => { sugar = k; e.currentTarget.parentElement.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.currentTarget)); } }, t("pt_sugar_" + k)))) : null;
    const milk = it.milk ? h("input", { type: "checkbox" }) : null;
    const note = h(it.kind === "task" ? "textarea" : "input", { rows: 2, maxlength: 300, placeholder: it.kind === "task" ? t("pt_task_what") : t("pt_note"), "aria-label": t("pt_note") });
    config.replaceChildren(h("div", { class: "card pt-pick" },
      h("div", { class: "row", style: { alignItems: "center", gap: "10px" } }, icon(it, 40), h("b", { class: "grow" }, L2(it))),
      typeSel ? h("label", { class: "field" }, h("span", null, t("pt_type")), typeSel) : null,
      it.kind === "task" ? null : h("div", { class: "row pt-qtyrow" }, h("span", null, t("pt_qty")), h("button", { type: "button", class: "btn small", onclick: () => step(-1) }, "−"), qtyOut, h("button", { type: "button", class: "btn small", onclick: () => step(1) }, "+")),
      sugarBox ? h("div", null, h("span", { class: "sub" }, t("pt_sugar")), sugarBox) : null,
      milk ? h("label", { class: "row", style: { gap: "8px" } }, milk, t("pt_milk")) : null,
      note,
      h("div", { class: "row end" }, h("button", { type: "button", class: "btn", onclick: () => config.replaceChildren() }, t("cancel")),
        h("button", { type: "button", class: "btn primary", onclick: () => {
          if (it.kind === "task" && !note.value.trim()) { note.focus(); toast(t("pt_task_what"), "bad"); return; }
          const tp = typeSel ? types[Number(typeSel.value)] : null;
          cart.push({ it, item_id: it.id, qty, variant: tp ? (tp.en || tp.ar) : null, variantName: tp ? typeName(tp) : null, sugar: it.sugar ? sugar : null, milk: milk ? milk.checked : false, note: note.value.trim() });
          config.replaceChildren(); drawCart();
        } }, "＋ ", t("pt_add")))));
    (typeSel || note).focus();
  }
  const grid = h("div", { class: "pt-grid" }, menu.items.map((it) => h("button", { type: "button", class: "pt-tile", onclick: () => pick(it) }, icon(it, 52), h("span", null, L2(it)))));
  const mine = myOrders();
  const orderPane = h("div", { class: "pt-pane" }, grid, config, cartBox,
    h("div", { class: "field" }, h("div", { class: "row", style: { alignItems: "center", gap: "8px" } }, h("label", { class: "grow" }, t("pt_place")), editPlaces), h("div", { class: "pt-placebox" }, placeSel, place)),
    h("div", { class: "row", style: { gap: "10px", alignItems: "center" } }, h("label", { class: "row", style: { gap: "8px" } }, meeting, t("pt_meeting")), people),
    h("div", { class: "row end" }, h("button", { type: "button", class: "btn primary", onclick: send }, "☕ ", t("pt_send"))));
  const minePane = h("div", { class: "pt-pane", hidden: true }, mine.el);
  const tabs = h("div", { class: "seg" }, [["order", t("pt_menu")], ["mine", t("pt_my_orders")]].map(([k, l]) => h("button", { type: "button", class: `btn small${k === "order" ? " on" : ""}`, "data-k": k, onclick: () => show(k) }, l)));
  const show = (k) => { orderPane.hidden = k !== "order"; minePane.hidden = k !== "mine"; tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.k === k)); if (k === "mine") mine.refresh(); };
  async function send() {
    if (!cart.length) { toast(t("pt_cart_empty"), "bad"); return; }
    try {
      await api.post("/api/pantry/orders", { items: cart.map(({ it, variantName, ...c }) => c), ...(!placeSel.hidden && placeSel.value ? { place_id: placeSel.value } : { place: place.value.trim() }), for_meeting: meeting.checked, guests: meeting.checked ? Number(people.value) : null });
      toast(t("pt_sent")); cart.length = 0; drawCart(); show("mine");
    } catch (e) { toast(errText(e), "bad"); }
  }
  drawCart();
  const dlg = h("dialog", { class: "dialog wide pt-dlg", "aria-label": t("pt_order") },
    h("div", { class: "viewer-head" }, h("b", { style: { flex: 1 } }, "☕ ", t("pt_order")), h("button", { class: "btn small", type: "button", "aria-label": t("close"), onclick: () => dlg.close() }, "✕")),
    tabs, orderPane, minePane);
  dlg.addEventListener("close", () => { mine.stop(); dlg.remove(); });
  document.body.append(dlg); dlg.showModal();
}
