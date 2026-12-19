// End-to-end (Playwright): the one table rule on Staff, the Attendance report, Approvals and Hospitality orders (the
// HR/Admin board and «My orders»), and the recruitment tabs. On a computer: one line per record, the full page width, no
// sideways scroll, long text cut with its full text in the tooltip, the buttons on one line, Excel / PDF at the top with
// the screen's columns. Phones: cards. Made-up people only.
// Run: npm run test:e2e   (SHOTS=<dir> also saves screenshots)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boot, adminClient, makePerson } from "./helpers.mjs";
import { setTransport } from "../server/notify.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
import vm from "node:vm";
const sandbox = { exports: {}, console, Buffer, Uint8Array, ArrayBuffer, Date };
vm.runInNewContext(fs.readFileSync(new URL("../public/vendor/xlsx.full.min.js", import.meta.url), "utf8"), sandbox);
const XLSX = sandbox.exports;
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const t = await boot({ PUBLIC_URL: "", FAKE_TODAY: "2027-01-11" });
const browser = await chromium.launch();
const pageErrors = [];
setTransport(async () => {});
const LONG = "عبدالرحمن بن سليمان بن حمد بن سعيد بن خلفان بن ناصر التجريبي الطويل جداً";
try {
  const admin = await adminClient(t.base);
  const dept = (await admin.post("/api/departments", { name_ar: "قسم العمليات والخدمات المساندة والتشغيل", name_en: "Operations and Support Services" })).data.department;
  const hr = await makePerson(t.base, admin, { emp_no: "NAMA-881", name_ar: "الموارد التجريبية", name_en: "HR Sample", join_date: "2020-01-01" }, "hr");
  const mgr = await makePerson(t.base, admin, { emp_no: "NAMA-882", name_ar: "مديرة تجريبية", name_en: "Sample Manager", department_id: dept.id, join_date: "2020-01-01" }, "staff");
  const a = await makePerson(t.base, admin, { emp_no: "NAMA-883", name_ar: LONG, name_en: "Abdulrahman Sulaiman Hamad Saeed Khalfan Nasser Very Long Sample", department_id: dept.id, join_date: "2022-01-01", opening_days: 20 }, "staff");
  const b = await makePerson(t.base, admin, { emp_no: "NAMA-884", name_ar: "منى التجريبية", name_en: "Mona Sample", department_id: dept.id, join_date: "2022-01-01", opening_days: 20 }, "staff");
  await makePerson(t.base, admin, { emp_no: "NAMA-885", name_ar: "عامل الضيافة", name_en: "Tea Boy", join_date: "2022-01-01" }, "pantry");
  await admin.put(`/api/departments/${dept.id}`, { approver_employee_id: mgr.emp.id });
  const ask = async (who, body) => { const r = await who.c.post("/api/requests", body); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.request; };
  await ask(a, { type: "annual", start: "2027-01-17", end: "2027-01-19", reason: "سفر عائلي إلى صلالة لحضور مناسبة عائلية طويلة جداً" });
  const late = await ask(b, { type: "late", date: "2027-01-12", time: "10:00", reason: "موعد في المستشفى" });
  await ask(b, { type: "early", date: "2027-01-13", time: "14:00", reason: "مراجعة دائرة حكومية" });
  await ask(b, { type: "sick", start: "2027-01-10", end: "2027-01-10", reason: "زكام" });
  { const r = await mgr.c.post(`/api/requests/${late.id}/approve`, { comment: "تمت الموافقة" }); assert.equal(r.status, 200, JSON.stringify(r.data)); }
  const menu = (await a.c.get("/api/pantry/menu")).data;
  const tea = menu.items.find((x) => x.name_en === "Tea").id, coffee = (menu.items.find((x) => /coffee/i.test(x.name_en)) || menu.items[0]).id;
  const order = async (who, place) => { const r = await who.c.post("/api/pantry/orders", { items: [{ item_id: tea, qty: 2 }, { item_id: coffee, note: "بدون سكر مع حليب قليل وماء بارد" }], place }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.order; };
  await order(a, "قاعة الاجتماعات الكبرى في الطابق الثالث");
  await order(b, "Desk 2");
  // fingerprint punches for the attendance report (one late day)
  const punches = [];
  for (const [no, name] of [["81", "ABDULRAHMAN"], ["82", "MONA"]]) for (const d of ["2027-01-04", "2027-01-05", "2027-01-06"]) punches.push({ no, name, at: `${d} ${d.endsWith("5") ? "09:40" : "07:55"}` }, { no, name, at: `${d} 16:05` });
  await admin.post("/api/attendance/upload", { name: "jan.xls", punches });
  await admin.put("/api/attendance/devices/81", { employee_id: a.emp.id });
  await admin.put("/api/attendance/devices/82", { employee_id: b.emp.id });

  const open = async (lang, viewport, user, pass) => {
    const ctx = await browser.newContext({ viewport, acceptDownloads: true, deviceScaleFactor: SHOTS ? 2 : 1 });
    await ctx.addInitScript((l) => localStorage.setItem("hr_lang", l), lang);
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    await p.goto(`${t.base}/#/login`);
    await p.fill("#u", user); await p.fill("#p", pass); await p.click("button[type=submit]");
    await p.waitForSelector("header.top");
    if ((await p.getAttribute("html", "lang")) !== lang) { await p.click("header button.lang-btn"); await p.waitForFunction((l) => document.documentElement.lang === l, lang); }
    return p;
  };
  const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
  const sideways = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  const wide = (p) => p.evaluate(() => document.getElementById("main").classList.contains("page-wide"));
  // every row of these tables one line tall (a name with its small line under it is the only two-line cell)
  // (a name too long for the screen may wrap to two lines — never "…": that row may be up to 84px)
  const tallRows = (p, sel, max) => p.$$eval(sel, (rs, m) => rs.filter((r) => { const hgt = r.getBoundingClientRect().height; return hgt > (r.querySelector(".lt-wrap") ? Math.max(m, 84) : m); }).length, max);
  const xlsxHead = async (p, btn) => {
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click(btn)]);
    const wb = XLSX.read(new Uint8Array(fs.readFileSync(await dl.path())), { type: "array" });
    return wb.SheetNames.map((n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 }).map((r) => [...r].map((c) => (c === undefined ? "" : String(c)))));
  };
  const H = { a: "Passw0rd!" + hr.emp.id };

  for (const [lang, width] of [["ar", 1440], ["en", 1280]]) {
    const p = await open(lang, { width, height: 900 }, "nama-881", H.a);
    // --- Staff
    await p.goto(`${t.base}/#/staff`);
    await p.waitForSelector(".sl-table tbody tr");
    await p.waitForTimeout(250);
    assert.ok(await wide(p), "staff: full width");
    assert.equal(await sideways(p), false, "staff: no sideways scroll");
    assert.equal(await p.locator(".sl-cards").count(), 0, "staff: a table on a computer, never the cards");
    // one line per person; only a name too long for the screen wraps to two lines (never "…")
    const slWrap = await p.$eval(".sl-table", (x) => x.classList.contains("sl-wrapnames"));
    assert.equal(await tallRows(p, ".sl-table tbody tr", slWrap ? 84 : 60), 0, "staff: one line per person");
    assert.ok(await p.$eval(".sl-table td.sl-nm a", (x) => !!x.title), "staff: the full name in the tooltip");
    assert.ok(await p.$$eval(".sl-table td.sl-st .badge, .sl-table td.c", (cs) => cs.every((c) => c.scrollWidth <= c.clientWidth + 1)), "staff: status, ID and dates never cut");
    // the name column takes the longest name in the list: every name in full, never "…"
    assert.ok(await p.$$eval(".sl-table td.sl-nm a", (as) => as.every((a) => a.scrollWidth <= a.clientWidth + 1)), "staff: every name in full");
    await p.click(".sl-table tbody tr:nth-child(3) td:nth-child(5)");
    await p.waitForSelector(".sl-table tr.lt-more dl");
    assert.ok((await p.textContent(".sl-table tr.lt-more")).includes("NAMA-88"), "staff: the row's details under it");
    await p.click(".sl-table tbody tr.lt-open td:nth-child(5)");
    assert.ok(await p.locator(".page-head [data-act], .page-head button").count() >= 2);
    const [staffSheet] = await xlsxHead(p, `.page-head button:has-text("${lang === "ar" ? "Excel" : "Excel"}")`);
    const screenHead = await p.$$eval(".sl-table thead th", (ths) => ths.map((x) => x.textContent.replace(/[▲▼↕]/g, "").trim()).filter(Boolean));
    const xh = staffSheet[0].filter((x, i) => i !== 3); // "reports to" (the small line under Department) is its own column
    assert.deepEqual(xh, screenHead, "staff: Excel has the screen's columns");
    await shot(p, `${lang}-${width}-1-staff`);

    // --- Attendance report
    await p.goto(`${t.base}/#/attendance/report?from=2027-01-03&to=2027-01-09&source=fingerprint`);
    await p.waitForSelector("table.att-one tbody tr", { timeout: 8000 });
    await p.waitForTimeout(300);
    assert.ok(await wide(p), "report: full width");
    assert.equal(await sideways(p), false, "report: no sideways scroll");
    assert.equal(await p.$$eval("section.att-narrow", (x) => x.length), 0, "report: never the cards on a computer");
    assert.equal(await tallRows(p, "table.att-one tbody tr", 60), 0, "report: one line per row");
    assert.ok(await p.locator(".page-head [data-act=xlsx]").count() && await p.locator(".page-head [data-act=pdf]").count(), "report: Excel and PDF at the top");
    const repSheets = await xlsxHead(p, ".page-head [data-act=xlsx]");
    const firstHead = await p.$eval("table.att-one thead", (th) => [...th.querySelectorAll("th")].map((x) => x.textContent.replace(/\s+/g, " ").replace(/- /g, "").trim()));
    assert.deepEqual(repSheets[0][0].filter((x, i) => i !== 1), firstHead, "report: Excel = the department table's columns (with the staff count split)");
    await shot(p, `${lang}-${width}-2-att-report`);

    // --- Hospitality board
    await p.goto(`${t.base}/#/pantry`);
    await p.waitForSelector(".pt-board tbody tr");
    await p.waitForTimeout(300);
    assert.ok(await wide(p), "board: full width");
    assert.equal(await sideways(p), false, "board: no sideways scroll");
    assert.equal(await p.locator(".pt-qcard").count(), 0, "board: a table, not cards");
    assert.equal(await tallRows(p, ".pt-board tbody tr", 60), 0, "board: one line per order");
    assert.ok(await p.$$eval(".pt-board td[data-lt=cut]", (cs) => cs.every((c) => c.querySelector(".lt-cut").scrollWidth <= c.querySelector(".lt-cut").clientWidth + 1 || !!c.title)), "board: cut cells titled");
    const [boardSheet] = await xlsxHead(p, ".page-head [data-act=xlsx]");
    const boardHead = await p.$eval(".pt-board thead", (th) => [...th.querySelectorAll("th")].map((x) => x.textContent.trim()));
    assert.equal(boardSheet[0].length, boardHead.length, "board: Excel has the board's columns");
    await shot(p, `${lang}-${width}-3-pantry-board`);

    // --- Recruitment tabs: separate pills
    await p.goto(`${t.base}/#/recruitment?tab=candidates`);
    await p.waitForSelector(".tabs .tab");
    const gaps = await p.$$eval(".tabs .tab", (ts) => ts.map((x) => { const s = getComputedStyle(x); return [s.borderTopWidth, s.borderRadius]; }));
    assert.ok(gaps.every(([bw, r]) => parseFloat(bw) >= 1 && parseFloat(r) >= 10), "recruitment: tabs are pills");
    const rects = await p.$$eval(".tabs .tab", (ts) => ts.map((x) => x.getBoundingClientRect()).map((r) => [r.left, r.right]).sort((a, b) => a[0] - b[0]));
    assert.ok(rects.every((r, i) => !i || r[0] >= rects[i - 1][1] + 2), "recruitment: the tabs don't touch");
    await shot(p, `${lang}-${width}-4-recruitment-tabs`);

    // --- Approvals (the manager)
    const m = await open(lang, { width, height: 900 }, mgr.user.username, "Passw0rd!" + mgr.emp.id);
    await m.goto(`${t.base}/#/approvals`);
    await m.waitForSelector(".apv-row");
    await m.waitForTimeout(250);
    assert.ok(await wide(m), "approvals: full width");
    assert.equal(await sideways(m), false, "approvals: no sideways scroll");
    await shot(m, `${lang}-${width}-5-approvals`);
    // one line per request; only a name too long for the screen wraps to two lines (never "…")
    const nameWraps = await m.$eval(".apv-table", (x) => x.classList.contains("apv-wrapname"));
    if (!nameWraps) assert.equal(await tallRows(m, ".apv-main", 64), 0, "approvals: one line per request");
    assert.ok(await m.$$eval(".apv-main > :not(.apv-who)", (cs) => cs.every((c) => c.getBoundingClientRect().height <= 40)), "approvals: everything but the name on one line");
    assert.ok(await m.$$eval(".apv-main .apv-who", (cs) => cs.every((c) => c.scrollWidth <= c.clientWidth + 1)), "approvals: every name in full");
    assert.ok(await m.$$eval(".apv-list .apv-actions", (as) => as.every((e) => e.scrollWidth <= e.clientWidth + 1 && new Set([...e.children].map((c) => Math.round(c.getBoundingClientRect().top))).size <= 1)), "approvals: buttons on one line");
    assert.ok(await m.$$eval(".apv-main .apv-type, .apv-main .apv-when", (cs) => cs.every((c) => !!c.title)), "approvals: full text in the tooltip");
    // column widths by content: the name its longest value, the facts (type, dates, status) never cut, no Decision column
    assert.equal(await m.locator(".apv-th-dec, .apv-dec").count(), 0, "approvals: the decision is in the Status column");
    assert.ok(await m.$$eval(".apv-main", (ms) => ms.every((x) => x.scrollWidth <= x.clientWidth + 1)), "approvals: every row fits " + await m.evaluate(() => { const tb = document.querySelector(".apv-table"); const r = document.querySelector(".apv-main"); return JSON.stringify([tb.clientWidth, r.clientWidth, r.scrollWidth, tb.style.getPropertyValue("--apv-cols"), [...r.children].map((c) => Math.round(c.getBoundingClientRect().width) + ":" + c.scrollWidth)]); }));
    assert.ok(await m.$$eval(".apv-main .apv-when, .apv-main .apv-when > *, .apv-main .apv-st, .apv-main .apv-st .badge, .apv-main .apv-type .badge", (cs) => cs.every((c) => c.scrollWidth <= c.clientWidth + 1)), "approvals: facts never cut");
    await shot(m, `${lang}-${width}-5-approvals`);
    await m.context().close();

    // --- Requests log (HR), by status: one Status cell with the decision; a click on a row opens its details
    await p.goto(`${t.base}/#/requests?status=all`);
    await p.click(".rl-views button:nth-child(2)");
    await p.waitForSelector(".rl-table tbody tr[data-req]");
    await p.waitForTimeout(300);
    assert.equal(await p.locator(".rl-table thead th").count(), 5, "requests log: Status and Decided by are one column");
    const decided = await p.$eval(`.rl-table tr[data-req="${late.id}"] .rl-st`, (x) => x.textContent);
    assert.match(decided, /Sample Manager|مديرة تجريبية/, "requests log: the decision in the Status cell");
    assert.ok(await p.$$eval(".rl-table td .badge, .rl-table td.lt-fact", (cs) => cs.every((c) => c.scrollWidth <= c.clientWidth + 1 && !c.closest(".lt-cut"))), "requests log: status and dates never cut");
    const url0 = p.url();
    await p.click(`.rl-table tr[data-req="${late.id}"] td:nth-child(3)`);
    await p.waitForSelector(".rl-table tr.lt-more .rq-detail");
    assert.equal(p.url(), url0, "requests log: the row opens in place");
    const det = await p.textContent(".rl-table tr.lt-more");
    assert.ok(det.includes("موعد في المستشفى"), "requests log: the reason under the row");
    assert.ok(await p.locator(".rl-table tr.lt-more .rq-hist li").count() >= 2, "requests log: the history under the row");
    await shot(p, `${lang}-${width}-7-requests-open`);
    await p.click(`.rl-table tr[data-req="${late.id}"] td:nth-child(3)`);
    assert.equal(await p.locator(".rl-table tr.lt-more").count(), 0, "requests log: a second click closes it");
    await p.context().close();

    // --- My orders (the person): a table
    const s = await open(lang, { width, height: 900 }, b.user.username, "Passw0rd!" + b.emp.id);
    await s.goto(`${t.base}/#/pantry`);
    await s.waitForSelector(".pt-mine-table tbody tr");
    await s.waitForTimeout(250);
    assert.equal(await sideways(s), false);
    assert.equal(await tallRows(s, ".pt-mine-table tbody tr", 60), 0, "my orders: one line per order");
    await shot(s, `${lang}-${width}-6-my-orders`);
    await s.context().close();
  }

  // set-up tables: Excel / PDF at the top of the card (departments, job titles, Settings), the users list in the page
  // head; the Excel has the table's columns and a field's value (the role chosen, a name typed in)
  const ad = await open("en", { width: 1280, height: 900 }, "admin", "NewAdmin#2026");
  await ad.goto(`${t.base}/#/departments`);
  await ad.waitForSelector("#departments .card-exp [data-act=xlsx]");
  await ad.waitForSelector("#job-titles .card-exp [data-act=pdf]");
  await shot(ad, "en-1280-8-departments");
  const dx = await xlsxHead(ad, "#departments .card-exp [data-act=xlsx]");
  const dHead = await ad.$$eval("#departments thead th", (ths) => ths.map((x) => x.textContent.trim()).filter(Boolean));
  assert.deepEqual(dx[0][0], dHead, "departments: Excel = the table's columns");
  assert.ok(dx[0].some((r) => r.includes("Operations and Support Services")), "departments: the typed names are in the Excel");
  await ad.goto(`${t.base}/#/users`);
  await ad.waitForSelector(".page-head [data-act=xlsx]");
  const ux = await xlsxHead(ad, ".page-head [data-act=xlsx]");
  assert.deepEqual(ux[0][0], ["Username", "Company e-mail or staff ID", "Employee", "Role", "Status", "Password", "2FA", "Passkeys", "Last login"].map((x) => ux[0][0].find((y) => y.toLowerCase() === x.toLowerCase()) || x));
  assert.equal(ux[0][0].length, 9, "users: the buttons column is left out");
  assert.ok(ux[0].some((r) => r[0] === "nama-881" && r[3] === "HR Manager"), "users: the role chosen");
  for (const [tab, sel] of [["lists", "[data-export=nama-holidays]"], ["trips", "#trips"], ["whatsapp", "#channels"]]) {
    await ad.goto(`${t.base}/#/settings/${tab}`);
    await ad.waitForSelector(`${sel} .card-exp [data-act=xlsx]`);
    await shot(ad, `en-1280-9-settings-${tab}`);
  }
  await ad.goto(`${t.base}/#/reports`);
  await ad.waitForSelector("[data-export=nama-staff-voice] .card-exp [data-act=pdf]");
  await shot(ad, "en-1280-9-users-voice");
  await ad.context().close();

  // phones: cards
  const ph = await open("ar", { width: 390, height: 844 }, "nama-881", H.a);
  await ph.goto(`${t.base}/#/staff`);
  await ph.waitForSelector(".sl-cards");
  await ph.goto(`${t.base}/#/attendance/report?from=2027-01-03&to=2027-01-09&source=fingerprint`);
  await ph.waitForSelector(".att-pcard");
  assert.equal(await ph.locator(".att-grid:visible").count(), 0);
  await ph.goto(`${t.base}/#/pantry`);
  await ph.waitForSelector(".pt-board tbody tr");
  assert.equal(await ph.$eval(".pt-board thead", (x) => getComputedStyle(x).display), "none", "board: cards on a phone");
  assert.equal(await sideways(ph), false);
  await shot(ph, "ar-phone-7-pantry-board");

  assert.deepEqual(pageErrors, []);
  console.log("e2e table rule: OK");
} finally {
  await browser.close();
  await t.close();
}
