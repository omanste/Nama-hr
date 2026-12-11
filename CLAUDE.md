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

## Before pushing
- `npm test` and `npm run test:e2e`.
