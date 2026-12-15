/* WhatsApp and e-mail for every message (Settings › WhatsApp & E-mail):
 *  - For each message type Admin chooses WhatsApp, E-mail or Both (default Both). When WhatsApp can't go (not set up, no
 *    mobile, the template isn't approved, the provider refused) the e-mail goes automatically.
 *  - The e-mail is the same text, in the person's language only, from the HR mailbox (server/msmail.mjs; SMTP last):
 *    the company logo (Settings › Companies) on top, Arabic right-to-left, the subject in the person's language.
 *  - "Send by e-mail" buttons force the e-mail only (force: "email").
 *  - One log (message_log) for both channels: to, channel, type, time, sent or failed and why. */
import { send, readJson, HttpError } from "./http.mjs";
import { getSetting, setSetting, nowIso } from "./db.mjs";
import { can } from "./perm.mjs";
import { audit } from "./audit.mjs";
import { sendMail, mailReady, mailWhy } from "./notify.mjs";
import { waReady, waRaw, waRecipient, waSend, ioTemplates, purposeOf, generalOf, PURPOSES, WaError } from "./whatsapp.mjs";
import { defaultCompany } from "./companies.mjs";
import { readRecFile } from "./recruitment.mjs";
import { msPublic } from "./msmail.mjs";
import { NOTICE_GROUPS, NOTICE_MODES, groupOf, offGroups, noticeMode, channelsFor } from "./notice-groups.mjs";

/** The message types, in the order Settings lists them. purpose: its own WhatsApp template (server/whatsapp.mjs). */
export const MSG_TYPES = [
  { type: "onboarding", purpose: "onboarding" }, { type: "password_reset", purpose: null }, { type: "contract", purpose: "contract" }, { type: "otp", purpose: "otp" },
  { type: "interview_invite", purpose: "interview_invite" }, { type: "interview_reminder", purpose: "interview_reminder" },
  { type: "interview_cancelled", purpose: "interview_cancelled" }, { type: "application_update", purpose: "application_update" },
  { type: "general", purpose: null },
];
const TYPES = new Set(MSG_TYPES.map((x) => x.type));
export const MODES = ["whatsapp", "email", "both"];
/** WhatsApp, E-mail or Both for a message type (Both when not set). */
export function channelOf(db, type) {
  const m = (getSetting(db, "msg_channels", {}) || {})[type];
  return MODES.includes(m) ? m : "both";
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const digits = (x) => String(x || "").replace(/\D/g, "");
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const okEmail = (v) => EMAIL_RE.test(String(v || "").trim());

/** One row in the message log. */
export function logMessage(ctx, r) {
  try {
    ctx.db.prepare("INSERT INTO message_log(at,type,channel,to_addr,to_name,lang,ok,reason,via,title,template,ref,by_user_id,test) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(nowIso(), r.type || "general", r.channel, r.to || null, r.name || null, r.lang || null, r.ok ? 1 : 0, r.reason ? String(r.reason).slice(0, 300) : null,
        r.via || null, r.title ? String(r.title).slice(0, 200) : null, r.template || null, r.ref || null, r.by || null, r.test ? 1 : 0);
    // keep the last 5000
    ctx.db.prepare("DELETE FROM message_log WHERE id <= (SELECT max(id) FROM message_log) - 5000").run();
  } catch (e) { console.error(`message log: ${e.message}`); }
}

const FOOT = { ar: "رسالة من بوابة الموارد البشرية", en: "A message from the HR portal" };
/** The e-mail: logo, title, the text, an optional button, in ONE language (Arabic right-to-left). */
export function mailLayout(ctx, { lang = "ar", title, text, button = null }) {
  const L = lang === "en" ? "en" : "ar", rtl = L === "ar";
  let co = null, logo = null;
  try { co = defaultCompany(ctx.db); logo = co && co.logo_file_id ? readRecFile(ctx, co.logo_file_id) : null; } catch { co = null; }
  const company = co ? (L === "en" ? co.name_en || co.name_ar : co.name_ar || co.name_en) || "" : "";
  const font = rtl ? "'Noto Kufi Arabic',Tahoma,Arial,sans-serif" : "'Noto Kufi Arabic',Arial,Helvetica,sans-serif";
  const html = `<!doctype html><html lang="${L}" dir="${rtl ? "rtl" : "ltr"}"><body style="margin:0;padding:0;background:#F4F6F5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6F5"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" dir="${rtl ? "rtl" : "ltr"}" style="max-width:600px;width:100%;background:#ffffff;border-radius:10px;font-family:${font};color:#122421;text-align:${rtl ? "right" : "left"}">
<tr><td style="padding:20px 24px;border-bottom:3px solid #DCB96B">${logo ? `<img src="cid:nama-logo" alt="${esc(company || "Nama")}" height="52" style="display:block;height:52px;border:0">` : `<b style="font-size:20px;color:#154540">${esc(company || "Nama")}</b>`}</td></tr>
<tr><td style="padding:24px"><h2 style="margin:0 0 12px;font-size:19px;color:#154540">${esc(title)}</h2>
<div style="font-size:15px;line-height:1.8;white-space:pre-line">${esc(text)}</div>
${button && button.url ? `<p style="margin:22px 0 4px"><a href="${esc(button.url)}" style="display:inline-block;background:#154540;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">${esc(button.label)}</a></p>` : ""}
</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #D3DDD9;font-size:12px;color:#5B6B68">${esc([company, FOOT[L]].filter(Boolean).join(" · "))}</td></tr>
</table></td></tr></table></body></html>`;
  const plain = [title, "", text, button && button.url ? `\n${button.label}: ${button.url}` : ""].join("\n").trim();
  return { subject: title, html, text: plain, attachments: logo ? [{ filename: "nama-logo.png", content: logo, contentType: "image/png", cid: "nama-logo" }] : [] };
}

/** Send one message by WhatsApp and/or e-mail as chosen for its type.
 *  type · lang ("ar"|"en": the person's language) · name · phone · email · ref (what it's about) · by (the user who sent it)
 *  wa: async () => {via, template, id} — sends the WhatsApp (omit when there is none for this message)
 *  mail: {title, text, button: {url, label}} in the person's language
 *  force: "email" (the "Send by e-mail" button) or "whatsapp" · mode: the channel chosen elsewhere (a notification's group)
 * Returns {via: "whatsapp"|"email"|"both"|null, mode, whatsapp: {ok, error, template}|null, email: {ok, error, to}|null}. */
export async function deliver(ctx, { type, lang = "ar", name = null, phone = null, email = null, wa = null, mail = null, force = null, mode: chosen = null, ref = null, by = null }) {
  const mode = force || chosen || channelOf(ctx.db, type), base = { type, lang, name, ref, by, title: mail && mail.title };
  const out = { via: null, mode, whatsapp: null, email: null };
  let waDown = false, waWhy = null;
  if (mode !== "email") {
    if (!wa) waDown = true; // no WhatsApp for this person (not in the audience, turned it off): not a failure
    else if (!waReady(ctx)) { waDown = true; waWhy = "WhatsApp is not set up"; out.whatsapp = { ok: false, error: waWhy }; }
    else if (digits(phone).length < 8) {
      waDown = true; waWhy = "No mobile number"; out.whatsapp = { ok: false, error: waWhy };
      logMessage(ctx, { ...base, channel: "whatsapp", to: phone, ok: false, reason: waWhy });
    } else {
      try {
        const r = await wa();
        out.whatsapp = { ok: true, template: r.template || null };
        logMessage(ctx, { ...base, channel: "whatsapp", to: digits(phone), ok: true, via: r.via, template: r.template || null });
      } catch (e) {
        waDown = true; waWhy = String(e.message || e).slice(0, 240); out.whatsapp = { ok: false, error: waWhy, code: e.code || null };
        logMessage(ctx, { ...base, channel: "whatsapp", to: digits(phone), ok: false, reason: waWhy, template: e.template || null });
      }
    }
  }
  if (mode !== "whatsapp" || waDown) {
    const after = mode === "whatsapp" && waWhy ? `WhatsApp didn't go (${waWhy}) — sent by e-mail instead` : null;
    // a failure is logged when nothing else reached the person — but not for every general notice to someone without an
    // address, or while no mailbox is connected (that would flood the log; the Settings card says it)
    const loud = !!force || mode === "email" || (mode === "whatsapp" && waDown) || !(out.whatsapp && out.whatsapp.ok);
    const quiet = type === "general" && !force;
    if (!mail) { /* no e-mail for this message */ }
    else if (!okEmail(email)) {
      out.email = { ok: false, error: "No e-mail address" };
      if (loud && !quiet) logMessage(ctx, { ...base, channel: "email", to: email, ok: false, reason: `No e-mail address${waWhy ? ` · WhatsApp: ${waWhy}` : ""}` });
    } else if (!mailReady(ctx)) {
      out.email = { ok: false, error: mailWhy(ctx), to: email };
      if (loud && !quiet) logMessage(ctx, { ...base, channel: "email", to: email, ok: false, reason: `${mailWhy(ctx)}${waWhy ? ` · WhatsApp: ${waWhy}` : ""}` });
    } else {
      try {
        const r = await sendMail(ctx, { to: email, ...mailLayout(ctx, { lang, ...mail }) });
        out.email = { ok: true, to: email, via: r.via };
        logMessage(ctx, { ...base, channel: "email", to: email, ok: true, via: r.via, reason: after });
      } catch (e) {
        out.email = { ok: false, error: String(e.message || e).slice(0, 240), to: email };
        logMessage(ctx, { ...base, channel: "email", to: email, ok: false, reason: `${out.email.error}${waWhy ? ` · WhatsApp: ${waWhy}` : ""}` });
      }
    }
  }
  const w = !!(out.whatsapp && out.whatsapp.ok), m = !!(out.email && out.email.ok);
  out.via = w && m ? "both" : w ? "whatsapp" : m ? "email" : null;
  return out;
}

/** Can the "Send by e-mail" button send to this address now? {email, email_ok, email_why} for the screens. */
export function emailState(ctx, email) {
  const e = String(email || "").trim();
  if (!okEmail(e)) return { email: e || null, email_ok: false, email_why: "no_email" };
  if (!mailReady(ctx)) return { email: e, email_ok: false, email_why: "no_mailbox" };
  return { email: e, email_ok: true, email_why: null };
}


/** Portal notifications (notify()): each person by WhatsApp and/or e-mail as THEY chose for the notification's group
 * (My notifications), else as Admin chose for it (the company default), in their language. Neither → nothing is sent
 * (the notification stays in the portal). WhatsApp only still falls back to e-mail when WhatsApp can't reach them. */
export function deliverNotice(ctx, ids, msg) {
  const url = (ctx.env.PUBLIC_URL || "").replace(/\/$/, "") + "/" + (msg.link || "");
  const group = groupOf(msg);
  const s = waRaw(ctx.db);
  for (const id of ids) {
    const u = ctx.db.prepare("SELECT u.id, u.lang, e.email, e.mobile, e.personal_phone, e.name_ar, e.name_en, e.notice_prefs FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.id=? AND u.active=1").get(id);
    if (!u) continue;
    const ch = channelsFor(ctx.db, u.notice_prefs, group);
    if (!ch.wa && !ch.email) continue; // the portal only
    const mode = ch.wa && ch.email ? "both" : ch.wa ? "whatsapp" : "email";
    let who = null; try { who = ch.wa ? waRecipient(ctx, id, s) : null; } catch { who = null; }
    const L = who ? who.lang : u.lang === "en" ? "en" : "ar", en = L === "en";
    const title = en ? msg.title_en : msg.title_ar, body = (en ? msg.body_en : msg.body_ar) || "";
    const job = deliver(ctx, { type: "general", mode, lang: L, name: en ? u.name_en || u.name_ar : u.name_ar || u.name_en, phone: who ? who.to : null, email: u.email,
      wa: who ? () => waSend(ctx, { to: who.to, lang: L, params: [title, body || "-", url] }, s) : null,
      mail: { title, text: body, button: { url, label: en ? "Open the HR portal" : "فتح بوابة الموارد البشرية" } }, ref: msg.link || null })
      .catch((e) => console.error(`notification to user ${id}: ${e.message}`));
    if (ctx.waJobs) ctx.waJobs.push(job); // tests wait for these
  }
}

/** Each WhatsApp template by its exact name and language code: approved, waiting, missing (iOmniHub can be checked;
 * Meta is checked when a message is sent — a refusal goes by e-mail and the log says why). */
async function templateCheck(ctx, fresh = true) {
  const s = waRaw(ctx.db);
  let list = null, error = null;
  if (s.provider === "iomnihub" && s.iomni.wabaId) { try { list = await ioTemplates(ctx, s, fresh); } catch (e) { error = e instanceof WaError ? e.message : String(e.message || e); } }
  const rows = [];
  // "general": the general template (portal notifications and the password reset link)
  for (const k of ["general", ...Object.keys(PURPOSES)]) {
    const p = k === "general" ? generalOf(s) : purposeOf(s, k);
    for (const l of ["ar", "en"]) {
      const side = p[l], row = { purpose: k, lang: l, name: side.name, code: side.lang };
      if (!side.name) row.status = "not_set";
      else if (!list) row.status = "not_checked";
      else {
        const same = list.filter((t) => t.name === side.name && !t.deleted), t = same.find((x) => x.language === side.lang);
        row.status = !same.length ? "missing" : !t ? "wrong_language" : t.status === "APPROVED" && t.active ? "approved" : "waiting";
        if (row.status === "wrong_language") row.found = same.map((x) => x.language).join(", ");
        if (t && row.status === "waiting") row.found = t.status;
      }
      rows.push(row);
    }
  }
  return { provider: s.provider, checked: !!list, error, rows };
}

export function registerMessages(api, ctx) {
  const { db } = ctx;
  ctx.deliverNotice = (ids, msg) => deliverNotice(ctx, ids, msg);
  const need = (sess) => { if (!can(sess, "settings.edit")) throw new HttpError(403, "forbidden", "You do not have permission for this"); };

  // WhatsApp, E-mail or Both for each message type, with its WhatsApp templates
  api.get("/api/settings/messages", (req, res) => {
    need(req.sess);
    const s = waRaw(db);
    // the last WhatsApp of each type: a failure shows next to its row (the e-mail went instead, when there is one)
    const last = (type) => { try { const r = db.prepare("SELECT at, ok, reason FROM message_log WHERE channel='whatsapp' AND type=? AND test=0 ORDER BY id DESC LIMIT 1").get(type); return r ? { at: r.at, ok: !!r.ok, reason: r.reason || null } : null; } catch { return null; } };
    send(req, res, 200, { types: MSG_TYPES.map((x) => ({ type: x.type, mode: channelOf(db, x.type), general: !x.purpose, last_wa: last(x.type),
      template: (({ ar, en }) => ({ ar, en }))(x.purpose ? purposeOf(s, x.purpose) : generalOf(s)) })),
      notice_groups: NOTICE_GROUPS.map((g) => ({ group: g, mode: noticeMode(db, g) })),
      whatsapp: waReady(ctx), email: msPublic(ctx), mail_ready: mailReady(ctx) });
  });
  api.put("/api/settings/messages", async (req, res) => {
    need(req.sess);
    const b = await readJson(req), cur = getSetting(db, "msg_channels", {}) || {}, next = { ...cur };
    for (const [k, v] of Object.entries(b.channels || {})) {
      if (!TYPES.has(k)) continue;
      if (!MODES.includes(v)) throw Object.assign(new HttpError(400, "invalid", "Choose WhatsApp, E-mail or Both"), { field: k });
      next[k] = v;
    }
    const gcur = getSetting(db, "notice_channels", {}) || {}, gnext = { ...gcur };
    for (const [k, v] of Object.entries(b.notice_groups || {})) {
      if (!NOTICE_GROUPS.includes(k)) continue;
      if (!NOTICE_MODES.includes(v)) throw Object.assign(new HttpError(400, "invalid", "Choose WhatsApp, E-mail, Both or Portal only"), { field: `group.${k}` });
      gnext[k] = v;
    }
    if (b.channels) { setSetting(db, "msg_channels", next); audit(db, req.sess.user.id, "settings.msg_channels", "settings", null, cur, next); }
    if (b.notice_groups) { setSetting(db, "notice_channels", gnext); audit(db, req.sess.user.id, "settings.notice_channels", "settings", null, gcur, gnext); }
    send(req, res, 200, { ok: true, channels: Object.fromEntries(MSG_TYPES.map((x) => [x.type, channelOf(db, x.type)])),
      notice_groups: NOTICE_GROUPS.map((g) => ({ group: g, mode: noticeMode(db, g) })) });
  });
  api.get("/api/settings/messages/templates", async (req, res) => { need(req.sess); send(req, res, 200, await templateCheck(ctx, req.query.get("cached") !== "1")); }); // ?cached=1: the list read in the last 10 minutes (when the page opens)
  // the one message log (newest first), filtered by channel, type or failed only
  api.get("/api/settings/messages/log", (req, res) => {
    need(req.sess);
    const q = req.query, where = [], args = [];
    if (["whatsapp", "email"].includes(q.get("channel"))) { where.push("channel=?"); args.push(q.get("channel")); }
    if (TYPES.has(q.get("type")) || q.get("type") === "test") { where.push("type=?"); args.push(q.get("type")); }
    if (q.get("failed") === "1") where.push("ok=0");
    const before = Number(q.get("before")) || 0; if (before) { where.push("id<?"); args.push(before); }
    const rows = db.prepare(`SELECT id, at, type, channel, to_addr "to", to_name name, lang, ok, reason, via, title, template, test FROM message_log ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT 51`).all(...args);
    send(req, res, 200, { items: rows.slice(0, 50).map((r) => ({ ...r, ok: !!r.ok, test: !!r.test })), more: rows.length > 50 });
  });
  // "Send a test to me": through the HR mailbox (or the server's SMTP when it isn't connected)
  api.post("/api/settings/email/test", async (req, res) => {
    need(req.sess);
    const b = await readJson(req), own = req.sess.employee ? (db.prepare("SELECT email FROM employees WHERE id=?").get(req.sess.employee.id) || {}).email : null;
    const to = String(b.to || own || "").trim(), lang = b.lang === "en" ? "en" : "ar";
    if (!okEmail(to)) throw Object.assign(new HttpError(400, "invalid", "Type the e-mail address to send the test to"), { field: "to" });
    const mail = lang === "en" ? { title: "Test e-mail from the HR portal", text: "If you can read this, e-mails from the HR portal work." }
      : { title: "رسالة تجريبية من بوابة الموارد البشرية", text: "إذا وصلتك هذه الرسالة فالبريد الإلكتروني من بوابة الموارد البشرية يعمل." };
    try { const r = await sendMail(ctx, { to, ...mailLayout(ctx, { lang, ...mail }) }); logMessage(ctx, { type: "test", channel: "email", to, lang, ok: true, via: r.via, title: mail.title, by: req.sess.user.id, test: true }); send(req, res, 200, { ok: true, to, via: r.via }); }
    catch (e) { logMessage(ctx, { type: "test", channel: "email", to, lang, ok: false, reason: e.message, title: mail.title, by: req.sess.user.id, test: true }); send(req, res, 200, { ok: false, to, error: String(e.message).slice(0, 300) }); }
  });
}
