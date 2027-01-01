// Before `vite build`: read live venues + packages from Supabase (public anon key, same rows customers can see) and write
// plain static HTML pages so crawlers (Google, ChatGPT search) can read venues and packages without running JavaScript:
//   public/venues/<slug>/index.html   one page per venue
//   public/venues/index.html          all venues by city
//   public/sitemap.xml, public/robots.txt
// Vite copies public/ into dist/ as-is. If Supabase can't be reached, the last generated files are kept and the build goes on.
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync } from "node:fs";
import { LANDING_LINKS, GUIDE_PATH, GUIDE_LINK_LABEL, NOIDA_CORPORATE_PATH, NOIDA_CORPORATE_LABEL, DELHI_CORPORATE_PATH, DELHI_CORPORATE_LABEL, GURGAON_CORPORATE_PATH, GURGAON_CORPORATE_LABEL, CORPORATE_PAGES, OFFICE_PAGE_PATH } from "../src/seoLinks.js";
import { LEGAL_PAGES } from "../src/legalCopy.js";
import { staticFooterHtml } from "../src/siteFooter.js";
import { AREA_LINKS } from "../src/areaLinks.js";
import { ga4HeadHtml } from "../src/ga4.js";
import { openPhotoViewer } from "../src/photoViewer.js";

const SITE = "https://www.mypaxo.in";
const WHATSAPP_NUMBER = "919625261665";
const WHATSAPP_LABEL = "+91 96252 61665";

// Same project + public anon key the app itself uses (read from src/App.jsx so there's one copy).
const appSrc = readFileSync("src/App.jsx", "utf8");
const SUPABASE_URL = appSrc.match(/const SUPABASE_URL = "([^"]+)"/)?.[1];
const ANON_KEY = appSrc.match(/const ANON_KEY =\s*"([^"]+)"/)?.[1];

// Test venue that must never be published.
const EXCLUDED = [{ name: "illusion", area: "sector 18" }];

const FOOD_KINDS = ["starter_veg", "starter_non_veg", "main_veg", "main_non_veg", "side", "dessert"];
const LIQUOR_KINDS = ["single_malt", "whisky", "vodka", "gin", "rum", "spirits", "beer", "wine"];
const LABELS = {
  starter_veg: ["Veg Starter", "Veg Starters"],
  starter_non_veg: ["Non-Veg Starter", "Non-Veg Starters"],
  main_veg: ["Veg Main Course", "Veg Main Courses"],
  main_non_veg: ["Non-Veg Main Course", "Non-Veg Main Courses"],
  dessert: ["Dessert", "Desserts"],
  side: ["Side", "Sides"],
  single_malt: ["Single Malt", "Single Malts"],
  whisky: ["Whisky", "Whiskies"],
  vodka: ["Vodka", "Vodkas"],
  gin: ["Gin", "Gins"],
  rum: ["Rum", "Rums"],
  spirits: ["Spirits", "Spirits"],
  beer: ["Beer", "Beers"],
  wine: ["Wine", "Wines"],
  classic_cocktails: ["Classic Cocktail", "Classic Cocktails"],
  mocktails: ["Mocktail", "Mocktails"],
  soft_beverages: ["Soft Beverage", "Soft Beverages"],
};
const label = (kind, n) => (LABELS[kind] ? LABELS[kind][n === 1 ? 0 : 1] : kind);
const CITY_ORDER = ["Delhi", "Gurugram", "Noida"];
const CITY_REGION = { Delhi: "Delhi", "New Delhi": "Delhi", Gurugram: "Haryana", Gurgaon: "Haryana", Noida: "Uttar Pradesh" };

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slugify = (s) =>
  String(s)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
const effectivePrice = (p) => {
  const price = Number(p.price_per_head || 0);
  const pct = Number(p.discount_percent || 0);
  return pct > 0 ? Math.round(price * (1 - pct / 100) * 100) / 100 : price;
};
const inr = (n) => "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const hours = (h) => (h ? `${Number(h)} hour${Number(h) === 1 ? "" : "s"}` : null);
const gstText = (p) =>
  p.gst_mode === "included"
    ? "GST included in the price"
    : p.gst_mode === "excluded"
      ? "GST extra (added at checkout)"
      : p.gst_mode === "non_gst"
        ? "No GST applies"
        : "Taxes as applicable";

async function fetchVenues() {
  if (!SUPABASE_URL || !ANON_KEY) throw new Error("Supabase URL / anon key not found in src/App.jsx");
  const select =
    "id,name,description,venue_type,city,area,address,latitude,longitude,google_maps_url,guest_capacity,serves_alcohol,venue_view_code,updated_at," +
    "venue_images(image_url,sort_order)," +
    "venue_packages(id,name,description,price_per_head,discount_percent,min_headcount,duration_hours,includes_alcohol,includes_dj,dj_notes,gst_mode,inclusions,is_published,admin_hold," +
    "menu_quota_rules(category_kind,quota_count),package_item_pool(menu_items(name,is_available,menu_categories(kind))))";
  const qs = [
    `select=${select}`,
    "status=eq.approved",
    "venue_state=eq.active",
    "is_live=eq.true",
    "venue_packages.is_published=eq.true",
    "venue_packages.admin_hold=eq.false",
    "venue_images.order=sort_order.asc",
    "order=name.asc",
  ].join("&");
  const res = await fetch(`${SUPABASE_URL}/rest/v1/venues?${qs}`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` },
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
  const rows = await res.json();
  return rows.filter(
    (v) =>
      !EXCLUDED.some((x) => v.name?.trim().toLowerCase() === x.name && (v.area || "").trim().toLowerCase() === x.area) &&
      (v.venue_packages || []).length > 0
  );
}

// Group a package's brand pool by category kind: { whisky: ["Black Dog", ...], starter_veg: [...] }
function poolByKind(p) {
  const out = {};
  for (const r of p.package_item_pool || []) {
    const it = r.menu_items;
    const kind = it?.menu_categories?.kind;
    if (!it || !kind || it.is_available === false) continue;
    (out[kind] ||= new Set()).add(it.name.trim());
  }
  return Object.fromEntries(Object.entries(out).map(([k, s]) => [k, [...s].sort((a, b) => a.localeCompare(b))]));
}

const CSS = `
:root{--bg:#efebe2;--card:#f8f5ee;--line:#ddd3bf;--text:#1b1713;--muted:#4a4236;--gold:#ecbe3e;--goldtext:#7a5a00;--maroon:#800020;--shadow:0 12px 30px -20px rgba(27,23,19,.35)}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.55}
a{color:var(--goldtext)}
a:hover{color:var(--text)}
a:focus-visible,.btn:focus-visible{outline:2px solid var(--goldtext);outline-offset:3px;border-radius:6px}
.sf a:focus-visible{outline-color:#F5A623}
/* shared dark footer: same layout, text lifted to about 7:1 on the page (its own style block sets 4.2:1 / 2.5:1) */
footer.sf a,footer.sf .sf-blurb,footer.sf .sf-c,footer.sf .sf-soc a{color:rgba(201,184,174,.88)}
footer.sf .sf-t{color:rgba(201,184,174,.78)}
footer.sf a:hover{color:#F5A623}
footer.sf a.sf-wa:hover{color:#25D366}
.wrap{max-width:860px;margin:0 auto;padding:24px 16px 56px}
.brand{font-family:"Playfair Display",Georgia,serif;font-weight:700;font-size:22px;letter-spacing:.22em;color:var(--text);text-decoration:none}
.brand:hover{color:var(--text)}
header.top{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:24px}
header.top nav a{margin-left:14px;font-size:14px;text-decoration:none}
h1,h2,h3{font-family:"Playfair Display",Georgia,serif;font-weight:600;line-height:1.2;font-variant-numeric:lining-nums}
h1{font-size:32px;font-weight:700;margin:0 0 6px}
h2{font-size:22px;margin:36px 0 12px;color:var(--text)}
h3{font-size:19px;margin:0 0 4px}
.sub{color:var(--muted);margin:0 0 4px}
.muted{color:var(--muted)}
.photos{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin:20px 0}
.photos a{display:block;border-radius:16px;cursor:zoom-in}
.photos img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:16px;border:1px solid var(--line);background:var(--card)}
.photos a:focus-visible{outline:3px solid var(--gold);outline-offset:3px}
.cta{display:flex;flex-wrap:wrap;gap:10px;margin:18px 0}
.btn{display:inline-block;padding:11px 18px;border-radius:999px;font-weight:600;text-decoration:none;font-size:15px}
.btn.gold{background:var(--gold);color:#1b1713;box-shadow:0 6px 16px rgba(236,190,62,.4)}
.btn.gold:hover{background:#e0ad24;color:#1b1713}
.btn.ghost{border:1px solid var(--maroon);color:var(--maroon);background:transparent}
.btn.ghost:hover{background:rgba(128,0,32,.08);color:var(--maroon)}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px;margin:14px 0;box-shadow:var(--shadow)}
.price{font-size:22px;font-weight:700;color:var(--goldtext);font-variant-numeric:lining-nums}
.price s{font-size:15px;color:var(--muted);font-weight:500;margin-left:6px}
.off{font-size:13px;color:#15803d;margin-left:6px;font-weight:600}
dl.facts{display:grid;grid-template-columns:max-content 1fr;gap:4px 14px;margin:12px 0;font-size:14px}
dl.facts dt{color:var(--muted)}
dl.facts dd{margin:0}
.k{font-weight:600;margin:12px 0 2px;font-size:14px;color:var(--maroon)}
ul.list{margin:4px 0;padding-left:20px;color:var(--muted);font-size:14px}
.venues{list-style:none;padding:0;margin:0;display:grid;gap:10px}
.venues a.row{display:flex;justify-content:space-between;gap:12px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px 16px;text-decoration:none;color:var(--text);box-shadow:var(--shadow)}
.venues a.row:hover{border-color:var(--maroon);color:var(--text)}
.venues .from{color:var(--goldtext);font-weight:600;white-space:nowrap}
ul.chips{list-style:none;padding:0;margin:8px 0;display:flex;flex-wrap:wrap;gap:8px}
ul.chips a{display:inline-block;padding:7px 13px;border:1px solid var(--line);border-radius:999px;background:var(--card);text-decoration:none;font-size:14px}
ul.chips a{color:var(--goldtext)}
ul.chips a:hover{border-color:var(--maroon);color:var(--maroon)}
.lead{font-size:18px;color:var(--goldtext);font-weight:700;margin:14px 0}
.intro p{color:var(--muted)}
.tbl{overflow-x:auto;margin:12px 0;border:1px solid var(--line);border-radius:16px;background:var(--card);box-shadow:var(--shadow)}
table.pk{border-collapse:collapse;width:100%;font-size:14px;min-width:760px}
table.pk th,table.pk td{padding:10px 12px;text-align:left;vertical-align:top;border-bottom:1px solid var(--line)}
table.pk th{background:var(--card);color:var(--muted);font-weight:700;white-space:nowrap}
table.pk td.pr{white-space:nowrap;color:var(--goldtext);font-weight:600;font-variant-numeric:lining-nums}
table.pk td.pr s{color:var(--muted);font-weight:400;font-size:12px;display:block}
.faq h3{font-size:16px;margin:18px 0 4px}
.faq p{margin:0;color:var(--muted)}
@media (max-width:520px){h1{font-size:26px}dl.facts{grid-template-columns:1fr}dl.facts dt{margin-top:6px}}
`.trim();

const head = ({ title, desc, path, image, jsonld, ga }) => `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}" />
<meta name="robots" content="index, follow, max-image-preview:large" />
<link rel="canonical" href="${SITE}${path}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="PAXO" />
<meta property="og:url" content="${SITE}${path}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(desc)}" />
<meta property="og:image" content="${esc(image || `${SITE}/og-paxo-v2.jpg`)}" />
<meta property="og:locale" content="en_IN" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(desc)}" />
<meta name="twitter:image" content="${esc(image || `${SITE}/og-paxo-v2.jpg`)}" />
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Playfair+Display:wght@600;700&display=swap" rel="stylesheet" />
${ga4HeadHtml(ga)}
<style>${CSS}</style>
${[].concat(jsonld || []).map((j) => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, "\\u003c")}</script>`).join("\n")}
</head>
<body>
<div class="wrap">
<header class="top"><a class="brand" href="/">PAXO</a><nav><a href="/venues/">All venues</a><a href="/">Open app</a></nav></header>
`;

// Same footer as the app (src/siteFooter.js). The wrapper div opened in head() is closed first so the footer can span the full width.
const makeFooter = (areaLinks) => `</div>
${staticFooterHtml({
  areaLinks,
  waHref: `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent("Hi PAXO, I have a question.")}`,
  blurb: "PAXO lets groups book unlimited food &amp; drinks party packages at restaurants, bars and clubs in Delhi NCR.",
  extraLinks: [{ group: "Company", href: "/", label: "PAXO app" }],
})}
</body>
</html>
`;
let footer = makeFooter(AREA_LINKS);

// Served by Vercel with a real 404 status for any address that is not a page, a file or an app link (vercel.json).
// Every link is absolute because this one file is shown at whatever address was asked for. noindex, no canonical.
const notFoundPage = () => {
  const html = head({ title: "Page not found | PAXO", desc: "This page does not exist.", path: "/" })
    .replace(/<meta name="robots" content="[^"]*" \/>/, '<meta name="robots" content="noindex, nofollow" />')
    .replace(/<link rel="canonical"[^>]*>\n/, "")
    .replace(/<meta property="og:[^>]*>\n/g, "")
    .replace(/<meta name="twitter:[^>]*>\n/g, "");
  return (
    html +
    `<h1>Page not found</h1>
<p class="sub">We could not find the page you asked for. It may have moved, or the link may be wrong.</p>
<div class="cta"><a class="btn gold" href="/">Go to the PAXO home page</a><a class="btn ghost" href="/venues/">See all venues</a></div>
` +
    footer
  );
};

const waLink = (text) => `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
const mapsLink = (v) =>
  v.google_maps_url ||
  (v.latitude != null && v.longitude != null
    ? `https://www.google.com/maps/search/?api=1&query=${v.latitude},${v.longitude}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([v.name, v.address, v.area, v.city].filter(Boolean).join(", "))}`);
// og:image must be a format every link-preview crawler reads (WhatsApp/Facebook skip webp/avif).
const ogImage = (v) =>
  (v.venue_images || [])
    .map((i) => i.image_url)
    .find((u) => /\.(jpe?g|png)$/i.test(String(u || "").split("?")[0])) || `${SITE}/og-paxo-v2.jpg`;
const venueTypeSchema =(v) => (/bar|pub|lounge|club|brew/i.test(`${v.venue_type} ${v.name}`) ? "BarOrPub" : "Restaurant");

function packageHtml(v, p) {
  const eff = effectivePrice(p);
  const pct = Number(p.discount_percent || 0);
  const pool = poolByKind(p);
  const quota = Object.fromEntries((p.menu_quota_rules || []).map((r) => [r.category_kind, Number(r.quota_count)]));
  const liquor = LIQUOR_KINDS.filter((k) => pool[k]?.length);
  const foodQuota = FOOD_KINDS.filter((k) => quota[k] > 0);
  const foodPool = FOOD_KINDS.filter((k) => pool[k]?.length);
  const otherQuota = Object.keys(quota).filter((k) => !FOOD_KINDS.includes(k) && !LIQUOR_KINDS.includes(k) && quota[k] > 0);
  const dj = p.includes_dj ? `Yes${p.dj_notes ? ` (${esc(p.dj_notes)})` : ""}` : "No";

  let h = `<article class="card" id="pkg-${esc(slugify(p.name))}">
<h3>${esc(p.name)}</h3>
<p class="price">${inr(eff)} <span class="muted" style="font-size:14px;font-weight:500">per person</span>${pct > 0 ? `<s>${inr(p.price_per_head)}</s><span class="off">${esc(pct)}% off</span>` : ""}</p>
${p.description ? `<p class="muted">${esc(p.description)}</p>` : ""}
<dl class="facts">
<dt>Alcohol included</dt><dd>${p.includes_alcohol ? "Yes, unlimited drinks" : "No (food &amp; soft drinks package)"}</dd>
<dt>Duration</dt><dd>${esc(hours(p.duration_hours) || "As per venue")}</dd>
<dt>Minimum guests</dt><dd>${p.min_headcount ? esc(p.min_headcount) : "No minimum"}</dd>
<dt>DJ</dt><dd>${dj}</dd>
<dt>GST</dt><dd>${esc(gstText(p))}</dd>
</dl>`;
  if (liquor.length) {
    h += `<p class="k">Liquor brands</p><ul class="list">${liquor
      .map((k) => `<li><strong>${esc(label(k, pool[k].length))}:</strong> ${esc(pool[k].join(", "))}${quota[k] ? ` (choose ${quota[k]})` : ""}</li>`)
      .join("")}</ul>`;
  }
  if (foodQuota.length || foodPool.length) {
    h += `<p class="k">Food inclusions</p><ul class="list">`;
    for (const k of FOOD_KINDS) {
      if (!quota[k] && !pool[k]?.length) continue;
      const head = quota[k] ? `${quota[k]} ${label(k, quota[k])}` : label(k, 2);
      h += `<li><strong>${esc(head)}</strong>${pool[k]?.length ? ` from: ${esc(pool[k].join(", "))}` : ""}</li>`;
    }
    h += `</ul>`;
  }
  if (otherQuota.length) {
    h += `<p class="k">Also included</p><ul class="list">${otherQuota.map((k) => `<li>${esc(`${quota[k]} ${label(k, quota[k])}`)}</li>`).join("")}</ul>`;
  }
  const inclusions = (p.inclusions || []).filter((s) => typeof s === "string" && s.trim());
  if (inclusions.length) {
    h += `<p class="k">What's included</p><ul class="list">${inclusions.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>`;
  }
  h += `<div class="cta"><a class="btn gold" href="${esc(waLink(`Hi PAXO, I'd like to book the ${p.name} package at ${v.name}, ${v.area}, ${v.city}.`))}">Book ${esc(p.name)} on WhatsApp</a></div>
</article>`;
  return h;
}

const numWord = (n) => ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] ?? String(n);
const cap1 = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// Extra, venue-specific words for a few venues (two of them share a building, so their pages are not near-duplicates).
// Only these slugs are affected; every other venue page is generated exactly as before.
// Prices, package counts, group sizes and capacities in this text are NOT typed here: title, desc, about and faq are
// functions that get a context (c) built from the live package rows in venuePage(), so a price change in the database shows
// up after the next deploy. What stays typed is wording about the food and drinks (which spirits each package pours, DJ, hours, rules).
const VENUE_SEO = {
  "the-sky-high-noida": {
    title: "The Sky High, Sector 98, Noida – Rooftop Party Packages",
    desc: (from, c) => `The Sky High in Sector 98, Noida: rooftop dining and nightlife with city views, live music and DJ nights. Unlimited food & drinks from ${from} per person.`,
    about: (c) => [
      "The Sky High is a rooftop dining and nightlife venue on the 5th floor of Skymark One in Sector 98, Noida. It has panoramic city views, multi-cuisine food, signature cocktails, and spacious indoor and outdoor seating.",
      `The venue hosts live music, DJ nights and karaoke, so it suits groups who want a lively evening out. It can host up to ${c.cap} guests, and ${c.minHere}.`,
    ],
    faq: (c) => [
      ["What is The Sky High like?", "It is a rooftop dining and nightlife venue with panoramic city views, indoor and outdoor seating, live music, DJ nights and karaoke."],
      ["How many guests can The Sky High host?", `Up to ${c.cap} guests. ${c.minSentence}`],
      ["Where is The Sky High?", "On the 5th floor of Skymark One, Sector 98, Noida."],
    ],
    alsoName: "Limitless Luxe",
    alsoSlug: "limitless-luxe-noida",
    alsoRest: (c) => ` is on the same floor of the same building. It is a restaurant and bar for up to ${c.otherCap} guests.`,
  },
  "limitless-luxe-noida": {
    title: (c) => `Limitless Luxe, Noida – Party Packages for up to ${c.cap} Guests`,
    desc: (from, c) => `Limitless Luxe in Sector 98, Noida: a restaurant and bar for up to ${c.cap} guests, with signature cocktails. Unlimited food & drinks from ${from} per person.`,
    about: (c) => [
      "Limitless Luxe is a restaurant and bar on the 5th floor of Skymark One in Sector 98, Noida. It serves signature cocktails and has a wide whisky, gin, vodka and wine list.",
      `With space for up to ${c.cap} guests, it can host large groups, such as a company party or a big celebration. ${cap1(c.minHere)}, and every package lists its liquor brands.`,
    ],
    faq: (c) => [
      ["What is Limitless Luxe like?", "It is a restaurant and bar with signature cocktails and a wide whisky, gin, vodka and wine list."],
      ["How many guests can Limitless Luxe host?", `Up to ${c.cap} guests. ${c.minSentence}`],
      ["Where is Limitless Luxe?", "On the 5th floor of Skymark One, Sector 98, Noida."],
    ],
    alsoName: "The Sky High",
    alsoSlug: "the-sky-high-noida",
    alsoRest: (c) => ` is on the same floor of the same building. It is a rooftop dining and nightlife venue for up to ${c.otherCap} guests.`,
  },
  "upgrade-kitchen-and-bar-delhi": {
    title: "Upgrade Kitchen & Bar, Delhi – Unlimited Food & Drinks",
    desc: (from, c) => `Upgrade Kitchen & Bar in New Friends Colony, Delhi: unlimited food & drinks packages from ${from} per person, DJ included, for groups of ${c.groups}. Book on PAXO.`,
    about: (c) => [
      "Upgrade Kitchen & Bar is a bar and restaurant on the 1st floor of The India Mall in New Friends Colony, Delhi. Groups come for sharing platters, tandoori kebabs, wok favourites and a full bar, with a DJ keeping the energy up.",
      `It takes parties of ${c.minG} up to ${c.cap} guests. Choose a Silver food-and-mocktails package or a Gold, Diamond or Platinum package with liquor, and send one booking request on PAXO.`,
    ],
    faq: (c) => [
      ["What unlimited packages does Upgrade Kitchen & Bar offer?", `${cap1(c.nWord)}: ${c.list({ Silver: "food, mocktails and soft beverages, no alcohol", Gold: "whiskey, vodka, rum and beer", Diamond: "whiskey, vodka, gin, rum and beer", Platinum: "premium whiskey, vodka, rum and beer" })}.`],
      ["What is the minimum group size?", `${c.minEvery}. The venue holds up to ${c.cap} guests.`],
      ["Is a DJ included?", `Yes, all ${c.nWord} packages include a DJ. Liquor is served for 3 hours, and alcohol is served only to guests aged 25 and above.`],
      ["What is not included?", "Juices, Red Bull, canned products and bottled water are charged separately."],
    ],
  },
  "moets-since-1965-gurugram": {
    title: "Moets Since 1965, Gurugram – Unlimited Food & Drinks",
    desc: (from, c) => `Moets Since 1965 at Elan Epic Mall, Sector 70, Gurugram: unlimited food & drinks packages from ${from} per person, for groups of ${c.groups}. Book on PAXO.`,
    about: (c) => [
      "Moets Since 1965 serves gourmet Indian and Chinese cuisine at Elan Epic Mall in Sector 70, Gurugram. Groups come for an unlimited spread of veg and non-veg starters, mains and desserts.",
      `It takes parties of ${c.minG} up to ${c.cap} guests. Choose the Kitty Party food package or a Silver, Gold, Platinum or Diamond package with liquor, and send one booking request on PAXO.`,
    ],
    faq: (c) => [
      ["What unlimited packages does Moets Since 1965 offer?", `${cap1(c.nWord)}: ${c.list({ "Kitty Party": "food, soft drinks and juices, no alcohol", Silver: "whisky, vodka and rum", Gold: "whisky, beer and vodka", Platinum: "whisky, beer, vodka and gin", Diamond: "whisky, beer, vodka and gin" })}.`],
      ["What is the minimum group size?", `${c.minEvery}. The venue holds up to ${c.cap} guests.`],
      ["Is a DJ included?", "No, a DJ is not included in any package. Package food and drinks are served for 3 hours, and alcohol is served only to guests aged 25 and above."],
      ["What should I know before booking?", "Menu choices must be made 24 hours before the party. The venue closes at 11:30 PM and guests leave by 11:45 PM. Outside alcohol is not allowed, and canned products are not included."],
    ],
  },
  "roohani-by-noiz-delhi": {
    title: "Roohani By Noiz, Delhi – Unlimited Food & Drinks",
    desc: (from, c) => `Roohani By Noiz at Ansal Plaza, Delhi: unlimited food & drinks packages from ${from} per person, all taxes included, for groups of ${c.groups}. Book on PAXO.`,
    about: (c) => [
      "Roohani By Noiz is a cafe and bar on the ground floor of Ansal Plaza in Andrews Ganj, Delhi. It has a full cocktail, spirits and food menu, and its packages give groups 3 hours of unlimited food and drinks.",
      `It takes parties of ${c.minG} up to ${c.cap} guests. Choose a Silver, Gold or Platinum package, and send one booking request on PAXO.`,
    ],
    faq: (c) => [
      ["What unlimited packages does Roohani By Noiz offer?", `${cap1(c.nWord)}: ${c.list()}. All ${c.nWord} include alcohol and differ in the liquor brands served. Prices include all taxes.`],
      ["What food is included?", "Every package lets you choose 3 veg starters, 3 non-veg starters, 2 veg mains, 2 non-veg mains and 1 dessert."],
      ["How long does a package last?", "Each package gives you 3 hours of unlimited food and drinks."],
      ["How many guests can Roohani By Noiz host?", `${c.minEvery}, and the venue can host up to ${c.cap} guests.`],
    ],
  },
  "cafe-mrp-delhi": {
    title: "Cafe MRP, Connaught Place, Delhi – Unlimited Food & Drinks",
    desc: (from, c) => `Cafe MRP in Connaught Place, Delhi: unlimited food & drinks packages from ${from} per person, GST included, for groups of ${c.groups}. Book on PAXO.`,
    about: (c) => [
      `Cafe MRP is a first-floor cafe on Radial Road 5 in Connaught Place, New Delhi, opposite Odeon Cinema. It hosts group parties of ${c.groups} guests, with food and drinks packages booked through PAXO at one price per person.`,
      `There are ${c.nWord} packages, all for 3 hours with GST included. Jambo (${c.price("Jambo")}) is food with soft drinks, juices and mocktails. Silver (${c.price("Silver")}) and Gold (${c.price("Gold")}) add alcohol. A dessert of brownie and ice cream comes with each, and the DJ is included for evening parties starting at 7 PM.`,
    ],
    faq: (c) => [
      ["What are the Cafe MRP packages and prices?", `Jambo is ${c.price("Jambo")}, Silver ${c.price("Silver")} and Gold ${c.price("Gold")} per person, GST included. Jambo has no alcohol.`],
      ["Is a DJ included?", "Yes, for evening parties starting at 7 PM or later. For parties before 7 PM, a DJ is available on request for an extra ₹3,000."],
      ["How many guests do I need, and who can drink?", `The minimum is ${c.minG} guests and the venue holds up to ${c.cap}. Alcohol is served only to guests aged 25 and above, and ID may be asked.`],
      ["How do I book and pay?", "Book on PAXO. For events more than 72 hours away, a refundable 20% deposit confirms the booking. For events within 72 hours it is 50% and non-refundable. You pay the balance at the venue."],
    ],
  },
};

// Tapping a venue photo opens it full screen (the same viewer the app uses, src/photoViewer.js, inlined here).
// Each photo is a plain link to the image, so without JavaScript it just opens the picture.
const photoViewerScript = `<script>
(function () {
  var open = ${openPhotoViewer.toString()};
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest(".photos a") : null;
    if (!a) return;
    var links = [].slice.call(document.querySelectorAll(".photos a"));
    e.preventDefault();
    open(links.map(function (l) { var im = l.querySelector("img"); return { src: l.getAttribute("href"), alt: im ? im.alt : "" }; }), links.indexOf(a), a);
  });
})();
</script>
`;

function venuePage(v, slug, capBySlug = {}) {
  const path = `/venues/${slug}/`;
  const pkgs = [...v.venue_packages].sort((a, b) => effectivePrice(a) - effectivePrice(b));
  const from = effectivePrice(pkgs[0]);
  const photos = (v.venue_images || []).map((i) => i.image_url).filter(Boolean).slice(0, 3);
  const place = [v.area, v.city].filter(Boolean).join(", ");
  // Keep the title near 60 characters so Google does not cut it: drop the area (often a mall and a road), then the city.
  const tail = " – Unlimited Food & Drinks";
  const title =
    [[v.name, v.area, v.city], [v.name, v.area], [v.name, v.city], [v.name]]
      .map((parts) => parts.filter(Boolean).join(", ") + tail)
      .find((t) => t.length <= 62) || `${v.name}${tail}`;
  const hasAlcohol = pkgs.some((p) => p.includes_alcohol);
  const desc = `${v.name} in ${place}: unlimited ${hasAlcohol ? "food & drinks" : "food"} packages from ${inr(from)} per person, with menus and liquor brands. Book on PAXO.`;
  const appLink = v.venue_view_code ? `${SITE}/v/${v.venue_view_code}` : `${SITE}/`;

  const jsonld = {
    "@context": "https://schema.org",
    "@type": venueTypeSchema(v),
    "@id": `${SITE}${path}#venue`,
    name: v.name,
    url: `${SITE}${path}`,
    description: v.description || desc,
    image: photos,
    servesCuisine: "Indian",
    priceRange: `₹${Math.round(from)}+ per person`,
    hasMap: mapsLink(v),
    ...(v.guest_capacity ? { maximumAttendeeCapacity: v.guest_capacity } : {}),
    address: {
      "@type": "PostalAddress",
      streetAddress: v.address || undefined,
      addressLocality: v.area ? `${v.area}, ${v.city}` : v.city,
      addressRegion: CITY_REGION[v.city] || undefined,
      addressCountry: "IN",
    },
    ...(v.latitude != null && v.longitude != null
      ? { geo: { "@type": "GeoCoordinates", latitude: Number(v.latitude), longitude: Number(v.longitude) } }
      : {}),
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: `${v.name} party packages`,
      itemListElement: pkgs.map((p) => ({
        "@type": "Offer",
        name: `${p.name} package`,
        description: [
          p.includes_alcohol ? "Unlimited food & drinks" : "Unlimited food",
          hours(p.duration_hours),
          p.min_headcount ? `min ${p.min_headcount} guests` : null,
          p.includes_dj ? "DJ included" : null,
          gstText(p),
        ]
          .filter(Boolean)
          .join(", "),
        price: effectivePrice(p).toFixed(2),
        priceCurrency: "INR",
        availability: "https://schema.org/InStock",
        url: `${SITE}${path}#pkg-${slugify(p.name)}`,
        priceSpecification: {
          "@type": "UnitPriceSpecification",
          price: effectivePrice(p).toFixed(2),
          priceCurrency: "INR",
          referenceQuantity: { "@type": "QuantitativeValue", value: 1, unitText: "person" },
          valueAddedTaxIncluded: p.gst_mode === "included",
        },
        ...(p.min_headcount ? { eligibleQuantity: { "@type": "QuantitativeValue", minValue: p.min_headcount, unitText: "guests" } } : {}),
      })),
    },
  };

  const seoRaw = VENUE_SEO[slug];
  let seo = seoRaw;
  if (seoRaw) {
    // Context for the venue-specific text: every number and price comes from this venue's live package rows.
    const mins = pkgs.map((p) => Number(p.min_headcount) || 0);
    const minG = mins.every((m) => m > 0) ? Math.min(...mins) : null;
    const same = minG !== null && mins.every((m) => m === minG);
    const capN = Number(v.guest_capacity) || null;
    const c = {
      n: pkgs.length,
      nWord: numWord(pkgs.length),
      minG,
      cap: capN,
      otherCap: seoRaw.alsoSlug ? capBySlug[seoRaw.alsoSlug] : null,
      groups: minG && capN ? `${minG} to ${capN}` : "",
      minEvery: same ? `Every package needs at least ${minG} guests` : `The smallest group is ${minG} guests`,
      minSentence: same ? `Each package needs a minimum of ${minG} guests.` : `The smallest group is ${minG} guests.`,
      minHere: same ? `each package here needs a minimum of ${minG} guests` : `the smallest group here is ${minG} guests`,
      price: (name) => {
        const p = pkgs.find((x) => x.name === name);
        if (!p) console.warn(`make-venue-pages: ${slug}: no live package named "${name}"; check VENUE_SEO text`);
        return p ? inr(effectivePrice(p)) : "the listed price";
      },
      // "Silver at ₹1,499 per person (note), Gold at ₹2,499 (note) and Platinum at ₹4,499 (note)", cheapest first.
      // notes: optional { packageName: "what it pours" }; a note whose package no longer exists is reported and skipped.
      list: (notes = {}) => {
        for (const k of Object.keys(notes)) if (!pkgs.some((p) => p.name === k)) console.warn(`make-venue-pages: ${slug}: note for missing package "${k}"`);
        const items = pkgs.map((p, i) => `${p.name} at ${inr(effectivePrice(p))}${i === 0 ? " per person" : ""}${notes[p.name] ? ` (${notes[p.name]})` : ""}`);
        return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items[0];
      },
    };
    const call = (x) => (typeof x === "function" ? x(c) : x);
    seo = { ...seoRaw, title: call(seoRaw.title), about: call(seoRaw.about), faq: call(seoRaw.faq), alsoRest: call(seoRaw.alsoRest), desc: (from) => seoRaw.desc(from, c) };
  }
  let body = head({
    title: seo ? seo.title : title,
    desc: seo ? seo.desc(inr(from)) : desc,
    path,
    image: ogImage(v),
    ga: { venue_slug: slug },
    jsonld: seo
      ? [
          jsonld,
          {
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: seo.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
          },
        ]
      : jsonld,
  });
  body += `<main>
<h1>${esc(v.name)}</h1>
<p class="sub">${esc([v.venue_type, place].filter(Boolean).join(" · "))}</p>
${v.address ? `<p class="sub">${esc(v.address)}</p>` : ""}
<p><a href="${esc(mapsLink(v))}" rel="noopener">View on Google Maps</a></p>
${photos.length ? `<div class="photos">${photos.map((src, i) => `<a href="${esc(src)}"><img src="${esc(src)}" alt="${esc(`${v.name}, ${place}, photo ${i + 1}`)}" loading="${i ? "lazy" : "eager"}" width="400" height="300" /></a>`).join("")}</div>` : ""}
<p>Unlimited party packages from <strong>${inr(from)} per person</strong>${v.guest_capacity ? `, for groups of up to ${esc(v.guest_capacity)} guests` : ""}.</p>
${v.description ? `<p class="muted">${esc(v.description)}</p>` : ""}
<div class="cta">
<a class="btn gold" href="${esc(waLink(`Hi PAXO, I'd like to book a party package at ${v.name}, ${place}.`))}">Book on WhatsApp ${WHATSAPP_LABEL}</a>
<a class="btn ghost" href="${esc(appLink)}">Book in the PAXO app</a>
</div>
${seo ? `<h2>About ${esc(v.name)}</h2>
${seo.about.map((t) => `<p>${esc(t)}</p>`).join("\n")}
` : ""}<h2>Packages at ${esc(v.name)}</h2>
${pkgs.map((p) => packageHtml(v, p)).join("\n")}
<h2>How to book</h2>
<p class="muted">Message PAXO on WhatsApp at <a href="${esc(waLink(`Hi PAXO, I'd like to book at ${v.name}, ${place}.`))}">${WHATSAPP_LABEL}</a> with your date, time, number of guests and package, or book directly in the <a href="${esc(appLink)}">PAXO app</a>. Prices are per person; menus and brands are as listed by the venue and may change with availability.</p>
${seo ? `<h2>Frequently asked questions</h2>
<div class="faq">${seo.faq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join("\n")}</div>
${seo.alsoSlug ? `<h2>Also in Skymark One</h2>
<p><a href="/venues/${seo.alsoSlug}/">${esc(seo.alsoName)}</a>${esc(seo.alsoRest)}</p>
` : ""}` : ""}<p><a href="/venues/">See all PAXO venues in Delhi, Gurugram and Noida</a></p>
</main>
${photos.length ? photoViewerScript : ""}`;
  return body + footer;
}

function indexPage(entries) {
  const path = "/venues/";
  const title = "Party Venues in Delhi NCR – Unlimited Food & Drinks | PAXO";
  const desc =
    "All PAXO party venues in Delhi, Gurugram and Noida: restaurants, bars and lounges with unlimited food & drinks packages. Compare prices per person.";
  const cities = [...new Set([...CITY_ORDER, ...entries.map((e) => e.v.city)])].filter((c) => entries.some((e) => e.v.city === c));
  const jsonld = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "PAXO party venues",
    itemListElement: entries.map((e, i) => ({ "@type": "ListItem", position: i + 1, url: `${SITE}/venues/${e.slug}/`, name: e.v.name })),
  };
  let body = head({ title, desc, path, jsonld });
  body += `<main>
<h1>Party venues in Delhi NCR</h1>
<p class="sub">Unlimited food &amp; drinks packages, priced per person, across ${cities.join(", ")}.</p>
<div class="cta"><a class="btn gold" href="${esc(waLink("Hi PAXO, I'd like help booking a party venue."))}">Book on WhatsApp ${WHATSAPP_LABEL}</a><a class="btn ghost" href="/">Open the PAXO app</a></div>
<h2>Popular searches</h2>
<ul class="chips">${LANDING_LINKS.map(([h, l]) => `<li><a href="${h}">${esc(l)}</a></li>`).join("")}</ul>
`;
  for (const c of cities) {
    const list = entries.filter((e) => e.v.city === c).sort((a, b) => a.from - b.from);
    body += `<h2>${esc(c)}</h2>\n<ul class="venues">${list
      .map(
        (e) =>
          `<li><a class="row" href="/venues/${e.slug}/"><span><strong>${esc(e.v.name)}</strong><br /><span class="muted" style="font-size:14px">${esc([e.v.venue_type, e.v.area].filter(Boolean).join(" · "))} · ${e.v.venue_packages.length} package${e.v.venue_packages.length === 1 ? "" : "s"}</span></span><span class="from">from ${inr(e.from)}/person</span></a></li>`
      )
      .join("\n")}</ul>\n`;
  }
  body += `</main>\n`;
  return body + footer;
}

// lastmod for the policy pages = the date their text last changed (from git history of src/aboutCopy.js and src/legalCopy.js).
// Update the matching date here whenever one of these pages' text changes. Not read from git at build time: Vercel builds from a shallow clone.
const POLICY_LASTMOD = {
  about: "2026-11-21", // meta description reworded (body text unchanged since 2026-11-05)
  terms: "2026-11-07", // "Role of PAXO" section added
  privacy: "2026-12-22", // Google Analytics sentence added to Cookies
  refund: "2026-11-05", // text unchanged since launch (2026-11-10 change was a refactor to a shared constant, same wording)
  contact: "2026-11-05", // text unchanged since launch
};

// Date the guide page text last changed. Update it whenever the text in guidePage() changes.
const GUIDE_LASTMOD = "2026-12-29";
const GURGAON_CORP_LASTMOD = "2026-12-29"; // date the text in corporatePageGurgaon() last changed; update when the wording changes
const DELHI_CORP_LASTMOD = "2026-12-29"; // date the text in corporatePageDelhi() last changed; update when the wording changes

function sitemap(entries, areaPages = [], corporate = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    [`${SITE}/`, "weekly", "1.0", today],
    [`${SITE}/venues/`, "daily", "0.9", today],
    ...LANDING_LINKS.map(([h]) => [`${SITE}${h}`, "daily", "0.9", today]),
    ...areaPages.map((a) => [`${SITE}${a.def.path}`, "daily", "0.9", today]),
    [`${SITE}${GUIDE_PATH}`, "monthly", "0.8", GUIDE_LASTMOD],
    ...(corporate.noida ? [[`${SITE}${NOIDA_CORPORATE_PATH}`, "weekly", "0.8", NOIDA_CORP_LASTMOD]] : []),
    ...(corporate.delhi ? [[`${SITE}${DELHI_CORPORATE_PATH}`, "weekly", "0.8", DELHI_CORP_LASTMOD]] : []),
    ...(corporate.gurgaon ? [[`${SITE}${GURGAON_CORPORATE_PATH}`, "weekly", "0.8", GURGAON_CORP_LASTMOD]] : []),
    ...entries.map((e) => [`${SITE}/venues/${e.slug}/`, "weekly", "0.8", (e.v.updated_at || "").slice(0, 10) || today]),
    [`${SITE}/about`, "monthly", "0.5", POLICY_LASTMOD.about],
    [`${SITE}/terms`, "yearly", "0.3", POLICY_LASTMOD.terms],
    [`${SITE}/privacy`, "yearly", "0.3", POLICY_LASTMOD.privacy],
    [`${SITE}/refund`, "yearly", "0.3", POLICY_LASTMOD.refund],
    [`${SITE}/contact`, "yearly", "0.3", POLICY_LASTMOD.contact],
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    ([loc, cf, pr, lm]) => `  <url>
    <loc>${loc}</loc>${lm ? `\n    <lastmod>${lm}</lastmod>` : ""}
    <changefreq>${cf}</changefreq>
    <priority>${pr}</priority>
  </url>`
  )
  .join("\n")}
</urlset>
`;
}

// ---------------------------------------------------------------------------------------------------------------
// SEO landing pages: one per search phrase, each listing the live packages that match it.

// Brands we recognise in a package's free-text inclusions (many packages list liquor there instead of a brand pool).
// Order = how "headline" a brand is; used to pick the top brands shown in the tables.
const BRANDS = [
  ["Glenfiddich", /glenfiddich/i], ["Glenlivet", /glenlivet/i], ["Chivas Regal", /chivas/i], ["Monkey Shoulder", /monkey shoulder/i],
  ["Indri", /\bindri\b/i], ["Grey Goose", /grey goose/i], ["Belvedere", /belvedere/i], ["Ciroc", /ciroc/i], ["Hendrick's", /hendrick/i],
  ["Roku Gin", /\broku\b/i], ["Toki", /\btoki\b/i], ["JW Gold Label", /gold label/i], ["JW Double Black", /double black/i],
  ["JW Black Label", /black label/i], ["Jameson", /jameson/i], ["Jack Daniel's", /jack daniel|\bjd no/i], ["Tanqueray", /tanqueray/i],
  ["Bombay Sapphire", /bombay sapphire/i], ["Absolut", /absolut/i], ["Dewar's", /dewar/i], ["Black Dog", /black dog/i],
  ["Teacher's", /teacher/i], ["Smirnoff", /smirnoff/i], ["Bacardi", /bacardi/i], ["Old Monk", /old monk/i], ["Beefeater", /beefeater/i],
  ["Jacob's Creek", /jacob'?s creek/i], ["Corona", /corona/i], ["Hoegaarden", /hoegaarden/i], ["Budweiser", /budweiser/i],
  ["Kingfisher", /kingfisher/i], ["Carlsberg", /carlsberg/i], ["Tuborg", /tuborg/i], ["Royal Ranthambore", /ranthambore/i],
];
// Single malts / imported premium spirits that put a package on the premium-liquor page.
const PREMIUM_RE =
  /glenfiddich|glenlivet|chivas|grey goose|monkey shoulder|\bindri\b|single malt|belvedere|ciroc|hendrick|\broku\b|\btoki\b|gold label|double black|liquor \(imported\)/i;

const pkgText = (p) =>
  [...(p.package_item_pool || []).map((r) => r.menu_items?.name || ""), ...(p.inclusions || []), p.name, p.description || ""].join(" | ");
const isPremium = (p) =>
  p.includes_alcohol &&
  (PREMIUM_RE.test(pkgText(p)) || (p.package_item_pool || []).some((r) => r.menu_items?.menu_categories?.kind === "single_malt"));
function topBrands(p, n = 4) {
  if (!p.includes_alcohol) return [];
  const text = pkgText(p);
  return BRANDS.filter(([, re]) => re.test(text)).map(([b]) => b).slice(0, n);
}

const joinList = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Deposit rule, word for word as on the other landing pages and the home page.
const DEPOSIT_RULE = "20% when your event is more than 72 hours (3 days) away, and 50% when it is 72 hours or less away.";

// Shared FAQ facts — the only claims the FAQ makes.
const FAQ = {
  duration: (topic) => [`How long does ${topic} last, and is GST included?`, "Each package runs for 3 hours. The price is per person and GST is included."],
  minGuests: (topic) => [`What is the minimum group size for ${topic}?`, "The minimum is 10 to 20 guests, depending on the venue. Each venue's minimum is shown in the table on this page."],
  dj: () => ["Is a DJ included?", "Yes, a DJ is included at most venues."],
  book: () => ["How do I book?", `Book on PAXO's official WhatsApp at ${WHATSAPP_LABEL}. You get an official receipt for your booking.`],
  deposit: () => ["How much do I pay to confirm the booking?", "The deposit is 20% when your event is more than 72 hours (3 days) away, and 50% when it is 72 hours or less away. The balance is paid at the venue."],
  brands: (q = "Which liquor brands are served?") => [q, "Liquor brands are as per availability at the venue."],
};

const LANDINGS = [
  {
    path: "/unlimited-food-and-drinks-packages-delhi/",
    h1: "Party Places in Delhi with Unlimited Food & Drinks",
    title: "Unlimited Food & Drinks Packages in Delhi – Prices | PAXO",
    desc: (c) => `Party places in Delhi with unlimited food & drinks, with prices, photos & liquor brands. From ${c.from} per person. Book on WhatsApp.`,
    match: (v) => v.city === "Delhi",
    topic: "an unlimited food and drinks package in Delhi",
    wa: "unlimited food & drinks packages in Delhi",
    faq: (t) => [FAQ.duration(t), FAQ.minGuests("a party package in Delhi"), FAQ.dj(), FAQ.book(), FAQ.deposit(), FAQ.brands()],
    intro: (c) => [
      `Planning a party in Delhi and want one clear price per person instead of a long bill at the end of the night? An unlimited food and drinks package does exactly that. You pick a venue and a package, tell us how many guests are coming, and everyone eats and drinks from the package menu for the whole session. Nobody has to split individual orders, and there is no surprise tab when the music stops.`,
      `Below are the live PAXO packages in Delhi, in ${c.areas}. Each row shows the per-person price after any current offer, whether alcohol is included, the headline liquor brands and the minimum group size, so you can compare restaurants, bars and lounges side by side. The prices come straight from each venue's current listing on PAXO.`,
      `Food-only options work well for family gatherings and groups who prefer not to drink, while the liquor packages step up from Indian-made spirits to imported brands and single malts. Open any venue to see its photos, the full menu and every package it offers, then book on WhatsApp in a couple of minutes.`,
    ],
  },
  {
    path: "/unlimited-food-and-drinks-packages-gurgaon/",
    h1: "Party Places in Gurgaon (Gurugram) with Unlimited Food & Drinks",
    title: "Unlimited Food & Drinks Packages in Gurgaon | PAXO",
    desc: (c) => `Party places in Gurgaon (Gurugram) with unlimited food & drinks, with prices, photos & liquor brands. From ${c.from} per person.`,
    match: (v) => v.city === "Gurugram" || v.city === "Gurgaon",
    topic: "an unlimited food and drinks package in Gurugram",
    wa: "unlimited food & drinks packages in Gurugram",
    faq: (t) => [FAQ.duration(t), FAQ.minGuests("a party package in Gurugram"), FAQ.dj(), FAQ.deposit(), FAQ.book(), FAQ.brands("Can I choose the liquor brands?")],
    intro: (c) => [
      `Gurugram has no shortage of places to party, but comparing group deals usually means calling each place, waiting for a quote and then doing the maths per head yourself. This page skips that step. It lists the live PAXO party packages in Gurgaon (Gurugram) with the price per person already worked out.`,
      `PAXO currently lists packages in ${c.areas}. The options range from food-only spreads to packages with full liquor, so a small birthday dinner and a big team night can both find a fit. For every package you can see the price after any running offer, whether alcohol is included, the main brands poured and the minimum number of guests the venue needs.`,
      `Because every package is a fixed-time session where your group orders freely from the package menu, the host knows the total before the party starts. That makes budgeting easy when you are collecting money from friends or getting a spend approved at work. Open a venue page for photos and the complete menu, or message PAXO on WhatsApp and we will help you choose a package and lock in your date.`,
    ],
  },
  {
    path: "/unlimited-food-and-drinks-packages-noida/",
    h1: "Party Places in Noida with Unlimited Food & Drinks",
    title: "Unlimited Food & Drinks Packages in Noida – Prices | PAXO",
    desc: (c) => `Party places in Noida with unlimited food & drinks, with prices, photos & liquor brands. From ${c.from} per person. Book on WhatsApp.`,
    match: (v) => v.city === "Noida",
    topic: "an unlimited food and drinks package in Noida",
    wa: "unlimited food & drinks packages in Noida",
    faq: (t) => [FAQ.duration(t), FAQ.minGuests("a party package in Noida"), FAQ.book(), FAQ.deposit(), FAQ.dj(), FAQ.brands()],
    intro: (c) => [
      `Hosting a get-together in Noida? Ordering dish by dish for a big group gets slow and expensive, and someone always ends up settling an awkward bill. A package flips that around: every guest gets unlimited food, and drinks if you choose an alcohol package, for a set session at one per-person rate that you know before you arrive.`,
      `Here you will find packages in ${c.areas}, all live on PAXO right now. The table compares each package's price per person, whether it includes alcohol, the leading liquor brands and the smallest group the venue accepts. If a venue is running an offer, the discounted price is the one shown.`,
      `Noida packages are a good fit for college reunions, society celebrations, farewells and weekend parties with friends from across the city. There are food-only choices for mixed groups, and liquor tiers that move from popular Indian-made spirits up to imported whisky, vodka and gin. Tap a venue to see photos and the full menu, then send us a WhatsApp with your date and guest count to book.`,
    ],
  },
  {
    path: "/unlimited-drinks-packages-delhi-ncr/",
    h1: "Unlimited Drinks Packages in Delhi NCR",
    title: "Unlimited Drinks Packages in Delhi NCR – Prices | PAXO",
    desc: (c) => `Unlimited alcohol party packages in Delhi NCR, with prices, photos & liquor brands. From ${c.from} per person, sorted by price.`,
    matchPkg: (p) => p.includes_alcohol,
    topic: "an unlimited drinks package",
    wa: "unlimited drinks packages in Delhi NCR",
    faq: (t) => [FAQ.brands("Which liquor brands are included in an unlimited drinks package?"), FAQ.duration(t), FAQ.minGuests("an unlimited drinks package"), FAQ.deposit(), FAQ.book(), FAQ.dj()],
    intro: (c) => [
      `If drinks are the heart of your party, an unlimited drinks package is the simplest way to keep everyone's glass full without running up a bar tab. Each package below includes alcohol along with food, priced per person for the whole session, so the cost does not change no matter who orders the next round.`,
      `This list covers every alcohol package live on PAXO across ${c.cities}, sorted from the lowest price per person upwards. The cheapest currently starts at ${c.from}. As you go down the table, packages move from beer and Indian-made whisky, vodka and rum to imported labels and single malts, and the "Top liquor brands" column shows what each tier is built around.`,
      `Comparing on price alone can be misleading, so check the minimum group size too, since some venues need more guests than others. When you have found the right balance of budget and brands, open the venue page for the complete drinks list and food menu, or message PAXO on WhatsApp with your date and headcount and we will confirm the details for you.`,
    ],
  },
  {
    path: "/premium-liquor-packages-delhi-ncr/",
    h1: "Premium Liquor Packages in Delhi NCR",
    title: "Premium Liquor Party Packages in Delhi NCR | PAXO",
    desc: (c) => `Premium liquor party packages with single malts and imported spirits in Delhi NCR. From ${c.from} per person. Compare and book.`,
    matchPkg: isPremium,
    topic: "a premium liquor package",
    wa: "premium liquor packages in Delhi NCR",
    faq: (t) => [FAQ.brands("Are the single malt and imported brands guaranteed?"), FAQ.duration(t), FAQ.minGuests("a premium liquor package"), FAQ.dj(), FAQ.deposit(), FAQ.book()],
    intro: (c) => [
      `Some celebrations call for more than the house pour. Premium liquor packages bring single malts and imported spirits to the table, with brands such as Glenfiddich, Glenlivet, Chivas Regal, Grey Goose, Monkey Shoulder and Indri, poured for your group throughout the session at a fixed price per person.`,
      `PAXO has packages at this level right now across ${c.cities}, starting from ${c.from} per person. We include a package here when its listed brands feature single malt whisky or imported premium spirits; packages built only around Indian-made spirits and beer are left out. The table shows the headline brands for each package so you can quickly spot the labels your guests will care about.`,
      `Premium packages suit milestone birthdays, anniversaries, client evenings and celebrations where the drinks are part of the experience. Because the price is per person and fixed for the session, you can offer top-shelf drinks without worrying about how the bill will look at the end. Open any venue for the full brand list and menu, or message PAXO on WhatsApp and we will help you compare the options.`,
    ],
  },
  {
    path: "/non-alcoholic-party-packages-delhi-ncr/",
    h1: "Non-Alcoholic Party Packages in Delhi NCR",
    title: "Non-Alcoholic Party Packages in Delhi NCR | PAXO",
    desc: (c) => `Non-alcoholic party packages (food, mocktails & soft drinks) with prices & photos in Delhi NCR. From ${c.from} per person.`,
    matchPkg: (p) => !p.includes_alcohol,
    topic: "a non-alcoholic party package",
    wa: "non-alcoholic party packages in Delhi NCR",
    faq: (t) => [FAQ.duration(t), FAQ.minGuests("a non-alcoholic package"), FAQ.dj(), FAQ.deposit(), FAQ.book()],
    intro: (c) => [
      `Not every great party needs alcohol. Family functions, kids' and teen birthdays, religious celebrations, office lunches and groups with lots of non-drinkers all work better with a package built around food, mocktails and soft drinks. That is exactly what this page lists.`,
      `There are packages live on PAXO right now across ${c.cities}, starting from ${c.from} per person. None of them include alcohol; each one is built around unlimited food from the venue's package menu, with mocktails or soft drinks as the venue lists them. The table shows the price after any running offer and the minimum group size, so you can shortlist quickly.`,
      `A food-and-mocktails package is also the most budget-friendly way to host a large group, and it keeps the evening relaxed for guests of every age. Many of these venues are lively bars and lounges, so you still get the music and the atmosphere of a night out. Open a venue to see the full food menu, starters and desserts, or message PAXO on WhatsApp with your date and guest count and we will set it up.`,
    ],
  },
  {
    path: "/birthday-party-packages-delhi-ncr/",
    h1: "Birthday Party Places in Delhi NCR",
    title: "Birthday Party Packages in Delhi NCR – Prices | PAXO",
    desc: (c) => `Birthday party places in Delhi NCR with prices, photos & liquor brands. From ${c.from} per person. DJ at most venues. Book on WhatsApp.`,
    matchPkg: () => true,
    topic: "a birthday party package",
    wa: "a birthday party package",
    faq: (t) => [FAQ.duration(t), FAQ.dj(), FAQ.minGuests("a birthday party package"), FAQ.deposit(), FAQ.book(), FAQ.brands()],
    intro: (c) => [
      `Birthdays are more fun when the host gets to enjoy them too. With a birthday party package you choose the venue and the menu once, invite your friends, and the venue takes care of unlimited food and drinks for the whole session. No chasing the bill, no counting who ordered what, just one price per person that everyone knows in advance.`,
      `PAXO has packages that work for birthdays across ${c.cities}. Prices start from ${c.from} per person, and the list runs from food-only packages for family celebrations to full liquor packages for a proper night out. Every row shows the price, whether alcohol is included, the main brands and the minimum number of guests, sorted from the most affordable upwards.`,
      `Pick the vibe first: a buzzing bar for a 21st or 30th, a lounge for a dressier celebration, or a restaurant for a family dinner with cake afterwards. Then match the package to your guest list and budget. Open any venue for photos and the complete menu, or message PAXO on WhatsApp with the date, the birthday person's name and your headcount, and we will help you book.`,
    ],
  },
  {
    path: "/office-party-packages-delhi-ncr/",
    h1: "Corporate & Office Party Packages in Delhi NCR",
    title: "Corporate & Office Party Packages in Delhi NCR | PAXO",
    desc: (c) => `Corporate, office and team party packages in Delhi NCR. From ${c.from} per person. Companies book a venue's unlimited food and drinks package through PAXO.`,
    matchPkg: () => true,
    sortByCity: true,
    topic: "a corporate party package",
    wa: "a corporate / office party",
    // Own FAQ: only the facts PAXO can stand behind (booking flow, help choosing, deposit rule, balance at the venue).
    faq: () => [
      ["How do I book a corporate party?", "Choose a package from the table on this page, send one request with your date, time and group size, and the venue confirms it. PAXO can help you choose the venue, the date and the group size over call or WhatsApp."],
      ["Are there non-alcoholic options for a team party?", "The Alcohol column in the table shows which packages include alcohol. PAXO also has a page of non-alcoholic party packages with unlimited food and soft drinks."],
      ["How much deposit does a corporate party need?", `The deposit is ${DEPOSIT_RULE} The balance is paid at the venue.`],
      ["How many days ahead should I book?", "The deposit is 20% when your event is more than 72 hours (3 days) away, and 50% when it is 72 hours or less away. Send your request as early as you can, so there is time to compare venues and agree the group size."],
      ["Does PAXO help choose the venue?", "Yes. PAXO helps your company choose the venue, the date and the group size over call or WhatsApp. The balance is paid at the venue."],
    ],
    intro: (c) => [
      `Planning a corporate party, an office party or a team party in Delhi NCR? Companies book a venue's unlimited food and drinks package through PAXO: choose a package, send one request with your date, time and group size, and the venue confirms it.`,
      `This page lists packages across ${c.cities}, grouped by city so you can pick somewhere close to the office, starting from ${c.from} per person. Each row shows the price per person, whether alcohol is included, the key brands and the minimum group size.`,
      `PAXO helps your company choose the venue, the date and the group size over call or WhatsApp. The balance is paid at the venue, and you get an official receipt. Open any venue page for its full menu, then message us with your date and headcount.`,
    ],
    // Extra sections, placed after the packages table and before the shared "How to book" section.
    sections: (c) => {
      const li = (t, x) => `<li><strong>${esc(t)}</strong> ${esc(x)}</li>`;
      return `
<h2>How companies book a party on PAXO</h2>
<ol>
${[
  li("Choose a package.", "Compare the packages in the table above by price per person, what is included and the minimum group size."),
  li("Send one request.", "Share your date, time and group size once, and PAXO sends it to the venue."),
  li("The venue confirms.", "PAXO can help you choose the venue, the date and the group size over call or WhatsApp."),
  li("Pay the deposit.", `A deposit confirms your booking: ${DEPOSIT_RULE}`),
  li("Pay the balance at the venue.", "The balance is paid at the venue, and you get an official receipt."),
].join("\n")}
</ol>
<h2>What to compare for a team party</h2>
<ul>
${[
  li("Price per head.", "Every row shows one price per person, so you can set it against your budget."),
  li("What the package includes.", "Open the venue page to see the full menu and what each package covers."),
  li("Food only, drinks, premium liquor or non-alcoholic.", "The Alcohol column shows which packages include alcohol, and the brands are listed for those that do."),
  li("Venue area.", `The venues are in ${c.cities}${c.areas ? `, in areas including ${c.areas}` : ""}. Pick one that is easy for your team to reach.`),
  li("Group size.", "Each package shows a minimum number of guests. Check it against the size of your team."),
].join("\n")}
</ul>
<h2>Corporate party packages by type</h2>
<ul>
<li><a href="/unlimited-drinks-packages-delhi-ncr/">Unlimited drinks packages</a>: pay one price per person and enjoy drinks for the whole booking.</li>
<li><a href="/premium-liquor-packages-delhi-ncr/">Premium liquor packages</a>: premium brands for a bigger night out.</li>
<li><a href="/non-alcoholic-party-packages-delhi-ncr/">Non-alcoholic party packages</a>: unlimited food and soft drinks for every guest.</li>
</ul>
`;
    },
  },
];

function landingPage(def, entries, areaPages = []) {
  const rows = [];
  for (const e of entries) {
    if (def.match && !def.match(e.v)) continue;
    for (const p of e.v.venue_packages) {
      if (def.matchPkg && !def.matchPkg(p)) continue;
      rows.push({ e, p, price: effectivePrice(p) });
    }
  }
  const cityRank = (c) => (CITY_ORDER.indexOf(c) + 1 || 99);
  rows.sort((a, b) => (def.sortByCity ? cityRank(a.e.v.city) - cityRank(b.e.v.city) : 0) || a.price - b.price || a.e.v.name.localeCompare(b.e.v.name));

  const vset = [...new Map(rows.map((r) => [r.e.slug, r.e.v])).values()];
  const ctx = {
    from: rows.length ? inr(Math.min(...rows.map((r) => r.price))) : "",
    areas: joinList([...new Set(vset.map((v) => v.area).filter(Boolean))]),
    cities: joinList(CITY_ORDER.filter((c) => vset.some((v) => v.city === c))),
  };
  const { path } = def;
  const title = def.title;
  const desc = def.desc(ctx);
  const faq = def.faq(def.topic);
  const waText = `Hi PAXO, I'd like to book ${def.wa}. Date: , Guests: `;
  const jsonld = [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE}/` },
        { "@type": "ListItem", position: 2, name: def.h1, item: `${SITE}${path}` },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
    },
  ];

  let body = head({ title, desc, path, jsonld });
  body += `<main>
<nav class="muted" style="font-size:13px;margin-bottom:10px"><a href="/">Home</a> › ${esc(def.h1)}</nav>
<h1>${esc(def.h1)}</h1>
${rows.length ? `<p class="lead">Starting from ${ctx.from} per person</p>` : ""}
<div class="intro">${def.intro(ctx).map((t) => `<p>${esc(t)}</p>`).join("\n")}</div>
<div class="cta"><a class="btn gold" href="${esc(waLink(waText))}">Book on WhatsApp ${WHATSAPP_LABEL}</a><a class="btn ghost" href="/venues/">See all venues</a></div>
<h2>Packages${rows.length ? ` (${rows.length})` : ""}</h2>
`;
  if (!rows.length) {
    body += `<p class="muted">No packages match right now. See <a href="/venues/">all venues</a> or message us on WhatsApp.</p>`;
  } else {
    body += `<div class="tbl"><table class="pk">
<thead><tr><th>Venue</th><th>Area</th><th>Package</th><th>Price / person</th><th>Alcohol</th><th>Top liquor brands</th><th>Min guests</th></tr></thead>
<tbody>
${rows
  .map(({ e, p, price }) => {
    const pct = Number(p.discount_percent || 0);
    const href = `/venues/${e.slug}/#pkg-${slugify(p.name)}`;
    return `<tr><td><a href="/venues/${e.slug}/">${esc(e.v.name)}</a></td><td>${esc([e.v.area, e.v.city].filter(Boolean).join(", "))}</td><td><a href="${href}">${esc(p.name)}</a></td><td class="pr">${inr(price)}${pct > 0 ? `<s>${inr(p.price_per_head)} (${esc(pct)}% off)</s>` : ""}</td><td>${p.includes_alcohol ? "Yes" : "No"}</td><td>${p.includes_alcohol ? esc(topBrands(p).join(", ") || "As per venue") : "—"}</td><td>${p.min_headcount ? esc(p.min_headcount) : "—"}</td></tr>`;
  })
  .join("\n")}
</tbody></table></div>`;
  }
  if (def.sections) body += def.sections(ctx);
  body += `
<h2>How to book</h2>
<p class="muted">Message PAXO on WhatsApp at <a href="${esc(waLink(waText))}">${WHATSAPP_LABEL}</a> with your date, number of guests and the package you like. A deposit confirms your booking: 20% when your event is more than 72 hours (3 days) away, and 50% when it is 72 hours or less away. The balance is paid at the venue, and you get an official receipt. You can also open any venue above to see its photos and full menu.</p>
<h2>Frequently asked questions</h2>
<div class="faq">${faq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join("\n")}</div>
${areaPages.filter((a) => a.def.cityLanding === path).length ? `<h2>Party places by area</h2>
<ul class="chips">${areaPages.filter((a) => a.def.cityLanding === path).map((a) => `<li><a href="${a.def.path}">${esc(a.def.linkLabel)}</a></li>`).join("")}</ul>
` : ""}<h2>Related searches</h2>
<ul class="chips">${LANDING_LINKS.filter(([h]) => h !== path).map(([h, l]) => `<li><a href="${h}">${esc(l)}</a></li>`).join("")}${LANDING_LINKS.slice(0, 3).some(([h]) => h === path) ? `<li><a href="${GUIDE_PATH}">${esc(GUIDE_LINK_LABEL)}</a></li>` : ""}${CORPORATE_PAGES.filter(([, , city]) => city === path || path === OFFICE_PAGE_PATH).map(([h, l]) => `<li><a href="${h}">${esc(l)}</a></li>`).join("")}<li><a href="/venues/">All venues</a></li></ul>
</main>
`;
  return body + footer;
}

// ---------------------------------------------------------------------------------------------------------------
// Guide page: what an unlimited food and drinks package includes. Plain explanatory text (no live prices or venue data), so it
// has no database input. Same head, header, footer and WhatsApp link as the landing pages.

const GUIDE = {
  path: GUIDE_PATH,
  title: "What Does an Unlimited Food & Drinks Package Include? | PAXO",
  desc: "What an unlimited food and drinks package includes, how long it lasts, what costs extra and how to compare packages for groups in Delhi NCR.",
  h1: "What Does an Unlimited Food and Drinks Package Include?",
  // [question, plain-text answer (also used in the FAQPage JSON-LD), same answer as HTML for the page]
  faq: [
    ["Is it really unlimited?", "Yes, within the package menu and the time slot. Items outside the menu or the drinks tier cost extra."],
    ["How long does the package last?", "Most run for about three hours. The exact time is on each package page."],
    ["Is food included in the drinks packages?", "That depends on the package. PAXO lists what each one includes, so check the inclusions before you book."],
    ["What is the minimum group size?", "Often 20 guests, but it differs by venue. Ask for the minimum when you enquire."],
    ["Are taxes included in the price?", "Some packages include them and some add them at the bill. The package page says which."],
    ["Are there non-alcoholic options?", "Yes. See the non-alcoholic party packages for groups that do not want alcohol.", `Yes. See the <a href="/non-alcoholic-party-packages-delhi-ncr/">non-alcoholic party packages</a> for groups that do not want alcohol.`],
    ["How do I pay?", "You pay a small advance online to confirm your booking and the balance at the venue."],
  ],
};

function guidePage() {
  const { path, title, desc, h1, faq } = GUIDE;
  const waText = "Hi PAXO, I'd like help choosing an unlimited food and drinks package. Date: , Guests: ";
  const jsonld = [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE}/` },
        { "@type": "ListItem", position: 2, name: h1, item: `${SITE}${path}` },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
    },
  ];
  let body = head({ title, desc, path, jsonld });
  body += `<main>
<nav class="muted" style="font-size:13px;margin-bottom:10px"><a href="/">Home</a> › ${esc(h1)}</nav>
<h1>${esc(h1)}</h1>
<div class="intro"><p>An unlimited food and drinks package is one fixed price per person that lets your group eat and drink as much as they like from an agreed menu for a set time, usually about three hours. What is on the menu, how long it lasts and what costs extra changes from venue to venue, so check those four things before you book.</p></div>
<div class="cta"><a class="btn gold" href="${esc(waLink(waText))}">Book on WhatsApp ${WHATSAPP_LABEL}</a><a class="btn ghost" href="/venues/">See all venues</a></div>

<h2>What an unlimited food and drinks package is</h2>
<div class="intro">
<p>Instead of ordering item by item and splitting a long bill, your group pays one price for each guest. The venue then serves food and drinks from a fixed menu during your time slot.</p>
<p>These packages are popular for <a href="/birthday-party-packages-delhi-ncr/">birthdays</a>, farewells, <a href="/office-party-packages-delhi-ncr/">office parties</a>, reunions and kitty parties, because the cost is known before the party starts. On PAXO, packages for groups of 20 or more start from about ₹1,000 per person at restaurants, bars, lounges and cafes across <a href="/unlimited-food-and-drinks-packages-delhi/">Delhi</a>, <a href="/unlimited-food-and-drinks-packages-gurgaon/">Gurugram</a> and <a href="/unlimited-food-and-drinks-packages-noida/">Noida</a>. The price per person and what it covers are shown up front.</p>
</div>

<h2>What is usually included</h2>
<div class="intro"><p>The package page for each venue lists its own inclusions. Most packages cover these four things:</p></div>
<ul>
<li><strong>Food:</strong> starters and a main course from a set menu, often with vegetarian and non-vegetarian options. Some packages add desserts.</li>
<li><strong>Soft drinks and mocktails:</strong> every package has these, and the non-alcoholic packages are built around them.</li>
<li><strong>Alcoholic drinks (alcohol packages only):</strong> beer, wine, cocktails and spirits from a stated tier. Standard tiers use Indian-made foreign liquor, and premium tiers name imported brands.</li>
<li><strong>A time slot and your table:</strong> most packages run for about three hours, with seating kept for your group during that time.</li>
</ul>
<div class="intro"><p>Alcohol is served only to guests of legal drinking age in that state, and each venue's house rules apply.</p>
<p>To compare the alcohol tiers, see the <a href="/unlimited-drinks-packages-delhi-ncr/">unlimited drinks packages</a> and the <a href="/premium-liquor-packages-delhi-ncr/">premium liquor packages</a>.</p></div>

<h2>What is usually not included, and how the time limit works</h2>
<div class="intro"><p>"Unlimited" means unlimited within the menu and the time slot. It does not mean everything the venue sells. Items that usually cost extra include:</p></div>
<ul>
<li>Drinks outside the package tier, such as premium bottles</li>
<li>Anything not on the package menu, such as hookah, a cake brought from outside or a special request</li>
<li>Extra time beyond your slot</li>
<li>Taxes, if the package price is shown as "plus taxes"</li>
</ul>
<div class="intro"><p>Ask whether the time counts from the start of your slot or from when your group is seated. Some venues also stop taking new orders a little before the slot ends, so ask for the last order time when you book.</p></div>

<h2>Taxes, group size and how to compare packages</h2>
<div class="intro">
<p>Two packages with the same price per person can cost very different amounts. Some prices already include taxes, and others add food GST and the state's tax on alcohol at the bill. Delhi, Gurugram and Noida treat alcohol tax differently, so check whether a price says "including taxes" or "plus taxes" before you compare.</p>
<p>Most venues ask for a minimum group, often 20 guests, though some accept smaller groups. Ask for the minimum when you enquire.</p>
<p>Before you choose, compare these points for each package:</p>
</div>
<ol>
<li>The price per person, and whether taxes are included</li>
<li>The length of the time slot and the last order time</li>
<li>The food menu, including vegetarian and non-vegetarian options</li>
<li>The drinks tier, and the brands if it is a premium package</li>
<li>The minimum group size</li>
<li>The advance you pay and the cancellation rules</li>
<li>What costs extra</li>
</ol>

<h2>How to book on PAXO</h2>
<ol>
<li>Choose a venue and a package. Each shows its price per person and what it includes.</li>
<li>Send one booking request with your date, time and group size, or message us on WhatsApp at <a href="${esc(waLink(waText))}">${WHATSAPP_LABEL}</a>.</li>
<li>Pay a small advance online to confirm. You pay the balance at the venue.</li>
</ol>
<p><a href="/venues/">See all packages</a></p>
<div class="intro"><p>For office parties, PAXO offers venue packages and helps you choose the venue, date and group size over a call or WhatsApp.</p></div>

<h2>Frequently asked questions</h2>
<div class="faq">${faq.map(([q, a, html]) => `<h3>${esc(q)}</h3><p>${html || esc(a)}</p>`).join("\n")}</div>
</main>
`;
  return body + footer;
}

// ---------------------------------------------------------------------------------------------------------------
// Corporate party places in Noida. Everything that depends on data (packages, prices, venue names, areas, types, time slot,
// minimum guests, links) is read from the live Noida venues at build time. Only the "Packages (N)" heading shows a count.

const NOIDA_CORP_LASTMOD = "2026-12-29"; // date the text in corporatePageNoida() last changed; update when the wording changes
const NOIDA_CITY_LANDING = "/unlimited-food-and-drinks-packages-noida/";
const NUMBER_WORDS = { 1: "one", 2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight" };
const typeNoun = (v) => String(v.venue_type || "venue").split("/")[0].trim().toLowerCase();
const typePlural = (t) => (t.endsWith("s") ? t : /[^aeiou]y$/.test(t) ? `${t.slice(0, -1)}ies` : `${t}s`);

const corpRows = (list) =>
  list
    .flatMap((e) => e.v.venue_packages.map((p) => ({ e, p, price: effectivePrice(p) })))
    .sort((a, b) => a.price - b.price || a.e.v.name.localeCompare(b.e.v.name) || a.p.name.localeCompare(b.p.name));
const corpVenueLink = (e) => `<a href="/venues/${e.slug}/">${esc(e.v.name)}</a>`;
// The "Packages (N)" heading and table, shared by the Noida and Delhi corporate pages. Only this heading shows a count.
const corpTable = (rows) => `<h2>Packages (${rows.length})</h2>
<div class="tbl"><table class="pk">
<thead><tr><th>Venue</th><th>Area</th><th>Package</th><th>Price / person</th><th>Drinks</th><th>Time slot</th><th>Min guests</th></tr></thead>
<tbody>
${rows
  .map(({ e, p, price }) => {
    const pct = Number(p.discount_percent || 0);
    return `<tr><td>${corpVenueLink(e)}</td><td>${esc(e.v.area || "")}</td><td><a href="/venues/${e.slug}/#pkg-${slugify(p.name)}">${esc(p.name)}</a></td><td class="pr">${inr(price)}${pct > 0 ? `<s>${inr(p.price_per_head)} (${esc(pct)}% off)</s>` : ""}</td><td>${p.includes_alcohol ? "Drinks included" : "Non-alcoholic"}</td><td>${esc(hours(p.duration_hours) || "As per venue")}</td><td>${p.min_headcount ? esc(p.min_headcount) : "—"}</td></tr>`;
  })
  .join("\n")}
</tbody></table></div>`;

function corporatePageNoida(entries, areaPages = []) {
  const path = NOIDA_CORPORATE_PATH;
  const h1 = "Corporate Party Places in Noida for Team Parties";
  const title = "Corporate Party Places in Noida | Team Party Packages | PAXO";
  const desc = "Corporate and team party places in Noida with price per person, drinks and non-alcoholic options. Compare packages and book on WhatsApp.";
  const noida = entries.filter((e) => e.v.city === "Noida");
  const rows = corpRows(noida);
  if (!rows.length) return null; // nothing live in Noida: do not publish an empty page

  const from = inr(Math.min(...rows.map((r) => r.price)));
  const uniq = (xs) => [...new Set(xs)];
  const slots = uniq(rows.map((r) => Number(r.p.duration_hours) || 0));
  const mins = uniq(rows.map((r) => Number(r.p.min_headcount) || 0));
  const slotWord = slots.length === 1 && slots[0] ? NUMBER_WORDS[slots[0]] || String(slots[0]) : null;
  const minGuests = mins.length === 1 && mins[0] ? mins[0] : null;
  const hasDrinks = rows.some((r) => r.p.includes_alcohol);
  const hasNonAlc = rows.some((r) => !r.p.includes_alcohol);

  // Venue types, most common first: "restaurants and clubs".
  const typeCount = new Map();
  for (const e of noida) typeCount.set(typeNoun(e.v), (typeCount.get(typeNoun(e.v)) || 0) + 1);
  const types = joinList([...typeCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => typePlural(t)));

  const waText = "Hi PAXO, I'd like to book a corporate party in Noida. Date: , Guests: ";
  const wa = waLink(waText);
  const vLink = corpVenueLink;

  // "Where to hold a corporate party in Noida": one block per area, areas with most venues first.
  const byArea = new Map();
  for (const e of noida) {
    const a = (e.v.area || "").trim();
    if (a) byArea.set(a, [...(byArea.get(a) || []), e]);
  }
  const maxCap = Math.max(...noida.map((e) => Number(e.v.guest_capacity) || 0));
  const kinds = (e) => ({ drinks: e.v.venue_packages.some((p) => p.includes_alcohol), nonAlc: e.v.venue_packages.some((p) => !p.includes_alcohol) });
  const areaBlocks = [...byArea.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([area, list]) => {
      const names = joinList(list.map(vLink));
      const sameType = uniq(list.map((e) => typeNoun(e.v))).length === 1;
      const lead = list.length === 1
        ? `${names} is ${aOrAn(typeNoun(list[0].v))} ${typeNoun(list[0].v)} in ${esc(area)}${Number(list[0].v.guest_capacity) >= maxCap ? " with room for larger teams" : ""}.`
        : sameType
          ? `${names} are ${typePlural(typeNoun(list[0].v))} in ${esc(area)}.`
          : `${list.map((e) => `${vLink(e)} is ${aOrAn(typeNoun(e.v))} ${typeNoun(e.v)}`).join(", ")} in ${esc(area)}.`;
      const k = list.map(kinds);
      const all = (f) => k.every(f);
      let pk = "";
      if (all((x) => x.drinks && x.nonAlc)) pk = list.length === 1 ? " It also has both drinks and non-alcoholic packages." : " The venues here have drinks and non-alcoholic packages, so a team can choose either.";
      else pk = ` ${list.map((e, i) => `${e.v.name} has ${[k[i].drinks && "drinks", k[i].nonAlc && "non-alcoholic"].filter(Boolean).join(" and ")} packages`).join(". ")}.`;
      const ap = areaPages.find((a) => a.def.city === "Noida" && a.def.areaRe.test(area));
      const more = ap ? ` See all <a href="${ap.def.path}">${esc(area)} Noida packages</a>.` : "";
      return `<h3>${esc(area)}</h3>\n<p>${lead}${pk}${more}</p>`;
    })
    .join("\n");

  const faq = [
    ["How do I choose a place for a corporate party in Noida?", "The right place depends on your group size, budget and whether your team wants drinks. Compare the packages on this page by price per person, time slot and menu. If you want a suggestion, message us on WhatsApp with your date and group size."],
    [`Is there space for a corporate party of ${minGuests || "20"} or more people in Noida?`, `Yes. The packages here are for groups of ${minGuests || "20"} or more. The venue's capacity differs, so share your date and group size and we will suggest a venue.`],
    ["How much does a corporate party cost per person in Noida?", `Packages start from ${from} per person. The price depends on the venue, the food and whether the package includes drinks. Check whether taxes are included on each package.`],
    ["Are there non-alcoholic packages for a team party?",
      hasNonAlc ? "Yes. Noida venues here have non-alcoholic packages, so every colleague can join. See the non-alcoholic party packages." : "The Drinks column in the table shows what each package includes. See the non-alcoholic party packages for other options.",
      (hasNonAlc ? "Yes. Noida venues here have non-alcoholic packages, so every colleague can join. See the " : "The Drinks column in the table shows what each package includes. See the ") + `<a href="/non-alcoholic-party-packages-delhi-ncr/">non-alcoholic party packages</a>` + (hasNonAlc ? "." : " for other options.")],
    ["Can PAXO help us choose the venue?", "Yes. Tell us your date and group size on WhatsApp or by call, and we will help you choose the venue."],
    ["How do I pay?", "You pay a small advance online to confirm the booking and the balance at the venue."],
  ];
  const jsonld = [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE}/` },
        { "@type": "ListItem", position: 2, name: h1, item: `${SITE}${path}` },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
    },
  ];

  const related = [
    [NOIDA_CITY_LANDING, "Party places in Noida"],
    ...CORPORATE_PAGES.filter(([h]) => h !== path).map(([h, l]) => [h, l]),
    ["/office-party-packages-delhi-ncr/", "Corporate party venues"],
    ["/unlimited-drinks-packages-delhi-ncr/", "Unlimited drinks packages"],
    ["/non-alcoholic-party-packages-delhi-ncr/", "Non-alcoholic party packages"],
    ...areaPages.filter((a) => a.def.city === "Noida").map((a) => [a.def.path, a.def.linkLabel]),
    [GUIDE_PATH, GUIDE_LINK_LABEL],
    ["/venues/", "All venues"],
  ];

  let body = head({ title, desc, path, jsonld });
  body += `<main>
<nav class="muted" style="font-size:13px;margin-bottom:10px"><a href="/">Home</a> › ${esc(h1)}</nav>
<h1>${esc(h1)}</h1>
<p class="lead">Starting from ${from} per person</p>
<div class="intro">
<p>Looking for a space for a corporate party in Noida? PAXO lists ${types} in Noida where your team can book an unlimited food and drinks package at one price per person. Packages start from ${from} per person.${slotWord && minGuests ? ` Each runs for about ${slotWord} hours for groups of ${minGuests} or more.` : " Each package shows its time slot and minimum group size."}</p>
<p>These packages suit team parties, farewells, year-end parties and client dinners. You see the price per person and what is included before you ask for a booking.</p>
</div>
<div class="cta"><a class="btn gold" href="${esc(wa)}">Book on WhatsApp ${WHATSAPP_LABEL}</a><a class="btn ghost" href="/venues/">See all venues</a></div>
${corpTable(rows)}

<h2>Where to hold a corporate party in Noida</h2>
${areaBlocks}
<p>For other areas of Noida, or if you want help choosing, <a href="${esc(wa)}">message us on WhatsApp</a> and we will suggest a venue for your date and group size.</p>

<h2>What to compare for a team party in Noida</h2>
<p>When you shortlist a place for a team party, compare these points for each package:</p>
<ol>
<li><strong>Price per person</strong>, and whether taxes are included</li>
<li><strong>Time slot:</strong> ${slotWord ? `the packages here run for about ${slotWord} hours` : "each package shows its time slot"}</li>
<li><strong>Drinks or non-alcoholic:</strong> pick a package that suits everyone on the team</li>
<li><strong>Group size:</strong> ${minGuests ? `the minimum is ${minGuests} guests, and the venue's capacity matters for larger teams` : "each package shows its minimum, and the venue's capacity matters for larger teams"}</li>
<li><strong>Food menu:</strong> check the vegetarian and non-vegetarian options</li>
<li><strong>Advance and cancellation:</strong> see the <a href="${LEGAL_PAGES.refund.path}">refund policy</a></li>
</ol>
<p>For a longer explanation, read <a href="${GUIDE_PATH}">what an unlimited food and drinks package includes</a>.</p>

<h2>How to book a corporate party in Noida</h2>
<ol>
<li>Choose a package from the table on this page. Each shows its price per person and what it includes.</li>
<li>Send one request with your date, time and group size, or message us on WhatsApp at <a href="${esc(wa)}">${WHATSAPP_LABEL}</a>.</li>
<li>Pay a small advance online to confirm. You pay the balance at the venue.</li>
</ol>
<p>If you are not sure which venue suits your team, PAXO helps you choose the venue, date and group size over a call or WhatsApp.</p>

<h2>Frequently asked questions</h2>
<div class="faq">${faq.map(([q, a, html]) => `<h3>${esc(q)}</h3><p>${html || esc(a)}</p>`).join("\n")}</div>
<h2>Related searches</h2>
<ul class="chips">${related.map(([h, l]) => `<li><a href="${h}">${esc(l)}</a></li>`).join("")}</ul>
</main>
`;
  return body + footer;
}

// ---------------------------------------------------------------------------------------------------------------
// Corporate party places in Delhi. Same approach as the Noida page; the differences for Delhi are: only venues whose city is Delhi,
// the group size is the LOWEST minimum on the live Delhi packages, and no fixed time slot in the text (it is shown in the table only).
// Venue names, areas, types, capacities, prices and links all come from the live Delhi venues.

// A venue counts as having "room for large groups" at this guest capacity or above (used only for the wording of the area blocks).
const LARGE_GROUP_CAPACITY = 300;
// Short place descriptors for area pages that have one. Facts about the place, not about venues; venue names are never listed here.
// {types} = the venue types found in the group, from the database.
const AREA_BLURBS = {
  "/unlimited-food-and-drinks-packages-connaught-place/": (c) => `${c.names} ${c.list.length === 1 ? "is" : "are"} in ${c.areas}, the central business district. They include ${c.typeList}.`,
  "/unlimited-food-and-drinks-packages-punjabi-bagh/": (c) => `${c.names} ${c.list.length === 1 ? "is a" : "are"} ${c.typeAnd} ${c.list.length === 1 ? "venue" : "venues"} in West Delhi.${c.large}`,
};
// Delhi areas without an area page are grouped by region here. An area not listed falls into "Other areas in Delhi".
const DELHI_REGIONS = { "new friends colony": "South Delhi", "sda market": "South Delhi", "ansal plaza": "South Delhi" };
const withArticle = (t, n) => (n === 1 ? `${aOrAn(t)} ${t}` : typePlural(t));

function corporatePageDelhi(entries, areaPages = []) {
  const path = DELHI_CORPORATE_PATH;
  const h1 = "Corporate Party Places in Delhi for Team Parties";
  const title = "Corporate Party Places in Delhi | Team Party Packages | PAXO";
  const desc = "Corporate and team party places in Delhi with price per person, drinks and non-alcoholic options. Compare packages and book on WhatsApp.";
  const delhi = entries.filter((e) => e.v.city === "Delhi"); // Delhi only: no Noida or Gurugram venues
  const rows = corpRows(delhi);
  if (!rows.length) return null;

  const from = inr(Math.min(...rows.map((r) => r.price)));
  const minGuests = Math.min(...rows.map((r) => Number(r.p.min_headcount) || Infinity));
  const hasMin = Number.isFinite(minGuests);
  const hasDrinks = rows.some((r) => r.p.includes_alcohol);
  const hasNonAlc = rows.some((r) => !r.p.includes_alcohol);
  const nonAlcShare = delhi.filter((e) => e.v.venue_packages.some((p) => !p.includes_alcohol)).length / delhi.length;
  const uniq = (xs) => [...new Set(xs)];
  const counts = (list) => {
    const m = new Map();
    for (const e of list) m.set(typeNoun(e.v), (m.get(typeNoun(e.v)) || 0) + 1);
    return [...m.entries()];
  };
  // Intro types: most common first ("bars, restaurants, cafes and lounges").
  const types = joinList(counts(delhi).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => typePlural(t)));

  const waText = "Hi PAXO, I'd like to book a corporate party in Delhi. Date: , Guests: ";
  const wa = waLink(waText);

  // "Where to hold a corporate party in Delhi": venues matched by an area page are grouped under it; the rest by region.
  const groups = [];
  const used = new Set();
  for (const ap of areaPages.filter((a) => a.def.city === "Delhi")) {
    const list = delhi.filter((e) => ap.def.areaRe.test((e.v.area || "").trim()));
    list.forEach((e) => used.add(e.slug));
    if (list.length) groups.push({ list, ap });
  }
  const rest = delhi.filter((e) => !used.has(e.slug));
  const regions = new Map();
  for (const e of rest) {
    const r = DELHI_REGIONS[(e.v.area || "").trim().toLowerCase()] || "Other areas in Delhi";
    regions.set(r, [...(regions.get(r) || []), e]);
  }
  for (const [region, list] of [...regions.entries()].sort((a, b) => a[0].localeCompare(b[0]))) groups.push({ list, region });
  const areaBlocks = groups
    .map(({ list, ap, region }) => {
      list = [...list].sort((a, b) => a.v.name.localeCompare(b.v.name));
      const areas = joinList(uniq(list.map((e) => (e.v.area || "").trim())).sort());
      const tc = counts(list).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
      const big = list.filter((e) => Number(e.v.guest_capacity) >= LARGE_GROUP_CAPACITY).length;
      const ctx = {
        list,
        areas: esc(areas),
        names: joinList(list.map(corpVenueLink)),
        typeList: joinList(tc.map(([t, n]) => withArticle(t, n))),
        typeAnd: uniq(list.map((e) => typeNoun(e.v))).sort().join(" and "),
        large: big === 0 ? "" : big === list.length ? " They have room for large groups." : " Some have room for large groups.",
      };
      let text;
      if (ap) {
        const blurb = AREA_BLURBS[ap.def.path];
        text = blurb ? blurb(ctx) : `${ctx.names} ${list.length === 1 ? "is" : "are"} in ${ctx.areas}.`;
        text += ` See all <a href="${ap.def.path}">${esc(ap.def.areaLabel)} packages</a>.`;
        return `<h3>${esc(areas)}</h3>\n<p>${text}</p>`;
      }
      text = joinList(list.map((e) => `${corpVenueLink(e)} is in ${esc((e.v.area || "").trim())}`)) + ".";
      return `<h3>${esc(region)}</h3>\n<p>${text}</p>`;
    })
    .join("\n");
  const kindsLine = hasDrinks && hasNonAlc
    ? "Some packages here have drinks and some are non-alcoholic, so check each package in the table above."
    : hasDrinks ? "The packages here include drinks, so check each package in the table above." : "The packages here are non-alcoholic, so check each package in the table above.";

  const faq = [
    ["How do I choose a place for a corporate party in Delhi?", "The right place depends on your group size, budget, area and whether your team wants drinks. Compare the packages on this page by price per person, time slot and menu. If you want a suggestion, message us on WhatsApp with your date and group size."],
    ["Is there space for a corporate party in Delhi for a small group?", `${hasMin ? `Yes. Groups can start from ${minGuests} guests. ` : "Yes. "}The minimum differs by venue, so check the package you like, or share your date and group size and we will suggest a venue.`],
    ["How much does a corporate party cost per person in Delhi?", `Packages start from ${from} per person. The price depends on the venue, the food and whether the package includes drinks. Check whether taxes are included on each package.`],
    ["Are there non-alcoholic packages for a team party?",
      hasNonAlc ? `Yes. ${nonAlcShare >= 0.5 ? "Many" : "Some"} of the Delhi venues here have non-alcoholic packages, so every colleague can join. See the non-alcoholic party packages.` : "The Drinks column in the table shows what each package includes. See the non-alcoholic party packages for other options.",
      (hasNonAlc ? `Yes. ${nonAlcShare >= 0.5 ? "Many" : "Some"} of the Delhi venues here have non-alcoholic packages, so every colleague can join. See the ` : "The Drinks column in the table shows what each package includes. See the ") + `<a href="/non-alcoholic-party-packages-delhi-ncr/">non-alcoholic party packages</a>` + (hasNonAlc ? "." : " for other options.")],
    ["Can PAXO help us choose the venue?", "Yes. Tell us your date and group size on WhatsApp or by call, and we will help you choose the venue."],
    ["How do I pay?", "You pay a small advance online to confirm the booking and the balance at the venue."],
  ];
  const jsonld = [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE}/` },
        { "@type": "ListItem", position: 2, name: h1, item: `${SITE}${path}` },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
    },
  ];
  const related = [
    ["/unlimited-food-and-drinks-packages-delhi/", "Party places in Delhi"],
    ...CORPORATE_PAGES.filter(([h]) => h !== path).map(([h, l]) => [h, l]),
    [OFFICE_PAGE_PATH, "Corporate party venues"],
    ["/unlimited-drinks-packages-delhi-ncr/", "Unlimited drinks packages"],
    ["/non-alcoholic-party-packages-delhi-ncr/", "Non-alcoholic party packages"],
    ...areaPages.filter((a) => a.def.city === "Delhi").map((a) => [a.def.path, a.def.linkLabel]),
    [GUIDE_PATH, GUIDE_LINK_LABEL],
    ["/venues/", "All venues"],
  ];

  let body = head({ title, desc, path, jsonld });
  body += `<main>
<nav class="muted" style="font-size:13px;margin-bottom:10px"><a href="/">Home</a> › ${esc(h1)}</nav>
<h1>${esc(h1)}</h1>
<p class="lead">Starting from ${from} per person</p>
<div class="intro">
<p>Looking for a place for a corporate party in Delhi? PAXO lists ${types} in Delhi where your team can book an unlimited food and drinks package at one price per person. Packages start from ${from} per person${hasMin ? `, and groups can start from ${minGuests} guests` : ""}.</p>
<p>These packages suit team parties, farewells, year-end parties and client dinners. You see the price per person and what is included before you ask for a booking.</p>
</div>
<div class="cta"><a class="btn gold" href="${esc(wa)}">Book on WhatsApp ${WHATSAPP_LABEL}</a><a class="btn ghost" href="/venues/">See all venues</a></div>
${corpTable(rows)}

<h2>Where to hold a corporate party in Delhi</h2>
${areaBlocks}
<p>${kindsLine} If you want help choosing, <a href="${esc(wa)}">message us on WhatsApp</a> and we will suggest a venue for your date and group size.</p>

<h2>What to compare for a team party in Delhi</h2>
<p>When you shortlist a place for a team party, compare these points for each package:</p>
<ol>
<li><strong>Price per person</strong>, and whether taxes are included</li>
<li><strong>Time slot:</strong> check how long the package runs and whether the time counts from the start of your slot</li>
<li><strong>Drinks or non-alcoholic:</strong> pick a package that suits everyone on the team</li>
<li><strong>Group size:</strong> each venue has its own minimum number of guests, and its capacity matters for larger teams</li>
<li><strong>Food menu:</strong> check the vegetarian and non-vegetarian options</li>
<li><strong>Location:</strong> choose an area that is easy for most of your team to reach</li>
<li><strong>Advance and cancellation:</strong> see the <a href="${LEGAL_PAGES.refund.path}">refund policy</a></li>
</ol>
<p>For a longer explanation, read <a href="${GUIDE_PATH}">what an unlimited food and drinks package includes</a>.</p>

<h2>How to book a corporate party in Delhi</h2>
<ol>
<li>Choose a package from the table on this page. Each shows its price per person and what it includes.</li>
<li>Send one request with your date, time and group size, or message us on WhatsApp at <a href="${esc(wa)}">${WHATSAPP_LABEL}</a>.</li>
<li>Pay a small advance online to confirm. You pay the balance at the venue.</li>
</ol>
<p>If you are not sure which venue suits your team, PAXO helps you choose the venue, date and group size over a call or WhatsApp.</p>

<h2>Frequently asked questions</h2>
<div class="faq">${faq.map(([q, a, html]) => `<h3>${esc(q)}</h3><p>${html || esc(a)}</p>`).join("\n")}</div>
<h2>Related searches</h2>
<ul class="chips">${related.map(([h, l]) => `<li><a href="${h}">${esc(l)}</a></li>`).join("")}</ul>
</main>
`;
  return body + footer;
}

// ---------------------------------------------------------------------------------------------------------------
// Corporate party places in Gurgaon (the database and the city page say Gurugram; people search Gurgaon). Same approach as the Delhi page:
// only Gurugram venues, lowest live price and lowest live minimum, no fixed time slot in the text. Venue names, types, areas, capacities,
// package kinds and links all come from the live venues, so a new Gurugram venue appears without a code change.

// Heading to use for a venue's area, keyed by the area exactly as stored (lower case). An area not listed goes under "Other areas in Gurgaon".
const GURGAON_AREA_HEADINGS = { "sector 70": "Sector 70", "south point mall, golf course road": "Golf Course Road" };
// "Brewery / Microbrewery" -> "microbrewery": the most specific (longest) part of the stored venue type.
const specificType = (v) => String(v.venue_type || "venue").split("/").map((x) => x.trim().toLowerCase()).sort((a, b) => b.length - a.length)[0];

function corporatePageGurgaon(entries, areaPages = []) {
  const path = GURGAON_CORPORATE_PATH;
  const h1 = "Corporate Party Places in Gurgaon (Gurugram) for Team Parties";
  const title = "Corporate Party Places in Gurgaon | Team Party Packages | PAXO";
  const desc = "Corporate and team party places in Gurgaon (Gurugram) with price per person, drinks and non-alcoholic options. Compare packages and book on WhatsApp.";
  const gur = entries.filter((e) => /^(gurugram|gurgaon)$/i.test(String(e.v.city || "").trim())); // Gurugram only: no Delhi or Noida venues
  const rows = corpRows(gur);
  if (!rows.length) return null;

  const from = inr(Math.min(...rows.map((r) => r.price)));
  const minGuests = Math.min(...rows.map((r) => Number(r.p.min_headcount) || Infinity));
  const hasMin = Number.isFinite(minGuests);
  const hasDrinks = rows.some((r) => r.p.includes_alcohol);
  const hasNonAlc = rows.some((r) => !r.p.includes_alcohol);
  const venuesWithNonAlc = gur.filter((e) => e.v.venue_packages.some((p) => !p.includes_alcohol)).length;
  const startPrice = (e) => Math.min(...e.v.venue_packages.map(effectivePrice));

  // Intro types: most common first, then the type with the lower starting price ("restaurants and microbreweries").
  const typeInfo = new Map();
  for (const e of gur) {
    const t = specificType(e.v);
    const cur = typeInfo.get(t) || { n: 0, price: Infinity };
    typeInfo.set(t, { n: cur.n + 1, price: Math.min(cur.price, startPrice(e)) });
  }
  const types = joinList([...typeInfo.entries()].sort((a, b) => b[1].n - a[1].n || a[1].price - b[1].price || a[0].localeCompare(b[0])).map(([t]) => typePlural(t)));

  const waText = "Hi PAXO, I'd like to book a corporate party in Gurgaon. Date: , Guests: ";
  const wa = waLink(waText);

  // "Where to hold a corporate party in Gurgaon": by mapped area heading; other areas together at the end.
  const OTHER = "Other areas in Gurgaon";
  const groups = new Map();
  for (const e of gur) {
    const h = GURGAON_AREA_HEADINGS[String(e.v.area || "").trim().toLowerCase()] || OTHER;
    groups.set(h, [...(groups.get(h) || []), e]);
  }
  const kindsOf = (e) => {
    const d = e.v.venue_packages.some((p) => p.includes_alcohol);
    const n = e.v.venue_packages.some((p) => !p.includes_alcohol);
    return d && n ? "drinks and non-alcoholic" : d ? "drinks" : n ? "non-alcoholic" : "";
  };
  const venueSentence = (e, heading) => {
    const area = String(e.v.area || "").trim();
    const parts = area.split(",").map((x) => x.trim()).filter(Boolean);
    const type = specificType(e.v);
    // "South Point Mall, Golf Course Road" -> "at South Point Mall on Golf Course Road"; a plain area -> "in Sector 70"
    const place = heading !== OTHER && parts.length > 1 && parts[parts.length - 1].toLowerCase() === heading.toLowerCase()
      ? `at ${esc(parts.slice(0, -1).join(", "))} on ${esc(heading)}`
      : `in ${esc(area)}`;
    const lead = `${corpVenueLink(e)} is ${aOrAn(type)} ${esc(type)} ${place}`;
    const k = kindsOf(e);
    const large = Number(e.v.guest_capacity) >= LARGE_GROUP_CAPACITY;
    if (large) return `${lead}, with room for large groups.${k ? ` It also has ${k} packages.` : ""}`;
    return `${lead}${k ? ` with ${k} packages` : ""}.`;
  };
  const areaBlocks = [...groups.entries()]
    .sort((a, b) => (a[0] === OTHER) - (b[0] === OTHER) || Math.min(...a[1].map(startPrice)) - Math.min(...b[1].map(startPrice)) || a[0].localeCompare(b[0]))
    .map(([heading, list]) => `<h3>${esc(heading)}</h3>\n<p>${[...list].sort((a, b) => a.v.name.localeCompare(b.v.name)).map((e) => venueSentence(e, heading)).join(" ")}</p>`)
    .join("\n");
  const kindsLine = hasDrinks && hasNonAlc
    ? "Some packages here have drinks and some are non-alcoholic, so check each package in the table above."
    : hasDrinks ? "The packages here include drinks, so check each package in the table above." : "The packages here are non-alcoholic, so check each package in the table above.";
  const nonAlcLead = venuesWithNonAlc === gur.length ? "The Gurgaon venues here have" : venuesWithNonAlc / gur.length >= 0.5 ? "Many of the Gurgaon venues here have" : "Some of the Gurgaon venues here have";

  const faq = [
    ["How do I choose a place for a corporate party in Gurgaon?", "The right place depends on your group size, budget, area and whether your team wants drinks. Compare the packages on this page by price per person, time slot and menu. If you want a suggestion, message us on WhatsApp with your date and group size."],
    ["Is there space for a corporate party in Gurgaon for a small group?", `${hasMin ? `Yes. Groups can start from ${minGuests} guests. ` : "Yes. "}The minimum differs by venue, so check the package you like, or share your date and group size and we will suggest a venue.`],
    ["How much does a corporate party cost per person in Gurgaon?", `Packages start from ${from} per person. The price depends on the venue, the food and whether the package includes drinks. Check whether taxes are included on each package.`],
    ["Are there non-alcoholic packages for a team party?",
      hasNonAlc ? `Yes. ${nonAlcLead} non-alcoholic packages, so every colleague can join. See the non-alcoholic party packages.` : "The Drinks column in the table shows what each package includes. See the non-alcoholic party packages for other options.",
      (hasNonAlc ? `Yes. ${nonAlcLead} non-alcoholic packages, so every colleague can join. See the ` : "The Drinks column in the table shows what each package includes. See the ") + `<a href="/non-alcoholic-party-packages-delhi-ncr/">non-alcoholic party packages</a>` + (hasNonAlc ? "." : " for other options.")],
    ["Can PAXO help us choose the venue?", "Yes. Tell us your date and group size on WhatsApp or by call, and we will help you choose the venue."],
    ["How do I pay?", "You pay a small advance online to confirm the booking and the balance at the venue."],
  ];
  const jsonld = [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE}/` },
        { "@type": "ListItem", position: 2, name: h1, item: `${SITE}${path}` },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
    },
  ];
  const related = [
    ["/unlimited-food-and-drinks-packages-gurgaon/", "Party places in Gurgaon"],
    ...CORPORATE_PAGES.filter(([h]) => h !== path).map(([h, l]) => [h, l]),
    [OFFICE_PAGE_PATH, "Corporate party venues"],
    ["/unlimited-drinks-packages-delhi-ncr/", "Unlimited drinks packages"],
    ["/non-alcoholic-party-packages-delhi-ncr/", "Non-alcoholic party packages"],
    [GUIDE_PATH, GUIDE_LINK_LABEL],
    ["/venues/", "All venues"],
  ];

  let body = head({ title, desc, path, jsonld });
  body += `<main>
<nav class="muted" style="font-size:13px;margin-bottom:10px"><a href="/">Home</a> › ${esc(h1)}</nav>
<h1>${esc(h1)}</h1>
<p class="lead">Starting from ${from} per person</p>
<div class="intro">
<p>Looking for a place for a corporate party in Gurgaon (Gurugram)? PAXO lists ${types} in Gurgaon where your team can book an unlimited food and drinks package at one price per person. Packages start from ${from} per person${hasMin ? `, and groups can start from ${minGuests} guests` : ""}.</p>
<p>These packages suit team parties, farewells, year-end parties and client dinners. You see the price per person and what is included before you ask for a booking.</p>
</div>
<div class="cta"><a class="btn gold" href="${esc(wa)}">Book on WhatsApp ${WHATSAPP_LABEL}</a><a class="btn ghost" href="/venues/">See all venues</a></div>
${corpTable(rows)}

<h2>Where to hold a corporate party in Gurgaon</h2>
${areaBlocks}
<p>${kindsLine} For other areas of Gurgaon, or if you want help choosing, <a href="${esc(wa)}">message us on WhatsApp</a> and we will suggest a venue for your date and group size.</p>

<h2>What to compare for a team party in Gurgaon</h2>
<p>When you shortlist a place for a team party, compare these points for each package:</p>
<ol>
<li><strong>Price per person</strong>, and whether taxes are included</li>
<li><strong>Time slot:</strong> check how long the package runs and whether the time counts from the start of your slot</li>
<li><strong>Drinks or non-alcoholic:</strong> pick a package that suits everyone on the team</li>
<li><strong>Group size:</strong> each venue has its own minimum number of guests, and its capacity matters for larger teams</li>
<li><strong>Food menu:</strong> check the vegetarian and non-vegetarian options</li>
<li><strong>Location:</strong> choose an area that is easy for most of your team to reach</li>
<li><strong>Advance and cancellation:</strong> see the <a href="${LEGAL_PAGES.refund.path}">refund policy</a></li>
</ol>
<p>For a longer explanation, read <a href="${GUIDE_PATH}">what an unlimited food and drinks package includes</a>.</p>

<h2>How to book a corporate party in Gurgaon</h2>
<ol>
<li>Choose a package from the table on this page. Each shows its price per person and what it includes.</li>
<li>Send one request with your date, time and group size, or message us on WhatsApp at <a href="${esc(wa)}">${WHATSAPP_LABEL}</a>.</li>
<li>Pay a small advance online to confirm. You pay the balance at the venue.</li>
</ol>
<p>If you are not sure which venue suits your team, PAXO helps you choose the venue, date and group size over a call or WhatsApp.</p>

<h2>Frequently asked questions</h2>
<div class="faq">${faq.map(([q, a, html]) => `<h3>${esc(q)}</h3><p>${html || esc(a)}</p>`).join("\n")}</div>
<h2>Related searches</h2>
<ul class="chips">${related.map(([h, l]) => `<li><a href="${h}">${esc(l)}</a></li>`).join("")}</ul>
</main>
`;
  return body + footer;
}

// ---------------------------------------------------------------------------------------------------------------
// Area pages: one per neighbourhood, listing the live venues in that area. Everything on them comes from the database
// (name, area, address, type, capacity, packages, prices) plus the short descriptive phrases in AREA_FACTS, which restate each
// venue's own description. A page is only generated when the area has 2 or more live venues at build time.

const AREA_CSS = `
.vc h3{margin:0 0 2px}
.vc h3 a{color:var(--text);text-decoration:none}
.vc h3 a:hover{color:var(--maroon)}
.vc p{margin:4px 0}
.vc .price span{font-size:14px;font-weight:500;color:var(--muted)}
table.pk.ap{min-width:520px}
`.trim();

const normName = (s) => String(s || "").toLowerCase().replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
const aOrAn = (w) => (/^[aeiou]/i.test(w) ? "an" : "a");

// Each phrase restates the venue's own description in the database; capacity is read from the venue row.
const AREA_FACTS = {
  "dr. zombie": () => "a zombie-themed food, coffee and drink lab with exposed brick interiors, a lively bar and a private dining room",
  "excuse me boss": (v) => `a bar for group celebrations, with space for up to ${v.guest_capacity} guests and an in-house DJ`,
  "ivory fusion bar": () => "a fusion bar with warm interiors, creative cocktails and a fusion menu of starters, mains and desserts",
  "breath - fine lounge and bar": (v) => `a lounge and bar with a rooftop and a first floor, for up to ${v.guest_capacity} guests`,
  "salt & smoke": (v) => `a restaurant for smaller gatherings of up to ${v.guest_capacity} guests, with veg and non-veg starters, mains and desserts`,
  "the dom": (v) => `a lounge, dine and bar for big group parties of up to ${v.guest_capacity} guests, with a full bar`,
  "limitless luxe": (v) => `a restaurant and bar with signature cocktails, a wide whisky, gin, vodka and wine list, and space for up to ${v.guest_capacity} guests`,
  "the sky high": (v) => `a rooftop dining and nightlife destination with panoramic city views, live music, DJ nights and karaoke, for up to ${v.guest_capacity} guests`,
};
const factSentence = (e) => {
  const f = AREA_FACTS[normName(e.v.name)];
  const t = String(e.v.venue_type || "venue").toLowerCase();
  return `${e.v.name} is ${f ? f(e.v) : `${aOrAn(t)} ${t} in ${e.v.area}`}.`;
};

const pkgsOf = (e) => [...e.v.venue_packages].sort((a, b) => effectivePrice(a) - effectivePrice(b) || a.name.localeCompare(b.name));
const venueRange = (e) => {
  const ps = pkgsOf(e).map(effectivePrice);
  return `${e.v.name}: ${plural(ps.length, "package", "packages")}, ${inr(ps[0])}${ps.length > 1 && ps[ps.length - 1] !== ps[0] ? ` to ${inr(ps[ps.length - 1])}` : ""}`;
};
const minGuestsOf = (e) => Math.min(...e.v.venue_packages.map((p) => Number(p.min_headcount) || Infinity));
const minGuestsText = (vs) => {
  const m = vs.map(minGuestsOf);
  return m.every((x) => x === m[0])
    ? `Every package needs at least ${m[0]} guests.`
    : `Minimum group size: ${vs.map((e, i) => `${e.v.name} ${m[i]} guests`).join(", ")}.`;
};
const capacityText = (vs) => vs.map((e) => `${e.v.name} up to ${e.v.guest_capacity} guests`).join(", ");
const gstSentence = (rows) => (rows.every((r) => r.p.gst_mode === "included") ? " GST is included in these prices." : "");
const allSamePackages = (vs) => {
  const sig = (e) => pkgsOf(e).map((p) => `${p.name}|${effectivePrice(p)}`).join(";");
  return vs.every((e) => sig(e) === sig(vs[0]));
};
const alcoholText = (e) => {
  const ps = pkgsOf(e);
  const yes = ps.filter((p) => p.includes_alcohol).map((p) => p.name);
  const no = ps.filter((p) => !p.includes_alcohol).map((p) => p.name);
  if (!yes.length) return `${e.v.name}: none of its packages include alcohol.`;
  if (!no.length) return `${e.v.name}: all ${ps.length} packages (${joinList(yes)}) include alcohol.`;
  return `${e.v.name}: ${joinList(yes)} include${yes.length === 1 ? "s" : ""} alcohol; ${joinList(no)} ${no.length === 1 ? "does" : "do"} not.`;
};

const AREA_PAGES = [
  {
    path: "/unlimited-food-and-drinks-packages-connaught-place/",
    city: "Delhi",
    cityName: "Delhi",
    cityLanding: "/unlimited-food-and-drinks-packages-delhi/",
    areaRe: /^connaught place$/i,
    areaLabel: "Connaught Place",
    linkLabel: "Party places in Connaught Place",
    h1: "Party Places in Connaught Place, Delhi, with Unlimited Food & Drinks",
    title: "Connaught Place Party Packages – Food & Drinks, Delhi | PAXO",
    desc: (c) => `Compare ${c.names} in Connaught Place, Delhi. Unlimited food & drinks from ${c.from} per person. Book on PAXO.`,
    wa: "a party package in Connaught Place, Delhi",
    intro: (c) => [
      `PAXO lists these party venues in Connaught Place, Delhi: ${c.names}. ${c.vs.map(factSentence).join(" ")}`,
      `Packages are priced per person, from ${c.from} to ${c.to} across these venues. Open a venue to see its photos, full menu and every package, or book it in the PAXO app.`,
    ],
    faq: (c) => [
      [
        "Which party venues does PAXO list in Connaught Place?",
        `${c.names}. ${c.vs.map((e) => `${e.v.name}: ${e.v.address}`).join(". ")}.`,
      ],
      [
        "How much do the packages in Connaught Place cost per person?",
        `Prices run from ${c.lo.price} (${c.lo.e.v.name}, ${c.lo.p.name}) to ${c.hi.price} (${c.hi.e.v.name}, ${c.hi.p.name}). ${c.vs.map(venueRange).join(". ")}.${gstSentence(c.rows)}`,
      ],
      ["Which Connaught Place packages include alcohol?", c.vs.map(alcoholText).join(" ")],
      [
        "How many guests do I need for a party in Connaught Place?",
        `${minGuestsText(c.vs)} The venues can host: ${capacityText(c.vs)}.`,
      ],
    ],
  },
  {
    path: "/unlimited-food-and-drinks-packages-punjabi-bagh/",
    city: "Delhi",
    cityName: "Delhi",
    cityLanding: "/unlimited-food-and-drinks-packages-delhi/",
    areaRe: /^(west )?punjabi bagh$/i,
    areaLabel: "Punjabi Bagh",
    linkLabel: "Party places in Punjabi Bagh",
    h1: "Party Places in Punjabi Bagh, West Delhi, with Unlimited Food & Drinks",
    title: "Punjabi Bagh Party Packages – Food & Drinks, Delhi | PAXO",
    desc: (c) => `Compare ${c.names} in Punjabi Bagh, Delhi. Unlimited food & drinks packages from ${c.from} per person. Book on PAXO.`,
    wa: "a party package in Punjabi Bagh, Delhi",
    intro: (c) => {
      const west = c.vs.filter((e) => normName(e.v.area) !== "punjabi bagh");
      return [
        `Party venues on PAXO in Punjabi Bagh, West Delhi: ${c.names}${west.length ? `. ${joinList(west.map((e) => e.v.name))} ${west.length === 1 ? "is" : "are"} listed under ${joinList([...new Set(west.map((e) => e.v.area))])}` : ""}.`,
        c.vs.map(factSentence).join(" "),
        `Packages run from ${c.from} to ${c.to} per person, and capacity runs from ${Math.min(...c.vs.map((e) => Number(e.v.guest_capacity) || 0))} to ${Math.max(...c.vs.map((e) => Number(e.v.guest_capacity) || 0))} guests, so the choice is mostly about group size and budget.`,
      ];
    },
    faq: (c) => {
      const byCap = [...c.vs].sort((a, b) => Number(b.v.guest_capacity) - Number(a.v.guest_capacity));
      const food = c.rows.filter((r) => !r.p.includes_alcohol);
      return [
        [
          "Which venues are in Punjabi Bagh and West Punjabi Bagh?",
          `${c.vs.map((e) => `${e.v.name} (${e.v.area}): ${e.v.address}`).join(". ")}.`,
        ],
        [
          "Which Punjabi Bagh venue can host the largest group?",
          `${byCap[0].v.name} has space for up to ${byCap[0].v.guest_capacity} guests. The others: ${capacityText(byCap.slice(1))}. ${minGuestsText(c.vs)}`,
        ],
        [
          "Can I book a food-only package in Punjabi Bagh?",
          food.length
            ? `Yes. Packages without alcohol: ${food.map((r) => `${r.e.v.name} ${r.p.name} at ${inr(r.price)} per person`).join("; ")}. The Alcohol column in the table above shows which packages include alcohol.`
            : "No package listed here is without alcohol. The Alcohol column in the table above shows what each package includes.",
        ],
        ["What do the Punjabi Bagh packages cost per person?", `${c.vs.map(venueRange).join(". ")}.${gstSentence(c.rows)}`],
      ];
    },
  },
  {
    path: "/unlimited-food-and-drinks-packages-sector-98-noida/",
    city: "Noida",
    cityName: "Noida",
    cityLanding: "/unlimited-food-and-drinks-packages-noida/",
    areaRe: /^sector 98$/i,
    areaLabel: "Sector 98, Noida",
    linkLabel: "Party places in Sector 98, Noida",
    h1: "Party Places in Sector 98, Noida, with Unlimited Food & Drinks",
    title: "Sector 98 Party Packages – Food & Drinks, Noida | PAXO",
    desc: (c) => `Compare ${c.names} in Sector 98, Noida. Unlimited food & drinks packages from ${c.from} per person, with prices and menus. Book on PAXO.`,
    wa: "a party package in Sector 98, Noida",
    intro: (c) => {
      const addr = [...new Set(c.vs.map((e) => e.v.address))];
      return [
        `Party venues on PAXO in Sector 98, Noida: ${c.names}${addr.length === 1 ? `, and they share one address: ${addr[0]}` : ""}. ${c.vs.map(factSentence).join(" ")}`,
        `${allSamePackages(c.vs) ? `Both list the same package names at the same prices, ` : "Packages "}${allSamePackages(c.vs) ? "from" : "run from"} ${c.from} to ${c.to} per person. ${minGuestsText(c.vs)} The choice comes down to the setting and how big your group is.`,
      ];
    },
    faq: (c) => {
      const addr = [...new Set(c.vs.map((e) => e.v.address))];
      const same = allSamePackages(c.vs);
      return [
        [
          `Where are ${c.names} in Sector 98?`,
          addr.length === 1 ? `Both are at ${addr[0]}.` : `${c.vs.map((e) => `${e.v.name}: ${e.v.address}`).join(". ")}.`,
        ],
        [
          `What is the difference between ${c.names}?`,
          `${new Set(c.vs.map((e) => e.v.venue_type)).size === 1 ? `Both are listed as ${String(c.vs[0].v.venue_type).toLowerCase()}s` : c.vs.map((e) => `${e.v.name} is listed as ${aOrAn(String(e.v.venue_type).toLowerCase())} ${String(e.v.venue_type).toLowerCase()}`).join(", ")}. ${c.vs.map((e) => `${e.v.name} has space for up to ${e.v.guest_capacity} guests`).join(" and ")}. ${same ? "Their packages and prices are the same, so the choice is about the setting and the group size." : "Their packages differ; see the table above."}`,
        ],
        [
          "How much do the packages in Sector 98 cost per person?",
          same
            ? `${pkgsOf(c.vs[0]).map((p) => `${p.name} ${inr(effectivePrice(p))}`).join(", ")}, at each venue.${gstSentence(c.rows)}`
            : `${c.vs.map(venueRange).join(". ")}.${gstSentence(c.rows)}`,
        ],
        ["How many guests do I need for a party in Sector 98?", `${minGuestsText(c.vs)} The venues can host: ${capacityText(c.vs)}.`],
      ];
    },
  },
];

// Returns null when the area has fewer than 2 live venues. render(areaPages) builds the html once every page is known,
// so each page can link to the other area page in the same city.
function buildAreaPage(def, entries) {
  const vs = entries
    .filter((e) => e.v.city === def.city && def.areaRe.test((e.v.area || "").trim()))
    .sort((a, b) => a.from - b.from || a.v.name.localeCompare(b.v.name));
  if (vs.length < 2) return null;
  const rows = vs.flatMap((e) => pkgsOf(e).map((p) => ({ e, p, price: effectivePrice(p) })));
  const sorted = [...rows].sort((a, b) => a.price - b.price);
  const c = {
    vs,
    n: vs.length,
    rows,
    names: joinList(vs.map((e) => e.v.name)),
    from: inr(sorted[0].price),
    to: inr(sorted[sorted.length - 1].price),
    lo: { ...sorted[0], price: inr(sorted[0].price) },
    hi: { ...sorted[sorted.length - 1], price: inr(sorted[sorted.length - 1].price) },
  };
  const title = def.title;
  const desc = def.desc(c);
  const intro = def.intro(c);
  const faq = def.faq(c);
  const waText = `Hi PAXO, I'd like to book ${def.wa}. Date: , Guests: `;

  const render = (areaPages) => {
    const others = areaPages.filter((a) => a.def !== def && a.def.city === def.city);
    const jsonld = [
      {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${SITE}/` },
          { "@type": "ListItem", position: 2, name: def.cityName, item: `${SITE}${def.cityLanding}` },
          { "@type": "ListItem", position: 3, name: def.areaLabel, item: `${SITE}${def.path}` },
        ],
      },
      {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
      },
      {
        "@context": "https://schema.org",
        "@type": "ItemList",
        name: `Party venues in ${def.areaLabel}`,
        itemListElement: vs.map((e, i) => ({ "@type": "ListItem", position: i + 1, url: `${SITE}/venues/${e.slug}/`, name: e.v.name })),
      },
    ];
    let html = head({ title, desc, path: def.path, jsonld, ga: { area: slugify(def.areaLabel) } }).replace("</style>", `\n${AREA_CSS}</style>`);
    html += `<main>
<nav class="muted" style="font-size:13px;margin-bottom:10px"><a href="/">Home</a> › <a href="${def.cityLanding}">${esc(def.cityName)}</a> › ${esc(def.areaLabel)}</nav>
<h1>${esc(def.h1)}</h1>
<p class="lead">Starting from ${c.from} per person</p>
<div class="intro">${intro.map((t) => `<p>${esc(t)}</p>`).join("\n")}</div>
<div class="cta"><a class="btn gold" href="${esc(waLink(waText))}">Book on WhatsApp ${WHATSAPP_LABEL}</a><a class="btn ghost" href="/venues/">See all venues</a></div>
<h2>Venues in ${esc(def.areaLabel)}</h2>
${vs
  .map((e) => {
    const appLink = e.v.venue_view_code ? `${SITE}/v/${e.v.venue_view_code}` : `${SITE}/`;
    return `<div class="card vc">
<h3><a href="/venues/${e.slug}/">${esc(e.v.name)}</a></h3>
<p class="sub">${esc([e.v.venue_type, e.v.area].filter(Boolean).join(" · "))}</p>
<p class="price"><span>from</span> ${inr(e.from)} <span>per person</span></p>
<p class="muted" style="font-size:14px">${plural(e.v.venue_packages.length, "package", "packages")}${e.v.guest_capacity ? `, space for up to ${esc(e.v.guest_capacity)} guests` : ""}</p>
<div class="cta"><a class="btn ghost" href="/venues/${e.slug}/">See packages and menu</a><a class="btn gold" href="${esc(appLink)}">Book in the PAXO app</a></div>
</div>`;
  })
  .join("\n")}
<h2>Packages and prices</h2>
<div class="tbl"><table class="pk ap">
<thead><tr><th>Venue</th><th>Package</th><th>Price / person</th><th>Alcohol</th><th>Min guests</th></tr></thead>
<tbody>
${rows
  .map(
    ({ e, p, price }) =>
      `<tr><td><a href="/venues/${e.slug}/">${esc(e.v.name)}</a></td><td><a href="/venues/${e.slug}/#pkg-${slugify(p.name)}">${esc(p.name)}</a></td><td class="pr">${inr(price)}</td><td>${p.includes_alcohol ? "Yes" : "No"}</td><td>${p.min_headcount ? esc(p.min_headcount) : "—"}</td></tr>`
  )
  .join("\n")}
</tbody></table></div>
<h2>How booking works on PAXO</h2>
<p class="muted">Pick a venue and a package, then message PAXO on WhatsApp at <a href="${esc(waLink(waText))}">${WHATSAPP_LABEL}</a> with your date, number of guests and the package you like, or send your request in the PAXO app. Bookings must be made at least 4 hours before the event. A deposit confirms your booking:</p>
<ul class="list">
<li>More than 72 hours before the event: a 20% deposit, which is refundable (see the <a href="/refund">refund policy</a>).</li>
<li>72 hours or less before the event: a 50% deposit, which is non-refundable.</li>
<li>The balance is paid at the venue, and you get an official receipt.</li>
</ul>
<h2>Frequently asked questions</h2>
<div class="faq">${faq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join("\n")}</div>
<h2>More party places</h2>
<ul class="chips"><li><a href="${def.cityLanding}">Party places in ${esc(def.cityName)}</a></li>${others.map((a) => `<li><a href="${a.def.path}">${esc(a.def.linkLabel)}</a></li>`).join("")}<li><a href="/venues/">All venues</a></li></ul>
</main>
`;
    return html + footer;
  };
  return { def, vs, title, desc, intro, faq, render, html: "" };
}

const ROBOTS = `# Search engines and AI search / assistant crawlers are welcome.
User-agent: *
Allow: /

User-agent: Googlebot
Allow: /

User-agent: Bingbot
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: GPTBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Claude-SearchBot
Allow: /

Sitemap: ${SITE}/sitemap.xml
`;

async function main() {
  let venues;
  try {
    venues = await fetchVenues();
  } catch (e) {
    console.warn(`make-venue-pages: could not load venues (${e.message}); keeping the existing public/venues pages.`);
    return;
  }
  if (!venues.length) {
    console.warn("make-venue-pages: no live venues returned; keeping the existing public/venues pages.");
    return;
  }

  const used = new Set();
  const entries = venues.map((v) => {
    let slug = slugify(`${v.name} ${v.city}`);
    if (used.has(slug)) slug = slugify(`${v.name} ${v.area} ${v.city}`);
    while (used.has(slug)) slug += "-2";
    used.add(slug);
    return { v, slug, from: Math.min(...v.venue_packages.map(effectivePrice)) };
  });

  // Rebuild public/venues from scratch so venues that went offline drop out.
  if (existsSync("public/venues")) rmSync("public/venues", { recursive: true, force: true });
  const capBySlug = Object.fromEntries(entries.map((e) => [e.slug, e.v.guest_capacity]));
  for (const e of entries) {
    mkdirSync(`public/venues/${e.slug}`, { recursive: true });
    writeFileSync(`public/venues/${e.slug}/index.html`, venuePage(e.v, e.slug, capBySlug));
  }
  writeFileSync("public/venues/index.html", indexPage(entries));
  // Area pages: only for areas with 2 or more live venues right now. The footer links come from this same list.
  const areaPages = AREA_PAGES.map((def) => buildAreaPage(def, entries)).filter(Boolean);
  for (const def of AREA_PAGES) if (!areaPages.some((a) => a.def === def)) rmSync(`public${def.path}`, { recursive: true, force: true });
  const areaLinks = areaPages.map((a) => [a.def.path, a.def.linkLabel]);
  footer = makeFooter(areaLinks);
  writeFileSync(
    "src/areaLinks.js",
    `// Generated by scripts/make-venue-pages.mjs on every build: the area pages that currently have 2 or more live venues ([path, link label]).
// Do not edit by hand. The footer (src/siteFooter.js) links to these, so a page that is not generated is never linked.
export const AREA_LINKS = [
${areaLinks.map(([h, l]) => `  [${JSON.stringify(h)}, ${JSON.stringify(l)}],
`).join("")}];
`
  );
  for (const def of LANDINGS) {
    mkdirSync(`public${def.path}`, { recursive: true });
    writeFileSync(`public${def.path}index.html`, landingPage(def, entries, areaPages));
  }
  const corporate = {};
  for (const [key, path, build] of [["noida", NOIDA_CORPORATE_PATH, corporatePageNoida], ["delhi", DELHI_CORPORATE_PATH, corporatePageDelhi], ["gurgaon", GURGAON_CORPORATE_PATH, corporatePageGurgaon]]) {
    const html = build(entries, areaPages);
    corporate[key] = Boolean(html);
    if (html) {
      mkdirSync(`public${path}`, { recursive: true });
      writeFileSync(`public${path}index.html`, html);
    } else rmSync(`public${path}`, { recursive: true, force: true });
  }
  mkdirSync(`public${GUIDE_PATH}`, { recursive: true });
  writeFileSync(`public${GUIDE_PATH}index.html`, guidePage());
  for (const a of areaPages) {
    mkdirSync(`public${a.def.path}`, { recursive: true });
    writeFileSync(`public${a.def.path}index.html`, a.render(areaPages));
  }
  console.log(`make-venue-pages: wrote ${areaPages.length} area pages: ${areaPages.map((a) => a.def.path).join(", ") || "none"}`);
  console.log(`make-venue-pages: wrote ${LANDINGS.length} landing pages`);
  writeFileSync("public/404.html", notFoundPage());
  writeFileSync("public/sitemap.xml", sitemap(entries, areaPages, corporate));
  writeFileSync("public/robots.txt", ROBOTS);
  console.log(`make-venue-pages: wrote ${entries.length} venue pages: ${readdirSync("public/venues").filter((f) => f !== "index.html").join(", ")}`);
}

await main();
