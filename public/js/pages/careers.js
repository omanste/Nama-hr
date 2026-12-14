// الوظائف · Careers (#/careers, public, no sign-in): one fixed link (and QR code, Recruitment › Vacancies) for social
// media, the company website and posters. Every vacancy still taking applications, newest first: the title, the
// department, the closing date and the number needed, with «Apply» (the vacancy's own application page), «Copy link» and
// «Share on WhatsApp». Search by title, filter by department. The logo, the company name and the phone come from
// Settings › Companies. Nothing internal (no applicant counts, names, salaries or notes). HR turns the page on or off in
// Settings › Recruitment. Arabic first; English, light / dark from the top; phone, iPad and desktop.
import { t, nm } from "../i18n.js";
import { h, toast, dmy, num } from "../ui.js";
import { themeButton, toggleLang } from "../app.js";

async function pub(path) {
  let res;
  try { res = await fetch(path, { credentials: "omit" }); } catch { throw { error: "offline" }; }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw { status: res.status, ...(data || { error: "error" }) };
  return data;
}
const applyUrl = (token) => `${location.origin}/#/apply/${token}`;
const dept = (v) => nm({ name_ar: v.dept_ar, name_en: v.dept_en }) || "";

export async function render(el) {
  const logo = h("img", { class: "cr-logo", src: "/api/careers/logo", alt: t("company"), onerror: (e) => { e.target.onerror = null; e.target.classList.add("cr-logo-mark"); e.target.src = "/logo-wordmark.png"; } });
  const company = h("div", { class: "cr-company" });
  const phone = h("div", { class: "cr-phone" });
  const body = h("div", { class: "cr-body" }, h("p", { class: "sub" }, t("loading")));
  el.append(h("div", { class: "cr-wrap" },
    h("header", { class: "cr-head" },
      h("div", { class: "cr-head-in" },
        h("div", { class: "cr-brand" }, logo, h("div", null, company, phone)),
        h("div", { class: "row", style: { gap: "6px" } }, themeButton("btn small"), h("button", { class: "btn small", type: "button", "data-act": "lang", onclick: toggleLang }, t("lang_toggle")))),
      h("div", { class: "cr-head-in cr-hero" }, h("h1", null, t("cr_title")), h("p", null, t("cr_intro")))),
    h("div", { class: "cr-main" }, body)));

  let d;
  try { d = await pub("/api/careers"); }
  catch (e) { body.replaceChildren(h("div", { class: "note bad", role: "alert" }, e.error === "too_many" ? t("apl_too_many") : t("cr_error"))); return; }
  const coName = nm(d.company, "name") || t("company");
  company.textContent = coName;
  document.title = `${t("cr_title")} · ${coName}`;
  if (d.company.phone) phone.replaceChildren("☎ ", h("a", { href: `tel:${d.company.phone.replace(/[^\d+]/g, "")}`, dir: "ltr" }, d.company.phone));
  if (!d.on) { body.replaceChildren(h("div", { class: "card cr-empty", "data-careers": "off" }, h("p", null, t("cr_off")))); return; }
  if (!d.items.length) { body.replaceChildren(h("div", { class: "card cr-empty", "data-careers": "none" }, h("div", { class: "cr-empty-icon", "aria-hidden": "true" }, "🗂"), h("p", null, t("cr_none")))); return; }

  // the departments in use, in the page's language
  const deps = [...new Map(d.items.filter(dept).map((v) => [dept(v), v])).keys()].sort((a, b) => a.localeCompare(b));
  const q = h("input", { type: "search", name: "q", placeholder: t("cr_search"), "aria-label": t("cr_search"), dir: "auto" });
  const dsel = h("select", { name: "dept", "aria-label": t("cr_dept") }, h("option", { value: "" }, t("cr_all_depts")), deps.map((x) => h("option", { value: x }, x)));
  const count = h("p", { class: "sub cr-count", "aria-live": "polite" });
  const list = h("div", { class: "cr-list" });
  const draw = () => {
    const s = q.value.trim().toLowerCase(), dv = dsel.value;
    const rows = d.items.filter((v) => (!dv || dept(v) === dv) && (!s || [v.title_ar, v.title_en].some((x) => x && x.toLowerCase().includes(s))));
    count.textContent = t("cr_count", { n: num(rows.length) });
    list.replaceChildren(...(rows.length ? rows.map(card) : [h("p", { class: "sub cr-nomatch", "data-careers": "nomatch" }, t("cr_nomatch"))]));
  };
  q.addEventListener("input", draw); dsel.addEventListener("change", draw);
  body.replaceChildren(h("div", { class: "cr-tools" }, q, deps.length > 1 ? dsel : null), count, list);
  draw();
}

function card(v) {
  const url = applyUrl(v.token), title = nm(v, "title");
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); } catch { const i = h("input", { value: url }); document.body.append(i); i.select(); document.execCommand && document.execCommand("copy"); i.remove(); }
    toast(t("rc_vac_copied"));
  };
  const wa = `https://wa.me/?text=${encodeURIComponent(`${title}\n${url}`)}`;
  return h("article", { class: "card cr-card", "data-job": v.token },
    h("h2", { dir: "auto" }, title),
    h("div", { class: "cr-meta" },
      dept(v) ? h("span", null, "🏢 ", dept(v)) : null,
      v.closes_on ? h("span", null, "🗓 ", t("apl_closes", { d: dmy(v.closes_on) })) : null,
      h("span", null, "👥 ", t("cr_needed", { n: num(v.needed) }))),
    h("div", { class: "cr-actions" },
      h("a", { class: "btn primary", href: `#/apply/${v.token}`, "data-act": "apply" }, t("cr_apply")),
      h("button", { class: "btn small", type: "button", "data-act": "copy-link", onclick: copy }, "📋 ", t("cr_copy")),
      h("a", { class: "btn small", href: wa, target: "_blank", rel: "noopener", "data-act": "share-wa" }, "💬 ", t("cr_share_wa"))));
}
