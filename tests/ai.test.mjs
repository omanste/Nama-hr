// AI for the ID reader (Settings › AI & ID reader): Admin only; the key is sealed and never returned; each provider
// keeps its own key and model; the reader asks the chosen AI first and falls back to our own reader; what the AI says is
// checked (our check digits decide "verified"). The four providers are fake local servers here — no real AI is called.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { checkRead, jsonFrom, seal, unseal } from "../server/ai.mjs";
import { recommendedFor } from "../server/ai-models.mjs";

// the made-up sample card's "<<<" lines (valid check digits)
const MRZ = ["I<OMN98765432<2<<<<<<<<<<<<<<<", "9002155M3006106OMN<<<<<<<<<<<2", "SAMPLE<SALIM<TEST<PERSON<<<<<<"];
const ANSWER = { kind: "id", civil_id: "98765432", name_en: "SAMPLE SALIM TEST PERSON", name_ar: "عينة سالم تجربة الشخص", dob: "1990-02-15", expiry: "2030-06-10", gender: "male", nationality: "OM", mrz: MRZ };
const KEY = "sk-test-0123456789abcdefWXYZ";

let t, admin, hr, staff, fake, seen = [], mode = "ok";
before(async () => {
  // one fake server answers like each provider would (the path tells which)
  fake = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => { body += c; });
    req.on("end", () => {
      seen.push({ url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null });
      const out = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
      const auth = req.headers.authorization || req.headers["x-api-key"] || req.headers["x-goog-api-key"] || "";
      if (!auth.includes(KEY) && !req.url.startsWith("/openrouter/models")) return out(401, { error: { message: `Incorrect API key provided: ${auth.replace(/^Bearer /, "")}` } });
      if (mode === "500") return out(500, { error: { message: "boom" } });
      const text = mode === "junk" ? "I can't read that." : "Here it is:\n```json\n" + JSON.stringify(ANSWER) + "\n```";
      if (req.url.startsWith("/openrouter/models")) return out(200, { data: [{ id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash", architecture: { input_modalities: ["text", "image"] } }, { id: "google/gemini-2.5-flash", architecture: { input_modalities: ["image"] } }, { id: "some/text-only", architecture: { input_modalities: ["text"] } }] });
      if (req.url.startsWith("/gemini/models?")) return out(200, { models: [{ name: "models/gemini-3.8-flash", displayName: "Gemini 3.8 Flash", supportedGenerationMethods: ["generateContent"] }, { name: "models/gemini-3.1-pro", supportedGenerationMethods: ["generateContent"] }, { name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] }] });
      if (req.url.includes(":generateContent")) return out(200, { candidates: [{ content: { parts: [{ text }] } }] });
      if (req.url.endsWith("/chat/completions")) return out(200, { choices: [{ message: { content: text } }] });
      if (req.url.endsWith("/messages")) return out(200, { stop_reason: "end_turn", content: [{ type: "text", text }] });
      out(404, { error: { message: "not found" } });
    });
  });
  await new Promise((r) => fake.listen(0, r));
  const b = `http://127.0.0.1:${fake.address().port}`;
  t = await boot({ FAKE_TODAY: "2026-11-30" });
  t.app.ctx.aiBases = { openrouter: `${b}/openrouter`, openai: `${b}/openai`, gemini: `${b}/gemini`, anthropic: `${b}/anthropic` };
  admin = await adminClient(t.base);
  hr = await makePerson(t.base, admin, { emp_no: "NAMA-801", name_ar: "موارد", name_en: "HR Person", join_date: "2022-01-01" }, "hr");
  staff = await makePerson(t.base, admin, { emp_no: "NAMA-802", name_ar: "موظف", name_en: "Staff Person", join_date: "2022-01-01" }, "staff");
});
after(async () => { await t.close(); fake.close(); });

test("only Admin reads or changes the AI settings; it starts off", async () => {
  for (const c of [hr.c, staff.c]) {
    assert.equal((await c.get("/api/settings/ai")).status, 403);
    assert.equal((await c.put("/api/settings/ai", { provider: "gemini", enabled: true })).status, 403);
    assert.equal((await c.post("/api/settings/ai/test", {})).status, 403);
  }
  const s = (await admin.get("/api/settings/ai")).data;
  assert.equal(s.enabled, false); assert.equal(s.active, null);
  assert.deepEqual(Object.keys(s.keys).sort(), ["anthropic", "gemini", "openai", "openrouter"]);
  assert.ok(s.model.anthropic && s.model.gemini, "each provider starts with its recommended model");
});

test("a key is sealed, never returned, and each provider keeps its own", async () => {
  assert.equal((await admin.put("/api/settings/ai", { provider: "gemini", enabled: true })).status, 400, "no key yet: can't turn on");
  assert.equal((await admin.put("/api/settings/ai", { provider: "gemini", key: "short" })).status, 400);
  let r = await admin.put("/api/settings/ai", { provider: "gemini", key: KEY });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.keys.gemini, { saved: true, last4: "WXYZ", usable: true });
  assert.ok(!JSON.stringify(r.data).includes(KEY), "the key never comes back");
  assert.equal(r.data.enabled, false, "saving a key doesn't turn AI on");
  const stored = t.db.prepare("SELECT value FROM settings WHERE key='ai'").get().value;
  assert.ok(!stored.includes(KEY) && !stored.includes("0123456789abcdef"), "the database holds only the sealed key");
  assert.ok(fs.existsSync(path.join(t.dataDir, ".ai-master")), "the master key is a file outside the database");
  r = await admin.put("/api/settings/ai", { provider: "anthropic", key: KEY.replace("WXYZ", "ABCD"), model: "claude-haiku-5-5" });
  assert.equal(r.data.keys.anthropic.last4, "ABCD"); assert.equal(r.data.keys.gemini.last4, "WXYZ", "the other provider's key stays");
  assert.equal(r.data.provider, "gemini", "editing a provider doesn't switch to it");
  r = await admin.put("/api/settings/ai", { provider: "anthropic", clear_key: true });
  assert.equal(r.data.keys.anthropic.saved, false);
  const audit = t.db.prepare("SELECT before AS b, after AS a FROM audit_log WHERE action='settings.ai'").all();
  assert.ok(audit.length >= 3 && audit.every((a) => !String(a.b + a.a).includes(KEY)), "the audit log names the change, not the key");
});

test("seal / unseal: a key sealed on another server can't be opened here", () => {
  const ctx = { env: {}, dataDir: t.dataDir };
  const box = seal(ctx, KEY);
  assert.equal(unseal(ctx, box), KEY);
  assert.equal(unseal({ env: { AI_SECRET: "another server" }, dataDir: t.dataDir }, box), null);
});

test("the model list: the provider's models with the recommended ones on top (newest version)", async () => {
  let m = (await admin.get("/api/settings/ai/models?provider=gemini")).data;
  assert.equal(m.live, true);
  assert.equal(m.recommended[0].id, "gemini-3.8-flash"); assert.equal(m.recommended[0].tag, "best");
  assert.ok(m.recommended.some((x) => x.id === "gemini-3.1-pro" && x.tag === "accurate"));
  assert.ok(!m.others.some((x) => /embedding/.test(x.id)));
  m = (await admin.get("/api/settings/ai/models?provider=openrouter")).data; // OpenRouter's list needs no key
  assert.equal(m.recommended[0].id, "google/gemini-3.8-flash", "3.8 is newer than 2.5");
  assert.ok(!m.others.some((x) => x.id === "some/text-only"), "only models that read images");
  m = (await admin.get("/api/settings/ai/models?provider=openai")).data; // no key: the defaults, and typing a name
  assert.equal(m.live, false); assert.equal(m.recommended.length, 3);
  assert.equal((await admin.get("/api/settings/ai/models?provider=nope")).status, 400);
});

test("Test reads the sample card; a wrong key is told in plain words without echoing it", async () => {
  await admin.put("/api/settings/ai", { provider: "gemini", model: "gemini-3.8-flash" });
  let r = (await admin.post("/api/settings/ai/test", { provider: "gemini" })).data;
  assert.equal(r.ok, true); assert.equal(r.found.civil_id, "98765432"); assert.ok(r.found.verified.includes("expiry"));
  const call = seen.at(-1);
  assert.match(call.url, /\/gemini\/models\/gemini-3\.8-flash:generateContent$/);
  assert.equal(call.body.contents[0].parts[1].inline_data.mime_type, "image/png");
  await admin.put("/api/settings/ai", { provider: "openai", key: "sk-wrong-key-000000000000" });
  r = (await admin.post("/api/settings/ai/test", { provider: "openai" })).data;
  assert.equal(r.ok, false); assert.equal(r.code, "bad_key"); assert.match(r.message_en, /refused/); assert.ok(r.message_ar);
  assert.ok(!r.detail.includes("sk-wrong-key"), "the provider's error doesn't show the key");
  assert.equal((await admin.post("/api/settings/ai/test", { provider: "anthropic" })).data.error, "no_key");
});

test("each provider is called in its own format", async () => {
  const png = fs.readFileSync(new URL("../server/ai-sample.png", import.meta.url));
  for (const p of ["openrouter", "openai", "anthropic"]) {
    await admin.put("/api/settings/ai", { provider: p, key: KEY });
    const r = (await admin.post("/api/settings/ai/test", { provider: p })).data;
    assert.equal(r.ok, true, p);
    const c = seen.at(-1);
    if (p === "anthropic") {
      assert.ok(c.url.endsWith("/anthropic/messages")); assert.equal(c.headers["x-api-key"], KEY); assert.ok(c.headers["anthropic-version"]);
      assert.equal(c.body.messages[0].content[0].source.data, png.toString("base64"));
    } else {
      assert.ok(c.url.endsWith(`/${p}/chat/completions`)); assert.equal(c.headers.authorization, `Bearer ${KEY}`);
      assert.match(c.body.messages[0].content[1].image_url.url, /^data:image\/png;base64,/);
    }
  }
});

test("the ID reader asks the AI first and falls back to our reader; values are checked", async () => {
  // our own reader (a stand-in here) — used when the AI is off or fails
  t.app.ctx.readDocument = async () => ({ found: { civil_id: "11112222", verified: [] }, text: "" });
  t.app.ctx.env.OCR = "on";
  const upload = async () => (await hr.c.upload(`/api/employees/${staff.emp.id}/files?kind=doc&doc_type=civil_id&name=id.png`, fs.readFileSync(new URL("../server/ai-sample.png", import.meta.url)), "image/png")).data;
  let r = await upload();
  assert.equal(r.read.read_by, "local"); assert.equal(r.read.civil_id, "11112222", "AI off: our reader");
  await admin.put("/api/settings/ai", { provider: "gemini", use: true, enabled: true });
  assert.equal((await admin.get("/api/settings/ai")).data.active.provider, "gemini");
  r = await upload();
  assert.equal(r.read.read_by, "ai:gemini/gemini-3.8-flash");
  assert.equal(r.read.civil_id, "98765432"); assert.equal(r.read.name_ar, "عينة سالم تجربة الشخص"); assert.equal(r.read.expiry, "2030-06-10");
  assert.ok(r.read.verified.includes("dob") && r.read.verified.includes("expiry"), "confirmed by our check digits");
  const stored = JSON.parse(t.db.prepare("SELECT extracted FROM files WHERE id=?").get(r.file.id).extracted);
  assert.equal(stored.read_by, "ai:gemini/gemini-3.8-flash", "how it was read is kept on the file");
  for (const m of ["500", "junk"]) {
    mode = m;
    r = await upload();
    assert.equal(r.read.read_by, "local", `AI ${m}: our reader takes over`);
  }
  mode = "ok";
  // removing the key in use turns AI off
  const s = (await admin.put("/api/settings/ai", { provider: "gemini", clear_key: true })).data;
  assert.equal(s.enabled, false); assert.equal(s.active, null);
  t.app.ctx.env.OCR = "off"; delete t.app.ctx.readDocument;
});

test("checkRead keeps only what passes; the AI's word alone is never 'verified'", () => {
  const r = checkRead({ kind: "id", civil_id: "12 34", dob: "1990-02-31", expiry: "2031-01-05", gender: "M", nationality: "Omani", name_en: "Ali <script>", name_ar: "علي بن سالم", passport_no: "A1234567" });
  assert.equal(r.civil_id, undefined, "too short"); assert.equal(r.dob, undefined, "not a real date");
  assert.equal(r.expiry, "2031-01-05"); assert.equal(r.gender, undefined); assert.equal(r.nationality, "OM");
  assert.equal(r.name_en, undefined); assert.equal(r.name_ar, "علي بن سالم"); assert.deepEqual(r.verified, []);
  // "<<<" lines that disagree with what the AI typed: the check-digit-confirmed value wins
  const w = checkRead({ ...ANSWER, expiry: "2031-01-01" });
  assert.equal(w.expiry, "2030-06-10"); assert.ok(w.verified.includes("expiry"));
  assert.equal(w.name_en, "Sample Salim Test Person");
  assert.deepEqual(jsonFrom("```json\n{\"a\":1}\n```"), { a: 1 }); assert.equal(jsonFrom("no json"), null);
});

test("recommendations follow the provider's newest model, with fallbacks offline", () => {
  assert.equal(recommendedFor("anthropic", ["claude-sonnet-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5"])[0].id, "claude-sonnet-5-5");
  assert.equal(recommendedFor("openai", ["gpt-6.2-mini", "gpt-5-mini", "gpt-6.2", "gpt-6.2-nano"])[0].id, "gpt-6.2-mini");
  assert.equal(recommendedFor("openai", ["gpt-6.2-mini", "gpt-5-mini", "gpt-6.2", "gpt-6.2-nano"])[2].id, "gpt-6.2");
  assert.equal(recommendedFor("gemini")[0].id, "gemini-flash-latest");
});
