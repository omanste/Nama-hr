// Business trips & compensation — the rules, view-only for HR, the CEO and the Chairman (Admin edits them in Settings).
import { t } from "../i18n.js";
import { h, pageHead, backLink } from "../ui.js";
import { tripSettingsCard } from "../trip-settings.js";

export async function render(el, _p, { me }) {
  if (!["hr", "admin", "ceo", "chairman"].includes(me.user.role)) throw { status: 403 };
  el.append(backLink("#/attendance/allowances"), pageHead(t("ts_title"), me.user.role === "admin" ? h("a", { class: "btn", href: "#/settings?tab=trips" }, t("nav_settings")) : null), tripSettingsCard());
}
