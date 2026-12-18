/* Review of the last «Check profiles against documents» run (read only — nothing is changed).
 *
 * For each field the run corrected automatically: the value before, the value the run wrote, the value on the profile
 * now, and a flag when a value looks damaged — the same letter three times or more, a word repeated, a name cut off
 * (fewer words than before, or the old name cut short), a passport number written into the civil ID (letters in it, or
 * equal to the passport number). HR / Admin read it and decide what to put back by hand. */

const NAME_COLS = new Set(["name_ar", "name_en"]);
const words = (v) => String(v ?? "").trim().split(/\s+/).filter(Boolean);
const norm = (v) => String(v ?? "").trim().toLowerCase();

/** Why a value looks damaged (codes; empty when it looks fine). `old` is the value before the run, `emp` the profile now. */
export function damageFlags(field, value, old, emp = {}) {
  const out = [];
  const s = String(value ?? "").trim();
  if (!s) return out;
  if (/(\p{L})\1\1/u.test(s)) out.push("repeated_letters");
  const w = words(s);
  if (w.some((x, i) => i > 0 && norm(x) === norm(w[i - 1]) && x.length > 1)) out.push("repeated_word");
  if (NAME_COLS.has(field)) {
    const ow = words(old);
    if (ow.length >= 2 && w.length < ow.length) out.push("cut_off");
    else if (old && norm(old).startsWith(norm(s)) && norm(old) !== norm(s)) out.push("cut_off");
    if (w.length && w[w.length - 1].replace(/[^\p{L}]/gu, "").length === 1) out.push("cut_off");
    if (/[<>|]/.test(s)) out.push("odd_characters");
  }
  if (field === "civil_id") {
    if (/[A-Za-z]/.test(s) || !/^\d{5,12}$/.test(s)) out.push("not_a_civil_id");
    if (emp.passport_no && norm(emp.passport_no) === norm(s)) out.push("same_as_passport");
  }
  if (field === "passport_no" && emp.civil_id && norm(emp.civil_id) === norm(s)) out.push("same_as_civil_id");
  return [...new Set(out)];
}

/** One row per corrected field of the last run, with the profile's value now and the flags. */
export function rereadReview(db, batch) {
  if (!batch || !Array.isArray(batch.results)) return { run: null, rows: [] };
  const get = db.prepare("SELECT * FROM employees WHERE id=?");
  const rows = [];
  for (const r of batch.results) {
    const emp = get.get(r.id) || {};
    for (const d of r.docs || []) {
      if (d.status !== "updated") continue;
      for (const [field, [before, after]] of Object.entries(d.changes || {})) {
        const now = emp[field] ?? null;
        const flags = [...new Set([...damageFlags(field, after, before, emp), ...(String(now ?? "") !== String(after ?? "") ? damageFlags(field, now, before, emp) : [])])];
        rows.push({ employee_id: r.id, emp_no: r.emp_no, name_ar: emp.name_ar ?? r.name_ar, name_en: emp.name_en ?? r.name_en, doc_type: d.doc_type, file_id: d.file_id,
          field, before: before ?? null, written: after ?? null, now, changed_since: String(now ?? "") !== String(after ?? ""), flags });
      }
    }
  }
  return { run: { started_at: batch.started_at, finished_at: batch.finished_at, by: batch.by }, rows };
}

const FLAG_EN = { repeated_letters: "Same letter 3+ times", repeated_word: "Word repeated", cut_off: "Name looks cut off", odd_characters: "Odd characters (< > |)",
  not_a_civil_id: "Not a civil ID number (letters or wrong length)", same_as_passport: "Same as the passport number", same_as_civil_id: "Same as the civil ID" };

/** The review as a CSV (opens in Excel), English headers. */
export function rereadReviewCsv(review) {
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [["Employee ID", "Name (Arabic) now", "Name (English) now", "Document", "Field", "Before the run", "Written by the run", "On the profile now", "Changed since", "Looks damaged"].join(",")];
  for (const r of review.rows) lines.push([r.emp_no, r.name_ar, r.name_en, r.doc_type, r.field, r.before, r.written, r.now, r.changed_since ? "yes" : "", r.flags.map((f) => FLAG_EN[f] || f).join("; ")].map(q).join(","));
  return "\ufeff" + lines.join("\r\n");
}
