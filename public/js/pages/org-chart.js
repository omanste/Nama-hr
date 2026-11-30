// The organization chart — drawn from the staff profiles (department, direct manager), nothing typed twice.
// Top: the Chairman and the CEO side by side, the people linked to both between them (gold dashed). Under each person:
// the departments they lead (light gold, with a people count; the head first, then their people as white boxes), then
// the people who report to them directly. Admin and HR drag a person onto a department (moves them: department and
// manager on their profile) or onto a person (reorders); tap a box for the details, Edit, Move to, Remove from chart.
// Management sees it; staff only when Admin's switch is on (view-only, their own box highlighted). Export PDF: A3.
import { api } from "../api.js";
import { t, nm, tx, getLang } from "../i18n.js";
import { h, toast, errText, confirm, select, field, avatar, pageHead, num } from "../ui.js";
import { pdfPreview } from "../pdf-preview.js";
import { makePdf, letterPage, logoData } from "../att-pdf.js";

const GREEN = "#154540", GOLD = "#DCB96B";
// one set of rules for the screen and the PDF (the PDF page can't read app.css)
const CSS = `
.oc-wrap{background:#fbfaf6;border:1px solid #e4e0d2;border-radius:14px;overflow:auto;overscroll-behavior-x:contain;-webkit-overflow-scrolling:touch;padding:18px 12px 24px}
.oc{display:flex;flex-direction:column;align-items:center;width:max-content;min-width:100%;color:#1b2a28}
.oc-brand{display:flex;align-items:center;gap:12px;margin-bottom:14px}
.oc-brand img{height:38px}.oc-brand b{font-size:17px;color:${GREEN}}
.oc-top{display:grid;grid-template-columns:1fr auto 1fr;align-items:start;column-gap:28px;width:100%}
.oc-side{display:flex;align-items:flex-start;justify-content:flex-end;gap:28px}
.oc-main{align-self:stretch}
.oc-main::after{content:"";flex:1;min-height:0;border-left:2px solid #9fb3ad}
.oc-under>ul{padding-top:0}
.oc-under>ul::before{display:none}
.oc-under{position:relative}
.oc-under::before{content:"";display:block;width:0;height:18px;border-left:2px solid #9fb3ad}
.oc-col{display:flex;flex-direction:column;align-items:center}
.oc-shared{position:relative;display:flex;flex-direction:column;align-items:center;gap:8px;padding-top:4px}
.oc-shared::before{content:"";position:absolute;top:36px;left:-30px;right:-30px;border-top:2px dashed ${GOLD};z-index:0}
.oc-shared>.oc-col{position:relative;z-index:1}
.oc ul{display:flex;justify-content:center;margin:0;padding:18px 0 0;position:relative}
.oc li{list-style:none;position:relative;padding:18px 5px 0;display:flex;flex-direction:column;align-items:center}
.oc li::before,.oc li::after{content:"";position:absolute;top:0;width:50%;height:18px;border-top:2px solid #9fb3ad}
.oc li::before{inset-inline-start:0}
.oc li::after{inset-inline-start:50%;border-inline-start:2px solid #9fb3ad}
.oc li:only-child::before,.oc li:only-child::after{display:none}
.oc li:only-child{padding-top:0}
.oc li:first-child::before,.oc li:last-child::after{border:0 none}
.oc li:last-child::before{border-inline-end:2px solid #9fb3ad;border-start-end-radius:6px}
.oc li:first-child::after{border-start-start-radius:6px}
.oc ul ul::before,.oc .oc-col>ul::before{content:"";position:absolute;top:0;left:50%;border-left:2px solid #9fb3ad;width:0;height:18px}
.oc li:only-child>ul::before{height:18px}
.oc-box{position:relative;z-index:1;width:168px;min-height:54px;border-radius:10px;padding:7px 9px;text-align:center;display:flex;flex-direction:column;justify-content:center;gap:2px;cursor:pointer;background:#fff;border:1px solid #cfd9d6;box-shadow:0 1px 2px rgba(0,0,0,.05);user-select:none;-webkit-user-select:none}
.oc-box b{font-size:12.5px;font-weight:600;line-height:1.3;overflow-wrap:anywhere}
.oc-box span{font-size:11px;line-height:1.25;color:#5b6b68;overflow-wrap:anywhere}
.oc-box.k-top{background:${GREEN};border:2.5px solid ${GOLD};color:#fff;width:190px;min-height:66px}
.oc-box.k-top b{font-size:14px}.oc-box.k-top span{color:#f1e3bd}
.oc-box.k-mgr{background:${GREEN};border-color:${GREEN};color:#fff}
.oc-box.k-mgr span{color:#d9e7e3}
.oc-box.k-ext,.oc-box.k-shared{border:2px dashed ${GOLD};background:#fffaf0}
.oc-box.k-shared.k-mgr{background:${GREEN};color:#fff}
.oc-tag{display:inline-block;align-self:center;font-size:11px;padding:0 6px;border-radius:99px;background:#f5edd9;color:#7a5d1d;margin-top:2px}
.oc-dept{display:flex;flex-direction:column;align-items:stretch;gap:5px;width:178px}
.oc-dbox{position:relative;z-index:1;border-radius:10px;padding:7px 9px;text-align:center;background:#f7ecd2;border:1px solid ${GOLD};cursor:pointer}
.oc-dbox b{display:block;font-size:12.5px;color:${GREEN};font-weight:600}
.oc-dbox span{font-size:11px;color:#7a5d1d}
.oc-members{display:flex;flex-direction:column;gap:5px;padding-inline-start:10px;border-inline-start:2px solid #e6d6ab;margin-inline-start:8px}
.oc-members .oc-box{width:auto;min-height:44px;padding:5px 8px}
.oc-box.me{outline:3px solid ${GOLD};outline-offset:2px;box-shadow:0 0 0 6px rgba(220,185,107,.25)}
.oc-box.hit{outline:3px solid #2C5C8A;outline-offset:2px;animation:ocpulse 1.2s ease 2}
@keyframes ocpulse{50%{outline-color:${GOLD}}}
.oc-box.drop,.oc-dbox.drop{box-shadow:0 0 0 3px #2C5C8A}
.oc-box.dragging{opacity:.45}
.oc-full{position:fixed;inset:0;z-index:2000;background:#f2f5f3;display:flex;flex-direction:column;padding:10px 12px calc(10px + env(safe-area-inset-bottom));padding-top:calc(10px + env(safe-area-inset-top))}
.oc-full .oc-wrap{flex:1;min-height:0}
.oc-fsbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px}
.oc-fsbar b{flex:1 1 auto;color:${GREEN};font-size:16px;min-width:0}
.oc-fsbar input{max-width:220px;flex:1 1 140px;min-width:0}
.oc-fsbar .oc-z{min-width:3.2em;text-align:center;font-size:13px;color:#5b6b68}
.oc-draft{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px;background:#fff7e6;border:1px solid ${GOLD};border-inline-start:4px solid ${GOLD};color:#5a4510;margin-bottom:10px;padding:10px 14px}
.oc-log{display:grid;gap:8px;max-height:65vh;overflow:auto}
.oc-log-item{border:1px solid #dfe5e3;border-radius:10px;padding:8px 12px}
.oc-log-item summary{cursor:pointer}
.oc-log-item ul{margin:8px 0 2px;padding-inline-start:18px;display:grid;gap:6px}
.oc-loose{margin-top:22px;border-top:1px dashed #cfd9d6;padding-top:12px;display:flex;flex-wrap:wrap;gap:6px;justify-content:center;max-width:1100px}
.oc-loose>p{flex-basis:100%;text-align:center;margin:0 0 4px;color:#a86500;font-size:12px}
.oc-loose .oc-box{width:150px}
`;
let cssDone = false;
const addCss = () => { if (!cssDone) { document.head.append(h("style", null, CSS)); cssDone = true; } };

const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ًͯ-ٟـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
const titleOf = (p) => (p.ext ? nm(p, "title") : tx(p.job_title || ""));
const deptName = (d) => (d ? nm(d) : "");

export async function render(el, _p, { me }) {
  addCss();
  if (!me.orgChart || !me.orgChart.view) throw { status: 403 };
  let D = await api.get("/api/org-chart");
  const edit = D.canEdit;
  // the draft: every change waits here (and in this browser tab) until "Save changes"; the chart shows it as it would
  // be (worked out by the server, then rolled back) — nothing changes for anyone until it is saved
  const KEY = `oc-draft-${me.user.id}`;
  let ops = [], tmp = {}, kinds = {}, seq = 0;
  const keep = () => { try { if (ops.length) sessionStorage.setItem(KEY, JSON.stringify({ ops, kinds, seq })); else sessionStorage.removeItem(KEY); } catch { /* private mode */ } };
  const warn = (e) => { if (ops.length) { e.preventDefault(); e.returnValue = ""; } };
  window.addEventListener("beforeunload", warn);
  window.addEventListener("hashchange", () => window.removeEventListener("beforeunload", warn), { once: true });
  const findBox = h("input", { type: "search", placeholder: t("oc_find"), "aria-label": t("oc_find"), style: { maxWidth: "240px", flex: "1 1 180px" } });
  const undoBtn = h("button", { class: "btn", type: "button", disabled: true, onclick: () => doUndo() }, "↶ ", t("oc_undo"));
  const logBtn = me.user.role === "admin" ? h("button", { class: "btn", type: "button", onclick: () => showLog() }, "🕘 ", t("oc_log")) : null;
  const draftBar = h("div");
  const addSel = h("select", { "aria-label": t("oc_add"), style: { width: "auto", minWidth: "0" }, onchange: () => { const v = addSel.value; addSel.value = ""; if (v === "dept") deptForm(); if (v === "ext") extForm(); } },
    h("option", { value: "" }, "＋ ", t("oc_add")), h("option", { value: "dept" }, t("oc_add_dept")), h("option", { value: "ext" }, t("oc_add_ext")));
  const pdfBtn = h("button", { class: "btn", type: "button", onclick: () => exportPdf() }, "📄 ", t("oc_export"));
  const box = h("div");
  // full screen: the chart over the whole window (the browser's own full screen where it has one), with zoom and fit
  // the view (zoom and position) is kept while browsing (this tab); "Fit to screen" resets it
  const VIEW_KEY = "oc_view";
  const readView = () => { try { const v = JSON.parse(sessionStorage.getItem(VIEW_KEY) || "null"); return v && Number.isFinite(v.z) ? v : null; } catch { return null; } };
  const saved = readView();
  let full = false, zoom = saved ? saved.z : 1, normalZoom = 1, viewKept = !!saved;
  const fsBtn = h("button", { class: "btn", type: "button", onclick: () => setFull(true) }, "⛶ ", t("oc_full"));
  // management (view-only) may export it too; staff who see it through Admin's switch only look
  const mgmt = ["ceo", "chairman", "manager"].includes(me.user.role) || !!me.isApprover || !!me.hasTeam;
  el.append(pageHead(t("nav_org")),
    h("div", { class: "row oc-tools", style: { flexWrap: "wrap", gap: "8px", marginBottom: "6px" } }, findBox, fsBtn, ...(edit ? [addSel, undoBtn, pdfBtn, logBtn] : mgmt ? [pdfBtn] : [])),
    edit ? h("p", { class: "sub" }, t("oc_drag_hint")) : h("p", { class: "sub" }, t("oc_view_only")), draftBar, box);
  findBox.addEventListener("input", () => find(findBox.value));
  findBox.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); find(findBox.value, true); } });

  async function reload() { D = ops.length ? await preview() : await api.get("/api/org-chart"); draw(); }
  const preview = async () => { const r = await api.post("/api/org-chart/preview", { ops }); tmp = r.tmp || {}; return r; };
  /** Draft references: an item added in this draft is named by its key ("n1"), never by the preview's id. */
  const refOf = (kind, id) => { if (id === null || id === undefined || id === "") return id ?? null; const k = Object.keys(tmp).find((x) => tmp[x] === Number(id) && kinds[x] === kind); return k || Number(id); };
  const newKey = (kind) => { const k = `n${++seq}`; kinds[k] = kind; return k; };
  /** Add one change to the draft: the chart shows it at once; a change that can't be made is refused and left out. */
  async function push(op, msg) {
    ops.push(op);
    try { D = await preview(); keep(); draw(); if (msg) toast(`${msg} · ${t("oc_not_saved")}`); return true; }
    catch (e) { ops.pop(); toast(errText(e), "bad"); return false; }
  }
  function refreshDraft() {
    const n = ops.length;
    undoBtn.disabled = !n;
    box.querySelectorAll("[data-undo]").forEach((b) => { b.disabled = !n; });
    box.querySelectorAll("[data-save]").forEach((b) => { b.hidden = !n; b.textContent = `💾 ${t("oc_save")} (${num(n)})`; });
    draftBar.replaceChildren(...(n ? [h("div", { class: "card oc-draft", role: "status" },
      h("span", null, "✎ ", n === 1 ? t("oc_draft_1") : t("oc_draft_n", { n: num(n) })),
      h("div", { class: "row", style: { gap: "8px", flexWrap: "wrap" } },
        h("button", { class: "btn", type: "button", onclick: () => discard() }, t("oc_discard")),
        h("button", { class: "btn primary", type: "button", onclick: () => saveDraft() }, "💾 ", t("oc_save"))))] : []));
  }
  async function doUndo() {
    if (!ops.length) return;
    ops.pop(); keep();
    try { await reload(); toast(t("oc_undone")); } catch (e) { toast(errText(e), "bad"); }
  }
  async function saveDraft() {
    if (!ops.length) return;
    try {
      const r = await api.post("/api/org-chart/save", { ops });
      ops = []; tmp = {}; kinds = {}; keep();
      D = r; draw(); toast(t("oc_saved_n", { n: num(r.saved) }));
    } catch (e) { toast(errText(e), "bad"); }
  }
  async function discard() {
    if (!(await confirm(t("oc_discard_q"), { danger: true, okText: t("oc_discard") }))) return;
    ops = []; tmp = {}; kinds = {}; keep(); await reload();
  }
  /** A person's change: department and "reports to" (as on the profile), extra "reports to", order, hidden. */
  const personOp = (p, body, msg) => push({ op: "person", id: p.id, body: "department_id" in body ? { ...body, department_id: refOf("dept", body.department_id) } : body }, msg);

  // the change log (Admin): each save — who, when, and every change, old → new
  const L = (o) => (o ? (getLang() === "ar" ? o.ar || o.en : o.en || o.ar) || "" : "—");
  const Ls = (xs) => (xs && xs.length ? xs.map(L).join(" · ") : "—");
  function changeLines(c) {
    const out = [], b = c.before, a = c.after, pair = (label, x, y) => { if (x !== y) out.push(`${label}: ${x || "—"} ← ${y || "—"}`.replace("←", getLang() === "ar" ? "←" : "→")); };
    if (c.type === "person") {
      pair(t("oc_department"), L(b && b.department), L(a && a.department));
      pair(t("oc_reports_to"), L(b && b.manager), L(a && a.manager));
      pair(t("oc_also"), Ls(b && b.also), Ls(a && a.also));
      if (b && a && b.hidden !== a.hidden) out.push(a.hidden ? t("oc_l_removed_chart") : t("oc_l_put_back"));
      if (!out.length) out.push(t("oc_l_order"));
      return [L(c.who) + (c.who && c.who.no ? ` (${c.who.no})` : ""), out];
    }
    const name = L(a || b), kind = c.type === "department" ? t("oc_add_dept") : t("oc_add_ext");
    if (!b) out.push(t("oc_l_added"));
    else if (b.active && a && !a.active) out.push(t("oc_l_removed"));
    else {
      if (b.active === false && a && a.active) out.push(t("oc_l_put_back"));
      pair(t("oc_name_ar"), b.ar, a.ar); pair(t("oc_name_en"), b.en, a.en);
      if (c.type === "department") { pair(t("oc_parent"), L(b.parent), L(a.parent)); pair(t("oc_head_f"), L(b.head), L(a.head)); pair(t("dept_manager"), L(b.manager), L(a.manager)); }
      else { pair(t("oc_title_ar"), b.title_ar, a.title_ar); pair(t("oc_title_en"), b.title_en, a.title_en); pair(t("oc_department"), L(b.department), L(a.department)); pair(t("oc_reports_to"), Ls(b.reports_to), Ls(a.reports_to)); }
    }
    if (!b && c.type === "department") { if (a.parent) out.push(`${t("oc_parent")}: ${L(a.parent)}`); if (a.head) out.push(`${t("oc_head_f")}: ${L(a.head)}`); }
    return [`${kind} · ${name}`, out];
  }
  async function showLog() {
    const list = h("div", { class: "oc-log" }, t("loading"));
    dialog(t("oc_log"), list).classList.add("wide");
    const fmt = (iso) => new Intl.DateTimeFormat(getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Muscat" }).format(new Date(iso));
    let before = null;
    const more = h("button", { class: "btn small", type: "button", hidden: true, onclick: () => load() }, t("oc_l_more"));
    async function load() {
      try {
        const r = await api.get(`/api/org-chart/log${before ? `?before=${before}` : ""}`);
        if (!before) list.replaceChildren();
        if (!r.items.length && !before) list.append(h("p", { class: "muted" }, t("oc_log_empty")));
        for (const s of r.items) {
          const by = (getLang() === "ar" ? s.name_ar || s.name_en : s.name_en || s.name_ar) || s.username || "—";
          list.append(h("details", { class: "oc-log-item" },
            h("summary", null, h("b", null, fmt(s.at)), " · ", by, " · ", s.count === 1 ? t("oc_changes_1") : t("oc_changes_n", { n: num(s.count) })),
            h("ul", null, s.changes.map((c) => { const [title, lines] = changeLines(c); return h("li", null, h("b", null, title), h("div", { class: "muted" }, lines.map((l) => h("div", null, l)))); }))));
          before = s.id;
        }
        more.hidden = !r.more; list.append(more);
      } catch (e) { list.replaceChildren(h("p", null, errText(e))); }
    }
    load();
  }

  // ---------------------------------------------------------------- the model
  function model() {
    const people = D.people.map((p) => ({ ...p, key: "e" + p.id }));
    const ext = D.externals.map((x) => ({ ...x, ext: true, key: "x" + x.id, manager_employee_id: x.reports_to[0] ?? null, also: x.reports_to.slice(1) }));
    const all = [...people, ...ext];
    const byId = new Map(people.map((p) => [p.id, p]));
    const tops = people.filter((p) => p.top).sort((a, b) => (a.role === "chairman" ? -1 : b.role === "chairman" ? 1 : 0));
    const topSet = new Set(tops.map((p) => p.id));
    const managersOf = (p) => [p.manager_employee_id, ...(p.also || [])].filter((m) => m && byId.has(m));
    const shared = all.filter((p) => !p.top && managersOf(p).filter((m) => topSet.has(m)).length >= 2);
    const depts = D.departments.filter((d) => d.parent_employee_id && byId.has(d.parent_employee_id));
    const deptOf = new Map(depts.map((d) => [d.id, d]));
    const headOf = new Set(D.departments.map((d) => d.head_employee_id).filter(Boolean));
    const leads = new Set(depts.map((d) => d.parent_employee_id));
    const hasReports = new Set(all.map((p) => p.manager_employee_id).filter(Boolean));
    // drawn as their own box in the tree (not inside a department list)
    const branch = (p) => !p.ext && (p.top || leads.has(p.id) || (hasReports.has(p.id) && !headOf.has(p.id)));
    const sharedSet = new Set(shared.map((p) => p.key));
    const inDept = (p) => !p.top && !sharedSet.has(p.key) && !branch(p) && p.department_id && deptOf.has(p.department_id);
    const order = (a, b) => (a.chart_order ?? 9999) - (b.chart_order ?? 9999) || nm(a).localeCompare(nm(b));
    const members = (d) => all.filter((p) => p.department_id === d.id && inDept(p))
      .sort((a, b) => (a.id === d.head_employee_id && !a.ext ? -1 : b.id === d.head_employee_id && !b.ext ? 1 : order(a, b)));
    const placed = new Set();
    const children = (p) => {
      const ds = depts.filter((d) => d.parent_employee_id === p.id).sort((a, b) => (a.chart_order ?? 9999) - (b.chart_order ?? 9999) || deptName(a).localeCompare(deptName(b)));
      const direct = all.filter((c) => !c.top && !sharedSet.has(c.key) && !inDept(c) && c.manager_employee_id === p.id && c.key !== p.key).sort(order);
      return { ds, direct };
    };
    return { all, byId, tops, shared, members, children, placed, order, inDept, branch };
  }

  // ---------------------------------------------------------------- drawing
  let M = null;
  function personBox(p, kind) {
    const k = p.top ? "k-top" : kind;
    const b = h("div", { class: `oc-box ${k}${p.ext ? " k-ext" : ""}${!p.ext && p.id === D.me ? " me" : ""}`, tabindex: "0", role: "button", "data-key": p.key, "data-name": norm(`${p.name_ar} ${p.name_en}`) },
      h("b", null, nm(p) || "—"), titleOf(p) ? h("span", null, titleOf(p)) : null,
      p.ext ? h("span", { class: "oc-tag" }, t("oc_external")) : null, p.head ? h("span", { class: "oc-tag" }, t("oc_head")) : null);
    b.addEventListener("click", () => panel(p));
    b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); panel(p); } });
    M.placed.add(p.key);
    if (edit && !p.top && !p.ext) {
      b.draggable = true;
      b.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", String(p.id)); e.dataTransfer.effectAllowed = "move"; b.classList.add("dragging"); });
      b.addEventListener("dragend", () => b.classList.remove("dragging"));
    }
    if (edit && !p.ext && !p.top) dropOn(b, (id) => onPerson(id, p));
    if (edit && !p.ext && p.top) dropOn(b, (id) => onManager(id, p));
    return b;
  }
  function dropOn(target, handle) {
    target.addEventListener("dragover", (e) => { e.preventDefault(); target.classList.add("drop"); });
    target.addEventListener("dragleave", () => target.classList.remove("drop"));
    target.addEventListener("drop", (e) => { e.preventDefault(); e.stopPropagation(); target.classList.remove("drop"); const id = Number(e.dataTransfer.getData("text/plain")); if (id) handle(id); });
  }
  function deptBlock(d) {
    const mem = M.members(d).map((p) => ({ ...p, head: !p.ext && p.id === d.head_employee_id }));
    const db = h("div", { class: "oc-dbox", tabindex: "0", role: "button", "data-dept": d.id }, h("b", null, deptName(d)), h("span", null, mem.length === 1 ? t("oc_people_1") : t("oc_people_n", { n: num(mem.length) })));
    db.addEventListener("click", () => deptPanel(d));
    if (edit) dropOn(db, (id) => onDept(id, d));
    return h("div", { class: "oc-dept" }, db, mem.length ? h("div", { class: "oc-members" }, mem.map((p) => personBox(p, "k-staff"))) : null);
  }
  function subtree(p) {
    const { ds, direct } = M.children(p);
    // the people right under the Chairman / CEO are managers (green), even before anyone reports to them
    const items = [...ds.map((d) => h("li", null, deptBlock(d))), ...direct.filter((c) => !M.placed.has(c.key)).map((c) => h("li", null, node(c, p.top)))];
    return items.length ? h("ul", null, items) : null;
  }
  function node(p, mgr = false) {
    const kind = mgr || M.branch(p) || M.children(p).ds.length ? "k-mgr" : "k-staff";
    const b = personBox(p, kind);
    return [b, subtree(p)];
  }
  function chart() {
    M = model();
    // the main top person (most people under them, normally the CEO) in the middle; the other top people (the Chairman)
    // beside them, and the people linked to both in between (gold dashed)
    const size = (p) => { const { ds, direct } = M.children(p); return ds.length + direct.length; };
    const tops = [...M.tops].sort((a, b) => size(b) - size(a));
    const main = tops[0] || null, others = tops.slice(1);
    const sharedCol = M.shared.length ? h("div", { class: "oc-shared" }, M.shared.map((p) => h("div", { class: "oc-col" }, personBox(p, `k-shared ${M.branch(p) ? "k-mgr" : ""}`), subtree(p)))) : null;
    let body;
    if (main) {
      const side = h("div", { class: "oc-side" }, others.map((p) => h("div", { class: "oc-col" }, node(p))), sharedCol);
      const mainBox = personBox(main, "k-top");
      const under = subtree(main);
      body = [h("div", { class: "oc-top" }, side, h("div", { class: `oc-col${under ? " oc-main" : ""}` }, mainBox), h("div")), under ? h("div", { class: "oc-col oc-under" }, under) : null];
    } else {
      body = [h("div", { class: "oc-side", style: { justifyContent: "center" } }, M.all.filter((p) => !p.manager_employee_id && M.branch(p)).map((p) => h("div", { class: "oc-col" }, node(p))))];
    }
    const loose = M.all.filter((p) => !M.placed.has(p.key));
    return h("div", { class: "oc" },
      h("div", { class: "oc-brand" }, h("img", { src: "/logo-wordmark.png", alt: "Nama", style: { background: GREEN, padding: "6px 10px", borderRadius: "8px" } }), h("b", null, t("nav_org"))),
      ...body,
      edit && loose.length ? h("div", { class: "oc-loose" }, h("p", null, t("oc_unplaced")), loose.map((p) => personBox(p, "k-staff"))) : null);
  }
  function draw() {
    const wrap = h("div", { class: "oc-wrap" }, chart());
    const extras = [];
    if (edit && D.seed && D.seed.missing && D.seed.missing.length) extras.push(h("section", { class: "card", style: { borderInlineStart: `4px solid ${GOLD}` } },
      h("h2", null, t("oc_seed_title")), h("p", { class: "sub" }, t("oc_seed_hint")),
      h("ul", null, D.seed.missing.map((m) => h("li", null, (getLang() === "ar" && m.name_ar) || m.name, " — ", m.reason === "not_found" ? t("oc_not_found") : t("oc_more_than_one", { n: num(m.count) })))),
      h("div", { class: "row end" }, h("button", { class: "btn small", type: "button", onclick: async () => { await api.del("/api/org-chart/seed-report"); await reload(); } }, t("oc_dismiss")))));
    if (edit && D.hidden && D.hidden.length) extras.push(h("section", { class: "card" }, h("h2", null, t("oc_hidden")),
      h("div", { class: "row", style: { flexWrap: "wrap", gap: "6px" } }, D.hidden.map((x) => h("span", { class: "chip" }, nm(x), " ",
        h("button", { class: "btn small", type: "button", onclick: async () => {
          await personOp(x, { chart_hidden: false }, t("oc_l_put_back"));
        } }, t("oc_put_back")))))));
    box.className = full ? "oc-full" : "";
    queueMicrotask(refreshDraft);
    // the zoom controls sit in the chart's corner (in full screen they are on the top bar)
    const stage = h("div", { class: "oc-stage" }, wrap, full ? null : h("div", { class: "oc-corner" }, zoomCtl()));
    box.replaceChildren(...(full ? [fsBar()] : extras), stage);
    applyZoom();
    navigate(wrap);
    if (full) return;
    // a kept view: the same zoom and place as before
    const v = viewKept && readView();
    if (v) { requestAnimationFrame(() => { wrap.scrollLeft = v.x; wrap.scrollTop = v.y; }); return; }
    // the viewer's own box in view; a wide chart starts centred on the top
    requestAnimationFrame(() => {
      const mine = wrap.querySelector(".oc-box.me");
      if (mine && !edit) { const r = mine.getBoundingClientRect(), w = wrap.getBoundingClientRect(); wrap.scrollLeft += r.left + r.width / 2 - (w.left + w.width / 2); } // sideways only
      else wrap.scrollLeft = getLang() === "ar" ? -(wrap.scrollWidth - wrap.clientWidth) / 2 : (wrap.scrollWidth - wrap.clientWidth) / 2;
    });
  }
  function applyZoom() {
    const oc = box.querySelector(".oc"); if (!oc) return;
    oc.style.zoom = zoom === 1 ? "" : String(zoom);
    el.querySelectorAll(".oc-z").forEach((z) => { z.textContent = `${Math.round(zoom * 100)}%`; });
  }
  /** The zoom at which the whole chart fits: the window in full screen, the page's width otherwise (never above 100%). */
  function fitZoom() {
    const wrap = box.querySelector(".oc-wrap"), oc = box.querySelector(".oc"); if (!wrap || !oc) return 1;
    const was = oc.style.zoom; oc.style.zoom = "";
    const w = oc.scrollWidth, ht = oc.scrollHeight; oc.style.zoom = was;
    return Math.max(0.2, Math.min(1, (wrap.clientWidth - 28) / w, full ? (wrap.clientHeight - 44) / ht : 1));
  }
  /** Zoom out / the size / zoom in / fit — on the page and in full screen. */
  function zoomCtl() {
    return h("div", { class: "row", style: { gap: "4px", flexWrap: "nowrap", alignItems: "center" } },
      h("button", { class: "btn small", type: "button", "aria-label": t("pv_zoom_out"), title: t("pv_zoom_out"), onclick: () => zoomAt(zoom - 0.1) }, "−"),
      h("span", { class: "oc-z", "aria-live": "polite", style: { minWidth: "3.2em", textAlign: "center", fontSize: "13px" } }, `${Math.round(zoom * 100)}%`),
      h("button", { class: "btn small", type: "button", "aria-label": t("pv_zoom_in"), title: t("pv_zoom_in"), onclick: () => zoomAt(zoom + 0.1) }, "+"),
      h("button", { class: "btn small", type: "button", title: "100%", onclick: () => zoomAt(1) }, "1:1"),
      h("button", { class: "btn small", type: "button", onclick: () => fitView() }, t("oc_fit")));
  }
  const setZoom = (z) => { zoom = Math.min(2, Math.max(0.25, Math.round(z * 100) / 100)); applyZoom(); };
  const wrapEl = () => box.querySelector(".oc-wrap");
  /** Zoom to z keeping the chart point under (cx, cy) in place (default: the middle of the view). */
  function zoomAt(z, cx, cy) {
    const wrap = wrapEl(), oc = wrap && wrap.querySelector(".oc"); if (!oc) { setZoom(z); return; }
    const w = wrap.getBoundingClientRect();
    if (cx === undefined) { cx = w.left + w.width / 2; cy = w.top + w.height / 2; }
    const r = oc.getBoundingClientRect(), z0 = zoom, px = (cx - r.left) / z0, py = (cy - r.top) / z0;
    setZoom(z);
    const r2 = oc.getBoundingClientRect();
    wrap.scrollLeft += r2.left + px * zoom - cx; wrap.scrollTop += r2.top + py * zoom - cy;
    keepView();
  }
  /** "Fit to screen": the whole chart, centred; the kept view is reset. */
  function fitView() {
    try { sessionStorage.removeItem(VIEW_KEY); } catch {}
    viewKept = false; setZoom(fitZoom());
    const wrap = wrapEl(); if (!wrap) return;
    requestAnimationFrame(() => { wrap.scrollTop = 0; wrap.scrollLeft = getLang() === "ar" ? -(wrap.scrollWidth - wrap.clientWidth) / 2 : (wrap.scrollWidth - wrap.clientWidth) / 2; });
  }
  let keepT = null;
  function keepView() {
    clearTimeout(keepT);
    keepT = setTimeout(() => { const wrap = wrapEl(); if (!wrap || full) return; viewKept = true; try { sessionStorage.setItem(VIEW_KEY, JSON.stringify({ z: zoom, x: wrap.scrollLeft, y: wrap.scrollTop })); } catch {} }, 150);
  }
  /** Moving around: drag on empty space to pan (hand cursor), the mouse wheel to zoom around the pointer (the page doesn't
   * scroll), and on a phone one finger to pan (native scroll) and two to pinch-zoom. Dragging a person still moves them. */
  function navigate(wrap) {
    wrap.addEventListener("wheel", (e) => { if (e.ctrlKey && !e.deltaY) return; e.preventDefault(); zoomAt(zoom * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.04 : 0.0012)), e.clientX, e.clientY); }, { passive: false });
    let pan = null;
    wrap.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch" || e.button !== 0) return;
      if (e.target.closest(".oc-box, button, a, input, select, textarea, label, [draggable=true]")) return; // a person: dragged as before
      pan = { x: e.clientX, y: e.clientY, sl: wrap.scrollLeft, st: wrap.scrollTop, moved: false };
      wrap.setPointerCapture(e.pointerId);
    });
    wrap.addEventListener("pointermove", (e) => {
      if (!pan) return;
      const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
      if (!pan.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      pan.moved = true; wrap.classList.add("panning");
      wrap.scrollLeft = pan.sl - dx; wrap.scrollTop = pan.st - dy;
    });
    const end = () => { if (!pan) return; pan = null; wrap.classList.remove("panning"); keepView(); };
    wrap.addEventListener("pointerup", end); wrap.addEventListener("pointercancel", end);
    wrap.addEventListener("scroll", () => keepView(), { passive: true });
    // two fingers: pinch to zoom around the middle of the fingers
    let pinch = null;
    const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    wrap.addEventListener("touchstart", (e) => { if (e.touches.length === 2) pinch = { d: dist(e.touches[0], e.touches[1]), z: zoom }; }, { passive: true });
    wrap.addEventListener("touchmove", (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const [a, b] = e.touches;
      zoomAt(pinch.z * dist(a, b) / pinch.d, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
    }, { passive: false });
    wrap.addEventListener("touchend", (e) => { if (e.touches.length < 2) pinch = null; });
  }
  function fsBar() {
    const q = h("input", { type: "search", placeholder: t("oc_find"), "aria-label": t("oc_find"), value: findBox.value });
    q.addEventListener("input", () => { findBox.value = q.value; find(q.value); });
    q.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); find(q.value, true); } });
    return h("div", { class: "oc-fsbar" }, h("b", null, t("nav_org")), q, zoomCtl(),
      edit ? h("button", { class: "btn small", type: "button", "data-undo": "1", disabled: !ops.length, onclick: () => doUndo() }, "↶ ", t("oc_undo")) : null,
      edit ? h("button", { class: "btn small primary", type: "button", "data-save": "1", hidden: !ops.length, onclick: () => saveDraft() }, "💾 ", t("oc_save")) : null,
      h("button", { class: "btn small primary", type: "button", onclick: () => setFull(false) }, "✕ ", t("oc_exit_full")));
  }
  const onKey = (e) => { if (e.key === "Escape" && full && !document.querySelector("dialog[open]")) setFull(false); };
  const onNative = () => { if (full && !document.fullscreenElement && nativeOn) { nativeOn = false; setFull(false); } };
  const onLeave = () => setFull(false);
  let nativeOn = false;
  function setFull(on) {
    if (on === full) return;
    full = on;
    if (on) {
      normalZoom = zoom;
      document.body.style.overflow = "hidden";
      document.addEventListener("keydown", onKey); document.addEventListener("fullscreenchange", onNative); window.addEventListener("hashchange", onLeave, { once: true });
      const el = document.documentElement;
      if (el.requestFullscreen) el.requestFullscreen().then(() => { nativeOn = true; }).catch(() => {}); // not on iPhone: the window-filling view alone
      draw();
      requestAnimationFrame(() => setTimeout(() => setZoom(fitZoom()), 120)); // once the window has its full size
    } else {
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey); document.removeEventListener("fullscreenchange", onNative); window.removeEventListener("hashchange", onLeave);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      nativeOn = false; zoom = normalZoom;
      if (box.isConnected) draw();
    }
  }
  function find(q, jump = false) {
    box.querySelectorAll(".oc-box.hit").forEach((b) => b.classList.remove("hit"));
    const n = norm(q).trim(); if (!n) return;
    const hit = [...box.querySelectorAll(".oc-box[data-name]")].find((b) => b.dataset.name.includes(n));
    if (!hit) { if (jump) toast(t("oc_none_found"), "bad"); return; }
    hit.classList.add("hit"); hit.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
  }

  // ---------------------------------------------------------------- dropping
  const who = (id) => D.people.find((p) => p.id === id);
  async function onDept(id, d) {
    const p = who(id); if (!p) return;
    await push({ op: "move", employee_id: id, department_id: refOf("dept", d.id) }, t("oc_moved", { name: nm(p), to: deptName(d) }));
  }
  async function onPerson(id, target) {
    const p = who(id); if (!p || id === target.id) return;
    if (target.department_id) {
      const d = D.departments.find((x) => x.id === target.department_id);
      return push({ op: "move", employee_id: id, department_id: refOf("dept", target.department_id), before_id: target.id }, t("oc_moved", { name: nm(p), to: deptName(d) || nm(target) }));
    }
    return onManager(id, target);
  }
  async function onManager(id, m) {
    const p = who(id); if (!p || id === m.id) return;
    await personOp(p, { manager_employee_id: m.id }, t("oc_moved", { name: nm(p), to: nm(m) }));
  }

  // ---------------------------------------------------------------- panels
  const peopleOpts = (except) => [["", "—"], ...D.people.filter((x) => x.id !== except).sort((a, b) => nm(a).localeCompare(nm(b))).map((x) => [x.id, nm(x)])];
  const deptOpts = () => [["", t("oc_no_dept")], ...D.departments.map((d) => [d.id, deptName(d)])];
  const multi = (name, chosen, except) => {
    const s = h("select", { name, multiple: true, size: 5 });
    for (const [v, l] of peopleOpts(except).slice(1)) s.append(h("option", { value: v, selected: chosen.includes(Number(v)) }, l));
    return s;
  };
  const picked = (s) => [...s.selectedOptions].map((o) => Number(o.value));
  function dialog(title, ...body) {
    const dlg = h("dialog", { class: "dialog" }, h("div", { class: "viewer-head" }, h("b", { style: { flex: "1" } }, title), h("button", { class: "btn small", type: "button", "aria-label": t("close"), onclick: () => dlg.close() }, "✕")), ...body);
    dlg.addEventListener("close", () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
    return dlg;
  }
  function panel(p) {
    if (p.ext) return extPanel(p);
    const d = D.departments.find((x) => x.id === p.department_id);
    const mgrs = [p.manager_employee_id, ...(p.also || [])].map((id) => who(id)).filter(Boolean).map((x) => nm(x)).join(" · ");
    const line = (k, v) => (v ? h("div", { class: "row", style: { gap: "8px", justifyContent: "space-between" } }, h("span", { class: "muted" }, t(k)), h("b", null, v)) : null);
    const moveSel = select("move", [["", "—"], ...D.departments.map((x) => [x.id, deptName(x)])], "");
    const dlg = dialog(nm(p),
      h("div", { class: "row", style: { gap: "12px", alignItems: "center", margin: "8px 0" } }, avatar(p, 64), h("div", null, h("b", null, nm(p)), h("div", { class: "muted" }, titleOf(p)))),
      h("div", { style: { display: "grid", gap: "6px" } }, line("oc_department", deptName(d)), line("oc_reports_to", mgrs), line("oc_empno", p.emp_no)),
      h("div", { class: "row end", style: { marginTop: "12px", flexWrap: "wrap", gap: "8px" } },
        p.open ? h("a", { class: "btn", href: `#/staff/${p.id}`, onclick: () => dlg.close() }, t("oc_open_profile")) : null,
        edit && !p.top ? h("button", { class: "btn danger", type: "button", onclick: async () => {
          if (!(await confirm(t("oc_remove_q", { name: nm(p) }), { danger: true, okText: t("oc_remove") }))) return;
          dlg.close(); personOp(p, { chart_hidden: true }, t("oc_l_removed_chart"));
        } }, t("oc_remove")) : null,
        edit ? h("button", { class: "btn primary", type: "button", onclick: () => { dlg.close(); personForm(p); } }, t("edit")) : null),
      edit && !p.top ? h("div", { class: "row", style: { marginTop: "10px", gap: "8px" } }, h("span", null, t("oc_move_to")), moveSel,
        h("button", { class: "btn small primary", type: "button", onclick: () => { const dd = D.departments.find((x) => x.id === Number(moveSel.value)); if (!dd) return; dlg.close(); onDept(p.id, dd); } }, "✓")) : null);
  }
  function personForm(p) {
    const dept = select("department_id", deptOpts(), p.department_id ?? "");
    const mgr = select("manager_employee_id", peopleOpts(p.id), p.manager_employee_id ?? "");
    const also = multi("also", p.also || [], p.id);
    const dlg = dialog(nm(p), h("form", { onsubmit: (e) => {
      e.preventDefault(); dlg.close();
      personOp(p, { department_id: dept.value ? Number(dept.value) : null, manager_employee_id: mgr.value ? Number(mgr.value) : null, also: picked(also) }, nm(p));
    } }, field(t("oc_department"), dept), field(t("oc_reports_to"), mgr), field(t("oc_also"), also),
      h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary" }, t("save")))));
  }
  function deptPanel(d) {
    if (!edit) return;
    deptForm(d);
  }
  function deptForm(d = null) {
    const ar = h("input", { name: "name_ar", value: d ? d.name_ar : "" }), en = h("input", { name: "name_en", dir: "ltr", value: d ? d.name_en : "" });
    const parent = select("parent_employee_id", peopleOpts(), d ? d.parent_employee_id ?? "" : "");
    const head = select("head_employee_id", peopleOpts(), d ? d.head_employee_id ?? "" : "");
    const mgr = select("approver_employee_id", peopleOpts(), d ? d.approver_employee_id ?? "" : "");
    const team = h("input", { type: "checkbox", name: "head_team", checked: !d || d.head_team !== 0, style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } });
    const body = () => ({ name_ar: ar.value, name_en: en.value, parent_employee_id: parent.value ? Number(parent.value) : null, head_employee_id: head.value ? Number(head.value) : null,
      approver_employee_id: mgr.value ? Number(mgr.value) : null, head_team: team.checked });
    const dlg = dialog(d ? deptName(d) : t("oc_add_dept"), h("form", { onsubmit: async (e) => {
      e.preventDefault();
      const done = d ? await push({ op: "dept_update", id: refOf("dept", d.id), body: body() }, deptName(d)) : await push({ op: "dept_create", tmp: newKey("dept"), body: body() }, body().name_en || body().name_ar);
      if (done) dlg.close();
    } }, field(t("oc_name_ar"), ar), field(t("oc_name_en"), en), field(t("oc_parent"), parent), field(t("dept_manager"), mgr, { hint: t("dept_manager_hint") }), field(t("oc_head_f"), head),
      h("label", { class: "row", style: { gap: "8px", alignItems: "center" } }, team, t("dept_head_team")),
      h("div", { class: "row end", style: { flexWrap: "wrap" } },
        d ? h("button", { class: "btn danger", type: "button", onclick: async () => {
          if (!(await confirm(t("oc_remove_dept_q", { name: deptName(d) }), { danger: true }))) return;
          if (await push({ op: "dept_remove", id: refOf("dept", d.id) }, deptName(d))) dlg.close();
        } }, t("oc_remove")) : null,
        h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary" }, t("save")))));
  }
  function extPanel(x) {
    const line = (k, v) => (v ? h("div", { class: "row", style: { gap: "8px", justifyContent: "space-between" } }, h("span", { class: "muted" }, t(k)), h("b", null, v)) : null);
    const dlg = dialog(nm(x), h("p", null, h("span", { class: "oc-tag" }, t("oc_external"))), line("oc_job", titleOf(x)),
      line("oc_reports_to", (x.reports_to || []).map((id) => who(id)).filter(Boolean).map((x) => nm(x)).join(" · ")),
      edit ? h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: () => { dlg.close(); extForm(x); } }, t("edit"))) : null);
  }
  function extForm(x = null) {
    const ins = Object.fromEntries(["name_ar", "name_en", "title_ar", "title_en"].map((k) => [k, h("input", { name: k, dir: k.endsWith("_en") ? "ltr" : null, value: x ? x[k] : "" })]));
    const dept = select("department_id", deptOpts(), x ? x.department_id ?? "" : "");
    const to = multi("reports_to", x ? x.reports_to : [], null);
    const body = () => ({ ...Object.fromEntries(Object.entries(ins).map(([k, i]) => [k, i.value])), department_id: dept.value ? Number(dept.value) : null, reports_to: picked(to) });
    const dlg = dialog(x ? nm(x) : t("oc_add_ext"), h("form", { onsubmit: async (e) => {
      e.preventDefault();
      const b = { ...body(), department_id: refOf("dept", body().department_id) };
      const done = x ? await push({ op: "ext_update", id: refOf("ext", x.id), body: b }, nm(x)) : await push({ op: "ext_create", tmp: newKey("ext"), body: b }, b.name_en || b.name_ar);
      if (done) dlg.close();
    } }, field(t("oc_name_ar"), ins.name_ar), field(t("oc_name_en"), ins.name_en), field(t("oc_title_ar"), ins.title_ar), field(t("oc_title_en"), ins.title_en),
      field(t("oc_department"), dept), field(t("oc_reports_to"), to),
      h("div", { class: "row end", style: { flexWrap: "wrap" } },
        x ? h("button", { class: "btn danger", type: "button", onclick: async () => {
          if (!(await confirm(t("oc_remove_q", { name: nm(x) }), { danger: true, okText: t("oc_remove") }))) return;
          if (await push({ op: "ext_remove", id: refOf("ext", x.id) }, nm(x))) dlg.close();
        } }, t("oc_remove")) : null,
        h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary" }, t("save")))));
  }

  // ---------------------------------------------------------------- PDF (A3 landscape)
  async function exportPdf() {
    const PW = 1587, PH = 1123;
    const make = async (onStep) => {
      const logo = await logoData();
      const src = box.querySelector(".oc");
      const was = src.style.zoom; src.style.zoom = "";
      const w = src.scrollWidth, ht = src.scrollHeight;
      const clone = src.cloneNode(true);
      src.style.zoom = was;
      clone.querySelector(".oc-brand")?.remove(); // the letterhead carries the logo and the title
      clone.querySelectorAll(".oc-loose").forEach((n) => n.remove());
      clone.querySelectorAll(".hit,.me,.dragging,.drop").forEach((n) => n.classList.remove("hit", "me", "dragging", "drop"));
      const availW = PW - 60, availH = PH - 70 - 3 - 40 - 50;
      const s = Math.min(1.25, availW / w, availH / ht);
      clone.setAttribute("style", `position:absolute;top:0;left:50%;width:${w}px;transform:translateX(-50%) scale(${s});transform-origin:top center`);
      const area = h("div", { style: `position:relative;height:${availH}px;margin-top:22px` }, clone);
      const when = new Intl.DateTimeFormat(getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB", { dateStyle: "long", timeZone: "Asia/Muscat" }).format(new Date());
      const page = letterPage({ title: t("nav_org"), period: t("oc_pdf_date", { d: when }), range: "", generated: D.generated_at || new Date().toISOString(), note: t("company") }, logo, area);
      return makePdf([page], `nama-organization-chart-${new Date().toISOString().slice(0, 10)}.pdf`, onStep, { w: PW, h: PH, css: CSS.replace(/\.oc-wrap\{[^}]*\}/, "") + ".oc-box,.oc-dbox{box-shadow:none}" });
    };
    pdfPreview({ title: t("nav_org"), make });
  }

  // a draft left in this tab (another page opened in between): shown again, still unsaved
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) || "null");
    if (edit && kept && Array.isArray(kept.ops) && kept.ops.length) {
      ({ ops, kinds, seq } = kept);
      try { D = await preview(); } catch { ops = []; kinds = {}; keep(); toast(t("oc_draft_lost"), "bad"); }
    }
  } catch { /* nothing kept */ }
  draw();
}
