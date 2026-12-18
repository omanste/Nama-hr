// Hospitality › Reports › Response & speed (سرعة الاستجابة والتوصيل): response = from the order to "Accepted", delivery =
// from the order to "Delivered". The boxes for the period, each hospitality staff member (fastest first), the trend by day
// and by hour of the day (busy times), the orders not accepted in time, the targets (Admin and HR; the alert switch is
// Admin's), and the Excel / PDF exports.
import { api } from "./api.js";
import { t, nm, getLang } from "./i18n.js";
import { h, toast, errText, num, empty, dmy } from "./ui.js";
import { statusBadge, timeOf } from "./pantry.js";

const W = (ar, en) => (getLang() === "ar" ? ar : en);
const mm = (v) => (v === null || v === undefined ? "—" : `${num(v)} ${W("د", "min")}`);
const pc = (v) => (v === null || v === undefined ? "—" : `${num(v)}%`);
const who = (x) => nm({ name_ar: x.taker_ar, name_en: x.taker_en }) || x.taker_username || "—";
export const COLORS = { page: { resp: "var(--gold)", deliv: "var(--brand)", grid: "var(--line)", text: "var(--muted)" }, pdf: { resp: "#A8843A", deliv: "#154540", grid: "#D3DDD9", text: "#5A6B67" } };

/** A small line (by day) or bar (by hour) chart: response and delivery averages, with the two targets as dashed lines. */
export function chart(points, { kind, targets, colors = COLORS.page, label }) {
  const Wd = 720, Ht = 230, L = 40, R = 12, T = 14, B = 34, iw = Wd - L - R, ih = Ht - T - B;
  const vals = points.flatMap((p) => [p.avgResponse, p.avgDelivery]).filter((v) => v !== null);
  const max = Math.max(targets.delivery * 1.2, ...vals, 1), y = (v) => T + ih - (v / max) * ih;
  const n = points.length, step = n > 1 ? iw / (n - 1) : 0, xs = (i) => (kind === "line" ? L + (n > 1 ? i * step : iw / 2) : L + (iw / Math.max(n, 1)) * (i + 0.5));
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max].map((v) => Math.round(v));
  const g = [];
  for (const v of ticks) g.push(`<line x1="${L}" x2="${Wd - R}" y1="${y(v)}" y2="${y(v)}" stroke="${colors.grid}" stroke-width="1"/><text x="${L - 6}" y="${y(v) + 4}" font-size="10" text-anchor="end" fill="${colors.text}">${v}</text>`);
  for (const [k, c] of [["response", colors.resp], ["delivery", colors.deliv]]) g.push(`<line x1="${L}" x2="${Wd - R}" y1="${y(targets[k])}" y2="${y(targets[k])}" stroke="${c}" stroke-dasharray="5 4" stroke-width="1.2" opacity=".7"/>`);
  const every = Math.max(1, Math.ceil(n / 12));
  points.forEach((p, i) => { if (i % every === 0 || i === n - 1) g.push(`<text x="${xs(i)}" y="${Ht - 12}" font-size="10" text-anchor="middle" fill="${colors.text}">${p.label}</text>`); });
  if (kind === "line") {
    for (const [k, c] of [["avgResponse", colors.resp], ["avgDelivery", colors.deliv]]) {
      let d = "", pen = false;
      points.forEach((p, i) => { if (p[k] === null) { pen = false; return; } d += `${pen ? "L" : "M"}${xs(i).toFixed(1)},${y(p[k]).toFixed(1)} `; pen = true; });
      if (d) g.push(`<path d="${d}" fill="none" stroke="${c}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`);
      points.forEach((p, i) => { if (p[k] !== null) g.push(`<circle cx="${xs(i)}" cy="${y(p[k])}" r="3" fill="${c}"><title>${p.label}: ${p[k]}</title></circle>`); });
    }
  } else {
    const bw = Math.min(18, (iw / Math.max(n, 1)) * 0.34);
    points.forEach((p, i) => {
      for (const [k, c, off] of [["avgResponse", colors.resp, -bw - 1], ["avgDelivery", colors.deliv, 1]]) if (p[k] !== null)
        g.push(`<rect x="${xs(i) + off}" y="${y(p[k])}" width="${bw}" height="${Math.max(1, T + ih - y(p[k]))}" rx="2" fill="${c}"><title>${p.label}: ${p[k]} · ${p.orders}</title></rect>`);
    });
  }
  const box = h("div", { class: "sp-chart", dir: "ltr", role: "img", "aria-label": label });
  box.innerHTML = `<svg viewBox="0 0 ${Wd} ${Ht}" width="100%" preserveAspectRatio="xMidYMid meet">${g.join("")}</svg>`;
  return box;
}
const legend = (colors = COLORS.page, targets) => h("div", { class: "sp-legend" },
  h("span", null, h("i", { style: { background: colors.resp } }), W("الاستجابة (حتى «تم الاستلام»)", "Response (to “Accepted”)")),
  h("span", null, h("i", { style: { background: colors.deliv } }), W("التوصيل (حتى «تم التوصيل»)", "Delivery (to “Delivered”)")),
  h("span", { class: "muted" }, W(`الخط المتقطع: الهدف (${targets.response} و${targets.delivery} د)`, `Dashed: the targets (${targets.response} and ${targets.delivery} min)`)));
const dayLabel = (d) => d.slice(8, 10) + "/" + d.slice(5, 7);
const hourLabel = (x) => `${String(x).padStart(2, "0")}:00`;

/** The page section. */
export function speedView(R, { me, reload }) {
  const T = R.targets, B = R.boxes;
  const tile = (label, value, sub, cls) => h("div", { class: `card tile${cls ? ` ${cls}` : ""}` }, h("div", { class: "n" }, value), h("div", { class: "l" }, label), sub ? h("div", { class: "l sp-sub" }, sub) : null);
  const slow = (x) => (x ? `${dmy(x.at)} ${timeOf(x.at)} · ${nm(x)}${x.taker_ar || x.taker_en || x.taker_username ? ` → ${who(x)}` : ""}` : null);
  const canEdit = ["hr", "admin"].includes(me.user.role);
  const head = h("div", { class: "row sp-head" },
    h("p", { class: "sub", style: { flex: 1, margin: 0 } }, W(`الاستجابة: من الطلب حتى «تم الاستلام» · التوصيل: من الطلب حتى «تم التوصيل». الأهداف: الاستلام خلال ${T.response} د، والتوصيل خلال ${T.delivery} د، والتنبيه بعد ${T.alert} د${R.alertOn ? "" : " (التنبيه موقوف)"}.`,
      `Response: from the order to “Accepted” · Delivery: from the order to “Delivered”. Targets: accept within ${T.response} min, deliver within ${T.delivery} min, alert after ${T.alert} min${R.alertOn ? "" : " (the alert is off)"}.`)),
    canEdit ? h("button", { class: "btn small", type: "button", onclick: () => targetsDialog(R, me, reload) }, "🎯 ", W("الأهداف", "Targets")) : null);
  const staffRows = R.staff.map((s, i) => h("tr", null,
    h("td", { "data-label": "#" }, s.handled ? num(i + 1) : "—"), h("td", { "data-label": t("role_pantry") }, nm(s) || s.username),
    h("td", { class: "num", "data-label": t("pt_handled") }, num(s.handled)), h("td", { class: "num", "data-label": W("متوسط الاستجابة", "Avg. response") }, mm(s.avgResponse)),
    h("td", { class: "num", "data-label": W("متوسط التوصيل", "Avg. delivery") }, mm(s.avgDelivery)),
    h("td", { class: `num${s.onTime !== null && s.onTime < 80 ? " bad-text" : ""}`, "data-label": W("في الوقت", "On time") }, pc(s.onTime)),
    h("td", { class: "num", "data-label": t("pt_rating") }, s.rating === null ? "—" : `★ ${num(s.rating)}`)));
  const flaggedRows = R.flagged.map((f) => h("tr", null,
    h("td", { "data-label": t("pt_when") }, `${dmy(f.at)} ${timeOf(f.at)}`), h("td", { "data-label": t("pt_who") }, nm(f)),
    h("td", { class: "num bad-text", "data-label": W("انتظر", "Waited") }, mm(f.waited)), h("td", { "data-label": t("pt_by") }, f.accepted ? who(f) : W("لم يُستلم", "Not accepted")),
    h("td", { "data-label": t("pt_status") }, statusBadge(f.status), f.alerted ? h("span", { class: "chip bad", style: { marginInlineStart: "6px" } }, "⏱️ ", W("أُبلغ", "Alerted")) : null)));
  return h("div", { class: "sp" }, head,
    h("div", { class: "grid tiles" },
      tile(W("متوسط وقت الاستجابة", "Average response time"), mm(B.avgResponse), W(`${num(B.accepted)} طلب استُلم`, `${num(B.accepted)} orders accepted`)),
      tile(W("متوسط وقت التوصيل", "Average delivery time"), mm(B.avgDelivery), W(`${num(B.delivered)} طلب وُصّل`, `${num(B.delivered)} orders delivered`)),
      tile(W(`استُلم خلال ${T.response} د`, `Accepted within ${T.response} min`), pc(B.respondedOnTime), null, B.respondedOnTime !== null && B.respondedOnTime < 80 ? "sp-low" : ""),
      tile(W(`وُصّل خلال ${T.delivery} د`, `Delivered within ${T.delivery} min`), pc(B.deliveredOnTime), null, B.deliveredOnTime !== null && B.deliveredOnTime < 80 ? "sp-low" : ""),
      tile(W("أبطأ استجابة", "Slowest response"), mm(B.slowestResponse && B.slowestResponse.minutes), slow(B.slowestResponse)),
      tile(W("أبطأ توصيل", "Slowest delivery"), mm(B.slowestDelivery && B.slowestDelivery.minutes), slow(B.slowestDelivery)),
      tile(W(`لم يُستلم خلال ${T.alert} د`, `Not accepted within ${T.alert} min`), num(B.flagged), null, B.flagged ? "sp-low" : "")),
    h("section", { class: "card" }, h("h2", null, W("موظفو الضيافة — الأسرع أولاً", "Hospitality staff — fastest first")),
      h("p", { class: "sub" }, W(`الترتيب بمتوسط وقت التوصيل ثم الاستجابة. «في الوقت»: الطلبات التي وُصّلت خلال ${T.delivery} د.`, `Ranked by average delivery time, then response. “On time”: orders delivered within ${T.delivery} min.`)),
      R.staff.length ? h("div", { class: "table-wrap" }, h("table", { class: "rl-table" },
        h("thead", null, h("tr", null, ["#", t("role_pantry"), t("pt_handled"), W("متوسط الاستجابة", "Avg. response"), W("متوسط التوصيل", "Avg. delivery"), W("في الوقت", "On time"), t("pt_rating")].map((x, i) => h("th", { class: i > 1 ? "num" : null }, x)))),
        h("tbody", null, staffRows))) : empty()),
    h("div", { class: "grid cols2" },
      h("section", { class: "card" }, h("h2", null, W("حسب اليوم", "By day")), legend(COLORS.page, T),
        R.days.some((d) => d.orders) ? chart(R.days.map((d) => ({ ...d, label: dayLabel(d.day) })), { kind: "line", targets: T, label: W("متوسط الاستجابة والتوصيل حسب اليوم", "Average response and delivery by day") }) : empty()),
      h("section", { class: "card" }, h("h2", null, W("حسب ساعة اليوم — أوقات الضغط", "By hour of the day — busy times")), legend(COLORS.page, T),
        R.hours.length ? chart(R.hours.map((x) => ({ ...x, label: hourLabel(x.hour) })), { kind: "bar", targets: T, label: W("متوسط الاستجابة والتوصيل حسب الساعة", "Average response and delivery by hour") }) : empty(),
        R.hours.length ? h("div", { class: "sp-hours" }, R.hours.map((x) => h("span", { class: "chip" }, `${hourLabel(x.hour)} · ${num(x.orders)} ${W("طلب", x.orders === 1 ? "order" : "orders")}`))) : null)),
    h("section", { class: "card", id: "sp-flagged" }, h("h2", null, "⏱️ ", W(`طلبات لم تُستلم خلال ${T.alert} دقائق`, `Orders not accepted within ${T.alert} minutes`)),
      flaggedRows.length ? h("div", { class: "table-wrap" }, h("table", { class: "rl-table" },
        h("thead", null, h("tr", null, [t("pt_when"), t("pt_who"), W("انتظر", "Waited"), t("pt_by"), t("pt_status")].map((x) => h("th", null, x)))), h("tbody", null, flaggedRows))) : empty(W("لا توجد — كل الطلبات استُلمت في الوقت.", "None — every order was accepted in time."))));
}

/** Targets: Admin and HR; the "not accepted in time" alert switch: Admin. */
function targetsDialog(R, me, reload) {
  const inp = (k) => h("input", { type: "number", min: "1", max: "240", step: "0.5", value: R.targets[k], inputmode: "decimal" });
  const resp = inp("response"), deliv = inp("delivery"), late = inp("late"), alert = inp("alert");
  const sw = h("input", { type: "checkbox", checked: R.alertOn, disabled: me.user.role !== "admin", style: { width: "22px", height: "22px", minHeight: "0", flex: "none" } });
  const f = (label, el, hint) => h("label", { class: "field" }, h("span", null, label), el, hint ? h("small", { class: "muted" }, hint) : null);
  const dlg = h("dialog", { class: "dialog" },
    h("form", { method: "dialog", class: "form", onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api.put("/api/pantry/speed-targets", { response: Number(resp.value), delivery: Number(deliv.value), late: Number(late.value), alert: Number(alert.value), ...(me.user.role === "admin" ? { alert_on: sw.checked } : {}) });
        dlg.close(); toast(t("saved") || "✓"); reload();
      } catch (er) { toast(errText(er), "bad"); }
    } },
      h("h2", null, "🎯 ", W("أهداف السرعة", "Speed targets")),
      f(W("الاستلام خلال (دقيقة)", "Accept within (minutes)"), resp),
      f(W("التوصيل خلال (دقيقة)", "Deliver within (minutes)"), deliv),
      f(W("متأخر جدًا بعد (دقيقة)", "Very late after (minutes)"), late, W("في قائمة الطلبات: أخضر حتى هدف التوصيل، برتقالي حتى هذا الرقم، أحمر بعده.", "In the order list: green up to the delivery target, orange up to this, red after it.")),
      f(W("التنبيه إذا لم يُستلم خلال (دقيقة)", "Alert if not accepted within (minutes)"), alert),
      h("label", { class: "row", style: { gap: "10px", alignItems: "center", marginTop: "8px" } }, sw, h("b", null, W("تنبيه موظفي الضيافة والموارد البشرية", "Alert the hospitality staff and HR"))),
      h("p", { class: "sub" }, me.user.role === "admin" ? W("يصلهم إشعار مرة واحدة لكل طلب لم يُستلم في الوقت.", "They are told once for each order not accepted in time.") : W("التشغيل والإيقاف لمسؤول النظام.", "Only the system admin turns this on or off.")),
      h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, t("cancel")), h("button", { class: "btn primary", type: "submit" }, t("save")))));
  dlg.addEventListener("close", () => dlg.remove()); document.body.append(dlg); dlg.showModal();
}

/** Excel sheets. */
export function speedSheets(R) {
  const T = R.targets, B = R.boxes, n = (v) => (v === null || v === undefined ? "" : v);
  return [
    [W("السرعة — ملخص", "Speed — summary"), [
      [W("متوسط وقت الاستجابة (د)", "Average response time (min)"), n(B.avgResponse)], [W("متوسط وقت التوصيل (د)", "Average delivery time (min)"), n(B.avgDelivery)],
      [W(`% استُلم خلال ${T.response} د`, `% accepted within ${T.response} min`), n(B.respondedOnTime)], [W(`% وُصّل خلال ${T.delivery} د`, `% delivered within ${T.delivery} min`), n(B.deliveredOnTime)],
      [W("أبطأ استجابة (د)", "Slowest response (min)"), n(B.slowestResponse && B.slowestResponse.minutes)], [W("أبطأ توصيل (د)", "Slowest delivery (min)"), n(B.slowestDelivery && B.slowestDelivery.minutes)],
      [W(`لم يُستلم خلال ${T.alert} د`, `Not accepted within ${T.alert} min`), B.flagged], [W("الطلبات", "Orders"), B.orders]]],
    [W("موظفو الضيافة", "Hospitality staff"), [["#", t("role_pantry"), t("pt_handled"), W("متوسط الاستجابة (د)", "Avg. response (min)"), W("متوسط التوصيل (د)", "Avg. delivery (min)"), W("% في الوقت", "% on time"), t("pt_rating")],
      ...R.staff.map((s, i) => [s.handled ? i + 1 : "", nm(s) || s.username, s.handled, n(s.avgResponse), n(s.avgDelivery), n(s.onTime), n(s.rating)])]],
    [W("حسب اليوم", "By day"), [[t("date"), W("الطلبات", "Orders"), W("متوسط الاستجابة (د)", "Avg. response (min)"), W("متوسط التوصيل (د)", "Avg. delivery (min)")], ...R.days.map((d) => [dmy(d.day), d.orders, n(d.avgResponse), n(d.avgDelivery)])]],
    [W("حسب الساعة", "By hour"), [[W("الساعة", "Hour"), W("الطلبات", "Orders"), W("متوسط الاستجابة (د)", "Avg. response (min)"), W("متوسط التوصيل (د)", "Avg. delivery (min)")], ...R.hours.map((x) => [hourLabel(x.hour), x.orders, n(x.avgResponse), n(x.avgDelivery)])]],
    [W("لم يُستلم في الوقت", "Not accepted in time"), [[t("pt_when"), t("pt_who"), W("انتظر (د)", "Waited (min)"), t("pt_by"), t("pt_status")], ...R.flagged.map((f) => [`${dmy(f.at)} ${timeOf(f.at)}`, nm(f), n(f.waited), f.accepted ? who(f) : W("لم يُستلم", "Not accepted"), t("ps_" + f.status)])]],
  ];
}

/** PDF page contents (two pages): the boxes and the staff; the charts and the flagged orders. */
export function speedPdf(R) {
  const S = speedSheets(R), T = R.targets;
  const css = h("style", null, ".pt td,.pt th{font-size:10px;padding:3px 6px;border-bottom:1px solid #e3e8e6;text-align:start}.pt th{background:#eef3f2;color:#154540}.pt{width:100%;border-collapse:collapse;margin-bottom:12px}.sp-legend{display:flex;gap:14px;font-size:10px;color:#5A6B67;margin:2px 0 4px}.sp-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-inline-end:4px;vertical-align:middle}h2{font-size:13px;margin:8px 0 4px}");
  const tbl = ([name, rows], headRow = true) => h("div", null, h("h2", null, name), h("table", { class: "pt" }, h("tbody", null, rows.map((r, i) => h("tr", null, r.map((c) => h(i === 0 && headRow ? "th" : "td", null, String(c))))))));
  return [
    [css, tbl(S[0], false), tbl(S[1])],
    [css, h("h2", null, W("حسب اليوم", "By day")), legend(COLORS.pdf, T), chart(R.days.map((d) => ({ ...d, label: dayLabel(d.day) })), { kind: "line", targets: T, colors: COLORS.pdf, label: "" }),
      h("h2", null, W("حسب ساعة اليوم", "By hour of the day")), chart(R.hours.map((x) => ({ ...x, label: hourLabel(x.hour) })), { kind: "bar", targets: T, colors: COLORS.pdf, label: "" }),
      tbl([S[4][0], S[4][1].slice(0, 25)])],
    // every late order, as on screen: the rest on further pages
    ...Array.from({ length: Math.ceil(Math.max(0, S[4][1].length - 25) / 35) }, (_, i) => [css, tbl([S[4][0], [S[4][1][0], ...S[4][1].slice(25 + i * 35, 25 + (i + 1) * 35)]])]),
  ];
}
export async function loadSpeed(from, to) { return api.get(`/api/pantry/speed?from=${from}&to=${to}`); }
