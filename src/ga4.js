// Google Analytics 4 for the customer site (www.mypaxo.in), in ONE place.
// ga4HeadHtml() returns the <script> tags that go in <head> of:
//   - index.html (the React app, and every page scripts/make-about.mjs derives from it): injected by the Vite plugin in vite.config.js
//   - every page scripts/make-venue-pages.mjs writes (landing, area, venue, venue index, 404): inserted by its head()
// It is a plain, Node-safe module (no JSX, no browser APIs at import time) so both build steps and the app can import it.
//
// What the snippet does:
//   - loads gtag.js with `async` (never blocks rendering; it adds no elements, so no layout shift)
//   - sends the first page_view with the path only: no query string and no #fragment (those can carry sign-in tokens and order ids),
//     and the personal share codes in /v/<code> and /invite/friend/<code> are replaced by ":code"
//   - sends a whatsapp_click event (link_location, page_path, venue_slug, area, transport_type: beacon) when any link to
//     wa.me / whatsapp.com is clicked. One delegated listener, so links added later are covered automatically.
//   - window.paxoGaPageView(screen): the React app calls it when its screen changes (it is a single-page app)
// No phone number, name, e-mail, message text or booking detail is ever put in an event.

export const GA_ID = (typeof process !== "undefined" && process.env && process.env.GA_MEASUREMENT_ID) || "G-8SDC19MFNN";

const slugify = (s) =>
  String(s)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

// Same slug the static venue page uses (/venues/<slug>/): name + city.
export const venueSlug = (v) => (v && v.name ? slugify(`${v.name} ${v.city || ""}`) : "");

// ctx: { venue_slug?, area? } for pages that are about one venue or one area.
export function ga4HeadHtml(ctx = {}, id = GA_ID) {
  const page = JSON.stringify({ venue_slug: ctx.venue_slug || "", area: ctx.area || "" }).replace(/</g, "\\u003c");
  return `<script async src="https://www.googletagmanager.com/gtag/js?id=${id}"></script>
<script>
(function () {
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.paxoGa = ${page};
  function cleanPath() {
    var p = location.pathname;
    if (p.indexOf("/invite/") === 0) return "/invite/friend/:code";
    if (p.indexOf("/v/") === 0) return "/v/:code";
    return p;
  }
  gtag("js", new Date());
  gtag("config", "${id}", { page_location: location.origin + cleanPath(), page_path: cleanPath() });
  window.paxoGaPageView = function (screen) {
    gtag("event", "page_view", { page_location: location.origin + cleanPath(), page_path: cleanPath(), page_title: document.title, app_screen: screen || "" });
  };
  function section(a) {
    var n = a.closest("main"), t = "";
    if (!n) return "";
    while (a.parentElement && a.parentElement !== n) a = a.parentElement;
    for (a = a.previousElementSibling; a; a = a.previousElementSibling) {
      if (a.tagName === "H2") { t = a.textContent || ""; break; }
    }
    return t.toLowerCase();
  }
  function where(a) {
    var d = a.getAttribute("data-ga-location");
    if (d) return d;
    if (a.closest("footer")) return "footer";
    if (a.closest("header")) return "header";
    if (a.closest(".faq")) return "faq";
    if (a.closest("article")) return "package";
    if (a.closest(".vc")) return "venue_card";
    if (a.closest(".cta")) return "hero";
    if (cleanPath().indexOf("/contact") === 0) return "contact_page";
    var s = section(a);
    if (s.indexOf("how to book") === 0 || s.indexOf("how booking works") === 0) return "how_to_book";
    return "content";
  }
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    var h = a.hostname || "";
    if (!(h === "wa.me" || h === "whatsapp.com" || h.slice(-13) === ".whatsapp.com" || a.protocol === "whatsapp:")) return;
    var g = window.paxoGa || {};
    gtag("event", "whatsapp_click", { link_location: where(a), page_path: cleanPath(), venue_slug: g.venue_slug || "", area: g.area || "", transport_type: "beacon" });
  }, true);
})();
</script>`;
}
