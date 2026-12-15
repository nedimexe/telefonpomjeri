const UA = { "user-agent": "Mozilla/5.0", accept: "text/html,application/json" };
const toks = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
const BAD = ["baterija","baterije","maska","maske","futrola","futrole","staklo","folija","punjac","punjaci","kabl","kabel","adapter","slusalice","kutija","dijelovi","dio","displej","ekran","ploca","zamjena","poklopac","zastita","drzac","kuciste","servis","popravak","oklop","case","cover","charger"];
const VAR = ["pro","max","plus","ultra","lite","fe","mini","air","fold","flip","note","neo","edge","gt"];

// da li naslov odgovara upravo traženom telefonu (a ne varijanti ili dodatku)
function match(q, title, price, minPrice) {
  const need = toks(q).filter((w) => w !== "5g" && w !== "4g");
  const t = toks(title), ts = new Set(t);
  if (!need.every((w) => ts.has(w))) return false;
  if (BAD.some((w) => ts.has(w))) return false;
  const qs = new Set(need);
  if (VAR.some((v) => ts.has(v) && !qs.has(v))) return false;
  if (Number.isFinite(price) && minPrice && price < minPrice) return false;
  return true;
}

async function procomp(q) {
  try {
    const r = await fetch("https://procomp.ba/index.php?controller=search&s=" + encodeURIComponent(q), { headers: UA, redirect: "follow", signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const html = await r.text();
    const links = [...html.matchAll(/product-title[^>]*>\s*<a[^>]+href="([^"]+\.html)"/g)].map((m) => m[1]);
    const ok = links.filter((u) => match(q, u.split("/").pop().replace(/^\d+-/, "").replace(/\.html$/, ""), NaN, 0));
    ok.sort((a, b) => a.length - b.length);
    return ok[0] || null;
  } catch (e) { return null; }
}

async function olx(q, minPrice) {
  try {
    const r = await fetch("https://api.olx.ba/search?q=" + encodeURIComponent(q) + "&per_page=30", { headers: UA, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const j = await r.json();
    const hit = (j.data || []).find((x) => x && x.id && match(q, x.title || "", Number(x.price), minPrice));
    return hit ? "https://olx.ba/artikal/" + hit.id : null;
  } catch (e) { return null; }
}

module.exports = async (req, res) => {
  const q = String(req.query.q || "").slice(0, 80);
  const used = req.query.u === "1";
  const minPrice = Math.round(Number(req.query.p || 0) * 0.4);
  const [a, b] = used ? [null, await olx(q, minPrice)] : await Promise.all([procomp(q), olx(q, minPrice)]);
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "s-maxage=1800");
  res.end(JSON.stringify(a ? { url: a, shop: "ProComp" } : b ? { url: b, shop: "OLX" } : { url: null }));
};
