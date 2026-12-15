import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson, client } from "./helpers.mjs";

test("dev: staff pick their name; the shared password works once, then their own password only", async () => {
  const t = await boot({ APP_ENV: "dev" });
  try {
    const admin = await adminClient(t.base);
    const a = (await admin.post("/api/employees", { name_ar: "جهينة", name_en: "Juhaina", join_date: "2022-01-01" })).data.employee;
    const hr = await makePerson(t.base, admin, { emp_no: "H1", name_ar: "الموارد", join_date: "2020-01-01" }, "hr");
    const opts = (await client(t.base).get("/api/login-options")).data;
    assert.equal(opts.devStaffList, true);
    assert.ok(opts.people.some((p) => p.id === a.id));
    const c = client(t.base);
    assert.equal((await c.post("/api/login", { employee_id: a.id, password: "wrong" })).status, 401);
    const r = await c.post("/api/login", { employee_id: a.id, password: "2026" });
    assert.equal(r.status, 200);
    assert.equal(r.data.mustChange, true, "the shared password once: choose your own now");
    assert.equal(r.data.user.role, "staff");
    assert.equal((await c.get("/api/leave/balance")).status === 403 || (await c.get("/api/requests")).status === 403, true, "nothing else until a password is chosen");
    assert.equal((await c.post("/api/me/password", { current: "2026", next: "Juhaina#Own1" })).status, 200);
    assert.equal((await c.get("/api/me")).data.employee.id, a.id);
    // from now on: the shared password is closed for her; her own password works from the list and with the username
    assert.equal((await client(t.base).post("/api/login", { employee_id: a.id, password: "2026" })).status, 401);
    const again = await client(t.base).post("/api/login", { employee_id: a.id, password: "Juhaina#Own1" });
    assert.equal(again.status, 200); assert.equal(again.data.mustChange, false); assert.equal(again.data.user.id, r.data.user.id);
    assert.equal((await client(t.base).post("/api/login", { username: r.data.user.username, password: "Juhaina#Own1" })).status, 200);
    // HR's login already has its own password (chosen at the first sign-in): the shared one doesn't open it
    assert.equal((await client(t.base).post("/api/login", { employee_id: hr.emp.id, password: "2026" })).status, 401);
    assert.equal((await client(t.base).post("/api/login", { employee_id: hr.emp.id, password: "Passw0rd!" + hr.emp.id })).data.user.role, "hr");
  } finally { await t.close(); }
});

test("dev: admin accounts never open with the shared password", async () => {
  const t = await boot({ APP_ENV: "dev" });
  try {
    const admin = await adminClient(t.base);
    const e = await makePerson(t.base, admin, { emp_no: "X1", name_ar: "مسؤول", join_date: "2020-01-01" }, "admin");
    assert.equal((await client(t.base).post("/api/login", { employee_id: e.emp.id, password: "2026" })).status, 401);
    assert.equal((await client(t.base).post("/api/login", { username: "admin", password: "2026" })).status, 401);
  } finally { await t.close(); }
});

test("production: no staff list and no shared password, even if the setting is present", async () => {
  const t = await boot({ APP_ENV: "production", DEV_SHARED_PASSWORD: "2026" });
  try {
    const admin = await adminClient(t.base);
    const a = (await admin.post("/api/employees", { name_ar: "جهينة", join_date: "2022-01-01" })).data.employee;
    const opts = (await client(t.base).get("/api/login-options")).data;
    assert.equal(opts.devStaffList, false);
    assert.equal(opts.people, undefined);
    assert.equal((await client(t.base).post("/api/login", { employee_id: a.id, password: "2026" })).status, 401);
  } finally { await t.close(); }
});

test("dev: the shared password can be switched off", async () => {
  const t = await boot({ APP_ENV: "dev", DEV_SHARED_PASSWORD: "" });
  try { assert.equal((await client(t.base).get("/api/login-options")).data.devStaffList, false); } finally { await t.close(); }
});
