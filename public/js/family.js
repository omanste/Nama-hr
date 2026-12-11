// Family members (dependents) and their visas — the pieces the profile's Family tab, the family member's page and the HR
// list share: the list of cards, "Add family member", "Upload visa" with its review (the original beside what was read,
// each value ticked and editable), the photo crop, the visa status and the days-left colours.
// Only the employee, HR and Admin get here (the server refuses anyone else, including the files).
import { api } from "./api.js";
import { t, nm, getLang } from "./i18n.js";
import { h, select, field, dmy, toast, errText, confirm, empty, busy, viewFile, todayIso } from "./ui.js";
import { countryName, countryOptions, toCountryCode } from "./countries.js";
import { relationInput, relationText } from "./relation.js";

export const FAM_ACCEPT = "application/pdf,image/png,image/jpeg,image/webp";
/** Visa status: approved (not used yet) · used (resident) · expired · cancelled · renewed. */
export const VISA_STATES = ["approved", "used", "expired", "cancelled", "renewed"];
const STATE_CLASS = { approved: "b-pending", used: "b-approved", expired: "b-rejected", cancelled: "b-muted", renewed: "b-muted" };
export const statePill = (st) => (st ? h("span", { class: `badge ${STATE_CLASS[st] || ""}` }, t("fam_vs_" + st)) : h("span", { class: "muted" }, "—"));
/** Days left: red ≤ 7, orange ≤ 30, green otherwise (and red once past). */
export const daysClass = (d) => (d === null || d === undefined ? "" : d <= 7 ? "b-rejected" : d <= 30 ? "b-pending" : "b-approved");
export const daysPill = (d) => (d === null || d === undefined ? h("span", { class: "muted" }, "—")
  : h("span", { class: `badge ${daysClass(d)}` }, d < 0 ? t("fam_days_past", { n: -d }) : d === 0 ? t("fam_today") : t("in_days", { n: d })));
export const depName = (d) => (getLang() === "ar" ? d.name_ar || d.name_en : d.name_en || d.name_ar) || "—";
export const depPhoto = (d, size = 48) => d.photo_file_id
  ? h("img", { class: "avatar", src: `/api/files/${d.photo_file_id}?w=${size * 2 <= 96 ? 96 : 192}`, alt: "", width: size, height: size, loading: "lazy", style: { width: size + "px", height: size + "px" } })
  : h("span", { class: "avatar ph", style: { width: size + "px", height: size + "px", fontSize: Math.round(size / 2.4) + "px" }, "aria-hidden": "true" }, (depName(d) || "؟").charAt(0).toUpperCase());
export const visaType = (v) => (v ? [v.visa_type_code, getLang() === "ar" ? v.visa_type_ar || v.visa_type_en : v.visa_type_en || v.visa_type_ar].filter(Boolean).join(" · ") : "");
/** The family member's code (NAMA-105-F1), shown before the name wherever family members appear. */
export const codeTag = (code) => (code ? h("span", { class: "dep-code", dir: "ltr" }, code) : null);
/** Nearest expiry: green over 90 days, amber 31–90, red 30 or less (or expired). */
const TONE_CLASS = { green: "b-approved", amber: "b-pending", red: "b-rejected" };
export const nearestPill = (n) => (n ? h("span", { class: `badge ${TONE_CLASS[n.tone] || ""}` }, n.days < 0 ? t("fam_days_past", { n: -n.days }) : n.days === 0 ? t("fam_today") : t("in_days", { n: n.days }))
  : h("span", { class: "muted" }, t("fam_no_dates")));

/** The family tree at the top of the Family tab: the employee, and under them one card per family member (code, relationship,
 * photo, the nearest expiry). Tap a card to open that member. The cards wrap, and stack on a phone. */
export function familyTreeView(tree, rel) {
  const e = tree.employee;
  const empPhoto = e.photo_file_id ? h("img", { class: "avatar", src: `/api/files/${e.photo_file_id}?w=96`, alt: "", width: 48, height: 48, loading: "lazy" })
    : h("span", { class: "avatar ph", style: { width: "48px", height: "48px" }, "aria-hidden": "true" }, (nm(e) || "؟").charAt(0).toUpperCase());
  return h("section", { class: "card fam-tree", "aria-label": t("fam_tree") },
    h("div", { class: "card-head" }, h("h2", null, t("fam_tree"))),
    h("div", { class: "ft-root" }, h("div", { class: "ft-emp" }, empPhoto,
      h("div", null, h("span", { class: "dep-code", dir: "ltr" }, e.emp_no || "—"), h("b", { dir: "auto" }, nm(e)), h("div", { class: "sub" }, e.job_title || t("fam_the_employee"))))),
    tree.members.length ? h("div", { class: "ft-kids" }, tree.members.map((m) => h("a", { class: "ft-member" + (m.status !== "active" ? " fam-off" : ""), href: `#/family/${m.id}`, "data-code": m.code || "" },
      depPhoto(m, 44),
      h("div", { class: "grow" },
        codeTag(m.code),
        h("div", { class: "fam-name" }, h("b", { dir: "auto" }, depName(m))),
        h("div", { class: "sub" }, relationText(m.relation, rel), m.status !== "active" ? ` · ${t("fam_st_" + m.status)}` : ""),
        h("div", { class: "ft-exp" }, m.nearest ? h("span", { class: "sub" }, t("fam_near_" + m.nearest.what), " ", dmy(m.nearest.date)) : null, m.status === "active" ? nearestPill(m.nearest) : null))))) : null,
    h("p", { class: "sub" }, t("fam_tree_hint")));
}

/** "Verify visa ↗": the QR's address, opened only when tapped (never by itself). */
export const verifyLink = (qr) => (qr && /^https?:\/\//i.test(qr)
  ? h("a", { class: "btn small", href: qr, target: "_blank", rel: "noopener noreferrer" }, "🔎 ", t("fam_verify"), " ↗") : null);

/** The Family tab of a profile: one card per family member, "Add family member" and "Upload visa". */
export async function familyPanel(e, { onChange } = {}) {
  const box = h("div", { class: "fam-panel" }, h("div", { class: "loading" }, t("loading")));
  const load = async () => {
    try {
      const r = await api.get(`/api/employees/${e.id}/dependents`);
      const redraw = () => { load(); if (onChange) onChange(); };
      box.replaceChildren(...[
        // the family tree first (the employee, then each member with the nearest expiry)
        r.tree && r.tree.members.length ? familyTreeView(r.tree, r.relations) : null,
        h("section", { class: "card" },
          h("div", { class: "card-head" }, h("h2", null, t("pt_family")),
            h("div", { class: "row" },
              h("button", { class: "btn small", type: "button", onclick: () => addMemberDialog(e, r.relations, redraw) }, "➕ ", t("fam_add")),
              uploadVisaButton(e, redraw))),
          h("p", { class: "sub" }, t("fam_private")),
          r.items.length ? h("div", { class: "fam-list" }, r.items.map((d) => memberCard(d, r.relations))) : empty(t("fam_none")))].filter(Boolean));
    } catch (er) { box.replaceChildren(empty(errText(er))); }
  };
  await load();
  return box;
}

function memberCard(d, rel) {
  const v = d.visa;
  return h("a", { class: "card fam-card" + (d.status !== "active" ? " fam-off" : ""), href: `#/family/${d.id}` },
    depPhoto(d, 52),
    h("div", { class: "grow" },
      codeTag(d.code),
      h("div", { class: "fam-name" }, h("b", { dir: "auto" }, depName(d)), h("span", { class: "muted" }, " · ", relationText(d.relation, rel)),
        d.status !== "active" ? h("span", { class: "badge b-muted", style: { marginInlineStart: "6px" } }, t("fam_st_" + d.status)) : null),
      h("dl", { class: "facts fam-facts" },
        h("div", null, h("dt", null, t("fam_f_nationality")), h("dd", null, countryName(d.nationality, getLang()) || "—")),
        h("div", null, h("dt", null, t("fam_f_passport_expiry")), h("dd", null, dmy(d.passport_expiry))),
        h("div", null, h("dt", null, t("fam_visa")), h("dd", null, statePill(v && v.state))),
        h("div", null, h("dt", null, t("fam_f_residence_expiry")), h("dd", null, dmy(d.residence_expiry))))),
    h("div", { class: "fam-days" }, h("span", { class: "sub" }, t(d.key_what === "use_by" ? "fam_use_by_short" : "fam_expiry_short")), daysPill(d.days_left)));
}

// ---------- add / edit a family member by hand ----------
const DEP_TEXT = ["name_en", "name_ar", "passport_no", "civil_or_residence_no", "sponsor_name"];
const DEP_DATE = ["date_of_birth", "passport_expiry", "residence_expiry"];
export function depFields(d, rel) {
  const ar = getLang() === "ar";
  const inp = (k, attrs = {}) => h("input", { name: k, value: d[k] || "", dir: k === "name_ar" ? "rtl" : k === "name_en" ? "ltr" : "auto", ...attrs });
  return [
    field(t("fam_f_relation"), relationInput("relation", d.relation || "", rel, { required: true }), { req: true }),
    ...["name_en", "name_ar"].map((k) => field(t("fam_f_" + k), inp(k, { maxlength: 120 }))),
    field(t("fam_f_gender"), select("gender", [["", "—"], ["male", t("g_male")], ["female", t("g_female")]], d.gender || "")),
    field(t("fam_f_date_of_birth"), inp("date_of_birth", { type: "date" })),
    field(t("fam_f_nationality"), select("nationality", [["", "—"], ...countryOptions(ar ? "ar" : "en")], d.nationality || "")),
    field(t("fam_f_passport_no"), inp("passport_no", { maxlength: 15, dir: "ltr" })),
    field(t("fam_f_passport_expiry"), inp("passport_expiry", { type: "date" })),
    field(t("fam_f_civil_or_residence_no"), inp("civil_or_residence_no", { maxlength: 12, inputmode: "numeric", dir: "ltr" })),
    field(t("fam_f_residence_expiry"), inp("residence_expiry", { type: "date" })),
    field(t("fam_f_sponsor_type"), select("sponsor_type", [["", "—"], ["company", t("fam_sp_company")], ["employee", t("fam_sp_employee")]], d.sponsor_type || "")),
    field(t("fam_f_sponsor_name"), inp("sponsor_name", { maxlength: 200 })),
    field(t("fam_f_in_oman"), select("in_oman", [["0", t("no")], ["1", t("yes")]], d.in_oman ? "1" : "0")),
    field(t("fam_f_notes"), h("textarea", { name: "notes", rows: 2, maxlength: 1000, dir: "auto" }, d.notes || ""), { full: true }),
  ];
}
export function readDepForm(form) {
  const fd = new FormData(form), out = {};
  for (const k of ["relation", ...DEP_TEXT, ...DEP_DATE, "gender", "nationality", "sponsor_type", "notes"]) out[k] = String(fd.get(k) ?? "").trim();
  out.in_oman = fd.get("in_oman") === "1";
  return out;
}
/** A form in a pop-up; save() may throw a server error (shown under the field it names). */
export function formDialog(title, fields, save, { note, wide = true, okText = t("save") } = {}) {
  const err = h("div", { class: "form-error" });
  const form = h("form", { class: "form", onsubmit: async (ev) => {
    ev.preventDefault();
    if (!form.reportValidity()) return;
    try { await save(form); dlg.close(); toast(t("saved")); }
    catch (er) { err.textContent = er.field ? `${t(fieldKey(er.field))}: ${errText(er)}` : errText(er); }
  } }, h("h2", null, title), note ? h("p", { class: "sub" }, note) : null, h("div", { class: "fields" }, fields), err,
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, okText)));
  const dlg = h("dialog", { class: wide ? "dialog wide" : "dialog" }, form);
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
  return dlg;
}
const fieldKey = (f) => "fam_f_" + String(f).replace(/^visa\./, "");

function addMemberDialog(e, rel, done) {
  formDialog(t("fam_add"), depFields({}, rel), async (form) => {
    const r = await api.post(`/api/employees/${e.id}/dependents`, readDepForm(form));
    done(); location.hash = `#/family/${r.dependent.id}`;
  }, { note: t("fam_self_note") });
}

// ---------- upload the visa → review → save ----------
export function uploadVisaButton(e, done, { label = t("fam_upload_visa"), renewFor = null } = {}) {
  const pick = (attrs) => h("input", { type: "file", hidden: true, accept: FAM_ACCEPT, ...attrs, onchange: (ev) => { const f = ev.target.files[0]; ev.target.value = ""; if (f) uploadVisa(e, f, done, renewFor); } });
  return h("span", { class: "row fam-up" },
    h("label", { class: "btn small primary" }, "📄 ", label, pick({ "data-fam": "visa" })),
    h("label", { class: "btn small scan-btn" }, "📷 ", t("scan_camera"), pick({ accept: "image/*", capture: "environment" })));
}

async function uploadVisa(e, f, done, renewFor) {
  const b = busy(t("fam_reading"), [[0, t("fam_step_upload")], [3, t("fam_step_read")]]);
  let r;
  try { r = await api.upload(`/api/employees/${e.id}/family-visa/read?name=${encodeURIComponent(f.name || "visa.pdf")}`, f); }
  catch (er) { toast(errText(er), "bad"); return; }
  finally { b.close(); }
  reviewDialog(e, r, done, renewFor);
}

// what the review shows: [key, where it is saved (dep / visa / both), input type]
const REVIEW = [
  ["name_en", "dep"], ["name_ar", "dep"], ["gender", "dep", "gender"], ["nationality", "dep", "country"], ["passport_no", "dep"], ["passport_expiry", "dep", "date"],
  ["visa_type_code", "visa"], ["visa_type_en", "visa"], ["visa_type_ar", "visa"], ["category", "visa"], ["visa_no", "visa"], ["application_no", "visa"],
  ["grant_date", "visa", "date"], ["use_by_date", "visa", "date"], ["expiry_date", "visa", "date"], ["length_of_stay", "visa"], ["entries", "visa", "entries"],
  ["occupation", "visa"], ["sponsor_name", "both"], ["sponsor_address", "visa"], ["printed_at", "visa"],
];
const LOW = 0.7; // under this the value is shown in colour: check it against the document

/** The review: the document on one side, what was read on the other — each value ticked (saved) and editable, the
 * uncertain ones highlighted; the relationship must be chosen; the photo taken from the document (crop again if needed).
 * Same passport as a family member already listed → "Add as renewal": the new visa is saved, the old one kept as renewed. */
export function reviewDialog(e, r, done, renewFor = null) {
  const ar = getLang() === "ar";
  const found = (r.read && r.read.found) || {}, conf = (r.read && r.read.confidence) || {};
  const match = renewFor || r.match;
  let photoBlob = null, saved = false;
  const rows = REVIEW.map(([k, where, type]) => {
    const v = found[k] ?? "";
    let input;
    if (type === "date") input = h("input", { type: "date", name: k, value: /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "" });
    else if (type === "gender") input = select(k, [["", "—"], ["male", t("g_male")], ["female", t("g_female")]], v);
    else if (type === "entries") input = select(k, [["", "—"], ["single", t("fam_entries_single")], ["multiple", t("fam_entries_multiple")]], v);
    else if (type === "country") { const c = toCountryCode(v); input = select(k, [["", "—"], ...countryOptions(ar ? "ar" : "en")], /^[A-Z]{2}$/.test(c || "") ? c : ""); }
    else input = h("input", { name: k, value: v, dir: k === "name_ar" || k === "visa_type_ar" ? "rtl" : "auto", maxlength: 200 });
    const low = v !== "" && (conf[k] ?? 1) < LOW, none = v === "";
    const tick = h("input", { type: "checkbox", checked: !none, "aria-label": t("fam_tick") });
    input.addEventListener("input", () => { tick.checked = true; });
    input.addEventListener("change", () => { tick.checked = String(input.value || "") !== ""; });
    return { k, where, tick, input, row: h("div", { class: "fam-rv-row" + (low ? " low-conf" : "") + (none ? " not-read" : ""), "data-k": k },
      tick, h("label", { class: "grow" }, h("span", { class: "sub" }, t("fam_f_" + k), low ? h("span", { class: "badge b-pending", style: { marginInlineStart: "6px" } }, t("read_check")) : null,
        none ? h("span", { class: "muted" }, " · ", t("fam_not_read")) : null), input)) };
  });
  const rel = relationInput("relation", match ? match.relation : "", r.relations || [], { required: !match });
  const mode = match ? select("mode", [["renew", t("fam_as_renewal")], ["new", t("fam_as_new")]], "renew") : null;
  const relField = field(t("fam_f_relation"), rel, { req: true });
  if (mode) { const sync = () => { relField.hidden = mode.value === "renew"; rel.querySelector("select").required = mode.value !== "renew"; }; mode.addEventListener("change", sync); setTimeout(sync); }
  const sponsorType = select("sponsor_type", [["", "—"], ["employee", t("fam_sp_employee")], ["company", t("fam_sp_company")]], "employee");

  // the photo: as taken from the document, or cropped again from the page
  const photoImg = h("img", { class: "fam-rv-photo", alt: "", src: r.photo_file_id ? `/api/files/${r.photo_file_id}?w=192` : "", hidden: !r.photo_file_id });
  const photoNone = h("span", { class: "muted", hidden: !!r.photo_file_id }, t("fam_no_photo"));
  const pageSrc = r.file.mime === "application/pdf" ? `/api/files/${r.file.id}/page/1` : `/api/files/${r.file.id}?w=1600`;
  const cropBtn = h("button", { class: "btn small", type: "button", onclick: async () => {
    const blob = await cropDialog(pageSrc, t("fam_crop_photo"));
    if (blob) { photoBlob = blob; photoImg.src = URL.createObjectURL(blob); photoImg.hidden = false; photoNone.hidden = true; }
  } }, "✂️ ", t("fam_crop"));

  const docView = h("div", { class: "fam-rv-doc" },
    h("button", { type: "button", class: "pc-doc-img", onclick: () => viewFile(r.file), "aria-label": t("pc_doc_open") }, h("img", { src: pageSrc, alt: r.file.name || "" })),
    h("div", { class: "row" }, h("button", { class: "btn small", type: "button", onclick: () => viewFile(r.file) }, "🔍 ", t("pc_doc_open")), verifyLink(r.qr_text)),
    r.qr_text && !/^https?:\/\//i.test(r.qr_text) ? h("p", { class: "sub", dir: "auto" }, t("fam_qr"), ": ", r.qr_text) : null);

  const readBy = r.read ? (String(r.read.by || "").startsWith("ai:") ? `🤖 ${t("read_by_ai", { p: t("ai_p_" + r.read.by.slice(3).split("/")[0]) })}` : r.read.by === "text" ? `📄 ${t("fam_read_text")}` : `🖥️ ${t("read_by_local")}`) : null;
  const err = h("div", { class: "form-error" });
  const form = h("form", { class: "form", novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault(); err.textContent = "";
    const renew = !!(match && (!mode || mode.value === "renew"));
    if (!renew && !rel.value) { err.textContent = t("fam_pick_relation"); rel.querySelector("select").focus(); return; }
    if (!renew && rel.value.startsWith("other:") && rel.value.length < 8) { err.textContent = t("fam_pick_relation"); return; }
    const dependent = {}, visa = {};
    for (const x of rows) {
      if (!x.tick.checked) continue;
      const v = String(x.input.value || "").trim();
      if (!v) continue;
      if (x.where === "dep" || x.where === "both") dependent[x.k] = v;
      if (x.where === "visa" || x.where === "both") visa[x.k] = v;
    }
    if (!renew) { dependent.relation = rel.value; if (!dependent.name_en && !dependent.name_ar) { err.textContent = t("fam_need_name"); return; } }
    if (sponsorType.value) dependent.sponsor_type = sponsorType.value;
    try {
      const out = await api.post(`/api/employees/${e.id}/family-visa/save`, { file_id: r.file.id, photo_file_id: photoBlob ? null : r.photo_file_id, dependent_id: renew ? match.id : null, dependent, visa });
      saved = true;
      if (photoBlob) await api.upload(`/api/dependents/${out.dependent.id}/photo`, photoBlob).catch(() => {});
      dlg.close();
      toast(t(out.renewal ? "fam_saved_renewal" : "fam_saved"));
      if (done) done(out);
    } catch (er) {
      const row = er.field && form.querySelector(`[data-k="${String(er.field).replace(/^visa\./, "")}"]`);
      if (row) row.classList.add("low-conf");
      err.textContent = er.field ? `${t(fieldKey(er.field))}: ${errText(er)}` : errText(er);
    }
  } },
    h("h2", null, t("fam_review_title")),
    h("p", { class: "sub" }, r.read ? t("fam_review_intro") : t("fam_review_nothing")),
    readBy ? h("p", { class: "sub read-by" }, readBy) : null,
    h("div", { class: "fam-rv" }, docView,
      h("div", { class: "fam-rv-values" },
        match ? h("div", { class: "note" }, t("fam_same_passport", { name: depName(match) })) : null,
        mode ? field(t("fam_save_as"), mode) : null,
        relField,
        h("div", { class: "fam-rv-photo-row" }, photoImg, photoNone, cropBtn),
        h("div", { class: "row", style: { gap: "8px" } },
          h("button", { class: "btn small", type: "button", onclick: () => rows.forEach((x) => { x.tick.checked = String(x.input.value || "") !== ""; }) }, t("select_all")),
          h("button", { class: "btn small", type: "button", onclick: () => rows.forEach((x) => { x.tick.checked = false; }) }, t("select_none"))),
        h("div", { class: "fam-rv-list" }, rows.map((x) => x.row)),
        field(t("fam_f_sponsor_type"), sponsorType))),
    err,
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("save"))));
  const dlg = h("dialog", { class: "dialog wide fam-review" }, form);
  dlg.addEventListener("close", () => {
    dlg.remove();
    // closed without saving: the uploaded visa and its photo go
    if (!saved) api.del(`/api/employees/${e.id}/family-visa/read/${r.file.id}${r.photo_file_id ? `?photo=${r.photo_file_id}` : ""}`).catch(() => {});
  });
  document.body.append(dlg); dlg.showModal();
}

/** Move and size the square over the face → a 400×400 JPEG (null when closed). */
export function cropDialog(src, title = t("fam_crop_photo")) {
  return new Promise((resolve) => {
    const img = h("img", { src, alt: "", draggable: "false", style: { display: "block", width: "100%", userSelect: "none" } });
    const box = h("div", { class: "crop-box" });
    const stage = h("div", { class: "crop-stage" }, img, box);
    const size = h("input", { type: "range", min: 10, max: 90, value: 25, "aria-label": t("photo_size") });
    let x = 4, y = 4, out = null;
    const place = () => {
      const W = img.clientWidth, H = img.clientHeight, s = (Number(size.value) / 100) * W;
      if (!W || !H) return;
      x = Math.max(0, Math.min(x, 100 - (s / W) * 100)); y = Math.max(0, Math.min(y, 100 - (s / H) * 100));
      Object.assign(box.style, { left: `${x}%`, top: `${y}%`, width: `${s}px`, height: `${s}px` });
    };
    let drag = null;
    box.addEventListener("pointerdown", (ev) => { drag = { px: ev.clientX, py: ev.clientY, x, y }; box.setPointerCapture(ev.pointerId); ev.preventDefault(); });
    box.addEventListener("pointermove", (ev) => { if (!drag) return; x = drag.x + ((ev.clientX - drag.px) / img.clientWidth) * 100; y = drag.y + ((ev.clientY - drag.py) / img.clientHeight) * 100; place(); });
    box.addEventListener("pointerup", () => { drag = null; });
    size.addEventListener("input", place);
    img.addEventListener("load", place);
    const dlg = h("dialog", { class: "dialog wide" }, h("form", { class: "form", onsubmit: async (ev) => {
      ev.preventDefault();
      const k = img.naturalWidth / img.clientWidth, s = box.offsetWidth * k;
      const c = document.createElement("canvas"); c.width = c.height = 400;
      c.getContext("2d").drawImage(img, (x / 100) * img.naturalWidth, (y / 100) * img.naturalHeight, s, s, 0, 0, 400, 400);
      out = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
      dlg.close();
    } },
      h("h2", null, title), h("p", { class: "sub" }, t("photo_crop_hint")), stage, field(t("photo_size"), size),
      h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("photo_use")))));
    dlg.addEventListener("close", () => { dlg.remove(); resolve(out); });
    document.body.append(dlg); dlg.showModal();
    if (img.complete) place();
  });
}

/** Left Oman / cancelled (with the reason), or active again. */
export async function statusDialog(d, status) {
  if (status === "active") { await api.post(`/api/dependents/${d.id}/status`, { status }); return true; }
  const reason = await confirm(t(status === "left" ? "fam_left_q" : "fam_cancel_q", { name: depName(d) }), { input: t("fam_reason"), required: true, okText: t("fam_st_" + status), danger: status === "cancelled" });
  if (!reason) return false;
  await api.post(`/api/dependents/${d.id}/status`, { status, reason });
  return true;
}
export const isoToday = todayIso;
export { nm };
