// The audit log (Admin only): every change in the system, as people read it — when, who, what was done (in words), the
// section, the record it is about (a name, never an id), and what changed as "Field: old → new" with the reason or comment.
// Filters: period, done by, action, section, staff member, search; export to Excel or PDF (in the preview window). The raw
// entry is in a small "Technical details" fold.
import { keepQuery, keepFilters } from "../nav.js";
import { api } from "../api.js";
import { t, nm, getLang, has, tx } from "../i18n.js";
import { h, select, pageHead, dateTime, dmy, empty, toast, errText } from "../ui.js";
import { pdfPreview } from "../pdf-preview.js";
import { makePdf, letterPage, logoData } from "../att-pdf.js";
import { saveXlsx } from "../xlsx-out.js";

const W = (ar, en) => (getLang() === "ar" ? ar : en);
// what was done, in plain words
const ACT = {
  "request.submit": ["قدّم طلباً", "Submitted a request"], "request.approve": ["وافق على طلب", "Approved a request"], "request.approved": ["وافق على طلب", "Approved a request"],
  "request.reject": ["رفض طلباً", "Rejected a request"], "request.rejected": ["رفض طلباً", "Rejected a request"], "request.cancel": ["ألغى طلباً", "Cancelled a request"], "request.cancelled": ["ألغى طلباً", "Cancelled a request"],
  "request.return": ["أعاد طلباً للتعديل", "Returned a request"], "request.returned": ["أعاد طلباً للتعديل", "Returned a request"], "request.resubmit": ["أعاد إرسال طلب", "Sent a request again"],
  "request.approve_first": ["وافق (الخطوة الأولى)", "Approved (first step)"], "request.approve_head": ["وافق رئيس القسم", "Approved as department head"],
  "request.correct": ["صحّح قرار طلب", "Corrected a decision"], "request.hr_class": ["صنّف استئذاناً", "Classified a permission"], "request.attach": ["أرفق ملفاً بطلب", "Attached a file to a request"],
  "request.postpone": ["أجّل طلباً", "Postponed a request"], "request.allowance": ["عدّل علاوة مهمة", "Changed a task allowance"],
  "employee.create": ["أضاف موظفاً", "Added a staff member"], "employee.update": ["عدّل ملف موظف", "Edited a profile"], "employee.shift": ["غيّر الدوام", "Changed shift"],
  "employee.status": ["غيّر حالة الموظف", "Changed staff status"], "employee.delete": ["حذف موظفاً", "Deleted a staff member"], "employee.disable": ["عطّل حساباً", "Disabled an account"], "employee.enable": ["فعّل حساباً", "Enabled an account"],
  "employee.update_from_id": ["حدّث الملف من البطاقة", "Updated a profile from the ID card"], "employee.checkin_sites": ["عدّل مواقع تسجيل الحضور الخاصة", "Changed own check-in locations"], "employee.to_management": ["نقل إلى الإدارة", "Moved to Management"],
  "attendance.correct": ["صحّح الحضور", "Corrected attendance"], "attendance.auto_close": ["أُغلق اليوم تلقائياً (انصراف غير مسجّل)", "Day closed by the system (missing check-out)"],
  "attendance.upload": ["رفع ملف البصمة", "Uploaded the fingerprint file"], "attendance.link": ["ربط جهاز البصمة بموظف", "Linked a fingerprint number"], "attendance.monthly": ["راجع الحضور الشهري", "Reviewed monthly attendance"],
  "checkin.in": ["سجّل الحضور", "Checked in"], "checkin.out": ["سجّل الانصراف", "Checked out"], "checkin.approve": ["قبل تسجيل حضور", "Accepted a check-in"], "checkin.reject": ["رفض تسجيل حضور", "Rejected a check-in"], "checkin.consent": ["وافق على سياسة الحضور", "Accepted the check-in notice"], "checkin.location": ["حدّث موقعه", "Updated their location"], "checkin.location_approve": ["قبل تحديث موقع", "Accepted a location update"], "checkin.location_reject": ["لم يقبل تحديث موقع", "Did not accept a location update"], "checkin.stay": ["ما زال في العمل", "Still working"],
  "settings.update": ["غيّر الإعدادات", "Changed settings"], "settings.ai": ["غيّر إعدادات الذكاء الاصطناعي", "Changed AI settings"], "settings.whatsapp": ["غيّر إعدادات واتساب", "Changed WhatsApp settings"],
  "settings.overtime": ["غيّر معاملات العمل الإضافي", "Changed overtime rates"], "settings.trips": ["غيّر إعدادات رحلات العمل والتعويض", "Changed business trip & compensation settings"], "request.comp": ["قرار تعويض", "Compensation decision"], "request.preference": ["حدّد التعويض المفضّل", "Gave a preferred compensation"], "request.trip_extend": ["طلب تمديد رحلة عمل", "Asked to extend a business trip"], "request.trip_shorten": ["قصّر رحلة عمل", "Shortened a business trip"], "trip.from_checkins": ["حوّل تسجيلات إلى رحلة عمل", "Turned check-ins into a business trip"], "settings.allowances": ["غيّر العلاوات", "Changed allowances"], "settings.org_chart_staff": ["غيّر عرض الهيكل للموظفين", "Changed who sees the org chart"],
  "user.create": ["أنشأ حساباً", "Created an account"], "user.update": ["عدّل حساباً", "Edited an account"], "user.reset_password": ["أعاد تعيين كلمة المرور", "Reset a password"], "password.change": ["غيّر كلمة المرور", "Changed password"],
  "jd.create": ["أضاف مسمى وظيفياً", "Added a job title"], "jd.update": ["عدّل مسمى وظيفياً", "Edited a job title"], "jd.delete": ["حذف مسمى وظيفياً", "Deleted a job title"],
  "job_titles.match": ["طابق المسميات الوظيفية", "Matched job titles"], "employee.job_match": ["طابق المسمى الوظيفي لموظف", "Matched a person's job title"], "job_titles.file": ["طبّق ملف المسميات المعتمد", "Applied the approved job titles file"],
  "department.create": ["أضاف قسماً", "Added a department"], "department.update": ["عدّل قسماً", "Edited a department"],
  "ledger.adjust": ["عدّل رصيد الإجازة", "Adjusted leave balance"], "ledger.edit": ["صحّح قيداً في سجل الرصيد", "Corrected a balance entry"], "ledger.delete": ["حذف تعديلاً من سجل الرصيد", "Deleted a balance adjustment"], "ledger.encash": ["صرف الرصيد نقداً", "Paid out leave balance"],
  "file.upload": ["رفع مستنداً", "Uploaded a document"], "file.delete": ["حذف مستنداً", "Deleted a document"], "file.renew": ["جدّد مستنداً", "Renewed a document"],
  "import.commit": ["استورد بيانات Excel", "Imported from Excel"], "hr_backup.download": ["نزّل نسخة احتياطية", "Downloaded a backup"], "hr_backup.restore": ["استعاد نسخة احتياطية", "Restored a backup"],
  "org.save": ["عدّل الهيكل التنظيمي", "Changed the org chart"], "org.external.update": ["عدّل شخصاً في الهيكل", "Changed a person in the org chart"], "org.external.create": ["أضاف شخصاً إلى الهيكل", "Added a person to the org chart"], "org.draft.apply": ["طبّق مسودة الهيكل", "Applied an org chart draft"], "org.layout": ["رتّب الهيكل التنظيمي", "Arranged the org chart"],
  "voice.send": ["أرسل رسالة صوت الموظف", "Sent a Staff Voice message"], "voice.status": ["غيّر حالة رسالة", "Changed a message's status"],
  "pantry.order": ["طلب ضيافة", "Ordered hospitality"], "pantry.cancel": ["ألغى طلب ضيافة", "Cancelled a hospitality order"],
  "cover.create": ["عيّن نائباً للموافقات", "Named an approvals deputy"], "webauthn.register": ["سجّل جهازاً للتحقق بالوجه", "Registered a Face ID device"],
};
const VERB = { create: ["أضاف", "Added"], add: ["أضاف", "Added"], update: ["عدّل", "Changed"], edit: ["عدّل", "Changed"], delete: ["حذف", "Deleted"], remove: ["أزال", "Removed"], approve: ["وافق", "Approved"],
  reject: ["رفض", "Rejected"], cancel: ["ألغى", "Cancelled"], apply: ["طبّق", "Applied"], start: ["بدأ", "Started"], back: ["أنهى", "Ended"] };
const SECTION = { employee: ["ملف موظف", "Staff profile"], request: ["الطلبات", "Requests"], user: ["الحسابات", "Accounts"], department: ["الأقسام", "Departments"], settings: ["الإعدادات", "Settings"],
  setting: ["الإعدادات", "Settings"], attendance: ["الحضور", "Attendance"], attendance_device: ["الحضور", "Attendance"], calendar: ["التقويم", "Calendar"], import: ["الاستيراد", "Import"],
  org_chart: ["الهيكل التنظيمي", "Org chart"], org_save: ["الهيكل التنظيمي", "Org chart"], org_draft: ["الهيكل التنظيمي", "Org chart"], org_external: ["الهيكل التنظيمي", "Org chart"], org: ["الهيكل التنظيمي", "Org chart"],
  voice: ["صوت الموظف", "Staff Voice"], pantry_order: ["الضيافة", "Hospitality"], pantry_item: ["الضيافة", "Hospitality"], hr_update: ["تحديثات النظام", "System updates"] };
const actionText = (a) => {
  if (ACT[a]) return W(...ACT[a]);
  const [sec, verb] = [a.split(".")[0], a.split(".").slice(-1)[0]];
  const s = SECTION[sec] ? W(...SECTION[sec]) : sec;
  return VERB[verb] ? `${W(...VERB[verb])} · ${s}` : `${s} · ${verb.replace(/_/g, " ")}`;
};
const sectionText = (s) => (SECTION[s] ? W(...SECTION[s]) : String(s || "").replace(/_/g, " "));
// field names: the profile's own labels where they exist, else a few common ones, else the words of the name
const FIELD = { in: ["الحضور", "Check-in"], out: ["الانصراف", "Check-out"], time: ["الوقت", "Time"], end_time: ["وقت الانصراف", "Check-out"], early_time: ["الوقت", "Time"], date: ["اليوم", "Date"],
  start_date: ["من", "From"], end_date: ["إلى", "To"], status: ["الحالة", "Status"], type: ["النوع", "Type"], minutes: ["المدة", "Duration"], role: ["الدور", "Role"], active: ["فعّال", "Active"],
  shift: ["الدوام", "Shift"], approver_employee_id: ["المدير", "Manager"], head_employee_id: ["رئيس القسم", "Department head"], parent_employee_id: ["تحت", "Under"], username: ["اسم المستخدم", "Username"],
  att_reminders: ["تذكيرات الحضور", "Attendance reminders"], att_day: ["الحضور خلال اليوم", "Attendance during the day"], late_grace_min: ["سماحية التأخير", "Late grace"], checkin_sites: ["مواقع تسجيل الحضور الخاصة", "Own check-in locations"], att_sites: ["مواقع العمل", "Work sites"], decided_by: ["القرار من", "Decided by"], request_id: ["الطلب", "Request"],
  missing: ["الناقص", "Missing"], at: ["الوقت", "Time"], employee_id: ["الموظف", "Staff member"], approver_user_id: ["المعتمِد", "Approver"], count: ["العدد", "Count"], name: ["الاسم", "Name"],
  att_mode: ["طريقة الحضور", "Check-in method"], faceid_exempt: ["معفى من بصمة الوجه", "Face ID exempt"], status_auto: ["الحالة تلقائية", "Status set automatically"],
  chart_hidden: ["مخفي من الهيكل", "Hidden from the org chart"], chart_order: ["الترتيب في الهيكل", "Order in the org chart"], wa_off: ["واتساب موقوف", "WhatsApp off"],
  reports_to: ["يتبع", "Reports to"], verify_photo: ["التحقق بالصورة", "Photo check"], verify_faceid: ["التحقق بالوجه", "Face ID check"], verify_location: ["التحقق بالموقع", "Location check"],
  head_team: ["رئيس القسم يرى الفريق", "Head sees the team"], title: ["المسمى", "Title"], title_ar: ["المسمى بالعربية", "Title (Arabic)"], title_en: ["المسمى بالإنجليزية", "Title (English)"],
  created_by: ["أنشأه", "Created by"], pantry_place: ["مكان الضيافة", "Hospitality place"], pantry_place_id: ["مكان الضيافة", "Hospitality place"], gender: ["الجنس", "Gender"],
  remind_checkin_min: ["تذكير الحضور (دقيقة)", "Check-in reminder (min)"], remind_checkout_min: ["تذكير الانصراف (دقيقة)", "Check-out reminder (min)"], remind_before_out_min: ["تنبيه قبل الانصراف (دقيقة)", "Before check-out (min)"],
  official_holidays: ["العطل الرسمية", "Official holidays"], checkin: ["الحضور", "Check-in"], checkout: ["الانصراف", "Check-out"], site: ["مغادرة الموقع", "Leaving the site"],
  on: ["مفعّل", "On"], every: ["كل (دقيقة)", "Every (min)"], max: ["أقصى عدد", "Most"], shifts: ["الدوامات", "Shifts"], faceid_mode: ["بصمة الوجه", "Face ID"], verify: ["التحقق عند الحضور", "Check-in verification"] };
const fieldOne = (k) => (FIELD[k] ? W(...FIELD[k]) : has(`f_${k}`) ? t(`f_${k}`) : k.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()));
const fieldText = (k) => k.split(".").map(fieldOne).join(" › ");
const two = (o) => (o && typeof o === "object" ? (getLang() === "ar" ? o.ar || o.en : o.en || o.ar) || "" : "");
function val(k, v) {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? W("نعم", "Yes") : W("لا", "No");
  k = k.split(".").pop();
  if (v && typeof v === "object" && "name" in v) return two(v.name) || "—";
  if (k === "shift" && has(`shift_${v}`)) return t(`shift_${v}`);
  if (k === "type" && has(`lt_${v}`)) return t(`lt_${v}`);
  if (k === "status" && has(`rs_${v}`)) return t(`rs_${v}`);
  if (k === "status" && has(`st_${v}`)) return t(`st_${v}`);
  if (k === "role" && has(`role_${v}`)) return t(`role_${v}`);
  if (k === "att_mode" && has(`att_mode_${v}`)) return t(`att_mode_${v}`);
  if (/^(active|faceid_exempt|status_auto|chart_hidden|wa_off|head_team|shift_locked|reports_to_top|verify_\w+)$/.test(k) && (v === 0 || v === 1)) return v ? W("نعم", "Yes") : W("لا", "No");
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return dmy(v);
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) return dateTime(v);
  if (Array.isArray(v)) return v.length > 6 ? W(`${v.length} عناصر`, `${v.length} items`) : v.map((x) => (x && typeof x === "object" ? ("name" in x ? two(x.name) || "—" : two(x)) || Object.values(x).filter((y) => typeof y !== "object").slice(0, 3).join(" ") : String(x))).join("، ");
  if (typeof v === "object") { const txt = two(v); if (txt) return txt; const parts = Object.entries(v).filter(([, y]) => y !== null && typeof y !== "object").slice(0, 4).map(([x, y]) => `${fieldText(x)} ${typeof y === "boolean" ? (y ? "✓" : "✗") : y}`); return parts.join(" · ") || "…"; }
  return tx(String(v));
}
const recordText = (a) => {
  const r = a.record; if (!r) return "—";
  const name = two(r);
  return [name, r.no || null, r.type && has(`lt_${r.type}`) ? t(`lt_${r.type}`) : null, r.from ? (r.to && r.to !== r.from ? `${dmy(r.from)} – ${dmy(r.to)}` : dmy(r.from)) : null].filter(Boolean).join(" · ");
};
const lines = (a) => {
  const l = [...a.changes.map((c) => `${fieldText(c.field)}: ${val(c.field, c.from)} → ${val(c.field, c.to)}`), ...(a.reason ? [`${W("السبب", "Reason")}: ${a.reason}`] : [])];
  return l.length || !/\.update$/.test(a.action) ? l : [W("حُفظ بلا تغيير في القيم", "Saved with no values changed")];
};

export async function render(el, _p, { me, query }) {
  if (me.user.role !== "admin") throw { status: 403 };
  const from = h("input", { type: "date", name: "from", value: query.get("from") || "" }), to = h("input", { type: "date", name: "to", value: query.get("to") || "" });
  const q = h("input", { type: "search", placeholder: W("بحث", "Search"), value: query.get("q") || "", "aria-label": W("بحث", "Search") });
  const meta = await api.get("/api/audit"); // who, which actions and sections: for the filters
  const by = select("by", [["", `${W("بواسطة", "Done by")}: ${t("all")}`], ...meta.actors.map((x) => [x.id, two(x)])], query.get("by") || "");
  const act = select("action", [["", `${W("الإجراء", "Action")}: ${t("all")}`], ...[...new Map(meta.actions.map((x) => [x, actionText(x)])).entries()].sort((a, b) => a[1].localeCompare(b[1]))], query.get("action") || "");
  const sec = select("entity", [["", `${W("القسم", "Section")}: ${t("all")}`], ...meta.sections.map((x) => [x, sectionText(x)])], query.get("entity") || "");
  const emps = (await api.get("/api/employees").catch(() => ({ items: [] }))).items;
  const who = select("employee", [["", `${W("الموظف", "Staff member")}: ${t("all")}`], ...emps.map((e) => [e.id, `${nm(e)} · ${e.emp_no}`])], query.get("employee") || "");
  const body = h("tbody"), cards = h("div", { class: "au-cards" });
  const more = h("button", { class: "btn", type: "button", hidden: true }, t("load_more"));
  let last = null, shown = [];
  const qs = (extra = {}) => {
    const p = new URLSearchParams();
    for (const [k, c] of [["from", from], ["to", to], ["by", by], ["action", act], ["entity", sec], ["employee", who], ["q", q]]) if (c.value.trim()) p.set(k, c.value.trim());
    for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
    return p.toString();
  };
  const row = (a) => h("tr", null,
    h("td", { class: "num", style: { whiteSpace: "nowrap" } }, dateTime(a.at)),
    h("td", null, two(a.by) || W("النظام", "System")),
    h("td", null, h("b", null, actionText(a.action))),
    h("td", null, sectionText(a.section)),
    h("td", null, recordText(a)),
    h("td", { class: "au-det" }, lines(a).map((l) => h("div", null, l)),
      h("details", { class: "au-tech" }, h("summary", null, W("تفاصيل تقنية", "Technical details")), h("pre", { dir: "ltr" }, JSON.stringify({ action: a.action, ...a.tech }, null, 1).slice(0, 4000)))));
  const card = (a) => h("div", { class: "card au-card" }, h("div", { class: "row", style: { justifyContent: "space-between", gap: "8px" } }, h("b", null, actionText(a.action)), h("span", { class: "muted" }, dateTime(a.at))),
    h("div", { class: "muted" }, `${two(a.by) || W("النظام", "System")} · ${sectionText(a.section)}${a.record ? ` · ${recordText(a)}` : ""}`), lines(a).map((l) => h("div", { class: "au-line" }, l)));
  async function load(reset) {
    if (reset) { body.replaceChildren(); cards.replaceChildren(); last = null; shown = []; }
    keepQuery(Object.fromEntries(new URLSearchParams(qs())));
    try {
      const r = await api.get(`/api/audit?${qs({ before: last })}`);
      if (reset && !r.items.length) { body.append(h("tr", null, h("td", { colspan: 6 }, empty()))); cards.append(empty()); }
      for (const a of r.items) { body.append(row(a)); cards.append(card(a)); shown.push(a); }
      last = r.items.length ? r.items[r.items.length - 1].id : last;
      more.hidden = !r.more;
    } catch (e) { toast(errText(e), "bad"); }
  }
  for (const c of [from, to, by, act, sec, who]) c.addEventListener("change", () => { for (const k of ["from", "to"]) keepQuery({ [k]: null }); load(true); });
  let tmr = null; q.addEventListener("input", () => { clearTimeout(tmr); tmr = setTimeout(() => load(true), 300); });
  keepFilters([[q, "q"]]);
  more.addEventListener("click", () => load(false));
  // export: everything matching the filters (up to 5,000)
  const all = async () => (await api.get(`/api/audit?${qs({ all: "1" })}`)).items;
  const head = [W("التاريخ والوقت", "Date & time"), W("بواسطة", "Done by"), W("الإجراء", "Action"), W("القسم", "Section"), W("السجل", "Record"), W("التفاصيل", "Details")];
  const cells = (a) => [dateTime(a.at), two(a.by) || W("النظام", "System"), actionText(a.action), sectionText(a.section), recordText(a), lines(a).join("\n")];
  const xls = h("button", { class: "btn", type: "button", onclick: async () => {
    try { await saveXlsx([{ name: W("سجل التدقيق", "Audit log"), rows: [head, ...(await all()).map(cells)] }], `nama-audit-log-${new Date().toISOString().slice(0, 10)}.xlsx`); } catch (e) { toast(errText(e), "bad"); }
  } }, "⬇ Excel");
  const pdf = h("button", { class: "btn", type: "button", onclick: () => pdfPreview({ title: t("audit_title"), make: async (onStep) => {
    const items = await all(), logo = await logoData(), pages = [], per = 14;
    for (let i = 0; i < Math.max(1, items.length); i += per) {
      const tbl = h("table", { class: "au-pdf" }, h("thead", null, h("tr", null, head.map((x) => h("th", null, x)))),
        h("tbody", null, items.slice(i, i + per).map((a) => h("tr", null, cells(a).map((c, j) => h("td", null, j === 5 ? c.split("\n").map((l) => h("div", null, l)) : c))))));
      pages.push(letterPage({ title: t("audit_title"), period: from.value || to.value ? `${from.value ? dmy(from.value) : "…"} – ${to.value ? dmy(to.value) : "…"}` : "", range: "", generated: new Date().toISOString(), note: t("company") }, logo, tbl));
    }
    return makePdf(pages, `nama-audit-log-${new Date().toISOString().slice(0, 10)}.pdf`, onStep, { css: ".au-pdf{width:100%;border-collapse:collapse;font-size:10.5px}.au-pdf th,.au-pdf td{border:1px solid #d3ddd9;padding:4px 6px;vertical-align:top;text-align:start}.au-pdf th{background:#e8efec;color:#123c36;font-weight:700}.au-pdf{table-layout:fixed}.au-pdf td{overflow-wrap:anywhere}.au-pdf th:nth-child(1){width:12%}.au-pdf th:nth-child(2),.au-pdf th:nth-child(4){width:11%}.au-pdf th:nth-child(3){width:14%}.au-pdf th:nth-child(5){width:16%}" });
  } }) }, "📄 PDF");
  el.append(pageHead(t("audit_title"), xls, pdf), h("p", { class: "sub" }, W("كل تغيير في النظام: من قام به، ومتى، وما الذي تغيّر بالضبط. للمسؤول فقط.", "Every change in the system: who did it, when, and exactly what changed. Admin only.")),
    h("div", { class: "toolbar au-filters" }, from, to, by, act, sec, who, q),
    h("div", { class: "table-wrap au-table" }, h("table", null, h("thead", null, h("tr", null, head.map((x, i) => h("th", i === 1 ? { "data-lt-col": "name" } : null, x)))), body)), cards, more); // «Done by» holds people: never cut
  await load(true);
}
