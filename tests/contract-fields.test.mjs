// The contract's shared columns (Annex 1 "Details · التفاصيل", Annex 3 "Agreement · الاتفاق"): a bilingual field written
// bare and only once in the template shows both languages, Arabic first; a field that also sits in the Arabic column, a
// plain value and a date keep one side. Made-up data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bothSides } from "../server/contract-fields.mjs";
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
