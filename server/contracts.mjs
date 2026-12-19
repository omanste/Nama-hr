/* Employment contracts (العقود): drafted from the approved template (uploaded by HR in Settings › Recruitment — it is
 * never kept in this repository), signed electronically by the candidate (a secure link and a code sent to their mobile),
 * then the CEO, then the Chairman (each step can be switched off in Settings), then stamped and locked by the system.
 *
 *  - Numbers: a draft carries DRAFT-<year>-NNNN. The staff number is given only when the contract locks (the candidate
 *    becomes an employee then): the contract is <staff no>-C1, a later contract C2, C3… (a renewal, a change of type or a
 *    move to another company, made with one click from the previous one); an addendum is <contract no>-A1, A2….
 *  - The company stamp is applied by the system only after the last company signature: in {{company_stamp}} and next to
 *    the company representative's signature in the first annexes. Never on a draft (a draft shows DRAFT · مسودة).
 *  - On locking: the PDF is kept with its SHA-256 and a Nama QR code pointing to /v/<token> (a random token; only its
 *    hash is stored), a public page showing that the contract is valid, replaced or not valid — never the salary, IDs or
 *    terms. A changed PDF is detected (the page compares a file's SHA-256 with the one stored).
 *  - The Ministry of Labour contract, uploaded later by HR or the PRO, is read (numbers, profession, salary, dates, its QR
 *    code), checked against the contract and linked: the MoL numbers and the same MoL QR are written into a re-issued
 *    copy; the original signed copy is kept.
 *  - Paper fallback: print, sign and stamp by hand, upload the scan; HR verifies it and the contract locks the same way. */
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { tx, nowIso, getSetting, setSetting } from "./db.mjs";
import { send, sendRaw, readJson, readBody, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { notify, hrTeam } from "./notify.mjs";
import { deliver, emailState, okEmail } from "./messages.mjs";
import { createEmployee, createUser, getEmployee, nextEmpNo } from "./employees.mjs";
import { setPassword, ipOf } from "./auth.mjs";
import { waSendPurpose } from "./whatsapp.mjs";
import { rerouteFallbacks } from "./requests.mjs";
import { waMeUrl } from "./onboarding.mjs";
import { shiftDefs } from "./shifts.mjs";
import { decodeQr, pdfText } from "./idread.mjs";
import { makeZip } from "./zip.mjs";
import { templateKeys, fillDocx, docxToPdf, pdfEngine } from "./docx.mjs";
/** Row markers in the template (see docs/contracts/README.md): the row stays only for that kind of contract; template_note rows never print. */
const ROW_MARKERS = ["only_fixed", "only_unlimited", "only_non_omani", "template_note"];
import { BI, BI_DEFAULTS, JD_KEYS, contractValues, valueFor, contractChecks, unknownKeys, salaryOf, bothSides } from "./contract-fields.mjs";
import { recSettings, contractSigners, waitingFor, allSigners, storeRecFile, readRecFile, removeRecFile, sha256, translateText, rememberTranslation, getCandidate, isHr, needHr, CLOSED, candLang } from "./recruitment.mjs";
import { companySnapshot, activeCompanies, defaultCompany } from "./companies.mjs";
import { isOmani } from "../public/js/countries.js";
import { dateBoth, omr } from "./words.mjs";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const QR = require("qrcode");

export const LINK_DAYS = 7, OTP_MINUTES = 10, OTP_TRIES = 5, OTP_RESEND_S = 60, VERIFIED_MINUTES = 30, REMIND_DAYS = 2;
const bad = (field, message, code = "invalid") => Object.assign(new HttpError(400, code, message), { field });
const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const hashOf = (s) => crypto.createHash("sha256").update(String(s || "")).digest("hex");
const str = (v, max = 200) => { const s = String(v ?? "").trim(); return s ? s.slice(0, max) : null; };
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const userOfEmp = (db, empId) => (empId ? (db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(empId) || {}).id : null);
const nameOf = (db, empId) => (empId ? db.prepare("SELECT id, emp_no, name_ar, name_en FROM employees WHERE id=?").get(empId) || null : null);
const SIGN_ROLES = ["candidate", "ceo", "chairman"];
// sizes on the page (cm)
const SIG = { w: 4, h: 1.6 }, STAMP = { w: 3, h: 3 }, QRS = { w: 1.8, h: 1.8 };

export function getContract(db, id) {
  const r = db.prepare("SELECT * FROM contracts WHERE id=?").get(Number(id));
  if (!r) throw new HttpError(404, "not_found", "Contract not found");
  return { ...r, fields: parse(r.fields, {}), translated: parse(r.translated, {}), changes: parse(r.changes, null), mol_data: parse(r.mol_data, null) };
}
const signaturesOf = (db, cid) => Object.fromEntries(db.prepare("SELECT * FROM contract_signatures WHERE contract_id=? ORDER BY id").all(cid).map((s) => [s.role, s]));

/** The template (the approved .docx HR uploaded), or a 409 when there is none. */
function template(ctx) {
  const s = recSettings(ctx.db);
  const buf = s.template_file_id ? readRecFile(ctx, s.template_file_id) : null;
  if (!buf) throw new HttpError(409, "no_template", "Upload the approved contract template in Settings › Recruitment first");
  return { buf, sha: sha256(buf), keys: templateKeys(buf), fileId: s.template_file_id };
}

// ---------- the addendum page (generated here in the template's style: Arabic first, then English) ----------
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const xe = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** The font of every contract PDF: the template's own text and the rows the portal adds (the owner's decision, 2026-12-19). */
export const CONTRACT_FONT = "Noto Kufi Arabic";
const run = (t, { b = false, rtl = false, size = 20 } = {}) => `<w:r><w:rPr><w:rFonts w:ascii="${CONTRACT_FONT}" w:hAnsi="${CONTRACT_FONT}" w:cs="${CONTRACT_FONT}"/>${b ? "<w:b/><w:bCs/>" : ""}${rtl ? "<w:rtl/>" : ""}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr><w:t xml:space="preserve">${xe(t)}</w:t></w:r>`;
const para = (runs, { rtl = false, center = false } = {}) => `<w:p><w:pPr>${rtl ? "<w:bidi/>" : ""}${center ? '<w:jc w:val="center"/>' : ""}<w:spacing w:after="80"/></w:pPr>${runs}</w:p>`;
const cell = (inner, w = 3000, fill = null) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ""}</w:tcPr>${inner}</w:tc>`;
const table = (rows) => `<w:tbl><w:tblPr><w:tblW w:w="9600" w:type="dxa"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="single" w:sz="4" w:color="9FB5AF"/>`).join("")}</w:tblBorders></w:tblPr>${rows.join("")}</w:tbl>`;
const bothCell = (ar, en, opts = {}) => para(run(ar, { rtl: true, ...opts }), { rtl: true }) + para(run(en, opts));
export function addendumTemplate(changes) {
  const rows = [`<w:tr>${cell(bothCell("البند", "Term", { b: true }), 2400, "E6EEEB")}${cell(bothCell("قبل", "Before", { b: true }), 3600, "E6EEEB")}${cell(bothCell("بعد", "After", { b: true }), 3600, "E6EEEB")}</w:tr>`,
    ...(changes || []).map((c) => `<w:tr>${cell(bothCell(c.label.ar, c.label.en), 2400)}${cell(bothCell(c.old.ar, c.old.en), 3600)}${cell(bothCell(c.new.ar, c.new.en), 3600)}</w:tr>`)];
  const sigRow = (ar, en, key, date) => `<w:tr>${cell(bothCell(ar, en, { b: true }), 3000)}${cell(para(run(`{{${key}}}`), { center: true }), 3600)}${cell(para(run(`⁦{{${date}}}⁩`, { rtl: true }), { rtl: true }) + para(run(`{{${date}}}`)), 3000)}</w:tr>`;
  const body = [
    para(run("ملحق عقد عمل", { b: true, rtl: true, size: 30 }), { rtl: true, center: true }), para(run("Employment Contract Addendum", { b: true, size: 26 }), { center: true }),
    para(run("رقم الملحق: ", { rtl: true, b: true }) + run("{{contract_no}}"), { rtl: true }), para(run("Addendum no.: ", { b: true }) + run("{{contract_no}}")),
    para(run("ملحق للعقد رقم: ", { rtl: true, b: true }) + run("{{parent_no}}"), { rtl: true }), para(run("To contract no.: ", { b: true }) + run("{{parent_no}}")),
    para(run("الموظف: ", { rtl: true, b: true }) + run("{{employee_name_ar}}", { rtl: true }), { rtl: true }), para(run("Employee: ", { b: true }) + run("{{employee_name_en}}")),
    para(run("تاريخ السريان: ", { rtl: true, b: true }) + run("{{effective_date_ar}}", { rtl: true }), { rtl: true }), para(run("Effective date: ", { b: true }) + run("{{effective_date_en}}")),
    para(run("اتفق الطرفان على تعديل البنود التالية من عقد العمل:", { rtl: true }), { rtl: true }), para(run("The parties agree to amend the following terms of the employment contract:")),
    table(rows),
    para(run("تبقى جميع بنود العقد الأخرى سارية دون تغيير، ويُعد هذا الملحق جزءاً لا يتجزأ من العقد.", { rtl: true }), { rtl: true }),
    para(run("All other terms of the contract remain unchanged, and this addendum forms an integral part of the contract.")),
    table([sigRow("الموظف", "Employee", "sig_employee", "sig_employee_date"), sigRow("عن الشركة", "For the company", "sig_company", "sig_company_date"), sigRow("رئيس مجلس الإدارة", "Chairman", "sig_chairman", "sig_chairman_date")]),
    para(run("{{company_stamp}}") + run("   ") + run("{{qr_nama}}"), { center: true }),
  ].join("");
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1200" w:right="1100" w:bottom="1200" w:left="1100" w:header="600" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return makeZip([
    { name: "[Content_Types].xml", data: Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`) },
    { name: "_rels/.rels", data: Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`) },
    { name: "word/document.xml", data: Buffer.from(doc) },
    { name: "word/_rels/document.xml.rels", data: Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`) },
  ]);
}

/** What the template is filled with, besides the contract's own fields. */
/** The company details: kept from the moment the contract was sent (a locked contract never changes with Settings); a draft follows Settings. */
export const companyFor = (db, c) => ((c.fields || {}).company && (c.fields.company || {}).key ? c.fields.company : companySnapshot(db, c.company));
function context(ctx, c, extra = {}) {
  const { db } = ctx, f = c.fields || {}, t = f.terms || {}, s = recSettings(db);
  const department = t.department_id ? db.prepare("SELECT name_ar, name_en FROM departments WHERE id=?").get(t.department_id) : null;
  const snap = companyFor(db, c);
  const mol = c.mol_data && c.mol_data.linked ? c.mol_data : null;
  return { department, reportsTo: nameOf(db, t.reports_to_id), shift: t.shift ? shiftDefs(db)[t.shift] || null : null, company: snap, companyValues: snap.values,
    ceo: nameOf(db, snap.ceo), chairman: nameOf(db, snap.chairman), signatures: signaturesOf(db, c.id), mol, policies: s.policies, today: ctx.today(), ...extra };
}

/** Fill the contract. mode: "preview" (HR: empty fields show [ … ], unconfirmed ones ⚠, DRAFT in the stamp's place), "sign"
 * (the signers: the signatures so far, no stamp, no QR), "final" (all signatures, the stamp, the QR codes), "paper" (for
 * signing by hand: the Nama QR, no signatures). */
export function renderDocx(ctx, c, mode, extra = {}) {
  const { db } = ctx, f = c.fields || {}, t = f.terms || {}, s = recSettings(db);
  const tpl = c.kind === "addendum" ? { buf: addendumTemplate(c.changes || []), keys: null } : template(ctx);
  const keys = tpl.keys || templateKeys(tpl.buf);
  const x = context(ctx, c, extra);
  const values = contractValues(c, x);
  if (c.kind === "addendum") {
    const parent = c.parent_id ? getContract(db, c.parent_id) : null;
    values.parent_no = (parent && (parent.number || parent.draft_ref)) || "—";
    values.effective_date = dateBoth(c.effective_date);
  }
  const fields = {};
  for (const k of keys.keys()) {
    let v = valueFor(values, k);
    if (mode === "preview") {
      const base = k.replace(/_(ar|en)$/, "");
      const tr = c.translated[base];
      if (tr && !tr.ok && v) v = typeof v === "object" ? { ar: `⚠ ${v.ar}`, en: `⚠ ${v.en}` } : `⚠ ${v}`;
    }
    v = bothSides(k, v, keys.get(k));
    if (v !== undefined) fields[k] = v;
  }
  const sigs = x.signatures, png = (row) => (row && row.image_file_id ? readRecFile(ctx, row.image_file_id) : null);
  const one = (buf, size) => (buf ? [{ png: buf, ...size }] : []);
  const images = {}, draftMark = { ar: "مسودة · DRAFT", en: "DRAFT · مسودة" };
  if (x.company && x.company.logo_file_id) { const logo = readRecFile(ctx, x.company.logo_file_id); if (logo) images.company_logo = [{ png: logo, w: 4, h: 1.6 }]; }
  if (!images.company_logo) fields.company_logo = "";
  if (mode === "preview" || mode === "paper") {
    for (const k of ["sig_employee", "sig_company", "sig_ceo", "sig_chairman"]) fields[k] = "";
    if (mode === "preview") { fields.company_stamp = draftMark; fields.qr_nama = draftMark; fields.qr_mol = ""; }
  } else {
    images.sig_employee = one(png(sigs.candidate), SIG);
    images.sig_ceo = one(png(sigs.ceo), SIG);
    images.sig_chairman = one(png(sigs.chairman), SIG);
    const stamp = mode === "final" && extra.stampFileId ? readRecFile(ctx, extra.stampFileId) : null;
    const stampN = Number(s.stamp_annexes) || 0;
    // the company representative signs the annexes; the stamp goes next to it in the first N (only once locked)
    images.sig_company = (n) => [...one(png(sigs.ceo) || png(sigs.chairman), SIG), ...(stamp && n <= stampN ? [{ png: stamp, ...STAMP }] : [])];
    images.company_stamp = one(stamp, STAMP);
    if (mode === "sign") { fields.company_stamp = ""; fields.qr_nama = ""; fields.qr_mol = ""; delete images.company_stamp; }
  }
  if (extra.qrNama) images.qr_nama = [{ png: extra.qrNama, ...QRS }];
  if (extra.qrMol) images.qr_mol = [{ png: extra.qrMol, ...QRS }];
  else if (mode !== "preview") fields.qr_mol = "";
  if (mode === "paper" && !extra.qrNama) fields.qr_nama = "";
  const omani = isOmani((f.person || {}).nationality);
  const optional = ["sig_employee", "sig_company", "sig_ceo", "sig_chairman", "company_stamp", "qr_nama", "qr_mol", "commission_annex_start", "commission_annex_end", "work_permit_no", "work_licence_no", "company_logo", "company_website", "company_po_box", "company_postal_code", ...ROW_MARKERS];
  // rows for one kind of contract only (Article 4: the unlimited or the fixed-term option, the non-renewal notice)
  const fixed = c.contract_type === "fixed";
  for (const k of ["commission_annex_start", "commission_annex_end", ...ROW_MARKERS]) fields[k] = "";
  return fillDocx(tpl.buf, fields, {
    images, optional, plain: mode !== "preview", markMissing: mode === "preview", font: CONTRACT_FONT,
    drop: omani ? ["work_permit_no", "work_licence_no"] : [],
    rowsIf: [["only_fixed", fixed], ["only_unlimited", !fixed], ["only_non_omani", !omani], ["template_note", false]],
    cut: [["commission_annex_start", "commission_annex_end", !!t.commission]],
  });
}

// a few rendered PDFs kept for a while (each takes LibreOffice a few seconds)
const cache = new Map();
async function renderPdf(ctx, c, mode, extra = {}) {
  const key = `${c.id}:${mode}:${c.updated_at}:${Object.keys(signaturesOf(ctx.db, c.id)).join(",")}:${recSettings(ctx.db).template_file_id}:${JSON.stringify(companyFor(ctx.db, c))}`;
  if (!extra.qrNama && cache.has(key)) return cache.get(key);
  let pdf;
  try { pdf = await docxToPdf(renderDocx(ctx, c, mode, extra)); }
  catch (e) {
    if (e.code === "pdf_engine_missing") throw new HttpError(503, "pdf_engine_missing", "The PDF engine (LibreOffice) is not installed on this server");
    if (e.code === "missing_fields") throw Object.assign(new HttpError(400, "missing_fields", "Some fields are empty"), { extra: { fields: e.fields } });
    throw e;
  }
  if (!extra.qrNama) { cache.set(key, pdf); if (cache.size > 30) cache.delete(cache.keys().next().value); }
  return pdf;
}

/** The checks that stop a contract being sent (bilingual fields empty or not confirmed, required fields empty). */
function checksOf(ctx, c) {
  if (c.kind === "addendum") {
    const missing = [];
    if (!isDate(c.effective_date)) missing.push("effective_date");
    if (!(c.changes || []).length) missing.push("changes");
    (c.changes || []).forEach((ch, i) => { for (const p of ["label", "old", "new"]) for (const sd of ["ar", "en"]) if (!String((ch[p] || {})[sd] || "").trim()) missing.push(`changes.${i}.${p}.${sd}`); });
    const unconfirmed = Object.entries(c.translated || {}).filter(([, v]) => v && !v.ok).map(([k]) => k);
    return { missing: [...new Set(missing)], unconfirmed, ok: !missing.length && !unconfirmed.length };
  }
  const { keys } = template(ctx);
  return contractChecks(c, contractValues(c, context(ctx, c)), keys.keys(), c.translated);
}

// ---------- the Nama QR, the verify page ----------
const qrPng = (text) => QR.toBuffer(String(text), { type: "png", margin: 1, width: 360, errorCorrectionLevel: "M" });
const origin = (ctx, req) => (ctx.env.PUBLIC_URL || (req ? `${String(req.headers["x-forwarded-proto"] || "http").split(",")[0]}://${req.headers.host}` : "")).replace(/\/$/, "");

/** Lock the contract after its last signature (or a verified paper scan): staff number, stamp, QR, hash, conversion. */
export async function finalize(ctx, id, { by, base, paperFileId = null } = {}) {
  const { db } = ctx;
  for (let attempt = 0; attempt < 2; attempt++) {
    const c = getContract(db, id);
    if (c.status === "locked") return c;
    const company = companyFor(db, c);
    const emp = c.employee_id ? getEmployee(db, c.employee_id) : null;
    let empNo = emp ? emp.emp_no : nextEmpNo(db), number;
    if (c.kind === "addendum") {
      const parent = getContract(db, c.parent_id);
      const n = db.prepare("SELECT COUNT(*) n FROM contracts WHERE parent_id=? AND kind='addendum' AND status IN ('locked','replaced')").get(parent.id).n + 1;
      number = `${parent.number}-A${n}`;
    } else number = `${empNo}-C${c.seq || 1}`;
    // the verify token: kept from a paper copy (its QR is already printed), else new
    let token = null, verifyHash = c.verify_hash;
    if (!verifyHash) { token = crypto.randomBytes(24).toString("base64url"); verifyHash = hashOf(token); }
    let pdf, sha, fileKind = "signed_pdf";
    if (paperFileId) { pdf = readRecFile(ctx, paperFileId); fileKind = null; }
    else {
      const qrNama = await qrPng(`${base}/v/${token}`);
      pdf = await renderPdf(ctx, c, "final", { number, qrNama, stampFileId: company.stamp_file_id || null });
    }
    sha = sha256(pdf);
    const done = tx(db, () => {
      const now = getContract(db, id);
      if (now.status === "locked") return now;
      let empId = c.employee_id;
      if (!empId && c.kind === "contract") {
        if (nextEmpNo(db) !== empNo) return null; // someone took that staff number meanwhile: once more
        empId = convert(ctx, c, empNo, by);
      }
      const fileId = paperFileId || storeRecFile(ctx, { buf: pdf, mime: "application/pdf", name: `${number}.pdf`, kind: fileKind, candidateId: c.candidate_id, contractId: c.id, by }).id;
      db.prepare(`UPDATE contracts SET status='locked', step=NULL, number=?, employee_id=?, signed_file_id=?, signed_sha=?, verify_hash=?, stamp_file_id=?, stamped_at=?, locked_at=?, reminded_on=?, updated_at=? WHERE id=?`)
        .run(number, empId, fileId, sha, verifyHash, paperFileId ? null : company.stamp_file_id || null, paperFileId || !company.stamp_file_id ? null : nowIso(), nowIso(), ctx.today(), nowIso(), c.id);
      if (!paperFileId && company.stamp_file_id) audit(db, by, "contract.stamp", "contract", c.id, null, { number, stamp_file: company.stamp_file_id, company: company.key });
      // the salary (a contract, or an addendum that changes it)
      const sal = salaryOf((c.fields || {}).terms || {});
      if (c.kind === "contract" || (c.fields.terms || {}).salary_changed) db.prepare(`INSERT INTO salaries(employee_id,contract_id,basic,housing,transport,phone,other,other_name_ar,other_name_en,total,effective_date,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(empId, c.id, sal.basic, sal.housing, sal.transport, sal.phone, sal.other, ((c.fields.text || {}).other_allowance_name || {}).ar || null, ((c.fields.text || {}).other_allowance_name || {}).en || null, sal.total, c.kind === "addendum" ? c.effective_date : (c.fields.terms || {}).salary_effective_date || c.start_date, by, nowIso());
      // a new contract replaces the previous one
      if (c.kind === "contract" && c.parent_id) {
        db.prepare("UPDATE contracts SET status='replaced', updated_at=? WHERE id=? AND status='locked'").run(nowIso(), c.parent_id);
        db.prepare("UPDATE employees SET contract_type=?, contract_end=?, updated_at=? WHERE id=?").run(c.contract_type === "fixed" ? "Fixed term | محدد المدة" : "Unlimited | غير محدد المدة", c.contract_type === "fixed" ? c.end_date : null, nowIso(), empId);
      }
      audit(db, by, "contract.lock", "contract", c.id, null, { number, sha256: sha, paper: !!paperFileId, employee_id: empId });
      return getContract(db, c.id);
    });
    if (!done) continue;
    const e = getEmployee(db, done.employee_id);
    notify(ctx, hrTeam(db), { title_ar: c.kind === "addendum" ? "اكتمل توقيع ملحق العقد" : "اكتمل توقيع العقد وخُتم", title_en: c.kind === "addendum" ? "The addendum is signed" : "The contract is signed and stamped",
      body_ar: `${number} · ${e.name_ar || e.name_en}${c.candidate_id && !c.parent_id && c.kind === "contract" ? " — أرسل رابط التفعيل، ثم ارفع عقد وزارة العمل" : ""}`,
      body_en: `${number} · ${e.name_en || e.name_ar}${c.candidate_id && !c.parent_id && c.kind === "contract" ? " — send the activation link, then upload the MoL contract" : ""}`,
      link: c.candidate_id && !c.parent_id && c.kind === "contract" ? `#/staff/${e.id}?activate=1` : `#/staff/${e.id}?tab=contracts` });
    return done;
  }
  throw new HttpError(409, "busy", "The staff number changed while locking — try again");
}

/** The job title on the list a contract was drafted for (the draft's, else the candidate's / vacancy's), when still there. */
function jobIdOf(db, c) {
  const ids = [(c.fields && c.fields.terms && c.fields.terms.job_id) || null];
  if (c.candidate_id) {
    const cand = db.prepare("SELECT job_id, vacancy_id FROM rec_candidates WHERE id=?").get(c.candidate_id);
    if (cand) { ids.push(cand.job_id); if (cand.vacancy_id) { const v = db.prepare("SELECT job_id FROM rec_vacancies WHERE id=?").get(cand.vacancy_id); if (v) ids.push(v.job_id); } }
  }
  for (const id of ids) if (id && db.prepare("SELECT 1 FROM job_descriptions WHERE id=? AND active=1").get(Number(id))) return Number(id);
  return null;
}

/** The candidate becomes an employee (NAMA-NNN), with a staff login nobody knows until the activation link is used. */
function convert(ctx, c, empNo, by) {
  const { db } = ctx, f = c.fields || {}, p = f.person || {}, t = f.terms || {}, text = f.text || {};
  const sess = { user: { id: by } };
  const jt = text.job_title || {};
  const e = createEmployee(ctx, sess, {
    emp_no: empNo, name_ar: p.name_ar, name_en: p.name_en, mobile: p.mobile, email: p.email || null, nationality: p.nationality || null, dob: p.dob || null,
    civil_id: p.civil_id || null, passport_no: p.passport_no || null, department_id: t.department_id || null,
    // the job from the list the contract was drafted with (its text is matched to the list otherwise)
    ...(jobIdOf(db, c) ? { job_id: jobIdOf(db, c) } : { job_title: jt.ar && jt.en ? `${jt.en} | ${jt.ar}` : jt.en || jt.ar || null }), manager_employee_id: t.reports_to_id || null,
    shift: t.shift || undefined, join_date: c.start_date, contract_type: c.contract_type === "fixed" ? "Fixed term | محدد المدة" : "Unlimited | غير محدد المدة",
    contract_end: c.contract_type === "fixed" ? c.end_date : null, confirm_past: true,
  });
  const { user } = createUser(db, sess, { username: e.emp_no, role: "staff", employee_id: e.id });
  setPassword(db, user.id, crypto.randomBytes(32).toString("base64url"), false, "none");
  db.prepare("INSERT INTO onboarding(employee_id,state,created_by,created_at) VALUES(?,?,?,?)").run(e.id, "invited", by, nowIso());
  // the CV and the candidate's other files go to the profile's documents
  for (const rf of db.prepare("SELECT * FROM rec_files WHERE candidate_id=? AND kind IN ('cv','other','civil_id','passport') AND contract_id IS NULL").all(c.candidate_id)) {
    const buf = readRecFile(ctx, rf.id);
    if (!buf || !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(rf.mime)) continue;
    const r = db.prepare("INSERT INTO files(employee_id,kind,doc_type,name,mime,size,uploaded_by,uploaded_at) VALUES(?,?,?,?,?,?,?,?)").run(e.id, "doc", { cv: "resume", civil_id: "civil_id", passport: "passport" }[rf.kind] || "other", rf.name, rf.mime, rf.size, by, nowIso());
    fs.writeFileSync(path.join(ctx.dataDir, "uploads", String(Number(r.lastInsertRowid))), buf);
  }
  db.prepare("UPDATE rec_candidates SET status='hired', employee_id=?, closed_at=?, updated_at=? WHERE id=?").run(e.id, nowIso(), nowIso(), c.candidate_id);
  audit(db, by, "candidate.hire", "candidate", c.candidate_id, null, { employee_id: e.id, emp_no: e.emp_no, contract: c.id });
  queueMicrotask(() => { try { rerouteFallbacks(ctx); } catch {} });
  return e.id;
}

// ---------- signing: the steps and the OTP ----------
function nextStep(db, after) {
  const st = recSettings(db).steps, order = ["candidate", ...(st.ceo_sign ? ["ceo"] : []), ...(st.chairman_sign ? ["chairman"] : [])];
  const i = order.indexOf(after);
  return i < 0 ? order[0] : order[i + 1] || null;
}
function messageText(tpl, vars) { return String(tpl || "").replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)); }

/** The language of the person who signs: the candidate's (as set on the candidate), else the employee's portal language. */
export function personLang(db, c) {
  try {
    if (c.candidate_id) return candLang(getCandidate(db, c.candidate_id));
    if (c.employee_id) { const u = db.prepare("SELECT lang FROM users WHERE employee_id=?").get(c.employee_id); return u && u.lang === "en" ? "en" : "ar"; }
  } catch {}
  return "ar";
}
/** Send the signing code: WhatsApp and/or e-mail as chosen for "otp" (Settings › WhatsApp & E-mail), in the person's
 * language; force "email" for "Send the code by e-mail". Returns the channel: "whatsapp" | "email" | "both" | "none". */
async function sendOtp(ctx, c, code, force = null) {
  const p = (c.fields || {}).person || {}, m = recSettings(ctx.db).messages, L = personLang(ctx.db, c);
  const text = messageText(m[`otp_${L}`], { code });
  const out = await deliver(ctx, { type: "otp", lang: L, name: L === "en" ? p.name_en || p.name_ar : p.name_ar || p.name_en, phone: p.mobile, email: p.email, ref: `contract:${c.id}`, force,
    wa: () => waSendPurpose(ctx, "otp", { to: p.mobile, lang: L, noGeneral: true, values: { code, minutes: String(OTP_MINUTES) }, fallback: ["رمز توقيع العقد · Contract signing code", text, " "] }),
    mail: { title: L === "en" ? "Contract signing code" : "رمز توقيع العقد", text } });
  return out.via || "none";
}
const newOtp = () => String(crypto.randomInt(0, 1000000)).padStart(6, "0");

function liveToken(db, token) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{30,80}$/.test(token)) return null;
  const t = db.prepare("SELECT * FROM contract_sign_tokens WHERE token_hash=?").get(hashOf(token));
  if (!t || t.used_at || t.revoked_at || Date.parse(t.expires_at) <= Date.now()) return null;
  const c = getContract(db, t.contract_id);
  if (c.status !== "signing" || c.step !== "candidate") return null;
  return { t, c };
}

/** Store a drawn signature (a PNG data URL from the signature pad). */
function signatureFile(ctx, c, dataUrl, by) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  const buf = m ? Buffer.from(m[1], "base64") : null;
  if (!buf || buf.length < 200 || buf.length > 400 * 1024 || buf.readUInt32BE(0) !== 0x89504e47) throw bad("signature", "Draw your signature");
  return storeRecFile(ctx, { buf, mime: "image/png", name: "signature.png", kind: "signature", candidateId: c.candidate_id, contractId: c.id, by });
}

/** Record a signature and move on: the next signer is told, or the contract is locked. */
async function recordSignature(ctx, req, c, role, { fileId, employeeId = null, name = null, method }) {
  const { db } = ctx;
  const next = nextStep(db, role);
  tx(db, () => {
    db.prepare("INSERT INTO contract_signatures(contract_id,role,employee_id,name,image_file_id,at,ip,ua,method) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(c.id, role, employeeId, name, fileId, nowIso(), ipOf(req), String(req.headers["user-agent"] || "").slice(0, 300), method);
    db.prepare("UPDATE contracts SET step=?, reminded_on=NULL, updated_at=? WHERE id=?").run(next || "lock", nowIso(), c.id);
    if (role === "candidate" && c.candidate_id && c.kind === "contract" && !c.parent_id) db.prepare("UPDATE rec_candidates SET status='signed', updated_at=? WHERE id=? AND status='offer'").run(nowIso(), c.candidate_id);
    audit(db, req.sess ? req.sess.user.id : null, "contract.sign", "contract", c.id, null, { role, method, ip: ipOf(req) });
  });
  const who = (c.fields.person || {});
  if (next) {
    const sig = contractSigners(db, c), empId = next === "ceo" ? sig.ceo : sig.chairman;
    notify(ctx, [userOfEmp(db, empId)], { title_ar: "عقد بانتظار توقيعك", title_en: "A contract to sign", action: true,
      body_ar: `${c.draft_ref} · ${who.name_ar || who.name_en || ""}`, body_en: `${c.draft_ref} · ${who.name_en || who.name_ar || ""}`, link: `#/contract-sign/${c.id}`, ref: `contract:${c.id}` });
    return { step: next };
  }
  try { const done = await finalize(ctx, c.id, { by: c.created_by, base: origin(ctx, req) }); return { step: null, locked: true, number: done.number }; }
  catch (e) {
    console.error(`contract ${c.id} could not be locked: ${e.message}`);
    db.prepare("UPDATE contracts SET step='lock_failed', updated_at=? WHERE id=?").run(nowIso(), c.id);
    notify(ctx, hrTeam(db), { title_ar: "تعذّر إقفال العقد", title_en: "The contract could not be locked", body_ar: `${c.draft_ref}: ${e.message}`, body_en: `${c.draft_ref}: ${e.message}`, link: `#/contract/${c.id}` });
    return { step: "lock_failed" };
  }
}

/** Daily: a signer who hasn't signed in 2 days is reminded; a contract without its MoL contract reminds HR weekly. */
export function runContractReminders(ctx, today) {
  const { db } = ctx;
  const days = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(String(a).slice(0, 10) + "T00:00:00Z")) / 864e5);
  let n = 0;
  for (const c of db.prepare("SELECT * FROM contracts WHERE status='signing' AND step IN ('candidate','ceo','chairman')").all()) {
    const since = c.reminded_on || c.updated_at;
    if (days(since, today) < REMIND_DAYS) continue;
    const p = parse(c.fields, {}).person || {};
    const sig = contractSigners(db, c), to = c.step === "candidate" ? hrTeam(db) : [userOfEmp(db, c.step === "ceo" ? sig.ceo : sig.chairman)];
    notify(ctx, to, { title_ar: c.step === "candidate" ? "المرشح لم يوقّع العقد بعد" : "تذكير: عقد بانتظار توقيعك", title_en: c.step === "candidate" ? "The candidate hasn't signed the contract yet" : "Reminder: a contract to sign",
      body_ar: `${c.draft_ref} · ${p.name_ar || p.name_en || ""}${c.step === "candidate" ? " — أرسل رابطاً جديداً أو اتصل به" : ""}`, body_en: `${c.draft_ref} · ${p.name_en || p.name_ar || ""}${c.step === "candidate" ? " — send a new link or call them" : ""}`,
      link: c.step === "candidate" ? `#/contract/${c.id}` : `#/contract-sign/${c.id}` });
    db.prepare("UPDATE contracts SET reminded_on=? WHERE id=?").run(today, c.id);
    n++;
  }
  for (const c of db.prepare("SELECT * FROM contracts WHERE status='locked' AND kind='contract' AND mol_file_id IS NULL").all()) {
    if (c.reminded_on && days(c.reminded_on, today) < 7) continue;
    const e = nameOf(db, c.employee_id) || {};
    notify(ctx, hrTeam(db), { title_ar: "عقد الوزارة معلّق", title_en: "MoL contract pending", body_ar: `${c.number} · ${e.name_ar || e.name_en || ""} — ارفع عقد وزارة العمل واربطه`,
      body_en: `${c.number} · ${e.name_en || e.name_ar || ""} — upload and link the Ministry of Labour contract`, link: `#/staff/${c.employee_id}?tab=contracts` });
    db.prepare("UPDATE contracts SET reminded_on=? WHERE id=?").run(today, c.id);
    n++;
  }
  return n;
}

// ---------- the Ministry of Labour contract ----------
const MOL_PATTERNS = {
  contract_no: [/Contract\s*(?:No\.?|Number)\s*[:#]?\s*([A-Z0-9/-]{4,30})/i, /رقم\s*العقد\s*[:：]?\s*([A-Z0-9/-]{4,30})/],
  work_permit_no: [/Work\s*Permit\s*(?:No\.?|Number)\s*[:#]?\s*([A-Z0-9/-]{4,30})/i, /رقم\s*(?:تصريح|ترخيص)\s*العمل\s*[:：]?\s*([A-Z0-9/-]{4,30})/],
  work_licence_no: [/Work\s*Licen[cs]e\s*(?:No\.?|Number)\s*[:#]?\s*([A-Z0-9/-]{4,30})/i, /رقم\s*(?:رخصة|الترخيص)\s*[:：]?\s*([A-Z0-9/-]{4,30})/],
  profession: [/(?:Occupation|Profession)\s*[:#]?\s*([A-Za-z][A-Za-z &/-]{2,80})/i],
  salary: [/(?:Total|Basic)?\s*Salary\s*[:#]?\s*(?:OMR|R\.?O\.?)?\s*([\d,]+(?:\.\d{1,3})?)/i, /الأجر\s*(?:الأساسي|الإجمالي)?\s*[:：]?\s*([\d,]+(?:\.\d{1,3})?)/],
  start_date: [/(?:Start|Commencement)\s*Date\s*[:#]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})/i, /تاريخ\s*(?:بداية|بدء)\s*العقد\s*[:：]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})/],
  end_date: [/(?:End|Expiry)\s*Date\s*[:#]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})/i, /تاريخ\s*(?:نهاية|انتهاء)\s*العقد\s*[:：]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})/],
  work_permit_expiry: [/Permit\s*Expiry\s*Date\s*[:#]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})/i],
  work_licence_expiry: [/Licen[cs]e\s*Expiry\s*Date\s*[:#]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})/i],
};
const dmyIso = (s) => { const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(String(s || "")); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null; };
/** Read what the MoL contract's text layer says (every value can be corrected by HR before linking). */
export function parseMolContract(text) {
  const s = String(text || "").normalize("NFKC").replace(/[‎‏‪-‮⁦-⁩]/g, "");
  const out = {};
  for (const [k, list] of Object.entries(MOL_PATTERNS)) for (const re of list) { const m = re.exec(s); if (m) { out[k] = m[1].trim(); break; } }
  for (const k of ["start_date", "end_date", "work_permit_expiry", "work_licence_expiry"]) if (out[k]) out[k] = dmyIso(out[k]);
  if (out.salary) out.salary = Number(String(out.salary).replace(/,/g, "")) || null;
  for (const k of Object.keys(out)) if (out[k] === null || out[k] === undefined || out[k] === "") delete out[k];
  return out;
}
/** Where the MoL contract differs from ours. */
export function molMismatches(c, mol) {
  const out = [], t = (c.fields || {}).terms || {}, text = (c.fields || {}).text || {}, sal = salaryOf(t);
  if (mol.salary && Math.abs(Number(mol.salary) - sal.total) > 0.0005 && Math.abs(Number(mol.salary) - sal.basic) > 0.0005) out.push({ field: "salary", ours: omr(sal.total), mol: omr(mol.salary) });
  if (mol.start_date && c.start_date && mol.start_date !== c.start_date) out.push({ field: "start_date", ours: c.start_date, mol: mol.start_date });
  if (c.contract_type === "fixed" && mol.end_date && c.end_date && mol.end_date !== c.end_date) out.push({ field: "end_date", ours: c.end_date, mol: mol.end_date });
  if (mol.profession) {
    const ours = [text.profession, text.job_title].flatMap((v) => (v ? [v.en, v.ar] : [])).filter(Boolean).map((x) => x.toLowerCase());
    const theirs = String(mol.profession).toLowerCase();
    if (ours.length && !ours.some((o) => o.includes(theirs) || theirs.includes(o))) out.push({ field: "profession", ours: (text.profession || text.job_title || {}).en || "", mol: mol.profession });
  }
  return out;
}

// ---------- the API ----------
export function registerContracts(api, ctx) {
  const { db } = ctx;
  const me = (sess) => (sess.employee ? sess.employee.id : -1);
  const isPro = (sess) => !!(sess.employee && sess.employee.pro_duty);
  /** Who sees a contract (it holds the salary): HR, Admin, Accounts, the employee, and the CEO / Chairman who sign. Managers never. */
  const mayView = (sess, c) => isHr(sess) || sess.user.role === "accounts" || (c.employee_id && me(sess) === c.employee_id) ||
    [contractSigners(db, c).ceo, contractSigners(db, c).chairman].includes(me(sess));
  const view = (c) => {
    const sigs = signaturesOf(db, c.id);
    const files = db.prepare("SELECT id, kind, name, size, sha256, uploaded_at FROM rec_files WHERE contract_id=? AND kind IN ('signed_pdf','reissued_pdf','scan','mol') ORDER BY id").all(c.id);
    const tok = db.prepare("SELECT id, otp_channel, otp_sent_at, otp_verified_at, expires_at, used_at, revoked_at FROM contract_sign_tokens WHERE contract_id=? ORDER BY id DESC LIMIT 1").get(c.id);
    const parent = c.parent_id ? db.prepare("SELECT id, number, draft_ref, kind FROM contracts WHERE id=?").get(c.parent_id) : null;
    return { ...c, signatures: Object.values(sigs).map((s) => ({ role: s.role, name: s.name, at: s.at, method: s.method, ip: s.ip })), files, link: tok || null, parent,
      children: db.prepare("SELECT id, kind, number, draft_ref, status FROM contracts WHERE parent_id=? ORDER BY id").all(c.id),
      mol_pending: c.status === "locked" && c.kind === "contract" && !c.mol_file_id };
  };
  const editable = (c) => { if (!["draft", "returned"].includes(c.status)) throw new HttpError(409, "not_editable", "Only a draft (or a returned contract) can be changed"); };
  const draftRef = () => {
    const y = ctx.today().slice(0, 4);
    const n = db.prepare("SELECT COUNT(*) n FROM contracts WHERE draft_ref LIKE ?").get(`DRAFT-${y}-%`).n + 1;
    return `DRAFT-${y}-${String(n).padStart(4, "0")}`;
  };

  // ---------- the template and the stamp (Settings › Recruitment) ----------
  const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const sample = () => contractValues({ fields: { person: {}, terms: {}, text: {} }, draft_ref: "X" }, { today: ctx.today(), companyValues: companySnapshot(db, null).values });
  /** A new version of the template: HR or Admin uploads it (checked for the placeholders it must have); the System Admin
   * approves it before contracts use it. Every version is kept. */
  const versions = () => recSettings(db).template_versions || [];
  const saveRec = (patch) => setSetting(db, "recruitment", { ...(getSetting(db, "recruitment", {}) || {}), ...patch });
  api.post("/api/recruitment/template", async (req, res) => {
    needHr(req.sess);
    const buf = await readBody(req, 20 * 1024 * 1024);
    let keys;
    try { keys = templateKeys(buf); } catch { throw new HttpError(415, "not_docx", "Upload the template as a Word (.docx) file"); }
    const need = ["contract_no", "sig_employee", "qr_nama"].filter((k) => !keys.has(k));
    if (!keys.has("employee_name_ar") && !keys.has("employee_name")) need.push("employee_name_ar");
    if (need.length) throw Object.assign(new HttpError(400, "template_incomplete", `The template is missing: ${need.join(", ")}`), { extra: { missing: need } });
    const f = storeRecFile(ctx, { buf, mime: DOCX, name: String(req.query.get("name") || "contract-template.docx").slice(0, 120), kind: "template", by: req.sess.user.id });
    const list = versions(), version = list.length + 1;
    const first = !recSettings(db).template_file_id && req.sess.user.role === "admin";
    tx(db, () => {
      const v = { file_id: f.id, version, sha256: f.sha256, name: f.name, uploaded_by: req.sess.user.id, uploaded_at: nowIso(), status: "pending" };
      if (first) Object.assign(v, { status: "approved", approved_by: req.sess.user.id, approved_at: nowIso() });
      saveRec({ template_versions: [...list, v], ...(first ? { template_file_id: f.id } : {}) });
      audit(db, req.sess.user.id, "recruitment.template_upload", "settings", null, null, { version, file: f.id, sha256: f.sha256, keys: keys.size, approved: first });
    });
    if (!first) notify(ctx, db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").all().map((u) => u.id), { title_ar: "نسخة جديدة من قالب العقد بانتظار اعتمادك", title_en: "A new contract template version to approve", body_ar: `الإصدار ${version}`, body_en: `Version ${version}`, link: "#/settings?tab=recruitment", action: true });
    send(req, res, 201, { version, status: first ? "approved" : "pending", template: { id: f.id, name: f.name, sha256: f.sha256, size: f.size }, report: templateReport(keys) });
  });
  api.post("/api/recruitment/template/:version/approve", (req, res) => {
    if (req.sess.user.role !== "admin") throw new HttpError(403, "forbidden", "Only the System Admin approves a template version");
    const list = versions(), n = Number(req.params.version), v = list.find((x) => x.version === n);
    if (!v) throw new HttpError(404, "not_found", "Unknown version");
    if (v.status === "approved" && recSettings(db).template_file_id === v.file_id) throw new HttpError(409, "already", "This version is already in use");
    tx(db, () => {
      saveRec({ template_file_id: v.file_id, template_versions: list.map((x) => (x.version === n ? { ...x, status: "approved", approved_by: req.sess.user.id, approved_at: nowIso() } : x.status === "approved" ? { ...x, status: "retired" } : x)) });
      audit(db, req.sess.user.id, "recruitment.template_approve", "settings", null, null, { version: n, file: v.file_id, sha256: v.sha256 });
    });
    send(req, res, 200, { ok: true });
  });
  const templateReport = (keys) => ({ keys: keys.size, places: [...keys.values()].reduce((a, b) => a + b, 0), unknown: unknownKeys(keys.keys(), sample()),
    has: Object.fromEntries(["company_stamp", "qr_mol", "mol_contract_no", "work_permit_no", "work_licence_no", "letterhead_ar", "letterhead", "commission_annex_start", "only_fixed", "only_unlimited", "sig_ceo", "sig_chairman", "sig_company"].map((k) => [k, keys.has(k)])) });
  api.get("/api/recruitment/template", async (req, res) => {
    needHr(req.sess);
    const s = recSettings(db), engine = !!(await pdfEngine());
    const list = versions().map((v) => ({ ...v, current: v.file_id === s.template_file_id }));
    const n = Number(req.query.get("version") || 0), pick = n ? list.find((v) => v.version === n) : null;
    if (req.query.get("download") === "1") {
      const id = pick ? pick.file_id : s.template_file_id, buf = id ? readRecFile(ctx, id) : null;
      if (!buf) throw new HttpError(404, "not_found", "No template");
      return sendRaw(req, res, 200, buf, DOCX, { "Content-Disposition": `attachment; filename="contract-template-v${pick ? pick.version : "current"}.docx"` });
    }
    let report = null;
    if (pick || s.template_file_id) { const buf = readRecFile(ctx, pick ? pick.file_id : s.template_file_id); if (buf) report = templateReport(templateKeys(buf)); }
    send(req, res, 200, { versions: list, current: list.find((v) => v.current) || null, report, pdf_engine: engine });
  });

  // ---------- drafts ----------
  const baseFields = (cand, jd) => {
    const text = {};
    for (const [k, v] of Object.entries(BI_DEFAULTS)) text[k] = { ...v };
    text.job_title = { ar: cand.position_ar || "", en: cand.position_en || "" };
    const translated = {};
    if (jd) for (const k of JD_KEYS) { const v = jd[k]; if (v && (v.ar || v.en)) { text[k] = { ar: v.ar || "", en: v.en || "" }; if (v.auto) translated[k] = { side: v.auto, src: "jd", ok: false }; } }
    return { text, translated };
  };
  api.post("/api/candidates/:id/contracts", async (req, res) => {
    needHr(req.sess);
    const cand = getCandidate(db, req.params.id), st = recSettings(db);
    if (CLOSED.includes(cand.status) || cand.status === "hired") throw new HttpError(409, "closed", "This candidate is closed");
    if (cand.status !== "offer" && cand.status !== "signed") throw new HttpError(409, st.steps.ceo_approval ? "not_approved" : "not_proposed", st.steps.ceo_approval ? "The CEO's approval is needed first (Propose to hire)" : "Propose to hire first");
    if (db.prepare("SELECT 1 FROM contracts WHERE candidate_id=? AND status IN ('draft','returned','signing')").get(cand.id)) throw new HttpError(409, "exists", "This candidate already has a contract in progress");
    template(ctx); // the template must be there
    const b = await readJson(req);
    const jd = (b.job_id || cand.job_id) ? db.prepare("SELECT * FROM job_descriptions WHERE id=?").get(Number(b.job_id || cand.job_id)) : null;
    const { text, translated } = baseFields(cand, jd ? parse(jd.data, {}) : null);
    if (jd && (jd.title_ar || jd.title_en)) text.job_title = { ar: jd.title_ar || "", en: jd.title_en || "" }; // the title on the list
    const fields = { person: { name_ar: cand.name_ar, name_en: cand.name_en, mobile: cand.mobile, email: cand.email, nationality: cand.nationality },
      terms: { department_id: cand.department_id, probation_months: 3, notice_days: 30, annual_leave_days: 30, induction_days: 5, nonrenewal_notice_days: 30, shift: null, job_id: jd ? jd.id : null, salary: {} }, text, extra: {} };
    const id = tx(db, () => {
      const r = db.prepare(`INSERT INTO contracts(candidate_id,company,kind,seq,draft_ref,status,contract_type,fields,translated,template_sha,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(cand.id, defaultCompany(db).key, "contract", 1, draftRef(), "draft", "unlimited", JSON.stringify(fields), JSON.stringify(translated), template(ctx).sha, req.sess.user.id, nowIso(), nowIso());
      audit(db, req.sess.user.id, "contract.create", "contract", Number(r.lastInsertRowid), null, { candidate: cand.id });
      return Number(r.lastInsertRowid);
    });
    send(req, res, 201, { contract: view(getContract(db, id)) });
  });

  /** One click from a locked contract: the next contract (C2, C3…) with all its data. An unlimited contract stays C1 unless its type or company changes. */
  api.post("/api/contracts/:id/renew", async (req, res) => {
    needHr(req.sess);
    const c = getContract(db, req.params.id), b = await readJson(req);
    if (c.kind !== "contract" || c.status !== "locked") throw new HttpError(409, "not_locked", "Only the current, locked contract can be renewed");
    const reason = ["renewal", "type_change", "company_change"].includes(b.reason) ? b.reason : null;
    if (!reason) throw bad("reason", "Choose: renewal, change of contract type, or another company");
    if (reason === "renewal" && c.contract_type === "unlimited") throw new HttpError(409, "unlimited", "An unlimited contract isn't renewed — it stays C1 (use an addendum for changes)");
    if (db.prepare("SELECT 1 FROM contracts WHERE parent_id=? AND kind='contract' AND status IN ('draft','returned','signing')").get(c.id)) throw new HttpError(409, "exists", "A new contract is already in progress");
    const e = getEmployee(db, c.employee_id);
    const fields = JSON.parse(JSON.stringify(c.fields));
    // the person as the profile has them now
    Object.assign(fields.person, { name_ar: e.name_ar, name_en: e.name_en, mobile: e.mobile, email: e.email, nationality: e.nationality, dob: e.dob, civil_id: e.civil_id, passport_no: e.passport_no });
    fields.terms.contract_date = null;
    fields.terms.service_from = fields.terms.service_from || c.start_date; // the service counts from the first contract
    if (reason !== "company_change") fields.terms.probation_months = 0; // probation once with the same employer (Labour Law, Art. 37)
    const start = c.contract_type === "fixed" && c.end_date ? new Date(Date.parse(c.end_date) + 864e5).toISOString().slice(0, 10) : ctx.today();
    const id = tx(db, () => {
      const r = db.prepare(`INSERT INTO contracts(candidate_id,employee_id,company,kind,parent_id,seq,draft_ref,status,contract_type,start_date,end_date,fields,translated,template_sha,changes,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(c.candidate_id, c.employee_id, c.company, "contract", c.id, (c.seq || 1) + 1, draftRef(), "draft", reason === "type_change" ? (c.contract_type === "fixed" ? "unlimited" : "fixed") : c.contract_type,
          start, null, JSON.stringify(fields), JSON.stringify({}), template(ctx).sha, JSON.stringify({ reason }), req.sess.user.id, nowIso(), nowIso());
      audit(db, req.sess.user.id, "contract.renew", "contract", Number(r.lastInsertRowid), null, { from: c.id, number: c.number, reason });
      return Number(r.lastInsertRowid);
    });
    send(req, res, 201, { contract: view(getContract(db, id)) });
  });

  /** An addendum to a locked contract: the changed terms (old → new) and the date they take effect. */
  api.post("/api/contracts/:id/addendum", async (req, res) => {
    needHr(req.sess);
    const c = getContract(db, req.params.id);
    if (c.kind !== "contract" || c.status !== "locked") throw new HttpError(409, "not_locked", "An addendum is made to the current, locked contract");
    if (db.prepare("SELECT 1 FROM contracts WHERE parent_id=? AND kind='addendum' AND status IN ('draft','returned','signing')").get(c.id)) throw new HttpError(409, "exists", "An addendum is already in progress");
    const fields = JSON.parse(JSON.stringify(c.fields));
    const id = tx(db, () => {
      const r = db.prepare(`INSERT INTO contracts(candidate_id,employee_id,company,kind,parent_id,seq,draft_ref,status,contract_type,start_date,end_date,fields,translated,changes,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(c.candidate_id, c.employee_id, c.company, "addendum", c.id, c.seq, draftRef(), "draft", c.contract_type, c.start_date, c.end_date, JSON.stringify(fields), "{}", "[]", req.sess.user.id, nowIso(), nowIso());
      audit(db, req.sess.user.id, "contract.addendum", "contract", Number(r.lastInsertRowid), null, { to: c.id, number: c.number });
      return Number(r.lastInsertRowid);
    });
    send(req, res, 201, { contract: view(getContract(db, id)) });
  });

  api.get("/api/contracts", (req, res) => {
    needHr(req.sess);
    const st = req.query.get("status");
    const rows = db.prepare(`SELECT c.id, c.kind, c.number, c.draft_ref, c.status, c.step, c.contract_type, c.start_date, c.end_date, c.employee_id, c.candidate_id, c.created_at, c.updated_at, c.locked_at, c.mol_file_id,
        json_extract(c.fields,'$.person.name_ar') name_ar, json_extract(c.fields,'$.person.name_en') name_en, e.emp_no
      FROM contracts c LEFT JOIN employees e ON e.id=c.employee_id ${st ? "WHERE c.status=?" : ""} ORDER BY c.updated_at DESC LIMIT 500`).all(...(st ? [st] : []));
    send(req, res, 200, { items: rows.map((r) => ({ ...r, mol_pending: r.status === "locked" && r.kind === "contract" && !r.mol_file_id })) });
  });

  api.get("/api/contracts/:id", (req, res) => {
    const c = getContract(db, req.params.id);
    if (!isHr(req.sess)) { if (!mayView(req.sess, c)) throw forbidden(); return send(req, res, 200, { contract: { id: c.id, kind: c.kind, number: c.number, draft_ref: c.draft_ref, status: c.status, step: c.step, person: { name_ar: c.fields.person.name_ar, name_en: c.fields.person.name_en } } }); }
    let checks = null, values = null, keys = [];
    try {
      checks = checksOf(ctx, c);
      if (c.kind === "contract") { const t = template(ctx); keys = [...t.keys.keys()]; values = contractValues(c, context(ctx, c)); }
    } catch (e) { if (!(e instanceof HttpError)) throw e; checks = { error: e.code, message: e.message }; }
    const s = recSettings(db);
    send(req, res, 200, { contract: view(c), checks, values, template_keys: keys, bi: BI, jd_keys: JD_KEYS, steps: s.steps, companies: activeCompanies(db).map((x) => ({ key: x.key, name_ar: x.name_ar, name_en: x.name_en })),
      shifts: shiftDefs(db), auto_translate: s.translate.auto, unknown: keys.length ? unknownKeys(keys, values || {}) : [] });
  });

  /** Save the draft. A bilingual field filled on one side only is translated (when auto-translation is on) and marked for review. */
  api.put("/api/contracts/:id", async (req, res) => {
    needHr(req.sess);
    const c = getContract(db, req.params.id);
    editable(c);
    const b = await readJson(req);
    const f = c.fields, tr = { ...c.translated };
    if (b.person) {
      const p = b.person;
      for (const k of ["name_ar", "name_en", "mobile", "email", "nationality", "dob", "civil_id", "passport_no"]) if (k in p) f.person[k] = str(p[k], 160);
      if (f.person.dob && !isDate(f.person.dob)) throw bad("dob", "Check the date of birth");
    }
    if (b.terms) {
      const t = b.terms, T = f.terms;
      for (const k of ["probation_months", "notice_days", "annual_leave_days", "induction_days", "nonrenewal_notice_days"]) if (k in t) { const n = Number(t[k]); if (!(n >= 0 && n <= 365)) throw bad(k, "Check the number"); T[k] = n; }
      // Oman Labour Law: probation at most 3 months (Art. 37); notice, non-renewal notice and annual leave at least 30 days (Art. 38, 36, 78)
      if ("probation_months" in t && T.probation_months > 3) throw bad("probation_months", "Probation is at most 3 months (Labour Law, Art. 37)");
      for (const [k, art] of [["notice_days", 38], ["nonrenewal_notice_days", 36], ["annual_leave_days", 78]]) if (k in t && T[k] > 0 && T[k] < 30) throw bad(k, `At least 30 days (Labour Law, Art. ${art})`);
      for (const k of ["contract_date", "salary_effective_date", "service_from"]) if (k in t) { if (t[k] && !isDate(t[k])) throw bad(k, "Check the date"); T[k] = t[k] || null; }
      if ("department_id" in t) T.department_id = t.department_id ? Number(t.department_id) : null;
      if ("reports_to_id" in t) T.reports_to_id = t.reports_to_id ? Number(t.reports_to_id) : null;
      if ("shift" in t) T.shift = t.shift ? Number(t.shift) : null;
      if ("commission" in t) T.commission = !!t.commission;
      if ("salary_changed" in t) T.salary_changed = !!t.salary_changed;
      if (t.salary) { T.salary = T.salary || {}; for (const k of ["basic", "housing", "transport", "phone", "other"]) if (k in t.salary) { const n = Number(t.salary[k] || 0); if (!(n >= 0 && n < 1e6)) throw bad(`salary_${k}`, "Check the amount"); T.salary[k] = Math.round(n * 1000) / 1000; } }
      if ("job_id" in t && Number(t.job_id) !== Number(T.job_id)) {
        T.job_id = t.job_id ? Number(t.job_id) : null;
        const jd = T.job_id ? db.prepare("SELECT data, title_ar, title_en, active FROM job_descriptions WHERE id=?").get(T.job_id) : null;
        if (T.job_id && (!jd || !jd.active)) throw bad("job_id", "Choose the job title from the list");
        // the contract's job title is the one on the list (a signed contract keeps the title it was signed with)
        if (jd) f.text.job_title = { ar: jd.title_ar || "", en: jd.title_en || "" };
        if (jd) for (const [k, v] of Object.entries(parse(jd.data, {}))) if (JD_KEYS.includes(k) && (v.ar || v.en)) { f.text[k] = { ar: v.ar || "", en: v.en || "" }; if (v.auto) tr[k] = { side: v.auto, src: "jd", ok: false }; else delete tr[k]; }
      }
    }
    if (b.text) for (const [k, v] of Object.entries(b.text)) {
      if (!(k in BI) || !v || typeof v !== "object") continue;
      if (k === "job_title" && f.terms && f.terms.job_id) continue; // from the job titles list, not typed
      const was = f.text[k] || { ar: "", en: "" }, now = { ar: str(v.ar, 6000) || "", en: str(v.en, 6000) || "" };
      // HR changed a side the AI wrote: that side is now HR's own
      const t0 = tr[k];
      if (t0 && now[t0.side] !== was[t0.side]) delete tr[k];
      // HR changed the source side of an AI translation: the translation is redone
      if (t0 && tr[k] && now[t0.side === "ar" ? "en" : "ar"] !== was[t0.side === "ar" ? "en" : "ar"]) { now[t0.side] = ""; delete tr[k]; }
      f.text[k] = now;
    }
    if (b.extra) for (const [k, v] of Object.entries(b.extra)) if (/^[a-z0-9_]+$/.test(k)) f.extra[k] = v && typeof v === "object" ? { ar: str(v.ar, 2000) || "", en: str(v.en, 2000) || "" } : str(v, 2000) || "";
    const cols = {};
    if (b.contract_type) { if (!["unlimited", "fixed"].includes(b.contract_type)) throw bad("contract_type", "Unlimited or fixed"); cols.contract_type = b.contract_type; }
    for (const k of ["start_date", "end_date", "effective_date"]) if (k in b) { if (b[k] && !isDate(b[k])) throw bad(k, "Check the date"); cols[k] = b[k] || null; }
    if (b.company && b.company !== c.company) { if (!activeCompanies(db).some((x) => x.key === b.company)) throw bad("company", "Choose a company that is not archived"); cols.company = b.company; }
    const ct = cols.contract_type || c.contract_type, sd = "start_date" in cols ? cols.start_date : c.start_date, ed = "end_date" in cols ? cols.end_date : c.end_date;
    if (ct === "fixed" && sd && ed && ed <= sd) throw bad("end_date", "The end date must be after the start date");
    if (ct === "unlimited") cols.end_date = null;
    let changes = c.changes;
    if (Array.isArray(b.changes) && c.kind === "addendum") {
      const pair = (v) => ({ ar: str((v || {}).ar, 2000) || "", en: str((v || {}).en, 2000) || "" });
      changes = b.changes.slice(0, 30).map((x) => ({ label: pair(x.label), old: pair(x.old), new: pair(x.new) }));
    }
    // auto-translation of the sides left empty
    // HR's Translate button asks for named fields even when auto-translation is off: the result is marked the same way
    const auto = recSettings(db).translate.auto && b.translate !== false;
    const only = Array.isArray(b.translate_keys) ? new Set(b.translate_keys.map(String)) : null;
    const failed = [];
    if (auto || only) {
      const jobs = [];
      for (const [k, v] of Object.entries(f.text)) {
        if (!BI[k] || !BI[k].ai) continue;
        if (!auto && !only.has(k)) continue;
        const from = v.ar && !v.en ? "ar" : v.en && !v.ar ? "en" : null;
        if (!from) continue;
        const to = from === "ar" ? "en" : "ar";
        jobs.push(async () => {
          try { const r = await translateText(ctx, v[from], from, to); if (r.text) { f.text[k][to] = r.text; tr[k] = { side: to, src: r.source, ok: false }; } }
          catch (e) { failed.push({ key: k, error: e.code || "failed", message: e.message }); }
        });
      }
      for (let i = 0; i < jobs.length; i += 4) await Promise.all(jobs.slice(i, i + 4).map((j) => j()));
    }
    tx(db, () => {
      const fresh = getContract(db, c.id);
      editable(fresh);
      const set = Object.keys(cols);
      db.prepare(`UPDATE contracts SET fields=?, translated=?, changes=?, ${set.map((k) => `${k}=?`).join(", ")}${set.length ? "," : ""} updated_at=?, status=CASE WHEN status='returned' THEN 'draft' ELSE status END WHERE id=?`)
        .run(JSON.stringify(f), JSON.stringify(tr), changes ? JSON.stringify(changes) : null, ...set.map((k) => cols[k]), nowIso(), c.id);
      audit(db, req.sess.user.id, "contract.update", "contract", c.id, null, { fields: [...Object.keys(b.text || {}), ...Object.keys(b.terms || {}), ...set], translated: Object.keys(tr).filter((k) => !c.translated[k]) });
    });
    const out = getContract(db, c.id);
    let checks = null; try { checks = checksOf(ctx, out); } catch {}
    send(req, res, 200, { contract: view(out), checks, translate_failed: failed });
  });

  /** HR confirms auto-translated fields (they're remembered for next time). */
  api.post("/api/contracts/:id/confirm", async (req, res) => {
    needHr(req.sess);
    const c = getContract(db, req.params.id);
    editable(c);
    const b = await readJson(req), keys = Array.isArray(b.keys) ? b.keys : Object.keys(c.translated);
    const tr = { ...c.translated };
    tx(db, () => {
      for (const k of keys) {
        if (!tr[k]) continue;
        const v = c.fields.text[k] || {}, to = tr[k].side, from = to === "ar" ? "en" : "ar";
        if (!v[to] || !v[from]) continue;
        tr[k] = { ...tr[k], ok: true, by: req.sess.user.id, at: nowIso() };
        rememberTranslation(db, from, v[from], v[to], req.sess.user.id);
      }
      db.prepare("UPDATE contracts SET translated=?, updated_at=? WHERE id=?").run(JSON.stringify(tr), nowIso(), c.id);
      audit(db, req.sess.user.id, "contract.translation_confirm", "contract", c.id, null, { keys });
    });
    send(req, res, 200, { contract: view(getContract(db, c.id)), checks: checksOf(ctx, getContract(db, c.id)) });
  });

  api.get("/api/contracts/:id/preview.pdf", async (req, res) => {
    needHr(req.sess);
    const c = getContract(db, req.params.id);
    const pdf = await renderPdf(ctx, c, c.status === "draft" || c.status === "returned" ? "preview" : "sign");
    sendRaw(req, res, 200, pdf, "application/pdf", { "Content-Disposition": `inline; filename="${c.draft_ref}.pdf"` });
  });

  // ---------- sending for signing ----------
  const issueLink = (c, by) => {
    const token = crypto.randomBytes(32).toString("base64url"), at = nowIso(), expires = new Date(Date.now() + LINK_DAYS * 864e5).toISOString();
    db.prepare("UPDATE contract_sign_tokens SET revoked_at=? WHERE contract_id=? AND used_at IS NULL AND revoked_at IS NULL").run(at, c.id);
    const id = Number(db.prepare("INSERT INTO contract_sign_tokens(contract_id,token_hash,created_by,created_at,expires_at) VALUES(?,?,?,?,?)").run(c.id, hashOf(token), by, at, expires).lastInsertRowid);
    audit(db, by, "contract.sign_link", "contract", c.id, null, { token_id: id, expires_at: expires }); // never the token
    return { token, expires };
  };
  const deliverLink = async (req, c, token, force = null) => {
    const p = c.fields.person || {}, m = recSettings(db).messages, link = `${origin(ctx, req)}/#/sign/${token}`, L = personLang(db, c);
    const vars = { name: p.name_ar || p.name_en || "", link };
    const ar = messageText(m.sign_ar, vars), en = messageText(m.sign_en, { ...vars, name: p.name_en || p.name_ar || "" }), text = `${ar}\n\n${en}`;
    const co = (companyFor(db, c).values || {}).company_name || {};
    // WhatsApp and/or e-mail as chosen for "contract", in the person's language; the contract-review template's URL
    // button carries the signing token (the part after #/sign/)
    const out = await deliver(ctx, { type: "contract", lang: L, name: L === "en" ? p.name_en || p.name_ar : p.name_ar || p.name_en, phone: p.mobile, email: p.email, ref: `contract:${c.id}`, by: req.sess ? req.sess.user.id : null, force,
      wa: () => waSendPurpose(ctx, "contract", { to: p.mobile, lang: L, noGeneral: true, values: { name: { ar: p.name_ar || p.name_en || "", en: p.name_en || p.name_ar || "" }, ref: `${c.draft_ref}`, company: co, link, token },
        fallback: ["عقد العمل جاهز للتوقيع · Your contract is ready to sign", `${c.draft_ref}`, link] }),
      mail: { title: L === "en" ? "Your contract is ready to sign" : "عقد العمل جاهز للتوقيع", text: L === "en" ? en : ar, button: { url: link, label: L === "en" ? "Review and sign" : "مراجعة العقد وتوقيعه" } } });
    return { link, via: out.via, wa_url: waMeUrl(p.mobile, L === "en" ? en : ar), message: text, lang: L, ...emailState(ctx, p.email),
      whatsapp_error: out.whatsapp && !out.whatsapp.ok ? out.whatsapp.error : null, email_error: out.email && !out.email.ok ? out.email.error : null };
  };
  api.post("/api/contracts/:id/send", async (req, res) => {
    needHr(req.sess);
    const c = getContract(db, req.params.id);
    editable(c);
    const checks = checksOf(ctx, c);
    if (!checks.ok) throw Object.assign(new HttpError(400, "not_ready", checks.unconfirmed.length ? "Some auto-translated fields aren't confirmed yet" : "Some fields are empty"), { extra: { checks } });
    const st = recSettings(db).steps, sig = companySnapshot(db, c.company);
    if (st.ceo_sign && !userOfEmp(db, sig.ceo)) throw new HttpError(409, "no_ceo", "Choose the CEO who signs (Settings › Recruitment), with a portal login");
    if (st.chairman_sign && !userOfEmp(db, sig.chairman)) throw new HttpError(409, "no_chairman", "Choose the Chairman who signs (Settings › Recruitment), with a portal login");
    if (!(c.fields.person || {}).mobile) throw bad("mobile", "The candidate's mobile is needed for the signing code");
    if (c.candidate_id && c.kind === "contract" && !c.parent_id) { const cand = getCandidate(db, c.candidate_id); if (cand.status !== "offer") throw new HttpError(409, "not_approved", "The hiring isn't approved"); }
    const { token, expires } = tx(db, () => {
      db.prepare("DELETE FROM contract_signatures WHERE contract_id=?").run(c.id);
      db.prepare("UPDATE contracts SET status='signing', step='candidate', returned_note=NULL, reminded_on=NULL, updated_at=? WHERE id=?").run(nowIso(), c.id);
      // the contract date: the day it is sent, unless HR set one
      // the company's details and signatories as they are now: the contract keeps them from here on
      const f = c.fields; if (!f.terms.contract_date) f.terms.contract_date = ctx.today();
      f.company = companySnapshot(db, c.company);
      db.prepare("UPDATE contracts SET fields=? WHERE id=?").run(JSON.stringify(f), c.id);
      audit(db, req.sess.user.id, "contract.send", "contract", c.id, null, { draft_ref: c.draft_ref });
      return issueLink(c, req.sess.user.id);
    });
    const d = await deliverLink(req, c, token);
    send(req, res, 200, { ok: true, ...d, token, expires_at: expires });
  });
  api.post("/api/contracts/:id/link", async (req, res) => {
    needHr(req.sess);
    const c = getContract(db, req.params.id);
    if (c.status !== "signing" || c.step !== "candidate") throw new HttpError(409, "not_waiting", "The contract isn't waiting for the candidate");
    const { token, expires } = tx(db, () => issueLink(c, req.sess.user.id));
    send(req, res, 200, { ok: true, ...(await deliverLink(req, c, token)), token, expires_at: expires });
  });
  /** "Send by e-mail": the signing link HR has on screen, to the candidate's e-mail only (the same open link). */
  api.post("/api/contracts/:id/link/email", async (req, res) => {
    needHr(req.sess);
    const c = getContract(db, req.params.id), b = await readJson(req), r = liveToken(db, b.token);
    if (!r || r.c.id !== c.id) throw new HttpError(410, "link_invalid", "This link is no longer valid — create a new one");
    const st = emailState(ctx, (c.fields.person || {}).email);
    if (!st.email_ok) throw st.email_why === "no_email" ? bad("email", "No e-mail address for this person") : new HttpError(409, "no_mail", "The HR mailbox isn't connected (Settings › WhatsApp & E-mail)");
    const d = await deliverLink(req, c, b.token, "email");
    audit(db, req.sess.user.id, "contract.link_email", "contract", c.id, null, { ok: d.via === "email" });
    if (d.via !== "email") throw new HttpError(502, "send_failed", `Could not send: ${d.email_error || "e-mail failed"}`);
    send(req, res, 200, { ok: true, via: "email", email: st.email });
  });
  /** HR gives the code by phone when it can't be sent: a new code, shown once, logged. */
  api.post("/api/contracts/:id/otp/reveal", (req, res) => {
    needHr(req.sess);
    const c = getContract(db, req.params.id);
    const t = db.prepare("SELECT * FROM contract_sign_tokens WHERE contract_id=? AND used_at IS NULL AND revoked_at IS NULL ORDER BY id DESC LIMIT 1").get(c.id);
    if (c.status !== "signing" || c.step !== "candidate" || !t) throw new HttpError(409, "not_waiting", "No signing link is open");
    const code = newOtp();
    tx(db, () => {
      db.prepare("UPDATE contract_sign_tokens SET otp_hash=?, otp_sent_at=?, otp_channel='hr', otp_tries=0 WHERE id=?").run(hashOf(`${t.id}:${code}`), nowIso(), t.id);
      audit(db, req.sess.user.id, "contract.otp_reveal", "contract", c.id, null, { token_id: t.id }); // never the code
    });
    send(req, res, 200, { code, valid_minutes: OTP_MINUTES });
  });
  /** HR takes the contract back from signing (to correct it). */
  api.post("/api/contracts/:id/recall", async (req, res) => {
    needHr(req.sess);
    const c = getContract(db, req.params.id);
    if (c.status !== "signing") throw new HttpError(409, "not_signing", "The contract isn't out for signing");
    const note = str((await readJson(req)).note, 500) || "HR";
    returnContract(c, null, note, req.sess.user.id);
    send(req, res, 200, { ok: true });
  });
  const returnContract = (c, role, note, by) => {
    tx(db, () => {
      for (const s of db.prepare("SELECT image_file_id FROM contract_signatures WHERE contract_id=?").all(c.id)) if (s.image_file_id) removeRecFile(ctx, s.image_file_id);
      db.prepare("DELETE FROM contract_signatures WHERE contract_id=?").run(c.id);
      db.prepare("UPDATE contract_sign_tokens SET revoked_at=? WHERE contract_id=? AND used_at IS NULL AND revoked_at IS NULL").run(nowIso(), c.id);
      const f = { ...c.fields }; delete f.company; // back to a draft: it follows Settings › Companies again
      db.prepare("UPDATE contracts SET fields=? WHERE id=?").run(JSON.stringify(f), c.id);
      db.prepare("UPDATE contracts SET status='returned', step=NULL, returned_note=?, updated_at=? WHERE id=?").run(`${role ? role + ": " : ""}${note}`, nowIso(), c.id);
      if (c.candidate_id && c.kind === "contract" && !c.parent_id) db.prepare("UPDATE rec_candidates SET status='offer', updated_at=? WHERE id=? AND status='signed'").run(nowIso(), c.candidate_id);
      audit(db, by, "contract.return", "contract", c.id, null, { role, note });
    });
    notify(ctx, hrTeam(db), { title_ar: "أُعيد العقد مع ملاحظة", title_en: "The contract was returned with a note", body_ar: `${c.draft_ref} — ${note}`, body_en: `${c.draft_ref} — ${note}`, link: `#/contract/${c.id}` });
  };

  // ---------- the candidate signs (no login: the link and the code) ----------
  const tries = new Map();
  const limit = (req, max = 40) => {
    const ip = ipOf(req), now = Date.now();
    if (tries.size > 5000) for (const [k, v] of tries) if (v.until < now) tries.delete(k);
    const f = tries.get(ip) && tries.get(ip).until > now ? tries.get(ip) : { n: 0, until: now + 10 * 60e3 };
    f.n++; tries.set(ip, f);
    if (f.n > max) throw new HttpError(429, "locked", "Too many attempts. Try again in 10 minutes.");
  };
  const invalid = () => new HttpError(410, "link_invalid", "This link is no longer valid. Ask HR for a new one.");
  const verified = (t) => t.otp_verified_at && Date.parse(t.otp_verified_at) > Date.now() - VERIFIED_MINUTES * 60e3;
  const signInfo = (c, t) => {
    const co = companyFor(db, c).values, p = c.fields.person || {};
    const m = String(p.mobile || "").replace(/\D/g, "");
    return { name_ar: p.name_ar, name_en: p.name_en, ref: c.draft_ref, kind: c.kind, company_ar: co.company_name.ar, company_en: co.company_name.en, verified: !!verified(t),
      mobile_hint: m ? `•••• ${m.slice(-3)}` : "", otp_sent_at: t.otp_sent_at, channel: t.otp_channel, expires_at: t.expires_at,
      // "Send the code by e-mail": a hidden address (a•••@example.com) and whether it can go now
      email_hint: okEmail(p.email) ? String(p.email).trim().replace(/^(.)[^@]*(@.*)$/, "$1•••$2") : "", email_ok: emailState(ctx, p.email).email_ok };
  };
  api.post("/api/sign/check", async (req, res) => {
    limit(req);
    const r = liveToken(db, (await readJson(req)).token);
    if (!r) throw invalid();
    send(req, res, 200, signInfo(r.c, r.t));
  });
  api.post("/api/sign/otp", async (req, res) => {
    limit(req, 20);
    const b = await readJson(req), r = liveToken(db, b.token), byMail = b.channel === "email";
    if (!r) throw invalid();
    if (byMail && !emailState(ctx, (r.c.fields.person || {}).email).email_ok) throw new HttpError(409, "no_email", "The code can't be sent by e-mail — ask HR");
    if (r.t.otp_sent_at && Date.parse(r.t.otp_sent_at) > Date.now() - OTP_RESEND_S * 1000 && r.t.otp_channel !== "hr") throw new HttpError(429, "wait", `Wait a minute before asking for a new code`);
    const code = newOtp();
    const channel = await sendOtp(ctx, r.c, code, byMail ? "email" : null);
    db.prepare("UPDATE contract_sign_tokens SET otp_hash=?, otp_sent_at=?, otp_channel=?, otp_tries=0 WHERE id=?").run(channel === "none" ? null : hashOf(`${r.t.id}:${code}`), nowIso(), channel, r.t.id);
    audit(db, null, "contract.otp_sent", "contract", r.c.id, null, { channel, ip: ipOf(req) });
    if (channel === "none") notify(ctx, hrTeam(db), { title_ar: "المرشح يطلب رمز التوقيع", title_en: "The candidate needs the signing code", body_ar: `${r.c.draft_ref} — لا واتساب ولا بريد: أعطه الرمز من صفحة العقد`, body_en: `${r.c.draft_ref} — no WhatsApp or e-mail: give the code from the contract page`, link: `#/contract/${r.c.id}` });
    send(req, res, 200, { channel, ...signInfo(r.c, db.prepare("SELECT * FROM contract_sign_tokens WHERE id=?").get(r.t.id)) });
  });
  api.post("/api/sign/verify", async (req, res) => {
    limit(req);
    const b = await readJson(req), r = liveToken(db, b.token);
    if (!r) throw invalid();
    const t = r.t;
    if (!t.otp_hash || !t.otp_sent_at || Date.parse(t.otp_sent_at) < Date.now() - OTP_MINUTES * 60e3) throw new HttpError(410, "otp_expired", "The code has expired — ask for a new one");
    if (t.otp_tries >= OTP_TRIES) throw new HttpError(429, "otp_locked", "Too many wrong codes — ask for a new one");
    const ok = crypto.timingSafeEqual(Buffer.from(hashOf(`${t.id}:${String(b.code || "").replace(/\D/g, "")}`)), Buffer.from(t.otp_hash));
    if (!ok) { db.prepare("UPDATE contract_sign_tokens SET otp_tries=otp_tries+1 WHERE id=?").run(t.id); throw new HttpError(400, "otp_wrong", "The code is not right"); }
    db.prepare("UPDATE contract_sign_tokens SET otp_verified_at=?, otp_hash=NULL WHERE id=?").run(nowIso(), t.id);
    audit(db, null, "contract.otp_verified", "contract", r.c.id, null, { ip: ipOf(req), channel: t.otp_channel });
    send(req, res, 200, signInfo(r.c, db.prepare("SELECT * FROM contract_sign_tokens WHERE id=?").get(t.id)));
  });
  const signerToken = (token) => { const r = liveToken(db, token); if (!r) throw invalid(); if (!verified(r.t)) throw new HttpError(401, "otp_needed", "Enter the code sent to your phone first"); return r; };
  api.get("/api/sign/pdf", async (req, res) => {
    limit(req, 60);
    const r = signerToken(req.query.get("token"));
    sendRaw(req, res, 200, await renderPdf(ctx, r.c, "sign"), "application/pdf", { "Content-Disposition": `inline; filename="${r.c.draft_ref}.pdf"`, "Cache-Control": "private, no-store" });
  });
  api.post("/api/sign/submit", async (req, res) => {
    limit(req);
    const b = await readJson(req, 1024 * 1024), r = signerToken(b.token);
    if (b.agree !== true) throw bad("agree", "Tick that you have read and agree to the contract");
    const used = db.prepare("UPDATE contract_sign_tokens SET used_at=? WHERE id=? AND used_at IS NULL").run(nowIso(), r.t.id);
    if (!used.changes) throw invalid();
    const f = signatureFile(ctx, r.c, b.signature, null);
    const p = r.c.fields.person || {};
    const out = await recordSignature(ctx, req, r.c, "candidate", { fileId: f.id, name: [p.name_ar, p.name_en].filter(Boolean).join(" · "), method: "otp_link" });
    send(req, res, 200, { ok: true, ...out });
  });
  api.post("/api/sign/return", async (req, res) => {
    limit(req);
    const b = await readJson(req), r = signerToken(b.token), note = str(b.note, 1000);
    if (!note) throw bad("note", "Write what should be changed");
    returnContract(r.c, "candidate", note, null);
    send(req, res, 200, { ok: true });
  });

  // ---------- the CEO and the Chairman sign in the portal ----------
  const signerFor = (sess, c) => {
    const sig = contractSigners(db, c);
    if (c.status !== "signing" || !["ceo", "chairman"].includes(c.step)) throw new HttpError(409, "not_waiting", "This contract isn't waiting for your signature");
    if (me(sess) !== (c.step === "ceo" ? sig.ceo : sig.chairman)) throw new HttpError(403, "forbidden", "It is not your turn to sign this contract");
    return c.step;
  };
  api.get("/api/contracts/:id/sign-view", (req, res) => {
    const c = getContract(db, req.params.id), role = signerFor(req.sess, c), p = c.fields.person || {};
    const sal = salaryOf(c.fields.terms);
    send(req, res, 200, { contract: { id: c.id, kind: c.kind, draft_ref: c.draft_ref, contract_type: c.contract_type, start_date: c.start_date, end_date: c.end_date, total: sal.total,
      job_title: (c.fields.text || {}).job_title || null, name_ar: p.name_ar, name_en: p.name_en }, role, signatures: Object.values(signaturesOf(db, c.id)).map((s) => ({ role: s.role, name: s.name, at: s.at })) });
  });
  api.get("/api/contracts/:id/sign.pdf", async (req, res) => {
    const c = getContract(db, req.params.id);
    signerFor(req.sess, c);
    sendRaw(req, res, 200, await renderPdf(ctx, c, "sign"), "application/pdf", { "Content-Disposition": `inline; filename="${c.draft_ref}.pdf"` });
  });
  api.post("/api/contracts/:id/sign", async (req, res) => {
    const c = getContract(db, req.params.id), role = signerFor(req.sess, c);
    const b = await readJson(req, 1024 * 1024);
    if (b.agree !== true) throw bad("agree", "Confirm that you approve and sign the contract");
    const f = signatureFile(ctx, c, b.signature, req.sess.user.id);
    const e = req.sess.employee;
    const out = await recordSignature(ctx, req, c, role, { fileId: f.id, employeeId: e.id, name: [e.name_ar, e.name_en].filter(Boolean).join(" · "), method: "portal" });
    send(req, res, 200, { ok: true, ...out });
  });
  api.post("/api/contracts/:id/return", async (req, res) => {
    const c = getContract(db, req.params.id), role = signerFor(req.sess, c);
    const note = str((await readJson(req)).note, 1000);
    if (!note) throw bad("note", "Write what should be changed");
    returnContract(c, role, note, req.sess.user.id);
    send(req, res, 200, { ok: true });
  });
  /** HR retries locking after an error (e.g. the PDF engine was down). */
  api.post("/api/contracts/:id/finish", async (req, res) => {
    needHr(req.sess);
    const c = getContract(db, req.params.id);
    if (c.status !== "signing" || !["lock_failed", "lock"].includes(c.step)) throw new HttpError(409, "not_ready", "Not all signatures are in");
    const done = await finalize(ctx, c.id, { by: req.sess.user.id, base: origin(ctx, req) });
    send(req, res, 200, { contract: view(done) });
  });

  // ---------- paper: print, sign and stamp by hand, upload the scan ----------
  api.get("/api/contracts/:id/print.pdf", async (req, res) => {
    needHr(req.sess);
    const c = getContract(db, req.params.id);
    editable(c);
    const checks = checksOf(ctx, c);
    if (!checks.ok) throw Object.assign(new HttpError(400, "not_ready", "Complete and confirm the fields first"), { extra: { checks } });
    // the printed copy carries its Nama QR already (the token is kept: the scan is the locked file)
    const token = crypto.randomBytes(24).toString("base64url");
    const f = c.fields; f.company = companySnapshot(db, c.company); if (!f.terms.contract_date) f.terms.contract_date = ctx.today();
    db.prepare("UPDATE contracts SET verify_hash=?, paper=1, fields=? WHERE id=?").run(hashOf(token), JSON.stringify(f), c.id);
    audit(db, req.sess.user.id, "contract.print", "contract", c.id, null, {});
    const pdf = await renderPdf(ctx, getContract(db, c.id), "paper", { qrNama: await qrPng(`${origin(ctx, req)}/v/${token}`) });
    sendRaw(req, res, 200, pdf, "application/pdf", { "Content-Disposition": `inline; filename="${c.draft_ref}-print.pdf"` });
  });
  api.post("/api/contracts/:id/paper", async (req, res) => {
    needHr(req.sess);
    const c = getContract(db, req.params.id);
    if (!["draft", "returned", "signing"].includes(c.status)) throw new HttpError(409, "not_editable", "This contract is already locked");
    if (!c.paper || !c.verify_hash) throw new HttpError(409, "not_printed", "Print the contract from here first (its QR code identifies it)");
    if (req.query.get("verified") !== "1") throw bad("verified", "Confirm that you checked every signature and the stamp on the scan");
    const mime = String(req.headers["content-type"] || "").split(";")[0].trim();
    if (mime !== "application/pdf") throw new HttpError(415, "unsupported_type", "Upload the scan as one PDF");
    const buf = await readBody(req, 20 * 1024 * 1024);
    if (buf.slice(0, 4).toString() !== "%PDF") throw new HttpError(415, "unsupported_type", "Not a PDF");
    if (c.candidate_id && c.kind === "contract" && !c.parent_id && getCandidate(db, c.candidate_id).status !== "offer" && getCandidate(db, c.candidate_id).status !== "signed") throw new HttpError(409, "not_approved", "The hiring isn't approved");
    const f = storeRecFile(ctx, { buf, mime, name: `${c.draft_ref}-scan.pdf`, kind: "scan", candidateId: c.candidate_id, contractId: c.id, by: req.sess.user.id });
    tx(db, () => {
      db.prepare("DELETE FROM contract_signatures WHERE contract_id=?").run(c.id);
      const sig = contractSigners(db, c), st = recSettings(db).steps;
      for (const role of ["candidate", ...(st.ceo_sign ? ["ceo"] : []), ...(st.chairman_sign ? ["chairman"] : [])])
        db.prepare("INSERT INTO contract_signatures(contract_id,role,employee_id,name,at,ip,ua,method) VALUES(?,?,?,?,?,?,?,?)").run(c.id, role, role === "ceo" ? sig.ceo : role === "chairman" ? sig.chairman : null, null, nowIso(), ipOf(req), "paper (verified by HR)", "paper");
      db.prepare("UPDATE contract_sign_tokens SET revoked_at=? WHERE contract_id=? AND used_at IS NULL AND revoked_at IS NULL").run(nowIso(), c.id);
      audit(db, req.sess.user.id, "contract.paper_verified", "contract", c.id, null, { file: f.id, sha256: f.sha256 });
    });
    const done = await finalize(ctx, c.id, { by: req.sess.user.id, base: origin(ctx, req), paperFileId: f.id });
    send(req, res, 200, { contract: view(done) });
  });

  // ---------- the files (the signed PDF, the re-issued copy, the scan, the MoL contract) ----------
  api.get("/api/contracts/:id/file", (req, res) => {
    const c = getContract(db, req.params.id);
    if (!mayView(req.sess, c)) throw forbidden();
    const which = req.query.get("which") || "current";
    const id = which === "signed" ? c.signed_file_id : which === "mol" ? c.mol_file_id : c.reissued_file_id || c.signed_file_id;
    if (which === "mol" && !(isHr(req.sess) || isPro(req.sess) || me(req.sess) === c.employee_id)) throw forbidden();
    const buf = id ? readRecFile(ctx, id) : null;
    if (!buf) throw new HttpError(404, "not_found", "No file yet");
    audit(db, req.sess.user.id, "contract.view", "contract", c.id, null, { which });
    sendRaw(req, res, 200, buf, "application/pdf", { "Content-Disposition": `inline; filename="${c.number || c.draft_ref}${which === "mol" ? "-mol" : ""}.pdf"`, "Cache-Control": "private, no-store" });
  });

  // ---------- the MoL contract ----------
  const needMol = (sess) => { if (!isHr(sess) && !isPro(sess)) throw forbidden(); };
  api.post("/api/contracts/:id/mol", async (req, res) => {
    needMol(req.sess);
    const c = getContract(db, req.params.id);
    if (c.status !== "locked" || c.kind !== "contract") throw new HttpError(409, "not_locked", "The MoL contract is linked to a locked contract");
    const mime = String(req.headers["content-type"] || "").split(";")[0].trim();
    if (mime !== "application/pdf") throw new HttpError(415, "unsupported_type", "Upload the MoL contract as a PDF");
    const buf = await readBody(req, 15 * 1024 * 1024);
    if (buf.slice(0, 4).toString() !== "%PDF") throw new HttpError(415, "unsupported_type", "Not a PDF");
    const text = (await pdfText(buf, 4)) || "";
    const read = parseMolContract(text);
    const qr = await decodeQr(buf, "application/pdf");
    const f = storeRecFile(ctx, { buf, mime, name: `${c.number}-mol.pdf`, kind: "mol", candidateId: c.candidate_id, contractId: c.id, by: req.sess.user.id });
    tx(db, () => {
      db.prepare("UPDATE contracts SET mol_file_id=?, mol_qr=?, mol_data=?, updated_at=? WHERE id=?").run(f.id, qr, JSON.stringify({ read, linked: false }), nowIso(), c.id);
      audit(db, req.sess.user.id, "contract.mol_upload", "contract", c.id, null, { file: f.id, read: Object.keys(read), qr: !!qr });
    });
    send(req, res, 201, { read, qr, mismatches: molMismatches(c, read) });
  });
  /** Link: HR / the PRO confirm the numbers (corrected if needed); the re-issued copy gets them and the same MoL QR. */
  api.put("/api/contracts/:id/mol", async (req, res) => {
    needMol(req.sess);
    const c = getContract(db, req.params.id);
    if (c.status !== "locked" || !c.mol_file_id) throw new HttpError(409, "no_mol", "Upload the MoL contract first");
    const b = await readJson(req), omani = isOmani((c.fields.person || {}).nationality);
    const v = { contract_no: str(b.contract_no, 30), work_permit_no: omani ? null : str(b.work_permit_no, 30), work_licence_no: omani ? null : str(b.work_licence_no, 30),
      work_permit_expiry: omani ? null : b.work_permit_expiry || null, work_licence_expiry: omani ? null : b.work_licence_expiry || null,
      profession: str(b.profession, 120), salary: b.salary ? Number(b.salary) : null, start_date: b.start_date || null, end_date: b.end_date || null };
    if (!v.contract_no) throw bad("contract_no", "Enter the MoL contract number");
    if (!omani && !v.work_permit_no) throw bad("work_permit_no", "Enter the work permit number");
    for (const k of ["work_permit_expiry", "work_licence_expiry", "start_date", "end_date"]) if (v[k] && !isDate(v[k])) throw bad(k, "Check the date");
    const mismatches = molMismatches(c, v);
    if (mismatches.length && b.accept_mismatch !== true) throw Object.assign(new HttpError(409, "mismatch", "The MoL contract differs from ours"), { extra: { mismatches } });
    const company = companyFor(db, c);
    // the re-issued copy: the same contract, signatures, stamp and Nama QR, plus the MoL numbers and QR
    const pending = { ...c, mol_data: { ...v, linked: true } };
    const qrMol = c.mol_qr ? await qrPng(c.mol_qr) : null;
    let pdf = null;
    if (!c.paper) {
      // only the token's hash is kept, so the re-issued copy gets a QR of its own; both copies verify (each against its own SHA-256)
      const t2 = crypto.randomBytes(24).toString("base64url");
      pdf = await renderPdf(ctx, pending, "final", { number: c.number, qrNama: await qrPng(`${origin(ctx, req)}/v/${t2}`), qrMol, stampFileId: c.stamp_file_id || company.stamp_file_id || null });
      pending.reissue_hash = hashOf(t2);
    }
    tx(db, () => {
      let fileId = null, sha = null;
      if (pdf) { const f = storeRecFile(ctx, { buf: pdf, mime: "application/pdf", name: `${c.number}-mol-linked.pdf`, kind: "reissued_pdf", candidateId: c.candidate_id, contractId: c.id, by: req.sess.user.id }); fileId = f.id; sha = f.sha256; }
      db.prepare("UPDATE contracts SET mol_data=?, reissued_file_id=?, reissued_sha=?, updated_at=? WHERE id=?").run(JSON.stringify({ ...v, read: (c.mol_data || {}).read || {}, linked: true, mismatches, reissue_hash: pending.reissue_hash || null }), fileId, sha, nowIso(), c.id);
      // the profile: the work permit and work licence (with their expiry) for the PRO's tracker
      const sets = { work_permit_no: v.work_permit_no, work_permit_expiry: v.work_permit_expiry, work_licence_no: v.work_licence_no, work_licence_expiry: v.work_licence_expiry };
      const cols = Object.keys(sets).filter((k) => sets[k]);
      if (cols.length && c.employee_id) db.prepare(`UPDATE employees SET ${cols.map((k) => `${k}=?`).join(",")}, updated_at=? WHERE id=?`).run(...cols.map((k) => sets[k]), nowIso(), c.employee_id);
      audit(db, req.sess.user.id, "contract.mol_link", "contract", c.id, null, { ...v, mismatches: mismatches.map((m) => m.field), reissued: fileId });
    });
    send(req, res, 200, { contract: view(getContract(db, c.id)), mismatches });
  });

  // ---------- the employee's contracts and salary (profile tab) ----------
  const seesSalary = (sess, empId) => ["hr", "admin", "accounts"].includes(sess.user.role) || me(sess) === Number(empId);
  api.get("/api/employees/:id/contracts", (req, res) => {
    const emp = getEmployee(db, req.params.id);
    if (!emp) throw new HttpError(404, "not_found", "Employee not found");
    if (!seesSalary(req.sess, emp.id) && !isPro(req.sess)) throw forbidden();
    const rows = db.prepare("SELECT id, kind, parent_id, seq, number, draft_ref, status, step, contract_type, start_date, end_date, effective_date, locked_at, mol_file_id, mol_data, reissued_file_id, signed_file_id, paper FROM contracts WHERE employee_id=? AND status<>'void' ORDER BY id")
      .all(emp.id).map((c) => ({ ...c, mol_data: c.mol_data ? (({ contract_no, work_permit_no, work_licence_no, linked, mismatches }) => ({ contract_no, work_permit_no, work_licence_no, linked, mismatches }))(parse(c.mol_data, {})) : null,
        mol_pending: c.status === "locked" && c.kind === "contract" && !c.mol_file_id }));
    const cand = db.prepare("SELECT id FROM rec_candidates WHERE employee_id=?").get(emp.id);
    send(req, res, 200, { items: seesSalary(req.sess, emp.id) ? rows : rows.map(({ id, kind, number, status, mol_pending, mol_data, locked_at }) => ({ id, kind, number, status, mol_pending, mol_data, locked_at })),
      candidate_id: isHr(req.sess) && cand ? cand.id : null, can_salary: seesSalary(req.sess, emp.id), can_mol: isHr(req.sess) || isPro(req.sess), can_mol_file: isHr(req.sess) || isPro(req.sess) || (req.sess.employee && req.sess.employee.id === emp.id), can_edit: isHr(req.sess) });
  });
  api.get("/api/employees/:id/salary", (req, res) => {
    const emp = getEmployee(db, req.params.id);
    if (!emp) throw new HttpError(404, "not_found", "Employee not found");
    if (!seesSalary(req.sess, emp.id)) throw new HttpError(403, "forbidden", "Salaries are seen by HR, Admin, Accounts and the employee only");
    const rows = db.prepare("SELECT id, contract_id, basic, housing, transport, phone, other, other_name_ar, other_name_en, total, effective_date, created_at FROM salaries WHERE employee_id=? ORDER BY effective_date DESC, id DESC").all(emp.id);
    audit(db, req.sess.user.id, "salary.view", "employee", emp.id, null, { rows: rows.length });
    send(req, res, 200, { current: rows[0] || null, history: rows });
  });

  // ---------- the verify page (public): valid · replaced · not valid ----------
  const vtries = new Map();
  const vlimit = (req) => {
    const ip = ipOf(req), now = Date.now();
    if (vtries.size > 5000) for (const [k, v] of vtries) if (v.until < now) vtries.delete(k);
    const f = vtries.get(ip) && vtries.get(ip).until > now ? vtries.get(ip) : { n: 0, until: now + 10 * 60e3 };
    f.n++; vtries.set(ip, f);
    return f.n <= 60;
  };
  const verifyState = (token) => {
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,80}$/.test(token)) return { state: "invalid" };
    const h = hashOf(token);
    const c = db.prepare("SELECT * FROM contracts WHERE verify_hash=? OR json_extract(mol_data,'$.reissue_hash')=?").get(h, h);
    if (!c || !["locked", "replaced"].includes(c.status)) return { state: "invalid" };
    const reissue = (parse(c.mol_data, {}) || {}).reissue_hash === h;
    const fileId = reissue ? c.reissued_file_id : c.signed_file_id, want = reissue ? c.reissued_sha : c.signed_sha;
    const buf = fileId ? readRecFile(ctx, fileId) : null;
    if (!buf || sha256(buf) !== want) return { state: "invalid", contract: c, altered: true };
    return { state: c.status === "replaced" ? "replaced" : "valid", contract: c, sha: want, other_sha: reissue ? c.signed_sha : c.reissued_sha };
  };
  ctx.verifyPage = (req, res, token) => {
    if (!vlimit(req)) return sendRaw(req, res, 429, Buffer.from("Too many requests"), "text/plain; charset=utf-8");
    const r = verifyState(token);
    if (r.contract) audit(db, null, "contract.verify", "contract", r.contract.id, null, { state: r.state, ip: ipOf(req) });
    sendRaw(req, res, 200, Buffer.from(verifyHtml(db, r, token)), "text/html; charset=utf-8", { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
  };
  api.post("/api/verify/hash", async (req, res) => {
    if (!vlimit(req)) throw new HttpError(429, "locked", "Too many requests");
    const b = await readJson(req), r = verifyState(b.token);
    const given = String(b.sha256 || "").toLowerCase();
    send(req, res, 200, { state: r.state, match: r.state !== "invalid" && /^[0-9a-f]{64}$/.test(given) && (given === r.sha || given === r.other_sha) });
  });

  // ---------- the menu: the Contracts list's people (signers) ----------
  api.get("/api/contracts-to-sign", (req, res) => {
    const rows = waitingFor(db, me(req.sess)).map((c) => { const p = parse(c.fields, {}).person || {}; return { id: c.id, kind: c.kind, draft_ref: c.draft_ref, step: c.step, updated_at: c.updated_at, name_ar: p.name_ar, name_en: p.name_en }; });
    send(req, res, 200, { items: rows });
  });
}

/** The public verify page: Arabic and English, no salary, IDs or terms. */
function verifyHtml(db, r, token) {
  const c = r.contract, p = c ? parse(c.fields, {}).person || {} : {};
  const cv = c ? companyFor(db, { ...c, fields: parse(c.fields, {}) }).values : null, co = cv ? { name_ar: cv.company_name.ar, name_en: cv.company_name.en } : {};
  const sigs = c ? db.prepare("SELECT role, at FROM contract_signatures WHERE contract_id=? ORDER BY id").all(c.id) : [];
  const roleName = { candidate: ["الموظف", "Employee"], ceo: ["الرئيس التنفيذي", "Chief Executive Officer"], chairman: ["رئيس مجلس الإدارة", "Chairman"] };
  const state = { valid: ["عقد صالح", "Valid contract", "#1B7F4B"], replaced: ["عقد مستبدل بعقد أحدث", "Replaced by a newer contract", "#B26A00"], invalid: ["غير صالح", "Not valid", "#B3261E"] }[r.state];
  const rows = c && r.state !== "invalid" ? [
    ["رقم العقد", "Contract no.", esc(c.number)], ["الشركة", "Company", `${esc(co.name_ar || "")}<br>${esc(co.name_en || "")}`],
    ["الموظف", "Employee", `${esc(p.name_ar || "")}<br>${esc(p.name_en || "")}`], ["تاريخ التوقيع", "Signed on", esc(String(c.locked_at || "").slice(0, 10))],
    ["الموقّعون", "Signatories", sigs.map((x) => `${roleName[x.role][0]} · ${roleName[x.role][1]}`).join("<br>")],
    ...(c.stamped_at ? [["الختم", "Stamp", "مختوم · Stamped"]] : []),
  ] : [];
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>التحقق من العقد · Contract verification</title><style>
:root{--bg:#F4F7F6;--card:#fff;--ink:#122421;--muted:#5B6E69;--line:#D3DDD9}@media (prefers-color-scheme:dark){:root{--bg:#0F1A18;--card:#16231F;--ink:#E8F0EE;--muted:#9FB5AF;--line:#2A3B37}}
body{margin:0;font-family:Tahoma,"Noto Kufi Arabic",Arial,sans-serif;background:var(--bg);color:var(--ink)}main{max-width:560px;margin:24px auto;padding:0 16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px}.state{font-size:22px;font-weight:700;color:${state[2]};margin:0 0 4px}
.en{direction:ltr;text-align:left;color:var(--muted)}table{width:100%;border-collapse:collapse;margin-top:16px}td{padding:8px 4px;border-top:1px solid var(--line);vertical-align:top}
td.k{color:var(--muted);width:40%}small{color:var(--muted)}label{display:block;margin-top:18px}button,input{font:inherit}#out{margin-top:8px;font-weight:700}</style></head>
<body><main><div class="card"><p class="state">${state[0]}</p><p class="state en" style="color:${state[2]}">${state[1]}</p>
${r.altered ? `<p>تم اكتشاف تغيير في ملف العقد المحفوظ.</p><p class="en">The stored contract file has been changed.</p>` : ""}
${rows.length ? `<table>${rows.map(([ar, en, v]) => `<tr><td class="k">${ar}<br><span class="en">${en}</span></td><td>${v}</td></tr>`).join("")}</table>
<label>تحقّق من نسخة PDF لديك · Check a PDF copy you have<br><input type="file" id="pdf" accept="application/pdf"></label><div id="out" data-token="${esc(token)}"></div>
<p><small>تتطابق النسخة فقط إذا لم يتغيّر أي حرف فيها. · A copy matches only if not a single byte was changed.</small></p>` : `<p>لم يُعثر على عقد صالح لهذا الرمز.</p><p class="en">No valid contract was found for this code.</p>`}
<p><small>لا تعرض هذه الصفحة الراتب أو أرقام الهوية أو بنود العقد. · This page never shows the salary, ID numbers or the contract's terms.</small></p></div></main>
<script src="/js/verify-page.js"></script></body></html>`;
}
