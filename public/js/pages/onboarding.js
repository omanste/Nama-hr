// الموظفون الجدد / New employees (HR, Admin): profiles to review (the submitted details beside the uploaded documents —
// Approve, or Return with a note), incomplete profiles (activated, not sent yet: days waiting) and those waiting for
// activation (link sent, or expired — Resend).
import { api } from "../api.js";
import { t, nm, getLang, tx } from "../i18n.js";
import { h, empty, toast, errText, confirm, dmy, dateTime, pageHead, num, viewFile } from "../ui.js";
import { keepQuery, qget } from "../nav.js";
import { countryName } from "../countries.js";
import { relations, relationText } from "../relation.js";
import { ibanText, bankName } from "../banks.js";
import { obStatusPill, sendDialog } from "../onboard-send.js";
import { refreshMe } from "../app.js";

const TABS = ["review", "incomplete", "activation"];
const LABEL = { emergency_name: "emergency_person", photo_file_id: "ob_step_photo" };
const DOC_LABEL = { civil_front: "ob_front", civil_back: "ob_back_side", passport: "ob_passport_file", visa: "ob_visa_file", photo: "ob_step_photo" };

export async function render(el, _p, { can, query }) {
  if (!can.edit()) throw { status: 403 };
  let tab = TABS.includes(qget(query, "tab")) ? qget(query, "tab") : "review";
  const rels = await relations();
  const tabsEl = h("div", { class: "tabs", role: "tablist" });
  const box = h("div");
  el.append(pageHead(t("ob_list_title"), h("a", { class: "btn primary", href: "#/staff/new" }, t("ob_add_new"))), tabsEl, box);

  const show = (k, v) => {
    if (v === null || v === undefined || v === "") return "—";
    if (k === "nationality") return countryName(v, getLang());
    if (k === "gender") return t("g_" + v);
    if (k === "emergency_relation") return relationText(v, rels);
    if (k === "bank_iban") return ibanText(v);
    if (k === "bank_name") return bankName(v) || v;
    if (/_expiry$|^dob$/.test(k)) return dmy(v);
    return String(v);
  };
  const who = (x) => h("div", { class: "grow" }, h("b", { dir: "auto" }, nm(x)), " ", h("span", { class: "dep-code", dir: "ltr" }, x.emp_no),
    h("div", { class: "fam-sub" }, [tx(x.job_title), getLang() === "ar" ? x.dept_ar || x.dept_en : x.dept_en || x.dept_ar, x.join_date ? `${t("f_join_date")}: ${dmy(x.join_date)}` : null].filter(Boolean).join(" · ")));

  const reviewItem = (x, reload) => {
    const rows = Object.entries(x.changes || {}).filter(([k]) => k !== "photo_file_id");
    const docs = Object.entries((x.draft && x.draft.files) || {}).filter(([, id]) => id).map(([role, id]) => ({ role, f: (x.files || []).find((f) => f.id === id) || { id, name: `#${id}` } }));
    return h("section", { class: "card ob-review", "data-emp": x.employee_id },
      h("div", { class: "row" }, who(x), obStatusPill(x.status), h("span", { class: "sub" }, t("ob_submitted_on", { d: dateTime(x.submitted_at) }))),
      h("div", { class: "ob-review-grid" },
        h("div", null, h("h3", null, t("ob_values")),
          h("div", { class: "table-wrap" }, h("table", null, h("tbody", null, rows.map(([k, [, v]]) => h("tr", null, h("th", null, t(LABEL[k] || "f_" + k)), h("td", { dir: "auto" }, show(k, v)))))))),
        h("div", null, h("h3", null, t("ob_docs")),
          h("div", { class: "ob-docs" }, docs.map(({ role, f }) => h("figure", { class: "ob-doc" },
            f.mime && f.mime.startsWith("image/") ? h("img", { src: `/api/files/${f.id}?w=800`, alt: t(DOC_LABEL[role] || "document"), loading: "lazy" }) : h("div", { class: "ob-doc-pdf" }, "📄"),
            h("figcaption", null, t(DOC_LABEL[role] || "document"), " ", h("button", { class: "btn small", type: "button", onclick: () => viewFile(f) }, t("view")))))))),
      h("div", { class: "row end" },
        h("button", { class: "btn", type: "button", "data-act": "return", onclick: async () => {
          const note = await confirm(t("ob_return"), { input: t("ob_return_note"), required: true, okText: t("ob_return"), danger: true });
          if (!note) return;
          try { await api.post(`/api/onboarding/${x.employee_id}/return`, { note }); toast(t("ob_returned_ok")); reload(); } catch (er) { toast(errText(er), "bad"); }
        } }, "↩️ ", t("ob_return")),
        h("button", { class: "btn primary", type: "button", "data-act": "approve", onclick: async () => {
          if (!(await confirm(t("ob_approve_confirm"), { okText: t("ob_approve") }))) return;
          try { await api.post(`/api/onboarding/${x.employee_id}/approve`); toast(t("ob_approved_ok")); reload(); } catch (er) { toast(errText(er), "bad"); }
        } }, "✅ ", t("ob_approve"))));
  };
  const simpleItem = (x, reload) => h("div", { class: "item ob-item", "data-emp": x.employee_id },
    h("a", { class: "grow", href: `#/staff/${x.employee_id}` }, who(x)),
    h("div", { class: "row" }, obStatusPill(x.status),
      x.days_waiting !== null && x.days_waiting !== undefined ? h("span", { class: `badge ${x.days_waiting >= 3 ? "b-rejected" : "b-pending"}`, "data-days": x.days_waiting }, t("ob_days_waiting", { n: num(x.days_waiting) })) : null,
      x.status === "returned" && x.note ? h("span", { class: "fam-sub", dir: "auto" }, x.note) : null,
      x.status === "sent" && x.expires_at ? h("span", { class: "sub" }, t("ob_valid_until", { d: dateTime(x.expires_at) })) : null,
      x.last_sent ? h("span", { class: "sub" }, `${t("ob_ch_" + x.last_sent.channel)} · ${dateTime(x.last_sent.at)}`) : null,
      ["not_sent", "sent", "expired"].includes(x.status) ? h("button", { class: `btn small ${x.status === "expired" ? "primary" : ""}`, type: "button", "data-act": "resend",
        onclick: () => sendDialog({ id: x.employee_id, name_ar: x.name_ar, name_en: x.name_en }, null, reload) }, "📨 ", t(x.status === "not_sent" ? "ob_send" : "ob_resend")) : null));

  async function load() {
    const r = await api.get(`/api/onboarding?list=${tab}`);
    tabsEl.replaceChildren(...TABS.map((k) => h("button", { type: "button", role: "tab", class: `tab ${k === tab ? "active" : ""}`, "aria-selected": String(k === tab), "data-tab": k,
      onclick: () => { tab = k; keepQuery({ tab: k }); load(); } }, t("ob_tab_" + k), " ", h("span", { class: "badge" }, num(r.counts[k] || 0)),
      k === "activation" && r.counts.expired ? h("span", { class: "badge b-rejected" }, `${num(r.counts.expired)} ⏱`) : null)));
    const reload = () => { load(); refreshMe(); };
    box.replaceChildren(r.items.length ? (tab === "review" ? h("div", null, r.items.map((x) => reviewItem(x, reload))) : h("div", { class: "list" }, r.items.map((x) => simpleItem(x, reload)))) : empty(t("ob_none")));
  }
  await load();
}
