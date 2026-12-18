# HR portal user guides

The guides live in the portal: **HR system updates › User guides · دليل الاستخدام** (`#/hr-updates/guides`). Each person
sees the guides for their role, reads them with search in Arabic or English, and downloads a PDF — **Mobile** (portrait,
large text, one step a page) or **Computer** (A4, two columns) — from the PDF preview (Download / Print).

| Guide | Who sees it | Source |
|---|---|---|
| Staff guide · دليل الموظف | everyone | `server/guides/staff.json` |
| Manager guide · دليل المدير المباشر | managers, department approvers, anyone's direct manager | `server/guides/manager.json` |
| HR guide · دليل الموارد البشرية | HR | `server/guides/hr.json` |
| Pantry guide · دليل البانتري | the office boy | `server/guides/pantry.json` |
| Recruitment & contracts guide · دليل التوظيف وعقود العمل | HR and Admin; the CEO and the Chairman see only its approving-and-signing part | `server/guides/recruitment.json` |

HR, the CEO, the Chairman and Admin see all five. A part can name its readers with `"roles": [...]` (the recruitment
guide uses it); a part without `roles` is for everyone who sees the guide. Rules: `server/guides.mjs` (`guideIdsFor`).

## Changing a guide

Every change to a screen or a step updates the matching guide **in the same commit**:

1. Edit `server/guides/<id>.json` — every text is `{ "ar": "…", "en": "…" }`; a step is a title and blocks
   (`p` text — add `"small": true` for a grey note; `chips` buttons, `arrow` when they are steps; `code`; `list`).
   Only these four types exist: a block such as `{"type": "small"}` stops the guide from opening (the test checks it). Button names exactly
   as the portal shows them (`public/js/i18n-dict.js`).
2. `npm run guide:bump <id> "What changed, in English | ما الذي تغيّر، بالعربية"` — new version, today's date, the line
   at the top of "What's new", and the content hash.
3. `npm test` — `tests/guides.test.mjs` fails if a guide's content changed without a bump, or a text lacks a language.

After the deploy, the portal shows the new version and date, and everyone who reads that guide gets a bell
notification "Your guide was updated".
