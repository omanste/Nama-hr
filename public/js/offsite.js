// Settings › Backup › Off-site backups (Admin): where to send backups (Backblaze B2, S3-compatible, SFTP, Google Drive,
// OneDrive), the schedules (what, where, how often, copies kept), and the recent runs. Keys and passwords are sent once and
// never shown again; Google Drive and OneDrive sign in with «Connect».
import { api } from "./api.js";
import { t, has } from "./i18n.js";
import { backArrow } from "./list-editor.js";
import { h, field, select, toast, errText, confirm, dateTime, num, dmy, showFieldError } from "./ui.js";

const TYPES = ["b2", "s3", "sftp", "gdrive", "onedrive"];
const ICON = { b2: "🔥", s3: "🪣", sftp: "🖥️", gdrive: "🟢", onedrive: "☁️" };
const CONTENTS = ["full", "hr", "hr_photos", "both"];
const FREQS = ["daily", "weekly", "monthly"];
const sizeText = (b) => (b == null ? "—" : b >= 1e9 ? `${num(Math.round(b / 1e8) / 10)} GB` : b >= 1e6 ? `${num(Math.round(b / 1e5) / 10)} MB` : `${num(Math.max(1, Math.round(b / 1e3)))} KB`);
const secs = (a, b) => (a && b ? Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000)) : null);
const dayName = (d) => t(`os_wd${d}`);
const ltr = (x) => h("bdi", { dir: "ltr" }, x);

export function offsiteCards({ query } = {}) {
  let S = null, runs = [], editing = null, adding = null, poll = null;
  const dBox = h("section", { class: "card os-card", id: "offsite", "data-own-save": "" }, h("p", { class: "sub" }, t("loading")));
  const sBox = h("section", { class: "card os-card", id: "offsite-schedules", "data-own-save": "" });
  const rBox = h("section", { class: "card os-card", id: "offsite-runs", "data-own-save": "", "data-export": "nama-backup-runs" });

  const load = async () => {
    try {
      [S, runs] = await Promise.all([api.get("/api/admin/offsite"), api.get("/api/admin/offsite/runs").then((r) => r.items)]);
      draw();
    } catch (e) { dBox.replaceChildren(h("div", { class: "note bad" }, errText(e))); }
  };
  const refreshRuns = async () => {
    try { runs = (await api.get("/api/admin/offsite/runs")).items; S = await api.get("/api/admin/offsite"); drawSchedules(); drawRuns(); } catch { /* next time */ }
  };
  const watch = () => {
    clearInterval(poll);
    if (!runs.some((r) => r.status === "running")) return;
    poll = setInterval(async () => { if (!rBox.isConnected) return clearInterval(poll); await refreshRuns(); if (!runs.some((r) => r.status === "running")) clearInterval(poll); }, 3000);
  };
  const draw = () => { drawDests(); drawSchedules(); drawRuns(); };

  /* ---------------- destinations ---------------- */
  function summary(d) {
    const c = d.config;
    if (d.type === "b2" || d.type === "s3") return [c.bucket, c.folder ? `/${c.folder}` : ""].join("");
    if (d.type === "sftp") return `${c.username}@${c.host}${c.port && c.port !== 22 ? ":" + c.port : ""}${c.folder ? "  ·  " + c.folder : ""}`;
    return [c.account, c.folder].filter(Boolean).join("  ·  ");
  }
  // the destinations: a read-only table with ✏️; a destination's page (Back at the top) has its form, Connect, Test and
  // Delete; "+ Add destination" asks the type first
  const backBtn = (fn) => h("button", { class: "btn small", type: "button", "data-act": "back", onclick: fn }, backArrow(), t("back"));
  function drawDests() {
    const d = editing ? S.destinations.find((x) => x.id === editing) : null;
    if (d || adding) {
      const back = () => { editing = null; adding = null; drawDests(); };
      dBox.replaceChildren(...[h("div", { class: "dept-top" }, backBtn(back), h("h2", null, "🌐 ", d ? d.name : t("os_add_dest"))),
        d ? destRow(d) : null, destForm(d ? d.type : adding, d),
        d ? h("div", { class: "row dept-save le-save" }, h("button", { class: "btn danger", type: "button", "data-act": "delete", onclick: async () => {
          if (!(await confirm(t("os_del_dest_q", { n: d.name }), { danger: true, okText: t("delete") }))) return;
          try { S = await api.del(`/api/admin/offsite/dest/${d.id}`); toast(t("os_deleted")); editing = null; draw(); } catch (e) { toast(errText(e), "bad"); }
        } }, t("delete"))) : null].filter(Boolean));
      return;
    }
    const table = S.destinations.length ? h("div", { class: "table-wrap os-dests" }, h("table", null,
      h("thead", null, h("tr", null, [t("os_f_name"), t("os_d_type"), t("os_d_where"), t("rc_c_status"), ""].map((x) => h("th", null, x)))),
      h("tbody", null, S.destinations.map((x) => {
        const drive = x.type === "gdrive" || x.type === "onedrive", missing = Object.values(x.secrets).some((v) => v.saved && !v.usable);
        return h("tr", { "data-dest": x.id },
          h("td", null, h("b", null, x.name)), h("td", null, ICON[x.type], " ", t(`os_t_${x.type}`)), h("td", null, ltr(summary(x) || "—")),
          h("td", null, missing ? h("span", { class: "badge b-rejected" }, t("os_key_again")) : drive && !x.connected ? h("span", { class: "badge b-pending" }, t("os_not_connected"))
            : h("span", { class: "badge b-approved" }, "✓ ", t(drive ? "os_connected" : "os_ready"))),
          h("td", { class: "dept-act" }, h("button", { class: "btn small", type: "button", "data-act": "edit", title: t("edit"), "aria-label": `${t("edit")}: ${x.name}`, onclick: () => { editing = x.id; adding = null; drawDests(); } }, "✏️")));
      })))) : h("p", { class: "sub" }, t("os_no_dests"));
    dBox.replaceChildren(
      h("div", { class: "dept-top" }, h("h2", null, "🌐 ", t("os_title")), h("button", { class: "btn primary", type: "button", "data-act": "le-new", onclick: () => pickType() }, "＋ ", t("os_add_dest"))),
      h("p", { class: "sub" }, t("os_hint")), h("h3", null, t("os_dests")), table);
  }
  function pickType() {
    const box = h("div", { class: "ai-provs os-types", role: "group", "aria-label": t("os_pick_type") }, TYPES.map((k) =>
      h("button", { type: "button", class: "ai-prov", onclick: () => { adding = k; editing = null; drawDests(); } },
        h("span", { class: "ai-prov-ic", "aria-hidden": "true" }, ICON[k]),
        h("span", { class: "ai-prov-tx" }, h("b", null, t(`os_t_${k}`)), h("span", { class: "sub" }, t(`os_t_${k}_one`))))));
    dBox.querySelector(".os-picker")?.remove();
    dBox.append(h("div", { class: "os-picker" }, h("h3", null, t("os_pick_type")), box, h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dBox.querySelector(".os-picker")?.remove() }, t("cancel")))));
    box.querySelector("button")?.focus();
  }
  function destRow(d) {
    const drive = d.type === "gdrive" || d.type === "onedrive";
    const missing = Object.entries(d.secrets).some(([k, v]) => v.saved && !v.usable);
    const out = h("div", { class: "ai-test-out", "aria-live": "polite" });
    const testBtn = h("button", { class: "btn small", type: "button", disabled: drive && !d.connected, onclick: async () => {
      testBtn.disabled = true; out.replaceChildren(h("p", { class: "sub" }, "⏳ ", t("os_testing")));
      try {
        const r = await api.post(`/api/admin/offsite/dest/${d.id}/test`);
        out.replaceChildren(r.ok ? h("div", { class: "note ai-ok" }, "✓ ", t("os_test_ok", { s: num(Math.round(r.ms / 100) / 10) }), r.host_fp ? h("div", { class: "sub" }, t("os_fp"), " ", ltr(r.host_fp)) : null)
          : h("div", { class: "note bad" }, "✗ ", has(`os_err_${r.code}`) ? t(`os_err_${r.code}`) : t("os_err_store"),
            r.step ? h("div", null, t("os_step"), " ", h("b", null, t(`os_step_${r.step}`))) : null,
            r.hint ? h("div", null, "💡 ", t(`os_hint_${r.hint}`)) : null,
            h("div", { class: "sub", dir: "ltr" }, r.message)));
        if (r.ok && r.host_fp && !d.config.host_fp) S = await api.get("/api/admin/offsite");
      } catch (e) { out.replaceChildren(h("div", { class: "note bad" }, errText(e))); }
      testBtn.disabled = false;
    } }, "🧪 ", t("os_test"));
    const badges = [];
    if (drive) badges.push(d.connected ? h("span", { class: "badge b-approved" }, "✓ ", t("os_connected")) : h("span", { class: "badge b-pending" }, t("os_not_connected")));
    if (missing) badges.push(h("span", { class: "badge b-rejected" }, t("os_key_again")));
    if (d.type === "sftp" && d.config.host_fp) badges.push(h("span", { class: "badge", title: d.config.host_fp }, "🔒 ", t("os_pinned")));
    return h("div", { class: "os-item", "data-dest": d.id },
      h("div", { class: "os-item-head" }, h("span", { class: "os-ic", "aria-hidden": "true" }, ICON[d.type]),
        h("div", { class: "os-item-tx" }, h("b", null, d.name), h("div", { class: "sub" }, t(`os_t_${d.type}`), " · ", ltr(summary(d) || "—"))),
        badges.length ? h("div", { class: "os-badges" }, badges) : null),
      h("div", { class: "row os-acts" },
        drive ? h("a", { class: `btn small${d.connected ? "" : " primary"}`, href: `/api/admin/offsite/dest/${d.id}/oauth/start` }, "🔑 ", t(d.connected ? "os_reconnect" : "os_connect")) : null,
        testBtn,
        null),
      out);
  }

  // the fields each type asks for: [name, kind ("text"|"secret"|"check"|"number"|"area"), required]
  const FORM = {
    b2: [["endpoint", "text", 1], ["bucket", "text", 1], ["folder", "text"], ["key_id", "text", 1], ["app_key", "secret", 1], ["sse", "check"]],
    s3: [["endpoint", "text", 1], ["region", "text", 1], ["bucket", "text", 1], ["folder", "text"], ["access_key", "text", 1], ["secret_key", "secret", 1], ["path_style", "check"], ["sse", "check"]],
    sftp: [["host", "text", 1], ["port", "number"], ["username", "text", 1], ["folder", "text"], ["password", "secret"], ["passphrase", "secret"], ["private_key", "area"]],
    gdrive: [["client_id", "text", 1], ["client_secret", "secret", 1], ["folder", "text"]],
    onedrive: [["client_id", "text", 1], ["client_secret", "secret", 1], ["tenant", "text"], ["folder", "text"]],
  };
  const DEFAULTS = { b2: { sse: true, folder: "nama-hr" }, s3: { region: "us-east-1", path_style: true, folder: "nama-hr" }, sftp: { port: 22, folder: "nama-hr-backups" }, gdrive: { folder: "Nama HR backups" }, onedrive: { tenant: "common", folder: "Nama HR backups" } };
  function destForm(type, d) {
    const c = d ? d.config : DEFAULTS[type];
    const name = h("input", { name: "name", value: d ? d.name : t(`os_t_${type}`), maxlength: 60 });
    const inputs = {};
    const rows = FORM[type].map(([k, kind, req]) => {
      const saved = d && d.secrets[k] && d.secrets[k].saved;
      let el;
      if (kind === "check") el = h("input", { type: "checkbox", name: k, checked: c[k] !== undefined ? !!c[k] : false, class: "os-check" });
      else if (kind === "area") el = h("textarea", { name: k, rows: 4, dir: "ltr", spellcheck: "false", autocomplete: "off", placeholder: saved ? t("os_keep_saved") : "-----BEGIN OPENSSH PRIVATE KEY-----" });
      else if (kind === "secret") el = h("input", { type: "password", name: k, dir: "ltr", autocomplete: "new-password", spellcheck: "false", placeholder: saved ? `${d.secrets[k].last4 ? "••••" + d.secrets[k].last4 + " — " : ""}${t("os_keep_saved")}` : "" });
      else el = h("input", { type: kind === "number" ? "number" : "text", name: k, dir: "ltr", spellcheck: "false", autocapitalize: "off", value: c[k] ?? "", ...(kind === "number" ? { min: 1, max: 65535 } : {}), ...(PH[`${type}.${k}`] ? { placeholder: PH[`${type}.${k}`] } : {}) });
      inputs[k] = el;
      if (kind === "check") return h("label", { class: "row os-check-row", "data-field": k }, el, h("span", null, h("b", null, t(`os_f_${k}`)), h("div", { class: "sub" }, t(`os_f_${k}_hint`))));
      const clearBtn = saved && (kind === "secret" || kind === "area") && !req ? h("button", { class: "btn small", type: "button", onclick: () => { el.dataset.clear = "1"; el.placeholder = t("os_will_clear"); clearBtn.remove(); } }, t("os_remove")) : null;
      return field(t(`os_f_${k}`), clearBtn ? h("div", { class: "ai-keyrow" }, el, clearBtn) : el, { hint: has(`os_f_${k}_hint_${type}`) ? t(`os_f_${k}_hint_${type}`) : has(`os_f_${k}_hint`) ? t(`os_f_${k}_hint`) : null, req: !!req && !saved, full: kind === "area" });
    });
    const drive = type === "gdrive" || type === "onedrive";
    const form = h("form", { class: "os-form", onsubmit: async (e) => {
      e.preventDefault();
      const config = {}, secrets = {}, clear = [];
      for (const [k, kind] of FORM[type]) {
        const el = inputs[k];
        if (kind === "check") config[k] = el.checked;
        else if (kind === "secret" || kind === "area") { if (el.dataset.clear) clear.push(k); else if (el.value) secrets[k] = el.value; }
        else config[k] = kind === "number" ? Number(el.value || 0) || undefined : el.value.trim();
      }
      // fields the portal keeps (pinned key, Drive folder) stay as they are
      try {
        S = await api.put("/api/admin/offsite/dest", { id: d ? d.id : undefined, type, name: name.value, config, secrets, clear });
        toast(t("saved")); editing = null; adding = null; draw();
        if (drive && !S.destinations.find((x) => x.id === S.saved).connected) toast(t("os_now_connect"));
      } catch (err) { if (!(err.field && showFieldError(form, err.field, errText(err)))) toast(errText(err), "bad"); }
    } },
      h("h3", null, ICON[type], " ", t(`os_t_${type}`)),
      h("details", { class: "ai-guide", open: !d }, h("summary", null, "📋 ", t("os_how_title")), h("ol", { class: "ai-steps" }, Array.from({ length: STEPS[type] }, (_, i) => h("li", null, t(`os_${type}_s${i + 1}`))))),
      drive ? h("div", { class: "note" }, h("b", null, t("os_redirect")), h("div", { class: "os-copy" }, h("code", { dir: "ltr" }, S.redirect_uri),
        h("button", { class: "btn small", type: "button", onclick: async () => { try { await navigator.clipboard.writeText(S.redirect_uri); toast(t("os_copied")); } catch { toast(S.redirect_uri); } } }, t("os_copy")))) : null,
      h("div", { class: "fields" }, field(t("os_f_name"), name, { req: true }), rows.filter((r) => !r.matches?.("label")) ),
      rows.filter((r) => r.matches?.("label")),
      type === "sftp" ? h("p", { class: "sub" }, t("os_sftp_auth_hint")) : null,
      h("div", { class: "row end", style: { marginTop: "12px" } },
        h("button", { class: "btn", type: "button", onclick: () => { editing = null; adding = null; drawDests(); } }, t("cancel")),
        h("button", { class: "btn primary", type: "submit" }, t("save"))));
    return h("div", { class: "os-item os-editing" }, form);
  }
  const PH = { "b2.endpoint": "s3.eu-central-003.backblazeb2.com", "b2.bucket": "nama-hr-backups", "s3.endpoint": "https://s3.eu-west-1.amazonaws.com", "sftp.host": "backup.example.com" };
  const STEPS = { b2: 5, s3: 3, sftp: 3, gdrive: 6, onedrive: 6 };

  /* ---------------- schedules ---------------- */
  const whenText = (s) => s.freq === "daily" ? t("os_when_daily", { t: s.time }) : s.freq === "weekly" ? t("os_when_weekly", { d: dayName(s.weekday), t: s.time }) : t("os_when_monthly", { d: s.monthday, t: s.time });
  let sEditing = null;
  // the schedules: a read-only table (Run now, ✏️); a schedule's page (Back at the top) has its form and Delete
  function drawSchedules() {
    const noDest = !S.destinations.length;
    const cur = sEditing && sEditing !== "new" ? S.schedules.find((x) => x.id === sEditing) : null;
    if (cur || sEditing === "new") {
      const back = () => { sEditing = null; drawSchedules(); };
      sBox.replaceChildren(...[h("div", { class: "dept-top" }, backBtn(back), h("h2", null, "🗓️ ", cur ? cur.name : t("os_add_sched"))),
        schedForm(cur),
        cur ? h("div", { class: "row dept-save le-save" }, h("button", { class: "btn danger", type: "button", "data-act": "delete", onclick: async () => {
          if (!(await confirm(t("os_del_sched_q", { n: cur.name }), { danger: true, okText: t("delete") }))) return;
          try { S = await api.del(`/api/admin/offsite/schedule/${cur.id}`); toast(t("os_deleted")); sEditing = null; drawSchedules(); } catch (e) { toast(errText(e), "bad"); }
        } }, t("delete"))) : null].filter(Boolean));
      return;
    }
    sBox.replaceChildren(
      h("div", { class: "dept-top" }, h("h2", null, "🗓️ ", t("os_schedules")), h("button", { class: "btn primary", type: "button", "data-act": "le-new", disabled: noDest, onclick: () => { sEditing = "new"; drawSchedules(); } }, "＋ ", t("os_add_sched"))),
      h("p", { class: "sub" }, t("os_sched_hint")),
      S.schedules.length ? h("div", { class: "table-wrap os-scheds" }, h("table", null,
        h("thead", null, h("tr", null, [t("os_f_name"), t("os_f_contents"), t("os_f_dest"), t("os_f_freq"), t("os_f_keep"), t("os_s_last"), ""].map((x) => h("th", null, x)))),
        h("tbody", null, S.schedules.map(schedRow)))) : h("p", { class: "sub" }, t(noDest ? "os_need_dest" : "os_no_scheds")));
  }
  function schedRow(s) {
    const d = S.destinations.find((x) => x.id === s.dest_id);
    const running = s.last && s.last.status === "running";
    const last = s.last ? h("span", { class: `badge ${s.last.status === "ok" ? "b-approved" : s.last.status === "failed" ? "b-rejected" : "b-pending"}`, title: s.last.error || "" },
      s.last.status === "ok" ? "✓ " : s.last.status === "failed" ? "✗ " : "⏳ ", t(`os_st_${s.last.status}`), " · ", dateTime(s.last.finished_at || s.last.started_at)) : "—";
    return h("tr", { "data-schedule": s.id, class: s.enabled ? null : "muted" },
      h("td", null, s.enabled ? "🟢 " : "⏸ ", h("b", null, s.name)), h("td", null, t(`os_c_${s.contents}`)), h("td", null, d ? `${ICON[d.type]} ${d.name}` : "—"),
      h("td", null, whenText(s), s.enabled && s.next ? h("div", { class: "sub" }, t("os_next", { d: `${dmy(s.next.slice(0, 10))} ${s.next.slice(11)}` })) : s.enabled ? null : h("div", { class: "sub" }, t("os_paused"))),
      h("td", { class: "num" }, num(s.keep)), h("td", null, last),
      h("td", { class: "dept-act" }, h("div", { class: "row lt-actions" },
        h("button", { class: "btn small primary", type: "button", disabled: running, onclick: async () => {
          try { await api.post(`/api/admin/offsite/schedule/${s.id}/run`); toast(t("os_started")); await refreshRuns(); watch(); } catch (e) { toast(errText(e), "bad"); }
        } }, "▶ ", t("os_run_now")),
        h("button", { class: "btn small", type: "button", "data-act": "edit", title: t("edit"), "aria-label": `${t("edit")}: ${s.name}`, onclick: () => { sEditing = s.id; drawSchedules(); } }, "✏️"))));
  }
  function schedForm(s) {
    const v = s || { name: t("os_default_name"), enabled: true, contents: "both", dest_id: S.destinations[0]?.id, freq: "daily", time: "02:00", weekday: 0, monthday: 1, keep: 14 };
    const name = h("input", { name: "name", value: v.name, maxlength: 60 });
    const contents = select("contents", CONTENTS.map((k) => [k, t(`os_c_${k}`)]), v.contents);
    const dest = select("dest_id", S.destinations.map((d) => [d.id, `${ICON[d.type]} ${d.name}`]), v.dest_id);
    const freq = select("freq", FREQS.map((k) => [k, t(`os_f_${k}`)]), v.freq);
    const weekday = select("weekday", [0, 1, 2, 3, 4, 5, 6].map((d) => [d, dayName(d)]), v.weekday ?? 0);
    const monthday = select("monthday", Array.from({ length: 28 }, (_, i) => [i + 1, String(i + 1)]), v.monthday ?? 1);
    const time = h("input", { type: "time", name: "time", value: v.time, step: 300 });
    const keep = h("input", { type: "number", name: "keep", min: 1, max: 365, value: v.keep, style: { maxWidth: "120px" } });
    const enabled = h("input", { type: "checkbox", name: "enabled", checked: v.enabled !== false, class: "os-check" });
    const wdField = field(t("os_f_weekday"), weekday), mdField = field(t("os_f_monthday"), monthday, { hint: t("os_f_monthday_hint") });
    const showDay = () => { wdField.hidden = freq.value !== "weekly"; mdField.hidden = freq.value !== "monthly"; };
    freq.addEventListener("change", showDay); showDay();
    const help = h("p", { class: "sub" });
    const explain = () => { help.textContent = t(`os_c_${contents.value}_hint`); };
    contents.addEventListener("change", explain); explain();
    const form = h("form", { class: "os-form", onsubmit: async (e) => {
      e.preventDefault();
      try {
        S = await api.put("/api/admin/offsite/schedule", { id: s ? s.id : undefined, name: name.value, enabled: enabled.checked, contents: contents.value, dest_id: dest.value,
          freq: freq.value, weekday: Number(weekday.value), monthday: Number(monthday.value), time: time.value, keep: Number(keep.value) });
        toast(t("saved")); sEditing = null; drawSchedules();
      } catch (err) { if (!(err.field && showFieldError(form, err.field, errText(err)))) toast(errText(err), "bad"); }
    } },
      h("h3", null, s ? t("os_edit_sched") : t("os_add_sched")),
      h("label", { class: "row os-check-row" }, enabled, h("b", null, t("os_f_enabled"))),
      h("div", { class: "fields" }, field(t("os_f_name"), name, { req: true }), field(t("os_f_contents"), contents), field(t("os_f_dest"), dest),
        field(t("os_f_freq"), freq), wdField, mdField, field(t("os_f_time"), time, { hint: t("os_f_time_hint") }), field(t("os_f_keep"), keep, { hint: t("os_f_keep_hint") })),
      help,
      h("div", { class: "row end", style: { marginTop: "12px" } },
        h("button", { class: "btn", type: "button", onclick: () => { sEditing = null; drawSchedules(); } }, t("cancel")),
        h("button", { class: "btn primary", type: "submit" }, t("save"))));
    return h("div", { class: "os-item os-editing" }, form);
  }

  /* ---------------- runs ---------------- */
  function drawRuns() {
    const rows = runs.map((r) => h("tr", { "data-run": r.id },
      h("td", null, dateTime(r.started_at), h("div", { class: "sub" }, r.trigger === "manual" ? t("os_manual", { u: r.username || "—" }) : t("os_scheduled"))),
      h("td", null, h("b", null, r.schedule_name || "—"), h("div", { class: "sub" }, t(`os_c_${r.contents}`))),
      h("td", null, r.dest_type ? `${ICON[r.dest_type]} ` : "", r.dest_name || "—"),
      h("td", null, ltr(sizeText(r.bytes)), secs(r.started_at, r.finished_at) != null && r.status !== "running" ? h("div", { class: "sub" }, t("os_secs", { n: num(secs(r.started_at, r.finished_at)) })) : null),
      h("td", null, h("span", { class: `badge ${r.status === "ok" ? "b-approved" : r.status === "failed" ? "b-rejected" : "b-pending"}` }, r.status === "ok" ? "✓ " : r.status === "failed" ? "✗ " : "⏳ ", t(`os_st_${r.status}`)),
        r.error ? h("div", { class: "sub os-err", dir: "auto" }, r.error) : null,
        r.files && r.files.removed && r.files.removed.length ? h("div", { class: "sub" }, t("os_removed", { n: r.files.removed.length })) : null)));
    rBox.replaceChildren(h("h2", null, "🧾 ", t("os_runs")), h("p", { class: "sub" }, t("os_runs_hint")),
      runs.length ? h("div", { class: "table-wrap os-runs" }, h("table", null,
        h("thead", null, h("tr", null, [t("os_r_when"), t("os_r_what"), t("os_r_where"), t("os_r_size"), t("os_r_result")].map((x) => h("th", null, x)))), h("tbody", null, rows)))
        : h("p", { class: "sub" }, t("os_no_runs")));
    watch();
  }

  if (query) {
    const o = query.get("oauth");
    if (o) setTimeout(() => toast(t(`os_oauth_${o}`), o === "ok" ? "ok" : "bad", 6000), 300);
  }
  load();
  return [dBox, sBox, rBox];
}
