// /api/find?q=Samsung Galaxy A56&min=650&max=700[&u=1][&debug=1]
// Za traženi telefon ide u prodavnice, čita STVARNU cijenu sa stranice proizvoda
// i vraća samo ponudu čija je cijena u opsegu [min, max]. Radnje imaju prednost pred OLX-om.

const UA = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
  "accept-language": "bs,hr;q=0.9,en;q=0.7",
  accept: "text/html,application/json;q=0.9,*/*;q=0.8",
};

// Radnje po redoslijedu prednosti. {q} se zamjenjuje upitom.
// Za svaku se probaju svi šabloni paralelno (WooCommerce API, WordPress pretraga, PrestaShop pretraga).
const WOO_API = "/wp-json/wc/store/v1/products?per_page=12&search={q}";
const WP_SEARCH = "/?s={q}&post_type=product";
const PS_SEARCH = "/index.php?controller=search&s={q}";
const SHOPS = [
  { name: "Univerzalno", host: "univerzalno.com", urls: [WOO_API, WP_SEARCH, PS_SEARCH] },
  { name: "fonTELe", host: "fontele.ba", urls: [WOO_API, WP_SEARCH, PS_SEARCH] },
  { name: "ProComp", host: "procomp.ba", urls: [PS_SEARCH, WP_SEARCH] },
  { name: "Mobilni telefoni", host: "mobilnitelefoni.ba", urls: [WOO_API, WP_SEARCH, PS_SEARCH] },
  { name: "BH Telecom", host: "bhtelecom.ba", urls: [WP_SEARCH, PS_SEARCH] },
  { name: "Telemach", host: "telemach.ba", urls: [WP_SEARCH, PS_SEARCH] },
];

const toks = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
const BAD = ["baterija","baterije","maska","maske","futrola","futrole","staklo","folija","punjac","punjaci","kabl","kabel","adapter","slusalice","kutija","dijelovi","dio","displej","ekran","ploca","zamjena","poklopac","zastita","drzac","kuciste","servis","popravak","oklop","case","cover","charger"];
const VAR = ["pro","max","plus","ultra","lite","fe","mini","air","fold","flip","note","neo","edge","gt"];

// da li naslov odgovara upravo traženom telefonu (a ne varijanti ili dodatku)
function match(q, title) {
  const need = toks(q).filter((w) => w !== "5g" && w !== "4g");
  const ts = new Set(toks(title));
  if (!need.every((w) => ts.has(w))) return false;
  if (BAD.some((w) => ts.has(w))) return false;
  const qs = new Set(need);
  if (VAR.some((v) => ts.has(v) && !qs.has(v))) return false;
  return true;
}

// "1.299,00 KM" -> 1299 ; "679.00" -> 679 ; "1,299.00" -> 1299 ; "1.299" -> 1299
function num(s) {
  s = String(s).replace(/[^\d.,]/g, "");
  if (!s) return NaN;
  const lc = s.lastIndexOf(","), ld = s.lastIndexOf(".");
  if (lc > -1 && ld > -1) {
    const dec = lc > ld ? "," : ".";
    const th = dec === "," ? /\./g : /,/g;
    return Number(s.replace(th, "").replace(dec, "."));
  }
  const sep = lc > -1 ? "," : ld > -1 ? "." : "";
  if (!sep) return Number(s);
  const parts = s.split(sep);
  if (parts.length > 2) return Number(parts.join(""));          // 1.299.000
  if (parts[1].length === 3 && parts[0].length <= 3 && Number(parts[0]) > 0) return Number(parts.join("")); // 1.299
  return Number(parts[0] + "." + parts[1]);
}

async function get(url, ms = 4500) {
  const r = await fetch(url, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r;
}

// ---------- cijena sa stranice proizvoda ----------
function walk(o, f) {
  if (Array.isArray(o)) return o.forEach((x) => walk(x, f));
  if (o && typeof o === "object") { f(o); Object.values(o).forEach((x) => walk(x, f)); }
}

function readProductPage(html) {
  // 1) JSON-LD (Product -> offers)
  const prices = []; let inStock = null;
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let j; try { j = JSON.parse(m[1].trim()); } catch (e) { continue; }
    walk(j, (o) => {
      if (!o.offers && !/^Offer$|^AggregateOffer$/.test(String(o["@type"]))) return;
      const offs = o.offers ? [].concat(o.offers) : [o];
      for (const off of offs) {
        if (!off || typeof off !== "object") continue;
        const cur = String(off.priceCurrency || "BAM").toUpperCase();
        if (cur !== "BAM" && cur !== "KM") continue;
        const raw = off.price ?? off.lowPrice ?? (off.priceSpecification && off.priceSpecification.price);
        const p = num(raw);
        if (Number.isFinite(p) && p > 0) prices.push(p);
        if (/OutOfStock|SoldOut/i.test(String(off.availability || ""))) inStock = false;
        else if (/InStock|PreOrder|LimitedAvailability/i.test(String(off.availability || "")) && inStock === null) inStock = true;
      }
    });
  }
  if (prices.length) return { price: Math.min(...prices), inStock };

  // 2) meta tagovi (PrestaShop, Woo, OpenGraph)
  const meta = html.match(/<meta[^>]+(?:property|name)=["'](?:product:price:amount|og:price:amount)["'][^>]*content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:product:price:amount|og:price:amount)["']/i);
  if (meta) { const p = num(meta[1]); if (p > 0) return { price: p, inStock }; }

  // 3) itemprop="price"
  const ip = html.match(/itemprop=["']price["'][^>]*content=["']([^"']+)["']/i) || html.match(/content=["']([^"']+)["'][^>]*itemprop=["']price["']/i);
  if (ip) { const p = num(ip[1]); if (p > 0) return { price: p, inStock }; }

  // 4) tekst: izbaci precrtane/stare cijene pa uzmi prvu "xxx KM"
  const body = html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<(del|s|strike)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+class=["'][^"']*(old-price|regular-price|price-old|was-price)[^"']*["'][\s\S]*?<\/[a-z0-9]+>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  const t = body.match(/(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:KM|BAM)\b/i);
  if (t) { const p = num(t[1]); if (p > 0) return { price: p, inStock }; }
  return null;
}

// ---------- kandidati sa stranice pretrage ----------
function candidatesFromHtml(html, host, q) {
  const out = new Map();
  for (const m of html.matchAll(/<a\b[^>]*?href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let u;
    try { u = new URL(m[1].replace(/&amp;/g, "&"), "https://" + host); } catch (e) { continue; }
    if (u.hostname.replace(/^www\./, "") !== host) continue;
    if (/add-to-cart|\/cart|\/korpa|\/kategorij|\/category|\/product-category|\/brand|\/proizvodjac|[?&](s|controller)=/i.test(u.pathname + u.search)) continue;
    const slug = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || "").replace(/^\d+-/, "").replace(/\.html?$/, "").replace(/-/g, " ");
    if (!slug) continue;
    const text = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (match(q, slug) || (text && text.length < 160 && match(q, text))) {
      u.hash = "";
      out.set(u.href, slug.length);
    }
  }
  return [...out.entries()].sort((a, b) => a[1] - b[1]).slice(0, 4).map((e) => e[0]);
}

async function fromTemplate(shop, tpl, q, log) {
  const url = "https://" + shop.host + tpl.replace("{q}", encodeURIComponent(q));
  try {
    const r = await get(url);
    const txt = await r.text();
    if (tpl === WOO_API) {
      const j = JSON.parse(txt);
      if (!Array.isArray(j)) throw new Error("nije woo api");
      return j.filter((x) => x && match(q, x.name || "") && x.is_in_stock !== false).map((x) => {
        const pr = x.prices || {};
        const minor = Number(pr.currency_minor_unit ?? 2);
        const price = Number(pr.price) / Math.pow(10, minor);
        const cur = String(pr.currency_code || "BAM").toUpperCase();
        return { url: x.permalink, price: cur === "BAM" || cur === "KM" ? price : NaN, title: x.name };
      });
    }
    const links = candidatesFromHtml(txt, shop.host, q);
    log && log.push({ shop: shop.name, tpl, links: links.length });
    const pages = await Promise.all(links.slice(0, 3).map(async (l) => {
      try { const h = await (await get(l)).text(); const p = readProductPage(h); return p ? { url: l, price: p.price, inStock: p.inStock } : null; }
      catch (e) { return null; }
    }));
    return pages.filter((p) => p && p.inStock !== false);
  } catch (e) {
    log && log.push({ shop: shop.name, tpl, err: String(e.message || e) });
    return [];
  }
}

// sve ponude jedne radnje (stvarne cijene)
async function shopOffers(shop, q, log) {
  const all = (await Promise.all(shop.urls.map((t) => fromTemplate(shop, t, q, log)))).flat();
  const seen = new Set();
  return all.filter((o) => Number.isFinite(o.price) && o.price > 0 && !seen.has(o.url) && seen.add(o.url)).map((o) => ({ ...o, shop: shop.name }));
}

async function olx(q, min, max, log) {
  try {
    const r = await get("https://api.olx.ba/search?q=" + encodeURIComponent(q) + "&per_page=40");
    const j = await r.json();
    const hits = (j.data || []).filter((x) => x && x.id && match(q, x.title || "") && Number(x.price) >= min && Number(x.price) <= max);
    return hits.slice(0, 3).map((x) => ({ url: "https://olx.ba/artikal/" + x.id, price: Number(x.price), shop: "OLX" }));
  } catch (e) { log && log.push({ shop: "OLX", err: String(e.message || e) }); return []; }
}

const inBand = (o, min, max) => o.price >= min && o.price <= max;

module.exports = async (req, res) => {
  const qs = req.query || Object.fromEntries(new URL(req.url, "http://x").searchParams);
  const q = String(qs.q || "").slice(0, 80);
  const used = qs.u === "1";
  const max = Math.round(Number(qs.max || 0)) || Infinity;
  const min = Math.round(Number(qs.min || 0)) || 0;
  const debug = qs.debug === "1";
  const log = debug ? [] : null;

  let shopHits = [];
  if (!used) {
    const per = await Promise.all(SHOPS.map((s) => shopOffers(s, q, log)));
    shopHits = per.flat().filter((o) => inBand(o, min, max));
    if (debug) log.push({ allShopPrices: per.flat().map((o) => [o.shop, o.price, o.url]) });
  }
  // radnje imaju prednost; OLX samo ako nijedna radnja nema telefon u opsegu (ili je polovan)
  shopHits.sort((a, b) => a.price - b.price);
  const olxHits = shopHits.length ? [] : await olx(q, min, max, log);
  olxHits.sort((a, b) => a.price - b.price);
  const best = shopHits[0] || olxHits[0] || null;

  const body = best
    ? { url: best.url, shop: best.shop, price: best.price, others: [...shopHits.slice(1), ...olxHits.slice(1)].slice(0, 3).map((o) => ({ shop: o.shop, price: o.price, url: o.url })) }
    : { url: null };
  if (debug) body.debug = log;
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", debug ? "no-store" : "s-maxage=900");
  res.end(JSON.stringify(body));
};

module.exports._internal = { num, match, readProductPage, candidatesFromHtml };
