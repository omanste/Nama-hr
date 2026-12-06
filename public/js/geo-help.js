// When the phone refuses its location (check-in, or HR's "Use my location here"): a window with the steps for the device
// in use — iPhone / iPad with Safari or the portal on the Home Screen, iPhone with Chrome, Android, Windows, Mac — and
// "Other devices" for when the guess is wrong. "Try again" asks for the location again.
import { getLang } from "./i18n.js";
import { h } from "./ui.js";

const W = (ar, en) => (getLang() === "ar" ? ar : en);

/** "ios" | "ios-chrome" | "android" | "windows" | "mac" | "other" (an iPad in desktop mode says Mac, with a touch screen) */
export function deviceKind(ua = navigator.userAgent, touch = navigator.maxTouchPoints || 0) {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
  if (ios) return /CriOS/.test(ua) ? "ios-chrome" : "ios";
  if (/Android/.test(ua)) return "android";
  if (/Windows/.test(ua)) return "windows";
  if (/Macintosh/.test(ua)) return "mac";
  return "other";
}

const LOC_ON = () => W("الإعدادات ← الخصوصية والأمن ← خدمات الموقع ← شغّلها.", "Settings → Privacy & Security → Location Services → turn it on.");
const STEPS = {
  ios: () => [
    LOC_ON(),
    W("في الشاشة نفسها: مواقع Safari ← «أثناء استخدام التطبيق»، وفعّل «الموقع الدقيق».", "On the same screen: Safari Websites → “While Using the App”, and turn on “Precise Location”."),
    W("افتح البوابة في Safari، اضغط «aA» بجانب العنوان ← إعدادات موقع الويب ← الموقع ← «سماح».", "Open the portal in Safari, tap “aA” by the address → Website Settings → Location → “Allow”."),
    W("أغلق البوابة تماماً ثم افتحها واضغط «تسجيل حضور»، واختر «سماح» إن سُئلت.", "Close the portal fully, open it again and tap “Check in”; choose “Allow” if asked."),
  ],
  "ios-chrome": () => [
    LOC_ON(),
    W("الإعدادات ← Chrome ← الموقع ← «أثناء استخدام التطبيق»، وفعّل «الموقع الدقيق».", "Settings → Chrome → Location → “While Using the App”, and turn on “Precise Location”."),
    W("أغلق Chrome تماماً ثم افتح البوابة واضغط «تسجيل حضور».", "Close Chrome fully, open the portal and tap “Check in”."),
  ],
  android: () => [
    W("اسحب من أعلى الشاشة وشغّل «الموقع».", "Swipe down from the top of the screen and turn on “Location”."),
    W("في Chrome اضغط الرمز بجانب العنوان (🔒) ← الأذونات ← الموقع ← «سماح».", "In Chrome, tap the icon beside the address (🔒) → Permissions → Location → “Allow”."),
    W("إن لم ينجح: الإعدادات ← التطبيقات ← Chrome (أو متصفحك) ← الأذونات ← الموقع ← «السماح أثناء الاستخدام».", "If that doesn't work: Settings → Apps → Chrome (or your browser) → Permissions → Location → “Allow only while using the app”."),
    W("أعد تحميل الصفحة واضغط «تسجيل حضور».", "Reload the page and tap “Check in”."),
  ],
  windows: () => [
    W("اضغط الرمز يسار العنوان (🔒) ← الموقع ← «سماح»، ثم أعد تحميل الصفحة.", "Click the icon left of the address (🔒) → Location → “Allow”, then reload the page."),
    W("Windows: الإعدادات ← الخصوصية والأمان ← الموقع ← شغّله.", "Windows: Settings → Privacy & security → Location → turn it on."),
  ],
  mac: () => [
    W("اضغط الرمز يسار العنوان (🔒) ← الموقع ← «سماح»، ثم أعد تحميل الصفحة.", "Click the icon left of the address (🔒) → Location → “Allow”, then reload the page."),
    W("Mac: إعدادات النظام ← الخصوصية والأمن ← خدمات الموقع ← شغّلها لمتصفحك.", "Mac: System Settings → Privacy & Security → Location Services → turn it on for your browser."),
  ],
};
const TITLES = {
  ios: () => W("iPhone / iPad — Safari أو البوابة على الشاشة الرئيسية", "iPhone / iPad — Safari or the portal on the Home Screen"),
  "ios-chrome": () => W("iPhone / iPad — Chrome", "iPhone / iPad — Chrome"),
  android: () => "Android",
  windows: () => W("كمبيوتر Windows", "Windows computer"),
  mac: () => W("كمبيوتر Mac", "Mac computer"),
};
const block = (k, open = true) => h("div", { class: "gh-block" }, open ? null : h("h3", null, TITLES[k]()), h("ol", { class: "gh-steps" }, STEPS[k]().map((s) => h("li", null, s))));

/** The window; resolves true for "Try again", false for "Close". */
export function geoHelp({ kind = deviceKind() } = {}) {
  const mine = STEPS[kind] ? kind : null;
  const others = Object.keys(STEPS).filter((k) => k !== mine);
  return new Promise((resolve) => {
    let answer = false;
    const dlg = h("dialog", { class: "dialog gh-dialog" },
      h("h2", null, "📍 ", W("اسمح بالموقع لتسجيل الحضور", "Allow location to check in")),
      h("p", { class: "sub" }, W("تسجيل الحضور يحتاج موقعك، وجهازك لا يشاركه مع البوابة. فعّله مرة واحدة:", "Check-in needs your location, and your device isn't sharing it with the portal. Turn it on once:")),
      mine ? h("p", { class: "gh-device" }, TITLES[mine]()) : null,
      mine ? block(mine) : null,
      h("details", { class: "gh-others", open: mine ? null : true }, h("summary", null, W("الأجهزة الأخرى", "Other devices")), others.map((k) => block(k, false))),
      h("div", { class: "row end", style: { gap: "8px", marginTop: "12px" } },
        h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, W("إغلاق", "Close")),
        h("button", { class: "btn primary", type: "button", onclick: () => { answer = true; dlg.close(); } }, W("حاول مجدداً", "Try again"))));
    dlg.addEventListener("close", () => { dlg.remove(); resolve(answer); });
    document.body.append(dlg); dlg.showModal();
  });
}
