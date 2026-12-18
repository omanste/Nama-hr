// المرشح · Candidate: the details (HR edits), the status (rejected / withdrawn need a reason; a polite message can go to
// the candidate), the CV and other files, the civil ID / passport read automatically (HR checks what was read and saves
// it), the interviews (schedule, panel, who has submitted), the results (averages, forms side by side) for those allowed,
// "Propose to hire" (HR) → the CEO approves or returns, then the contract. Hired: "Hired → NAMA-105".
import { api } from "../api.js";
import { t, nm } from "../i18n.js";
import { h, select, field, toast, errText, empty, pageHead, backLink, dmy, dateTime, confirm } from "../ui.js";
import { render as redraw } from "../app.js";
import { HAND_SOURCES, candName, posName, deptName, statusBadge, contractState, contractNo, whenText, recDialog, fileButton, messageNote, resultsView, rfield, emptyList, withNote, vacName, clearMarks, deleteButton, deleteDialog } from "../rec-common.js";

const DOC_ACCEPT = ".pdf,.doc,.docx,image/jpeg,image/png,image/webp";
const ID_ACCEPT = ".pdf,image/jpeg,image/png,image/webp";

export async function render(el, params, { me }) {
  const id = Number(params.id);
  const d = await api.get(`/api/candidates/${id}`);
  const c = d.candidate, R = me.recruitment || {}, hr = !!R.is_hr;
  const closed = ["rejected", "withdrawn", "hired"].includes(c.status);
  const reload = () => redraw();
  const msgBox = h("div");

  el.append(backLink(hr ? "#/recruitment" : "#/recruitment"),
    pageHead(candName(c), statusBadge(c.status, c.online), deleteButton(me, "candidate", c.id, () => { location.hash = "#/recruitment?tab=candidates"; })),
    h("p", { class: "sub" }, [posName(c), deptName(c)].filter(Boolean).join(" · ")),
    c.status === "hired" && c.emp_no ? h("div", { class: "note", "data-hired": c.emp_no }, t("rc_hired_as"), " ",
      c.employee_id ? h("a", { href: `#/staff/${c.employee_id}`, dir: "ltr" }, h("b", null, c.emp_no)) : h("b", { dir: "ltr" }, c.emp_no)) : null,
    c.purged_at ? h("div", { class: "note warn" }, t("rc_purged")) : null,
    msgBox);

  // ---------- details ----------
  if (hr) {
    const row = (k, v, attrs = {}) => h("div", null, h("span", { class: "sub" }, t(k), ": "), h("span", attrs, v || "—"));
    el.append(h("section", { class: "card", "data-card": "details" },
      h("div", { class: "row" }, h("h2", { class: "grow" }, t("rc_details")),
        me.user.role === "admin" ? h("button", { class: "btn small", type: "button", "data-act": "delete-messages", onclick: () => deleteDialog("messages", c.id, { done: reload }) }, "🗑 ", t("rd_title_messages")) : null,
        !c.purged_at ? h("button", { class: "btn small", type: "button", "data-act": "edit", onclick: () => editDialog(c, reload) }, "✏️ ", t("edit")) : null),
      h("div", { class: "fields" },
        row("rc_name_ar", c.name_ar, { dir: "rtl" }), row("rc_name_en", c.name_en, { dir: "ltr" }),
        row("rc_mobile", c.mobile, { dir: "ltr" }), row("rc_email", c.email, { dir: "ltr" }),
        row("rc_lang", c.lang === "en" ? "English" : c.lang === "ar" ? "العربية" : t("rc_lang_auto")),
        row("rc_position_ar", c.position_ar, { dir: "rtl" }), row("rc_position_en", c.position_en, { dir: "ltr" }),
        row("rc_department", deptName(c)), row("rc_source", `${t("rc_src_" + c.source)}${c.source_note ? ` · ${c.source_note}` : ""}`),
        row("rc_vacancy", c.vacancy_id ? vacName({ title_ar: c.vacancy_ar, title_en: c.vacancy_en }) : t("rc_vac_none")), c.ref_no ? row("rc_ref_no", c.ref_no, { dir: "ltr" }) : null,
        row("rc_civil_id", c.civil_id, { dir: "ltr" }), row("rc_passport_no", c.passport_no, { dir: "ltr" }),
        row("rc_nationality", c.nationality), row("rc_dob", c.dob ? dmy(c.dob) : ""), row("rc_gender", c.gender ? t("rc_g_" + c.gender) : "")),
      c.notes ? h("p", { dir: "auto", style: { whiteSpace: "pre-line" } }, c.notes) : null,
      c.answers && c.answers.length ? h("div", { "data-answers": "" }, h("h3", null, t("rc_answers")), h("dl", { class: "rc-answers" }, c.answers.map((a) =>
        [h("dt", null, nm({ name_ar: a.ar, name_en: a.en })), h("dd", { dir: "auto", style: { whiteSpace: "pre-line" } }, a.answer || "—")]))) : null,
      c.status_reason ? h("p", { class: "note" }, t("rc_reason"), ": ", h("span", { dir: "auto" }, c.status_reason)) : null,
      !closed && !["signed"].includes(c.status) && !c.purged_at ? statusRow(c, reload, msgBox) : null));
  }

  // ---------- files ----------
  if (hr || d.files.length) {
    const fileRow = (f) => h("div", { class: "row", "data-file": f.id },
      h("a", { class: "grow", href: `/api/rec-files/${f.id}`, target: "_blank", rel: "noopener", dir: "auto" }, "📄 ", f.name),
      h("span", { class: "badge b-muted" }, t("rc_fk_" + f.kind)), h("span", { class: "sub" }, dmy(f.uploaded_at)),
      hr ? h("button", { class: "btn small", type: "button", "aria-label": t("delete"), "data-act": "delete-file", onclick: async () => {
        if (me.user.role === "admin") { deleteDialog("file", f.id, { done: reload }); return; } // Admin: what goes, and type the name
        if (!(await confirm(t("rc_file_delete_q"), { danger: true }))) return;
        try { await api.del(`/api/rec-files/${f.id}`); reload(); } catch (e) { toast(errText(e), "bad"); }
      } }, "🗑️") : null);
    const up = (kind) => async (f) => { await api.upload(`/api/candidates/${id}/files?kind=${kind}&name=${encodeURIComponent(f.name)}`, f); toast(t("saved")); reload(); };
    el.append(h("section", { class: "card", "data-card": "files" }, h("h2", null, t("rc_files")),
      hr && !c.purged_at ? h("div", { class: "row", style: { flexWrap: "wrap", gap: "8px" } },
        fileButton(["📎 ", t("rc_upload_cv")], DOC_ACCEPT, up("cv"), { primary: true, attrs: { "data-up": "cv" } }),
        fileButton(["📎 ", t("rc_upload_other")], DOC_ACCEPT, up("other"), { attrs: { "data-up": "other" } }),
        fileButton(["🪪 ", t("rc_upload_civil_id")], ID_ACCEPT, (f) => readId(c, f, "civil_id", reload), { camera: true, attrs: { "data-up": "civil_id" } }),
        fileButton(["🛂 ", t("rc_upload_passport")], ID_ACCEPT, (f) => readId(c, f, "passport", reload), { attrs: { "data-up": "passport" } })) : null,
      hr ? h("p", { class: "sub" }, t("rc_id_hint")) : null,
      d.files.length ? h("div", { class: "list" }, d.files.map(fileRow)) : empty(t("rc_no_files"))));
  }

  // ---------- interviews ----------
  el.append(h("section", { class: "card", "data-card": "interviews" },
    h("div", { class: "row" }, h("h2", { class: "grow" }, t("rc_interviews")),
      hr && !closed && c.status !== "signed" && !c.purged_at ? h("button", { class: "btn small primary", type: "button", "data-act": "schedule", onclick: () => scheduleDialog(c, msgBox, reload) }, "📅 ", t("rc_schedule")) : null),
    d.interviews.length ? h("div", { class: "list" }, d.interviews.map((i) => interviewCard(i, me, hr, reload, c))) : empty(t("rc_no_interviews"))));

  // ---------- results ----------
  if (d.sees_results && d.results) {
    el.append(h("section", { class: "card", "data-card": "results" }, h("h2", null, t("rc_results")),
      d.results.forms.length ? resultsView(d.results, { onCorrect: hr ? (f) => correctDialog(f, d.results.criteria, reload) : null,
        onDelete: me.user.role === "admin" ? (f) => deleteDialog("assessment", f.id, { done: reload }) : null }) : empty(t("rc_no_results"))));
  }

  // ---------- the hiring decision ----------
  const pending = d.proposals.find((p) => p.decision === "pending");
  const canPropose = hr && !closed && !["offer", "signed"].includes(c.status) && !pending && !c.purged_at;
  if (hr || d.is_ceo) {
    el.append(h("section", { class: "card", "data-card": "decision" },
      h("div", { class: "row" }, h("h2", { class: "grow" }, t("rc_decision")),
        canPropose ? h("button", { class: "btn small primary", type: "button", "data-act": "propose", onclick: () => proposeDialog(c, d, reload) }, "👍 ", t("rc_propose")) : null),
      h("p", { class: "sub" }, d.steps.ceo_approval ? t("rc_decision_hint") : t("rc_decision_off")),
      d.proposals.length ? h("div", { class: "list" }, d.proposals.map((p) => h("div", { class: "card", "data-proposal": p.id },
        h("div", { class: "row" }, h("span", { class: `badge ${p.decision === "approved" ? "b-approved" : p.decision === "returned" ? "b-returned" : "b-pending"}`, "data-decision": p.decision }, t("rc_dec_" + p.decision)),
          h("span", { class: "sub grow" }, dateTime(p.at))),
        h("p", { dir: "auto", style: { whiteSpace: "pre-line" } }, p.summary),
        p.note ? h("p", { class: "note" }, h("span", { dir: "auto" }, p.note)) : null,
        p.decision === "pending" && d.is_ceo ? h("div", { class: "row end" },
          h("button", { class: "btn", type: "button", "data-act": "return", onclick: () => decide(p, "returned", reload) }, "↩️ ", t("rc_return")),
          h("button", { class: "btn primary", type: "button", "data-act": "approve", onclick: () => decide(p, "approved", reload) }, "✅ ", t("rc_approve"))) : null))) : empty(t("rc_no_proposals"))));
  }

  // ---------- contracts ----------
  if (hr) {
    const inProgress = d.contracts.some((x) => ["draft", "returned", "signing"].includes(x.status));
    const canNew = ["offer", "signed"].includes(c.status) && !inProgress;
    el.append(h("section", { class: "card", "data-card": "contracts" },
      h("div", { class: "row" }, h("h2", { class: "grow" }, t("rc_contracts")),
        canNew ? h("button", { class: "btn small primary", type: "button", "data-act": "new-contract", onclick: () => newContract(c) }, "📝 ", t("rc_new_contract")) : null),
      !canNew && !d.contracts.length ? h("p", { class: "sub" }, t("rc_contract_after_approval")) : null,
      d.contracts.length ? h("div", { class: "list" }, d.contracts.map((x) => h("div", { class: "row", style: { gap: "8px" } }, h("a", { class: "card row grow", href: `#/contract/${x.id}`, "data-contract": x.id, style: { textDecoration: "none", color: "inherit" } },
        h("b", { class: "grow", dir: "ltr" }, contractNo(x)), h("span", { class: "sub" }, t(x.kind === "addendum" ? "rc_kind_addendum" : "rc_kind_contract")), contractState(x)),
        deleteButton(me, "contract", x.id, reload, { label: false })))) : null));
  }
}

function editDialog(c, done) {
  const inp = (name, attrs = {}) => h("input", { name, value: c[name] || "", dir: "auto", ...attrs });
  Promise.all([api.get("/api/departments").catch(() => ({ items: [] })), api.get("/api/job-descriptions").catch(() => ({ items: [] })), api.get("/api/vacancies").catch(() => ({ items: [] }))]).then(([deps, jds, vacs]) => {
    const notes = h("textarea", { name: "notes", rows: 3, dir: "auto" }, c.notes || "");
    // linked to an open vacancy (the one it has stays in the list even when it is closed)
    const vlist = vacs.items.filter((v) => v.status === "open" || Number(v.id) === Number(c.vacancy_id));
    const srcs = HAND_SOURCES.includes(c.source) ? HAND_SOURCES : [...HAND_SOURCES, c.source];
    const jobs = jds.items.filter((j) => j.active !== 0);
    recDialog(t("rc_edit_candidate"), [
      rfield(t("rc_name_ar"), inp("name_ar", { dir: "rtl" }), { req: true, either: "name_en", hint: t("rc_either_hint") }), field(t("rc_name_en"), inp("name_en", { dir: "ltr" })),
      field(t("rc_mobile"), inp("mobile", { type: "tel", dir: "ltr" }), { req: true }), field(t("rc_email"), inp("email", { type: "email", dir: "ltr" })),
      field(t("rc_lang"), select("lang", [["", t("rc_lang_auto")], ["ar", "العربية"], ["en", "English"]], c.lang || ""), { hint: t("rc_lang_hint") }),
      withNote(field(t("rc_vacancy"), select("vacancy_id", [["", t("rc_vac_none")], ...vlist.map((v) => [v.id, vacName(v)])], c.vacancy_id || ""), { hint: t("rc_vacancy_hint"), full: true }),
        !vlist.length && emptyList("rc_no_open_vac", "#/recruitment?tab=vacancies", "rc_go_vacancies")),
      rfield(t("rc_position_ar"), inp("position_ar", { dir: "rtl" }), { req: true, either: "position_en", hint: t("rc_either_hint") }), field(t("rc_position_en"), inp("position_en", { dir: "ltr" })),
      withNote(field(t("rc_department"), select("department_id", [["", "—"], ...deps.items.map((x) => [x.id, nm(x)])], c.department_id || "")),
        !deps.items.length && emptyList("rc_no_depts", "#/departments", "rc_go_departments")),
      withNote(field(t("rc_job"), select("job_id", [["", "—"], ...jobs.map((j) => [j.id, nm(j, "title")])], c.job_id || "")),
        !jobs.length && emptyList("rc_no_jobs", "#/recruitment/jobs", "rc_go_jobs")),
      field(t("rc_source"), select("source", srcs.map((s) => [s, t("rc_src_" + s)]), c.source)), field(t("rc_source_note"), inp("source_note")),
      field(t("rc_civil_id"), inp("civil_id", { dir: "ltr" })), field(t("rc_passport_no"), inp("passport_no", { dir: "ltr" })),
      field(t("rc_nationality"), inp("nationality")), field(t("rc_dob"), inp("dob", { type: "date" })),
      field(t("rc_gender"), select("gender", [["", "—"], ["male", t("rc_g_male")], ["female", t("rc_g_female")]], c.gender || "")),
      field(t("rc_notes"), notes, { full: true })], async (form) => {
      await api.put(`/api/candidates/${c.id}`, Object.fromEntries(new FormData(form).entries()));
      done();
    });
  });
}

/** HR moves the candidate: interviewing ↔ shortlisted, or closes it (a reason; the polite message to the candidate). */
function statusRow(c, done, msgBox) {
  const move = (to) => async () => { try { await api.post(`/api/candidates/${c.id}/status`, { status: to }); done(); } catch (e) { toast(errText(e), "bad"); } };
  const close = (to) => () => {
    const reason = h("textarea", { name: "reason", rows: 3, dir: "auto", required: true });
    const send = h("input", { type: "checkbox", name: "send_message", checked: to === "rejected", style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } });
    recDialog(t(to === "rejected" ? "rc_reject" : "rc_withdraw"), [field(t("rc_reason"), reason, { full: true, req: true }),
      to === "rejected" ? h("label", { class: "row", style: { gap: "8px" } }, send, t("rc_send_reject_msg")) : null], async () => {
      const r = await api.post(`/api/candidates/${c.id}/status`, { status: to, reason: reason.value, send_message: to === "rejected" && send.checked });
      done();
      if (r.message) setTimeout(() => document.querySelector("main .view")?.prepend(messageNote(r.message)), 300);
    }, { okText: t(to === "rejected" ? "rc_reject" : "rc_withdraw"), wide: false });
  };
  const can = ["new", "interviewing", "shortlisted"].filter((s) => s !== c.status && c.status !== "offer");
  return h("div", { class: "row", style: { flexWrap: "wrap", gap: "8px", marginTop: "10px" } },
    h("span", { class: "sub" }, t("rc_move_to"), ":"),
    can.map((s) => h("button", { class: "btn small", type: "button", "data-move": s, onclick: move(s) }, t("rc_st_" + s))),
    h("button", { class: "btn small", type: "button", "data-move": "rejected", onclick: close("rejected") }, "✖ ", t("rc_reject")),
    h("button", { class: "btn small", type: "button", "data-move": "withdrawn", onclick: close("withdrawn") }, t("rc_withdraw")));
}

/** The civil ID / passport: uploaded, read automatically; HR ticks what to keep. */
async function readId(c, file, type, done) {
  const r = await api.upload(`/api/candidates/${c.id}/id-document?doc_type=${type}&name=${encodeURIComponent(file.name)}`, file);
  const found = Object.entries(r.found || {});
  if (!found.length) { toast(t("rc_id_nothing_read"), "bad"); done(); return; }
  const boxes = found.map(([k, v]) => {
    const inp = h("input", { name: k, value: v, dir: k.endsWith("_ar") ? "rtl" : "ltr", type: k === "dob" ? "date" : "text" });
    const tick = h("input", { type: "checkbox", checked: true, style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } });
    return { k, inp, tick, el: field(t("rc_f_" + k), h("div", { class: "row", style: { gap: "8px" } }, tick, inp), { hint: c[k] && c[k] !== v ? t("rc_id_was", { n: c[k] }) : null }) };
  });
  recDialog(t("rc_id_check"), boxes.map((b) => b.el), async () => {
    const body = Object.fromEntries(boxes.filter((b) => b.tick.checked).map((b) => [b.k, b.inp.value]));
    if (Object.keys(body).length) await api.put(`/api/candidates/${c.id}`, body);
    done();
  }, { note: t("rc_id_check_hint"), okText: t("rc_id_apply") });
}

/** Schedule an interview, or (iv given) change a scheduled one's time, place or panel: a moved interview sends the
 * candidate a new invitation and tells the panel. */
async function scheduleDialog(c, msgBox, done, iv = null) {
  const [emps, S] = await Promise.all([api.get("/api/employees?status=active"), api.get("/api/recruitment/settings").catch(() => ({ settings: { places: [] } }))]);
  const at = h("input", { type: "datetime-local", name: "at", value: iv ? String(iv.at).slice(0, 16) : "" });
  // the type is required and shows only the fields it needs: a listed place (its Google Maps link comes from Settings ›
  // Recruitment), online (the meeting link), or another place (typed, with its Maps link)
  const places = (S.settings.places || []).filter((p) => p.active !== false);
  const def = places.find((p) => p.default) || places[0];
  // an older interview without a type: taken from what it has
  const ivKind = !iv ? "" : iv.kind || (iv.place_id && iv.place_id !== "other" ? "place" : iv.online_link && !iv.place ? "online" : "other");
  const kindSel = select("kind", [["", t("rc_kind_choose")], ["place", t("rc_kind_place")], ["online", t("rc_kind_online")], ["other", t("rc_kind_other")]], ivKind);
  const ivPlace = iv && ivKind === "place" && places.some((p) => String(p.id) === String(iv.place_id)) ? iv.place_id : null;
  const placeSel = select("place_id", places.map((p) => [p.id, [p.ar, p.en].filter(Boolean).join(" · ")]), ivPlace || (def ? def.id : ""));
  const mapsShow = h("div", { class: "sub rc-maps-show", dir: "ltr", "data-maps": "" });
  const showMaps = () => { const p = places.find((x) => String(x.id) === placeSel.value); mapsShow.replaceChildren(p && p.maps ? h("a", { href: p.maps, target: "_blank", rel: "noopener noreferrer" }, "📍 ", p.maps) : h("span", { dir: "auto" }, t("rc_place_maps_none"))); };
  placeSel.addEventListener("change", showMaps); showMaps();
  const placeIdField = withNote(rfield(t("rc_c_place"), placeSel, { name: "place_id", req: true, full: true, hint: t("rc_place_maps") }), !places.length && emptyList("rc_no_places", "#/recruitment?tab=settings", "rc_go_places"));
  placeIdField.append(mapsShow);
  const place = h("input", { name: "place", dir: "auto", placeholder: t("rc_place_type"), value: iv && ivKind === "other" ? iv.place || "" : "" });
  const placeField = rfield(t("rc_place_other_box"), place, { name: "place", req: true });
  const maps = h("input", { name: "maps_url", type: "url", dir: "ltr", placeholder: "https://maps.app.goo.gl/…", value: iv ? iv.maps_url || "" : "" });
  const mapsField = rfield(t("rc_maps_url"), maps, { name: "maps_url", hint: t("rc_maps_url_hint") });
  const link = h("input", { name: "online_link", type: "url", dir: "ltr", placeholder: "https://", value: iv ? iv.online_link || "" : "" });
  const linkField = rfield(t("rc_online_link"), link, { name: "online_link", req: true, full: true, hint: t("rc_online_link_req_hint") });
  // a hidden field is also switched off, so what it holds is neither checked nor sent
  const showKind = () => { const k = kindSel.value; placeIdField.hidden = placeSel.disabled = k !== "place"; placeField.hidden = mapsField.hidden = place.disabled = maps.disabled = k !== "other"; linkField.hidden = link.disabled = k !== "online"; };
  // a new type: the message about the old type's field goes
  kindSel.addEventListener("change", () => { showKind(); const f = kindSel.closest("form"); if (f) { clearMarks(f); const e = f.querySelector(".form-error"); if (e) e.textContent = ""; } });
  showKind();
  const note = h("textarea", { name: "note", rows: 2, dir: "auto" }, iv ? iv.note || "" : "");
  const onPanel = new Set(iv ? iv.panel.map((p) => Number(p.employee_id)) : []);
  const q = h("input", { type: "search", placeholder: t("search"), dir: "auto" });
  const panelBoxes = emps.items.map((e) => ({ e, box: h("input", { type: "checkbox", value: e.id, checked: onPanel.has(Number(e.id)), style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } }) }));
  const panelList = h("div", { class: "rc-panel", style: { maxHeight: "220px", overflow: "auto", border: "1px solid var(--line)", borderRadius: "8px", padding: "6px" } },
    panelBoxes.map(({ e, box }) => h("label", { class: "row", style: { gap: "8px" }, "data-emp": e.id }, box, `${nm(e)} (${e.emp_no})`)));
  q.addEventListener("input", () => { const s = q.value.trim().toLowerCase(); for (const el of panelList.children) el.hidden = !!s && !el.textContent.toLowerCase().includes(s); });
  const invite = h("input", { type: "checkbox", name: "invite_candidate", checked: iv ? !!iv.invited_at : true, style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } });
  recDialog(t(iv ? "rc_iv_move" : "rc_schedule"), [field(t("rc_c_when"), at, { req: true }),
    rfield(t("rc_kind"), kindSel, { name: "kind", req: true, hint: t("rc_kind_hint") }),
    placeIdField, placeField, mapsField, linkField, field(t("rc_iv_note"), note),
    withNote(rfield(t("rc_panel"), h("div", null, q, panelList), { name: "panel", req: true, choice: true, full: true, hint: t("rc_panel_hint") }),
      !emps.items.length && emptyList("rc_no_staff", "#/staff", "rc_go_staff")),
    h("label", { class: "row", style: { gap: "8px" } }, invite, t(iv ? "rc_invite_again" : "rc_invite_candidate"))], async () => {
    const panel = panelBoxes.filter((x) => x.box.checked).map((x) => Number(x.e.id));
    const k = kindSel.value;
    const body = { at: at.value, kind: k, place_id: k === "place" ? placeSel.value : "", place: k === "other" ? place.value : "",
      maps_url: k === "other" ? maps.value : "", online_link: k === "online" ? link.value : "", note: note.value, panel, invite_candidate: invite.checked };
    const r = iv ? await api.put(`/api/interviews/${iv.id}`, body) : await api.post(`/api/candidates/${c.id}/interviews`, body);
    done();
    if (r.message) setTimeout(() => document.querySelector("main .view")?.prepend(messageNote(r.message)), 300);
  });
}

function interviewCard(i, me, hr, done, c) {
  const mine = me.employee && i.panel.some((p) => p.employee_id === me.employee.id);
  const setStatus = (status) => async () => {
    try { await api.put(`/api/interviews/${i.id}`, { status }); done(); } catch (e) { toast(errText(e), "bad"); }
  };
  // cancel: the candidate can be told, in their language (ticked when they were invited)
  const cancel = () => {
    const tell = h("input", { type: "checkbox", name: "notify_candidate", checked: !!i.invited_at && i.status === "scheduled", style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } });
    recDialog(t("rc_iv_cancel"), [h("p", null, t("rc_iv_cancel_q")), i.status === "scheduled" ? h("label", { class: "row", style: { gap: "8px" } }, tell, t("rc_iv_tell_cancel")) : null], async () => {
      const r = await api.put(`/api/interviews/${i.id}`, { status: "cancelled", notify_candidate: tell.checked });
      done();
      if (r.message) setTimeout(() => document.querySelector("main .view")?.prepend(messageNote(r.message)), 300);
    }, { okText: t("rc_iv_cancel"), wide: false });
  };
  return h("div", { class: "card", "data-interview": i.id },
    h("div", { class: "row" }, h("b", { class: "grow" }, "📅 ", whenText(i.at)),
      i.status !== "scheduled" ? h("span", { class: `badge ${i.status === "cancelled" ? "b-cancelled" : "b-approved"}` }, t("rc_iv_" + i.status)) : null),
    h("div", { class: "fam-sub", dir: "auto" }, i.online_link ? h("a", { href: i.online_link, target: "_blank", rel: "noopener", dir: "ltr" }, i.online_link) : i.place || "—",
      i.maps_url ? [" · ", h("a", { href: i.maps_url, target: "_blank", rel: "noopener noreferrer", dir: "ltr" }, "📍 ", t("rc_maps_url"))] : null),
    i.note ? h("div", { class: "fam-sub", dir: "auto" }, i.note) : null,
    h("div", { class: "row", style: { flexWrap: "wrap", gap: "6px", marginTop: "6px" } }, i.panel.map((p) =>
      h("span", { class: `badge ${p.submitted_at ? "b-approved" : "b-pending"}`, "data-panel": p.employee_id }, nm(p), " · ", t(p.submitted_at ? "rc_submitted" : "rc_not_submitted")))),
    h("div", { class: "row end", style: { marginTop: "6px", flexWrap: "wrap", gap: "6px" } },
      mine ? h("a", { class: "btn small primary", href: `#/assessment/${i.id}` }, t("rc_my_form")) : null,
      hr && i.status === "scheduled" ? h("button", { class: "btn small", type: "button", onclick: setStatus("done") }, "✅ ", t("rc_iv_mark_done")) : null,
      hr && i.status === "scheduled" && !i.panel.some((p) => p.submitted_at) ? h("button", { class: "btn small", type: "button", "data-act": "move-interview", onclick: () => scheduleDialog(c, null, done, i) }, "🔁 ", t("rc_iv_move")) : null,
      hr && i.status !== "cancelled" && !i.panel.some((p) => p.submitted_at) ? h("button", { class: "btn small", type: "button", "data-act": "cancel-interview", onclick: cancel }, t("rc_iv_cancel")) : null,
      deleteButton(me, "interview", i.id, done)));
}

function correctDialog(f, criteria, done) {
  const cName = (c) => nm({ name_ar: c.ar, name_en: c.en });
  const sels = criteria.map((c) => ({ c, sel: select(`score_${c.key}`, [1, 2, 3, 4, 5].map((n) => [n, String(n)]), (f.scores[c.key] || {}).score || 3),
    com: h("input", { value: (f.scores[c.key] || {}).comment || "", dir: "auto" }) }));
  const rec = select("recommendation", ["hire", "maybe", "reject"].map((k) => [k, t("rc_rec_" + k)]), f.recommendation || "maybe");
  const reason = h("textarea", { name: "reason", rows: 2, dir: "auto", required: true });
  recDialog(t("rc_correct"), [...sels.map(({ c, sel, com }) => field(cName(c), h("div", { class: "row", style: { gap: "8px" } }, sel, com))),
    field(t("rc_recommendation"), rec), field(t("rc_correct_reason"), reason, { full: true, req: true })], async () => {
    await api.post(`/api/assessments/${f.id}/correct`, { reason: reason.value, recommendation: rec.value,
      scores: Object.fromEntries(sels.map(({ c, sel, com }) => [c.key, { score: Number(sel.value), comment: com.value }])) });
    done();
  }, { note: t("rc_correct_hint") });
}

function proposeDialog(c, d, done) {
  const r = d.results;
  const summary = h("textarea", { name: "summary", rows: 5, dir: "auto", required: true },
    r && r.overall !== null ? `${t("rc_overall")}: ${r.overall} / 5 · ${t("rc_rec_hire")}: ${r.recommendations.hire} · ${t("rc_rec_maybe")}: ${r.recommendations.maybe} · ${t("rc_rec_reject")}: ${r.recommendations.reject}\n` : "");
  recDialog(t("rc_propose"), [field(t("rc_propose_summary"), summary, { full: true, req: true })], async () => {
    await api.post(`/api/candidates/${c.id}/propose`, { summary: summary.value });
    done();
  }, { note: d.steps.ceo_approval ? t("rc_propose_hint") : t("rc_decision_off"), okText: t("rc_propose") });
}

function decide(p, decision, done) {
  const note = h("textarea", { name: "note", rows: 3, dir: "auto", required: decision === "returned" });
  recDialog(t(decision === "approved" ? "rc_approve" : "rc_return"), [field(t(decision === "approved" ? "rc_note_optional" : "rc_return_why"), note, { full: true, req: decision === "returned" })], async () => {
    await api.post(`/api/proposals/${p.id}/decide`, { decision, note: note.value });
    done();
  }, { okText: t(decision === "approved" ? "rc_approve" : "rc_return"), wide: false });
}

async function newContract(c) {
  const jds = await api.get("/api/job-descriptions").catch(() => ({ items: [] }));
  const job = select("job_id", [["", t("rc_no_job")], ...jds.items.filter((j) => j.active !== 0).map((j) => [j.id, nm(j, "title")])], c.job_id || "");
  recDialog(t("rc_new_contract"), [withNote(field(t("rc_job"), job, { hint: t("rc_job_hint") }), !jds.items.some((j) => j.active !== 0) && emptyList("rc_no_jobs", "#/recruitment/jobs", "rc_go_jobs"))], async () => {
    const r = await api.post(`/api/candidates/${c.id}/contracts`, job.value ? { job_id: Number(job.value) } : {});
    location.hash = `#/contract/${r.contract.id}`;
  }, { okText: t("rc_create"), wide: false });
}
