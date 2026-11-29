// The computer version of a two-language guide page (guide-pantry.html, guide-mgr.html, guide-mobile.html):
// node guide-desktop.mjs <html> <out.pdf> — A4 landscape pages. The steps sit in rows of three (a part's heading across
// the page); a row that doesn't fit starts the next page, so no step is split. Arabic pages first, then English.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(HERE, "../../package.json"))(process.env.PW_MODULE || "playwright");
const [src, out] = process.argv.slice(2).map((x) => path.resolve(x));
const W = 1047, H = 716; // A4 landscape at 96 dpi, less 10 mm margins
const DESK = `
  html,body{margin:0;background:var(--bg)}
  .toc,.lang{display:none!important}
  .top .wrap{max-width:none!important;padding:20px 26px!important}
  .dk-page{width:${W}px;height:${H}px;overflow:hidden;display:flex;flex-direction:column;gap:12px;break-after:page}
  .dk-page:last-child{break-after:auto}
  .dk-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;align-items:start}
  .dk-row>section{margin:0}
  .dk-row.two{grid-template-columns:repeat(2,minmax(0,1fr))}
  .dk-page section p,.dk-page section li{font-size:16px!important;line-height:1.6!important}
  .dk-full>h2.part{margin:4px 0 0!important}
  .dk-full>footer{margin:0!important}
  .top{border-radius:14px;overflow:hidden}
`;
const b = await chromium.launch(); const parts = [];
for (const lang of ["ar", "en"]) {
  const p = await b.newPage({ viewport: { width: W, height: H } });
  await p.emulateMedia({ media: "print" }); // measured as it will print
  await p.goto("file://" + src, { waitUntil: "networkidle" });
  // show this language first and let its fonts load, so the pages are measured with the real fonts
  await p.evaluate(([l, css]) => {
    document.documentElement.lang = l; document.documentElement.dir = l === "ar" ? "rtl" : "ltr";
    document.querySelectorAll(".panel").forEach((x) => { x.hidden = x.lang !== l; });
    document.head.append(Object.assign(document.createElement("style"), { textContent: css }));
  }, [lang, DESK]);
  await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(300); await p.evaluate(() => document.fonts.ready);
  await p.evaluate(([l, H]) => {
    const panel = [...document.querySelectorAll(".panel")].find((x) => x.lang === l);
    const top = panel.querySelector(".top"), main = panel.querySelector("main"), foot = panel.querySelector("footer");
    // rows: up to three steps side by side; a part's heading, the header and the footer each take a full row
    // (the opening boxes before the first part sit two to a row)
    const rows = [{ full: top }], cur = [];
    let intro = true;
    const flush = () => { if (cur.length) rows.push({ cells: cur.splice(0), two: intro }); };
    for (const el of [...main.children]) { if (el.matches("h2.part")) { flush(); intro = false; rows.push({ full: el, keep: true }); } else { cur.push(el); if (cur.length === (intro ? 2 : 3)) flush(); } }
    flush(); if (foot) rows.push({ full: foot });
    const root = document.createElement("div"); document.body.replaceChildren(root);
    root.className = "panel"; root.lang = l; root.dir = l === "ar" ? "rtl" : "ltr";
    let page = null;
    const newPage = () => { page = document.createElement("div"); page.className = "dk-page"; root.append(page); };
    newPage();
    rows.forEach((r, i) => {
      const row = document.createElement("div"); row.className = r.full ? "dk-full" : r.two ? "dk-row two" : "dk-row";
      if (r.full) row.append(r.full); else row.append(...r.cells);
      page.append(row);
      // a heading stays with the row after it
      const next = r.keep && rows[i + 1] && !rows[i + 1].full ? rows[i + 1] : null;
      let need = page.scrollHeight;
      if (next) { const probe = document.createElement("div"); probe.className = "dk-row"; probe.append(...next.cells.map((c) => c.cloneNode(true))); page.append(probe); need = page.scrollHeight; probe.remove(); }
      if (need > H && page.children.length > 1) { row.remove(); newPage(); page.append(row); }
    });
  }, [lang, H]);
  const f = out.replace(/\.pdf$/, `-${lang}.pdf`);
  await p.pdf({ path: f, format: "A4", landscape: true, printBackground: true, margin: { top: "10mm", bottom: "10mm", left: "10mm", right: "10mm" } });
  parts.push(f);
}
await b.close();
execFileSync("pdfunite", [...parts, out]);
