# HR Portal vs Oman Labour Law (Royal Decree 53/2023)

Date: 2026-10-26 · Scope: leave rules, working time and probation in the Nama HR portal (phase 1)

> **Status: for review by Nama's legal adviser.** This check was prepared from the official text of Royal Decree 53/2023 as quoted on decree.om (English) and qanoon.om / mol.gov.om (Arabic). The Arabic text is the authoritative one. Article numbers below are from the English consolidated text.
> The source sites could not be opened directly from the build environment, so each point should be confirmed against the Arabic text before the rules go live.
> Contracts that were in force before the law may keep more favourable terms.

Legend: ✅ the portal meets the law · ⚠️ partly / needs a setting · ❌ gap · 🔵 company policy (more generous or not covered by the law) — confirm in writing

## 1. Annual leave

| Law | Portal today | Status |
|---|---|---|
| **Art. 78:** at least **30 days** a year with gross wage. | 30 days credited each leave year. HR may correct the yearly entitlement in the balance history, but never below 30 days (2026-12-15, ledger-edit). | ✅ |
| **Art. 78:** leave can't be taken before **6 months** from the joining date. | Annual leave is blocked until join date + 6 months. | ✅ |
| **Art. 78:** the worker can't waive annual leave. | No waiver function exists. | ✅ |
| **Art. 78:** a worker who didn't use their leave may **keep a balance of up to 30 days**, *unless the non-use was due to the interest of work*. In that case the balance is kept in full. | The total is capped at 60 days (30 carried + 30 new). Any excess is **forfeited automatically** at the anniversary. Imported balances above 60 (106, 92, 74 days…) are cut at the next anniversary. | ❌ The automatic forfeit ignores the "interest of work" exception. Days lost because the company refused or postponed leave can't lawfully be forfeited. |
| **Art. 81:** leave may be **split**, and the employer may **postpone** it by up to **6 months**. | Splitting is allowed. Postponement isn't tracked. | ⚠️ |
| **Art. 81:** the worker must take **at least 30 days every 2 years**. | Not checked. | ❌ |
| **Art. 81:** untaken days may be paid in cash (basic wage), **only with the worker's written consent**. | Not supported. Payroll is a later phase. | ⚠️ |
| Commentary: the **unused balance is paid at end of service** (gross wage). | The ledger keeps the balance after resignation, so payroll can use it later. | ✅ — but only if nothing was wrongly forfeited (see the carry-over row) |
| Whether days are counted as **calendar or working days**, and whether **official holidays** inside the leave count | Calendar days, weekends included (company decision). Official holidays inside the leave are counted. | 🔵 Not settled by the text found. Confirm with the legal adviser. Many employers exclude official holidays. |

## 2. Early leave (hours deducted from annual leave)

| Law | Portal | Status |
|---|---|---|
| The law has **no hourly-permission leave**. Annual leave is defined in days. | Early-leave hours are deducted from annual leave (8 h = 1 day). | 🔵 Company policy. Deducting from a statutory leave balance should rest on a written policy that employees accept, or be changed. |

## 3. Sick leave

| Law | Portal | Status |
|---|---|---|
| **Art. 82:** up to **182 days a year**, paid on a scale of the gross wage: days 1–21 at 100%, 22–35 at 75%, 36–70 at 50%, 71–182 at 35%. | Recorded with approval. No yearly total, no limit, no pay band. | ❌ |
| **Art. 47:** the illness must be proven by a **medical certificate**. | The medical note is optional. | ❌ |
| The Social Protection Law (RD 52/2023) also covers sick pay. The employer pays the first days and the fund pays the rest. | — | ⚠️ For payroll later. |

## 4. Special leave with full wage (Art. 84 — proof is required for each)

| Leave | Law | Portal |
|---|---|---|
| Marriage | 3 days for each marriage (Art. 84(2) — no "once"; fixed 2026-12-15, L1) | ❌ missing |
| Paternity | 7 days; the child born alive; taken before the child is 98 days old | ❌ missing |
| Maternity | 98 days in total, at most 14 of them before the birth (medical recommendation) | ❌ missing |
| Bereavement | 10 days for a wife, son or daughter. 3 days for a father, mother, grandparent, brother or sister. 2 days for an uncle or aunt (paternal or maternal). A Muslim widow gets 130 days, a non-Muslim widow 14 days. The list is exhaustive. | ⚠️ A generic "bereavement" type exists, with no relation or day limit. |
| Hajj | 15 days, once during service, after 1 continuous year | ❌ missing |
| Exams | Up to 15 days a year, **Omani** workers studying | ❌ missing |
| Accompanying a patient | 15 days a year, **Omani** workers, spouse or relative up to the 2nd degree | ❌ missing |
| Child care (Art. 83) | Unpaid, up to 1 year, for a working mother; she pays the social-protection contributions | ❌ missing |
| Special unpaid leave (Art. 80) | At the employer's discretion; the worker pays the contributions; it counts as service but not towards the end-of-service gratuity | ❌ missing |
| Emergency leave | **Not in the 2023 law** (the old law had 6 days) | 🔵 The portal records it without deduction. That's a company benefit, and it's fine to keep. |

## 5. Working time, rest days, holidays, probation

| Law | Portal | Status |
|---|---|---|
| **Art. 70:** at most **8 actual hours a day, 40 a week**. The rest/meal break isn't counted. Ramadan: **6 h a day / 30 h a week** for Muslim workers. | The day is 09:00–17:00, and 8 h = 1 day. There is no Ramadan schedule, so early leave is always measured to 17:00. | ⚠️ A Ramadan hours setting is needed. Also confirm that 09:00–17:00 with a break stays within 8 actual hours. |
| Weekly rest: at least **2 consecutive paid days**. | Fri/Sat assumed. Not configurable. | ✅ |
| **Art. 71:** work on a rest day or official holiday is paid **100% of the daily basic wage on top of the day's wage**, or given as **compensatory leave**. The sources differ on the premium rate. | A "worked on a holiday" request adds +1 day to the annual balance. | ⚠️ Compensatory leave is allowed. These days shouldn't be lost to the 60-day cap, and the rate should be confirmed. |
| **Art. 37:** probation is at most **3 months** for monthly-paid staff (2 months otherwise), only once per employer, and counts as service. Either side may end it with 7 days' notice. | Probation is fixed at 3 months. | ✅ for monthly-paid staff |

## 6. Recommended changes

**A — needed to meet the law**
1. **Stop forfeiting automatically.** When a balance goes over the cap at an anniversary, flag it to HR instead. HR then chooses either "forfeit" or "keep — not used because of work needs". Both outcomes are recorded with the reason. The imported balances above 60 days need this decision first.
2. **Add the statutory leave types from Art. 80, 83 and 84** with the legal limits: once only, days per year, length of service, Omani only, the relation for bereavement, and women only for maternity and child care. Each of these requires proof to be attached. A **gender** field is needed on the profile.
3. **Sick leave:**
   - a running yearly total, with a stop at 182 days
   - the pay band shown to HR and Accounts (100 / 75 / 50 / 35%)
   - a medical certificate required before approval

**B — should do**
4. A **Ramadan hours** setting: dates and end of the working day. Early leave would be measured to that time.
5. Keep "worked on a holiday" days out of the 60-day cap.
6. Warn HR when someone hasn't taken 30 days in the last 2 years (Art. 81).
7. Record **postponements** (at most 6 months) and **cash payment for leave** (basic wage, with a written consent document). The cash payment would be completed by the payroll phase.

**C — company policy, to confirm in writing**
8. Early leave deducted from annual leave.
9. Counting calendar days, and official holidays inside annual leave.
10. Keeping emergency leave as a company benefit.

## Sources
- Royal Decree 53/2023 — official English consolidated text: https://decree.om/2023/rd20230053/ · Arabic: https://qanoon.om/p/2023/rd2023053/
- Ministry of Labour: https://mol.gov.om/laborlaw · https://www.mol.gov.om/pages/Employee-Rights-And-Duties
- Royal Decree 52/2023 (Social Protection Law): https://decree.om/2023/rd20230052/
- Commentary (secondary): https://blog.decree.om/2026/annual-leave-in-oman-carry-over-postponement-and-compensation/ · https://blog.decree.om/2026/leave-under-omans-labour-law-a-complete-breakdown/ · https://blog.decree.om/2026/bereavement-leave-in-oman-who-qualifies-and-for-how-long · https://blog.decree.om/2025/probation-periods-in-oman-what-you-need-to-know/ · https://omanlawblog.curtis.com/2023/08/introduction-to-key-changes-in-new-oman.html

## 7. Implemented (2026-10-26, branch `dev`)

All items in A, B and C from section 6 are now in the portal:

1. **No automatic forfeit.** A balance over 60 days at an anniversary opens a **balance review** for HR (*Balance reviews* page). HR records either "keep — work needs" or "forfeit", with a reason. If HR forfeits, the amount is at most what is over the cap on the day of the decision. Days earned by working on a holiday are not counted towards the cap. Imported balances (106, 92, 74 days…) are kept until HR decides.
2. **Statutory leaves**, each with its legal limits; the server refuses anything over them:
   - marriage, paternity, maternity
   - bereavement, where the days follow the relation and the widow's leave is for women
   - Hajj, exam leave, accompanying a patient
   - child care (unpaid) and special unpaid leave

   The employee profile now has a **gender** field (maternity, paternity, child care). Its **nationality** decides eligibility for exam leave and patient accompaniment (Omani staff only).
3. **Proof before approval** for sick leave (medical certificate) and for the Art. 84 leaves. The approvals list shows "no document".
4. **Sick leave:** at most 182 days a calendar year. The request page shows the pay split (100 / 75 / 50 / 35%).
5. **Ramadan hours** in Settings: the dates and the end of the working day. Early leave is measured to that time.
6. **Early leave** is recorded in hours only. It is **no longer deducted** from annual leave, and the 6-month rule no longer applies to it.
7. **The 2-year rule:** HR's home page lists anyone who hasn't taken 30 days of annual leave in the last 2 years.
8. **Postponement:** the approver can postpone a pending annual leave by at most 6 months. This approves it on the new dates and records the change.
9. **Cash for unused leave:** HR can pay leave days in cash. This needs the employee's signed consent uploaded as a "consent" document first.

Still open, for the legal adviser:
- whether official holidays inside annual leave count as leave days
- the holiday-work pay rate
- the wage figures for cash payments and sick pay, which will be handled in the payroll phase

## 8. Company policy decisions (2026-10-26, Hassan Al Riyami)

| Topic | Decision | Where in the portal |
|---|---|---|
| Official holidays inside annual or emergency leave | **Not deducted** | Settings → Official holidays (Admin enters them each year) |
| Emergency leave (not in the 2023 law) | **Taken from annual leave.** Like annual leave, it can't be taken in the first 6 months. | Request type "Emergency leave" |
| Early leave | **Free hours each month** (default 4, set in Settings). Extra hours are taken from annual leave at 8 h = 1 day. | Settings → Free early-leave hours |
| Work on a rest day or official holiday (Art. 71) | **The employee chooses** +1 day of leave, or payment. Payment is recorded for payroll at the rate the legal adviser confirms. | Request type "Worked on a holiday" |
| 10–5 and 10–6 shifts (Art. 70) — 2026-12-15 | **End times kept**; the hour's break is inside the day: 10–5 = 6 h work + 1 h break, 10–6 = 7 h + 1 h | Settings → Shifts |
| Unused replacement leave (Art. 71–72) — 2026-12-15 | **Paid at the end of its period**, with a reminder a week before; never lost | Overtime report |
| Supporting documents for special leave (Art. 84, last paragraph: "proof is required") — 2026-12-15 | **Optional.** Marriage, bereavement, paternity, maternity, Hajj, Umrah, exam and patient-care leave can be sent and approved without a document; the approval is noted in the request's history as "approved without a supporting document", and a document can be attached later. Legal note given to the owner: Art. 84 makes proof the condition for granting these leaves — approving without it is more favourable to the worker, but the company keeps no evidence of the entitlement (e.g. the marriage, the death, the birth, the relation in bereavement). **Sick leave is kept within Art. 47:** it can be sent without the certificate, but it can't be approved until the medical certificate is attached. | New-request form, request page, Approvals ("No document" badge: red for sick leave, grey for the others) |

## 9. Confirmed by management (2026-10-26)

- **Working hours:** 09:00–17:00 with a 1-hour break, which is 7 actual hours. That is within Art. 70: at most 8 actual hours a day and 6 continuous hours.
- **CEO:** Ishaq Al Hoqani. Before go-live, add him as an employee with the **CEO** role and set him as the *managers' leave approver* in Settings.
- **Open points for Nama's legal adviser:**
  - the pay rate for work on a rest day or holiday (100% extra, or 200%)
  - how sick pay is split between Nama and the Social Protection Fund
  - checking this whole document against the official Arabic text of Royal Decree 53/2023

## 10. More management decisions (2026-10-26)

- **Early leave:** 8 hours = 1 day stays, even though the working day is 7 actual hours.
- **Annual leave:** counted in calendar days. Weekends are deducted; official holidays are not.
- **Deputies:** an approver (department manager, CEO, managers' approver) may name a deputy when applying for annual or emergency leave (optional since 2026-12-14). During those dates, approvals go to the deputy; with no deputy they stay with the approver. If the request is cancelled or rejected, the cover is removed.
- **Lock-out:** after 6 wrong passwords a username is locked for 10 minutes, wherever the attempts come from. Admin can reset a password at any time.

## 11. Review against the official Arabic text (2026-12-14)

The owner supplied the official Arabic text (Official Gazette 1504, `oman-labour-law-RD-53-2023-ar-official-gazette.pdf`).
The rules below were read on its pages (article numbers and pages from that PDF) and compared with the portal on `dev`.

**Confirmed (the portal meets the law):** annual leave 30 days, not before 6 months, carry-over and the 2-year rule (78, 81);
sick leave 182 days with the 100/75/50/35% bands and a medical certificate (82, 47); paternity 7 days within 98 days of the
birth, bereavement days by relation, widow 130 / 14 days, Hajj 15 days once after 1 year, exams 15 days (Omani students),
patient care 15 days (Omani, up to the 2nd degree), maternity 98 days with at most 14 before the birth, proof required (84);
child care unpaid up to 1 year (83); special unpaid leave (80); overtime +25% day / +50% night (71); Ramadan hours (70);
weekly rest 2 consecutive days (77); contracts in Arabic and English (33); the non-renewal clause "not less than one month" (36).

**Not in line with the law — fixed on `dev` 2026-12-15 (see the Fixed column)**

| # | Law (Arabic text) | Portal before | Fix | Fixed |
|---|---|---|---|---|
| L1 | **Art. 84(2), p. 34:** marriage leave "3 days on his marriage" — no "once during service" | `marriage` is limited to **once** (`server/leave.mjs`) | Remove the once-only limit (3 days each marriage, with proof) | ✅ 2026-12-15: 3 days for each marriage, the marriage date ties the days to it, proof required |
| L2 | **Art. 72, p. 31 / Art. 71, p. 30:** work on a weekly rest day or official holiday: **100% of the daily basic wage on top of the day's wage**, or one day off for each day worked | Extra time on a rest day / holiday is paid at the **night rate (1.5 × hourly basic) per hour** (`server/overtime.mjs`). A short spell (e.g. 2 h) gets 0.375 of a day instead of a full day | Rest-day / holiday extra time counts as at least one full daily basic wage (or a day off), not hours × 1.5 | ✅ 2026-12-15: off-day extra time paid at least 1 daily basic wage (8 h, `min_day`); replacement leave 1 day |
| L3 | **Art. 71, p. 30:** basic plus extra hours **at most 12 a day** | No limit on extra time | Refuse (or flag to HR) extra time that takes the day over 12 hours | ✅ 2026-12-15: flagged (not refused — the hours were worked) on the request and in the report / CSV |
| L4 | **Art. 37, p. 17:** probation **at most 3 months** (monthly paid), **once** with the same employer | The contract editor accepts **0–12 months**; a renewal or rehire can get probation again | Cap at 3 months (2 for non-monthly); no probation on a renewal / rehire with the same employer | ✅ 2026-12-15: 0–3 months; a renewal or change of type starts with 0 (another company is a new employer); the API refuses more |
| L5 | **Art. 38, p. 18:** notice **30 days** (monthly paid) / 15 days, unless the contract gives longer | Notice days accept **0–365** | Minimum 30 days (15 for non-monthly) | ✅ 2026-12-15: 30–365 (0 = the default 30) |
| L6 | **Art. 36(5), p. 17:** non-renewal notice **not less than one month** | Non-renewal notice days accept **0–365** | Minimum 30 days | ✅ 2026-12-15: 30–365 (0 = the default 30) |
| L7 | **Art. 78, p. 32:** annual leave **not less than 30 days** | Contract annual leave days accept **0–365** | Minimum 30 days | ✅ 2026-12-15: 30–365 (0 = the default 30) |
| L8 | **Art. 34–35, p. 16:** a fixed-term contract **at most 5 years**; longer (with renewals) becomes unlimited | No check on the length of a fixed-term contract | Warn when start → end (with earlier renewals) is over 5 years | ✅ 2026-12-15: a warning on the contract (from `service_from`, renewals included) |
| L9 | **Art. 76, p. 32:** a nursing mother gets **1 hour a day for 1 year** after maternity leave, counted as working time | Not in the portal: the hour shows as late arrival / early leave | A "nursing hour" setting on the profile for 1 year after maternity leave; attendance doesn't count that hour | ✅ 2026-12-15: the shift has 60 minutes less (start or end, HR's choice) for 1 year after an approved maternity leave, or up to the date HR sets |

**To keep in mind for later phases:** notice period — 10 paid hours a week to look for work (39); dismissal for absence
over 7 consecutive / 10 separate days in a year, with a written warning (40); discipline — written notice and investigation,
30 / 60-day limits, a fine at most 5 days' wage a month (63–66); deductions at most 25% of the wage (68, 96); non-compete
at most 2 years (69); end-of-service gratuity for non-Omanis — at least one month's basic wage a year, pro rata, on the last
basic wage (61); wages paid by bank transfer, all dues at the end (87, 91); the employee file kept at least 1 year after the
end, confidential (52); job ads without discrimination (32).

## 12. Second review — what the portal allows today (2026-12-15)

A sweep of the settings, rules and texts after L1–L9. Each point was read in the official Arabic text (page of the Gazette PDF).
All eight were fixed on `dev` on 2026-12-15 (commit da6c474) — see **Fixed** under the table. Management summary (Arabic PDF): `docs/compliance/reports/2026-12-15-labour-law-ar.pdf`.

**Not in line with the law — fixed on `dev` 2026-12-15**

| # | Law (Arabic text) | Portal today | Fix proposed |
|---|---|---|---|
| N1 | **Art. 71–72, p. 30–31:** extra time and work on a rest day / holiday **must** be paid (or given as time off) | Settings › Business trips & compensation offers **"No compensation"** (with a reason) for overtime and for rest days inside a trip (`server/trips.mjs` `KINDS`) | Remove "No compensation" for work actually done; keep it only to say "the extra time did not happen" (then the request is rejected, not approved without pay) |
| N2 | **Art. 71–72:** the time off is **instead of** the pay | Replacement leave **expires unused after 3 months** (`leave_valid_months`) and the days are taken off the balance | At expiry pay it (send it to Accounts) or keep it, never drop it; or remind the person and the manager to schedule it |
| N3 | **Art. 72:** work on a rest day is compensated | Setting `rest_counts` can be switched off, so rest days worked inside a business trip get nothing | Keep it always on (remove the switch), or only allow "off" for rest days not worked (travel only) |
| N4 | **Art. 70, p. 30:** at most 8 actual hours a day / 40 a week, **with an hour's rest (not counted) and no more than 6 hours in a row** | Shifts 10–5 (7 h) and 10–6 (8 h) have **no break** (`server/shifts.mjs` defaults); Admin can set work hours **up to 12** and the break to 0 (`server/admin.mjs`) | Cap work hours at 8; require a break of at least 60 minutes when the day is over 6 hours (Ministerial exceptions aside) |
| N5 | **Art. 70:** in Ramadan **at most 6 hours** a day (Muslim workers) | Ramadan hours accept **4–8** (`server/admin.mjs`) | Cap at 6 (giving 6 to everyone is allowed — more generous for non-Muslims) |
| N6 | **Art. 71:** overtime at least **+25% day / +50% night** | The multipliers accept **1.0–5** (`server/admin.mjs`) | Minimum 1.25 (day) and 1.5 (night) |
| N7 | **Art. 98–100, p. 38:** no work under **15**; a juvenile (15–18): at most 6 h a day, not 18:00–06:00, **no overtime, no rest-day or holiday work** | No age check anywhere (recruitment reads the date of birth; overtime and shifts don't look at it) | Warn on a candidate under 18 (refuse under 15); for an employee under 18: no extra time requests, no rest-day work, a 6-hour shift |
| N8 | **Art. 12, p. 9:** ending the contract for pregnancy, birth or **nursing**, for a complaint, or for discipline outside the rules is **arbitrary dismissal** | Status "Terminated" can be set on anyone, with no check | Warn (and ask HR for the reason and the discipline record) when terminating a woman who is pregnant, on maternity leave or in her nursing year, or someone on sick leave |

**Fixed (2026-12-15, commit da6c474):**
- **N1** ✅ "No compensation" removed for overtime and trip rest days; the API refuses it (`readChoice`, `validateRules`). If the extra time didn't happen, the request is rejected.
- **N2** ✅ Replacement leave not used by the end of its period is paid instead: `comp.expired.to_pay`, a row in the overtime report / CSV ("Unused replacement leave paid"); a reminder to the person and the manager 7 days before. *Owner's decision.*
- **N3** ✅ `rest_counts` is always on; the switch is gone and the API refuses "off".
- **N4** ✅ 10–5 = 6 h work + 1 h break, 10–6 = 7 h + 1 h (end times kept — *owner's decision*); stored shifts migrated; Settings refuse work hours over 8 and a day over 6 h with a break under 60 min.
- **N5** ✅ Ramadan hours 4–6; a stored value over 6 is set to 6.
- **N6** ✅ Multipliers at least ×1.25 day / ×1.5 night; stored values raised to the minimum.
- **N7** ✅ Date of birth checked (`server/law.mjs`): under 18 — shift capped at 6 work hours, no extra-time request, no "stay after hours", no "worked on a holiday"; contract: refused under 15 (Art. 98), warning under 18 (Art. 99).
- **N8** ✅ "Terminated" on a woman on maternity leave, in her nursing year or with a maternity request pending, or on someone on sick leave, returns `protected` and goes through only with the lawful reason (≥ 10 characters), kept in the audit log. The portal can't know of a pregnancy not yet reported: HR checks that themselves.

**Contract template (found 2026-12-15 while building a sample of the unified contract):**
- **N9** ✅ **Art. 36:** the contract states its term. The printed contract kept both Article 4 options (unlimited and fixed term) and the note "choose one and delete the other", so an Omani unlimited contract read "fixed-term … ending on: Unlimited". Fixed: template rows marked `{{only_fixed}}` / `{{only_unlimited}}` / `{{template_note}}`; the portal prints only the option of the contract's type (and the non-renewal notice only on a fixed-term contract).
- **N10** ✅ **Art. 61, p. 26–27:** the non-Omani worker's end-of-service gratuity (at least one month's basic wage per year, pro rata, on the last basic wage) was not written in the contract (Article 21 named only licences and repatriation). Fixed in the template, version 4 (Article 21), which HR uploads and Admin approves in Settings › Recruitment. The real template stays out of the repository.
- The commission annex (Annex 3) printed "not applicable" on every contract without commission. In version 4 it sits between `{{commission_annex_start}}` / `{{commission_annex_end}}` and is left out. In version 5 it is named «ملحق العمولات والحوافز» (no number), Article 7 and Annex 2 refer to it by name, and the policies annex becomes Annex 3, so no contract refers to a missing annex.

**Attendance during the day (found 2026-12-15 while building "Update location" and the late check-out reason):**
- **N11** ✅ **Art. 71, p. 30:** extra work the employer asks for is paid (+25% / +50%) or given as time off. The late check-out now asks
  what kept the person: *Overtime* (the overtime request, the compensation rules — unchanged), *Finishing a task* or *Personal*
  (recorded for information, no pay). "Finishing a task" without pay is lawful only when the person stayed by their own choice:
  if the manager asked for the work, it is overtime. The dialog, the guides and the manager's day timeline say so, and the
  manager sees the type and reason on the day. Under 18 the Overtime type is not offered (Art. 100). Location updates are
  recorded only when the person presses the button (no background tracking), with the same retention (places 1 year, photos 90 days).
  If management wants "Finishing a task" removed (every late stay = overtime), that is a one-line change.

**Approvals as a list (found 2026-12-16 while building rows, filters and approving several at once):**
- **N12** ✅ **Art. 47 and 84:** the manager guide said bereavement, marriage, Hajj and Umrah leave need a document before
  approval, while the portal makes it optional (owner's decision; Art. 84 lets the employer ask for proof, it doesn't require
  it) and only sick leave needs the medical certificate first (Art. 47). The guide now says so, and the row shows
  "No document". Approving several at once never includes sick leave without its certificate, extra time or compensation
  (Art. 71–72 choices): those stay one by one. Rejecting and returning stay one by one with a reason.

**Compensation on hold (found 2026-12-16 while adding the "Compensation choices" switch, off by default — owner's decision):**
- **N13** ⏳ **Art. 71–72, p. 30–31:** work on a rest day or a holiday must be paid (+50%) or given as time off. With the switch
  off, overtime is still paid by hours × multipliers in the Accounts report (in line). Rest days and holidays inside a business
  trip, however, are only **recorded on the request** (`comp.on_hold`) with no pay and no time off. Requests that were waiting for
  a compensation decision when the switch went off were settled "as before"; for trips that means the same — recorded, not
  decided. Open until the owner decides the method: before each payroll, HR lists trips with recorded rest days and pays them
  (or gives time off) by hand, or the switch is turned on. Nothing in the portal drops them: the days stay on each request.

**Found 2026-12-19 (new-request page, "Compensation" group — the hint text the owner gave):**
- **N14** ⏳ **Art. 71, p. 30:** work on a weekly rest day or an official holiday is paid **100% of the daily basic wage on top
  of the day's wage**, or given as a compensatory day off. The new hint under «تعويض عن العمل في يوم راحة أو عطلة» reads
  "اختر اليوم الذي عملت فيه، ويُضاف يوم إلى رصيدك السنوي بعد الموافقة" — it names only the day off, while the form still offers
  the payment (field «التعويض»: يوم إجازة / مقابل مالي) and the staff guide names both. Built as the owner worded it. Proposed
  wording (one line): «اختر اليوم الذي عملت فيه، ثم يوماً يُضاف إلى رصيدك السنوي أو مقابلاً مالياً، بعد الموافقة» ·
  "Choose the day you worked, then a day added to your annual balance or payment, once approved". Open until the owner decides.
  Same point, older: the form's summary line (rule_comp_day «يُضاف يوم واحد إلى رصيدك بعد الموافقة») stays the same when
  «مقابل مالي» is chosen — it should follow the choice (payment: «يُسجل المقابل المالي للرواتب بعد الموافقة»).

**Company decisions already recorded that should be looked at again** (section 8 / 10): emergency leave and early-leave hours over the free monthly
hours are taken from **annual leave**. The law defines annual leave in days (Art. 78) and the worker can't give it up; taking hours from it needs
a written policy staff accept, or count the hours as unpaid instead.

## 13. Building the platform within the law — notes for each phase

| Phase | What the law asks (article, page) | Build it so |
|---|---|---|
| Attendance & hours | 70 (p. 30): 8 h / 40 h, an hour's rest, 6 h in a row; the timetable posted at the workplace | Shift settings refuse more; the portal prints the hours and rest timetable (bilingual) to post |
| Overtime | 71–72 (p. 30–31): the worker's **consent** (except the cases of Art. 72: stock-taking up to 15 days a year, emergencies — then +50% / +75%, rest day 200%) | A manager-assigned extra time asks the person to accept; an "emergency / stock-taking" type with its own rates and the 15-day count |
| Leave | 78–84 (p. 32–35) — done; 80 special unpaid leave counts as service, not for the gratuity | The gratuity phase reads unpaid days from the ledger |
| Wages & payroll | 52 / 87–91: paid by bank transfer, on time; all dues at the end; 68 / 96: deductions at most **25%** of the wage (+ the list of allowed reasons) | One deduction screen with the cap and the reason; nothing deducted without a rule |
| Discipline | 63–66 (p. 27): a **penalties regulation** approved by the Ministry; written notice, investigation, the worker's defence; act within **30 days** of knowing, penalty within **60**; a fine at most **5 days'** wage a month; no two penalties for one act | A "discipline" module: the regulation's list, the investigation record, dates checked by the system, the fine cap |
| Absence & termination | 40 (p. 18): dismissal for absence over **7 days in a row / 10 days in a year** only after a **written warning**; 12 (p. 9): arbitrary dismissal; 39 (p. 18): during notice **10 paid hours a week** to look for work | The portal counts unexcused absences, prompts the warning letter, and keeps the 10 hours during notice |
| End of service | 61 (p. 26): non-Omani gratuity — at least one month's **basic** wage for each year, pro rata, on the last basic wage; 14 (p. 9): repatriation within **60 days** for a non-Omani | A calculator from the contract history; a 60-day reminder for the ticket / exit |
| Records | 52: the employee's file kept at least **1 year after the end**, confidential | No deletion of a former employee's file before then; access logged (done) |
| Recruitment & job ads | 12 / 32: no discrimination by sex, origin, colour, language, religion, social status, disability; Omanisation rules of the Ministry | Job ads without such requirements (a warning on words like "male only", age); a juvenile check (N7) |
| Women | 76 (nursing hour — done); 12 (no dismissal for pregnancy, birth, nursing) | N8 |
| Contracts | 33–38 — done (L4–L8); 69 (p. 29): a non-compete at most **2 years**, with time, place and kind of work named | A non-compete field in the contract with the 2-year cap |
| Following the law (all phases) | The whole law and its amendments (qanoon.om, amended to RD 66/2026, which only repealed Art. 146 — a penalty); RD 52/2023 Social Protection | Settings › Laws & regulations (2026-12-18): weekly check of the sources, AI comparison with the company rules, alerts through legal advisor → HR → CEO. **Advisory only**: nothing changes without the CEO's approval (audited); rules in the code become an update order for Admin |
