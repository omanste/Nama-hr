// الأوصاف الوظيفية · Job descriptions (HR): the job's purpose, duties, authority, reports, KPIs… in Arabic and English.
// A contract copies them from here. "Translate" fills the other language (Settings › AI); the translated side is marked
// "Auto-translated — review" until HR edits or confirms it.
import { api } from "../api.js";
import { t, nm } from "../i18n.js";
import { h, select, field, toast, errText, empty, pageHead, backLink } from "../ui.js";
import { rfield, reqNote, checkRequired, fieldError, liveMarks } from "../rec-common.js";

export async function render(el, params, { me }) {
  if (!(me.recruitment && me.recruitment.is_hr)) throw { status: 403 };
  const [d, deps] = await Promise.all([api.get("/api/job-descriptions"), api.get("/api/departments").catch(() => ({ items: [] }))]);
  const box = h("div");
  el.append(backLink("#/recruitment"), pageHead(t("rc_jobs"), h("button", { class: "btn primary", type: "button", "data-act": "new-jd", onclick: () => edit(null) }, "➕ ", t("rc_jd_new"))),
    h("p", { class: "sub" }, t("rc_jd_hint")), box);
  const list = () => box.replaceChildren(d.items.length ? h("div", { class: "table-wrap" }, h("table", null,
    h("thead", null, h("tr", null, ["rc_jd_title", "rc_department", "rc_c_status", ""].map((k) => h("th", null, k ? t(k) : "")))),
    h("tbody", null, d.items.map((j) => h("tr", { "data-jd": j.id },
      h("td", null, h("b", { dir: "auto" }, nm(j, "title"))),
      h("td", null, nm(deps.items.find((x) => x.id === j.department_id)) || "—"),
      h("td", null, h("span", { class: `badge ${j.active === 0 ? "b-cancelled" : "b-approved"}` }, t(j.active === 0 ? "rc_jd_inactive" : "rc_jd_active")),
        Object.values(j.data || {}).some((v) => v && v.auto) ? h("span", { class: "badge b-pending", style: { marginInlineStart: "6px" } }, t("rc_auto_short")) : null),
      h("td", null, h("button", { class: "btn small", type: "button", "data-act": "edit", onclick: () => edit(j) }, "✏️ ", t("edit")))))))) : empty(t("rc_jd_none")));
  list();

  function edit(j) {
    const data = JSON.parse(JSON.stringify((j && j.data) || {}));
    const tAr = h("input", { name: "title_ar", value: (j && j.title_ar) || "", dir: "rtl" }), tEn = h("input", { name: "title_en", value: (j && j.title_en) || "", dir: "ltr" });
    const dep = select("department_id", [["", "—"], ...deps.items.map((x) => [x.id, nm(x)])], (j && j.department_id) || "");
    const active = h("input", { type: "checkbox", checked: !j || j.active !== 0, style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } });
    const err = h("div", { class: "form-error", role: "alert" });
    const rows = d.keys.map((k) => {
      const v = data[k] || (data[k] = { ar: "", en: "" });
      const mark = h("span", { class: "badge b-pending", "data-auto": k, hidden: !v.auto }, t("rc_auto_mark"));
      const area = (side) => {
        const ta = h("textarea", { rows: 2, dir: side === "ar" ? "rtl" : "ltr", lang: side, "data-side": side, "aria-label": `${t("rc_jdk_" + k)} · ${side === "ar" ? "العربية" : "English"}` }, v[side] || "");
        ta.addEventListener("input", () => { v[side] = ta.value; if (v.auto === side) { v.auto = null; mark.hidden = true; } });
        return ta;
      };
      const ar = area("ar"), en = area("en");
      const tr = h("button", { class: "btn small", type: "button", "data-act": "translate", onclick: async () => {
        const from = v.ar && !v.en ? "ar" : v.en && !v.ar ? "en" : null;
        if (!from) { toast(t("rc_tr_one_side"), "bad"); return; }
        const to = from === "ar" ? "en" : "ar";
        tr.disabled = true;
        try {
          const r = await api.post("/api/translate", { text: v[from], from, to });
          v[to] = r.text; (to === "ar" ? ar : en).value = r.text;
          v.auto = r.source === "memory" ? null : to; mark.hidden = !v.auto;
        } catch (e) { toast(errText(e), "bad"); } finally { tr.disabled = false; }
      } }, "🌐 ", t("rc_translate"));
      const ok = h("button", { class: "btn small", type: "button", onclick: () => { if (v.ar && v.en) { v.auto = null; mark.hidden = true; } } }, "✓ ", t("rc_confirm_tr"));
      return h("div", { class: "field full", "data-jdkey": k },
        h("div", { class: "row" }, h("label", { class: "grow" }, h("b", null, t("rc_jdk_" + k))), mark, tr, ok),
        h("div", { class: "grid", style: { gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,260px),1fr))", gap: "8px" } }, ar, en));
    });
    const form = liveMarks(h("form", { class: "form", novalidate: true, onsubmit: async (ev) => {
      ev.preventDefault(); err.textContent = "";
      const miss = checkRequired(form);
      if (miss) { err.textContent = miss; return; }
      try {
        const b = { title_ar: tAr.value, title_en: tEn.value, department_id: dep.value || null, data, active: active.checked };
        const r = j ? await api.put(`/api/job-descriptions/${j.id}`, b) : await api.post("/api/job-descriptions", b);
        const at = d.items.findIndex((x) => x.id === r.item.id);
        if (at >= 0) d.items[at] = r.item; else d.items.push(r.item);
        dlg.close(); toast(t("saved")); list();
      } catch (e) { err.textContent = fieldError(form, e); }
    } }, h("h2", null, j ? nm(j, "title") : t("rc_jd_new")), reqNote(),
      h("div", { class: "fields" }, rfield(t("rc_jd_title_ar"), tAr, { req: true, either: "title_en", hint: t("rc_either_hint") }), field(t("rc_jd_title_en"), tEn), field(t("rc_department"), dep),
        h("label", { class: "row", style: { gap: "8px" } }, active, t("rc_jd_active")), rows),
      err, h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("save")))));
    const dlg = h("dialog", { class: "dialog wide" }, form);
    dlg.addEventListener("close", () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
  }
}
