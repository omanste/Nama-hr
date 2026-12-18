// Profile updates to verify (HR, Admin): what each person changed in their own profile — before and after — to confirm or undo.
import { api } from "../api.js";
import { listText } from "../quals.js";
import { t, nm, getLang, tx } from "../i18n.js";
import { countryName } from "../countries.js";
import { h, select, pageHead, empty, dmy, dateTime, toast, errText, confirm, avatar, viewFile } from "../ui.js";
import { render as rerender, refreshMe } from "../app.js";
import { bankName, ibanText } from "../banks.js";
import { wilayatName, areaName } from "../places.js";
import { relationText, familyRelations } from "../relation.js";

const SOURCE_KEYS = { identity: "sec_identity", contact: "sec_contact", qualifications: "sec_qualifications", bank: "sec_bank", id: "pc_src_id", photo: "pc_src_photo",
  family_add: "fam_src_add", family_edit: "fam_src_edit", family_visa: "fam_src_visa", family_doc: "fam_src_doc" };
const FAM_DATES = ["date_of_birth", "passport_expiry", "residence_expiry"];
let FAM_REL = [];
/** A family member's change: the field in the family wording; "_dependent" / "_visa" / "_file" are what was added (shown as a line). */
const famRows = (c) => Object.entries(c.changes).filter(([k]) => !k.startsWith("_"));
function famShow(k, v) {
  if (v === null || v === undefined || v === "") return h("span", { class: "muted" }, "—");
  if (FAM_DATES.includes(k)) return dmy(v);
  if (k === "relation") return relationText(v, FAM_REL);
  if (k === "in_oman") return t(v ? "yes" : "no");
  if (k === "sponsor_type") return t("fam_sp_" + v);
  if (k === "status") return t("fam_st_" + v);
  return show(k, v);
}
function famHead(c) {
  const ch = c.changes, added = [ch._dependent && ch._dependent[1] ? t("fam_pc_added") : null, ch._visa && ch._visa[1] ? t("fam_pc_visa") : null, ch._file && ch._file[1] ? t("fam_pc_file") : null].filter(Boolean);
  const name = (getLang() === "ar" ? c.dep_name_ar || c.dep_name_en : c.dep_name_en || c.dep_name_ar) || "—";
  return h("div", { class: "note" }, "👪 ", t("fam_member"), ": ", h("a", { href: `#/family/${c.dependent_id}`, dir: "auto" }, name),
    c.dep_relation ? h("span", { class: "muted" }, " · ", relationText(c.dep_relation, FAM_REL)) : null, added.length ? h("div", null, added.join(" · ")) : null);
}
const DATES = ["dob", "civil_id_expiry", "passport_expiry", "visa_expiry", "arrival_date", "work_permit_expiry"];
function show(k, v) {
  if (v === null || v === undefined || v === "") return h("span", { class: "muted" }, "—");
  if (k === "photo_file_id") return h("img", { src: `/api/files/${v}?w=192`, alt: "", class: "pc-photo", loading: "lazy" });
  if (DATES.includes(k)) return dmy(v);
  if (k === "degrees" || k === "courses") return listText(k, v) || "—";
  if (k === "prior_exp_months") { const y = Math.floor(v / 12), m = v % 12; return `${y ? `${y} ${t("q_years")}` : ""}${y && m ? " · " : ""}${m ? `${m} ${t("q_months")}` : ""}` || "0"; }
  if (k === "gender") return t("g_" + v);
  if (k === "nationality") return countryName(v, getLang());
  if (k === "bank_name") return bankName(v);
  if (k === "perm_wilayat") return wilayatName(v);
  if (k === "current_area") return areaName(v);
  if (k === "bank_iban") return h("span", { dir: "ltr" }, ibanText(v));
  return h("span", { dir: "auto", style: { whiteSpace: "pre-line" } }, tx(String(v)));
}

/** The document to compare with: a preview (an image, or a PDF's first page) that opens the full viewer; tabs when several. */
function docBox(c) {
  const docs = c.docs || [];
  if (!docs.length) return null;
  const shown = h("div", { class: "pc-doc-view" });
  const tabs = docs.length > 1 ? h("div", { class: "seg pc-doc-tabs", role: "group", "aria-label": t("pc_doc_compare") }) : null;
  const pick = (f) => {
    if (tabs) for (const b of tabs.children) b.setAttribute("aria-pressed", String(b.dataset.id === String(f.id)));
    const pdf = f.mime === "application/pdf", img = /^image\//.test(f.mime || "");
    const open = () => viewFile(f);
    shown.replaceChildren(
      img || pdf ? h("button", { class: "pc-doc-img", type: "button", onclick: open, "aria-label": t("pc_doc_open") },
        h("img", { src: img ? `/api/files/${f.id}?w=800` : `/api/files/${f.id}/page/1`, alt: f.name || "", loading: "lazy" })) : null,
      h("div", { class: "pc-doc-meta" },
        h("div", null, h("b", null, f.doc_type ? t("dt_" + f.doc_type) : t("document")), " · ", h("span", { dir: "auto" }, f.name || "")),
        h("div", { class: "muted" }, t("pc_doc_uploaded"), " ", dateTime(f.uploaded_at), f.expiry ? ` · ${t("pc_doc_expiry")} ${dmy(f.expiry)}` : ""),
        h("button", { class: "btn small", type: "button", onclick: open }, "🔍 ", t("pc_doc_open"))));
  };
  if (tabs) for (const f of docs) tabs.append(h("button", { type: "button", "data-id": String(f.id), onclick: () => pick(f) }, f.doc_type ? t("dt_" + f.doc_type) : t("document")));
  pick(docs[0]);
  return h("div", { class: "pc-doc" }, h("div", { class: "pc-doc-head" }, "📄 ", t(c.file_id ? "pc_doc_source" : "pc_doc_compare")), tabs, shown);
}

/** When it was changed and by whom, then the decision (verified / undone) with its time. */
function whenLine(c) {
  return h("div", { class: "pc-when" },
    h("div", null, "🕒 ", t("pc_changed_at"), ": ", h("b", { class: "num" }, dateTime(c.created_at)), c.username ? ` — ${t("pc_by")} ${c.username}` : "", " · ", t(SOURCE_KEYS[c.source] || c.source)),
    c.decided_at ? h("div", { class: "muted" }, c.status === "confirmed" ? "✓ " : "↩ ", t("pcs_" + c.status), " ", h("span", { class: "num" }, dateTime(c.decided_at)), c.decided_username ? ` — ${c.decided_username}` : "", c.note ? ` — ${c.note}` : "") : null);
}

/** Update every profile from its uploaded ID card and passport: start it, watch it run, read the result. */
// Hidden from the page (owner, 2026-12-18): the code stays, nothing runs on its own. Kept exported so it can be put back.
export async function rereadCard() {
  const box = h("section", { class: "card" });
  let timer = null;
  const DOC = { civil_id: "dt_civil_id", passport: "dt_passport" };
  const openDoc = (id, name, mime) => h("button", { class: "btn small", type: "button", onclick: () => viewFile({ id, name, mime }) }, "📄 ", t("rr_open"));
  const draw = (b) => {
    const start = h("button", { class: "btn primary", type: "button", disabled: !!(b && b.running), onclick: async () => {
      if (!(await confirm(t("rr_confirm"), { okText: t("rr_start") }))) return;
      try { await api.post("/api/profiles/reread-ids", {}); poll(); } catch (e) { toast(errText(e), "bad"); }
    } }, "🪪 ", t("rr_start"));
    const parts = [h("div", { class: "card-head" }, h("h2", null, t("rr_title")), start), h("p", { class: "sub" }, t("rr_hint"))];
    if (b && b.running) parts.push(h("div", { class: "note" }, t("rr_running", { d: b.done, n: b.total || "…" }), h("progress", { max: b.total || 1, value: b.done, style: { width: "100%", marginTop: "8px" } })));
    if (b && !b.running) {
      const docs = b.results.flatMap((r) => r.docs.map((d) => ({ r, d })));
      const upd = docs.filter((x) => x.d.status === "updated"), same = docs.filter((x) => x.d.status === "same"), bad = docs.filter((x) => x.d.status === "not_read");
      const check = b.check || [];
      parts.push(h("div", { class: "note" }, h("b", null, t("rr_done_at", { at: dateTime(b.finished_at), by: b.by })), " · ",
        b.check ? t("rr_summary", { u: new Set(upd.map((x) => x.r.id)).size, s: b.matches ?? same.length, c: check.length, x: bad.length, n: b.noId.length })
          : t("rr_summary", { u: new Set(upd.map((x) => x.r.id)).size, s: same.length, c: 0, x: bad.length, n: b.noId.length }),
        " ", h("a", { class: "btn small", href: "/api/profiles/reread-ids?format=csv" }, "⬇ ", t("download_excel"))),
        b.error ? h("div", { class: "note bad" }, b.error) : null);
      const who = (r) => h("a", { href: `#/staff/${r.id}` }, nm(r) || r.emp_no, h("span", { class: "muted" }, ` · ${r.emp_no}`));
      if (upd.length) parts.push(h("h3", null, t("rr_updated")), h("div", { class: "table-wrap" }, h("table", null,
        h("thead", null, h("tr", null, h("th", null, t("employee")), h("th", null, t("doc_type")), h("th", null, t("rr_changes")))),
        // one row per person and document; on a phone each becomes a card
        h("tbody", null, upd.map(({ r, d }) => h("tr", null,
          h("td", { "data-label": t("employee") }, who(r)), h("td", { "data-label": t("doc_type") }, t(DOC[d.doc_type])),
          h("td", { "data-label": t("rr_changes") }, h("div", { class: "rr-changes" }, Object.entries(d.changes).map(([k, [a, v]]) => h("div", null,
            h("span", { class: "muted" }, t("f_" + k), ": "), h("span", { class: "pc-old-inline" }, show(k, a)), getLang() === "ar" ? " ← " : " → ", h("b", null, show(k, v))))))))))));
      if (check.length) parts.push(h("h3", null, t("rr_check"), " ", h("span", { class: "badge b-pending" }, check.length)), h("p", { class: "sub" }, t("rr_check_hint")),
        h("div", { class: "table-wrap" }, h("table", null,
          h("thead", null, h("tr", null, [t("employee"), t("pc_field"), t("rr_profile"), t("rr_document"), t("rr_reason"), ""].map((x) => h("th", null, x)))),
          h("tbody", null, check.map((c) => h("tr", null,
            h("td", { "data-label": t("employee") }, who(c)), h("td", { "data-label": t("pc_field") }, t("f_" + c.field)),
            h("td", { "data-label": t("rr_profile") }, show(c.field, c.profile)), h("td", { "data-label": t("rr_document") }, h("b", null, show(c.field, c.document))),
            h("td", { "data-label": t("rr_reason") }, t(DOC[c.doc_type]), " · ", t("rr_why_" + c.reason)),
            h("td", { "data-label": "" }, openDoc(c.file_id, c.file_name, c.mime))))))));
      if (bad.length) parts.push(h("h3", null, t("rr_not_read")), h("p", { class: "sub" }, t("rr_not_read_hint")),
        h("ul", null, bad.map(({ r, d }) => h("li", null, who(r), " — ", t(DOC[d.doc_type]), " (", h("span", { dir: "auto" }, d.name), ")", d.reason ? ` · ${t("rr_why_" + d.reason)}` : "", " ", d.mime ? openDoc(d.file_id, d.name, d.mime) : null))));
      if (b.noId.length) parts.push(h("h3", null, t("rr_no_id")), h("p", { class: "sub" }, b.noId.map((p) => nm(p) || p.emp_no).join("، ")));
      if ((b.noPassport || []).length) parts.push(h("h3", null, t("rr_no_passport")), h("p", { class: "sub" }, b.noPassport.map((p) => nm(p) || p.emp_no).join("، ")));
    }
    box.replaceChildren(...parts.filter(Boolean));
  };
  const poll = async () => {
    clearTimeout(timer);
    if (!box.isConnected && timer) return; // left the page
    const { batch } = await api.get("/api/profiles/reread-ids", { fresh: true }).catch(() => ({ batch: null }));
    draw(batch);
    if (batch && batch.running) timer = setTimeout(poll, 2000);
  };
  const { batch } = await api.get("/api/profiles/reread-ids");
  draw(batch);
  if (batch && batch.running) timer = setTimeout(poll, 2000);
  return box;
}

/** Feedback on document readings, in one list (with the document, the value read, the right one and the comment). */
async function feedbackCard(me) {
  if (me.user.role !== "admin") return null; // the reports and their documents are for Admin only
  const box = h("section", { class: "card" });
  const sel = select("fb_status", [["open", t("fb_open")], ["resolved", t("fb_resolved")], ["all", t("all")]], "open", { "aria-label": t("status") });
  const load = async () => {
    const { items } = await api.get(`/api/read-feedback?status=${sel.value}`);
    const DOC = { civil_id: "dt_civil_id", passport: "dt_passport", visa: "dt_visa" };
    box.replaceChildren(
      h("div", { class: "card-head" }, h("h2", null, t("fb_list"), " ", items.length ? h("span", { class: "badge b-pending" }, items.length) : null),
        h("div", { class: "row" }, sel, h("a", { class: "btn small", href: `/api/read-feedback?status=${sel.value}&format=csv` }, "⬇ ", t("download_excel")))),
      h("p", { class: "sub" }, t("fb_list_hint")),
      h("div", { class: "note" }, h("a", { class: "btn small primary", href: `/api/read-feedback/pack?status=${sel.value}` }, "📦 ", t("fb_pack")), h("div", { class: "sub", style: { marginTop: "6px" } }, t("fb_pack_hint"))),
      items.length ? h("div", { class: "list" }, items.map((r) => h("div", { class: "item fb-item" },
        h("div", { class: "grow", style: { minWidth: "0" } },
          h("div", { class: "title" }, h("a", { href: `#/staff/${r.employee_id}` }, nm(r) || r.emp_no), h("span", { class: "muted" }, ` · ${r.emp_no} · ${r.source === "profile" ? t("fb_kind_profile") : t("fb_kind_reading")}${r.doc_type ? ` · ${t(DOC[r.doc_type] || "document")}` : ""}`)),
          h("div", { class: "meta" }, "🕒 ", dateTime(r.created_at), r.username ? ` — ${r.username}` : "", r.status === "resolved" ? ` · ✓ ${r.resolved_username || ""}` : ""),
          r.items.map((it) => h("div", null, h("span", { class: "muted" }, (it.field === "other" ? t("ri_other") : t("f_" + ({ expiry: { civil_id: "civil_id_expiry", passport: "passport_expiry", visa: "visa_expiry" }[r.doc_type] }[it.field] || it.field))), ": "),
            t("fb_read_as"), " ", h("span", { class: "pc-old-inline", dir: "auto" }, it.read ?? "—"), it.correct ? h("span", null, " · ", t("fb_right"), " ", h("b", { dir: "auto" }, it.correct)) : null)),
          r.comment ? h("div", { dir: "auto", style: { whiteSpace: "pre-line" } }, "💬 ", r.comment) : null),
        h("div", { class: "row doc-actions" },
          r.mime ? h("button", { class: "btn small", type: "button", onclick: () => viewFile({ id: r.file_id, name: r.file_name, mime: r.mime }) }, "📄 ", t("rr_open")) : null,
          h("button", { class: "btn small", type: "button", onclick: async () => { try { await api.post(`/api/read-feedback/${r.id}/resolve`, {}); load(); } catch (e) { toast(errText(e), "bad"); } } },
            r.status === "open" ? `✓ ${t("fb_resolve")}` : t("fb_reopen")))))) : empty(t("fb_none")));
  };
  sel.addEventListener("change", load);
  await load();
  return box;
}

export async function render(el, _p, { me, query }) {
  if (!["hr", "admin"].includes(me.user.role)) throw { status: 403 };
  const status = query.get("status") || "pending";
  const [{ items }, famRel] = await Promise.all([api.get(`/api/profile-changes?status=${status}`), familyRelations()]);
  FAM_REL = famRel;
  const sel = select("status", [["pending", t("pcs_pending")], ["confirmed", t("pcs_confirmed")], ["reverted", t("pcs_reverted")], ["all", t("all")]], status, { "aria-label": t("status") });
  sel.addEventListener("change", () => { history.replaceState(history.state, "", `#/profile-changes?status=${sel.value}`); rerender(); });
  const act = (c, action) => async () => {
    let note = "";
    if (action === "revert") { note = await confirm(t("pc_undo_q"), { input: t("pc_undo_reason"), required: true, okText: t("pc_undo"), danger: true }); if (note === null) return; }
    try { await api.post(`/api/profile-changes/${c.id}/${action}`, { note }); toast(t("saved")); await refreshMe(); rerender(); } catch (e) { toast(errText(e), "bad"); }
  };
  const mine = (c) => me.employee && me.employee.id === c.employee_id;
  // delete: the entry leaves the list, the profile stays as it is now (to put old values back, use Undo)
  const del = (c) => async () => {
    if (!(await confirm(t("pc_delete_q"), { okText: t("delete"), danger: true }))) return;
    try { await api.del(`/api/profile-changes/${c.id}`); toast(t("saved")); await refreshMe(); rerender(); } catch (e) { toast(errText(e), "bad"); }
  };
  el.append(pageHead(t("nav_profile_changes")),
    h("p", { class: "sub" }, t("pc_intro")),
    await feedbackCard(me),
    h("div", { class: "toolbar" }, sel),
    items.length ? h("div", { class: "grid" }, items.map((c) => h("section", { class: "card" },
      h("div", { class: "card-head" },
        h("a", { class: "row", href: `#/staff/${c.employee_id}`, style: { textDecoration: "none", color: "inherit", gap: "10px" } }, avatar(c, 36), h("div", null, h("b", null, nm(c)), h("div", { class: "muted" }, c.emp_no))),
        h("span", { class: `badge ${c.status === "pending" ? "b-pending" : c.status === "confirmed" ? "b-approved" : "b-rejected"}` }, t("pcs_" + c.status))),
      whenLine(c),
      h("div", { class: `pc-body ${(c.docs || []).length ? "with-doc" : ""}` },
        c.dependent_id ? famHead(c) : null,
        c.dependent_id && !famRows(c).length ? null : h("div", { class: "table-wrap keep-table" }, h("table", null,
          h("thead", null, h("tr", null, h("th", null, t("pc_field")), h("th", null, t("pc_before")), h("th", null, t("pc_after")))),
          h("tbody", null, (c.dependent_id ? famRows(c) : Object.entries(c.changes)).map(([k, [a, b]]) => h("tr", null, h("td", null, t((c.dependent_id ? "fam_f_" : "f_") + k)),
            h("td", { class: "pc-old" }, (c.dependent_id ? famShow : show)(k, a)), h("td", { class: "pc-new" }, (c.dependent_id ? famShow : show)(k, b))))))),
        docBox(c)),
      mine(c) ? (c.status === "pending" ? h("p", { class: "sub" }, t("pc_not_own")) : null) : h("div", { class: "row end", style: { marginTop: "10px" } },
        h("button", { class: "btn danger", type: "button", onclick: del(c) }, "🗑 ", t("delete")),
        c.status === "pending" ? h("button", { class: "btn", type: "button", onclick: act(c, "revert") }, "↩ ", t("pc_undo")) : null,
        c.status === "pending" ? h("button", { class: "btn ok", type: "button", onclick: act(c, "confirm") }, "✓ ", t("pc_confirm")) : null)))) : empty(t("pc_none")));
}
