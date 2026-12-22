import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { whatsappLink } from "./whatsapp";
import VenueArc from "./VenueArc";

// "Cream and Gold" pieces for the home page only (route "/", screen "browse"). Presentational: App.jsx passes in data it
// already has (the live venue list, the featured venue, the lowest price). Nothing here is hard-coded data.

export const CG_HEADING = "font-cg font-semibold text-cg-ink";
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

// Home hero: a solid cream band (#EFEBE2 in both themes) right under the header, holding the headline, the two
// actions and the curved arc of live venue cards (src/VenueArc.jsx). Same venue list and order as the venue list.
const reduceMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
let headlinePlayed = false; // the headline entrance runs once per page load

function Headline() {
  const ref = useRef(null);
  const lineCount = useRef(1);
  const [phase, setPhase] = useState(() => (headlinePlayed || reduceMotion() ? "done" : "pre"));
  useLayoutEffect(() => {
    if (phase !== "pre") return undefined;
    // Group the words into the lines the browser drew, then stagger by line.
    const words = [...ref.current.querySelectorAll(".hl-word")];
    let line = -1, top = null;
    for (const w of words) {
      const t = w.parentElement.offsetTop;
      if (top === null || Math.abs(t - top) > 4) { line += 1; top = t; }
      w.style.animationDelay = `${line * 80}ms`;
    }
    lineCount.current = line + 1;
    headlinePlayed = true;
    setPhase("in");
    return undefined;
  }, [phase]);
  // Once every line is up, drop the masks (they would clip the headline's soft shadow).
  useEffect(() => {
    if (phase !== "in") return undefined;
    const t = setTimeout(() => setPhase("done"), 700 + Math.max(0, lineCount.current - 1) * 80 + 60);
    return () => clearTimeout(t);
  }, [phase]);
  const words = (text, gold) =>
    text.split(" ").map((w, i, a) => (
      <span key={`${text}-${i}`}>
        <span className="hl-mask">
          <span className={`hl-word${gold ? " hero-cream__gold" : ""}`}>{w}</span>
        </span>
        {i < a.length - 1 ? " " : ""}
      </span>
    ));
  return (
    <h1 ref={ref} className={`hero-cream__h1 font-cg font-bold text-[44px] leading-[1.08] sm:text-[64px] max-w-2xl ${phase === "pre" ? "hl-pre" : phase === "in" ? "hl-in" : ""}`}>
      {words("Book the")} {words("venue", true)} {words("without a wait")}
    </h1>
  );
}

export function HomeHero({ venues = [], active = 0, onActiveChange, imageOf, priceOf, placeOf, onOpen }) {
  const n = venues.length;
  return (
    <section className="hero-cream" data-testid="home-hero">
      <div className="max-w-5xl mx-auto px-5 sm:px-12 pt-8 pb-20 sm:pt-14 sm:pb-24">
        <p className="hero-cream__eyebrow text-[11px] sm:text-[13px] font-medium uppercase tracking-[0.22em] sm:tracking-[0.28em] mb-3 sm:mb-4">Delhi · Noida · Gurugram</p>
        <Headline />
        <p className="hero-cream__text mt-3 sm:mt-5 text-[15px] sm:text-lg font-medium max-w-xl leading-relaxed">
          Unlimited food and drinks packages at restaurants, bars and lounges across Delhi NCR.
        </p>
        <div className="mt-5 sm:mt-8 flex flex-wrap gap-2 sm:gap-3">
          <button type="button" onClick={scrollToVenues} className={GOLD_BTN}>
            Explore venues
          </button>
          <a
            href={whatsappLink()}
            data-ga-location="hero"
            target="_blank"
            rel="noopener noreferrer"
            className="hero-cream__ghost inline-flex items-center justify-center whitespace-nowrap border text-[13px] sm:text-sm font-semibold px-4 sm:px-6 py-2.5 sm:py-3 rounded-full motion-ease"
          >
            Chat on WhatsApp
          </a>
        </div>
        {n > 0 && (
          <div className="mt-4 sm:mt-8 -mx-5 sm:-mx-12">
            <VenueArc venues={venues} active={active} onActiveChange={onActiveChange} imageOf={imageOf} priceOf={priceOf} placeOf={placeOf} onOpen={onOpen} />
          </div>
        )}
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
        <a href={whatsappLink()} data-ga-location="home_contact" target="_blank" rel="noopener noreferrer" className={GOLD_BTN}>
          Chat with us on WhatsApp
        </a>
      </div>
    </section>
  );
}
