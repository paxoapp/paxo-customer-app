import { useRef } from "react";
import { whatsappLink } from "./whatsapp";

// "Cream and Gold" pieces for the home page only (route "/", screen "browse"). Presentational: App.jsx passes in data it
// already has (the live venue list, the featured venue, the lowest price). Nothing here is hard-coded data.

export const CG_HEADING = "font-cg font-semibold text-cg-ink";
const SHADOW = { textShadow: "0 2px 14px rgba(0,0,0,0.55), 0 1px 3px rgba(0,0,0,0.5)" };
const GOLD_BTN =
  "cg-focus inline-flex items-center justify-center whitespace-nowrap bg-cg-gold text-cg-ink text-[13px] sm:text-sm font-semibold px-4 sm:px-6 py-2.5 sm:py-3 rounded-full paxo-gold-btn motion-press";

// Small label + short rule above a section heading: maroon on cream, gold on the dark band.
export function Eyebrow({ children, dark }) {
  return (
    <div className="mb-3">
      <p className={`text-[11px] font-medium uppercase tracking-[0.28em] ${dark ? "text-paxo-gold" : "text-paxo-maroon"}`}>{children}</p>
      <span className={`block w-10 h-px mt-2 ${dark ? "bg-paxo-gold" : "bg-paxo-maroon"}`} />
    </div>
  );
}

export function scrollToVenues() {
  document.getElementById("venue-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

// Dark photographic hero. The header (absolute, transparent) sits over its top edge.
export function HomeHero({ featured, heroImg, heroPrice, dots, activeDot, onOpenFeatured, onImgError, onImgLoad, onSkip }) {
  // The photo must never be shown bigger than its real size (it would look soft): a photo narrower than the card is
  // skipped in the carousel (that venue stays in the list below). If every photo is small, show them anyway.
  const skips = useRef(0);
  const handleLoad = (e) => {
    onImgLoad && onImgLoad(e);
    // How much the browser enlarges the photo to cover the card (object-cover), counting the screen's pixel density
    // (up to 1.5x): above 1 means it is being stretched and looks soft.
    const img = e.target;
    const cover = Math.max(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight);
    const small = cover * Math.min(window.devicePixelRatio || 1, 1.5) > 1;
    if (small && skips.current < dots) {
      skips.current += 1;
      onSkip && onSkip();
    } else if (!small) {
      skips.current = 0;
    }
  };
  return (
    <section className="max-w-5xl mx-auto px-5 pt-5" data-testid="home-hero">
     <div className="relative flex flex-col justify-center min-h-[460px] sm:min-h-[520px] rounded-3xl bg-[#1b1713] text-[#f8f5ee] overflow-hidden">
      {heroImg && (
        <img
          key={heroImg}
          src={heroImg}
          alt=""
          onError={onImgError}
          onLoad={handleLoad}
          decoding="async"
          className="cg-fade absolute inset-0 w-full h-full object-cover object-center"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-[#1b1713]/65 via-[#1b1713]/30 to-[#1b1713]/80" />
      <div className="absolute inset-0 bg-gradient-to-r from-[#1b1713]/85 via-[#1b1713]/45 to-transparent" />
      <div className="absolute inset-0 bg-[#1b1713]/30 sm:hidden" />
      <div className="relative px-5 sm:px-12 pt-8 pb-20 sm:pt-14 sm:pb-24">
        <p style={SHADOW} className="text-[11px] sm:text-[13px] font-medium uppercase tracking-[0.22em] sm:tracking-[0.28em] text-paxo-gold mb-3 sm:mb-4">Delhi · Noida · Gurugram</p>
        <h1 style={SHADOW} className="font-cg font-bold text-[44px] leading-[1.08] sm:text-[64px] max-w-2xl text-white">
          Book the <span className="inline-block whitespace-nowrap rounded-[0.18em] bg-paxo-maroon px-[0.16em] text-white [text-shadow:none]">venue</span> without a wait
        </h1>
        <p style={SHADOW} className="mt-3 sm:mt-5 text-[15px] sm:text-lg font-medium text-white max-w-xl leading-relaxed">
          Unlimited food and drinks packages at restaurants, bars and lounges across Delhi NCR.
        </p>
        <div className="mt-5 sm:mt-8 flex flex-wrap gap-2 sm:gap-3">
          <button type="button" onClick={scrollToVenues} className={GOLD_BTN}>
            Explore venues
          </button>
          <a
            href={whatsappLink()}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center whitespace-nowrap border border-[#f8f5ee]/60 text-[#f8f5ee] text-[13px] sm:text-sm font-semibold px-4 sm:px-6 py-2.5 sm:py-3 rounded-full hover:bg-white/10 motion-ease"
          >
            Chat on WhatsApp
          </a>
        </div>
        {featured && (
          <div className="mt-6 sm:mt-10 flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-4">
            <button type="button" onClick={onOpenFeatured} style={SHADOW} className="text-left text-white hover:text-white">
              <span className="uppercase tracking-[0.2em] text-[12px] font-medium text-paxo-gold block mb-0.5">Featured</span>
              <span className="font-cg text-lg sm:text-xl font-semibold">{featured.name}</span>
              <span className="text-white/90 text-sm sm:text-[15px]">
                {" "}
                · {featured.area ? `${featured.area}, ` : ""}
                {featured.city}
                {heroPrice ? ` · from ${heroPrice} / head` : ""}
              </span>
            </button>
            <div className="flex gap-1.5 shrink-0" aria-hidden="true">
              {Array.from({ length: dots }).map((_, i) => (
                <span key={i} className={`w-1.5 h-1.5 rounded-full ${i === activeDot ? "bg-paxo-gold" : "bg-white/30"}`} />
              ))}
            </div>
          </div>
        )}
      </div>
     </div>
    </section>
  );
}

// Cream card overlapping the bottom of the hero. Every number is computed from the live venue list.
export function HomeStats({ cityCount, lowestPrice, rating, reviewCount }) {
  const items = [
    { value: String(cityCount), label: cityCount === 1 ? "City" : "Cities" },
    ...(lowestPrice ? [{ value: lowestPrice, label: "Lowest price per head" }] : []),
    ...(rating ? [{ value: `★ ${rating}`, label: `${reviewCount} guest reviews` }] : []),
    { value: "Official receipt", label: "with every booking", small: true },
  ];
  return (
    <div className="relative z-10 max-w-5xl mx-auto px-5 -mt-12 sm:-mt-14" data-testid="home-stats">
      <div className="bg-cg-card border border-cg-line rounded-2xl shadow-[0_18px_40px_-24px_rgba(27,23,19,0.45)] grid grid-cols-2 sm:flex sm:divide-x divide-cg-line">
        {items.map((it, i) => (
          <div
            key={it.label}
            className={`sm:flex-1 px-4 py-5 sm:py-6 text-center ${i % 2 === 1 ? "border-l border-cg-line sm:border-l-0" : ""} ${i > 1 ? "border-t border-cg-line sm:border-t-0" : ""} ${i === items.length - 1 && items.length % 2 === 1 ? "col-span-2 sm:col-span-1" : ""}`}
          >
            <p className={`font-cg font-semibold text-cg-ink leading-tight [font-variant-numeric:lining-nums] ${it.small ? "text-lg sm:text-xl" : "text-2xl sm:text-3xl"}`}>
              {it.value}
            </p>
            <p className="text-xs uppercase tracking-[0.14em] text-cg-muted mt-1.5">{it.label}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function HowBookingBand() {
  const steps = [
    ["Choose a package", "Compare venues and packages by price per head."],
    ["Send one request", "Share your date, time and group size, and the venue confirms."],
    ["Pay the deposit", "Confirm with a deposit, pay the balance at the venue and get an official receipt."],
  ];
  return (
    <section className="bg-[#1b1713] text-[#f8f5ee]" data-testid="home-how-band">
      <div className="max-w-5xl mx-auto px-5 py-16 sm:py-20">
        <Eyebrow dark>Simple and clear</Eyebrow>
        <h2 className="font-cg font-semibold text-3xl sm:text-4xl text-[#f8f5ee] mb-10">How booking works</h2>
        <ol className="grid sm:grid-cols-3 gap-8 sm:gap-10">
          {steps.map(([t, x], i) => (
            <li key={t} className="border-t border-paxo-gold/50 pt-5">
              <span className="font-cg text-3xl font-semibold text-paxo-gold">{i + 1}</span>
              <h3 className="font-cg text-xl font-semibold text-[#f8f5ee] mt-1 mb-2">{t}</h3>
              <p className="text-[15px] leading-relaxed text-[#f8f5ee]/80">{x}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export function HomeClosing() {
  return (
    <section className="bg-cg-bg" data-testid="home-closing">
      <div className="max-w-3xl mx-auto px-5 py-16 sm:py-24 text-center">
        <span className="block w-10 h-px bg-cg-gold mx-auto mb-5" />
        <h2 className="font-cg font-semibold text-3xl sm:text-4xl text-cg-ink mb-4">Tell us your date and group size</h2>
        <p className="text-[16px] leading-relaxed text-cg-muted mb-8">
          We help you choose the venue, the date and the group size over call or WhatsApp.
        </p>
        <a href={whatsappLink()} target="_blank" rel="noopener noreferrer" className={GOLD_BTN}>
          Chat with us on WhatsApp
        </a>
      </div>
    </section>
  );
}
