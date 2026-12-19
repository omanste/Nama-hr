import { api } from "../api.js";
import { t, nm } from "../i18n.js";
import { h, field, select, toast, errText, pageHead, confirm, num } from "../ui.js";
import { listEditor } from "../list-editor.js";
import { aiTab } from "../ai-settings.js";
import { waTab } from "../wa-settings.js";
import { emailCard, channelsCard, messageLogCard } from "../msg-settings.js";
import { loginOtpCard } from "../login-otp-settings.js";
import { departmentsList, departmentEdit } from "../departments.js";
import { render as rerender } from "../app.js";
import { holidayEditor } from "../holidays.js";
import { geoHelp } from "../geo-help.js";
import { accrualSettingsCard, switchCard } from "../accrual.js";
import { allowanceCard, recalcCard } from "../perm-allowance.js";
import { offsiteCards } from "../offsite.js";
import { companiesTab } from "../company-settings.js";
import { recruitmentTab } from "../rec-settings.js";
import { tripSettingsCard } from "../trip-settings.js";
import { jobTitlesCard } from "../job-titles.js";
import { lawTab } from "../law-settings.js";

export async function render(el, p, { can, me, query }) {
  if (!can.admin()) throw { status: 403 };
  document.getElementById("main")?.classList.add("page-wide"); // every tab takes the page's full width
  const [emps, settings] = await Promise.all([api.get("/api/employees?status=active"), api.get("/api/settings")]);
  const people = [["", t("no_approver")], ...emps.items.map((e) => [e.id, `${nm(e)} (${e.emp_no})`])];
  const save = async (fn) => { try { await fn(); toast(t("saved")); rerender(); } catch (e) { toast(errText(e), "bad"); } };

  // the departments (also on the Departments page for HR): Manager and Department head
  // (made each time the Organization tab opens: a tab is drawn afresh when it is chosen again)
  const slot = (load) => { const x = h("div", null, h("p", { class: "sub" }, t("loading"))); load().then((c) => x.replaceWith(c)).catch((e) => x.replaceChildren(h("div", { class: "note bad" }, errText(e)))); return x; };
  const deptSlot = () => slot(() => (p.dept ? departmentEdit({ id: p.dept, me, backHref: "#/settings?tab=org" }) : departmentsList({ editHref: (id) => `#/settings/org/dept/${id}` })));
  // the job titles: one list, next to the departments
  const jtSlot = () => slot(() => jobTitlesCard({ me }));
  const mgr = select("managers", people, settings.managers_approver_employee_id);
  const chair = select("chairman", people, settings.chairman_employee_id);
  const FINAL = ["unpaid", "annual", "umrah", "hajj", "exam", "patient_care", "childcare", "comp_day"];
  const finalBoxes = FINAL.map((k) => [k, h("input", { type: "checkbox", checked: (settings.ceo_final_types || []).includes(k) })]);
  const HALF = []; for (let m = 10 * 60; m <= 20 * 60; m += 30) HALF.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${m % 60 ? "30" : "00"}`);
  const START = []; for (let m = 6 * 60; m <= 12 * 60 + 30; m += 30) START.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${m % 60 ? "30" : "00"}`);
  const attStart = h("input", { type: "date", value: settings.attendance_start || "" });
  const rStart = h("input", { type: "date", value: settings.ramadan_start || "" });
  const rEnd = h("input", { type: "date", value: settings.ramadan_end || "" });
  const rHours = select("ramadan_hours", [[4, "4"], [4.5, "4.5"], [5, "5"], [5.5, "5.5"], [6, "6"]], settings.ramadan_hours); // at most 6 (Labour Law, Art. 70)
  const hol = holidayEditor(settings.official_holidays || [], { save: (list) => api.put("/api/settings", { official_holidays: list }) });
  const pantrySwitch = h("input", { type: "checkbox", name: "pantry_daily_email", checked: settings.pantry_daily_email === true, style: { width: "22px", height: "22px", minHeight: "0", flex: "none" } });
  const orgSwitch = h("input", { type: "checkbox", name: "org_chart_staff", checked: settings.org_chart_staff === true, style: { width: "22px", height: "22px", minHeight: "0", flex: "none" } });
  // who applies organization chart drafts to the live chart (Admin always)
  const applyBoxes = ["hr", "ceo", "chairman"].map((r) => [r, h("input", { type: "checkbox", name: `org_apply_${r}`, checked: (settings.org_apply_roles || []).includes(r), style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } })]);

  // the cards, by tab (each card keeps its own Save)
  const TABS = {
    org: () => p.dept ? [deptSlot()] : [ // a department's edit page opens alone under the tabs (Back returns to the list)
    deptSlot(), jtSlot(),
    // top management: who the CEO and the Chairman are, and which leave needs the CEO's final approval
    h("section", { class: "card" }, h("h2", null, t("top_mgmt")), h("p", { class: "sub" }, t("top_mgmt_hint")),
      h("div", { class: "fields" }, field(t("role_ceo"), mgr, { hint: t("ceo_hint") }), field(t("role_chairman"), chair, { hint: t("chairman_hint") })),
      h("h3", null, t("ceo_final")), h("p", { class: "sub" }, t("ceo_final_hint")),
      h("div", { class: "row", style: { gap: "6px 16px" } }, finalBoxes.map(([k, box]) => h("label", { class: "row", style: { gap: "6px" } }, box, t("lt_" + k)))),
      h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: () => save(() => api.put("/api/settings", {
        managers_approver_employee_id: mgr.value ? Number(mgr.value) : null, managers_approver_title: "ceo", chairman_employee_id: chair.value ? Number(chair.value) : null,
        ceo_final_types: finalBoxes.filter(([, x]) => x.checked).map(([k]) => k) })) }, t("save")))),
    leaveRemindCard(settings, save),
    // the organization chart for every staff member (view-only); Admin, HR and management always see it
    h("section", { class: "card", id: "org-chart" }, h("h2", null, t("nav_org")),
      h("label", { class: "row", style: { gap: "10px", alignItems: "center" } }, orgSwitch, h("b", null, t("oc_switch"))),
      h("p", { class: "sub" }, t("oc_switch_hint")),
      h("h3", null, t("oc_apply_roles")), h("p", { class: "sub" }, t("oc_apply_roles_hint")),
      h("div", { class: "row", style: { gap: "6px 16px", flexWrap: "wrap" } }, h("label", { class: "row", style: { gap: "6px" } }, h("input", { type: "checkbox", checked: true, disabled: true, style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } }), t("role_admin")),
        applyBoxes.map(([r, box]) => h("label", { class: "row", style: { gap: "6px" } }, box, t("role_" + r)))),
      h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: () => save(() => api.put("/api/settings", { org_chart_staff: orgSwitch.checked, org_apply_roles: applyBoxes.filter(([, x]) => x.checked).map(([r]) => r) })) }, t("save")))),
    contractTypesCard(settings)],
    attendance: () => [
    h("section", { class: "card" }, h("h2", null, t("work_hours")),
      h("p", { class: "sub" }, t("work_hours_hint")),
      h("div", { class: "fields" },
        field(t("attendance_start"), attStart, { hint: t("attendance_start_hint") }),
        field(t("ramadan_start"), rStart), field(t("ramadan_end"), rEnd), field(t("ramadan_hours"), rHours, { hint: t("ramadan_hours_hint") })),
      h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: () => save(() => api.put("/api/settings", {
        ...(attStart.value ? { attendance_start: attStart.value } : {}),
        ramadan_start: rStart.value || null, ramadan_end: rEnd.value || null, ramadan_hours: Number(rHours.value) })) }, t("save")))),
      shiftsCard(settings, save), allowanceCard(settings), recalcCard(), verifyCard(settings, save), workSitesCard(settings), sitesCard(settings, save)],
    lists: () => [
    h("section", { class: "card", id: "holidays", "data-export": "nama-holidays", "data-own-save": "" }, h("h2", null, t("official_holidays")),
      h("p", { class: "sub" }, t("hol_hint")),
      hol.el),
      relationsCard(settings, save), relationsCard(settings, save, "dependent_relations"), familyAlertsCard(settings, save)],
    pantry: () => [
    h("section", { class: "card", id: "pantry" }, h("h2", null, "☕ ", t("pt_nav")),
      h("label", { class: "row", style: { gap: "10px", alignItems: "center" } }, pantrySwitch, h("b", null, t("pt_daily_email"))),
      h("p", { class: "sub" }, t("pt_daily_email_hint")),
      h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: () => save(() => api.put("/api/settings", { pantry_daily_email: pantrySwitch.checked })) }, t("save"))))],
    leave: () => [accrualSettingsCard(settings, save), switchCard({ me, settings })],
    trips: () => [tripSettingsCard()],
    companies: () => [companiesTab()],
    recruitment: () => [recruitmentTab()],
    ai: () => [aiTab()],
    law: () => [lawTab()],
    // WhatsApp & E-mail: the HR mailbox (Microsoft), the channel per message type, WhatsApp, and one log for both
    whatsapp: () => [emailCard(), channelsCard(), loginOtpCard(), waTab(), messageLogCard()],
    backup: () => [...offsiteCards({ query }), backupCard(), restoreCard()],
  };
  // the tab in the address: #/settings?tab=<tab> (older links #/settings/<tab> and a card's id still open its tab)
  const CARD_TAB = { offsite: "backup", "org-chart": "org", "leave-accrual": "leave", "accrual-switch": "leave", "leave-remind": "org", pantry: "pantry", verify: "attendance", "perm-allowance": "attendance", "perm-recalc": "attendance", shifts: "attendance", relations: "lists", "family-relations": "lists", "family-alerts": "lists", email: "whatsapp", channels: "whatsapp", "message-log": "whatsapp", "login-otp": "whatsapp", "law-sources": "law", "law-alerts": "law", "law-advisor": "law" };
  const asked = p.tab || (query && query.get("tab")) || "";
  let tab = TABS[asked] ? asked : CARD_TAB[asked] || "org";
  const tabUrl = (k) => `#/settings?tab=${k}`;
  // an older link (#/settings/<tab>): the address in the one form, without a new history step
  if (!p.dept && p.tab && !location.hash.includes("?")) history.replaceState(history.state, "", tabUrl(tab));
  const panel = h("div", { class: "st-panel", role: "tabpanel", id: "st-panel" });
  /** Draw a tab's cards under the tabs (the title and the tabs stay where they are). */
  function show(k) {
    tab = k;
    panel.replaceChildren(h("p", { class: "sub st-intro" }, t(`st_${k}_hint`)), ...TABS[k]());
    // a card with changes not yet saved is marked; leaving the tab asks first
    for (const c of panel.querySelectorAll("section.card:not([data-own-save])")) {
      const mark = () => { if (!c.classList.contains("dirty")) { c.classList.add("dirty"); c.querySelector("h2")?.append(h("span", { class: "badge b-pending st-dirty" }, t("st_unsaved"))); } };
      c.addEventListener("input", mark); c.addEventListener("change", (e) => { if (e.target.type !== "file") mark(); });
    }
    for (const b of strip.children) { const on = b.dataset.tab === k; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); }
    pick.value = k;
    panel.scrollTop = 0;
  }
  const go = async (k) => {
    if (k === tab && !p.dept) { pick.value = tab; return; }
    if (panel.querySelector("section.card.dirty") && !(await confirm(t("st_leave_q")))) { pick.value = tab; return; }
    if (p.dept) { location.hash = tabUrl(k); return; } // from a department's edit page: the page again, with that tab
    // the tab opens in place; the address changes (a step in the history: Back / Forward and a shared link open it)
    history.pushState(null, "", tabUrl(k));
    show(k);
  };
  const strip = h("div", { class: "st-tabs", role: "tablist", "aria-label": t("nav_settings") }, Object.keys(TABS).map((k) =>
    h("button", { type: "button", role: "tab", class: "st-tab", "data-tab": k, "aria-controls": "st-panel", onclick: () => go(k) },
      h("span", { class: "st-ic", "aria-hidden": "true" }, TAB_ICON[k]), h("span", null, t(`st_${k}`)))));
  // a phone: the tabs as one dropdown
  const pick = h("select", { class: "st-pick", "aria-label": t("nav_settings"), onchange: () => go(pick.value) },
    Object.keys(TABS).map((k) => h("option", { value: k }, `${TAB_ICON[k]} ${t(`st_${k}`)}`)));
  show(tab);
  el.append(pageHead(t("nav_settings")), h("div", { class: "st-bar" }, strip, pick), panel);
  if (asked && CARD_TAB[asked]) requestAnimationFrame(() => document.getElementById(asked)?.scrollIntoView({ block: "start" }));
}
const TAB_ICON = { companies: "🏛️", recruitment: "🤝", org: "🏢", attendance: "🕘", lists: "📅", leave: "🌴", trips: "✈️", pantry: "☕", ai: "🤖", law: "⚖️", whatsapp: "💬", backup: "💾" };

/** How many days before an approved leave starts its manager and department head are reminded (default 2). */
function leaveRemindCard(settings, save) {
  const days = h("input", { type: "number", name: "leave_remind_days", min: 0, max: 30, step: 1, value: settings.leave_remind_days ?? 2, style: { maxWidth: "120px" } });
  return h("section", { class: "card", id: "leave-remind" }, h("h2", null, t("lr_title")), h("p", { class: "sub" }, t("lr_hint")),
    h("div", { class: "fields" }, field(t("lr_days"), days)),
    h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: () => save(() => api.put("/api/settings", { leave_remind_days: Number(days.value) })) }, t("save"))));
}

/** Download a full backup (Admin). */
function backupCard() {
  return h("section", { class: "card" }, h("h2", null, t("backup_download")), h("p", { class: "sub" }, t("st_backup_dl_hint")),
    h("div", { class: "row end" }, h("a", { class: "btn primary", href: "/api/admin/backup" }, "⬇ ", t("backup_download"))));
}

/** Load a full backup (e.g. from the test portal into production). Replaces everything; typed confirmation required. */
function restoreCard() {
  const file = h("input", { type: "file", accept: ".db" });
  const word = h("input", { dir: "ltr", autocomplete: "off", placeholder: "RESTORE" });
  const out = h("div", { "aria-live": "polite" });
  const btn = h("button", { class: "btn danger", type: "button", onclick: async () => {
    const f = file.files[0];
    if (!f) { toast(t("restore_pick"), "bad"); return; }
    if (word.value.trim() !== "RESTORE") { toast(t("restore_type"), "bad"); word.focus(); return; }
    btn.disabled = true; out.replaceChildren(h("p", { class: "sub" }, t("loading")));
    try {
      const r = await api.upload("/api/admin/restore", f, { "x-confirm": "RESTORE" });
      out.replaceChildren(h("div", { class: "note" }, t("restore_done", { staff: r.counts.employees || 0, files: r.counts.uploads || 0 })));
      setTimeout(() => { location.hash = "#/login"; location.reload(); }, 2500);
    } catch (e) { btn.disabled = false; out.replaceChildren(h("div", { class: "note bad" }, errText(e))); }
  } }, t("restore_btn"));
  return h("section", { class: "card" }, h("h2", null, t("restore_title")),
    h("p", { class: "sub" }, t("backup_hint")),
    h("div", { class: "note bad" }, t("restore_warn")),
    h("div", { class: "fields", style: { marginTop: "12px" } }, field(t("restore_file"), file), field(t("restore_type"), word)),
    h("div", { class: "row end", style: { marginTop: "12px" } }, btn), out);
}

/** Check-in verification (Admin): photo, Face ID / fingerprint and location — on or off for everyone (a person can be set
 * apart on their profile). A check that is on but fails still saves the check-in, flagged ⚠️ for the manager. */
function verifyCard(settings, save) {
  const v = settings.verify || { photo: true, faceid: true, location: true };
  const sw = (k) => h("input", { type: "checkbox", name: `verify_${k}`, checked: v[k] !== false, style: { width: "22px", height: "22px", minHeight: "0", flex: "none" } });
  const boxes = { photo: sw("photo"), faceid: sw("faceid"), location: sw("location") };
  const row = (k, ico) => h("label", { class: "verify-row" }, boxes[k], h("span", null, h("b", null, ico, " ", t(`ver_${k}`)), h("div", { class: "sub" }, t(`ver_${k}_hint`))));
  return h("section", { class: "card", id: "verify" }, h("h2", null, t("ver_title")), h("p", { class: "sub" }, t("ver_hint")),
    h("div", { class: "verify-list" }, row("location", "📍"), row("faceid", "🔐"), row("photo", "📷")),
    h("p", { class: "note" }, t("ver_flag_note")),
    h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: () => save(() => api.put("/api/settings", {
      verify: { photo: boxes.photo.checked, faceid: boxes.faceid.checked, location: boxes.location.checked } })) }, t("save"))));
}

/** Lists › Emergency contact relationship, and the family members' relationship (family only): English and Arabic;
 * "Other family member" always stays last. Each add, edit and delete is saved at once. */
function relationsCard(settings, save, name = "emergency_relations") {
  const fam = name === "dependent_relations";
  const L = settings[name] || [];
  const other = L.find((r) => r.other) || { en: "Other family member", ar: "فرد آخر من العائلة", other: true };
  const title = fam ? t("fam_rel_list") : t("rel_list");
  const same = (a, b) => a.en.toLowerCase() === b.en.toLowerCase() || a.ar === b.ar;
  const le = listEditor({
    items: L.filter((r) => !r.other), addInline: true, addLabel: t("le_add"),
    columns: [{ label: t("le_en"), value: (x) => x.en, dir: "ltr" }, { label: t("le_ar"), value: (x) => x.ar, dir: "rtl" }],
    fields: [{ key: "en", label: t("le_en"), dir: "ltr", req: true, attrs: { maxlength: 40 } }, { key: "ar", label: t("le_ar"), dir: "rtl", req: true, attrs: { maxlength: 40 } }],
    title: (x) => `${x.en} · ${x.ar}`,
    check: (x, list, prev) => (list.some((y) => y !== prev && same(x, y)) || same(x, other) ? t("le_taken") : null),
    canDelete: () => true, deleteQ: (x) => t("le_delete_q", { name: `${x.en} · ${x.ar}` }),
    save: (next) => api.put("/api/settings", { [name]: [...next.map(({ en, ar, key }) => ({ en, ar, key })), other] }),
  });
  return h("section", { class: "card", id: fam ? "family-relations" : "relations", "data-own-save": "", "data-export": fam ? "nama-family-relations" : "nama-relations" },
    h("h2", null, title), h("p", { class: "sub" }, t(fam ? "fam_rel_hint2" : "rel_hint2")), le.el,
    h("p", { class: "sub" }, t("rel_other_last", { name: `${other.en} · ${other.ar}` })));
}

/** Organization › Contract types: one name per row; each add, edit and delete is saved at once. */
function contractTypesCard(settings) {
  const le = listEditor({
    items: (settings.contract_types || []).map((name) => ({ name })), addInline: true, addLabel: t("le_add"),
    columns: [{ label: t("ct_type_name"), value: (x) => x.name }],
    fields: [{ key: "name", label: t("ct_type_name"), req: true, attrs: { maxlength: 80 } }],
    title: (x) => x.name,
    check: (x, list, prev) => (list.some((y) => y !== prev && y.name === x.name) ? t("le_taken") : null),
    canDelete: () => true, deleteQ: (x) => t("le_delete_q", { name: x.name }),
    save: (next) => api.put("/api/settings", { contract_types: next.map((x) => x.name) }),
  });
  return h("section", { class: "card", id: "contract-types", "data-own-save": "", "data-export": "nama-contract-types" },
    h("h2", null, t("contract_types")), h("p", { class: "sub" }, t("ct_types_hint2")), le.el);
}

/** Attendance › Work sites: a check-in within a site's radius counts as at work. The list with ✏️; a site's page has its
 *  Google Maps link reader, "Use my location" and "Show on the map". Each add, edit and delete is saved at once. */
function workSitesCard(settings) {
  const mapUrl = (x) => `https://maps.google.com/?q=${x.lat},${x.lng}`;
  const le = listEditor({
    items: settings.att_sites || [], addInline: false, addLabel: t("site_add"), newTitle: t("site_add"),
    columns: [
      { label: t("site_name_ar"), value: (x) => x.name_ar, dir: "rtl" }, { label: t("site_name_en"), value: (x) => x.name_en, dir: "ltr" },
      { label: t("le_coords"), value: (x) => (x.lat !== "" && x.lng !== "" ? h("bdi", { dir: "ltr" }, `${x.lat}, ${x.lng}`) : ""), cls: "num" },
      { label: t("site_radius"), value: (x) => num(x.radius_m), cls: "num" },
      { label: t("site_map"), value: (x) => h("a", { href: mapUrl(x), target: "_blank", rel: "noopener" }, "🗺 ", t("site_map")) }],
    fields: [
      { key: "name_ar", label: t("site_name_ar"), dir: "rtl" }, { key: "name_en", label: t("site_name_en"), dir: "ltr" },
      { key: "lat", label: t("site_lat"), dir: "ltr", req: true, attrs: { inputmode: "decimal" } }, { key: "lng", label: t("site_lng"), dir: "ltr", req: true, attrs: { inputmode: "decimal" } },
      { key: "radius_m", label: t("site_radius"), type: "number", req: true, attrs: { min: 30, max: 2000, step: 10 } }],
    newItem: () => ({ radius_m: 150 }),
    extra: (f) => {
      // paste the place's Google Maps link (a short one too) or "lat, lng": the portal reads the coordinates
      const link = h("input", { name: "map_link", dir: "ltr", placeholder: "https://maps.app.goo.gl/…" });
      const readLink = async () => {
        if (!link.value.trim()) return;
        try { const c = await api.post("/api/settings/map-link", { link: link.value.trim() }); f.lat.value = c.lat; f.lng.value = c.lng; toast(t("site_link_ok")); }
        catch (e) { toast(errText(e), "bad"); }
      };
      return [field(t("site_link"), h("div", { class: "row", style: { flexWrap: "nowrap", gap: "6px" } }, link, h("button", { class: "btn small", type: "button", onclick: readLink }, t("site_link_read"))), { hint: t("site_link_hint") }),
        h("div", { class: "row", style: { gap: "8px", marginTop: "8px" } },
          h("button", { class: "btn small", type: "button", onclick: () => navigator.geolocation ? navigator.geolocation.getCurrentPosition(
            (p) => { f.lat.value = p.coords.latitude.toFixed(6); f.lng.value = p.coords.longitude.toFixed(6); toast(`±${Math.round(p.coords.accuracy)} m`); },
            (e) => (e.code === 1 ? geoHelp() : toast(t("ci_geo_failed"), "bad")), { enableHighAccuracy: true, timeout: 15000 }) : toast(t("ci_no_geo"), "bad") }, t("site_here")),
          h("button", { class: "btn small", type: "button", onclick: () => f.lat.value && f.lng.value && window.open(mapUrl({ lat: f.lat.value, lng: f.lng.value }), "_blank", "noopener") }, "🗺 ", t("site_map")))];
    },
    title: (x) => nm(x) || x.name_ar || x.name_en,
    check: (x) => (!x.name_ar && !x.name_en ? t("le_need_name") : null),
    canDelete: () => true, deleteQ: (x) => t("le_delete_q", { name: nm(x) || x.name_ar || x.name_en }),
    save: async (next) => {
      await api.put("/api/settings", { att_sites: next.map(({ id, name_ar, name_en, lat, lng, radius_m }) => ({ id, name_ar, name_en, lat, lng, radius_m })) });
      // the server gives a new site its id: take the list back from it
      const r = await api.get("/api/settings").catch(() => null);
      if (r) le.set(r.att_sites || []);
    },
  });
  return h("section", { class: "card", id: "att-sites", "data-own-save": "", "data-export": "nama-work-sites" },
    h("h2", null, t("att_sites")), h("p", { class: "sub" }, t("att_sites_hint")), le.el);
}

/** Lists › Family visa reminders: the days before a visa's use-by date, before a residence / visa expires (and weekly
 * once expired, until renewed), and before a family member's passport expires. The employee and HR are told. */
function familyAlertsCard(settings, save) {
  const A = settings.family_alerts || { use_by: [30, 7], expiry: [90, 60, 30, 0], weekly_after: true, passport_days: 183 };
  const list = (v) => h("input", { value: (v || []).join(", "), dir: "ltr", inputmode: "numeric", style: { maxWidth: "220px" } });
  const useBy = list(A.use_by), expiry = list(A.expiry);
  const weekly = h("input", { type: "checkbox", checked: A.weekly_after !== false, style: { width: "22px", height: "22px", minHeight: "0", flex: "none" } });
  const pass = h("input", { type: "number", min: 0, max: 400, step: 1, value: A.passport_days ?? 183, style: { maxWidth: "120px" } });
  const nums = (el) => el.value.split(/[,،\s]+/).filter(Boolean).map(Number);
  return h("section", { class: "card", id: "family-alerts" }, h("h2", null, t("fam_alerts_title")), h("p", { class: "sub" }, t("fam_alerts_hint")),
    h("div", { class: "fields" },
      field(t("fam_alerts_use_by"), useBy, { hint: t("fam_alerts_days_hint") }),
      field(t("fam_alerts_expiry"), expiry, { hint: t("fam_alerts_days_hint") }),
      field(t("fam_alerts_passport"), pass)),
    h("label", { class: "row", style: { gap: "8px", alignItems: "center", marginTop: "8px" } }, weekly, t("fam_alerts_weekly")),
    h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: () => save(() => api.put("/api/settings", {
      family_alerts: { use_by: nums(useBy), expiry: nums(expiry), weekly_after: weekly.checked, passport_days: Number(pass.value) } })) }, t("save"))));
}

/** The three shifts (Admin): Flexible (the default), 10–5 and 10–6 — start, end, the flexible window, work hours and
 * break; and the reminder before each person's check-out time. HR assigns each person's shift on their profile. */
function shiftsCard(settings, save) {
  const S = settings.shifts || {};
  const tm = (name, v) => h("input", { type: "time", name, value: v || "", step: 60, dir: "ltr", style: { maxWidth: "140px" } });
  const nb = (name, v, attrs) => h("input", { type: "number", name, value: v ?? "", style: { maxWidth: "110px" }, ...attrs });
  const rows = {};
  const blocks = [5, 6, 7, 8].map((n) => {
    const d = S[n] || {};
    if (n === 8) { // Fully flexible: work hours, break and the check-in safety window (no start time)
      const r = rows[8] = { work_hours: nb("s8_work", d.work_hours ?? 8, { min: 1, max: 8, step: 0.25 }), break_min: nb("s8_break", d.break_min ?? 60, { min: 0, max: 180, step: 5 }),
        window_from: tm("s8_win_from", d.window_from || "06:00"), window_to: tm("s8_win_to", d.window_to || "22:00") };
      return h("div", { class: "shift-def card" }, h("h3", null, t("shift_8")), h("p", { class: "sub" }, t("shift_8_hint")),
        h("div", { class: "fields" }, field(t("flex_hours"), r.work_hours), field(t("shift_break"), r.break_min),
          field(t("shift_window_from"), r.window_from), field(t("shift_window_to"), r.window_to, { hint: t("shift_window_hint") })));
    }
    const r = rows[n] = { start: tm(`s${n}_start`, d.start), end: tm(`s${n}_end`, d.end), work_hours: nb(`s${n}_work`, d.work_hours, { min: 1, max: 8, step: 0.25 }), break_min: nb(`s${n}_break`, d.break_min, { min: 0, max: 180, step: 5 }) };
    if (n === 5) { r.flex_from = tm("s5_from", d.flex_from); r.flex_to = tm("s5_to", d.flex_to); }
    return h("div", { class: "shift-def card" }, h("h3", null, t(`shift_${n}`)), h("p", { class: "sub" }, t(`shift_${n}_hint`)),
      h("div", { class: "fields" },
        n === 5 ? [field(t("flex_start"), r.flex_from), field(t("flex_end"), r.flex_to)] : [field(t("shift_late_from"), r.start)],
        field(t("flex_hours"), r.work_hours), field(t("shift_break"), r.break_min)));
  });
  const rem = h("input", { type: "number", name: "remind_before_out_min", min: 1, max: 120, step: 1, value: settings.remind_before_out_min ?? 10, style: { maxWidth: "120px" } });
  const read = () => Object.fromEntries([5, 6, 7, 8].map((n) => {
    const r = rows[n], d = S[n] || {};
    const out = { work_hours: Number(r.work_hours.value), break_min: Number(r.break_min.value) };
    if (n === 8) return [n, { ...out, window_from: r.window_from.value, window_to: r.window_to.value }];
    if (n === 5) { out.flex_from = r.flex_from.value; out.flex_to = r.flex_to.value; out.start = r.flex_from.value; out.end = d.end || "17:30"; }
    else { out.start = r.start.value; } // 10–5 / 10–6: the day ends the work hours after the arrival
    return [n, out];
  }));
  return h("section", { class: "card", id: "shifts" }, h("h2", null, t("shifts_title")), h("p", { class: "sub" }, t("shifts_hint")),
    h("div", { class: "shift-defs" }, blocks),
    h("div", { class: "fields", style: { marginTop: "10px" } }, field(t("remind_before_out"), rem, { hint: t("remind_before_out_hint") })),
    h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: () => save(() => api.put("/api/settings", { shifts: read(), remind_before_out_min: Number(rem.value) })) }, t("save"))));
}

/** Work sites for online check-in (a point and a radius) and the late grace. */
function sitesCard(settings, save) {
  const grace = h("input", { type: "number", min: 0, max: 60, step: 1, value: settings.late_grace_min ?? 15, style: { maxWidth: "120px" } });
  // forgotten check-in / check-out reminders: on / off, every how many minutes, how many; the leaving-site reminder
  const R = settings.att_reminders || { in: { on: true, every: 30, max: 4 }, out: { on: true, every: 30, max: 2 }, site: { on: true } };
  const box = (v) => h("input", { type: "checkbox", checked: v, style: { width: "22px", height: "22px", minHeight: "0", flex: "none" } });
  const n = (v, min, max) => h("input", { type: "number", min, max, step: 1, value: v, style: { maxWidth: "110px" } });
  const rin = { on: box(R.in.on), every: n(R.in.every, 5, 240), max: n(R.in.max, 1, 10) }, rout = { on: box(R.out.on), every: n(R.out.every, 5, 240), max: n(R.out.max, 1, 10) }, rsite = box(R.site.on);
  const remBlock = (title, hint, x) => h("div", { class: "rem-block" }, h("label", { class: "row", style: { gap: "8px", alignItems: "center", fontWeight: "600" } }, x.on, title),
    h("div", { class: "fields" }, field(t("rem_every"), x.every), field(t("rem_max"), x.max)), h("p", { class: "sub" }, hint));
  // during the day: "Update location" on / off; minutes after the shift's end before a check-out asks why; the
  // "I'm still working" pause
  const AD = settings.att_day || { loc_on: true, extra_after_min: 30, snooze_min: 60 };
  const adLoc = box(AD.loc_on !== false); adLoc.name = "att_day_loc";
  const adAfter = n(AD.extra_after_min ?? 30, 0, 240); adAfter.name = "att_day_after";
  const adSnooze = n(AD.snooze_min ?? 60, 10, 240); adSnooze.name = "att_day_snooze";
  const remOut = h("input", { type: "number", name: "remind_checkout_min", min: 1, max: 120, step: 1, value: settings.remind_checkout_min ?? 10, style: { maxWidth: "120px" } });
  return h("section", { class: "card", id: "att-rules" }, h("h2", null, t("att_rules_title")),
    h("div", { class: "fields" }, field(t("late_grace"), grace, { hint: t("att_policy_note", { n: grace.value }) }),
      field(t("remind_out"), remOut, { hint: t("remind_out_hint") })),
    h("h3", { style: { marginTop: "16px" } }, t("rem_title")),
    remBlock(t("rem_in"), t("rem_in_hint"), rin), remBlock(t("rem_out"), t("rem_out_hint"), rout),
    h("label", { class: "row", style: { gap: "8px", alignItems: "center", fontWeight: "600", marginTop: "8px" } }, rsite, t("rem_site")), h("p", { class: "sub" }, t("rem_site_hint")),
    h("h3", { style: { marginTop: "16px" } }, t("adl_set_title")),
    h("label", { class: "row", style: { gap: "8px", alignItems: "center", fontWeight: "600" } }, adLoc, t("adl_set_loc")), h("p", { class: "sub" }, t("adl_set_loc_hint")),
    h("div", { class: "fields" }, field(t("adl_set_after"), adAfter, { hint: t("adl_set_after_hint") }), field(t("adl_set_snooze"), adSnooze, { hint: t("adl_set_snooze_hint") })),
    h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: () => save(() => api.put("/api/settings", {
      late_grace_min: Number(grace.value), remind_checkout_min: Number(remOut.value),
      att_day: { loc_on: adLoc.checked, extra_after_min: Number(adAfter.value), snooze_min: Number(adSnooze.value) },
      att_reminders: { in: { on: rin.on.checked, every: Number(rin.every.value), max: Number(rin.max.value) }, out: { on: rout.on.checked, every: Number(rout.every.value), max: Number(rout.max.value) }, site: { on: rsite.checked } } })) }, t("save"))));
}
