// The organization chart — drawn from the staff profiles (department, main manager), nothing typed twice.
// The Chairman at the top, the CEO under him, then the departments: each department a box, its manager (and head) under
// it, then its staff. The main manager is the solid line (approvals follow it); a second manager is a dotted line
// (chart only); a legend says which is which. Admin and HR drag any box — a person, a manager, the CEO, an advisor, a
// department — onto a person (goes under them) or a department (joins it); everyone under it moves too, loops are
// refused, each move is confirmed, saved at once and can be undone. Click a department to rename it, a box to edit the
// person. Management sees it; staff only when Admin's switch is on (view-only). Export PDF: A3, whole company or one
// department. The colours follow the app's theme, in full screen too.
import { api } from "../api.js";
import { t, nm, tx, getLang } from "../i18n.js";
import { h, toast, errText, confirm, select, field, avatar, pageHead, num } from "../ui.js";
import { pdfPreview } from "../pdf-preview.js";
import { jobTitles, jobPicker } from "../job-titles.js";
import { makePdf, letterPage, logoData } from "../att-pdf.js";

const GREEN = "#154540", GOLD = "#DCB96B";
// the chart's colours follow the app's theme (light / dark, also in full screen); the PDF is always light
const LIGHT = "--oc-paper:#fbfaf6;--oc-frame:#e4e0d2;--oc-card:#fff;--oc-card-line:#cfd9d6;--oc-text:#1b2a28;--oc-sub:#5b6b68;--oc-link:#9fb3ad;--oc-also:#B08A3E;--oc-dept:#f7ecd2;--oc-dept-text:#154540;--oc-dept-sub:#7a5d1d;--oc-rail:#e6d6ab;--oc-ext:#fffaf0;--oc-tag:#f5edd9;--oc-tag-text:#7a5d1d;--oc-mgr:#154540;--oc-mgr-sub:#d9e7e3;--oc-hit:#2C5C8A;--oc-full:#f2f5f3;--oc-bar:#fff7e6;--oc-bar-text:#5a4510";
const DARK = "--oc-paper:#0f1c19;--oc-frame:#284039;--oc-card:#12211E;--oc-card-line:#2f4a43;--oc-text:#E4EEEB;--oc-sub:#98ABA6;--oc-link:#4d6a62;--oc-also:#DCB96B;--oc-dept:#2b2516;--oc-dept-text:#E8CF94;--oc-dept-sub:#c9ad74;--oc-rail:#4a3e22;--oc-ext:#221d10;--oc-tag:#352C1A;--oc-tag-text:#E8CF94;--oc-mgr:#1d5a50;--oc-mgr-sub:#cfe3dd;--oc-hit:#7FB0E0;--oc-full:#0B1614;--oc-bar:#2b2414;--oc-bar-text:#f1dfb2";
// one set of rules for the screen and the PDF (the PDF page can't read app.css)
const CSS = `
:root{${LIGHT}}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${DARK}}}
:root[data-theme="dark"]{${DARK}}
.oc-wrap{background:var(--oc-paper);border:1px solid var(--oc-frame);border-radius:14px;overflow:auto;overscroll-behavior-x:contain;-webkit-overflow-scrolling:touch;padding:18px 12px 24px}
.oc{position:relative;display:flex;flex-direction:column;align-items:center;width:max-content;min-width:100%;color:var(--oc-text)}
.oc-brand{display:flex;align-items:center;gap:12px;margin-bottom:8px}
.oc-brand img{height:38px}.oc-brand b{font-size:17px;color:var(--oc-dept-text)}
.oc-legend{display:flex;flex-wrap:wrap;justify-content:center;gap:6px 18px;font-size:11.5px;color:var(--oc-sub);margin:0 0 10px;padding:5px 12px;border:1px solid var(--oc-card-line);border-radius:99px;background:var(--oc-card)}
.oc-legend span{display:inline-flex;align-items:center;gap:6px}
.oc-legend i{display:inline-block;width:26px;height:0;border-top:2px solid var(--oc-link)}
.oc-legend i.also{border-top:2px dashed var(--oc-also)}
.oc-legend i.ext{width:16px;height:11px;border:2px dashed ${GOLD};border-radius:3px;background:var(--oc-ext)}
.oc-links{position:absolute;left:0;top:0;pointer-events:none;overflow:visible;z-index:0}
.oc-links path{fill:none;stroke:var(--oc-also);stroke-width:2;stroke-dasharray:5 4}
.oc-links path.main{stroke:var(--oc-link);stroke-dasharray:none}
.oc-off{position:relative;z-index:3}
.oc-box,.oc-dbox{-webkit-touch-callout:none}
.oc-ghost{position:fixed;z-index:5000;pointer-events:none;opacity:.9;transform:translate(-50%,-60%) scale(1.04);box-shadow:0 8px 24px rgba(0,0,0,.25);margin:0}
.oc-box.lift,.oc-dbox.lift{outline:3px dashed var(--oc-hit);outline-offset:2px}
.oc li.oc-off-li::before,.oc li.oc-off-li::after{border-color:transparent}
.oc-node{display:flex;flex-direction:column;align-items:center}
.oc ul{display:flex;justify-content:center;margin:0;padding:18px 0 0;position:relative}
.oc ul.oc-root{padding-top:0}
.oc li{list-style:none;position:relative;padding:18px 5px 0;display:flex;flex-direction:column;align-items:center}
.oc li::before,.oc li::after{content:"";position:absolute;top:0;width:50%;height:18px;border-top:2px solid var(--oc-link)}
.oc li::before{inset-inline-start:0}
.oc li::after{inset-inline-start:50%;border-inline-start:2px solid var(--oc-link)}
.oc li:only-child::before,.oc li:only-child::after{display:none}
.oc li:only-child{padding-top:0}
.oc li:first-child::before,.oc li:last-child::after{border:0 none}
.oc li:last-child::before{border-inline-end:2px solid var(--oc-link);border-start-end-radius:6px}
.oc li:first-child::after{border-start-start-radius:6px}
.oc ul ul::before{content:"";position:absolute;top:0;left:50%;border-left:2px solid var(--oc-link);width:0;height:18px}
.oc-box{position:relative;z-index:1;width:168px;min-height:54px;border-radius:10px;padding:7px 9px;text-align:center;display:flex;flex-direction:column;justify-content:center;gap:2px;cursor:pointer;background:var(--oc-card);border:1px solid var(--oc-card-line);color:var(--oc-text);box-shadow:0 1px 2px rgba(0,0,0,.05);user-select:none;-webkit-user-select:none}
.oc-box b{font-size:12.5px;font-weight:600;line-height:1.3;overflow-wrap:anywhere}
.oc-box span{font-size:11px;line-height:1.25;color:var(--oc-sub);overflow-wrap:anywhere}
.oc-box.k-top{background:${GREEN};border:2.5px solid ${GOLD};color:#fff;width:190px;min-height:66px}
.oc-box.k-top b{font-size:14px}.oc-box.k-top span{color:#f1e3bd}
.oc-box.k-mgr{background:var(--oc-mgr);border-color:var(--oc-mgr);color:#fff}
.oc-box.k-mgr span{color:var(--oc-mgr-sub)}
.oc-box.k-ext{border:2px dashed ${GOLD};background:var(--oc-ext);color:var(--oc-text)}
.oc-box.k-ext span{color:var(--oc-sub)}
.oc-tag{display:inline-block;align-self:center;font-size:11px;padding:0 6px;border-radius:99px;background:var(--oc-tag);color:var(--oc-tag-text) !important;margin-top:2px}
.oc-dept{display:flex;flex-direction:column;align-items:stretch;gap:5px;width:178px}
.oc-dbox{position:relative;z-index:1;width:178px;box-sizing:border-box;border-radius:10px;padding:7px 9px;text-align:center;background:var(--oc-dept);border:1px solid ${GOLD};cursor:pointer;user-select:none;-webkit-user-select:none}
.oc-dbox b{display:block;font-size:12.5px;color:var(--oc-dept-text);font-weight:600}
.oc-dbox span{display:block;font-size:11px;color:var(--oc-dept-sub)}
.oc-members{display:flex;flex-direction:column;gap:5px;padding-inline-start:10px;border-inline-start:2px solid var(--oc-rail);margin-inline-start:8px}
.oc-members .oc-box{width:auto;min-height:44px;padding:5px 8px}
.oc-li-mem>.oc-members{width:168px;margin:0;padding-inline-start:8px}
.oc-box.me{outline:3px solid ${GOLD};outline-offset:2px;box-shadow:0 0 0 6px rgba(220,185,107,.25)}
.oc-box.hit,.oc-dbox.hit{outline:3px solid var(--oc-hit);outline-offset:2px;animation:ocpulse 1.2s ease 2}
@keyframes ocpulse{50%{outline-color:${GOLD}}}
.oc-box.drop,.oc-dbox.drop{box-shadow:0 0 0 3px var(--oc-hit)}
.oc-box.dragging,.oc-dbox.dragging{opacity:.45}
.oc-full{position:fixed;inset:0;z-index:2000;background:var(--oc-full);color:var(--fg,var(--oc-text));display:flex;flex-direction:column;padding:10px 12px calc(10px + env(safe-area-inset-bottom));padding-top:calc(10px + env(safe-area-inset-top))}
.oc-full .oc-wrap{flex:1;min-height:0}
.oc-fsbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px}
.oc-fsbar b{flex:1 1 auto;color:var(--oc-dept-text);font-size:16px;min-width:0}
.oc-fsbar input{max-width:220px;flex:1 1 140px;min-width:0}
.oc-z{min-width:3.2em;text-align:center;font-size:13px;color:var(--oc-sub)}
.oc-done{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px;background:var(--oc-bar);border:1px solid ${GOLD};border-inline-start:4px solid ${GOLD};color:var(--oc-bar-text);margin-bottom:10px;padding:8px 14px}
.oc-draft{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px;background:repeating-linear-gradient(135deg,var(--oc-bar),var(--oc-bar) 14px,transparent 14px,transparent 28px),var(--oc-bar);border:2px dashed ${GOLD};color:var(--oc-bar-text);margin-bottom:10px;padding:10px 14px}
.oc-sec{display:contents}
.oc-morebtn{display:none}
.oc-hint{margin:2px 0 8px;color:var(--muted,#5A6B67);font-size:13.5px;line-height:1.6}
.oc-hint>summary{cursor:pointer;color:var(--muted,#5A6B67);list-style:none;font-size:13px}
.oc-hint>summary::-webkit-details-marker{display:none}
.oc-hint[open]>summary{display:none}
.op{background:var(--oc-paper);border:1px solid var(--oc-frame);border-radius:14px;padding:16px 10px;color:var(--oc-text)}
.op-col{display:flex;flex-direction:column;align-items:center}
.op-line{width:0;height:16px;border-left:2px solid var(--oc-link)}
.op-line.also{border-left:2px dashed var(--oc-also)}
.op a.oc-box{color:inherit;text-decoration:none}
.op .oc-box.k-top,.op .oc-box.k-mgr{color:#fff}
.op-row{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:4px}
.op-row .oc-box{width:150px}
.op-label{font-size:12px;color:var(--oc-sub);margin:12px 0 2px;text-align:center}
.op .oc-box.op-also{border:2px dashed var(--oc-also);background:var(--oc-card)}
.oc-badge{display:inline-block;padding:3px 10px;border-radius:99px;border:1.5px dashed ${GOLD};background:var(--oc-bar);color:var(--oc-bar-text);font-size:12.5px;white-space:nowrap}
/* the page: the chart fills the width and the rest of the screen; one line of icon tools */
.oc-tools{display:flex;flex-wrap:nowrap;align-items:center;gap:6px;overflow-x:auto;scrollbar-width:none;padding:2px 0 8px}
.oc-tools::-webkit-scrollbar{display:none}
.oc-tools>*{flex:none}
.oc-tools>.oc-find{flex:1 0 160px;max-width:280px;min-width:150px}
.oc-ib{min-width:40px;padding-inline:10px;font-size:16px;line-height:1}
.oc-ib.oc-z{font-size:13px;min-width:56px}
.oc-grp{display:inline-flex;gap:4px}
.oc-menu{position:relative}
.oc-menu>summary{list-style:none;cursor:pointer;white-space:nowrap}.oc-menu>summary::-webkit-details-marker{display:none}
.oc-menu-pop{position:fixed;z-index:60;margin-top:6px;min-width:240px;max-width:min(92vw,420px);display:grid;gap:6px;padding:10px;background:var(--surface,#fff);border:1px solid var(--line,#d3ddd9);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.18)}
.oc-menu-pop .oc-mode{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 4px}
.oc-menu-pop>.btn{justify-content:flex-start;text-align:start}
.oc-help{margin:0 0 8px;line-height:1.7}ul.oc-help{padding-inline-start:20px}
.oc-page .oc-stage,.oc-full .oc-stage{position:relative}
.oc-full .oc-stage{flex:1;min-height:0;display:flex;flex-direction:column}
.oc-slot:empty{display:none}
.oc-page{display:grid;gap:16px;grid-template-columns:minmax(0,1fr)}.oc-stage{min-width:0}
.oc-mini{position:absolute;bottom:10px;inset-inline-end:10px;z-index:5;background:var(--oc-card);border:1px solid var(--oc-frame);border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.12);cursor:pointer;touch-action:none}
.oc-focusbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:6px 10px;margin-bottom:8px;border:1px solid var(--oc-hit);border-radius:10px;background:var(--oc-card);color:var(--oc-text)}
.oc-focusbar>span{flex:1 1 auto}
.oc.oc-focus .oc-box:not(.oc-on),.oc.oc-focus .oc-dbox:not(.oc-on){opacity:.22}
.oc.oc-focus .oc-box.oc-on{box-shadow:0 0 0 3px var(--oc-hit)}
/* a colour edge per department */
.oc-box[data-c]::after{content:"";position:absolute;inset-block:6px;inset-inline-start:-1px;width:4px;border-radius:4px;background:var(--c)}
.oc-dbox{border-inline-start:5px solid var(--c,${GOLD})}
/* the photo (detailed view): on the box's corner, so the boxes keep their size */
.oc-av{position:absolute;top:-11px;inset-inline-start:-9px;z-index:2;line-height:0}
.oc-av .avatar{border-radius:50%;border:2px solid var(--oc-card);box-shadow:0 1px 3px rgba(0,0,0,.2);object-fit:cover}
.oc-compact .oc-av,.oc-compact .oc-box .oc-t,.oc-compact .oc-box .oc-tag{display:none}
.oc-compact .oc-box{min-height:34px;padding-block:5px}
.oc-compact .oc-members .oc-box{min-height:30px}
/* folding a department: what is under it is hidden; its box keeps the count */
.oc-folded>ul,.oc-folded>.oc-members{display:none}
.oc-fold::before{content:"▾";display:inline-block;margin-inline-end:4px;font-size:11px}
.oc-folded .oc-dbox .oc-fold::before,.oc-dbox[aria-expanded=false] .oc-fold::before{content:"▸"}
[dir=rtl] .oc-dbox[aria-expanded=false] .oc-fold::before{content:"◂"}
.oc-dbox[aria-expanded=false]{box-shadow:3px 3px 0 var(--oc-rail),6px 6px 0 var(--oc-frame)}
.oc-dbox[aria-expanded=false] .oc-n{font-weight:700;color:var(--oc-dept-text)}
.oc-dedit{position:absolute;top:3px;inset-inline-end:3px;border:0;background:transparent;color:var(--oc-dept-sub);cursor:pointer;font-size:13px;padding:2px 5px;border-radius:6px}
.oc-dedit:hover{background:var(--oc-tag)}
@media (max-width:640px){
  .oc-tools .oc-lbl{display:none}
  .oc-sec{display:none}
  .oc-tools.open .oc-sec{display:flex;flex-wrap:wrap;gap:8px;flex-basis:100%}
  .oc-morebtn{display:inline-flex}
  .oc-tools{gap:6px !important}
  .oc-hint{margin:0 0 4px}
  .oc-tools .oc-lbl,.oc-mode .oc-lbl{display:none}
  .oc-tools>.btn{min-width:44px;padding-inline:12px}
  .oc-mode select{flex:1 1 140px}
  .oc-hint[open]>summary{display:block}
  .oc-draft{padding:8px 10px;gap:6px}
  .oc-draft .btn{padding-inline:10px}
  .oc-fsbar b{display:none}
}
.oc-problem{color:var(--bad,#B42318);font-size:13px;margin-top:4px}
.oc-effect{font-size:12.5px;color:var(--info,#2C5C8A);margin-top:3px}
.oc-rev.bad{border-color:var(--bad,#B42318);opacity:.85}
.oc-wm{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;font-size:120px;font-weight:600;letter-spacing:0;color:rgba(180,35,24,.08);transform:rotate(-18deg);z-index:9}
.oc-log{display:grid;gap:8px;max-height:65vh;overflow:auto}
.oc-log-item{border:1px solid var(--line,#dfe5e3);border-radius:10px;padding:8px 12px}
.oc-log-item summary{cursor:pointer}
.oc-log-item ul{margin:8px 0 2px;padding-inline-start:18px;display:grid;gap:6px}
.oc-loose{margin-top:22px;border-top:1px dashed var(--oc-card-line);padding-top:12px;display:flex;flex-wrap:wrap;gap:6px;justify-content:center;max-width:1100px}
.oc-loose>p{flex-basis:100%;text-align:center;margin:0 0 4px;color:var(--warn,#a86500);font-size:12px}
.oc-loose .oc-box{width:150px}
.oc-ptitle{font-size:16px;font-weight:600;color:var(--oc-dept-text);margin:0 0 8px}
`;
let cssDone = false;
export const addCss = () => { if (!cssDone) { document.head.append(h("style", null, CSS)); cssDone = true; } };

const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ًͯ-ٟـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
const titleOf = (p) => (p.ext ? nm(p, "title") : tx(p.job_title || ""));
const deptName = (d) => (d ? nm(d) : "");

export async function render(el, _p, { me, query }) {
  addCss();
  if (!me.orgChart || !me.orgChart.view) throw { status: 403 };
  document.getElementById("main")?.classList.add("page-wide"); // the chart takes the page's full width
  let D = await api.get("/api/org-chart");
  // Live (changes save at once) or Draft (a named plan that changes nothing until it is applied)
  const MODE_KEY = "oc_mode", canDraft = !!D.canDraft;
  let mode = "live", cur = null, drafts = [], tmp = {};
  let edit = D.canEdit;
  try { sessionStorage.removeItem(`oc-draft-${me.user.id}`); } catch { /* the old unsaved-draft store, no longer used */ }
  // every change is confirmed (for a move), saved at once, and can be undone: the opposite change, also saved and logged
  const undos = [];
  const findBox = h("input", { type: "search", class: "oc-find", placeholder: t("oc_find"), "aria-label": t("oc_find") });
  const undoBtn = h("button", { class: "btn", type: "button", disabled: true, "data-undo": "1", title: t("oc_undo"), "aria-label": t("oc_undo"), onclick: () => doUndo() }, "↶", h("span", { class: "oc-lbl" }, " ", t("oc_undo")));
  const logBtn = me.user.role === "admin" ? h("button", { class: "btn", type: "button", onclick: () => showLog() }, "🕘 ", t("oc_log")) : null;
  const doneBar = h("div", { class: "oc-slot" }), layoutBar = h("div", { class: "oc-slot" });
  // Versions: the live chart as it was before each apply / undo / restore (Admin, HR, the CEO and the Chairman look;
  // Admin restores)
  const verBtn = h("button", { class: "btn", type: "button", onclick: () => showVersions() }, "🗂️ ", t("oc_versions"));
  let ver = null; // the version on screen (mode "version": view only)
  const addDept = h("button", { class: "btn", type: "button", onclick: () => deptForm() }, t("oc_add_dept_btn"));
  const addExt = h("button", { class: "btn", type: "button", onclick: () => extForm() }, t("oc_add_ext_btn"));
  const pdfBtn = h("button", { class: "btn oc-ib", type: "button", title: t("oc_export"), "aria-label": t("oc_export"), onclick: () => exportPdf() }, "📄");
  const resetBtn = h("button", { class: "btn", type: "button", onclick: async () => {
    const L0 = Object.entries(D.layout || {}); if (!L0.length) { toast(t("oc_reset_none")); return; }
    if (!(await confirm(t("oc_reset_q"), { okText: t("oc_reset_layout") }))) return;
    commit(L0.map(([key]) => ({ op: "pos", key, at: null })), L0.map(([key, v]) => ({ op: "pos", key, at: v })), t("oc_reset_layout"));
  } }, "⟲ ", t("oc_reset_layout"));
  const box = h("div");
  // full screen: the chart over the whole window (the browser's own full screen where it has one), with zoom and fit
  // each person's last view is kept on this device: zoom and place, the folded departments, detailed or compact; with
  // nothing kept the chart opens fitted to the screen ("Fit to screen" also forgets the place)
  const VIEW_KEY = `oc_view_${me.user.id}`;
  const readPrefs = () => { try { return JSON.parse(localStorage.getItem(VIEW_KEY) || "null") || {}; } catch { return {}; } };
  const prefs = readPrefs();
  const writePrefs = (patch) => { Object.assign(prefs, patch); try { localStorage.setItem(VIEW_KEY, JSON.stringify(prefs)); } catch { /* private mode */ } };
  const readView = () => (Number.isFinite(prefs.z) ? { z: prefs.z, x: prefs.x || 0, y: prefs.y || 0 } : null);
  const saved = readView();
  let full = false, zoom = saved ? saved.z : 1, normalZoom = 1, viewKept = !!saved;
  const folded = new Set(Array.isArray(prefs.folded) ? prefs.folded : []); // departments folded (their people hidden)
  let compact = prefs.compact === true, focusKey = null;
  const ib = (icon, label, onclick, extra = {}) => h("button", { class: "btn oc-ib", type: "button", title: label, "aria-label": label, onclick, ...extra }, icon);
  const fsBtn = ib("⛶", t("oc_full"), () => setFull(true));
  // management (view-only) may export it too; staff who see it through Admin's switch only look
  const mgmt = ["ceo", "chairman", "manager"].includes(me.user.role) || !!me.isApprover || !!me.hasTeam;
  // one line of tools (icons): search · fit · zoom −/%/+ · 100% · full screen · views · fold all / unfold all · export ·
  // help; the editing tools sit in one «Edit» menu, shown only to who may edit (Admin on the live chart; HR, the CEO and
  // the Chairman work in a draft)
  const modeRow = h("div"), toolRow = h("div", { class: "oc-tools" }), draftBar = h("div", { class: "oc-slot" }), focusBar = h("div", { class: "oc-slot" });
  const hintText = h("span");
  const helpBtn = ib("?", t("oc_how"), () => dialog(t("oc_how"), h("p", { class: "oc-help" }, hintText.textContent), h("ul", { class: "oc-help" },
    [t("oc_help_pan"), t("oc_help_fold"), t("oc_help_focus"), t("oc_help_views")].map((x) => h("li", null, x)))), { class: "btn oc-ib oc-help-btn" });
  const viewBtn = ib("", "", () => { compact = !compact; writePrefs({ compact }); paintView(); });
  const foldAllBtn = ib("⊟", t("oc_fold_all"), () => foldAll(true)), unfoldAllBtn = ib("⊞", t("oc_unfold_all"), () => foldAll(false));
  const fitBtn = ib("⤢", t("oc_fit"), () => fitView());
  const zOut = ib("−", t("pv_zoom_out"), () => zoomAt(zoom - 0.1)), zIn = ib("+", t("pv_zoom_in"), () => zoomAt(zoom + 0.1));
  const zPct = h("button", { class: "btn oc-ib oc-z", type: "button", title: "100%", "aria-label": "100%", onclick: () => zoomAt(1) }, "100%");
  const editMenu = h("details", { class: "oc-menu" });
  // the menu closes on a click outside it, and once one of its tools is chosen (the Live / Draft choice keeps it open)
  const closeMenu = (e) => { if (editMenu.open && !editMenu.contains(e.target) && !e.target.closest("dialog")) editMenu.open = false; };
  editMenu.addEventListener("click", (e) => { const b = e.target.closest(".oc-menu-pop button"); if (b && !b.closest(".oc-mode")) editMenu.open = false; });
  document.addEventListener("click", closeMenu);
  window.addEventListener("hashchange", () => document.removeEventListener("click", closeMenu), { once: true });
  function tools() {
    edit = mode === "draft" ? !!cur : mode === "version" ? false : D.canEdit;
    const seg = (m, label) => h("button", { class: `btn small${mode === m ? " primary" : ""}`, type: "button", "aria-pressed": String(mode === m), onclick: () => setMode(m) }, label);
    modeRow.replaceChildren(...(canDraft ? [h("div", { class: "row oc-mode" },
      h("div", { class: "row", role: "group", style: { gap: "0" } }, seg("live", t("oc_live")), seg("draft", t("oc_draft"))),
      mode === "draft" ? draftPicker() : null)] : []));
    const editTools = [...(edit ? [addDept, addExt, resetBtn, undoBtn] : []), canDraft && mode !== "draft" ? verBtn : null, edit && mode === "live" ? logBtn : null].filter(Boolean);
    const showMenu = canDraft || editTools.length;
    editMenu.replaceChildren(h("summary", { class: "btn", title: t("oc_edit_menu") }, "✎ ", h("span", { class: "oc-lbl" }, t("oc_edit_menu")), " ▾"),
      h("div", { class: "oc-menu-pop" }, modeRow, editTools));
    toolRow.replaceChildren(findBox, h("span", { class: "oc-grp" }, fitBtn, zOut, zPct, zIn), fsBtn, viewBtn, foldAllBtn, unfoldAllBtn,
      edit || mgmt || canDraft ? pdfBtn : null, helpBtn, showMenu ? editMenu : null);
    hintText.textContent = mode === "version" ? t("oc_ver_hint") : mode === "draft" ? (cur ? t("oc_draft_hint") : t("oc_draft_pick")) : edit ? t("oc_drag_hint") : canDraft ? t("oc_live_admin_only") : t("oc_view_only");
    paintViewBtn();
    draftBanner();
    refreshUndo();
  }
  const paintViewBtn = () => { viewBtn.textContent = compact ? "▤" : "▦"; const l = compact ? t("oc_view_detailed") : t("oc_view_compact"); viewBtn.title = l; viewBtn.setAttribute("aria-label", l); viewBtn.setAttribute("aria-pressed", String(compact)); };
  el.append(pageHead(t("nav_org")), toolRow, draftBar, focusBar, doneBar, layoutBar, box);
  findBox.addEventListener("input", () => find(findBox.value));
  findBox.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); find(findBox.value, true); } });
  let resizeT = null;
  const onResize = () => { clearTimeout(resizeT); resizeT = setTimeout(() => { sizeWrap(); const oc = box.querySelector(".oc"); if (oc) drawLinks(oc); box.querySelector(".oc-mini")?.redo(); }, 150); };
  window.addEventListener("resize", onResize);
  window.addEventListener("hashchange", () => window.removeEventListener("resize", onResize), { once: true });

  async function reload() { D = await api.get("/api/org-chart"); draw(); }
  /** Save one change now (all or nothing, in the change log); `back` is the opposite change (or a function of the reply,
   * for a new item's id) that Undo saves. */
  async function commit(ops, back, msg) {
    if (mode === "draft") return draftAdd(ops, msg);
    try {
      const r = await api.post("/api/org-chart/save", { ops });
      D = r;
      const inv = typeof back === "function" ? back(r) : back;
      if (inv && inv.length) undos.push({ ops: inv, msg });
      draw(); done(msg);
      return true;
    } catch (e) { toast(errText(e), "bad"); return false; }
  }
  function done(msg) {
    toast(t("oc_saved_msg", { msg }));
    doneBar.replaceChildren(...(msg && undos.length ? [h("div", { class: "card oc-done", role: "status" }, h("span", null, "✓ ", t("oc_saved_msg", { msg })),
      h("button", { class: "btn small", type: "button", "data-undo": "1", onclick: () => doUndo() }, "↶ ", t("oc_undo")))] : []));
    refreshUndo();
  }
  function refreshUndo() {
    const n = mode === "draft" ? (cur ? draftSteps.length : 0) : undos.length;
    undoBtn.disabled = !n;
    el.querySelectorAll("[data-undo]").forEach((b) => { b.disabled = !n; });
    if (!undos.length || mode === "draft") doneBar.replaceChildren();
  }
  async function doUndo() {
    if (mode === "draft") return draftUndo();
    const u = undos.pop(); if (!u) return;
    if (u.draft) { // the opposite of an applied draft
      try { D = await api.post("/api/org-chart/drafts/undo", { ops: u.ops, name: u.draft }); draw(); doneBar.replaceChildren(); toast(t("oc_undone")); }
      catch (e) { undos.push(u); toast(errText(e), "bad"); }
      refreshUndo(); return;
    }
    try { D = await api.post("/api/org-chart/save", { ops: u.ops }); draw(); doneBar.replaceChildren(); toast(t("oc_undone")); }
    catch (e) { undos.push(u); toast(errText(e), "bad"); }
    refreshUndo();
  }


  // ---------------------------------------------------------------- drafts
  let draftSteps = []; // how many changes each step added (Undo in a draft takes the last step off)
  const keepMode = () => { try { sessionStorage.setItem(MODE_KEY, JSON.stringify({ mode, id: cur && cur.id })); } catch {} };
  const nextKey = () => { let n = 0; for (const o of (cur && cur.ops) || []) { const m = /^n(\d+)$/.exec(o.tmp || ""); if (m) n = Math.max(n, Number(m[1])); } return n; };
  const kindOf = (k) => { const o = cur && cur.ops.find((x) => x.tmp === k); return o ? (o.op === "dept_create" ? "dept" : "ext") : null; };
  /** An item added in this draft is named by its key ("n1"), never by the preview's id (which is not kept). */
  const refOf = (kind, id) => { if (id === null || id === undefined || id === "") return id ?? null; const k = Object.keys(tmp).find((x) => tmp[x] === Number(id) && kindOf(x) === kind); return k || id; };
  function draftRef(op, seq) {
    const o = JSON.parse(JSON.stringify(op));
    if (o.op === "move") o.department_id = refOf("dept", o.department_id);
    if (o.body && "department_id" in o.body) o.body.department_id = refOf("dept", o.body.department_id);
    if (o.op === "dept_update" || o.op === "dept_remove") o.id = refOf("dept", o.id);
    if (o.op === "ext_update" || o.op === "ext_remove") o.id = refOf("ext", o.id);
    if (o.tmp) o.tmp = `n${seq.n = seq.n + 1}`;
    return o;
  }
  function showDraft(v) {
    D = v; tmp = v.tmp || {};
    if (v.draft) cur = { id: v.draft.id, name: v.draft.name, ops: v.draft.ops, version: v.draft.version };
    keepMode(); tools(); draw();
  }
  async function saveDraftOps(ops, extra = {}) {
    try { showDraft(await api.put(`/api/org-chart/drafts/${cur.id}`, { ops, version: cur.version, ...extra })); return true; }
    catch (e) {
      toast(errText(e), "bad");
      if (e && e.status === 409) await openDraft(cur.id);
      return false;
    }
  }
  async function draftAdd(ops, msg) {
    if (!cur) { toast(t("oc_draft_pick"), "bad"); return false; }
    const seq = { n: nextKey() }, add = ops.map((o) => draftRef(o, seq));
    if (!(await saveDraftOps([...cur.ops, ...add]))) return false;
    draftSteps.push(add.length); refreshUndo();
    toast(`${msg} · ${t("oc_draft_not_applied")}`);
    return true;
  }
  async function draftUndo() {
    if (!cur || !draftSteps.length) return;
    const n = draftSteps.pop();
    if (await saveDraftOps(cur.ops.slice(0, Math.max(0, cur.ops.length - n)))) toast(t("oc_undone")); else draftSteps.push(n);
    refreshUndo();
  }
  async function loadDrafts() { try { drafts = (await api.get("/api/org-chart/drafts")).items; } catch { drafts = []; } }
  async function openDraft(id) {
    try { const v = await api.get(`/api/org-chart/drafts/${id}`); draftSteps = (v.draft.ops || []).map(() => 1); showDraft(v); }
    catch (e) { toast(errText(e), "bad"); cur = null; await loadDrafts(); keepMode(); tools(); }
  }
  async function newDraft() {
    const name = await confirm(t("oc_draft_name_q"), { input: t("oc_draft_name"), required: true, okText: t("oc_draft_create") });
    if (!name) { tools(); return; }
    try { const v = await api.post("/api/org-chart/drafts", { name }); draftSteps = []; await loadDrafts(); showDraft(v); toast(t("oc_draft_created", { name })); }
    catch (e) { toast(errText(e), "bad"); }
  }
  async function setMode(m) {
    if (m === mode) return;
    mode = m; ver = null; doneBar.replaceChildren(); layoutBar.replaceChildren();
    if (m === "live") { cur = null; tmp = {}; keepMode(); D = await api.get("/api/org-chart"); tools(); draw(); return; }
    await loadDrafts();
    if (drafts.length === 1) return openDraft(drafts[0].id);
    cur = null; keepMode(); D = await api.get("/api/org-chart"); tools(); draw();
  }
  function draftPicker() {
    const sel = h("select", { "aria-label": t("oc_draft_choose"), style: { width: "auto", minWidth: "0", maxWidth: "260px" }, onchange: () => { const v = sel.value; if (v === "new") newDraft(); else if (v) openDraft(Number(v)); } },
      h("option", { value: "" }, cur ? "" : t("oc_draft_choose")),
      ...drafts.map((d) => h("option", { value: d.id, selected: cur && cur.id === d.id }, `${d.name} (${num(d.count)})`)),
      h("option", { value: "new" }, "＋ ", t("oc_draft_new")));
    if (cur) sel.firstChild.remove();
    const rename = cur ? h("button", { class: "btn small", type: "button", title: t("oc_draft_rename"), "aria-label": t("oc_draft_rename"), onclick: async () => {
      const name = await confirm(t("oc_draft_name_q"), { input: cur.name, required: true, okText: t("save") });
      if (name && name !== cur.name && await saveDraftOps(cur.ops, { name })) await loadDrafts().then(tools);
    } }, "✎", h("span", { class: "oc-lbl" }, " ", t("oc_draft_rename"))) : null;
    return h("div", { class: "row", style: { gap: "6px", alignItems: "center" } }, sel, rename);
  }
  function draftBanner() {
    if (mode === "version" && ver) { draftBar.replaceChildren(versionBanner()); return; }
    if (mode !== "draft" || !cur) { draftBar.replaceChildren(); return; }
    const n = cur.ops.length;
    draftBar.replaceChildren(h("div", { class: "card oc-draft", role: "status" },
      h("div", null, h("b", null, "✎ ", t("oc_draft_banner", { name: cur.name })), " · ", n === 1 ? t("oc_draft_count_1") : t("oc_draft_count_n", { n: num(n) }),
        D.problem ? h("div", { class: "oc-problem" }, "⚠️ ", t("oc_draft_problem", { n: num((D.problem.index ?? 0) + 1) }), " ", D.problem.message) : null),
      h("div", { class: "row", style: { gap: "8px", flexWrap: "wrap" } },
        h("button", { class: "btn small", type: "button", disabled: !n, onclick: () => review() }, "🔍 ", t("oc_review")),
        D.canApply ? h("button", { class: "btn small primary", type: "button", disabled: !n, onclick: () => review(true) }, "✓ ", t("oc_apply")) : h("span", { class: "muted" }, t("oc_apply_by_admin")),
        h("button", { class: "btn small danger", type: "button", onclick: () => discardDraft() }, t("oc_discard")))));
  }
  async function discardDraft() {
    if (!(await confirm(t("oc_discard_draft_q", { name: cur.name }), { danger: true, okText: t("oc_discard") }))) return;
    try { await api.del(`/api/org-chart/drafts/${cur.id}`); toast(t("oc_draft_discarded")); cur = null; draftSteps = []; await loadDrafts(); keepMode(); D = await api.get("/api/org-chart"); tools(); draw(); }
    catch (e) { toast(errText(e), "bad"); }
  }
  /** Review: every change with a tick box, from → to and its effect; Apply the ticked ones. */
  async function review(applyNow = false) {
    let rows;
    try { rows = (await api.post(`/api/org-chart/drafts/${cur.id}/review`, {})).rows; } catch (e) { toast(errText(e), "bad"); return; }
    const ticks = new Map();
    const count = h("b"), upd = () => { const k = [...ticks.values()].filter((b) => b.checked).length; count.textContent = t("oc_ticked", { n: num(k), of: num(rows.length) }); go.disabled = !k; };
    const list = h("div", { class: "oc-log" }, rows.map((r) => {
      const box = h("input", { type: "checkbox", checked: !r.error, disabled: !!r.error, style: { width: "20px", height: "20px", minHeight: "0", flex: "none" }, onchange: () => upd() });
      ticks.set(r.index, box);
      const [title, lines] = r.error ? [`${num(r.index + 1)}. ${t("oc_draft_problem", { n: num(r.index + 1) })}`, [r.error]] : changeLines(r);
      const eff = (r.effects || []).map((e) => h("div", { class: "oc-effect" }, "→ ", e.to ? t("oc_effect_to", { who: L(e.who), to: L(e.to) }) : t("oc_effect_none", { who: L(e.who) })));
      return h("label", { class: `oc-log-item oc-rev${r.error ? " bad" : ""}`, style: { display: "flex", gap: "10px", alignItems: "flex-start", cursor: r.error ? "default" : "pointer" } }, box,
        h("div", { style: { flex: "1", minWidth: "0" } }, h("b", null, title), h("div", { class: "muted" }, lines.map((l) => h("div", null, l))), ...eff));
    }));
    const go = h("button", { class: "btn primary", type: "button", onclick: async () => {
      const keep = [...ticks].filter(([, b]) => b.checked).map(([i]) => i);
      if (!(await confirm(t("oc_apply_q", { n: num(keep.length), name: cur.name }), { okText: t("oc_apply") }))) return;
      try {
        const name = cur.name, r = await api.post(`/api/org-chart/drafts/${cur.id}/apply`, { keep });
        dlg.close();
        mode = "live"; cur = null; tmp = {}; draftSteps = []; keepMode();
        D = r;
        if (r.undo && r.undo.length) undos.push({ ops: r.undo, msg: t("oc_applied", { name, n: num(r.applied) }), draft: name });
        tools(); draw(); done(t("oc_applied", { name, n: num(r.applied) }));
      } catch (e) {
        toast(errText(e), "bad");
        const i = e && e.index; if (i !== undefined && ticks.has(i)) { ticks.get(i).checked = false; ticks.get(i).closest("label").classList.add("bad"); upd(); }
      }
    } }, "✓ ", t("oc_apply_ticked"));
    const dlg = dialog(`${t("oc_review")} · ${cur.name}`, h("p", { class: "sub" }, t("oc_review_hint")), list,
      h("div", { class: "row", style: { justifyContent: "space-between", alignItems: "center", marginTop: "10px", flexWrap: "wrap", gap: "8px" } }, count,
        h("div", { class: "row", style: { gap: "8px" } }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("close")), D.canApply ? go : h("span", { class: "muted" }, t("oc_apply_by_admin")))));
    dlg.classList.add("wide");
    upd();
    if (applyNow) go.focus();
  }
  // the change log (Admin): each save — who, when, and every change, old → new
  const L = (o) => (o ? (getLang() === "ar" ? o.ar || o.en : o.en || o.ar) || "" : "—");
  const Ls = (xs) => (xs && xs.length ? xs.map(L).join(" · ") : "—");
  function changeLines(c) {
    const out = [], b = c.before, a = c.after, pair = (label, x, y) => { if (x !== y) out.push(`${label}: ${x || "—"} ← ${y || "—"}`.replace("←", getLang() === "ar" ? "←" : "→")); };
    if (c.type === "draft") return [t("oc_l_draft", { name: c.name }), [c.count === 1 ? t("oc_changes_1") : t("oc_changes_n", { n: num(c.count) })]];
    if (c.type === "draft_undo") return [t("oc_l_draft_undo", { name: c.name }), [c.count === 1 ? t("oc_changes_1") : t("oc_changes_n", { n: num(c.count) })]];
    if (c.type === "restore") return [t("oc_l_restore", { n: num(c.version) }), [c.count === 1 ? t("oc_changes_1") : t("oc_changes_n", { n: num(c.count) })]];
    if (c.type === "layout") return [L(c.who), [c.after ? t("oc_l_layout") : c.overlap ? t("oc_l_layout_overlap") : t("oc_l_layout_back")]];
    if (c.type === "person") {
      if (b && a && b.name && a.name) { pair(t("oc_l_name"), L(b.name), L(a.name)); pair(t("oc_job"), b.title, a.title); }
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

  // ---------------------------------------------------------------- versions
  const fmtAt = (iso) => new Intl.DateTimeFormat(getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Muscat" }).format(new Date(iso));
  const verBy = (v) => (getLang() === "ar" ? v.by_ar || v.by_en : v.by_en || v.by_ar) || v.username || "—";
  const verLabel = (v) => (v.reason === "apply" ? t("oc_ver_apply", { name: v.draft_name || "—" }) : v.reason === "undo" ? t("oc_ver_undo", { name: v.draft_name || "—" }) : t("oc_ver_restore", { n: num(v.restored_from) }));
  async function showVersions() {
    const list = h("div", { class: "oc-log" }, t("loading"));
    const dlg = dialog(t("oc_versions"), h("p", { class: "sub" }, t("oc_versions_hint")), list);
    dlg.classList.add("wide");
    try {
      const { items } = await api.get("/api/org-chart/versions");
      list.replaceChildren(...(items.length ? items.map((v) => h("div", { class: "oc-log-item row", style: { justifyContent: "space-between", gap: "8px", flexWrap: "wrap", alignItems: "center" } },
        h("div", { style: { minWidth: "0" } }, h("b", null, `${t("oc_ver_n", { n: num(v.id) })} · ${verLabel(v)}`), h("div", { class: "muted" }, `${fmtAt(v.at)} · ${verBy(v)}${v.draft_name ? ` · ${t("oc_draft")}: ${v.draft_name}` : ""}`)),
        h("div", { class: "row", style: { gap: "6px" } },
          h("button", { class: "btn small", type: "button", onclick: () => { dlg.close(); openVersion(v.id); } }, "👁 ", t("oc_ver_view")),
          D.canRestore ? h("button", { class: "btn small", type: "button", onclick: () => { dlg.close(); restoreVersion(v); } }, "↺ ", t("oc_ver_restore_btn")) : null)))
        : [h("p", { class: "muted" }, t("oc_versions_empty"))]));
    } catch (e) { list.replaceChildren(h("p", null, errText(e))); }
  }
  async function openVersion(id) {
    try {
      const v = await api.get(`/api/org-chart/versions/${id}`);
      mode = "version"; cur = null; tmp = {}; D = v; ver = v.version; doneBar.replaceChildren(); layoutBar.replaceChildren();
      tools(); draw();
    } catch (e) { toast(errText(e), "bad"); }
  }
  function versionBanner() {
    const n = (D.compare || []).length;
    return h("div", { class: "card oc-draft", role: "status" },
      h("div", null, h("b", null, "🗂️ ", t("oc_ver_banner", { n: num(ver.id), d: fmtAt(ver.at) })), " · ", verLabel(ver), " · ", t("oc_ver_view_only")),
      h("div", { class: "row", style: { gap: "8px", flexWrap: "wrap" } },
        h("button", { class: "btn small", type: "button", onclick: () => compareVersion() }, "⇄ ", t("oc_ver_compare"), ` (${num(n)})`),
        D.canRestore ? h("button", { class: "btn small primary", type: "button", onclick: () => restoreVersion(ver) }, "↺ ", t("oc_ver_restore_btn")) : null,
        h("button", { class: "btn small", type: "button", onclick: () => backToLive() }, t("oc_ver_back"))));
  }
  function compareVersion() {
    const rows = D.compare || [];
    dialog(`${t("oc_ver_compare")} · ${t("oc_ver_n", { n: num(ver.id) })}`, h("p", { class: "sub" }, t("oc_ver_compare_hint")),
      h("div", { class: "oc-log" }, rows.length ? rows.map((c) => { const [title, lines] = changeLines(c); return h("div", { class: "oc-log-item" }, h("b", null, title), h("div", { class: "muted" }, lines.map((l) => h("div", null, l)))); })
        : h("p", { class: "muted" }, t("oc_ver_same")))).classList.add("wide");
  }
  async function restoreVersion(v) {
    if (!(await confirm(t("oc_ver_restore_q", { n: num(v.id), d: fmtAt(v.at) }), { okText: t("oc_ver_restore_btn") }))) return;
    try {
      const r = await api.post(`/api/org-chart/versions/${v.id}/restore`, {});
      mode = "live"; ver = null; cur = null; tmp = {}; keepMode(); D = r;
      tools(); draw(); toast(t("oc_ver_restored", { n: num(r.restored) }));
    } catch (e) { toast(errText(e), "bad"); }
  }
  async function backToLive() { mode = "live"; ver = null; keepMode(); D = await api.get("/api/org-chart"); tools(); draw(); }

  // ---------------------------------------------------------------- the model
  // One tree by the main manager (the profile's "reports to", which approvals use): the Chairman at the top, the CEO
  // under him (unless set otherwise), and anyone may report to either. A department is a box under the person it sits
  // under; when its own manager is in it, the box takes that manager's place: the department, its manager under it, then
  // the staff. A second manager ("also reports to") is a dotted line, on the chart only.
  function model() {
    const people = D.people.map((p) => ({ ...p, key: "e" + p.id }));
    const ext = D.externals.map((x) => ({ ...x, ext: true, key: "x" + x.id, manager_employee_id: x.reports_to[0] ?? null, also: x.reports_to.slice(1) }));
    const all = [...people, ...ext];
    const byId = new Map(people.map((p) => [p.id, p]));
    const byKey = new Map(all.map((p) => [p.key, p]));
    const chair = people.find((p) => p.top && p.role === "chairman") || null;
    const depts = D.departments.filter((d) => d.parent_employee_id && byId.has(d.parent_employee_id));
    const deptOf = new Map(depts.map((d) => [d.id, d]));
    const ledBy = new Map(), leaderOf = new Map();
    // the manager's own department first; else the one department under them that they manage (a manager of several
    // departments keeps them all under their box)
    for (const d of depts) { const p = byId.get(d.parent_employee_id); if (p && !p.top && p.department_id === d.id && !ledBy.has(p.id)) { ledBy.set(p.id, d); leaderOf.set(d.id, p); } }
    for (const d of depts) {
      const p = byId.get(d.parent_employee_id);
      if (!p || p.top || ledBy.has(p.id) || leaderOf.has(d.id) || d.approver_employee_id !== p.id) continue;
      if (depts.filter((x) => x.parent_employee_id === p.id && x.approver_employee_id === p.id).length === 1) { ledBy.set(p.id, d); leaderOf.set(d.id, p); }
    }
    const up = (p) => (p.ext ? byId.get(p.manager_employee_id) : byId.get(p.manager_employee_id)) || null;
    const chainHas = (a, p) => { const seen = new Set(); for (let x = a; x && !seen.has(x.id); x = up(x)) { if (x === p) return true; seen.add(x.id); } return false; };
    // the main manager: the profile's; a top person with none sits under the Chairman
    const mgrOf = (p) => up(p) || (!p.ext && p.top && chair && p !== chair && !chainHas(chair, p) ? chair : null);
    const headOf = new Set(D.departments.map((d) => d.head_employee_id).filter(Boolean));
    const leads = new Set(depts.map((d) => d.parent_employee_id));
    const hasReports = new Set(all.map((p) => mgrOf(p)).filter(Boolean).map((m) => m.id));
    const branch = (p) => !p.ext && (p.top || leads.has(p.id) || (hasReports.has(p.id) && !headOf.has(p.id)));
    const bosses = (d) => new Set([d.parent_employee_id, d.head_employee_id, d.approver_employee_id].filter(Boolean));
    // in a department's list: not a manager drawn on their own, and reporting to the department's own people
    const inDept = (p) => {
      if (p.top || branch(p) || !deptOf.has(p.department_id)) return false;
      const m = mgrOf(p);
      return !m || !branch(m) || bosses(deptOf.get(p.department_id)).has(m.id);
    };
    const order = (a, b) => (b.top ? 1 : 0) - (a.top ? 1 : 0) || (a.chart_order ?? 9999) - (b.chart_order ?? 9999) || nm(a).localeCompare(nm(b));
    const members = (d) => all.filter((p) => p.department_id === d.id && inDept(p) && leaderOf.get(d.id) !== p)
      .sort((a, b) => { const r = (p) => (!p.ext && p.id === d.approver_employee_id ? 0 : !p.ext && p.id === d.head_employee_id ? 1 : 2); return r(a) - r(b) || order(a, b); });
    const deptsUnder = (p) => depts.filter((d) => d.parent_employee_id === p.id && leaderOf.get(d.id) !== p)
      .sort((a, b) => (a.chart_order ?? 9999) - (b.chart_order ?? 9999) || deptName(a).localeCompare(deptName(b)));
    const direct = (p) => all.filter((c) => c !== p && mgrOf(c) === p && !inDept(c)).sort(order);
    const roots = all.filter((p) => !mgrOf(p) && !inDept(p) && (p.top || branch(p))).sort((a, b) => (a === chair ? -1 : b === chair ? 1 : order(a, b)));
    return { all, byId, byKey, depts, deptOf, ledBy, leaderOf, mgrOf, branch, inDept, members, deptsUnder, direct, roots, placed: new Set(), parent: new Map() };
  }
  /** Everyone and every department drawn under `key` (for the loop check and "N people under"). */
  function under(key) {
    const kids = new Map();
    for (const [k, p] of M.parent) { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(k); }
    const out = new Set(), todo = [key];
    while (todo.length) for (const k of kids.get(todo.pop()) || []) if (!out.has(k)) { out.add(k); todo.push(k); }
    return out;
  }

  // ---------------------------------------------------------------- drawing
  let M = null, dragStart = null;
  const FINE = !window.matchMedia || matchMedia("(any-pointer: fine)").matches;
  const keyName = (k) => (k[0] === "d" ? deptName(D.departments.find((d) => d.id === Number(k.slice(1)))) : nm(M.byKey.get(k) || {}));
  function personBox(p, kind, parentKey) {
    M.placed.add(p.key); M.parent.set(p.key, parentKey);
    const k = p.top ? "k-top" : kind;
    const also = (p.also || []).filter((id) => M.byId.has(id)).map((id) => "e" + id);
    const c = !p.ext && deptColour(p.department_id);
    const b = h("div", { class: `oc-box ${k}${p.ext ? " k-ext" : ""}${!p.ext && p.id === D.me ? " me" : ""}`, tabindex: "0", role: "button", "data-key": p.key,
      "data-also": also.length ? also.join(",") : null, "data-name": norm(`${p.name_ar} ${p.name_en}`), "data-c": c ? "" : null, style: c ? { "--c": c } : null },
      p.ext ? null : h("span", { class: "oc-av" }, avatar(p, 30)),
      h("b", null, nm(p) || "—"), titleOf(p) ? h("span", { class: "oc-t" }, titleOf(p)) : null,
      p.ext ? h("span", { class: "oc-tag" }, t("oc_external")) : null, p.head ? h("span", { class: "oc-tag" }, t("oc_head")) : null);
    // a click focuses on the person's line (up to the top and everyone under them); «Details» opens their card
    b.addEventListener("click", () => setFocus(focusKey === p.key ? null : p.key));
    b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); panel(p); } });
    if (edit) { dragFrom(b, p.key); if (!p.ext) dropOn(b, p.key); }
    return b;
  }
  /** Admin and HR drag any box: a person (staff, manager, the CEO, the Chairman), an external entry, a department. */
  function dragFrom(b, key) {
    b.draggable = FINE; // a mouse or trackpad: the browser's drag and drop; a finger: press and hold (below)
    touchDrag(b, key);
    b.addEventListener("dragstart", (e) => { e.stopPropagation(); dragStart = { key, x: e.clientX, y: e.clientY }; e.dataTransfer.setData("text/plain", key); e.dataTransfer.effectAllowed = "move"; b.classList.add("dragging"); });
    b.addEventListener("dragend", () => b.classList.remove("dragging"));
  }
  /** On a phone or iPad: press and hold a box (about half a second), then drag it with the finger — onto a person or a
   * department as with the mouse, or onto empty space to place it there. A quick swipe still scrolls the chart, and two
   * fingers still zoom. Near the chart's edge it scrolls along. */
  function touchDrag(b, key) {
    let timer = null, start = null, on = false, ghost = null, over = null, edgeT = null, last = null;
    const wrap = () => b.closest(".oc-wrap");
    const targetAt = (x, y) => { const n = document.elementFromPoint(x, y); return n && n.closest(".oc-box[data-key], .oc-dbox[data-key]"); };
    const mark = (n) => { if (over === n) return; over && over.classList.remove("drop"); over = n && n !== b && !n.dataset.key.startsWith("x") ? n : null; over && over.classList.add("drop"); };
    const stop = () => { clearTimeout(timer); timer = null; clearInterval(edgeT); edgeT = null; if (ghost) ghost.remove(); ghost = null; mark(null); b.classList.remove("lift"); on = false; };
    const edge = () => {
      const w = wrap(); if (!w || !last) return; const r = w.getBoundingClientRect(), m = 44, v = 14;
      const dx = last.x < r.left + m ? -v : last.x > r.right - m ? v : 0, dy = last.y < r.top + m ? -v : last.y > r.bottom - m ? v : 0;
      if (dx || dy) { w.scrollLeft += dx; w.scrollTop += dy; start.x -= dx; start.y -= dy; mark(targetAt(last.x, last.y)); }
    };
    b.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) { stop(); return; }
      const t0 = e.touches[0]; start = { x: t0.clientX, y: t0.clientY };
      timer = setTimeout(() => {
        timer = null; on = true; last = { ...start };
        b.classList.add("lift"); if (navigator.vibrate) navigator.vibrate(15);
        ghost = b.cloneNode(true); ghost.classList.add("oc-ghost"); ghost.classList.remove("lift", "hit", "me");
        Object.assign(ghost.style, { left: `${start.x}px`, top: `${start.y}px`, width: `${b.offsetWidth * Math.min(1, zoom)}px`, translate: "" });
        document.body.append(ghost);
        edgeT = setInterval(edge, 40);
      }, 450);
    }, { passive: true });
    b.addEventListener("touchmove", (e) => {
      const t0 = e.touches[0]; if (!t0 || !start) return;
      if (e.touches.length > 1) { stop(); return; }
      if (!on) { if (Math.abs(t0.clientX - start.x) + Math.abs(t0.clientY - start.y) > 10) { clearTimeout(timer); timer = null; } return; } // a scroll
      e.preventDefault();
      last = { x: t0.clientX, y: t0.clientY };
      ghost.style.left = `${last.x}px`; ghost.style.top = `${last.y}px`;
      mark(targetAt(last.x, last.y));
    }, { passive: false });
    b.addEventListener("touchend", (e) => {
      if (!on) { stop(); return; }
      e.preventDefault(); // no tap (the details) after a drag
      const end = last, s0 = start, tgt = over;
      stop();
      const w = wrap(), r = w && w.getBoundingClientRect();
      if (tgt) { dragStart = null; if (tgt.dataset.key !== key) onDrop(key, tgt.dataset.key); }
      else if (r && end.x >= r.left && end.x <= r.right && end.y >= r.top && end.y <= r.bottom && !targetAt(end.x, end.y)) { dragStart = { key, x: s0.x, y: s0.y }; place(key, { clientX: end.x, clientY: end.y }); }
    }, { passive: false });
    b.addEventListener("touchcancel", stop);
    b.addEventListener("contextmenu", (e) => { if (on || timer) e.preventDefault(); });
  }
  function dropOn(target, key) {
    target.addEventListener("dragover", (e) => { e.preventDefault(); target.classList.add("drop"); });
    target.addEventListener("dragleave", () => target.classList.remove("drop"));
    target.addEventListener("drop", (e) => { e.preventDefault(); e.stopPropagation(); target.classList.remove("drop"); dragStart = null; const k = e.dataTransfer.getData("text/plain"); if (/^[exd]\d+$/.test(k)) onDrop(k, key); });
  }
  function deptBox(d, parentKey) {
    M.placed.add("d" + d.id); M.parent.set("d" + d.id, parentKey);
    const leader = M.leaderOf.get(d.id), mem = M.members(d), n = mem.length + (leader ? 1 : 0);
    const mgr = d.approver_employee_id && M.byId.get(d.approver_employee_id);
    const shown = mgr && (leader === mgr || mem.includes(mgr));
    const db = h("div", { class: "oc-dbox", tabindex: "0", role: "button", "aria-expanded": String(!folded.has(d.id)), title: t("oc_fold_hint"), "data-dept": d.id, "data-key": "d" + d.id,
      "data-name": norm(`${d.name_ar} ${d.name_en}`), style: { "--c": deptColour(d.id) } },
      h("b", null, h("span", { class: "oc-fold", "aria-hidden": "true" }), deptName(d)), mgr && !shown ? h("span", null, t("oc_dept_mgr", { name: nm(mgr) })) : null,
      h("span", { class: "oc-n" }, n === 1 ? t("oc_people_1") : t("oc_people_n", { n: num(n) })),
      edit ? h("button", { class: "oc-dedit", type: "button", title: t("edit"), "aria-label": `${t("edit")}: ${deptName(d)}`, onclick: (e) => { e.stopPropagation(); deptForm(d); } }, "✎") : null);
    // a click folds / unfolds what is under the department (the count stays on its box)
    db.addEventListener("click", () => fold(d.id));
    db.addEventListener("keydown", (e) => { if (e.target === db && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); fold(d.id); } });
    if (edit) { dragFrom(db, "d" + d.id); dropOn(db, "d" + d.id); }
    return db;
  }
  const memberList = (d, mem, parentKey = "d" + d.id) => h("div", { class: "oc-members" }, mem.map((p) => personBox({ ...p, head: !p.ext && p.id === d.head_employee_id }, "k-staff", parentKey)));
  /** A department sitting under a person: its box, then its people. */
  function deptBlock(d, parentKey) {
    const db = deptBox(d, parentKey), mem = M.members(d);
    return h("div", { class: "oc-dept", "data-block": "d" + d.id }, db, mem.length ? memberList(d, mem) : null);
  }
  /** One person in the tree; a manager whose department sits in their place comes as that department's box first. */
  function item(p, parentKey, green = false) {
    if (M.placed.has(p.key)) return null;
    const d = !p.top && M.ledBy.get(p.id);
    if (d && !M.placed.has("d" + d.id)) {
      const db = deptBox(d, parentKey);
      return h("div", { class: "oc-node", "data-block": "d" + d.id }, db, h("ul", null, h("li", null, personNode(p, "d" + d.id, true, d))));
    }
    return personNode(p, parentKey, green);
  }
  function personNode(p, parentKey, green, led = null) {
    const b = personBox(p, green || M.branch(p) ? "k-mgr" : "k-staff", parentKey);
    const items = [];
    if (led) { const mem = M.members(led); if (mem.length) items.push(h("li", { class: "oc-li-mem" }, memberList(led, mem, p.key))); }
    for (const d of M.deptsUnder(p)) if (!M.placed.has("d" + d.id)) items.push(h("li", null, deptBlock(d, p.key)));
    // the people right under the Chairman / CEO are managers (green), even before anyone reports to them
    for (const c of M.direct(p)) { const x = item(c, p.key, p.top); if (x) items.push(h("li", null, x)); }
    return h("div", { class: "oc-node", "data-block": p.key }, b, items.length ? h("ul", null, items) : null);
  }
  const legend = () => h("div", { class: "oc-legend" }, h("span", null, h("i"), t("oc_leg_main")), h("span", null, h("i", { class: "also" }), t("oc_leg_also")),
    h("span", null, h("i", { class: "ext" }), t("oc_external")));
  function chart() {
    M = model();
    const roots = M.roots.map((p) => item(p, null)).filter(Boolean);
    const loose = M.all.filter((p) => !M.placed.has(p.key));
    const looseDepts = D.departments.filter((d) => !M.placed.has("d" + d.id));
    return h("div", { class: `oc${compact ? " oc-compact" : ""}` },
      h("div", { class: "oc-brand" }, h("img", { src: "/logo-wordmark.png", alt: "Nama", style: { background: GREEN, padding: "6px 10px", borderRadius: "8px" } }), h("b", null, t("nav_org"))),
      legend(),
      roots.length ? h("ul", { class: "oc-root" }, roots.map((r) => h("li", null, r))) : null,
      edit && (loose.length || looseDepts.length) ? h("div", { class: "oc-loose" }, h("p", null, t("oc_unplaced")),
        looseDepts.map((d) => deptBox(d, null)), loose.map((p) => personBox(p, "k-staff", null))) : null);
  }
  /** The dotted lines: from a box to each person it also reports to (drawn over the chart, in its own coordinates). */
  function drawLinks(oc) {
    oc.querySelectorAll(":scope > svg.oc-links").forEach((x) => x.remove());
    const cards = [...oc.querySelectorAll(".oc-box[data-also]")], moved = [...oc.querySelectorAll(".oc-off[data-off]")];
    if (!cards.length && !moved.length) return;
    const was = oc.style.zoom; oc.style.zoom = "";
    const o = oc.getBoundingClientRect();
    const pos = (n0) => { if (!n0 || !oc.contains(n0)) return null; const r = n0.getBoundingClientRect(); return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height }; };
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "oc-links"); svg.setAttribute("width", oc.scrollWidth); svg.setAttribute("height", oc.scrollHeight);
    for (const c of cards) for (const k of c.dataset.also.split(",")) {
      const m = oc.querySelector(`.oc-box[data-key="${k}"]`), a = pos(c), b = m && pos(m); if (!a || !b) continue;
      let d;
      if (Math.abs(a.y - b.y) < a.h) { // side by side: from the nearer sides
        const ax = a.x < b.x ? a.x + a.w : a.x, bx = a.x < b.x ? b.x : b.x + b.w, ay = a.y + a.h / 2, by = b.y + b.h / 2, mx = (ax + bx) / 2;
        d = `M${ax},${ay} C${mx},${ay} ${mx},${by} ${bx},${by}`;
      } else {
        const below = a.y > b.y, ax = a.x + a.w / 2, ay = below ? a.y : a.y + a.h, bx = b.x + b.w / 2, by = below ? b.y + b.h : b.y, my = (ay + by) / 2;
        d = `M${ax},${ay} C${ax},${my} ${bx},${my} ${bx},${by}`;
      }
      const path = document.createElementNS(NS, "path"); path.setAttribute("d", d);
      svg.append(path);
    }
    // a box placed by hand: a solid line from its manager (or department) to it
    for (const m of moved) {
      const pk = M && M.parent.get(m.dataset.off), top = m.matches(".oc-box, .oc-dbox") ? m : m.querySelector(".oc-box, .oc-dbox");
      const a = pos(top), b = pk && pos(oc.querySelector(`.oc-box[data-key="${pk}"], .oc-dbox[data-key="${pk}"]`)); if (!a || !b) continue;
      const ax = a.x + a.w / 2, bx = b.x + b.w / 2, below = a.y > b.y, ay = below ? a.y : a.y + a.h, by = below ? b.y + b.h : b.y, my = (ay + by) / 2;
      const path = document.createElementNS(NS, "path"); path.setAttribute("class", "main"); path.setAttribute("d", `M${bx},${by} C${bx},${my} ${ax},${my} ${ax},${ay}`);
      svg.append(path);
    }
    oc.prepend(svg);
    oc.style.zoom = was;
  }
  /** Boxes placed by hand, everything under them with them. A position is kept from the corner of the box it sits under
   * ({ p, x, y }), so it follows that box when the tree changes; [dx, dy] is the older form (an offset from its place in the
   * tree). A box now under another box goes back to its place in the tree. */
  const layoutNode = (oc, k) => oc.querySelector(`[data-block="${k}"]`) || oc.querySelector(`.oc-box[data-key="${k}"], .oc-dbox[data-key="${k}"]`);
  const topBox = (n) => (n.matches(".oc-box, .oc-dbox") ? n : n.querySelector(".oc-box, .oc-dbox"));
  const boxOf = (oc, k) => (k ? oc.querySelector(`.oc-box[data-key="${k}"], .oc-dbox[data-key="${k}"]`) : null);
  const depth = (k) => { let n = 0; for (let p = M.parent.get(k); p && n < 99; p = M.parent.get(p)) n++; return n; };
  function placeAll(oc, L) {
    oc.querySelectorAll(".oc-off").forEach((n) => { n.style.translate = ""; n.classList.remove("oc-off"); delete n.dataset.off; });
    oc.querySelectorAll(".oc-off-li").forEach((li) => li.classList.remove("oc-off-li"));
    const was = oc.style.zoom; oc.style.zoom = "";
    const o = oc.getBoundingClientRect(), rect = (n) => { const r = n.getBoundingClientRect(); return { x: r.left - o.left, y: r.top - o.top }; };
    const conv = {}, stale = [];
    for (const k of Object.keys(L).filter((k) => layoutNode(oc, k)).sort((a, b) => depth(a) - depth(b))) { // the boxes above first
      const v = L[k], n = layoutNode(oc, k), top = topBox(n); if (!top) continue;
      const pk = M.parent.get(k) ?? null, pn = boxOf(oc, pk), base = pn ? rect(pn) : { x: 0, y: 0 }, cur = rect(top);
      let tx, ty;
      if (Array.isArray(v)) { [tx, ty] = v; conv[k] = { p: pk, x: Math.round(cur.x + tx - base.x), y: Math.round(cur.y + ty - base.y) }; }
      else if ((v.p ?? null) !== pk) { stale.push(k); continue; } // now under another box: back in the tree
      else { tx = base.x + v.x - cur.x; ty = base.y + v.y - cur.y; }
      n.style.translate = `${tx}px ${ty}px`; n.classList.add("oc-off"); n.dataset.off = k;
      if (n.parentElement && n.parentElement.tagName === "LI") n.parentElement.classList.add("oc-off-li"); // its tree line is drawn to where it is
    }
    oc.style.zoom = was;
    return { conv, stale };
  }
  /** Does a box placed by hand (or anything under it) cover another box? */
  function overlaps(oc, k) {
    const n = oc.querySelector(`[data-off="${k}"]`); if (!n) return false;
    const all = [...oc.querySelectorAll(".oc-box, .oc-dbox")], mine = all.filter((b) => n.contains(b)), rest = all.filter((b) => !n.contains(b));
    const R = (b) => b.getBoundingClientRect(), hit = (a, b) => a.left < b.right - 2 && b.left < a.right - 2 && a.top < b.bottom - 2 && b.top < a.bottom - 2;
    const others = rest.map(R);
    return mine.some((b) => { const a = R(b); return others.some((o) => hit(a, o)); });
  }
  /** On every drawing: place the boxes, and send any box that would cover another back to its automatic place (saved for
   * the live chart by those who work on it; everyone is shown it there). */
  async function settleLayout(oc) {
    // folded departments or the compact view change the boxes' places: shown as they are, nothing is put back or saved
    if (folded.size || compact) { placeAll(oc, D.layout || {}); return; }
    const L = { ...(D.layout || {}) }, dropped = [];
    let conv = {};
    for (let i = 0, max = Object.keys(L).length + 1; i <= max; i++) { // (once more after the last box goes back)
      const r = placeAll(oc, L); conv = r.conv;
      for (const k of r.stale) { delete L[k]; dropped.push(k); }
      const bad = Object.keys(L).sort((a, b) => depth(b) - depth(a)).find((k) => overlaps(oc, k));
      if (!bad) break;
      delete L[bad]; dropped.push(bad);
    }
    if (!dropped.length && !Object.keys(conv).length) return;
    D.layout = L;
    const names = dropped.map(keyName).filter(Boolean);
    const mayFix = mode === "live" && (D.canEdit || D.canDraft);
    if (names.length && mayFix) layoutBar.replaceChildren(h("div", { class: "card oc-done", role: "status" }, names.map((n) => h("div", null, "↺ ", t("oc_back_auto", { name: n })))));
    if (!mayFix) return;
    for (const k of dropped) delete conv[k];
    try { const r = await api.post("/api/org-chart/layout/fix", { drop: dropped, convert: conv }); if (mode === "live") D.layout = r.layout; }
    catch { /* shown in its automatic place all the same; tried again on the next drawing */ }
  }
  /** Dropped on empty space: the box stays where it was dropped (who reports to whom doesn't change). */
  async function place(key, e) {
    const s0 = dragStart; dragStart = null;
    if (!s0 || s0.key !== key) return;
    const dx = (e.clientX - s0.x) / zoom, dy = (e.clientY - s0.y) / zoom;
    if (Math.abs(dx) + Math.abs(dy) < 8) return;
    const oc = box.querySelector(".oc"), n = oc && layoutNode(oc, key), top = n && topBox(n); if (!top) return;
    // the new place, from the corner of the box it sits under (so it follows that box when the tree changes)
    const pk = M.parent.get(key) ?? null, pn = boxOf(oc, pk);
    const was = oc.style.zoom; oc.style.zoom = "";
    const r = top.getBoundingClientRect(), b = (pn || oc).getBoundingClientRect();
    oc.style.zoom = was;
    const old = (D.layout || {})[key] || null, at = { p: pk, x: Math.round(r.left - b.left + dx), y: Math.round(r.top - b.top + dy) };
    await commit([{ op: "pos", key, at }], [{ op: "pos", key, at: old }], t("oc_placed", { name: keyName(key) }));
  }
  function draw() {
    layoutBar.replaceChildren();
    const wrap = h("div", { class: "oc-wrap" }, chart());
    if (edit) {
      wrap.addEventListener("dragover", (e) => { if (dragStart) e.preventDefault(); });
      wrap.addEventListener("drop", (e) => { e.preventDefault(); const k = e.dataTransfer.getData("text/plain"); if (/^[exd]\d+$/.test(k)) place(k, e); });
    }
    const extras = [];
    if (edit && D.seed && D.seed.missing && D.seed.missing.length) extras.push(h("section", { class: "card", style: { borderInlineStart: `4px solid ${GOLD}` } },
      h("h2", null, t("oc_seed_title")), h("p", { class: "sub" }, t("oc_seed_hint")),
      h("ul", null, D.seed.missing.map((m) => h("li", null, (getLang() === "ar" && m.name_ar) || m.name, " — ", m.reason === "not_found" ? t("oc_not_found") : t("oc_more_than_one", { n: num(m.count) })))),
      h("div", { class: "row end" }, h("button", { class: "btn small", type: "button", onclick: async () => { await api.del("/api/org-chart/seed-report"); await reload(); } }, t("oc_dismiss")))));
    if (edit && D.hidden && D.hidden.length) extras.push(h("section", { class: "card" }, h("h2", null, t("oc_hidden")),
      h("div", { class: "row", style: { flexWrap: "wrap", gap: "6px" } }, D.hidden.map((x) => h("span", { class: "chip" }, nm(x), " ",
        h("button", { class: "btn small", type: "button", onclick: () => commit([{ op: "person", id: x.id, body: { chart_hidden: false } }], [{ op: "person", id: x.id, body: { chart_hidden: true } }], `${nm(x)} · ${t("oc_l_put_back")}`) }, t("oc_put_back")))))));
    box.className = full ? "oc-full" : "oc-page";
    // a small map of the whole chart sits in its corner (the zoom is on the tools line; in full screen on the top bar)
    const mini = h("canvas", { class: "oc-mini", "aria-hidden": "true" });
    const stage = h("div", { class: "oc-stage" }, wrap, mini);
    box.replaceChildren(...(full ? [fsBar(), stage] : [stage, ...extras])); // the notes for the editors under the chart
    applyFolds(wrap);
    applyZoom();
    navigate(wrap);
    miniMap(wrap, mini);
    const oc = wrap.querySelector(".oc");
    const links = (n = 0) => { if (oc.isConnected && oc.offsetWidth) { settleLayout(oc).finally(() => { if (oc.isConnected) { drawLinks(oc); paintFocus(); mini.redo(); } }); drawLinks(oc); } else if (n < 40) requestAnimationFrame(() => links(n + 1)); };
    links();
    refreshUndo();
    sizeWrap(); requestAnimationFrame(sizeWrap); // (once the page is on screen)
    if (full) return;
    // a kept view: the same zoom and place as before; else the whole chart fitted to the screen
    const v = viewKept && readView();
    if (v) { requestAnimationFrame(() => { wrap.scrollLeft = v.x; wrap.scrollTop = v.y; }); return; }
    if (!fitted) { fitted = true; requestAnimationFrame(() => fitView(true)); return; }
    requestAnimationFrame(() => { wrap.scrollLeft = getLang() === "ar" ? -(wrap.scrollWidth - wrap.clientWidth) / 2 : (wrap.scrollWidth - wrap.clientWidth) / 2; });
  }
  let fitted = false;
  /** The chart takes the rest of the screen's height (and the page's full width). */
  function sizeWrap() {
    const wrap = wrapEl(); if (!wrap || full) return;
    const top = wrap.getBoundingClientRect().top;
    wrap.style.height = `${Math.max(320, Math.floor(innerHeight - top - (innerWidth < 900 ? 76 : 14)))}px`;
  }

  // ---------------------------------------------------------------- the view: colours, folding, focus, compact
  const PALETTE = ["#2C7A6B", "#B08A3E", "#3A6EA5", "#A0523D", "#6B5AA6", "#4F8A3A", "#B5487A", "#2F8FA8", "#8A6D1F", "#5D6B7A", "#C0632B", "#3F7F5F"];
  const deptOrder = () => [...D.departments].sort((a, b) => a.id - b.id).map((d) => d.id);
  const deptColour = (id) => { const i = id ? deptOrder().indexOf(Number(id)) : -1; return i < 0 ? null : PALETTE[i % PALETTE.length]; };
  function applyFolds(root = box) {
    root.querySelectorAll("[data-block^=d]").forEach((n) => n.classList.toggle("oc-folded", folded.has(Number(n.dataset.block.slice(1)))));
    root.querySelectorAll(".oc-dbox[data-dept]").forEach((b) => b.setAttribute("aria-expanded", String(!folded.has(Number(b.dataset.dept)))));
  }
  /** After folding or a view change: the boxes' places, the dotted lines and the map follow. */
  function relayout() {
    const oc = box.querySelector(".oc"); if (!oc) return;
    if (folded.size || compact) placeAll(oc, D.layout || {}); else settleLayout(oc);
    drawLinks(oc); paintFocus();
    box.querySelector(".oc-mini")?.redo();
  }
  function fold(id) {
    if (folded.has(id)) folded.delete(id); else folded.add(id);
    writePrefs({ folded: [...folded] }); applyFolds(); relayout();
  }
  function foldAll(on) {
    folded.clear(); if (on) for (const d of D.departments) folded.add(d.id);
    writePrefs({ folded: [...folded] }); applyFolds(); relayout();
  }
  function paintView() { const oc = box.querySelector(".oc"); if (oc) oc.classList.toggle("oc-compact", compact); paintViewBtn(); relayout(); }
  /** Focus: the person's line up to the top, and everyone under them; the rest fades. */
  function setFocus(key) { focusKey = key; paintFocus(); }
  function paintFocus() {
    const oc = box.querySelector(".oc"); if (!oc) return;
    oc.querySelectorAll(".oc-on").forEach((n) => n.classList.remove("oc-on"));
    const p = focusKey && M && M.byKey.get(focusKey);
    oc.classList.toggle("oc-focus", !!p);
    if (!p) { focusBar.replaceChildren(); sizeWrap(); return; }
    const mark = (k) => oc.querySelectorAll(`.oc-box[data-key="${k}"], .oc-dbox[data-key="${k}"]`).forEach((n) => n.classList.add("oc-on"));
    mark(focusKey);
    for (let k = M.parent.get(focusKey), i = 0; k && i < 99; k = M.parent.get(k), i++) mark(k);
    oc.querySelector(`[data-block="${focusKey}"]`)?.querySelectorAll(".oc-box, .oc-dbox").forEach((n) => n.classList.add("oc-on"));
    focusBar.replaceChildren(h("div", { class: "oc-focusbar", role: "status" }, h("span", null, "◎ ", t("oc_focus_on", { name: nm(p) })),
      h("button", { class: "btn small primary", type: "button", onclick: () => panel(p) }, t("oc_details")),
      h("button", { class: "btn small", type: "button", onclick: () => setFocus(null) }, "✕ ", t("oc_focus_clear"))));
    sizeWrap();
  }
  /** The map: every box as a small block, the part on screen as a frame; a tap or a drag on it moves the view there. */
  function miniMap(wrap, cv) {
    let rects = [], W = 1, H = 1;
    const measure = () => {
      const oc = wrap.querySelector(".oc"); if (!oc) return;
      const o = oc.getBoundingClientRect(); W = o.width / zoom || 1; H = o.height / zoom || 1;
      rects = [...oc.querySelectorAll(".oc-box, .oc-dbox")].filter((b) => b.offsetParent).map((b) => {
        const r = b.getBoundingClientRect();
        return { x: (r.left - o.left) / zoom, y: (r.top - o.top) / zoom, w: r.width / zoom, h: r.height / zoom, c: b.matches(".k-top, .k-mgr") ? GREEN : b.matches(".oc-dbox") ? GOLD : "#9fb3ad", on: b.classList.contains("oc-on") || b.classList.contains("hit") };
      });
    };
    const paint = () => {
      const oc = wrap.querySelector(".oc"); if (!oc || !cv.isConnected) return;
      const cw = innerWidth < 640 ? 112 : 168, s = Math.min(cw / W, (cw * 0.65) / H), ch = Math.max(24, Math.round(H * s));
      const dpr = devicePixelRatio || 1;
      cv.width = cw * dpr; cv.height = ch * dpr; cv.style.width = `${cw}px`; cv.style.height = `${ch}px`;
      const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, cw, ch);
      const ox = (cw - W * s) / 2;
      for (const r of rects) { g.fillStyle = r.on ? "#2C5C8A" : r.c; g.fillRect(ox + r.x * s, r.y * s, Math.max(1.5, r.w * s), Math.max(1.5, r.h * s)); }
      const o = oc.getBoundingClientRect(), w = wrap.getBoundingClientRect();
      g.strokeStyle = "#B42318"; g.lineWidth = 1.5;
      g.strokeRect(ox + ((w.left - o.left) / zoom) * s, ((w.top - o.top) / zoom) * s, (wrap.clientWidth / zoom) * s, (wrap.clientHeight / zoom) * s);
      cv.hidden = wrap.scrollWidth <= wrap.clientWidth + 2 && wrap.scrollHeight <= wrap.clientHeight + 2; // all of it on screen: no map
      cv._s = s; cv._ox = ox;
    };
    let raf = 0;
    const later = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); };
    cv.redo = () => { measure(); paint(); };
    cv.paint = later;
    wrap.addEventListener("scroll", later, { passive: true });
    const go = (e) => {
      const oc = wrap.querySelector(".oc"); if (!oc || !cv._s) return;
      const c = cv.getBoundingClientRect(), px = (e.clientX - c.left - cv._ox) / cv._s, py = (e.clientY - c.top) / cv._s;
      const o = oc.getBoundingClientRect(), w = wrap.getBoundingClientRect();
      wrap.scrollLeft += o.left + px * zoom - (w.left + wrap.clientWidth / 2); wrap.scrollTop += o.top + py * zoom - (w.top + wrap.clientHeight / 2);
    };
    let down = false;
    cv.addEventListener("pointerdown", (e) => { down = true; cv.setPointerCapture(e.pointerId); go(e); e.preventDefault(); });
    cv.addEventListener("pointermove", (e) => { if (down) go(e); });
    cv.addEventListener("pointerup", () => { down = false; keepView(); });
    requestAnimationFrame(() => cv.redo());
  }
  function applyZoom() {
    const oc = box.querySelector(".oc"); if (!oc) return;
    oc.style.zoom = zoom === 1 ? "" : String(zoom);
    el.querySelectorAll(".oc-z").forEach((z) => { z.textContent = `${Math.round(zoom * 100)}%`; });
    box.querySelector(".oc-mini")?.paint?.();
  }
  /** The zoom at which the whole chart fits: the window in full screen, the page's width otherwise (never above 100%). */
  function fitZoom() {
    const wrap = box.querySelector(".oc-wrap"), oc = box.querySelector(".oc"); if (!wrap || !oc) return 1;
    const was = oc.style.zoom; oc.style.zoom = "";
    const w = oc.scrollWidth, ht = oc.scrollHeight; oc.style.zoom = was;
    return Math.max(0.15, Math.min(1, (wrap.clientWidth - 28) / w, (wrap.clientHeight - 44) / ht));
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
  const setZoom = (z) => { zoom = Math.min(2, Math.max(0.15, Math.round(z * 100) / 100)); applyZoom(); };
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
  /** "Fit to screen": the whole chart, centred; the kept place is forgotten (opening fitted keeps nothing). */
  function fitView(opening = false) {
    if (!opening) writePrefs({ z: undefined, x: undefined, y: undefined });
    viewKept = false; setZoom(fitZoom());
    const wrap = wrapEl(); if (!wrap) return;
    requestAnimationFrame(() => { wrap.scrollTop = 0; wrap.scrollLeft = getLang() === "ar" ? -(wrap.scrollWidth - wrap.clientWidth) / 2 : (wrap.scrollWidth - wrap.clientWidth) / 2; });
  }
  let keepT = null;
  function keepView() {
    clearTimeout(keepT);
    keepT = setTimeout(() => { const wrap = wrapEl(); if (!wrap || full) return; viewKept = true; writePrefs({ z: zoom, x: wrap.scrollLeft, y: wrap.scrollTop }); }, 150);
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
    const inDraft = mode === "draft" && cur, n = inDraft ? cur.ops.length : 0;
    return h("div", { class: "oc-fsbar" }, h("b", null, t("nav_org")),
      inDraft ? h("span", { class: "oc-badge" }, "✎ ", cur.name, " · ", n === 1 ? t("oc_draft_count_1") : t("oc_draft_count_n", { n: num(n) })) : null,
      q, zoomCtl(),
      edit ? h("button", { class: "btn small", type: "button", "data-undo": "1", disabled: inDraft ? !draftSteps.length : !undos.length, onclick: () => doUndo() }, "↶ ", t("oc_undo")) : null,
      inDraft && n ? h("button", { class: "btn small", type: "button", onclick: () => { setFull(false); review(); } }, "🔍 ", t("oc_review")) : null,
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
    box.querySelectorAll(".hit").forEach((b) => b.classList.remove("hit"));
    const n = norm(q).trim(); if (!n) return;
    const hit = [...box.querySelectorAll(".oc-box[data-name], .oc-dbox[data-name]")].find((b) => b.dataset.name.includes(n));
    if (!hit) { if (jump) toast(t("oc_none_found"), "bad"); return; }
    // a person in a folded department: unfold it first; then zoom to them (at least 100%) and centre them
    const blk = hit.closest(".oc-folded"); if (blk) { fold(Number(blk.dataset.block.slice(1))); }
    hit.classList.add("hit");
    if (zoom < 1) zoomAt(1);
    requestAnimationFrame(() => { hit.scrollIntoView({ block: "center", inline: "center", behavior: jump ? "smooth" : "auto" }); box.querySelector(".oc-mini")?.redo(); });
  }

  // ---------------------------------------------------------------- moving (drag and drop)
  const person = (id) => D.people.find((p) => p.id === id);
  const raw = (k) => (k[0] === "e" ? person(Number(k.slice(1))) : k[0] === "x" ? D.externals.find((x) => x.id === Number(k.slice(1))) : D.departments.find((d) => d.id === Number(k.slice(1))));
  /** The person a drop on a department puts things under: the department's own manager (or where it sits). */
  const bossOf = (d) => (M.leaderOf.get(d.id) || {}).id || d.approver_employee_id || d.parent_employee_id || d.head_employee_id || null;
  /** A person's place as it is now — what Undo puts back. */
  const placeNow = (p) => ({ department_id: p.department_id ?? null, manager_employee_id: p.manager_employee_id ?? null, also: [...(p.also || [])] });
  /** Work out the change for dropping `src` on `dst` (keys: e12 a person, x3 an external entry, d5 a department). */
  function plan(src, dst) {
    if (src === dst) return null;
    const S = raw(src), T = raw(dst); if (!S || !T) return null;
    const toDept = dst[0] === "d";
    const target = toDept ? null : T;
    const tid = toDept ? bossOf(T) : T.id;
    if (src[0] === "e" || (src[0] === "d" && M.leaderOf.get(S.id))) {
      // a person — or a department drawn in its manager's place, which moves with that manager
      const p = src[0] === "e" ? S : person(M.leaderOf.get(S.id).id);
      if (!p) return null;
      const keepDept = src[0] === "d" || M.branch(M.byKey.get("e" + p.id) || p);
      let op;
      if (toDept && !keepDept) op = { op: "move", employee_id: p.id, department_id: T.id };
      else {
        if (!tid || tid === p.id) return null;
        const body = { manager_employee_id: tid };
        const q = target || person(tid);
        if (toDept && keepDept) { /* a manager keeps their department; they go under the department's manager */ }
        else if (!keepDept && q && !q.top && q.department_id && q.department_id !== p.department_id) body.department_id = q.department_id;
        if ((p.also || []).includes(tid)) body.also = p.also.filter((m) => m !== tid);
        op = { op: "person", id: p.id, body };
      }
      return { ops: [op], back: [{ op: "person", id: p.id, body: placeNow(p) }] };
    }
    if (src[0] === "x") {
      const x = S;
      const body = toDept ? { department_id: T.id } : { department_id: null };
      const main = toDept ? (bossOf(T) || x.reports_to[0]) : T.id;
      if (main) body.reports_to = [main, ...x.reports_to.slice(1).filter((m) => m !== main)];
      return { ops: [{ op: "ext_update", id: x.id, body }], back: [{ op: "ext_update", id: x.id, body: { department_id: x.department_id ?? null, reports_to: [...x.reports_to] } }] };
    }
    // a department box: it goes under the person (or the department's manager), and its people who reported to the
    // person it sat under now report to the new one — they move with it, and their approvals follow
    if (!tid || tid === S.parent_employee_id) return null;
    const ops = [{ op: "dept_update", id: S.id, body: { parent_employee_id: tid } }], back = [{ op: "dept_update", id: S.id, body: { parent_employee_id: S.parent_employee_id ?? null } }];
    const old = S.parent_employee_id;
    if (old) {
      for (const m of D.people) if (m.department_id === S.id && m.manager_employee_id === old && m.id !== tid) {
        ops.push({ op: "person", id: m.id, body: { manager_employee_id: tid } }); back.push({ op: "person", id: m.id, body: placeNow(m) });
      }
      for (const x of D.externals) if (x.department_id === S.id && x.reports_to[0] === old) {
        ops.push({ op: "ext_update", id: x.id, body: { reports_to: [tid, ...x.reports_to.slice(1).filter((m) => m !== tid)] } }); back.push({ op: "ext_update", id: x.id, body: { reports_to: [...x.reports_to] } });
      }
    }
    return { ops, back };
  }
  async function onDrop(src, dst) {
    if (src === dst) return;
    const name = keyName(src), to = keyName(dst);
    // no loops: nothing goes under someone who is under it
    const below = under(src);
    const srcLeader = src[0] === "d" && M.leaderOf.get(Number(src.slice(1)));
    if (below.has(dst) || (srcLeader && (dst === "e" + srcLeader.id))) { toast(t("oc_loop", { name, to }), "bad"); return; }
    const pl = plan(src, dst); if (!pl) return;
    const off = (D.layout || {})[src];
    if (off) { pl.ops.push({ op: "pos", key: src, at: null }); pl.back.push({ op: "pos", key: src, at: off }); } // back into the tree
    const n = [...below].filter((k) => k[0] !== "d").length;
    const q = n ? t("oc_move_qn", { name, to, n: num(n) }) : t("oc_move_q0", { name, to });
    if (mode !== "draft" && !(await confirm(q, { okText: t("oc_move_ok") }))) return;
    await commit(pl.ops, pl.back, t("oc_moved", { name, to }));
  }
  /** "Move to" a department from the details panel (phones). */
  const moveTo = (p, d) => onDrop(p.key || "e" + p.id, "d" + d.id);

  // ---------------------------------------------------------------- panels
  const peopleOpts = (except) => [["", "—"], ...D.people.filter((x) => x.id !== except).sort((a, b) => nm(a).localeCompare(nm(b))).map((x) => [x.id, nm(x)])];
  const deptOpts = () => [["", t("oc_no_dept")], ...D.departments.map((d) => [d.id, deptName(d)])];
  const val = (s) => (s.value ? Number(s.value) : null);
  function dialog(title, ...body) {
    const dlg = h("dialog", { class: "dialog" }, h("div", { class: "viewer-head" }, h("b", { style: { flex: "1" } }, title), h("button", { class: "btn small", type: "button", "aria-label": t("close"), onclick: () => dlg.close() }, "✕")), ...body);
    dlg.addEventListener("close", () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
    return dlg;
  }
  function panel(p) {
    if (p.ext) return extPanel(p);
    const d = D.departments.find((x) => x.id === p.department_id);
    const nameOf = (id) => { const x = person(id); return x ? nm(x) : ""; };
    const line = (k, v) => (v ? h("div", { class: "row", style: { gap: "8px", justifyContent: "space-between" } }, h("span", { class: "muted" }, t(k)), h("b", null, v)) : null);
    const moveSel = select("move", [["", "—"], ...D.departments.map((x) => [x.id, deptName(x)])], "");
    const dlg = dialog(nm(p),
      h("div", { class: "row", style: { gap: "12px", alignItems: "center", margin: "8px 0" } }, avatar(p, 64), h("div", null, h("b", null, nm(p)), h("div", { class: "muted" }, titleOf(p)))),
      h("div", { style: { display: "grid", gap: "6px" } }, line("oc_department", deptName(d)), line("oc_main_mgr", nameOf(p.manager_employee_id)),
        line("oc_also", (p.also || []).map(nameOf).filter(Boolean).join(" · ")), line("oc_empno", p.emp_no)),
      h("div", { class: "row end", style: { marginTop: "12px", flexWrap: "wrap", gap: "8px" } },
        p.open ? h("a", { class: "btn", href: `#/staff/${p.id}`, onclick: () => dlg.close() }, t("oc_open_profile")) : null,
        edit && !p.top ? h("button", { class: "btn danger", type: "button", onclick: async () => {
          if (!(await confirm(t("oc_remove_q", { name: nm(p) }), { danger: true, okText: t("oc_remove") }))) return;
          dlg.close(); commit([{ op: "person", id: p.id, body: { chart_hidden: true } }], [{ op: "person", id: p.id, body: { chart_hidden: false } }], `${nm(p)} · ${t("oc_l_removed_chart")}`);
        } }, t("oc_remove")) : null,
        edit ? h("button", { class: "btn primary", type: "button", onclick: () => { dlg.close(); personForm(p); } }, t("edit")) : null),
      edit && !p.top ? h("div", { class: "row", style: { marginTop: "10px", gap: "8px" } }, h("span", null, t("oc_move_to")), moveSel,
        h("button", { class: "btn small primary", type: "button", onclick: () => { const dd = D.departments.find((x) => x.id === Number(moveSel.value)); if (!dd) return; dlg.close(); moveTo(p, dd); } }, "✓")) : null);
  }
  /** Edit a person on the chart: name, job title, department, main manager (approvals) and second manager (dotted line). */
  async function personForm(p) {
    let jobs;
    try { jobs = (await jobTitles()).items; } catch (e) { toast(errText(e), "bad"); return; }
    const ins = { name_ar: h("input", { name: "name_ar", value: p.name_ar || "" }), name_en: h("input", { name: "name_en", dir: "ltr", value: p.name_en || "" }) };
    const dept = select("department_id", deptOpts(), p.department_id ?? "");
    // the job title from the list, filtered by the department (no free typing)
    const jobF = jobPicker(jobs, { dept, cur: p, label: t("oc_job") }), jobSel = jobF.querySelector("select");
    const mgr = select("manager_employee_id", peopleOpts(p.id), p.manager_employee_id ?? "");
    const also = select("also", peopleOpts(p.id), (p.also || [])[0] ?? "");
    const dlg = dialog(nm(p), h("form", { onsubmit: async (e) => {
      e.preventDefault();
      const main = val(mgr), second = val(also);
      // an old free text not yet matched stays until a title is chosen
      const job = jobSel.value ? { job_id: Number(jobSel.value) } : p.job_id ? { job_id: null } : {};
      const body = { name_ar: ins.name_ar.value, name_en: ins.name_en.value, ...job, department_id: val(dept), manager_employee_id: main,
        also: [second, ...(p.also || []).slice(1)].filter((x) => x && x !== main) };
      const back = { name_ar: p.name_ar || "", name_en: p.name_en || "", ...(p.job_id ? { job_id: p.job_id } : { job_title: p.job_title || "" }), ...placeNow(p) };
      if (await commit([{ op: "person", id: p.id, body }], [{ op: "person", id: p.id, body: back }], t("oc_edited", { name: nm(p) }))) dlg.close();
    } }, field(t("oc_name_ar"), ins.name_ar), field(t("oc_name_en"), ins.name_en), field(t("oc_department"), dept), jobF,
      field(t("oc_main_mgr"), mgr), field(t("oc_also"), also),
      h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary" }, t("save")))));
  }
  function deptForm(d = null) {
    const ceo = D.people.find((p) => p.top && p.role !== "chairman") || D.people.find((p) => p.top);
    const ar = h("input", { name: "name_ar", value: d ? d.name_ar : "" }), en = h("input", { name: "name_en", dir: "ltr", value: d ? d.name_en : "" });
    const parent = select("parent_employee_id", peopleOpts(), d ? d.parent_employee_id ?? "" : ceo ? ceo.id : "");
    const head = select("head_employee_id", peopleOpts(), d ? d.head_employee_id ?? "" : "");
    const mgr = select("approver_employee_id", peopleOpts(), d ? d.approver_employee_id ?? "" : "");
    const team = h("input", { type: "checkbox", name: "head_team", checked: !d || d.head_team !== 0, style: { width: "20px", height: "20px", minHeight: "0", flex: "none" } });
    const body = () => ({ name_ar: ar.value, name_en: en.value, parent_employee_id: val(parent), head_employee_id: val(head), approver_employee_id: val(mgr), head_team: team.checked });
    const dlg = dialog(d ? deptName(d) : t("oc_add_dept"), h("form", { onsubmit: async (e) => {
      e.preventDefault();
      const b = body();
      const ok = d
        ? await commit([{ op: "dept_update", id: d.id, body: b }], [{ op: "dept_update", id: d.id, body: Object.fromEntries(Object.keys(b).map((k) => [k, k === "head_team" ? d.head_team !== 0 : d[k] ?? (k.startsWith("name") ? "" : null)])) }], t("oc_edited", { name: b.name_en && getLang() !== "ar" ? b.name_en : b.name_ar || b.name_en }))
        : await commit([{ op: "dept_create", tmp: "n1", body: b }], (r) => (r.tmp && r.tmp.n1 ? [{ op: "dept_remove", id: r.tmp.n1 }] : []), t("oc_added", { name: b.name_en && getLang() !== "ar" ? b.name_en : b.name_ar || b.name_en }));
      if (ok) dlg.close();
    } }, field(t("oc_name_ar"), ar), field(t("oc_name_en"), en), field(t("oc_parent"), parent), field(t("dept_manager"), mgr, { hint: t("dept_manager_hint") }), field(t("oc_head_f"), head),
      h("label", { class: "row", style: { gap: "8px", alignItems: "center" } }, team, t("dept_head_team")),
      h("div", { class: "row end", style: { flexWrap: "wrap" } },
        d ? h("button", { class: "btn danger", type: "button", onclick: async () => {
          if (!(await confirm(t("oc_remove_dept_q", { name: deptName(d) }), { danger: true }))) return;
          if (await commit([{ op: "dept_remove", id: d.id }], [{ op: "dept_update", id: d.id, body: { active: true } }], `${deptName(d)} · ${t("oc_l_removed")}`)) dlg.close();
        } }, t("oc_remove")) : null,
        h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary" }, t("save")))));
    setTimeout(() => (d ? (getLang() === "ar" ? ar : en) : ar).focus(), 30);
  }
  function extPanel(x) {
    const line = (k, v) => (v ? h("div", { class: "row", style: { gap: "8px", justifyContent: "space-between" } }, h("span", { class: "muted" }, t(k)), h("b", null, v)) : null);
    const nameOf = (id) => { const p = person(id); return p ? nm(p) : ""; };
    const dlg = dialog(nm(x), h("p", null, h("span", { class: "oc-tag" }, t("oc_external"))), line("oc_job", titleOf(x)),
      line("oc_main_mgr", nameOf(x.reports_to[0])), line("oc_also", x.reports_to.slice(1).map(nameOf).filter(Boolean).join(" · ")),
      edit ? h("div", { class: "row end", style: { marginTop: "12px" } }, h("button", { class: "btn primary", type: "button", onclick: () => { dlg.close(); extForm(D.externals.find((e) => e.id === x.id) || x); } }, t("edit"))) : null);
  }
  function extForm(x = null) {
    const ins = Object.fromEntries(["name_ar", "name_en", "title_ar", "title_en"].map((k) => [k, h("input", { name: k, dir: k.endsWith("_en") ? "ltr" : null, value: x ? x[k] : "" })]));
    const dept = select("department_id", deptOpts(), x ? x.department_id ?? "" : "");
    const to = x ? x.reports_to : [];
    const mgr = select("reports_to", peopleOpts(), to[0] ?? ""), also = select("also", peopleOpts(), to[1] ?? "");
    const body = () => ({ ...Object.fromEntries(Object.entries(ins).map(([k, i]) => [k, i.value])), department_id: val(dept),
      reports_to: [...new Set([val(mgr), val(also), ...to.slice(2)].filter(Boolean))] });
    const dlg = dialog(x ? nm(x) : t("oc_add_ext"), h("form", { onsubmit: async (e) => {
      e.preventDefault();
      const b = body(), label = b.name_en && getLang() !== "ar" ? b.name_en : b.name_ar || b.name_en;
      const ok = x
        ? await commit([{ op: "ext_update", id: x.id, body: b }], [{ op: "ext_update", id: x.id, body: { name_ar: x.name_ar, name_en: x.name_en, title_ar: x.title_ar, title_en: x.title_en, department_id: x.department_id ?? null, reports_to: [...x.reports_to] } }], t("oc_edited", { name: label }))
        : await commit([{ op: "ext_create", tmp: "n1", body: b }], (r) => (r.tmp && r.tmp.n1 ? [{ op: "ext_remove", id: r.tmp.n1 }] : []), t("oc_added", { name: label }));
      if (ok) dlg.close();
    } }, field(t("oc_name_ar"), ins.name_ar), field(t("oc_name_en"), ins.name_en), field(t("oc_title_ar"), ins.title_ar), field(t("oc_title_en"), ins.title_en),
      field(t("oc_department"), dept), field(t("oc_main_mgr"), mgr), field(t("oc_also"), also),
      h("div", { class: "row end", style: { flexWrap: "wrap" } },
        x ? h("button", { class: "btn danger", type: "button", onclick: async () => {
          if (!(await confirm(t("oc_remove_q", { name: nm(x) }), { danger: true, okText: t("oc_remove") }))) return;
          if (await commit([{ op: "ext_remove", id: x.id }], [{ op: "ext_update", id: x.id, body: { active: true } }], `${nm(x)} · ${t("oc_l_removed")}`)) dlg.close();
        } }, t("oc_remove")) : null,
        h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary" }, t("save")))));
  }

  // ---------------------------------------------------------------- PDF (A3 landscape): always the whole chart (or one
  // department's part), never just what is on the screen, with the legend and the dotted lines; always light
  function exportPdf() {
    const shown = D.departments.filter((d) => box.querySelector(`[data-block="d${d.id}"]`));
    const scope = select("scope", [["", t("oc_pdf_all")], ...shown.map((d) => [d.id, deptName(d)])], "");
    const dlg = dialog(t("oc_export"), field(t("oc_pdf_scope"), scope),
      h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")),
        h("button", { class: "btn primary", type: "button", onclick: () => { const id = val(scope); dlg.close(); pdfFor(id); } }, "📄 ", t("oc_export"))));
  }
  function pdfFor(deptId) {
    const PW = 1587, PH = 1123;
    const d = deptId && D.departments.find((x) => x.id === deptId);
    const isDraft = mode === "draft" && !!cur, draftName = cur ? cur.name : "";
    const make = async (onStep) => {
      const logo = await logoData();
      const src = box.querySelector(".oc");
      let oc;
      if (d) {
        const part = src.querySelector(`[data-block="d${d.id}"]`).cloneNode(true);
        part.classList.remove("oc-folded");
        oc = h("div", { class: "oc" }, h("div", { class: "oc-ptitle" }, deptName(d)), legend(), h("ul", { class: "oc-root" }, h("li", null, part)));
      } else {
        oc = src.cloneNode(true);
        oc.querySelector(".oc-brand")?.remove(); // the letterhead carries the logo and the title
        oc.querySelectorAll(".oc-loose").forEach((n) => n.remove());
      }
      oc.style.zoom = ""; oc.style.minWidth = "0"; // its own width, the same off screen and on the page
      // always everything, as on the detailed view without photos: nothing folded, faded or compact
      oc.classList.remove("oc-focus", "oc-compact");
      oc.querySelectorAll(".oc-folded, .oc-on").forEach((n) => n.classList.remove("oc-folded", "oc-on"));
      oc.querySelectorAll(".oc-av, .oc-dedit, .oc-fold").forEach((n) => n.remove());
      oc.querySelectorAll(".hit,.me,.dragging,.drop").forEach((n) => n.classList.remove("hit", "me", "dragging", "drop"));
      // laid out off screen to measure it and draw its dotted lines
      const stage = h("div", { style: { position: "absolute", left: "-100000px", top: "0" } }, oc);
      document.body.append(stage);
      drawLinks(oc);
      const w = oc.scrollWidth, ht = oc.scrollHeight;
      stage.remove();
      const availW = PW - 60, availH = PH - 70 - 3 - 40 - 50;
      const s = Math.min(1.25, availW / w, availH / ht);
      oc.setAttribute("style", `position:absolute;top:0;left:50%;width:${w}px;min-width:0;transform:translateX(-50%) scale(${s});transform-origin:top center`);
      const area = h("div", { style: `position:relative;height:${availH}px;margin-top:22px` }, oc, isDraft ? h("div", { class: "oc-wm" }, t("oc_draft_wm")) : null);
      const when = new Intl.DateTimeFormat(getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB", { dateStyle: "long", timeZone: "Asia/Muscat" }).format(new Date());
      const base = d ? `${t("nav_org")} · ${deptName(d)}` : t("nav_org");
      const page = letterPage({ title: isDraft ? `${base} · ${t("oc_draft_pdf", { name: draftName })}` : base, period: t("oc_pdf_date", { d: when }), range: "", generated: D.generated_at || new Date().toISOString(), note: t("company") }, logo, area);
      const slug = d ? `-${(d.name_en || String(d.id)).toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : "";
      return makePdf([page], `nama-organization-chart${isDraft ? "-draft" : ""}${slug}-${new Date().toISOString().slice(0, 10)}.pdf`, onStep,
        { w: PW, h: PH, css: CSS.replace(/\.oc-wrap\{[^}]*\}/, "") + `.oc{${LIGHT}}.oc-box,.oc-dbox{box-shadow:none}` });
    };
    pdfPreview({ title: t("nav_org"), make });
  }

  // the mode and draft left in this tab
  let kept = null; try { kept = JSON.parse(sessionStorage.getItem(MODE_KEY) || "null"); } catch {}
  if (canDraft && kept && kept.mode === "draft") { mode = "draft"; await loadDrafts(); if (kept.id && drafts.some((d) => d.id === kept.id)) await openDraft(kept.id); else { tools(); draw(); } }
  else { tools(); draw(); }
  // opened from a profile ("Open in the organization chart"): that person's box highlighted and in view
  const findId = Number(query && query.get("find"));
  if (findId) setTimeout(() => {
    const b = box.querySelector(`.oc-box[data-key="e${findId}"]`); if (!b) return;
    b.classList.add("hit"); b.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
  }, 350);
}
