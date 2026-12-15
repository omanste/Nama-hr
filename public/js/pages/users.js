import { api } from "../api.js";
import { t, nm, getLang } from "../i18n.js";
import { h, field, select, toast, errText, pageHead, dateTime, confirm } from "../ui.js";
import { render as rerender, state } from "../app.js";
import { showTempPassword } from "./profile.js";
import { pdfPreview } from "../pdf-preview.js";
import { makePdf, letterPage, logoData, saveBlob, loadScript } from "../att-pdf.js";

const ROLES = ["staff", "manager", "hr", "accounts", "ceo", "chairman", "consultant", "pantry", "admin"];

export async function render(el, _p, { can }) {
  if (!can.admin()) throw { status: 403 };
  const [users, emps] = await Promise.all([api.get("/api/users"), api.get("/api/employees?status=active")]);
  const linked = new Set(users.items.map((u) => u.employee_id).filter(Boolean));
  const act = async (fn) => { try { await fn(); toast(t("saved")); rerender(); } catch (e) { toast(errText(e), "bad"); } };

  const uname = h("input", { name: "username", dir: "ltr", autocapitalize: "none" });
  const role = select("role", ROLES.map((r) => [r, t("role_" + r)]), "staff");
  const emp = select("employee_id", [["", "—"], ...emps.items.filter((e) => !linked.has(e.id)).map((e) => [e.id, `${nm(e)} (${e.emp_no})`])], "");
  emp.addEventListener("change", () => { const e = emps.items.find((x) => String(x.id) === emp.value); if (e && !uname.value) uname.value = e.emp_no.toLowerCase(); });

  el.append(pageHead(t("users_title"), h("div", { class: "row", style: { gap: "6px" } },
      h("button", { class: "btn", type: "button", "data-us": "export", onclick: () => exportXlsx(users.items) }, "⬇ ", t("us_export")),
      h("button", { class: "btn", type: "button", "data-us": "import", onclick: () => importXlsx() }, "⬆ ", t("us_import")),
      h("button", { class: "btn", type: "button", onclick: () => hrCheck() }, "🔎 ", t("uhc_btn")))),
    h("div", { class: "table-wrap" }, h("table", null,
      h("thead", null, h("tr", null, [t("username"), t("employee"), t("role"), t("status"), t("us_pw"), t("last_login"), ""].map((x) => h("th", null, x)))),
      h("tbody", null, users.items.map((u) => {
        const self = u.id === state.me.user.id;
        return h("tr", null,
          h("td", { dir: "ltr" }, u.username), h("td", null, u.employee_id ? h("a", { href: `#/staff/${u.employee_id}` }, nm(u)) : "—"),
          h("td", null, select("role", ROLES.map((r) => [r, t("role_" + r)]), u.role, { disabled: self, "aria-label": t("role"), style: { minWidth: "150px" }, onchange: (e) => act(() => api.put(`/api/users/${u.id}`, { role: e.target.value })) })),
          h("td", null, h("span", { class: `badge ${u.active ? "b-active" : "b-cancelled"}` }, u.active ? t("active") : t("inactive"))),
          h("td", null, h("span", { class: `badge ${u.must_change ? "b-pending" : u.pw_chosen_at ? "b-active" : ""}`, "data-pw": pwState(u) }, t("us_pw_" + pwState(u)))),
          h("td", { class: "num" }, dateTime(u.last_login_at)),
          h("td", null, h("div", { class: "row", style: { flexWrap: "nowrap" } },
            h("button", { class: "btn small", type: "button", onclick: async () => {
              if (!(await confirm(`${t("reset_password")} · ${u.username}?`))) return;
              try { const r = await api.post(`/api/users/${u.id}/reset`); await showTempPassword(u.username, r.tempPassword); } catch (e) { toast(errText(e), "bad"); }
            } }, t("reset_password")),
            u.active ? h("button", { class: "btn small", type: "button", "data-us": "link", title: t("us_link_hint"), onclick: async () => {
              if (!(await confirm(t("us_link_q", { user: u.username })))) return;
              try { const r = await api.post(`/api/users/${u.id}/reset-link`); toast(t("us_link_sent", { via: t("msg_via_" + r.via) })); } catch (e) { toast(errText(e), "bad"); }
            } }, "🔗 ", t("us_link")) : null,
            self ? null : h("button", { class: `btn small ${u.active ? "danger" : ""}`, type: "button", onclick: () => act(() => api.put(`/api/users/${u.id}`, { active: !u.active })) }, u.active ? t("deactivate") : t("activate")))));
      })))),
    h("section", { class: "card" }, h("h2", null, t("add_user")),
      h("form", { class: "fields", onsubmit: async (e) => {
        e.preventDefault();
        try { const r = await api.post("/api/users", { username: uname.value, role: role.value, employee_id: emp.value ? Number(emp.value) : null }); await showTempPassword(r.user.username, r.tempPassword); rerender(); }
        catch (er) { toast(errText(er), "bad"); }
      } }, field(t("link_employee"), emp), field(t("username"), uname, { req: true }), field(t("role"), role),
        h("div", { class: "field", style: { alignSelf: "end" } }, h("button", { class: "btn primary", type: "submit" }, t("add_user"))))));
}

/** own · must_change (a one-time password, or the shared one on dev) · not_chosen (never chose one yet) */
const pwState = (u) => (u.must_change ? "temp" : u.pw_chosen_at ? "own" : "unset");
const COLS = ["username", "role", "active", "emp_no", "name_ar", "name_en", "email", "mobile", "password", "last_login", "created"];

/** Every login as an Excel file (never a password): the same columns the import reads (username, role, active, emp_no). */
async function exportXlsx(items) {
  await loadScript("/vendor/xlsx.full.min.js", () => !!window.XLSX);
  const X = window.XLSX;
  const rows = items.map((u) => ({ username: u.username, role: u.role, active: u.active ? "yes" : "no", emp_no: u.emp_no || "", name_ar: u.name_ar || "", name_en: u.name_en || "",
    email: u.email || "", mobile: u.mobile || "", password: t("us_pw_" + pwState(u)), last_login: u.last_login_at ? String(u.last_login_at).slice(0, 16).replace("T", " ") : "", created: String(u.created_at || "").slice(0, 10) }));
  const ws = X.utils.json_to_sheet(rows, { header: COLS });
  ws["!cols"] = COLS.map((c) => ({ wch: ["name_ar", "name_en", "email"].includes(c) ? 26 : 14 }));
  const help = X.utils.aoa_to_sheet([[t("us_help_title")], [t("us_help_1")], [t("us_help_2")], [t("us_help_3")], [`role: ${ROLES.join(", ")}`], [t("us_help_4")]]);
  help["!cols"] = [{ wch: 110 }];
  const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "users"); X.utils.book_append_sheet(wb, help, "help");
  const out = X.write(wb, { bookType: "xlsx", type: "array" });
  saveBlob(new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `nama-hr-users-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

/** Import from Excel: read the file here, show what would change (nothing saved), then apply. */
async function importXlsx() {
  const file = h("input", { type: "file", accept: ".xlsx,.xls,.csv", "data-us": "file" });
  const links = h("input", { type: "checkbox", checked: true, id: "us-links" });
  const body = h("div", { "data-us": "preview" }, h("p", { class: "sub" }, t("us_import_hint")));
  const apply = h("button", { class: "btn primary", type: "button", disabled: true, "data-us": "apply" }, t("us_apply"));
  let rows = null;
  const head = [t("us_row"), t("username"), t("us_what"), t("us_changes")];
  const show = (r) => {
    const badge = { new: "b-active", update: "b-pending", same: "", error: "b-cancelled" };
    body.replaceChildren(h("p", null, ["new", "update", "same", "error"].map((k) => h("span", { class: `badge ${badge[k]}`, style: { marginInlineEnd: "6px" } }, `${t("us_" + k)}: ${r.counts[k]}`))),
      h("div", { class: "table-wrap" }, h("table", { class: "rl-table" }, h("thead", null, h("tr", null, head.map((x) => h("th", null, x)))),
        h("tbody", null, r.rows.filter((x) => x.action !== "same").map((x) => h("tr", { "data-act": x.action }, [x.n, x.username, h("span", { class: `badge ${badge[x.action]}` }, t("us_" + x.action)), x.error || x.changes.join(" · ")]
          .map((c, i) => h("td", { "data-label": head[i], dir: i === 1 ? "ltr" : null }, c))))))));
    apply.disabled = !!r.counts.error || !(r.counts.new + r.counts.update);
  };
  file.addEventListener("change", async () => {
    const f = file.files[0]; if (!f) return;
    try {
      await loadScript("/vendor/xlsx.full.min.js", () => !!window.XLSX);
      const wb = window.XLSX.read(await f.arrayBuffer(), { type: "array" });
      const ws = wb.Sheets[wb.SheetNames.includes("users") ? "users" : wb.SheetNames[0]];
      rows = window.XLSX.utils.sheet_to_json(ws, { defval: "", raw: false }).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [String(k).trim().toLowerCase(), v])))
        .map((r) => ({ username: r.username, role: r.role, active: r.active, emp_no: r.emp_no }));
      show(await api.post("/api/users/import", { rows, dry: true }));
    } catch (e) { apply.disabled = true; body.replaceChildren(h("p", { class: "note bad" }, errText(e))); }
  });
  apply.addEventListener("click", async () => {
    apply.disabled = true;
    try {
      const r = await api.post("/api/users/import", { rows, dry: false, send_links: links.checked });
      const temp = r.created.filter((c) => c.tempPassword);
      body.replaceChildren(h("p", { class: "note ok", "data-us": "done" }, t("us_done", { n: r.counts.new, u: r.counts.update })),
        r.created.some((c) => c.link) ? h("p", { class: "sub" }, t("us_done_links", { n: r.created.filter((c) => c.link).length })) : null,
        temp.length ? h("div", null, h("p", { class: "sub" }, t("us_done_temp")), h("div", { class: "table-wrap" }, h("table", null, h("tbody", null,
          temp.map((c) => h("tr", null, h("td", { dir: "ltr" }, c.username), h("td", { dir: "ltr" }, h("code", null, c.tempPassword)))))))) : null);
      apply.hidden = true;
    } catch (e) { toast(errText(e), "bad"); apply.disabled = false; }
  });
  const dlg = h("dialog", { class: "dialog wide" },
    h("div", { class: "viewer-head" }, h("b", { style: { flex: 1 } }, "⬆ ", t("us_import")), h("button", { class: "btn small", type: "button", "aria-label": t("close"), onclick: () => dlg.close() }, "✕")),
    h("div", { style: { padding: "0 16px 16px" } },
      h("div", { class: "field" }, h("label", null, t("us_file")), file),
      h("label", { class: "row", style: { gap: "6px", margin: "8px 0" } }, links, t("us_send_links")),
      body, h("div", { class: "row end", style: { marginTop: "12px" } }, apply)));
  dlg.addEventListener("close", () => { dlg.remove(); rerender(); }); document.body.append(dlg); dlg.showModal();
}

/* Check against HR · مطابقة مع الموظفين: each account shows the name and number of the HR › Employees profile it is linked
 * to; this lists the accounts on a profile that has left or a second record of the same person (Apply links the current
 * one — only that link changes, after a backup), and the ones listed only (no profile, no clear match, a login that
 * isn't the number). */
async function hrCheck() {
  const W = (ar, en) => (getLang() === "ar" ? ar : en);
  let R;
  try { R = await api.get("/api/users/hr-check"); } catch (e) { toast(errText(e), "bad"); return; }
  const who = (e) => (e ? `${nm(e)} · ${e.emp_no}${["active", "on_leave"].includes(e.status) ? "" : ` (${t("st_" + e.status) || e.status})`}` : "—");
  const why = (r) => t("uhc_r_" + r.reason);
  const head = [t("username"), t("uhc_shows"), t("uhc_hr"), t("uhc_what")];
  const cells = (r, what) => [r.username, who(r.account), r.hr ? who(r.hr) : (r.candidates || []).map(who).join(" / ") || "—", what];
  const groups = [
    [t("uhc_fix"), R.fix.map((r) => cells(r, `${why(r)} — ${t("uhc_will_link")}`)), "ok"],
    [t("uhc_unmatched"), R.unmatched.map((r) => cells(r, `${why(r)} — ${t("uhc_listed")}`)), "warn"],
    [t("uhc_login"), R.loginDiffers.map((r) => cells(r, `${why(r)} — ${t("uhc_listed")}`)), "muted"],
  ];
  const table = (rows) => rows.length ? h("div", { class: "table-wrap" }, h("table", { class: "rl-table" }, h("thead", null, h("tr", null, head.map((x) => h("th", null, x)))),
    h("tbody", null, rows.map((c) => h("tr", null, c.map((x, i) => h("td", { "data-label": head[i], dir: i === 0 ? "ltr" : null }, x))))))) : h("p", { class: "sub" }, t("uhc_none"));
  const apply = h("button", { class: "btn primary", type: "button", disabled: !R.fix.length, onclick: async () => {
    if (!(await confirm(t("uhc_confirm", { n: R.fix.length })))) return;
    try {
      const r = await api.post("/api/users/hr-check/apply", { ids: R.fix.map((x) => x.id) });
      dlg.close(); toast(t("uhc_done", { n: r.applied.length, f: r.backup }) + (r.nothingElseChanged ? ` ${t("uhc_same")}` : ""));
      rerender();
    } catch (e) { toast(errText(e), "bad"); }
  } }, t("uhc_apply", { n: R.fix.length }));
  const pdf = h("button", { class: "btn", type: "button", onclick: () => pdfPreview({ title: t("uhc_btn"), make: async (onStep) => {
    const logo = await logoData();
    const css = h("style", null, ".uh{width:100%;border-collapse:collapse;font-size:10px;margin-bottom:10px}.uh th,.uh td{border:1px solid #d3ddd9;padding:3px 6px;text-align:start;vertical-align:top}.uh th{background:#e8efec;color:#123c36}h2{font-size:13px;margin:8px 0 4px}");
    const body = [css, ...groups.flatMap(([title, rows]) => [h("h2", null, `${title} (${rows.length})`), rows.length ? h("table", { class: "uh" }, h("thead", null, h("tr", null, head.map((x) => h("th", null, x)))), h("tbody", null, rows.map((c) => h("tr", null, c.map((x) => h("td", null, x)))))) : h("p", null, t("uhc_none"))])];
    return makePdf([letterPage({ title: t("uhc_btn"), period: "", range: "", generated: new Date().toISOString(), note: t("pdf_confidential") }, logo, body)], `nama-hr-accounts-check-${new Date().toISOString().slice(0, 10)}.pdf`, onStep);
  } }) }, "📄 PDF");
  const dlg = h("dialog", { class: "dialog wide" },
    h("div", { class: "viewer-head" }, h("b", { style: { flex: 1 } }, "🔎 ", t("uhc_btn")), h("button", { class: "btn small", type: "button", "aria-label": t("close"), onclick: () => dlg.close() }, "✕")),
    h("div", { style: { padding: "0 16px 16px" } },
      h("p", { class: "sub" }, t("uhc_hint", { n: R.accounts })),
      groups.map(([title, rows, cls]) => h("section", { class: "uhc-group" }, h("h3", null, h("span", { class: `badge ${cls === "ok" ? "b-active" : cls === "warn" ? "b-pending" : ""}` }, rows.length), " ", title), table(rows))),
      h("div", { class: "row end", style: { marginTop: "12px", gap: "8px" } }, pdf, apply)));
  dlg.addEventListener("close", () => dlg.remove()); document.body.append(dlg); dlg.showModal();
}
