const UA = { "user-agent": "Mozilla/5.0", accept: "text/html,application/json" };
const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-");

async function procomp(q) {
  try {
    const r = await fetch("https://procomp.ba/index.php?controller=search&s=" + encodeURIComponent(q), { headers: UA, redirect: "follow" });
    if (!r.ok) return null;
    const html = await r.text();
    const words = norm(q).split("-").filter(Boolean);
    const links = [...html.matchAll(/product-title[^>]*>\s*<a[^>]+href="([^"]+\.html)"/g)].map((m) => m[1]);
    const ok = links.filter((u) => { const s = "-" + norm(u.split("/").pop()) + "-"; return words.every((w) => s.includes("-" + w + "-")); });
    ok.sort((a, b) => a.length - b.length);
    return ok[0] || null;
  } catch (e) { return null; }
}

async function olx(q) {
  try {
    const r = await fetch("https://api.olx.ba/search?q=" + encodeURIComponent(q) + "&per_page=10", { headers: UA });
    if (!r.ok) return null;
    const j = await r.json();
    const words = norm(q).split("-").filter(Boolean);
    const hit = (j.data || []).find((x) => x && x.id && words.every((w) => norm(String(x.title || "")).split("-").includes(w)));
    return hit ? "https://olx.ba/artikal/" + hit.id : null;
  } catch (e) { return null; }
}

module.exports = async (req, res) => {
  const q = String(req.query.q || "").slice(0, 80);
  const used = req.query.u === "1";
  const [a, b] = used ? [null, await olx(q)] : await Promise.all([procomp(q), olx(q)]);
  res.statusCode = 302;
  res.setHeader("Location", a || b || "/?nema=" + encodeURIComponent(q));
  res.end();
};
