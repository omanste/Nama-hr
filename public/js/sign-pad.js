// لوحة التوقيع / Signature pad: draw with a finger, a pen or the mouse (pointer events). Sharp on high-DPI screens; the
// result is a PNG (transparent background, dark ink) trimmed to the drawing, as a data URL.
import { t } from "./i18n.js";
import { h } from "./ui.js";

/** signPad() → { el, isEmpty(), clear(), toDataUrl() } */
export function signPad({ height = 200 } = {}) {
  const canvas = h("canvas", { class: "sign-pad-canvas", "aria-label": t("ct_sign_here"), role: "img", style: { height: `${height}px` } });
  const hint = h("span", { class: "sign-pad-hint", "aria-hidden": "true" }, t("ct_sign_here"));
  let strokes = 0, drawing = false, last = null, ctx = null, dpr = 1;
  const clearBtn = h("button", { class: "btn small", type: "button", onclick: () => clear() }, t("ct_sign_clear"));
  const el = h("div", { class: "sign-pad" }, h("div", { class: "sign-pad-box" }, canvas, hint), h("div", { class: "row end" }, clearBtn));

  function size() {
    const r = canvas.getBoundingClientRect();
    if (!r.width) return;
    const keep = strokes ? canvas.toDataURL("image/png") : null;
    dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.lineWidth = 2.4; ctx.strokeStyle = "#0b1f3a";
    if (keep) { const im = new Image(); im.onload = () => ctx.drawImage(im, 0, 0, r.width, r.height); im.src = keep; }
  }
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, p: e.pressure || 0.5 }; };
  canvas.addEventListener("pointerdown", (e) => {
    if (!ctx) size();
    e.preventDefault(); canvas.setPointerCapture(e.pointerId);
    drawing = true; last = pos(e);
    ctx.beginPath(); ctx.arc(last.x, last.y, 1.2, 0, Math.PI * 2); ctx.fillStyle = ctx.strokeStyle; ctx.fill();
    strokes++; hint.hidden = true;
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of evs) {
      const p = pos(ev);
      ctx.lineWidth = e.pointerType === "pen" ? 1.4 + p.p * 2.4 : 2.4;
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      last = p;
    }
  });
  const end = () => { drawing = false; last = null; };
  canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end); canvas.addEventListener("pointerleave", end);
  canvas.style.touchAction = "none"; // the finger draws; the page doesn't scroll under it
  new ResizeObserver(() => size()).observe(canvas);

  function clear() { strokes = 0; if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height); hint.hidden = false; }
  /** The drawing alone (trimmed, with a small margin), at most 900 px wide. */
  function toDataUrl() {
    if (!strokes) return null;
    const w = canvas.width, hh = canvas.height, data = canvas.getContext("2d").getImageData(0, 0, w, hh).data;
    let x0 = w, y0 = hh, x1 = -1, y1 = -1;
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return null;
    const m = Math.round(8 * dpr); x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(hh - 1, y1 + m);
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1, k = Math.min(1, 900 / cw);
    const out = document.createElement("canvas"); out.width = Math.round(cw * k); out.height = Math.round(ch * k);
    out.getContext("2d").drawImage(canvas, x0, y0, cw, ch, 0, 0, out.width, out.height);
    return out.toDataURL("image/png");
  }
  return { el, clear, isEmpty: () => !strokes, toDataUrl };
}
