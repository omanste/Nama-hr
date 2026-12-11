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
