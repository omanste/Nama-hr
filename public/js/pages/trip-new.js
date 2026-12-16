// A business trip (رحلة عمل): one request for the whole trip — dates, where to (country, city, inside / outside Oman), the
// travel days, the purpose, what compensation the employee would like for rest days / holidays inside it (a request, not a
// decision), and optional attachments (ticket, invitation). Manager → HR (→ CEO outside Oman); see server/trips.mjs.
import { api } from "../api.js";
import { t, getLang } from "../i18n.js";
import { h, field, toast, errText, showFieldError, backLink, todayIso, dmy, num } from "../ui.js";
import { countryOptions } from "../countries.js";

const addDays = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const between = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5) + 1;
const isRest = (iso) => [5, 6].includes(new Date(iso + "T00:00:00Z").getUTCDay());

/** A labelled group of choice buttons that showFieldError can find by name. */
export function segField(name, label, buttons, { req, hint, full } = {}) {
  return h("div", { class: `field${full ? " full" : ""}`, "data-field": name },
    h("label", null, label, req ? h("span", { class: "req", "aria-hidden": "true" }, " *") : null),
    h("div", { class: "seg", role: "group", "aria-label": label }, buttons), hint ? h("div", { class: "hint" }, hint) : null, h("div", { class: "field-err" }));
}
/** The employee's preferred compensation: replacement leave, overtime pay or no preference — with an optional comment. */
export function prefPicker(options, cur = null) {
  let choice = cur && cur.choice ? cur.choice : null;
  const comment = h("input", { name: "preference_comment", maxlength: 500, value: (cur && cur.comment) || "", placeholder: t("comment_optional") });
  const keys = ["leave", "pay", "any"].filter((k) => k === "any" || !options || options[k] !== false);
  const btns = keys.map((k) => h("button", { type: "button", "aria-pressed": String(k === choice), onclick: (e) => { choice = k; for (const b of e.currentTarget.parentElement.children) b.setAttribute("aria-pressed", String(b === e.currentTarget)); } }, t("pref_" + k)));
  const el = h("div", { class: "field full trip-pref" },
    segField("preference", t("pref_title"), btns, { req: true, full: true, hint: t("pref_hint") }), field(t("pref_comment"), comment, { full: true }));
  return { el, value: () => (choice ? { choice, comment: comment.value.trim() } : null) };
}

export async function render(el, _p, { me, query, opts = {} }) {
  if (!me.employee) { el.append(h("div", { class: "empty" }, t("no_profile"))); return; }
  const back = opts.back || (query.get("from") === "permissions" ? "#/permissions" : "#/attendance"); // inside Permissions: back to the same tab
  const today = todayIso();
  const [settings, rules] = await Promise.all([api.get("/api/settings"), api.get("/api/trip-rules").catch(() => null)]);
  const holidays = new Set((settings.official_holidays || []).map((x) => x.date));
  const start = h("input", { type: "date", name: "start", value: today, min: addDays(today, -30) });
  const end = h("input", { type: "date", name: "end", value: today, min: today });
  const depart = h("input", { type: "date", name: "depart_date", value: today }), ret = h("input", { type: "date", name: "return_date", value: today });
  const country = h("select", { name: "country" }, h("option", { value: "" }, t("rc_kind_choose")), countryOptions(getLang()).map(([c, n]) => h("option", { value: c }, n)));
  const city = h("input", { name: "city", maxlength: 100, autocomplete: "off" });
  const reason = h("textarea", { name: "reason", rows: 3, maxlength: 1000 });
  const files = h("input", { type: "file", name: "files", multiple: true, accept: "image/*,application/pdf" });
  let outside = null;
  const whereBtns = [["inside", false], ["outside", true]].map(([k, v]) => h("button", { type: "button", "aria-pressed": "false", "data-v": k, onclick: () => setOutside(v) }, t("trip_" + k)));
  function setOutside(v) { outside = v; for (const b of whereBtns) b.setAttribute("aria-pressed", String((b.dataset.v === "outside") === v)); update(); }
  country.addEventListener("change", () => { if (country.value) setOutside(country.value !== "OM"); });
  const pref = prefPicker(rules && rules.options);
  const info = h("div", { class: "note", "aria-live": "polite" });
  const submit = h("button", { class: "btn primary", type: "submit" }, t("submit_request"));

  function update() {
    if (end.value < start.value) end.value = start.value;
    end.min = start.value;
    if (!depart.value || depart.value < addDays(start.value, -1) || depart.value > end.value) depart.value = start.value;
    if (!ret.value || ret.value < depart.value || ret.value > addDays(end.value, 1)) ret.value = end.value;
    if (!start.value || !end.value) { info.replaceChildren(t("trip_hint")); return; }
    const days = between(start.value, end.value), nights = Math.max(0, between(depart.value, ret.value) - 1);
    const rest = []; for (let d = start.value; d <= end.value && rest.length < 100; d = addDays(d, 1)) if (isRest(d) || holidays.has(d)) rest.push(d);
    const chain = [t("route_direct"), t("trip_step_hr"), ...(outside === true && (!rules || rules.chain.outside_ceo) || outside === false && rules && rules.chain.inside_ceo ? [t("role_ceo")] : [])];
    info.replaceChildren(
      h("dl", { class: "facts" },
        h("div", null, h("dt", null, t("trip_days")), h("dd", { class: "num" }, t("allow_n_days", { n: num(days) }))),
        h("div", null, h("dt", null, t("allow_nights")), h("dd", { class: "num" }, num(nights))),
        h("div", null, h("dt", null, t("trip_rest_days")), h("dd", null, rest.length ? rest.map(dmy).join(" · ") : "—")),
        h("div", null, h("dt", null, t("trip_chain")), h("dd", null, chain.join(getLang() === "ar" ? " ← " : " → ")))),
      h("p", { class: "sub", style: { margin: "8px 0 0" } }, t("trip_hint")));
    pref.el.hidden = !rest.length || (rules && rules.rest_counts === false) || !(rules && rules.comp_on); // compensation switched off: not asked
  }
  for (const x of [start, end, depart, ret]) x.addEventListener("change", update);

  const form = h("form", { class: "form", novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    const miss = [[!start.value, "start"], [!end.value, "end"], [!country.value, "country"], [!city.value.trim(), "city"], [outside === null, "outside_oman"], [!reason.value.trim(), "reason"], [!pref.el.hidden && !pref.value(), "preference"]].find(([x]) => x);
    if (miss) { showFieldError(form, miss[1], t("required")); return; }
    const body = { type: "trip", start: start.value, end: end.value, country: country.value, city: city.value.trim(), outside_oman: outside, depart_date: depart.value, return_date: ret.value, reason: reason.value.trim(),
      ...(pref.el.hidden ? {} : { preference: pref.value() }) };
    submit.disabled = true;
    try {
      const r = await api.post("/api/requests", body);
      for (const f of files.files || []) { try { await api.upload(`/api/requests/${r.request.id}/files?name=${encodeURIComponent(f.name || "file")}`, f); } catch (e2) { toast(errText(e2), "bad"); } }
      toast(t("request_sent"));
      location.hash = `#/leave/${r.request.id}`;
    } catch (er) {
      submit.disabled = false;
      if (!(er.field && showFieldError(form, er.field, errText(er)))) toast(errText(er), "bad");
    }
  } },
    h("p", { class: "sub" }, t("rc_req_note")),
    h("section", { class: "card" }, h("div", { class: "fields" },
      field(t("trip_from"), start, { req: true }), field(t("trip_to"), end, { req: true }),
      field(t("trip_country"), country, { req: true }), field(t("trip_city"), city, { req: true }),
      segField("outside_oman", t("trip_where"), whereBtns, { req: true }),
      field(t("trip_depart"), depart, { req: true, hint: t("trip_depart_hint") }), field(t("trip_return"), ret, { req: true }),
      field(t("trip_purpose"), reason, { full: true, req: true }),
      pref.el,
      field(t("trip_files"), files, { full: true, hint: t("trip_files_hint") }))),
    info,
    h("div", { class: "form-actions" }, h("a", { class: "btn", href: back }, t("cancel")), submit));
  el.append(backLink(back), h("h1", null, t("new_trip")), form);
  update();
}
