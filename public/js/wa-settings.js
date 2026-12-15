// Settings › WhatsApp (Admin): staff notifications by WhatsApp, through Meta's WhatsApp Cloud API or through iOmniHub —
// choose one, switch at any time; each keeps its own settings. Step-by-step help for both, the template to create, who
// receives them, and a test to your own mobile. Tokens and keys are sent once and never shown again.
// Templates by purpose: the onboarding link, the contract to review and the signing code each have their own approved
// template in Arabic and English (exact name + language code), what fills each {{n}} and the button; anything else
// uses the general template.
import { api } from "./api.js";
import { t } from "./i18n.js";
import { h, toast, errText, confirm, dateTime, field } from "./ui.js";

const ICON = { meta: "Ⓜ️", iomnihub: "🔷" };
const STEPS = { meta: 9, iomnihub: 7 };
const KEY_URL = { meta: "https://business.facebook.com/settings/system-users", iomnihub: "https://app.iomnihub.ai/settings/team-info" };

export function waTab() {
  const box = h("section", { class: "card ai-card", "data-own-save": "" }, h("p", { class: "sub" }, t("loading")));
  let S = null, P = null;
  const load = async () => { S = await api.get("/api/settings/whatsapp"); P = P || S.provider; draw(); };
  const put = async (body, msg = t("saved")) => { try { S = await api.put("/api/settings/whatsapp", body); toast(msg); draw(); return true; } catch (e) { toast(errText(e), "bad"); return false; } };
  const ready = (p) => (p === "iomnihub" ? S.iomniReady : S.metaReady);

  function draw() {
    const on = S.enabled && S.ready;
    const sw = h("input", { type: "checkbox", name: "wa_enabled", checked: on, class: "ai-switch", onchange: async () => {
      if (sw.checked && !ready(P)) { sw.checked = false; toast(t("wa_finish_first"), "bad"); return; }
      if (!(await put(sw.checked ? { provider: P, enabled: true } : { enabled: false }, sw.checked ? t("wa_turned_on") : t("wa_turned_off")))) sw.checked = !sw.checked;
    } });
    const aud = h("select", { name: "wa_audience", "aria-label": t("wa_audience"), onchange: () => put({ audience: aud.value }) },
      h("option", { value: "all", selected: S.audience === "all" }, t("wa_aud_all")), h("option", { value: "managers", selected: S.audience === "managers" }, t("wa_aud_managers")));
    const cards = h("div", { class: "ai-provs", role: "radiogroup", "aria-label": t("wa_choose") }, ["meta", "iomnihub"].map((p) =>
      h("button", { type: "button", role: "radio", "aria-checked": String(p === P), class: `ai-prov${p === P ? " on" : ""}`, onclick: () => { P = p; draw(); } },
        h("span", { class: "ai-prov-ic", "aria-hidden": "true" }, ICON[p]),
        h("span", { class: "ai-prov-tx" }, h("b", null, t("wa_p_" + p)), h("span", { class: "sub" }, t(`wa_${p}_one`)),
          ready(p) || (S.enabled && S.provider === p) ? h("span", { class: "ai-prov-badges" },
            S.enabled && S.provider === p ? h("span", { class: "badge b-approved" }, "✓ ", t("ai_in_use")) : null,
            ready(p) ? h("span", { class: "badge" }, "🔑 ", t("wa_set_up")) : null) : null))));
    box.replaceChildren(
      h("h2", null, "💬 ", t("st_whatsapp")),
      h("label", { class: "ai-toggle" }, sw, h("span", null, h("b", null, t("wa_switch")), h("div", { class: "sub" }, t("wa_switch_hint")))),
      h("div", { class: `ai-status ${on ? "on" : "off"}` }, h("b", null, on ? `💬 ${t("wa_status_on", { p: t("wa_p_" + S.provider) })}` : `⏸ ${t("wa_status_off")}`),
        h("div", { class: "sub" }, t("wa_what_hint"))),
      h("div", { class: "fields" }, field(t("wa_audience"), aud, { hint: t("wa_audience_hint") })),
      h("h3", null, t("wa_choose")), cards, panel()); // the log: one for WhatsApp and e-mail, below (msg-settings.js)
  }

  function panel() {
    const io = P === "iomnihub";
    const steps = h("ol", { class: "ai-steps" }, Array.from({ length: STEPS[P] }, (_, i) => h("li", null, t(`wa_${P}_s${i + 1}`))));
    const tpl = h("details", { class: "ai-guide", open: !ready(P) }, h("summary", null, "📝 ", t(io ? "wa_tpl_title_io" : "wa_tpl_title_meta")),
      h("p", { class: "sub" }, t(io ? "wa_tpl_hint_io" : "wa_tpl_hint_meta", { n: S.template.name })),
      h("div", { class: "sub" }, "العربية (ar)"), h("pre", { class: "wa-pre", dir: "rtl" }, S.template.ar),
      h("div", { class: "sub" }, "English (en)"), h("pre", { class: "wa-pre", dir: "ltr" }, S.template.en));
    const form = io ? iomniForm() : metaForm();
    const out = h("div", { class: "ai-test-out", "aria-live": "polite" });
    const to = h("input", { name: "wa_test_to", dir: "ltr", inputmode: "tel", placeholder: "+968 9xxxxxxx" });
    const lang = h("select", { name: "wa_test_lang", "aria-label": t("gd_lang") }, h("option", { value: "ar" }, "العربية"), h("option", { value: "en" }, "English"));
    const inUse = S.provider === P;
    const testBtn = h("button", { class: "btn", type: "button", disabled: !ready(P) || !inUse, onclick: async () => {
      testBtn.disabled = true; out.replaceChildren(h("p", { class: "sub" }, "⏳ ", t("wa_sending")));
      try { const r = await api.post("/api/settings/whatsapp/test", { to: to.value, lang: lang.value });
        out.replaceChildren(r.ok ? h("div", { class: "note ai-ok" }, "✓ ", t("wa_test_ok", { p: t("wa_p_" + r.via) })) : h("div", { class: "note bad" }, "✗ ", r.error));
        S = await api.get("/api/settings/whatsapp");
      } catch (e) { out.replaceChildren(h("div", { class: "note bad" }, errText(e))); }
      testBtn.disabled = false;
    } }, "📨 ", t("wa_test"));
    return h("div", { class: "ai-panel" },
      h("h3", null, ICON[P], " ", t("wa_p_" + P)), h("p", { class: "sub" }, t(`wa_${P}_about`)),
      !inUse && S.enabled ? h("div", { class: "note" }, t("wa_other_in_use", { p: t("wa_p_" + S.provider) })) : null,
      h("details", { class: "ai-guide", open: !ready(P) }, h("summary", null, "📋 ", t("wa_guide_title", { p: t("wa_p_" + P) })), steps,
        h("p", { class: "sub" }, "💡 ", t(`wa_${P}_note`)),
        h("a", { class: "btn small", href: KEY_URL[P], target: "_blank", rel: "noopener noreferrer" }, t(io ? "wa_open_iomni" : "wa_open_meta"), " ↗")),
      tpl,
      h("h4", null, "1 · ", t("wa_settings")), form,
      h("h4", null, "2 · ", t("wa_test_title")), h("p", { class: "sub" }, t(inUse ? "wa_test_hint" : "wa_test_hint_switch")),
      h("div", { class: "ai-keyrow" }, to, lang, testBtn), out,
      h("h4", null, "3 · ", t("wa_pp_title")), h("p", { class: "sub" }, t("wa_pp_hint")),
      purposesBox(io, inUse),
      !inUse ? h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", disabled: !ready(P),
        onclick: () => put({ provider: P }, t("wa_now_via", { p: t("wa_p_" + P) })) }, "✓ ", t("wa_use_this", { p: t("wa_p_" + P) }))) : null);
  }

  function secretRow(label, saved, name, ph, onClear) {
    const inp = h("input", { type: "password", name, autocomplete: "new-password", dir: "ltr", spellcheck: "false", placeholder: saved ? `${saved} — ${t("wa_keep_saved")}` : ph });
    const row = field(label, h("div", { class: "ai-keyrow" }, inp,
      saved ? h("button", { class: "btn small danger", type: "button", onclick: async () => { if (await confirm(t("wa_remove_q"), { danger: true, okText: t("delete") })) onClear(); } }, t("ai_key_remove")) : null), { full: true });
    return { row, inp };
  }
  function metaForm() {
    const m = S.meta;
    const f = (name, label, value, attrs = {}) => { const i = h("input", { name, value: value || "", dir: "ltr", ...attrs }); return { i, el: field(label, i) }; };
    const phone = f("phoneId", t("wa_m_phone"), m.phoneId, { inputmode: "numeric" }), tpl = f("template", t("wa_m_template"), m.template, { placeholder: S.template.name });
    const ar = f("langAr", t("wa_m_lang_ar"), m.langAr, { placeholder: "ar" }), en = f("langEn", t("wa_m_lang_en"), m.langEn, { placeholder: "en" }), ver = f("version", t("wa_m_version"), m.version, { placeholder: "v21.0" });
    const tok = secretRow(t("wa_m_token"), m.tokenHint, "token", "EAAG…", () => put({ meta: { clearToken: true } }, t("ai_key_removed")));
    return h("div", null, h("div", { class: "fields" }, phone.el, tpl.el, tok.row, ar.el, en.el, ver.el),
      h("div", { class: "row end", style: { marginTop: "10px" } }, h("button", { class: "btn primary", type: "button", onclick: () =>
        put({ meta: { phoneId: phone.i.value, template: tpl.i.value, langAr: ar.i.value, langEn: en.i.value, version: ver.i.value, ...(tok.inp.value.trim() ? { token: tok.inp.value.trim() } : {}) } }) }, t("save"))));
  }
  function iomniForm() {
    // iOmniHub's customer API, as in Nama CRM: server, tenant ID + API key (sealed), WABA id and sender number, then the
    // general templates (Arabic and English) chosen from the WABA's approved templates
    const io = S.iomni;
    const tenant = secretRow(t("wa_io_tenant"), io.tenantHint, "tenant", "", () => put({ iomni: { clearTenant: true } }, t("ai_key_removed")));
    const key = secretRow(t("wa_io_key"), io.keyHint, "key", "", () => put({ iomni: { clearKey: true } }, t("ai_key_removed")));
    const inp = (name, value, attrs = {}) => h("input", { name, value: value || "", dir: "ltr", spellcheck: "false", ...attrs });
    const srv = inp("base", io.base, { placeholder: io.defaultBase }), waba = inp("wabaId", io.wabaId, { inputmode: "numeric" }), sender = inp("sender", io.sender, { inputmode: "tel", placeholder: "968…" });
    const opt = (v, label, sel) => h("option", { value: v, selected: !!sel }, label);
    const cur = (n, l) => (n ? `${n}|${l || ""}` : "");
    const ar = h("select", { name: "tplAr" }, opt(cur(io.tplArName, io.tplArLang), io.tplArName ? `${io.tplArName} (${io.tplArLang || "?"})` : "—", true));
    const en = h("select", { name: "tplEn" }, opt(cur(io.tplEnName, io.tplEnLang), io.tplEnName ? `${io.tplEnName} (${io.tplEnLang || "?"})` : "—", true));
    const info = h("div", { class: "wa-tplinfo", "aria-live": "polite" });
    const wabaList = h("div", { class: "wa-waba" });
    let tpls = [];
    const showBody = () => { const pick = [ar.value, en.value].map((v) => tpls.find((x) => `${x.name}|${x.language}` === v)).filter(Boolean);
      info.replaceChildren(...pick.map((x) => h("pre", { class: "wa-pre", dir: "auto" }, x.body)), ...(pick.some((x) => x.vars && x.vars !== 3) ? [h("div", { class: "note bad" }, t("wa_io_vars"))] : [])); };
    const fillTpls = async (fresh) => {
      if (!io.wabaId) { info.replaceChildren(h("p", { class: "sub" }, t("wa_io_load_waba_first"))); return; }
      info.replaceChildren(h("p", { class: "sub" }, t("loading")));
      try { tpls = (await api.get(`/api/settings/whatsapp/iomnihub/templates${fresh ? "?refresh=1" : ""}`)).items || []; }
      catch (e) { tpls = []; info.replaceChildren(h("div", { class: "note bad" }, errText(e))); return; }
      const ok = tpls.filter((x) => x.approved);
      const fill = (sel, curV) => sel.replaceChildren(opt("", "—", !curV), ...ok.map((x) => opt(`${x.name}|${x.language}`, `${x.name} (${x.language})`, `${x.name}|${x.language}` === curV)));
      fill(ar, cur(io.tplArName, io.tplArLang)); fill(en, cur(io.tplEnName, io.tplEnLang));
      if (!ok.length) info.replaceChildren(h("p", { class: "sub" }, t("wa_io_no_tpl"))); else showBody();
    };
    ar.onchange = en.onchange = showBody;
    const loadBtn = h("button", { class: "btn", type: "button", disabled: !io.tenantHint || !io.keyHint, onclick: async () => {
      loadBtn.disabled = true; wabaList.replaceChildren(h("p", { class: "sub" }, t("loading")));
      try {
        const r = await api.post("/api/settings/whatsapp/iomnihub/waba", {});
        if (r.items.length === 1) { S = r.settings; toast(t("wa_io_waba_loaded")); draw(); return; }
        wabaList.replaceChildren(r.items.length ? h("div", { class: "sub" }, t("wa_io_pick_waba")) : h("div", { class: "note bad" }, t("wa_io_no_waba")),
          ...r.items.map((w) => h("button", { class: "btn small", type: "button", onclick: () => { waba.value = w.id; sender.value = w.sender; } }, `${w.team || "WABA"} · ${w.id} · +${w.sender}${w.verification ? ` · ${w.verification}` : ""}`)));
      } catch (e) { wabaList.replaceChildren(h("div", { class: "note bad" }, errText(e))); }
      loadBtn.disabled = false;
    } }, "⬇️ ", t("wa_io_load_waba"));
    const refresh = h("button", { class: "btn small", type: "button", disabled: !io.wabaId, onclick: () => fillTpls(true) }, "↻ ", t("wa_io_refresh_tpl"));
    fillTpls(false);
    const split = (v) => { const [n, l] = String(v || "").split("|"); return [n || "", l || ""]; };
    return h("div", null,
      h("div", { class: "fields" }, field(t("wa_io_server"), srv, { full: true, hint: t("wa_io_server_hint", { u: io.defaultBase }) }), tenant.row, key.row),
      h("div", { class: "fields" }, field(t("wa_io_waba"), waba), field(t("wa_io_sender"), sender, { hint: t("wa_io_sender_hint") })),
      h("div", { class: "row" }, loadBtn), wabaList,
      h("div", { class: "fields" }, field(t("wa_io_tpl_ar"), ar), field(t("wa_io_tpl_en"), en)), h("div", { class: "row" }, refresh), info,
      h("div", { class: "row end", style: { marginTop: "10px" } }, h("button", { class: "btn primary", type: "button", onclick: () => {
        const [an, al] = split(ar.value), [enN, el] = split(en.value);
        put({ iomni: { base: srv.value.trim(), wabaId: waba.value.trim(), sender: sender.value.trim(), tplArName: an, tplArLang: al, tplEnName: enN, tplEnLang: el,
          ...(tenant.inp.value.trim() ? { tenant: tenant.inp.value.trim() } : {}), ...(key.inp.value.trim() ? { key: key.inp.value.trim() } : {}) } });
      } }, t("save"))));
  }
  function purposesBox(io, inUse) {
    const wrap = h("div", { class: "wa-pps" });
    const to = h("input", { name: "wa_pp_to", dir: "ltr", inputmode: "tel", placeholder: "+968 9xxxxxxx", "aria-label": t("wa_pp_test_to") });
    let tpls = null; // iOmniHub: the channel's templates, to show whether each name is there
    const cards = Object.entries(S.purposes || {}).map(([k, p]) => {
      const inp = (name, value, ph) => h("input", { name, value: value || "", dir: "ltr", spellcheck: "false", placeholder: ph || "" });
      const side = (l) => ({ name: inp(`${k}_${l}_name`, p[l].name, p.default[l].name), lang: inp(`${k}_${l}_lang`, p[l].lang, p.default[l].lang) });
      const ar = side("ar"), en = side("en");
      const vopt = (v, cur) => h("option", { value: v, selected: v === cur }, t("wa_v_" + v));
      let body = [...p.body];
      const vars = h("div", { class: "wa-pp-vars" });
      const drawVars = () => vars.replaceChildren(...body.map((v, i) => h("label", { class: "wa-pp-var" }, h("span", { dir: "ltr" }, `{{${i + 1}}}`),
        h("select", { name: `${k}_v${i + 1}`, onchange: (e) => { body[i] = e.target.value; } }, p.values.map((x) => vopt(x, v))))),
        h("span", { class: "row" }, body.length < 6 ? h("button", { class: "btn small", type: "button", onclick: () => { body.push(p.values[0]); drawVars(); } }, "＋ ", t("wa_pp_add_var")) : null,
          body.length ? h("button", { class: "btn small", type: "button", onclick: () => { body.pop(); drawVars(); } }, "－ ", t("wa_pp_remove_var")) : null));
      drawVars();
      const btn = h("select", { name: `${k}_button` }, h("option", { value: "", selected: !p.button }, t("wa_pp_no_button")), p.values.map((x) => vopt(x, p.button)));
      const found = h("div", { class: "wa-pp-found" });
      const showFound = () => {
        if (!io) { found.replaceChildren(); return; }
        if (!tpls) { found.replaceChildren(h("p", { class: "sub" }, S.iomni.wabaId ? t("loading") : t("wa_pp_pick_channel"))); return; }
        found.replaceChildren(...[["ar", ar], ["en", en]].map(([l, x]) => {
          const n = x.name.value.trim(), code = x.lang.value.trim(), same = n ? tpls.filter((y) => y.name === n) : [], m = same.find((y) => y.language === code);
          return h("div", { class: "wa-pp-check" }, h("b", null, l === "ar" ? "العربية" : "English", ": "),
            !n ? h("span", { class: "sub" }, t("wa_pp_general"))
              : m ? h("span", { class: `badge ${m.approved ? "b-approved" : "b-rejected"}` }, m.approved ? "✓ " : "✗ ", t("wa_pp_found"), ` · ${m.language} · ${m.status}`)
              : same.length ? h("span", { class: "badge b-rejected" }, "✗ ", t("wa_pp_wrong_lang", { l: same.map((y) => y.language).join(", ") }))
              : h("span", { class: "badge b-rejected" }, "✗ ", t("wa_pp_missing")),
            m ? h("pre", { class: "wa-pre", dir: "auto" }, m.body, ...(m.buttons || []).map((b) => `\n[${b.text || b.type}] ${b.url || ""}`)) : null);
        }));
      };
      ar.name.oninput = en.name.oninput = ar.lang.oninput = en.lang.oninput = showFound;
      const out = h("div", { class: "ai-test-out", "aria-live": "polite" });
      const lang = h("select", { name: `${k}_test_lang`, "aria-label": t("gd_lang") }, h("option", { value: "ar" }, "العربية"), h("option", { value: "en" }, "English"));
      const test = h("button", { class: "btn", type: "button", disabled: !ready(P) || !inUse, onclick: async () => {
        test.disabled = true; out.replaceChildren(h("p", { class: "sub" }, "⏳ ", t("wa_sending")));
        try { const r = await api.post("/api/settings/whatsapp/test", { to: to.value, lang: lang.value, purpose: k });
          out.replaceChildren(r.ok ? h("div", { class: "note ai-ok" }, "✓ ", t("wa_pp_test_ok", { t: r.template === "general" ? t("wa_pp_general") : r.template })) : h("div", { class: "note bad" }, "✗ ", r.error));
        } catch (e) { out.replaceChildren(h("div", { class: "note bad" }, errText(e))); }
        test.disabled = false;
      } }, "📨 ", t("wa_test"));
      const save = () => put({ purposes: { [k]: { ar: { name: ar.name.value.trim(), lang: ar.lang.value.trim() }, en: { name: en.name.value.trim(), lang: en.lang.value.trim() }, body, button: btn.value } } });
      const card = h("details", { class: "ai-guide wa-pp", "data-purpose": k },
        h("summary", null, t("wa_pp_" + k), " ", h("span", { class: "sub", dir: "ltr" }, p.ar.name || "—", " / ", p.en.name || "—")),
        h("p", { class: "sub" }, t(`wa_pp_${k}_hint`)),
        h("div", { class: "fields wa-pp-side" }, field(t("wa_pp_ar_name"), ar.name), field(t("wa_pp_lang_code"), ar.lang)),
        h("div", { class: "fields wa-pp-side" }, field(t("wa_pp_en_name"), en.name), field(t("wa_pp_lang_code"), en.lang)),
        field(t("wa_pp_body"), vars, { full: true, hint: t("wa_pp_body_hint") }),
        field(t("wa_pp_button"), btn, { hint: t(p.auth ? "wa_pp_button_auth" : "wa_pp_button_hint") }),
        found,
        h("div", { class: "row end", style: { marginTop: "10px" } }, h("button", { class: "btn primary", type: "button", onclick: save }, t("save"))),
        h("div", { class: "ai-keyrow" }, lang, test), out);
      return { card, showFound };
    });
    if (io && S.iomni.wabaId && S.iomni.keyHint && S.iomni.tenantHint) api.get("/api/settings/whatsapp/iomnihub/templates")
      .then((r) => { tpls = r.items || []; cards.forEach((c) => c.showFound()); }).catch(() => { tpls = []; cards.forEach((c) => c.showFound()); });
    cards.forEach((c) => c.showFound());
    wrap.append(field(t("wa_pp_test_to"), to, { hint: t(inUse ? "wa_pp_test_hint" : "wa_test_hint_switch") }), ...cards.map((c) => c.card));
    return wrap;
  }
  load().catch((e) => box.replaceChildren(h("div", { class: "note bad" }, errText(e))));
  return box;
}

/** Notifications page: my WhatsApp notifications on or off (shown when Admin turned WhatsApp on and I'm in its audience). */
export async function waMeCard() {
  let s; try { s = await api.get("/api/me/whatsapp"); } catch { return null; }
  if (!s.available) return null;
  const box = h("section", { class: "card push-card" });
  const draw = () => box.replaceChildren(h("div", { class: "card-head" }, h("h2", null, "💬 ", t("wa_me_title")), !s.off ? h("span", { class: "badge b-approved" }, t("push_state_on")) : null),
    h("p", { class: "sub" }, s.phone ? t(s.off ? "wa_me_off" : "wa_me_on", { p: s.phone }) : t("wa_me_no_phone")),
    // on: choose the groups that come by WhatsApp (all of them stay in the portal)
    !s.off && s.phone && (s.groups || []).length ? h("div", { class: "wa-me-groups", "data-wa-groups": "" }, h("p", { class: "sub" }, t("wa_me_groups")),
      ...s.groups.map((g) => {
        const cb = h("input", { type: "checkbox", name: `wa_g_${g}`, checked: !(s.off_groups || []).includes(g), onchange: async () => {
          const off = new Set(s.off_groups || []); if (cb.checked) off.delete(g); else off.add(g);
          try { s = { ...s, ...(await api.put("/api/me/whatsapp", { off_groups: [...off] })) }; toast(t("saved")); } catch (e) { cb.checked = !cb.checked; toast(errText(e), "bad"); }
        } });
        return h("label", { class: "row", style: { gap: "8px" } }, cb, t("ng_" + g));
      })) : null,
    h("button", { class: s.off ? "btn primary" : "btn", type: "button", onclick: async () => {
      try { s = { ...s, ...(await api.put("/api/me/whatsapp", { off: !s.off })) }; toast(t("saved")); draw(); } catch (e) { toast(errText(e), "bad"); }
    } }, s.off ? t("wa_me_turn_on") : t("wa_me_turn_off")));
  draw();
  return box;
}
