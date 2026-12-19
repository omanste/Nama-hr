// End-to-end (Playwright): the user guide PDFs are drawn in Noto Kufi Arabic, the portal's font ('Kufi PDF', the default
// of every PDF; IBM Plex can still be asked for); and no step is cut — every page's content ends above its footer and inside the
// page (a long step gets slightly smaller text, then a taller page on the phone, or runs across an A4 page).
// The HR guide (the longest steps), Arabic and English, phone and computer. Run: npm run test:e2e
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { boot, adminClient } from "./helpers.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const t = await boot({ FAKE_TODAY: "2026-12-19" });
const browser = await chromium.launch();
try {
  await adminClient(t.base);
  const c = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await c.addInitScript(() => {
    // keep each page's SVG markup (what is drawn into the PDF) to measure it again
    const enc = window.encodeURIComponent; window.__svgs = [];
    window.encodeURIComponent = (s) => { if (typeof s === "string" && s.startsWith("<svg")) window.__svgs.push(s); return enc(s); };
  });
  const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(`${t.base}/#/login`); await p.waitForSelector("#u");
  await p.fill("#u", "admin"); await p.fill("#p", "NewAdmin#2026"); await p.click("form button[type=submit]"); await p.waitForSelector("header.top");
  // every PDF uses Noto Kufi by default; another font can still be asked for
  const faces = await p.evaluate(async () => { const m = await import("/js/att-pdf.js"); return [(await m.pdfFonts()).slice(0, 60), (await m.pdfFonts("plex")).slice(0, 60)]; });
  assert.match(faces[0], /'Kufi PDF'/); assert.match(faces[1], /'Plex PDF'/);
  for (const L of ["ar", "en"]) for (const lay of ["mobile", "computer"]) {
    await p.goto(`${t.base}/#/hr-updates/guides/hr`); await p.waitForSelector(".gd-step");
    await p.click(`.gd-tools .seg button[data-l=${L}]`);
    await p.evaluate(() => { window.__svgs = []; });
    await p.locator("button", { hasText: lay === "mobile" ? "📱" : "🖥️" }).first().click();
    await p.waitForSelector("dialog.pdfv img.pdfv-page", { timeout: 120000 });
    const r = await p.evaluate(async () => {
      const host = document.createElement("div"); host.style.cssText = "position:fixed;left:-99999px;top:0"; document.body.append(host);
      const root = host.attachShadow({ mode: "open" }); const bad = []; const fams = new Set();
      for (const [i, svg] of window.__svgs.entries()) {
        const box = document.createElement("div"); box.innerHTML = svg.match(/<foreignObject[^>]*>([\s\S]*)<\/foreignObject>/)[1]; root.append(box);
        await document.fonts.ready;
        const pg = box.querySelector(".page"), pr = pg.getBoundingClientRect(), ft = pg.querySelector(".foot").getBoundingClientRect().top;
        fams.add(getComputedStyle(pg.querySelector(".card p, .card b") || pg).fontFamily);
        for (const el of pg.querySelectorAll(".in *")) {
          const q = el.getBoundingClientRect(); if (!q.width && !q.height) continue;
          if (q.bottom > ft + 0.5 || q.right > pr.right + 0.5 || q.left < pr.left - 0.5) { bad.push(`page ${i + 1}: «${el.textContent.trim().slice(0, 30)}»`); break; }
        }
        box.remove();
      }
      host.remove();
      return { n: window.__svgs.length, bad, fams: [...fams] };
    });
    assert.ok(r.n > 3, `${L} ${lay}: pages drawn`);
    assert.deepEqual(r.fams, ["\"Kufi PDF\", sans-serif"], `${L} ${lay}: drawn in Noto Kufi`);
    assert.deepEqual(r.bad, [], `${L} ${lay}: nothing cut or under the footer`);
    await p.click("dialog.pdfv .pdfv-tools .btn:last-child");
  }
  assert.deepEqual(errs, []);
  console.log("e2e guide pdf: ok");
} finally {
  await browser.close();
  await t.close();
}
