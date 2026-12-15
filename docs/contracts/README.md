# Employment contract template · قالب عقد العمل

**The real template is never committed (this repository is public).** HR or Admin uploads it in
**Settings › Recruitment › Contract template · الإعدادات › التوظيف › قالب العقد**. It is kept on the server only; a new
version stays *pending* until Admin approves it, and contracts already sent keep the version they were made from.
The tests use a made-up template (`tests/fixtures/contract-template.mjs`).

Company details and signatories are **not** in the template: they are `{{fields}}` filled from
**Settings › Companies · الإعدادات › الشركات**. No real names, C.R. numbers or addresses in code or in this repository.

## How the template is filled
- Only `{{key}}` placeholders are replaced; every other word (the Arabic text above all) stays exactly as written.
- A key may be bilingual: `{{key_en}}` / `{{key_ar}}`. A bare `{{key}}` inside the Arabic column (after the U+2066
  mark) gets the Arabic value, elsewhere the English one.
- Converted to PDF with LibreOffice (Noto fonts). The upload check lists missing and unknown placeholders.
- `{{commission_annex_start}}` … `{{commission_annex_end}}`: everything between them is left out when the contract
  has no commission (both markers must be in body paragraphs). The commission annex has a name, not a number
  («ملحق العمولات والحوافز · Commissions and Incentives Annex»), so the other annexes stay 1, 2, 3 either way; the text
  refers to it by that name, never as «الملحق الثالث».
- The MoL work-permit and work-licence rows are left out for Omani employees.
- Rows for one kind of contract only: put a marker anywhere in the row (or, outside a table, the paragraph). The row is
  removed when it doesn't apply, and the marker prints as nothing when it does:
  `{{only_fixed}}` (the fixed-term option and the non-renewal notice in Article 4), `{{only_unlimited}}` (the unlimited
  option), `{{only_non_omani}}`, and `{{template_note}}` (a note for whoever edits the template, never printed).
- Images: `sig_*` (signatures), `company_stamp`, `company_logo`, `qr_nama`, `qr_mol`. The stamp goes only on the final
  contract, after the last company signature, in the signature block and on `sig_company` in the first N annexes
  (Settings › Recruitment, default 3). A draft shows «DRAFT · مسودة» instead.

## Placeholders
**Company (Settings › Companies)** — `letterhead_ar/en` (only the details ticked "Show in contract"),
`footer_company_ar/en`, `company_name_ar/en`, `company_legal_name_ar/en`, `company_cr`,
`company_registered_address_ar/en`, `company_office_address_ar/en`, `company_po_box`, `company_postal_code`,
`company_phone`, `company_email`, `company_website`, `company_logo`, `company_stamp`, `ceo_name_ar/en`,
`ceo_title_ar/en`, `chairman_name_ar/en`, `chairman_title_ar/en`, `company_rep_ar/en`.

**Contract** — `contract_no`, `contract_date`, `mol_contract_no`, `work_permit_no`, `work_licence_no`,
`parent_no`, `effective_date`, `start_date`, `end_date`, `join_date`, `service_from`, `nonrenewal_notice_ar/en`,
`probation_ar/en`, `notice_days`.

**Employee** — `employee_name_ar/en`, `nationality_ar/en`, `birth_date`, `qualification_ar/en`,
`profession_ar/en`, `civil_id`, `passport_no`, `residence_ar/en`, `phone`, `email`.

**Job** — `job_title(_ar/_en)`, `department(_ar/_en)`, `reports_to(_ar/_en)`, `work_location_ar/en`,
`work_address_ar/en`, `work_mode_ar/en`, `supervises`, `job_purpose`, `job_duties`, `decision_authority`,
`financial_limits`, `reports_required`, `field_visits`, `systems_used`, `kpi1..3_name/target/source/review`,
`induction_duration`, `induction_owner_ar/en`, `induction_topics_ar/en`, `induction_procedures_ar/en`.

**Shift** — `work_days_ar/en`, `shift_start`, `shift_end`, `break_ar/en`, `weekly_hours`, `rest_days_ar/en`.

**Pay and benefits** — `salary_effective_date`, `basic_salary`, `housing_allowance`, `transport_allowance`,
`phone_allowance`, `other_allowance`, `other_allowance_name_ar/en`, `total_fixed_salary`, `total_in_words_ar/en`,
`pay_day_ar/en`, `benefits_ar/en`, `annual_leave_days`, `travel_benefits_ar/en`.

**Commission annex** — `commission_period`, `commission_type`, `commission_scope`, `commission_rate`,
`commission_basis`, `commission_trigger`, `commission_pay_date`, `commission_assignment`, `commission_sharing`,
`commission_cancellation`, `commission_end_of_service`, `commission_data_source`, `commission_objection`,
`commission_example_ar/en`.

**Policies annex (Annex 3 from template version 5; Annex 4 before)** — `policy1..8_version`, `policy1..8_received`.

**Signatures and QR** — `sig_employee(_date)`, `sig_ceo(_date)`, `sig_chairman(_date)`, `sig_company`, `qr_nama`, `qr_mol`.
