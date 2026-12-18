import { api } from "../api.js";
import { t, nm, getLang } from "../i18n.js";
import { exportButtons } from "../table-export.js";
import { h, field, select, toast, errText, pageHead, dateTime, confirm } from "../ui.js";
import { render as rerender, state } from "../app.js";
import { showTempPassword } from "./profile.js";
import { pdfPreview } from "../pdf-preview.js";
import { makePdf, letterPage, logoData } from "../att-pdf.js";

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

  const xp = h("div", { class: "row" });
  const list = h("table", null,
      h("thead", null, h("tr", null, [t("username"), t("employee"), t("role"), t("status"), t("last_login"), ""].map((x) => h("th", null, x)))),
      h("tbody", null, users.items.map((u) => {
        const self = u.id === state.me.user.id;
        return h("tr", null,
          h("td", { dir: "ltr" }, u.username), h("td", null, u.employee_id ? h("a", { href: `#/staff/${u.employee_id}` }, nm(u)) : "—"),
          h("td", null, select("role", ROLES.map((r) => [r, t("role_" + r)]), u.role, { disabled: self, "aria-label": t("role"), onchange: (e) => act(() => api.put(`/api/users/${u.id}`, { role: e.target.value })) })),
          h("td", null, h("span", { class: `badge ${u.active ? "b-active" : "b-cancelled"}` }, u.active ? t("active") : t("inactive"))),
          h("td", { class: "num" }, dateTime(u.last_login_at)),
          h("td", null, h("div", { class: "row", style: { flexWrap: "nowrap" } },
            h("button", { class: "btn small", type: "button", onclick: async () => {
              if (!(await confirm(`${t("reset_password")} · ${u.username}?`))) return;
              try { const r = await api.post(`/api/users/${u.id}/reset`); await showTempPassword(u.username, r.tempPassword); } catch (e) { toast(errText(e), "bad"); }
            } }, t("reset_password")),
            self ? null : h("button", { class: `btn small ${u.active ? "danger" : ""}`, type: "button", onclick: () => act(() => api.put(`/api/users/${u.id}`, { active: !u.active })) }, u.active ? t("deactivate") : t("activate")))));
      })));
  exportButtons(xp, { title: t("users_title"), file: "nama-users", me: state.me, parts: () => [{ title: t("users_title"), table: list }] });
  el.append(pageHead(t("users_title"), h("button", { class: "btn", type: "button", onclick: () => hrCheck() }, "🔎 ", t("uhc_btn")), xp),
    h("div", { class: "table-wrap" }, list),
    h("section", { class: "card" }, h("h2", null, t("add_user")),
      h("form", { class: "fields", onsubmit: async (e) => {
        e.preventDefault();
        try { const r = await api.post("/api/users", { username: uname.value, role: role.value, employee_id: emp.value ? Number(emp.value) : null }); await showTempPassword(r.user.username, r.tempPassword); rerender(); }
        catch (er) { toast(errText(er), "bad"); }
      } }, field(t("link_employee"), emp), field(t("username"), uname, { req: true }), field(t("role"), role),
        h("div", { class: "field", style: { alignSelf: "end" } }, h("button", { class: "btn primary", type: "submit" }, t("add_user"))))));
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
