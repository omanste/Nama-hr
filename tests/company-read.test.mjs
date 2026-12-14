// Reading a company document (commercial registration, municipality licence, Chamber of Commerce, insurance …) to fill the
// "Add document" form. Made-up companies and numbers only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCompanyDoc, checkCompanyAnswer, kindOf, cleanText } from "../server/company-read.mjs";

const today = "2026-12-14";

test("a commercial registration certificate (English and Arabic labels, dd/mm/yyyy)", () => {
  const text = `Sultanate of Oman
Ministry of Commerce, Industry and Investment Promotion
Commercial Registration Certificate                          شهادة السجل التجاري
Commercial Registration No. : 1234567                         رقم السجل التجاري : 1234567
Company Name : Example Trading LLC                            اسم الشركة : مثال للتجارة ش.م.م
Registration Date : 05/03/2019                                 تاريخ التسجيل : 05/03/2019
Expiry Date : 04/03/2028                                       تاريخ الانتهاء : 04/03/2028
Membership in Chamber of Commerce: 98765`;
  assert.deepEqual(parseCompanyDoc(text, { today }), { doc_type: "cr", number: "1234567", issue_date: "2019-03-05", expiry_date: "2028-03-04" });
});

test("Arabic only, with Arabic-Indic digits and the value before the label (a reversed line)", () => {
  const text = "سلطنة عمان\nشهادة السجل التجاري\nرقم السجل التجاري: ١٢٣٤٥٦٧\n٢٠٢٧/٠١/٣١ :تاريخ الانتهاء\nتاريخ الإصدار: ٢٠٢٥/٠٢/٠١";
  assert.deepEqual(parseCompanyDoc(text, { today }), { doc_type: "cr", number: "1234567", issue_date: "2025-02-01", expiry_date: "2027-01-31" });
});

test("a municipality licence and an insurance policy: their own number labels, dates written with month names", () => {
  assert.deepEqual(parseCompanyDoc("Muscat Municipality\nLicence No: ML-2024/5521\nIssue Date: 10 Jan 2026\nExpiry Date: 9 Jan 2027", { today }),
    { doc_type: "municipality", number: "ML-2024/5521", issue_date: "2026-01-10", expiry_date: "2027-01-09" });
  assert.deepEqual(parseCompanyDoc("Medical Insurance Policy Schedule\nPolicy No.: P/2026/0099\nPeriod From: 01-07-2026   Period To: 30-06-2027", { today }),
    { doc_type: "insurance", number: "P/2026/0099", issue_date: "2026-07-01", expiry_date: "2027-06-30" });
});

test("no labels read (a poor scan): one date in the past and one ahead are taken as issue and expiry", () => {
  assert.deepEqual(parseCompanyDoc("Chamber of Commerce and Industry\n12/02/2026     11/02/2027", { today }), { doc_type: "chamber", issue_date: "2026-02-12", expiry_date: "2027-02-11" });
  assert.deepEqual(parseCompanyDoc("Chamber of Commerce\n12/02/2026 11/02/2027 01/01/2028", { today }), { doc_type: "chamber" }, "two dates ahead: not guessed");
  assert.deepEqual(parseCompanyDoc("Hello\n12/02/2026 11/02/2027", { today }), {}, "unknown kind: not guessed");
});

test("the earliest title decides the kind; the text is cleaned of direction marks and joined letter shapes", () => {
  assert.equal(kindOf(cleanText("Commercial Registration ... Chamber of Commerce")), "cr");
  assert.equal(kindOf(cleanText("عقد إيجار")), "lease");
  assert.equal(cleanText("⁦١٢⁩ ﺍﻟﺴﺠﻞ"), "12 السجل");
});

test("the AI's answer is checked: known kind, plausible number, real dates in order", () => {
  assert.deepEqual(checkCompanyAnswer({ kind: "cr", number: " 1234567 ", issue_date: "2019-03-05", expiry_date: "2028-03-04", branch: "Salalah branch" }),
    { doc_type: "cr", number: "1234567", issue_date: "2019-03-05", expiry_date: "2028-03-04", description: "Salalah branch" });
  assert.deepEqual(checkCompanyAnswer({ kind: "passport", number: "none", issue_date: "2028-01-01", expiry_date: "2027-02-30" }), { issue_date: "2028-01-01" });
  assert.deepEqual(checkCompanyAnswer({ issue_date: "2029-01-01", expiry_date: "2028-01-01" }), { expiry_date: "2028-01-01" }, "issue after expiry: dropped");
  assert.deepEqual(checkCompanyAnswer(null), {});
});
