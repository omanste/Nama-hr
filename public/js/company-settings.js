// Settings › Companies (الشركات): one profile per company — the details a contract is generated with (order §7A).
// System Admin edits (every change is logged old → new on the server). Each letterhead / footer detail has a
// "Show in contract" tick: an unticked or empty detail leaves the letterhead completely, its label and separator too, in
// both languages — the live preview below the form shows it while ticking and typing. The ticks only shape the
// letterhead and footer; the legal text of the contract always uses the values. A locked contract keeps the values it
// was signed with; drafts follow these settings. The stamp is uploaded here (Admin, with a reason) and only ever shown as
// a smaller watermarked preview; it is never downloadable.
import { api } from "./api.js";
import { t, nm } from "./i18n.js";
import { h, field, select, toast, errText, confirm } from "./ui.js";
import { render as rerender } from "./app.js";
import { backArrow } from "./list-editor.js";
import { phoneText } from "./phone.js";
import { splitPhone } from "./dialcodes.js";

const BI = [["name", "cs_name"], ["legal_name", "cs_legal_name"], ["registered_address", "cs_registered_address"], ["contract_place", "cs_contract_place"], ["office_address", "cs_office_address"]];
const ONE = [["cr", "cs_cr"], ["po_box", "cs_po_box"], ["postal_code", "cs_postal_code"], ["phone", "cs_phone"], ["email", "cs_email"], ["website", "cs_website"]];

/** The letterhead line in one language: only ticked, filled details, each with its label, joined by " · " (as the server). */
export function letterheadLine(co, list, lang) {
  const parts = [];
  for (const d of list) {
    if (!(co.show || {})[d.key]) continue;
    const raw = String((d.bi ? co[`${d.key}_${lang}`] || co[`${d.key}_${lang === "ar" ? "en" : "ar"}`] : co[d.key]) || "").trim();
    const tel = raw.replace(/[^\d+]/g, "").replace(/^00/, "+"), v = d.key === "phone" && splitPhone(tel) ? phoneText(tel) : raw;
    // in the Arabic line a number, e-mail or website keeps its left-to-right order (+968 8000 8555, not 8555 8000 968+)
    if (v) parts.push(`${lang === "ar" ? d.ar : d.en}: ${lang === "ar" && !d.bi ? `\u2066${v}\u2069` : v}`);
  }
  return parts.join(" · ");
}

// a card with changes not saved yet is marked like the other Settings cards (the tab asks before leaving)
function markDirty(card) {
  const mark = () => { if (!card.classList.contains("dirty")) { card.classList.add("dirty"); card.querySelector("h2")?.append(h("span", { class: "badge b-pending st-dirty" }, t("st_unsaved"))); } };
  card.addEventListener("input", mark);
  card.addEventListener("change", (e) => { if (e.target.type !== "file") mark(); });
}

export function companiesTab() {
  const box = h("div", { class: "cs-wrap" }, h("section", { class: "card", "data-own-save": "" }, h("p", { class: "sub" }, t("loading"))));
  (async () => {
    try {
      const [data, emps] = await Promise.all([api.get("/api/company-profiles"), api.get("/api/employees?status=active")]);
      draw(box, data, emps.items || []);
    } catch (e) { box.replaceChildren(h("div", { class: "note bad" }, errText(e))); }
  })();
  return box;
}

function draw(box, data, emps) {
  const saved = data.items.map((x) => ({ ...x }));
  const people = [["", t("cs_pick_person")], ...emps.map((e) => [e.id, `${nm(e)} (${e.emp_no})`])];
  const list = data.letterhead;
  const isAdmin = !!data.admin;
  // what goes to the server: the saved companies, with this card's edits in its place
  const save = async (i, item) => {
    const items = saved.map((x, j) => (j === i ? item : x));
    if (i >= saved.length) items.push(item);
    try { await api.put("/api/company-profiles", { items }); toast(t("saved")); rerender(); }
    catch (e) { toast(errText(e), "bad"); }
  };
  const remove = async (i) => {
    if (!(await confirm(t("cs_remove_q", { n: saved[i].name_ar || saved[i].name_en || saved[i].key }), { danger: true, okText: t("delete") }))) return;
    try { await api.put("/api/company-profiles", { items: saved.filter((_, j) => j !== i) }); toast(t("saved")); rerender(); }
    catch (e) { toast(errText(e), "bad"); }
  };
  // the PRO tracker's companies no profile is linked to yet (for a profile saved before the link existed)
  const free = (data.tracker || []).filter((r) => !saved.some((c) => c.company_id === r.id));
  // a tracker company is never removed here (archive it in Document tracker › Companies); only an unlinked profile
  // the list: one row per company (read-only); ✏️ opens its page (Back at the top, the form, Save; Remove inside it)
  const listBox = h("div"), editBox = h("div", { class: "le-edit", hidden: true });
  const openPage = (card) => {
    editBox.replaceChildren(h("div", { class: "dept-top" }, h("button", { class: "btn small", type: "button", "data-act": "back", onclick: async () => {
      if (card.classList.contains("dirty") && !(await confirm(t("unsaved_leave_q"), { okText: t("unsaved_leave_ok"), danger: true }))) return;
      editBox.hidden = true; listBox.hidden = false; editBox.replaceChildren();
    } }, backArrow(), t("back"))), card);
    listBox.hidden = true; editBox.hidden = false;
    card.querySelector("input:not([disabled])")?.focus();
  };
  const cardOf = (i) => companyCard({ co: saved[i], i, isNew: false, list, people, isAdmin, save, free, remove: !saved[i].linked && saved.length > 1 ? remove : null });
  const table = h("div", { class: "table-wrap cs-table" }, h("table", null,
    h("thead", null, h("tr", null, [t("cs_name") + " · " + t("cs_ar"), t("cs_name") + " · " + t("cs_en"), t("cs_cr"), t("cs_phone"), t("cs_email"), t("rc_c_status"), ""].map((x) => h("th", null, x)))),
    h("tbody", null, saved.map((co, i) => h("tr", { "data-company": co.key },
      h("td", { dir: "rtl" }, h("b", null, co.name_ar || "—")), h("td", { dir: "ltr" }, co.name_en || "—"),
      h("td", { class: "num" }, h("bdi", { dir: "ltr" }, co.cr || "—")), h("td", { class: "num" }, h("bdi", { dir: "ltr" }, co.phone || "—")), h("td", null, h("bdi", { dir: "ltr" }, co.email || "—")),
      h("td", null, co.archived ? h("span", { class: "badge b-cancelled" }, t("cs_archived_short")) : !co.linked ? h("span", { class: "badge b-rejected" }, t("cs_unlinked_short")) : h("span", { class: "badge b-approved" }, t("active"))),
      h("td", { class: "dept-act" }, h("button", { class: "btn small", type: "button", "data-act": "edit", title: t("edit"), "aria-label": `${t("edit")}: ${co.name_ar || co.name_en || co.key}`, onclick: () => openPage(cardOf(i)) }, "✏️")))))));
  const addBtn = isAdmin ? h("button", { class: "btn primary", type: "button", "data-act": "le-new", onclick: () => {
    const blank = { new: true, show: Object.fromEntries(list.map((d) => [d.key, d.default])), ceo_title_ar: saved[0]?.ceo_title_ar || "", ceo_title_en: saved[0]?.ceo_title_en || "",
      chairman_title_ar: saved[0]?.chairman_title_ar || "", chairman_title_en: saved[0]?.chairman_title_en || "" };
    openPage(companyCard({ co: blank, i: saved.length, isNew: true, list, people, isAdmin, save, free: [], remove: null }));
  } }, "＋ ", t("cs_add")) : null;
  listBox.append(h("section", { class: "card", id: "companies", "data-own-save": "", "data-export": "nama-companies" },
    h("div", { class: "dept-top" }, h("h2", null, "🏛️ ", t("cs_list_title")), addBtn),
    h("p", { class: "sub cs-shared" }, t("cs_shared_list"), " ", h("a", { href: "#/doc-tracker?tab=company" }, t("cs_open_tracker"))),
    table));
  box.replaceChildren(
    h("div", { class: "note cs-note" }, h("b", null, t("cs_ticks_title")), h("div", null, t("cs_ticks_note")), h("div", null, t("cs_locked_note"))),
    listBox, editBox);
}

function companyCard({ co, i, isNew, list, people, isAdmin, save, free, remove }) {
  const item = JSON.parse(JSON.stringify(co));
  item.show = { ...Object.fromEntries(list.map((d) => [d.key, d.default])), ...(item.show || {}) };
  const ro = !isAdmin;
  const inp = (k, attrs = {}) => {
    const el = h("input", { name: k, value: item[k] || "", disabled: ro, dir: k.endsWith("_ar") ? "rtl" : k.endsWith("_en") || ["cr", "po_box", "postal_code", "phone", "email", "website"].includes(k) ? "ltr" : "auto", ...attrs,
      oninput: () => { item[k] = el.value; preview(); } });
    return el;
  };
  // "Show in contract" next to a letterhead detail
  const tick = (k) => {
    const d = list.find((x) => x.key === k);
    if (!d) return null;
    const box = h("input", { type: "checkbox", name: `show_${k}`, checked: !!item.show[k], disabled: ro, class: "cs-tick-box", onchange: () => { item.show[k] = box.checked; preview(); } });
    return h("label", { class: "cs-tick" }, box, h("span", null, t("cs_show")));
  };
  const pair = (k, label) => h("div", { class: "cs-pair" },
    h("div", { class: "cs-pair-head" }, h("b", null, t(label)), tick(k)),
    h("div", { class: "fields" }, field(t("cs_ar"), inp(`${k}_ar`)), field(t("cs_en"), inp(`${k}_en`))));
  const one = (k, label) => h("div", { class: "cs-one" }, field(t(label), inp(k, k === "email" ? { type: "email" } : k === "phone" ? { type: "tel" } : {})), tick(k));

  const lhAr = h("p", { class: "cs-lh", dir: "rtl", lang: "ar" }), lhEn = h("p", { class: "cs-lh", dir: "ltr", lang: "en" });
  function preview() {
    const ar = letterheadLine(item, list, "ar"), en = letterheadLine(item, list, "en");
    lhAr.replaceChildren(h("b", null, item.name_ar || item.name_en || "—"), h("br"), ar || h("span", { class: "sub" }, t("cs_lh_empty")));
    lhEn.replaceChildren(h("b", null, item.name_en || item.name_ar || "—"), h("br"), en || h("span", { class: "sub" }, t("cs_lh_empty")));
  }
  preview();

  // signatories: the Chairman and the CEO, from the staff list, with their titles
  const signer = (r) => {
    const sel = select(`${r}_employee_id`, people, item[`${r}_employee_id`] || "", { disabled: ro, onchange: () => { item[`${r}_employee_id`] = sel.value ? Number(sel.value) : null; } });
    return h("div", { class: "cs-pair" }, h("div", { class: "cs-pair-head" }, h("b", null, t(r === "ceo" ? "cs_ceo" : "cs_chairman"))),
      h("div", { class: "fields" }, field(t("cs_person"), sel), field(t("cs_title_ar"), inp(`${r}_title_ar`)), field(t("cs_title_en"), inp(`${r}_title_en`))));
  };

  // the logo and the stamp: their own uploads (Admin), once the company is saved
  const files = isNew ? h("p", { class: "sub" }, t("cs_save_first")) : filesBlock(item, isAdmin);

  // a profile saved before the link existed: Admin picks its company in the PRO tracker's list
  const linkSel = !isNew && !item.linked ? select("company_id", [["", t("cs_pick_company")], ...free.map((r) => [r.id, `${nm(r)}${r.archived ? ` (${t("cs_archived_short")})` : ""}`])], "",
    { disabled: ro, onchange: () => { item.company_id = linkSel.value ? Number(linkSel.value) : null; } }) : null;
  const linkBox = linkSel ? h("div", { class: "note bad" }, h("div", null, t("cs_unlinked")), field(t("cs_link_to"), linkSel)) : null;
  const archivedNote = item.archived ? h("div", { class: "note" }, t("cs_archived_note")) : null;
  const err = h("div", { class: "form-error", role: "alert" });
  const card = h("section", { class: "card cs-card", "data-own-save": "", "data-company": item.key || "new" },
    h("h2", null, "🏛️ ", item.name_ar || item.name_en || (isNew ? t("cs_new") : t("cs_company")), item.key ? h("span", { class: "sub cs-key", dir: "ltr" }, ` · ${item.key}`) : null),
    archivedNote, linkBox,
    h("h3", null, t("cs_identity")),
    pair("name", "cs_name"), pair("legal_name", "cs_legal_name"),
    h("div", { class: "cs-ones" }, one("cr", "cs_cr")),
    h("h3", null, t("cs_addresses")),
    pair("registered_address", "cs_registered_address"), pair("contract_place", "cs_contract_place"), pair("office_address", "cs_office_address"),
    h("h3", null, t("cs_contact")),
    h("div", { class: "cs-ones" }, ...ONE.filter(([k]) => k !== "cr").map(([k, l]) => one(k, l))),
    h("h3", null, t("cs_letterhead_preview")),
    h("p", { class: "sub" }, t("cs_preview_hint")),
    h("div", { class: "cs-lh-box" }, lhAr, lhEn),
    h("h3", null, t("cs_signatories")),
    signer("chairman"), signer("ceo"),
    h("h3", null, t("cs_logo_stamp")), files,
    err,
    isAdmin ? h("div", { class: "row end", style: { marginTop: "12px", flexWrap: "wrap" } },
      remove ? h("button", { class: "btn danger", type: "button", onclick: () => remove(i) }, t("cs_remove")) : null,
      h("button", { class: "btn primary", type: "button", onclick: () => {
        err.textContent = "";
        if (!(item.name_ar || item.name_en)) { err.textContent = t("cs_name_needed"); return; }
        const out = {};
        for (const [k] of BI) { out[`${k}_ar`] = item[`${k}_ar`] || ""; out[`${k}_en`] = item[`${k}_en`] || ""; }
        for (const [k] of ONE) out[k] = item[k] || "";
        for (const r of ["ceo", "chairman"]) { out[`${r}_employee_id`] = item[`${r}_employee_id`] || null; out[`${r}_title_ar`] = item[`${r}_title_ar`] || ""; out[`${r}_title_en`] = item[`${r}_title_en`] || ""; }
        save(i, { ...out, key: item.key, company_id: item.company_id || null, ...(isNew ? { new: true } : {}), show: item.show });
      } }, t("save"))) : h("p", { class: "sub" }, t("cs_admin_only")));
  markDirty(card);
  return card;
}

function filesBlock(item, isAdmin) {
  const key = encodeURIComponent(item.key);
  const logoImg = h("img", { class: "cs-logo", alt: t("cs_logo"), hidden: !item.has_logo, src: item.has_logo ? `/api/company-profiles/${key}/logo?ts=${Date.now()}` : "" });
  const pickPng = (onFile) => { const f = h("input", { type: "file", accept: "image/png", hidden: true, onchange: () => { if (f.files[0]) onFile(f.files[0]); f.value = ""; } }); f.click(); };
  const upLogo = () => pickPng(async (file) => {
    try { await api.upload(`/api/company-profiles/${key}/logo`, file); toast(t("cs_logo_saved")); logoImg.src = `/api/company-profiles/${key}/logo?ts=${Date.now()}`; logoImg.hidden = false; }
    catch (e) { toast(errText(e), "bad"); }
  });
  // the stamp: a reason is required, and its preview is a smaller, watermarked copy (each view is logged)
  const stampState = h("span", { class: `badge ${item.has_stamp ? "b-approved" : "b-pending"}` }, item.has_stamp ? t("cs_stamp_saved") : t("cs_no_stamp"));
  const stampBox = h("div", { class: "cs-stamp-box" });
  const showStamp = () => stampBox.replaceChildren(h("img", { class: "cs-stamp", alt: t("cs_stamp_preview"), src: `/api/company-profiles/${key}/stamp/preview?ts=${Date.now()}`,
    onerror: () => stampBox.replaceChildren(h("p", { class: "sub" }, t("cs_preview_failed"))) }), h("div", { class: "sub" }, t("cs_stamp_preview_hint")));
  const upStamp = () => pickPng(async (file) => {
    const reason = await confirm(t("cs_stamp_reason_q"), { input: t("cs_stamp_reason"), required: true });
    if (!reason) return;
    try {
      await api.upload(`/api/company-profiles/${key}/stamp?reason=${encodeURIComponent(reason)}`, file);
      toast(t("cs_stamp_uploaded")); item.has_stamp = true; stampState.className = "badge b-approved"; stampState.textContent = t("cs_stamp_saved"); showStamp();
    } catch (e) { toast(errText(e), "bad"); }
  });
  return h("div", { class: "cs-files" },
    h("div", { class: "cs-file" }, h("b", null, t("cs_logo")), h("p", { class: "sub" }, t("cs_logo_hint")), logoImg,
      isAdmin ? h("button", { class: "btn small", type: "button", onclick: upLogo }, "⬆ ", t(item.has_logo ? "cs_replace" : "cs_upload")) : null),
    h("div", { class: "cs-file" }, h("b", null, t("cs_stamp")), " ", stampState, h("p", { class: "sub" }, t("cs_stamp_hint")),
      h("div", { class: "row", style: { gap: "8px", flexWrap: "wrap" } },
        isAdmin ? h("button", { class: "btn small", type: "button", onclick: upStamp }, "⬆ ", t(item.has_stamp ? "cs_replace" : "cs_upload")) : null,
        item.has_stamp ? h("button", { class: "btn small", type: "button", onclick: showStamp }, "👁 ", t("cs_stamp_preview")) : null),
      stampBox));
}
