// Official holidays editor: add a day or a range (e.g. Eid) — saved at once —, see them in a read-only table and on a
// year calendar; ✏️ opens one holiday's edit page (Back at the top, Save; Delete inside it).
import { t, getLang, tx } from "./i18n.js";
import { h, field, dmy, todayIso, num, toast, errText, confirm } from "./ui.js";

const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => d.toISOString().slice(0, 10);
const loc = () => (getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB");
const weekday = (s) => new Intl.DateTimeFormat(loc(), { weekday: "long", timeZone: "UTC" }).format(new Date(s + "T00:00:00Z"));
const isWeekend = (s) => [5, 6].includes(new Date(s + "T00:00:00Z").getUTCDay()); // Friday, Saturday

/** Returns { el, value() } — value() is the sorted [{date, name}] list; save(list) → promise stores it (each add, edit
 *  and delete is saved at once). */
export function holidayEditor(initial, { save } = {}) {
  let list = [...initial].sort((a, b) => (a.date < b.date ? -1 : 1));
  let year = Number((list.find((x) => x.date >= todayIso()) || { date: todayIso() }).date.slice(0, 4));
  const from = h("input", { type: "date" }), to = h("input", { type: "date" }), name = h("input", { dir: "auto", placeholder: t("holiday_name_ph") });
  const err = h("div", { class: "form-error" });
  const tableBox = h("div"), calBox = h("div"), listBox = h("div"), editBox = h("div", { hidden: true });
  // keep the list on the server; on a refusal the list goes back to what it was
  const commit = async (next, ok) => {
    const prev = list; list = next; draw();
    if (!save) return true;
    try { await save(list); toast(ok || t("saved")); return true; } catch (e) { list = prev; draw(); toast(errText(e), "bad"); return false; }
  };

  async function add() {
    err.textContent = "";
    if (!from.value) { err.textContent = t("required"); return; }
    const end = to.value || from.value;
    if (end < from.value) { err.textContent = t("err_end_before_start"); return; }
    const days = [];
    for (let d = new Date(from.value + "T00:00:00Z"); iso(d) <= end; d.setUTCDate(d.getUTCDate() + 1)) days.push(iso(d));
    if (days.length > 31) { err.textContent = t("err_too_long"); return; }
    const taken = new Set(list.map((x) => x.date));
    const next = [...list, ...days.filter((d) => !taken.has(d)).map((date) => ({ date, name: name.value.trim() }))].sort((a, b) => (a.date < b.date ? -1 : 1));
    year = Number(from.value.slice(0, 4));
    if (await commit(next)) from.value = to.value = name.value = "";
  }

  // one holiday's edit page: its date and name, Save; Delete inside it
  function edit(date) {
    const cur = list.find((x) => x.date === date); if (!cur) return;
    const d = h("input", { type: "date", name: "hol_date", value: cur.date }), n = h("input", { name: "hol_name", dir: "auto", value: cur.name || "", placeholder: t("holiday_name_ph") });
    const e = h("div", { class: "form-error" });
    const close = () => { editBox.hidden = true; listBox.hidden = false; editBox.replaceChildren(); };
    editBox.replaceChildren(
      h("div", { class: "dept-top" }, h("button", { class: "btn small", type: "button", "data-act": "back", onclick: close }, getLang() === "ar" ? "→ " : "← ", t("back")),
        h("h3", null, t("hol_edit_title", { date: dmy(cur.date) }))),
      h("div", { class: "add-form" }, field(t("date"), d), field(t("holiday_name"), n)), e,
      h("div", { class: "row dept-save" },
        h("button", { class: "btn danger", type: "button", "data-act": "delete", onclick: async () => {
          if ((await confirm(t("hol_delete_q", { date: dmy(cur.date), name: tx(cur.name) || t("holiday") }), { danger: true, okText: t("delete") })) !== true) return;
          if (await commit(list.filter((x) => x.date !== cur.date), t("hol_deleted"))) close();
        } }, t("delete")),
        h("span", { class: "grow" }),
        h("button", { class: "btn", type: "button", onclick: close }, t("cancel")),
        h("button", { class: "btn primary", type: "button", "data-act": "save", onclick: async () => {
          e.textContent = "";
          if (!d.value) { e.textContent = t("required"); return; }
          if (d.value !== cur.date && list.some((x) => x.date === d.value)) { e.textContent = t("hol_taken"); return; }
          const next = list.map((x) => (x.date === cur.date ? { date: d.value, name: n.value.trim() } : x)).sort((a, b) => (a.date < b.date ? -1 : 1));
          year = Number(d.value.slice(0, 4));
          if (await commit(next)) close();
        } }, t("save"))));
    listBox.hidden = true; editBox.hidden = false;
    d.focus();
  }

  function table() {
    const rows = list.filter((x) => x.date.startsWith(String(year)));
    if (!rows.length) return h("div", { class: "empty" }, t("holidays_none_year", { y: year }));
    const today = todayIso();
    return h("div", { class: "table-wrap hol-table" }, h("table", null,
      h("thead", null, h("tr", null, [t("date"), t("weekday"), t("holiday_name"), t("hol_status"), ""].map((x) => h("th", null, x)))),
      h("tbody", null, rows.map((x) => {
        const diff = Math.round((Date.parse(x.date) - Date.parse(today)) / 864e5);
        return h("tr", { class: diff < 0 ? "muted" : null },
          h("td", { class: "num" }, dmy(x.date)), h("td", null, weekday(x.date)), h("td", { dir: "auto", class: "hol-name" }, tx(x.name) || "—"),
          h("td", null, diff < 0 ? t("holiday_past") : diff === 0 ? h("span", { class: "badge b-approved" }, t("today")) : h("span", { class: "badge b-pending" }, t("in_days", { n: num(diff) }))),
          h("td", { class: "dept-act" }, h("button", { class: "btn small", type: "button", "data-act": "edit", title: t("edit"), "aria-label": `${t("edit")}: ${dmy(x.date)}`, onclick: () => edit(x.date) }, "✏️")));
      }))));
  }

  function calendar() {
    const names = new Map(list.map((x) => [x.date, x.name]));
    const wk = [0, 1, 2, 3, 4, 5, 6].map((i) => new Intl.DateTimeFormat(loc(), { weekday: "narrow", timeZone: "UTC" }).format(new Date(Date.UTC(2023, 0, 1 + i)))); // Sun..Sat
    const today = todayIso();
    return h("div", { class: "year-cal" }, Array.from({ length: 12 }, (_, m) => {
      const first = new Date(Date.UTC(year, m, 1)), days = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
      const cells = [...Array(first.getUTCDay()).fill(null), ...Array.from({ length: days }, (_, i) => `${year}-${pad(m + 1)}-${pad(i + 1)}`)];
      return h("div", { class: "month" },
        h("div", { class: "mname" }, new Intl.DateTimeFormat(loc(), { month: "long", timeZone: "UTC" }).format(first)),
        h("div", { class: "mgrid" }, wk.map((w) => h("span", { class: "wk" }, w)),
          cells.map((d) => d === null ? h("span") : h("span", {
            class: ["d", names.has(d) ? "hol" : "", isWeekend(d) ? "we" : "", d === today ? "today" : ""].filter(Boolean).join(" "),
            title: names.has(d) ? `${dmy(d)} · ${tx(names.get(d)) || t("holiday")}` : dmy(d),
          }, String(Number(d.slice(8)))))));
    }));
  }

  function draw() {
    const count = list.filter((x) => x.date.startsWith(String(year))).length;
    tableBox.replaceChildren(
      h("div", { class: "row", style: { justifyContent: "space-between", margin: "16px 0 8px" } },
        h("button", { class: "btn small", type: "button", onclick: () => { year--; draw(); } }, getLang() === "ar" ? "→" : "←"),
        h("strong", { class: "num" }, `${year} · ${t("holidays_count", { n: count })}`),
        h("button", { class: "btn small", type: "button", onclick: () => { year++; draw(); } }, getLang() === "ar" ? "←" : "→")),
      table());
    calBox.replaceChildren(calendar(),
      h("div", { class: "row sub", style: { marginTop: "8px", gap: "14px" } },
        h("span", null, h("i", { class: "key hol" }), t("holiday")), h("span", null, h("i", { class: "key we" }), t("weekend")), h("span", null, h("i", { class: "key today" }), t("today"))));
  }
  draw();

  // the add form: the fields on one line, the same height, each label above and its hint under it, the button in line
  const el = h("div", null,
    listBox,
    editBox);
  listBox.append(
    h("div", { class: "add-form" }, field(t("holiday_from"), from), field(t("holiday_to"), to, { hint: t("holiday_to_hint") }), field(t("holiday_name"), name),
      h("div", { class: "field add-btn" }, h("label", { "aria-hidden": "true" }, "\u00a0"), h("button", { class: "btn primary", type: "button", "data-act": "hol-add", onclick: add }, "+ ", t("holiday_add")))),
    err, tableBox, calBox);
  return { el, value: () => list };
}
