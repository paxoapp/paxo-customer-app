import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { MapPin, CalendarCheck, User, Ticket, Sparkles, IndianRupee, Wine, CheckCircle2, ScrollText, Check } from "lucide-react";
import {
  packageTaxView,
  computeBookingTax,
  effectiveAlcoholPercent,
  formatPercent,
  formatRupees,
  round2,
} from "./tax";
import {
  PolicySummary, PayNote, CancelQuoteBox, policyKind, RESPONSE_WINDOW_LABEL, money2,
  AlcoholNotice, ALCOHOL_NOTICE, StatusNotice, editNotice, lockMessage, saveErr,
  disclosureOkText, addonOkText, CANCEL_PENDING_OK, feedbackOkText, menuSavedText,
} from "./policy";
import { ABOUT_TITLE, ABOUT_PAGE_TITLE, ABOUT_DESCRIPTION, ABOUT_LEAD, ABOUT_PARAGRAPHS } from "./aboutCopy";
import { LEGAL_PAGES, REFUND_TIMELINE } from "./legalCopy.js";
import { LegalPage, LegalLinks } from "./legalPages.jsx";
import { SOCIAL_LINKS, FOOTER_GROUPS } from "./siteFooter.js";
import { venueSlug } from "./ga4.js";
import { openPhotoViewer } from "./photoViewer";
import { whatsappContext, WhatsAppFloat, WhatsAppRow, WhatsAppFooterLink, NegotiateButton } from "./whatsapp";
import { normalizeIndianMobile, MOBILE_ERROR } from "./phone.js";
import { PartiesScreen, PartyDetailScreen, PartyBookingsSection, confirmPartyCashfree } from "./parties";
import { useOfferFeed, applyOffer, venueBestOffer, isOfferRefusal, OFFER_ENDED_NOTICE } from "./offers";
import { OfferTag, OfferNote } from "./offerUi";
import { THEME_OPTIONS, getThemePref, setThemePref } from "./theme";
import HomeSeoSection from "./HomeSeoSection";
import HeaderLogo from "./HeaderLogo";
import { openVenueWithMotion } from "./openVenueWithMotion";
import { HomeHero, HomeStats, HowBookingBand, HomeClosing, Eyebrow, scrollToVenues } from "./HomeCream";

// "Find us elsewhere" — understated icon links, not a CTA. Colour is set by
// the caller via `linkClass` so each surface keeps its own theme.
function SocialLinks({ className = "", linkClass = "" }) {
  return (
    <div className={`flex items-center gap-4 ${className}`}>
      {SOCIAL_LINKS.map((s) => (
        <a
          key={s.label}
          href={s.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={s.label}
          className={`transition-colors ${linkClass}`}
        >
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="w-4 h-4">
            <path d={s.d} />
          </svg>
        </a>
      ))}
    </div>
  );
}

const SUPABASE_URL = "https://cjjksssylejwxwbalury.supabase.co";
const ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNqamtzc3N5bGVqd3h3YmFsdXJ5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg0OTQ4MzEsImV4cCI6MjEwNDA3MDgzMX0.H2PkT7nkoXFDc2vBOM2lRNlih0xDUZyk9Sft1MqRzTI";
const SESSION_STORAGE_KEY = "paxo_session";

// The columns and joins a venue needs everywhere in the app. Used by the venue list and by the single-venue lookup for /v/<code> links.
const VENUE_SELECT =
  "*,venue_images(id,image_url),venue_packages(*,menu_quota_rules(*),package_item_pool(menu_item_id)),menu_categories(id,kind,name,menu_items(id,name,is_available)),venue_addons(id,name,description,is_active),booking_feedback(rating)";

async function sb(path, { method = "GET", body, token, prefer } = {}) {
  const headers = {
    apikey: ANON_KEY,
    Authorization: `Bearer ${token || ANON_KEY}`,
    "Content-Type": "application/json",
  };
  if (prefer) headers["Prefer"] = prefer;
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const message = data?.message || data?.msg || data?.error_description || "Something went wrong";
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Packages with a limited-time offer running right now (database clock). Works for visitors and signed-in users.
const fetchOfferRows = () => sb("/rest/v1/rpc/get_active_venue_offers", { method: "POST", body: {} });

// Retry a read that failed for a temporary reason: network error, timeout (408), rate limit (429) or a server error
// (5xx — e.g. Postgres "canceling statement due to statement timeout" during a brief database slowdown).
// Client errors (400/401/403/404) are not retried. Only for idempotent GETs.
async function withRetry(fn, delaysMs = [1000, 2500]) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const s = e?.status;
      const temporary = !s || s === 408 || s === 429 || s >= 500;
      if (!temporary || attempt >= delaysMs.length) throw e;
      await new Promise((r) => setTimeout(r, delaysMs[attempt]));
    }
  }
}

const AVATARS_BUCKET = "avatars";

// Upload a File to the public avatars bucket, shared with the partner app.
// The storage RLS policy requires the first path segment to be the
// uploader's own auth.uid(), so this always uses the signed-in user's id.
// Returns the object's public URL directly (no signing needed -- the
// bucket is public).
async function uploadAvatar(token, userId, file) {
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
  const objectPath = `${userId}/avatar-${Date.now()}.${ext}`;
  const res = await fetch(
    `${SUPABASE_URL}/storage/v1/object/${AVATARS_BUCKET}/${encodeURIComponent(objectPath).replace(/%2F/g, "/")}`,
    {
      method: "POST",
      headers: {
        apikey: ANON_KEY,
        Authorization: `Bearer ${token}`,
        "Content-Type": file.type || "application/octet-stream",
        "x-upsert": "true",
      },
      body: file,
    }
  );
  if (!res.ok) {
    const t = await res.text();
    throw new Error(JSON.parse(t || "{}")?.message || "Upload failed");
  }
  return `${SUPABASE_URL}/storage/v1/object/public/${AVATARS_BUCKET}/${objectPath}`;
}

// Call a Supabase Edge Function with the user's session JWT.
async function callFn(slug, token, body) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/${slug}`, {
    method: "POST",
    headers: {
      apikey: ANON_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = await res.text().then((t) => (t ? JSON.parse(t) : {}));
  if (!res.ok) {
    const err = new Error(data.error || data.details || "Something went wrong");
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

// Which payment gateway is switched on (a setting in the database; Razorpay unless it says otherwise).
// Any failure (offline, setting not there yet) means Razorpay, so a problem here can never block the existing flow.
async function getPaymentProvider() {
  try {
    const r = await sb("/rest/v1/rpc/get_payment_provider", { method: "POST", body: {} });
    if (r && r.provider === "cashfree") return { provider: "cashfree", mode: r.mode === "production" ? "production" : "sandbox" };
  } catch (_e) { /* fall through */ }
  return { provider: "razorpay", mode: null };
}

// Cashfree's checkout script is loaded only when a customer actually pays with Cashfree.
function loadCashfreeSdk() {
  if (window.Cashfree) return Promise.resolve(window.Cashfree);
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = "https://sdk.cashfree.com/js/v3/cashfree.js";
    el.async = true;
    el.onload = () => (window.Cashfree ? resolve(window.Cashfree) : reject(new Error("Payment library didn't load — please refresh and try again.")));
    el.onerror = () => reject(new Error("Payment library didn't load — please refresh and try again."));
    document.head.appendChild(el);
  });
}

function TestModeNote() {
  return (
    <p className="mt-2 text-xs font-semibold text-amber border border-amber/40 bg-amber/10 rounded-lg px-2.5 py-1.5" data-testid="payment-test-mode">
      Test mode — payments here are not real. No money is charged.
    </p>
  );
}

// Same style as the partner app's own response-window countdown.
function minutesLeft(deadline) {
  if (!deadline) return null;
  return Math.round((new Date(deadline).getTime() - Date.now()) / 60000);
}

function formatCountdown(totalMinutes) {
  if (totalMinutes === null || totalMinutes <= 0) return null; // caller handles the "window passed" case
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins} min`;
}

// Ticks every second on its own (not the app-wide 30s re-render), so this one
// visibly counts down instead of appearing frozen for up to a minute at a time.
function secondsLeft(deadline) {
  if (!deadline) return null;
  return Math.round((new Date(deadline).getTime() - Date.now()) / 1000);
}

function formatCountdownSeconds(totalSeconds) {
  if (totalSeconds === null || totalSeconds <= 0) return null;
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function PartnerResponseCountdown({ deadline, remainingSeconds }) {
  const [secs, setSecs] = useState(() => secondsLeft(deadline));
  useEffect(() => {
    if (!deadline) return undefined;
    setSecs(secondsLeft(deadline));
    const id = setInterval(() => setSecs(secondsLeft(deadline)), 1000);
    return () => clearInterval(id);
  }, [deadline]);
  // No deadline yet, but a window is still owed once the venue is next
  // accepting requests -- the venue is currently Paused / outside its Auto
  // Set hours. The clock hasn't been cancelled, just held.
  if (!deadline && remainingSeconds != null) {
    return (
      <p className="text-xs mt-1 text-amber font-medium">
        Your request is locked in! The venue will pick it up the moment they're back online — we'll notify
        you the second they respond.
      </p>
    );
  }
  if (secs === null) return null;
  return (
    <p className={`text-xs mt-1 ${secs < 1800 ? "text-red-300 font-medium" : "text-haze"}`}>
      {secs > 0
        ? `Venue has ${formatCountdownSeconds(secs)} left to respond`
        : "Response window passed — this request will be auto-cancelled"}
    </p>
  );
}

const inr = (n) =>
  n.toLocaleString("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

// Google Maps directions link for a venue. Prefers stored coordinates (exact);
// falls back to the address/area/city text when coordinates aren't set yet.
// Google Maps handles the customer's current location and the real distance
// itself once they open it — we don't need to ask for location permission here.
const directionsUrl = (v) => {
  const destination =
    v.latitude != null && v.longitude != null
      ? `${v.latitude},${v.longitude}`
      : [v.address, v.area, v.city].filter(Boolean).join(", ");
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
};

// The actual per-head price a customer pays, after any partner-set offer.
// This mirrors the server-side compute_booking_total() trigger exactly, so
// what's shown here always matches what the booking total ends up being.
const effectivePricePerHead = (pkg) => {
  const price = Number(pkg?.price_per_head || 0);
  const pct = Number(pkg?.discount_percent || 0);
  return pct > 0 ? Math.round(price * (1 - pct / 100) * 100) / 100 : price;
};

// Admin-only promotion (no price/payout effect — see gst_mode-style fields
// above for the pricing kind of flag). A package stays "featured" until an
// admin turns it off, or until featured_until passes — checked client-side
// since there's no cron clearing it server-side.
const isPackageFeatured = (pkg) =>
  !!pkg?.is_featured && (!pkg.featured_until || new Date(pkg.featured_until).getTime() > Date.now());

// Tax rates (food GST / alcohol VAT per city) from the `tax_rates` table, loaded
// once and shared. `null` while loading (or if the load failed): packages that
// need a rate then show "+ applicable taxes" rather than a guessed figure.
let taxRatesCache = null;
let taxRatesPromise = null;
function useTaxRates() {
  const [rates, setRates] = useState(taxRatesCache);
  useEffect(() => {
    if (taxRatesCache) return;
    let live = true;
    taxRatesPromise =
      taxRatesPromise ||
      sb("/rest/v1/tax_rates?select=*").then((r) => {
        taxRatesCache = r || [];
        return taxRatesCache;
      });
    taxRatesPromise.then((r) => live && setRates(r)).catch(() => {
      taxRatesPromise = null;
    });
    return () => {
      live = false;
    };
  }, []);
  return rates;
}

// "+ taxes" / "+ applicable taxes" to sit right after a per-person price.
function TaxSuffix({ pkg, city }) {
  const rates = useTaxRates();
  const view = packageTaxView(pkg, rates, city);
  if (view.kind === "extra") return <> + taxes</>;
  if (view.kind === "applicable") return <> + applicable taxes</>;
  return null;
}

// Small note under a package price: "All taxes included", the "Tax breakdown"
// link, or "+ applicable taxes". non_gst / pending_verification are unchanged.
function PriceNote({ pkg, city, className = "text-xs text-haze/80" }) {
  const rates = useTaxRates();
  const [open, setOpen] = useState(false);
  if (!effectivePricePerHead(pkg)) return null;
  const view = packageTaxView(pkg, rates, city);
  if (view.kind === "included") return <p className={className}>All taxes included</p>;
  if (view.kind === "applicable") return null; // the price line already says "+ applicable taxes"
  if (view.kind === "extra") {
    return (
      <>
        <p className={className}>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="underline underline-offset-2 hover:text-ink"
          >
            Tax breakdown
          </button>
        </p>
        {open && <TaxBreakdownModal pkg={pkg} view={view} onClose={() => setOpen(false)} />}
      </>
    );
  }
  if (pkg?.gst_mode === "non_gst") return <p className={className}>No GST applies to this package.</p>;
  if (pkg?.gst_mode === "pending_verification") {
    return (
      <p className={className}>
        GST status for this package is being verified — the price shown is what you pay.
      </p>
    );
  }
  return null;
}

// Per-person tax breakdown for a "taxes extra" package whose tax is known.
function TaxBreakdownModal({ pkg, view, onClose }) {
  const { rate, t, hasAlcohol } = view;
  const vatPct = Number(rate.alcohol_vat_percent);
  const surchargePct = Number(rate.alcohol_surcharge_percent);
  const Line = ({ k, v, strong }) => (
    <div className={`flex justify-between gap-4 py-2 border-b border-white/10 text-sm ${strong ? "font-semibold text-ink" : "text-haze"}`}>
      <span>{k}</span>
      <span className={strong ? "text-amber" : "text-ink"}>{v}</span>
    </div>
  );
  return (
    <Modal title="Tax breakdown" onClose={onClose}>
      <p className="text-xs text-haze mb-2">Per person · {pkg.name}</p>
      <Line k={pkg.discount_percent > 0 ? "Package price (after discount)" : "Package price"} v={formatRupees(t.effectivePrice)} />
      {t.foodBase > 0 && (
        <Line k={`GST on food (${formatPercent(rate.food_gst_percent)}%)`} v={formatRupees(t.foodGst)} />
      )}
      {hasAlcohol && vatPct > 0 && (
        <Line
          k={
            surchargePct > 0
              ? `Alcohol VAT ${formatPercent(effectiveAlcoholPercent(rate))}% (${formatPercent(vatPct)}% + ${formatPercent(surchargePct)}% surcharge)`
              : `Alcohol VAT ${formatPercent(vatPct)}%`
          }
          v={formatRupees(t.alcoholVat + t.alcoholSurcharge)}
        />
      )}
      <Line k="Total per person" v={formatRupees(t.totalPerHead)} strong />
      <p className="text-xs text-haze/80 mt-3">The venue's final bill is the tax invoice.</p>
    </Modal>
  );
}

// Booking summary before the deposit: package, taxes (taxes-extra packages only),
// total, what to pay now and what's left for the venue. Matches the amounts the
// database stores on the booking (see computeBookingTax in tax.js).
function BookingSummaryLines({ pkg, venue, headcount, depositPct, policy, ackChecked, onAckChange }) {
  const rates = useTaxRates();
  const view = packageTaxView(pkg, rates, venue?.city);
  const perHead = effectivePricePerHead(pkg);
  let lines;
  let total;
  let note = null;
  if (view.kind === "extra") {
    const b = computeBookingTax({
      price: pkg.price_per_head,
      alcoholAmount: pkg.includes_alcohol ? pkg.alcohol_amount_per_head : 0,
      discountPercent: pkg.discount_percent,
      headcount,
      rate: view.rate,
    });
    total = b.total;
    lines = [
      { k: `Package, ${headcount} guests × ${formatRupees(perHead)}`, v: b.packageTotal },
      b.gst > 0 && { k: `GST on food (${formatPercent(view.rate.food_gst_percent)}%)`, v: b.gst },
      b.vat > 0 && {
        k:
          Number(view.rate.alcohol_surcharge_percent) > 0
            ? `Alcohol VAT ${formatPercent(effectiveAlcoholPercent(view.rate))}% (${formatPercent(view.rate.alcohol_vat_percent)}% + ${formatPercent(view.rate.alcohol_surcharge_percent)}% surcharge)`
            : `Alcohol VAT ${formatPercent(view.rate.alcohol_vat_percent)}%`,
        v: b.vat,
      },
      { k: "Total", v: b.total, strong: true },
    ].filter(Boolean);
  } else {
    total = round2(perHead * headcount);
    lines = [
      {
        k: `${pkg.name} at ${venue?.name}, ${headcount} guests × ${formatRupees(perHead)}`,
        v: total,
      },
    ];
    if (view.kind === "included") note = "All taxes included";
    if (view.kind === "applicable") {
      lines = [{ k: `Package, ${headcount} guests × ${formatRupees(perHead)}`, v: total }];
      note = "+ applicable taxes, confirmed on the venue's final bill";
    }
  }
  const payNow = round2(total * depositPct);
  const atVenue = round2(total - payNow);
  const Row = ({ k, v, strong }) => (
    <div className={`flex justify-between gap-4 mb-1 ${strong ? "font-semibold text-ink pt-1" : ""}`}>
      <span className={strong ? "" : "text-haze"}>{k}</span>
      <span className={strong ? "text-amber" : "text-ink font-medium"}>{formatRupees(v)}</span>
    </div>
  );
  return (
    <>
      {lines.map((l, i) => (
        <Row key={i} k={l.k} v={l.v} strong={l.strong} />
      ))}
      {note && <p className="text-xs text-haze/80 mb-1">{note}</p>}
      <div className="border-t border-white/10 mt-2 pt-2">
        <Row k={`Pay now to book (${Math.round(depositPct * 100)}%)`} v={payNow} strong />
        <Row k="Pay at the venue on the day" v={atVenue} />
      </div>
      {policy && (
        <PolicySummary kind={policy} percent={Math.round(depositPct * 100)} amount={payNow} ack={ackChecked} onAck={onAckChange} />
      )}
      <p className="text-xs text-haze/80 mt-2">The venue issues the final bill.</p>
    </>
  );
}

// [singular, plural] per quota category kind.
const QUOTA_LABELS = {
  starter_veg: ["Veg Starter", "Veg Starters"],
  starter_non_veg: ["Non-Veg Starter", "Non-Veg Starters"],
  main_veg: ["Veg Main Course", "Veg Main Courses"],
  main_non_veg: ["Non-Veg Main Course", "Non-Veg Main Courses"],
  dessert: ["Dessert", "Desserts"],
  wine: ["Wine", "Wines"],
  beer: ["Beer", "Beers"],
  whisky: ["Whisky", "Whiskies"],
  vodka: ["Vodka", "Vodkas"],
  rum: ["Rum", "Rums"],
  gin: ["Gin", "Gins"],
  spirits: ["Spirits", "Spirits"],
  classic_cocktails: ["Classic Cocktail", "Classic Cocktails"],
  mocktails: ["Mocktail", "Mocktails"],
  soft_beverages: ["Soft Beverage", "Soft Beverages"],
  single_malt: ["Single Malt", "Single Malts"],
  side: ["Side", "Sides"],
  other: ["Other", "Other"],
  // legacy kinds, kept for older packages
  beverage_alcohol: ["Alcoholic Beverage", "Alcoholic Beverages"],
  beverage_non_alcohol: ["Non-Alcoholic Beverage", "Non-Alcoholic Beverages"],
};

function quotaLabel(kind, count) {
  const pair = QUOTA_LABELS[kind];
  if (!pair) return kind;
  return count === 1 ? pair[0] : pair[1];
}

const FOOD_QUOTA_KINDS = [
  "starter_veg",
  "starter_non_veg",
  "main_veg",
  "main_non_veg",
  "side",
  "dessert",
];
// Hard-liquor categories where a package restricts choice to a specific brand pool.
const POOL_QUOTA_KINDS = ["single_malt", "whisky", "vodka", "gin", "rum", "spirits", "beer", "wine"];

// Lowest price among a venue's published packages (RLS only returns published
// packages to customers), or null if it has none.
function minPackagePrice(venue, withOffer = (p) => p) {
  const prices = (venue?.venue_packages || []).map((p) => effectivePricePerHead(withOffer(p)));
  return prices.length ? Math.min(...prices) : null;
}

// --- "Find my venue" quiz -------------------------------------------------
// Rough occasion → venue-type affinity, used only to nudge quiz ranking
// (partner-set venue_type is free text, so this is a soft hint, never a
// hard filter — a venue with no matching type can still be a top result).
const OCCASION_VENUE_HINTS = {
  Birthday: ["Nightclub", "Lounge", "Bar", "Rooftop"],
  "Bachelor / Bachelorette": ["Nightclub", "Lounge", "Bar"],
  Anniversary: ["Lounge", "Rooftop", "Courtyard", "Resort"],
  "Corporate Event": ["Lounge", "Cafe", "Restaurant"],
  "Engagement / Pre-Wedding": ["Lounge", "Resort", "Courtyard", "Lawn"],
  Farewell: ["Cafe", "Restaurant", "Lounge"],
  "Get Together": ["Cafe", "Lounge", "Restaurant", "Bar"],
  "Kitty Party": ["Cafe", "Lounge", "Restaurant"],
  "Private Party": ["Lounge", "Nightclub", "Bar", "Resort"],
  Other: [],
};

const QUIZ_GUEST_BANDS = [
  { label: "Up to 50", min: 1, max: 50 },
  { label: "50 – 150", min: 50, max: 150 },
  { label: "150 – 300", min: 150, max: 300 },
  { label: "300+", min: 300, max: 5000 },
];

const QUIZ_BUDGET_BANDS = [
  { label: "Under ₹1,000/head", min: 0, max: 1000 },
  { label: "₹1,000 – ₹2,000/head", min: 1000, max: 2000 },
  { label: "₹2,000 – ₹3,500/head", min: 2000, max: 3500 },
  { label: "₹3,500+/head", min: 3500, max: 1000000 },
  { label: "No budget limit", min: 0, max: Infinity },
];

const QUIZ_STEPS = ["occasion", "city", "guests", "budget"];

// Pure ranking function — runs entirely client-side against the venues
// already loaded for browsing, no server round-trip and nothing to pay for.
function matchVenuesToQuiz(venues, answers) {
  const { occasion, city, guestBand, budgetBand } = answers;
  const hints = OCCASION_VENUE_HINTS[occasion] || [];
  const guests = QUIZ_GUEST_BANDS.find((b) => b.label === guestBand);
  const budget = QUIZ_BUDGET_BANDS.find((b) => b.label === budgetBand);

  const candidates = [];
  for (const v of venues || []) {
    if (city && v.city !== city) continue;
    const pkgs = v.venue_packages || [];
    if (!pkgs.length) continue;

    let best = null;
    for (const p of pkgs) {
      const price = effectivePricePerHead(p);
      let score = 50;
      const reasons = [];

      if (guests) {
        const min = p.min_headcount || 1;
        const max = p.max_headcount || 99999;
        if (guests.min >= min && guests.max <= max) {
          score += 25;
          reasons.push(`fits ${guests.label.toLowerCase()} guests`);
        } else if (guests.min <= max && guests.max >= min) {
          score += 10;
        } else {
          score -= 20;
        }
      }

      if (budget) {
        if (price <= budget.max && price >= budget.min) {
          score += 25;
          reasons.push("within your budget");
        } else if (price < budget.min) {
          score += 15;
          reasons.push("under your budget");
        } else if (Number.isFinite(budget.max)) {
          const overPct = (price - budget.max) / Math.max(budget.max, 1);
          score -= Math.min(35, Math.round(overPct * 40));
        }
      }

      if (hints.length && v.venue_type) {
        const vt = v.venue_type.toLowerCase();
        if (hints.some((h) => vt.includes(h.toLowerCase()))) {
          score += 15;
          reasons.push(`popular for ${occasion.toLowerCase()}`);
        }
      }

      if (v.is_verified) score += 5;

      if (!best || score > best.score) best = { pkg: p, score, price, reasons };
    }
    if (best) candidates.push({ venue: v, ...best });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, 3);
}

function VenueQuiz({ venues, bookingTypes, cities, onClose, onViewVenue }) {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState({ occasion: "", city: "", guestBand: "", budgetBand: "" });
  const [results, setResults] = useState(null);

  const occasionOptions = bookingTypes?.length ? bookingTypes.map((t) => t.name) : Object.keys(OCCASION_VENUE_HINTS);

  function choose(key, value) {
    const next = { ...answers, [key]: value };
    setAnswers(next);
    if (step < QUIZ_STEPS.length - 1) {
      setStep(step + 1);
    } else {
      setResults(matchVenuesToQuiz(venues, next));
    }
  }

  function restart() {
    setAnswers({ occasion: "", city: "", guestBand: "", budgetBand: "" });
    setStep(0);
    setResults(null);
  }

  const chip =
    "text-sm px-3 py-1.5 rounded-full border border-white/15 text-haze hover:text-ink hover:border-amber/50 transition-colors";

  return (
    <Modal title="Find my venue" onClose={onClose}>
      <div className="p-5 flex flex-col gap-4">
        {results ? (
          <>
            <p className="text-sm text-haze">
              {results.length ? "Here's what fits best:" : "Couldn't find a close match — try different answers."}
            </p>
            <div className="flex flex-col gap-3">
              {results.map(({ venue, pkg, price, reasons }) => (
                <button
                  key={venue.id}
                  type="button"
                  onClick={(e) => onViewVenue(venue, e.currentTarget)}
                  className="text-left rounded-2xl border border-white/10 bg-white/5 hover:border-amber/50 transition-colors p-4"
                >
                  <p className="font-display font-semibold text-ink">{venue.name}</p>
                  <p className="text-xs text-haze mb-1">{[venue.area, venue.city].filter(Boolean).join(", ")}</p>
                  <p className="text-sm text-amber font-semibold">
                    {pkg.name} — {inr(price)}/head
                  </p>
                  {reasons.length > 0 && <p className="text-xs text-haze/80 mt-1">{reasons.join(" • ")}</p>}
                </button>
              ))}
            </div>
            <button type="button" className="text-sm text-haze hover:text-ink self-start" onClick={restart}>
              ← Start over
            </button>
          </>
        ) : (
          <>
            <div className="flex items-center gap-1.5 mb-1">
              {QUIZ_STEPS.map((s, i) => (
                <span key={s} className={`h-1.5 flex-1 rounded-full ${i <= step ? "bg-amber" : "bg-white/10"}`} />
              ))}
            </div>

            {step === 0 && (
              <>
                <p className="font-display text-lg font-semibold">What's the occasion?</p>
                <div className="flex flex-wrap gap-2">
                  {occasionOptions.map((o) => (
                    <button key={o} type="button" className={chip} onClick={() => choose("occasion", o)}>
                      {o}
                    </button>
                  ))}
                </div>
              </>
            )}

            {step === 1 && (
              <>
                <p className="font-display text-lg font-semibold">Which city?</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={chip} onClick={() => choose("city", "")}>
                    Any city
                  </button>
                  {(cities || []).map((c) => (
                    <button key={c} type="button" className={chip} onClick={() => choose("city", c)}>
                      {c}
                    </button>
                  ))}
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <p className="font-display text-lg font-semibold">How many guests?</p>
                <div className="flex flex-wrap gap-2">
                  {QUIZ_GUEST_BANDS.map((b) => (
                    <button key={b.label} type="button" className={chip} onClick={() => choose("guestBand", b.label)}>
                      {b.label}
                    </button>
                  ))}
                </div>
              </>
            )}

            {step === 3 && (
              <>
                <p className="font-display text-lg font-semibold">What's your budget?</p>
                <div className="flex flex-wrap gap-2">
                  {QUIZ_BUDGET_BANDS.map((b) => (
                    <button key={b.label} type="button" className={chip} onClick={() => choose("budgetBand", b.label)}>
                      {b.label}
                    </button>
                  ))}
                </div>
              </>
            )}

            {step > 0 && (
              <button type="button" className="text-sm text-haze hover:text-ink self-start" onClick={() => setStep(step - 1)}>
                ← Back
              </button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

// Profile → Theme: Light / Dark, saved on this device (src/theme.js).
function ThemeRow() {
  const [pref, setPref] = useState(getThemePref);
  const choose = (v) => {
    setPref(v);
    setThemePref(v);
  };
  return (
    <div className="mt-4 bg-surface border border-white/10 rounded-2xl p-4 shadow-card" data-testid="theme-row">
      <p className="text-sm font-medium text-ink mb-3" id="theme-label">Theme</p>
      <div role="radiogroup" aria-labelledby="theme-label" className="flex flex-wrap gap-2">
        {THEME_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={pref === o.value}
            onClick={() => choose(o.value)}
            className={`text-sm px-3.5 py-1.5 rounded-full border motion-ease ${
              pref === o.value ? "bg-paxo-maroon text-white border-paxo-maroon" : "border-white/15 text-haze hover:text-ink"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// Shared modal shell — same close affordances as the admin doc viewer:
// the X button, the Esc key, and a click on the backdrop.
function Modal({ title, onClose, children, className = "" }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="modal-backdrop motion-fade-in fixed inset-0 z-50 bg-[#1b1713]/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`modal-card bg-surface text-ink rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden shadow-hero border border-white/10 ${className}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="no-print flex items-center justify-between px-4 py-3 border-b border-white/10">
          <p className="font-display font-semibold">{title}</p>
          <button
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-haze hover:text-ink hover:bg-white/10 text-lg leading-none"
          >
            ✕
          </button>
        </div>
        <div className="modal-scroll flex-1 overflow-auto p-4">{children}</div>
      </div>
    </div>
  );
}

// Custom dropdown that renders its option list as themed DOM instead of the
// browser/OS native <select> popup (which shows illegible pale-on-white text and,
// on mobile, an OS picker we can't style). Same value contract as a native
// <select>: `value` is a string, `onChange` receives the chosen option's value.
// `options` is [{ value, label }]. Keyboard: ↑/↓/Home/End move, Enter selects,
// Esc closes; closes on outside click or selection.
function Select({
  value,
  onChange,
  options,
  ariaLabel,
  className = "",
  wrapperClassName = "",
  placeholderClassName = "text-haze/60",
  arrowClassName = "text-haze",
}) {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const rootRef = useRef(null);

  const selected = options.find((o) => o.value === value);
  const label = selected ? selected.label : options[0]?.label ?? "Select";

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDocDown);
    return () => document.removeEventListener("pointerdown", onDocDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const cur = options.findIndex((o) => o.value === value);
    setActiveIdx(cur >= 0 ? cur : 0);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  function commit(idx) {
    const opt = options[idx];
    if (opt) onChange(opt.value);
    setOpen(false);
  }

  function onKeyDown(e) {
    if (!open) {
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(options.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIdx(options.length - 1);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      commit(activeIdx);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className={`relative ${wrapperClassName}`}>
      {/* role=button div rather than <button>: a native button synthesizes a
          click on Enter/Space, which would fight the keydown handler below. */}
      <div
        role="button"
        tabIndex={0}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        className={`${className} flex items-center justify-between gap-2 text-left cursor-pointer select-none`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKeyDown}
      >
        <span className={selected && selected.value ? "" : placeholderClassName}>{label}</span>
        <span aria-hidden className={`${arrowClassName} pointer-events-none leading-none`}>▾</span>
      </div>
      {open && (
        <ul
          role="listbox"
          aria-label={ariaLabel}
          className="absolute left-0 z-50 mt-1 max-h-60 min-w-full w-max max-w-[calc(100vw-2rem)] overflow-auto rounded-lg border border-white/15 bg-surface py-1 shadow-hero"
        >
          {options.map((o, i) => (
            <li
              key={o.value === "" ? "__empty__" : o.value}
              role="option"
              aria-selected={o.value === value}
              onMouseEnter={() => setActiveIdx(i)}
              onClick={() => commit(i)}
              className={`cursor-pointer px-3 py-2 text-sm ${
                i === activeIdx
                  ? "bg-amber text-[#170D0B]"
                  : o.value === value
                  ? "text-amber"
                  : "text-ink"
              }`}
            >
              {o.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// "HH:MM" (24h, from a native time input) <-> 12-hour hour/minute/AM-PM used
// by TimeField's popover. Kept as plain string/number math (not Date) to
// dodge timezone parsing entirely.
function formatTime12(hhmm) {
  if (!hhmm) return null;
  const [hStr, m] = hhmm.split(":");
  const h = parseInt(hStr, 10);
  const ampm = h >= 12 ? "PM" : "AM";
  let hour12 = h % 12;
  if (hour12 === 0) hour12 = 12;
  return `${hour12}:${m} ${ampm}`;
}

function parseTime24(hhmm) {
  if (!hhmm) return { hour12: null, minute: null, ampm: null };
  const [hStr, m] = hhmm.split(":");
  const h = parseInt(hStr, 10);
  const ampm = h >= 12 ? "PM" : "AM";
  let hour12 = h % 12;
  if (hour12 === 0) hour12 = 12;
  const mNum = parseInt(m, 10);
  const minute = Number.isInteger(mNum) && mNum >= 0 && mNum <= 59 ? String(mNum).padStart(2, "0") : null;
  return { hour12, minute, ampm };
}

function buildTime24(hour12, minute, ampm) {
  let h = hour12 % 12;
  if (ampm === "PM") h += 12;
  return `${String(h).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function TimeField({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const [pendingHour, setPendingHour] = useState(null);
  const [pendingMinute, setPendingMinute] = useState(null);
  const [pendingAmPm, setPendingAmPm] = useState(null);

  useEffect(() => {
    if (!open) return;
    const parsed = parseTime24(value);
    setPendingHour(parsed.hour12);
    setPendingMinute(parsed.minute);
    setPendingAmPm(parsed.ampm);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  function applyPendingTime() {
    if (pendingHour != null && pendingMinute != null && pendingAmPm != null) {
      onChange(buildTime24(pendingHour, pendingMinute, pendingAmPm));
      setOpen(false);
    }
  }

  const label = value ? formatTime12(value) : null;
  const optionClass = (active) =>
    `text-xs font-medium rounded-lg px-2 py-1.5 border transition-colors ${
      active ? "bg-amber/10 text-amber border-amber/30" : "border-white/10 text-haze hover:text-ink hover:border-white/20"
    }`;

  return (
    <div className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`bg-surface border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-left focus:outline-none ${
          label ? "text-ink" : "text-haze"
        }`}
      >
        {label || "Select time"}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-[5]" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-10 mt-1 w-56 bg-surface border border-white/10 rounded-xl shadow-hero p-3">
            <div className="grid grid-cols-4 gap-1.5 mb-3">
              {[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setPendingHour(h)}
                  className={optionClass(pendingHour === h)}
                >
                  {h}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-4 gap-1.5 mb-1.5">
              {["00", "15", "30", "45"].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPendingMinute(m)}
                  className={optionClass(pendingMinute === m)}
                >
                  {m}
                </button>
              ))}
            </div>
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={2}
              placeholder="Or type exact minute (0–59)"
              value={pendingMinute ?? ""}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 2);
                if (digits === "") {
                  setPendingMinute(null);
                  return;
                }
                const n = Math.max(0, Math.min(59, parseInt(digits, 10)));
                // Keep a bare leading digit as typed (e.g. "0") without padding
                // mid-entry, so typing "0" then "9" reads naturally as "09".
                setPendingMinute(digits.length < 2 && n < 10 ? digits : String(n).padStart(2, "0"));
              }}
              className="w-full bg-white/5 border border-white/15 rounded-lg px-3 py-1.5 text-sm text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60 mb-3"
            />
            <div className="grid grid-cols-2 gap-1.5">
              {["AM", "PM"].map((ap) => (
                <button
                  key={ap}
                  type="button"
                  onClick={() => setPendingAmPm(ap)}
                  className={optionClass(pendingAmPm === ap)}
                >
                  {ap}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={applyPendingTime}
              disabled={pendingHour == null || pendingMinute == null || pendingAmPm == null}
              className="mt-3 w-full bg-amber text-[#170D0B] text-sm font-medium rounded-lg py-2 disabled:opacity-40"
            >
              Set time
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// Read-only pre-purchase menu view for one package.
function ReviewMenuBody({ pkg, venue, nowMs }) {
  const cats = venue?.menu_categories || [];
  const itemsForKind = (kind) =>
    cats
      .filter((c) => c.kind === kind)
      .flatMap((c) => c.menu_items || [])
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
  const quotaFor = (kind) =>
    pkg.menu_quota_rules?.find((q) => q.category_kind === kind)?.quota_count;
  const poolIds = new Set((pkg.package_item_pool || []).map((r) => r.menu_item_id));

  const drinkKinds = POOL_QUOTA_KINDS.filter((k) => quotaFor(k));
  const terms = (venue?.terms_and_conditions || "").trim();

  const ItemList = ({ items }) =>
    items.length ? (
      <div className="flex flex-wrap gap-1.5">
        {items.map((it) => (
          <span
            key={it.id}
            className={`inline-flex items-center gap-1 text-xs rounded-full pl-1.5 pr-2.5 py-1 border ${
              it.is_available
                ? "bg-white/5 border-white/10 text-paxo-maroon"
                : "bg-white/[0.03] border-white/5 text-haze/50"
            }`}
          >
            {it.is_available ? (
              <Check size={12} className="text-emerald-400 shrink-0" strokeWidth={3} />
            ) : (
              <span className="w-3 text-center shrink-0 text-haze/40">—</span>
            )}
            {it.name}
            {!it.is_available && " (unavailable)"}
          </span>
        ))}
      </div>
    ) : (
      <p className="text-sm text-haze/70">No items listed yet.</p>
    );

  const Group = ({ kind, items }) => (
    <div className="mb-4 last:mb-0">
      <p className="text-sm font-medium text-ink mb-1.5">
        Choose <span className="text-amber font-semibold">{quotaFor(kind)}</span>{" "}
        {quotaLabel(kind, quotaFor(kind))}
      </p>
      <ItemList items={items} />
    </div>
  );

  const nothing = drinkKinds.length === 0 && !pkg.inclusions?.length;

  const SectionHeader = ({ icon: Icon, children }) => (
    <h3 className="font-display text-base font-semibold text-ink mb-2.5 flex items-center gap-2">
      <span className="w-7 h-7 rounded-lg bg-amber/20 text-amber flex items-center justify-center shrink-0">
        <Icon size={14} strokeWidth={2.5} />
      </span>
      {children}
    </h3>
  );

  return (
    <div>
      {Number(pkg?.price_per_head) > 0 && (
        <div className="mb-5 pb-5 border-b border-white/10">
          <SectionHeader icon={IndianRupee}>Pricing</SectionHeader>
          {pkg.discount_percent > 0 ? (
            <p className="text-sm font-medium">
              <span className="line-through text-haze/60 mr-2">{inr(pkg.price_per_head)}</span>
              <span className="text-ink">
                {inr(effectivePricePerHead(pkg))} / head
                <TaxSuffix pkg={pkg} city={venue?.city} />
              </span>{" "}
              {pkg.offer ? (
                <OfferNote offer={pkg.offer} nowMs={nowMs} />
              ) : (
                <span className="text-paxo-offertext font-semibold text-xs">({pkg.discount_percent}% off)</span>
              )}
            </p>
          ) : (
            <p className="text-sm text-ink font-medium">
              {inr(pkg.price_per_head)} / head
              <TaxSuffix pkg={pkg} city={venue?.city} />
            </p>
          )}
          <PriceNote pkg={pkg} city={venue?.city} className="text-xs text-haze/80 mt-1" />
        </div>
      )}

      {drinkKinds.length > 0 && (
        <div className="mb-5 pb-5 border-b border-white/10">
          <SectionHeader icon={Wine}>Drinks included in this package</SectionHeader>
          {drinkKinds.map((k) => (
            <Group key={k} kind={k} items={itemsForKind(k).filter((it) => poolIds.has(it.id))} />
          ))}
        </div>
      )}

      {pkg.inclusions?.length > 0 && (
        <div className="mb-5 pb-5 border-b border-white/10 last:mb-0 last:pb-0 last:border-0">
          <SectionHeader icon={CheckCircle2}>Also included</SectionHeader>
          <div className="flex flex-wrap gap-1.5">
            {pkg.inclusions.map((inc, i) => (
              <span
                key={i}
                className="inline-flex items-center gap-1.5 text-[13px] font-medium rounded-full pl-2 pr-3 py-1.5 bg-amber/10 border border-amber/40 text-paxo-maroon"
              >
                <Check size={12} className="text-emerald-400 shrink-0" strokeWidth={3} />
                {inc}
              </span>
            ))}
          </div>
        </div>
      )}

      {terms && (
        <div className="mb-5 last:mb-0">
          <SectionHeader icon={ScrollText}>Terms &amp; Conditions</SectionHeader>
          <p className="text-sm text-haze whitespace-pre-wrap">{terms}</p>
        </div>
      )}

      {nothing && !terms && (
        <p className="text-sm text-haze/70">No menu details for this package yet.</p>
      )}
    </div>
  );
}

// Venue-wide "what does this place serve" browsing — no package attribution or
// quotas (those live in each package's own Review Menu).
const FOOD_MENU_SECTIONS = [
  { kind: "starter_veg", label: "Veg Starters" },
  { kind: "starter_non_veg", label: "Non-Veg Starters" },
  { kind: "main_veg", label: "Veg Main Courses" },
  { kind: "main_non_veg", label: "Non-Veg Main Courses" },
  { kind: "side", label: "Sides" },
  { kind: "dessert", label: "Dessert" },
];
const BEVERAGE_MENU_SECTIONS = [
  { kind: "single_malt", label: "Single Malt" },
  { kind: "whisky", label: "Whisky" },
  { kind: "vodka", label: "Vodka" },
  { kind: "gin", label: "Gin" },
  { kind: "rum", label: "Rum" },
  { kind: "spirits", label: "Spirits" },
  { kind: "beer", label: "Beer" },
  { kind: "wine", label: "Wine" },
  { kind: "mocktails", label: "Mocktails" },
  { kind: "soft_beverages", label: "Soft Beverages" },
];
// Free-text inclusion lines worth surfacing under "Also available".
const SOFT_DRINK_INCLUSION_RE = /cocktail|mocktail|soft/i;

function VenueFullMenu({ venue }) {
  const [tab, setTab] = useState("food");
  const [expanded, setExpanded] = useState(false);
  const cats = venue?.menu_categories || [];
  const packages = venue?.venue_packages || [];

  const byName = (a, b) => a.localeCompare(b);
  const itemsOfKind = (kind) =>
    cats.filter((c) => c.kind === kind).flatMap((c) => c.menu_items || []);

  // Every available dish of a kind, names only.
  const foodNames = (kind) =>
    itemsOfKind(kind)
      .filter((it) => it.is_available)
      .map((it) => it.name)
      .sort(byName);

  // Every available drink of a kind (same rule as the food menu). This is the venue-wide menu: it does NOT depend on
  // which brands a package pools; per-package choices and quotas stay on each package's "Drinks Included".
  const brandNames = (kind) => {
    const seen = new Set();
    return itemsOfKind(kind)
      .filter((it) => it.is_available && !seen.has(it.id) && seen.add(it.id))
      .map((it) => it.name)
      .sort(byName);
  };

  const alsoAvailable = [
    ...new Set(
      packages
        .flatMap((p) => p.inclusions || [])
        .map((line) => (line || "").trim())
        .filter((line) => line && SOFT_DRINK_INCLUSION_RE.test(line))
    ),
  ];

  const hasPackages = packages.length > 0;
  const foodSections = FOOD_MENU_SECTIONS.map((s) => ({
    ...s,
    items: foodNames(s.kind),
  })).filter((s) => s.items.length);
  const bevSections = BEVERAGE_MENU_SECTIONS.map((s) => ({
    ...s,
    items: brandNames(s.kind),
  })).filter((s) => s.items.length);

  const Section = ({ label, items }) => (
    <div>
      <p className="text-sm font-semibold text-ink mb-1">{label}</p>
      <ul className="list-disc pl-5 text-sm text-haze flex flex-col gap-0.5">
        {items.map((n, i) => (
          <li key={i}>{n}</li>
        ))}
      </ul>
    </div>
  );

  return (
    <div className="rounded-2xl bg-surface border border-white/10 shadow-card overflow-hidden">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left bg-amber border border-amber"
      >
        <span className="font-display text-[1.05rem] leading-6 font-semibold text-[#170D0B]">View full menu</span>
        <span aria-hidden className="text-xl leading-none font-semibold text-[#170D0B] w-5 text-center shrink-0">
          {expanded ? "−" : "+"}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-white/10 motion-sheet-in">
          <p className="text-sm text-haze px-4 pt-3">
            Everything this venue serves. Package-specific choices and quotas are shown on each
            package's “Drinks Included”.
          </p>

          {!hasPackages ? (
            <p className="text-sm text-haze/70 p-4">Menu details coming soon.</p>
          ) : (
            <>
              <div className="flex border-b border-white/10 mt-3">
                {[
                  ["food", "Food Menu"],
                  ["beverages", "Beverages"],
                ].map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTab(k)}
                    className={`flex-1 text-sm font-medium py-2.5 motion-ease ${
                      tab === k
                        ? "text-amber border-b-2 border-amber"
                        : "text-haze hover:text-ink border-b-2 border-transparent"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="p-4">
                {tab === "food" &&
                  (foodSections.length ? (
                    <div className="flex flex-col gap-4">
                      {foodSections.map((s) => (
                        <Section key={s.kind} label={s.label} items={s.items} />
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-haze/70">Food menu coming soon.</p>
                  ))}
                {tab === "beverages" &&
                  (bevSections.length || alsoAvailable.length ? (
                    <div className="flex flex-col gap-4">
                      {bevSections.map((s) => (
                        <Section key={s.kind} label={s.label} items={s.items} />
                      ))}
                      {alsoAvailable.length > 0 && (
                        <div className="border-t border-white/10 pt-3">
                          <Section label="Also available" items={alsoAvailable} />
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="text-sm text-haze/70">Beverage details coming soon.</p>
                  ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// Shares a venue's public deep link via the Web Share API, falling back to a
// clipboard copy. Shared by the venue detail page (VenueReviews) and the
// browse-grid card's share icon.
async function shareVenueLink(venue, onCopied) {
  const url = `https://www.mypaxo.in/v/${venue.venue_view_code}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: venue.name, text: `Check out ${venue.name} on Paxo`, url });
    } catch (e) {
      // User dismissed the share sheet — nothing to do.
    }
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    onCopied?.();
  } catch (e) {
    // Clipboard unavailable — silently give up rather than show an error
    // for a non-critical share action.
  }
}

// Public, logged-out-readable reviews for a venue's detail page. Deliberately
// reads only rating/comment/created_at — never joined to bookings, so no
// reviewer name/contact ever reaches the client. booking_feedback_select_public
// RLS already restricts this to status='submitted' rows only.
function VenueReviews({ venue }) {
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [shared, setShared] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    sb(
      `/rest/v1/booking_feedback?venue_id=eq.${venue.id}&status=eq.submitted&select=rating,comment,created_at&order=created_at.desc`
    )
      .then((data) => {
        if (!cancelled) setReviews(data || []);
      })
      .catch(() => {
        if (!cancelled) setReviews([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [venue.id]);

  const count = reviews.length;
  const avg = count ? reviews.reduce((sum, r) => sum + (r.rating || 0), 0) / count : 0;
  const avgRounded = Math.round(avg);

  async function shareVenue() {
    await shareVenueLink(venue, () => {
      setShared(true);
      setTimeout(() => setShared(false), 2000);
    });
  }

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
        <h2 className="font-display text-xl font-semibold">Reviews</h2>
        {venue.venue_view_code && (
          <button
            type="button"
            onClick={shareVenue}
            className="text-xs font-medium text-paxo-maroon border border-paxo-maroon hover:bg-paxo-maroon/10 rounded-full px-3 py-1.5 transition"
          >
            {shared ? "Link copied!" : "Share this venue"}
          </button>
        )}
      </div>

      {loading ? (
        <p className="text-sm text-haze/70">Loading reviews…</p>
      ) : count === 0 ? (
        <p className="text-sm text-haze/70">
          No reviews yet — be the first to book and share your experience.
        </p>
      ) : (
        <>
          <div className="flex items-center gap-2 mb-4">
            <p className="text-amber text-lg leading-none">
              {"★".repeat(avgRounded)}
              <span className="text-white/15">{"★".repeat(5 - avgRounded)}</span>
            </p>
            <p className="text-sm text-haze">
              {avg.toFixed(1)} · {count} review{count === 1 ? "" : "s"}
            </p>
          </div>
          <div className="flex flex-col gap-3">
            {reviews.map((r, i) => (
              <div key={i} className="rounded-2xl p-4 bg-surface border border-white/10 shadow-card">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <p className="text-amber text-sm leading-none">
                    {"★".repeat(r.rating || 0)}
                    <span className="text-white/15">{"★".repeat(5 - (r.rating || 0))}</span>
                  </p>
                  <p className="text-xs text-haze/60">{timeAgo(r.created_at)}</p>
                </div>
                {r.comment && (
                  <p className="text-sm text-ink/90 mt-1 whitespace-pre-wrap">{r.comment}</p>
                )}
                <p className="text-xs text-haze/50 mt-2">Verified Guest</p>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// Per-booking menu context: the quota rules and which items can satisfy each.
function bookingMenuContext(booking) {
  const pkg = booking?.venue_packages || null;
  const cats = booking?.venues?.menu_categories || [];
  const rules = (pkg?.menu_quota_rules || [])
    .slice()
    .sort((a, b) => a.category_kind.localeCompare(b.category_kind));
  const poolIds = new Set((pkg?.package_item_pool || []).map((r) => r.menu_item_id));
  const itemsForKind = (kind) =>
    cats
      .filter((c) => c.kind === kind)
      .flatMap((c) => c.menu_items || [])
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
  // Food: the venue's full menu for that category. Hard-liquor: this package's pool.
  const optionsForKind = (kind) =>
    FOOD_QUOTA_KINDS.includes(kind)
      ? itemsForKind(kind)
      : itemsForKind(kind).filter((it) => poolIds.has(it.id));
  const itemById = {};
  const kindByItemId = {};
  cats.forEach((c) =>
    (c.menu_items || []).forEach((it) => {
      itemById[it.id] = it;
      kindByItemId[it.id] = c.kind;
    })
  );
  return { pkg, rules, itemsForKind, optionsForKind, itemById, kindByItemId };
}

// Read-only list of the items a customer selected, grouped by quota category.
// One "Your Menu" sub-section (Food or Beverage) — either the editable
// disable-at-max checkbox picker, or (once locked) a read-only list of
// whatever's currently selected.
export function MenuGroupSection({
  title,
  rules,
  ctx,
  picks,
  onToggle,
  locked,
  busy,
  error,
  success,
  confirmKinds,
  onSave,
  onConfirmSubmit,
  onGoBack,
  lockText,
}) {
  if (rules.length === 0) {
    return (
      <div className="bg-surface border border-white/10 rounded-2xl p-4 shadow-card">
        <h2 className="font-display text-lg font-semibold text-ink mb-1">{title}</h2>
        <p className="text-sm text-haze/70">This package has no {title.toLowerCase()} choices.</p>
      </div>
    );
  }
  return (
    <div className="bg-surface border border-white/10 rounded-2xl p-4 shadow-card flex flex-col gap-4">
      <h2 className="font-display text-lg font-semibold text-ink">{title}</h2>
      {error && <StatusNotice kind="err">{error}</StatusNotice>}
      {success && <StatusNotice kind="ok">{success}</StatusNotice>}
      {locked ? (
        <div className="flex flex-col gap-3">
          {rules.map((r) => {
            const names = (picks[r.category_kind] || [])
              .map((id) => ctx.itemById[id]?.name)
              .filter(Boolean)
              .sort();
            return (
              <div key={r.category_kind}>
                <p className="text-sm font-medium text-ink">{quotaLabel(r.category_kind, r.quota_count)}</p>
                {names.length ? (
                  <ul className="list-disc pl-5 text-sm text-haze">
                    {names.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-haze/60">—</p>
                )}
              </div>
            );
          })}
          {lockText !== "" && (
            <p className="text-xs text-haze/70">{lockText || "Your menu can't be changed online right now. To make a change, please contact PAXO support."}</p>
          )}
        </div>
      ) : (
        <>
          {rules.map((r) => {
            const opts = ctx.optionsForKind(r.category_kind);
            const picked = picks[r.category_kind] || [];
            const maxed = picked.length >= r.quota_count;
            return (
              <div key={r.category_kind}>
                <p className="text-sm font-medium mb-1 text-ink">
                  Choose <span className="text-amber font-semibold">{r.quota_count}</span>{" "}
                  {quotaLabel(r.category_kind, r.quota_count)}
                  <span className={`ml-2 text-xs ${maxed ? "text-amber" : "text-haze/60"}`}>
                    ({picked.length}/{r.quota_count})
                  </span>
                </p>
                {opts.length === 0 ? (
                  <p className="text-sm text-haze/70">No options available for this category.</p>
                ) : (
                  <div className="flex flex-col gap-1.5 mt-1">
                    {opts.map((it) => {
                      const on = picked.includes(it.id);
                      const disabled = !it.is_available || (!on && maxed);
                      return (
                        <label
                          key={it.id}
                          className={`flex items-center gap-2 text-sm ${disabled ? "text-haze/50" : "text-ink"}`}
                        >
                          <input
                            type="checkbox"
                            className="accent-amber"
                            checked={on}
                            disabled={disabled}
                            onChange={() => onToggle(r.category_kind, it.id, r.quota_count)}
                          />
                          <span>
                            {it.name}
                            {!it.is_available && " (currently unavailable)"}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          <button
            type="button"
            disabled={busy}
            onClick={onSave}
            className="bg-amber text-[#170D0B] text-sm font-semibold px-4 py-2 rounded-xl disabled:opacity-50 self-start hover:brightness-110 transition"
          >
            {busy ? "Saving…" : `Save ${title}`}
          </button>

          {confirmKinds && (
            <div className="border border-amber/30 bg-amber/10 rounded-lg p-3">
              <p className="text-sm text-ink">
                You've selected fewer than your full allowance in{" "}
                {confirmKinds.map((k) => quotaLabel(k, 2)).join(", ")} — submit anyway, or go back
                and add more?
              </p>
              <div className="flex gap-2 mt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onConfirmSubmit}
                  className="text-sm font-semibold bg-amber text-[#170D0B] px-3 py-1.5 rounded-lg disabled:opacity-50"
                >
                  {busy ? "Saving…" : "Submit anyway"}
                </button>
                <button type="button" onClick={onGoBack} className="text-sm text-haze hover:text-ink">
                  Go back
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// The check-in window opens 24 hours before the event start and closes 12 hours after it, in India time. The database enforces this; this only
// decides which message to show. Event date and time are India local time.
function checkinWindow(b) {
  const day = String(b.event_date).slice(0, 10);
  const time = String(b.event_time || "00:00").slice(0, 5);
  const start = new Date(`${day}T${time}:00+05:30`).getTime();
  return { start, opens: start - 24 * 3600 * 1000, closes: start + 12 * 3600 * 1000 };
}
function fmtEventDate(ms) {
  return new Date(ms).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
}
function fmtEventTime(ms) {
  return new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
}

// Check-in code: made by the database (secure random, only a hash is stored), shown once,
// valid for 10 minutes. The customer gives it to the venue on arrival; the venue checks it
// in their app. Nothing is generated or stored in the browser.
function CheckinCode({ booking, token, onChanged, remainingPct }) {
  const [code, setCode] = useState(null); // { value, expiresAt }
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const left = code ? Math.max(0, Math.ceil((code.expiresAt - now) / 1000)) : 0;
  const live = !!code && left > 0;
  const win = checkinWindow(booking);
  const tooEarly = now < win.opens;
  const closed = now > win.closes;

  // fast tick while a code is on screen (countdown); slow tick otherwise so the window opening/closing is noticed
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), code ? 500 : 30000);
    return () => clearInterval(t);
  }, [code]);
  // while a code is on screen, notice when the venue has checked us in
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => onChanged(), 4000);
    return () => clearInterval(t);
  }, [live, onChanged]);

  async function generate() {
    setBusy(true);
    setError("");
    try {
      const res = await sb("/rest/v1/rpc/generate_checkin_code", { method: "POST", token, body: { p_booking_id: booking.id } });
      setCode({ value: res.code, expiresAt: Date.now() + (res.valid_seconds || 600) * 1000 });
      setNow(Date.now());
    } catch (e) {
      setError(e.message || "Couldn't create a code. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 border border-white/10 rounded-xl p-3" data-testid="checkin-code">
      <p className="text-xs font-semibold text-haze mb-1">Check-in code</p>
      {booking.event_started_at ? (
        <>
          <p className="text-sm font-medium text-amber">
            ✓ Checked in at{" "}
            {new Date(booking.event_started_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
          </p>
          <p className="text-sm text-haze mt-1" data-testid="checkin-done-text">
            You're checked in. Enjoy your party!
            {remainingPct > 0 ? " Please pay the remaining balance directly to the venue." : ""}
          </p>
        </>
      ) : live ? (
        <>
          <p className="text-4xl font-bold tracking-[0.35em] text-amber my-1" data-testid="checkin-code-value">{code.value}</p>
          <p className="text-xs text-haze">Give this code to the venue when you arrive.</p>
          <p className="text-xs text-haze/80 mt-1">Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</p>
        </>
      ) : closed ? (
        <p className="text-sm text-haze" data-testid="checkin-closed-text">
          The check-in window for this event has closed. If you were at the venue, ask the staff to contact PAXO.
        </p>
      ) : tooEarly ? (
        <p className="text-sm text-haze" data-testid="checkin-early-text">
          Your check-in code unlocks 24 hours before your event on {fmtEventDate(win.start)} at {fmtEventTime(win.start)}. Then
          come back to this page, tap Generate code, and show the 6-digit code to the venue staff. They enter it to check you in.
        </p>
      ) : (
        <>
          <p className="text-sm text-haze mb-2" data-testid="checkin-ready-text">
            Your check-in code is ready. Tap Generate code and show the 6 digits to the venue staff. The code works for 10
            minutes. If it expires, just generate a new one.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={generate}
            className="bg-amber text-[#170D0B] text-sm font-semibold px-4 py-2 rounded-xl disabled:opacity-50 hover:brightness-110 transition"
          >
            {busy ? "Generating…" : "Generate code"}
          </button>
        </>
      )}
      {error && <p className="text-xs text-red-300 mt-1">{error}</p>}
      {!booking.event_started_at && !closed && remainingPct > 0 && (
        <p className="text-xs text-amber mt-2">
          The remaining {remainingPct}% is due directly to the venue at the event — please arrive at least 30 minutes
          early to pay it and check in.
        </p>
      )}
    </div>
  );
}

function ReceiptBody({ booking, amountPaid, paymentRef, onFinalize }) {
  const b = booking;
  const total = Number(b.total_amount || 0);
  const remaining = Math.max(0, total - amountPaid);
  const tierLabel =
    b.deposit_tier === "full" ? "Full payment" : b.deposit_tier === "50pct" ? "50%" : "20%";
  const fullRef = useRef(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState("");

  // Render the full receipt DOM to a real PDF and open it in a new tab so the
  // browser's native viewer handles zoom / scroll / print / download. The tab
  // is opened synchronously on the click (before the async work) so mobile
  // browsers and popup blockers keep it associated with the user gesture.
  async function viewFullReceipt() {
    if (pdfBusy) return;
    setPdfError("");
    setPdfBusy(true);
    const tab = window.open("", "_blank");
    if (tab) {
      tab.document.write(
        "<title>Generating receipt…</title><body style='font:14px system-ui;padding:24px;color:#444'>Generating your receipt…</body>"
      );
    }
    let holder;
    try {
      const { default: html2pdf } = await import("html2pdf.js");
      // Work off a clone so nothing in the live modal shifts during capture.
      const clone = fullRef.current.cloneNode(true);
      clone.classList.remove("hidden");
      clone.style.display = "block";
      clone.style.width = "540px";
      clone.style.padding = "24px";
      // The clone is reparented onto <body>, which sets a near-white theme text
      // color; without this the heading (which has no explicit color) renders
      // invisibly on the white PDF page.
      clone.style.color = "#1c1917";
      clone.style.background = "#ffffff";
      holder = document.createElement("div");
      holder.style.cssText = "position:fixed;left:-10000px;top:0;background:#ffffff";
      holder.appendChild(clone);
      document.body.appendChild(holder);

      const blobUrl = await html2pdf()
        .set({
          margin: 10,
          filename: `receipt-${b.booking_ref || "paxo"}.pdf`,
          image: { type: "jpeg", quality: 0.98 },
          html2canvas: { scale: 2, backgroundColor: "#ffffff", useCORS: true },
          jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
        })
        .from(clone)
        .output("bloburl");

      if (tab) tab.location.href = blobUrl;
      else window.open(blobUrl, "_blank");
    } catch (e) {
      console.error(e);
      if (tab) tab.close();
      setPdfError("Couldn't generate the receipt. Please try again.");
    } finally {
      if (holder) document.body.removeChild(holder);
      setPdfBusy(false);
    }
  }

  const Row = ({ k, v }) => (
    <div className="flex justify-between gap-4 py-1.5 border-b border-stone-100 text-sm">
      <span className="text-stone-500">{k}</span>
      <span className="text-right font-medium text-stone-900">{v || "—"}</span>
    </div>
  );
  return (
    <div className="receipt-print bg-white text-stone-900 rounded-xl">
      {/* Short on-screen preview: five data points + a download button, no
          scrolling needed. Hidden when printing — the full receipt below takes
          over for the PDF. */}
      <div className="print:hidden">
        <h2 className="font-display text-xl font-semibold">Booking confirmation receipt</h2>
        <p className="text-xs font-semibold text-[#9a5f0f] mb-3">{b.booking_ref}</p>

        <Row k="Venue" v={b.venues?.name} />
        <Row k="Package" v={b.venue_packages?.name} />
        <Row k="Event date" v={fmtDate(b.event_date)} />
        <Row k="Amount paid" v={formatRupees(amountPaid)} />

        {pdfError && <p className="text-xs text-red-600 mt-3">{pdfError}</p>}
        <div className="flex flex-wrap gap-2 mt-5">
          <button
            type="button"
            onClick={viewFullReceipt}
            disabled={pdfBusy}
            className="bg-amber text-[#170D0B] text-sm font-semibold px-4 py-2 rounded-lg hover:brightness-110 transition disabled:opacity-60"
          >
            {pdfBusy ? "Generating…" : "View Full Receipt"}
          </button>
          {b.status === "confirmed" && !b.menu_finalized_at && (
            <button
              type="button"
              onClick={onFinalize}
              className="border border-stone-300 text-stone-700 text-sm font-medium px-4 py-2 rounded-lg hover:bg-stone-50"
            >
              Choose your menu
            </button>
          )}
        </div>
      </div>

      {/* Full receipt: present in the DOM but hidden on screen. "View Full
          Receipt" clones this block and renders it to a PDF; the @media print
          rules still format it for a direct browser print. */}
      <div ref={fullRef} className="hidden print:block text-stone-900">
        <img src="/paxo-icon.png" alt="Paxo" className="h-10 w-10 rounded-lg mb-3" />
        <h2 className="font-display text-xl font-semibold text-stone-900">Booking confirmation receipt</h2>
        <p className="text-xs font-semibold text-[#9a5f0f] mb-3">{b.booking_ref}</p>

        <Row k="Venue" v={b.venues?.name} />
        <Row k="Package" v={b.venue_packages?.name} />
        {Number(b.offer_percent) > 0 && <Row k="Limited-time offer" v={`${Number(b.offer_percent)}% off applied`} />}
        <Row
          k="Event"
          v={[fmtDate(b.event_date), b.slot, fmtTime(b.event_time)].filter(Boolean).join("   ")}
        />
        <Row k="Guests" v={b.headcount} />

        <div className="h-3" />
        <Row k="Deposit tier" v={tierLabel} />
        <Row k="Amount paid" v={formatRupees(amountPaid)} />
        <Row k="Total package amount" v={formatRupees(total)} />
        {total > 0 && b.venue_packages && (
          b.venue_packages.gst_mode === "excluded" ? (
            b.package_value == null ? (
              <p className="text-xs text-stone-500 py-1.5">
                Amounts are exclusive of GST; the total payable is unchanged.
              </p>
            ) : (
              <>
                <Row k="— Package (before taxes)" v={formatRupees(Number(b.package_value))} />
                {Number(b.tax_amount) > 0 ? (
                  <Row k="— Taxes" v={formatRupees(Number(b.tax_amount))} />
                ) : (
                  <p className="text-xs text-stone-500 py-1.5">
                    Applicable taxes are confirmed on the venue's final bill.
                  </p>
                )}
              </>
            )
          ) : b.venue_packages.gst_mode === "non_gst" ? (
            <p className="text-xs text-stone-500 py-1.5">
              No GST applies to this package.
            </p>
          ) : b.venue_packages.gst_mode === "pending_verification" ? (
            <p className="text-xs text-stone-500 py-1.5">
              GST status for this package is being verified — the amount shown is what you pay.
            </p>
          ) : (
            <p className="text-xs text-stone-500 py-1.5">All taxes included.</p>
          )
        )}
        <Row k="Remaining balance (payable at venue)" v={formatRupees(remaining)} />
        <p className="text-xs text-stone-500 py-1.5">The venue issues the final bill.</p>
        <Row k="Payment reference" v={paymentRef} />

        <div className="h-3" />
        <Row k="Name" v={b.contact_name} />
        <Row k="Mobile" v={b.contact_mobile} />
        <Row k="Email" v={b.contact_email} />
      </div>
    </div>
  );
}

export function RefundReceiptBody({ booking, onFinalize }) {
  const b = booking;
  // The refund fields live on the PAID deposit payment row — written by process-booking-refund at
  // cancellation time (Razorpay or Cashfree), so these are the actual processed values. A booking can
  // also have failed or abandoned deposit attempts; those carry no refund and must not be read.
  const deposits = (b.payments || []).filter((p) => p.payment_type === "deposit");
  const depositPayment = deposits.find((p) => p.status === "paid") || deposits[0];
  const refundPercent = Number(depositPayment?.refund_percent ?? 0);
  const depositPaid = Number(depositPayment?.amount || 0);
  const refundAmount = Number(depositPayment?.refund_amount ?? 0);
  const feeDeducted = Number(depositPayment?.gateway_fee_deducted || 0);
  const refundPending = depositPayment?.refund_status === "pending";
  const noRefund = refundPercent === 0 && refundAmount === 0;
  // Same rows on screen and in the PDF. Nothing here restates the refund tiers: those live on the /refund page.
  const refundDetail = () => (
    <>
      <Row k="Deposit paid" v={money2(depositPaid)} />
      <Row k="Refund percentage applied" v={`${refundPercent}%`} />
      <Row k="Refund under the cancellation policy" v={money2(refundAmount + feeDeducted)} />
      {feeDeducted > 0 && <Row k="Payment gateway fee deducted" v={`−${money2(feeDeducted)}`} />}
      <Row k="Refund amount" v={money2(refundAmount)} />
      {refundPending && (
        <p className="text-sm text-stone-600 py-1.5">
          {depositPayment?.provider === "cashfree"
            ? "Your refund has been approved and is being processed."
            : "Your refund is being processed. It can take a few hours longer than usual."}
        </p>
      )}
      <p className="text-sm text-stone-600 py-1.5" data-testid="refund-timeline">{REFUND_TIMELINE}</p>
    </>
  );
  const noRefundDetail = () => (
    <>
      <Row k="Deposit paid" v={money2(depositPaid)} />
      <p className="text-sm text-stone-600 py-1.5" data-testid="no-refund-reason">
        No refund applies to this cancellation:{" "}
        {b.booking_type === "late"
          ? "a late booking's deposit is not refundable."
          : "it was cancelled too close to the event for a refund under our policy."}
      </p>
    </>
  );
  const policyPointer = (
    <p className="text-xs text-stone-500 mt-4" data-testid="refund-policy-pointer">
      For our full cancellation and refund policy, see{" "}
      <a href="https://www.mypaxo.in/refund" target="_blank" rel="noopener noreferrer" className="underline">www.mypaxo.in/refund</a>.
    </p>
  );
  const cancelledOn = b.cancelled_at
    ? new Date(b.cancelled_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
    : null;

  const fullRef = useRef(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState("");

  async function viewFullReceipt() {
    if (pdfBusy) return;
    setPdfError("");
    setPdfBusy(true);
    const tab = window.open("", "_blank");
    if (tab) {
      tab.document.write(
        "<title>Generating receipt…</title><body style='font:14px system-ui;padding:24px;color:#444'>Generating your receipt…</body>"
      );
    }
    let holder;
    try {
      const { default: html2pdf } = await import("html2pdf.js");
      const clone = fullRef.current.cloneNode(true);
      clone.classList.remove("hidden");
      clone.style.display = "block";
      clone.style.width = "540px";
      clone.style.padding = "24px";
      clone.style.color = "#1c1917";
      clone.style.background = "#ffffff";
      holder = document.createElement("div");
      holder.style.cssText = "position:fixed;left:-10000px;top:0;background:#ffffff";
      holder.appendChild(clone);
      document.body.appendChild(holder);

      const blobUrl = await html2pdf()
        .set({
          margin: 10,
          filename: `refund-receipt-${booking.booking_ref}.pdf`,
          image: { type: "jpeg", quality: 0.98 },
          html2canvas: { scale: 2, backgroundColor: "#ffffff", useCORS: true },
          jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
        })
        .from(clone)
        .output("bloburl");

      if (tab) tab.location.href = blobUrl;
      else window.open(blobUrl, "_blank");
    } catch (e) {
      console.error(e);
      if (tab) tab.close();
      setPdfError("Couldn't generate the receipt. Please try again.");
    } finally {
      if (holder) document.body.removeChild(holder);
      setPdfBusy(false);
    }
  }

  const Row = ({ k, v }) => (
    <div className="flex justify-between gap-4 py-1.5 border-b border-stone-100 text-sm">
      <span className="text-stone-500">{k}</span>
      <span className="text-right font-medium text-stone-900">{v || "—"}</span>
    </div>
  );
  return (
    <div className="receipt-print bg-white text-stone-900 rounded-xl">
      <div className="print:hidden">
        <h2 className="font-display text-xl font-semibold">Cancellation refund receipt</h2>
        <p className="text-xs font-semibold text-[#9a5f0f] mb-3">{b.booking_ref}</p>

        <Row k="Venue" v={b.venues?.name} />
        <Row k="Event date" v={fmtDate(b.event_date)} />
        <Row k="Cancelled on" v={cancelledOn} />
        {noRefund ? noRefundDetail() : refundDetail()}
        {policyPointer}

        {pdfError && <p className="text-xs text-red-600 mt-3">{pdfError}</p>}
        <div className="flex flex-wrap gap-2 mt-5">
          <button
            type="button"
            onClick={viewFullReceipt}
            disabled={pdfBusy}
            className="bg-amber text-[#170D0B] text-sm font-semibold px-4 py-2 rounded-lg hover:brightness-110 transition disabled:opacity-60"
          >
            {pdfBusy ? "Generating…" : "View Full Receipt"}
          </button>
        </div>
      </div>

      <div ref={fullRef} className="hidden print:block text-stone-900">
        <img src="/paxo-icon.png" alt="Paxo" className="h-10 w-10 rounded-lg mb-3" />
        <h2 className="font-display text-xl font-semibold text-stone-900">Cancellation refund receipt</h2>
        <p className="text-xs font-semibold text-[#9a5f0f] mb-3">{b.booking_ref}</p>

        <Row k="Venue" v={b.venues?.name} />
        <Row k="Event date" v={fmtDate(b.event_date)} />
        <Row k="Cancelled on" v={cancelledOn} />

        <div className="h-3" />
        {noRefund ? noRefundDetail() : refundDetail()}

        <div className="h-3" />
        <Row k="Name" v={b.contact_name} />
        <Row k="Mobile" v={b.contact_mobile} />
        <Row k="Email" v={b.contact_email} />
        {policyPointer}
      </div>
    </div>
  );
}

function fmtTime(t) {
  if (!t) return "";
  const [h, m] = t.split(":");
  const hour = Number(h);
  const ampm = hour >= 12 ? "PM" : "AM";
  const h12 = hour % 12 || 12;
  return `${h12}:${m} ${ampm}`;
}

function fmtDate(d) {
  if (!d) return "";
  const parsed = new Date(`${d}T00:00:00`);
  return Number.isNaN(parsed.getTime())
    ? d
    : parsed.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

// "2 weeks ago" style relative timestamp for public reviews.
function timeAgo(dateStr) {
  if (!dateStr) return "";
  const diffMs = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks} week${weeks === 1 ? "" : "s"} ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.floor(days / 365);
  return `${years} year${years === 1 ? "" : "s"} ago`;
}

// Customer booking journey. Returns the index (0-3) of the current stage, or
// null for states that aren't part of the numbered flow (rejected / other).
const BOOKING_STAGES = ["Request Sent", "Accepted", "Payment & Menu", "Confirmed"];
const STAGE_MESSAGES = [
  "Your booking request has been sent. We'll notify you once the venue responds.",
  "Accepted! Complete payment to confirm your booking.",
  "Payment received — now finalize your menu.",
  "All set! Your booking is fully confirmed.",
];

const tierPercent = (tier) => (tier === "20pct" ? 20 : tier === "50pct" ? 50 : 100);

// Preset cancellation reasons; the last pre-fills nothing and asks for free text.
const CANCEL_OTHER = "Other (please specify)";
const CANCEL_REASONS = [
  "Change of plans",
  "Found a better offer elsewhere",
  "Booked by mistake",
  "Venue no longer suitable for my event",
  "Budget constraints",
  CANCEL_OTHER,
];

function bookingStage(b) {
  if (b.status === "pending") return 0;
  if (b.status === "accepted") return 1;
  if (b.status === "confirmed") return b.menu_finalized_at ? 3 : 2;
  return null;
}

function BookingStepper({ stage }) {
  return (
    <ol className="flex items-start mt-4">
      {BOOKING_STAGES.map((label, i) => {
        // The step the customer is on now reads as "current" (amber) — including
        // the terminal "Confirmed" step once the booking is fully confirmed.
        const state = i === stage ? "current" : i < stage ? "done" : "todo";
        // Gold = the step you're on now. Lavender = done or not yet reached.
        const ring =
          state === "current"
            ? "bg-amber text-[#170D0B] border-amber step-active-glow"
            : state === "done"
            ? "bg-haze/25 text-ink border-haze/40"
            : "bg-transparent text-haze border-white/15";
        const line = i < stage ? "bg-haze/40" : "bg-white/10";
        const text =
          state === "current" ? "text-amber font-semibold" : state === "done" ? "text-haze" : "text-haze";
        return (
          <li key={label} className="flex-1 flex flex-col items-center">
            <div className="flex items-center w-full">
              <div
                className={`shrink-0 w-7 h-7 rounded-full border flex items-center justify-center text-[11px] font-semibold ${ring}`}
              >
                {state === "done" ? "✓" : i + 1}
              </div>
              {i < BOOKING_STAGES.length - 1 && <div className={`h-0.5 flex-1 ${line}`} />}
            </div>
            <span className={`mt-1.5 text-[10px] text-center leading-tight ${text}`}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

// Venue photos come from user-supplied URLs, some of which are dead. On a
// load failure, take the <img> out of the layout so only its gradient
// fallback shows — no native broken-image icon or alt text. onLoad clears it
// again because the hero carousel reuses a single <img> across venues.
const heroImageOf = (v) => v.venue_images?.[0]?.image_url || v.cover_image_url;
const hideBrokenImg = (e) => {
  e.currentTarget.style.display = "none";
};
const restoreImg = (e) => {
  e.currentTarget.style.display = "";
};

function VenueCardSkeleton() {
  return (
    <div className="rounded-2xl overflow-hidden bg-cg-card border border-cg-line animate-pulse">
      <div className="w-full h-48 bg-cg-line/60" />
      <div className="p-4">
        <div className="h-4 bg-cg-line rounded w-2/3 mb-2" />
        <div className="h-3 bg-cg-line rounded w-1/3 mb-3" />
        <div className="h-3 bg-cg-line rounded w-full mb-1" />
        <div className="h-3 bg-cg-line rounded w-5/6" />
      </div>
    </div>
  );
}

// Customer Help & support — grouped, expand-on-tap Q&A. Content mirrors the
// published Booking, Payment, Cancellation & Partner Policy (v3) so this
// never states a number that disagrees with the checkout terms or the PDF.
const CUSTOMER_FAQ_SECTIONS = [
  {
    title: "How PAXO works",
    items: [
      {
        q: "How do I actually book a venue?",
        a: "Browse venues, open one you like, and pick a package. Send a booking request for your date — the venue then has up to a few hours to accept or reject it (how long depends on how soon your event is). Once they accept, you pay a deposit through PAXO to confirm, and pay the rest directly to the venue when you arrive.",
      },
      {
        q: "Why is my deposit 20% for one booking and 50% for another?",
        a: "It's based on how far away your event is when you send the request, not your guest count. More than 72 hours away → 20% deposit, refundable under the cancellation policy. 72 hours or less away → 50% deposit, non-refundable. You'll see which one applies as you fill out the request form.",
      },
      {
        q: "How long does a venue have to respond to my request?",
        a: "Up to 4 hours (1 hour if your event is within 72 hours), and never later than 2 hours before the event. If they don't respond in time, the request expires automatically and you're free to try elsewhere — you're not charged.",
      },
    ],
  },
  {
    title: "Payment",
    items: [
      {
        q: "When do I pay the rest of the bill?",
        a: "Directly at the venue, in person — unless you've already paid the full amount. The deposit through PAXO is only ever part of the total.",
      },
      {
        q: "What if I don't pay my deposit in time?",
        a: "Once a venue accepts your request, you have a payment window to pay: 4 hours (2 hours if your event is within 72 hours), and never later than 1 hour before the event. If it lapses, the request simply expires — this is different from a no-show and doesn't count against your account.",
      },
    ],
  },
  {
    title: "Cancellations & refunds",
    items: [
      {
        q: "Can I cancel a confirmed booking?",
        a: "Yes, if you booked more than 72 hours ahead — how much of your deposit comes back depends on how close it is to the event, and the payment gateway's fee is deducted from the refund. See the full breakdown below. Bookings made within 72 hours of the event are non-refundable. If a venue declines, cancels or doesn't respond, you get back everything you paid.",
      },
      {
        q: "How long does a refund take?",
        a: "Approved refunds are credited back to your original payment method within 7–10 business days.",
      },
    ],
  },
  {
    title: "At the event",
    items: [
      {
        q: "What if more guests show up than I booked for?",
        a: "That's handled at the venue's own discretion — extra charges may apply as per that venue's policy, on top of the amount you already booked and paid a deposit for.",
      },
      {
        q: "My package includes alcohol. Do I need to carry ID?",
        a: ALCOHOL_NOTICE,
      },
    ],
  },
];

function FaqAccordion({ sections }) {
  const [openId, setOpenId] = useState(null);
  return (
    <div className="flex flex-col gap-6">
      {sections.map((section) => (
        <div key={section.title}>
          <p className="text-sm font-semibold text-ink mb-2">{section.title}</p>
          <div className="border border-white/10 rounded-2xl divide-y divide-white/10 overflow-hidden bg-surface shadow-card">
            {section.items.map((item) => {
              const id = `${section.title}::${item.q}`;
              const isOpen = openId === id;
              return (
                <div key={id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenId(isOpen ? null : id)}
                    className="w-full flex items-start justify-between gap-3 text-left px-4 py-3.5 hover:bg-white/5"
                  >
                    <span className="text-sm font-medium text-ink">{item.q}</span>
                    <span className="text-haze/70 text-sm leading-5 shrink-0" aria-hidden="true">
                      {isOpen ? "−" : "+"}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="px-4 pb-4">
                      <p className="text-sm text-haze leading-relaxed">{item.a}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function App() {
  // Forces a re-render every 30s so minutesLeft()-driven countdowns (payment
  // window, etc.) tick down live instead of freezing until an unrelated
  // re-render — minutesLeft() already computes fresh off Date.now(), this
  // just makes sure something asks it to recompute periodically.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  // Limited-time offers: one shared feed (database clock) used by every screen. withOffer() prices a package at the
  // larger of its saved discount and the running offer; the server still decides the real price.
  const offerFeed = useOfferFeed(fetchOfferRows);
  const withOffer = (p) => applyOffer(p, offerFeed.state, offerFeed.nowMs);
  const [offerRefusal, setOfferRefusal] = useState(""); // the server's "offer no longer available" message
  const [checkoutOfferSeen, setCheckoutOfferSeen] = useState(null); // offer id showing on the booking form
  const [offerEndedNotice, setOfferEndedNotice] = useState(false);

  // /about, /terms, /privacy, /refund and /contact are real URLs (also served as static HTML by scripts/make-about.mjs);
  // every other screen keeps the app's own screen state
  const PAGE_PATHS = { about: "/about", terms: "/terms", privacy: "/privacy", refund: "/refund", contact: "/contact" };
  const pathScreen = () => {
    const p = window.location.pathname.replace(/\/+$/, "");
    return Object.keys(PAGE_PATHS).find((k) => PAGE_PATHS[k] === p) || null;
  };
  // A /v/<code> share link opens on a small "Opening venue…" screen, never on the home page.
  const [screen, setScreen] = useState(() => pathScreen() || (/^\/v\/[A-Za-z0-9]+\/?$/.test(window.location.pathname) ? "opening" : "browse"));
  useEffect(() => {
    const here = pathScreen();
    const isPage = Object.prototype.hasOwnProperty.call(PAGE_PATHS, screen);
    if (isPage && here !== screen) window.history.pushState(null, "", PAGE_PATHS[screen]);
    if (!isPage && here) window.history.replaceState(null, "", "/");
    const desc = document.querySelector('meta[name="description"]');
    // an invalid share link is kept out of search results (the server cannot know it is invalid, so it answers 200)
    document.querySelectorAll('meta[data-not-found-robots]').forEach((m) => m.remove());
    if (screen === "notFound") {
      const m = document.createElement("meta");
      m.setAttribute("name", "robots");
      m.setAttribute("content", "noindex, nofollow");
      m.setAttribute("data-not-found-robots", "");
      document.head.appendChild(m);
    }
    if (screen === "about") {
      document.title = ABOUT_PAGE_TITLE;
      if (desc) desc.setAttribute("content", ABOUT_DESCRIPTION);
      window.scrollTo(0, 0);
    } else if (LEGAL_PAGES[screen]) {
      document.title = LEGAL_PAGES[screen].pageTitle;
      if (desc) desc.setAttribute("content", LEGAL_PAGES[screen].description);
      window.scrollTo(0, 0);
    } else if (screen === "notFound") {
      document.title = "Link not valid | PAXO";
      window.scrollTo(0, 0);
    } else {
      document.title = "Paxo — Book venues without the wait";
      if (desc) desc.setAttribute("content", "PAXO lets groups book unlimited food and drinks party packages at restaurants, bars and clubs in Delhi NCR.");
    }
  }, [screen]);
  useEffect(() => {
    const onPop = () => setScreen((s) => pathScreen() || (Object.prototype.hasOwnProperty.call(PAGE_PATHS, s) ? "browse" : s));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // Party Pool: the safe public list from party_public() (paid-seat counts only)
  const [parties, setParties] = useState([]);
  const [partiesLoading, setPartiesLoading] = useState(false);
  const [partiesError, setPartiesError] = useState("");
  const [selectedPartyId, setSelectedPartyId] = useState(null);
  // Every screen renders in normal document flow (window/document is the
  // scroll owner, no inner scrollable container) — without this, a screen
  // change keeps whatever scroll offset the previous screen was at (e.g. the
  // auth form scrolled down for the on-screen keyboard), so the new screen
  // renders "shown down" instead of at the top.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);

  const [session, setSession] = useState(null); // { token, refreshToken, userId, email }
  const [authMode, setAuthMode] = useState("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [authLoading, setAuthLoading] = useState(false);

  const [resetMethod, setResetMethod] = useState("email"); // 'email' | 'phone'
  const [resetStep, setResetStep] = useState("request"); // 'request' | 'sent' | 'verify'
  const [resetEmail, setResetEmail] = useState("");
  const [resetPhone, setResetPhone] = useState("");
  const [resetOtp, setResetOtp] = useState("");
  const [resetNewPassword, setResetNewPassword] = useState("");
  const [resetError, setResetError] = useState("");
  const [resetLoading, setResetLoading] = useState(false);

  const [recoveryToken, setRecoveryToken] = useState(""); // set when returning from an email reset link
  const [recoveryRefreshToken, setRecoveryRefreshToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPasswordConfirm, setNewPasswordConfirm] = useState("");
  const [newPasswordError, setNewPasswordError] = useState("");
  const [newPasswordLoading, setNewPasswordLoading] = useState(false);

  const [venues, setVenues] = useState([]);
  const [venuesLoading, setVenuesLoading] = useState(false);
  const [venuesError, setVenuesError] = useState("");
  const [venuesLoaded, setVenuesLoaded] = useState(false); // true only after a load that succeeded
  const [selectedVenue, setSelectedVenue] = useState(null);
  const [notFoundVenue, setNotFoundVenue] = useState(false); // the not-found screen is for a /v/<code> venue link (shows "Venue not found")
  // Google Analytics 4 (src/ga4.js; the snippet is in index.html). The first page_view is sent by the snippet itself; after that, one
  // page_view per screen change (the app is a single page). Only the screen name goes with it: no venue, booking or user details.
  const gaFirstScreen = useRef(true);
  useEffect(() => {
    if (gaFirstScreen.current) {
      gaFirstScreen.current = false;
      return;
    }
    if (typeof window.paxoGaPageView === "function") window.paxoGaPageView(screen);
  }, [screen]);
  // which venue the WhatsApp buttons are about, for the whatsapp_click event's venue_slug (empty on every other screen)
  useEffect(() => {
    if (window.paxoGa) window.paxoGa.venue_slug = (screen === "venue" || screen === "request") && selectedVenue ? venueSlug(selectedVenue) : "";
  }, [screen, selectedVenue]);
  // Which of the venue's photos the detail-page hero is showing. Reset to the
  // cover photo whenever a different venue is opened.
  const [venuePhotoIndex, setVenuePhotoIndex] = useState(0);
  // QR/share deep links — /v/<venue_view_code> and /invite/friend/<invite_friend_code>,
  // parsed once on load and resolved against `venues` once it's fetched.
  const [pendingDeepLink, setPendingDeepLink] = useState(() => {
    const path = window.location.pathname;
    const view = path.match(/^\/v\/([A-Za-z0-9]+)$/);
    if (view) return { field: "venue_view_code", code: view[1], viaFriend: false };
    const friend = path.match(/^\/invite\/friend\/([A-Za-z0-9]+)$/);
    if (friend) return { field: "invite_friend_code", code: friend[1], viaFriend: true };
    return null;
  });
  const [viaFriendInvite, setViaFriendInvite] = useState(false);
  const [reviewPkg, setReviewPkg] = useState(null); // package whose "Review Menu" modal is open
  const [copiedVenueId, setCopiedVenueId] = useState(null); // venue id whose share link was just clipboard-copied
  const [bookingTypes, setBookingTypes] = useState([]);
  const [myBookings, setMyBookings] = useState([]);
  const [myBookingsError, setMyBookingsError] = useState("");
  const [payingBookingId, setPayingBookingId] = useState(null);
  const [payProvider, setPayProvider] = useState({ provider: "razorpay", mode: null });
  const [payError, setPayError] = useState({}); // keyed by booking id
  const [payAckId, setPayAckId] = useState(null); // booking id showing the partial-payment acknowledgement
  const [fbDraft, setFbDraft] = useState({}); // { [bookingId]: { rating, comment } }
  const [fbBusyId, setFbBusyId] = useState(null);
  const [fbError, setFbError] = useState({}); // keyed by booking id
  const [fbOpenId, setFbOpenId] = useState(null); // booking id whose feedback form is expanded after a skip
  const [receiptId, setReceiptId] = useState(null); // booking id whose receipt modal is open
  const [refundReceiptId, setRefundReceiptId] = useState(null); // booking id whose refund receipt modal is open
  // "Your Menu" — a single flow for both first-ever selection and every later
  // edit, split into two independently-submitted groups, Food and Beverage.
  const [yourMenuId, setYourMenuId] = useState(null); // booking id whose "Your Menu" screen is open
  const [foodPicks, setFoodPicks] = useState({}); // { [category_kind]: menu_item_id[] }
  const [foodBusy, setFoodBusy] = useState(false);
  const [foodError, setFoodError] = useState("");
  const [foodSuccess, setFoodSuccess] = useState("");
  const [foodConfirmKinds, setFoodConfirmKinds] = useState(null); // under-filled category_kinds awaiting soft confirm, or null
  const [bevPicks, setBevPicks] = useState({});
  const [bevBusy, setBevBusy] = useState(false);
  const [bevError, setBevError] = useState("");
  const [bevSuccess, setBevSuccess] = useState("");
  const [bevConfirmKinds, setBevConfirmKinds] = useState(null);


  // Cancel booking — its own standalone control.
  const [confirmedCancelConfirming, setConfirmedCancelConfirming] = useState(null); // booking id showing the irreversible-cancel confirmation
  const [confirmedCancelBusy, setConfirmedCancelBusy] = useState(false);
  const [confirmedCancelError, setConfirmedCancelError] = useState("");

  const [pendingPackage, setPendingPackage] = useState(null); // { venue, pkg } saved when booking is requested before login

  const [cancelId, setCancelId] = useState(null); // pending booking whose cancel form is open
  const [cancelPreset, setCancelPreset] = useState(""); // selected preset reason
  const [cancelReason, setCancelReason] = useState(""); // editable reason text sent to the DB
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const [disclosureBusy, setDisclosureBusy] = useState(null); // `${bookingId}:${response}` while saving
  const [disclosureError, setDisclosureError] = useState({}); // { [bookingId]: message }
  const [addonOfferBusy, setAddonOfferBusy] = useState(null); // `${addonRequestId}:${decision}` while saving
  const [addonOfferError, setAddonOfferError] = useState({}); // { [addonRequestId]: message }
  const [bookingsTab, setBookingsTab] = useState("all"); // My requests status filter

  const [heroIndex, setHeroIndex] = useState(2); // home arc starts on the 3rd venue, so cards show on both sides
  const [selectedCity, setSelectedCity] = useState(null);
  const [priceSort, setPriceSort] = useState(""); // '' | 'asc' | 'desc'
  // Cities customers can actually book in today, vs. ones shown so people
  // know we're expanding there but can't browse/book yet.
  const LAUNCHED_CITIES = ["Delhi", "Noida", "Gurugram"];
  const COMING_SOON_CITIES = ["Dehradun", "Jaipur", "Indore", "Pune", "Mumbai", "Goa"];
  const CITIES = [...LAUNCHED_CITIES, ...COMING_SOON_CITIES];
  const [quizOpen, setQuizOpen] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const [profile, setProfile] = useState(null);
  const [profileForm, setProfileForm] = useState({ full_name: "", phone: "" });
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarError, setAvatarError] = useState("");

  const [settingsPassword, setSettingsPassword] = useState("");
  const [settingsPasswordConfirm, setSettingsPasswordConfirm] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [settingsLoading, setSettingsLoading] = useState(false);

  const [form, setForm] = useState({
    customer_name: "",
    contact_mobile: "",
    contact_email: "",
    package_id: "",
    booking_type_id: "",
    occasion_other: "",
    event_date: "",
    event_time: "",
    male_count: "",
    female_count: "",
    special_request: "",
    addon_ids: [],
    tc_agree: false,
  });
  const [submitError, setSubmitError] = useState("");
  const [submitLoading, setSubmitLoading] = useState(false);
  const [submitted, setSubmitted] = useState(null);
  // The booking case, deposit and refundability for the chosen date and time come from the database (India time).
  const [termsPreview, setTermsPreview] = useState(null);
  const [lateAckCreate, setLateAckCreate] = useState(false); // tick box on the request form (late bookings)
  const [payMobile, setPayMobile] = useState({}); // corrected mobile typed at payment time (Cashfree), by booking id
  const [payAckChecked, setPayAckChecked] = useState({}); // tick box before paying a late deposit, by booking id
  const [editQuotes, setEditQuotes] = useState({}); // booking id -> { can_edit } from the database
  const [cancelQuotes, setCancelQuotes] = useState({}); // booking id -> the exact refund quote from the database
  // One visible message per booking for the last save (success or error); it stays until the next action on that booking.
  const [notices, setNotices] = useState({});
  const setNotice = (id, n) => setNotices((m) => ({ ...m, [id]: n }));
  useEffect(() => {
    if (!form.event_date || !form.event_time || !session?.token) {
      setTermsPreview(null);
      return undefined;
    }
    let live = true;
    const t = setTimeout(() => {
      sb("/rest/v1/rpc/booking_terms_preview", {
        method: "POST",
        token: session.token,
        body: { p_date: form.event_date, p_time: form.event_time },
      })
        .then((r) => live && setTermsPreview(r))
        .catch(() => live && setTermsPreview(null));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [form.event_date, form.event_time, session?.token]);
  useEffect(() => {
    setLateAckCreate(false);
  }, [form.event_date, form.event_time, form.package_id]);

  const loadVenues = useCallback(async () => {
    setVenuesLoading(true);
    setVenuesError("");
    try {
      // Retried: during a brief database slowdown this (the heaviest anon query) can hit the 3 s anon statement
      // timeout and come back as a 500, while a retry a second later succeeds.
      const data = await withRetry(() =>
        sb(
          `/rest/v1/venues?select=${VENUE_SELECT}&booking_feedback.status=eq.submitted&status=eq.approved&is_live=eq.true&venue_images.order=sort_order.asc&order=created_at.desc`
        )
      );
      setVenues(data);
      setVenuesLoaded(true);
    } catch (e) {
      console.error(e);
      // Distinguish "the fetch failed" from "there are genuinely no venues" --
      // without this, a network/RLS/outage error rendered the exact same
      // "No venues in {city} yet." a customer would see for a real empty city.
      // Temporary failures (network / 5xx) get a plain message instead of the raw database error text.
      const temporary = !e?.status || e.status >= 500 || e.status === 408 || e.status === 429;
      setVenuesError(
        temporary ? "Couldn't load venues right now. Please check your connection and try again." : e.message || "Couldn't load venues. Please try again."
      );
    } finally {
      setVenuesLoading(false);
    }
  }, []);

  const loadBookingTypes = useCallback(async () => {
    try {
      const data = await sb("/rest/v1/booking_types?select=*&order=name.asc");
      setBookingTypes(data);
    } catch (e) {
      console.error(e);
    }
  }, []);

  const loadMyBookings = useCallback(async (token) => {
    setMyBookingsError("");
    try {
      const data = await sb(
        "/rest/v1/bookings?select=*," +
          "venues(name,city,area,venue_type,menu_categories(id,kind,menu_items(id,name,is_available)))," +
          "venue_packages(name,price_per_head,includes_alcohol,gst_mode,includes_dj,dj_notes,discount_percent,menu_quota_rules(category_kind,quota_count),package_item_pool(menu_item_id))," +
          "payments(payment_type,status,provider,amount,paid_at,razorpay_payment_id,cashfree_payment_id,refund_percent,refund_amount,refund_status,gateway_fee_deducted)," +
          "booking_feedback(id,rating,comment,status)," +
          "booking_menu_selections(menu_item_id)," +
          "booking_addon_requests(id,addon_name,addon_description,status,price,customer_responded_at)" +
          "&order=created_at.desc",
        { token }
      );
      setMyBookings(data);
      const confirmed = data.filter((b) => b.status === "confirmed");
      const quotes = await Promise.all(
        confirmed.map((b) =>
          sb("/rest/v1/rpc/booking_edit_quote", { method: "POST", token, body: { p_booking_id: b.id } })
            .then((q) => [b.id, q])
            .catch(() => [b.id, null])
        )
      );
      setEditQuotes(Object.fromEntries(quotes));
    } catch (e) {
      console.error(e);
      // Without this, a failed fetch (offline, RLS error, outage) rendered the
      // exact same "You haven't requested any bookings yet." a customer with a
      // genuinely empty history would see -- indistinguishable from their real
      // pending/confirmed bookings having "vanished".
      setMyBookingsError(e.message || "Couldn't load your requests. Please try again.");
    }
  }, []);

  // After Cashfree's checkout closes (or the customer comes back from a redirect) we do NOT believe the browser:
  // the server asks Cashfree whether the order was paid. A few short re-checks cover the moment between "paid" and "reported".
  async function confirmCashfreeOrder(orderId, bookingId) {
    const say = (msg) => setPayError((m) => ({ ...m, [bookingId]: msg }));
    for (let i = 0; i < 4; i++) {
      const result = await callFn("verify-cashfree-payment", session.token, { order_id: orderId });
      if (result.verified) { say(""); await loadMyBookings(session.token); return true; }
      if (!result.pending) { say(result.error || "The payment was not completed."); return false; }
      say(result.message || "Confirming your payment…");
      await new Promise((r) => setTimeout(r, 4000));
    }
    say("Your payment is still being confirmed. If money was taken, your booking will confirm on its own — check My Bookings in a minute.");
    await loadMyBookings(session.token);
    return false;
  }

  async function startCashfreePayment(booking, paymentType, prov) {
    // Cashfree needs a valid mobile: the saved one if it is valid, otherwise the corrected one typed in the pay block.
    const mobile = normalizeIndianMobile(booking.contact_mobile) || normalizeIndianMobile(payMobile[booking.id]);
    if (!mobile) throw new Error(MOBILE_ERROR);
    const order = await callFn("create-cashfree-order", session.token, {
      booking_id: booking.id,
      payment_type: paymentType,
      acknowledged_non_refundable: payAckChecked[booking.id] === true,
      contact_mobile: mobile,
    });
    const Cashfree = await loadCashfreeSdk();
    const cashfree = Cashfree({ mode: order.mode === "production" ? "production" : "sandbox" });
    // Modal checkout. When it closes we always ask the server what really happened.
    const outcome = await cashfree.checkout({ paymentSessionId: order.payment_session_id, redirectTarget: "_modal" });
    try {
      const ok = await confirmCashfreeOrder(order.order_id, booking.id);
      if (!ok && outcome?.error && !outcome.error.message?.toLowerCase().includes("order")) {
        // closed or declined: the booking is unchanged and can be paid again
        setPayError((m) => ({ ...m, [booking.id]: m[booking.id] || outcome.error.message || "The payment didn't go through. Please try again." }));
      }
    } finally {
      setPayingBookingId(null);
    }
  }

  // Razorpay Checkout. `paymentType` is "deposit" or "full"; the amount is
  // computed server-side by create-razorpay-order — never sent from here.
  async function startPayment(booking, paymentType) {
    setPayAckId(null);
    setPayError((m) => ({ ...m, [booking.id]: "" }));
    setPayingBookingId(booking.id);
    try {
      const prov = await getPaymentProvider();
      setPayProvider(prov);
      if (prov.provider === "cashfree") {
        await startCashfreePayment(booking, paymentType, prov);
        return;
      }
      if (!window.Razorpay) {
        throw new Error("Payment library didn't load — please refresh and try again.");
      }
      const order = await callFn("create-razorpay-order", session.token, {
        booking_id: booking.id,
        payment_type: paymentType,
        acknowledged_non_refundable: payAckChecked[booking.id] === true,
      });

      const rzp = new window.Razorpay({
        key: order.key_id,
        amount: order.amount,
        currency: order.currency,
        order_id: order.order_id,
        name: "PAXO",
        description: `${paymentType === "full" ? "Full payment" : "Deposit"} — ${
          booking.venues?.name || "venue booking"
        }`,
        prefill: {
          name: booking.contact_name || profile?.full_name || "",
          email: booking.contact_email || session.email || "",
          contact: booking.contact_mobile || profile?.phone || "",
        },
        theme: { color: "#F5A623" },
        handler: async (response) => {
          try {
            const result = await callFn("verify-razorpay-payment", session.token, {
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
            if (result.verified) {
              setPayError((m) => ({ ...m, [booking.id]: "" }));
              await loadMyBookings(session.token);
            } else {
              setPayError((m) => ({
                ...m,
                [booking.id]: result.error || "We couldn't confirm that payment. Please try again.",
              }));
            }
          } catch (err) {
            setPayError((m) => ({
              ...m,
              [booking.id]: err.message || "We couldn't confirm that payment. Please try again.",
            }));
          } finally {
            setPayingBookingId(null);
          }
        },
        modal: {
          // Customer closed the popup without paying — just return them to the button.
          ondismiss: () => setPayingBookingId(null),
        },
      });

      rzp.on("payment.failed", (resp) => {
        setPayError((m) => ({
          ...m,
          [booking.id]: resp?.error?.description || "The payment didn't go through. Please try again.",
        }));
        setPayingBookingId(null);
      });

      rzp.open();
    } catch (err) {
      setPayError((m) => ({
        ...m,
        [booking.id]: err.message || "Couldn't start the payment. Please try again.",
      }));
      setPayingBookingId(null);
    }
  }

  // One booking_feedback row per booking (UNIQUE booking_id). Insert the first
  // time; if a "skipped" row already exists, the DB allows updating it to
  // "submitted" (one-way — submitted rows are immutable).
  async function saveFeedback(booking, existing, payload) {
    setFbError((m) => ({ ...m, [booking.id]: "" }));
    setNotice(booking.id, null);
    setFbBusyId(booking.id);
    try {
      if (existing?.id) {
        await sb(`/rest/v1/booking_feedback?booking_id=eq.${booking.id}`, {
          method: "PATCH",
          token: session.token,
          prefer: "return=minimal",
          body: payload,
        });
      } else {
        await sb("/rest/v1/booking_feedback", {
          method: "POST",
          token: session.token,
          prefer: "return=minimal",
          body: { booking_id: booking.id, ...payload },
        });
      }
      setFbOpenId(null);
      await loadMyBookings(session.token);
      setNotice(booking.id, {
        kind: "ok",
        text: feedbackOkText(payload?.status),
      });
    } catch (e) {
      setFbError((m) => ({ ...m, [booking.id]: saveErr("Your feedback wasn't saved.", e) }));
    } finally {
      setFbBusyId(null);
    }
  }

  function openCancel(booking) {
    setCancelId(booking.id);
    setCancelPreset("");
    setCancelReason("");
    setCancelError("");
  }

  function closeCancel() {
    setCancelId(null);
    setCancelPreset("");
    setCancelReason("");
    setCancelError("");
  }

  // Pick a preset reason: everything except "Other" pre-fills the editable field.
  function pickCancelPreset(value) {
    setCancelPreset(value);
    setCancelReason(value === CANCEL_OTHER || value === "" ? "" : value);
  }

  // Customer-side cancellation, pending bookings only. The DB
  // (protect_booking_core_fields) rejects any other transition and stamps
  // cancelled_at itself, so we only ever send status + reason.
  async function cancelBooking(booking) {
    const reason = cancelReason.trim();
    if (!reason) {
      setCancelError("Please give a reason for cancelling.");
      return;
    }
    setCancelBusy(true);
    setCancelError("");
    setNotice(booking.id, null);
    try {
      await sb(`/rest/v1/bookings?id=eq.${booking.id}`, {
        method: "PATCH",
        token: session.token,
        prefer: "return=minimal",
        body: { status: "cancelled", cancellation_reason: reason },
      });
      closeCancel();
      await loadMyBookings(session.token);
      setNotice(booking.id, { kind: "ok", text: CANCEL_PENDING_OK });
    } catch (e) {
      setCancelError(saveErr("Your request wasn't cancelled.", e));
    } finally {
      setCancelBusy(false);
    }
  }

  // Customer's response to a partner-disclosed venue conflict. "approved" keeps
  // the booking accepted and unlocks payment; "declined" is turned into a
  // rejection by a DB trigger (with a clear rejection_reason).
  async function respondToDisclosure(booking, response) {
    setDisclosureBusy(`${booking.id}:${response}`);
    setDisclosureError((m) => ({ ...m, [booking.id]: "" }));
    setNotice(booking.id, null);
    try {
      await sb(`/rest/v1/bookings?id=eq.${booking.id}`, {
        method: "PATCH",
        token: session.token,
        prefer: "return=minimal",
        body: { disclosure_response: response },
      });
      await loadMyBookings(session.token);
      setNotice(booking.id, {
        kind: "ok",
        text: disclosureOkText(response),
      });
    } catch (e) {
      setDisclosureError((m) => ({
        ...m,
        [booking.id]: saveErr("Your response wasn't saved.", e),
      }));
    } finally {
      setDisclosureBusy(null);
    }
  }

  // Customer's response to a venue's add-on availability/price offer.
  // "confirmed" locks it in (paid at the venue, alongside the package);
  // "customer_declined" removes it from the request — the rest of the
  // booking is unaffected.
  async function reviewAddonOffer(addonRequestId, decision, bookingId) {
    setAddonOfferBusy(`${addonRequestId}:${decision}`);
    setAddonOfferError((m) => ({ ...m, [addonRequestId]: "" }));
    setNotice(bookingId, null);
    try {
      await sb(`/rest/v1/booking_addon_requests?id=eq.${addonRequestId}`, {
        method: "PATCH",
        token: session.token,
        prefer: "return=minimal",
        body: { status: decision },
      });
      await loadMyBookings(session.token);
      setNotice(bookingId, {
        kind: "ok",
        text: addonOkText(decision),
      });
    } catch (e) {
      setAddonOfferError((m) => ({
        ...m,
        [addonRequestId]: saveErr("Your response wasn't saved.", e),
      }));
    } finally {
      setAddonOfferBusy(null);
    }
  }

  // Splits a booking's package quota rules into the two "Your Menu" groups.
  function menuGroupRules(booking) {
    const { rules } = bookingMenuContext(booking);
    return {
      foodRules: rules.filter((r) => FOOD_QUOTA_KINDS.includes(r.category_kind)),
      bevRules: rules.filter((r) => !FOOD_QUOTA_KINDS.includes(r.category_kind)),
    };
  }

  // A group with zero existing selections can always be picked for the first
  // time (any booking_type, any time). Once it has at least one selection,
  // further edits follow the same rule as guest count/cancel.
  function groupEligibility(booking, groupRules) {
    const existing = Array.isArray(booking.booking_menu_selections) ? booking.booking_menu_selections : [];
    const { kindByItemId } = bookingMenuContext(booking);
    const kinds = new Set(groupRules.map((r) => r.category_kind));
    const hasExisting = existing.some((s) => kinds.has(kindByItemId[s.menu_item_id]));
    if (!hasExisting) return { locked: false, isFirstTime: true };
    return { locked: !canEditConfirmedBooking(booking), isFirstTime: false };
  }

  function openYourMenu(booking) {
    const { rules, kindByItemId } = bookingMenuContext(booking);
    const picks = Object.fromEntries(rules.map((r) => [r.category_kind, []]));
    const existing = Array.isArray(booking.booking_menu_selections) ? booking.booking_menu_selections : [];
    existing.forEach((s) => {
      const kind = kindByItemId[s.menu_item_id];
      if (picks[kind]) picks[kind].push(s.menu_item_id);
    });
    const { foodRules, bevRules } = menuGroupRules(booking);
    setFoodPicks(Object.fromEntries(foodRules.map((r) => [r.category_kind, picks[r.category_kind] || []])));
    setBevPicks(Object.fromEntries(bevRules.map((r) => [r.category_kind, picks[r.category_kind] || []])));
    setFoodError("");
    setFoodSuccess("");
    setFoodConfirmKinds(null);
    setBevError("");
    setBevSuccess("");
    setBevConfirmKinds(null);
    setYourMenuId(booking.id);
    setReceiptId(null);
    setScreen("yourMenu");
  }

  // Disable-at-max, not auto-evict-oldest — the moment any item in a maxed-out
  // category is unchecked, the rest of that category becomes checkable again.
  function toggleFoodPick(kind, itemId, quota) {
    setFoodSuccess("");
    setFoodError("");
    setFoodPicks((m) => {
      const cur = m[kind] || [];
      if (cur.includes(itemId)) return { ...m, [kind]: cur.filter((x) => x !== itemId) };
      if (cur.length >= quota) return m;
      return { ...m, [kind]: [...cur, itemId] };
    });
  }
  function toggleBevPick(kind, itemId, quota) {
    setBevSuccess("");
    setBevError("");
    setBevPicks((m) => {
      const cur = m[kind] || [];
      if (cur.includes(itemId)) return { ...m, [kind]: cur.filter((x) => x !== itemId) };
      if (cur.length >= quota) return m;
      return { ...m, [kind]: [...cur, itemId] };
    });
  }

  async function saveMenuGroup(booking, group, { skipConfirm = false } = {}) {
    const isFood = group === "food";
    const { foodRules, bevRules } = menuGroupRules(booking);
    const rules = isFood ? foodRules : bevRules;
    const picks = isFood ? foodPicks : bevPicks;
    const setBusy = isFood ? setFoodBusy : setBevBusy;
    const setError = isFood ? setFoodError : setBevError;
    const setSuccess = isFood ? setFoodSuccess : setBevSuccess;
    const setConfirmKinds = isFood ? setFoodConfirmKinds : setBevConfirmKinds;

    if (isFood ? foodBusy : bevBusy) return; // already saving: ignore a second click
    if (!skipConfirm) {
      const underfilled = rules.filter((r) => (picks[r.category_kind] || []).length < r.quota_count);
      if (underfilled.length > 0) {
        setConfirmKinds(underfilled.map((r) => r.category_kind));
        return;
      }
    }
    setConfirmKinds(null);
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const selections = rules.flatMap((r) => picks[r.category_kind] || []);
      await callFn("update-booking-menu", session.token, {
        booking_id: booking.id,
        category_group: group,
        selections,
      });
      setSuccess(menuSavedText());
      await loadMyBookings(session.token);
    } catch (e) {
      setError(saveErr("Your menu wasn't saved.", e));
    } finally {
      setBusy(false);
    }
  }

  // Whether a confirmed booking can still be edited / cancelled online is decided by the database
  // (booking_edit_quote: confirmed, more than 24 hours before the event in India time).
  function canEditConfirmedBooking(b) {
    return !!editQuotes[b.id]?.can_edit;
  }

  // Opening the cancel screen asks the database for the exact refund; the same amount is sent back on confirm.
  async function openCancelQuote(booking) {
    setConfirmedCancelConfirming(booking.id);
    setConfirmedCancelError("");
    try {
      const q = await sb("/rest/v1/rpc/booking_cancel_quote", {
        method: "POST",
        token: session.token,
        body: { p_booking_id: booking.id, p_initiator: "customer" },
      });
      setCancelQuotes((m) => ({ ...m, [booking.id]: q }));
    } catch (e) {
      setConfirmedCancelError(e.message || "Couldn't work out your refund. Please try again.");
    }
  }

  async function cancelConfirmedBooking(booking) {
    const shown = cancelQuotes[booking.id];
    if (!shown) return;
    setConfirmedCancelBusy(true);
    setConfirmedCancelError("");
    try {
      await callFn("process-booking-refund", session.token, {
        booking_id: booking.id,
        initiated_by: "customer",
        expected_refund_amount: shown.refund_amount,
      });
      setConfirmedCancelConfirming(null);
      await loadMyBookings(session.token);
    } catch (e) {
      // The refund changed while the screen was open (a slab boundary passed): show the new amount, refund nothing.
      if (e.data?.quote) setCancelQuotes((m) => ({ ...m, [booking.id]: e.data.quote }));
      setConfirmedCancelError(e.message || "Couldn't cancel your booking. Please try again.");
    } finally {
      setConfirmedCancelBusy(false);
    }
  }

  const loadProfile = useCallback(async (token, userId) => {
    try {
      const [row] = await sb(`/rest/v1/profiles?id=eq.${userId}&select=full_name,phone,email,avatar_url`, { token });
      setProfile(row);
      setProfileForm({ full_name: row?.full_name || "", phone: row?.phone || "" });
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    // Still loading, the load failed, or there are no venues at all: wait. Never claim a link is invalid on an unknown.
    if (!pendingDeepLink || venues.length === 0) return;
    const match = venues.find((v) => v[pendingDeepLink.field] === pendingDeepLink.code);
    if (match) {
      openVenue(match, pendingDeepLink.viaFriend);
      setPendingDeepLink(null);
      // Clean the URL so refresh/back doesn't keep re-triggering the deep link.
      window.history.replaceState(null, "", "/");
      return;
    }
    // A real, finished load of a non-empty venue list that has no venue with this code: the link is not valid.
    if (!venuesLoaded || venuesLoading || venuesError) return;
    setPendingDeepLink(null);
    setNotFoundVenue(pendingDeepLink.field === "venue_view_code");
    setScreen("notFound");
  }, [venues, pendingDeepLink, venuesLoaded, venuesLoading, venuesError]);

  // /v/<code> opens straight away: look up just that one venue (a small query) instead of waiting for the whole venue list.
  // If this lookup fails, the venue list load below still resolves the link, as before.
  useEffect(() => {
    if (!pendingDeepLink || pendingDeepLink.field !== "venue_view_code") return undefined;
    let live = true;
    withRetry(() =>
      sb(
        `/rest/v1/venues?select=${VENUE_SELECT}&venue_view_code=eq.${pendingDeepLink.code}&booking_feedback.status=eq.submitted&status=eq.approved&is_live=eq.true&venue_images.order=sort_order.asc&limit=1`
      )
    )
      .then((rows) => {
        if (!live) return;
        setPendingDeepLink(null);
        if (rows && rows.length) {
          openVenue(rows[0], false);
          window.history.replaceState(null, "", "/");
          loadVenues(); // fill the venue list in the background
        } else {
          setNotFoundVenue(true);
          setScreen("notFound");
        }
      })
      .catch(() => {
        if (live) loadVenues();
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the signed-in user's token, read at call time (party_public needs auth.uid() in 'testers' mode)
  const partyTokenRef = useRef(null);
  partyTokenRef.current = session?.token || null;
  const loadParties = useCallback(async () => {
    setPartiesLoading(true);
    setPartiesError("");
    try {
      const rows = await sb("/rest/v1/rpc/party_public", { method: "POST", body: {}, token: partyTokenRef.current || undefined });
      setParties(rows || []);
    } catch (e) {
      setPartiesError("Could not load parties. Please try again.");
    } finally {
      setPartiesLoading(false);
    }
  }, []);

  // One api object for the party screens. It used to be a fresh {...} on every App render (the hero carousel and other
  // timers re-render App), and the party screens re-fetched and redrew whenever it changed. Now it changes only when the
  // sign-in or profile does.
  const partyApi = useMemo(() => ({ session, sb, callFn, profile }), [session, profile]);

  // Party Pool visibility switch (platform_settings.party_pool_visibility: off / testers / all). The database decides
  // (party_pool_access); this screen starts CLOSED, fails closed, and shows no party entry point until the answer is yes.
  // Keyed on the user id (not the session object) so a token refresh does not flip it off and on.
  const [partyAllowed, setPartyAllowed] = useState(false);
  const partyUserId = session?.userId || null;
  useEffect(() => {
    let alive = true;
    setPartyAllowed(false);
    sb("/rest/v1/rpc/party_pool_access", { method: "POST", body: {}, token: partyTokenRef.current || undefined })
      .then((ok) => alive && setPartyAllowed(ok === true))
      .catch(() => alive && setPartyAllowed(false));
    return () => { alive = false; };
  }, [partyUserId]);
  useEffect(() => {
    if (partyAllowed) return;
    setParties([]);
    setSelectedPartyId(null);
    setScreen((s) => (s === "parties" || s === "party" ? "browse" : s));
  }, [partyAllowed]);
  useEffect(() => {
    if (partyAllowed && (screen === "parties" || screen === "party")) loadParties();
  }, [partyAllowed, screen, loadParties, partyUserId]);

  useEffect(() => {
    if (screen === "browse") loadVenues();
    if (screen === "request") loadBookingTypes();
    if (screen === "myBookings" && session) loadMyBookings(session.token);
    if (screen === "profile" && session) loadProfile(session.token, session.userId);
  }, [screen, session, loadVenues, loadBookingTypes, loadMyBookings, loadProfile]);

  // Which gateway is on (drives the "Test mode" label). Refreshed whenever the customer opens My Bookings.
  useEffect(() => {
    let alive = true;
    getPaymentProvider().then((p) => alive && setPayProvider(p));
    return () => { alive = false; };
  }, [screen]);

  // Back from a Cashfree redirect (UPI app / 3-D Secure): ?cf_order=<order id>. Ask the server, then tidy the address bar.
  const cfReturnDone = useRef(false);
  useEffect(() => {
    if (!session || cfReturnDone.current) return;
    const orderId = new URLSearchParams(window.location.search).get("cf_order");
    if (!orderId) return;
    cfReturnDone.current = true;
    window.history.replaceState(null, "", window.location.pathname);
    setScreen("myBookings");
    (async () => {
      try { await callFn("verify-cashfree-payment", session.token, { order_id: orderId }); } catch (_e) { /* the list below shows the truth */ }
      await loadMyBookings(session.token);
    })();
  }, [session, loadMyBookings]);

  // Back from a Cashfree redirect for PARTY seats (UPI app / 3-D Secure): ?cf_party_order=<order id>.
  const cfPartyReturnDone = useRef(false);
  useEffect(() => {
    if (!session || cfPartyReturnDone.current) return;
    const orderId = new URLSearchParams(window.location.search).get("cf_party_order");
    if (!orderId) return;
    cfPartyReturnDone.current = true;
    window.history.replaceState(null, "", window.location.pathname);
    setScreen("myBookings");
    (async () => {
      try { await confirmPartyCashfree({ session, callFn }, orderId); } catch (_e) { /* the list below shows the truth */ }
      await loadMyBookings(session.token);
    })();
  }, [session, loadMyBookings]);

  // Keep the profile loaded in the background once signed in, so the booking form
  // can prefill the customer's name without a separate round trip.
  useEffect(() => {
    if (session) loadProfile(session.token, session.userId);
  }, [session, loadProfile]);

  // Hero venue arc: VenueArc auto-advances every 4 seconds (paused while a finger is on it).

  async function saveProfile(e) {
    e.preventDefault();
    setProfileError("");
    setProfileSaved(false);
    // A blank phone is allowed; a typed one must be a valid Indian mobile and is saved as its 10 digits.
    const phoneRaw = profileForm.phone.trim();
    const phoneNorm = phoneRaw ? normalizeIndianMobile(phoneRaw) : "";
    if (phoneRaw && !phoneNorm) {
      setProfileError(MOBILE_ERROR);
      return;
    }
    setProfileLoading(true);
    try {
      await sb(`/rest/v1/profiles?id=eq.${session.userId}`, {
        method: "PATCH",
        token: session.token,
        prefer: "return=minimal",
        body: { full_name: profileForm.full_name, phone: phoneNorm },
      });
      setProfileForm((f) => ({ ...f, phone: phoneNorm }));
      setProfileSaved(true);
    } catch (e) {
      setProfileError(e.message);
    } finally {
      setProfileLoading(false);
    }
  }

  async function handleAvatarUpload(file) {
    if (!file) return;
    setAvatarError("");
    setAvatarUploading(true);
    try {
      const url = await uploadAvatar(session.token, session.userId, file);
      await sb(`/rest/v1/profiles?id=eq.${session.userId}`, {
        method: "PATCH",
        token: session.token,
        prefer: "return=minimal",
        body: { avatar_url: url },
      });
      setProfile((p) => ({ ...(p || {}), avatar_url: url }));
    } catch (e) {
      setAvatarError(e.message || "Couldn't upload photo. Please try again.");
    } finally {
      setAvatarUploading(false);
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    setSettingsError("");
    setSettingsSaved(false);
    if (settingsPassword.length < 6) {
      setSettingsError("Password must be at least 6 characters.");
      return;
    }
    if (settingsPassword !== settingsPasswordConfirm) {
      setSettingsError("Passwords don't match.");
      return;
    }
    setSettingsLoading(true);
    try {
      await sb("/auth/v1/user", {
        method: "PUT",
        token: session.token,
        body: { password: settingsPassword },
      });
      setSettingsSaved(true);
      setSettingsPassword("");
      setSettingsPasswordConfirm("");
    } catch (e) {
      setSettingsError(e.message);
    } finally {
      setSettingsLoading(false);
    }
  }

  // Persists the session across reloads/tab closes — session state itself is
  // plain in-memory React state and doesn't survive a real page reload
  // (mobile back-navigation, hard refresh, reopening the tab/PWA) on its own.
  function persistSession(s) {
    setSession(s);
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(s));
    } catch {}
  }

  function logOut() {
    setSession(null);
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {}
    setMenuOpen(false);
    setScreen("auth");
  }

  // Restore a persisted session on load. Always exchanges the stored
  // refresh_token for a live access token rather than trusting the stored
  // access token blindly (it may already be expired — Supabase access
  // tokens last ~1h). Fails silently into the normal logged-out browse
  // screen on any error (expired/revoked refresh token, network error,
  // malformed stored value) — an expired session is routine, not an error
  // to surface. Never forces screen to "auth" here; the default "browse"
  // screen already covers both the in-flight and failed cases.
  useEffect(() => {
    let stored;
    try {
      stored = JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) || "null");
    } catch {
      stored = null;
    }
    if (!stored?.refreshToken) return;
    (async () => {
      try {
        const data = await sb("/auth/v1/token?grant_type=refresh_token", {
          method: "POST",
          body: { refresh_token: stored.refreshToken },
        });
        persistSession({
          token: data.access_token,
          refreshToken: data.refresh_token,
          userId: data.user.id,
          email: data.user.email,
        });
      } catch {
        try {
          localStorage.removeItem(SESSION_STORAGE_KEY);
        } catch {}
      }
    })();
  }, []);

  // Handle the redirect back from Google: Supabase appends tokens to the URL fragment
  // (#access_token=...&refresh_token=...) once the OAuth round-trip completes.
  useEffect(() => {
    if (!window.location.hash.includes("access_token")) return;
    const params = new URLSearchParams(window.location.hash.slice(1));
    const token = params.get("access_token");
    const refreshToken = params.get("refresh_token");
    const type = params.get("type");
    if (!token) return;
    if (type === "recovery") {
      setRecoveryToken(token);
      setRecoveryRefreshToken(refreshToken || "");
      setScreen("setNewPassword");
      window.history.replaceState(null, "", window.location.pathname);
      return;
    }
    (async () => {
      try {
        const user = await sb("/auth/v1/user", { token });
        persistSession({ token, refreshToken, userId: user.id, email: user.email });
        afterAuthSuccess();
        window.history.replaceState(null, "", window.location.pathname);
      } catch (e) {
        setAuthError(e.message);
      }
    })();
  }, []);

  function handleGoogleSignIn() {
    if (window.self !== window.top) {
      setAuthError(
        "Google sign-in can't complete inside this preview — it needs to run on the app's real deployed URL. Use email sign-in here for now."
      );
      return;
    }
    const redirectTo = window.location.href.split("#")[0];
    window.location.href = `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(
      redirectTo
    )}`;
  }

  async function requestEmailReset(e) {
    e.preventDefault();
    setResetError("");
    setResetLoading(true);
    try {
      const redirectTo = window.location.href.split("#")[0];
      await sb(`/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, {
        method: "POST",
        body: { email: resetEmail },
      });
      setResetStep("sent");
    } catch (e) {
      setResetError(e.message);
    } finally {
      setResetLoading(false);
    }
  }

  async function requestPhoneOtp(e) {
    e.preventDefault();
    setResetError("");
    setResetLoading(true);
    try {
      await sb("/auth/v1/otp", { method: "POST", body: { phone: resetPhone } });
      setResetStep("verify");
    } catch (e) {
      setResetError(e.message);
    } finally {
      setResetLoading(false);
    }
  }

  async function verifyPhoneOtpAndReset(e) {
    e.preventDefault();
    setResetError("");
    if (resetNewPassword.length < 6) {
      setResetError("Password must be at least 6 characters.");
      return;
    }
    setResetLoading(true);
    try {
      const verifyData = await sb("/auth/v1/verify", {
        method: "POST",
        body: { type: "sms", phone: resetPhone, token: resetOtp },
      });
      await sb("/auth/v1/user", {
        method: "PUT",
        token: verifyData.access_token,
        body: { password: resetNewPassword },
      });
      persistSession({
        token: verifyData.access_token,
        refreshToken: verifyData.refresh_token,
        userId: verifyData.user.id,
        email: verifyData.user.email,
      });
      afterAuthSuccess();
    } catch (e) {
      setResetError(e.message);
    } finally {
      setResetLoading(false);
    }
  }

  async function submitNewPassword(e) {
    e.preventDefault();
    setNewPasswordError("");
    if (newPassword.length < 6) {
      setNewPasswordError("Password must be at least 6 characters.");
      return;
    }
    if (newPassword !== newPasswordConfirm) {
      setNewPasswordError("Passwords don't match.");
      return;
    }
    setNewPasswordLoading(true);
    try {
      const user = await sb("/auth/v1/user", {
        method: "PUT",
        token: recoveryToken,
        body: { password: newPassword },
      });
      persistSession({ token: recoveryToken, refreshToken: recoveryRefreshToken, userId: user.id, email: user.email });
      afterAuthSuccess();
    } catch (e) {
      setNewPasswordError(e.message);
    } finally {
      setNewPasswordLoading(false);
    }
  }

  async function handleAuth(e) {
    e.preventDefault();
    setAuthError("");
    setAuthNotice("");
    setAuthLoading(true);
    try {
      if (authMode === "signup") {
        const signupData = await sb("/auth/v1/signup", {
          method: "POST",
          body: { email: authEmail, password: authPassword },
        });
        if (signupData.access_token) {
          // Email confirmation is off for this project — we already have a usable session.
          persistSession({
            token: signupData.access_token,
            refreshToken: signupData.refresh_token,
            userId: signupData.user.id,
            email: signupData.user.email,
          });
          afterAuthSuccess();
          return;
        }
        // Email confirmation is required before this account can log in.
        setAuthMode("login");
        setAuthNotice(`We sent a confirmation link to ${authEmail}. Verify it, then sign in below.`);
        return;
      }
      const data = await sb("/auth/v1/token?grant_type=password", {
        method: "POST",
        body: { email: authEmail, password: authPassword },
      });
      persistSession({ token: data.access_token, refreshToken: data.refresh_token, userId: data.user.id, email: data.user.email });
      afterAuthSuccess();
    } catch (e) {
      if (/email not confirmed/i.test(e.message)) {
        setAuthError("This email hasn't been confirmed yet. Check your inbox for the confirmation link, or resend it below.");
      } else {
        setAuthError(e.message);
      }
    } finally {
      setAuthLoading(false);
    }
  }

  async function resendConfirmation() {
    setAuthError("");
    setAuthNotice("");
    try {
      await sb("/auth/v1/resend", { method: "POST", body: { type: "signup", email: authEmail } });
      setAuthNotice("Confirmation email resent — check your inbox.");
    } catch (e) {
      setAuthError(e.message);
    }
  }

  function openVenue(v, viaFriend = false) {
    setSelectedVenue(v);
    setVenuePhotoIndex(0);
    setViaFriendInvite(viaFriend);
    setScreen("venue");
  }

  function afterAuthSuccess() {
    if (pendingPackage) {
      setSelectedVenue(pendingPackage.venue);
      setVenuePhotoIndex(0);
      startRequest(pendingPackage.pkg);
      setPendingPackage(null);
    } else {
      setScreen("browse");
    }
  }

  function selectPackage(pkg) {
    if (session) {
      startRequest(pkg);
    } else {
      setPendingPackage({ venue: selectedVenue, pkg });
      setScreen("auth");
    }
  }

  function startRequest(pkg) {
    setForm({
      customer_name: profile?.full_name || "",
      contact_mobile: profile?.phone || "",
      contact_email: profile?.email || session?.email || "",
      package_id: pkg.id,
      booking_type_id: "",
      occasion_other: "",
      event_date: "",
      event_time: "",
      male_count: "",
      female_count: "",
      special_request: "",
      addon_ids: [],
      tc_agree: false,
    });
    setSubmitError("");
    setSubmitted(null);
    setScreen("request");
  }

  async function submitRequest(e) {
    e.preventDefault();
    setSubmitError("");
    if (!form.customer_name.trim()) {
      setSubmitError("Enter your full name.");
      return;
    }
    const mobile = normalizeIndianMobile(form.contact_mobile);
    if (!mobile) {
      setSubmitError(MOBILE_ERROR);
      return;
    }
    if (!form.contact_email.trim()) {
      setSubmitError("Enter your email address.");
      return;
    }
    if (!form.booking_type_id) {
      setSubmitError("Select an occasion.");
      return;
    }
    const selectedBookingType = bookingTypes.find((t) => t.id === form.booking_type_id);
    if (selectedBookingType?.name === "Other" && !form.occasion_other.trim()) {
      setSubmitError("Please specify the occasion.");
      return;
    }
    const maleNum = parseInt(form.male_count, 10) || 0;
    const femaleNum = parseInt(form.female_count, 10) || 0;
    const headcount = maleNum + femaleNum;
    if (headcount < 1) {
      setSubmitError("Enter at least 1 guest across Male / Female.");
      return;
    }
    // Packages can set a guest-count band (e.g. "50-100 guests" for a large-format
    // package) -- match the same "0/missing = unrestricted" convention used for the
    // quiz matching (min_headcount || 1, max_headcount || 99999) so this can't be
    // submitted outside the range the package card itself advertises.
    const pkgMin = selectedPackage?.min_headcount || 1;
    const pkgMax = selectedPackage?.max_headcount || 99999;
    if (headcount < pkgMin || headcount > pkgMax) {
      setSubmitError(
        `${selectedPackage?.name || "This package"} is for ${pkgMin}–${
          selectedPackage?.max_headcount ? pkgMax : "∞"
        } guests. Adjust your guest count or pick a different package.`
      );
      return;
    }
    if (!form.event_time) {
      setSubmitError("Select a party slot timing.");
      return;
    }
    if (termsPreview && termsPreview.hours_to_event < 4) {
      setSubmitError("Bookings must be made at least 4 hours before the event.");
      return;
    }
    if (termsPreview?.booking_case === "late" && !lateAckCreate) {
      setSubmitError("Please tick the box to confirm this deposit is non-refundable.");
      return;
    }
    if (!form.tc_agree) {
      setSubmitError("Please agree to the Terms & Conditions before submitting.");
      return;
    }
    setSubmitLoading(true);
    try {
      if (form.customer_name.trim() !== (profile?.full_name || "")) {
        sb(`/rest/v1/profiles?id=eq.${session.userId}`, {
          method: "PATCH",
          token: session.token,
          prefer: "return=minimal",
          body: { full_name: form.customer_name.trim() },
        }).catch(() => {});
      }
      const [row] = await sb("/rest/v1/bookings", {
        method: "POST",
        token: session.token,
        prefer: "return=representation",
        body: {
          customer_id: session.userId,
          venue_id: selectedVenue.id,
          package_id: form.package_id,
          booking_type_id: form.booking_type_id || null,
          occasion_other: selectedBookingType?.name === "Other" ? form.occasion_other.trim() : null,
          event_date: form.event_date,
          event_time: form.event_time,
          male_count: maleNum || null,
          female_count: femaleNum || null,
          contact_name: form.customer_name.trim(),
          contact_mobile: mobile,
          contact_email: form.contact_email.trim(),
          special_request: form.special_request.trim() || null,
          // the offer the customer was looking at (only when one was showing); the server decides the real price
          ...(selectedOfferId ? { quoted_offer_id: selectedOfferId } : {}),
        },
      });
      if (form.addon_ids.length > 0) {
        const chosenAddons = (selectedVenue.venue_addons || []).filter((a) =>
          form.addon_ids.includes(a.id)
        );
        if (chosenAddons.length > 0) {
          // Add-on requests are best-effort: never block the booking itself if this fails.
          await sb("/rest/v1/booking_addon_requests", {
            method: "POST",
            token: session.token,
            prefer: "return=minimal",
            body: chosenAddons.map((a) => ({
              booking_id: row.id,
              venue_addon_id: a.id,
              addon_name: a.name,
              addon_description: a.description || null,
            })),
          }).catch((err) => console.error("Add-on request failed:", err));
        }
      }
      setSubmitted(row);
    } catch (e) {
      if (isOfferRefusal(e.message)) {
        // Nothing was booked. Refresh the offers (and so the prices), then show the server's message, which already
        // contains the new total. The customer decides whether to submit again; we never resubmit for them.
        await offerFeed.refresh();
        setOfferRefusal(e.message);
      } else {
        setSubmitError(e.message);
      }
    } finally {
      setSubmitLoading(false);
    }
  }

  const maleNum = parseInt(form.male_count, 10) || 0;
  const femaleNum = parseInt(form.female_count, 10) || 0;
  const headcountNum = maleNum + femaleNum;
  const preview =
    headcountNum > 0 && termsPreview && termsPreview.hours_to_event >= 4
      ? { bookingCase: termsPreview.booking_case, pct: termsPreview.deposit_percent / 100 }
      : null;
  // Live preview near the date/time fields — updates as soon as both are filled,
  // independent of guest count (unlike `preview` above, used in the summary panel).
  const selectedPackageRaw =selectedVenue?.venue_packages?.find((p) => p.id === form.package_id);
  const selectedPackage = selectedPackageRaw ? withOffer(selectedPackageRaw) : selectedPackageRaw;
  const selectedOfferId = selectedPackage?.offer?.offer_id || null;
  // The booking form remembers which offer it was showing. If that offer stops applying while the customer is still
  // on the form (it ended), say so in one line; the prices have already gone back to normal.
  useEffect(() => {
    if (screen !== "request") {
      setCheckoutOfferSeen(null);
      setOfferEndedNotice(false);
      return;
    }
    if (selectedOfferId) {
      setCheckoutOfferSeen(selectedOfferId);
      setOfferEndedNotice(false);
    } else if (checkoutOfferSeen) {
      setOfferEndedNotice(true);
      setCheckoutOfferSeen(null);
    }
  }, [screen, selectedOfferId, checkoutOfferSeen]);
  const negotiateGuests = (Number(form.male_count) || 0) + (Number(form.female_count) || 0);
  const selectedBookingType = bookingTypes.find((t) => t.id === form.booking_type_id);

  const statusColor = {
    pending: "bg-amber/15 text-amber border border-amber/30",
    accepted: "bg-amber/15 text-amber border border-amber/30",
    confirmed: "bg-haze/15 text-haze border border-haze/30",
    completed: "bg-haze/15 text-haze border border-haze/30",
    rejected: "bg-red-500/15 text-red-300 border border-red-400/30",
    cancelled: "bg-red-500/15 text-red-300 border border-red-400/30",
    unconfirmed: "bg-white/10 text-haze border border-white/15",
    no_show: "bg-red-500/15 text-red-300 border border-red-400/30",
  };

  const cheapestPrice = (v) =>
    v.venue_packages?.length ? Math.min(...v.venue_packages.map((p) => effectivePricePerHead(withOffer(p)))) : Infinity;

  const visibleVenues = venues
    .filter((v) => !selectedCity || v.city === selectedCity)
    .sort((a, b) => {
      if (!priceSort) return 0;
      const diff = cheapestPrice(a) - cheapestPrice(b);
      return priceSort === "desc" ? -diff : diff;
    });

  // "Cream and Gold" home page: only the home route ("browse") is restyled. Every number below comes from the live list.
  const isHome = screen === "browse";
  const allRatings = venues.flatMap((v) => (v.booking_feedback || []).map((r) => Number(r.rating)).filter((n) => n > 0));
  const avgRating = allRatings.length >= 5 ? (allRatings.reduce((a, b) => a + b, 0) / allRatings.length).toFixed(1) : "";
  const liveCityCount = new Set(venues.map((v) => v.city).filter(Boolean)).size;
  const lowestLivePrice = (() => {
    const prices = venues.map(cheapestPrice).filter((n) => Number.isFinite(n));
    return prices.length ? Math.min(...prices) : null;
  })();
  // Header link style: today's on every page, small uppercase over the hero on the home page.
  const navCls = (active, extra = "") =>
    `${extra} text-[11px] uppercase tracking-[0.18em] transition-colors ${active ? "text-cg-ink font-semibold" : "text-cg-muted hover:text-cg-ink"}`;
  const bookVenueBtn = (
    <button
      type="button"
      className="bg-cg-gold text-cg-ink text-xs sm:text-[13px] font-semibold px-4 py-2 rounded-full whitespace-nowrap paxo-gold-btn"
      onClick={isHome ? scrollToVenues : () => setScreen("browse")}
    >
      Book a venue
    </button>
  );

  if (screen === "auth") {
    const PROCESS_CHIPS = new Set([
      "Book your venue instantly",
      "Unlimited packages",
      "Select your menu",
      "Pay a small deposit, rest at venue",
      "Live booking status",
    ]);
    const chipsRow1 = ["Book your venue instantly", "Easy to use", "Unlimited packages", "Select your menu"];
    const chipsRow2 = ["Pay a small deposit, rest at venue", "Use anytime, anywhere", "Live booking status", "Rate your experience"];
    return (
      <div
        className="theme-cream relative min-h-screen bg-base text-ink flex flex-col justify-center px-6 py-10 overflow-hidden"
        style={{
          backgroundImage:
            "radial-gradient(60% 45% at 78% 8%, rgba(236,190,62,0.22), transparent 70%), radial-gradient(55% 40% at 12% 95%, rgba(236,190,62,0.12), transparent 70%)",
        }}
      >
        <style>{`
          @keyframes marquee-left { from { transform: translateX(0); } to { transform: translateX(-50%); } }
          @keyframes marquee-right { from { transform: translateX(-50%); } to { transform: translateX(0); } }
          .marquee-track { display: flex; width: max-content; gap: 12px; }
          .marquee-left { animation: marquee-left 22s linear infinite; }
          .marquee-right { animation: marquee-right 26s linear infinite; }
        `}</style>
        <div className="max-w-sm mx-auto w-full">
          <img src="/paxo-icon.png" alt="Paxo" className="h-12 w-12 rounded-xl mb-6" />
          <button
            type="button"
            className="text-sm text-haze hover:text-ink mb-6"
            onClick={() => {
              setPendingPackage(null);
              setScreen("browse");
            }}
          >
            ← Back to browsing
          </button>
          <h1 className="font-display font-bold leading-[0.95] tracking-tight mb-5">
            <span className="block text-5xl">
              <span className="text-ink">Book</span>{" "}
              <span className="text-amber">venues</span>
            </span>
            <span className="block text-5xl text-ink">without the wait</span>
          </h1>
        </div>

        <div className="w-full mb-5 flex flex-col gap-3">
          <div className="overflow-hidden">
            <div className="marquee-track marquee-left">
              {[...chipsRow1, ...chipsRow1].map((c, i) => (
                <span
                  key={i}
                  className={`whitespace-nowrap text-sm rounded-full px-4 py-2 ${
                    PROCESS_CHIPS.has(c)
                      ? "text-amber bg-white/5 border border-white/10"
                      : "text-ink/80 bg-white/5 border border-white/10"
                  }`}
                >
                  {c}
                </span>
              ))}
            </div>
          </div>
          <div className="overflow-hidden">
            <div className="marquee-track marquee-right">
              {[...chipsRow2, ...chipsRow2].map((c, i) => (
                <span
                  key={i}
                  className={`whitespace-nowrap text-sm rounded-full px-4 py-2 ${
                    PROCESS_CHIPS.has(c)
                      ? "text-amber bg-white/5 border border-white/10"
                      : "text-ink/80 bg-white/5 border border-white/10"
                  }`}
                >
                  {c}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="max-w-sm mx-auto w-full">
          <button
            type="button"
            onClick={handleGoogleSignIn}
            className="w-full bg-white text-stone-900 border border-stone-300 rounded-full px-5 py-3.5 text-sm font-semibold flex items-center justify-center gap-3 mb-4"
          >
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
            </svg>
            Continue with Google
          </button>

          <div className="flex items-center gap-3 mb-4">
            <div className="flex-1 h-px bg-white/15" />
            <span className="text-xs text-haze">or</span>
            <div className="flex-1 h-px bg-white/15" />
          </div>

          <form onSubmit={handleAuth} className="flex flex-col gap-3">
            <input
              type="email"
              required
              placeholder="Enter email address"
              className="bg-white/5 border border-white/15 rounded-full px-5 py-3.5 text-sm placeholder-haze/50 text-ink focus:outline-none focus:border-amber/60"
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Password"
              className="bg-white/5 border border-white/15 rounded-full px-5 py-3.5 text-sm placeholder-haze/50 text-ink focus:outline-none focus:border-amber/60"
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
            />
            {authNotice && <p className="text-amber text-sm px-1">{authNotice}</p>}
            {authError && (
              <div className="flex flex-col gap-1">
                <p className="text-red-300 text-sm px-1">{authError}</p>
                {/confirmed/i.test(authError) && (
                  <button type="button" className="text-amber text-xs text-left px-1" onClick={resendConfirmation}>
                    Resend confirmation email
                  </button>
                )}
              </div>
            )}
            {authMode === "login" && (
              <button
                type="button"
                className="text-amber text-xs text-right -mt-1"
                onClick={() => {
                  setResetError("");
                  setResetStep("request");
                  setScreen("forgot");
                }}
              >
                Forgot password?
              </button>
            )}
            <button
              disabled={authLoading}
              className="bg-amber text-[#170D0B] rounded-full px-5 py-3.5 text-sm font-semibold disabled:opacity-50 mt-1"
            >
              {authLoading ? "Please wait…" : authMode === "login" ? "Sign in" : "Create account"}
            </button>
          </form>

          <p className="text-center text-haze text-sm mt-6">
            {authMode === "login" ? "New here?" : "Already have an account?"}{" "}
            <button
              type="button"
              className="text-amber font-medium"
              onClick={() => {
                setAuthMode(authMode === "login" ? "signup" : "login");
                setAuthError("");
              }}
            >
              {authMode === "login" ? "Create account" : "Login"}
            </button>
          </p>

          <p className="text-center text-xs text-haze mt-4">
            Own a venue?{" "}
            <a href="https://partner.mypaxo.in" className="text-haze hover:text-ink transition-colors">
              Become a Partner
            </a>
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-3 gap-y-2" data-testid="legal-links-bar">
            <LegalLinks className="text-xs text-haze hover:text-amber transition-colors" />
          </div>
        </div>
      </div>
    );
  }

  if (screen === "forgot") {
    return (
      <div className="theme-cream min-h-screen bg-base text-ink flex flex-col justify-center px-6 py-16">
        <div className="max-w-sm mx-auto w-full">
          <button className="text-sm text-haze hover:text-ink mb-6" onClick={() => setScreen("auth")}>
            ← Back to sign in
          </button>
          <h1 className="font-black text-3xl mb-1">Reset your password</h1>
          <p className="text-haze text-sm mb-6">
            We'll help you set a new password using your email or phone number.
          </p>

          <div className="flex gap-2 mb-6">
            <button
              className={`flex-1 rounded-full py-2 text-sm font-medium ${
                resetMethod === "email" ? "bg-amber text-[#170D0B]" : "border border-white/15 text-haze"
              }`}
              onClick={() => {
                setResetMethod("email");
                setResetStep("request");
                setResetError("");
              }}
            >
              Email
            </button>
            <button
              className={`flex-1 rounded-full py-2 text-sm font-medium ${
                resetMethod === "phone" ? "bg-amber text-[#170D0B]" : "border border-white/15 text-haze"
              }`}
              onClick={() => {
                setResetMethod("phone");
                setResetStep("request");
                setResetError("");
              }}
            >
              Phone
            </button>
          </div>

          {resetMethod === "email" && resetStep === "request" && (
            <form onSubmit={requestEmailReset} className="flex flex-col gap-3">
              <input
                type="email"
                required
                placeholder="Enter email address"
                className="bg-white/5 border border-white/15 rounded-full px-5 py-3.5 text-sm placeholder-haze/50 text-ink focus:outline-none focus:border-amber/60"
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
              />
              {resetError && <p className="text-red-300 text-sm px-1">{resetError}</p>}
              <button
                disabled={resetLoading}
                className="bg-amber text-[#170D0B] rounded-full px-5 py-3.5 text-sm font-semibold disabled:opacity-50"
              >
                {resetLoading ? "Sending…" : "Send reset link"}
              </button>
            </form>
          )}

          {resetMethod === "email" && resetStep === "sent" && (
            <div className="border border-amber/30 bg-amber/10 rounded-xl p-4 text-sm text-ink">
              Check <span className="font-medium">{resetEmail}</span> for a reset link. Opening it will bring
              you back here to set a new password.
            </div>
          )}

          {resetMethod === "phone" && resetStep === "request" && (
            <form onSubmit={requestPhoneOtp} className="flex flex-col gap-3">
              <input
                type="tel"
                required
                placeholder="+91 98765 43210"
                className="bg-white/5 border border-white/15 rounded-full px-5 py-3.5 text-sm placeholder-haze/50 text-ink focus:outline-none focus:border-amber/60"
                value={resetPhone}
                onChange={(e) => setResetPhone(e.target.value)}
              />
              {resetError && <p className="text-red-300 text-sm px-1">{resetError}</p>}
              <button
                disabled={resetLoading}
                className="bg-amber text-[#170D0B] rounded-full px-5 py-3.5 text-sm font-semibold disabled:opacity-50"
              >
                {resetLoading ? "Sending…" : "Send code"}
              </button>
            </form>
          )}

          {resetMethod === "phone" && resetStep === "verify" && (
            <form onSubmit={verifyPhoneOtpAndReset} className="flex flex-col gap-3">
              <p className="text-haze text-xs -mt-1">Code sent to {resetPhone}</p>
              <input
                type="text"
                required
                placeholder="6-digit code"
                className="bg-white/5 border border-white/15 rounded-full px-5 py-3.5 text-sm placeholder-haze/50 text-ink focus:outline-none focus:border-amber/60"
                value={resetOtp}
                onChange={(e) => setResetOtp(e.target.value)}
              />
              <input
                type="password"
                required
                minLength={6}
                placeholder="New password"
                className="bg-white/5 border border-white/15 rounded-full px-5 py-3.5 text-sm placeholder-haze/50 text-ink focus:outline-none focus:border-amber/60"
                value={resetNewPassword}
                onChange={(e) => setResetNewPassword(e.target.value)}
              />
              {resetError && <p className="text-red-300 text-sm px-1">{resetError}</p>}
              <button
                disabled={resetLoading}
                className="bg-amber text-[#170D0B] rounded-full px-5 py-3.5 text-sm font-semibold disabled:opacity-50"
              >
                {resetLoading ? "Resetting…" : "Reset password"}
              </button>
            </form>
          )}
          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-3 gap-y-2" data-testid="legal-links-bar">
            <LegalLinks className="text-xs text-haze hover:text-amber transition-colors" />
          </div>
        </div>
      </div>
    );
  }

  if (screen === "setNewPassword") {
    return (
      <div className="theme-cream min-h-screen bg-base text-ink flex flex-col justify-center px-6 py-16">
        <div className="max-w-sm mx-auto w-full">
          <h1 className="font-black text-3xl mb-1">Set a new password</h1>
          <p className="text-haze text-sm mb-6">Choose a new password for your account.</p>
          <form onSubmit={submitNewPassword} className="flex flex-col gap-3">
            <input
              type="password"
              required
              minLength={6}
              placeholder="New password"
              className="bg-white/5 border border-white/15 rounded-full px-5 py-3.5 text-sm placeholder-haze/50 text-ink focus:outline-none focus:border-amber/60"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Confirm new password"
              className="bg-white/5 border border-white/15 rounded-full px-5 py-3.5 text-sm placeholder-haze/50 text-ink focus:outline-none focus:border-amber/60"
              value={newPasswordConfirm}
              onChange={(e) => setNewPasswordConfirm(e.target.value)}
            />
            {newPasswordError && <p className="text-red-300 text-sm px-1">{newPasswordError}</p>}
            <button
              disabled={newPasswordLoading}
              className="bg-amber text-[#170D0B] rounded-full px-5 py-3.5 text-sm font-semibold disabled:opacity-50"
            >
              {newPasswordLoading ? "Saving…" : "Save new password"}
            </button>
          </form>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-3 gap-y-2" data-testid="legal-links-bar">
            <LegalLinks className="text-xs text-haze hover:text-amber transition-colors" />
          </div>
        </div>
      </div>
    );
  }

  if (screen === "opening") {
    return (
      <div className="theme-cream min-h-screen bg-base text-ink flex flex-col items-center justify-center px-6 text-center" data-testid="venue-opening">
        <img src="/paxo-icon.png" alt="" width="64" height="64" className="mb-3" />
        <p className="font-cg text-3xl font-semibold tracking-wide text-cg-ink mb-5">PAXO</p>
        {venuesError ? (
          <>
            <p className="text-[16px] text-cg-muted mb-5" role="alert">
              We couldn't open this venue right now. Please check your connection and try again.
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <button type="button" className="rounded-full bg-cg-gold text-cg-ink text-sm font-semibold px-5 py-2.5" onClick={() => loadVenues()}>
                Try again
              </button>
              <button
                type="button"
                className="rounded-full border border-paxo-maroon text-paxo-maroon text-sm font-semibold px-5 py-2.5"
                onClick={() => {
                  setPendingDeepLink(null);
                  window.history.replaceState(null, "", "/");
                  setScreen("browse");
                }}
              >
                Explore venues
              </button>
            </div>
          </>
        ) : (
          <p className="text-[16px] text-cg-muted" role="status">
            Opening venue…
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="theme-cream min-h-screen bg-base text-ink pb-20 sm:pb-0">
      <header className="bg-cg-bg/95 backdrop-blur border-b border-cg-line sticky top-0 z-30">
        <div className={`${isHome ? "max-w-5xl" : "max-w-4xl"} mx-auto px-5 py-4 flex items-center justify-between`}>
          <div className="cursor-pointer flex items-center gap-2.5" onClick={() => setScreen("browse")}>
            <HeaderLogo />
          </div>
          {session ? (
            <nav className="flex items-center gap-4 text-sm relative">
              <div className="hidden sm:flex items-center gap-4">
                <button
                  className={navCls(screen === "browse")}
                  onClick={() => setScreen("browse")}
                >
                  Venues
                </button>
                {partyAllowed && (
                  <button
                    className={navCls(screen === "parties" || screen === "party")}
                    onClick={() => setScreen("parties")}
                  >
                    Parties
                  </button>
                )}
                <button
                  className={navCls(screen === "myBookings")}
                  onClick={() => setScreen("myBookings")}
                >
                  My bookings
                </button>
                <button
                  className={navCls(screen === "profile")}
                  onClick={() => setScreen("profile")}
                >
                  Profile
                </button>
              </div>
              {bookVenueBtn}
              <button
                className="w-8 h-8 rounded-full font-semibold flex items-center justify-center text-xs overflow-hidden shrink-0 bg-cg-card text-cg-ink border border-cg-line"
                onClick={() => setMenuOpen((v) => !v)}
              >
                {profile?.avatar_url ? (
                  <img src={profile.avatar_url} alt="" className="w-full h-full object-cover" />
                ) : (
                  (session.email || "?").slice(0, 1).toUpperCase()
                )}
              </button>
              {menuOpen && (
                <>
                  <div className="fixed inset-0 z-[5]" onClick={() => setMenuOpen(false)} />
                  <div className="absolute right-0 top-10 w-48 bg-surface text-ink rounded-xl border border-white/10 shadow-hero overflow-hidden z-10">
                    <p className="px-4 py-3 text-xs text-haze border-b border-white/10 truncate">{session.email}</p>
                    <button className="w-full text-left px-4 py-2.5 text-sm hover:bg-white/5" onClick={() => { setScreen("profile"); setMenuOpen(false); }}>
                      Profile
                    </button>
                    <button className="w-full text-left px-4 py-2.5 text-sm hover:bg-white/5" onClick={() => { setScreen("myBookings"); setMenuOpen(false); }}>
                      My bookings
                    </button>
                    <button className="w-full text-left px-4 py-2.5 text-sm hover:bg-white/5" onClick={() => { setScreen("settings"); setMenuOpen(false); }}>
                      Settings
                    </button>
                    <button className="w-full text-left px-4 py-2.5 text-sm hover:bg-white/5" onClick={() => { setScreen("help"); setMenuOpen(false); }}>
                      Help & support
                    </button>
                    <button className="w-full text-left px-4 py-2.5 text-sm text-red-300 hover:bg-white/5 border-t border-white/10" onClick={logOut}>
                      Log out
                    </button>
                  </div>
                </>
              )}
            </nav>
          ) : (
            <div className="flex items-center gap-4">
              <button
                className={navCls(screen === "browse", "hidden sm:inline")}
                onClick={() => setScreen("browse")}
              >
                Venues
              </button>
              {partyAllowed && (
                <button
                  className={navCls(screen === "parties" || screen === "party", "hidden sm:inline")}
                  onClick={() => setScreen("parties")}
                >
                  Parties
                </button>
              )}
              <button className={navCls(false, "hidden sm:inline")} onClick={() => setScreen("auth")}>
                My bookings
              </button>
              <button className={navCls(false, "hidden sm:inline")} onClick={() => setScreen("auth")}>
                Profile
              </button>
              <a
                href="https://partner.mypaxo.in"
                className="hidden md:inline text-xs text-cg-muted hover:text-cg-ink transition-colors"
              >
                Become a Partner
              </a>
              {bookVenueBtn}
              <button
                className="border border-cg-ink/40 text-cg-ink text-xs sm:text-[13px] font-semibold px-4 py-2 rounded-full"
                onClick={() => setScreen("auth")}
              >
                Sign in
              </button>
            </div>
          )}
        </div>
      </header>

      <main key={screen} className={isHome ? "" : "max-w-4xl mx-auto px-5 py-8"}>
        {screen === "parties" && partyAllowed && (
          <PartiesScreen
            parties={parties}
            loading={partiesLoading}
            error={partiesError}
            onRetry={loadParties}
            onOpen={(p) => {
              setSelectedPartyId(p.id);
              setScreen("party");
              window.scrollTo(0, 0);
            }}
          />
        )}

        {screen === "party" && partyAllowed && (
          <PartyDetailScreen
            party={parties.find((p) => p.id === selectedPartyId) || null}
            loading={partiesLoading}
            onBack={() => setScreen("parties")}
            api={partyApi}
            onNeedLogin={() => setScreen("auth")}
            onChanged={loadParties}
          />
        )}

        {screen === "browse" && (
          <div>
            <HomeHero
              venues={venues}
              active={venues.length ? heroIndex % venues.length : 0}
              onActiveChange={setHeroIndex}
              imageOf={heroImageOf}
              priceOf={(v) => (minPackagePrice(v, withOffer) != null ? inr(minPackagePrice(v, withOffer)) : "")}
              placeOf={(v) => `${v.area ? `${v.area}, ` : ""}${v.city}`}
              onOpen={(v) => v && openVenue(v)}
            />
            {venues.length > 0 && (
              <HomeStats
                cityCount={liveCityCount}
                lowestPrice={lowestLivePrice != null ? inr(lowestLivePrice) : ""}
                rating={avgRating}
                reviewCount={allRatings.length}
              />
            )}

            <div className="max-w-5xl mx-auto px-5 pt-16 pb-20">
            <div id="venue-list" className="scroll-mt-6">
              <Eyebrow>The venues</Eyebrow>
              <h2 className="font-cg font-semibold text-3xl sm:text-4xl text-cg-ink mb-2">Choose a venue</h2>
              <p className="text-cg-muted text-[15px] mb-6">Restaurants, cafés, bars, lounges and clubs — ready for your celebration.</p>
            </div>

            <div className="flex flex-wrap items-center gap-2 mb-6">
              <button
                className={`text-sm px-3.5 py-1.5 rounded-full border motion-ease ${
                  selectedCity === null ? "bg-paxo-maroon text-white border-paxo-maroon" : "border-cg-line bg-cg-card text-cg-muted hover:text-cg-ink"
                }`}
                onClick={() => setSelectedCity(null)}
              >
                All cities
              </button>
              {CITIES.map((c) => {
                const comingSoon = COMING_SOON_CITIES.includes(c);
                return (
                  <button
                    key={c}
                    className={`text-sm px-3.5 py-1.5 rounded-full border motion-ease flex items-center gap-1.5 ${
                      selectedCity === c ? "bg-paxo-maroon text-white border-paxo-maroon" : "border-cg-line bg-cg-card text-cg-muted hover:text-cg-ink"
                    }`}
                    onClick={() => setSelectedCity(c)}
                  >
                    {c}
                    {comingSoon && (
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full leading-none ${
                          selectedCity === c ? "bg-paxo-soon text-paxo-maroon" : "bg-paxo-soon text-paxo-maroon"
                        }`}
                      >
                        Soon
                      </span>
                    )}
                  </button>
                );
              })}
              <Select
                ariaLabel="Sort by price"
                wrapperClassName="sm:ml-auto"
                className="text-sm px-3.5 py-1.5 rounded-full border border-cg-line bg-cg-card text-cg-ink focus:outline-none focus:border-cg-gold"
                placeholderClassName="text-cg-muted"
                arrowClassName="text-cg-muted"
                value={priceSort}
                onChange={(v) => setPriceSort(v)}
                options={[
                  { value: "", label: "Sort by price" },
                  { value: "asc", label: "Price: low to high" },
                  { value: "desc", label: "Price: high to low" },
                ]}
              />
            </div>

            {venues.length > 0 && (
              <button
                type="button"
                onClick={() => setQuizOpen(true)}
                className="sm:hidden mb-4 inline-flex items-center gap-2 rounded-full border border-paxo-maroon text-paxo-maroon text-sm font-semibold pl-3.5 pr-4 py-2"
              >
                <Sparkles size={16} strokeWidth={2.5} />
                Find my venue
              </button>
            )}

            {selectedCity && COMING_SOON_CITIES.includes(selectedCity) ? (
              <div className="rounded-2xl border border-cg-line bg-cg-card p-8 text-center">
                <p className="font-cg text-2xl font-semibold text-cg-ink mb-2">
                  Coming soon to {selectedCity}
                </p>
                <p className="text-cg-muted text-sm max-w-md mx-auto mb-5">
                  We're live in Delhi, Noida and Gurugram right now, and {selectedCity} is next on
                  our list. Check back soon — or explore a city that's already open.
                </p>
                <button
                  type="button"
                  onClick={() => setSelectedCity(LAUNCHED_CITIES[0])}
                  className="bg-cg-gold text-cg-ink text-sm font-semibold px-5 py-2.5 rounded-full paxo-gold-btn transition"
                >
                  See what's live in {LAUNCHED_CITIES[0]}
                </button>
              </div>
            ) : venuesLoading ? (
              <div className="grid sm:grid-cols-2 gap-5">
                <VenueCardSkeleton />
                <VenueCardSkeleton />
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-5">
                {visibleVenues.map((v) => {
                  const reviews = v.booking_feedback || [];
                  const reviewCount = reviews.length;
                  const avgRating = reviewCount
                    ? reviews.reduce((sum, r) => sum + (r.rating || 0), 0) / reviewCount
                    : 0;
                  return (
                  <div
                    key={v.id}
                    className="cg-card group flex flex-col rounded-2xl overflow-hidden bg-cg-card border border-cg-line cursor-pointer hover:border-cg-gold shadow-[0_14px_30px_-22px_rgba(27,23,19,0.5)]"
                    onClick={(e) => openVenueWithMotion(e.currentTarget, v, openVenue, { photo: v.venue_images?.[0]?.image_url || v.cover_image_url })}
                  >
                    <div className="relative aspect-[16/10] shrink-0 overflow-hidden bg-[#1b1713]">
                      <img
                        src={v.venue_images?.[0]?.image_url || v.cover_image_url}
                        alt={v.name}
                        loading="lazy"
                        decoding="async"
                        onError={hideBrokenImg}
                        onLoad={restoreImg}
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                      {v.is_verified && (
                        <span className="absolute top-3 left-3 text-xs font-bold text-white bg-[#15803d] rounded-md px-2.5 py-1 shadow-md">
                          ✓ Verified
                        </span>
                      )}
                      {v.venue_view_code && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            shareVenueLink(v, () => {
                              setCopiedVenueId(v.id);
                              setTimeout(() => setCopiedVenueId((id) => (id === v.id ? null : id)), 2000);
                            });
                          }}
                          aria-label={`Share ${v.name}`}
                          title={copiedVenueId === v.id ? "Link copied!" : "Share this venue"}
                          className="absolute top-3 right-3 w-7 h-7 flex items-center justify-center rounded-full bg-[#1b1713]/85 border border-white/25 text-[#f8f5ee] hover:text-cg-golddark transition"
                        >
                          {copiedVenueId === v.id ? (
                            <span className="text-[10px] font-semibold text-cg-golddark">✓</span>
                          ) : (
                            <span className="text-xs leading-none">⤴</span>
                          )}
                        </button>
                      )}
                    </div>
                    <div className="p-4 flex flex-col flex-1">
                      <h3 className="font-cg text-[21px] font-semibold text-cg-ink leading-tight">{v.name}</h3>
                      <div className="flex items-center gap-2 mt-0.5">
                        <p className="text-[13px] text-cg-muted">
                          {v.area ? `${v.area}, ` : ""}
                          {v.city}
                        </p>
                        <a
                          href={directionsUrl(v)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-[12px] font-medium text-cg-goldtext hover:underline shrink-0"
                        >
                          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="inline-block w-3 h-3 mr-1 align-[-1px]">
                            <path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" />
                          </svg>
                          Directions
                        </a>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 mt-2">
                        {minPackagePrice(v, withOffer) != null && (
                          <p className="text-[15px] font-semibold rounded-lg px-2.5 py-1 bg-gradient-to-r from-paxo-maroon to-paxo-maroondeep text-paxo-maroonsoft">
                            From <span className="text-paxo-gold">{inr(minPackagePrice(v, withOffer))}</span> / head
                          </p>
                        )}
                        {(() => {
                          const best = venueBestOffer(v, offerFeed.state, offerFeed.nowMs);
                          return best ? <OfferTag percent={best.percent} endsAtMs={best.endsAtMs} nowMs={offerFeed.nowMs} variant="cream" /> : null;
                        })()}
                        {reviewCount > 0 && (
                          <p className="text-xs text-cg-muted">
                            ★ {avgRating.toFixed(1)} ({reviewCount})
                          </p>
                        )}
                      </div>
                      {v.venue_type && (
                        <p className="text-xs text-cg-muted mt-3">{v.venue_type}</p>
                      )}
                      <p className="text-sm text-cg-muted line-clamp-2 mt-1">{v.description}</p>
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {v.serves_alcohol && (
                          <span className="inline-block text-xs bg-cg-bg text-cg-muted px-2 py-0.5 rounded">
                            Serves alcohol
                          </span>
                        )}
                        {v.guest_capacity && (
                          <span className="inline-block text-xs bg-cg-bg text-cg-muted px-2 py-0.5 rounded">
                            Up to {v.guest_capacity} guests
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="mt-auto pt-0 w-full"
                        onClick={(e) => {
                          e.stopPropagation();
                          // Grow from the whole card (also for Enter/Space on this button).
                          openVenueWithMotion(e.currentTarget.closest(".cg-card"), v, openVenue, { photo: v.venue_images?.[0]?.image_url || v.cover_image_url });
                        }}
                      >
                        <span className="mt-4 block w-full bg-cg-gold text-cg-ink text-sm font-semibold py-2.5 rounded-full paxo-gold-btn motion-press">
                          View packages
                        </span>
                      </button>
                    </div>
                  </div>
                  );
                })}
                {visibleVenues.length === 0 && venuesError && (
                  <div className="col-span-2 text-sm">
                    <p className="text-red-700 mb-2">{venuesError}</p>
                    <button
                      type="button"
                      onClick={loadVenues}
                      className="text-cg-goldtext underline underline-offset-2"
                    >
                      Try again
                    </button>
                  </div>
                )}
                {visibleVenues.length === 0 && !venuesError && (
                  <p className="text-cg-muted text-sm col-span-2">No venues in {selectedCity} yet.</p>
                )}
              </div>
            )}
            <HomeSeoSection />
            </div>
            <HowBookingBand />
            <HomeClosing />
          </div>
        )}

        {screen === "venue" && selectedVenue && (
          <div>
            <button className="text-sm text-haze hover:text-ink mb-4" onClick={() => setScreen("browse")}>
              ← Back to venues
            </button>
            {viaFriendInvite && (
              <p className="text-sm text-amber bg-amber/10 border border-amber/30 rounded-xl px-4 py-2.5 mb-4">
                A friend thought you'd like {selectedVenue.name}.
              </p>
            )}
            {selectedVenue.on_hold && (
              <div className="border border-red-400/40 bg-red-500/10 rounded-xl px-4 py-3 mb-4">
                <p className="text-sm font-semibold text-red-200">
                  This venue isn't currently accepting new booking requests
                </p>
                <p className="text-xs text-red-200/80 mt-1">
                  You can still browse its packages and menu below. Check back later, or explore
                  other venues in the meantime.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCity(selectedVenue.city || "");
                    setScreen("browse");
                  }}
                  className="text-xs font-medium text-red-200 underline mt-2"
                >
                  Browse other venues in {selectedVenue.city || "your area"}
                </button>
              </div>
            )}
            {(() => {
              const photos = selectedVenue.venue_images?.length
                ? selectedVenue.venue_images
                : selectedVenue.cover_image_url
                ? [{ id: "cover", image_url: selectedVenue.cover_image_url }]
                : [];
              const activeIndex = photos.length
                ? Math.min(venuePhotoIndex, photos.length - 1)
                : 0;
              const activePhoto = photos[activeIndex];
              const hasMultiple = photos.length > 1;
              const openVenuePhotos = (opener, list, from) =>
                openPhotoViewer(
                  list.map((p, i) => ({ src: p.image_url, alt: `${selectedVenue.name}, photo ${i + 1}` })),
                  from,
                  opener,
                  (i) => setVenuePhotoIndex(i)
                );
              return (
                <div className="aspect-video mb-4 rounded-2xl overflow-hidden shadow-hero bg-gradient-to-br from-surface to-[#e4dcc8] relative">
                  <img
                    src={activePhoto?.image_url}
                    alt=""
                    onError={hideBrokenImg}
                    onLoad={restoreImg}
                    role="button"
                    tabIndex={0}
                    aria-label="Open photo full screen"
                    onClick={(e) => openVenuePhotos(e.currentTarget, photos, activeIndex)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openVenuePhotos(e.currentTarget, photos, activeIndex);
                      }
                    }}
                    className="w-full h-full object-cover cursor-zoom-in"
                  />
                  {hasMultiple && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setVenuePhotoIndex((i) => (i - 1 + photos.length) % photos.length)
                        }
                        className="absolute top-1/2 left-2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 text-white text-lg leading-none flex items-center justify-center hover:bg-black/70"
                        aria-label="Previous photo"
                      >
                        ‹
                      </button>
                      <button
                        type="button"
                        onClick={() => setVenuePhotoIndex((i) => (i + 1) % photos.length)}
                        className="absolute top-1/2 right-2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 text-white text-lg leading-none flex items-center justify-center hover:bg-black/70"
                        aria-label="Next photo"
                      >
                        ›
                      </button>
                      <div className="absolute bottom-2 left-0 right-0 flex justify-center gap-1.5">
                        {photos.map((p, i) => (
                          <button
                            type="button"
                            key={p.id}
                            onClick={() => setVenuePhotoIndex(i)}
                            aria-label={`Show photo ${i + 1}`}
                            className={`w-1.5 h-1.5 rounded-full transition-colors ${
                              i === activeIndex ? "bg-white" : "bg-white/40"
                            }`}
                          />
                        ))}
                      </div>
                    </>
                  )}
                </div>
              );
            })()}
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <h1 className="font-display text-3xl font-bold">{selectedVenue.name}</h1>
              {selectedVenue.is_verified && (
                <span className="text-xs font-bold text-white bg-[#15803d] rounded-md px-2.5 py-1">
                  ✓ Verified
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm text-haze mb-4">
              <span>
                {selectedVenue.address || `${selectedVenue.area}, ${selectedVenue.city}`}
              </span>
              {selectedVenue.venue_type && (
                <span className="text-xs bg-white/5 text-haze px-2 py-0.5 rounded">
                  {selectedVenue.venue_type}
                </span>
              )}
              {selectedVenue.guest_capacity && (
                <span className="text-xs bg-white/5 text-haze px-2 py-0.5 rounded">
                  Up to {selectedVenue.guest_capacity} guests
                </span>
              )}
            </div>
            <p className="text-ink/90 mb-6">{selectedVenue.description}</p>
            <h2 className="font-display text-xl font-semibold mb-3">Unlimited packages</h2>

            <VenueFullMenu venue={selectedVenue} />

            <div className="flex flex-col gap-3 mt-8">
              {[...(selectedVenue.venue_packages || [])]
                .sort((a, b) => (isPackageFeatured(b) ? 1 : 0) - (isPackageFeatured(a) ? 1 : 0))
                .map((p0) => {
                const p = withOffer(p0);
                return (
                <div
                  key={p.id}
                  className={`rounded-2xl p-4 flex items-start justify-between gap-4 bg-surface border shadow-card motion-ease ${
                    isPackageFeatured(p) ? "border-amber/60" : "border-white/10"
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="font-display font-semibold text-ink">{p.name}</p>
                      {isPackageFeatured(p) && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber text-[#170D0B]">
                          ★ Featured
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-haze">{p.description}</p>
                    <p className="text-xs text-haze mt-1">
                      {p.min_headcount}–{p.max_headcount || "∞"} guests
                      {p.duration_hours ? `   ${p.duration_hours} hrs` : ""}
                    </p>
                    {(() => {
                      const quotas = [...(p.menu_quota_rules || [])].sort((a, b) =>
                        a.category_kind.localeCompare(b.category_kind)
                      );
                      const food = quotas
                        .filter((q) => FOOD_QUOTA_KINDS.includes(q.category_kind))
                        .sort(
                          (a, b) =>
                            FOOD_QUOTA_KINDS.indexOf(a.category_kind) - FOOD_QUOTA_KINDS.indexOf(b.category_kind)
                        );
                      const bev = quotas.filter((q) => !FOOD_QUOTA_KINDS.includes(q.category_kind));
                      const line = (q) => (
                        <>
                          Choose <span className="text-amber font-semibold">{q.quota_count}</span>{" "}
                          {quotaLabel(q.category_kind, q.quota_count)}
                        </>
                      );
                      return (
                        <>
                          {food.length > 0 && (
                            <div className="mt-3">
                              <p className="text-xs font-semibold text-ink mb-0.5">Food</p>
                              <ul className="list-disc pl-4 text-xs text-haze flex flex-col gap-0.5">
                                {food.map((q) => (
                                  <li key={q.id}>{line(q)}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {bev.length > 0 && (
                            <div className="mt-3">
                              <p className="text-xs font-semibold text-ink mb-0.5">Beverages</p>
                              <ul className="list-disc pl-4 text-xs text-haze flex flex-col gap-0.5">
                                {bev.map((q) => (
                                  <li key={q.id}>{line(q)}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {p.inclusions?.length > 0 && (
                            <div className="mt-3">
                              <p className="text-xs font-semibold text-ink mb-0.5">Also included</p>
                              <ul className="list-disc pl-4 text-xs text-haze flex flex-col gap-0.5">
                                {p.inclusions.map((inc, i) => (
                                  <li key={`inc-${i}`}>{inc}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </>
                      );
                    })()}
                    {p.includes_alcohol && <AlcoholNotice className="mt-2" />}
                    <p
                      className={`text-xs mt-2 ${p.includes_dj ? "text-indigo-300" : "text-haze/60"}`}
                    >
                      {p.includes_dj ? "In-house DJ included" : "DJ not included with this package"}
                    </p>
                    {p.includes_dj && p.dj_notes?.trim() && (
                      <p className="text-xs mt-0.5 text-indigo-300/80" data-testid="dj-notes">
                        {p.dj_notes.trim()}
                      </p>
                    )}
                  </div>
                  <div className="text-right shrink-0 flex flex-col items-end gap-2">
                    {p.discount_percent > 0 ? (
                      <p className="font-semibold text-amber text-right">
                        <span className="line-through text-haze/50 font-normal text-xs block">
                          {inr(p.price_per_head)}
                        </span>
                        {inr(effectivePricePerHead(p))}{" "}
                        <span className="text-haze font-normal text-xs">
                          / head
                          <TaxSuffix pkg={p} city={selectedVenue.city} />
                        </span>
                        {p.offer ? (
                          <OfferNote offer={p.offer} nowMs={offerFeed.nowMs} />
                        ) : (
                          <span className="block text-paxo-offertext font-semibold text-xs">
                            {p.discount_percent}% off
                          </span>
                        )}
                      </p>
                    ) : (
                      <p className="font-semibold text-amber">
                        {inr(p.price_per_head)}{" "}
                        <span className="text-haze font-normal text-xs">
                          / head
                          <TaxSuffix pkg={p} city={selectedVenue.city} />
                        </span>
                      </p>
                    )}
                    <PriceNote pkg={p} city={selectedVenue.city} className="text-xs text-haze -mt-1" />
                    <button
                      disabled={selectedVenue.on_hold}
                      className="bg-amber text-[#170D0B] text-sm font-semibold px-4 py-2 rounded-xl hover:brightness-110 motion-press disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:brightness-100"
                      onClick={() => selectPackage(p)}
                    >
                      Select package
                    </button>
                    <button
                      type="button"
                      className="border border-paxo-maroon text-paxo-maroon font-medium hover:bg-paxo-maroon/10 text-sm px-4 py-2 rounded-xl transition"
                      onClick={() => setReviewPkg(p0)}
                    >
                      Drinks Included
                    </button>
                    <NegotiateButton venue={selectedVenue} pkg={p0} guests={negotiateGuests} date={form.event_date} />
                  </div>
                </div>
                );
              })}
            </div>

            <VenueReviews venue={selectedVenue} />
          </div>
        )}

        {screen === "request" && selectedVenue && !submitted && (
          <div className="max-w-lg">
            <button className="text-sm text-haze hover:text-ink mb-4" onClick={() => setScreen("venue")}>
              ← Back to {selectedVenue.name}
            </button>
            <h1 className="font-display text-3xl font-bold mb-4">Request a booking</h1>

            <div className="rounded-2xl p-4 bg-surface border border-white/10 text-sm mb-6">
              <p className="font-display font-semibold text-ink">{selectedVenue.name}</p>
              <p className="text-haze text-xs mb-2">
                {selectedVenue.area ? `${selectedVenue.area}, ` : ""}
                {selectedVenue.city}
              </p>
              <div className="flex justify-between text-xs text-haze pt-2 border-t border-white/10">
                <span className="text-amber font-semibold">{selectedPackage?.name}</span>
                <span className="text-amber font-semibold">
                  {inr(effectivePricePerHead(selectedPackage))} / person
                  <TaxSuffix pkg={selectedPackage} city={selectedVenue.city} />
                </span>
              </div>
              <PriceNote pkg={selectedPackage} city={selectedVenue.city} className="text-xs text-haze mt-1.5 text-right" />
              {selectedPackage?.offer && <OfferNote offer={selectedPackage.offer} nowMs={offerFeed.nowMs} className="mt-1.5 text-right" />}
              {offerEndedNotice && (
                <p className="text-xs text-amber mt-2 text-right" data-testid="offer-ended-notice">{OFFER_ENDED_NOTICE}</p>
              )}
            </div>

            <form onSubmit={submitRequest} className="flex flex-col gap-4">
              <div>
                <label className="text-sm font-medium block mb-1">Full name</label>
                <input
                  type="text"
                  required
                  className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                  value={form.customer_name}
                  onChange={(e) => setForm({ ...form, customer_name: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium block mb-1">Mobile number</label>
                  <input
                    type="tel"
                    required
                    placeholder="+91 98765 43210"
                    className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                    value={form.contact_mobile}
                    onChange={(e) => setForm({ ...form, contact_mobile: e.target.value })}
                  />
                  {form.contact_mobile.trim() && !normalizeIndianMobile(form.contact_mobile) && (
                    <span className="text-rose-400 text-xs block mt-1" data-testid="request-mobile-error">{MOBILE_ERROR}</span>
                  )}
                </div>
                <div>
                  <label className="text-sm font-medium block mb-1">Email address</label>
                  <input
                    type="email"
                    required
                    className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                    value={form.contact_email}
                    onChange={(e) => setForm({ ...form, contact_email: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <label className="text-sm font-medium block mb-1">City</label>
                <input
                  type="text"
                  disabled
                  className="border border-white/10 bg-white/[0.03] text-haze rounded-lg px-3 py-2 text-sm w-full"
                  value={selectedVenue.city}
                />
              </div>

              <div>
                <label className="text-sm font-medium block mb-1">Occasion</label>
                <Select
                  ariaLabel="Occasion"
                  placeholderClassName="text-haze"
                  className="bg-surface border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink focus:outline-none"
                  value={form.booking_type_id}
                  onChange={(v) => setForm({ ...form, booking_type_id: v })}
                  options={[
                    { value: "", label: "Select an occasion" },
                    ...bookingTypes.map((t) => ({ value: t.id, label: t.name })),
                  ]}
                />
              </div>

              {selectedBookingType?.name === "Other" && (
                <div>
                  <label className="text-sm font-medium block mb-1">Please specify occasion</label>
                  <input
                    type="text"
                    required
                    className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                    value={form.occasion_other}
                    onChange={(e) => setForm({ ...form, occasion_other: e.target.value })}
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium block mb-1">Event date</label>
                  <input
                    type="date"
                    required
                    className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                    value={form.event_date}
                    onChange={(e) => setForm({ ...form, event_date: e.target.value })}
                  />
                </div>
                <div>
                  <label className="text-sm font-medium block mb-1">Party slot timing</label>
                  <TimeField
                    value={form.event_time}
                    onChange={(v) => setForm({ ...form, event_time: v })}
                  />
                </div>
              </div>

              {termsPreview && termsPreview.hours_to_event < 4 ? (
                <p className="rounded-xl px-4 py-2.5 text-sm border border-red-400/40 bg-red-500/10 text-red-200">
                  Bookings must be made at least 4 hours before the event.
                </p>
              ) : termsPreview ? (
                <div
                  className={`rounded-xl px-4 py-2.5 text-sm border ${
                    termsPreview.booking_case === "late"
                      ? "border-red-400/40 bg-red-500/10 text-red-200"
                      : "border-amber/30 bg-amber/10 text-ink"
                  }`}
                >
                  <span className="font-semibold">{termsPreview.deposit_percent}% deposit</span>
                  <span className="block text-xs mt-0.5 opacity-90">
                    {termsPreview.booking_case === "late"
                      ? "Within 72 hours of the event · non-refundable"
                      : "Refundable under the cancellation policy"}
                  </span>
                </div>
              ) : (
                <p className="text-xs text-haze">Pick an event date &amp; time above to see your deposit.</p>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium block mb-1">Male</label>
                  <input
                    type="number"
                    min="0"
                    className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                    value={form.male_count}
                    onChange={(e) => setForm({ ...form, male_count: e.target.value })}
                  />
                </div>
                <div>
                  <label className="text-sm font-medium block mb-1">Female</label>
                  <input
                    type="number"
                    min="0"
                    className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                    value={form.female_count}
                    onChange={(e) => setForm({ ...form, female_count: e.target.value })}
                  />
                </div>
              </div>

              <div className="bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm flex justify-between items-center">
                <span className="text-haze">Total guest count</span>
                <span className="font-semibold text-ink">{headcountNum}</span>
              </div>

              <div>
                <label className="text-sm font-medium block mb-1">Special request / notes</label>
                <textarea
                  rows={3}
                  placeholder="Tell the venue about any special requirements for your event"
                  className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                  value={form.special_request}
                  onChange={(e) => setForm({ ...form, special_request: e.target.value })}
                />
              </div>

              {(selectedVenue?.venue_addons || []).filter((a) => a.is_active).length > 0 && (() => {
                const activeAddons = selectedVenue.venue_addons.filter((a) => a.is_active);
                const selectedAddons = form.addon_ids
                  .map((id) => activeAddons.find((a) => a.id === id))
                  .filter(Boolean);
                const remainingOptions = activeAddons.filter((a) => !form.addon_ids.includes(a.id));
                const atLimit = form.addon_ids.length >= 3;
                return (
                  <div>
                    <label className="text-sm font-medium block mb-2">
                      Add-Ons (optional) — choose up to 3
                    </label>
                    {!atLimit && remainingOptions.length > 0 && (
                      <Select
                        ariaLabel="Add an add-on"
                        className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink focus:outline-none focus:border-amber/60"
                        value=""
                        onChange={(v) => {
                          if (!v) return;
                          setForm({
                            ...form,
                            addon_ids: [...form.addon_ids, v].slice(0, 3),
                          });
                        }}
                        options={[
                          { value: "", label: "Select an add-on to include" },
                          ...remainingOptions.map((a) => ({ value: a.id, label: a.name })),
                        ]}
                      />
                    )}
                    {selectedAddons.length > 0 && (
                      <div className="flex flex-col gap-1.5 mt-2">
                        {selectedAddons.map((a) => (
                          <div
                            key={a.id}
                            className="flex justify-between items-center gap-2 bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm"
                          >
                            <span className="text-ink">{a.name}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setForm({
                                  ...form,
                                  addon_ids: form.addon_ids.filter((id) => id !== a.id),
                                })
                              }
                              className="text-xs font-medium text-haze hover:text-ink shrink-0"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    {atLimit && (
                      <p className="text-xs text-amber mt-2">
                        You've selected the maximum of 3 add-ons. Please contact our team for proper
                        guidance, or for anything that fits your event more professionally.
                      </p>
                    )}
                    <p className="text-xs text-haze/80 mt-2">
                      Add-ons are requests, not confirmed inclusions. The venue will review each request and
                      respond with availability and pricing; you'll then be asked to accept or decline before
                      it's added. Confirmed add-ons are paid directly at the venue, in addition to your
                      package price.
                    </p>
                  </div>
                );
              })()}

              {headcountNum > 0 && preview && (
                <div className="bg-surface border border-white/10 rounded-2xl p-4 text-sm">
                  <h3 className="font-display font-semibold text-ink mb-2">Booking summary</h3>
                  {selectedPackage?.offer ? (
                    <p className="text-xs text-paxo-offertext font-semibold mb-1" data-testid="offer-summary-line">
                      Limited-time offer: {selectedPackage.offer.percent}% off — {inr(selectedPackage.price_per_head)} per
                      person before the offer
                    </p>
                  ) : (
                    selectedPackage?.discount_percent > 0 && (
                      <p className="text-xs text-paxo-offertext font-semibold mb-1">
                        {selectedPackage.discount_percent}% off — {inr(selectedPackage.price_per_head)} per
                        person before the offer
                      </p>
                    )
                  )}
                  {offerEndedNotice && <p className="text-xs text-amber mb-1">{OFFER_ENDED_NOTICE}</p>}
                  <BookingSummaryLines
                    pkg={selectedPackage}
                    venue={selectedVenue}
                    headcount={headcountNum}
                    depositPct={preview.pct}
                    policy={preview.bookingCase}
                    ackChecked={lateAckCreate}
                    onAckChange={setLateAckCreate}
                  />
                  {selectedPackage?.includes_alcohol && <AlcoholNotice className="mt-3" />}
                </div>
              )}

              <div className="border border-white/10 bg-white/[0.03] rounded-2xl p-4 text-xs text-haze max-h-32 overflow-y-auto">
                <p className="font-semibold text-ink mb-1">Booking terms &amp; conditions</p>
                <ul className="list-disc pl-4 flex flex-col gap-1">
                  <li>
                    If your event is more than 72 hours away you pay a 20% deposit. If it is 72 hours or less away you
                    pay a 50% deposit, and that amount is non-refundable.
                  </li>
                  <li>
                    The venue has up to 4 hours to accept or reject your request (1 hour if your event is within 72
                    hours), and never later than 2 hours before the event.
                  </li>
                  <li>
                    After the venue accepts, you pay the deposit within the payment window: 4 hours (2 hours if your
                    event is within 72 hours), and never later than 1 hour before the event. Missing it releases the
                    booking at no penalty to you.
                  </li>
                  <li>The remaining balance is paid directly to the venue at the event.</li>
                  <li>
                    Your final bill — covering the remaining balance plus any extra-guest or
                    confirmed add-on charges — is provided directly by the venue at the event.
                  </li>
                  <li>
                    If additional guests attend beyond the confirmed headcount, extra charges
                    may apply as per the venue's policy.
                  </li>
                  <li>
                    Cancellation refunds (on the PAXO-collected deposit only): 100% if you cancel more than 72 hours
                    before the event, 50% from 72 hours down to 48 hours before, and nothing under 48 hours or if you
                    do not show up. Bookings made within 72 hours of the event are non-refundable. When you cancel, the
                    payment gateway's actual fee is deducted from your refund, and you see the exact amount before you
                    confirm. If the venue declines, cancels, does not respond or does not honour the booking, you get
                    back everything you paid.
                  </li>
                  <li>Any Add-Ons you request are not guaranteed — they're reviewed and confirmed by the venue separately, and are chargeable in addition to your package.</li>
                  {selectedPackage?.includes_alcohol && <li>{ALCOHOL_NOTICE}</li>}
                </ul>
              </div>
              <label className="flex items-start gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  className="mt-0.5 accent-amber"
                  checked={form.tc_agree}
                  onChange={(e) => setForm({ ...form, tc_agree: e.target.checked })}
                />
                <span>I have read and agree to the terms &amp; conditions above.</span>
              </label>

              {submitError && <p className="text-red-300 text-sm">{submitError}</p>}

              <button
                disabled={submitLoading || (termsPreview?.booking_case === "late" && !lateAckCreate)}
                className="bg-amber text-[#170D0B] font-semibold rounded-xl px-4 py-2.5 text-sm disabled:opacity-50 hover:brightness-110 motion-press"
              >
                {submitLoading ? "Submitting…" : "Submit request"}
              </button>
            </form>
          </div>
        )}

        {screen === "request" && submitted && (
          <div className="max-w-lg">
            <div className="bg-surface border border-white/10 rounded-2xl p-6 text-center shadow-card">
              <h2 className="font-display text-2xl font-bold text-ink mb-2 motion-pop-in">
                {submitted.partner_response_deadline ? "You're in!" : "Request locked in!"}
              </h2>
              <p className="text-haze text-sm mb-4 motion-fade-in-late">
                {submitted.partner_response_deadline ? (
                  <>
                    {selectedVenue.name} typically responds within{" "}
                    {RESPONSE_WINDOW_LABEL[submitted.booking_type] || "a few hours"} — we'll notify you the moment
                    they do.
                  </>
                ) : (
                  <>
                    {selectedVenue.name} will pick up your request the moment they're back online — we'll notify
                    you the second they respond.
                  </>
                )}{" "}
                Track it anytime under "My requests".
              </p>
              <button
                className="bg-amber text-[#170D0B] text-sm font-semibold px-4 py-2.5 rounded-xl hover:brightness-110 transition"
                onClick={() => setScreen("myBookings")}
              >
                View my requests
              </button>
            </div>
          </div>
        )}

        {screen === "myBookings" && (() => {
          const BOOKINGS_TABS = ["all", "pending", "accepted", "confirmed", "completed", "cancelled"];
          const visibleBookings = myBookings.filter(
            (b) => bookingsTab === "all" || b.status === bookingsTab
          );
          return (
          <div>
            <h1 className="font-display text-3xl font-bold mb-1">My requests</h1>
            <p className="text-haze text-sm mb-4">Track the status of every booking you've requested.</p>

            {session && partyAllowed && (
              <PartyBookingsSection
                api={partyApi}
                onOpenParty={(id) => {
                  setSelectedPartyId(id);
                  setScreen("party");
                  window.scrollTo(0, 0);
                }}
              />
            )}

            <div className="flex flex-wrap gap-2 mb-6">
              {BOOKINGS_TABS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setBookingsTab(t)}
                  className={`text-sm px-3 py-1.5 rounded-full border capitalize motion-ease ${
                    bookingsTab === t
                      ? "bg-ink text-[#170D0B] border-ink"
                      : "border-white/15 text-haze hover:text-ink"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            {myBookings.length === 0 && myBookingsError ? (
              <div className="text-sm">
                <p className="text-rose-400 mb-2">{myBookingsError}</p>
                <button
                  type="button"
                  onClick={() => loadMyBookings(session.token)}
                  className="text-amber underline underline-offset-2"
                >
                  Try again
                </button>
              </div>
            ) : myBookings.length === 0 ? (
              <p className="text-haze/70 text-sm">You haven't requested any bookings yet.</p>
            ) : visibleBookings.length === 0 ? (
              <p className="text-haze/70 text-sm">
                No {bookingsTab === "all" ? "" : `${bookingsTab} `}requests.
              </p>
            ) : null}
            <div className="flex flex-col gap-4">
              {visibleBookings.map((b) => {
                const paid = (b.payments || []).filter((p) => p.status === "paid");
                const paidFull = paid.some((p) => p.payment_type === "full");
                const paidDeposit = paid.some((p) => p.payment_type === "deposit");
                const anyPaid = paid.length > 0;
                const partialPaid = paidDeposit && !paidFull; // balance still owed at venue
                // deposit_tier is fixed by booking_type at request creation — no customer
                // choice, no payment-time switching.
                const pct = tierPercent(b.deposit_tier);
                const stage = bookingStage(b);
                const rejected = b.status === "rejected";
                const fb = Array.isArray(b.booking_feedback)
                  ? b.booking_feedback[0] || null
                  : b.booking_feedback || null;
                const draft = fbDraft[b.id] || { rating: 0, comment: "" };
                const whenLine = [fmtDate(b.event_date), b.slot, fmtTime(b.event_time)].filter(Boolean).join("   ");
                // Partner disclosed a same-date venue conflict and the customer
                // hasn't approved/declined yet — hold payment until they do.
                const needsDisclosureResponse =
                  stage === 1 && !!b.partner_disclosure_note && !b.disclosure_response;

                return (
                  <div key={b.id} className="rounded-2xl p-4 bg-surface border border-white/10 shadow-card">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-display font-semibold text-ink">{b.venues?.name}</p>
                        <p className="text-sm text-haze">
                          {b.venue_packages?.name}
                          <span className="block">{whenLine}</span>
                          <span className="block">{b.headcount} guests</span>
                        </p>
                        <p className="text-xs text-amber font-medium mt-0.5">
                          {b.booking_ref || "Booking"}
                        </p>
                      </div>
                      {stage === null && (
                        <span className={`text-xs font-medium px-2 py-1 rounded shrink-0 capitalize ${statusColor[b.status] || "bg-white/10 text-haze"}`}>
                          {b.status.replace(/_/g, " ")}
                        </span>
                      )}
                    </div>

                    {notices[b.id] && (
                      <StatusNotice kind={notices[b.id].kind} className="mt-3">
                        {notices[b.id].text}
                      </StatusNotice>
                    )}

                    {rejected ? (
                      <div className="mt-3 border border-red-400/30 bg-red-500/10 rounded-xl p-3">
                        <p className="text-sm font-semibold text-red-200">Booking declined</p>
                        <p className="text-sm text-haze mt-1 whitespace-pre-wrap">
                          {b.rejection_reason || "The venue couldn't take this booking."}
                        </p>
                        <button
                          type="button"
                          onClick={() => setScreen("browse")}
                          className="mt-2 text-sm font-medium text-amber hover:brightness-110"
                        >
                          Browse other venues
                        </button>
                      </div>
                    ) : stage !== null ? (
                      <>
                        <BookingStepper stage={stage} />
                        <p className="text-sm text-haze mt-3">{STAGE_MESSAGES[stage]}</p>
                        {b.venue_packages?.includes_alcohol && ["pending", "accepted", "confirmed"].includes(b.status) && (
                          <AlcoholNotice className="mt-3" />
                        )}

                        {stage === 0 && (
                          <PartnerResponseCountdown
                            deadline={b.partner_response_deadline}
                            remainingSeconds={b.response_remaining_seconds}
                          />
                        )}

                        {Array.isArray(b.booking_addon_requests) && b.booking_addon_requests.length > 0 && (
                          <div className="mt-3 border border-white/10 rounded-xl p-3 bg-white/[0.03]">
                            <p className="text-xs font-semibold text-haze mb-2">Add-ons requested</p>
                            <ul className="flex flex-col gap-2">
                              {b.booking_addon_requests.map((a) => (
                                <li key={a.id} className="flex flex-col gap-1.5">
                                  <div className="flex justify-between items-center text-sm gap-2">
                                    <span className="text-ink">{a.addon_name}</span>
                                    {a.status === "confirmed" ? (
                                      <span className="text-xs font-medium px-2 py-0.5 rounded shrink-0 bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                                        Confirmed{a.price != null ? ` — ${inr(a.price)}` : ""}
                                      </span>
                                    ) : a.status === "not_available" ? (
                                      <span className="text-xs font-medium px-2 py-0.5 rounded shrink-0 bg-red-500/15 text-red-300 border border-red-400/30">
                                        Not available
                                      </span>
                                    ) : a.status === "customer_declined" ? (
                                      <span className="text-xs font-medium px-2 py-0.5 rounded shrink-0 bg-white/10 text-haze border border-white/15">
                                        Declined
                                      </span>
                                    ) : a.status === "partner_available" ? (
                                      <span className="text-xs font-medium px-2 py-0.5 rounded shrink-0 bg-sky-500/15 text-sky-300 border border-sky-400/30">
                                        Available{a.price != null ? ` — ${inr(a.price)}` : ""}
                                      </span>
                                    ) : (
                                      <span className="text-xs font-medium px-2 py-0.5 rounded shrink-0 bg-amber/15 text-amber border border-amber/30">
                                        Requested
                                      </span>
                                    )}
                                  </div>
                                  {a.status === "partner_available" && (
                                    <div className="flex flex-col gap-1">
                                      <div className="flex gap-2">
                                        <button
                                          type="button"
                                          disabled={!!addonOfferBusy}
                                          onClick={() => reviewAddonOffer(a.id, "confirmed", b.id)}
                                          className="text-xs font-medium px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 disabled:opacity-50"
                                        >
                                          {addonOfferBusy === `${a.id}:confirmed` ? "Accepting…" : "Accept — pay at venue"}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={!!addonOfferBusy}
                                          onClick={() => reviewAddonOffer(a.id, "customer_declined", b.id)}
                                          className="text-xs font-medium px-2.5 py-1 rounded-full bg-white/5 text-haze border border-white/15 disabled:opacity-50"
                                        >
                                          {addonOfferBusy === `${a.id}:customer_declined` ? "Declining…" : "Decline"}
                                        </button>
                                      </div>
                                      {addonOfferError[a.id] && (
                                        <p className="text-xs text-red-300">{addonOfferError[a.id]}</p>
                                      )}
                                    </div>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {stage === 1 && b.partner_disclosure_note && (
                          <div className="mt-3 border border-amber/40 bg-amber/10 rounded-xl p-3">
                            <p className="text-xs font-semibold text-amber mb-1">Before you pay: heads up from the venue</p>
                            <p className="text-sm text-ink whitespace-pre-wrap">{b.partner_disclosure_note}</p>
                            {needsDisclosureResponse && (
                              <div className="mt-3 flex flex-col gap-2 items-start">
                                <p className="text-xs text-haze">
                                  Let the venue know before you pay:
                                </p>
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    disabled={!!disclosureBusy}
                                    onClick={() => respondToDisclosure(b, "approved")}
                                    className="bg-amber text-[#170D0B] text-sm font-semibold px-4 py-2 rounded-xl disabled:opacity-50 hover:brightness-110 motion-press"
                                  >
                                    {disclosureBusy === `${b.id}:approved`
                                      ? "Saving…"
                                      : "Approve — proceed to pay"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!!disclosureBusy}
                                    onClick={() => respondToDisclosure(b, "declined")}
                                    className="border border-white/15 text-haze text-sm font-semibold px-4 py-2 rounded-xl disabled:opacity-50 hover:text-ink transition"
                                  >
                                    {disclosureBusy === `${b.id}:declined`
                                      ? "Saving…"
                                      : "Decline — this doesn't work for me"}
                                  </button>
                                </div>
                                {disclosureError[b.id] && (
                                  <p className="text-xs text-red-300">{disclosureError[b.id]}</p>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {b.status === "pending" && (
                          cancelId === b.id ? (
                            <div className="mt-3 border border-white/10 rounded-xl p-3 bg-white/[0.03] flex flex-col gap-2">
                              <p className="text-xs font-semibold text-haze">Cancel this request</p>
                              <Select
                                ariaLabel="Reason for cancelling"
                                className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink focus:outline-none focus:border-amber/60"
                                value={cancelPreset}
                                onChange={pickCancelPreset}
                                options={[
                                  { value: "", label: "Select a reason" },
                                  ...CANCEL_REASONS.map((r) => ({ value: r, label: r })),
                                ]}
                              />
                              <textarea
                                rows={2}
                                placeholder="Tell the venue why you're cancelling"
                                value={cancelReason}
                                onChange={(e) => setCancelReason(e.target.value)}
                                className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                              />
                              {cancelError && <p className="text-xs text-red-300">{cancelError}</p>}
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  disabled={cancelBusy || !cancelReason.trim()}
                                  onClick={() => cancelBooking(b)}
                                  className="bg-red-500/90 text-white text-sm font-semibold px-4 py-2 rounded-xl disabled:opacity-50 hover:brightness-110 transition"
                                >
                                  {cancelBusy ? "Cancelling…" : "Confirm cancellation"}
                                </button>
                                <button
                                  type="button"
                                  disabled={cancelBusy}
                                  onClick={closeCancel}
                                  className="text-sm text-haze hover:text-ink px-2 disabled:opacity-50"
                                >
                                  Keep request
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openCancel(b)}
                              className="mt-3 text-sm font-medium text-red-300 hover:brightness-110"
                            >
                              Cancel request
                            </button>
                          )
                        )}

                        {stage === 1 && !needsDisclosureResponse && (
                          <div className="mt-3 border border-white/10 rounded-xl p-3 bg-white/[0.03]">
                            <p className="text-xs font-semibold text-haze mb-2">
                              Booking summary
                            </p>
                            <dl className="text-sm text-ink flex flex-col gap-1">
                              <div className="flex justify-between gap-4">
                                <dt className="text-haze">Booking ID</dt>
                                <dd className="font-medium">{b.booking_ref}</dd>
                              </div>
                              <div className="flex justify-between gap-4">
                                <dt className="text-haze">Date &amp; slot</dt>
                                <dd className="text-right">{whenLine}</dd>
                              </div>
                              <div className="flex justify-between gap-4">
                                <dt className="text-haze">Venue</dt>
                                <dd className="text-right">
                                  {b.venues?.name}
                                  {(b.venues?.area || b.venues?.city) && (
                                    <span className="block text-xs text-haze">
                                      {[b.venues?.area, b.venues?.city].filter(Boolean).join(", ")}
                                    </span>
                                  )}
                                </dd>
                              </div>
                              <div className="flex justify-between gap-4">
                                <dt className="text-haze">Package</dt>
                                <dd className="text-right">{b.venue_packages?.name}</dd>
                              </div>
                              {Number(b.offer_percent) > 0 && (
                                <div className="flex justify-between gap-4" data-testid="booking-offer-line">
                                  <dt className="text-haze">Limited-time offer</dt>
                                  <dd className="text-right text-paxo-offertext font-medium">{Number(b.offer_percent)}% off applied</dd>
                                </div>
                              )}
                              <div className="flex justify-between gap-4 border-t border-white/10 pt-1 mt-1">
                                <dt className="text-haze">
                                  {b.deposit_tier === "full" ? "Full payment" : b.deposit_tier === "50pct" ? "50% deposit" : "20% deposit"} due now
                                </dt>
                                <dd className="font-semibold text-amber">{inr(b.deposit_amount)}</dd>
                              </div>
                            </dl>
                            {!anyPaid && b.deposit_tier !== "full" && (
                              <PolicySummary kind={policyKind(b.booking_type)} percent={pct} amount={b.deposit_amount} />
                            )}

                            {anyPaid ? (
                              <button
                                type="button"
                                onClick={() => setReceiptId(b.id)}
                                className="text-sm font-medium text-amber hover:brightness-110 mt-3"
                              >
                                Payment confirmed — view receipt
                              </button>
                            ) : (
                              <div className="mt-3 flex flex-col gap-2 items-start">
                                {(() => {
                                  const payMins = minutesLeft(b.payment_deadline);
                                  if (payMins === null) return null;
                                  return (
                                    <p className={`text-xs ${payMins < 30 ? "text-red-300 font-medium" : "text-haze"}`}>
                                      {payMins > 0
                                        ? `Pay within ${formatCountdown(payMins)} or this booking is released`
                                        : "Payment window passed — this booking has been released"}
                                    </p>
                                  );
                                })()}
                                <button
                                  type="button"
                                  disabled={payingBookingId === b.id}
                                  onClick={() => setPayAckId(payAckId === b.id ? null : b.id)}
                                  className="bg-amber text-[#170D0B] text-sm font-semibold px-4 py-2 rounded-xl disabled:opacity-50 hover:brightness-110 motion-press"
                                >
                                  {`Pay ${pct}% now — ${inr(b.deposit_amount)}`}
                                </button>
                                {payAckId === b.id && (
                                  <div className="border border-amber/30 bg-amber/10 rounded-xl p-3 w-full">
                                    <p className="text-sm text-ink">
                                      The remaining {100 - pct}% is payable directly to the venue at
                                      the event — please arrive at least 30 minutes early to complete
                                      this and check in.
                                    </p>
                                    {policyKind(b.booking_type) === "late" ? (
                                      <label className="flex items-start gap-2 mt-2 text-sm text-ink">
                                        <input
                                          type="checkbox"
                                          className="mt-0.5 accent-amber"
                                          checked={payAckChecked[b.id] === true}
                                          onChange={(e) => setPayAckChecked((m) => ({ ...m, [b.id]: e.target.checked }))}
                                          data-testid="late-ack-pay"
                                        />
                                        <span>I understand this {inr(b.deposit_amount)} deposit is non-refundable.</span>
                                      </label>
                                    ) : (
                                      <PayNote />
                                    )}
                                    {payProvider.provider === "cashfree" && payProvider.mode === "sandbox" && <TestModeNote />}
                                    {payProvider.provider === "cashfree" && !normalizeIndianMobile(b.contact_mobile) && (
                                      <div className="mt-2">
                                        <label className="text-sm font-medium block mb-1">Mobile number for payment</label>
                                        <input
                                          type="tel"
                                          inputMode="tel"
                                          placeholder="10-digit mobile number"
                                          className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full max-w-xs text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                                          value={payMobile[b.id] || ""}
                                          onChange={(e) => setPayMobile((m) => ({ ...m, [b.id]: e.target.value }))}
                                          data-testid="pay-mobile"
                                        />
                                        <p className="text-xs text-haze/80 mt-1">The mobile number saved on this request isn't valid. Enter one to continue.</p>
                                        {payMobile[b.id]?.trim() && !normalizeIndianMobile(payMobile[b.id]) && (
                                          <span className="text-rose-400 text-xs block mt-1" data-testid="pay-mobile-error">{MOBILE_ERROR}</span>
                                        )}
                                      </div>
                                    )}
                                    <button
                                      type="button"
                                      disabled={
                                        payingBookingId === b.id ||
                                        (policyKind(b.booking_type) === "late" && payAckChecked[b.id] !== true) ||
                                        (payProvider.provider === "cashfree" &&
                                          !normalizeIndianMobile(b.contact_mobile) &&
                                          !normalizeIndianMobile(payMobile[b.id]))
                                      }
                                      onClick={() => startPayment(b, "deposit")}
                                      className="mt-2 bg-amber text-[#170D0B] text-sm font-semibold px-4 py-2 rounded-xl disabled:opacity-50 hover:brightness-110 motion-press"
                                    >
                                      {payingBookingId === b.id ? "Opening…" : `I understand — pay ${pct}% now`}
                                    </button>
                                  </div>
                                )}
                                {payError[b.id] && (
                                  <p className="text-xs text-red-300">{payError[b.id]}</p>
                                )}
                              </div>
                            )}

                            <p className="text-xs text-haze/80 mt-3">
                              Once your payment is confirmed, you'll be able to choose your exact food and
                              drinks from this package — for example, if a package allows "Choose 3 Veg
                              Starters," you'll see every available option but can only select 3.
                            </p>
                          </div>
                        )}

                        {b.status === "confirmed" && (
                          <button
                            type="button"
                            onClick={() => setReceiptId(b.id)}
                            className="text-sm font-medium text-amber hover:brightness-110 mt-3 block"
                          >
                            Payment confirmed — view receipt
                          </button>
                        )}

                        {b.status === "confirmed" && (
                          <button
                            type="button"
                            onClick={() => openYourMenu(b)}
                            className="text-sm font-medium text-amber hover:brightness-110 mt-3 block"
                          >
                            Your Menu
                          </button>
                        )}

                        {b.status === "confirmed" && (
                          <div className="mt-3 border border-white/10 rounded-xl p-3">
                            <p className="text-xs font-semibold text-haze mb-1">Guest count</p>
                            <p className="text-xs text-haze">
                              Booked for {b.headcount} guests. If additional guests attend beyond your
                              confirmed headcount, extra charges may apply as per the venue's policy.
                              Your final bill, covering the remaining balance and any such charges,
                              is provided directly by the venue at the event.
                            </p>
                          </div>
                        )}

                        {b.status === "confirmed" && !b.event_started_at && (() => {
                          const editable = canEditConfirmedBooking(b);
                          const confirming = confirmedCancelConfirming === b.id;
                          const lateBooking = policyKind(b.booking_type) === "late";
                          return (
                            <div className="mt-3 border border-white/10 rounded-xl p-3">
                              <p className="text-xs font-semibold text-haze mb-1">Cancel booking</p>
                              {lateBooking ? (
                                <p className="text-xs text-haze/70">
                                  This booking was made within 72 hours of the event, so its deposit is non-refundable and it
                                  can't be cancelled online. Please contact PAXO support for any assistance.
                                </p>
                              ) : !editable ? (
                                <p className="text-xs text-haze">
                                  Changes are no longer available this close to your event — please contact PAXO support for
                                  any assistance.
                                </p>
                              ) : !confirming ? (
                                <button
                                  type="button"
                                  onClick={() => openCancelQuote(b)}
                                  className="text-xs font-medium text-red-300 hover:brightness-110"
                                >
                                  Cancel this booking
                                </button>
                              ) : (
                                <CancelQuoteBox
                                  quote={cancelQuotes[b.id]}
                                  busy={confirmedCancelBusy}
                                  error={confirmedCancelError}
                                  onConfirm={() => cancelConfirmedBooking(b)}
                                  onBack={() => setConfirmedCancelConfirming(null)}
                                />
                              )}
                            </div>
                          );
                        })()}

                        {b.status === "confirmed" && (
                          <CheckinCode
                            booking={b}
                            token={session.token}
                            onChanged={() => loadMyBookings(session.token)}
                            remainingPct={partialPaid ? 100 - pct : 0}
                          />
                        )}

                        {stage === 2 && (
                          <div className="mt-3">
                            <button
                              type="button"
                              onClick={() => openYourMenu(b)}
                              className="bg-amber text-[#170D0B] text-sm font-semibold px-4 py-2 rounded-xl hover:brightness-110 transition"
                            >
                              Choose your menu
                            </button>
                            <p className="text-xs text-haze/80 mt-1">
                              Pick your exact dishes and drinks for this package.
                            </p>
                          </div>
                        )}
                      </>
                    ) : b.status === "completed" ? (
                      <div className="mt-3 border border-white/10 rounded-xl p-3">
                        {fb?.status === "submitted" ? (
                          <>
                            <p className="text-xs font-semibold text-haze mb-1">
                              Your feedback
                            </p>
                            <p className="text-amber text-lg leading-none">
                              {"★".repeat(fb.rating || 0)}
                              <span className="text-white/15">{"★".repeat(5 - (fb.rating || 0))}</span>
                            </p>
                            {fb.comment && (
                              <p className="text-sm text-haze mt-1 whitespace-pre-wrap">{fb.comment}</p>
                            )}
                          </>
                        ) : fb?.status === "skipped" && fbOpenId !== b.id ? (
                          <button
                            type="button"
                            onClick={() => setFbOpenId(b.id)}
                            className="text-sm font-medium text-amber hover:brightness-110"
                          >
                            Leave feedback
                          </button>
                        ) : (
                          <>
                            <p className="text-sm font-medium text-ink mb-1">
                              How was your event at {b.venues?.name}?
                            </p>
                            <div className="flex gap-1 my-1">
                              {[1, 2, 3, 4, 5].map((n) => (
                                <button
                                  key={n}
                                  type="button"
                                  aria-label={`${n} star${n === 1 ? "" : "s"}`}
                                  onClick={() =>
                                    setFbDraft((d) => ({ ...d, [b.id]: { ...draft, rating: n } }))
                                  }
                                  className={`text-2xl leading-none ${
                                    draft.rating >= n ? "text-amber" : "text-white/15"
                                  }`}
                                >
                                  ★
                                </button>
                              ))}
                            </div>
                            <textarea
                              rows={2}
                              placeholder="Add a comment (optional)"
                              value={draft.comment}
                              onChange={(e) =>
                                setFbDraft((d) => ({ ...d, [b.id]: { ...draft, comment: e.target.value } }))
                              }
                              className="bg-white/5 border border-white/15 rounded-lg px-2 py-1.5 text-sm w-full mt-1 text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                            />
                            {fbError[b.id] && (
                              <p className="text-xs text-red-300 mt-1">{fbError[b.id]}</p>
                            )}
                            <div className="flex gap-2 mt-2">
                              <button
                                type="button"
                                disabled={fbBusyId === b.id || !draft.rating}
                                onClick={() =>
                                  saveFeedback(b, fb, {
                                    status: "submitted",
                                    rating: draft.rating,
                                    comment: draft.comment.trim() || null,
                                  })
                                }
                                className="bg-amber text-[#170D0B] text-sm font-semibold px-4 py-2 rounded-xl disabled:opacity-50 hover:brightness-110 transition"
                              >
                                {fbBusyId === b.id ? "Saving…" : "Submit"}
                              </button>
                              {fb?.status === "skipped" ? (
                                <button
                                  type="button"
                                  onClick={() => setFbOpenId(null)}
                                  className="text-sm text-haze hover:text-ink px-2"
                                >
                                  Cancel
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={fbBusyId === b.id}
                                  onClick={() => saveFeedback(b, fb, { status: "skipped" })}
                                  className="text-sm text-haze hover:text-ink px-2 disabled:opacity-50"
                                >
                                  Skip
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    ) : b.status === "cancelled" ? (
                      <div className="mt-3 border border-red-400/30 bg-red-500/10 rounded-xl p-3">
                        <p className="text-sm font-semibold text-red-200">Request cancelled</p>
                        {b.cancellation_reason && (
                          <p className="text-sm text-haze mt-1 whitespace-pre-wrap">
                            {b.cancellation_reason}
                          </p>
                        )}
                        <p className="text-xs text-haze/80 mt-1.5">
                          If a refund applies, it will reflect in your original payment method
                          within 7–10 business days.
                        </p>
                        {b.cancelled_by &&
                          (b.payments || []).some((p) => p.payment_type === "deposit" && p.status === "paid") && (
                            <button
                              type="button"
                              onClick={() => setRefundReceiptId(b.id)}
                              className="mt-2 text-sm font-medium text-amber hover:brightness-110 mr-4"
                            >
                              View Refund Receipt
                            </button>
                          )}
                        <button
                          type="button"
                          onClick={() => setScreen("browse")}
                          className="mt-2 text-sm font-medium text-amber hover:brightness-110"
                        >
                          Browse other venues
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-haze/70 mt-2 capitalize">
                        Status: {b.status.replace(/_/g, " ")}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          );
        })()}
        {screen === "profile" && (
          <div className="max-w-lg">
            <h1 className="font-display text-3xl font-bold mb-1">Profile</h1>
            <p className="text-haze text-sm mb-6">Keep your details up to date for smoother bookings.</p>
            <div className="flex items-center gap-4 bg-surface border border-white/10 rounded-2xl p-5 shadow-card mb-4">
              <div className="w-16 h-16 rounded-full bg-white/10 border border-white/15 overflow-hidden flex items-center justify-center text-xl font-semibold shrink-0">
                {profile?.avatar_url ? (
                  <img src={profile.avatar_url} alt="" className="w-full h-full object-cover" />
                ) : (
                  (profile?.full_name || session.email || "?").slice(0, 1).toUpperCase()
                )}
              </div>
              <div>
                <p className="text-sm font-medium mb-1">Profile photo</p>
                <label className="inline-block text-sm font-medium bg-white/10 border border-white/15 rounded-lg px-3 py-1.5 cursor-pointer hover:bg-white/15 transition-colors">
                  {avatarUploading ? "Uploading…" : "Change photo"}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={avatarUploading}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      handleAvatarUpload(f);
                    }}
                  />
                </label>
                {avatarError && <p className="text-red-300 text-xs mt-1">{avatarError}</p>}
              </div>
            </div>
            <form onSubmit={saveProfile} className="flex flex-col gap-4 bg-surface border border-white/10 rounded-2xl p-5 shadow-card">
              <div>
                <label className="text-sm font-medium block mb-1">Full name</label>
                <input
                  type="text"
                  className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                  value={profileForm.full_name}
                  onChange={(e) => setProfileForm({ ...profileForm, full_name: e.target.value })}
                />
              </div>
              <div>
                <label className="text-sm font-medium block mb-1">Phone</label>
                <input
                  type="tel"
                  placeholder="+91 98765 43210"
                  className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                  value={profileForm.phone}
                  onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                />
                {profileForm.phone.trim() && !normalizeIndianMobile(profileForm.phone) && (
                  <span className="text-rose-400 text-xs block mt-1" data-testid="profile-phone-error">{MOBILE_ERROR}</span>
                )}
              </div>
              <div>
                <label className="text-sm font-medium block mb-1">Email</label>
                <input
                  type="email"
                  disabled
                  className="border border-white/10 bg-white/[0.03] text-haze rounded-lg px-3 py-2 text-sm w-full"
                  value={profile?.email || session.email}
                />
              </div>
              {profileError && <p className="text-red-300 text-sm">{profileError}</p>}
              {profileSaved && <p className="text-amber text-sm">Profile saved.</p>}
              <button
                disabled={profileLoading}
                className="bg-amber text-[#170D0B] font-medium rounded px-4 py-2 text-sm disabled:opacity-50 self-start"
              >
                {profileLoading ? "Saving…" : "Save changes"}
              </button>
            </form>
            <ThemeRow />
            <WhatsAppRow className="mt-4" />
          </div>
        )}

        {screen === "settings" && (
          <div className="max-w-lg">
            <h1 className="font-display text-3xl font-bold mb-1">Settings</h1>
            <p className="text-haze text-sm mb-6">Manage your account security.</p>
            <form onSubmit={changePassword} className="flex flex-col gap-4 bg-surface border border-white/10 rounded-2xl p-5 shadow-card">
              <h2 className="text-sm font-medium">Change password</h2>
              <input
                type="password"
                required
                minLength={6}
                placeholder="New password"
                className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                value={settingsPassword}
                onChange={(e) => setSettingsPassword(e.target.value)}
              />
              <input
                type="password"
                required
                minLength={6}
                placeholder="Confirm new password"
                className="bg-white/5 border border-white/15 rounded-lg px-3 py-2 text-sm w-full text-ink placeholder-haze/50 focus:outline-none focus:border-amber/60"
                value={settingsPasswordConfirm}
                onChange={(e) => setSettingsPasswordConfirm(e.target.value)}
              />
              {settingsError && <p className="text-red-300 text-sm">{settingsError}</p>}
              {settingsSaved && <p className="text-amber text-sm">Password updated.</p>}
              <button
                disabled={settingsLoading}
                className="bg-amber text-[#170D0B] font-medium rounded px-4 py-2 text-sm disabled:opacity-50 self-start"
              >
                {settingsLoading ? "Updating…" : "Update password"}
              </button>
            </form>
          </div>
        )}

        {screen === "yourMenu" &&
          (() => {
            const b = myBookings.find((x) => x.id === yourMenuId);
            if (!b) return <p className="text-haze/70 text-sm">Booking not found.</p>;
            const ctx = bookingMenuContext(b);
            const { foodRules, bevRules } = menuGroupRules(b);
            const foodElig = groupEligibility(b, foodRules);
            const bevElig = groupEligibility(b, bevRules);
            const eq = editQuotes[b.id];
            const banner = editNotice(eq, { anyLocked: (foodRules.length > 0 && foodElig.locked) || (bevRules.length > 0 && bevElig.locked) });
            const lockText = lockMessage(eq);
            return (
              <div className="max-w-lg">
                <button
                  className="text-sm text-haze hover:text-ink mb-4"
                  onClick={() => {
                    setScreen("myBookings");
                    setYourMenuId(null);
                  }}
                >
                  ← Back to bookings
                </button>
                <h1 className="font-display text-3xl font-bold mb-1">Your Menu</h1>
                <p className="text-haze text-sm mb-5">
                  {b.venue_packages?.name} at {b.venues?.name}
                  <span className="block text-amber font-medium">{b.booking_ref}</span>
                </p>
                {banner && (
                  <StatusNotice kind={banner.kind} className="mb-5">
                    {banner.text}
                  </StatusNotice>
                )}

                <div className="flex flex-col gap-6">
                  <MenuGroupSection
                    title="Food"
                    rules={foodRules}
                    ctx={ctx}
                    picks={foodPicks}
                    onToggle={toggleFoodPick}
                    locked={foodElig.locked}
                    busy={foodBusy}
                    error={foodError}
                    success={foodSuccess}
                    confirmKinds={foodConfirmKinds}
                    onSave={() => saveMenuGroup(b, "food")}
                    onConfirmSubmit={() => saveMenuGroup(b, "food", { skipConfirm: true })}
                    onGoBack={() => setFoodConfirmKinds(null)}
                    lockText={banner?.kind === "locked" ? "" : lockText}
                  />
                  <MenuGroupSection
                    title="Beverage"
                    rules={bevRules}
                    ctx={ctx}
                    picks={bevPicks}
                    onToggle={toggleBevPick}
                    locked={bevElig.locked}
                    busy={bevBusy}
                    error={bevError}
                    success={bevSuccess}
                    confirmKinds={bevConfirmKinds}
                    onSave={() => saveMenuGroup(b, "beverage")}
                    onConfirmSubmit={() => saveMenuGroup(b, "beverage", { skipConfirm: true })}
                    onGoBack={() => setBevConfirmKinds(null)}
                    lockText={banner?.kind === "locked" ? "" : lockText}
                  />
                </div>
              </div>
            );
          })()}

        {screen === "about" && (
          <div className="max-w-xl" data-testid="about-page">
            <h1 className="font-display text-3xl font-bold mb-3">{ABOUT_TITLE}</h1>
            <p className="text-lg font-semibold text-ink mb-4">{ABOUT_LEAD}</p>
            <div className="flex flex-col gap-4 text-haze leading-relaxed">
              {ABOUT_PARAGRAPHS.map((p) => (
                <p key={p}>{p}</p>
              ))}
            </div>
          </div>
        )}

        {LEGAL_PAGES[screen] && <LegalPage page={screen} />}

        {screen === "notFound" && notFoundVenue && (
          <div className="max-w-xl py-8" data-testid="venue-not-found">
            <h1 className="font-cg text-3xl sm:text-4xl font-semibold text-cg-ink mb-3">Venue not found</h1>
            <p className="text-[16px] leading-relaxed text-cg-muted mb-6">
              We couldn't find a venue for the link you opened. It may be old or mistyped.
            </p>
            <button
              type="button"
              className="rounded-full bg-cg-gold text-cg-ink text-sm font-semibold px-5 py-2.5"
              onClick={() => {
                window.history.replaceState(null, "", "/");
                setScreen("browse");
                setTimeout(scrollToVenues, 400);
              }}
            >
              Explore venues
            </button>
          </div>
        )}

        {screen === "notFound" && !notFoundVenue && (
          <div className="max-w-xl py-8" data-testid="link-not-found">
            <h1 className="font-cg text-3xl sm:text-4xl font-semibold text-cg-ink mb-3">This link isn't valid</h1>
            <p className="text-[16px] leading-relaxed text-cg-muted mb-6">
              We couldn't find a venue for the link you opened. It may be old or mistyped.
            </p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className="rounded-full bg-cg-gold text-cg-ink text-sm font-semibold px-5 py-2.5"
                onClick={() => {
                  window.history.replaceState(null, "", "/");
                  setScreen("browse");
                }}
              >
                Go to the PAXO home page
              </button>
              <button
                type="button"
                className="rounded-full border border-paxo-maroon text-paxo-maroon text-sm font-semibold px-5 py-2.5"
                onClick={() => {
                  window.history.replaceState(null, "", "/");
                  setScreen("browse");
                  setTimeout(scrollToVenues, 400);
                }}
              >
                See all venues
              </button>
            </div>
          </div>
        )}

        {screen === "help" && (
          <div className="max-w-lg">
            <h1 className="font-display text-3xl font-bold mb-1">Help &amp; support</h1>
            <p className="text-haze text-sm mb-6">We're here if something doesn't look right.</p>
            <div className="bg-surface border border-white/10 rounded-2xl p-5 shadow-card mb-6">
              <p className="text-sm font-medium text-ink">Email us</p>
              <a href="mailto:support@mypaxo.in" className="text-sm text-haze underline">
                support@mypaxo.in
              </a>
            </div>

            <FaqAccordion sections={CUSTOMER_FAQ_SECTIONS} />

            <div className="bg-surface border border-white/10 rounded-2xl p-5 mt-6 shadow-card">
              <h2 className="font-display text-lg font-semibold text-ink mb-3">
                Cancellation &amp; Refund Policy
              </h2>
              <div className="flex flex-col gap-4 text-sm text-haze">
                <div>
                  <p className="font-medium text-ink mb-1">Booked more than 72 hours before the event (20% deposit)</p>
                  <ul className="list-disc pl-4 flex flex-col gap-0.5">
                    <li>Cancel more than 72 hours before your event → 100% of the deposit comes back</li>
                    <li>Cancel 72 hours down to 48 hours before → 50% of the deposit comes back</li>
                    <li>Cancel less than 48 hours before, or no-show → no refund</li>
                    <li>The payment gateway's actual fee is deducted from the refund when you cancel; you see the exact amount before you confirm</li>
                  </ul>
                </div>
                <div>
                  <p className="font-medium text-ink mb-1">Booked within 72 hours of the event (50% deposit)</p>
                  <ul className="list-disc pl-4 flex flex-col gap-0.5">
                    <li>The deposit is non-refundable</li>
                  </ul>
                </div>
                <div>
                  <p className="font-medium text-ink mb-1">If the venue cancels, declines or doesn't respond</p>
                  <ul className="list-disc pl-4 flex flex-col gap-0.5">
                    <li>You get back everything you paid, with no deduction. If a request is declined or unanswered, you are not charged at all</li>
                  </ul>
                </div>
                <p className="text-xs text-haze/80 border-t border-white/10 pt-3">
                  This applies only to the deposit paid through PAXO. The remaining balance paid
                  directly at the venue is not covered by this policy. Approved refunds are
                  credited back to your original payment method within 7–10 business days.
                </p>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="theme-dark bg-black/90 border-t border-white/10 text-ink" data-testid="site-footer">
        {/* Bottom padding keeps the last row clear of the floating "Find my venue" / "Chat with us" buttons and the mobile tab bar. */}
        <div className="max-w-[1000px] mx-auto px-5 sm:px-8 pt-10 pb-[calc(13rem+env(safe-area-inset-bottom))] sm:pb-32">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-8 sm:gap-10">
            {FOOTER_GROUPS.map((g) => (
              <nav key={g.title} aria-label={g.title}>
                <p className="text-[11px] uppercase tracking-widest text-haze/85 mb-3">{g.title}</p>
                <ul className="flex flex-col gap-2">
                  {g.links.map((l) => (
                    <li key={l.href}>
                      <a
                        href={l.href}
                        onClick={l.key ? (e) => { e.preventDefault(); setScreen(l.key); } : undefined}
                        className="text-sm text-haze/85 hover:text-amber transition-colors"
                        data-testid={l.key ? `footer-${l.key}` : undefined}
                      >
                        {l.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
          <div className="mt-10 pt-6 border-t border-white/10 flex flex-col items-center gap-4 sm:flex-row sm:justify-between">
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-3">
              <SocialLinks linkClass="text-haze/85 hover:text-amber" />
              <WhatsAppFooterLink />
            </div>
            <p className="text-xs text-haze/85">© {new Date().getFullYear()} PAXO</p>
          </div>
        </div>
      </footer>

      {reviewPkg && screen === "venue" && selectedVenue && (
        <Modal title={`${reviewPkg.name} — what's on the menu`} onClose={() => setReviewPkg(null)}>
          <ReviewMenuBody pkg={withOffer(reviewPkg)} venue={selectedVenue} nowMs={offerFeed.nowMs} />
          <div className="mt-4 flex justify-end">
            <NegotiateButton venue={selectedVenue} pkg={reviewPkg} guests={negotiateGuests} date={form.event_date} />
          </div>
        </Modal>
      )}

      {offerRefusal && (
        <Modal title="This offer has ended" onClose={() => setOfferRefusal("")}>
          <p className="text-sm text-ink" data-testid="offer-refusal-message">{offerRefusal}</p>
          <p className="text-xs text-haze mt-2">Nothing has been booked. Check the updated prices on the form, then submit again if you would like to go ahead.</p>
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={() => setOfferRefusal("")}
              className="bg-amber text-[#170D0B] text-sm font-semibold px-4 py-2 rounded-xl hover:brightness-110 transition"
            >
              OK
            </button>
          </div>
        </Modal>
      )}

      {receiptId &&
        screen === "myBookings" &&
        (() => {
          const b = myBookings.find((x) => x.id === receiptId);
          if (!b) return null;
          const paid = (b.payments || []).filter((p) => p.status === "paid");
          const amountPaid = paid.reduce((s, p) => s + Number(p.amount || 0), 0);
          const paymentRef = paid.find((p) => p.razorpay_payment_id || p.cashfree_payment_id)?.razorpay_payment_id || paid.find((p) => p.cashfree_payment_id)?.cashfree_payment_id || null;
          return (
            <Modal title="Receipt" className="receipt-modal" onClose={() => setReceiptId(null)}>
              <ReceiptBody
                booking={b}
                amountPaid={amountPaid}
                paymentRef={paymentRef}
                onFinalize={() => openYourMenu(b)}
              />
            </Modal>
          );
        })()}

      {refundReceiptId &&
        screen === "myBookings" &&
        (() => {
          const b = myBookings.find((x) => x.id === refundReceiptId);
          if (!b) return null;
          return (
            <Modal title="Refund Receipt" className="receipt-modal" onClose={() => setRefundReceiptId(null)}>
              <RefundReceiptBody booking={b} />
            </Modal>
          );
        })()}

      {screen !== "auth" && screen !== "setNewPassword" && venues.length > 0 && (
        <button
          type="button"
          onClick={() => setQuizOpen(true)}
          className="hidden sm:flex fixed z-30 right-5 bottom-24 sm:bottom-6 bg-amber text-[#170D0B] rounded-full pl-4 pr-5 py-3 text-sm font-semibold shadow-hero items-center gap-2"
        >
          <Sparkles size={16} strokeWidth={2.5} />
          Find my venue
        </button>
      )}

      {(() => {
        const ctx = whatsappContext({ screen, selectedVenue, myBookings, yourMenuId, receiptId, refundReceiptId });
        const findVisible = screen !== "auth" && screen !== "setNewPassword" && venues.length > 0;
        return <WhatsAppFloat message={ctx.message} pageType={ctx.pageType} aboveFind={findVisible} hasTabBar={!!session} hideOnPhone={screen === "request" && !submitted} />;
      })()}

      {quizOpen && (
        <VenueQuiz
          venues={venues}
          bookingTypes={bookingTypes}
          cities={LAUNCHED_CITIES}
          onClose={() => setQuizOpen(false)}
          onViewVenue={(v, row) =>
            openVenueWithMotion(row, v, (venue) => {
              setQuizOpen(false);
              openVenue(venue);
            })
          }
        />
      )}

      {session && (
        <nav
          className="sm:hidden fixed bottom-0 inset-x-0 z-20 bg-base/95 backdrop-blur border-t border-white/10 flex items-stretch"
          style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        >
          {[
            { key: "browse", label: "Venues", Icon: MapPin },
            ...(partyAllowed ? [{ key: "parties", label: "Parties", Icon: Ticket }] : []),
            { key: "myBookings", label: "Bookings", Icon: CalendarCheck },
            { key: "profile", label: "Profile", Icon: User },
          ].map(({ key, label, Icon }) => {
            const active = screen === key;
            return (
              <button
                key={key}
                type="button"
                className={`flex-1 flex flex-col items-center justify-center gap-0.5 py-2 text-xs ${
                  active ? "text-amber" : "text-haze"
                }`}
                onClick={() => setScreen(key)}
              >
                <Icon size={22} strokeWidth={active ? 2.5 : 2} />
                {label}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}


