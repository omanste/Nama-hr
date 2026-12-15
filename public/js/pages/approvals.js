import { api } from "../api.js";
import { usageBox } from "../perm-allowance.js";
import { t, nm, getLang } from "../i18n.js";
import { h, when, amountText, daysText, pageHead, empty, select, field, dmy, toast, errText, todayIso, confirm, viewFile, avatar, balText, showFieldError } from "../ui.js";
import { countryOptions, countryName } from "../countries.js";
import { segField } from "./trip-new.js";
import { compOf, prefText } from "../comp-ui.js";
import { render as rerender } from "../app.js";
import { decide } from "./request.js";
import { flagLabel } from "../checkin.js";

// leaves that ask for a supporting document (Art. 84) — optional, except the medical certificate for sick leave (Art. 47)
const PROOF = new Set(["sick", "bereavement", "marriage", "paternity", "maternity", "hajj", "umrah", "exam", "patient_care"]);

/** Check-ins outside the work sites waiting for approval, one card per person per day (check-in and check-out together):
 * approve / reject each, or all of the day at once; HR can turn the person's waiting check-ins into a business trip. */
function outsideSection(list, me) {
  if (!list.length) return null;
  const send = async (items, action, note) => {
    let bad = 0;
    // a location update during the day has its own address; it sits in the same day card
    for (const c of items) { try { await api.post(`/api/attendance/${c.type === "loc" ? "locations" : "checkins"}/${c.id}/${action}`, { note }); } catch (e) { bad++; toast(errText(e), "bad"); } }
    if (!bad) toast(t("saved"));
    rerender();
  };
  const ask = async (items, action) => {
    const flagged = items.every((c) => c.flag_status === "open");
    // flagged check-ins: Accepted / Not accepted, the comment optional; an older one outside the sites needs a reason to reject
    const many = items.length > 1;
    const note = await confirm(t(action === "approve" ? (many ? "ci_all_accept_q" : flagged ? "ci_flag_accept_q" : "approve_q") : many ? "ci_all_reject_q" : flagged ? "ci_flag_reject_q" : "ci_reject_q"),
      { input: t(action === "reject" && !flagged ? "reject_reason" : "ci_flag_comment"), required: action === "reject" && !flagged, okText: t(action === "approve" ? (many ? "ci_accept_all" : flagged ? "ci_flag_accept" : "approve") : many ? "ci_reject_all" : flagged ? "ci_flag_reject" : "reject"), danger: action !== "approve" });
    if (note === null) return;
    await send(items, action, note);
  };
  const near = (c) => (c.outside && c.nearest ? t("ci_nearest", { name: getLang() === "en" ? c.nearest.name_en || c.nearest.name_ar : c.nearest.name_ar || c.nearest.name_en, km: ((c.distance || 0) / 1000).toFixed(1) }) : "");
  const groups = new Map();
  for (const c of list) { const k = `${c.employee_id}|${c.at.slice(0, 10)}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); }
  const hr = ["hr", "admin"].includes(me.user.role);
  const entry = (c) => h("div", { class: "ci-entry" },
    h("div", { class: "grow" },
      h("div", { class: "meta" }, h("b", null, c.type === "loc" ? "📍 " : "", t(c.type === "loc" ? "adl_update_short" : c.kind === "in" ? "ci_check_in" : "ci_check_out"), ` ${c.at.slice(11, 16)}`), near(c) ? ` · ${near(c)}` : ""),
      c.flags && c.flags.length ? h("div", { class: "ci-flag" }, "⚠️ ", c.flags.map(flagLabel).join(getLang() === "ar" ? "، " : ", ")) : null,
      c.reason ? h("div", { dir: "auto" }, "“", c.reason, "”") : null),
    h("div", { class: "row doc-actions" },
      c.photo_file_id ? h("button", { class: "btn small", type: "button", onclick: () => viewFile({ id: c.photo_file_id, name: `${nm(c)} · ${c.at}`, mime: "image/jpeg" }) }, "📷 ", t("ci_photo")) : null,
      c.lat !== null ? h("a", { class: "btn small", href: `https://maps.google.com/?q=${c.lat},${c.lng}`, target: "_blank", rel: "noopener" }, "🗺 ", t("ci_map")) : null,
      h("button", { class: "btn small danger", type: "button", onclick: () => ask([c], "reject") }, t(c.flag_status === "open" ? "ci_flag_reject" : "reject")),
      h("button", { class: "btn small ok", type: "button", onclick: () => ask([c], "approve") }, t(c.flag_status === "open" ? "ci_flag_accept" : "approve"))));
  return h("section", { class: "card" }, h("h2", null, t("ci_flags_title"), " ", h("span", { class: "badge b-pending" }, list.length)),
    h("p", { class: "sub" }, t("ci_flags_hint")),
    h("div", { class: "list ci-groups" }, [...groups.values()].map((items) => {
      const c0 = items[0], days = [...new Set(list.filter((x) => x.employee_id === c0.employee_id).map((x) => x.at.slice(0, 10)))].sort();
      return h("div", { class: "item ci-group", style: { flexWrap: "wrap", alignItems: "flex-start" } },
        avatar({ ...c0, photo_file_id: c0.emp_photo }, 36),
        h("div", { class: "grow" },
          h("div", { class: "title" }, nm(c0), h("span", { class: "muted" }, ` · ${c0.emp_no} · ${dmy(c0.at.slice(0, 10))}`)),
          items.map(entry),
          h("div", { class: "row ci-group-actions" },
            items.length > 1 ? h("button", { class: "btn small danger", type: "button", onclick: () => ask(items, "reject") }, t("ci_reject_all")) : null,
            items.length > 1 ? h("button", { class: "btn small ok", type: "button", onclick: () => ask(items, "approve") }, t("ci_accept_all")) : null,
            hr ? h("button", { class: "btn small", type: "button", onclick: () => tripFromCheckins(c0, days) }, "✈️ ", t("ci_to_trip")) : null)));
    })));
}

/** HR: the person's waiting check-ins outside the work sites (a date range) become one business trip request. */
function tripFromCheckins(c, days) {
  const start = h("input", { type: "date", name: "start", value: days[0] }), end = h("input", { type: "date", name: "end", value: days[days.length - 1] });
  const country = h("select", { name: "country" }, h("option", { value: "" }, t("rc_kind_choose")), countryOptions(getLang()).map(([k, n]) => h("option", { value: k }, n)));
  const city = h("input", { name: "city", maxlength: 100 }), reason = h("textarea", { name: "reason", rows: 2, maxlength: 1000 });
  let outside = null;
  const btns = [["inside", false], ["outside", true]].map(([k, v]) => h("button", { type: "button", "aria-pressed": "false", "data-v": k, onclick: () => pick(v) }, t("trip_" + k)));
  const pick = (v) => { outside = v; for (const b of btns) b.setAttribute("aria-pressed", String((b.dataset.v === "outside") === v)); };
  country.addEventListener("change", () => { if (country.value) pick(country.value !== "OM"); });
  const form = h("form", { class: "form", novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    const miss = [[!country.value, "country"], [!city.value.trim(), "city"], [outside === null, "outside_oman"], [!reason.value.trim(), "reason"]].find(([x]) => x);
    if (miss) { showFieldError(form, miss[1], t("required")); return; }
    try {
      const o = await api.post("/api/trips/from-checkins", { employee_id: c.employee_id, start: start.value, end: end.value, country: country.value, city: city.value.trim(), outside_oman: outside, reason: reason.value.trim() });
      dlg.close(); toast(t("ci_trip_made", { n: o.linked })); location.hash = `#/leave/${o.request.id}`;
    } catch (er) { if (!(er.field && showFieldError(form, er.field, errText(er)))) toast(errText(er), "bad"); }
  } }, h("h2", null, "✈️ ", t("ci_to_trip")), h("p", { class: "sub" }, nm(c), " · ", t("ci_to_trip_hint")),
    h("div", { class: "fields" }, field(t("trip_from"), start, { req: true }), field(t("trip_to"), end, { req: true }), field(t("trip_country"), country, { req: true }), field(t("trip_city"), city, { req: true }),
      segField("outside_oman", t("trip_where"), btns, { req: true }), field(t("trip_purpose"), reason, { full: true, req: true })),
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("ci_to_trip"))));
  const dlg = h("dialog", { class: "dialog" }, form);
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}

/** Compensation waiting for my decision (HR / the manager), the CEO's approval of a pay amount, or the Chairman's above the limit. */
function compSection(items) {
  if (!items.length) return null;
  return h("section", { class: "card" }, h("h2", null, "⚖️ ", t("comp_queue"), " ", h("span", { class: "badge b-pending" }, items.length)), h("p", { class: "sub" }, t("comp_queue_hint")),
    h("div", { class: "list" }, items.map((x) => h("a", { class: "item", href: `#/leave/${x.id}` },
      h("div", { class: "grow" }, h("div", { class: "title" }, nm(x), h("span", { class: "muted" }, ` · ${t("lt_" + x.type)}`)),
        h("div", { class: "meta" }, when(x), x.place ? ` · ${x.place}` : "", x.type === "overtime" ? ` · ${amountText(x)}` : ` · ${t("comp_trip_basis", { n: (x.rest_days || []).length })}`),
        h("div", { class: "meta" }, t("pref_box"), ": ", prefText(x.pref))),
      h("span", { class: "badge b-pending" }, x.stage === "ceo" ? `${t("comp_st_ceo")} · ${Number(x.proposal.amount).toFixed(3)}` : x.stage === "chair" ? t("comp_st_chair") : t("comp_st_decide"))))));
}

function coverSection(cover, me) {
  const mine = cover.items.filter((c) => c.approver_user_id === me.user.id);
  const forOthers = cover.items.filter((c) => c.deputy_user_id === me.user.id);
  const notes = forOthers.map((c) => h("div", { class: "note", style: { marginBottom: "8px" } }, t("covering_for", { name: nm({ name_ar: c.approver_name_ar, name_en: c.approver_name_en }) || c.approver_username }), ` · ${dmy(c.start_date)} – ${dmy(c.end_date)}`));
  if (!cover.candidates) return notes.length ? h("section", { class: "card" }, notes) : null;
  const who = select("deputy", cover.candidates.map((u) => [u.id, nm(u) || u.username]), "");
  const start = h("input", { type: "date", value: todayIso() }), end = h("input", { type: "date", value: todayIso() });
  return h("section", { class: "card" }, h("h2", null, t("cover_title")), h("p", { class: "sub" }, t("cover_hint")),
    notes,
    mine.length ? h("div", { class: "list", style: { marginBottom: "12px" } }, mine.map((c) => h("div", { class: "item" },
      h("div", { class: "grow" }, h("div", { class: "title" }, nm({ name_ar: c.deputy_name_ar, name_en: c.deputy_name_en }) || c.deputy_username), h("div", { class: "meta" }, `${dmy(c.start_date)} – ${dmy(c.end_date)}`)),
      h("button", { class: "btn small danger", type: "button", onclick: async () => { try { await api.del(`/api/cover/${c.id}`); rerender(); } catch (e) { toast(errText(e), "bad"); } } }, t("delete"))))) : null,
    h("form", { class: "fields", onsubmit: async (e) => {
      e.preventDefault();
      try { await api.post("/api/cover", { deputy_user_id: Number(who.value), start: start.value, end: end.value }); toast(t("saved")); rerender(); } catch (er) { toast(errText(er), "bad"); }
    } }, field(t("deputy"), who), field(t("start_date"), start), field(t("end_date"), end),
      h("div", { class: "field", style: { alignSelf: "end" } }, h("button", { class: "btn primary", type: "submit" }, t("add_cover")))));
}

/** A trip on its approval card: where to, inside / outside Oman. */
function tripFacts(r) {
  let x = {}; try { x = JSON.parse(r.details || "{}"); } catch {}
  return h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("trip_destination")), h("dd", null, `${x.city || ""} · ${countryName(x.country, getLang())} · ${t(x.outside_oman ? "trip_outside" : "trip_inside")}`));
}

export async function render(el, _p, { me }) {
  const [{ items }, cover, outside, comp] = await Promise.all([api.get("/api/requests?scope=approvals"), api.get("/api/cover"), api.get("/api/attendance/checkins/pending").catch(() => ({ items: [] })), api.get("/api/comp/pending").catch(() => ({ items: [] }))]);
  // HR: sick leave the manager approved, waiting for HR to verify the medical certificate (HR's final decision)
  const sick = items.filter((r) => r.route_reason === "hr_final" && r.type === "sick"), rest = items.filter((r) => !(r.route_reason === "hr_final" && r.type === "sick"));
  const card = (r) => h("article", { class: "card" },
      h("div", { class: "card-head" }, h("h2", null, h("a", { href: `#/leave/${r.id}` }, nm(r))),
        h("div", { class: "row" }, PROOF.has(r.type) && !r.file_count ? h("span", { class: r.type === "sick" ? "badge b-rejected" : "badge b-muted" }, t("proof_missing")) : null,
          r.first_approved_by ? h("span", { class: "badge b-approved" }, "✓ ", t("first_approved")) : null, h("span", { class: "badge b-pending" }, t("lt_" + r.type)))),
      h("dl", { class: "facts" },
        h("div", null, h("dt", null, t("date")), h("dd", null, when(r))),
        h("div", null, h("dt", null, t("amount")), h("dd", null, amountText(r))),
        ["annual", "emergency", "umrah"].includes(r.type) ? h("div", null, h("dt", null, t("current_balance")), h("dd", null, balText(r.balance))) : null,
        r.type === "trip" ? tripFacts(r) : null,
        compOf(r) ? h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("pref_box")), h("dd", null, prefText(compOf(r).pref))) : null,
        r.reason ? h("div", { style: { gridColumn: "1/-1" } }, h("dt", null, t("reason")), h("dd", null, r.reason)) : null),
      r.usage ? usageBox(r.usage, r.minutes, { pending: false }) : null, // the person's monthly permission allowance
      h("div", { class: "row", style: { marginTop: "14px" } },
        h("button", { class: "btn ok", type: "button", onclick: async () => { if (await decide(r.id, "approve", r)) rerender(); } }, t("approve")),
        h("button", { class: "btn danger", type: "button", onclick: async () => { if (await decide(r.id, "reject")) rerender(); } }, t("reject")),
        h("button", { class: "btn", type: "button", onclick: async () => { if (await decide(r.id, "return", r)) rerender(); } }, "↩ ", t("return_req"))));
  el.append(pageHead(t("nav_approvals")),
    outsideSection(outside.items, me),
    compSection(comp.items),
    sick.length ? h("section", { class: "card sick-verify" }, h("h2", null, "🩺 ", t("sick_to_verify"), " ", h("span", { class: "badge b-pending" }, sick.length)),
      h("p", { class: "sub" }, t("sick_to_verify_hint")), h("div", { class: "grid cols2" }, sick.map(card))) : null,
    rest.length ? h("div", { class: "grid cols2" }, rest.map(card)) : sick.length ? null : empty(t("no_approvals")),
    coverSection(cover, me));
}
