// User guides · دليل الاستخدام (#/hr-updates/guides, #/hr-updates/guides/<id>): the guides this person's role gets
// (the server decides), read online with search, in Arabic or English (the screen's language first), and downloaded as
// a PDF — Mobile (portrait, large text, one step a page) or Computer (A4, two columns, no step split) — through the
// PDF preview (Download / Print). HR and Admin also see the tab "Updates log" here.
import { api } from "../api.js";
import { t, getLang, both, ensureBoth } from "../i18n.js";
import { h, pageHead, empty, dmy, num, backLink } from "../ui.js";
import { toPdf, logoData, pdfFonts, pdfFamily, PDF_FONT } from "../att-pdf.js";
import { pdfPreview } from "../pdf-preview.js";

/** HR and Admin: the two tabs of "HR system updates". */
export const updatesTabs = (active) => h("div", { class: "seg gd-tabs", role: "tablist" },
  h("a", { class: `btn small${active === "log" ? " on" : ""}`, href: "#/hr-updates", role: "tab", "aria-selected": String(active === "log") }, t("gd_tab_log")),
  h("a", { class: `btn small${active === "guides" ? " on" : ""}`, href: "#/hr-updates/guides", role: "tab", "aria-selected": String(active === "guides") }, "📘 ", t("gd_title")));

// a label in a chosen language (the guide can be read in the other language than the screen)
const tl = (key, L, vars = {}) => String(both(key)[L === "ar" ? 0 : 1] || key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
const X = (o, L) => (o ? (L === "ar" ? o.ar || o.en : o.en || o.ar) || "" : "");
const numL = (n, L) => new Intl.NumberFormat(L === "ar" ? "ar-OM" : "en-GB").format(n);
const dateL = (iso, L) => new Intl.DateTimeFormat(L === "ar" ? "ar-OM" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z"));
// search: case and Arabic marks / letter forms don't matter
const fold = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[ً-ٰٟـ]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
function marked(text, q) {
  if (!q) return text;
  // fold letter by letter, remembering where each folded letter came from, so a match maps back to the original text
  let f = ""; const at = [];
  for (let i = 0; i < text.length; i++) { const c = fold(text[i]); for (let j = 0; j < c.length; j++) { f += c[j]; at.push(i); } }
  const out = []; let i = 0, k;
  while ((k = f.indexOf(q, i)) >= 0) {
    const a = at[k], b = at[k + q.length - 1] + 1;
    out.push(text.slice(at[i] ?? text.length, a), h("mark", null, text.slice(a, b)));
    i = k + q.length;
  }
  if (!out.length) return text;
  out.push(text.slice(i < at.length ? at[i] : text.length));
  return out;
}
const stepText = (s, L) => [X(s.title, L), X(s.pill, L), ...s.blocks.flatMap((b) => [X(b.text, L), ...((b.items && b.items[L]) || [])])].join(" ");

/** One step (or an intro box) as a card; `q` highlights a search. */
function stepCard(s, n, L, q = "") {
  const arrow = L === "ar" ? "←" : "→";
  return h("section", { class: "card gd-step", id: n ? `gd-s${n}` : null },
    h("div", { class: "gd-step-head" }, h("span", { class: "gd-num", "aria-hidden": n ? null : "true" }, n ? numL(n, L) : s.icon || "•"),
      h("h3", null, marked(X(s.title, L), q)), s.pill ? h("span", { class: "gd-pill" }, X(s.pill, L)) : null),
    s.blocks.map((b) => {
      if (b.type === "p") return h("p", { class: b.small ? "gd-note" : null }, marked(X(b.text, L), q));
      if (b.type === "code") return h("div", { class: "gd-code", dir: "ltr" }, X(b.text, L));
      if (b.type === "list") return h("ul", { class: "gd-list" }, (b.items[L] || b.items.ar).map((x) => h("li", null, marked(x, q))));
      const items = b.items[L] || b.items.ar;
      return h("div", { class: "gd-chips" }, items.flatMap((x, i) => [i && b.arrow ? h("span", { class: "gd-arrow", "aria-hidden": "true" }, arrow) : null, h("span", { class: "gd-chip" }, marked(x, q))]));
    }));
}

export async function render(el, params, { can }) {
  await ensureBoth(); // a guide can be read or printed in either language
  const L0 = getLang();
  if (!params.id) {
    const { items } = await api.get("/api/guides");
    el.append(pageHead(t(can.edit() ? "nav_hr_updates" : "gd_title")), can.edit() ? updatesTabs("guides") : null,
      h("p", { class: "sub" }, t("gd_intro")),
      items.length ? h("div", { class: "gd-list-cards" }, items.map((g) => h("a", { class: "card gd-card", href: `#/hr-updates/guides/${g.id}` },
        h("div", { class: "gd-card-ic", "aria-hidden": "true" }, { staff: "👤", manager: "👥", hr: "🗂️", pantry: "☕", recruitment: "🤝" }[g.id] || "📘"),
        h("div", { class: "grow" }, h("h2", null, X(g.title, L0)), h("p", { class: "sub" }, X(g.sub, L0)),
          h("div", { class: "gd-meta" }, h("span", { class: "badge" }, t("gd_version", { v: g.version })), h("span", null, t("gd_updated", { d: dmy(g.updated) })), h("span", null, t("gd_steps", { n: num(g.steps) }))),
          g.whatsNew[0] ? h("p", { class: "gd-new1" }, "✨ ", X(g.whatsNew[0], L0)) : null)))) : empty(t("gd_none")));
    return;
  }
  const { guide: G } = await api.get(`/api/guides/${encodeURIComponent(params.id)}`);
  let L = L0, q = "";
  const body = h("div", { class: "gd-body" }), count = h("span", { class: "sub", "aria-live": "polite" });
  const search = h("input", { type: "search", class: "gd-search", placeholder: t("gd_search"), "aria-label": t("gd_search"), oninput: () => { q = fold(search.value.trim()); draw(); } });
  const langSeg = h("div", { class: "seg", role: "group", "aria-label": t("gd_lang") }, ["ar", "en"].map((k) => h("button", { type: "button", class: `btn small${k === L ? " on" : ""}`, "data-l": k,
    onclick: () => { L = k; langSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.l === k)); draw(); } }, k === "ar" ? "عربي" : "English")));
  function draw() {
    let n = 0, hits = 0;
    const hit = (s) => !q || fold(stepText(s, L)).includes(q);
    const parts = [];
    const intro = G.intro.filter(hit); hits += intro.length;
    if (!q) parts.push(h("section", { class: "card gd-head" },
      h("h2", null, X(G.title, L)), h("p", { class: "sub" }, X(G.sub, L)),
      h("div", { class: "gd-meta" }, h("span", { class: "badge" }, tl("gd_version", L, { v: G.version })), h("span", null, tl("gd_updated", L, { d: dateL(G.updated, L) }))),
      G.whatsNew.length ? h("div", { class: "gd-new" }, h("b", null, "✨ ", tl("gd_whats_new", L)), h("ul", null, G.whatsNew.map((w) => h("li", null, X(w, L))))) : null));
    if (intro.length) parts.push(h("div", { class: "gd-grid" }, intro.map((s) => stepCard(s, 0, L, q))));
    for (const p of G.parts) {
      const cards = p.steps.map((s) => { n++; return hit(s) ? stepCard(s, n, L, q) : null; }).filter(Boolean);
      hits += cards.length;
      if (!cards.length) continue;
      if (p.title) parts.push(h("h2", { class: "gd-part" }, X(p.title, L)));
      parts.push(h("div", { class: "gd-grid" }, cards));
    }
    if (!q && G.foot) parts.push(h("section", { class: "card gd-foot" }, h("b", null, X(G.foot.title, L)), h("p", null, X(G.foot.text, L))));
    body.lang = L; body.dir = L === "ar" ? "rtl" : "ltr";
    body.replaceChildren(...(parts.length ? parts : [empty(tl("gd_no_match", L))]));
    count.textContent = q ? t("gd_results", { n: num(hits) }) : "";
  }
  el.append(backLink("#/hr-updates/guides"),
    pageHead(X(G.title, L0),
      h("button", { type: "button", class: "btn", onclick: () => pdf(G, L, "mobile") }, "📱 ", t("gd_pdf_mobile")),
      h("button", { type: "button", class: "btn", onclick: () => pdf(G, L, "computer") }, "🖥️ ", t("gd_pdf_computer"))),
    h("div", { class: "gd-tools" }, search, langSeg, count), body);
  draw();
}

/* ------------------------------------------------------------------ the PDFs */
// the guides' PDF font: the portal's PDF font (PDF_FONT, Noto Kufi), like every PDF
const GFONT = PDF_FONT, GFAM = pdfFamily(GFONT);
const PCSS = `
.gp,.gp *{box-sizing:border-box}
.page.gp{padding:0;font-size:12px;line-height:1.55;font-family:'${GFAM}',sans-serif;color:#1b2a28;background:#fff;position:relative;overflow:hidden}
.gp .band{background:#154540;color:#fff;display:flex;align-items:center;gap:14px;padding:14px 24px;border-bottom:3px solid #a8843a}
.gp .band img{height:34px}.gp .band .t{flex:1}.gp .band b{display:block;font-size:16px;font-weight:600}.gp .band span{font-size:11px;color:#e9dcb8}
.gp .in{padding:16px 24px}
.gp .card{border:1px solid #dfe5e3;border-radius:10px;padding:10px 12px;background:#fff;margin:0 0 10px;break-inside:avoid}
.gp .hd{display:flex;align-items:center;gap:8px;margin-bottom:6px}.gp .hd b{font-size:13px;font-weight:600;color:#154540;flex:1}
.gp .no{flex:none;display:inline-grid;place-items:center;width:24px;height:24px;border-radius:50%;background:#dcb96b;color:#154540;font-weight:600;font-size:11px}
.gp .pill{font-size:9.5px;color:#5b6b68;border:1px solid #dfe5e3;border-radius:99px;padding:1px 8px}
.gp p{margin:0 0 6px}.gp p.n{color:#5b6b68;font-size:.92em}
.gp .chips{display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:0 0 6px}.gp .chip{background:#e8efec;border:1px solid #d3ddd9;color:#154540;border-radius:7px;padding:2px 7px;font-size:.9em}
.gp .ar{color:#a8843a;font-weight:600}
.gp .code{direction:ltr;text-align:left;background:#f3f6f5;border:1px solid #dfe5e3;border-radius:7px;padding:5px 9px;margin:0 0 6px;font-variant-numeric:tabular-nums}
.gp ul{margin:0 0 6px;padding-inline-start:18px}.gp li{margin:0 0 3px}
.gp .part{font-size:14px;font-weight:600;color:#154540;margin:4px 0 10px;padding-bottom:4px;border-bottom:2px solid #dcb96b}
.gp .cols{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:start}
.gp .new{background:#f7f2e4;border:1px solid #ead9ad;border-radius:10px;padding:10px 14px;margin:10px 0}.gp .new b{color:#7a5d1d}
.gp .meta{display:flex;gap:10px;flex-wrap:wrap;color:#5b6b68;font-size:11px;margin:6px 0}.gp .meta span:first-child{background:#154540;color:#fff;border-radius:99px;padding:1px 9px}
.gp .foot{position:absolute;bottom:10px;left:24px;right:24px;display:flex;justify-content:space-between;font-size:9.5px;color:#7a8885;border-top:1px solid #e3e8e6;padding-top:5px}
.gp .cover h1{font-size:24px;color:#154540;margin:8px 0 6px;line-height:1.3}.gp .cover .sub{color:#5b6b68}
.page.gm{font-size:16px;line-height:1.6}
.gm .band b{font-size:17px}.gm .in{padding:20px 22px}
.gm .card{padding:16px 16px;border-radius:14px}.gm .hd b{font-size:20px}.gm .no{width:34px;height:34px;font-size:15px}
.gm .chip{font-size:14px;padding:4px 10px}.gm .cover h1{font-size:28px}.gm .foot{font-size:11px}
`;
function pdfCard(s, n, L) {
  const ar = L === "ar" ? "←" : "→";
  return h("div", { class: "card" },
    h("div", { class: "hd" }, h("span", { class: "no" }, n ? numL(n, L) : s.icon || "•"), h("b", null, X(s.title, L)), s.pill ? h("span", { class: "pill" }, X(s.pill, L)) : null),
    s.blocks.map((b) => b.type === "p" ? h("p", { class: b.small ? "n" : null }, X(b.text, L))
      : b.type === "code" ? h("div", { class: "code" }, X(b.text, L))
      : b.type === "list" ? h("ul", null, (b.items[L] || b.items.ar).map((x) => h("li", null, x)))
      : h("div", { class: "chips" }, (b.items[L] || b.items.ar).flatMap((x, i) => [i && b.arrow ? h("span", { class: "ar" }, ar) : null, h("span", { class: "chip" }, x)]))));
}
async function pdf(G, L, layout) {
  const mobile = layout === "mobile";
  const PW = mobile ? 430 : 794, PH = mobile ? 932 : 1123; // a phone screen, or A4 portrait at 96 dpi
  const name = `nama-${G.id}-guide-v${G.version}-${L}-${layout}.pdf`;
  pdfPreview({ title: `${X(G.title, L)} · ${tl(mobile ? "gd_pdf_mobile" : "gd_pdf_computer", L)}`, make: async (onStep) => {
    const logo = await logoData();
    const band = (sub) => h("div", { class: "band" }, h("img", { src: logo, alt: "" }), h("div", { class: "t" }, h("b", null, X(G.title, L)), h("span", null, sub)));
    const meta = () => h("div", { class: "meta" }, h("span", null, tl("gd_version", L, { v: G.version })), h("span", null, tl("gd_updated", L, { d: dateL(G.updated, L) })));
    const foot = () => h("div", { class: "foot" }, h("span", null, `${X(G.title, L)} · ${tl("gd_version", L, { v: G.version })}`), h("span", { class: "pno" }));
    const page = (...kids) => h("div", { class: `page gp${mobile ? " gm" : ""}`, dir: L === "ar" ? "rtl" : "ltr", lang: L }, ...kids, foot());
    const cover = [h("h1", null, X(G.title, L)), h("p", { class: "sub" }, X(G.sub, L)), meta(),
      G.whatsNew.length ? h("div", { class: "new" }, h("b", null, "✨ ", tl("gd_whats_new", L)), h("ul", null, G.whatsNew.map((w) => h("li", null, X(w, L))))) : null];
    // every card in order: the intro boxes, then each part's heading and steps (numbered through the guide)
    const seq = []; let n = 0;
    for (const s of G.intro) seq.push({ card: pdfCard(s, 0, L) });
    for (const p of G.parts) { if (p.title) seq.push({ part: X(p.title, L) }); for (const s of p.steps) seq.push({ card: pdfCard(s, ++n, L) }); }
    if (G.foot) seq.push({ card: h("div", { class: "card" }, h("div", { class: "hd" }, h("span", { class: "no" }, "ℹ"), h("b", null, X(G.foot.title, L))), h("p", null, X(G.foot.text, L))) });
    let pages = [];
    // pages are laid out off-screen first, in a shadow root, so only the PDF's own styles and font apply (not the app's),
    // as when they are drawn
    const faces = h("style", null, await pdfFonts(GFONT)); document.head.append(faces);
    const host = h("div", { style: "position:fixed;left:-99999px;top:0;all:initial" }); document.body.append(host);
    const probe = host.attachShadow({ mode: "open" }); probe.append(h("style", null, PCSS));
    try { await document.fonts.load(`400 12px '${GFAM}'`, "نماء Nama"); await document.fonts.load(`600 12px '${GFAM}'`, "نماء Nama"); await document.fonts.load(`700 12px '${GFAM}'`, "نماء Nama"); } catch { /* measured with the fallback */ }
    const sized = (pg) => { Object.assign(pg.style, { width: `${PW}px`, height: `${PH}px`, position: "relative", overflow: "hidden", fontFamily: `'${GFAM}', sans-serif` }); return pg; };
    try {
      if (mobile) {
        // the cover, then one step a page (a part's heading sits above its first step). A long step: its text gets a
        // little smaller (down to 85%); if it still doesn't fit, its page is taller — a step is never cut or split
        pages.push(page(band(tl("gd_title", L)), h("div", { class: "in cover" }, ...cover)));
        let heading = null;
        for (const x of seq) {
          if (x.part) { heading = x.part; continue; }
          const inner = h("div", { class: "in" }, heading ? h("div", { class: "part" }, heading) : null, x.card);
          const pg = sized(page(band(heading || tl("gd_title", L)), inner));
          probe.append(pg);
          const room = () => pg.querySelector(".foot").getBoundingClientRect().top - 6 - inner.getBoundingClientRect().bottom;
          for (const z of [0.95, 0.9, 0.85]) { if (room() >= 0) break; inner.style.zoom = String(z); }
          if (room() < 0) pg.dataset.h = String(Math.ceil(PH - room()));
          pg.removeAttribute("style"); pg.remove(); pages.push(pg);
          heading = null;
        }
      } else {
        // A4: two columns read in order — the first column, then the second, then a new page; a card never splits. A card
        // taller than a column runs across the page on a page of its own (text a little smaller if it still needs it)
        const fresh = (first) => {
          const colA = h("div"), colB = h("div"), inner = h("div", { class: "in" }, first ? cover : null, h("div", { class: "cols" }, colA, colB));
          const pg = sized(h("div", { class: "page gp", dir: L === "ar" ? "rtl" : "ltr", lang: L }, band(X(G.sub, L)), inner));
          probe.append(pg);
          return { pg, inner, cols: [colA, colB], col: 0 };
        };
        const limit = PH - 60; // room for the footer
        let cur = fresh(true);
        const fits = () => cur.inner.getBoundingClientRect().bottom - cur.pg.getBoundingClientRect().top <= limit;
        for (const x of seq) {
          if (x.part) {
            // a part's heading runs across the page; its steps start a new pair of columns under it
            const el = h("div", { class: "part" }, x.part), row = h("div", { class: "cols" }, h("div"), h("div"));
            cur.inner.append(el, row); cur.cols = [...row.children]; cur.col = 0;
            if (!fits()) { el.remove(); row.remove(); cur = fresh(false); cur.inner.lastChild.before(el); }
            continue;
          }
          cur.cols[cur.col].append(x.card);
          if (fits()) continue;
          if (cur.col === 0) { cur.col = 1; cur.cols[1].append(x.card); if (fits()) continue; }
          x.card.remove(); cur = fresh(false); cur.cols[0].append(x.card);
          if (fits()) continue;
          // taller than a column: across the page, the next cards in two columns under it
          const row = cur.cols[0].parentElement; row.before(x.card);
          for (const z of [0.95, 0.9, 0.85]) { if (fits()) break; x.card.style.zoom = String(z); }
          if (!fits()) { x.card.style.zoom = ""; x.card.remove(); cur.cols[0].append(x.card); } // never happens with today's guides
        }
        pages = [...probe.querySelectorAll(".page")].map((pg) => { pg.removeAttribute("style"); pg.remove(); pg.append(foot()); return pg; });
        pages.forEach((pg) => pg.querySelectorAll(".foot").forEach((f, i, all) => { if (i < all.length - 1) f.remove(); }));
      }
    } finally { host.remove(); faces.remove(); }
    pages.forEach((pg, i) => { pg.querySelector(".pno").textContent = tl("pdf_page", L, { n: numL(i + 1, L), of: numL(pages.length, L) }); });
    const blob = await toPdf(pages, onStep, { w: PW, h: PH, css: PCSS, lang: L, font: GFONT, fit: false }); // laid out above already
    return { blob, images: blob.images, name };
  } });
}
