// Admin › System health (Admin only): the server, the database and disk, backups, background jobs and how fast the
// main routes answered over the last 24 hours. Refreshes every 30 seconds while it is open (server/health.mjs).
import { api } from "../api.js";
import { t, getLang } from "../i18n.js";
import { h, pageHead, num, dateTime, errText, empty } from "../ui.js";

const MB = 1048576;
const size = (b) => (b === null || b === undefined ? "—" : b >= 1024 * MB ? `${num(Math.round((b / (1024 * MB)) * 10) / 10)} GB` : `${num(Math.round((b / MB) * 10) / 10)} MB`);
const ltr = (x) => h("bdi", { dir: "ltr" }, x); // "56.2 GB", "20 MB / 81 MB" read left to right in Arabic too
const ms = (x) => `${num(Math.round(x))} ${t("sh_ms")}`;
function uptime(s) {
  const d = Math.floor(s / 86400), hh = Math.floor((s % 86400) / 3600), mm = Math.floor((s % 3600) / 60);
  return d ? t("sh_up_d", { d: num(d), h: num(hh) }) : t("sh_up_h", { h: num(hh), m: num(mm) });
}
const fact = (label, value, cls = "") => h("div", null, h("dt", null, label), h("dd", { class: cls }, value));
// a route pattern as people read it: "GET /api/employees/:id" → "/api/employees/:id" with the method as a small tag
const route = (r) => { const [m, p] = r.split(" "); return [h("span", { class: "badge b-muted sh-m" }, m), " ", h("bdi", { dir: "ltr" }, p)]; };
const tone = (avg) => (avg >= 500 ? "bad" : avg >= 150 ? "warn" : "");

function routesTable(rows, slowMs) {
  if (!rows.length) return empty(t("sh_no_calls"));
  return h("div", { class: "table-wrap" }, h("table", { class: "table sh-routes" },
    h("thead", null, h("tr", null, h("th", null, t("sh_c_route")), h("th", { class: "c" }, t("sh_c_calls")), h("th", { class: "c" }, t("sh_c_avg")), h("th", { class: "c" }, t("sh_c_max")),
      h("th", { class: "c", title: t("sh_slow_hint", { n: num(slowMs) }) }, t("sh_c_slow")), h("th", { class: "c" }, t("sh_c_errors")))),
    h("tbody", null, rows.map((r) => h("tr", null,
      h("td", { class: "sh-route" }, route(r.route)), h("td", { class: "c num" }, num(r.calls)),
      h("td", { class: `c num ${tone(r.avg_ms)}` }, ms(r.avg_ms)), h("td", { class: `c num ${tone(r.max_ms)}` }, ms(r.max_ms)),
      h("td", { class: `c num ${r.slow ? "warn" : ""}` }, num(r.slow)), h("td", { class: `c num ${r.errors ? "bad" : ""}` }, num(r.errors)))))));
}

function jobsTable(jobs) {
  if (!jobs.length) return empty(t("sh_no_jobs"));
  return h("div", { class: "table-wrap" }, h("table", { class: "table sh-jobs" },
    h("thead", null, h("tr", null, h("th", null, t("sh_c_job")), h("th", null, t("sh_c_last")), h("th", { class: "c" }, t("sh_c_took")), h("th", { class: "c" }, t("sh_c_runs")), h("th", null, t("sh_c_state")))),
    h("tbody", null, jobs.map((j) => h("tr", { "data-job": j.name },
      h("td", null, t("sh_job_" + j.name) !== "sh_job_" + j.name ? t("sh_job_" + j.name) : j.name),
      h("td", null, j.last_at ? dateTime(j.last_at) : "—"), h("td", { class: "c num" }, j.ms !== undefined ? ms(j.ms) : "—"), h("td", { class: "c num" }, num(j.runs || 0)),
      h("td", { class: j.ok === false ? "bad" : "" }, j.ok === false ? `✗ ${j.last_error || t("sh_failed")}` : j.errors ? `✓ ${t("sh_ok")} · ${t("sh_last_err", { d: dateTime(j.last_error_at) })}: ${j.last_error}` : `✓ ${t("sh_ok")}`))))));
}

function hoursBar(hours) {
  if (!hours.length) return null;
  const max = Math.max(...hours.map((x) => x.calls), 1);
  const fmt = new Intl.DateTimeFormat(getLang() === "ar" ? "ar-OM-u-nu-latn" : "en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Muscat" });
  return h("div", { class: "sh-hours", role: "img", "aria-label": t("sh_hours") },
    hours.map((x) => h("div", { class: `sh-bar ${x.errors ? "bad" : tone(x.avg_ms)}`, style: { height: `${Math.max(4, Math.round((x.calls / max) * 60))}px` },
      title: `${fmt.format(new Date(x.hour))} · ${t("sh_c_calls")}: ${num(x.calls)} · ${t("sh_c_avg")}: ${ms(x.avg_ms)}${x.errors ? ` · ${t("sh_c_errors")}: ${num(x.errors)}` : ""}` })));
}

export async function render(el, _p, { me }) {
  if (me.user.role !== "admin") throw { status: 403 };
  const stamp = h("span", { class: "sub" });
  const body = h("div", { class: "grid" });
  const refresh = h("button", { class: "btn small", type: "button", onclick: () => load() }, "↻ ", t("sh_refresh"));
  el.append(pageHead(t("sh_title"), stamp, refresh), h("p", { class: "sub" }, t("sh_intro")), body);
  let timer = null;
  async function load() {
    if (timer && !el.isConnected) { clearInterval(timer); return; } // left the page
    let R;
    try { R = await api.get("/api/admin/health"); } catch (e) { body.replaceChildren(empty(errText(e))); return; }
    const S = R.server, D = R.database, K = R.disk, B = R.backups;
    const diskLow = K && K.free / K.total < 0.1;
    const failed = R.jobs.filter((j) => j.ok === false);
    stamp.textContent = t("sh_updated", { d: dateTime(R.at) });
    body.replaceChildren(
      h("div", { class: "grid tiles" },
        h("div", { class: "card tile good", "data-sh": "uptime" }, h("div", { class: "n" }, uptime(S.uptime_s)), h("div", { class: "l" }, t("sh_uptime"))),
        h("div", { class: `card tile ${R.totals.errors ? "alert" : "good"}`, "data-sh": "calls" }, h("div", { class: "n" }, num(R.totals.calls)), h("div", { class: "l" }, t("sh_calls_24h"))),
        h("div", { class: `card tile ${R.totals.slow ? "warn" : "good"}`, "data-sh": "slow" }, h("div", { class: "n" }, num(R.totals.slow)), h("div", { class: "l" }, t("sh_slow_24h", { n: num(R.slow_ms) }))),
        h("div", { class: `card tile ${failed.length ? "alert" : "good"}`, "data-sh": "jobs" }, h("div", { class: "n" }, num(failed.length)), h("div", { class: "l" }, t("sh_jobs_failed"))),
        h("div", { class: `card tile ${diskLow ? "alert" : "good"}`, "data-sh": "disk" }, h("div", { class: "n" }, K ? ltr(size(K.free)) : "—"), h("div", { class: "l" }, t("sh_disk_free")))),
      h("section", { class: "card", "data-sh": "server" }, h("h2", null, t("sh_server")), h("dl", { class: "facts" },
        fact(t("sh_uptime"), uptime(S.uptime_s)), fact(t("sh_started"), dateTime(S.started_at)), fact(t("sh_node"), ltr(S.node)), fact(t("sh_env"), S.env),
        fact(t("sh_version"), ltr(S.version || "—")), fact(t("sh_memory"), ltr(size(S.memory.rss))), fact(t("sh_heap"), ltr(`${size(S.memory.heap_used)} / ${size(S.memory.heap_total)}`)))),
      h("section", { class: "card", "data-sh": "db" }, h("h2", null, t("sh_db_disk")), h("dl", { class: "facts" },
        fact(t("sh_db_size"), ltr(size(D.bytes))), fact(t("sh_wal"), ltr(size(D.wal_bytes))),
        fact(t("sh_disk_free"), K ? ltr(`${size(K.free)} / ${size(K.total)}`) : "—", diskLow ? "bad" : ""),
        ...Object.entries(D.tables).map(([k, n]) => fact(t("sh_t_" + k) !== "sh_t_" + k ? t("sh_t_" + k) : k, num(n)))),
        h("p", { class: "sub" }, t("sh_keep_rule"))),
      h("section", { class: "card", "data-sh": "backups" }, h("h2", null, t("sh_backups")), h("dl", { class: "facts" },
        fact(t("sh_nightly"), B.nightly ? [dateTime(B.nightly.at), " · ", ltr(size(B.nightly.size))] : t("sh_none"), B.nightly ? "" : "bad"),
        fact(t("sh_hr_backup"), B.hr ? dateTime(B.hr.at) : t("sh_none")), fact(t("sh_mig_copies"), num(B.migration_copies)))),
      h("section", { class: "card", "data-sh": "jobs-list" }, h("h2", null, t("sh_jobs")), jobsTable(R.jobs)),
      h("section", { class: "card", "data-sh": "routes" }, h("div", { class: "card-head" }, h("h2", null, t("sh_routes")), h("span", { class: "sub" }, t("sh_last_24h"))),
        hoursBar(R.hours), h("h3", null, t("sh_slowest")), routesTable(R.slowest, R.slow_ms), h("h3", null, t("sh_main_routes")), routesTable(R.routes.slice(0, 30), R.slow_ms)));
  }
  await load();
  timer = setInterval(load, 30000);
}
