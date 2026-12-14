// Labour-law compliance report for management, in Arabic, as a PDF.
//   node tools/compliance-report.mjs docs/compliance/reports/2026-12-15-labour-law-ar.md
// The .md file: "# title" · "period: …" · "> " opening lines · "## [done|decided|proposed|next] section" · "### area" · "- " lines.
// A line "المادة 70 — text" shows the article as a tag. The PDF is written next to the .md. Needs Playwright's Chromium.
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath, pathToFileURL } from "node:url"; import { createRequire } from "node:module";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = process.argv[2]; if (!src) { console.error("usage: node tools/compliance-report.mjs docs/compliance/reports/<date>-labour-law-ar.md"); process.exit(1); }
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const R = { title: "", period: "", intro: [], sections: [] }; let sec = null, area = null;
for (const raw of fs.readFileSync(path.resolve(src), "utf8").split(/\r?\n/)) { const ln = raw.trim(); let m;
  if ((m = /^#\s+(.*)$/.exec(ln))) R.title = m[1];
  else if ((m = /^period:\s*(.*)$/.exec(ln))) R.period = m[1];
  else if ((m = /^>\s*(.*)$/.exec(ln))) R.intro.push(m[1]);
  else if ((m = /^##\s+(?:\[(\w+)\]\s*)?(.*)$/.exec(ln))) { sec = { kind: m[1] || "", title: m[2], areas: [] }; area = null; R.sections.push(sec); }
  else if ((m = /^###\s+(.*)$/.exec(ln)) && sec) { area = { title: m[1], items: [] }; sec.areas.push(area); }
  else if ((m = /^-\s+(.*)$/.exec(ln)) && sec) { if (!area) { area = { title: "", items: [] }; sec.areas.push(area); } area.items.push(m[1]); } }
const count = (k) => R.sections.filter((s) => s.kind === k).reduce((n, s) => n + s.areas.reduce((a, x) => a + x.items.length, 0), 0);
const item = (t) => { const m = /^(الماد(?:ة|تان|ات|ة)\s[^—]+?|المواد\s[^—]+?)\s—\s(.*)$/.exec(t); return m ? `<span class="art">${esc(m[1])}</span>${esc(m[2])}` : esc(t); };
const font = (f) => pathToFileURL(path.join(ROOT, "public/fonts", f)).href;
const logo = "data:image/png;base64," + fs.readFileSync(path.join(ROOT, "public/logo-wordmark.png")).toString("base64");
const KIND = { done: ["#1f7a4d", "#e8f5ee"], decided: ["#154540", "#eef3f2"], proposed: ["#a8640a", "#fdf3e1"], next: ["#55606b", "#eef0f2"], "": ["#154540", "#eef3f2"] };
const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(R.title)}</title><style>
@font-face{font-family:"PlexAr";font-weight:400;src:url(${font("ibm-plex-sans-arabic-arabic-400-normal.woff2")}) format("woff2")}
@font-face{font-family:"PlexAr";font-weight:600;src:url(${font("ibm-plex-sans-arabic-arabic-600-normal.woff2")}) format("woff2")}
@font-face{font-family:"PlexLa";font-weight:400;src:url(${font("ibm-plex-sans-arabic-latin-400-normal.woff2")}) format("woff2")}
@font-face{font-family:"PlexLa";font-weight:600;src:url(${font("ibm-plex-sans-arabic-latin-600-normal.woff2")}) format("woff2")}
@font-face{font-family:"Kufi";font-weight:700;src:url(${font("noto-kufi-arabic-arabic-700-normal.woff2")}) format("woff2"),url(${font("noto-kufi-arabic-latin-700-normal.woff2")}) format("woff2")}
*{box-sizing:border-box}body{margin:0;font-family:"PlexAr","PlexLa",sans-serif;color:#1b2a28;font-size:11pt;line-height:1.8}
.top{display:flex;align-items:center;gap:16px;border-bottom:3px solid #DCB96B;padding-bottom:12px;margin-bottom:14px}.top img{height:46px}.top .t{flex:1}
h1{font-family:"Kufi","PlexAr",sans-serif;font-size:18pt;margin:0;color:#154540;font-weight:700;line-height:1.5}.per{color:#55606b;font-size:10pt}
.kp{display:flex;gap:10px;margin:12px 0 14px}.kp div{flex:1;border:1px solid #dfe5e3;border-radius:10px;padding:8px 12px;text-align:center}.kp b{display:block;font-size:17pt;line-height:1.3}.kp span{font-size:9.5pt;color:#55606b}
.intro{background:#f6f8f7;border-inline-start:4px solid #154540;border-radius:8px;padding:10px 14px;margin-bottom:14px}
h2{font-size:13pt;margin:18px 0 6px;padding:6px 12px;border-radius:8px;font-weight:600;break-after:avoid}
h3{font-size:11pt;margin:10px 0 2px;color:#154540;font-weight:600;break-after:avoid}
ul{margin:2px 0 6px;padding-inline-start:22px}li{margin:3px 0;break-inside:avoid}
.art{display:inline-block;font-size:9pt;font-weight:600;color:#154540;background:#eef3f2;border:1px solid #cfe0dc;border-radius:6px;padding:0 7px;margin-inline-end:6px;line-height:1.7}
.foot{margin-top:18px;border-top:1px solid #dfe5e3;padding-top:8px;color:#7a858f;font-size:9pt;text-align:center}
</style></head><body>
<div class="top"><div class="t"><h1>${esc(R.title)}</h1><div class="per">${esc(R.period)}</div></div><img src="${logo}" alt="Nama"></div>
<div class="kp"><div><b style="color:#1f7a4d">${count("done")}</b><span>نقطة صُحّحت</span></div><div><b style="color:#154540">${count("decided")}</b><span>قرارات للإدارة طُبّقت</span></div><div><b style="color:#a8640a">${count("proposed")}</b><span>مقترحات للاعتماد</span></div></div>
${R.intro.length ? `<div class="intro">${R.intro.map(esc).join("<br>")}</div>` : ""}
${R.sections.map((s) => { const [c, bg] = KIND[s.kind] || KIND[""]; return `<h2 style="color:${c};background:${bg}">${esc(s.title)}</h2>${s.areas.map((a) => `${a.title ? `<h3>${esc(a.title)}</h3>` : ""}<ul>${a.items.map((it) => `<li>${item(it)}</li>`).join("")}</ul>`).join("")}`; }).join("")}
<div class="foot">نماء · بوابة الموارد البشرية · المرجع: قانون العمل الصادر بالمرسوم السلطاني 53/2023 (النص العربي الرسمي)</div>
</body></html>`;
const require = createRequire(import.meta.url); const { chromium } = process.env.PW_MODULE ? await import(process.env.PW_MODULE) : require("playwright");
const out = path.resolve(src).replace(/\.md$/, ".pdf"); const tmp = out.replace(/\.pdf$/, ".tmp.html"); fs.writeFileSync(tmp, html);
const browser = await chromium.launch(); const page = await browser.newPage(); await page.goto(pathToFileURL(tmp).href); await page.evaluate(() => document.fonts.ready);
await page.pdf({ path: out, format: "A4", printBackground: true, margin: { top: "16mm", bottom: "18mm", left: "16mm", right: "16mm" }, displayHeaderFooter: true, headerTemplate: "<span></span>",
  footerTemplate: `<div style="width:100%;font-size:8px;color:#888;text-align:center"><span class="pageNumber"></span> / <span class="totalPages"></span></div>` });
await browser.close(); fs.unlinkSync(tmp); console.log(`written ${path.relative(ROOT, out)} — ${count("done")} fixed, ${count("decided")} decisions, ${count("proposed")} proposals`);
