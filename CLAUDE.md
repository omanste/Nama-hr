# Working on the Nama HR portal

## Every change
- Work on `dev` (dev.hr.nama.omanste.com, deployed by Dokploy on push). Never push to `main` / live without the owner's
  explicit confirmation.
- Add an entry to `CHANGELOG-HR.md` under today's date: `- [Area · Type] English | عربي`, a description line
  (English | Arabic), then `key: …`. The HR system updates page reads this file.

## HR 2.0 carry-over (required)
- After every change, add an entry to `docs/HR2-CARRY-OVER.md` (date and commit; what changed EN + AR; the rule staff
  now rely on; the HR 2.0 phase or "NEW — not in plan"; data/fields to migrate later). Docs only — HR 2.0 is built in
  omanste/crm.nama and reads this file before each phase.

## User guides (required)
- A change to a screen or a step updates the matching guide in `server/guides/<id>.json` (staff, manager, hr, pantry)
  in the same commit, then `npm run guide:bump <id> "English | عربي"`. `npm test` fails if a guide changed without a
  bump. See `docs/guides/README.md`.

## Oman Labour Law (required — act as the owner's legal check)
- The law is Royal Decree 53/2023. The official Arabic text is `docs/compliance/oman-labour-law-RD-53-2023-ar-official-gazette.pdf`
  (search it in `…-ar.txt`; open the page in the PDF before relying on a number). `docs/compliance/README.md` maps articles to pages.
- Before building or changing anything on leave, working hours, overtime, rest days, attendance, wages or deductions,
  contracts (probation, notice, duration, non-renewal), termination, discipline, end of service, women, juveniles or job ads:
  check it against the law. If what is asked, or what the portal already does, is not in line with the law, say so to
  the owner in the reply — the article, what the law says, what the portal does — and propose the fix. Never build a rule
  that breaks the law unless the owner decides it in writing; record that decision in `docs/compliance/oman-labour-law-2023-check.md`.
- Keep the open list in section 11 of that file current: add new findings, mark fixed ones with the date and commit.
- This covers texts too: guides, messages and notifications, the contract fields and template, job ads and the careers page.
  If a text tells staff something the law doesn't allow (or leaves out a right), say so and propose the wording.
- At the start of each new phase or module, read section 13 of that file (what the law asks per phase), build within it,
  and tell the owner which articles the module touches. New findings go in section 12 (N-numbers) until fixed.

## Before pushing
- `npm test` and `npm run test:e2e`.
