// A made-up Royal Oman Police "Visa Confirmation" (e-Visa) PDF for the tests: the same labels and layout (label : value on
// one line, two columns), a photo and a QR code — every name and number is invented, no real person.
// makeEvisa(options) → Buffer. Needs Playwright's Chromium (a dev dependency) and the qrcode package.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

export const EVISA_DEFAULTS = {
  grant: "10-11-2026", useBy: "09-05-2027", appNo: "202611100001", visaNo: "55512345", expiry: "",
  family: "TESTFAMILY", given: "SAMPLE CHILD", gender: "F", nationality: "INDIA", occupation: "DEPENDENT",
  passport: "X9876543", passportExpiry: "2031-06-30", stay: "2 Years", entries: "Multiple", sponsorEn: "SAMPLE TEST SPONSOR",
  sponsorAr: "", sponsorAddress: "MUSCAT, BAWSHAR", printed: "08-12-2026 10:15:00", typeCode: "14A",
  typeEn: "Relative Joining Visa", typeAr: "تأشيرة التحاق بالأقارب", category: "RESIDENT", qr: "https://evisa.example.test/verify?v=55512345",
  photo: true,
};

export async function makeEvisa(opts = {}) {
  const o = { ...EVISA_DEFAULTS, ...opts };
  const QR = require("qrcode");
  const qr = o.qr ? await QR.toDataURL(o.qr, { margin: 2, width: 180 }) : "";
  const { chromium } = require("playwright");
  const pair = (l1, v1, l2, v2) => `<tr><td class="l">${l1}</td><td>:</td><td class="v">${v1}</td><td class="l">${l2 || ""}</td><td>${l2 ? ":" : ""}</td><td class="v">${v2 || ""}</td></tr>`;
  const html = `<!doctype html><meta charset="utf-8"><style>body{font:12px Arial;margin:28px} td{padding:5px 4px;vertical-align:top} .l{font-weight:bold;width:170px}
    .v{width:190px} h1,h2,h3{margin:4px 0;text-align:center} .top{display:flex;justify-content:space-between;align-items:center} .ar{direction:rtl;text-align:center}</style>
    <div class="top"><canvas id="ph" width="240" height="300"></canvas>
      <div><h2>SULTANATE OF OMAN</h2><h3>ROYAL OMAN POLICE</h3><h3>General Directorate of Passports &amp; Civil Status</h3><h1>Visa Confirmation</h1></div>
      ${qr ? `<img src="${qr}" width="150" height="150">` : "<span></span>"}</div>
    <p style="text-align:center;font-size:15px"><b>${o.typeCode} - ${o.typeEn} (${o.category})</b></p>
    <p class="ar" style="font-size:15px">${o.typeAr}</p>
    <table>
      ${pair("Visa Grant Date", o.grant, "Visa Use By Date", o.useBy)}
      ${pair("Visa Application No", o.appNo, "Visa Number", o.visaNo)}
      ${pair("Visa Expiry Date", o.expiry, "Length of Stay in Oman", o.stay)}
      ${pair("Family Name", o.family, "Given Name(s)", o.given)}
      ${pair("Gender", o.gender, "Nationality", o.nationality)}
      ${pair("Occupation Name", o.occupation, "Number of Entries", o.entries)}
      ${pair("Travel Document Number", o.passport, "Travel Document Expiry Date", o.passportExpiry)}
      ${pair("Sponsor Name", o.sponsorEn, "Sponsor Address", o.sponsorAddress)}
    </table>
    ${o.sponsorAr ? `<p class="ar">اسم الكفيل : ${o.sponsorAr}</p>` : ""}
    <p>Printed on : ${o.printed}</p>`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html);
    if (o.photo) await page.evaluate(() => {
      // a made-up portrait: a soft gradient and shapes (many colours, like a real photo)
      const c = document.getElementById("ph"), x = c.getContext("2d");
      const g = x.createLinearGradient(0, 0, 240, 300); g.addColorStop(0, "#8fb3d9"); g.addColorStop(1, "#e8d2b0");
      x.fillStyle = g; x.fillRect(0, 0, 240, 300);
      const f = x.createRadialGradient(120, 110, 10, 120, 110, 70); f.addColorStop(0, "#f1c9a5"); f.addColorStop(1, "#b07a52");
      x.fillStyle = f; x.beginPath(); x.ellipse(120, 115, 58, 72, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = "#3b5b7a"; x.fillRect(40, 220, 160, 80);
      const url = c.toDataURL("image/jpeg", 0.92), img = new Image(); img.src = url; img.width = 120; img.height = 150; c.replaceWith(img);
    });
    else await page.evaluate(() => document.getElementById("ph").remove());
    await page.waitForTimeout(100);
    return await page.pdf({ format: "A4", printBackground: true });
  } finally { await browser.close(); }
}
