// «Why is my compliance X%?»: the reasons add up to the same rate as the server's summary.
import { test } from "node:test";
import assert from "node:assert/strict";
import { complianceWhy } from "../public/js/att-why.js";
import { summarize } from "../server/attendance.mjs";

const D = (date, status, more = {}) => ({ date, status, late: 0, early: 0, ...more });
const days = [
  D("2026-11-01", "present"), D("2026-11-02", "present", { late: 20 }), D("2026-11-03", "present", { early: 30 }),
  D("2026-11-04", "present", { late: 10, early: 5 }), D("2026-11-05", "missing", { missing: "out" }), D("2026-11-08", "absent"),
  D("2026-11-09", "pending"), D("2026-11-10", "leave", { leave: "annual" }), D("2026-11-11", "mission"), D("2026-11-06", "rest"),
  D("2026-11-15", "present", { late: 25 }), D("2026-11-16", "present"), D("2026-11-22", "missing", { late: 40, missing: "out" }),
];

test("the reasons, days and the rate match summarize()", () => {
  const w = complianceWhy(days), s = summarize(days);
  assert.equal(w.workDays, s.workDays); assert.equal(w.onTime, s.onTime); assert.equal(w.rate, s.compliance);
  assert.equal(w.lost, 8);
  const r = Object.fromEntries(w.reasons.map((x) => [x.key, x]));
  assert.deepEqual(r.late.days, ["2026-11-02", "2026-11-04", "2026-11-15", "2026-11-22"]);
  assert.equal(r.late.minutes, 95); assert.equal(r.late.days.length, s.late);
  assert.deepEqual(r.early.days, ["2026-11-03", "2026-11-04"]);
  assert.deepEqual(r.missing.days, ["2026-11-05", "2026-11-22"]);
  assert.deepEqual(r.absent.days, ["2026-11-08"]); assert.deepEqual(r.pending.days, ["2026-11-09"]);
  assert.equal(w.reasons[0].key, "late"); // worst first
  assert.equal(r.late.pct, Math.round((4 / 10) * 1000) / 10);
  assert.ok(!days.filter((d) => ["leave", "mission", "rest"].includes(d.status)).some((d) => w.reasons.some((x) => x.days.includes(d.date))));
  // 2026-11-15 and 2026-11-22 are Sundays: the late pattern
  assert.deepEqual([w.pattern.day, w.pattern.count], [0, 2]);
  assert.deepEqual(w.target, { pct: 90, maxLost: 1 });
});

test("a full month has no reasons; no work days, nothing", () => {
  const w = complianceWhy([D("2026-11-01", "present"), D("2026-11-02", "leave")]);
  assert.equal(w.lost, 0); assert.equal(w.rate, 100); assert.deepEqual(w.reasons, []); assert.equal(w.target, null);
  assert.equal(complianceWhy([D("2026-11-01", "rest")]).workDays, 0);
});
