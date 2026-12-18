// Settings › Laws & regulations (Admin): the legal advisor, the sources (a link checked every week, or an uploaded PDF /
// Word file), "Check now", the date of the last check, and every alert with its decision. Nothing here changes a
// setting: an alert goes legal advisor → HR → CEO (the alert page, #/law/<id>).
import { api } from "./api.js";
import { t, nm } from "./i18n.js";
import { h, toast, errText, confirm, dmy, dateTime, select, field, empty } from "./ui.js";

const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const fileOk = (f) => f && (f.type === "application/pdf" || f.type === WORD || /\.docx$/i.test(f.name));
/** A source's name in the page language ("عربي · English" as stored for the two laws). */
export const srcName = (n) => { const p = String(n || "").split(" · "); return p.length === 2 ? nm({ name_ar: p[0], name_en: p[1] }) : String(n || ""); };
export const lawStatus = (s) => h("span", { class: `badge law-st law-st-${s}` }, t("law_st_" + s));

/** The alerts as a list (Settings tab, the Laws & regulations page and Approvals). */
export function alertRows(alerts) {
  if (!alerts.length) return empty(t("law_no_alerts"));
  return h("div", { class: "law-list", role: "list" }, alerts.map((a) => h("a", { class: "law-row", role: "listitem", href: `#/law/${a.id}`, "data-law": a.id },
    h("div", { class: "law-row-main" },
      h("b", null, a.article_no ? t("law_article", { n: a.article_no }) : t("law_kind_" + a.kind)), " · ", h("span", null, srcName(a.source_name)),
      a.source_number ? h("span", { class: "muted" }, ` (${a.source_number})`) : null),
    h("div", { class: "law-row-meta" },
      h("span", { class: "muted" }, t("law_kind_" + a.kind)),
      a.conflicts ? h("span", { class: "badge b-rejected" }, t("law_n_conflicts", { n: a.conflicts })) : h("span", { class: "badge" }, t("law_no_conflict_found")),
      !a.ai_available ? h("span", { class: "badge b-pending" }, t("law_ai_na_short")) : null,
      lawStatus(a.status), a.mine ? h("span", { class: "badge b-pending" }, t("law_yours")) : null,
      a.waiting_days > 3 ? h("span", { class: "badge b-rejected" }, t("law_waiting", { n: a.waiting_days })) : null,
      h("span", { class: "muted" }, dmy(a.created_at))))));
}

export function lawTab() {
  const box = h("div", { class: "law-tab" }, h("section", { class: "card" }, h("p", { class: "sub" }, t("loading"))));
  const load = async () => {
    try {
      const [st, { sources }, { alerts }, emps] = await Promise.all([api.get("/api/law/status"), api.get("/api/law/sources"), api.get("/api/law/alerts"), api.get("/api/employees?status=active")]);
      draw(st, sources, alerts, emps.items);
    } catch (e) { box.replaceChildren(h("div", { class: "note bad" }, errText(e))); }
  };
  const run = async (fn, msg = t("saved")) => { try { const r = await fn(); toast(msg); await load(); return r; } catch (e) { toast(errText(e), "bad"); return null; } };

  function draw(st, sources, alerts, emps) {
    // 1. the last check and "Check now"
    const checkBtn = h("button", { class: "btn primary", type: "button", "data-law-act": "check", onclick: async () => {
      checkBtn.disabled = true; checkBtn.textContent = t("law_checking");
      const r = await run(() => api.post("/api/law/check"), t("law_checked"));
      if (r) { const n = r.results.reduce((s, x) => s + x.alerts.length, 0), bad = r.results.filter((x) => !x.ok).length; toast(n ? t("law_new_alerts", { n }) : bad ? t("law_check_failed_n", { n: bad }) : t("law_no_changes"), bad ? "bad" : "ok"); }
      checkBtn.disabled = false; checkBtn.textContent = t("law_check_now");
    } }, t("law_check_now"));
    const status = h("section", { class: "card", id: "law-status", "data-own-save": "" }, h("h2", null, "⚖️ ", t("law_title")),
      h("p", { class: "sub" }, t("law_intro")),
      h("div", { class: "law-facts" },
        h("div", null, h("span", { class: "muted" }, t("law_last_check")), " ", h("b", { "data-law": "last-check" }, st.last_check ? dateTime(st.last_check) : t("law_never"))),
        h("div", null, h("span", { class: "muted" }, t("law_weekly")), " ", h("b", null, t("law_weekly_when"))),
        h("div", null, h("span", { class: "muted" }, t("law_ai")), " ", h("b", null, st.ai ? t("law_ai_on") : t("law_ai_off")))),
      st.unreachable && st.unreachable.length ? h("div", { class: "note bad" }, t("law_unreachable", { list: st.unreachable.map((s) => srcName(s.name)).join("، ") })) : null,
      h("div", { class: "note" }, "🤖 ", t("law_ai_note")),
      h("div", { class: "row end" }, checkBtn));

    // 2. the legal advisor (a member of staff with a portal login)
    const adv = select("law_advisor", [["", t("law_no_advisor")], ...emps.map((e) => [e.id, `${nm(e)} (${e.emp_no})`])], st.advisor ? st.advisor.id : "");
    const advisor = h("section", { class: "card", id: "law-advisor", "data-own-save": "" }, h("h2", null, t("law_advisor")), h("p", { class: "sub" }, t("law_advisor_hint")),
      h("div", { class: "fields" }, field(t("law_advisor"), adv)),
      st.advisor && !st.advisor_has_login ? h("div", { class: "note bad" }, t("law_advisor_no_login")) : null,
      h("div", { class: "row end" }, h("button", { class: "btn primary", type: "button", "data-law-act": "advisor", onclick: () => run(() => api.put("/api/law/advisor", { employee_id: adv.value ? Number(adv.value) : null })) }, t("save"))));

    // 3. the sources
    const TYPES = ["law", "decision", "regulation"].map((k) => [k, t("law_type_" + k)]);
    const nName = h("input", { name: "law_name", placeholder: t("law_name_ph") }), nType = select("law_doc_type", TYPES, "law"), nNo = h("input", { name: "law_number", placeholder: "53/2023" });
    const nDate = h("input", { type: "date", name: "law_issued" }), nUrl = h("input", { type: "url", name: "law_url", placeholder: "https://qanoon.om/p/…", dir: "ltr" });
    const nFile = h("input", { type: "file", name: "law_file", accept: ".pdf,.docx,application/pdf," + WORD });
    const meta = () => ({ name: nName.value.trim(), doc_type: nType.value, number: nNo.value.trim(), issued_date: nDate.value || null });
    const add = h("div", { class: "law-add" }, h("h3", null, t("law_add")),
      h("div", { class: "fields" }, field(t("law_name"), nName, { req: true }), field(t("law_doc_type"), nType), field(t("law_number"), nNo), field(t("law_issued"), nDate),
        field(t("law_url"), nUrl, { hint: t("law_url_hint"), full: true }), field(t("law_file"), nFile, { hint: t("law_file_hint"), full: true })),
      h("div", { class: "row end" }, h("button", { class: "btn primary", type: "button", "data-law-act": "add", onclick: async (e) => {
        const m = meta();
        if (!m.name) return toast(t("law_need_name"), "bad");
        const f = nFile.files[0];
        if (!nUrl.value.trim() && !f) return toast(t("law_need_link_or_file"), "bad");
        e.target.disabled = true; e.target.textContent = t("law_reading");
        if (f) {
          if (!fileOk(f)) { e.target.disabled = false; e.target.textContent = t("law_add_btn"); return toast(t("law_file_types"), "bad"); }
          const q = new URLSearchParams(Object.entries({ ...m, file_name: f.name }).filter(([, v]) => v));
          await run(() => api.upload(`/api/law/sources/file?${q}`, f, f.type ? {} : { "content-type": WORD }), t("law_added"));
        } else await run(() => api.post("/api/law/sources", { ...m, url: nUrl.value.trim() }), t("law_added"));
        e.target.disabled = false; e.target.textContent = t("law_add_btn");
      } }, t("law_add_btn"))));
    const srcRow = (s) => {
      const up = h("input", { type: "file", accept: ".pdf,.docx,application/pdf," + WORD, hidden: true, onchange: async () => {
        const f = up.files[0]; if (!f) return;
        if (!fileOk(f)) return toast(t("law_file_types"), "bad");
        const r = await run(() => api.upload(`/api/law/sources/${s.id}/upload?file_name=${encodeURIComponent(f.name)}`, f, f.type ? {} : { "content-type": WORD }), t("law_uploaded"));
        if (r) toast(r.changed ? t("law_new_alerts", { n: r.alerts.length }) : t("law_no_changes"));
      } });
      return h("div", { class: `law-src${s.active ? "" : " off"}${s.parent_id ? " child" : ""}`, "data-src": s.id },
        h("div", { class: "law-src-main" },
          h("b", null, srcName(s.name)), " ", h("span", { class: "badge" }, t("law_type_" + s.doc_type)), s.number ? h("span", { class: "muted" }, ` ${s.number}`) : null,
          s.issued_date ? h("span", { class: "muted" }, ` · ${dmy(s.issued_date)}`) : null,
          s.unreachable ? h("span", { class: "badge b-rejected" }, "⚠ ", t("law_unreachable_short")) : null, !s.active ? h("span", { class: "badge" }, t("law_paused")) : null),
        h("div", { class: "law-src-meta muted" },
          s.kind === "link" ? h("a", { href: s.url, target: "_blank", rel: "noopener", dir: "ltr" }, s.url) : h("span", null, "📄 ", t("law_kind_file")),
          " · ", t("law_versions", { n: s.versions.length }),
          s.versions[0] ? ` · ${t("law_articles", { n: s.versions[0].articles })} · ${dateTime(s.versions[0].at)}` : "",
          s.last_check_at ? ` · ${t("law_checked_at", { d: dateTime(s.last_check_at) })}` : "",
          s.last_error ? h("div", { class: "field-err" }, s.last_error) : null),
        h("div", { class: "row law-src-acts" },
          s.kind === "link" ? h("button", { class: "btn small", type: "button", onclick: async (e) => { e.target.disabled = true; const r = await run(() => api.post(`/api/law/check?source=${s.id}`), t("law_checked")); if (r) toast(r.results[0].ok ? (r.results[0].alerts.length ? t("law_new_alerts", { n: r.results[0].alerts.length }) : t("law_no_changes")) : r.results[0].error, r.results[0].ok ? "ok" : "bad"); } }, t("law_check_one")) : null,
          h("button", { class: "btn small", type: "button", onclick: () => up.click() }, t("law_upload_newer")), up,
          h("button", { class: "btn small", type: "button", onclick: () => run(() => api.put(`/api/law/sources/${s.id}`, { active: !s.active })) }, s.active ? t("law_pause") : t("law_resume"))));
    };
    const srcCard = h("section", { class: "card", id: "law-sources", "data-own-save": "" }, h("h2", null, t("law_sources")), h("p", { class: "sub" }, t("law_sources_hint")),
      h("div", { class: "law-srcs" }, sources.map(srcRow)), add);

    // 4. the alerts and their decisions
    const alertCard = h("section", { class: "card", id: "law-alerts", "data-own-save": "" }, h("h2", null, t("law_alerts")), h("p", { class: "sub" }, t("law_alerts_hint")), alertRows(alerts));
    box.replaceChildren(status, alertCard, advisor, srcCard);
  }
  load();
  return box;
}
