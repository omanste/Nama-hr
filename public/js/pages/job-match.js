// مطابقة المسميات الوظيفية · Match job titles (HR, Admin): every job title still written as free text, with how many
// people have it; for each, choose a title on the list or create one (prefilled), then apply all at once — a backup is
// made first and nothing changes until then. The old text stays on each record (history).
import { api } from "../api.js";
import { t, nm, tx } from "../i18n.js";
import { h, select, toast, errText, empty, pageHead, backLink, confirm, num } from "../ui.js";
import { jobTitles, forgetJobTitles } from "../job-titles.js";
import { approvedFileCard } from "../job-titles-file.js";

export async function render(el, params, { me }) {
  if (!["hr", "admin"].includes(me.user.role)) throw { status: 403 };
  const [u, jt, deps] = await Promise.all([api.get("/api/job-titles/unmatched"), jobTitles(true), api.get("/api/departments").catch(() => ({ items: [] }))]);
  const active = jt.items.filter((j) => j.active);
  const depOpts = [["", "—"], ...deps.items.filter((x) => !x.archived_at).map((x) => [x.id, nm(x)])];
  const err = h("div", { class: "form-error", role: "alert" });
  const lines = u.items.map((x, i) => {
    const mode = select(`mode_${i}`, [["skip", t("jm_skip")], ["pick", t("jm_pick")], ["new", t("jm_new")]], x.suggest ? "pick" : "skip", { "aria-label": t("jm_action") });
    const pick = select(`job_${i}`, [["", "—"], ...active.map((j) => [j.id, `${nm(j, "title")} · ${nm({ name_ar: j.dept_ar, name_en: j.dept_en }) || "—"}`])], x.suggest || "", { "aria-label": t("jm_pick") });
    const ar = h("input", { value: x.prefill.title_ar || "", dir: "rtl", maxlength: 120, "aria-label": t("jt_title_ar"), placeholder: t("jt_title_ar") });
    const en = h("input", { value: x.prefill.title_en || "", dir: "ltr", maxlength: 120, "aria-label": t("jt_title_en"), placeholder: t("jt_title_en") });
    const dep = select(`dep_${i}`, depOpts, x.prefill.department_id || "", { "aria-label": t("rc_department") });
    const pickBox = h("div", { class: "jm-pick" }, pick);
    const newBox = h("div", { class: "jm-new" }, h("label", null, h("span", null, t("jt_title_ar"), h("span", { class: "req" }, " *")), ar), h("label", null, h("span", null, t("jt_title_en"), h("span", { class: "req" }, " *")), en), h("label", null, h("span", null, t("rc_department"), h("span", { class: "req" }, " *")), dep));
    const msg = h("div", { class: "field-err" });
    const sync = () => { pickBox.hidden = mode.value !== "pick"; newBox.hidden = mode.value !== "new"; row.classList.toggle("jm-skip", mode.value === "skip"); };
    mode.addEventListener("change", () => { sync(); count(); });
    pick.addEventListener("change", count);
    const row = h("li", { class: "item jm-row", "data-text": x.text },
      h("div", { class: "jm-head" }, h("b", { dir: "auto" }, x.text), " ", h("span", { class: "badge" }, t("jm_people", { n: num(x.count) })),
        x.text !== tx(x.text) ? h("span", { class: "sub" }, " · ", tx(x.text)) : null),
      h("div", { class: "sub", dir: "auto" }, x.people.join("، "), x.count > x.people.length ? " …" : ""),
      h("div", { class: "jm-act" }, mode, pickBox, newBox), msg);
    sync();
    return { x, mode, pick, ar, en, dep, row, msg };
  });
  const sum = h("p", { class: "sub" });
  function count() {
    const on = lines.filter((l) => l.mode.value !== "skip");
    sum.textContent = t("jm_summary", { lines: num(on.length), people: num(on.reduce((a, l) => a + l.x.count, 0)) });
  }
  const apply = h("button", { class: "btn primary", type: "button", "data-act": "apply", onclick: async () => {
    err.textContent = ""; for (const l of lines) { l.msg.textContent = ""; l.row.classList.remove("invalid"); }
    const items = [];
    for (const l of lines) {
      if (l.mode.value === "skip") continue;
      const bad = (m) => { l.msg.textContent = m; l.row.classList.add("invalid"); };
      if (l.mode.value === "pick") { if (!l.pick.value) { bad(t("jm_need_pick")); continue; } items.push({ text: l.x.text, job_id: Number(l.pick.value) }); }
      else {
        if (!l.ar.value.trim() || !l.en.value.trim() || !l.dep.value) { bad(t("jm_need_new")); continue; }
        items.push({ text: l.x.text, create: { title_ar: l.ar.value.trim(), title_en: l.en.value.trim(), department_id: Number(l.dep.value) } });
      }
    }
    const first = lines.find((l) => l.row.classList.contains("invalid"));
    if (first) { err.textContent = t("jm_fix"); first.row.scrollIntoView({ block: "center" }); return; }
    if (!items.length) { err.textContent = t("jm_nothing"); return; }
    const people = lines.filter((l) => l.mode.value !== "skip").reduce((a, l) => a + l.x.count, 0);
    if ((await confirm(t("jm_apply_q", { lines: num(items.length), people: num(people) }), { okText: t("jm_apply") })) === null) return;
    apply.disabled = true;
    try {
      const r = await api.post("/api/job-titles/match", { items });
      forgetJobTitles();
      toast(t("jm_done", { people: num(r.people), created: num(r.created) }));
      location.reload();
    } catch (e) {
      apply.disabled = false;
      const m = /^items\.(\d+)/.exec((e && e.field) || "");
      if (m) { const it = items[Number(m[1])], l = it && lines.find((x) => x.x.text === it.text); if (l) { l.msg.textContent = errText(e); l.row.classList.add("invalid"); } }
      err.textContent = errText(e);
    }
  } }, t("jm_apply"));
  count();
  el.append(backLink("#/departments"), pageHead(t("jm_title")),
    h("p", { class: "sub" }, t("jm_hint")),
    h("p", { class: "note" }, "💾 ", t("jm_backup_note")),
    approvedFileCard(),
    h("h2", null, t("jm_free_heading")),
    u.items.length ? h("section", { class: "card" }, h("p", null, h("b", null, t("jm_found", { n: num(u.items.length) }))), h("ul", { class: "list jm-list" }, lines.map((l) => l.row)), sum, err,
      h("div", { class: "row end" }, apply)) : empty(t("jm_all_done")));
}
