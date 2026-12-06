// Build guard: fails the build if any REAL route would answer 404.
// Runs after `vite build` and make-about. It mimics how Vercel answers a request for this site:
//   1. a redirect in vercel.json, 2. a file in dist (a folder with an index.html also answers /folder and /folder/),
//   3. a rewrite in vercel.json whose destination exists in dist, 4. otherwise 404 (dist/404.html).
// Real routes checked: every address in the sitemap, every internal link on every built page, the app's own routes
// (home, /about etc., /v/<code>, /invite/friend/<code>, with and without a trailing slash), the venue index, and the
// root files. It also checks that made-up addresses DO answer 404, and that 404.html exists.
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { join } from "node:path";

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

for (const p of [...real].sort()) {
  const r = resolve(p);
  if (r.status === 404) problems.push(`REAL route would 404: ${p}`);
}

// 4. things that must be 404
for (const p of ["/abc123", "/venues/not-a-real-venue", "/venues/not-a-real-venue/", "/nope.png", "/assets/nope.js", "/v", "/v/", "/invite/friend/", "/invite/partner/x", "/about/extra"]) {
  const r = resolve(p);
  if (r.status !== 404) problems.push(`made-up address should 404 but answers ${r.status} (${r.via}): ${p}`);
}
if (!fileExists("/404.html")) problems.push("dist/404.html is missing");

if (problems.length) {
  console.error("check-routes: FAILED\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log(`check-routes: OK. ${real.size} real routes all resolve; made-up addresses 404; 404.html present.`);
