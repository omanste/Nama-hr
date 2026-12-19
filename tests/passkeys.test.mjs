// Passkeys for signing in (secure sign-in, phase 3): added once signed in, then "Sign in with Face ID / fingerprint" opens
// a session with no password and no code; only the public key is stored; the person and Admin remove them; Admin accounts
// don't get one; check-in phones are a separate thing. A small software authenticator stands in for the device.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { boot, client, adminClient } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";

// ---- a minimal CBOR encoder (maps, byte / text strings, integers) ----
function cbor(v) {
  const head = (major, n) => n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : n < 65536 ? Buffer.from([(major << 5) | 25, n >> 8, n & 255]) : Buffer.concat([Buffer.from([(major << 5) | 26]), (() => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; })()]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === "string") { const b = Buffer.from(v, "utf8"); return Buffer.concat([head(3, b.length), b]); }
  if (Number.isInteger(v)) return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error("cbor: unsupported");
}
const sha = (b) => crypto.createHash("sha256").update(b).digest();
const b64u = (b) => Buffer.from(b).toString("base64url");

/** A phone: one key pair, a counter, and the site it was registered on. */
function phone(handle = null) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }), credId = crypto.randomBytes(16);
  let count = 0;
  const authData = (rpId, attested) => {
    const flags = 0x01 | 0x04 | (attested ? 0x40 : 0); // user present, user verified (Face ID), attested data
    const c = Buffer.alloc(4); c.writeUInt32BE(++count);
    const parts = [sha(Buffer.from(rpId)), Buffer.from([flags]), c];
    if (attested) {
      const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
      const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]));
      parts.push(Buffer.alloc(16), len, credId, cose);
    }
    return Buffer.concat(parts);
  };
  return {
    id: b64u(credId),
    create(opts, origin) {
      const client = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: opts.challenge, origin, crossOrigin: false }));
      const att = cbor(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", authData(opts.rp.id, true)]]));
      return { id: b64u(credId), rawId: b64u(credId), type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform",
        response: { clientDataJSON: b64u(client), attestationObject: b64u(att), transports: ["internal"] } };
    },
    get(opts, origin, { key = privateKey } = {}) {
      const client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: opts.challenge, origin, crossOrigin: false }));
      const ad = authData(opts.rpId, false);
      const signature = crypto.sign("sha256", Buffer.concat([ad, sha(client)]), key);
      return { id: b64u(credId), rawId: b64u(credId), type: "public-key", clientExtensionResults: {},
        response: { clientDataJSON: b64u(client), authenticatorData: b64u(ad), signature: b64u(signature), ...(handle ? { userHandle: b64u(Buffer.from(handle)) } : {}) } };
    },
  };
}

let t, admin, sara, mails = [];
const PW = "Desert-Rose#2026x";
before(async () => {
  setTransport(async (m) => { mails.push(m); });
  t = await boot({ TWOFA_OFF: "0" });
  admin = await adminClient(t.base);
  const e = (await admin.post("/api/employees", { emp_no: "P-1", name_ar: "سارة", name_en: "Sara Passkey", email: "sara.passkey@nama.example", join_date: "2024-01-01" })).data.employee;
  const u = (await admin.post("/api/users", { username: "p-1", role: "staff", employee_id: e.id })).data.user;
  await admin.post(`/api/users/${u.id}/reset`, { password: PW, must_change: false });
  // a session for Sara (her two-step set-up done through the e-mail code)
  const c = client(t.base);
  const r = await c.post("/api/login", { login: "P-1", password: PW });
  await c.post("/api/login/2fa/setup", { challenge: r.data.challenge, method: "email" });
  const code = [...t.app.ctx.sentCodes].reverse().find((x) => x.userId === u.id).code;
  assert.equal((await c.post("/api/login/2fa/setup/confirm", { challenge: r.data.challenge, code })).status, 200);
  sara = { c, user: u, emp: e, ph: phone(`nama-signin-${u.id}`) };
});
after(async () => { setTransport(null); await t.close(); });

const add = async (p, ph) => { const o = (await p.c.post("/api/me/passkeys/options", {})).data; return p.c.post("/api/me/passkeys", ph.create(o, t.base)); };
const signIn = async (c, ph, opts = {}) => {
  const o = (await c.post("/api/login/passkey/options", {})).data;
  return c.post("/api/login/passkey", { challengeId: o.challengeId, response: ph.get(o.options, t.base, opts), remember: !!opts.remember });
};

test("Admin accounts don't get a passkey; they sign in as before", async () => {
  assert.equal((await admin.get("/api/me/passkeys")).data.allowed, false);
  assert.equal((await admin.post("/api/me/passkeys/options", {})).status, 409);
});

test("add a passkey once signed in: only the public key is kept, the person is told, it is audited", async () => {
  mails.length = 0;
  const r = await add(sara, sara.ph);
  assert.equal(r.status, 201); assert.equal(r.data.items.length, 1);
  const row = t.db.prepare("SELECT * FROM passkeys WHERE user_id=?").get(sara.user.id);
  assert.ok(row.public_key && row.rp_id); assert.deepEqual(Object.keys(row).sort(), ["backed_up", "counter", "created_at", "cred_id", "device_name", "id", "last_used_at", "public_key", "rp_id", "transports", "user_id"]);
  await Promise.all(t.app.ctx.waJobs || []);
  assert.ok(mails.some((m) => String(m.to).includes("sara.passkey")), "an e-mail about the new passkey");
  assert.ok(t.db.prepare("SELECT 1 FROM audit_log WHERE action='passkey.add'").get());
  assert.equal(t.db.prepare("SELECT count(*) n FROM webauthn_creds").get().n, 0, "check-in phones are untouched");
  // the same device again is refused by the browser (excludeCredentials) — and by the server
  const o = (await sara.c.post("/api/me/passkeys/options", {})).data;
  assert.equal(o.excludeCredentials.length, 1);
  assert.equal((await sara.c.post("/api/me/passkeys", sara.ph.create(o, t.base))).status, 409);
});

test("sign in with the passkey: no password, no code; logged as 'passkey'; Remember me", async () => {
  const c = client(t.base);
  const r = await signIn(c, sara.ph, { remember: true });
  assert.equal(r.status, 200); assert.equal(r.data.user.id, sara.user.id);
  assert.equal((await c.get("/api/me")).status, 200);
  assert.equal(t.db.prepare("SELECT method FROM login_log WHERE user_id=? ORDER BY id DESC LIMIT 1").get(sara.user.id).method, "passkey");
  assert.ok(t.db.prepare("SELECT max_ms FROM sessions WHERE user_id=? ORDER BY created_at DESC LIMIT 1").get(sara.user.id).max_ms > 0);
  assert.ok(t.db.prepare("SELECT last_used_at FROM passkeys WHERE user_id=?").get(sara.user.id).last_used_at);
});

test("refused: an unknown key, a wrong signature, a used challenge; no account list is given out", async () => {
  const c = client(t.base);
  assert.equal((await signIn(c, phone("x"))).data.error, "passkey_unknown");
  const bad = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
  const r = await signIn(c, sara.ph, { key: bad });
  assert.equal(r.status, 403);
  assert.equal(t.db.prepare("SELECT reason FROM login_log WHERE user_id=? ORDER BY id DESC LIMIT 1").get(sara.user.id).reason, "bad_passkey");
  const o = (await c.post("/api/login/passkey/options", {})).data;
  const ans = { challengeId: o.challengeId, response: sara.ph.get(o.options, t.base) };
  assert.equal((await c.post("/api/login/passkey", ans)).status, 200);
  assert.equal((await c.post("/api/login/passkey", ans)).data.error, "signin_expired", "a challenge works once");
  const hy = (await c.post("/api/login/passkey/options", { hybrid: true })).data;
  assert.deepEqual(hy.options.hints, ["hybrid"], "the phone QR on a computer");
  assert.deepEqual(hy.options.allowCredentials, [], "the device offers its own keys: no account list is given out");
});

test("Admin sees the passkeys in Security and the Users list, removes one (audited, the person told); 2FA reset removes them all", async () => {
  const list = (await admin.get("/api/users")).data.items.find((u) => u.id === sara.user.id);
  assert.equal(list.passkeys, 1);
  const sec = (await admin.get(`/api/users/${sara.user.id}/security`)).data;
  assert.equal(sec.passkeys.length, 1);
  assert.equal((await sara.c.del(`/api/users/${sara.user.id}/passkeys/${sec.passkeys[0].id}`)).status, 403, "Admin only");
  mails.length = 0;
  assert.equal((await admin.del(`/api/users/${sara.user.id}/passkeys/${sec.passkeys[0].id}`)).status, 200);
  await Promise.all(t.app.ctx.waJobs || []);
  assert.ok(mails.some((m) => String(m.to).includes("sara.passkey")));
  assert.equal((await signIn(client(t.base), sara.ph)).data.error, "passkey_unknown");
  // her own: add, remove; then add again and a 2FA reset clears it
  const c = client(t.base); const r = await c.post("/api/login", { login: "P-1", password: PW });
  const code = [...t.app.ctx.sentCodes].reverse().find((x) => x.userId === sara.user.id).code;
  assert.equal((await c.post("/api/login/2fa", { challenge: r.data.challenge, code })).status, 200);
  sara.c = c;
  const ph2 = phone(`nama-signin-${sara.user.id}`);
  const id = (await add(sara, ph2)).data.items[0].id;
  assert.equal((await c.del(`/api/me/passkeys/${id}`)).status, 200);
  await add(sara, ph2);
  assert.equal((await admin.post(`/api/users/${sara.user.id}/2fa/reset`, {})).status, 200);
  assert.equal(t.db.prepare("SELECT count(*) n FROM passkeys WHERE user_id=?").get(sara.user.id).n, 0);
});
