/* Filling the approved Word contract template and turning it into a PDF.
 *
 * The template's own text (above all its Arabic text) is never changed: only the exact `{{key}}` placeholders inside the
 * document's text runs are replaced — by plain text, or by a picture (signatures, the company stamp, the QR codes). The
 * only other change is removing a row that holds a placeholder the contract leaves out (the work permit and work licence
 * rows for an Omani employee). The PDF is made by LibreOffice (soffice), so it looks exactly like the template.
 * One formatting change is made on purpose (the owner's decision, 2026-12-19): with `font`, every run is set in that font
 * (the portal's Noto Kufi Arabic), the template's own text included — the words stay exactly as they are. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readZip, makeZip } from "./zip.mjs";

const run = promisify(execFile);
const PARTS = /^word\/(document|header\d*|footer\d*)\.xml$/;
const PH = /\{\{([a-z0-9_]+)\}\}/g;
const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unXml = (s) => String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

// symbol fonts (list bullets, ticks) keep their font: their glyphs exist nowhere else
const SYMBOL_FONT = /Symbol|Wingdings|Webdings|Marlett/i;
const fontsTag = (font) => { const f = xmlEsc(font); return `<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:eastAsia="${f}" w:cs="${f}"/>`; };
/** Every run's font set to `font`: an existing <w:rFonts> is replaced (its theme fonts too, which would win over a named
 * font), a run without one gets it — so nothing falls back to the template's style or LibreOffice's default font. */
export function forceFont(xml, font) {
  const tag = fontsTag(font);
  // Kufi is taller than most fonts: an exact line or row height would cut its lines, so it becomes a minimum
  xml = xml.replace(/(<w:spacing\b[^>]*?w:lineRule=")exact(")/g, "$1atLeast$2").replace(/(<w:trHeight\b[^>]*?w:hRule=")exact(")/g, "$1atLeast$2");
  xml = xml.replace(/<w:rFonts\b[^>]*?(?:\/>|>\s*<\/w:rFonts>)/g, (rf) => (SYMBOL_FONT.test(rf) ? rf : tag));
  return xml.replace(/<w:r(?=[\s>])([^>]*)>(\s*)(<w:rPr\s*\/>|<w:rPr>((?:(?!<\/w:rPr>).)*?)<\/w:rPr>)?/gs, (all, attrs, sp, rPr, inner) => {
    if (rPr === undefined) return `<w:r${attrs}>${sp}<w:rPr>${tag}</w:rPr>`;
    if (inner === undefined) return `<w:r${attrs}>${sp}<w:rPr>${tag}</w:rPr>`;
    if (/<w:rFonts\b/.test(inner)) return all;
    const st = /^\s*<w:rStyle\b[^>]*\/>/.exec(inner);
    return `<w:r${attrs}>${sp}<w:rPr>${st ? st[0] + tag + inner.slice(st[0].length) : tag + inner}</w:rPr>`;
  });
}
/** The styles' fonts, and the document default, set to `font` (for text that has no run of its own, such as list numbers). */
function forceStyleFont(xml, font) {
  const tag = fontsTag(font);
  xml = xml.replace(/<w:rFonts\b[^>]*?(?:\/>|>\s*<\/w:rFonts>)/g, (rf) => (SYMBOL_FONT.test(rf) ? rf : tag));
  if (/<w:rPrDefault>\s*<w:rPr>/.test(xml)) {
    if (!/<w:rPrDefault>\s*<w:rPr>(?:(?!<\/w:rPr>).)*<w:rFonts\b/s.test(xml)) xml = xml.replace(/(<w:rPrDefault>\s*<w:rPr>)/, `$1${tag}`);
  } else if (/<w:rPrDefault\s*\/>|<w:rPrDefault>\s*<w:rPr\s*\/>\s*<\/w:rPrDefault>|<w:rPrDefault>\s*<\/w:rPrDefault>/.test(xml)) {
    xml = xml.replace(/<w:rPrDefault\s*\/>|<w:rPrDefault>\s*<w:rPr\s*\/>\s*<\/w:rPrDefault>|<w:rPrDefault>\s*<\/w:rPrDefault>/, `<w:rPrDefault><w:rPr>${tag}</w:rPr></w:rPrDefault>`);
  } else if (/<w:docDefaults>/.test(xml)) xml = xml.replace("<w:docDefaults>", `<w:docDefaults><w:rPrDefault><w:rPr>${tag}</w:rPr></w:rPrDefault>`);
  else if (/<w:docDefaults\s*\/>/.test(xml)) xml = xml.replace(/<w:docDefaults\s*\/>/, `<w:docDefaults><w:rPrDefault><w:rPr>${tag}</w:rPr></w:rPrDefault></w:docDefaults>`);
  else xml = xml.replace(/(<w:styles\b[^>]*>)/, `$1<w:docDefaults><w:rPrDefault><w:rPr>${tag}</w:rPr></w:rPrDefault></w:docDefaults>`);
  return xml;
}

/** Every placeholder in a template, with how many times it appears: Map(key → count). Throws when it isn't a Word file. */
export function templateKeys(buf) {
  const z = readZip(buf);
  if (!z.has("word/document.xml")) throw new Error("not a Word (.docx) file");
  const out = new Map();
  for (const [name, data] of z) if (PARTS.test(name)) for (const m of data.toString("utf8").matchAll(PH)) out.set(m[1], (out.get(m[1]) || 0) + 1);
  return out;
}

/** The visible text of the template's paragraphs (in order), with the placeholders taken out — used to prove a filled
 * contract kept every word of the template. */
export function fixedText(buf) {
  const z = readZip(buf), out = [];
  for (const [name, data] of [...z].sort(([a], [b]) => a.localeCompare(b))) {
    if (!PARTS.test(name)) continue;
    for (const p of data.toString("utf8").split("</w:p>")) {
      const t = [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => unXml(m[1])).join("");
      out.push(t);
    }
  }
  return out;
}

const EMU = 360000; // per centimetre
function drawingRun(rPr, rid, id, { w, h }) {
  const cx = Math.round(w * EMU), cy = Math.round(h * EMU);
  return `<w:r>${rPr}<w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="nama-img-${id}"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="nama-img-${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

/** Text with line breaks → the inside of a run's text, breaking lines the Word way. */
const textXml = (s) => xmlEsc(s).split(/\r?\n/).join('</w:t><w:br/><w:t xml:space="preserve">');

/** Remove the table row (or, outside a table, the paragraph) around each place a key appears. */
function dropRows(xml, keys) {
  for (const key of keys) {
    for (let guard = 0; guard < 20; guard++) {
      const i = xml.indexOf(`{{${key}}}`);
      if (i < 0) break;
      const tr = Math.max(xml.lastIndexOf("<w:tr>", i), xml.lastIndexOf("<w:tr ", i)), trEnd = xml.indexOf("</w:tr>", i);
      const tblStart = Math.max(xml.lastIndexOf("<w:tbl>", i), xml.lastIndexOf("<w:tbl ", i));
      const inRow = tr >= 0 && trEnd > i && tr > xml.lastIndexOf("</w:tr>", i);
      // a row is only removed when it holds this key alone (no other placeholder) and is short (a label line)
      const row = inRow ? xml.slice(tr, trEnd) : "";
      const others = [...row.matchAll(PH)].some((m) => m[1] !== key);
      if (inRow && tblStart < tr && !others && row.replace(/<[^>]+>/g, "").length < 400) { xml = xml.slice(0, tr) + xml.slice(trEnd + 7); continue; }
      const p = Math.max(xml.lastIndexOf("<w:p>", i), xml.lastIndexOf("<w:p ", i)), pEnd = xml.indexOf("</w:p>", i);
      if (p < 0 || pEnd < 0) break;
      xml = xml.slice(0, p) + xml.slice(pEnd + 6);
    }
  }
  return xml;
}

/** Rows that apply to one kind of contract only: the template marks the row with a placeholder such as {{only_fixed}}.
 * `rowsIf`: [[key, keep]] — keep=false removes the whole table row (outside a table, the paragraph) holding the key, whatever
 * else it holds; keep=true leaves the row (the marker itself is then filled with an empty value). */
function dropMarkedRows(xml, rowsIf) {
  for (const [key, keep] of rowsIf) {
    if (keep) continue;
    for (let guard = 0; guard < 50; guard++) {
      const i = xml.indexOf(`{{${key}}}`);
      if (i < 0) break;
      const tr = Math.max(xml.lastIndexOf("<w:tr>", i), xml.lastIndexOf("<w:tr ", i)), trEnd = xml.indexOf("</w:tr>", i);
      if (tr >= 0 && trEnd > i && tr > xml.lastIndexOf("</w:tr>", i)) { xml = xml.slice(0, tr) + xml.slice(trEnd + 7); continue; }
      const p = Math.max(xml.lastIndexOf("<w:p>", i), xml.lastIndexOf("<w:p ", i)), pEnd = xml.indexOf("</w:p>", i);
      if (p < 0 || pEnd < 0) break;
      xml = xml.slice(0, p) + xml.slice(pEnd + 6);
    }
  }
  return xml;
}

/** Sections the contract may leave out (the commission annex): the template marks them with two placeholders, each in a
 * paragraph of its own — {{X_start}} … {{X_end}}. `cut`: [[start, end, keep]] — keep=false removes everything from the
 * start paragraph to the end paragraph; keep=true removes only the two marker paragraphs. */
function cutSections(xml, cut) {
  const paraAround = (i) => [Math.max(xml.lastIndexOf("<w:p>", i), xml.lastIndexOf("<w:p ", i)), xml.indexOf("</w:p>", i) + 6];
  for (const [a, b, keep] of cut) {
    for (let guard = 0; guard < 10; guard++) {
      const i = xml.indexOf(`{{${a}}}`), j = xml.indexOf(`{{${b}}}`, i);
      if (i < 0 || j < 0) break;
      const [p0, p1] = paraAround(i), [q0, q1] = paraAround(j);
      xml = keep ? xml.slice(0, p0) + xml.slice(p1, q0) + xml.slice(q1) : xml.slice(0, p0) + xml.slice(q1);
    }
  }
  return xml;
}

/**
 * Fill a template.
 * @param {Buffer} template the .docx
 * @param {object} fields key → text, or { ar, en } when the Arabic column shows it differently (dates, periods) (missing keys are an error unless listed in `optional`)
 * @param {object} opts { images: key → [{ png: Buffer, w, h }] (cm) or (n) → that list for the n-th place (1, 2, …), drop: keys whose rows are removed,
 *   rowsIf: [[key, keep]] rows marked with a key, removed when keep is false (see dropMarkedRows),
 *   cut: sections left out or kept (see cutSections), optional: keys that may stay empty, plain: no placeholder marking, markMissing: show [ … ] for an empty field,
 *   font: every run, style and the document default set in this font (see forceFont) }
 * @returns {Buffer} the filled .docx
 */
export function fillDocx(template, fields, { images = {}, drop = [], rowsIf = [], cut = [], optional = [], plain = false, markMissing = false, font = null } = {}) {
  const z = readZip(template);
  const media = [];
  const seen = {}; // how many times each picture placeholder was met so far (in document order): a picture can differ by place
  let nextId = 9000;
  const missing = new Set();
  const out = [];
  for (const [name, data] of z) {
    if (!PARTS.test(name)) continue;
    let xml = cutSections(dropRows(dropMarkedRows(data.toString("utf8"), rowsIf), drop), cut);
    const relsName = name.replace(/^word\//, "word/_rels/") + ".rels";
    let rels = z.has(relsName) ? z.get(relsName).toString("utf8") : `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
    if (/<Relationships[^>]*\/>/.test(rels)) rels = rels.replace(/<Relationships([^>]*)\/>/, "<Relationships$1></Relationships>");
    let relsChanged = false;
    // 0. a final copy: the placeholders' marking (the template shows them on a light-gold background) is taken off
    if (plain) xml = xml.replace(/<w:r(?:\s[^>]*)?>((?:(?!<\/w:r>).)*?)<\/w:r>/gs, (run) => (/<w:t(?:\s[^>]*)?>[^<]*\{\{/.test(run) ? run.replace(/<w:shd [^>]*\/>|<w:color [^>]*\/>/g, "") : run));
    // 1. pictures: the whole run holding the placeholder becomes [text before][pictures][text after]
    xml = xml.replace(/<w:r(?:\s[^>]*)?>((?:(?!<\/w:r>).)*?)<\/w:r>/gs, (run, inner) => {
      const tm = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/.exec(inner);
      if (!tm) return run;
      const keys = [...tm[1].matchAll(PH)].map((m) => m[1]).filter((k) => k in images);
      if (!keys.length) return run;
      const rPr = (/<w:rPr>.*?<\/w:rPr>/s.exec(inner) || [""])[0];
      const parts = tm[1].split(/(\{\{[a-z0-9_]+\}\})/);
      return parts.map((seg) => {
        const k = /^\{\{([a-z0-9_]+)\}\}$/.exec(seg);
        if (k && k[1] in images) {
          const n = (seen[k[1]] = (seen[k[1]] || 0) + 1);
          const list = (typeof images[k[1]] === "function" ? images[k[1]](n) : images[k[1]]) || [];
          if (!list.length) return "";
          return list.map((img) => {
            const id = nextId++, rid = `rIdNama${id}`, file = `media/nama-${id}.png`;
            media.push([`word/${file}`, img.png]);
            rels = rels.replace("</Relationships>", `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${file}"/></Relationships>`);
            relsChanged = true;
            return drawingRun(rPr, rid, id, img);
          }).join("");
        }
        return seg ? `<w:r>${rPr}<w:t xml:space="preserve">${seg}</w:t></w:r>` : "";
      }).join("");
    });
    // 1b. a paragraph that now holds a picture (signature, stamp, QR) takes the picture's height: a line height without
    // its rule (or an exact one) would cut the picture to one line of text in the PDF
    if (relsChanged) xml = xml.replace(/<w:p(?=[ >])(?:(?!<\/w:p>).)*?<\/w:p>/gs, (p) => (p.includes('name="nama-img-')
      ? p.replace(/<w:spacing ([^>]*?)\/>/, (sp, attrs) => (/w:line="/.test(attrs) ? `<w:spacing ${attrs.replace(/\s*w:lineRule="[^"]*"/, "")} w:lineRule="auto"/>` : sp))
      : p));
    // 2. text: only the placeholders inside text runs
    xml = xml.replace(/(<w:t(?:\s[^>]*)?>)([^<]*)(<\/w:t>)/g, (all, open, text, close) => {
      if (!text.includes("{{")) return all;
      const filled = text.replace(PH, (ph, key, at) => {
        // a value may differ by side: the template wraps the Arabic column's placeholders in U+2066 … U+2069
        let v = fields[key];
        const arSide = text[at - 1] === "\u2066";
        if (v && typeof v === "object") v = arSide ? v.ar : v.en;
        if (v === undefined || v === null || v === "") { if (optional.includes(key)) return ""; if (markMissing) return "[ … ]"; missing.add(key); return ""; }
        // U+2066 also lays the value out left to right — right for numbers and English, wrong for Arabic with numbers
        // («3 يناير 2027» would read «يناير 2027 3»): Arabic is put back right to left inside it (U+2067 … U+2069), line by line
        if (arSide && /[\u0600-\u06FF]/.test(String(v))) v = String(v).split("\n").map((l) => (/[\u0600-\u06FF]/.test(l) ? `\u2067${l}\u2069` : l)).join("\n");
        return textXml(v);
      });
      return `${open.includes("xml:space") ? open : open.replace("<w:t", '<w:t xml:space="preserve"')}${filled}${close}`;
    });
    // 3. the font (a formatting change only: the text is the same)
    if (font) xml = forceFont(xml, font);
    out.push([name, Buffer.from(xml, "utf8")]);
    if (relsChanged) out.push([relsName, Buffer.from(rels, "utf8")]);
  }
  if (missing.size) { const e = new Error(`missing fields: ${[...missing].join(", ")}`); e.code = "missing_fields"; e.fields = [...missing]; throw e; }
  const changed = new Map(out);
  if (font) {
    for (const name of ["word/styles.xml", "word/numbering.xml"]) if (z.has(name)) changed.set(name, Buffer.from((name.endsWith("styles.xml") ? forceStyleFont : forceFont)(z.get(name).toString("utf8"), font), "utf8"));
  }
  let types = z.get("[Content_Types].xml").toString("utf8");
  if (media.length && !/Extension="png"/i.test(types)) types = types.replace("</Types>", `<Default Extension="png" ContentType="image/png"/></Types>`);
  changed.set("[Content_Types].xml", Buffer.from(types, "utf8"));
  const files = [];
  for (const [name, data] of z) files.push({ name, data: changed.has(name) ? changed.get(name) : data });
  for (const [name, data] of changed) if (!z.has(name)) files.push({ name, data });
  for (const [name, data] of media) files.push({ name, data });
  return makeZip(files);
}

let busy = Promise.resolve();
/** Is LibreOffice installed on this server? */
export async function pdfEngine() {
  for (const cmd of ["soffice", "libreoffice"]) { try { await run(cmd, ["--version"], { timeout: 30000 }); return cmd; } catch {} }
  return null;
}
/** A filled .docx → PDF (LibreOffice, one at a time, 90 seconds at most). */
export function docxToPdf(docx) {
  const job = busy.then(async () => {
    const cmd = await pdfEngine();
    if (!cmd) { const e = new Error("The PDF engine (LibreOffice) is not installed on this server"); e.code = "pdf_engine_missing"; throw e; }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nama-contract-"));
    try {
      const src = path.join(dir, "contract.docx");
      fs.writeFileSync(src, docx);
      await run(cmd, [`-env:UserInstallation=file://${path.join(dir, "profile")}`, "--headless", "--norestore", "--convert-to", "pdf", "--outdir", dir, src], { timeout: 90000 });
      const pdf = path.join(dir, "contract.pdf");
      if (!fs.existsSync(pdf)) throw new Error("The PDF could not be made");
      return fs.readFileSync(pdf);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  busy = job.catch(() => {});
  return job;
}
