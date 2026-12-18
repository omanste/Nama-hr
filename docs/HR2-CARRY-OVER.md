# HR 2.0 carry-over · ما يُنقل إلى الموارد البشرية 2.0

HR 2.0 is being built inside Nama CRM 2.0 (omanste/crm.nama, plan:
`docs/hr2/HR-2.0-plan-53-54-55.md`). Until it replaces this portal, every change made here must
be carried over. This file is the list HR 2.0 reads before each of its phases.

## Standing rule (every HR v1 change)
After every change to this portal, add an entry at the top of the list below with:
1. **Date and commit** (short hash).
2. **What changed** — one line in English and one in Arabic.
3. **The rule staff now rely on** — what HR, managers or staff expect to keep working.
4. **HR 2.0 phase** it belongs to (1 foundation · 2 employees & organisation · 3 calendar, leave &
   permissions · 4 attendance · 5 reports, Omanization, Staff Voice, hospitality, guides · 6 HR
   services & payroll export · 7 combined performance · 8 migration & go-live), or
   **NEW — not in plan**.
5. **Data / fields to migrate later** (or "none").

Docs only: this file never asks for a code change in HR v1. `CHANGELOG-HR.md` stays the staff-facing
updates page; this file is the hand-over to HR 2.0.

Entry template:

    ## YYYY-MM-DD · abc1234
    - EN: …
    - AR: …
    - Rule: …
    - HR 2.0 phase: N (or NEW — not in plan)
    - Migrate: …

## Entries (newest first)

## 2026-12-18 · f728e98 (recruitment: vacancy pages, Admin delete; profile check hidden)
- EN: (1) Vacancies tab lists every vacancy as a card (title, department, hired/needed, applicants, closing date, status; Copy link and QR; filter open (incl. drafts) / closed / all, in the URL as ?show=). New route #/vacancy/new (full-page form, Back to the Vacancies tab) and #/vacancy/:id (details with inline Edit/Save, publish/close/reopen, link + QR, "Applicants for this vacancy" = the Candidates table filtered by vacancy, "Add candidate" presets vacancy_id). Recruitment top buttons follow the tab (Add candidate + Excel/PDF on Candidates; New vacancy on Vacancies; Job descriptions on all; Interviews/Contracts keep their own Excel/PDF). The shared table engine no longer caps the name column at 220px: names give way only after free-text columns. (2) Admin-only delete (server/rec-delete.mjs): GET /api/rec-delete/:type/:id returns the plan (everything that goes with it, counts, blocked reasons), POST with {confirm: name, candidates: delete|unlink} deletes in one transaction — types vacancy, candidate, interview, assessment, contract, messages, file; a converted candidate's employee + login are removed; on production signed contracts and converted candidates are blocked (409). Stored rec-files and uploads are removed from disk; earlier audit rows of the deleted records are removed; one audit line recruitment.delete (type, number, counts — no personal data). GET/POST /api/rec-delete/all (not on production): counts, confirm "DELETE", full backup first (before-recruitment-delete-*.db), then delete; recruitment settings, templates, logo/stamp files and job descriptions are kept. (3) Profile updates: the re-read box is hidden (code kept, no automatic run). New read-only GET /api/profiles/reread-ids/review (?format=csv): one row per field the last check corrected — before, written, value now, changed since, flags (repeated_letters, repeated_word, cut_off, odd_characters, not_a_civil_id, same_as_passport, same_as_civil_id).
- AR: (1) «الوظائف الشاغرة» تعرض كل وظيفة بطاقة (المسمى، القسم، المعيَّنون/المطلوب، المتقدّمون، آخر موعد، الحالة؛ «نسخ الرابط» و«QR»؛ فلتر مفتوحة / مغلقة / الكل). «وظيفة شاغرة جديدة» صفحة كاملة مع «رجوع»، ولكل وظيفة صفحة: بياناتها مع «تعديل» و«حفظ»، الرابط ورمز QR، و«المتقدّمون لهذه الوظيفة» مع «إضافة مرشح» يُربط بها تلقائياً. أزرار الأعلى تتبع التبويب. واسم المرشح يظهر كاملاً ما دام في الجدول متّسع. (2) مدير النظام يحذف واحداً واحداً (وظيفة، مرشح، مقابلة، تقييم، عقد، رسائل، ملف) بعد قائمة بكل ما يُحذف معه وكتابة الاسم؛ ومرشحو الوظيفة يُحذفون أو يبقون بلا وظيفة؛ وفي النظام الفعلي لا يُحذف عقد موقّع ولا مرشح محوَّل. وفي نظام التجربة «حذف كل بيانات التوظيف التجريبية» بكتابة DELETE ونسخة احتياطية أولاً. يبقى سطر سجل فقط بلا بيانات شخصية. (3) إخفاء مربّع «تدقيق الملفات مع المستندات» من «تحديثات الملفات» (الكود باقٍ ولا تشغيل تلقائي)، ومراجعة للقراءة فقط لآخر تدقيق مع القيم التي تبدو تالفة.
- Rule: only Admin deletes recruitment records, after seeing what goes with them and typing the name; on live, signed contracts and hired candidates are never deleted; a delete leaves only an audit line with no personal data; "delete all" exists on the test system only and always backs up first. The profile check never runs by itself.
- HR 2.0 phase: Recruitment (vacancy page and cards) — the Admin delete, delete-all and the profile-check review are NEW — not in plan.
- Migrate: no new tables or columns. Audit action recruitment.delete (entity = type, entity id = number, details {type, number, counts}). Backup files before-recruitment-delete-*.db are not data to migrate. The profile-check review reads setting id_reread_last (unchanged).

## 2026-12-18 · e55cd59 (org chart: positions, drafts-only for HR, versions)
- EN: (1) Hand positions in setting org_layout are now {p, x, y}: the box's top-left measured from its parent box's top-left (unzoomed), p = the parent key at the time; old [dx,dy] offsets are converted on the first view. On load and after any change the client checks overlaps: a box whose parent changed, or that overlaps another box, drops its position (deepest first), shows "أُعيد صندوق … لمكانه التلقائي", and POST /api/org-chart/layout/fix saves it (logged in org_saves as a layout change with overlap:true, audit org.layout.fix). (2) Live chart writes are Admin only (orgAccess.edit = admin); HR, CEO and Chairman create/edit/save named drafts; applying or undoing a draft needs applyAccess = Admin or a role in setting org_apply_roles (["hr","ceo","chairman"] subset, default [] = Admin only, Settings › Organization). (3) New table org_versions(at, user_id, reason apply|undo|restore, draft_name, restored_from, snapshot JSON): the live chart (people's department/manager/order/hidden/also, departments, externals, layout) is saved before every apply, undo and restore. GET /api/org-chart/versions and /versions/:id (view + compare with live) for drafters; POST /versions/:id/restore for Admin — names and job titles are not changed, people who joined since keep their place, waiting requests are rerouted when their approver changes.
- AR: (1) أماكن الصناديق اليدوية تُحفظ بالنسبة للصندوق الذي فوقها فتتبعه عند تغيّر الهيكل، وتتحوّل الأماكن القديمة عند أول فتح؛ وأي صندوق تغيّر ما فوقه أو صار فوق صندوق آخر يعود لمكانه التلقائي مع رسالة «أُعيد صندوق … لمكانه التلقائي» ويُحفظ ذلك في السجل. (2) الهيكل الحالي يعدّله المسؤول وحده؛ والموارد البشرية والرئيس التنفيذي ورئيس المجلس ينشئون مسودات بأسماء ويعدّلونها ويحفظونها، ويطبّقها المسؤول أو من يسمح له في الإعدادات › التنظيم (الافتراضي: المسؤول فقط). (3) «النسخ»: يُحفظ الهيكل الحالي قبل كل تطبيق أو تراجع أو استرجاع (التاريخ، من طبّق، اسم المسودة، الأماكن)؛ عرض أي نسخة ومقارنتها بالحالي، والمسؤول يسترجعها ويُحفظ الحالي نسخةً قبلها.
- Rule: a draft never changes the live chart; only Admin (or the roles Admin allows) applies; every apply/undo/restore leaves a version, so nothing is lost; a hand-placed box never sits on another box.
- HR 2.0 phase: Organization chart — versions and the apply-roles setting are NEW — not in plan.
- Migrate: table org_versions (all rows, snapshot JSON as is); setting org_apply_roles; setting org_layout in the {p,x,y} form (convert any remaining [dx,dy] the same way the client does).

## 2026-12-18 · 185128b (leave balances: over cap)
- EN: /api/leave-balances returns over = over_balance + over_held. over_balance = max(0, balance − cap) in both modes; over_held (daily accrual only) = the pending cap_reviews with source 'accrual' (days earned but not added because of the cap — they are not in the balance). Yearly-credit reviews (source 'credit') are already inside the balance, so they are not added again. The Leave balances page shows the total, a tooltip "46 في الرصيد + 3 معلّقة" (daily), an "Over cap only" filter (?over=1), and the same total in Excel / PDF.
- AR: عمود «فوق الحد» في أرصدة الإجازات = أيام الرصيد فوق الحد (max(0, الرصيد − الحد)) في النظامين، وبعد التحويل إلى الاستحقاق اليومي تُضاف إليه الأيام المستحقة المعلّقة بسبب الحد (مراجعات الحد المعلّقة). تلميح يبيّن التقسيم، وفلتر «فوق الحد فقط»، والرقم نفسه في Excel وPDF. للعرض فقط.
- Rule: over cap is display only — nothing is deducted or changed automatically; HR decides on the extra days (Art. 78: nothing is forfeited automatically).
- HR 2.0 phase: Leave (balances report).
- Migrate: none (worked out from the ledger and cap_reviews).

## 2026-12-18 · 185128b (attendance reports: head buttons)
- EN: The Attendance reports page head keeps only "Upload fingerprint file" (HR / Admin) and Excel / PDF; the source choice stays under the title. Removed the Online check-in log, Task allowances and Overtime buttons — the menu shows them to the same roles (checked: online log menu = report roles + team managers; allowances / overtime menu = HR, Admin, Accounts, CEO, Chairman, as the buttons). Removed the "Monthly attendance report (PDF / Excel)" button; monthlyDialog() stays in att-report.js, unused. A person's monthly PDF is still in their sheet.
- AR: أعلى صفحة تقارير الحضور فيه فقط «رفع ملف البصمة» وExcel / PDF، واختيار المصدر تحت العنوان. أُزيلت أزرار سجل الحضور الإلكتروني وعلاوات المهام الخارجية والعمل الإضافي (موجودة في القائمة للأدوار نفسها)، وزر «تقرير الحضور الشهري».
- Rule: a page's head holds only its own actions and exports; other pages open from the menu.
- HR 2.0 phase: Attendance (reports page layout).
- Migrate: none.

## 2026-12-18 · 424cd43 (columns by content, facts never cut, merged status, row details)
- EN: The shared table engine (public/js/table-line.js) now sorts every column into name / fact / free text. The name column has a fixed width (220px, gives way to 150px); facts (status badges, dates, times, durations, numbers, IDs) are never cut; only free text ends with "…" (tooltip). A mostly-empty column keeps a narrow header. Any row with something more opens its details under it (tr.lt-more): what was cut, plus the page's details (table.ltDetail) or a request's reason / attachments / history (tr data-req → req-detail.js); buttons, links and tick boxes don't open it. Approvals and the Requests log merge the Decision into Status («بانتظار القرار · منذ 3 أيام» → «موافق · الاسم · 18/12»); Approvals sizes its grid from its content. Staff, the day table, online log, attendance report, hospitality and document tables no longer cut facts. Requests log rows open in place (the name still links to the request).
- AR: محرّك الجداول المشترك صار يصنّف كل عمود: اسم بعرض ثابت، حقائق (الحالة والتواريخ والأوقات والمدد والأرقام) لا تُختصر أبداً، ونص حر وحده يُختصر بـ«…». العمود الفارغ غالباً يبقى ضيقاً. الصف يفتح تفاصيله تحته (ما اختُصر، وسبب الطلب ومرفقاته وسجله). الموافقات وسجل الطلبات تجمع القرار في عمود الحالة. وطُبّق ذلك على جداول الموظفين واليوم والسجل الإلكتروني وتقرير الحضور والضيافة ومتابعة الوثائق.
- Rule: every table — the name a fixed width; status, dates, times, durations, numbers and IDs never cut; a row opens its full details under it; the decision lives in the Status column.
- HR 2.0 phase: 1 (platform: the shared table component — column kinds, row details, status+decision cell).
- Migrate: none (display only). The Requests log Excel/PDF keep Status and Decided by as two columns.

## 2026-12-18 · 4efed5f (Excel / PDF on the set-up tables)
- EN: Every set-up table now has Excel and PDF at the top of its card: departments, job titles, user accounts (page head), staff voice, official holidays, trip settings, message channels, the accrual-switch and permission-recalc previews, contract template versions, off-site backup runs, the restore check, the import map and check. The export reads the table on screen; a field's value (typed name, option chosen, ✓/✗) is exported, button columns are left out. Fixed a stray "null" on the Job titles card.
- AR: صار لكل جدول إعداد زرا Excel وPDF أعلى بطاقته (الأقسام، المسميات، حسابات المستخدمين، صوت الموظف، العطل، المهمات، قنوات الرسائل، معاينات إعادة الاحتساب، نسخ قالب العقد، سجل النسخ الخارجية، فحص الاسترجاع، فحص الاستيراد). التصدير يقرأ الجدول المعروض بقيمه المختارة ويترك أعمدة الأزرار. وأُصلحت كلمة "null" في بطاقة المسميات.
- Rule: every table in the portal can be exported to Excel and PDF with the screen's columns.
- HR 2.0 phase: 1 (platform: one table and export component).
- Migrate: none.

## 2026-12-18 · 7c9aa85 (one table rule on staff, attendance report, approvals, hospitality; export audit)
- EN: The one table rule now also covers Staff, Attendance reports, Approvals and Hospitality orders (HR/Admin board and «My orders»): on a computer one line per record at full width, long text cut with the full text on hover, buttons on one line, cards only on a phone. Every list's Excel/PDF now has the screen's columns in its order and follows the tab and filters; recruitment interviews/contracts, overtime and task allowances got Excel/PDF at the top (a shared export that reads the table on screen); the attendance report's export is now the screen's two tables (the English server CSV is no longer linked). Recruitment/onboarding tabs styled as pills.
- AR: صارت قاعدة الجداول الموحدة تشمل الموظفين وتقارير الحضور والموافقات وطلبات الضيافة (لوحة الموارد البشرية و«طلباتي»): على الكمبيوتر سطر لكل سجل بعرض الشاشة، والنص الطويل يُختصر ويظهر كاملاً عند الوقوف عليه، والأزرار في سطر، والبطاقات على الهاتف فقط. وصار Excel/PDF لكل قائمة بأعمدة الشاشة وترتيبها ويتبع التبويب والفلاتر؛ وأضيف Excel/PDF في الأعلى للمقابلات والعقود والعمل الإضافي وعلاوات المهام؛ وتصدير تقرير الحضور صار جدولي الشاشة. وتبويبات التوظيف صارت أزراراً منفصلة.
- Rule: An export is exactly the screen: same columns, same order, same tab and filters (a small line under a cell may become its own column next to it). Every list on a computer is one line per record; phones get cards. Export buttons sit at the end of the page title line.
- HR 2.0 phase: 1 foundation (one shared table + export component) and 5 reports, hospitality.
- Migrate: none (display and export only). The server CSV endpoints for the attendance report, overtime, allowances and compensation still exist but are not linked.

## 2026-12-18 · ebb4424 (one table rule + document tracker row)
- EN: Platform-wide table rule, one shared component (public/js/table-line.js + the "ONE TABLE RULE" block in app.css), applied by itself to every ".table-wrap" table the app draws: on a computer one line per record (only the small line under a name may sit under it), the page uses the full screen width (detail and form pages — profile, request, candidate, contract… — keep their width), a long text or heading ends with "…" with the full text in the tooltip (the widest text columns are capped just enough to fit, never under 90 px), action buttons stay on one line; phones keep one card per row. Opt-out: class "lt-own" (tables that manage their own layout: attendance grids, online log, day path, staff list, day rows) and edit grids with inputs. Excel / PDF sit at the top beside the page title (moved on Recruitment › Candidates and the Document tracker; on the HR updates page they now come after "Add"). Document tracker: every view and filter uses the same fixed columns — Owner (ID chip + full name, then "Employee · Department") · Document type (never wraps) · Number · Expiry date · Days left · Renewal status · Actions; buttons always ▶️ Start renewal (in progress ✏️ Status) · ✅ Renewed · 📄 View in fixed places and widths (a missing one keeps its place; icons only under 1280 px, names in the tooltip); the count ("5 وثائق", Arabic plural forms) at the table's heading; Excel / PDF use the screen's columns.
- AR: قاعدة جداول واحدة للنظام كله في مكوّن مشترك يطبَّق تلقائياً على كل جدول: على الكمبيوتر سطر لكل سجل (وتحت الاسم سطر صغير فقط)، والصفحة بعرض الشاشة (صفحات التفاصيل والنماذج تبقى بعرضها)، والنص أو العنوان الطويل يُختصر بـ«…» مع النص الكامل عند الوقوف عليه، وأزرار الإجراءات في سطر واحد؛ والهاتف ببطاقة لكل سطر. التصدير أعلى الصفحة بجانب العنوان. متابعة الوثائق: نفس الأعمدة في كل عرض وتصفية — صاحب الوثيقة (الرمز والاسم وتحته «موظف · القسم») · نوع الوثيقة · الرقم · تاريخ الانتهاء · الأيام المتبقية · حالة التجديد · الإجراءات؛ والأزرار ▶️ بدء التجديد (أو ✏️ الحالة) · ✅ تم التجديد · 📄 عرض في أماكن ثابتة؛ والعدد بجانب عنوان الجدول؛ وExcel وPDF بنفس أعمدة الشاشة.
- Rule: every list/report table is one line per record on a computer, full width, truncation with a tooltip, actions on one line in a fixed order, export at the top following the current tab and filters with the screen's columns; cards only on phones. HR 2.0 should build this into its own shared table component from the start.
- HR 2.0 phase: NEW — not in plan (UI rule for all phases); document tracker: Documents / PRO.
- Migrate: nothing — display only.

## 2026-12-18 · 687f309 (online check-in log table and day path)
- EN: Attendance › Online check-in log: "All employees" uses the same table as one person — one line per person per day (Date, Staff ID, Employee, Department, Check-in, Check-out, Hours, Location), the same icons (🔐 Face ID, 📷 photo, 🗺️ map, ⚠️ flag, ⏳ waiting) and warnings, sorted newest day first then by name. The page uses the full screen width on desktop with a fixed-width table; long names, departments and places end with "…" and the full text is in the tooltip. Cards only on phones (≤699 px). 🧭 opens the "Day timeline" as a row under the day (on phones: a wide window): one line per event — Time · Action (check-in / location update / check-out) · Status (in office / outside / task) · Place · Duration · Reason / note · Map; HR / Admin also Distance · Radius · Accuracy and why it counted as inside / outside. The old timeline list and the HR "Location check" table are merged into this one table, used in the person's attendance sheet too. Excel and PDF use the screen's columns plus "Status & warnings": one line per day and its path events as lines under it. API: GET /api/attendance/checkins?path=1 adds each day's checkins and locations with distance / radius to the nearest of the person's sites.
- AR: الحضور › سجل الحضور الإلكتروني: «كل الموظفين» يستخدم نفس جدول الموظف الواحد — سطر لكل موظف في اليوم (التاريخ، الرقم الوظيفي، الموظف، القسم، الحضور، الانصراف، الساعات، الموقع) بنفس الأيقونات والتنبيهات، الأحدث أولاً ثم بالاسم. الصفحة بعرض الشاشة كاملاً على الكمبيوتر، والنص الطويل يُختصر بـ«…» مع النص الكامل عند الوقوف عليه. البطاقات للهاتف فقط. 🧭 يفتح «مسار اليوم» سطراً تحت اليوم (وعلى الهاتف نافذة عريضة): كل حدث في سطر — الوقت · الإجراء · الحالة · المكان · المدة · السبب / ملاحظة · الخريطة؛ وللموارد البشرية والمسؤول المسافة والنطاق والدقة ولماذا سُجّل داخل أو خارج. دُمج المسار القديم وجدول «تفاصيل الموقع» في هذا الجدول، ويُستخدم في كشف الموظف أيضاً. وفي Excel وPDF نفس أعمدة الشاشة مع «الحالة والتنبيهات»: سطر لكل يوم وتحته أحداث مساره.
- Rule: one line per person per day in the log; the path shows every recorded event in time order; distance, radius, accuracy and the reason a reading counted as inside / outside are for HR / Admin only.
- HR 2.0 phase: Attendance (online check-in / location) — display and export only.
- Migrate: nothing new — computed from att_checkins, att_locations and the person's check-in sites.

## 2026-12-18 · 110e48b (laws & regulations watch)
- EN: Settings › Laws & regulations (Admin): the legal advisor (a member of staff with a login), sources — a link (checked every Sunday 07:00 Muscat and on "Check now"; amendments / ministerial decisions linked from the page — the "amended to" cell, footnotes, links that say قرار وزاري / تعديل — are followed as their own sources) or an uploaded PDF / Word file; "Upload newer version" compares with the last version. Seeded: Labour Law 53/2023 (qanoon.om/p/2023/l2023053) and Social Protection Law 52/2023 (qanoon.om/p/2023/rd2023052). Each check keeps a dated version of the articles (the first is the baseline). The first text of a source is compared once with the company rules (only articles in conflict become alerts); afterwards every new, changed or removed article raises an alert. The AI in Settings › AI gets only the law text and a policy snapshot (leave types incl. Hajj/Umrah, shifts and hours, Ramadan hours, rest days, overtime rates, compensation, permission allowance, contract defaults, end of service) — never employee data; when AI is off or fails the alert still comes, marked "AI analysis not available". Path: legal advisor (opinion / no conflict, optional file) → HR (impact, proposed change, effective date; or ignore with a reason; or return) → CEO (approve / reject with a reason / return). Approve applies whitelisted settings (overtime rates and night start, Ramadan hours, compensation on/off, late grace, annual days and cap, replacement-leave validity, permission allowance) with an audit row, or — for a rule in the code — "Approved — needs a system update" with an order text for Admin, who marks it Done. If the advisor is on approved leave today HR takes the step and the advisor is told. Reminders to the holder after more than 3 working days (Fri/Sat and official holidays don't count), then every 3. A source not reachable 2 weekly checks in a row alerts Admin once. Alerts count in Approvals; page #/law and #/law/<id>.
- AR: الإعدادات › القوانين واللوائح (مدير النظام): المستشار القانوني (موظف له دخول)، والمصادر: رابط (يُفحص كل أحد 7 صباحاً وعند «افحص الآن»، وتُتابع التعديلات والقرارات الوزارية المرتبطة بالصفحة كمصادر مستقلة) أو ملف PDF / Word مرفوع، و«رفع نسخة أحدث» يقارن بالنسخة السابقة. البداية: قانون العمل 53/2023 وقانون الحماية الاجتماعية 52/2023. كل فحص يحفظ نسخة مؤرخة من المواد (الأولى هي الأساس). النص الأول لكل مصدر يُقارن مرة بقواعد الشركة (المواد المتعارضة فقط تصبح تنبيهات)، وبعدها كل مادة جديدة أو معدلة أو محذوفة تُنشئ تنبيهاً. يُرسل للذكاء الاصطناعي نص القانون وملخص السياسات فقط — لا بيانات موظفين؛ وإن كان متوقفاً يصل التنبيه بعلامة «التحليل غير متاح». المسار: المستشار القانوني ← الموارد البشرية ← الرئيس التنفيذي. الاعتماد يطبق الإعدادات المسموحة مع سجل تدقيق، أو «معتمد — يحتاج تحديث النظام» مع نص طلب لمدير النظام. إن كان المستشار في إجازة تأخذ الموارد البشرية خطوته ويُبلّغ. تذكير بعد أكثر من 3 أيام عمل، وتنبيه لمدير النظام إن تعذر الوصول لمصدر أسبوعين متتاليين.
- Rule: nothing in Settings or policies changes from a law alert without the CEO's approval; every applied change is audited (law.apply); the AI never receives employee data; the analysis is labelled "AI analysis — confirm with legal advisor".
- HR 2.0 phase: NEW — not in plan (compliance / policy governance across all phases; touches leave, hours, overtime, contracts, end of service).
- Migrate: tables law_sources, law_versions, law_files (+ files in DATA_DIR/law-files), law_alerts, law_steps; settings law_advisor_employee_id, law_last_check, law_last_weekly, law_seeded. Later: move leave days per type, probation and notice defaults into Settings so more approvals can apply directly instead of needing a system update.

## 2026-12-18 · 5e9e7e8 (Umrah leave like annual leave)
- EN: Umrah leave no longer has the 7-day maximum or the once-a-year limit. It is still taken from the annual balance and follows exactly the annual-leave rules: enough balance, not before 6 months of service, the direct manager decides (no HR step), a deputy can be named, official holidays inside are not deducted, the same per-request bound (60 days). The visa or booking stays optional ("No document" shows when none). Reports, the request log and exports keep Umrah as its own type. On-screen note and guides: "Umrah leave: taken from your annual balance, no limit on how many times".
- AR: لم يعد لإجازة العمرة حد ٧ أيام ولا حد مرة في السنة. تبقى تُخصم من رصيد الإجازة السنوية وتتبع شروطها تماماً: رصيد كافٍ، لا قبل 6 أشهر من الخدمة، يقررها المدير المباشر (بلا خطوة للموارد البشرية)، يمكن تعيين بديل، العطل الرسمية داخلها لا تُخصم، ونفس الحد للطلب الواحد (60 يوماً). إرفاق التأشيرة أو الحجز اختياري. التقارير وسجل الطلبات والتصدير تعرض العمرة نوعاً مستقلاً. الملاحظة على الشاشة والأدلة: «إجازة لأداء العمرة: تُخصم من رصيد إجازتك السنوية، بدون حد لعدد المرات».
- Rule: Umrah = annual leave rules + its own type label; no count or length limit beyond the balance. Company policy (the law has Hajj only, Art. 84); taken from the annual balance, so no annual-leave right is reduced.
- HR 2.0 phase: 2 (leave types) — Umrah as a deduct type with annual-leave rules.
- Migrate: nothing; existing Umrah requests are unchanged.

## 2026-12-17 · 3a46cff (check-in log: last location)
- EN: Online check-in log: each day row now carries the last "Update location" up to the check-out (place / outside with distance / external task, approximate flag, time) and the number of updates. The Location column shows the last place first, "At check-in: …" under it when different, and 🧭 opens the day's timeline (HR/Admin also the location check). Excel/PDF add a "Last location" column (with the count); the CSV adds "Last location" and "Location updates". On the check-in card the check-in line says "At check-in: outside the work sites" (the line below says where the person is now). Check-in approvals are unchanged: the manager still decides on the check-in made outside.
- AR: سجل الحضور الإلكتروني: كل سطر يوم يحمل آخر «تحديث موقع» حتى الانصراف (الموقع / خارج مع المسافة / مهمة خارجية، وعلامة التقريب، والوقت) وعدد التحديثات. عمود الموقع يعرض آخر مكان أولاً، وتحته «عند الحضور: …» إن اختلف، و🧭 يفتح مسار اليوم (وللموارد البشرية والمسؤول تفاصيل الموقع). في Excel وPDF عمود «آخر موقع» (مع العدد). وفي بطاقة الحضور سطر الحضور «عند الحضور: خارج مواقع العمل». قرار المدير على الحضور من خارج المواقع كما هو.
- Rule: the log's place = the last location update of the day (up to the check-out); the check-in place stays on record and still needs the manager's decision when outside.
- HR 2.0 phase: 4 (attendance / locations) — the log and its exports show the last location and the update count.
- Migrate: nothing new (computed from att_locations).

## 2026-12-17 · 7fa35ae (staff list status: no repeated check-in time)
- EN: Fix: an "Update location" in the office in the same minute as the check-in no longer adds "· At <site> since <check-in time>" to the live status; "since" is also left out whenever it equals the check-in time.
- AR: إصلاح: تحديث الموقع في المكتب في نفس دقيقة الحضور لم يعد يضيف «· في <الموقع> منذ <وقت الحضور>» للحالة؛ ولا تُكتب «منذ» إذا كانت هي وقت الحضور نفسه.
- Rule: the live status says the place only when it adds something beyond the check-in.
- HR 2.0 phase: 4 (attendance / locations).
- Migrate: nothing.

## 2026-12-17 · 6b08eb6 (check-in card: no My attendance / break request buttons)
- EN: The Home check-in card no longer has the "📊 My attendance" link or the "☕ Ask for a personal break" button. My attendance stays in the menu; a break is requested from Permissions › Personal break. The break's waiting note, Start break and Back to work stay on the card.
- AR: بطاقة الحضور في الرئيسية لم يعد فيها رابط «📊 حضوري» ولا زر «☕ طلب استراحة شخصية». «حضوري» في القائمة، والاستراحة تُطلب من «الاستئذانات» ← «استئذان خلال الدوام». ملاحظة الانتظار وزر بدء الاستراحة و«العودة إلى العمل» باقية في البطاقة.
- Rule: requests start from Permissions; the check-in card only acts on today (check in/out, location, approved break).
- HR 2.0 phase: 4 (attendance) — same card content.
- Migrate: nothing (screen only).

## 2026-12-17 · 956e6c0 (home balance box without request buttons)
- EN: The leave balance box on Home no longer has the four buttons (Apply for leave, Apply for permission, External task, Business trip); it shows the balance only. Requests are made from My leave › New request and from the Permissions page tabs.
- AR: مربع رصيد الإجازة في الرئيسية لم يعد فيه الأزرار الأربعة (طلب إجازة، طلب استئذان، مهمة خارجية، رحلة عمل)؛ يعرض الرصيد فقط. الطلبات من «إجازاتي» ← «طلب جديد» ومن تبويبات صفحة «الاستئذانات».
- Rule: Home is for the balance and check-in; new requests start from My leave or Permissions.
- HR 2.0 phase: Home / self-service — no request buttons in the balance box.
- Migrate: nothing (screen only).

## 2026-12-16 · 0df3d93 (staff list live status + location)
- EN: Staff list: the live status wraps onto two lines (never clipped; full text in the tooltip, phone cards too) and, after "Update location", says where the person is from the latest location update after the last check-in — "At <site> since 10:40", "Outside the office since 09:25", "External task since …", "In the office (approximate) since …". The list refreshes every minute while open (paused when the tab is hidden) and shows "as of". A location update outside a site's radius but within radius + min(accuracy, 100 m) of the nearest site is recorded as office with an "approx" flag (no reason, nothing to approve, no alert). The day timeline shows each reading's accuracy and distance from the nearest site; HR/Admin get a "Location check" table (time, recorded status, nearest site, distance, radius, accuracy, why). Rows recorded before this change keep their stored status.
- AR: قائمة الموظفين: الحالة المباشرة تلتف على سطرين (لا تُقطع؛ النص الكامل عند الوقوف عليها، وفي بطاقات الهاتف كذلك)، وبعد «تحديث الموقع» تقول أين الشخص من آخر تحديث موقع بعد آخر حضور — «في <الموقع> منذ 10:40»، «خارج المكتب منذ 09:25»، «مهمة خارجية منذ …»، «في المكتب (تقريبي) منذ …». تتحدّث القائمة كل دقيقة والصفحة مفتوحة وتعرض «حتى الساعة». تحديث الموقع خارج نطاق الموقع لكن ضمن النطاق + الدقة (حتى 100 م) من أقرب موقع يُسجَّل «في المكتب» مع علامة «تقريبي» (بلا سبب ولا موافقة ولا تنبيه). مسار اليوم يعرض دقة كل قراءة والمسافة من أقرب موقع، وللموارد البشرية والمسؤول جدول «تفاصيل الموقع». ما سُجّل قبل التغيير يبقى كما سُجّل.
- Rule: inside = distance ≤ radius; approximate inside = distance ≤ radius + min(accuracy, 100 m); otherwise outside (reason + approval as before). The staff list status uses the latest location update after the last check-in.
- HR 2.0 phase: 4 (attendance / locations) — same margin rule; live staff status with minute refresh.
- Migrate: `att_locations.flags` may hold `{code:"approx", d, acc, r}`; `outside` flags now carry `d` (metres to nearest site) and `acc`. Older rows: distance can be recomputed from lat/lng and the sites.

## 2026-12-16 · 8ac8f32 (permissions page tabs)
- EN: The Permissions page has one row of tabs — All · Early leave · Late arrival · Personal break · External work task · Remote work · Business trip — each with its count. A tab filters the page: its own table columns (cards on a phone), the monthly allowance card on the permission tabs only, and "+ New request" opens that type's form directly (on All, a short list of the types). The duplicate type buttons are gone. Remote work, external tasks and business trips open inside Permissions (the menu stays on Permissions); the old addresses (#/attendance/remote, #/attendance/mission, #/trip/new) redirect there. The last tab is remembered per person; #/permissions?type=<tab> links straight to a tab; Back from a form or a request returns to the same tab.
- AR: صفحة «الاستئذانات» فيها صف تبويبات واحد — الكل · مغادرة مبكرة · تأخير في الحضور · استئذان خلال الدوام · مهمة عمل خارجية · عمل عن بعد · رحلة عمل — وعلى كل تبويب عدده. التبويب يحدد ما تحته: جدول بأعمدته (بطاقات على الهاتف)، وبطاقة رصيد الاستئذان في تبويبات الاستئذان فقط، و«+ طلب جديد» يفتح نموذج النوع مباشرة (وفي «الكل» قائمة قصيرة بالأنواع). أُزيلت أزرار الأنواع المكررة. العمل عن بعد والمهمة الخارجية ورحلة العمل تُفتح داخل الاستئذانات (والقائمة تبقى على «الاستئذانات»)، والروابط القديمة تُحوَّل إليها. يُحفظ آخر تبويب لكل شخص، ويمكن الربط بتبويب مباشرة، و«رجوع» من النموذج أو الطلب يعيد للتبويب نفسه.
- Rule: rules, approvals and balances unchanged; approved remote-work days, external tasks and trips still show in My attendance and the attendance reports.
- HR 2.0 phase: 3 (permissions) / 4 (remote work, external tasks, trips) — build Permissions as one page with these tabs.
- Migrate: nothing (screen only); the per-person last tab is kept in the browser (`hr_perm_tab_<userId>`).

## 2026-12-16 · edd8486 (compensation choices on hold)
- EN: New switch in Settings › Business trips & compensation, "Compensation choices" — OFF by default (Admin only, logged). While OFF, approvals are Approve / Reject / Return as before; overtime and trip forms ask no compensation preference; approved overtime goes to the HR queue and the Accounts report as approved hours with the multipliers; trips keep the chain, no check-in and mission allowances, and their rest days/holidays are recorded on the request with no decision. Requests that were waiting for a compensation decision were settled "as before" (owner's decision) and never come back when the switch is turned ON. Nothing deleted; decided compensation is kept and still shown.
- AR: مفتاح جديد في الإعدادات › رحلات العمل والتعويض «تفعيل خيارات التعويض» — متوقف افتراضياً (للمسؤول فقط، ومُسجَّل). أثناء توقفه: الموافقة «موافقة / رفض / إعادة» كما كانت؛ نموذجا العمل الإضافي والرحلة لا يسألان عن تفضيل التعويض؛ العمل الإضافي المعتمد يذهب لقائمة الموارد البشرية وتقرير الحسابات ساعاتٍ معتمدة بالمعاملات؛ الرحلات كما بُنيت (السلسلة، بلا تسجيل حضور، علاوات المهمة)، وأيام الراحة والعطل فيها تُسجَّل على الطلب بلا قرار. الطلبات التي كانت تنتظر قرار تعويض سُوّيت «كما كانت» (قرار المالك) ولا تعود عند تشغيل المفتاح. لم يُحذف شيء؛ التعويض المقرَّر سابقاً باقٍ ويظهر.
- Rule: with the switch OFF, overtime is paid by hours × multipliers (Accounts report); trip rest days are only recorded and must be decided (pay or time off, Art. 71–72) before payroll — see compliance N13. Turning ON brings the full compensation flow back for new requests only.
- HR 2.0 phase: 3/4 (compensation for trips and overtime) — build it with the same on/off setting until the owner decides the method.
- Migrate: setting `comp_enabled`; on each request `details.comp.held` {at, by, reason "switch_off", before: stage/pref/proposed/proposal/steps} and `details.comp.on_hold` (trip rest days waiting for a decision); the log action `settled_as_before`.

## 2026-12-16 · (approvals as a table)
- EN: The Approvals list (#/approvals) is a table: a sticky heading row (Employee · Type · Date and time · Status · Decision · Action) over rows that share one set of column widths; the action column is always kept, even when a row has no button. Long names wrap in their column, dates and numbers read left to right, the open arrow stays at the row end. Clicking Employee, Date and time or Status sorts (a second click reverses); the sort list gained “Z–A”, “latest start” and “by status”. Narrow screens keep the request cards (type, name, date, status, decision, buttons). The opened details no longer repeat the date, length, my decision date or the status; “Status now” shows only when the request moved on after my decision.
- AR: قائمة الموافقات صارت جدولاً: صف عناوين ثابت أثناء التمرير (الموظف · النوع · التاريخ والوقت · الحالة · القرار · إجراء) فوق صفوف بعرض أعمدة واحد، وعمود الإجراء محجوز دائماً حتى لو لم يكن في الصف زر. الأسماء الطويلة تلتف داخل عمودها، والتواريخ والأرقام من اليسار لليمين، وسهم الفتح في آخر الصف. الضغط على الموظف أو التاريخ والوقت أو الحالة يرتّب (والثانية تعكس)، وأُضيف إلى قائمة الترتيب «عكسي» و«الأحدث بداية» و«حسب الحالة». الشاشات الضيقة تبقى بطاقات. التفاصيل عند فتح الصف لا تكرر التاريخ والمدة وتاريخ القرار والحالة، و«حالة الطلب الآن» تظهر فقط إذا تغيّرت بعد قراري.
- Rule: An approver scans one column per field; the Decision column shows who decided (the approver) and when. HR queue and the requests log were not changed: they don't use this row.
- HR 2.0 phase: 3 (calendar, leave & permissions) — approvals screen
- Migrate: none (the sort choice lives in the address: ?sort=emp|emp_desc|start|start_desc|status|status_desc|old|new)

## 2026-12-16 · (deputy = staff only)
- EN: The deputy list (cover while away, and the deputy on a leave request) offers and accepts only active logins of current employees, plus CEO/Chairman logins; admin-only logins are left out.
- AR: قائمة النائب (أثناء الغياب، وفي طلب الإجازة) تعرض وتقبل حسابات الموظفين الحاليين فقط، مع الرئيس التنفيذي ورئيس المجلس؛ حسابات الإدارة وحدها مستبعدة.
- Rule: A deputy is always a person on staff.
- HR 2.0 phase: 3 (calendar, leave & permissions) — approver cover
- Migrate: none (existing cover rows stay as they are)

## 2026-12-16 · (approvals fixed columns)
- EN: Approvals rows use fixed columns (name · date · status · buttons), so they line up and stay in place after a decision.
- AR: صفوف الموافقات بأعمدة ثابتة (الاسم · التاريخ · الحالة · الأزرار)، فتصطف ولا تتحرك بعد البت.
- Rule: Approvers scan one column per field down the list.
- HR 2.0 phase: 3 (calendar, leave & permissions) — approvals screen
- Migrate: none

## 2026-12-16 · (approvals row layout)
- EN: Approvals rows: the type badge sits above the full employee name; date and time on separate lines; the reason moved out of the row into the opened details.
- AR: صفوف الموافقات: نوع الطلب فوق اسم الموظف كاملاً، والتاريخ والوقت في سطرين، والسبب انتقل من الصف إلى التفاصيل عند فتحه.
- Rule: An approver sees who, what type, when and the status at a glance; the reason is read by opening the row.
- HR 2.0 phase: 3 (calendar, leave & permissions) — approvals screen
- Migrate: none

## 2026-12-16 · (revert) sign-in back to the dev shared password
- EN: On dev, sign-in is back to how it was: the shared password 2026 opens any staff account from the list every time, with no forced change; own passwords, "Forgot password" and the reset link (WhatsApp with the general template, e-mail), the users Excel import/export and the backup without media were taken off dev. All of it is kept on the branch feature/password-reset (tag backup/dev-before-login-revert-2026-12-16) to be tried later.
- AR: في النسخة التجريبية عاد الدخول كما كان: كلمة المرور المشتركة 2026 تفتح أي حساب موظف من القائمة في كل مرة دون تغيير إجباري؛ ورُفعت كلمات المرور الخاصة و«نسيت كلمة المرور» ورابط إعادة التعيين، واستيراد وتصدير المستخدمين بملف Excel، والنسخة بلا مستندات وصور. كل ذلك محفوظ في الفرع feature/password-reset ليُجرّب لاحقاً.
- Rule: nothing in the database was changed by the revert. Migrations 82 and 83 stay as empty placeholders on dev (the dev database already ran them: users.pw_chosen_at and the pw_resets table exist there, unused); bring the real ones back from feature/password-reset in the same places when it is merged.
- HR 2.0 phase: NEW — not in plan (accounts and sign-in) — the entries below for 2b27b05 / 90230e5 describe the parked work on feature/password-reset.
- Migrate: nothing.

## 2026-12-16 · 5a60ab5 (Approvals as a list)
- EN: Approvals is a list: one row per request (person, type, dates and length, reason, status, days waiting) that opens for its details; check-ins outside the sites (one row per person per day) and compensation to decide join the same list. Statistics on top (waiting, waiting over 3 days, approved / rejected / returned by me this month, each clickable). Tabs Waiting for me / Decided / All — what the approver decided stays listed with their decision, its date, their note and the request's status now. Search by name or number, filters by type, status and dates, sorting (oldest first by default), kept in the page's link; on a phone the filters fold behind one button. Tick several → "Approve selected".
- AR: الموافقات قائمة: صف لكل طلب (الموظف، النوع، التاريخ والمدة، السبب، الحالة، أيام الانتظار) يُفتح لتفاصيله، وتنضم إليه تسجيلات الحضور خارج المواقع (صف لكل شخص في اليوم) والتعويضات بانتظار القرار. إحصائيات في الأعلى (بانتظاري، أكثر من 3 أيام، ما وافقتُ عليه ورفضتُه وأعدتُه هذا الشهر، وكلها قابلة للضغط). تبويبات بانتظاري / تم البت فيها / الكل — يبقى ما بتّ فيه المعتمِد مع قراره وتاريخه وملاحظته وحالة الطلب الآن. بحث بالاسم أو الرقم، وفلاتر بالنوع والحالة والتاريخ، وترتيب (الأقدم أولاً افتراضياً)، تبقى في رابط الصفحة؛ وعلى الهاتف تُطوى الفلاتر خلف زر. تحديد عدة طلبات ← «موافقة على المحدد».
- Rule: bulk is approval only, each item through the normal approve path (same checks, routing, notifications, audit); never for extra time, compensation, or sick leave without its certificate; reject / return stay one by one with a reason. "Decided" = requests with a decision event by me (approved, rejected, returned, approved and passed on, or a compensation step), never my own requests; check-ins I accepted / rejected. Waiting over 3 days is counted from the day sent. A decision can't be changed from this list (cancel / HR correction as before).
- HR 2.0 phase: Phase 3 (Leave & approvals) — build the approvals inbox this way from the start; check-ins part of Phase 4 (Attendance).
- Migrate: nothing new — "Decided" reads request_events (actor_user_id, action, at, comment) and att_checkins / att_locations decided_by, decided_at, flag_by, flag_at; keep those when migrating.

## 2026-12-15 · f51fea4 (update location during the day; reason at a late check-out)
- EN: While checked in, staff press "Update location" to record where they are and when (same checks as the check-in: location, then Face ID or the photo). At a work site → In the office; outside → a short reason and the manager reviews it in the day's card in Approvals (one card per person per day, never one per update); an approved external task or business trip covering now → External task, no reason. Coming back to the office records "In the office" with nothing new to approve. The attendance record (person, manager, HR) has a 🧭 day timeline: check-in → each update (place, time, how long, inside/outside, map) → check-out. "Where is everyone now" shows Outside the office / External task from the latest update. "I'm still working" no longer asks a reason: it pauses the check-out reminders (Settings, 60 min) then one more. A check-out more than N minutes after the shift (Settings, 30) asks once for a type and reason: Overtime → the existing overtime request with the employee's compensation preference; Finishing a task / Personal → kept on the day as information, no pay. Settings › Attendance › During the day: on/off, the minutes, the pause.
- AR: أثناء الحضور يضغط الموظف «تحديث الموقع» لتسجيل مكانه ووقته (بنفس تحقق الحضور). في موقع العمل ← في المكتب؛ خارج المواقع ← سبب قصير ويراجعه المدير في بطاقة اليوم في الموافقات (بطاقة واحدة لكل شخص في اليوم)؛ مهمة خارجية أو رحلة عمل معتمدة تغطي الوقت ← مهمة خارجية دون سبب. العودة إلى المكتب تُسجَّل «في المكتب» دون موافقة جديدة. في سجل الحضور 🧭 مسار اليوم: الحضور ← كل تحديث ← الانصراف. «أين الجميع الآن» تُظهر خارج المكتب أو مهمة خارجية. «ما زلت في العمل» يوقف التذكيرات فقط (60 دقيقة ثم تذكير واحد). الانصراف بعد 30 دقيقة من نهاية الدوام يطلب النوع والسبب مرة واحدة: عمل إضافي ← طلب العمل الإضافي مع التعويض المفضّل؛ إنهاء مهمة أو شخصي ← للمعلومية دون أجر.
- Rule: a location update is never a punch (hours come from check-in / check-out); recorded only on a button press, never in the background; outside & not covered → reason + pending review (accept / not accept, comment optional); office or covered → no review. Late check-out (> extra_after_min) requires extra_type + extra_reason; overtime only via the overtime request (Art. 71 compensation rules, 12-hour flag); under 18 no overtime type (Art. 100); "finishing a task" unpaid only when the person stayed by choice (compliance N11). Retention: places 1 year, photos 90 days.
- HR 2.0 phase: Phase 4 (Attendance).
- Migrate: att_locations (employee_id, date, at, lat, lng, accuracy_m, site_id, status office|outside|task, reason, trip_request_id, photo_file_id, verified, checks, flags, approval, decided_by/at, decision_note, device_id, ip, user_agent, created_at); att_checkins.extra_type / extra_note; setting att_day {loc_on, extra_after_min, snooze_min}; att_reminders kinds "stay" (HH:MM) and "stay_after". Not yet in the HR backup file (att_locations).

## 2026-12-15 · fae3db4 (my notification channels)
- EN: In My profile › My notifications everyone chooses WhatsApp and e-mail for each group of notifications for themselves. Admin's choice per group (Settings › WhatsApp & E-mail) is the company default until the person changes it; "Back to the company default" restores it. WhatsApp still only for Admin's audience; e-mail needs a connected HR mailbox and an address on the profile; the portal keeps every notification.
- AR: من «ملفي» ← «إشعاراتي» يختار كل شخص الواتساب والبريد لنفسه لكل مجموعة إشعارات. اختيار مسؤول النظام لكل مجموعة هو الافتراضي للشركة إلى أن يغيّره الشخص، وزر «العودة إلى الافتراضي للشركة» يعيده. يبقى الواتساب لجمهور المسؤول فقط، والبريد يحتاج صندوق الموارد البشرية مربوطاً وبريداً في الملف، وكل الإشعارات تبقى في البوابة.
- Rule: per person and group, channel = own override else Admin's notice mode; both → both, WhatsApp only → WhatsApp (falls back to e-mail if WhatsApp can't reach), e-mail only → e-mail, neither → portal only. An override equal to the default is not stored. The master "Turn off for me" (wa_off) still stops all WhatsApp.
- HR 2.0 phase: Notifications & messaging.
- Migrate: employees.notice_prefs (JSON {group: {wa, email}}); wa_off_groups is folded into it and no longer written.

## 2026-12-15 · b7bae71 (correct a balance history entry)
- EN: HR and Admin can correct an entry of a person's balance history in the profile — opening balance, adjustment, yearly entitlement, cap exception: the days (and an adjustment's date) with a reason — or delete an adjustment entered by mistake. The row shows "Edited" with the first value struck through; it is audited and the person is notified in the app.
- AR: يمكن للموارد البشرية ومسؤول النظام تصحيح قيد في حركة رصيد الموظف من ملفه — الرصيد الافتتاحي أو التعديل أو الاستحقاق السنوي أو استثناء السقف: عدد الأيام (وتاريخ التعديل) مع السبب — أو حذف تعديل أُدخل بالخطأ. يظهر القيد «معدَّل» مع القيمة الأولى مشطوبة، ويُسجَّل في سجل النشاط ويُشعَر الموظف.
- Rule: editable = no request_id and kind in opening / adjustment / annual_credit / cap_exception; delete = adjustment only; annual_credit ≥ 30 days (Art. 78); request rows, accrual (recomputed monthly), encashment (consent, Art. 81), cap_forfeit and comp_expiry locked; `ledger.adjust` permission and not on one's own record (Admin excepted). Audit actions `ledger.edit` / `ledger.delete`.
- HR 2.0 phase: Leave & balances.
- Migrate: leave_ledger.edited_by, edited_at, edit_note, orig_minutes (the first value, kept across edits).

## 2026-12-15 · 9c6af12 (leave documents optional, sick certificate before approval)
- EN: Any leave request can be sent without a document. Marriage, bereavement, paternity, maternity, Hajj, Umrah, exam and patient-care leave can be approved without one; the history then shows "Approved without a supporting document" and it can be attached later. Sick leave can be sent first with the medical certificate attached later, but it can't be approved until it is attached. In Approvals the "No document" badge is red for sick leave and grey for the others.
- AR: يمكن إرسال أي طلب إجازة دون مستند. ويمكن الموافقة على إجازات الزواج والوفاة والأبوة والأمومة والحج والعمرة والامتحانات ومرافقة المريض دونه، ويُسجَّل في سجل الطلب «وافق دون مستند مؤيد» ويمكن إرفاقه لاحقاً. أما الإجازة المرضية فتُرسل وتُرفق الشهادة لاحقاً، ولا يُوافق عليها قبل إرفاقها. وفي «الموافقات» شارة «بدون مستند» حمراء للمرضية ورمادية للبقية.
- Rule: leave type flags — `proof` = a document is asked for (optional); `proofRequired` = needed before approval (sick only, Art. 47). Approving a `proof` type without a file adds the request event `approved_no_doc`. Owner's decision 2026-12-15 (Art. 84 proof made optional) — compliance doc §8.
- HR 2.0 phase: Leave & approvals.
- Migrate: request_events rows with action `approved_no_doc`; the per-type proof / proofRequired flags.

## 2026-12-15 · 7fdcb54 (Own check-in locations in the profile)
- EN: HR and Admin add check-in locations for one person in their profile (name, Google Maps link or coordinates, radius 30–2000 m, optional "until" date, note). A check-in there counts as inside for that person only, as well as at the company's work sites; the site's name shows on the day (ended ones too). The person and their managers see the list read-only; every change is in the activity log (old → new). HR can now read a Google Maps link (before: Admin only).
- AR: تضيف الموارد البشرية ومسؤول النظام مواقع لتسجيل الحضور لموظف واحد من ملفه (الاسم، رابط خرائط Google أو الإحداثيات، نصف القطر 30–2000 م، تاريخ «حتى» اختياري، ملاحظة). يُحتسب التسجيل فيه داخل الموقع لهذا الموظف وحده إضافة إلى مواقع الشركة، ويظهر اسم الموقع في يومه. يراها الموظف ومديره دون تعديل، ويُسجَّل كل تعديل.
- Rule: a person's check-in is compared with the company sites plus their own sites in force that day (no end date, or not past it); only HR / Admin change them; at most 10 per person.
- HR 2.0 phase: Attendance & hours (check-in sites per person / assignment); NEW — not in plan as a profile item.
- Migrate: employees.checkin_sites (JSON list: id p-…, name_ar, name_en, lat, lng, radius_m, until, note); att_checkins.site_id may hold a "p-…" id that refers to that list.

## 2026-12-15 · a17ab3d (Contract annexes numbered 1–3; template v5)
- EN: The commission annex is named «Commissions and Incentives Annex» (no number); Article 7 and Annex 2 refer to it by name; the policies acknowledgement is Annex 3. A contract without commission goes Annex 1, 2, 3 with no reference to a missing annex. Template version 5 (uploaded by HR, approved by Admin; not in the repo).
- AR: أصبح ملحق العمولة باسم «ملحق العمولات والحوافز» دون رقم، وتشير إليه المادة السابعة والملحق الثاني بالاسم، وصار إقرار استلام السياسات «الملحق الثالث»، فالعقد الخالي من العمولة ملاحقه 1 و2 و3 دون إشارة إلى ملحق غير موجود. الإصدار 5 من القالب.
- Rule: optional sections are named, never numbered; numbered annexes stay continuous whatever is left out.
- HR 2.0 phase: Recruitment & contracts (contract generation).
- Migrate: template versions as they are; Settings label «سياسات الملحق 3» (policy versions unchanged).

## 2026-12-15 · 30c4421 (Contract: only the term that applies; template v4)
- EN: The printed employment contract shows only the Article 4 option of its type (unlimited, or fixed term with end date and non-renewal notice); the "choose one option" note never prints. Template version 4 (uploaded by HR, approved by Admin, never in the repo) leaves out Annex 3 when there is no commission and states the non-Omani gratuity in Article 21 (Art. 61).
- AR: يُظهر عقد العمل المطبوع خيار المادة الرابعة المنطبق على نوعه فقط (غير محدد المدة، أو محدد المدة مع تاريخ الانتهاء ومهلة عدم التجديد)، ولا تُطبع عبارة «اختر أحد الخيارين». والإصدار 4 من القالب يحذف الملحق الثالث عند عدم وجود عمولة، وينص في المادة 21 على مكافأة نهاية الخدمة لغير العماني (المادة 61).
- Rule: template rows carry markers {{only_fixed}}, {{only_unlimited}}, {{only_non_omani}}, {{template_note}}; a marked row prints only for that contract type / nationality; {{commission_annex_start}}…{{commission_annex_end}} wrap the commission annex. Non-Omani contracts state the Art. 61 gratuity.
- HR 2.0 phase: Recruitment & contracts (contract generation); End of service (gratuity per Art. 61).
- Migrate: contract templates and versions as they are; the row markers are part of the template contract (docs/contracts/README.md).

## 2026-12-15 · d563873 (My notifications in My profile)
- EN: Notification settings are in My profile › My notifications (under my devices): the pop-up on this device, and for each group the Portal / WhatsApp / E-mail icons side by side with tick boxes (name on hover). Portal is always on, WhatsApp is the person's own tick, e-mail is as management set it. Settings › WhatsApp & E-mail uses the same icons. The Notifications page links to it.
- AR: إعدادات الإشعارات في «ملفي» ← «إشعاراتي» (تحت «أجهزتي»): التنبيه على هذا الجهاز، ولكل مجموعة شعارات البوابة وواتساب والبريد متجاورة بعلامات (الاسم عند مرور المؤشر). البوابة دائماً، وواتساب علامة الموظف، والبريد كما حددته الإدارة. والإعدادات ← واتساب والبريد بالشعارات نفسها. وصفحة الإشعارات فيها رابط إليها.
- Rule: a person controls only their WhatsApp per group; e-mail per group is Admin's; every notification stays in the portal.
- HR 2.0 phase: NEW — not in plan (notifications / profile).
- Migrate: nothing new (`employees.wa_off`, `wa_off_groups`; settings `notice_channels`).

## 2026-12-15 · 613a06c (Message channels as tick boxes)
- EN: Settings › WhatsApp & E-mail uses tick boxes: each message WhatsApp and/or E-mail (at least one); each notification group Portal (always on) plus WhatsApp and/or E-mail. A stray "null" above the table is gone.
- AR: أصبحت الإعدادات ← واتساب والبريد بعلامات اختيار: لكل رسالة واتساب و/أو البريد (واحدة على الأقل)؛ ولكل مجموعة إشعارات البوابة (دائماً) مع واتساب و/أو البريد. وأُزيلت كلمة «null» فوق الجدول.
- Rule: the portal always keeps every notification; messages are any mix of WhatsApp and e-mail; stored as one word (both / whatsapp / email / portal).
- HR 2.0 phase: NEW — not in plan (notifications / messaging settings).
- Migrate: nothing new (`msg_channels`, `notice_channels` as before).

## 2026-12-15 · 35cac0a (Portal notifications by group)
- EN: Admin chooses, for each group of portal notifications (check-in alerts, requests and approvals, attendance reminders, profile and documents, recruitment and onboarding, other), WhatsApp, E-mail, Both or Portal only. Each person can turn WhatsApp off for any group on the Notifications page. Flagged check-in alerts (outside work sites / unverified) go by message to the direct manager only; HR sees them in the portal.
- AR: يختار مدير النظام لكل مجموعة من إشعارات البوابة (تنبيهات تسجيل الحضور، الطلبات والموافقات، تذكيرات الحضور، الملف والمستندات، التوظيف والتهيئة، أخرى) واتساب أو البريد أو كليهما أو البوابة فقط. ويستطيع كل شخص إيقاف الواتساب لأي مجموعة من صفحة الإشعارات. وتنبيهات التسجيل المعلَّم (خارج مواقع العمل أو غير موثق) تصل بالرسائل للمدير المباشر فقط، والموارد البشرية تراها في البوابة.
- Rule: every notification is saved in the portal (and the device pop-up); messages follow the group's choice (`notice_channels`, default = the "general" message channel) and the person's `wa_off_groups`; the group comes from `msg.group` or the link (`server/notice-groups.mjs`).
- HR 2.0 phase: NEW — not in plan (notifications / messaging settings).
- Migrate: setting `notice_channels` `{group: whatsapp|email|both|portal}`; `employees.wa_off_groups` (JSON list) next to `wa_off`.

## 2026-12-15 · da6c474 (Labour Law N1–N8)
- EN: Work done is always compensated (no "no compensation"; rest days in a trip always count; unused replacement leave is paid at expiry, with a reminder a week before). Shifts 10–5 / 10–6 now have a 1-hour break with the same end times; settings refuse more than 8 work hours, a day over 6 h without an hour's break, Ramadan over 6 h, and multipliers under ×1.25 / ×1.5. Under-18s: 6 work hours, no extra time or holiday work; no contract under 15. Terminating someone on maternity / nursing / sick leave needs the lawful reason (audited).
- AR: العمل الذي تمّ يُعوَّض دائماً (لا «بلا تعويض»؛ أيام الراحة في الرحلة تُحتسب دائماً؛ الإجازة البديلة غير المستخدمة تُصرف أجراً عند انتهائها مع تذكير قبلها بأسبوع). ورديتا 10–5 و10–6 فيهما ساعة راحة وأوقات الانصراف كما هي؛ والإعدادات ترفض أكثر من 8 ساعات عمل، أو يوماً فوق 6 ساعات بلا ساعة راحة، أو رمضان فوق 6 ساعات، أو معاملاً أقل من ×1.25 / ×1.5. من هم دون 18: 6 ساعات عمل، بلا عمل إضافي أو عمل في العطل؛ ولا عقد لمن دون 15. وإنهاء خدمة من في إجازة أمومة أو سنة رضاعة أو إجازة مرضية يتطلب السبب القانوني (يُسجَّل).
- Rule: Art. 70–72, 98–100, 12 — compensation options are only leave or pay; `comp.expired.to_pay` rows go to the overtime report; shift work_hours ≤ 8, break ≥ 60 when > 6 h; `ramadan_hours` 4–6; `overtime_rate_day` ≥ 1.25, `overtime_rate_night` ≥ 1.5; `isJuvenile(dob)` caps the shift and refuses overtime / comp_day / stay; `protectedNow` + `nursingOn` → 409 `protected` unless `termination_reason` (≥ 10 chars).
- HR 2.0 phase: Attendance & hours, Overtime, Leave (replacement leave), Contracts / Recruitment (age), Termination (Art. 12) — see section 13 of `docs/compliance/oman-labour-law-2023-check.md`.
- Migrate: stored `shifts` (break 60, end time kept), `ramadan_hours`, multipliers; `requests.data.comp.expired` (`to_pay`, `minutes`, `date`) and `comp.expiry_reminded`; the termination reason in `audit_log` (`employee.status`); `employees.dob` is required for the juvenile check.

## 2026-12-15 · 75864e2 (Labour law: second review and per-phase notes)
- EN: Docs only. A second review of the portal against the Labour Law found eight more points (N1–N8, waiting for the owner's decision), and section 13 of the compliance check lists what the law asks of each future phase.
- AR: توثيق فقط. مراجعة ثانية للبوابة مقابل قانون العمل وجدت ثماني نقاط أخرى (N1–N8، بانتظار قرار المالك)، والقسم 13 من ملف الامتثال يبين ما يطلبه القانون في كل مرحلة قادمة.
- Rule: no code change yet. Open: no "no compensation" for work done; replacement leave never expires unpaid; rest days in trips always count; ≤ 8 h/day with an hour's rest and ≤ 6 h in a row; Ramadan ≤ 6 h; overtime multipliers ≥ 1.25 / 1.5; juveniles (Art. 98–100); arbitrary dismissal (Art. 12).
- HR 2.0 phase: all phases — read section 13 of docs/compliance/oman-labour-law-2023-check.md before each phase.
- Migrate: nothing.

## 2026-12-15 · aa7acbb (Labour Law fixes L1–L9)
- EN: The portal now follows the Oman Labour Law on nine points: marriage leave 3 days for each marriage; extra time on a rest day or holiday at least one daily basic wage (replacement leave a full day); a working day over 12 hours flagged; contract probation at most 3 months and none on a renewal; notice, annual leave and non-renewal notice at least 30 days; a warning on a fixed-term contract past 5 years; the nursing hour (1 h a day for a year after maternity leave).
- AR: أصبحت البوابة تتبع قانون العمل العُماني في تسع نقاط: إجازة الزواج 3 أيام لكل زواج؛ العمل في يوم الراحة أو العطلة لا يقل عن أجر يوم أساسي (والبديل يوم كامل)؛ تنبيه عند تجاوز يوم العمل 12 ساعة؛ التجربة 3 أشهر كحد أقصى وبلا تجربة عند التجديد؛ الإشعار والإجازة السنوية وإشعار عدم التجديد 30 يوماً على الأقل؛ تنبيه للعقد المحدد المدة فوق 5 سنوات؛ ساعة الرضاعة لمدة سنة بعد الأمومة.
- Rule: RD 53/2023 Art. 84(2) marriage each time; Art. 72 off-day work = +100% daily basic wage or 1 day off per day (paid_min = max(hours × night rate, 480)); Art. 71 basic + extra ≤ 12 h/day (flag, not refuse; day = first arrival → end of extra time); Art. 37 probation ≤ 3 months, once per employer (renewal / type change → 0; company change = new employer); Art. 38/36/78 notice, non-renewal, annual leave ≥ 30 days (0 = default 30); Art. 34–35 fixed-term ≤ 5 years from service_from (warning); Art. 76 nursing hour 60 min/day for 1 year after an approved maternity leave's end (or up to employees.nursing_until), start or end (employees.nursing_when), shift end − 60 (and start + 60 for "start").
- HR 2.0 phase: Phase 2 (leave & attendance, contracts) — the law checks belong in the rules engine.
- Migrate: employees.nursing_when, employees.nursing_until; leave_requests.details.comp.off_day on overtime; contract fields.terms limits (lawChecks in server/contract-fields.mjs).

## 2026-12-15 · 2351f34 (labour-law-official-text)
- EN: The official Arabic text of the Labour Law (RD 53/2023, Gazette 1504) is in docs/compliance, with an article → page map and a review of the portal: nine open points (marriage leave once-only, rest-day/holiday extra time, 12-hour day, probation ≤ 3 months once, notice ≥ 30 days, non-renewal ≥ 1 month, annual leave ≥ 30, fixed-term ≤ 5 years, nursing hour).
- AR: النص العربي الرسمي لقانون العمل (م.س 53/2023، الجريدة الرسمية 1504) أصبح في docs/compliance مع خريطة المواد والصفحات ومراجعة للبوابة: تسع نقاط مفتوحة (إجازة الزواج مرة واحدة، العمل في أيام الراحة والعطل، حد 12 ساعة، التجربة ≤ 3 أشهر ومرة واحدة، الإخطار ≥ 30 يوماً، عدم التجديد ≥ شهر، الإجازة السنوية ≥ 30، العقد المحدد ≤ 5 سنوات، ساعة الرضاعة).
- Rule: HR 2.0 must follow the official Arabic text and the check in docs/compliance/oman-labour-law-2023-check.md (section 11 lists what is still open).
- HR 2.0 phase: 1 foundation (applies to every phase).
- Migrate: nothing (documents only).

## 2026-12-15 · aeeebfb (company-doc-read)
- EN: Document tracker › Company documents: choosing the file in "Add document" or "Renew" reads it (CR, municipality licence, Chamber of Commerce, lease, insurance …) and fills its type, number, issue and expiry dates for checking before saving.
- AR: متابعة الوثائق › وثائق الشركات: اختيار الملف في «إضافة وثيقة» أو «تجديد» يقرؤه (السجل التجاري، رخصة البلدية، غرفة التجارة، عقد الإيجار، التأمين …) ويعبّئ نوعه ورقمه وتاريخَي الإصدار والانتهاء لمراجعتها قبل الحفظ.
- Rule: Read values are suggestions, never saved by themselves; a field the user changed is never overwritten. Order: PDF text → AI (if on) → server OCR. Only fields of the form are filled (doc_type, number, issue_date, expiry_date, description from a named branch).
- HR 2.0 phase: NEW — not in plan (document tracker: company documents).
- Migrate: nothing (no new columns; the reader is stateless).

## 2026-12-15 · ee664a7 (company-phone-country-code)
- EN: Settings › Companies: the company phone has the country picker and is saved as the full number (+96880008555); the letterhead prints it "+968 8000 8555". The Arabic letterhead preview keeps numbers, e-mail and website left to right (they were shown reversed, 8555 8000 968+).
- AR: الإعدادات › الشركات: لهاتف الشركة اختيار الدولة ويُحفظ كاملاً (‎+96880008555)، وتطبعه الترويسة «‎+968 8000 8555». ومعاينة الترويسة العربية تُبقي الأرقام والبريد والموقع من اليسار إلى اليمين (كانت تظهر معكوسة 8555 8000 968+).
- Rule: A company phone is always saved with its country code and printed with spaces; in any Arabic line a number, e-mail or website is wrapped so it reads left to right.
- HR 2.0 phase: NEW — not in plan (recruitment & contracts: company profiles).
- Migrate: company phones saved before this without a code are read as Omani (+968) when the profile is next saved.

## 2026-12-14 · c948ad8 (contracts: Arabic date order)
- EN: Arabic dates in the contract's Arabic column read «3 يناير 2027» (day, month, year), like the English, instead of «يناير 2027 3»; the same for other Arabic values with numbers.
- AR: التواريخ العربية في العمود العربي من العقد تظهر «3 يناير 2027» (اليوم ثم الشهر ثم السنة) مثل الإنجليزي، بدلاً من «يناير 2027 3»، وكذلك باقي القيم العربية التي فيها أرقام.
- Rule: A field marked for the Arabic side (U+2066 before the placeholder) keeps numbers and English left to right; an Arabic value inside it is wrapped right to left (U+2067 … U+2069). Templates keep the U+2066 mark.
- HR 2.0 phase: 2 (employees & organisation — contracts)
- Migrate: nothing (rendering only; locked contracts get it when their final PDF is made again).

## 2026-12-14 · 74c40f8 (ID reader: family name cut to one letter)
- EN: When the electronic ID copy's coded line ends at a one-letter family name ("AL<H"), the reader takes the full name from the card's printed English name, which wraps onto a second line ("… HAMED AL" / "HARTHY").
- AR: حين ينتهي السطر المرمّز في النسخة الإلكترونية للبطاقة بحرف واحد من اسم العائلة («AL<H»)، يأخذ القارئ الاسم كاملاً من الاسم الإنجليزي المطبوع على البطاقة الذي يمتد إلى سطر ثانٍ («… HAMED AL» / «HARTHY»).
- Rule: The printed English name wins over the cut coded line; a wrapped line joins only when it starts with the letters the coded line kept. Read values stay suggestions HR confirms.
- HR 2.0 phase: 2 (employees & organisation — ID reading)
- Migrate: nothing (reader logic only; names already saved are not changed).

## 2026-12-14 · b44b9c1 (prior-exp-label)
- EN: In the profile updates HR verifies, a change to the experience before Nama now shows "Experience before Nama" instead of the code "f_prior_exp_months".
- AR: في تحديثات الملفات التي تتحقق منها الموارد البشرية، يظهر تعديل الخبرة قبل نماء باسم «الخبرة قبل نماء» بدلاً من الاسم البرمجي «f_prior_exp_months».
- Rule: Every field staff can change in their own profile has a name in Arabic and English (a test checks it).
- HR 2.0 phase: 2 (employee profile — self-service updates).
- Migrate: nothing.

## 2026-12-14 · 8a6bf86 (phone-app-layout)
- EN: On phones the top bar stays at the top, the bottom bar at the bottom, and only the page content between them scrolls; closing the iPhone keyboard can no longer leave the bottom bar in the middle of the screen.
- AR: على الجوال يبقى الشريط العلوي في الأعلى والشريط السفلي في الأسفل، ويتحرك محتوى الصفحة بينهما فقط؛ ولم يعد إغلاق لوحة المفاتيح على الآيفون يترك الشريط السفلي في وسط الشاشة.
- Rule: Signed-in phone screens are a fixed frame (top bar, content, bottom bar); only the content scrolls.
- HR 2.0 phase: 1 (foundation — app shell on phones).
- Migrate: nothing (front-end layout only).

## 2026-12-14 · 7e96923 (ios-bottom-bar)
- EN: On the iPhone (home-screen app), the bottom bar no longer stays raised in the middle of the screen after the keyboard closes or when coming back to the app.
- AR: على الآيفون (التطبيق من الشاشة الرئيسية) لم يعد الشريط السفلي يبقى مرتفعاً في وسط الشاشة بعد إغلاق لوحة المفاتيح أو عند الرجوع إلى التطبيق.
- Rule: On phones the bottom bar is always pinned to the bottom of the screen; on iOS the portal re-places fixed parts after typing and when the app comes back.
- HR 2.0 phase: 1 (foundation — app shell on phones).
- Migrate: nothing (front-end behaviour only).

## 2026-12-14 · c78e5b7 (deputy-optional)
- EN: A manager (or the CEO, or the managers' approver) asking for annual, emergency or Umrah leave may pick a deputy or choose "No deputy"; it is no longer required. With no deputy, requests stay with them. A deputy can still be set later from Approvals › Cover while I'm away.
- AR: يستطيع المدير (أو الرئيس التنفيذي أو معتمد المديرين) عند طلب إجازة سنوية أو طارئة أو عمرة اختيار نائب أو «بدون نائب»؛ لم يعد النائب إلزامياً. وبدون نائب تبقى الطلبات لديه. ويمكن تعيين نائب لاحقاً من «الموافقات» ← «النائب أثناء غيابي».
- Rule: Naming a deputy with one's own leave is optional; when named, the cover covers the leave dates and is removed if the leave is cancelled or rejected. The deputy can't be the person themselves or an inactive login.
- HR 2.0 phase: 3 (leave — approver cover).
- Migrate: nothing (existing `approver_cover` rows stay as they are).

## 2026-12-14 · 40f4bb4 (contract-pictures-full, sign-page-null)
- EN: Signed contracts show the drawn signatures, the company stamp and the QR code at full size (they were cut to one line of text); the contract is a few pages longer. The candidate's signing page no longer shows "null" after the hidden e-mail.
- AR: تظهر في العقود الموقّعة التوقيعات المرسومة وختم الشركة ورمز QR بحجمها الكامل (كانت تُقص بارتفاع سطر واحد)، فيزيد العقد بضع صفحات. ولم تعد كلمة «null» تظهر بعد البريد المخفي في صفحة توقيع المرشح.
- Rule: A paragraph that holds a picture in the contract template always takes the picture's height. Contracts locked before this keep their PDF until it is rebuilt when the MoL contract is linked.
- HR 2.0 phase: 2 (contracts).
- Migrate: nothing; the stored locked PDFs stay as they are.

## 2026-12-14 · 9e0c016 (recruitment-guide)
- EN: A new in-portal guide "Recruitment & contracts guide" (User guides) walks the whole recruitment path in 8 steps, from the vacancy and its link to activation and the MoL contract, with the messages sent at each step. HR and Admin see all of it; the CEO and the Chairman see only the approving and signing part. Searchable, downloadable as PDF; the HR guide points to it. Text only (no screenshots in the public repo).
- AR: دليل جديد داخل البوابة «دليل التوظيف وعقود العمل» (دليل الاستخدام) يشرح مسار التوظيف كاملاً في 8 خطوات، من الوظيفة الشاغرة ورابطها إلى التفعيل وعقد الوزارة، مع الرسائل التي تُرسل في كل خطوة. تراه الموارد البشرية ومدير النظام كاملاً، ويرى الرئيس التنفيذي ورئيس مجلس الإدارة جزء الاعتماد والتوقيع فقط. يمكن البحث فيه وتنزيله PDF، ويشير إليه دليل الموارد البشرية. نص فقط بلا صور.
- Rule: A guide part may list its readers (`roles`); a part without `roles` is for everyone who sees the guide. The recruitment guide is shown to HR, Admin, the CEO and the Chairman only.
- HR 2.0 phase: 2 (recruitment — user guide).
- Migrate: guide content `server/guides/recruitment.json` and the per-part `roles` rule; the guide version seen is kept in the setting `guide_versions`.

## 2026-12-14 · eef51b7 (careers-page)
- EN: A public careers page "الوظائف · Careers" (/#/careers, no sign-in) lists every vacancy still taking applications, newest first — title, department, closing date, number needed — with "Apply" (the vacancy's existing application page), "Copy link" and "Share on WhatsApp", search by title and a department filter; logo, name and phone from Settings › Companies. Its one fixed link and QR code are in Recruitment › Vacancies. Settings › Recruitment has an on/off switch (default on).
- AR: صفحة وظائف عامة "الوظائف · Careers" (/#/careers بلا تسجيل دخول) تعرض كل وظيفة ما زالت تستقبل الطلبات، الأحدث أولاً — المسمى والقسم وآخر موعد والعدد المطلوب — مع "تقدّم الآن" (صفحة التقديم الحالية للوظيفة) و"نسخ الرابط" و"مشاركة عبر واتساب"، وبحث بالمسمى وتصفية بالقسم؛ الشعار والاسم والهاتف من الإعدادات ← الشركات. رابطها الثابت ورمز QR في التوظيف ← الوظائف الشاغرة، ومفتاح تشغيل/إيقاف في الإعدادات ← التوظيف (مفعّل افتراضياً).
- Rule: Only open vacancies with a link and a closing date not passed show; drafts and closed ones never. The page shows no ids, applicant counts, names, salaries or notes. Applying always goes through the vacancy's application page (reCAPTCHA, limits, duplicate check). Turning the page off hides the list only; each vacancy's own link keeps working. The careers QR is for HR only. The careers list is limited to 120 loads a minute per address.
- HR 2.0 phase: 2 (recruitment — public careers page).
- Migrate: setting `recruitment.careers.on` (default true). The fixed link must stay the same (or redirect) so posters and QR codes already printed keep working.

## 2026-12-14 · b97140e (messages-email-whatsapp)
- EN: Every message can go by WhatsApp and e-mail. The Admin connects one HR mailbox with "Sign in with Microsoft" (Graph delegated Mail.Send, User.Read, offline_access; only the refresh token is kept, sealed with AI_SECRET; mail is sent through /me/sendMail so it shows in Sent Items; server SMTP is only the last fallback). Each WhatsApp send has a "Send by e-mail" button showing the address first; Settings › WhatsApp & E-mail sets WhatsApp / E-mail / Both per message type (default Both); a failed or unapproved WhatsApp template falls back to e-mail with the reason logged. One message log for both channels.
- AR: كل رسالة يمكن إرسالها بالواتساب والبريد. يربط المدير بريد الموارد البشرية بتسجيل الدخول بحساب مايكروسوفت (صلاحيات Mail.Send وUser.Read وoffline_access؛ يُحفظ رمز التحديث فقط مشفّراً؛ الإرسال عبر /me/sendMail فيظهر في المرسَل؛ SMTP احتياط أخير فقط). بجانب كل إرسال واتساب زر "إرسال بالبريد الإلكتروني" يعرض العنوان أولاً؛ ومن الإعدادات ← واتساب والبريد تُختار القناة لكل نوع رسالة (الاثنين افتراضياً)؛ وإذا فشل قالب واتساب أو لم يُعتمد يُرسل البريد ويُسجَّل السبب. سجل رسائل واحد للقناتين.
- Rule: Message types are onboarding, contract, otp, interview_invite, interview_reminder, interview_cancelled, application_update, general. Each message goes in the person's language only (subject too; Arabic right-to-left, Nama logo from the default company). Mode "both" tries WhatsApp and e-mail; "whatsapp" still e-mails when WhatsApp can't go; "email" sends only e-mail. WhatsApp templates are named per purpose and language (e.g. nama_interview_invite / nama_interview_invite_en) and a missing named template never falls back to the general template for these messages. Writes to the mailbox are Admin only; status and test e-mail need settings.edit. The sign-page code can be sent to the e-mail on file (shown masked).
- HR 2.0 phase: 1 (foundation — notifications: mailbox connection, channel per message, message log) and 2 (employees & onboarding / recruitment messages).
- Migrate: table `message_log` (at, type, channel, to_addr, to_name, lang, ok, reason, via, title, template, ref, by_user_id, test); settings `ms_mail` (email, name, sealed refresh token — re-sign-in is simpler than moving the token), `msg_channels` (type → whatsapp|email|both); env MS_CLIENT_ID, MS_TENANT_ID, MS_CLIENT_SECRET, MS_REDIRECT_URI. The old `whatsapp_log` setting is no longer written.

## 2026-12-14 · 7545b3e (contract stamp once)
- EN: The signed employment contract carries the company stamp once, under the CEO's signature on the management signature page ({{company_stamp}} in the template). The default number of annexes stamped beside the company signature is now 0 (was 3); HR can still set it in Recruitment settings.
- AR: يحمل عقد العمل الموقّع ختم الشركة مرة واحدة تحت توقيع الرئيس التنفيذي في صفحة توقيع الإدارة، والعدد الافتراضي للملاحق المختومة أصبح 0 بدلاً من 3، ويمكن تغييره من إعدادات التوظيف.
- Rule: One stamp per contract, on the management signature page, unless HR asks for annex stamps.
- HR 2.0 phase: Recruitment & contracts (e-signature).
- Migrate: rec settings stamp_annexes (default 0); template placeholder company_stamp.

## 2026-12-14 · 01f5231 (contract font and letterhead)
- EN: Contract PDFs use the portal's font, Google's Noto Kufi Arabic (with Latin letters), bundled in fonts/ and installed in the server image in place of the Alpine package build. In the Arabic letterhead (Settings › Companies: C.R., phone, e-mail, website) these values keep left-to-right order. The template can carry the letterhead with {{letterhead_en}} and {{letterhead_ar}} (and the C.R. with {{company_cr}}).
- AR: تُطبع العقود بخط البوابة Noto Kufi Arabic (مع الحروف الإنجليزية)، وفي سطر بيانات الشركة بالعربي تبقى الأرقام والبريد والموقع بترتيبها الصحيح.
- Rule: company contact details come from Settings › Companies, not typed in the template.
- HR 2.0 phase: Phase 2 (contracts) — contract rendering.
- Migrate: nothing; the font file (SIL OFL) goes with the PDF renderer.

## 2026-12-14 · f50b2ae (contract annexes in both languages)
- EN: In the employment contract, a bilingual field the template writes bare and only once (Annex 1 "Details", Annex 3 "Agreement" — the shared column) shows Arabic then English on two lines (once if both are the same). Footer QR codes are 1.8 cm (was 2.2) so pages don't spill.
- AR: في عقد العمل، الحقل ثنائي اللغة المكتوب مرة واحدة في القالب (العمود المشترك في الملحق الأول والملحق الثالث) يظهر بالعربية ثم الإنجليزية في سطرين. وصُغّرت رموز QR في التذييل إلى 1.8 سم.
- Rule: a field that also sits in the Arabic column keeps one side per column; dates and amounts unchanged.
- HR 2.0 phase: Phase 2 (contracts) — contract rendering.
- Migrate: nothing; rendering only.

## 2026-12-14 · 66a6dc1 (job titles — upload the approved file)
- EN: HR uploads the job titles proposal Excel management approved (sheet "القائمة المقترحة" with "موافقة الإدارة"; sheet "مطابقة الموظفين" with each person's proposed department and title). A preview shows each row's outcome (add, update, no change, not approved, no decision, needs confirming, error + reason); "Apply" makes a full backup, adds/updates approved titles, sets each person's job_id, job title text and department, keeps the old text, and reroutes waiting requests on a department change.
- AR: ترفع الموارد البشرية ملف Excel للمسميات المعتمد من الإدارة، فتظهر معاينة لكل سطر (يُضاف، يُعدَّل، بلا تغيير، غير موافق، بلا قرار، يحتاج تأكيد، خطأ مع السبب)؛ وعند «تطبيق» تُؤخذ نسخة احتياطية كاملة، وتُضاف المسميات المعتمدة أو تُعدَّل، ويأخذ كل موظف مسماه وقسمه، ويبقى النص القديم، وتُعاد توجيه طلباته المنتظرة عند تغيّر القسم.
- Rule: only rows marked approved are applied; rejected/undecided/unknown department/unknown employee/title not approved are skipped with a reason; a row with a management note is applied only when HR ticks it; the same title twice in a department is an error; nothing changes before Apply; backup first; HR and Admin only.
- HR 2.0 phase: Phase 2, H06 (job titles list) — bulk approval import.
- Migrate: no new fields. Audit actions `job_titles.file` (summary, file name, backup), `jd.create` / `jd.update` / `employee.job_match` with `via: "approved_file"`.

## 2026-12-14 · ef579a6 (job titles as one list)
- EN: Job titles are one fixed list (the job_descriptions table): title in Arabic and English and a department (all required), the job description, active / archived. HR and Admin manage it under Departments, Settings › Organisation and Recruitment › Job descriptions (the same list); every change logged old → new. The profile, New employee (and the full form), vacancies, contracts and the org chart choose the title from the list, filtered by the chosen department with a search — no free typing; the title shows in the user's language. A title in use can't be deleted (archive it; archived titles stay on existing records but aren't offered). "Match job titles" lists each distinct free-text title with its number of people; HR picks a listed title or creates one (prefilled) and applies all at once after an automatic full backup; the old text is kept. The Excel import matches titles by name (Arabic letter forms too) and leaves the rest for that screen.
- AR: المسميات الوظيفية قائمة واحدة ثابتة (جدول job_descriptions): المسمى بالعربية والإنجليزية والقسم (كلها إلزامية) والوصف الوظيفي، فعّال أو مؤرشف. تديرها الموارد البشرية والمسؤول من «الأقسام» والإعدادات › المؤسسة والتوظيف › الأوصاف الوظيفية (القائمة نفسها)، وكل تغيير يُسجّل (القديم ← الجديد). ملف الموظف و«موظف جديد» (والنموذج الكامل) والشواغر والعقود والهيكل التنظيمي تختار المسمى من القائمة مصفّاة حسب القسم مع بحث، بلا كتابة حرة، ويظهر المسمى بلغة المستخدم. المسمى المستخدم لا يُحذف بل يُؤرشف. شاشة «مطابقة المسميات الوظيفية» تعرض كل نص حر مختلف وعدد أصحابه، فتختار الموارد البشرية مسمى من القائمة أو تنشئه، وتطبّق الكل مرة واحدة بعد نسخة احتياطية تلقائية، ويبقى النص القديم. استيراد Excel يطابق المسميات بالاسم ويترك الباقي لهذه الشاشة.
- Rule: A person's job is a title on the list (job_id); free text is only legacy waiting to be matched. A title belongs to one department and has both languages. Titles in use are archived, never deleted. Matching changes nothing until HR applies it, and always after a backup. Signed contracts keep the title they were signed with.
- HR 2.0 phase: Phase 2, H06 (job titles master list).
- Migrate: job_descriptions (id, title_ar, title_en, department_id, data JSON = the job description, active); employees.job_id → the title; employees.job_title = the title's text "English | عربي" (or the unmatched free text); employees.job_title_old = the free text before matching (read-only history); contracts keep their own fields.text.job_title and terms.job_id; audit actions jd.create / jd.update / jd.delete / job_titles.match / employee.job_match; the backup files before-job-titles-*.db.

## 2026-12-14 · 3c4ea01 (business trips and compensation)
- EN: New request type "Business trip": one request for a multi-day trip (dates, country and city, inside/outside Oman, departure and return days, purpose, attachments) through direct manager → HR, and → CEO outside Oman. Approved trip days show as "Business trip" in attendance and reports (no leave, not in compliance); no check-in needed and check-ins during the trip are accepted automatically with their location; day/night allowances per trip day/night. Trips can be shortened, extended (extension request through the same chain) or cancelled before they start. Compensation for rest days/holidays inside a trip and for overtime: employee's preference → each approver's decision (as requested or an alternative; never a bare reject) → final by the configured deciders (leave: HR; pay: HR proposes → CEO, → Chairman above the limit; none: manager or HR with a reason). Outside check-ins grouped per person per day in Approvals with approve/reject all and "turn into a business trip". Settings › Business trips & compensation (Admin edits, HR views, logged old → new).
- AR: نوع طلب جديد «رحلة عمل»: طلب واحد لرحلة من عدة أيام (التواريخ، الدولة والمدينة، داخل/خارج عُمان، يوما السفر والعودة، الغرض، المرفقات) يمرّ على المدير المباشر ← الموارد البشرية، و← الرئيس التنفيذي خارج عُمان. أيام الرحلة المعتمدة تظهر «رحلة عمل» في الحضور والتقارير (بلا خصم إجازة ولا تدخل في الالتزام)، ولا يلزم فيها تسجيل الحضور وتُقبل التسجيلات خلالها تلقائياً مع موقعها، وتُحسب علاوة اليوم والمبيت. يمكن تقصير الرحلة أو تمديدها (بطلب تمديد بالسلسلة نفسها) أو إلغاؤها قبل بدايتها. التعويض عن أيام الراحة والعطل داخل الرحلة وعن العمل الإضافي: تفضيل الموظف ← قرار كل معتمد (كما طُلب أو بديل، لا رفض مجرّد) ← القرار النهائي ممن حُدّد (الإجازة: الموارد البشرية؛ الأجر: الموارد البشرية تقترح ← الرئيس التنفيذي، ← رئيس المجلس فوق الحد؛ بلا تعويض: المدير أو الموارد البشرية مع السبب). تجميع التسجيلات خارج المواقع لكل شخص في اليوم في الموافقات مع قبول/رفض الكل و«تحويل إلى رحلة عمل». الإعدادات › رحلات العمل والتعويض (يعدّلها المسؤول، وتطّلع عليها الموارد البشرية، وكل تغيير يُسجّل).
- Rule: A trip is one request; its days are work, not leave, and not counted against compliance. No pay reaches Accounts before the CEO (and the Chairman above the limit) approves it; Accounts see approved pay only. Not accepting the employee's preference always names the alternative (days/hours, amount, or a reason). Settings changes apply to new requests only; each request keeps a snapshot of the rules. Replacement leave expires after the set months (0 = never); the unused part is withdrawn.
- HR 2.0 phase: Attendance (with the requests/approvals engine and payroll hand-off).
- Migrate: leave_requests of type "trip" with details {country, city, outside_oman, depart_date, return_date, days, nights, rest_days, extends, rules, allowance, rates, comp}; the "comp" object in details of trip and overtime requests (needed, rules snapshot, pref, stage, steps, final, log, expired); setting "trip_rules"; column att_checkins.trip_request_id; ledger kinds comp_credit / comp_expiry linked to the request; audit actions settings.trips, request.comp, request.preference, request.trip_extend, request.trip_shorten, trip.from_checkins.

## 2026-12-14 · bb13caa (interviews: move, cancellation, rejection)
- EN: A scheduled interview (no form submitted yet) has «Change time or place» on its card: the same form as scheduling, filled with its time, type and place, panel and note. Saving tells the panel (in-app/WhatsApp notification with the written-out date and place) and sends the candidate a new invitation in their language (ticked by default when they were invited; HR can untick). A cancelled or done interview can't be moved (409). «Cancel interview» opens a dialog with «Tell the candidate it is cancelled (in their language)», ticked when the candidate was invited. Two new candidate templates, in the candidate's language only and never the general template: `nama_interview_cancelled` / `_en` (body: name, job, date and time) and `nama_application_update` / `_en` (the polite rejection; body: name, job), each with a Send test in Settings › WhatsApp; without a template in their language → e-mail with the same content. Settings › Recruitment › Messages: new «Interview cancelled» text (ar/en). The old two-language candidate message path through the general template is gone; the contract link and signing code are unchanged (sent from the contracts module).
- AR: زر «تغيير الموعد أو المكان» في بطاقة المقابلة المجدولة: يُبلَّغ أعضاء اللجنة وتصل للمرشح دعوة جديدة بلغته (يمكن إلغاء علامتها). «إلغاء المقابلة» يسأل هل يُبلَّغ المرشح بلغته. قالبان جديدان بلغة المرشح فقط: nama_interview_cancelled / _en (الاسم، الوظيفة، الموعد) وnama_application_update / _en للاعتذار (الاسم، الوظيفة)، ولا يُستخدم القالب العام؛ وإلا فبالبريد.
- Rule: every message to a candidate about interviews or the application decision is in their language only and never uses the general template; moving an interview informs the panel and (by default) re-invites the candidate; the candidate learns of a cancellation only when HR ticks it.
- HR 2.0 phase: NEW — not in plan (recruitment: candidate messaging).
- Migrate: WhatsApp setting `purposes.interview_cancelled` / `purposes.application_update`; `recruitment.messages.cancel_ar/en`; no new columns.

## 2026-12-14 · 7f05536 (interview invitations)
- EN: Fix for the candidate's interview invitation, which went through the general notification template with an empty place ("في ." — the place was optional and HR left it empty), an empty HR portal link, Arabic and English in one message and a raw date. Now: the interview type is required — «Head office or a listed place» (Settings › Recruitment places now carry a Google Maps link, sent automatically), «Online» (the Teams/Zoom/Meet link, required, https://) or «Other place» (typed name required + optional Google Maps link) — and only that type's fields show and are kept. Candidates get their own WhatsApp templates, in their language only (never the other language, never the general template, no portal link): `nama_interview_invite` / `nama_interview_invite_en` and `nama_interview_reminder` / `nama_interview_reminder_en`, body {{1}} name, {{2}} job (in their language), {{3}} date and time written out ("الاثنين 14 ديسمبر 2026، الساعة 10:00 صباحاً" / "Monday 14 December 2026, 10:00 AM"), {{4}} place + Maps link, or the meeting link; a Send test for each in Settings › WhatsApp. Without a template in their language → e-mail with the same content in that language; HR's wa.me text is one language too. A reminder goes at 09:00 Muscat the day before to the invited candidate (reminder template) and to the panel members who haven't submitted; not for cancelled/done interviews or closed candidates; once per interview. Changing an interview's time or place resets the reminder and sends a new invitation if the candidate was invited. The interviewers' notifications use the same written-out date. New «Candidate's message language» (auto / Arabic / English; auto = Arabic when there is an Arabic name); the public application form saves the page language. New editable messages in Settings › Recruitment: «Interview reminder» (ar/en); the default invitation text now lists When / Where on their own lines. Unchanged (reported to the owner first): the rejection message and the contract link still use the general template in both languages; no cancellation message is sent.
- AR: إصلاح دعوة المقابلة: كانت تُرسل بالقالب العام بمكان فارغ ورابط بوابة فارغ وباللغتين وبتاريخ خام. الآن نوع المقابلة إلزامي (المكتب الرئيسي أو مكان من القائمة مع رابط خرائط Google المحفوظ، أو عن بُعد برابط الاجتماع، أو مكان آخر مع رابط خرائط)، وتصل الدعوة للمرشح بلغته فقط بقالب خاص (nama_interview_invite / _en) بأربعة متغيرات: الاسم، الوظيفة، التاريخ والوقت مكتوبين، المكان مع الخريطة أو رابط الاجتماع، ولا تُرسل بالقالب العام ولا برابط البوابة؛ وإلا فبالبريد بالمحتوى نفسه. تذكير قبلها بيوم (9 صباحاً) للمرشح (nama_interview_reminder / _en) ولأعضاء اللجنة، لا يُرسل للمقابلة الملغاة، وتغيير الموعد أو المكان يرسل دعوة جديدة. إشعارات اللجنة بالتاريخ المكتوب نفسه. حقل جديد «لغة رسائل المرشح».
- Rule: an interview always has a place or a link; candidates get interview messages only in their own language, only through the interview templates or e-mail — never the general notification template and never a portal link; a cancelled interview is never reminded; a moved interview means a new invitation.
- HR 2.0 phase: NEW — not in plan (recruitment: candidate messaging).
- Migrate: `rec_interviews.kind` (place|online|other; NULL on older rows — derive: place_id set and not "other" → place, "other" → other, else online if online_link), `rec_interviews.maps_url`, `invited_at`, `reminded_at`; `rec_candidates.lang` (ar|en|NULL = auto); setting `recruitment.places[].maps`; `recruitment.messages.reminder_ar/en`; WhatsApp setting `purposes.interview_invite` / `purposes.interview_reminder` (template names + language codes).

## 2026-12-14 · f6b7d8b (4 of 4 — public application link)
- EN: Each open vacancy has a public link (#/apply/<random token>) and a QR code (copy / download PNG / open). The public page (no sign-in, Arabic/English, light/dark) shows the Nama logo, the company name (default company in Settings › Companies), the job title, description, qualifications and closing date. The applicant uploads the civil ID or passport (camera or file; read automatically — only name ar/en, ID number, nationality, date of birth come back; they check and correct), the CV (PDF/Word/photo), and fills name, mobile (country code picker), e-mail, the vacancy's questions and accepts the privacy notice. Protection: reCAPTCHA v2 (site key + secret in Settings › Recruitment, secret sealed and shown by its last 4 only; without keys the form works and Settings warns), honeypot, 10 submits/hour and 30 uploads/hour per IP, 3 per mobile per day (in memory), file type and 10 MB limits, uploads kept 2 hours under a one-time key until submitted, duplicate check (same mobile, civil ID or passport on the same vacancy → friendly message). Nothing about other applicants or internal data is returned. On submit: thank-you screen with reference APP-YYYY-NNNN; a candidate with status new, source `public_link` ("Public link"), shown as «جديد — تقديم إلكتروني · New — online application», linked to the vacancy with the CV, the ID and the answers; HR notified. A closed or past-date vacancy shows «انتهى التقديم · Applications closed». HR still adds candidates by hand.
- AR: لكل وظيفة مفتوحة رابط عام ورمز QR (نسخ، تنزيل، فتح). الصفحة العامة (بلا تسجيل دخول، عربي/إنجليزي، فاتح/داكن) تعرض شعار نماء واسم الشركة والمسمى والوصف والمؤهلات وتاريخ الإغلاق. يرفع المتقدّم البطاقة المدنية أو الجواز (كاميرا أو ملف، تُقرأ تلقائياً ويراجعها) والسيرة الذاتية، ويملأ الاسم والهاتف بمفتاح الدولة والبريد وأسئلة الوظيفة ويوافق على إشعار الخصوصية. الحماية: reCAPTCHA (المفاتيح في الإعدادات، السري مشفّر)، حدود لكل جهاز ورقم، حدود لنوع الملف وحجمه، وفحص التكرار برسالة ودّية. عند الإرسال: شاشة شكر برقم مرجعي، ويصل المرشح بحالة «جديد — تقديم إلكتروني» ومصدر «الرابط العام» مع إشعار للموارد البشرية. الرابط يعرض «انتهى التقديم» عند الإغلاق.
- Rule: applicants enter their own data through the vacancy link; one application per person (mobile / civil ID / passport) per vacancy; the link works only while the vacancy is open and before its closing date; reCAPTCHA keys live only in Settings.
- HR 2.0 phase: NEW — not in plan (recruitment: public careers / application intake).
- Migrate: `rec_vacancies.token`; `rec_candidates.ref_no`, `online`, `answers` (JSON [{id, ar, en, answer}]), `source = 'public_link'`; `rec_files.upload_key/upload_expires` (temporary — nothing to migrate once submitted); setting `recruitment.recaptcha {site_key, secret (sealed)}` — re-enter the secret in HR 2.0, do not copy it in clear.

## 2026-12-14 · f6b7d8b (3 of 4 — vacancies)
- EN: New tab «الوظائف الشاغرة · Vacancies» in Recruitment, before Candidates (the page still opens on Candidates). A vacancy: job from the job titles list (job_descriptions; fills title ar/en and department, editable), department, number needed, job description ar/en and qualifications ar/en («Translate», then «Confirm translation»; opening with an unconfirmed auto-translation is refused; confirmed pairs go to the translation memory), closing date (required), optional questions (ar/en, required or not), status draft → open → closed. Opening gives the link. Each vacancy shows its applicants by stage with counts (link to Candidates filtered by vacancy and stage) and how many came by the link. It closes by itself (checked on every read) when the hired count reaches the number needed or the closing date has passed; HR reopens it with a later date or a higher number (the same link works again). Candidates: a «Vacancy» select (open ones only) in Add / Edit — position, department and job are taken from it when empty; a Vacancy filter in Candidates; existing candidates without a vacancy stay and can be linked later.
- AR: تبويب جديد «الوظائف الشاغرة» قبل «المرشحون»: الوظيفة من قائمة المسميات (تملأ المسمى والقسم)، العدد المطلوب، الوصف والمؤهلات بالعربية والإنجليزية (ترجمة ثم تأكيد)، تاريخ الإغلاق، أسئلة اختيارية، والحالة مسودة/مفتوحة/مغلقة. تعرض كل وظيفة المتقدّمين حسب المرحلة مع العدد، وتُغلق تلقائياً عند توظيف العدد أو انتهاء التاريخ، ويمكن إعادة فتحها. يُربط المرشح بوظيفة مفتوحة، ويبقى المرشحون القدامى ويمكن ربطهم لاحقاً.
- Rule: a candidate is linked only to an open vacancy; a vacancy closes automatically by number hired or closing date; reopening needs a future date and room for more hires.
- HR 2.0 phase: NEW — not in plan (recruitment: vacancies / requisitions).
- Migrate: table `rec_vacancies` (job_id, title_ar/en, department_id, needed, desc_ar/en, quals_ar/en, closes_on, status, closed_reason hired|date|manual, closed_at, token, questions JSON, created_by/at, updated_at); `rec_candidates.vacancy_id`.

## 2026-12-14 · f6b7d8b (2 of 4 — interview places)
- EN: Settings › Recruitment › «أماكن المقابلات · Interview places»: fixed places in Arabic and English (e.g. «نماء HQ - المكتب الرئيسي · Nama HQ - Head office»), add / edit / disable (no delete), one default. The interview form chooses from the active places (default selected) or «مكان آخر · Other place», which opens a required box to type it. The remote meeting link stays a separate manual field (Teams / Zoom / Meet); no automatic meeting creation. The interview keeps the place text («ar · en») and its place id (or "other").
- AR: أماكن مقابلات ثابتة بالعربية والإنجليزية في الإعدادات › التوظيف (إضافة، تعديل، تعطيل، ومكان افتراضي واحد). في نموذج المقابلة يُختار المكان من القائمة أو «مكان آخر» لكتابته؛ ويبقى رابط الاجتماع عن بُعد حقلاً يدوياً منفصلاً.
- Rule: an interview needs a place — from the list or typed as «Other place»; a disabled place is not offered but stays on past interviews.
- HR 2.0 phase: NEW — not in plan (recruitment settings).
- Migrate: setting `recruitment.places` [{id, ar, en, active, default}]; `rec_interviews.place_id` (id or "other"; `place` keeps the text).

## 2026-12-14 · f6b7d8b (1 of 4 — required fields)
- EN: Every required field in the recruitment forms — vacancy, candidate (add/edit), interview, assessment, rejection/withdrawal reason, proposal, CEO return note, assessment correction, job description, contract editor, public application — shows a red * next to its label from the start, with the note «الحقول المعلّمة بـ * إلزامية · Fields marked * are required» at the top. A missed field (checked before sending) or one the server refuses is named — «اختر الوظيفة · Choose the job», «أدخل رقم الهاتف · Enter the mobile», «تحقّق من … · Check the …» — and marked red until changed, instead of «قيمة غير صالحة · Invalid value». The server now returns code `required` with the field for missing values. Empty lists say so and link to where they are added (vacancies, departments, job titles, interview places, staff).
- AR: علامة * حمراء بجانب كل حقل إلزامي في نماذج التوظيف مع ملاحظة في الأعلى. الحقل المنسي أو المرفوض تُسمّيه الرسالة ويُعلَّم بالأحمر بدلاً من «قيمة غير صالحة». والقائمة الفارغة تقول ذلك مع رابط لمكان الإضافة.
- Rule: required fields are visible before saving; every error names its field.
- HR 2.0 phase: NEW — not in plan (form behaviour; apply to all HR 2.0 forms).
- Migrate: none.

## 2026-12-14 · 834925f
- EN: Staff page: the “Add employee” button in the page header is removed — it duplicated “＋ New employee” in New employees, which opens the same page (#/staff/new); that page keeps “Full form (no activation link)” for adding an existing employee directly. The Excel and PDF buttons stay. The `add_employee` text is removed (nothing else used it); the HR guide now names “＋ New employee”.
- AR: صفحة الموظفين: أُزيل زر «إضافة موظف» من أعلى الصفحة لأنه يكرر «＋ موظف جديد» في «الموظفون الجدد» ويفتح الصفحة نفسها؛ وتبقى فيها «النموذج الكامل (بدون رابط تفعيل)» لإضافة موظف حالي مباشرة. ويبقى زرا Excel وPDF.
- Rule: one way to add an employee — “＋ New employee” (with the activation link), or its “Full form (no activation link)” for an existing employee.
- HR 2.0 phase: 2 (employees & organisation — staff list and adding an employee).
- Migrate: none.

## 2026-12-14 · c006612
- EN: Settings UI, no floating elements over content: (1) the Settings title and tabs are a fixed area and only the content below scrolls (ab0be9e); (2) the Departments “Save changes (n)” / “Cancel” bar is no longer sticky over the table — it is a normal footer at the bottom of the Departments box (Settings › Organization and the Departments page), with the same behaviour: one save for all changes, all-or-nothing, the count of changes, Cancel; (3) every Settings tab, the Departments page and the Users page were checked on phone, iPad and desktop in light and dark mode: no other sticky or fixed element sits over scrolling content (table headers stick only inside their own table box).
- AR: واجهة الإعدادات بلا عناصر عائمة فوق المحتوى: (1) عنوان الإعدادات وشريط الأقسام منطقة ثابتة ويتحرك المحتوى تحتها فقط؛ (2) شريط «حفظ التغييرات (العدد)» و«إلغاء» في الأقسام لم يعد عائماً فوق الجدول، بل أصبح في أسفل مربع الأقسام كجزء منه (الإعدادات › المؤسسة وصفحة الأقسام) بنفس السلوك: حفظ واحد لكل التغييرات، كلها أو لا شيء، مع عدد التغييرات و«إلغاء»؛ (3) فُحصت كل تبويبات الإعدادات وصفحتا الأقسام والمستخدمين على الجوال والآيباد والكمبيوتر بالوضعين الفاتح والداكن: لا يوجد عنصر آخر عائم فوق المحتوى.
- Rule: in Settings nothing floats over the content — the tabs are a fixed header area, and save bars are part of their box, after its content; the Departments save stays one save for all changes, all-or-nothing.
- HR 2.0 phase: NEW — not in plan (UI: settings layout; bulk-edit tables with an in-box save footer).
- Migrate: none.

## 2026-12-14 · ab0be9e
- EN: Settings page layout: the page title and the tabs bar are a fixed area at the top; only the tab's content below them scrolls, so nothing passes behind or under the tabs (phone, iPad and desktop; light and dark mode). Before, the tabs bar was "sticky" and the cards scrolled behind it.
- AR: تخطيط صفحة الإعدادات: العنوان وشريط الأقسام منطقة ثابتة في الأعلى، ويتحرك محتوى القسم تحتهما فقط، فلا يمر شيء خلف الشريط أو تحته (الجوال والآيباد والكمبيوتر، الوضع الفاتح والداكن). سابقاً كان الشريط عائماً وتمر البطاقات خلفه.
- Rule: on Settings the tabs never move and never cover content; the content area scrolls on its own and ends above the phone's bottom bar; links to a card (#/settings/<card>) still open at that card.
- HR 2.0 phase: NEW — not in plan (UI: settings layout with a fixed tabs header and its own scrolling content area).
- Migrate: none.

## 2026-12-14 · 88888b5
- EN: WhatsApp through iOmniHub now uses iOmniHub's customer API exactly like Nama CRM v1 (omanste/nama `server/wa-iomni.mjs`): server `https://liveapi.iomnihub.ai` (configurable), headers `x-tenant-id` + `x-api-key`, "Load WABA from iOmni" (`GET /tenant-waba/client` → WABA id + sender = phoneCode + phone), templates from `POST /tenant/whatsapp-template/client/get-template` (wabaId, paged; name, exact language code, status, buttons), sending with `POST /tenant/whatsapp-message/client/send-template-message` `{whatsappNumber, to, templateName, bodyVariables}` (+ `buttonVariables` for the contract link token and the OTP copy-code button). The HR portal used to call the open API (`api.iomnihub.ai`, `api_key` in the URL), which refused the CRM's key with 401. Purpose templates are checked by exact name and language code before sending; otherwise the general template goes.
- AR: أصبح الإرسال عبر iOmniHub يستخدم الواجهة البرمجية للعملاء (customer API) بنفس طريقة نظام CRM: الخادم liveapi.iomnihub.ai (قابل للتغيير)، ومعرّف المستأجر ومفتاح API في الترويسات، و«تحميل WABA من iOmni» لرقم WABA ورقم المرسل، والقوالب بالاسم ورمز اللغة الدقيق. كانت البوابة تستخدم الواجهة المفتوحة (api.iomnihub.ai) بالمفتاح في الرابط فرفضت مفتاح CRM بالخطأ 401.
- Rule: one iOmniHub account (tenant ID + API key + WABA + sender) serves the CRM and HR; the tenant ID and key are never shown in full, logged or put in a URL; a purpose template must match its exact name and language code and be approved, or the general template is used.
- HR 2.0 phase: 1 foundation (notifications / WhatsApp provider) — reuse the CRM's iOmniHub customer-API client rather than a second one.
- Migrate: the `whatsapp` setting's `iomni` (sealed tenant and key — re-enter rather than copy, base, wabaId, sender, general template name + language per side) and `purposes`; the old `channelId`/`tplAr`/`tplEn` ids are dropped.

## 2026-12-14 · 8cfc031
- EN: Settings › WhatsApp has templates by purpose: the onboarding link (nama_onboarding_link, ar_MA / nama_onboarding_link_en, en), the contract review (nama_contract_review, ar / _en, en — the URL button variable is the signing token, the part after `#/sign/`) and the signing code (nama_signing_otp, ar / _en, en — Authentication, the code in {{1}} and on the copy-code button). Each has its body variable order and button variable, and a per-purpose test with sample values. Meta sends a `button` component (sub_type url, index 0); iOmniHub finds the template by exact name on the channel and uses `send-template` (multipart, `body_vars` + `button_vars`) when a button is set, else `send-template-message`. A missing or refused purpose template falls back to the general template; all other notifications stay on the general template.
- AR: أصبح في «الإعدادات › واتساب» قوالب حسب الغرض: رابط التهيئة (nama_onboarding_link بـ ar_MA / nama_onboarding_link_en بـ en)، ومراجعة العقد (nama_contract_review بـ ar / _en بـ en — متغير زر الرابط هو رمز التوقيع)، ورمز التوقيع (nama_signing_otp بـ ar / _en بـ en — قالب مصادقة، الرمز في {{1}} وفي زر نسخ الرمز). لكل منها ترتيب متغيرات النص ومتغير الزر وتجربة بقيم تجريبية. إن لم يوجد القالب أو رُفض تُرسل الرسالة بالقالب العام، وباقي الإشعارات تبقى على القالب العام.
- Rule: the onboarding link, the contract link and the signing code always go out — with their own approved template when it is set up, otherwise with the general one; the Settings test never sends a real link, token or code.
- HR 2.0 phase: 1 foundation (notifications / WhatsApp provider) — NEW — not in plan as per-purpose templates.
- Migrate: the `whatsapp` setting's `purposes` (per purpose: ar/en template name and language code, body variable order, button variable).

## 2026-12-14 · ab13324
- EN: Settings › Companies and Document tracker › Companies now share one list: each company profile (letterhead, stamp, signatories) belongs to a row of the tracker's `companies` table; a company added or renamed in either place shows in both; a company archived in the tracker can't be chosen for a new contract.
- AR: أصبحت «الإعدادات › الشركات» و«متابعة الوثائق › الشركات» قائمة واحدة: كل ملف شركة (الترويسة والختم والموقّعون) مربوط بصف في جدول شركات متابعة الوثائق؛ الشركة المضافة أو المعاد تسميتها في أيّ من المكانين تظهر في كليهما؛ والشركة المؤرشفة لا يمكن اختيارها لعقد جديد.
- Rule: the company's name lives in one place (the tracker list); archiving happens only in the Document tracker; signed contracts keep the company values they were signed with; a profile saved before the link is linked by its name or by Admin.
- HR 2.0 phase: 2 — one company record (CRM company / legal entity) should carry both the PRO documents and the contract details; NEW — not in plan as a merged record.
- Migrate: `companies` table rows with their profile from the `companies` setting (company_id, key used by contracts, letterhead ticks, logo and stamp files, signatories and titles).

## 2026-12-14 · 4948aab, 7558ac2
- EN: Recruitment and employment contracts without paper — candidates (civil ID / passport read automatically), interviews with blind 1–5 assessments, HR proposes and the CEO approves; the bilingual contract is filled from the approved Word template (kept on the server only) and Settings › Companies, converted with LibreOffice, signed by the candidate (link + code by WhatsApp then e-mail), the CEO and the Chairman, stamped automatically after the last company signature, locked as a PDF with SHA-256 and a Nama QR to a public verify page; the candidate becomes NAMA-NNN with the existing activation link; MoL contract read, mismatch-checked and linked (re-issued copy with both QRs); renewal C2 and addendum A1; profile Contracts tab with salary history.
- AR: التوظيف وعقود العمل بدون ورق — المرشحون (تُقرأ البطاقة المدنية أو الجواز تلقائياً)، المقابلات مع تقييم من 1 إلى 5 دون رؤية تقييم الآخرين، تقترح الموارد البشرية ويوافق الرئيس التنفيذي؛ يُعبّأ العقد ثنائي اللغة من قالب Word المعتمد (محفوظ على الخادم فقط) ومن إعدادات الشركات، ويُحوَّل بـ LibreOffice، ويوقّعه المرشح (رابط ورمز عبر واتساب ثم البريد) ثم الرئيس التنفيذي ثم رئيس مجلس الإدارة، ويُختم تلقائياً بعد آخر توقيع للشركة، ويُقفل بملف PDF وبصمة SHA-256 ورمز QR لصفحة تحقق عامة؛ يصبح المرشح NAMA-NNN برابط التفعيل المعتاد؛ يُقرأ عقد الوزارة ويُفحص الاختلاف ويُربط (نسخة معاد إصدارها بالرمزين)؛ التجديد C2 والملحق A1؛ تبويب «العقود» في ملف الموظف مع سجل الراتب.
- Rule: a contract can't be sent while any bilingual field is empty or an auto-translated side is unconfirmed; the Arabic text of the template is never changed; the stamp never appears on a draft and each use is logged; a locked contract keeps the company values it was signed with (snapshot at send), drafts follow Settings; salary is seen only by HR, Admin, Accounts and the employee — never managers — and every view is logged; the verify page never shows salary, IDs or terms; numbering DRAFT-YYYY-NNNN → NAMA-105-C1, C2 on renewal or change of type, -A1 for an addendum, an unlimited contract stays C1; rejected/withdrawn candidates are purged after 6 months (daily job, logged).
- HR 2.0 phase: 2 (employees & organisation — hiring, contracts, salary history); Settings › Companies is NEW — not in plan (overlaps the CRM company records; the PRO tracker's companies list is a separate table today).
- Migrate: candidates (rec_candidates, rec_files), interviews, panels and assessments, hiring proposals, job descriptions, contracts with signatures (images, time, IP, device), sign tokens (do not copy — re-issue), locked PDFs with their SHA-256 and verify-token hashes (the QR links must keep working), salaries history, translation memory (tr_memory) and glossary, the `companies` (company profiles) and `recruitment` settings (template versions — the file itself stays on the server), stamp and logo files, employees.work_licence_no / work_licence_expiry.

## 2026-12-12 · 38ef3c9
- EN: Paperless onboarding — HR sends a one-time activation link; the employee sets a password and completes their profile (ID, passport, photo read automatically); HR approves or returns it with a note.
- AR: تعيين بدون ورق — ترسل الموارد البشرية رابط تفعيل لمرة واحدة؛ يختار الموظف كلمة مروره ويكمل ملفه (البطاقة والجواز والصورة تُقرأ تلقائياً)؛ وتعتمده الموارد البشرية أو تعيده بملاحظة.
- Rule: no password is ever shown to anyone; links are single-use and expire; reminders for expired links and incomplete profiles.
- HR 2.0 phase: 2 (onboarding events already registered in HR 2.0 Phase 1).
- Migrate: pending activation links (re-issue, do not copy), profile drafts awaiting HR review.

## 2026-12-11 · e893d69
- EN: Document tracker for the PRO; company documents; staged reminders 90/60/30/0 days then weekly.
- AR: متابعة الوثائق لمسؤول العلاقات العامة؛ وثائق الشركات؛ تذكيرات قبل 90/60/30/0 يوم ثم أسبوعياً.
- Rule: PRO keeps their role and department; company documents — Admin and PRO add/edit/renew, CEO and Chairman view and download only, HR does not see them; every view and download is audited.
- HR 2.0 phase: 2 (the PRO duty, `hr.company_docs` and the alert days were set up in HR 2.0 Phase 1).
- Migrate: PRO flag on profiles → PRO duty holders; company documents with history; renewal status of each document.

## 2026-12-11 · 4e6470a
- EN: New shift 8 "Fully flexible" — no start time; the day needs 9 hours of presence.
- AR: وردية 8 جديدة «دوام مرن كامل» — بلا وقت بداية؛ المطلوب 9 ساعات حضور في اليوم.
- Rule: never late or "left early"; short hours shown in minutes; check-in outside 06:00–22:00 flagged; only HR and System Admin assign it, from the next day.
- HR 2.0 phase: 4.
- Migrate: shift 8 definition (work hours, break, Ramadan hours) and who is on it.

## 2026-12-11 · 52f73a7
- EN: Departments page — one Save for the whole page; System Admin deletes an unused department or archives a used one.
- AR: صفحة الأقسام — حفظ واحد للصفحة كلها؛ مدير النظام يحذف القسم غير المستخدم أو يؤرشف المستخدم.
- Rule: a department with staff, an org-chart position, a manager/head or an office setting cannot be deleted; archived names stay in old records.
- HR 2.0 phase: 2 (departments unified with CRM Teams).
- Migrate: archived departments (keep for history).

## 2026-12-11 · 9edcc8e
- EN: Family member codes (e.g. NAMA-105-F1), family tree, sponsoring-employee column, code search.
- AR: رموز أفراد العائلة (مثل NAMA-105-F1)، شجرة العائلة، عمود الموظف الكفيل، البحث بالرمز.
- Rule: family members keep an identity file only and are never treated as employees.
- HR 2.0 phase: 2.
- Migrate: family member codes as they are (staff relies on them in documents and alerts).
