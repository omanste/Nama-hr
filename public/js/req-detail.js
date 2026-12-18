// A request's details, opened under its row in any list (table-line.js, rows with data-req): the reason, the
// attachments, the history (who did what, when, with the comment) and a link to the full request.
import { api } from "./api.js";
import { t, nm } from "./i18n.js";
import { h, dateTime, viewFile } from "./ui.js";

export async function requestDetail(id) {
  const d = await api.get(`/api/requests/${id}`);
  const r = d.request;
  const actor = (e) => (e.actor_name && nm({ name_ar: e.actor_name, name_en: e.actor_name_en })) || e.actor_username || "—";
  return h("div", { class: "rq-detail" },
    h("dl", { class: "facts" },
      h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("reason")), h("dd", { dir: "auto" }, r.reason || "—")),
      d.files && d.files.length ? h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("attachments")),
        h("dd", { class: "rq-files" }, d.files.map((f) => h("button", { class: "btn small", type: "button", onclick: () => viewFile(f) }, "📎 ", f.name)))) : null,
      d.events && d.events.length ? h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("history")),
        h("dd", null, h("ol", { class: "rq-hist" }, d.events.map((e) => h("li", null,
          h("b", null, actor(e)), " · ", t("ev_" + e.action), " · ", h("span", { class: "sub" }, dateTime(e.at)),
          e.comment ? h("div", { dir: "auto" }, e.comment) : null))))) : null),
    h("div", { class: "row" }, h("a", { class: "btn small", href: `#/leave/${r.id}` }, t("apv_open"))));
}
