/* Settings › Companies (الشركات): one profile per company (Nama, OPAL…) — the details a contract is generated with.
 * System Admin edits; every change is logged with old → new. No real company data lives in the code or the repository:
 * everything here is typed in Settings on the server.
 *
 *  - Letterhead / footer: each detail has a "Show in contract" tick. An unticked detail is left out of the letterhead
 *    completely — its label and separator too, in both languages. The legal text of the contract (company name, C.R. in
 *    the First Party clause, registered address, signatories, approved e-mail) always uses the values, ticked or not.
 *  - The company stamp (a transparent PNG): Admin only, private, never downloadable by others; the preview is watermarked.
 *  - Signatories: the Chairman and the CEO, picked from the staff list, with their titles in Arabic and English.
 *  - A contract takes these values when it is sent for signing and keeps them: changing Settings never alters a contract
 *    being signed or a locked one; drafts follow Settings.
 *  - One list of companies: the PRO tracker's companies (table `companies`, Document tracker › Companies). Each profile
 *    here belongs to one of them (`company_id`); the company's name is that row's name, so renaming or adding a company
 *    in either place shows in both. A company archived in the tracker keeps its profile (signed contracts) but can't be
 *    chosen for a new contract. A profile saved before the link existed is linked by its name, or Admin links it. */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tx, getSetting, setSetting, nowIso } from "./db.mjs";
import { send, sendRaw, readJson, readBody, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { storeRecFile, readRecFile } from "./recruitment.mjs";
import { cleanPhone } from "./phone.mjs";
import { splitPhone } from "../public/js/dialcodes.js";

const runp = promisify(execFile);
/** The details, in the order the letterhead shows them: [key, bilingual?, Arabic label, English label, ticked by default]. */
export const LETTERHEAD = [
  ["cr", false, "س.ت", "C.R.", true],
  ["registered_address", true, "العنوان المسجل", "Registered address", true],
  ["office_address", true, "المكتب", "Office", true],
  ["po_box", false, "ص.ب", "P.O. Box", true],
  ["postal_code", false, "الرمز البريدي", "Postal code", true],
  ["phone", false, "هاتف", "Tel", true],
  ["email", false, "البريد", "E-mail", true],
  ["website", false, "الموقع", "Web", false],
];
const TEXT = ["key", "name_ar", "name_en", "legal_name_ar", "legal_name_en", "cr", "registered_address_ar", "registered_address_en", "contract_place_ar", "contract_place_en",
  "office_address_ar", "office_address_en", "po_box", "postal_code", "phone", "email", "website", "ceo_title_ar", "ceo_title_en", "chairman_title_ar", "chairman_title_en"];
export const BLANK = { key: "main", name_ar: "", name_en: "", legal_name_ar: "", legal_name_en: "", cr: "", registered_address_ar: "", registered_address_en: "", contract_place_ar: "",
  contract_place_en: "", office_address_ar: "", office_address_en: "", po_box: "", postal_code: "", phone: "", email: "", website: "",
  ceo_employee_id: null, ceo_title_ar: "الرئيس التنفيذي", ceo_title_en: "Chief Executive Officer", chairman_employee_id: null, chairman_title_ar: "رئيس مجلس الإدارة", chairman_title_en: "Chairman",
  logo_file_id: null, stamp_file_id: null, show: Object.fromEntries(LETTERHEAD.map(([k, , , , d]) => [k, d])) };

const fold = (v) => String(v || "").trim().toLowerCase();
const stored = (db) => { const l = getSetting(db, "companies", null); return Array.isArray(l) ? l : []; };
const trackerRows = (db) => db.prepare("SELECT id, name_ar, name_en, archived_at FROM companies ORDER BY id").all();
/** Each saved profile with the tracker company it belongs to: its own company_id, else the tracker row with the same
 * name (a profile saved before the link existed), never two profiles on one row. */
function linked(db) {
  const rows = trackerRows(db), list = stored(db).map((c) => ({ ...c }));
  const taken = new Set(list.map((c) => c.company_id).filter((id) => id && rows.some((r) => r.id === id)));
  for (const c of list) {
    if (c.company_id && rows.some((r) => r.id === c.company_id)) continue;
    const names = [fold(c.name_ar), fold(c.name_en)].filter(Boolean);
    const r = rows.find((x) => !taken.has(x.id) && names.some((n) => n === fold(x.name_ar) || n === fold(x.name_en)));
    c.company_id = r ? r.id : null;
    if (r) taken.add(r.id);
  }
  return { rows, list };
}
/** Every company: one per tracker company (its name from the tracker; blank details until Admin fills them), then any
 * profile not linked yet; archived companies last. `archived`: can't be chosen for a new contract. */
export function companies(db) {
  const { rows, list } = linked(db);
  const full = (c) => ({ ...BLANK, ...c, show: { ...BLANK.show, ...(c.show || {}) } });
  const out = rows.map((r) => {
    const p = list.find((c) => c.company_id === r.id);
    return full({ ...(p || {}), key: (p && p.key) || `co${r.id}`, company_id: r.id, name_ar: r.name_ar, name_en: r.name_en, archived: !!r.archived_at, linked: true });
  });
  out.push(...list.filter((c) => !c.company_id).map((c) => full({ ...c, company_id: null, archived: false, linked: false })));
  if (!out.length) out.push(full({ ...BLANK, company_id: null, archived: false, linked: false }));
  return [...out.filter((c) => !c.archived), ...out.filter((c) => c.archived)];
}
/** The companies a new contract can be made for (not archived in the tracker). */
export const activeCompanies = (db) => { const l = companies(db).filter((c) => !c.archived); return l.length ? l : companies(db).slice(0, 1); };
/** A contract's company; the default (first active, preferring one whose details are filled) when the key is unknown. */
export const companyOf = (db, key) => { const l = companies(db); return l.find((c) => c.key === key) || defaultCompany(db); };
export const defaultCompany = (db) => { const a = activeCompanies(db); return a.find((c) => c.cr) || a[0]; };

/** A phone number as the letterhead prints it: "+968 8000 8555" (code, then the number in fours); other text unchanged. */
export function phoneLine(v) {
  const s = String(v || "").trim(), sp = splitPhone(s.replace(/[^\d+]/g, "").replace(/^00/, "+"));
  return sp ? `+${sp.code} ${sp.number.replace(/(\d{4})(?=\d)/g, "$1 ")}` : s;
}

/** The letterhead / footer line in one language: only the ticked, filled details, each with its label, joined by " · ". */
export function letterhead(co, lang) {
  const parts = [];
  for (const [k, bi, ar, en] of LETTERHEAD) {
    if (!co.show[k]) continue;
    const raw = String((bi ? co[`${k}_${lang}`] || co[`${k}_${lang === "ar" ? "en" : "ar"}`] : co[k]) || "").trim();
    const v = k === "phone" ? phoneLine(raw) : raw;
    // in the Arabic line a number, e-mail or website keeps its left-to-right order (+968 9…, not 9… 968+)
    if (v) parts.push(`${lang === "ar" ? ar : en}: ${lang === "ar" && !bi ? `\u202a${v}\u202c` : v}`);
  }
  return parts.join(" · ");
}

/** What the contract template is filled with from a company profile (and its signatories' names). */
export function companyValues(db, co) {
  const person = (id) => (id ? db.prepare("SELECT name_ar, name_en FROM employees WHERE id=?").get(id) || {} : {});
  const ceo = person(co.ceo_employee_id), ch = person(co.chairman_employee_id);
  const both = (k) => ({ ar: co[`${k}_ar`] || co[`${k}_en`] || "", en: co[`${k}_en`] || co[`${k}_ar`] || "" });
  return {
    company_name: both("name"), company_legal_name: { ar: co.legal_name_ar || co.name_ar || "", en: co.legal_name_en || co.name_en || "" },
    company_cr: co.cr || "", company_registered_address: both("registered_address"), contract_place: both("contract_place"), company_office_address: both("office_address"),
    company_po_box: co.po_box || "", company_postal_code: co.postal_code || "", company_phone: phoneLine(co.phone), company_email: co.email || "", company_website: co.website || "",
    letterhead: { ar: letterhead(co, "ar"), en: letterhead(co, "en") }, footer_company: { ar: [co.name_ar, letterhead(co, "ar")].filter(Boolean).join(" · "), en: [co.name_en, letterhead(co, "en")].filter(Boolean).join(" · ") },
    ceo_name: { ar: ceo.name_ar || ceo.name_en || "", en: ceo.name_en || ceo.name_ar || "" }, ceo_title: both("ceo_title"),
    chairman_name: { ar: ch.name_ar || ch.name_en || "", en: ch.name_en || ch.name_ar || "" }, chairman_title: both("chairman_title"),
    company_rep: { ar: ceo.name_ar || ceo.name_en || "", en: ceo.name_en || ceo.name_ar || "" },
  };
}
/** The values a contract keeps once it is sent (with the files and the signatories). */
export function companySnapshot(db, key) {
  const co = companyOf(db, key);
  return { key: co.key, values: companyValues(db, co), stamp_file_id: co.stamp_file_id || null, logo_file_id: co.logo_file_id || null, ceo: co.ceo_employee_id || null, chairman: co.chairman_employee_id || null };
}

const bad = (field, message) => Object.assign(new HttpError(400, "invalid", message), { field });
const admin = (sess) => { if (sess.user.role !== "admin") throw new HttpError(403, "forbidden", "Only the System Admin changes the company details"); };

/** A watermarked, smaller copy (ImageMagick) so the preview can't be reused as the stamp. */
export async function watermark(buf) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nama-stamp-"));
  try {
    const src = path.join(dir, "s.png"), out = path.join(dir, "o.jpg");
    fs.writeFileSync(src, buf);
    const args = [src, "-background", "white", "-flatten", "-resize", "260x260>", "-fill", "rgba(200,0,0,0.55)", "-pointsize", "26", "-gravity", "center", "-annotate", "-30x-30+0+0", "PREVIEW ONLY", "-quality", "70", out];
    for (const cmd of ["magick", "convert"]) { try { await runp(cmd, args, { timeout: 20000 }); break; } catch (e) { if (e.code !== "ENOENT") break; } }
    return fs.existsSync(out) ? fs.readFileSync(out) : null;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

export function registerCompanies(api, ctx) {
  const { db } = ctx;
  const view = (c) => { const { stamp_file_id, logo_file_id, ...rest } = c; return { ...rest, has_stamp: !!stamp_file_id, has_logo: !!logo_file_id, letterhead_ar: letterhead(c, "ar"), letterhead_en: letterhead(c, "en") }; };
  const pick = (db2, id) => { const e = id ? db2.prepare("SELECT id, name_ar, name_en FROM employees WHERE id=?").get(Number(id)) : null; return e; };
  api.get("/api/company-profiles", (req, res) => {
    if (!["admin", "hr"].includes(req.sess.user.role)) throw new HttpError(403, "forbidden", "You do not have permission for this");
    send(req, res, 200, { items: companies(db).map((c) => ({ ...view(c), ceo: pick(db, c.ceo_employee_id), chairman: pick(db, c.chairman_employee_id) })), letterhead: LETTERHEAD.map(([k, bi, ar, en, d]) => ({ key: k, bi, ar, en, default: d })), admin: req.sess.user.role === "admin",
      tracker: trackerRows(db).map((r) => ({ id: r.id, name_ar: r.name_ar, name_en: r.name_en, archived: !!r.archived_at })) });
  });
  api.put("/api/company-profiles", async (req, res) => {
    admin(req.sess);
    const b = await readJson(req), cur = companies(db), rows = trackerRows(db);
    if (!Array.isArray(b.items) || !b.items.length) throw bad("items", "Keep at least one company");
    const created = [], renamed = [];
    const next = b.items.slice(0, 20).map((x, i) => {
      // which company: a tracker company (company_id), a profile not linked yet (its key), or a new company
      const cid = x.company_id ? Number(x.company_id) : null;
      if (cid && !rows.some((r) => r.id === cid)) throw bad(`company_id_${i}`, "Unknown company");
      const was = (cid && cur.find((c) => c.company_id === cid)) || cur.find((c) => !c.linked && c.key === String(x.key || "")) || {};
      const out = {};
      for (const k of TEXT) out[k] = String(x[k] ?? "").trim().slice(0, k.endsWith("address_ar") || k.endsWith("address_en") ? 300 : 160);
      if (!out.name_ar && !out.name_en) throw bad(`name_${i}`, "Enter the company name");
      if (out.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(out.email)) throw bad(`email_${i}`, "Check the e-mail");
      // the phone is saved like every phone in the portal: the full number with its country code (+96880008555)
      if (out.phone) { const p = cleanPhone(out.phone); if (p.error) throw bad(`phone_${i}`, p.error); out.phone = p.value; }
      for (const r of ["ceo", "chairman"]) {
        const id = x[`${r}_employee_id`] ? Number(x[`${r}_employee_id`]) : null;
        if (id && !db.prepare("SELECT 1 FROM employees WHERE id=?").get(id)) throw bad(`${r}_employee_id`, "Unknown employee");
        out[`${r}_employee_id`] = id;
      }
      out.show = Object.fromEntries(LETTERHEAD.map(([k]) => [k, (x.show || {})[k] !== undefined ? !!x.show[k] : BLANK.show[k]]));
      // the stamp and the logo are changed only through their own uploads
      out.stamp_file_id = was.stamp_file_id || null; out.logo_file_id = was.logo_file_id || null;
      // the key stays what contracts already use; a new company gets co<id> once its tracker row exists
      out.key = was.key || null;
      out.company_id = cid;
      if (!cid && x.new) created.push(out);
      else if (cid) { const r = rows.find((y) => y.id === cid); if (r.name_ar !== out.name_ar || r.name_en !== out.name_en) renamed.push([r, out]); }
      else if (!was.key) throw bad(`company_id_${i}`, "Choose the company in the list");
      return out;
    });
    const ids = next.map((c) => c.company_id).filter(Boolean);
    if (new Set(ids).size !== ids.length) throw bad("company_id", "Two profiles are linked to the same company");
    // a tracker company is never removed here (archive it in Document tracker › Companies); only an unlinked profile can go
    for (const c of cur) if (c.linked && !ids.includes(c.company_id)) next.push({ ...c, linked: undefined, archived: undefined });
    tx(db, () => {
      for (const c of created) {
        c.company_id = Number(db.prepare("INSERT INTO companies(name_ar,name_en,created_by,created_at) VALUES(?,?,?,?)").run(c.name_ar, c.name_en, req.sess.user.id, nowIso()).lastInsertRowid);
        audit(db, req.sess.user.id, "company.create", "company", c.company_id, null, { name_ar: c.name_ar, name_en: c.name_en, from: "settings.companies" });
      }
      for (const [r, c] of renamed) {
        db.prepare("UPDATE companies SET name_ar=?, name_en=? WHERE id=?").run(c.name_ar, c.name_en, r.id);
        audit(db, req.sess.user.id, "company.update", "company", r.id, { name_ar: r.name_ar, name_en: r.name_en }, { name_ar: c.name_ar, name_en: c.name_en, from: "settings.companies" });
      }
      for (const c of next) if (!c.key) c.key = `co${c.company_id}`;
      if (new Set(next.map((c) => c.key)).size !== next.length) throw bad("key", "Two companies have the same key");
      // the names live in the tracker table; a profile keeps them only for an unlinked profile
      setSetting(db, "companies", next.map(({ linked: _l, archived: _a, ...c }) => c));
      // every change, old → new, field by field
      const changes = {};
      for (const c of next) { const was = cur.find((x) => x.key === c.key) || {}; for (const k of [...TEXT, "company_id", "ceo_employee_id", "chairman_employee_id"]) if (String(was[k] ?? "") !== String(c[k] ?? "")) changes[`${c.key}.${k}`] = [was[k] ?? null, c[k] ?? null];
        for (const k of Object.keys(c.show)) if (!!(was.show || BLANK.show)[k] !== c.show[k]) changes[`${c.key}.show.${k}`] = [!!(was.show || BLANK.show)[k], c.show[k]]; }
      for (const c of cur) if (!next.some((x) => x.key === c.key)) changes[`${c.key}`] = ["company", null];
      audit(db, req.sess.user.id, "settings.companies", "settings", null, Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v[0]])), Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v[1]])));
    });
    send(req, res, 200, { items: companies(db).map(view) });
  });
  const upload = (kind) => async (req, res) => {
    admin(req.sess);
    const reason = String(req.query.get("reason") || "").trim().slice(0, 300);
    if (kind === "stamp" && !reason) throw bad("reason", "Give the reason");
    const mime = String(req.headers["content-type"] || "").split(";")[0].trim();
    if (mime !== "image/png") throw new HttpError(415, "unsupported_type", "Upload a PNG (a transparent background is best)");
    const buf = await readBody(req, 3 * 1024 * 1024);
    if (buf.length < 60 || buf.readUInt32BE(0) !== 0x89504e47) throw new HttpError(415, "unsupported_type", "Not a PNG file");
    const list = companies(db), co = list.find((c) => c.key === req.params.key);
    if (!co) throw new HttpError(404, "not_found", "Unknown company");
    const f = storeRecFile(ctx, { buf, mime, name: `${kind}-${co.key}.png`, kind: kind === "stamp" ? "stamp" : "logo", by: req.sess.user.id });
    tx(db, () => {
      setSetting(db, "companies", list.map(({ linked: _l, archived: _a, ...c }) => (c.key === co.key ? { ...c, [`${kind}_file_id`]: f.id } : c)));
      audit(db, req.sess.user.id, `settings.company_${kind}`, "settings", null, { company: co.key, file: co[`${kind}_file_id`] || null }, { company: co.key, file: f.id, sha256: f.sha256, reason: reason || null });
    });
    send(req, res, 201, { ok: true, sha256: f.sha256 });
  };
  api.post("/api/company-profiles/:key/stamp", upload("stamp"));
  api.post("/api/company-profiles/:key/logo", upload("logo"));
  api.get("/api/company-profiles/:key/logo", (req, res) => {
    if (!["admin", "hr"].includes(req.sess.user.role)) throw new HttpError(403, "forbidden", "You do not have permission for this");
    const co = companies(db).find((c) => c.key === req.params.key), buf = co && co.logo_file_id ? readRecFile(ctx, co.logo_file_id) : null;
    if (!buf) throw new HttpError(404, "not_found", "No logo");
    sendRaw(req, res, 200, buf, "image/png", { "Cache-Control": "private, no-store" });
  });
  // the stamp: never sent as it is — Admin and HR see a smaller, watermarked copy (each view logged)
  api.get("/api/company-profiles/:key/stamp", (req, res) => { throw new HttpError(403, "forbidden", "The company stamp can't be downloaded"); });
  api.get("/api/company-profiles/:key/stamp/preview", async (req, res) => {
    if (!["admin", "hr"].includes(req.sess.user.role)) throw new HttpError(403, "forbidden", "Only Admin and HR see the stamp's preview");
    const co = companies(db).find((c) => c.key === req.params.key), buf = co && co.stamp_file_id ? readRecFile(ctx, co.stamp_file_id) : null;
    if (!buf) throw new HttpError(404, "not_found", "No stamp");
    const out = await watermark(buf);
    if (!out) throw new HttpError(503, "no_preview", "The preview can't be made on this server");
    audit(db, req.sess.user.id, "settings.company_stamp_view", "settings", null, null, { company: co.key });
    sendRaw(req, res, 200, out, "image/jpeg", { "Cache-Control": "private, no-store" });
  });
}
