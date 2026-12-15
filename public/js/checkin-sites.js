// A person's own check-in locations (profile): HR and Admin add a project site, a client's office or home (agreed
// remote work) — a point and a radius, optionally until a date. Check-ins there count as inside, for this person only,
// on top of the company's work sites. The person and their managers see the list; HR and Admin change it (logged).
import { api } from "./api.js";
import { t, nm } from "./i18n.js";
import { h, field, toast, errText, dmy, num, confirm } from "./ui.js";
import { geoHelp } from "./geo-help.js";

const mapUrl = (s) => `https://maps.google.com/?q=${s.lat},${s.lng}`;

/** The card (hidden when the person has none and the viewer can't add any). */
export function checkinSitesCard(e) {
  const box = h("section", { class: "card checkin-sites", id: "checkin-sites", hidden: true });
  let data = { sites: [], can_edit: false };

  const save = async (sites) => {
    try { data = await api.put(`/api/employees/${e.id}/checkin-sites`, { sites }); toast(t("saved")); draw(); return true; }
    catch (er) { toast(errText(er), "bad"); return false; }
  };
  const strip = (s) => ({ id: s.id, name_ar: s.name_ar, name_en: s.name_en, lat: s.lat, lng: s.lng, radius_m: s.radius_m, until: s.until || null, note: s.note || null });

  const form = (s = {}, onDone) => {
    const inp = (k, attrs = {}) => h("input", { name: `cs_${k}`, value: s[k] ?? "", ...attrs });
    const f = { name_ar: inp("name_ar", { dir: "rtl" }), name_en: inp("name_en", { dir: "ltr" }), lat: inp("lat", { inputmode: "decimal", dir: "ltr" }),
      lng: inp("lng", { inputmode: "decimal", dir: "ltr" }), radius_m: inp("radius_m", { type: "number", min: 30, max: 2000, step: 10, value: s.radius_m ?? 150 }),
      until: inp("until", { type: "date", dir: "ltr" }), note: inp("note", { dir: "auto", maxlength: 200 }) };
    const link = h("input", { name: "cs_link", dir: "ltr", placeholder: "https://maps.app.goo.gl/…" });
    const readLink = async () => {
      if (!link.value.trim()) return;
      try { const c = await api.post("/api/settings/map-link", { link: link.value.trim() }); f.lat.value = c.lat; f.lng.value = c.lng; toast(t("site_link_ok")); }
      catch (er) { toast(errText(er), "bad"); }
    };
    const here = () => (navigator.geolocation ? navigator.geolocation.getCurrentPosition(
      (p) => { f.lat.value = p.coords.latitude.toFixed(6); f.lng.value = p.coords.longitude.toFixed(6); toast(`±${Math.round(p.coords.accuracy)} m`); },
      (er) => (er.code === 1 ? geoHelp() : toast(t("ci_geo_failed"), "bad")), { enableHighAccuracy: true, timeout: 15000 }) : toast(t("ci_no_geo"), "bad"));
    const el = h("div", { class: "site-row card" },
      h("div", { class: "fields" }, field(t("site_name_ar"), f.name_ar), field(t("site_name_en"), f.name_en),
        field(t("site_link"), h("div", { class: "row", style: { flexWrap: "nowrap", gap: "6px" } }, link, h("button", { class: "btn small", type: "button", onclick: readLink }, t("site_link_read"))), { full: true, hint: t("site_link_hint") }),
        field(t("site_lat"), f.lat), field(t("site_lng"), f.lng), field(t("site_radius"), f.radius_m),
        field(t("pcs_until"), f.until, { hint: t("pcs_until_hint") }), field(t("pcs_note"), f.note, { full: true })),
      h("div", { class: "row", style: { gap: "8px", marginTop: "8px", flexWrap: "wrap" } },
        h("button", { class: "btn primary", type: "button", "data-act": "cs-save", onclick: async () => {
          const one = { id: s.id, name_ar: f.name_ar.value, name_en: f.name_en.value, lat: f.lat.value, lng: f.lng.value, radius_m: Number(f.radius_m.value), until: f.until.value || null, note: f.note.value };
          const list = data.sites.map(strip);
          const i = s.id ? list.findIndex((x) => x.id === s.id) : -1;
          if (i >= 0) list[i] = one; else list.push(one);
          if (await save(list)) onDone();
        } }, t("save")),
        h("button", { class: "btn small", type: "button", onclick: here }, t("site_here")),
        h("button", { class: "btn small", type: "button", onclick: () => f.lat.value && f.lng.value && window.open(mapUrl({ lat: f.lat.value, lng: f.lng.value }), "_blank", "noopener") }, "🗺 ", t("site_map")),
        h("button", { class: "btn small", type: "button", onclick: onDone }, t("cancel"))));
    return el;
  };

  const draw = () => {
    const list = h("div", { class: "list" });
    for (const s of data.sites) {
      const row = h("div", { class: "item" + (s.expired ? " muted" : "") },
        h("div", { class: "grow" },
          h("div", { class: "title" }, "📍 ", nm(s), s.expired ? [" ", h("span", { class: "badge" }, t("pcs_expired"))] : null),
          h("div", { class: "meta" }, `${t("site_radius")}: ${num(s.radius_m)}`, s.until ? ` · ${t("pcs_until")} ${dmy(s.until)}` : ` · ${t("pcs_no_end")}`,
            " · ", h("a", { href: mapUrl(s), target: "_blank", rel: "noopener" }, t("site_map"))),
          s.note ? h("div", { class: "meta", dir: "auto" }, s.note) : null),
        data.can_edit ? h("div", { class: "row", style: { gap: "6px" } },
          h("button", { class: "btn small", type: "button", onclick: () => row.replaceWith(form(s, draw)) }, t("edit")),
          h("button", { class: "btn small danger", type: "button", onclick: async () => {
            if (!(await confirm(t("pcs_remove_q"), { danger: true, okText: t("delete") }))) return;
            save(data.sites.filter((x) => x.id !== s.id).map(strip));
          } }, t("delete"))) : null);
      list.append(row);
    }
    const add = data.can_edit ? h("button", { class: "btn", type: "button", "data-act": "cs-add", onclick: () => { add.hidden = true; list.append(form({}, draw)); } }, "+ ", t("pcs_add")) : null;
    box.replaceChildren(...[h("h2", null, "📍 ", t("pcs_title")), h("p", { class: "sub" }, t(data.can_edit ? "pcs_hint_hr" : "pcs_hint")),
      data.sites.length ? null : h("p", { class: "sub" }, t("pcs_none")), list, add ? h("div", { class: "row", style: { marginTop: "10px" } }, add) : null].filter(Boolean));
    box.hidden = !data.sites.length && !data.can_edit;
  };

  api.get(`/api/employees/${e.id}/checkin-sites`).then((d) => { data = d; draw(); }).catch(() => {});
  return box;
}
