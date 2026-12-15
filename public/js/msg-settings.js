// Settings › WhatsApp & E-mail: the HR mailbox through Microsoft 365 ("Sign in with Microsoft", Admin only — Nama's
// Microsoft 365 has SMTP sign-in switched off), WhatsApp / E-mail / Both for each message type with its WhatsApp
// templates (exact name and language code, checked on iOmniHub), and one log for both channels.
import { api } from "./api.js";
import { t } from "./i18n.js";
import { h, toast, errText, confirm, dateTime, field, select } from "./ui.js";
import { chanTicks, chanIcon } from "./chan-ticks.js";

const TYPES = ["onboarding", "contract", "otp", "interview_invite", "interview_reminder", "interview_cancelled", "application_update", "general"];

/** The HR mailbox (Microsoft). */
export function emailCard() {
  const box = h("section", { class: "card ai-card", id: "email", "data-own-save": "" }, h("p", { class: "sub" }, t("loading")));
  let S = null;
  // back from Microsoft: #/settings/whatsapp?ms=ok|err&m=…
  const q = new URLSearchParams((location.hash.split("?")[1] || ""));
  if (q.get("ms")) {
    if (q.get("ms") === "ok") toast(t("em_connected_ok", { e: q.get("e") || "" }));
    else toast(`${t("em_connect_failed")}: ${q.get("m") || ""}`, "bad", 9000);
    history.replaceState(null, "", "#/settings/whatsapp");
  }
  const load = async () => { S = await api.get("/api/settings/email"); draw(); };
  const signIn = () => { location.href = "/api/ms/start"; };
  function draw() {
    const head = h("h2", null, "✉️ ", t("em_title"));
    const parts = [head, h("p", { class: "sub" }, t("em_intro"))];
    if (!S.configured) {
      parts.push(h("div", { class: "note warn", "data-em": "not-configured" }, h("b", null, t("em_not_configured")), h("div", { class: "sub" }, t("em_missing", { k: S.missing.join(" · ") }))));
    } else if (!S.connected) {
      parts.push(h("div", { class: "ai-status off", "data-em": "off" }, h("b", null, "⏸ ", t("em_off")), h("div", { class: "sub" }, t("em_off_hint"))));
      if (S.admin) parts.push(h("div", { class: "row" }, h("button", { class: "btn primary", type: "button", "data-act": "ms-sign-in", onclick: signIn }, "🔑 ", t("em_sign_in"))));
    } else {
      parts.push(h("div", { class: `ai-status ${S.ready ? "on" : "off"}`, "data-em": S.ready ? "on" : "broken" },
        h("b", null, S.ready ? `✉️ ${t("em_on", { e: S.email })}` : `⚠️ ${t("em_broken")}`),
        h("div", { class: "sub" }, S.account_name ? `${S.account_name} · ` : "", t("em_since", { d: dateTime(S.connected_at) })),
        S.broken ? h("div", { class: "sub" }, S.broken) : null));
      if (S.admin) {
        const name = h("input", { name: "em_from_name", value: S.from_name, maxlength: 80, dir: "auto" });
        parts.push(h("div", { class: "fields" }, field(t("em_from_name"), name, { hint: t("em_from_name_hint", { d: S.default_from_name }) })),
          h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: async () => {
            try { S = await api.put("/api/settings/email", { from_name: name.value }); toast(t("saved")); draw(); } catch (e) { toast(errText(e), "bad"); } } }, t("save"))));
      }
      const to = h("input", { name: "em_test_to", type: "email", dir: "ltr", placeholder: "name@alnama-om.com" });
      const lang = select("em_test_lang", [["ar", "العربية"], ["en", "English"]], "ar", { "aria-label": t("gd_lang") });
      const out = h("div", { class: "ai-test-out", "aria-live": "polite" });
      const test = h("button", { class: "btn", type: "button", "data-act": "em-test", disabled: !S.ready, onclick: async () => {
        test.disabled = true; out.replaceChildren(h("p", { class: "sub" }, "⏳ ", t("wa_sending")));
        try { const r = await api.post("/api/settings/email/test", { to: to.value, lang: lang.value });
          out.replaceChildren(r.ok ? h("div", { class: "note ai-ok" }, "✓ ", t("em_test_ok", { e: r.to })) : h("div", { class: "note bad" }, "✗ ", r.error)); }
        catch (e) { out.replaceChildren(h("div", { class: "note bad" }, errText(e))); }
        finally { test.disabled = !S.ready; }
      } }, "📨 ", t("em_test"));
      parts.push(h("h3", null, t("em_test_title")), h("div", { class: "ai-keyrow" }, to, lang, test), h("p", { class: "sub" }, t("em_test_hint")), out);
      if (S.admin) parts.push(h("div", { class: "row end wrap", style: { marginTop: "10px" } },
        h("button", { class: "btn", type: "button", "data-act": "ms-sign-in", onclick: signIn }, "🔑 ", t("em_sign_in_again")),
        h("button", { class: "btn danger", type: "button", "data-act": "ms-disconnect", onclick: async () => {
          if (!(await confirm(t("em_disconnect_q"), { danger: true }))) return;
          try { S = await api.del("/api/settings/email"); toast(t("em_disconnected")); draw(); } catch (e) { toast(errText(e), "bad"); }
        } }, t("em_disconnect"))));
    }
    if (!S.admin) parts.push(h("p", { class: "sub" }, t("em_admin_only")));
    parts.push(h("p", { class: "sub" }, S.smtp ? t("em_smtp_on") : t("em_smtp_off")));
    box.replaceChildren(...parts);
  }
  load().catch((e) => box.replaceChildren(h("div", { class: "note bad" }, errText(e))));
  return box;
}

/** WhatsApp, E-mail or Both for each message type, with its WhatsApp templates and their check. */
export function channelsCard() {
  const box = h("section", { class: "card", id: "channels", "data-own-save": "" }, h("p", { class: "sub" }, t("loading")));
  let S = null, check = null;
  const load = async () => {
    S = await api.get("/api/settings/messages"); draw();
    // the templates are checked when the page opens (the list read in the last 10 minutes), so a template that isn't
    // approved shows next to its row; "Check the templates" reads it again
    if (!check && S.whatsapp) { try { check = await api.get("/api/settings/messages/templates?cached=1"); draw(); } catch { /* the button still works */ } }
  };
  const STATUS = { approved: "b-approved", waiting: "b-pending", missing: "b-rejected", wrong_language: "b-rejected", not_set: "", not_checked: "" };
  const tplLine = (type, l, tp) => {
    if (!tp || !tp[l]) return null;
    const row = check && check.rows.find((x) => x.purpose === type && x.lang === l);
    return h("div", { class: "sub", dir: "ltr", style: { textAlign: "start" } }, `${l === "ar" ? "AR" : "EN"} · ${tp[l].name || "—"} · ${tp[l].lang}`,
      row ? h("span", { class: `badge ${STATUS[row.status] || ""}`, style: { marginInlineStart: "6px" }, "data-tpl": row.status }, t("mc_st_" + row.status), row.found ? ` (${row.found})` : "") : null);
  };
  // next to the row: the template isn't approved, or the last WhatsApp of this type failed (the e-mail goes instead)
  const BAD = ["missing", "waiting", "wrong_language"];
  const warnings = (x, key) => {
    const out = [];
    const bad = check && check.rows.filter((r) => r.purpose === key && BAD.includes(r.status));
    if (bad && bad.length) out.push(h("div", { class: "note bad mc-warn", "data-warn": "template" }, "⚠️ ", t("mc_warn_tpl", { n: bad.map((r) => `${r.name} (${r.code})`).join("، ") })));
    if (x.last_wa && !x.last_wa.ok) out.push(h("div", { class: "note bad mc-warn", "data-warn": "last" }, "⚠️ ", t("mc_warn_last", { d: dateTime(x.last_wa.at) }),
      x.last_wa.reason ? h("div", { class: "sub", dir: "auto" }, x.last_wa.reason) : null));
    return out;
  };
  // the icons side by side with their tick boxes (chan-ticks.js): [Portal, always on — groups only] WhatsApp · E-mail.
  // The stored value stays one word: both = WhatsApp + E-mail, whatsapp, email, portal = neither (the portal only).
  const ticks = (name, mode, { portal = false, label = "" } = {}) => {
    const el = chanTicks(name, [...(portal ? [{ ch: "portal", on: true, disabled: true, tip: t("ch_portal_always") }] : []),
      { ch: "whatsapp", on: mode === "both" || mode === "whatsapp" }, { ch: "email", on: mode === "both" || mode === "email" }], { label });
    el.value = () => { const w = el.inputs.whatsapp.checked, e = el.inputs.email.checked; return w && e ? "both" : w ? "whatsapp" : e ? "email" : portal ? "portal" : null; };
    return el;
  };
  function draw() {
    const sels = {};
    const rows = S.types.map((x) => {
      sels[x.type] = ticks(`ch_${x.type}`, x.mode, { label: t("mt_" + x.type) });
      const key = x.general ? "general" : x.type;
      return h("tr", { "data-type": x.type }, h("td", null, h("b", null, t("mt_" + x.type)), x.general ? h("div", { class: "sub" }, t("mc_general_tpl")) : null,
        tplLine(key, "ar", x.template), tplLine(key, "en", x.template), ...warnings(x, key)), h("td", null, sels[x.type]));
    });
    // portal notifications, by group: always in the portal, plus WhatsApp and / or E-mail
    const gsels = {};
    const grows = (S.notice_groups || []).map((x) => {
      gsels[x.group] = ticks(`ng_${x.group}`, x.mode, { portal: true, label: t("ng_" + x.group) });
      return h("tr", { "data-group": x.group }, h("td", null, h("b", null, t("ng_" + x.group)), h("div", { class: "sub" }, t("ng_" + x.group + "_hint"))), h("td", null, gsels[x.group]));
    });
    const save = h("button", { class: "btn primary", type: "button", onclick: async () => {
      // a message to someone outside the portal needs WhatsApp or E-mail
      const none = Object.entries(sels).find(([, el]) => !el.value());
      box.querySelectorAll("tr[data-type]").forEach((r) => r.classList.toggle("row-bad", !!none && r.dataset.type === none[0]));
      if (none) { toast(t("mc_need_one", { m: t("mt_" + none[0]) }), "bad"); return; }
      try {
        await api.put("/api/settings/messages", { channels: Object.fromEntries(Object.entries(sels).map(([k, el]) => [k, el.value()])),
          notice_groups: Object.fromEntries(Object.entries(gsels).map(([k, el]) => [k, el.value()])) });
        toast(t("saved")); await load();
      } catch (e) { toast(errText(e), "bad"); }
    } }, t("save"));
    const chk = h("button", { class: "btn", type: "button", "data-act": "check-templates", onclick: async () => {
      chk.disabled = true;
      try { check = await api.get("/api/settings/messages/templates"); draw(); if (check.error) toast(check.error, "bad"); else if (!check.checked) toast(t("mc_meta_note")); } catch (e) { toast(errText(e), "bad"); }
      finally { chk.disabled = false; }
    } }, "🔍 ", t("mc_check"));
    box.replaceChildren(h("h2", null, "🔀 ", t("mc_title")), h("p", { class: "sub" }, t("mc_intro")),
      h("div", { class: "row wrap", style: { gap: "6px 14px" } },
        h("span", { class: `badge ${S.whatsapp ? "b-approved" : ""}` }, "💬 ", t(S.whatsapp ? "mc_wa_ready" : "mc_wa_off")),
        h("span", { class: `badge ${S.mail_ready ? "b-approved" : ""}` }, "✉️ ", t(S.mail_ready ? "mc_mail_ready" : "mc_mail_off"))),
      h("div", { class: "table-wrap" }, h("table", null, h("thead", null, h("tr", null, h("th", null, t("mc_type")), h("th", null, t("mc_channel")))), h("tbody", null, rows))),
      ...(check && !check.checked ? [h("p", { class: "sub" }, t("mc_meta_note"))] : []), // only nodes: replaceChildren would write "null"
      ...(grows.length ? [h("h3", { "data-ng": "" }, "🔔 ", t("ng_title")), h("p", { class: "sub" }, t("ng_intro")),
        h("div", { class: "table-wrap" }, h("table", null, h("thead", null, h("tr", null, h("th", null, t("ng_group")), h("th", null, t("mc_channel")))), h("tbody", null, grows))), h("p", { class: "sub" }, t("ng_portal_note"))] : []),
      h("div", { class: "row end wrap", style: { marginTop: "12px" } }, chk, save));
  }
  load().catch((e) => box.replaceChildren(h("div", { class: "note bad" }, errText(e))));
  return box;
}

/** One log for WhatsApp and e-mail. */
export function messageLogCard() {
  const box = h("section", { class: "card", id: "message-log", "data-own-save": "" });
  const ch = select("log_channel", [["", t("ml_all_channels")], ["whatsapp", t("mc_whatsapp")], ["email", t("mc_email")]], "", { "aria-label": t("mc_channel") });
  const ty = select("log_type", [["", t("ml_all_types")], ...TYPES.map((k) => [k, t("mt_" + k)]), ["test", t("wa_test_title")]], "", { "aria-label": t("mc_type") });
  const failed = h("input", { type: "checkbox", name: "log_failed" });
  const list = h("ul", { class: "wa-loglist", "data-log": "" }), more = h("div", { class: "row" });
  const row = (x) => h("li", { "data-ok": x.ok ? "1" : "0", "data-channel": x.channel },
    x.ok ? "✓ " : "✗ ", h("span", { class: "sub" }, dateTime(x.at), " · ", x.channel === "email" ? "✉️ " : "💬 ", t(x.channel === "email" ? "mc_email" : "mc_whatsapp"), " · ", t(TYPES.includes(x.type) ? "mt_" + x.type : "wa_test_title")),
    " ", h("span", { dir: "ltr" }, x.to || "—"), x.title ? ` · ${x.title}` : "", x.template ? h("span", { class: "sub", dir: "ltr" }, ` · ${x.template}`) : null,
    x.reason ? h("div", { class: "sub" }, x.reason) : null);
  const load = async (before = 0) => {
    const p = new URLSearchParams(); if (ch.value) p.set("channel", ch.value); if (ty.value) p.set("type", ty.value); if (failed.checked) p.set("failed", "1"); if (before) p.set("before", before);
    try {
      const r = await api.get(`/api/settings/messages/log?${p}`);
      if (!before) list.replaceChildren();
      list.append(...r.items.map(row));
      if (!list.children.length) list.append(h("li", { class: "sub" }, t("wa_log_empty")));
      more.replaceChildren(r.more ? h("button", { class: "btn small", type: "button", onclick: () => load(r.items.at(-1).id) }, t("ml_more")) : "");
    } catch (e) { list.replaceChildren(h("li", { class: "note bad" }, errText(e))); }
  };
  for (const c of [ch, ty, failed]) c.addEventListener("change", () => load());
  box.append(h("h2", null, "📜 ", t("ml_title")), h("p", { class: "sub" }, t("ml_intro")),
    h("div", { class: "row wrap", style: { gap: "8px 14px", alignItems: "center" } }, ch, ty, h("label", { class: "row", style: { gap: "6px" } }, failed, t("ml_failed"))),
    list, more);
  load();
  return box;
}
