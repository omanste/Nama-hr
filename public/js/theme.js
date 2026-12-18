// Light / dark: follows the phone or computer until the person picks one; the choice is kept on this device.
// Loaded as a plain script in <head> (before the page draws, so there is no flash) and imported by the app.
(function () {
  const KEY = "hr_theme";
  const media = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
  const saved = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const current = () => saved() || (media && media.matches ? "dark" : "light");
  function apply() {
    const s = saved();
    if (s) document.documentElement.setAttribute("data-theme", s); else document.documentElement.removeAttribute("data-theme");
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", current() === "dark" ? "#0B1614" : "#154540");
  }
  /** "auto" (follow the phone or computer), "light" or "dark" */
  const mode = () => saved() || "auto";
  function set(m) {
    try { if (m === "light" || m === "dark") localStorage.setItem(KEY, m); else localStorage.removeItem(KEY); } catch {}
    apply();
  }
  function toggle() {
    const next = current() === "dark" ? "light" : "dark";
    try { localStorage.setItem(KEY, next); } catch {}
    apply();
    return next;
  }
  if (media && media.addEventListener) media.addEventListener("change", apply);
  window.hrTheme = { current, toggle, apply, mode, set };
  apply();
})();
// The texts in the person's language (public/js/i18n.js loads them before the app starts): asked for now, together with
// the app's own files, instead of after them. Same address as the app's import, so the browser uses this copy.
(function () {
  try {
    if (!document.currentScript || !/\bv=/.test(document.currentScript.src)) return;
    const v = /[?&]v=([^&]+)/.exec(document.currentScript.src)[1];
    let l = "ar";
    try { if (localStorage.getItem("hr_lang") === "en") l = "en"; } catch {}
    const link = document.createElement("link");
    link.rel = "modulepreload"; link.href = `/js/i18n-dict.${l}.js?v=${v}`;
    document.head.appendChild(link);
  } catch {}
})();
