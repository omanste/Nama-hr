// End-to-end (Playwright): the online check-in log's PDF and Excel follow the page's filters and are grouped —
// all staff over a range: a summary (one row per employee by staff ID, a totals row) then one report per employee;
// all staff on one day: one table by staff ID, people with no online check-in that day at the end ("No record");
// one employee: that employee's report. Days that need attention are tinted, the reason written in the status column.
// A department filter narrows everything; a manager only ever gets their team. Made-up people only.
// Run: npm run test:e2e
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
import { boot, adminClient, makePerson } from "./helpers.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
// the portal's own copies of the spreadsheet and zip readers (browser scripts), loaded here to read the files
const vendor = (file, name) => { const g = { setImmediate, setTimeout, clearTimeout }; vm.createContext(g); vm.runInContext(fs.readFileSync(new URL(`../public/vendor/${file}`, import.meta.url), "utf8"), g); return g[name]; };
const XLSX = vendor("xlsx.full.min.js", "XLSX"), JSZip = vendor("jszip.min.js", "JSZip");
const t = await boot({ FAKE_TODAY: "2026-12-19" });
const browser = await chromium.launch();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ol-files-"));
try {
  const admin = await adminClient(t.base);
  const sales = (await admin.post("/api/departments", { name_ar: "المبيعات", name_en: "Sales" })).data.department;
  const fin = (await admin.post("/api/departments", { name_ar: "المالية", name_en: "Finance" })).data.department;
  const boss = await makePerson(t.base, admin, { emp_no: "T-900", name_ar: "مديرة تجريبية", name_en: "Test Manager", join_date: "2020-01-01", department_id: sales.id }, "manager");
  const mk = async (no, ar, d, mgr) => (await makePerson(t.base, admin, { emp_no: no, name_ar: ar, name_en: "Test " + no, join_date: "2021-01-01", department_id: d.id, att_mode: "online", ...(mgr ? { manager_employee_id: boss.emp.id } : {}) }, "staff")).emp;
  const a = await mk("T-12", "عبدالرحمن بن سليمان بن حمد بن سعيد بن خلفان التجريبي", sales, true);
  const b = await mk("T-3", "منى بنت سالم التجريبية", sales, true);
  const c = await mk("T-20", "سالم بن ناصر التجريبي", fin, false);
  const d = await mk("T-7", "خالد بن حمد التجريبي", fin, false);
  const ins = t.db.prepare("INSERT INTO att_checkins(employee_id,kind,at,lat,lng,outside,created_at,source,flags,approval) VALUES(?,?,?,23.6,58.4,?,?,'online',?,?)");
  const put = (e, kind, at, o = {}) => ins.run(e.id, kind, at, o.outside ? 1 : 0, at.replace(" ", "T") + ":00Z", o.flags ? JSON.stringify(o.flags) : null, o.approval || null);
  for (const day of ["2026-12-15", "2026-12-16", "2026-12-17"]) for (const e of [a, b, c]) { put(e, "in", `${day} 08:00`); put(e, "out", `${day} 16:00`); }
  put(d, "in", "2026-12-16 08:05"); // no check-out
  put(d, "in", "2026-12-15 08:00", { outside: true, flags: [{ code: "outside", km: 12 }], approval: "pending" }); put(d, "out", "2026-12-15 15:00");
  t.db.prepare("UPDATE att_checkins SET flags=? WHERE employee_id=? AND kind='in' AND at LIKE '2026-12-17%'").run(JSON.stringify([{ code: "faceid_failed" }]), b.id);

  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  await ctx.addInitScript(() => localStorage.setItem("hr_lang", "ar"));
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  const signIn = async (u, pw) => { await p.goto(`${t.base}/#/login`); await p.waitForSelector("#u"); await p.fill("#u", u); await p.fill("#p", pw); await p.click("form button[type=submit]"); await p.waitForSelector("header.top"); };
  const open = async (q) => { await p.goto(`${t.base}/#/attendance/online?${q}`); await p.waitForSelector(".ol-one, .empty", { state: "attached" }); await p.waitForTimeout(300); };
  const excel = async (tag) => {
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click("button:has-text('Excel')")]);
    const f = path.join(tmp, `${tag}.xlsx`); await dl.saveAs(f);
    const wb = XLSX.read(fs.readFileSync(f).toString("base64"), { type: "base64" });
    const plain = (v) => JSON.parse(JSON.stringify(v)); // the reader runs in its own context: plain arrays for the checks
    return { names: plain(wb.SheetNames), rows: (i) => plain(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[i]], { header: 1, defval: "" })), file: f };
  };
  const pdfPages = async () => {
    await p.click("button.primary:has-text('PDF')"); await p.waitForSelector("dialog.pdfv img.pdfv-page", { timeout: 60000 });
    const n = await p.$$eval("dialog.pdfv img.pdfv-page", (x) => x.length); await p.click("dialog.pdfv .pdfv-head button:has-text('✕')"); return n;
  };
  const tinted = async (f, sheet, rowText) => { // the row holding rowText has a fill
    const z = await JSZip.loadAsync(fs.readFileSync(f).toString("base64"), { base64: true });
    const st = await z.file("xl/styles.xml").async("string"), xs = await z.file(`xl/worksheets/sheet${sheet + 1}.xml`).async("string");
    const fills = [...st.matchAll(/<fgColor rgb="FF([0-9A-F]{6})"/g)].map((m) => m[1]);
    const xfs = [...(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(st)[1]).matchAll(/<xf [^>]*fillId="(\d+)"/g)].map((m) => Number(m[1]));
    const rows = XLSX.read(fs.readFileSync(f).toString("base64"), { type: "base64" }).Sheets; const ws = rows[Object.keys(rows)[sheet]];
    const ref = Object.keys(ws).find((k) => !k.startsWith("!") && String(ws[k].v).includes(rowText));
    const rowNo = /\d+$/.exec(ref)[0];
    const sId = Number(new RegExp(`<c r="A${rowNo}"[^>]*s="(\\d+)"`).exec(xs)[1]);
    return xfs[sId] ? fills[xfs[sId] - 2] || "fill" : null;
  };

  await signIn("admin", "NewAdmin#2026");
  // all staff, a range: summary by staff ID with a totals row, then one sheet per employee
  await open("from=2026-12-01&to=2026-12-19");
  let x = await excel("range");
  assert.deepEqual(x.names.slice(1).map((n) => n.split(" ")[0]), ["T-3", "T-7", "T-12", "T-20"], "one sheet per employee, by staff ID");
  const sum = x.rows(0);
  assert.deepEqual(sum.slice(1, 5).map((r) => r[0]), ["T-3", "T-7", "T-12", "T-20"], "summary by staff ID");
  assert.equal(sum[5][1], "المجموع"); assert.equal(sum[5][3], "11", "11 days in all");
  const kh = x.rows(2); // T-7
  assert.ok(kh.some((r) => r.join(" ").includes("لا يوجد انصراف")) && kh.some((r) => r.join(" ").includes("خارج مواقع العمل")) && kh.some((r) => r.join(" ").includes("بانتظار موافقة المدير")), "the reasons in words");
  assert.equal(kh[0][0], "خالد بن حمد التجريبي", "the employee's header");
  assert.ok(await tinted(x.file, 2, "16/12/2026"), "the day with no check-out is tinted");
  assert.ok(await tinted(x.file, 1, "17/12/2026"), "the failed face check is tinted");
  assert.equal(await tinted(x.file, 1, "15/12/2026"), null, "a normal day is not");
  assert.equal(await pdfPages(), 5, "PDF: the summary page, then a page per employee");
  // all staff, one day: one table, by staff ID; those with no online check-in that day at the end
  await open("from=2026-12-17&to=2026-12-17");
  x = await excel("day"); assert.equal(x.names.length, 1);
  const day = x.rows(0).filter((r) => r[0]);
  assert.deepEqual(day.slice(1).map((r) => r[0]), ["T-3", "T-12", "T-20", "T-7", "T-900"], "by staff ID, no record last (by staff ID too)");
  assert.equal(day[4][7], "لا يوجد تسجيل");
  assert.equal(await pdfPages(), 1);
  // a department: Sales only
  await open(`from=2026-12-01&to=2026-12-19&dept=${sales.id}`);
  x = await excel("sales");
  assert.deepEqual(x.rows(0).slice(1).map((r) => r[0]), ["T-3", "T-12", ""], "Sales staff only");
  assert.ok(x.rows(1).slice(0, 4).join(" ").includes("القسم: المبيعات"), "the filters in the header");
  await open(`from=2026-12-17&to=2026-12-17&dept=${fin.id}`);
  x = await excel("finday"); assert.deepEqual(x.rows(0).slice(1).filter((r) => r[0]).map((r) => r[0]), ["T-20", "T-7"]);
  // one employee
  await open(`from=2026-12-01&to=2026-12-19&emp=${a.id}`);
  x = await excel("one"); assert.equal(x.names.length, 1); assert.match(x.names[0], /^T-12 /);
  assert.equal(await pdfPages(), 1);
  // a manager gets only their team, whatever they pick
  await signIn("t-900", "Passw0rd!" + boss.emp.id);
  await open("from=2026-12-01&to=2026-12-19");
  x = await excel("mgr"); assert.deepEqual(x.rows(0).slice(1).map((r) => r[0]), ["T-3", "T-12", ""], "the team only");
  await open("from=2026-12-17&to=2026-12-17");
  x = await excel("mgrday"); assert.deepEqual(x.rows(0).slice(1).filter((r) => r[0]).map((r) => r[0]), ["T-3", "T-12"]);
  assert.deepEqual(errs, []);
  console.log("e2e check-in files: ok");
} finally { await browser.close(); await t.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
