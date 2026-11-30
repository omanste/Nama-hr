// Settings › AI & ID reader (Admin): choose the AI that reads ID cards, passports and visas — OpenRouter, OpenAI, Gemini or
// Claude — with step-by-step help for getting each key, the recommended models, and a test on a made-up sample card.
// The key is sent once and never shown again (only its last 4 characters). Off = read on Nama's own server.
import { api } from "./api.js";
import { t, getLang } from "./i18n.js";
import { h, toast, errText, confirm, dmy } from "./ui.js";
import { countryName } from "./countries.js";

const PROVIDERS = ["openrouter", "openai", "gemini", "anthropic"];
const ICON = { openrouter: "🔀", openai: "⚪", gemini: "✦", anthropic: "✳️" };
// where each provider's keys are made (opened in a new tab)
const KEY_URL = { openrouter: "https://openrouter.ai/keys", openai: "https://platform.openai.com/api-keys", gemini: "https://aistudio.google.com/apikey", anthropic: "https://platform.claude.com/settings/keys" };
const STEPS = { openrouter: 7, openai: 7, gemini: 7, anthropic: 7 };
const TAG = { best: ["⭐", "ai_tag_best"], cheap: ["⚡", "ai_tag_cheap"], accurate: ["🎯", "ai_tag_accurate"] };

export function aiTab() {
  const box = h("section", { class: "card ai-card", "data-own-save": "" }, h("p", { class: "sub" }, t("loading")));
  let S = null, P = null, models = {}; // settings, provider on screen, model lists by provider
  const load = async () => { S = await api.get("/api/settings/ai"); P = P || S.provider; draw(); };
  const put = async (body, msg = t("saved")) => { try { S = await api.put("/api/settings/ai", body); toast(msg); draw(); return true; } catch (e) { toast(errText(e), "bad"); return false; } };

  function draw() {
    const on = !!S.enabled && !!S.active;
    // 1. on / off, and what reads IDs right now
    const sw = h("input", { type: "checkbox", name: "ai_enabled", checked: on, class: "ai-switch", onchange: async () => {
      if (sw.checked && !S.keys[P].saved) { sw.checked = false; toast(t("ai_need_key"), "bad"); return; }
      if (!(await put(sw.checked ? { provider: P, use: true, enabled: true } : { provider: P, enabled: false }, sw.checked ? t("ai_turned_on") : t("ai_turned_off")))) sw.checked = !sw.checked;
    } });
    const status = h("div", { class: `ai-status ${on ? "on" : "off"}` },
      h("b", null, on ? `🤖 ${t("ai_status_on", { p: t("ai_p_" + S.active.provider), m: S.active.model })}` : `🖥️ ${t("ai_status_off")}`),
      h("div", { class: "sub" }, on ? t("ai_status_on_hint") : t("ai_local_hint")));
    // 2. the four providers
    const cards = h("div", { class: "ai-provs", role: "radiogroup", "aria-label": t("ai_choose") }, PROVIDERS.map((p) =>
      h("button", { type: "button", role: "radio", "aria-checked": String(p === P), class: `ai-prov${p === P ? " on" : ""}`, onclick: () => { P = p; draw(); } },
        h("span", { class: "ai-prov-ic", "aria-hidden": "true" }, ICON[p]),
        h("span", { class: "ai-prov-tx" }, h("b", null, t("ai_p_" + p)), h("span", { class: "sub" }, t(`ai_${p}_one`)),
          S.keys[p].saved || (S.enabled && S.provider === p) ? h("span", { class: "ai-prov-badges" },
            S.enabled && S.provider === p ? h("span", { class: "badge b-approved" }, "✓ ", t("ai_in_use")) : null,
            S.keys[p].saved ? h("span", { class: "badge" }, "🔑 ", t("ai_key_saved_short")) : null) : null))));
    box.replaceChildren(
      h("h2", null, "🤖 ", t("st_ai")),
      h("label", { class: "ai-toggle" }, sw, h("span", null, h("b", null, t("ai_switch")), h("div", { class: "sub" }, t("ai_switch_hint")))),
      status,
      h("div", { class: "note ai-privacy" }, "🔒 ", t("ai_privacy")),
      h("h3", null, t("ai_choose")), cards,
      providerPanel());
  }

  function providerPanel() {
    const k = S.keys[P];
    // the steps to get a key, then where it goes
    const steps = h("ol", { class: "ai-steps" }, Array.from({ length: STEPS[P] }, (_, i) => h("li", null, t(`ai_${P}_s${i + 1}`))));
    const keyInput = h("input", { type: "password", name: "ai_key", autocomplete: "off", dir: "ltr", spellcheck: "false", placeholder: t(`ai_${P}_key_ph`) });
    const saveKey = async () => {
      const v = keyInput.value.trim();
      if (!v) { toast(t("ai_key_empty"), "bad"); keyInput.focus(); return; }
      delete models[P]; // with the key, the list of the models this account can use
      await put({ provider: P, key: v }, t("ai_key_saved"));
    };
    const keyRow = k.saved && !box.replacing
      ? h("div", { class: "ai-keyrow" }, h("span", { class: `badge ${k.usable ? "b-approved" : "b-rejected"}` }, k.usable ? `✓ ${t("ai_key_saved_as", { l: k.last4 })}` : `⚠ ${t("ai_key_unusable")}`),
        h("button", { class: "btn small", type: "button", onclick: () => { box.replacing = true; draw(); } }, t("ai_key_replace")),
        h("button", { class: "btn small danger", type: "button", onclick: async () => {
          if (!(await confirm(t("ai_key_remove_q", { p: t("ai_p_" + P) }), { danger: true, okText: t("delete") }))) return;
          await put({ provider: P, clear_key: true }, t("ai_key_removed"));
        } }, t("ai_key_remove")))
      : h("div", { class: "ai-keyrow" }, keyInput, h("button", { class: "btn primary", type: "button", onclick: async () => { box.replacing = false; await saveKey(); } }, t("ai_key_save")),
        box.replacing ? h("button", { class: "btn", type: "button", onclick: () => { box.replacing = false; draw(); } }, t("cancel")) : null);
    // the model
    const modelBox = h("div", { class: "ai-models" }, h("p", { class: "sub" }, t("loading")));
    const testOut = h("div", { class: "ai-test-out", "aria-live": "polite" });
    const testBtn = h("button", { class: "btn", type: "button", disabled: !k.saved, onclick: async () => {
      testBtn.disabled = true; testOut.replaceChildren(h("p", { class: "sub" }, "⏳ ", t("ai_testing")));
      try {
        const r = await api.post("/api/settings/ai/test", { provider: P, model: S.model[P] });
        testOut.replaceChildren(r.ok ? testResult(r) : h("div", { class: "note bad" }, h("b", null, "✗ ", getLang() === "ar" ? r.message_ar : r.message_en), r.detail ? h("div", { class: "sub", dir: "ltr" }, r.detail) : null));
      } catch (e) { testOut.replaceChildren(h("div", { class: "note bad" }, errText(e))); }
      testBtn.disabled = false;
    } }, "🧪 ", t("ai_test"));
    const panel = h("div", { class: "ai-panel" },
      h("h3", null, ICON[P], " ", t("ai_p_" + P)),
      h("p", { class: "sub" }, t(`ai_${P}_about`)),
      h("details", { class: "ai-guide", open: !k.saved }, h("summary", null, "📋 ", t("ai_guide_title", { p: t("ai_p_" + P) })),
        steps, h("p", { class: "sub" }, "💡 ", t(`ai_${P}_note`)),
        h("a", { class: "btn small", href: KEY_URL[P], target: "_blank", rel: "noopener noreferrer" }, t("ai_open_keys"), " ↗")),
      h("h4", null, "1 · ", t("ai_key")), keyRow,
      h("h4", null, "2 · ", t("ai_model")), modelBox,
      h("h4", null, "3 · ", t("ai_test_title")), h("p", { class: "sub" }, t("ai_test_hint")), h("div", { class: "row" }, testBtn), testOut,
      !(S.enabled && S.provider === P) && k.saved ? h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: () => put({ provider: P, use: true, enabled: true }, t("ai_turned_on")) }, "✓ ", t("ai_use_this", { p: t("ai_p_" + P) }))) : null);

    async function loadModels() {
      const p = P;
      await null; // the panel is put on the page first (a list already fetched would otherwise arrive before it)
      try { models[p] ||= await api.get(`/api/settings/ai/models?provider=${p}`); } catch (e) { modelBox.replaceChildren(h("div", { class: "note bad" }, errText(e))); return; }
      if (p !== P || !modelBox.isConnected) return;
      drawModels(models[p]);
    }
    function drawModels(M) {
      const cur = S.model[P];
      const pick = async (id) => { if (id && id !== S.model[P]) await put({ provider: P, model: id }, t("ai_model_saved", { m: id })); };
      const reco = M.recommended.map((m) => h("label", { class: `ai-model${m.id === cur ? " on" : ""}` },
        h("input", { type: "radio", name: "ai_model", value: m.id, checked: m.id === cur, onchange: () => pick(m.id) }),
        h("span", null, h("b", { dir: "ltr" }, m.name !== m.id ? `${m.name}` : m.id), " ", h("span", { class: `badge ai-tag-${m.tag}` }, TAG[m.tag][0], " ", t(TAG[m.tag][1])),
          m.name !== m.id ? h("div", { class: "sub", dir: "ltr" }, m.id) : null, h("div", { class: "sub" }, t(`ai_why_${m.tag}`)))));
      const inReco = M.recommended.some((m) => m.id === cur);
      const other = h("select", { name: "ai_model_other", "aria-label": t("ai_model_other") }, h("option", { value: "" }, t("ai_model_other_pick")),
        M.others.map((m) => h("option", { value: m.id, selected: m.id === cur }, m.name && m.name !== m.id ? `${m.name} — ${m.id}` : m.id)));
      other.onchange = () => pick(other.value);
      const typed = h("input", { name: "ai_model_typed", dir: "ltr", placeholder: t("ai_model_typed_ph"), value: inReco || M.others.some((m) => m.id === cur) ? "" : cur });
      modelBox.replaceChildren(...[
        h("div", { class: "ai-model-list" }, reco),
        !M.live ? h("p", { class: "sub" }, "ℹ️ ", t(S.keys[P].saved ? "ai_models_offline" : "ai_models_need_key")) : null,
        h("details", { class: "ai-more", open: !inReco }, h("summary", null, t("ai_model_other")),
          M.others.length ? other : null,
          h("div", { class: "ai-keyrow" }, typed, h("button", { class: "btn small", type: "button", onclick: () => pick(typed.value.trim()) }, t("save"))),
          P === "openrouter" ? h("p", { class: "sub" }, t("ai_openrouter_any")) : null)].filter(Boolean));
    }
    loadModels();
    return panel;
  }

  const show = (k, v) => k === "gender" ? t("g_" + v) : k === "nationality" ? countryName(v, getLang()) : k === "kind" ? t({ id: "dt_civil_id", passport: "dt_passport", visa: "dt_visa" }[v] || "dt_other") : k === "dob" || k === "expiry" ? dmy(v) : String(v);
  function testResult(r) {
    const f = r.found || {};
    const L = [["kind", "ai_f_kind"], ["name_en", "f_name_en"], ["name_ar", "f_name_ar"], ["civil_id", "f_civil_id"], ["dob", "f_dob"], ["expiry", "doc_expiry"], ["gender", "f_gender"], ["nationality", "f_nationality"]];
    const got = L.filter(([k]) => f[k]);
    return h("div", { class: "note ai-ok" }, h("b", null, "✓ ", t("ai_test_ok", { s: (r.ms / 1000).toFixed(1), m: r.model })),
      h("ul", { class: "ai-found" }, got.map(([k, lab]) => h("li", null, t(lab), ": ", h("b", { dir: "auto" }, show(k, f[k])), (f.verified || []).includes(k) ? " ✓" : ""))),
      h("div", { class: "sub" }, t("ai_test_ok_hint")));
  }

  load().catch((e) => box.replaceChildren(h("div", { class: "note bad" }, errText(e))));
  return box;
}
