// القوانين واللوائح · Laws & regulations: #/law lists the alerts (Admin, HR, the CEO, the legal advisor);
// #/law/<id> is one alert — what changed, the article and its link, the conflicting company rule, the suggested change
// (AI analysis — confirm with legal advisor), every earlier step, and the actions of whoever holds it now:
// legal advisor → HR → CEO; a rule kept in the code then needs a system update by Admin.
import { api } from "../api.js";
import { t, getLang } from "../i18n.js";
import { h, pageHead, backLink, toast, errText, dmy, dateTime, field, empty, confirm } from "../ui.js";
import { render as rerender, refreshMe } from "../app.js";
import { alertRows, lawStatus, srcName } from "../law-settings.js";

const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const val = (v) => (v === null || v === undefined ? "—" : typeof v === "object" ? Object.entries(v).map(([k, x]) => `${k}: ${typeof x === "object" && x ? JSON.stringify(x) : x}`).join(" · ") : String(v));
const L = (o, k) => (getLang() === "ar" ? o[`${k}_ar`] || o[`${k}_en`] : o[`${k}_en`] || o[`${k}_ar`]) || "";

export async function render(el, p, { me }) {
  if (!p.id) return list(el, me);
  const { alert: a } = await api.get(`/api/law/alerts/${p.id}`);
  const ai = a.ai || {};
  const src = a.source || {};
  el.append(backLink("#/law"), pageHead(t("law_alert_title", { n: a.id }), lawStatus(a.status)));

  // what it is
  el.append(h("section", { class: "card law-alert" },
    h("div", { class: "note warn", "data-law": "ai-note" }, "🤖 ", t("law_ai_confirm")),
    !ai.available ? h("div", { class: "note bad" }, t("law_ai_na"), ai.error ? ` (${ai.error})` : "") : null,
    h("div", { class: "law-facts" },
      h("div", null, h("span", { class: "muted" }, t("law_source")), " ", h("b", null, srcName(src.name)), src.number ? ` (${src.number})` : ""),
      h("div", null, h("span", { class: "muted" }, t("law_what")), " ", h("b", null, t("law_kind_" + a.kind)), a.article_no ? ` · ${t("law_article", { n: a.article_no })}` : ""),
      a.link ? h("div", null, h("span", { class: "muted" }, t("law_link")), " ", h("a", { href: a.link, target: "_blank", rel: "noopener", dir: "ltr" }, a.link)) : null,
      h("div", null, h("span", { class: "muted" }, t("law_effective")), " ", h("b", null, a.effective_date ? dmy(a.effective_date) : t("law_effective_unknown"))),
      h("div", null, h("span", { class: "muted" }, t("law_raised")), " ", dateTime(a.created_at)),
      a.waiting_days !== null ? h("div", null, h("span", { class: "muted" }, t("law_holder_since")), " ", dmy(a.holder_since), a.waiting_days > 3 ? h("span", { class: "badge b-rejected" }, " ", t("law_waiting", { n: a.waiting_days })) : null) : null),
    L(ai, "summary") ? h("p", { class: "law-summary" }, h("b", null, t("law_summary")), " ", L(ai, "summary")) : null,
    a.old_text || a.article_text ? h("div", { class: "law-texts" },
      a.old_text ? h("div", { class: "law-text old" }, h("h3", null, t("law_old_text")), h("p", null, a.old_text)) : null,
      a.article_text ? h("div", { class: "law-text new" }, h("h3", null, a.kind === "changed" ? t("law_new_text") : a.article_title || t("law_text")), h("p", null, a.article_text)) : null) : null));

  // the company rules in conflict, and the suggested change
  const conflicts = ai.conflicts || [];
  el.append(h("section", { class: "card", "data-law": "conflicts" }, h("h2", null, t("law_conflicts")),
    conflicts.length ? conflicts.map((c) => h("div", { class: "law-conflict" },
      h("b", null, L(c, "rule_label")), h("div", null, h("span", { class: "muted" }, t("law_current")), " ", val(c.current)),
      L(c, "law_requires") ? h("div", null, h("span", { class: "muted" }, t("law_requires")), " ", L(c, "law_requires")) : null,
      L(c, "suggested") ? h("div", null, h("span", { class: "muted" }, t("law_suggested")), " ", L(c, "suggested")) : null,
      c.target ? h("div", { class: "note" }, "⚙️ ", t("law_setting_change", { s: c.target.setting, from: val(c.current), to: val(c.target.value) }))
        : h("div", { class: "note warn" }, "🛠️ ", t("law_code_rule")))) : empty(ai.available ? t("law_no_conflict_found") : t("law_ai_na_short"))));

  // what the CEO's approval will change (or changed)
  if (a.changes && a.changes.length) el.append(h("section", { class: "card", "data-law": "changes" }, h("h2", null, a.status === "ceo" ? t("law_will_change") : t("law_changed")),
    h("table", { class: "table" }, h("thead", null, h("tr", null, h("th", null, t("law_setting")), h("th", null, t("law_from")), h("th", null, t("law_to")))),
      h("tbody", null, a.changes.map((c) => h("tr", null, h("td", { dir: "ltr" }, c.setting), h("td", null, val(c.from)), h("td", null, h("b", null, val(c.value)))))))));
  if (a.code_rules && a.code_rules.length && ["ceo", "needs_update", "done"].includes(a.status)) el.append(h("section", { class: "card", "data-law": "order" }, h("h2", null, t("law_order")),
    h("p", { class: "sub" }, a.status === "needs_update" ? t("law_needs_update_hint") : t("law_order_hint")),
    a.code_rules.map((c) => h("div", { class: "law-order" }, h("pre", { dir: "ltr" }, c.order_text),
      h("button", { class: "btn small", type: "button", onclick: () => navigator.clipboard?.writeText(c.order_text).then(() => toast(t("law_copied")), () => {}) }, t("law_copy"))))));

  // earlier steps (everyone on the path sees them)
  el.append(h("section", { class: "card", "data-law": "steps" }, h("h2", null, t("law_steps")),
    a.steps.length ? h("ol", { class: "law-steps" }, a.steps.map((s) => h("li", null,
      h("b", null, t("law_step_" + s.step)), " · ", t("law_act_" + s.action), " · ", h("span", { class: "muted" }, `${getLang() === "ar" ? s.name_ar : s.name_en} · ${dateTime(s.at)}`),
      s.comment ? h("p", null, s.comment) : null,
      s.proposed && s.proposed.text ? h("p", null, h("span", { class: "muted" }, t("law_proposed")), " ", s.proposed.text) : null,
      s.effective_date ? h("p", null, h("span", { class: "muted" }, t("law_effective")), " ", dmy(s.effective_date)) : null,
      s.file_id ? h("a", { href: `/api/law/files/${s.file_id}`, target: "_blank", rel: "noopener" }, "📎 ", s.file_name || t("law_file")) : null))) : empty(t("law_no_steps"))));

  if (a.mine) el.append(actions(a));
}

function actions(a) {
  const comment = h("textarea", { name: "law_comment", rows: 4 });
  const file = h("input", { type: "file", name: "law_step_file", accept: ".pdf,.docx,application/pdf," + WORD });
  const send = async (action, extra = {}) => {
    let file_id = null;
    const f = file.files && file.files[0];
    try {
      if (f) file_id = (await api.upload(`/api/law/files?name=${encodeURIComponent(f.name)}`, f, f.type ? {} : { "content-type": WORD })).file.id;
      await api.post(`/api/law/alerts/${a.id}/step`, { action, comment: comment.value.trim(), file_id, ...extra });
      toast(t("saved")); await refreshMe(); rerender();
    } catch (e) { toast(errText(e), "bad"); }
  };
  const btn = (k, cls, fn) => h("button", { class: `btn ${cls}`, type: "button", "data-law-step": k, onclick: fn }, t("law_btn_" + k));
  const box = h("section", { class: "card law-act", "data-law": "act" });
  if (a.status === "advisor") {
    box.append(h("h2", null, t("law_your_step_advisor")), a.as_hr_for_advisor ? h("div", { class: "note warn" }, t("law_hr_for_advisor")) : null,
      h("div", { class: "fields" }, field(t("law_opinion"), comment, { full: true, req: true, hint: t("law_opinion_hint") }), field(t("law_attach"), file, { full: true })),
      h("div", { class: "row end" }, btn("no_conflict", "", () => send("no_conflict")), btn("opinion", "primary", () => send("opinion"))));
  } else if (a.status === "hr") {
    const proposed = h("textarea", { name: "law_proposed", rows: 3 }), eff = h("input", { type: "date", name: "law_eff", value: a.effective_date || "" });
    // the settings the CEO's approval would change (from the AI); HR can untick one or change its value
    const targets = ((a.ai && a.ai.conflicts) || []).filter((c) => c.target);
    const rows = targets.map((c) => { const on = h("input", { type: "checkbox", checked: true }), v = h("input", { value: String(c.target.value), dir: "ltr", style: { maxWidth: "120px" } }); return { c, on, v }; });
    const changes = () => rows.filter((r) => r.on.checked).map((r) => ({ setting: r.c.target.setting, value: typeof r.c.target.value === "number" ? Number(r.v.value) : typeof r.c.target.value === "boolean" ? r.v.value === "true" : r.v.value }));
    box.append(h("h2", null, t("law_your_step_hr")),
      h("div", { class: "fields" }, field(t("law_impact"), comment, { full: true, req: true, hint: t("law_impact_hint") }), field(t("law_proposed"), proposed, { full: true }), field(t("law_effective"), eff), field(t("law_attach"), file)),
      rows.length ? h("div", { class: "law-targets" }, h("h3", null, t("law_will_change")), rows.map((r) => h("label", { class: "row" }, r.on, h("span", { dir: "ltr" }, r.c.target.setting), "→", r.v))) : null,
      h("div", { class: "row end" },
        btn("return", "", async () => { const why = await confirm(t("law_return_q"), { input: t("law_reason"), required: true }); if (why) { comment.value = why; send("return"); } }),
        btn("ignore", "danger", async () => { const why = await confirm(t("law_ignore_q"), { input: t("law_reason"), required: true, danger: true }); if (why) { comment.value = why; send("ignore"); } }),
        btn("impact", "primary", () => send("impact", { proposed_text: proposed.value.trim(), effective_date: eff.value || null, changes: rows.length ? changes() : undefined }))));
  } else if (a.status === "ceo") {
    box.append(h("h2", null, t("law_your_step_ceo")), h("p", { class: "sub" }, t("law_ceo_hint")),
      h("div", { class: "fields" }, field(t("law_comment"), comment, { full: true })),
      h("div", { class: "row end" },
        btn("return", "", async () => { const why = await confirm(t("law_return_q"), { input: t("law_reason"), required: true }); if (why) { comment.value = why; send("return"); } }),
        btn("reject", "danger", async () => { const why = await confirm(t("law_reject_q"), { input: t("law_reason"), required: true, danger: true }); if (why) { comment.value = why; send("reject"); } }),
        btn("approve", "ok", async () => { if (await confirm(t("law_approve_q"))) send("approve"); })));
  } else if (a.status === "needs_update") {
    box.append(h("h2", null, t("law_your_step_admin")), h("div", { class: "fields" }, field(t("law_comment"), comment, { full: true })),
      h("div", { class: "row end" }, btn("done", "primary", () => send("done"))));
  }
  return box;
}

async function list(el, me) {
  const { alerts } = await api.get("/api/law/alerts");
  const mine = alerts.filter((a) => a.mine), rest = alerts.filter((a) => !a.mine);
  el.append(pageHead(t("law_title"), me.law && me.law.settings && me.user.role === "admin" ? h("a", { class: "btn small", href: "#/settings?tab=law" }, t("law_settings_link")) : null),
    h("div", { class: "note" }, "🤖 ", t("law_ai_note")),
    h("section", { class: "card" }, h("h2", null, t("law_for_me")), alertRows(mine)),
    h("section", { class: "card" }, h("h2", null, t("law_all")), alertRows(rest)));
}
