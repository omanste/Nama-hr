// A made-up bilingual contract template for the tests (the real, approved one is uploaded by HR on the server and is
// never in this repository). Arabic placeholders are wrapped in U+2066 … U+2069, like the approved template.
import { makeZip } from "../../server/zip.mjs";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const run = (t) => `<w:r><w:rPr><w:shd w:val="clear" w:color="auto" w:fill="FBF1D6"/><w:color w:val="7A5A12"/></w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`;
const p = (...runs) => `<w:p>${runs.join("")}</w:p>`;
const ar = (k) => `⁦{{${k}}}⁩`;
const row = (...cells) => `<w:tr>${cells.map((c) => `<w:tc><w:tcPr><w:tcW w:w="4800" w:type="dxa"/></w:tcPr>${p(run(c))}</w:tc>`).join("")}</w:tr>`;
const table = (...rows) => `<w:tbl><w:tblPr><w:tblW w:w="9600" w:type="dxa"/></w:tblPr>${rows.join("")}</w:tbl>`;

export const FIXED_AR = "يلتزم الطرف الثاني بأداء العمل المتفق عليه بأمانة وإخلاص.";

export function makeTemplate({ extra = "" } = {}) {
  const body = [
    p(run("{{letterhead_ar}}")), p(run("{{letterhead_en}}")),
    p(run("عقد عمل — Employment Contract")), p(run("رقم العقد: {{contract_no}} — Contract no.: {{contract_no}}")),
    table(row("رقم عقد الوزارة: {{mol_contract_no}}", "MoL contract no.: {{mol_contract_no}}"), row("رقم تصريح العمل · Work permit no.: {{work_permit_no}}"), row("رقم رخصة العمل · Work licence no.: {{work_licence_no}}")),
    p(run(`الطرف الأول: ${ar("company_name_ar")} سجل تجاري رقم {{company_cr}}`)), p(run("First party: {{company_name_en}}, C.R. {{company_cr}}")),
    p(run(`الطرف الثاني: ${ar("employee_name_ar")} الجنسية ${ar("nationality_ar")} تاريخ الميلاد ${ar("birth_date")}`)), p(run("Second party: {{employee_name_en}}, nationality {{nationality_en}}, born {{birth_date}}")),
    p(run(`المسمى الوظيفي: ${ar("job_title_ar")} — Job title: {{job_title_en}}`)),
    p(run(`المهام: ${ar("job_duties")}`)), p(run("Duties: {{job_duties}}")),
    table(row("{{template_note}}يحدد نوع العقد باختيار أحد الخيارين · Choose one option"), row("{{only_unlimited}}عقد غير محدد المدة · Contract of unlimited duration"),
      row("{{only_fixed}}عقد محدد المدة ينتهي في · Fixed-term contract ending on: {{end_date}}"), row("{{only_non_omani}}مكافأة نهاية الخدمة لغير العماني · Non-Omani end-of-service gratuity")),
    p(run(`تاريخ المباشرة: ${ar("start_date")} — Start date: {{start_date}}`)), p(run(`فترة التجربة: ${ar("probation_ar")} — Probation: {{probation_en}}`)),
    p(run(`الأجر الأساسي {{basic_salary}} والإجمالي {{total_fixed_salary}} ريال عماني (${ar("total_in_words_ar")}) — {{total_in_words_en}}`)),
    p(run(`المزايا: ${ar("benefits_ar")} — Benefits: {{benefits_en}}`)),
    p(run(FIXED_AR)),
    p(run("{{commission_annex_start}}")), p(run("ملحق العمولة — Commission annex: {{commission_type_ar}} / {{commission_type_en}}")), p(run("{{commission_annex_end}}")),
    table(row("الموظف · Employee {{sig_employee}} {{sig_employee_date}}", "الرئيس التنفيذي · CEO {{sig_ceo}} {{sig_ceo_date}}"), row("رئيس مجلس الإدارة · Chairman {{sig_chairman}} {{sig_chairman_date}}", "الختم · Stamp {{company_stamp}}")),
    p(run("الملحق 1 — عن الشركة · Annex 1 — for the company {{sig_company}}")), p(run("الملحق 4 — عن الشركة · Annex 4 — for the company {{sig_company}}")),
    extra,
  ].join("");
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rId1"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="500" w:footer="500" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const footer = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr ${W}>${p(run("{{contract_no}} · {{employee_name_en}} {{qr_nama}} {{qr_mol}}"))}</w:ftr>`;
  return makeZip([
    { name: "[Content_Types].xml", data: Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`) },
    { name: "_rels/.rels", data: Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`) },
    { name: "word/document.xml", data: Buffer.from(doc) },
    { name: "word/footer1.xml", data: Buffer.from(footer) },
    { name: "word/_rels/document.xml.rels", data: Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>`) },
    { name: "word/_rels/footer1.xml.rels", data: Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`) },
  ]);
}
