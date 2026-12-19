/* Passkeys for signing in (server/passkeys.mjs): "Sign in with Face ID / fingerprint" on the sign-in page (and the phone QR
 * on a computer), the offer after a sign-in to enable it on this device, and the list in My profile › Security.
 * The device checks its owner; the portal gets only a signature and keeps only a public key. Check-in is separate. */
import { api } from "./api.js";
import { t } from "./i18n.js";
import { h, toast, errText, dateTime, confirm } from "./ui.js";

const fromB64u = (s) => { const b = atob(String(s).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, (c) => c.charCodeAt(0)).buffer; };
const toB64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const credJSON = (c) => {
  const r = c.response, out = { id: c.id, rawId: toB64u(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {}, authenticatorAttachment: c.authenticatorAttachment || undefined, response: { clientDataJSON: toB64u(r.clientDataJSON) } };
  if (r.attestationObject) { out.response.attestationObject = toB64u(r.attestationObject); out.response.transports = r.getTransports ? r.getTransports() : []; }
  if (r.authenticatorData) { out.response.authenticatorData = toB64u(r.authenticatorData); out.response.signature = toB64u(r.signature); out.response.userHandle = r.userHandle ? toB64u(r.userHandle) : undefined; }
  return out;
};
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
/** A phone or tablet (no "use your phone" QR there). */
export const isMobile = () => isIOS() || /Android|Mobile/.test(navigator.userAgent);
export const passkeySupported = () => !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.get);
/** Does this device have Face ID / fingerprint / Windows Hello? (Some iPhones answer "no" wrongly: false only stops the offer.) */
export async function platformReady() {
  try { return passkeySupported() && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch { return false; }
}
/** A message for the device's own prompt failing. Cancelled → null (nothing to say). */
export function passkeyError(e, { adding = false } = {}) {
  const code = (e && e.name) || "";
  if (code === "NotAllowedError" || code === "AbortError") return adding && isIOS() ? t("pk_ios_setup") : null;
  if (code === "InvalidStateError") return t("pk_already_here");
  if (code === "NotSupportedError" || code === "SecurityError") return t("pk_unsupported");
  return e && e.error ? errText(e) : t("pk_failed");
}

/** Sign in with a passkey. hybrid: on a computer, straight to the phone QR. Resolves the /api/login answer. */
export async function passkeySignIn({ hybrid = false, remember = false } = {}) {
  const { challengeId, options: o } = await api.post("/api/login/passkey/options", { hybrid });
  const pk = { ...o, challenge: fromB64u(o.challenge), allowCredentials: [] };
  const c = await navigator.credentials.get({ publicKey: pk, mediation: "optional" });
  if (!c) throw Object.assign(new Error("cancelled"), { name: "NotAllowedError" });
  return api.post("/api/login/passkey", { challengeId, response: credJSON(c), remember });
}

/** Add a passkey on this device. The options are fetched first, then `tap` (a button inside the user's tap) opens the
 * device's prompt — an iPhone shows Face ID only when it starts straight from a tap. */
async function addHere(tap) {
  const o = await api.post("/api/me/passkeys/options", {});
  const pk = { ...o, challenge: fromB64u(o.challenge), user: { ...o.user, id: fromB64u(o.user.id) }, excludeCredentials: (o.excludeCredentials || []).map((x) => ({ ...x, id: fromB64u(x.id) })) };
  const c = await tap(() => navigator.credentials.create({ publicKey: pk }));
  if (!c) throw Object.assign(new Error("cancelled"), { name: "NotAllowedError" });
  return api.post("/api/me/passkeys", credJSON(c));
}
const OFFER = (uid) => `hr_pk_offer_${uid}`;
/** A window with a button that opens the device's prompt inside the tap. Resolves the prompt's answer, or null if closed. */
function tapWindow({ title, text, ok, later, id }) {
  return (start) => new Promise((resolve, reject) => {
    let started = false;
    const go = h("button", { class: "btn primary", type: "button", id: `${id}-ok`, onclick: () => { started = true; dlg.close(); try { Promise.resolve(start()).then(resolve, reject); } catch (e) { reject(e); } } }, ok);
    const dlg = h("dialog", { class: "dialog", id }, h("div", { class: "form" }, h("h2", null, "🔐 ", title), h("p", { class: "sub" }, text),
      h("p", { class: "sub pk-note" }, t("pk_private")),
      h("div", { class: "row end" }, h("button", { class: "btn", type: "button", id: `${id}-later`, onclick: () => dlg.close() }, later), go)));
    dlg.addEventListener("close", () => { dlg.remove(); if (!started) resolve(null); });
    document.body.append(dlg); dlg.showModal(); go.focus();
  });
}

/** After a sign-in: offer "Enable Face ID / fingerprint on this device" once (again after 30 days if "Not now"). */
export async function offerAfterSignIn(me, how) {
  try {
    if (!me || !me.user || how === "passkey" || !(await platformReady())) return;
    const key = OFFER(me.user.id), was = localStorage.getItem(key);
    if (was === "on" || (was && Date.now() - Number(was) < 30 * 864e5)) return;
    const st = await api.get("/api/me/passkeys");
    if (!st.allowed) return;
    let added = null;
    try {
      added = await addHere(tapWindow({ title: t("pk_offer_title"), text: t("pk_offer_text"), ok: t("pk_enable"), later: t("pk_not_now"), id: "pk-offer" }));
    } catch (e) {
      if (e && e.name === "InvalidStateError") { localStorage.setItem(key, "on"); return; } // this device already has one
      const m = passkeyError(e, { adding: true }); if (m) toast(m, "bad");
    }
    if (added) { localStorage.setItem(key, "on"); toast(t("pk_added")); } else localStorage.setItem(key, String(Date.now()));
  } catch { /* the offer never stops a sign-in */ }
}

/** My profile › Security: the passkeys (device, added, last used) with Remove, and "Add on this device". */
export function passkeysSection() {
  const box = h("div", { class: "tf-section", id: "pk-section" }, h("div", { class: "loading" }, t("loading")));
  const load = async () => { try { draw(await api.get("/api/me/passkeys")); } catch (e) { box.replaceChildren(h("p", { class: "sub" }, errText(e))); } };
  const draw = (s) => {
    if (!s.allowed) { box.replaceChildren(); box.hidden = true; return; }
    const add = h("button", { class: "btn small primary", type: "button", id: "pk-add", onclick: async () => {
      try {
        const r = await addHere(tapWindow({ title: t("pk_add_title"), text: t("pk_offer_text"), ok: t("pk_enable"), later: t("cancel"), id: "pk-add-dlg" }));
        if (r) { toast(t("pk_added")); draw({ allowed: true, items: r.items }); }
      } catch (e) { const m = passkeyError(e, { adding: true }); if (m) toast(m, "bad"); }
    } }, "＋ ", t("pk_add_here"));
    box.replaceChildren(
      h("h3", null, "🫆 ", t("pk_title")),
      h("p", { class: "sub" }, t("pk_sub")),
      s.items.length ? h("div", { class: "list pk-list" }, s.items.map((p) => h("div", { class: "item", "data-pk": p.id },
        h("span", { class: "tf-ic" }, "🔑"),
        h("div", { class: "grow" }, h("div", { class: "title" }, p.device || "—"),
          h("div", { class: "meta" }, `${t("pk_added_on")} ${dateTime(p.created_at)} · ${t("pk_last_used")} ${p.last_used_at ? dateTime(p.last_used_at) : "—"}`)),
        h("button", { class: "btn small danger", type: "button", onclick: async () => {
          if (!(await confirm(t("pk_remove_q", { d: p.device || "—" }), { danger: true }))) return;
          try { draw({ allowed: true, ...(await api.del(`/api/me/passkeys/${p.id}`)) }); toast(t("saved")); } catch (e) { toast(errText(e), "bad"); }
        } }, t("tf_remove"))))) : h("p", { class: "sub" }, t("pk_none")),
      passkeySupported() ? h("div", { class: "row" }, add) : h("p", { class: "sub" }, t("pk_unsupported")));
  };
  load();
  return box;
}
