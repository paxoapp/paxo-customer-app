// Static SEO landing pages written by scripts/make-venue-pages.mjs ([path, link label]).
// Shared by the generator, the static About/legal pages (scripts/make-about.mjs) and the app footer.
export const LANDING_LINKS = [
  ["/unlimited-food-and-drinks-packages-delhi/", "Party places in Delhi"],
  ["/unlimited-food-and-drinks-packages-gurgaon/", "Party places in Gurgaon"],
  ["/unlimited-food-and-drinks-packages-noida/", "Party places in Noida"],
  ["/unlimited-drinks-packages-delhi-ncr/", "Unlimited drinks packages"],
  ["/premium-liquor-packages-delhi-ncr/", "Premium liquor packages"],
  ["/non-alcoholic-party-packages-delhi-ncr/", "Non-alcoholic party packages"],
  ["/birthday-party-packages-delhi-ncr/", "Birthday party places"],
  ["/office-party-packages-delhi-ncr/", "Corporate party venues"],
];

// Guide pages (not search landing pages, so they stay out of LANDING_LINKS): [path, link label].
// The guide is in the shared footer and in the "Related searches" block on the three city pages.
export const GUIDE_PATH = "/unlimited-food-and-drinks-package-guide/";
export const GUIDE_LINK_LABEL = "What does an unlimited package include?";

// Corporate party page for Noida (built from the live Noida venues). Linked from the "Related searches" block on the Noida city page
// and on the Delhi NCR corporate page.
export const NOIDA_CORPORATE_PATH = "/corporate-party-places-noida/";
export const NOIDA_CORPORATE_LABEL = "Corporate party places in Noida";
