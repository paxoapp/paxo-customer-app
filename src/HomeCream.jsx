import { whatsappLink } from "./whatsapp";

// "Cream and Gold" pieces for the home page only (route "/", screen "browse"). Presentational: App.jsx passes in data it
// already has (the live venue list, the featured venue, the lowest price). Nothing here is hard-coded data.

export const CG_HEADING = "font-cg font-semibold text-cg-ink";
const GOLD_BTN =
  "inline-flex items-center justify-center bg-cg-gold text-cg-ink text-sm font-semibold px-6 py-3 rounded-full hover:brightness-105 motion-press";

export function scrollToVenues() {
  document.getElementById("venue-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

// Dark photographic hero. The header (absolute, transparent) sits over its top edge.
export function HomeHero({ featured, heroImg, heroPrice, dots, activeDot, onOpenFeatured, onImgError, onImgLoad }) {
  return (
    <section className="relative bg-[#1b1713] text-[#f8f5ee] overflow-hidden" data-testid="home-hero">
      {heroImg && (
        <img
          key={heroImg}
          src={heroImg}
          alt=""
          onError={onImgError}
          onLoad={onImgLoad}
          className="absolute inset-0 w-full h-full object-cover"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-[#1b1713]/80 via-[#1b1713]/55 to-[#1b1713]/90" />
      <div className="relative max-w-5xl mx-auto px-5 pt-32 pb-28 sm:pt-44 sm:pb-36">
        <p className="text-[11px] sm:text-xs uppercase tracking-[0.28em] text-[#d9b868] mb-4">Delhi · Noida · Gurugram</p>
        <h1 className="font-cg font-semibold text-[44px] leading-[1.02] sm:text-7xl max-w-2xl text-[#f8f5ee]">
          Book the night. One price per head.
        </h1>
        <p className="mt-5 text-[17px] sm:text-lg text-[#f8f5ee]/85 max-w-xl leading-relaxed">
          Unlimited food and drinks packages at restaurants, bars and lounges across Delhi NCR.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <button type="button" onClick={scrollToVenues} className={GOLD_BTN}>
            Explore venues
          </button>
          <a
            href={whatsappLink()}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center border border-[#f8f5ee]/60 text-[#f8f5ee] text-sm font-semibold px-6 py-3 rounded-full hover:bg-white/10 motion-ease"
          >
            Chat on WhatsApp
          </a>
        </div>
        {featured && (
          <div className="mt-10 flex items-center gap-4">
            <button type="button" onClick={onOpenFeatured} className="text-left text-sm text-[#f8f5ee]/90 hover:text-white">
              <span className="uppercase tracking-[0.2em] text-[11px] text-[#d9b868] block mb-0.5">Featured</span>
              <span className="font-cg text-xl font-semibold">{featured.name}</span>
              <span className="text-[#f8f5ee]/75">
                {" "}
                · {featured.area ? `${featured.area}, ` : ""}
                {featured.city}
                {heroPrice ? ` · from ${heroPrice} / head` : ""}
              </span>
            </button>
            <div className="flex gap-1.5 shrink-0" aria-hidden="true">
              {Array.from({ length: dots }).map((_, i) => (
                <span key={i} className={`w-1.5 h-1.5 rounded-full ${i === activeDot ? "bg-[#d9b868]" : "bg-white/30"}`} />
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

// Cream card overlapping the bottom of the hero. Every number is computed from the live venue list.
export function HomeStats({ venueCount, cityCount, lowestPrice }) {
  const items = [
    { value: String(venueCount), label: venueCount === 1 ? "Live venue" : "Live venues" },
    { value: String(cityCount), label: cityCount === 1 ? "City" : "Cities" },
    ...(lowestPrice ? [{ value: lowestPrice, label: "Lowest price per head" }] : []),
    { value: "Official receipt", label: "with every booking", small: true },
  ];
  return (
    <div className="relative z-10 max-w-5xl mx-auto px-5 -mt-14 sm:-mt-16" data-testid="home-stats">
      <div className="bg-cg-card border border-cg-line rounded-2xl shadow-[0_18px_40px_-24px_rgba(27,23,19,0.45)] grid grid-cols-2 sm:flex sm:divide-x divide-cg-line">
        {items.map((it, i) => (
          <div
            key={it.label}
            className={`sm:flex-1 px-4 py-5 sm:py-6 text-center ${i % 2 === 1 ? "border-l border-cg-line sm:border-l-0" : ""} ${i > 1 ? "border-t border-cg-line sm:border-t-0" : ""}`}
          >
            <p className={`font-cg font-semibold text-cg-ink leading-tight [font-variant-numeric:lining-nums] ${it.small ? "text-[22px] sm:text-2xl" : "text-3xl sm:text-4xl"}`}>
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
        <h2 className="font-cg font-semibold text-4xl sm:text-5xl text-[#f8f5ee] mb-10">How booking works</h2>
        <ol className="grid sm:grid-cols-3 gap-8 sm:gap-10">
          {steps.map(([t, x], i) => (
            <li key={t} className="border-t border-[#d9b868]/50 pt-5">
              <span className="font-cg text-4xl font-semibold text-[#d9b868] [font-variant-numeric:lining-nums]">{i + 1}</span>
              <h3 className="font-cg text-2xl font-semibold text-[#f8f5ee] mt-1 mb-2">{t}</h3>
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
        <h2 className="font-cg font-semibold text-4xl sm:text-5xl text-cg-ink mb-4">Tell us your date and group size</h2>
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
