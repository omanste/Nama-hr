// The public contract verification page (/v/<token>, drawn by the server): "Check a PDF copy you have" — the PDF is
// hashed here in the browser (SHA-256; the file never leaves the device) and only the hash is sent to compare with the
// locked contract's. Arabic and English; no i18n module on this page.
(function () {
  var input = document.getElementById("pdf"), out = document.getElementById("out");
  if (!input || !out) return;
  var show = function (ar, en, color) {
    out.textContent = "";
    var a = document.createElement("div"); a.textContent = ar;
    var e = document.createElement("div"); e.textContent = en; e.className = "en";
    out.style.color = color || ""; out.append(a, e);
  };
  input.addEventListener("change", function () {
    var file = input.files && input.files[0];
    if (!file) return;
    if (!(window.crypto && crypto.subtle)) { show("لا يدعم هذا المتصفح الفحص.", "This browser can't check the file.", "#B3261E"); return; }
    show("جارٍ الفحص…", "Checking…");
    file.arrayBuffer().then(function (buf) { return crypto.subtle.digest("SHA-256", buf); }).then(function (d) {
      var hex = Array.prototype.map.call(new Uint8Array(d), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
      return fetch("/api/verify/hash", { method: "POST", credentials: "omit", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: out.getAttribute("data-token"), sha256: hex }) });
    }).then(function (r) {
      if (r.status === 429) throw new Error("busy");
      return r.json();
    }).then(function (j) {
      if (j && j.match) show("✓ النسخة مطابقة للعقد الموقّع.", "✓ This copy matches the signed contract.", "#1B7F4B");
      else show("✗ النسخة غير مطابقة — قد تكون عُدّلت.", "✗ This copy does not match — it may have been changed.", "#B3261E");
    }).catch(function (e) {
      if (e && e.message === "busy") show("محاولات كثيرة، حاول لاحقاً.", "Too many attempts — try again later.", "#B3261E");
      else show("تعذّر الفحص، حاول مرة أخرى.", "The check failed — try again.", "#B3261E");
    }).finally(function () { input.value = ""; });
  });
})();
