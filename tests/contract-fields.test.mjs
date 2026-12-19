// The contract's shared columns (Annex 1 "Details · التفاصيل", the commission annex "Agreement · الاتفاق"): a bilingual field written
// bare and only once in the template shows both languages, Arabic first; a field that also sits in the Arabic column, a
// plain value and a date keep one side. Made-up data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bothSides, lawChecks } from "../server/contract-fields.mjs";
import { fillDocx } from "../server/docx.mjs";
import { readZip, makeZip } from "../server/zip.mjs";

test("a bare bilingual field used once shows Arabic then English", () => {
  assert.equal(bothSides("job_title", { ar: "مسؤول مبيعات", en: "Sales Officer" }, 1), "مسؤول مبيعات\nSales Officer");
  assert.equal(bothSides("department", { ar: "المبيعات", en: "Sales" }, 1), "المبيعات\nSales");
  assert.equal(bothSides("systems_used", { ar: "CRM", en: "CRM" }, 1), "CRM", "the same text once");
  assert.equal(bothSides("kpi1_name", { ar: "", en: "Sales value" }, 1), "Sales value");
  const twice = { ar: "تأمين صحي", en: "Medical insurance" };
  assert.deepEqual(bothSides("benefits", twice, 2), twice, "also in the Arabic column: one side each");
  const date = { ar: "3 يناير 2027", en: "3 January 2027" };
  assert.deepEqual(bothSides("start_date", date, 1), date, "not a typed bilingual field");
  assert.equal(bothSides("basic_salary", "600.000", 1), "600.000");
});

test("in the document the two languages are on two lines", () => {
  const doc = '<w:document><w:body><w:p><w:r><w:t>{{job_title}}</w:t></w:r></w:p></w:body></w:document>';
  const out = fillDocx(makeZip([{ name: "word/document.xml", data: Buffer.from(doc) }, { name: "[Content_Types].xml", data: Buffer.from("<Types></Types>") }]),
    { job_title: bothSides("job_title", { ar: "مسؤول مبيعات", en: "Sales Officer" }, 1) });
  const xml = readZip(out).get("word/document.xml").toString("utf8");
  assert.match(xml, /مسؤول مبيعات<\/w:t><w:br\/><w:t xml:space="preserve">Sales Officer/);
});

test("a paragraph holding a picture (signature, stamp, QR) grows to the picture: its line height becomes «auto»", () => {
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
  const doc = '<w:document><w:body>' +
    '<w:p><w:pPr><w:spacing w:after="20" w:before="0" w:line="240"/></w:pPr><w:r><w:t>{{company_stamp}}</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:spacing w:line="200" w:lineRule="exact"/></w:pPr><w:r><w:t>Signature: {{sig_ceo}}</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:spacing w:line="240"/></w:pPr><w:r><w:t>{{name}}</w:t></w:r></w:p></w:body></w:document>';
  const out = fillDocx(makeZip([{ name: "word/document.xml", data: Buffer.from(doc) }, { name: "[Content_Types].xml", data: Buffer.from("<Types></Types>") }]),
    { name: "Test" }, { images: { company_stamp: [{ png, w: 3, h: 3 }], sig_ceo: [{ png, w: 4, h: 1.6 }] } });
  const paras = readZip(out).get("word/document.xml").toString("utf8").match(/<w:p>.*?<\/w:p>/gs);
  assert.match(paras[0], /<w:spacing w:after="20" w:before="0" w:line="240" w:lineRule="auto"\/>/);
  assert.match(paras[1], /<w:spacing w:line="200" w:lineRule="auto"\/>/);
  assert.match(paras[2], /<w:spacing w:line="240"\/>/, "a paragraph without a picture keeps its spacing");
});

test("an Arabic date in the Arabic column reads day, month, year (right to left inside the column's left-to-right mark)", () => {
  const doc = '<w:document><w:body><w:p><w:r><w:t>⁦{{start_date}}⁩ · ⁦{{civil_id}}⁩ · {{start_date}}</w:t></w:r></w:p></w:body></w:document>';
  const out = fillDocx(makeZip([{ name: "word/document.xml", data: Buffer.from(doc) }, { name: "[Content_Types].xml", data: Buffer.from("<Types></Types>") }]),
    { start_date: { ar: "3 يناير 2027", en: "3 January 2027" }, civil_id: "12345678" });
  const xml = readZip(out).get("word/document.xml").toString("utf8");
  assert.ok(xml.includes("⁦⁧3 يناير 2027⁩⁩"), "Arabic side: right to left inside the mark");
  assert.ok(xml.includes("⁦12345678⁩"), "numbers only: left as they were");
  assert.ok(xml.includes("· 3 January 2027<"), "English side: unchanged");
});

test("Labour Law on the contract terms: probation ≤ 3 months and once; notice, leave, non-renewal ≥ 30 days; fixed-term ≤ 5 years", () => {
  const c = (terms, more = {}) => ({ kind: "contract", contract_type: "fixed", start_date: "2027-01-03", end_date: "2028-01-02", fields: { terms: { probation_months: 3, notice_days: 30, annual_leave_days: 30, nonrenewal_notice_days: 30, ...terms } }, ...more });
  const codes = (x) => lawChecks(x).law.map((l) => l.code);
  assert.deepEqual(codes(c({})), []);
  assert.deepEqual(codes(c({ probation_months: 6 })), ["probation_max"]);
  assert.deepEqual(codes(c({ notice_days: 15, annual_leave_days: 21, nonrenewal_notice_days: 7 })), ["notice_min", "annual_min", "nonrenewal_min"]);
  assert.deepEqual(codes(c({ notice_days: 0, annual_leave_days: 0 })), [], "0 is the default 30 days");
  assert.deepEqual(codes(c({}, { parent_id: 1, changes: { reason: "renewal" } })), ["probation_again"]);
  assert.deepEqual(codes(c({ probation_months: 0 }, { parent_id: 1, changes: { reason: "renewal" } })), []);
  assert.deepEqual(codes(c({}, { parent_id: 1, changes: { reason: "company_change" } })), [], "another company is a new employer");
  assert.deepEqual(lawChecks(c({}, { end_date: "2032-01-05" })).warnings.map((w) => w.code), ["fixed_over_5y"]);
  assert.deepEqual(lawChecks(c({ service_from: "2023-01-01" }, { end_date: "2028-01-02" })).warnings.map((w) => w.code), ["fixed_over_5y"], "renewals count from the first contract");
  assert.deepEqual(lawChecks(c({}, { end_date: "2031-12-31", contract_type: "unlimited" })).warnings, []);
});

test("rows for one kind of contract: {{only_fixed}} / {{only_unlimited}} keep or remove the whole row; {{template_note}} never prints", () => {
  const row = (en, ar) => `<w:tr><w:tc><w:p><w:r><w:t>${en}</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>${ar}</w:t></w:r></w:p></w:tc></w:tr>`;
  const doc = "<w:document><w:body><w:tbl>" + row("{{template_note}}Choose one option", "اختر أحد الخيارين") +
    row("{{only_unlimited}}Unlimited from {{start_date}}", "غير محدد المدة من ⁦{{start_date}}⁩") + row("{{only_fixed}}Fixed from {{start_date}} to {{end_date}}", "محدد المدة") +
    row("Start of work {{start_date}}", "مباشرة العمل") + "</w:tbl><w:p><w:r><w:t>{{only_fixed}}Non-renewal notice</w:t></w:r></w:p></w:body></w:document>";
  const zip = makeZip([{ name: "word/document.xml", data: Buffer.from(doc) }, { name: "[Content_Types].xml", data: Buffer.from("<Types></Types>") }]);
  const render = (fixed) => readZip(fillDocx(zip, { start_date: "3 January 2027", end_date: "2 January 2029", only_fixed: "", only_unlimited: "", template_note: "" },
    { rowsIf: [["only_fixed", fixed], ["only_unlimited", !fixed], ["template_note", false]], optional: ["only_fixed", "only_unlimited", "template_note"] })).get("word/document.xml").toString("utf8").replace(/<[^>]+>/g, " ");
  const f = render(true), u = render(false);
  assert.match(f, /Fixed from 3 January 2027 to 2 January 2029/); assert.match(f, /Non-renewal notice/);
  assert.ok(!/Unlimited|غير محدد|Choose one|اختر/.test(f), f);
  assert.match(u, /Unlimited from 3 January 2027/); assert.ok(!/Fixed from|محدد المدة |Non-renewal|Choose one/.test(u.replace("غير محدد المدة", "")), u);
  assert.match(u, /Start of work/); assert.ok(!/\{\{/.test(f + u), "no marker left");
});

test("font: every run, style and default of the contract is set in Noto Kufi Arabic; the words stay the same", () => {
  const K = "Noto Kufi Arabic";
  const doc = `<w:document><w:body>`
    + `<w:p><w:pPr><w:spacing w:line="240" w:lineRule="exact"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:cs="Arial" w:asciiTheme="minorHAnsi"/><w:b/></w:rPr><w:t>يلتزم الطرف الثاني</w:t></w:r></w:p>`
    + `<w:p><w:r><w:t>Plain run {{job_title}}</w:t></w:r><w:r><w:rPr><w:rStyle w:val="Strong"/></w:rPr><w:t>styled</w:t></w:r><w:r><w:rPr/><w:t>empty</w:t></w:r></w:p>`
    + `<w:tbl><w:tr><w:trPr><w:trHeight w:val="300" w:hRule="exact"/></w:trPr><w:tc><w:p><w:r><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/></w:rPr><w:sym w:font="Symbol" w:char="F0B7"/></w:r></w:p></w:tc></w:tr></w:tbl>`
    + `</w:body></w:document>`;
  const styles = `<w:styles><w:docDefaults><w:pPrDefault/></w:docDefaults><w:style w:styleId="Normal"><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/></w:rPr></w:style></w:styles>`;
  const zip = makeZip([{ name: "word/document.xml", data: Buffer.from(doc) }, { name: "word/styles.xml", data: Buffer.from(styles) }, { name: "[Content_Types].xml", data: Buffer.from("<Types></Types>") }]);
  const out = readZip(fillDocx(zip, { job_title: "Sales Officer" }, { font: K }));
  const xml = out.get("word/document.xml").toString(), st = out.get("word/styles.xml").toString();
  const runs = xml.match(/<w:r>.*?<\/w:r>/gs);
  assert.equal(runs.length, 5);
  for (const r of runs.slice(0, 4)) assert.match(r, new RegExp(`<w:rFonts w:ascii="${K}" w:hAnsi="${K}" w:eastAsia="${K}" w:cs="${K}"/>`), r);
  assert.ok(!/Times New Roman|w:asciiTheme|Calibri/.test(xml + st), "no other font, no theme font left");
  assert.match(runs[2], /<w:rPr><w:rStyle w:val="Strong"\/><w:rFonts /, "the font comes after the run's style");
  assert.match(runs[4], /w:ascii="Symbol"/, "a symbol font keeps its glyphs");
  assert.match(st, new RegExp(`<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${K}"`), "the document default too");
  assert.match(xml, /w:lineRule="atLeast"/); assert.match(xml, /w:hRule="atLeast"/, "an exact height can't cut the taller font");
  const words = (x) => x.match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g).join("");
  assert.equal(words(xml), words(readZip(fillDocx(zip, { job_title: "Sales Officer" })).get("word/document.xml").toString()), "the text is the same");
  assert.ok(!readZip(fillDocx(zip, { job_title: "x" })).get("word/document.xml").toString().includes(K), "without font nothing changes");
});
