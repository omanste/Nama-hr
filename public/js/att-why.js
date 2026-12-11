// "Why is my compliance rate what it is?" — the days that weren't counted on time, by reason, worst first (no DOM: unit-tested).
// The same rule as summarize() in server/attendance.mjs: compliance = days on time ÷ work days; a work day is present, missing,
// absent or pending; on time = present with no lateness and no early exit. Approved leave and tasks aren't work days.
export const WHY_ORDER = ["late", "early", "short", "missing", "absent", "pending"];
export const WHY_TARGET = 90; // the next month's goal shown on the card

/** { workDays, onTime, lost, rate, reasons:[{key, days, minutes, pct}], pattern:{day, count}|null, target:{pct, maxLost}|null } */
export function complianceWhy(days) {
  const work = days.filter((d) => ["present", "missing", "absent", "pending"].includes(d.status));
  const onTime = work.filter((d) => d.status === "present" && !d.late && !d.early && !d.short).length;
  const by = Object.fromEntries(WHY_ORDER.map((k) => [k, { key: k, days: [], minutes: 0 }]));
  for (const d of work) {
    const counted = d.status === "present" || d.status === "missing";
    if (counted && d.late) { by.late.days.push(d.date); by.late.minutes += d.late; }
    if (counted && d.early) { by.early.days.push(d.date); by.early.minutes += d.early; }
    if (counted && d.short) { by.short.days.push(d.date); by.short.minutes += d.short; } // Fully flexible: short of the day's hours
    if (d.status === "missing" || d.status === "absent" || d.status === "pending") by[d.status].days.push(d.date);
  }
  const workDays = work.length, pct = (n) => (workDays ? Math.round((n / workDays) * 1000) / 10 : 0);
  const reasons = WHY_ORDER.map((k) => by[k]).filter((r) => r.days.length).map((r) => ({ ...r, pct: pct(r.days.length) }))
    .sort((a, b) => b.days.length - a.days.length || WHY_ORDER.indexOf(a.key) - WHY_ORDER.indexOf(b.key));
  // the weekday most late days fall on (2 or more, and more than any other day)
  const wd = new Map();
  for (const d of by.late.days) { const k = new Date(d + "T00:00:00Z").getUTCDay(); wd.set(k, (wd.get(k) || 0) + 1); }
  const top = [...wd.entries()].sort((a, b) => b[1] - a[1]);
  const pattern = top.length && top[0][1] >= 2 && (top.length === 1 || top[0][1] > top[1][1]) ? { day: top[0][0], date: by.late.days.find((d) => new Date(d + "T00:00:00Z").getUTCDay() === top[0][0]), count: top[0][1] } : null;
  const rate = workDays ? pct(onTime) : null;
  const target = workDays && rate < WHY_TARGET ? { pct: WHY_TARGET, maxLost: Math.floor(workDays * (100 - WHY_TARGET) / 100) } : null;
  return { workDays, onTime, lost: workDays - onTime, rate, reasons, pattern, target };
}
