// Settings › Recruitment (التوظيف, order §7B): the contract template (versioned; the Admin approves a new version; it is
// kept on the server only, never in the repository), the step switches, who sees the assessments, how long a rejected
// candidate's details are kept, the assessment criteria, the stamp on the annexes and the policies-annex versions, the
// messages sent to candidates (Arabic and English), and auto-translation with its glossary. Each card has its own Save.
import { api } from "./api.js";
import { t } from "./i18n.js";
import { h, field, toast, errText, dmy, num } from "./ui.js";
import { render as rerender } from "./app.js";

const STEPS = ["interviews", "ceo_approval", "ceo_sign", "chairman_sign"];
const VIEWERS = ["hr", "admin", "ceo", "chairman", "interviewers", "hiring_manager"];
const MSGS = [["invite", "{name} {position} {when} {place}"], ["reminder", "{name} {position} {when} {place}"], ["cancel", "{name} {position} {when}"], ["sign", "{name} {link}"], ["otp", "{code}"], ["reject", "{name} {position}"]];

function markDirty(card) {
  const mark = () => { if (!card.classList.contains("dirty")) { card.classList.add("dirty"); card.querySelector("h2")?.append(h("span", { class: "badge b-pending st-dirty" }, t("st_unsaved"))); } };
  card.addEventListener("input", mark);
  card.addEventListener("change", (e) => { if (e.target.type !== "file") mark(); });
  return card;
}
const put = async (body) => { try { await api.put("/api/recruitment/settings", body); toast(t("saved")); rerender(); } catch (e) { toast(errText(e), "bad"); } };
const saveRow = (fn) => h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: fn }, t("save")));
const check = (name, on) => h("input", { type: "checkbox", name, checked: !!on, style: { width: "22px", height: "22px", minHeight: "0", flex: "none" } });

export function recruitmentTab() {
  const box = h("div", { class: "rset-wrap" }, h("section", { class: "card", "data-own-save": "" }, h("p", { class: "sub" }, t("loading"))));
  (async () => {
    try {
      const [S, T] = await Promise.all([api.get("/api/recruitment/settings"), api.get("/api/recruitment/template")]);
      box.replaceChildren(templateCard(T, S.admin), stepsCard(S.settings), placesCard(S.settings), viewersCard(S.settings), criteriaCard(S.settings), contractCard(S.settings),
        messagesCard(S.settings), translateCard(S), careersCard(S.settings), recaptchaCard(S.settings));
    } catch (e) { box.replaceChildren(h("div", { class: "note bad" }, errText(e))); }
  })();
  return box;
}

// 1. the contract template
function templateCard(T, isAdmin) {
  const cur = T.current;
  const out = h("div");
  const report = (r) => {
    if (!r) return null;
    const has = r.has || {};
    return h("div", { class: "rset-report" },
      h("p", null, t("rset_tpl_keys", { n: num(r.keys), p: num(r.places) })),
      r.unknown && r.unknown.length ? h("div", { class: "note bad" }, h("b", null, t("rset_tpl_unknown")), " ", h("span", { dir: "ltr" }, r.unknown.map((k) => `{{${k}}}`).join(", ")))
        : h("p", { class: "sub" }, "✓ ", t("rset_tpl_all_known")),
      h("div", { class: "rset-has" }, Object.entries(has).map(([k, v]) => h("span", { class: `badge ${v ? "b-approved" : "b-muted"}`, dir: "ltr" }, v ? "✓ " : "— ", `{{${k}}}`))));
  };
  const pick = h("input", { type: "file", accept: ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document", hidden: true, onchange: async () => {
    const f = pick.files[0]; pick.value = "";
    if (!f) return;
    try {
      const r = await api.upload(`/api/recruitment/template?name=${encodeURIComponent(f.name)}`, f.type ? f : new File([f], f.name, { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
      toast(r.status === "approved" ? t("rset_tpl_in_use", { v: r.version }) : t("rset_tpl_pending", { v: r.version }));
      out.replaceChildren(h("h3", null, t("rset_tpl_check")), report(r.report));
      setTimeout(rerender, 2500);
    } catch (e) {
      const miss = e && e.missing;
      out.replaceChildren(h("div", { class: "note bad" }, errText(e), miss ? h("div", { dir: "ltr" }, miss.map((k) => `{{${k}}}`).join(", ")) : null));
    }
  } });
  const dl = (v) => h("a", { class: "btn small", href: `/api/recruitment/template?download=1${v ? `&version=${v}` : ""}`, download: "" }, "⬇ ", t("download"));
  const approve = async (v) => { try { await api.post(`/api/recruitment/template/${v}/approve`); toast(t("rset_tpl_approved", { v })); rerender(); } catch (e) { toast(errText(e), "bad"); } };
  const ST = { approved: "b-approved", pending: "b-pending", retired: "b-muted" };
  const rows = [...(T.versions || [])].reverse().map((v) => h("tr", null,
    h("td", null, h("b", null, `v${v.version}`), v.current ? h("span", { class: "badge b-approved", style: { marginInlineStart: "6px" } }, t("rset_tpl_current")) : null),
    h("td", { dir: "ltr" }, v.name || "—"),
    h("td", null, h("span", { class: `badge ${ST[v.status] || ""}` }, t(`rset_tpl_st_${v.status}`))),
    h("td", null, dmy(v.uploaded_at)),
    h("td", { class: "rset-actions" }, dl(v.version), isAdmin && !v.current && v.status !== "retired" ? h("button", { class: "btn small primary", type: "button", onclick: () => approve(v.version) }, "✓ ", t("rset_tpl_approve")) : null)));
  return h("section", { class: "card", "data-own-save": "", id: "rec-template", "data-export": "nama-contract-template" },
    h("h2", null, "📄 ", t("rset_tpl")),
    h("p", { class: "sub" }, t("rset_tpl_hint")),
    h("div", { class: "note" }, "🔒 ", t("rset_tpl_private")),
    h("p", null, cur ? t("rset_tpl_now", { v: cur.version, d: dmy(cur.approved_at || cur.uploaded_at) }) : h("span", { class: "badge b-pending" }, t("rset_tpl_none"))),
    T.pdf_engine ? null : h("div", { class: "note bad" }, t("rset_no_engine")),
    rows.length ? h("div", { class: "table-wrap" }, h("table", null,
      h("thead", null, h("tr", null, [t("rset_tpl_version"), t("rset_tpl_file"), t("rset_tpl_status"), t("rset_tpl_date"), ""].map((x) => h("th", null, x)))), h("tbody", null, rows))) : null,
    cur && T.report ? h("details", null, h("summary", null, t("rset_tpl_check")), report(T.report)) : null,
    out,
    h("div", { class: "row end", style: { marginTop: "12px" } }, pick,
      h("button", { class: "btn primary", type: "button", onclick: () => pick.click() }, "⬆ ", t(cur ? "rset_tpl_upload_new" : "rset_tpl_upload"))),
    h("p", { class: "sub" }, isAdmin ? t("rset_tpl_admin_hint") : t("rset_tpl_hr_hint")));
}

// 2. the steps (all ON by default)
function stepsCard(s) {
  const boxes = STEPS.map((k) => [k, check(`step_${k}`, s.steps[k] !== false)]);
  return markDirty(h("section", { class: "card", id: "rec-steps" }, h("h2", null, "🪜 ", t("rset_steps")), h("p", { class: "sub" }, t("rset_steps_hint")),
    h("div", { class: "rset-list" }, boxes.map(([k, b]) => h("label", { class: "rset-check" }, b, h("span", null, h("b", null, t(`rset_step_${k}`)), h("span", { class: "sub" }, t(`rset_step_${k}_hint`)))))),
    saveRow(() => put({ steps: Object.fromEntries(boxes.map(([k, b]) => [k, b.checked])) }))));
}

// the interview places: Arabic and English, the Google Maps link (sent to the candidate with the place), active or not
// (no delete: a place in use stays readable), one default
function placesCard(s) {
  const list = h("div", { class: "rset-rows", "data-places": "" });
  const row = (p = {}) => {
    const def = h("input", { type: "radio", name: "place_default", checked: !!p.default, "aria-label": t("rset_place_default"), style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } });
    const act = check("active", p.active !== false);
    const r = h("div", { class: "rset-row rset-place", "data-place": p.id || "" },
      h("input", { name: "ar", value: p.ar || "", placeholder: t("rset_place_ar"), "aria-label": t("rset_place_ar"), dir: "rtl" }),
      h("input", { name: "en", value: p.en || "", placeholder: t("rset_place_en"), "aria-label": t("rset_place_en"), dir: "ltr" }),
      h("label", { class: "row rset-mini" }, act, t("rset_place_active")),
      h("label", { class: "row rset-mini" }, def, t("rset_place_default")),
      h("input", { name: "maps", type: "url", value: p.maps || "", placeholder: `${t("rset_place_maps")} · https://maps.app.goo.gl/…`, "aria-label": t("rset_place_maps"), dir: "ltr", class: "rset-maps" }));
    r.addEventListener("input", () => r.classList.remove("invalid"));
    list.append(r);
    return r;
  };
  (s.places || []).forEach((p) => row(p));
  const err = h("div", { class: "form-error", role: "alert" });
  const save = () => {
    err.textContent = "";
    const rows = [...list.children], read = rows.map((r) => ({ id: r.dataset.place || undefined, ar: r.querySelector("[name=ar]").value.trim(), en: r.querySelector("[name=en]").value.trim(),
      maps: r.querySelector("[name=maps]").value.trim(), active: r.querySelector("[name=active]").checked, default: r.querySelector("[name=place_default]").checked }));
    // a row left empty: named and marked red (a new empty row is just dropped)
    const bad = read.findIndex((p, i) => !p.ar && !p.en && rows[i].dataset.place);
    if (bad >= 0) { rows[bad].classList.add("invalid"); err.textContent = t("rset_place_need"); rows[bad].querySelector("input").focus(); return; }
    const badMaps = read.findIndex((p) => p.maps && !/^https?:\/\/\S+\.\S+$/i.test(p.maps));
    if (badMaps >= 0) { rows[badMaps].classList.add("invalid"); err.textContent = t("rset_place_maps_bad"); rows[badMaps].querySelector("[name=maps]").focus(); return; }
    put({ places: read.filter((p) => p.ar || p.en) });
  };
  return markDirty(h("section", { class: "card", id: "rec-places" }, h("h2", null, "📍 ", t("rset_places")), h("p", { class: "sub" }, t("rset_places_hint")),
    list.children.length ? null : h("p", { class: "sub", "data-no-places": "" }, t("rset_places_none")), list,
    h("button", { class: "btn small", type: "button", "data-act": "add-place", onclick: () => row({ active: true, default: !list.children.length }).querySelector("input").focus() }, "＋ ", t("rset_place_add")),
    err, saveRow(save)));
}

// the public careers page (#/careers): on by default
function careersCard(s) {
  const on = check("careers_on", !s.careers || s.careers.on !== false);
  return markDirty(h("section", { class: "card", id: "rec-careers" }, h("h2", null, "🌐 ", t("rset_careers")), h("p", { class: "sub" }, t("rset_careers_hint")),
    h("label", { class: "rset-check" }, on, h("span", null, h("b", null, t("rset_careers_on")))),
    saveRow(() => put({ careers: { on: on.checked } }))));
}

// reCAPTCHA for the public application form: the keys are kept here (the secret encrypted, shown by its last characters),
// never in the repository
function recaptchaCard(s) {
  const rc = s.recaptcha || {};
  const site = h("input", { name: "site_key", value: rc.site_key || "", dir: "ltr", autocomplete: "off", spellcheck: "false" });
  const secret = h("input", { name: "secret", type: "password", dir: "ltr", autocomplete: "new-password", placeholder: rc.secret_saved ? `•••• ${rc.secret_last4 || ""}` : "" });
  const ready = rc.site_key && rc.secret_saved;
  return markDirty(h("section", { class: "card", id: "rec-recaptcha" }, h("h2", null, "🛡 ", t("rset_recaptcha")), h("p", { class: "sub" }, t("rset_recaptcha_hint")),
    h("div", { class: `note ${ready ? "" : "warn"}`, "data-recaptcha": ready ? "on" : "off" }, t(ready ? "rset_recaptcha_on" : "rset_recaptcha_off")),
    h("div", { class: "fields" }, field(t("rset_recaptcha_site"), site), field(t("rset_recaptcha_secret"), secret, { hint: rc.secret_saved ? t("rset_recaptcha_saved", { n: rc.secret_last4 || "" }) : t("rset_recaptcha_secret_hint") })),
    h("div", { class: "row end", style: { marginTop: "12px", gap: "8px" } },
      ready ? h("button", { class: "btn", type: "button", onclick: () => put({ recaptcha: { clear: true } }) }, t("rset_recaptcha_clear")) : null,
      h("button", { class: "btn primary", type: "button", onclick: () => put({ recaptcha: { site_key: site.value.trim(), ...(secret.value.trim() ? { secret: secret.value.trim() } : {}) } }) }, t("save")))));
}

// 3. who sees the assessments · 4. retention
function viewersCard(s) {
  const boxes = VIEWERS.map((k) => [k, check(`viewer_${k}`, (s.viewers || []).includes(k))]);
  const months = h("input", { type: "number", name: "retention_months", min: 1, max: 60, value: s.retention_months || 6, dir: "ltr" });
  return markDirty(h("section", { class: "card", id: "rec-viewers" }, h("h2", null, "👁 ", t("rset_viewers")), h("p", { class: "sub" }, t("rset_viewers_hint")),
    h("div", { class: "rset-list" }, boxes.map(([k, b]) => h("label", { class: "rset-check" }, b, h("span", null, h("b", null, t(`rset_v_${k}`)), k === "interviewers" || k === "hiring_manager" ? h("span", { class: "sub" }, t(`rset_v_${k}_hint`)) : null)))),
    h("h3", null, "🗑 ", t("rset_retention")),
    h("div", { class: "fields" }, field(t("rset_retention_months"), months, { hint: t("rset_retention_hint") })),
    saveRow(() => put({ viewers: boxes.filter(([, b]) => b.checked).map(([k]) => k), retention_months: Number(months.value) }))));
}

// 5. the assessment criteria
function criteriaCard(s) {
  const list = h("div", { class: "rset-rows" });
  const row = (c = {}) => {
    const r = h("div", { class: "rset-row" },
      h("input", { name: "key", value: c.key || "", placeholder: t("rset_crit_key"), "aria-label": t("rset_crit_key"), dir: "ltr", class: "rset-key" }),
      h("input", { name: "ar", value: c.ar || "", placeholder: t("cs_ar"), "aria-label": t("cs_ar"), dir: "rtl" }),
      h("input", { name: "en", value: c.en || "", placeholder: t("cs_en"), "aria-label": t("cs_en"), dir: "ltr" }),
      h("button", { class: "btn small", type: "button", "aria-label": t("delete"), title: t("delete"), onclick: () => { r.remove(); list.dispatchEvent(new Event("input", { bubbles: true })); } }, "✕"));
    list.append(r);
  };
  (s.criteria || []).forEach(row);
  const read = () => [...list.children].map((r) => ({ key: r.querySelector("[name=key]").value.trim(), ar: r.querySelector("[name=ar]").value.trim(), en: r.querySelector("[name=en]").value.trim() })).filter((c) => c.ar || c.en);
  return markDirty(h("section", { class: "card", id: "rec-criteria" }, h("h2", null, "⭐ ", t("rset_criteria")), h("p", { class: "sub" }, t("rset_criteria_hint")), list,
    h("button", { class: "btn small", type: "button", onclick: () => row() }, "＋ ", t("rset_add_criterion")),
    saveRow(() => put({ criteria: read() }))));
}

// 6. the stamp on the annexes · the policies-annex versions
function contractCard(s) {
  const n = h("input", { type: "number", name: "stamp_annexes", min: 0, max: 10, value: s.stamp_annexes ?? 0, dir: "ltr" });
  const pol = Array.from({ length: 8 }, (_, i) => h("input", { name: `policy_${i}`, value: (s.policies || [])[i] || "", dir: "ltr", placeholder: "v1.0" }));
  return markDirty(h("section", { class: "card", id: "rec-annexes" }, h("h2", null, "📑 ", t("rset_annexes")),
    h("div", { class: "fields" }, field(t("rset_stamp_annexes"), n, { hint: t("rset_stamp_annexes_hint") })),
    h("h3", null, t("rset_policies")), h("p", { class: "sub" }, t("rset_policies_hint")),
    h("div", { class: "fields" }, pol.map((x, i) => field(t("rset_policy_n", { n: i + 1 }), x))),
    saveRow(() => put({ stamp_annexes: Number(n.value), policies: pol.map((x) => x.value.trim()) }))));
}

// 7. the messages to candidates
function messagesCard(s) {
  const areas = {};
  const block = ([k, vars]) => {
    areas[`${k}_ar`] = h("textarea", { name: `${k}_ar`, rows: 4, dir: "rtl" }); areas[`${k}_ar`].value = s.messages[`${k}_ar`] || "";
    areas[`${k}_en`] = h("textarea", { name: `${k}_en`, rows: 4, dir: "ltr" }); areas[`${k}_en`].value = s.messages[`${k}_en`] || "";
    return h("div", { class: "cs-pair" }, h("div", { class: "cs-pair-head" }, h("b", null, t(`rset_msg_${k}`)), h("span", { class: "sub", dir: "ltr" }, vars)),
      h("div", { class: "fields" }, field(t("cs_ar"), areas[`${k}_ar`]), field(t("cs_en"), areas[`${k}_en`])));
  };
  return markDirty(h("section", { class: "card", id: "rec-messages" }, h("h2", null, "💬 ", t("rset_messages")), h("p", { class: "sub" }, t("rset_messages_hint")),
    MSGS.map(block),
    saveRow(() => put({ messages: Object.fromEntries(Object.entries(areas).map(([k, a]) => [k, a.value])) }))));
}

// 8. auto-translation and its glossary
function translateCard(S) {
  const s = S.settings;
  const auto = check("translate_auto", s.translate && s.translate.auto !== false);
  const list = h("div", { class: "rset-rows" });
  const row = (g = {}) => {
    const r = h("div", { class: "rset-row two" },
      h("input", { name: "ar", value: g.ar || "", placeholder: t("cs_ar"), "aria-label": t("cs_ar"), dir: "rtl" }),
      h("input", { name: "en", value: g.en || "", placeholder: t("cs_en"), "aria-label": t("cs_en"), dir: "ltr" }),
      h("button", { class: "btn small", type: "button", "aria-label": t("delete"), title: t("delete"), onclick: () => { r.remove(); list.dispatchEvent(new Event("input", { bubbles: true })); } }, "✕"));
    list.append(r);
  };
  (s.glossary || []).forEach(row);
  const read = () => [...list.children].map((r) => ({ ar: r.querySelector("[name=ar]").value.trim(), en: r.querySelector("[name=en]").value.trim() })).filter((g) => g.ar && g.en);
  return markDirty(h("section", { class: "card", id: "rec-translate" }, h("h2", null, "🌐 ", t("rset_translate")),
    h("div", { class: `note${S.ai ? "" : " bad"}` }, S.ai ? `🤖 ${t("rset_ai_on")}` : `✋ ${t("rset_ai_off")}`, " ", h("a", { href: "#/settings/ai" }, t("rset_ai_link"))),
    h("label", { class: "rset-check" }, auto, h("span", null, h("b", null, t("rset_auto")), h("span", { class: "sub" }, t("rset_auto_hint")))),
    h("p", { class: "sub" }, t("rset_privacy")),
    h("h3", null, t("rset_glossary")), h("p", { class: "sub" }, t("rset_glossary_hint")), list,
    h("button", { class: "btn small", type: "button", onclick: () => row() }, "＋ ", t("rset_add_term")),
    h("p", { class: "sub" }, t("rset_memory", { n: num(S.memory || 0) })),
    saveRow(() => put({ translate: { auto: auto.checked }, glossary: read() }))));
}
