// What the contract screens share: the status badge, the signers' progress, a PDF in a pop-up (the browser's own viewer;
// the server's PDFs are shown as they are) and the field names of the contract form.
import { t, has, getLang } from "./i18n.js";
import { h, dateTime } from "./ui.js";

const TONE = { draft: "b-muted", returned: "b-rejected", signing: "b-pending", locked: "b-approved", replaced: "b-muted", void: "b-muted" };
export const statusBadge = (c) => h("span", { class: `badge ${TONE[c.status] || ""}`, "data-status": c.status }, t("ct_st_" + (TONE[c.status] ? c.status : "draft")));
export const stepText = (step) => (step ? t("ct_step_" + step) : "");
export const roleText = (r) => t("ct_role_" + r);
export const contractNo = (c) => c.number || c.draft_ref || "—";

/** The signing order and where the contract stands: candidate → CEO → Chairman, each with the time it was signed. */
export function signersProgress(c, steps = {}) {
  const roles = ["candidate", ...(steps.ceo_sign === false ? [] : ["ceo"]), ...(steps.chairman_sign === false ? [] : ["chairman"])];
  const sig = Object.fromEntries((c.signatures || []).map((s) => [s.role, s]));
  return h("ol", { class: "ct-steps" }, roles.map((r) => {
    const s = sig[r], now = c.status === "signing" && c.step === r;
    return h("li", { class: `ct-step${s ? " done" : now ? " now" : ""}` },
      h("b", null, s ? "✓ " : now ? "⏳ " : "○ ", roleText(r)),
      s ? h("span", { class: "sub" }, " · ", s.name ? `${s.name} · ` : "", dateTime(s.at), s.method === "paper" ? ` · ${t("ct_paper")}` : "") : now ? h("span", { class: "sub" }, " · ", t("ct_waiting")) : null);
  }));
}

/** A field's name on the form (bilingual text, terms and the checks' list). */
export function fieldLabel(k) {
  const m = /^kpi(\d)_(name|target|source|review)$/.exec(k);
  if (m) return t("ct_kpi", { n: m[1], p: t("ct_kpi_" + m[2]) });
  const c = /^changes\.(\d+)\.(label|old|new)\.(ar|en)$/.exec(k);
  if (c) return `${t("ct_change_n", { n: Number(c[1]) + 1 })} · ${t("ct_ch_" + c[2])} · ${t(c[3] === "ar" ? "ct_side_ar" : "ct_side_en")}`;
  return has("ct_f_" + k) ? t("ct_f_" + k) : k;
}

/** A PDF in a pop-up: the browser shows it; Open in a new tab and Download beside it (phones open it full screen). */
export function pdfDialog(url, title) {
  const dlg = h("dialog", { class: "dialog wide ct-pdf", "aria-label": title },
    h("div", { class: "viewer-head" }, h("b", { class: "viewer-name", dir: "auto" }, title),
      h("button", { class: "btn small", type: "button", "aria-label": t("close"), onclick: () => dlg.close() }, "✕")),
    h("iframe", { class: "ct-pdf-frame", src: url, title }),
    h("div", { class: "row end" },
      h("a", { class: "btn", href: url, target: "_blank", rel: "noopener" }, t("open_new_tab")),
      h("a", { class: "btn", href: url, download: `${title}.pdf` }, t("download")),
      h("button", { class: "btn primary", type: "button", onclick: () => dlg.close() }, t("close"))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
  return dlg;
}

/** Amount in OMR with 3 decimals (Latin digits, as the contract writes them). */
export const omr = (n) => `${(Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 })} ${getLang() === "ar" ? "ر.ع." : "OMR"}`;
