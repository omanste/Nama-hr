import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { boot, client } from "./helpers.mjs";

let t;
before(async () => { t = await boot(); });
after(async () => { await t.close(); });

test("health endpoint reports ok and environment", async () => {
  const r = await client(t.base).get("/api/health");
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
  assert.equal(r.data.env, "test");
});

test("root serves the Arabic app shell", async () => {
  const r = await client(t.base).get("/");
  assert.equal(r.status, 200);
  assert.match(r.data, /lang="ar"/);
});

test("unknown api route without a session is a JSON 401", async () => {
  const r = await client(t.base).get("/api/nope");
  assert.equal(r.status, 401);
  assert.equal(r.data.error, "unauthorized");
});

test("path traversal outside public is refused", async () => {
  const r = await fetch(t.base + "/..%2f..%2fetc/passwd");
  assert.ok([403, 404].includes(r.status));
});

test("every API answer carries the build version the pages are stamped with (an open page moves to a new deploy)", async () => {
  const page = await client(t.base).get("/");
  const v = /\/js\/app\.js\?v=([0-9a-f]+)/.exec(page.data)[1];
  const h = await client(t.base).get("/api/health");
  assert.equal(h.data.version, v);
  assert.equal(h.headers.get("x-app-version"), v);
  const denied = await client(t.base).get("/api/me");
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get("x-app-version"), v, "also on errors");
  const js = await fetch(`${t.base}/js/api.js?v=${v}`).then((r) => r.text());
  assert.match(js, /x-app-version/);
});
