// One look for choosing channels (Settings › WhatsApp & E-mail and "My notifications" in my profile): the icons side by
// side — the portal, WhatsApp, e-mail — each with its tick box; the name shows on hover (and is read by screen readers).
import { h } from "./ui.js";
import { t } from "./i18n.js";

const SVG = {
  // the portal: a bell
  portal: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-2 2v1h18v-1Z"/><circle cx="18.5" cy="5.5" r="3" fill="#DCB96B"/></svg>',
  // WhatsApp: the green speech bubble with the handset
  whatsapp: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="#25D366" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Z"/><path fill="#fff" d="M17.3 14.6c-.3-.1-1.7-.8-1.9-.9-.3-.1-.5-.1-.6.1l-.9 1.1c-.2.2-.3.2-.6.1a7.6 7.6 0 0 1-3.8-3.3c-.3-.5.3-.5.8-1.6.1-.2 0-.4 0-.5l-.9-2.1c-.2-.5-.4-.5-.6-.5h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7c.1.2 1.9 2.9 4.6 4 1.7.7 2.4.8 3.2.7.5-.1 1.7-.7 1.9-1.4.2-.7.2-1.2.2-1.4-.1-.1-.3-.2-.6-.3Z"/></svg>',
  // e-mail: an envelope
  email: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="2" y="4.5" width="20" height="15" rx="2.5" fill="#2F6FB5"/><path d="m3.5 7 8.5 6 8.5-6" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
export const chanName = (ch) => t({ portal: "ng_portal", whatsapp: "mc_whatsapp", email: "mc_email" }[ch]);

/** The icon of a channel, with its name as the tooltip. */
export function chanIcon(ch) {
  const el = h("span", { class: "ch-ico", title: chanName(ch) });
  el.innerHTML = SVG[ch];
  return el;
}

/** The tick boxes: items = [{ch, on, disabled, tip, onchange}] in the order shown. Each box carries data-ch and the name
 * `${name}_${ch}`; the tooltip is the channel's name, or `tip` (why it can't be changed). */
export function chanTicks(name, items, { label = "" } = {}) {
  const inputs = {};
  const el = h("div", { class: "ch-ticks", "data-ticks": name }, items.map((x) => {
    const tip = x.tip ? `${chanName(x.ch)} — ${x.tip}` : chanName(x.ch);
    const cb = inputs[x.ch] = h("input", { type: "checkbox", name: `${name}_${x.ch}`, "data-ch": x.ch, checked: !!x.on, disabled: !!x.disabled,
      "aria-label": label ? `${label} · ${chanName(x.ch)}` : chanName(x.ch), onchange: x.onchange || null });
    return h("label", { class: `ch-tick${x.disabled ? " off" : ""}`, title: tip }, chanIcon(x.ch), cb);
  }));
  el.inputs = inputs;
  return el;
}
