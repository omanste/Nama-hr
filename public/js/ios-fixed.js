// iPhone / iPad (above all the home-screen app): when the keyboard closes, iOS can leave the page pushed up (and fixed
// parts raised in the middle of the screen) until the next scroll. The signed-in portal on a phone scrolls inside its
// content area (app.css, html.has-shell), so the window itself must sit at the top: put it back there. On the other
// pages (sign-in, apply, sign), nudge the page by one pixel and back so iOS re-places fixed parts. Other devices: nothing.
const EDITABLE = "input, textarea, select, [contenteditable]";

export function isIos(nav = navigator) {
  return /iP(hone|ad|od)/.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
}

export function watchIosFixed(win = window) {
  if (!isIos(win.navigator)) return false;
  const doc = win.document;
  let timer = 0;
  const settle = () => {
    clearTimeout(timer);
    timer = setTimeout(() => win.requestAnimationFrame(() => {
      const a = doc.activeElement;
      if (a && a.matches && a.matches(EDITABLE)) return; // the keyboard is (still) open
      if (doc.documentElement.classList.contains("has-shell")) { if (win.scrollY || win.scrollX) win.scrollTo(0, 0); return; }
      const x = win.scrollX, y = win.scrollY;
      win.scrollTo(x, y + 1); win.scrollTo(x, y);
    }), 100);
  };
  doc.addEventListener("focusout", (e) => { if (e.target && e.target.matches && e.target.matches(EDITABLE)) settle(); });
  const vv = win.visualViewport;
  if (vv) { let last = vv.height; vv.addEventListener("resize", () => { if (vv.height > last) settle(); last = vv.height; }); }
  win.addEventListener("pageshow", settle);
  doc.addEventListener("visibilitychange", () => { if (doc.visibilityState === "visible") settle(); });
  return true;
}
