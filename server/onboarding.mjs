/* Paperless onboarding (ملف الموظف الجديد بلا ورق):
 *  1. HR / Admin enter the basics of a new employee (name, mobile, e-mail, department, job title, manager, shift, join
 *     date). The record and its staff login are created; no password is shown, typed or kept anywhere readable.
 *  2. An activation link (one-time, random, 48 hours; only its SHA-256 hash is stored; a new link replaces the old one) is
 *     sent by WhatsApp (wa.me on HR's own WhatsApp), by e-mail, or through the WhatsApp API when Admin set it up. Every
 *     send is recorded (who, how, when). The token never goes in the audit log.
 *  3. The person opens the link, sees their username, chooses a password and is signed in.
 *  4. "Complete your profile": a wizard (civil ID read automatically, passport / visa for non-Omanis, photo, contact and
 *     emergency contact, family, bank details) kept as a draft — the profile is not touched — then submitted to HR as one
 *     pending profile change (profile_changes, source "onboarding").
 *  5. HR approves (the values are saved to the profile; later edits follow the usual rules) or returns it with a note.
 *  6. Reminders: a link not used in 48 hours shows as expired (Resend); a profile not submitted 3 days after activation
 *     reminds the person (in the portal, and WhatsApp when set up), then weekly. */
import crypto from "node:crypto";
import { tx, nowIso } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { can } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { notify, hrTeam } from "./notify.mjs";
import { createEmployee, createUser, cleanEmployee, getEmployee } from "./employees.mjs";
import { setPassword, checkNewPassword, startSession, ipOf, publicUser, whoOf } from "./auth.mjs";
import { waSendPurpose, waReady } from "./whatsapp.mjs";
import { deliver, emailState } from "./messages.mjs";
import { rerouteFallbacks } from "./requests.mjs";
import { isOmani } from "../public/js/countries.js";

export const LINK_HOURS = 48;
export const REMIND_AFTER_DAYS = 3, REMIND_EVERY_DAYS = 7;
export const STEPS = ["id", "passport", "photo", "contact", "family", "bank"];
export const STEP_FIELDS = {
  id: ["name_ar", "name_en", "civil_id", "civil_id_expiry", "dob", "gender", "nationality"],
  passport: ["passport_no", "passport_expiry", "visa_no", "visa_expiry"],
  photo: [], family: [],
  contact: ["address", "perm_wilayat", "current_area", "personal_email", "emergency_name", "emergency_relation", "emergency_phone"],
  bank: ["bank_name", "bank_account", "bank_iban"],
};
// the files each step keeps: which document type (or a photo) each one must be
const STEP_FILES = { id: { civil_front: "civil_id", civil_back: "civil_id" }, passport: { passport: "passport", visa: "visa" }, photo: { photo: "photo" } };
const BASIC = ["name_ar", "name_en", "mobile", "email", "department_id", "job_id", "job_title", "manager_employee_id", "shift", "join_date"];

const bad = (field, message, code = "invalid") => Object.assign(new HttpError(400, code, message), { field });
const forbidden = () => new HttpError(403, "forbidden", "You do not have permission for this");
const hashOf = (token) => crypto.createHash("sha256").update(String(token || "")).digest("hex");
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const daysBetween = (a, b) => Math.round((Date.UTC(...b.split("-").map((n, i) => Number(n) - (i === 1 ? 1 : 0))) - Date.UTC(...a.split("-").map((n, i) => Number(n) - (i === 1 ? 1 : 0)))) / 864e5);
const LEFT = ["resigned", "terminated", "disabled"];

/** The steps this person must complete: civil ID, photo, contact — and the passport for anyone who isn't Omani. */
export const requiredSteps = (draft) => ["id", ...(isOmani((draft.values || {}).nationality) ? [] : ["passport"]), "photo", "contact"];

/** Where a person stands: not_sent · sent · expired (the link, before activation) · activated · submitted · returned · approved. */
export function onboardingStatus(db, empId, now = Date.now()) {
  const ob = db.prepare("SELECT * FROM onboarding WHERE employee_id=?").get(empId);
  if (!ob) return null;
  const user = db.prepare("SELECT id, username FROM users WHERE employee_id=?").get(empId);
  const tok = user ? db.prepare("SELECT * FROM activation_tokens WHERE user_id=? ORDER BY id DESC LIMIT 1").get(user.id) : null;
  let status = ob.state === "active" ? "activated" : ob.state;
  if (ob.state === "invited") status = !tok ? "not_sent" : !tok.used_at && !tok.revoked_at && Date.parse(tok.expires_at) > now ? "sent" : "expired";
  return { ...ob, status, username: user ? user.username : null, expires_at: tok && !tok.used_at ? tok.expires_at : null, token_id: tok ? tok.id : null };
}

/** A token still usable: its row with the user and the employee, or null. */
function liveToken(db, token, now = Date.now()) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{30,80}$/.test(token)) return null;
  const r = db.prepare(`SELECT t.*, u.username, u.active, u.employee_id, e.name_ar, e.name_en, e.status emp_status FROM activation_tokens t
    JOIN users u ON u.id=t.user_id LEFT JOIN employees e ON e.id=u.employee_id WHERE t.token_hash=?`).get(hashOf(token));
  if (!r || r.used_at || r.revoked_at || Date.parse(r.expires_at) <= now || !r.active || LEFT.includes(r.emp_status)) return null;
  return r;
}

/** The welcome message (Arabic, then English): the username, the link, valid 48 hours, ask HR if it expires. */
export function activationMessage(emp, username, link) {
  const ar = `أهلاً بك في نماء${emp.name_ar ? ` يا ${emp.name_ar}` : ""} 🌿\nاسم المستخدم: ${username}\nفعّل حسابك واختر كلمة المرور من هذا الرابط (صالح لمدة ${LINK_HOURS} ساعة):\n${link}\nإذا انتهت صلاحية الرابط تواصل مع الموارد البشرية.`;
  const en = `Welcome to Nama${emp.name_en ? `, ${emp.name_en}` : ""} 🌿\nUsername: ${username}\nActivate your account and choose your password with this link (valid for ${LINK_HOURS} hours):\n${link}\nIf the link expires, contact HR.`;
  return { ar, en, text: `${ar}\n\n${en}` };
}
const langOf = (u) => (u && u.lang === "en" ? "en" : "ar");
export const waMeUrl = (mobile, text) => { const d = String(mobile || "").replace(/\D/g, ""); return d.length >= 8 ? `https://wa.me/${d}?text=${encodeURIComponent(text)}` : null; };

/** Daily: remind a person who activated their account but hasn't submitted their profile — after 3 days, then weekly. */
export function runOnboardingReminders(ctx, today) {
  const { db } = ctx;
  let n = 0;
  for (const ob of db.prepare("SELECT o.*, u.id user_id FROM onboarding o JOIN users u ON u.employee_id=o.employee_id AND u.active=1 WHERE o.state IN ('active','returned') AND o.activated_on IS NOT NULL").all()) {
    const waited = daysBetween(ob.activated_on, today);
    if (waited < REMIND_AFTER_DAYS) continue;
    if (ob.reminded_on && daysBetween(ob.reminded_on, today) < REMIND_EVERY_DAYS) continue;
    db.prepare("UPDATE onboarding SET reminded_on=? WHERE employee_id=?").run(today, ob.employee_id);
    notify(ctx, [ob.user_id], { title_ar: "أكمل ملفك", title_en: "Complete your profile",
      body_ar: `لم يُرسَل ملفك إلى الموارد البشرية بعد (منذ ${waited} يوماً). أكمل الخطوات المتبقية وأرسله.`,
      body_en: `Your profile hasn't been sent to HR yet (${waited} days). Finish the remaining steps and submit it.`, link: "#/onboarding/me" });
    n++;
  }
  return n;
}

export function registerOnboarding(api, ctx) {
  const { db } = ctx;
  const needHr = (sess) => { if (!can(sess, "employee.edit")) throw forbidden(); };
  const origin = (req) => (ctx.env.PUBLIC_URL || `${String(req.headers["x-forwarded-proto"] || "http").split(",")[0]}://${req.headers.host}`).replace(/\/$/, "");
  const linkFor = (req, token) => `${origin(req)}/#/activate/${token}`;
  const userOf = (empId) => db.prepare("SELECT * FROM users WHERE employee_id=?").get(empId);
  const emp404 = (id) => { const e = getEmployee(db, id); if (!e) throw new HttpError(404, "not_found", "Employee not found"); return e; };

  // ---------- 1. the new employee: the basics only; the login is created, no password shown ----------
  api.post("/api/onboarding/employees", async (req, res) => {
    needHr(req.sess);
    const b = await readJson(req);
    const body = Object.fromEntries(BASIC.filter((k) => k in b).map((k) => [k, b[k]]));
    const empty = (k) => body[k] === undefined || body[k] === null || String(body[k]).trim() === "";
    if (empty("name_ar") && empty("name_en")) throw bad("name_ar", "Enter the name in Arabic or English");
    for (const k of ["mobile", "department_id", "join_date"]) if (empty(k)) throw bad(k, "Required");
    if (empty("job_id") && empty("job_title")) throw bad("job_id", "Choose the job title");
    // the mobile with its country code (+968… is assumed for an 8-digit Omani number)
    const out = tx(db, () => {
      const e = createEmployee(ctx, req.sess, body);
      const { user } = createUser(db, req.sess, { username: e.emp_no, role: "staff", employee_id: e.id });
      // the generated one-time password is dropped: a random one nobody knows until the person activates the account
      setPassword(db, user.id, crypto.randomBytes(32).toString("base64url"), false, "none"); // known to nobody until the activation link
      db.prepare("INSERT INTO onboarding(employee_id,state,created_by,created_at) VALUES(?,?,?,?)").run(e.id, "invited", req.sess.user.id, nowIso());
      audit(db, req.sess.user.id, "onboarding.create", "employee", e.id, null, { username: user.username });
      return { employee: e, user: { id: user.id, username: user.username } };
    });
    rerouteFallbacks(ctx);
    send(req, res, 201, out);
  });

  // ---------- 2–3. the activation link and how it was sent ----------
  api.post("/api/employees/:id/activation", (req, res) => {
    needHr(req.sess);
    const e = emp404(req.params.id), u = userOf(e.id), st = onboardingStatus(db, e.id);
    if (!st || !u) throw new HttpError(409, "no_onboarding", "This person wasn't added through New employee — use Reset password");
    if (st.state !== "invited") throw new HttpError(409, "already_activated", "This account is already activated");
    if (!u.active || LEFT.includes(e.status)) throw new HttpError(409, "inactive", "This login is switched off");
    const token = crypto.randomBytes(32).toString("base64url");
    const at = nowIso(), expires = new Date(Date.now() + LINK_HOURS * 3600e3).toISOString();
    const id = tx(db, () => {
      // a new link replaces the old one
      db.prepare("UPDATE activation_tokens SET revoked_at=? WHERE user_id=? AND used_at IS NULL AND revoked_at IS NULL").run(at, u.id);
      const tid = Number(db.prepare("INSERT INTO activation_tokens(user_id,token_hash,created_by,created_at,expires_at) VALUES(?,?,?,?,?)").run(u.id, hashOf(token), req.sess.user.id, at, expires).lastInsertRowid);
      audit(db, req.sess.user.id, "user.activation_link", "employee", e.id, null, { token_id: tid, expires_at: expires }); // never the token
      return tid;
    });
    const link = linkFor(req, token), m = activationMessage(e, u.username, link);
    send(req, res, 201, { token, token_id: id, link, expires_at: expires, username: u.username, message_ar: m.ar, message_en: m.en, message: m.text,
      wa_url: waMeUrl(e.mobile, m.text), ...emailState(ctx, e.email), api_ok: waReady(ctx) && !!e.mobile, lang: langOf(u) });
  });

  api.post("/api/employees/:id/activation/send", async (req, res) => {
    needHr(req.sess);
    const e = emp404(req.params.id), u = userOf(e.id);
    const b = await readJson(req);
    if (!["whatsapp", "email", "api"].includes(b.channel)) throw bad("channel", "Choose WhatsApp, e-mail or the WhatsApp API");
    const tok = liveToken(db, b.token);
    if (!u || !tok || tok.user_id !== u.id) throw new HttpError(410, "link_invalid", "This link is no longer valid — create a new one");
    const link = linkFor(req, b.token), m = activationMessage(e, u.username, link);
    let ok = 1, error = null;
    // one way for both: the e-mail in the person's language only, from the HR mailbox; "api" follows Settings ›
    // WhatsApp & E-mail (WhatsApp, E-mail or Both — e-mail when WhatsApp can't go)
    if (b.channel === "email") { const st = emailState(ctx, e.email); if (!st.email_ok) throw st.email_why === "no_email" ? bad("email", "No e-mail address on this profile") : new HttpError(409, "no_mail", "The HR mailbox isn't connected (Settings › WhatsApp & E-mail)"); }
    if (b.channel === "api" && !waReady(ctx)) throw new HttpError(409, "wa_not_set_up", "WhatsApp is not set up in Settings");
    let out = null;
    if (b.channel !== "whatsapp") {
      const L = langOf(u), name = { ar: e.name_ar || e.name_en || "", en: e.name_en || e.name_ar || "" };
      out = await deliver(ctx, { type: "onboarding", lang: L, name: name[L], phone: e.mobile, email: e.email, ref: `employee:${e.id}`, by: req.sess.user.id,
        force: b.channel === "email" ? "email" : null,
        // the onboarding template (Settings › WhatsApp › Templates by purpose), in the person's language
        wa: () => waSendPurpose(ctx, "onboarding", { to: e.mobile, lang: L, noGeneral: true, values: { name, username: u.username, link, hours: String(LINK_HOURS) },
          fallback: ["مرحباً بك في نماء · Welcome to Nama", `اسم المستخدم / Username: ${u.username} — فعّل حسابك خلال ${LINK_HOURS} ساعة / Activate within ${LINK_HOURS} hours`, link] }),
        mail: { title: L === "en" ? "Welcome to Nama" : "مرحباً بك في نماء", text: L === "en" ? m.en : m.ar, button: { url: link, label: L === "en" ? "Activate your account" : "تفعيل الحساب" } } });
      if (!out.via) { ok = 0; error = [out.whatsapp && out.whatsapp.error, out.email && out.email.error].filter(Boolean).join(" · ").slice(0, 200) || "Nothing could be sent"; }
    }
    tx(db, () => {
      db.prepare("INSERT INTO activation_sends(employee_id,token_id,channel,by_user_id,at,ok,error) VALUES(?,?,?,?,?,?,?)").run(e.id, tok.id, b.channel, req.sess.user.id, nowIso(), ok, error);
      audit(db, req.sess.user.id, "user.activation_sent", "employee", e.id, null, { channel: b.channel, token_id: tok.id, ok: !!ok });
    });
    if (!ok) throw new HttpError(502, "send_failed", `Could not send: ${error}`);
    send(req, res, 200, { ok: true, via: out ? out.via : "whatsapp", email_to: out && out.email && out.email.ok ? out.email.to : null });
  });

  api.get("/api/employees/:id/onboarding", (req, res) => {
    needHr(req.sess);
    const e = emp404(req.params.id), st = onboardingStatus(db, e.id);
    if (!st) return send(req, res, 200, { onboarding: null });
    const sends = db.prepare(`SELECT s.channel, s.at, s.ok, s.error, u.username by_username, be.name_ar by_ar, be.name_en by_en FROM activation_sends s
      LEFT JOIN users u ON u.id=s.by_user_id LEFT JOIN employees be ON be.id=u.employee_id WHERE s.employee_id=? ORDER BY s.id DESC LIMIT 30`).all(e.id);
    send(req, res, 200, { onboarding: { status: st.status, state: st.state, username: st.username, expires_at: st.expires_at, activated_at: st.activated_at,
      submitted_at: st.submitted_at, note: st.note, sends }, mobile: e.mobile, ...emailState(ctx, e.email), api_ok: waReady(ctx) && !!e.mobile });
  });

  // ---------- activating (no sign-in) ----------
  const tries = new Map();
  const limit = (req) => {
    const ip = ipOf(req), now = Date.now();
    if (tries.size > 5000) for (const [k, v] of tries) if (v.until < now) tries.delete(k);
    const f = tries.get(ip) && tries.get(ip).until > now ? tries.get(ip) : { n: 0, until: now + 10 * 60e3 };
    f.n++; tries.set(ip, f);
    if (f.n > 30) throw new HttpError(429, "locked", "Too many attempts. Try again in 10 minutes.");
  };
  const invalid = () => new HttpError(410, "link_invalid", "This link is no longer valid. Ask HR for a new one.");
  api.post("/api/activate/check", async (req, res) => {
    limit(req);
    const tok = liveToken(db, (await readJson(req)).token);
    if (!tok) throw invalid();
    send(req, res, 200, { username: tok.username, name_ar: tok.name_ar, name_en: tok.name_en, expires_at: tok.expires_at });
  });
  api.post("/api/activate", async (req, res) => {
    limit(req);
    const b = await readJson(req);
    const t0 = liveToken(db, b.token);
    if (!t0) throw invalid();
    checkNewPassword(b.password, whoOf(db, db.prepare("SELECT * FROM users WHERE id=?").get(t0.user_id)));
    const user = tx(db, () => {
      const tok = liveToken(db, b.token); // again, inside the transaction: used once only
      if (!tok) throw invalid();
      setPassword(db, tok.user_id, b.password, false);
      const at = nowIso();
      db.prepare("UPDATE activation_tokens SET used_at=? WHERE id=?").run(at, tok.id);
      db.prepare("UPDATE activation_tokens SET revoked_at=? WHERE user_id=? AND id<>? AND used_at IS NULL AND revoked_at IS NULL").run(at, tok.user_id, tok.id);
      db.prepare("UPDATE onboarding SET state='active', activated_at=?, activated_on=? WHERE employee_id=? AND state='invited'").run(at, ctx.today(), tok.employee_id);
      db.prepare("DELETE FROM sessions WHERE user_id=?").run(tok.user_id);
      audit(db, tok.user_id, "user.activate", "employee", tok.employee_id, null, { token_id: tok.id }); // never the token or the password
      return db.prepare("SELECT * FROM users WHERE id=?").get(tok.user_id);
    });
    startSession(ctx, req, res, user);
    send(req, res, 200, { user: publicUser(user) });
  });

  // ---------- 4. "Complete your profile" (the person themself) ----------
  const mine = (sess) => {
    const ob = sess.employee ? db.prepare("SELECT * FROM onboarding WHERE employee_id=?").get(sess.employee.id) : null;
    if (!ob) throw new HttpError(404, "not_found", "No profile to complete");
    return { ...ob, draft: parse(ob.draft, {}), steps_done: parse(ob.steps_done, []) };
  };
  const filesOf = (empId, ids) => {
    const list = [...new Set(Object.values(ids || {}).filter(Boolean).map(Number))];
    return list.length ? db.prepare(`SELECT id, kind, doc_type, name, mime, size, expiry, uploaded_at FROM files WHERE employee_id=? AND id IN (${list.map(() => "?").join(",")})`).all(empId, ...list) : [];
  };
  const view = (ob, emp) => ({ state: ob.state, note: ob.state === "returned" ? ob.note : null, draft: { values: {}, files: {}, ...ob.draft }, steps_done: ob.steps_done,
    required: requiredSteps(ob.draft), steps: STEPS, files: filesOf(emp.id, (ob.draft || {}).files),
    employee: { id: emp.id, emp_no: emp.emp_no, name_ar: emp.name_ar, name_en: emp.name_en, mobile: emp.mobile, email: emp.email } });

  api.get("/api/onboarding/me", (req, res) => {
    const ob = mine(req.sess);
    send(req, res, 200, view(ob, req.sess.employee));
  });

  /** Is this step complete with what the draft holds? (the reason when it isn't) */
  const stepMissing = (step, d) => {
    const v = d.values || {}, f = d.files || {};
    if (step === "id") return !f.civil_front ? "civil_front" : !v.civil_id ? "civil_id" : !v.civil_id_expiry ? "civil_id_expiry" : !v.nationality ? "nationality" : !(v.name_ar || v.name_en) ? "name_ar" : null;
    if (step === "passport") return !f.passport ? "passport" : !v.passport_no ? "passport_no" : !v.passport_expiry ? "passport_expiry" : null;
    if (step === "photo") return !f.photo ? "photo" : null;
    if (step === "contact") return !v.address ? "address" : !v.emergency_name ? "emergency_name" : !v.emergency_relation ? "emergency_relation" : !v.emergency_phone ? "emergency_phone" : null;
    return null; // family and bank: optional
  };

  api.put("/api/onboarding/me/step/:step", async (req, res) => {
    const ob = mine(req.sess), emp = getEmployee(db, req.sess.employee.id), step = req.params.step;
    if (!STEPS.includes(step)) throw new HttpError(404, "not_found", "Unknown step");
    if (!["active", "returned"].includes(ob.state)) throw new HttpError(409, "not_editable", ob.state === "submitted" ? "Your profile is with HR for review" : "Your profile is complete");
    const b = await readJson(req);
    const given = b.values && typeof b.values === "object" ? b.values : {};
    const raw = Object.fromEntries(STEP_FIELDS[step].filter((k) => k in given).map((k) => [k, given[k]]));
    // the same checks as the profile (dates, phone with country code, e-mail, relationship, IBAN…); nothing is saved to the profile
    const clean = cleanEmployee(db, { ...raw, confirm_past: !!b.confirm_past }, emp, { today: ctx.today(), form: true });
    const values = Object.fromEntries(Object.keys(raw).map((k) => [k, clean[k] ?? null]));
    // the files: this person's own uploads, of the right kind
    const files = {};
    for (const [role, type] of Object.entries(STEP_FILES[step] || {})) {
      if (!b.files || !(role in b.files)) continue;
      const id = b.files[role] ? Number(b.files[role]) : null;
      if (id) {
        const f = db.prepare("SELECT * FROM files WHERE id=? AND employee_id=? AND archived_at IS NULL").get(id, emp.id);
        if (!f || (type === "photo" ? f.kind !== "photo" : f.kind !== "doc" || f.doc_type !== type)) throw bad(role, "This file can't be used here");
      }
      files[role] = id;
    }
    const draft = { values: { ...(ob.draft.values || {}), ...values }, files: { ...(ob.draft.files || {}), ...files } };
    const missing = stepMissing(step, draft);
    // a required step can't be marked done half-filled; an optional one (the passport for an Omani, family, bank) is simply left open
    if (b.done && missing && requiredSteps(draft).includes(step)) throw bad(missing, "Complete this step first", "step_incomplete");
    const done = new Set(ob.steps_done);
    if ((b.done || done.has(step)) && !missing) done.add(step); else done.delete(step);
    // the passport step isn't needed for an Omani: a passport step marked done stays done
    db.prepare("UPDATE onboarding SET draft=?, steps_done=? WHERE employee_id=?").run(JSON.stringify(draft), JSON.stringify(STEPS.filter((s) => done.has(s))), emp.id);
    send(req, res, 200, view(mine(req.sess), emp));
  });

  api.post("/api/onboarding/me/submit", (req, res) => {
    const ob = mine(req.sess), emp = getEmployee(db, req.sess.employee.id);
    if (!["active", "returned"].includes(ob.state)) throw new HttpError(409, "not_editable", "Your profile has already been sent");
    const need = requiredSteps(ob.draft).filter((s) => !ob.steps_done.includes(s) || stepMissing(s, ob.draft));
    if (need.length) throw Object.assign(new HttpError(400, "steps_missing", "Complete the required steps first"), { field: need[0], extra: { steps: need } });
    const v = ob.draft.values || {}, f = ob.draft.files || {};
    const changes = {};
    for (const [k, val] of Object.entries(v)) if (String(emp[k] ?? "") !== String(val ?? "")) changes[k] = [emp[k] ?? null, val ?? null];
    if (f.photo && f.photo !== emp.photo_file_id) changes.photo_file_id = [emp.photo_file_id ?? null, f.photo];
    const id = tx(db, () => {
      const cid = Number(db.prepare("INSERT INTO profile_changes(employee_id,user_id,source,changes,created_at,file_id) VALUES(?,?,?,?,?,?)")
        .run(emp.id, req.sess.user.id, "onboarding", JSON.stringify(changes), nowIso(), f.civil_front || null).lastInsertRowid);
      db.prepare("UPDATE onboarding SET state='submitted', submitted_at=?, change_id=?, note=NULL WHERE employee_id=?").run(nowIso(), cid, emp.id);
      audit(db, req.sess.user.id, "onboarding.submit", "employee", emp.id, null, { change_id: cid, fields: Object.keys(changes) });
      return cid;
    });
    notify(ctx, hrTeam(db, { except: [req.sess.user.id] }), { title_ar: "ملف موظف جديد بانتظار المراجعة", title_en: "A new employee's profile to review",
      body_ar: `${emp.emp_no} · ${emp.name_ar || emp.name_en}`, body_en: `${emp.emp_no} · ${emp.name_en || emp.name_ar}`, link: "#/onboarding?tab=review" });
    send(req, res, 200, { ok: true, change_id: id });
  });

  // ---------- 5. HR: the lists and the review ----------
  api.get("/api/onboarding", (req, res) => {
    needHr(req.sess);
    const today = ctx.today(), list = req.query.get("list") || "review";
    if (!["review", "incomplete", "activation", "all"].includes(list)) throw bad("list", "unknown list");
    const rows = db.prepare(`SELECT o.employee_id FROM onboarding o JOIN employees e ON e.id=o.employee_id WHERE e.status NOT IN ('resigned','terminated','disabled') ORDER BY o.created_at DESC`).all();
    const all = rows.map((r) => {
      const st = onboardingStatus(db, r.employee_id), e = getEmployee(db, r.employee_id);
      const last = db.prepare("SELECT channel, at FROM activation_sends WHERE employee_id=? AND ok=1 ORDER BY id DESC LIMIT 1").get(e.id);
      const dept = e.department_id ? db.prepare("SELECT name_ar, name_en FROM departments WHERE id=?").get(e.department_id) : null;
      return { employee_id: e.id, emp_no: e.emp_no, name_ar: e.name_ar, name_en: e.name_en, job_title: e.job_title, join_date: e.join_date, mobile: e.mobile, email: e.email,
        dept_ar: dept && dept.name_ar, dept_en: dept && dept.name_en, photo_file_id: e.photo_file_id, status: st.status, state: st.state, username: st.username, expires_at: st.expires_at,
        activated_at: st.activated_at, submitted_at: st.submitted_at, note: st.note, last_sent: last || null,
        days_waiting: st.activated_on && ["active", "returned"].includes(st.state) ? daysBetween(st.activated_on, today) : null, change_id: st.change_id, created_at: st.created_at };
    });
    const pick = { review: (x) => x.state === "submitted", incomplete: (x) => ["active", "returned"].includes(x.state), activation: (x) => x.state === "invited", all: () => true }[list];
    const items = all.filter(pick).map((x) => {
      if (x.state !== "submitted") return x;
      const ob = db.prepare("SELECT draft FROM onboarding WHERE employee_id=?").get(x.employee_id), draft = parse(ob.draft, {});
      const c = x.change_id ? db.prepare("SELECT changes FROM profile_changes WHERE id=?").get(x.change_id) : null;
      return { ...x, draft, changes: c ? parse(c.changes, {}) : {}, files: filesOf(x.employee_id, draft.files) };
    });
    const counts = { review: all.filter((x) => x.state === "submitted").length, incomplete: all.filter((x) => ["active", "returned"].includes(x.state)).length,
      activation: all.filter((x) => x.state === "invited").length, expired: all.filter((x) => x.status === "expired").length };
    send(req, res, 200, { items, counts, today });
  });

  const decided = (req, empId) => {
    needHr(req.sess);
    const ob = db.prepare("SELECT * FROM onboarding WHERE employee_id=?").get(Number(empId));
    if (!ob) throw new HttpError(404, "not_found", "Not found");
    if (ob.state !== "submitted") throw new HttpError(409, "not_submitted", "This profile isn't waiting for review");
    if (req.sess.employee && req.sess.employee.id === ob.employee_id) throw new HttpError(403, "forbidden", "Someone else reviews your own profile");
    return { ...ob, draft: parse(ob.draft, {}) };
  };
  const ownerUser = (empId) => (db.prepare("SELECT id FROM users WHERE employee_id=? AND active=1").get(empId) || {}).id;

  api.post("/api/onboarding/:id/approve", (req, res) => {
    const ob = decided(req, req.params.id), emp = getEmployee(db, ob.employee_id);
    const v = ob.draft.values || {}, f = ob.draft.files || {};
    tx(db, () => {
      const clean = cleanEmployee(db, { ...v, confirm_past: true }, emp, { today: ctx.today(), form: true });
      const values = Object.fromEntries(Object.keys(v).map((k) => [k, clean[k] ?? null]));
      if (f.photo) values.photo_file_id = f.photo;
      const cols = Object.keys(values);
      if (cols.length) db.prepare(`UPDATE employees SET ${cols.map((c) => `${c}=?`).join(",")},updated_at=? WHERE id=?`).run(...cols.map((c) => values[c]), nowIso(), emp.id);
      if (ob.change_id) db.prepare("UPDATE profile_changes SET status='confirmed', decided_by=?, decided_at=? WHERE id=?").run(req.sess.user.id, nowIso(), ob.change_id);
      db.prepare("UPDATE onboarding SET state='approved', decided_by=?, decided_at=? WHERE employee_id=?").run(req.sess.user.id, nowIso(), emp.id);
      audit(db, req.sess.user.id, "onboarding.approve", "employee", emp.id, Object.fromEntries(cols.map((c) => [c, emp[c] ?? null])), values);
    });
    notify(ctx, [ownerUser(emp.id)], { title_ar: "اعتمدت الموارد البشرية ملفك", title_en: "HR approved your profile",
      body_ar: "ملفك مكتمل. أي تعديل لاحق يتم من ملفك الشخصي كالمعتاد.", body_en: "Your profile is complete. Any later change is made from your profile as usual.", link: "#/me" });
    send(req, res, 200, { ok: true, employee: getEmployee(db, emp.id) });
  });

  api.post("/api/onboarding/:id/return", async (req, res) => {
    const ob = decided(req, req.params.id);
    const note = String((await readJson(req)).note || "").trim().slice(0, 500);
    if (!note) throw bad("note", "Say what needs to be corrected");
    tx(db, () => {
      if (ob.change_id) db.prepare("UPDATE profile_changes SET status='reverted', decided_by=?, decided_at=?, note=? WHERE id=?").run(req.sess.user.id, nowIso(), note, ob.change_id);
      db.prepare("UPDATE onboarding SET state='returned', note=?, decided_by=?, decided_at=? WHERE employee_id=?").run(note, req.sess.user.id, nowIso(), ob.employee_id);
      audit(db, req.sess.user.id, "onboarding.return", "employee", ob.employee_id, null, { note });
    });
    notify(ctx, [ownerUser(ob.employee_id)], { title_ar: "أعادت الموارد البشرية ملفك للتصحيح", title_en: "HR returned your profile for a correction",
      body_ar: note, body_en: note, link: "#/onboarding/me" });
    send(req, res, 200, { ok: true });
  });
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
