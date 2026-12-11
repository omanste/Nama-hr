// One family member: details, documents grouped by type (with expiry), the visa history, "Upload civil ID / residence
// card", "Verify visa", and left Oman / cancelled. The employee, HR and Admin only (the server checks).
import { api } from "../api.js";
import { t, nm, getLang } from "../i18n.js";
import { h, dmy, dateTime, toast, errText, empty, backLink, viewFile, select, field, busy } from "../ui.js";
import { countryName } from "../countries.js";
import { relationText } from "../relation.js";
import { render as rerender } from "../app.js";
import { statePill, daysPill, codeTag, depName, depPhoto, visaType, verifyLink, uploadVisaButton, depFields, readDepForm, formDialog, cropDialog, statusDialog, FAM_ACCEPT } from "../family.js";

const DOC_TYPES = ["family_visa", "family_passport", "family_civil_id", "birth_certificate", "marriage_contract", "family_other"];

export async function render(el, params, { me }) {
  const D = await api.get(`/api/dependents/${params.id}`);
  const d = D.dependent, rel = D.relations, emp = D.employee;
  const own = me.employee && me.employee.id === emp.id;
  const back = own ? "#/me?tab=family" : `#/staff/${emp.id}?tab=family`;
  const cur = D.visas.find((v) => !["cancelled", "renewed"].includes(v.status)) || D.visas[0] || null;
  const fact = (k, v, attrs = {}) => h("div", null, h("dt", null, t(k)), h("dd", { dir: "auto", ...attrs }, v || "—"));

  // the photo: tap to change (camera or file), cropped square
  const setPhoto = async (f) => {
    if (!f) return;
    const blob = await cropDialog(URL.createObjectURL(f));
    if (!blob) return;
    try { await api.upload(`/api/dependents/${d.id}/photo`, blob); toast(t("saved")); rerender(); } catch (er) { toast(errText(er), "bad"); }
  };
  const photoPick = (attrs) => h("input", { type: "file", hidden: true, accept: "image/png,image/jpeg,image/webp", ...attrs, onchange: (ev) => { const f = ev.target.files[0]; ev.target.value = ""; setPhoto(f); } });

  const edit = () => formDialog(t("fam_edit"), depFields(d, rel), async (form) => { await api.put(`/api/dependents/${d.id}`, readDepForm(form)); rerender(); }, { note: own ? t("fam_self_note") : null });
  const setStatus = async (st) => { try { if (await statusDialog(d, st)) { toast(t("saved")); rerender(); } } catch (er) { toast(errText(er), "bad"); } };

  el.append(
    backLink(back),
    h("div", { class: "profile-head" },
      h("div", { class: "photo-box" }, d.photo_file_id ? h("button", { class: "avatar-zoom", type: "button", onclick: () => viewFile({ id: d.photo_file_id, name: depName(d), mime: "image/jpeg" }) }, depPhoto(d, 72)) : depPhoto(d, 72),
        D.can_edit ? h("div", { class: "row photo-actions" },
          h("label", { class: "btn small" }, "📷 ", t("photo_camera"), photoPick({ accept: "image/*", capture: "environment" })),
          h("label", { class: "btn small" }, "🖼️ ", t("photo_upload"), photoPick({})) ) : null),
      h("div", { class: "grow" },
        codeTag(d.code),
        h("h1", { dir: "auto" }, depName(d)),
        h("div", { class: "sub" }, relationText(d.relation, rel), " · ", t("fam_c_sponsor"), ": ", h("a", { href: own ? "#/me?tab=family" : `#/staff/${emp.id}?tab=family` }, `${emp.emp_no || ""} ${nm(emp)}`.trim())),
        h("div", { class: "row", style: { marginTop: "6px" } }, statePill(cur && cur.state), d.status !== "active" ? h("span", { class: "badge b-rejected" }, t("fam_st_" + d.status)) : null,
          D.key_date ? h("span", { class: "sub" }, t(D.key_what === "use_by" ? "fam_use_by_short" : "fam_expiry_short"), " ", dmy(D.key_date), " ") : null, D.key_date ? daysPill(D.days_left) : null)),
      h("div", { class: "row" }, cur ? verifyLink(cur.qr_text) : null)),
    d.status !== "active" && d.status_reason ? h("div", { class: "note" }, t("fam_reason"), ": ", d.status_reason) : null,

    // details
    h("section", { class: "card" },
      h("div", { class: "card-head" }, h("h2", null, t("fam_details")), D.can_edit ? h("button", { class: "btn small", type: "button", onclick: edit }, t("edit")) : null),
      h("dl", { class: "facts" },
        fact("fam_f_relation", relationText(d.relation, rel)),
        fact("fam_f_name_en", d.name_en, { dir: "ltr" }), fact("fam_f_name_ar", d.name_ar, { dir: "rtl" }),
        fact("fam_f_gender", d.gender ? t("g_" + d.gender) : ""), fact("fam_f_date_of_birth", d.date_of_birth ? dmy(d.date_of_birth) : ""),
        fact("fam_f_nationality", countryName(d.nationality, getLang())),
        fact("fam_f_passport_no", d.passport_no, { dir: "ltr", class: "num" }), fact("fam_f_passport_expiry", d.passport_expiry ? dmy(d.passport_expiry) : ""),
        fact("fam_f_civil_or_residence_no", d.civil_or_residence_no, { dir: "ltr", class: "num" }), fact("fam_f_residence_expiry", d.residence_expiry ? dmy(d.residence_expiry) : ""),
        fact("fam_f_sponsor_type", d.sponsor_type ? t("fam_sp_" + d.sponsor_type) : ""), fact("fam_f_sponsor_name", d.sponsor_name),
        fact("fam_f_in_oman", t(d.in_oman ? "yes" : "no")), fact("fam_f_status", t("fam_st_" + d.status)),
        d.notes ? h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("fam_f_notes")), h("dd", { dir: "auto", style: { whiteSpace: "pre-line" } }, d.notes)) : null),
      D.can_edit ? h("div", { class: "row", style: { marginTop: "10px" } },
        d.status === "active" ? h("button", { class: "btn small", type: "button", onclick: () => setStatus("left") }, "✈️ ", t("fam_mark_left")) : null,
        d.status === "active" ? h("button", { class: "btn small danger", type: "button", onclick: () => setStatus("cancelled") }, t("fam_mark_cancelled")) : null,
        d.status !== "active" ? h("button", { class: "btn small", type: "button", onclick: () => setStatus("active") }, t("fam_mark_active")) : null) : null),

    // the visas, newest first
    h("section", { class: "card" },
      h("div", { class: "card-head" }, h("h2", null, t("fam_visa_history")),
        D.can_edit ? uploadVisaButton({ id: emp.id }, () => rerender(), { label: t("fam_upload_renewal"), renewFor: { id: d.id, relation: d.relation, name_en: d.name_en, name_ar: d.name_ar } }) : null),
      D.visas.length ? h("ol", { class: "fam-timeline" }, D.visas.map((v) => h("li", { class: "fam-tl-item" },
        h("div", { class: "row" }, h("b", null, visaType(v) || t("fam_visa")), statePill(v.state), v.category ? h("span", { class: "muted" }, v.category) : null),
        h("dl", { class: "facts" },
          fact("fam_f_visa_no", v.visa_no, { dir: "ltr", class: "num" }), fact("fam_f_application_no", v.application_no, { dir: "ltr", class: "num" }),
          fact("fam_f_grant_date", v.grant_date ? dmy(v.grant_date) : ""), fact("fam_f_use_by_date", v.use_by_date ? dmy(v.use_by_date) : ""),
          fact("fam_f_expiry_date", v.expiry_date ? dmy(v.expiry_date) : t("fam_no_expiry")), fact("fam_f_length_of_stay", v.length_of_stay),
          fact("fam_f_entries", v.entries ? t("fam_entries_" + v.entries) : ""), fact("fam_f_sponsor_name", v.sponsor_name)),
        h("div", { class: "row" },
          v.file_id ? h("button", { class: "btn small", type: "button", onclick: () => viewFile({ id: v.file_id, name: `${t("fam_visa")} ${v.visa_no || ""}`, mime: "application/pdf" }) }, "📄 ", t("fam_view_visa")) : null,
          verifyLink(v.qr_text), h("span", { class: "sub" }, t("fam_added"), " ", dateTime(v.created_at)))))) : empty(t("fam_no_visa"))),

    documentsCard(d, D, rel));
}

/** The family member's papers by kind (newest first), with their expiry; upload another — the civil ID / residence card
 * is read (civil number and expiry) and, once confirmed, the visa counts as used (resident). */
function documentsCard(d, D) {
  const groups = DOC_TYPES.map((k) => [k, D.files.filter((f) => (f.doc_type || "family_other") === k && !f.archived_at)]).filter(([, fs]) => fs.length);
  const docSel = select("doc_type", DOC_TYPES.filter((k) => k !== "family_visa").map((k) => [k, t("dt_" + k)]), "family_civil_id");
  const expiry = h("input", { type: "date", name: "expiry" });
  const up = async (f, docType) => {
    if (!f) return;
    const b = busy(t("fam_reading"), [[0, t("fam_step_upload")], [3, t("fam_step_read")]]);
    let r;
    try { r = await api.upload(`/api/dependents/${d.id}/files?doc_type=${docType}&name=${encodeURIComponent(f.name || "document")}${expiry.value ? `&expiry=${expiry.value}` : ""}`, f); }
    catch (er) { b.close(); toast(errText(er), "bad"); return; }
    b.close();
    if (docType === "family_civil_id" || docType === "family_passport") await applyRead(d, docType, r.read || {});
    else toast(t("saved"));
    rerender();
  };
  const pick = (attrs, docType) => h("input", { type: "file", hidden: true, accept: FAM_ACCEPT, ...attrs, onchange: (ev) => { const f = ev.target.files[0]; ev.target.value = ""; up(f, docType ? docType : docSel.value); } });
  return h("section", { class: "card" },
    h("div", { class: "card-head" }, h("h2", null, t("fam_documents"))),
    groups.length ? groups.map(([k, fs]) => h("div", { class: "fam-docs" }, h("h3", null, t("dt_" + k)),
      h("ul", { class: "list" }, fs.map((f) => h("li", { class: "row fam-doc" },
        h("span", { class: "grow", dir: "auto" }, f.name), f.expiry ? h("span", { class: "sub" }, t("doc_expiry"), " ", dmy(f.expiry)) : null,
        h("button", { class: "btn small", type: "button", onclick: () => viewFile(f) }, t("view")),
        h("a", { class: "btn small", href: `/api/files/${f.id}?download=1` }, t("download"))))))) : empty(t("no_results")),
    D.can_edit ? h("div", { class: "fam-doc-up" },
      h("div", { class: "row" },
        h("label", { class: "btn primary" }, "🪪 ", t("fam_upload_civil"), pick({ "data-fam": "civil" }, "family_civil_id")),
        h("label", { class: "btn scan-btn" }, "📷 ", t("scan_camera"), pick({ accept: "image/*", capture: "environment" }, "family_civil_id"))),
      h("div", { class: "fields", style: { marginTop: "10px" } }, field(t("doc_type"), docSel), field(t("doc_expiry"), expiry)),
      h("div", { class: "row" }, h("label", { class: "btn" }, "📎 ", t("upload_file"), pick({})))) : null);
}

/** What the ID reader found on the civil ID / residence card (or passport): checked, then saved on the family member. */
function applyRead(d, docType, read) {
  const civil = docType === "family_civil_id";
  const keys = civil ? ["civil_or_residence_no", "residence_expiry"] : ["passport_no", "passport_expiry"];
  const inputs = keys.map((k) => h("input", { name: k, value: read[k] || d[k] || "", type: /expiry/.test(k) ? "date" : "text", dir: "ltr" }));
  return new Promise((resolve) => {
    const dlg = formDialog(t(civil ? "fam_civil_title" : "fam_passport_title"), keys.map((k, i) => field(t("fam_f_" + k), inputs[i])), async () => {
      const body = Object.fromEntries(keys.map((k, i) => [k, inputs[i].value.trim()]));
      await api.put(`/api/dependents/${d.id}`, body);
    }, { note: Object.keys(read).length ? t("fam_read_found") : t("fam_read_none"), wide: false });
    dlg.addEventListener("close", () => resolve());
  });
}
