// The words on the home page below the venue list. ONE source for three places, so they can never disagree:
//   1. the visible section in the app (src/HomeSeoSection.jsx),
//   2. the crawlable block that non-JS crawlers read (injected into index.html at build time by vite.config.js),
//   3. the FAQPage JSON-LD in the home page's <head> (same plugin; the answers are these exact strings).
// The deposit wording below is the same sentence the generated landing pages use in their "How to book" section and FAQ
// (scripts/make-venue-pages.mjs). If that wording ever changes there, change it here too.

export const HOME_HOW_TITLE = "How PAXO works";

export const HOME_HOW_STEPS = [
  {
    title: "Pick a venue and package.",
    text: "Compare unlimited food and drinks packages by price per person, menu and liquor brands.",
  },
  {
    title: "Send one request.",
    text: "Share your date, time and group size once, and PAXO sends it to the venue.",
  },
  {
    title: "Confirm and celebrate.",
    text: "A deposit confirms your booking: 20% when your event is more than 72 hours (3 days) away, and 50% when it is 72 hours or less away. The balance is paid at the venue, and you get an official receipt.",
  },
];

export const HOME_CITIES_TITLE = "Unlimited food and drinks packages in Delhi, Gurugram and Noida";
export const HOME_CITIES_TEXT =
  "PAXO lists restaurants, bars and clubs across Delhi NCR that offer unlimited food and drinks party packages. Choose your city:";
export const HOME_CITY_LINKS = [
  { label: "Delhi", href: "/unlimited-food-and-drinks-packages-delhi/" },
  { label: "Gurugram", href: "/unlimited-food-and-drinks-packages-gurgaon/" },
  { label: "Noida", href: "/unlimited-food-and-drinks-packages-noida/" },
];

export const HOME_PACKAGES_TITLE = "Packages for every plan";
export const HOME_PACKAGE_LINKS = [
  {
    label: "Unlimited drinks packages",
    href: "/unlimited-drinks-packages-delhi-ncr/",
    text: "pay one price per person and enjoy drinks for the whole booking.",
  },
  {
    label: "Premium liquor packages",
    href: "/premium-liquor-packages-delhi-ncr/",
    text: "premium brands for a bigger night out.",
  },
  {
    label: "Non-alcoholic party packages",
    href: "/non-alcoholic-party-packages-delhi-ncr/",
    text: "unlimited food and soft drinks for every guest.",
  },
  {
    label: "Birthday party packages",
    href: "/birthday-party-packages-delhi-ncr/",
    text: "food and drinks for the birthday group, at one price per person.",
  },
  {
    label: "Office party packages",
    href: "/office-party-packages-delhi-ncr/",
    text: "team parties with one clear price per person.",
  },
];

export const HOME_FAQ_TITLE = "Frequently asked questions";
export const HOME_FAQ = [
  {
    q: "What is an unlimited food and drinks package?",
    a: "A fixed price per person that covers food and drinks for a set time at the venue. The menu, brands, minimum number of guests and timing differ by venue, and each package page lists them.",
  },
  {
    q: "How much does a package cost?",
    a: "Prices are per person and vary by venue and package. Each package shows its price and whether GST is included or extra.",
  },
  {
    q: "How do I book?",
    a: "Choose a package, send one request with your date, time and group size, and the venue confirms it. A deposit confirms your booking: 20% when your event is more than 72 hours (3 days) away, and 50% when it is 72 hours or less away. The balance is paid at the venue.",
  },
  {
    q: "Which cities does PAXO cover?",
    a: "Delhi, Gurugram and Noida today, with more cities coming.",
  },
];

// ---- crawlable (non-JS) versions ----

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Inline-styled like the existing crawlable h1 block in index.html (dark page, amber links, readable body text).
export function homeSeoBlockHtml() {
  const h2 = 'style="font-size:22px;margin:32px 0 12px"';
  const p = 'style="font-size:16px;line-height:1.6;color:#c9bdb4;margin:0 0 12px"';
  const a = 'style="color:#f5a524"';
  return [
    `<h2 ${h2}>${esc(HOME_HOW_TITLE)}</h2>`,
    `<ol style="font-size:16px;line-height:1.6;color:#c9bdb4;padding-left:22px;margin:0 0 12px">${HOME_HOW_STEPS.map(
      (s) => `<li style="margin:0 0 8px"><strong style="color:#f5efe9">${esc(s.title)}</strong> ${esc(s.text)}</li>`
    ).join("")}</ol>`,
    `<h2 ${h2}>${esc(HOME_CITIES_TITLE)}</h2>`,
    `<p ${p}>${esc(HOME_CITIES_TEXT)}</p>`,
    `<p ${p}>${HOME_CITY_LINKS.map((c) => `<a href="${c.href}" ${a}>${esc(c.label)}</a>`).join(" · ")}</p>`,
    `<h2 ${h2}>${esc(HOME_PACKAGES_TITLE)}</h2>`,
    `<ul style="font-size:16px;line-height:1.6;color:#c9bdb4;padding-left:22px;margin:0 0 12px">${HOME_PACKAGE_LINKS.map(
      (l) => `<li style="margin:0 0 8px"><a href="${l.href}" ${a}>${esc(l.label)}</a>: ${esc(l.text)}</li>`
    ).join("")}</ul>`,
    `<h2 ${h2}>${esc(HOME_FAQ_TITLE)}</h2>`,
    HOME_FAQ.map(
      (f) =>
        `<h3 style="font-size:17px;margin:18px 0 6px">${esc(f.q)}</h3><p ${p}>${esc(f.a)}</p>`
    ).join(""),
  ].join("");
}

// FAQPage structured data: exactly the visible questions and answers.
export function homeFaqJsonLd() {
  return JSON.stringify(
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: HOME_FAQ.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
    null,
    2
  );
}
