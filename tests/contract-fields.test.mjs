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
