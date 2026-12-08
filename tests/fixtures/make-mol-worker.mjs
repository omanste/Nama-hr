// Builds tests/fixtures/fake-mol-worker.pdf: a made-up Ministry of Labour "Registering Worker Details" page (English, then
// Arabic) — no real person. Run: node tests/fixtures/make-mol-worker.mjs (needs Playwright's Chromium).
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const EN = [["Worker Details"],
  ["Civil Number", "98765432", "Visa Number", "45678901"],
  ["Name", "SAMPLE TEST WORKER PERSON"],
  ["ROP Card Expiry Date", "14/03/2028", "Visa Issue Date", "15/03/2025"],
  ["Gender", "Male", "Visa Expiry Date", "14/03/2027"],
  ["Nationality", "India", "Passport Number", "Z1234567"],
  ["Birth Date", "05/07/1990", "Passport Issue Country", "India"],
  ["Arrival Date", "20/03/2025", "Passport Expiry Date", "30/09/2031"],
  ["Passport Issue Date", "01/10/2021"],
  ["Employer Details"], ["CR Number", "1112223"], ["Employer Name", "SAMPLE TRADING LLC"],
  ["Work Permit Details"],
  ["Labour Authorisation Number", "12/345678", "Issue Date", "10/03/2025"],
  ["Work Permit Number", "7654321", "Expiry Date", "09/03/2027"],
  ["Work Permit Status", "Active", "Work Permit Duration", "24M"],
  ["Work Permit Status Date", "", "Skill Level", "High skill"],
  ["Activity", "111111 - Sample activity (test)"],
  ["Occupation", "2411010101 - Accountant"],
  ["Work Location", "Muscat / Bawshar / Sample"]];
const AR = [["بيانات العامل"], ["الرقم المدني", "98765432"], ["اسم العامل", "سالم عامل تجريبي مؤقت"], ["رقم التأشيرة", "45678901"],
  ["النوع", "ذكر"], ["الجنسية", "هندي"], ["تاريخ الميلاد", "05/07/1990"], ["المهنة", "2411010101 - محاسب"]];

const row = (r) => r.length === 1 ? `<h3>${r[0]}</h3>` : `<div class="r">${r.map((c) => `<span>${c}</span>`).join("")}</div>`;
const html = `<!doctype html><meta charset="utf-8"><style>body{font:13px Arial;margin:30px} .r{display:grid;grid-template-columns:180px 200px 180px 1fr;margin:8px 0}
  .p{page-break-after:always} .ar{direction:rtl}</style>
  <div class="p"><h2>Registering Worker Details</h2>${EN.map(row).join("")}</div>
  <div class="ar"><h2>تسجيل بيانات العامل</h2>${AR.map(row).join("")}</div>`;
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html);
await page.pdf({ path: new URL("./fake-mol-worker.pdf", import.meta.url).pathname, format: "A4" });
await browser.close();
