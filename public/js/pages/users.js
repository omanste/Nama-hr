import { api } from "../api.js";
import { t, nm } from "../i18n.js";
import { exportButtons } from "../table-export.js";
import { h, field, select, toast, errText, pageHead, dateTime, confirm, backLink } from "../ui.js";
import { render as rerender, state } from "../app.js";
import { showTempPassword } from "./profile.js";
import { pdfPreview } from "../pdf-preview.js";
import { makePdf, letterPage, logoData } from "../att-pdf.js";
// the last sign-in on one short line (Muscat time, 24-hour): 19/12/26 10:30; the full stamp is in the tooltip
const STAMP = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Muscat", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const shortStamp = (iso) => (iso ? STAMP.format(new Date(iso)).replace(",", "") : "—");
const staffId = (no) => String(no || "").trim().toLowerCase().replace(/[^a-z0-9._-]/g, ""); // NAMA-005 → nama-005

const ROLES = ["staff", "manager", "hr", "accounts", "ceo", "chairman", "consultant", "pantry", "admin"];

export async function render(el, _p, { can, query }) {
  if (!can.admin()) throw { status: 403 };
  // the two checks open as pages of their own (#/users?view=match · #/users?view=mail), "Back" returns to the list
  const view = query && query.get("view");
  if (view === "match") return hrCheck(el);
  if (view === "mail") return emailCheck(el);
  if (view === "align") return alignUsernames(el);
  const [users, emps] = await Promise.all([api.get("/api/users"), api.get("/api/employees?status=active")]);
  const linked = new Set(users.items.map((u) => u.employee_id).filter(Boolean));
  const act = async (fn) => { try { await fn(); toast(t("saved")); rerender(); } catch (e) { toast(errText(e), "bad"); } };

  const uname = h("input", { name: "username", dir: "ltr", autocapitalize: "none" });
  const role = select("role", ROLES.map((r) => [r, t("role_" + r)]), "staff");
  const emp = select("employee_id", [["", "—"], ...emps.items.filter((e) => !linked.has(e.id)).map((e) => [e.id, `${nm(e)} (${e.emp_no})`])], "");
  // a staff account's username is the employee's staff ID (lower case), set for you and not typed; Admin accounts and
  // accounts with no employee get the username typed here
  const fixName = () => {
    const e = emps.items.find((x) => String(x.id) === emp.value), auto = !!e && role.value !== "admin";
    if (auto) uname.value = staffId(e.emp_no); else if (uname.readOnly) uname.value = "";
    uname.readOnly = auto; uname.required = !auto; uname.title = auto ? t("ua_auto") : "";
    uname.classList.toggle("ro", auto);
  };
  emp.addEventListener("change", fixName); role.addEventListener("change", fixName); fixName();

  // the sign-in ID (company e-mail · staff ID · username for Admin), the password state, the last sign-in; filters; tick
  // people to send them a set-password link by e-mail. Admin accounts get no links: they sign in as before.
  const xp = h("div", { class: "row" });
  const picked = new Set();
  const PW = ["own", "link", "temp", "old", "none"];
  const fPw = select("pw_filter", [["", t("pw_all")], ...PW.map((k) => [k, t("pw_" + k)])], "", { "aria-label": t("pw_state") });
  const fTf = select("tf_filter", [["", t("tf_all")], ["on", t("tf_f_on")], ["none", t("tf_f_none")], ["admin", t("tf_f_admin")]], "", { "aria-label": t("tf_col") });
  const fPk = select("pk_filter", [["", t("pk_all")], ["on", t("pk_f_on")], ["none", t("pk_f_none")]], "", { "aria-label": t("pk_col") });
  const fText = h("input", { type: "search", placeholder: t("search"), "aria-label": t("search"), class: "grow" });
  const sendBtn = h("button", { class: "btn primary", type: "button", id: "send-links", disabled: true, onclick: () => sendLinks({ ids: [...picked] }) }, "✉️ ", t("send_set_link"), " (", h("span", { id: "picked-n" }, "0"), ")");
  const allBtn = h("button", { class: "btn", type: "button", id: "send-links-all", onclick: async () => {
    const n = users.items.filter((u) => u.role !== "admin" && u.active && u.email && u.employee_id).length;
    if (await confirm(t("send_set_link_all_q", { n }))) sendLinks({ all: true });
  } }, "✉️ ", t("send_set_link_all"));
  const tick = () => { sendBtn.disabled = !picked.size; sendBtn.querySelector("#picked-n").textContent = String(picked.size); };
  const pwBadge = (u) => h("span", { class: `badge pw-${u.pw}${u.temp_expired ? " b-cancelled" : ""}`, title: u.pw_set_at ? dateTime(u.pw_set_at) : "" }, t("pw_" + u.pw), u.temp_expired ? ` · ${t("pw_expired")}` : "");
  const rows = users.items.map((u) => {
    const self = u.id === state.me.user.id, linkable = u.role !== "admin" && !!u.employee_id && u.active;
    const box = linkable ? h("input", { type: "checkbox", "aria-label": `${t("select")} ${u.username}`, onchange: (e) => { if (e.target.checked) picked.add(u.id); else picked.delete(u.id); tick(); } }) : null;
    const tr = h("tr", { "data-user": u.username },
      h("td", null, box),
      h("td", { dir: "ltr" }, u.username), h("td", { dir: "ltr", class: "login-id", title: u.login || "" }, u.login || "—"),
      h("td", { class: "u-name" }, u.employee_id ? h("a", { href: `#/staff/${u.employee_id}` }, nm(u)) : "—"),
      h("td", null, select("role", ROLES.map((r) => [r, t("role_" + r)]), u.role, { disabled: self, "aria-label": t("role"), onchange: (e) => act(() => api.put(`/api/users/${u.id}`, { role: e.target.value })) })),
      h("td", null, h("span", { class: `badge ${u.active ? "b-active" : "b-cancelled"}` }, u.active ? t("active") : t("inactive"))),
      h("td", { class: "pw-cell" }, pwBadge(u)),
      h("td", { class: "tf-cell" }, !u.twofa_required ? h("span", { class: "badge pw-old", title: t("tf_f_admin") }, t("tf_not_needed"))
        : u.twofa.length ? u.twofa.map((m) => h("span", { class: "badge pw-own", title: t("tf_m_" + m) }, t("tf_s_" + m))) : h("span", { class: "badge pw-temp" }, t("tf_f_none"))),
      h("td", { class: "num pk-cell" }, u.role === "admin" ? "—" : String(u.passkeys || 0)),
      h("td", { class: "num u-date", dir: "ltr", title: u.last_login_at ? dateTime(u.last_login_at) : "" }, shortStamp(u.last_login_at)),
      h("td", null, h("div", { class: "row u-acts", style: { flexWrap: "nowrap" } },
        // a temporary password: for people without a company e-mail (Admin types it, or leaves it empty for a generated one);
        // it is shown once and must be changed at the first sign-in, within 48 hours
        h("button", { class: "btn small", type: "button", title: t("temp_password_btn"), "aria-label": `${t("temp_password_btn")} · ${u.username}`, onclick: async () => {
          const typed = await confirm(`${t("temp_password_btn")} · ${u.username}`, { input: t("temp_password_type") });
          if (typed === null) return;
          try {
            const r = await api.post(`/api/users/${u.id}/reset`, typed ? { password: typed } : {});
            await showTempPassword(u.login || u.username, typed || r.tempPassword); rerender();
          } catch (e) { toast(errText(e), "bad"); }
        } }, "🔑"),
        h("button", { class: "btn small", type: "button", "data-sec": u.username, title: t("sec_security"), "aria-label": `${t("sec_security")} · ${u.username}`, onclick: () => securityDialog(u) }, "🛡️"),
        self ? null : h("button", { class: `btn small ${u.active ? "danger" : ""}`, type: "button", "data-toggle": u.username, title: u.active ? t("deactivate") : t("activate"), "aria-label": `${u.active ? t("deactivate") : t("activate")} · ${u.username}`, onclick: () => act(() => api.put(`/api/users/${u.id}`, { active: !u.active })) }, u.active ? "⏻" : "▶"))));
    tr._u = u;
    return tr;
  });
  const filter = () => {
    const q = fText.value.trim().toLowerCase();
    for (const tr of rows) {
      const u = tr._u;
      const hay = `${u.username} ${u.login || ""} ${u.name_ar || ""} ${u.name_en || ""} ${u.emp_no || ""}`.toLowerCase();
      const tf = !u.twofa_required ? "admin" : u.twofa.length ? "on" : "none";
      const pk = u.passkeys ? "on" : "none";
      tr.hidden = (fPw.value && u.pw !== fPw.value) || (fTf.value && tf !== fTf.value) || (fPk.value && pk !== fPk.value) || (q && !hay.includes(q));
    }
  };
  fPw.addEventListener("change", filter); fTf.addEventListener("change", filter); fPk.addEventListener("change", filter); fText.addEventListener("input", filter);
  const list = h("table", { class: "users-table" },
      h("thead", null, h("tr", null, ["", t("username"), t("login_id"), t("employee"), t("role"), t("status"), t("pw_state"), t("tf_col"), t("pk_col"), t("last_login"), ""].map((x, i) => h("th", i === 2 ? { class: "u-th-login" } : null, x)))),
      h("tbody", null, rows));
  const results = h("div", { id: "link-results" });
  async function sendLinks(body) {
    sendBtn.disabled = true; allBtn.disabled = true;
    try {
      const r = await api.post("/api/users/set-links", body);
      const why = (x) => (x.ok ? t("link_sent") : t("link_fail_" + (["no_email", "admin", "inactive", "not_found"].includes(x.error) ? x.error : "other")) + (["no_email", "admin", "inactive", "not_found"].includes(x.error) ? "" : ` (${x.error})`));
      results.replaceChildren(h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", null, t("link_results", { sent: r.sent, failed: r.failed })),
          h("button", { class: "btn small", type: "button", onclick: () => rerender() }, t("close"))),
        h("div", { class: "table-wrap" }, h("table", null, h("thead", null, h("tr", null, [t("employee"), t("login_id"), t("status")].map((x) => h("th", null, x)))),
          h("tbody", null, r.results.map((x) => h("tr", { class: x.ok ? "" : "row-bad" }, h("td", null, nm(x) || x.username || "—"), h("td", { dir: "ltr" }, x.email || x.emp_no || "—"),
            h("td", null, h("span", { class: `badge ${x.ok ? "b-active" : "b-cancelled"}` }, why(x))))))))));
      results.scrollIntoView({ block: "start" });
    } catch (e) { toast(errText(e), "bad"); }
    allBtn.disabled = false; tick();
  }
  exportButtons(xp, { title: t("users_title"), file: "nama-users", me: state.me, parts: () => [{ title: t("users_title"), table: list }] });
  el.append(pageHead(t("users_title"), h("a", { class: "btn", href: "#/users?view=match" }, "🔎 ", t("uhc_btn")),
      h("a", { class: "btn", href: "#/users?view=mail", id: "email-check-btn" }, "📧 ", t("ec_btn")),
      h("a", { class: "btn", href: "#/users?view=align", id: "align-btn" }, "🔢 ", t("ua_btn")), xp),
    h("div", { class: "row users-tools" }, fPw, fTf, fPk, fText, sendBtn, allBtn),
    h("p", { class: "sub users-hint" }, t("users_links_hint")),
    results,
    // full page width, one line per user (its own layout: the role is a field, so the platform rule leaves it to us)
    h("div", { class: "table-wrap lt-own users-wrap", "data-lt-wide": "" }, list),
    h("section", { class: "card" }, h("h2", null, t("add_user")),
      h("form", { class: "fields", onsubmit: async (e) => {
        e.preventDefault();
        try { const r = await api.post("/api/users", { username: uname.value, role: role.value, employee_id: emp.value ? Number(emp.value) : null }); await showTempPassword(r.user.username, r.tempPassword); rerender(); }
        catch (er) { toast(errText(er), "bad"); }
      } }, field(t("link_employee"), emp), field(t("username"), uname), field(t("role"), role),
        h("div", { class: "field", style: { alignSelf: "end" } }, h("button", { class: "btn primary", type: "submit" }, t("add_user"))))));
}

/** A person's sign-in security (Admin): two-step methods, sign-in history (with failed tries), open sessions and trusted
 * devices; "Sign out everywhere"; "Reset two-step sign-in" (a lost phone — the person is told and sets it again). */
async function securityDialog(u) {
  let d;
  try { d = await api.get(`/api/users/${u.id}/security`); } catch (e) { toast(errText(e), "bad"); return; }
  const methodText = (m) => (!m ? "—" : m === "password" ? t("lm_password") : m === "trusted_device" ? t("lm_trusted") : m === "passkey" ? t("lm_passkey") : m.startsWith("2fa_") ? `${t("lm_2fa")} · ${t("tf_s_" + m.slice(4))}` : ["totp", "whatsapp", "email", "backup"].includes(m) ? `${t("lm_2fa")} · ${t("tf_s_" + m)}` : m);
  const reasonText = (r) => (r ? t("lf_" + r) : "");
  const dlg = h("dialog", { class: "dialog wide", id: "sec-dialog" }, h("form", { method: "dialog" },
    h("h2", null, "🛡️ ", t("sec_security"), " · ", u.login || u.username),
    h("p", { class: "sub" }, d.twofa.required ? (d.twofa.methods.filter((m) => m.on).map((m) => t("tf_m_" + m.method)).join(" · ") || t("tf_f_none")) : t("tf_sec_admin")),
    h("div", { class: "row" },
      h("button", { class: "btn", type: "button", id: "sec-signout", onclick: async () => {
        if (!(await confirm(t("sec_signout_q")))) return;
        try { await api.post(`/api/users/${u.id}/signout`, {}); toast(t("saved")); dlg.close(); } catch (e) { toast(errText(e), "bad"); }
      } }, t("sec_signout")),
      d.twofa.required ? h("button", { class: "btn danger", type: "button", id: "sec-reset2fa", onclick: async () => {
        if (!(await confirm(t("sec_reset2fa_q"), { danger: true }))) return;
        try { await api.post(`/api/users/${u.id}/2fa/reset`, {}); toast(t("saved")); dlg.close(); rerender(); } catch (e) { toast(errText(e), "bad"); }
      } }, t("sec_reset2fa")) : null),
    h("h3", null, t("sec_sessions"), ` (${d.sessions.length})`),
    d.sessions.length ? h("div", { class: "table-wrap" }, h("table", null, h("thead", null, h("tr", null, [t("sec_device"), "IP", t("sec_started"), t("sec_last_seen")].map((x) => h("th", null, x)))),
      h("tbody", null, d.sessions.map((x) => h("tr", null, h("td", null, x.device, x.remember ? ` · ${t("remember_me")}` : ""), h("td", { dir: "ltr" }, x.ip || "—"), h("td", { class: "num" }, dateTime(x.started)), h("td", { class: "num" }, dateTime(x.last_seen))))))) : h("p", { class: "sub" }, t("ec_none")),
    h("h3", null, t("tf_trusted"), ` (${d.twofa.devices.length})`),
    d.twofa.devices.length ? h("ul", null, d.twofa.devices.map((x) => h("li", null, `${x.device} · ${t("tf_until")} ${dateTime(x.until)}`))) : h("p", { class: "sub" }, t("ec_none")),
    h("h3", null, t("pk_title"), ` (${(d.passkeys || []).length})`),
    (d.passkeys || []).length ? h("ul", { id: "sec-passkeys" }, d.passkeys.map((p) => h("li", { "data-pk": p.id }, `${p.device || "—"} · ${t("pk_added_on")} ${dateTime(p.created_at)} · ${t("pk_last_used")} ${p.last_used_at ? dateTime(p.last_used_at) : "—"} `,
      h("button", { class: "btn small danger", type: "button", onclick: async () => {
        if (!(await confirm(t("pk_admin_remove_q", { d: p.device || "—" }), { danger: true }))) return;
        try { await api.del(`/api/users/${u.id}/passkeys/${p.id}`); toast(t("saved")); dlg.close(); rerender(); } catch (e) { toast(errText(e), "bad"); }
      } }, t("tf_remove"))))) : h("p", { class: "sub" }, t("ec_none")),
    h("h3", null, t("sec_history")),
    h("div", { class: "table-wrap" }, h("table", { id: "sec-history" }, h("thead", null, h("tr", null, [t("sec_when"), t("sec_device"), "IP", t("sec_method"), t("status")].map((x) => h("th", null, x)))),
      h("tbody", null, d.logins.map((l) => h("tr", { class: l.ok ? "" : "row-bad" }, h("td", { class: "num" }, dateTime(l.at)), h("td", null, l.device), h("td", { dir: "ltr" }, l.ip || "—"),
        h("td", null, methodText(l.method)), h("td", null, h("span", { class: `badge ${l.ok ? "b-active" : "b-cancelled"}` }, l.ok ? t("sec_ok") : reasonText(l.reason)))))))),
    h("div", { class: "row end" }, h("button", { class: "btn primary", type: "submit" }, t("close")))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}

/** The company e-mail check: active staff with no company e-mail (they can't get a link — give a temporary password or
 * add the e-mail in their profile), and one address on two people (it signs neither in until it is fixed). */
async function emailCheck(el) {
  el.append(backLink("#/users"));
  let r;
  try { r = await api.get("/api/users/email-check"); } catch (e) { el.append(h("p", { class: "sub" }, errText(e))); return; }
  const who = (p) => h("a", { href: `#/staff/${p.id}` }, nm(p) || "—");
  const tbl = (head, rows) => h("div", { class: "table-wrap", "data-lt-wide": "" }, h("table", { class: "rl-table" }, h("thead", null, h("tr", null, head.map((x) => h("th", null, x)))),
    h("tbody", null, rows.map((c) => h("tr", null, c.map((x) => h("td", null, x)))))));
  el.append(h("section", { id: "email-check" }, pageHead(`📧 ${t("ec_title")}`),
    h("p", { class: "sub" }, t("ec_summary", { total: r.total, missing: r.missing.length, dup: r.duplicate.length })),
    h("h2", null, t("ec_missing"), ` (${r.missing.length})`),
    r.missing.length ? h("div", { class: "ec-missing" }, tbl([t("employee"), t("emp_no_short"), t("role")], r.missing.map((p) => [who(p), p.emp_no || "—", p.admin ? t("role_admin") : "—"]))) : h("p", { class: "sub" }, t("ec_none")),
    h("h2", null, t("ec_duplicate"), ` (${r.duplicate.length})`),
    r.duplicate.length ? h("div", { class: "ec-dup" }, tbl([t("login_id"), t("employee")], r.duplicate.map((d) => [h("span", { dir: "ltr" }, d.email), h("span", null, d.people.map((p, i) => [i ? "، " : "", who(p), ` (${p.emp_no || "—"})`]))]))) : h("p", { class: "sub" }, t("ec_none"))));
}

/* Check against HR · مطابقة مع الموظفين: each account shows the name and number of the HR › Employees profile it is linked
 * to; this lists the accounts on a profile that has left or a second record of the same person (Apply links the current
 * one — only that link changes, after a backup), and the ones listed only (no profile, no clear match, a login that
 * isn't the number). */
async function hrCheck(el) {
  el.append(backLink("#/users"));
  let R;
  try { R = await api.get("/api/users/hr-check"); } catch (e) { el.append(h("p", { class: "sub" }, errText(e))); return; }
  const who = (e) => (e ? `${nm(e)} · ${e.emp_no}${["active", "on_leave"].includes(e.status) ? "" : ` (${t("st_" + e.status) || e.status})`}` : "—");
  const why = (r) => t("uhc_r_" + r.reason);
  const head = [t("username"), t("uhc_shows"), t("uhc_hr"), t("uhc_what")];
  const cells = (r, what) => [r.username, who(r.account), r.hr ? who(r.hr) : (r.candidates || []).map(who).join(" / ") || "—", what];
  const groups = [
    [t("uhc_fix"), R.fix.map((r) => cells(r, `${why(r)} — ${t("uhc_will_link")}`)), "ok"],
    [t("uhc_unmatched"), R.unmatched.map((r) => cells(r, `${why(r)} — ${t("uhc_listed")}`)), "warn"],
    [t("uhc_login"), R.loginDiffers.map((r) => cells(r, `${why(r)} — ${t("uhc_listed")}`)), "muted"],
  ];
  const table = (rows) => rows.length ? h("div", { class: "table-wrap", "data-lt-wide": "" }, h("table", { class: "rl-table" }, h("thead", null, h("tr", null, head.map((x) => h("th", null, x)))),
    h("tbody", null, rows.map((c) => h("tr", null, c.map((x, i) => h("td", { "data-label": head[i], dir: i === 0 ? "ltr" : null }, x))))))) : h("p", { class: "sub" }, t("uhc_none"));
  const apply = h("button", { class: "btn primary", type: "button", disabled: !R.fix.length, onclick: async () => {
    if (!(await confirm(t("uhc_confirm", { n: R.fix.length })))) return;
    try {
      const r = await api.post("/api/users/hr-check/apply", { ids: R.fix.map((x) => x.id) });
      toast(t("uhc_done", { n: r.applied.length, f: r.backup }) + (r.nothingElseChanged ? ` ${t("uhc_same")}` : ""));
      rerender();
    } catch (e) { toast(errText(e), "bad"); }
  } }, t("uhc_apply", { n: R.fix.length }));
  const pdf = h("button", { class: "btn", type: "button", onclick: () => pdfPreview({ title: t("uhc_btn"), make: async (onStep) => {
    const logo = await logoData();
    const css = h("style", null, ".uh{width:100%;border-collapse:collapse;font-size:10px;margin-bottom:10px}.uh th,.uh td{border:1px solid #d3ddd9;padding:3px 6px;text-align:start;vertical-align:top}.uh th{background:#e8efec;color:#123c36}h2{font-size:13px;margin:8px 0 4px}");
    const body = [css, ...groups.flatMap(([title, rows]) => [h("h2", null, `${title} (${rows.length})`), rows.length ? h("table", { class: "uh" }, h("thead", null, h("tr", null, head.map((x) => h("th", null, x)))), h("tbody", null, rows.map((c) => h("tr", null, c.map((x) => h("td", null, x)))))) : h("p", null, t("uhc_none"))])];
    return makePdf([letterPage({ title: t("uhc_btn"), period: "", range: "", generated: new Date().toISOString(), note: t("pdf_confidential") }, logo, body)], `nama-hr-accounts-check-${new Date().toISOString().slice(0, 10)}.pdf`, onStep);
  } }) }, "📄 PDF");
  el.append(h("section", { id: "hr-check" }, pageHead(`🔎 ${t("uhc_btn")}`, pdf, apply),
    h("p", { class: "sub" }, t("uhc_hint", { n: R.accounts })),
    groups.map(([title, rows, cls]) => h("section", { class: "uhc-group" }, h("h3", null, h("span", { class: `badge ${cls === "ok" ? "b-active" : cls === "warn" ? "b-pending" : ""}` }, rows.length), " ", title), table(rows)))));
}

/* Align usernames with staff IDs · مطابقة أسماء المستخدمين مع الأرقام الوظيفية: a preview (old → new, the employee, any
 * problem); nothing changes until "Apply" — a backup first, then every rename in one go (two passes, so no two accounts
 * clash). Admin accounts keep their username; accounts with no employee are listed, not changed. */
async function alignUsernames(el) {
  el.append(backLink("#/users"));
  let R;
  try { R = await api.get("/api/users/align"); } catch (e) { el.append(h("p", { class: "sub" }, errText(e))); return; }
  const who = (r) => (r.employee_id ? h("a", { href: `#/staff/${r.employee_id}` }, nm(r) || "—") : "—");
  const tbl = (head, rows, cls) => h("div", { class: `table-wrap ${cls}`, "data-lt-wide": "" }, h("table", { class: "rl-table" },
    h("thead", null, h("tr", null, head.map((x) => h("th", null, x)))), h("tbody", null, rows.map((c) => h("tr", null, c.map((x) => h("td", null, x)))))));
  const name = (u) => h("span", { dir: "ltr" }, u);
  const why = (r) => t("ua_p_" + r.problem, { who: r.held_by || "" });
  const apply = h("button", { class: "btn primary", type: "button", id: "align-apply", disabled: !R.renames.length, onclick: async () => {
    if (!(await confirm(t("ua_confirm", { n: R.renames.length })))) return;
    apply.disabled = true;
    try {
      const r = await api.post("/api/users/align/apply", { renames: R.renames.map((x) => ({ id: x.id, to: x.to })) });
      toast(t("ua_done", { n: r.applied.length }));
      rerender();
    } catch (e) { toast(errText(e), "bad"); apply.disabled = false; }
  } }, t("ua_apply", { n: R.renames.length }));
  el.append(h("section", { id: "align-users" }, pageHead(`🔢 ${t("ua_title")}`, apply),
    h("p", { class: "sub" }, t("ua_hint")),
    h("p", { class: "sub" }, t("ua_summary", { n: R.renames.length, ok: R.aligned, p: R.problems.length, a: R.admins.length })),
    h("h2", null, t("ua_renames"), ` (${R.renames.length})`),
    R.renames.length ? tbl([t("ua_old"), t("ua_new"), t("employee"), t("emp_no_short")], R.renames.map((r) => [name(r.username), h("b", null, name(r.to)), who(r), r.emp_no]), "ua-renames") : h("p", { class: "sub" }, t("ua_none")),
    h("h2", null, t("ua_problems"), ` (${R.problems.length})`),
    R.problems.length ? tbl([t("username"), t("employee"), t("emp_no_short"), t("ua_problem")], R.problems.map((r) => [name(r.username), who(r), r.emp_no || "—", why(r)]), "ua-problems") : h("p", { class: "sub" }, t("ua_none")),
    h("h2", null, t("ua_admins"), ` (${R.admins.length})`),
    R.admins.length ? tbl([t("username"), t("employee")], R.admins.map((r) => [name(r.username), who(r)]), "ua-admins") : h("p", { class: "sub" }, t("ua_none"))));
}
