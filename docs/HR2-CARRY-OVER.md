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
