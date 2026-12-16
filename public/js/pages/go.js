// An old address that moved: replace it with the new one (no extra Back step), keeping its query (e.g. ?date=).
export async function render(_el, _p, { opts, query }) {
  const q = new URLSearchParams(query);
  q.delete("from");
  if (opts.type) q.set("type", opts.type);
  const s = q.toString();
  location.replace(`${location.pathname}${location.search}#${opts.to}${s ? `?${s}` : ""}`);
}
