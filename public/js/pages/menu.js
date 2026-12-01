import { t, getLang } from "../i18n.js";
import { h } from "../ui.js";
import { menuItems, icon, signOut, toggleLang } from "../app.js";

export async function render(el) {
  // the theme and the language (on a phone they are here rather than in the top bar)
  const dark = () => window.hrTheme && window.hrTheme.current() === "dark";
  const themeLabel = h("span", { class: "grow", style: { textAlign: "start" } }, t(dark() ? "theme_light" : "theme_dark"));
  const themeIc = h("span", { "aria-hidden": "true", style: { width: "22px", textAlign: "center" } }, dark() ? "☀️" : "🌙");
  const rowBtn = (attrs, ...kids) => h("button", { class: "item", type: "button", style: { width: "100%", font: "inherit", cursor: "pointer" }, ...attrs }, ...kids);
  el.append(h("h1", null, t("nav_more")),
    h("div", { class: "list menu-prefs" },
      rowBtn({ onclick: () => { window.hrTheme && window.hrTheme.toggle(); themeLabel.textContent = t(dark() ? "theme_light" : "theme_dark"); themeIc.textContent = dark() ? "☀️" : "🌙"; } }, themeIc, themeLabel),
      rowBtn({ onclick: toggleLang, lang: getLang() === "ar" ? "en" : "ar" }, h("span", { "aria-hidden": "true", style: { width: "22px", textAlign: "center" } }, "🌐"), h("span", { class: "grow", style: { textAlign: "start" } }, t("lang_toggle")))),
    h("div", { class: "list" }, menuItems().map(([href, key, ic, count]) => h("a", { class: "item", href }, icon(ic), h("span", { class: "grow" }, t(key)), count ? h("span", { class: "badge b-pending" }, count) : null)),
      h("a", { class: "item", href: "#/notifications" }, icon("bell"), h("span", { class: "grow" }, t("push_title"))),
      h("a", { class: "item", href: "#/password" }, icon("key"), h("span", { class: "grow" }, t("change_password"))),
      h("button", { class: "item", type: "button", onclick: signOut, style: { width: "100%", font: "inherit", cursor: "pointer" } }, icon("user"), h("span", { class: "grow", style: { textAlign: "start" } }, t("sign_out")))));
}
