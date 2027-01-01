// Build guard: fails the build if any REAL route would answer 404.
// Runs after `vite build` and make-about. It mimics how Vercel answers a request for this site:
//   1. a redirect in vercel.json, 2. a file in dist (a folder with an index.html also answers /folder and /folder/),
//   3. a rewrite in vercel.json whose destination exists in dist, 4. otherwise 404 (dist/404.html).
// Real routes checked: every address in the sitemap, every internal link on every built page, the app's own routes
// (home, /about etc., /v/<code>, /invite/friend/<code>, with and without a trailing slash), the venue index, and the
// root files. It also checks that made-up addresses DO answer 404, and that 404.html exists.
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { AREA_LINKS } from "../src/areaLinks.js";
import { LANDING_LINKS, GUIDE_PATH, NOIDA_CORPORATE_PATH, DELHI_CORPORATE_PATH, GURGAON_CORPORATE_PATH, OFFICE_PAGE_PATH } from "../src/seoLinks.js";

const DIST = "dist";
const cfg = JSON.parse(readFileSync("vercel.json", "utf8"));

const toRegex = (source) => {
  // "/venues/:slug" -> /^\/venues\/([^/]+)$/ ; "/(.*)" -> /^\/(.*)$/ ; a trailing "/" in the source must match exactly
  const re = source
    .replace(/\(\.\*\)/g, "\u0001")
    .replace(/:[A-Za-z_]+\*/g, "\u0001")
    .replace(/:[A-Za-z_]+\+/g, "\u0003")
    .replace(/:[A-Za-z_]+/g, "\u0002")
    .replace(/[.+?^${}|[\]\\()]/g, "\\$&")
    .replace(/\u0001/g, "(.*)")
    .replace(/\u0003/g, "(.+)")
    .replace(/\u0002/g, "([^/]+)");
  return new RegExp("^" + re + "$");
};
const fill = (dest, m, source) => {
  const names = [...source.matchAll(/:([A-Za-z_]+)/g)].map((x) => x[1]);
  let out = dest;
  names.forEach((n, i) => (out = out.split(":" + n).join(m[i + 1] ?? "")));
  return out;
};

function fileExists(p) {
  const f = join(DIST, p);
  return existsSync(f) && statSync(f).isFile();
}
function dirIndexExists(p) {
  const d = join(DIST, p.replace(/\/+$/, ""));
  return existsSync(d) && statSync(d).isDirectory() && existsSync(join(d, "index.html"));
}

// returns { status: 200|301|404, via }
function resolve(path) {
  for (const r of cfg.redirects || []) {
    if (toRegex(r.source).test(path)) return { status: r.statusCode || 308, via: "redirect" };
  }
  if (path === "/" && fileExists("/index.html")) return { status: 200, via: "file" };
  if (path !== "/" && fileExists(path)) return { status: 200, via: "file" };
  if (path !== "/" && dirIndexExists(path)) return { status: 200, via: "folder index" };
  for (const r of cfg.rewrites || []) {
    const m = path.match(toRegex(r.source));
    if (m) {
      const dest = fill(r.destination, m, r.source);
      if (fileExists(dest)) return { status: 200, via: "rewrite " + r.source };
    }
  }
  return { status: 404, via: "none" };
}

const problems = [];
const real = new Set();
const add = (p) => {
  if (!p) return;
  try {
    p = decodeURI(p);
  } catch {
    /* keep as is */
  }
  real.add(p);
};

// 1. sitemap
const sm = readFileSync(join(DIST, "sitemap.xml"), "utf8");
for (const m of sm.matchAll(/<loc>https:\/\/www\.mypaxo\.in([^<]*)<\/loc>/g)) add(m[1] || "/");

// 2. every internal link on every built html page
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}
for (const f of walk(DIST).filter((x) => x.endsWith(".html") && !x.endsWith("404.html"))) {
  const html = readFileSync(f, "utf8");
  for (const m of html.matchAll(/href="((?:https:\/\/www\.mypaxo\.in)?\/[^"#?]*)/g)) {
    const h = m[1].replace("https://www.mypaxo.in", "");
    if (h.startsWith("//") || h.startsWith("/assets/") || h === "") continue;
    add(h || "/");
  }
}

// 3. the app's own routes and the root files
const TESTCODE = "AB12cd34";
["/", "/venues", "/venues/", "/about", "/about/", "/terms", "/terms/", "/privacy", "/privacy/", "/refund", "/refund/", "/contact", "/contact/",
 `/v/${TESTCODE}`, `/v/${TESTCODE}/`, `/invite/friend/${TESTCODE}`, `/invite/friend/${TESTCODE}/`,
 "/sitemap.xml", "/robots.txt", "/favicon.png", "/favicon-32.png", "/apple-touch-icon.png", "/og-image.png", "/paxo-icon.png",
 "/unlimited-food-and-drinks-packages-gurugram", "/unlimited-food-and-drinks-packages-gurugram/"].forEach(add);
for (const f of readdirSync(DIST)) if (/^google[0-9a-f]+\.html$/.test(f)) add("/" + f);

// 3b. area pages (src/areaLinks.js lists the ones this build generated): each must be a real, complete page, linked from the sitemap,
// the footer and its city landing page, and no stale area page may be left in dist.
const areaPaths = AREA_LINKS.map(([h]) => h);
areaPaths.forEach(add);
const CITY_LANDING_OF = (p) => (/-noida\/$/.test(p) ? "/unlimited-food-and-drinks-packages-noida/" : "/unlimited-food-and-drinks-packages-delhi/");
const read = (p) => (fileExists(p + "index.html") ? readFileSync(join(DIST, p, "index.html"), "utf8") : "");
const landingPaths = new Set(LANDING_LINKS.map(([h]) => h));
for (const d of readdirSync(DIST, { withFileTypes: true })) {
  const p = "/" + d.name + "/";
  if (d.isDirectory() && d.name.startsWith("unlimited-food-and-drinks-packages-") && !landingPaths.has(p) && !areaPaths.includes(p))
    problems.push("stale area page in dist (not in src/areaLinks.js): " + p);
}
const venuesIndex = read("/venues/");
for (const p of areaPaths) {
  const h = read(p);
  const main = (h.match(/<main>([\s\S]*?)<\/main>/) || [])[1] || "";
  const need = (ok, what) => ok || problems.push(`area page ${p}: ${what}`);
  need(h, "page file is missing");
  if (!h) continue;
  need(sm.includes(`<loc>https://www.mypaxo.in${p}</loc>`), "not in sitemap.xml");
  need(h.includes(`<link rel="canonical" href="https://www.mypaxo.in${p}" />`), "canonical tag missing or wrong");
  need(h.includes('property="og:title"') && h.includes('property="og:url"'), "Open Graph tags missing");
  need((h.match(/<h1>/g) || []).length === 1, "must have exactly one h1");
  for (const t of ["BreadcrumbList", "FAQPage", "ItemList"]) need(h.includes(`"@type":"${t}"`), `${t} JSON-LD missing`);
  need((h.match(/"@type":"Question"/g) || []).length === 4, "FAQ must have 4 questions");
  need((h.match(/<div class="card vc">/g) || []).length >= 2, "needs at least 2 venue cards");
  need(main.includes('href="/venues/"') && main.includes(`href="${CITY_LANDING_OF(p)}"`), "missing link to /venues/ or to the city landing page");
  need((main.match(/href="https:\/\/www\.mypaxo\.in\/v\/[A-Za-z0-9]+"/g) || []).length >= 2, "venue cards need a /v/<code> app link");
  need(main.includes("20% deposit") && main.includes("50% deposit") && main.includes("72 hours") && main.includes("at least 4 hours") && main.includes("balance is paid at the venue"), "deposit wording missing");
  need(!/\bOPC\b/.test(h), "must not mention OPC");
  need(!/% off|ends in|\boffer|discount/i.test(main), "no offer, discount or 'ends in' text allowed");
  need(read(CITY_LANDING_OF(p)).includes(`href="${p}"`), "city landing page does not link to it");
  need(venuesIndex.includes(`href="${p}"`), "shared footer (seen on /venues/) does not link to it");
  need(areaPaths.filter((o) => o !== p && CITY_LANDING_OF(o) === CITY_LANDING_OF(p)).every((o) => main.includes(`href="${o}"`)), "missing link to the other area page in the same city");
}

for (const p of [...real].sort()) {
  const r = resolve(p);
  if (r.status === 404) problems.push(`REAL route would 404: ${p}`);
}

// 3c. the package guide: a real page, in the sitemap, linked from the three city pages and the shared footer, with parseable JSON-LD.
{
  const h = read(GUIDE_PATH);
  const need = (ok, what) => ok || problems.push(`guide page ${GUIDE_PATH}: ${what}`);
  need(h, "page file is missing");
  if (h) {
    add(GUIDE_PATH);
    need(sm.includes(`<loc>https://www.mypaxo.in${GUIDE_PATH}</loc>`), "not in sitemap.xml");
    need(h.includes(`<link rel="canonical" href="https://www.mypaxo.in${GUIDE_PATH}" />`), "canonical tag missing or wrong");
    need((h.match(/<h1>/g) || []).length === 1, "must have exactly one h1");
    const blocks = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    need(blocks.length === 2, "needs exactly 2 JSON-LD blocks (BreadcrumbList, FAQPage)");
    for (const b of blocks) { try { JSON.parse(b); } catch { problems.push(`guide page ${GUIDE_PATH}: JSON-LD does not parse`); } }
    need((h.match(/"@type":"Question"/g) || []).length === 7, "FAQ must have 7 questions");
    // the visible breadcrumb must match the BreadcrumbList JSON-LD: Home > the page's own title (2 items)
    const crumb = ((h.match(/<nav class="muted"[^>]*>([\s\S]*?)<\/nav>/) || [])[1] || "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim();
    const ld = blocks.map((b) => { try { return JSON.parse(b); } catch { return null; } }).find((j) => j && j["@type"] === "BreadcrumbList");
    need(ld && ld.itemListElement.length === 2 && crumb === `Home › ${ld.itemListElement[1].name}`, `visible breadcrumb "${crumb}" does not match the BreadcrumbList JSON-LD`);
    need(!/banquet/i.test(h), "must not contain the word banquet");
    for (const c of LANDING_LINKS.slice(0, 3).map(([x]) => x)) need(read(c).includes(`href="${GUIDE_PATH}"`), `city page ${c} does not link to it`);
    need(venuesIndex.includes(`href="${GUIDE_PATH}"`), "shared footer (seen on /venues/) does not link to it");
  }
}

// 3d. Corporate city pages (Noida, Delhi): a real page, in the sitemap, with valid schema, linked from the city page, the Delhi NCR corporate
// page and each other, showing no venue count (only the "Packages (N)" heading may show a count), no "banquet", and no venue of another city.
for (const cfg of [
  { name: "Noida", p: NOIDA_CORPORATE_PATH, city: "/unlimited-food-and-drinks-packages-noida/", others: [DELHI_CORPORATE_PATH, GURGAON_CORPORATE_PATH], notCity: ["delhi", "gurugram", "gurgaon"], banned: [] },
  { name: "Delhi", p: DELHI_CORPORATE_PATH, city: "/unlimited-food-and-drinks-packages-delhi/", others: [NOIDA_CORPORATE_PATH, GURGAON_CORPORATE_PATH], notCity: ["noida", "gurugram", "gurgaon"], banned: [[/three hours/i, 'the text "three hours"'], [/20 or more/i, 'the text "20 or more"']] },
  { name: "Gurgaon", p: GURGAON_CORPORATE_PATH, city: "/unlimited-food-and-drinks-packages-gurgaon/", others: [NOIDA_CORPORATE_PATH, DELHI_CORPORATE_PATH], notCity: ["delhi", "noida"], banned: [[/three hours/i, 'the text "three hours"'], [/20 or more/i, 'the text "20 or more"']] },
]) {
  const { p } = cfg;
  const h = read(p);
  const need = (ok, what) => ok || problems.push(`${cfg.name} corporate page ${p}: ${what}`);
  need(h, "page file is missing");
  if (!h) continue;
  add(p);
  const main = (h.match(/<main>([\s\S]*?)<\/main>/) || [])[1] || "";
  need(sm.includes(`<loc>https://www.mypaxo.in${p}</loc>`), "not in sitemap.xml");
  need(h.includes(`<link rel="canonical" href="https://www.mypaxo.in${p}" />`), "canonical tag missing or wrong");
  need(h.includes('<meta name="robots" content="index, follow, max-image-preview:large" />'), "robots meta missing or wrong");
  need((h.match(/<h1>/g) || []).length === 1, "must have exactly one h1");
  const blocks = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  need(blocks.length === 2, "needs exactly 2 JSON-LD blocks (BreadcrumbList, FAQPage)");
  for (const b of blocks) { try { JSON.parse(b); } catch { problems.push(`${cfg.name} corporate page ${p}: JSON-LD does not parse`); } }
  need((h.match(/"@type":"Question"/g) || []).length === 6, "FAQ must have 6 questions");
  need((h.match(/"@type":"ListItem"/g) || []).length === 2, "breadcrumb must have 2 items");
  need(/<h2>Packages \(\d+\)<\/h2>/.test(main), 'missing the "Packages (N)" heading');
  need(!/banquet/i.test(h), "must not contain the word banquet");
  for (const [re, what] of cfg.banned) need(!re.test(main.replace(/<[^>]+>/g, " ")), `must not contain ${what}`);
  need(!/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(live\s+|noida\s+|delhi\s+)?(venues?|restaurants?|clubs?|bars?|lounges?|cafes?|breweries|brewery|microbreweries|microbrewery)\b/i.test(main.replace(/<table[\s\S]*?<\/table>/g, " ").replace(/<[^>]+>/g, " ")), "must not show a count of venues (table excluded: its cells run together)");
  for (const c of cfg.notCity) need(!new RegExp(`/venues/[a-z0-9-]*-${c}/`).test(main), `links to a ${c} venue`);
  for (const l of [cfg.city, ...cfg.others, OFFICE_PAGE_PATH, "/unlimited-drinks-packages-delhi-ncr/", "/non-alcoholic-party-packages-delhi-ncr/", GUIDE_PATH, "/refund", "/venues/"]) need(main.includes(`href="${l}"`), `missing link to ${l}`);
  for (const c of [cfg.city, OFFICE_PAGE_PATH, ...cfg.others]) need(read(c).includes(`href="${p}"`), `${c} does not link to it`);
}

// 4. things that must be 404
for (const p of ["/abc123", "/venues/not-a-real-venue", "/venues/not-a-real-venue/", "/nope.png", "/assets/nope.js", "/v", "/v/", "/invite/friend/", "/invite/partner/x", "/about/extra", "/unlimited-food-and-drinks-packages-nowhere/", "/unlimited-food-and-drinks-packages-connaught-place/extra"]) {
  const r = resolve(p);
  if (r.status !== 404) problems.push(`made-up address should 404 but answers ${r.status} (${r.via}): ${p}`);
}
if (!fileExists("/404.html")) problems.push("dist/404.html is missing");

if (problems.length) {
  console.error("check-routes: FAILED\n  " + problems.join("\n  "));
  process.exit(1);
}
// 5. Title and description length (warning only: a long one is cut off in search results but never blocks a deploy).
{
  const long = [];
  for (const m of sm.matchAll(/<loc>https:\/\/www\.mypaxo\.in([^<]*)<\/loc>/g)) {
    const path = m[1] || "/";
    const file = path.endsWith("/") ? join(DIST, path, "index.html") : join(DIST, path + ".html");
    const alt = join(DIST, path, "index.html");
    const f = existsSync(file) ? file : existsSync(alt) ? alt : null;
    if (!f) continue;
    const h = readFileSync(f, "utf8");
    const t = ((h.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "").replace(/&amp;/g, "&").trim();
    const d = ((h.match(/<meta\s+name="description"\s+content="([\s\S]*?)"/) || [])[1] || "").replace(/&amp;/g, "&").trim();
    if (t.length > 62) long.push(`title ${t.length}: ${path}`);
    if (d.length > 160) long.push(`description ${d.length}: ${path}`);
  }
  if (long.length) console.warn("check-routes: WARNING, cut off in search results:\n  " + long.join("\n  "));
}

console.log(`check-routes: OK. ${real.size} real routes all resolve; ${areaPaths.length} area pages checked; made-up addresses 404; 404.html present.`);
