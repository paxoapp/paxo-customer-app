import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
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
// The background is a slideshow of the live venues' photos (same list and order as the venue list). The featured
// caption at the bottom is ONE button that opens the active venue. Swipe handlers live on the hero box and ignore
// pointers that start on a button or link, and the pointer is captured only after a clear horizontal drag, so taps
// on the caption and the CTAs are never intercepted.
const reduceMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const ADVANCE_MS = 4000;
const SLIDE_MS = 900;
const RESUME_MS = 6000;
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
          <span className={`hl-word${gold ? " text-paxo-gold" : ""}`}>{w}</span>
        </span>
        {i < a.length - 1 ? " " : ""}
      </span>
    ));
  return (
    <h1 ref={ref} style={SHADOW} className={`font-cg font-bold text-[44px] leading-[1.08] sm:text-[64px] max-w-2xl text-white ${phase === "pre" ? "hl-pre" : phase === "in" ? "hl-in" : ""}`}>
      {words("Book the")} {words("venue", true)} {words("without a wait")}
    </h1>
  );
}

export function HomeHero({ venues = [], active = 0, onActiveChange, imageOf, priceOf, placeOf, onOpen, onImgError }) {
  const n = venues.length;
  const cur = n ? venues[((active % n) + n) % n] : null;
  // Photo layers: the active one, plus the outgoing one while it slides away.
  const [layers, setLayers] = useState(() => (cur ? [{ idx: active, key: 0, role: "base" }] : []));
  const [caption, setCaption] = useState({ cur: active, prev: null, dir: 1, key: 0 });
  const [barKey, setBarKey] = useState(0);
  const [paused, setPaused] = useState(false);
  const dirRef = useRef(1);
  const seen = useRef(active);
  const keyRef = useRef(0);
  const resumeTimer = useRef(0);
  const ptr = useRef(null);
  const boxRef = useRef(null);
  const reduced = reduceMotion();

  const go = useCallback(
    (to, dir) => {
      if (n < 2) return;
      dirRef.current = dir;
      onActiveChange(((to % n) + n) % n);
    },
    [n, onActiveChange]
  );

  // React to a new active venue (auto-advance, swipe, or the first venue list load).
  useEffect(() => {
    if (!n) return;
    if (!layers.length) {
      setLayers([{ idx: active, key: 0, role: "base" }]);
      seen.current = active;
      setCaption({ cur: active, prev: null, dir: 1, key: 0 });
      return;
    }
    if (seen.current === active) return;
    const dir = dirRef.current;
    const k = ++keyRef.current;
    const prevIdx = seen.current;
    seen.current = active;
    setLayers((ls) => {
      const top = ls[ls.length - 1];
      if (reduced) return [{ idx: active, key: k, role: "base" }];
      return [{ ...top, role: "out", dir }, { idx: active, key: k, role: "in", dir }];
    });
    setCaption({ cur: active, prev: prevIdx, dir, key: k });
    setBarKey(k);
    dirRef.current = 1;
    if (!reduced) {
      const t = setTimeout(() => setLayers((ls) => ls.filter((l) => l.key === k).map((l) => ({ ...l, role: "base" }))), SLIDE_MS + 50);
      return () => clearTimeout(t);
    }
  }, [active, n]); // eslint-disable-line react-hooks/exhaustive-deps

  // Preload the next and previous photos so a change never shows a blank frame.
  useEffect(() => {
    if (n < 2) return;
    for (const i of [active + 1, active - 1]) {
      const src = imageOf(venues[((i % n) + n) % n]);
      if (src) {
        const im = new Image();
        im.decoding = "async";
        im.src = src;
      }
    }
  }, [active, n, venues, imageOf]);

  // Pause while the tab is hidden.
  useEffect(() => {
    const onVis = () => setPaused((p) => (document.hidden ? true : ptr.current ? p : false));
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  useEffect(() => () => clearTimeout(resumeTimer.current), []);

  // The active story bar's 4s fill drives auto-advance; the last venue goes back to the first.
  const onBarDone = () => go(active + 1, 1);

  // Swipe on the hero. Ignore pointers that start on any button or link (the caption, the CTAs, the header).
  const onPointerDown = (e) => {
    if (n < 2 || (e.button !== undefined && e.button !== 0) || e.target.closest("button, a")) return;
    ptr.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, horizontal: false, captured: false };
    clearTimeout(resumeTimer.current);
    setPaused(true);
  };
  const onPointerMove = (e) => {
    const g = ptr.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.horizontal && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
      g.horizontal = true;
      try {
        boxRef.current.setPointerCapture(e.pointerId);
        g.captured = true;
      } catch {
        /* pointer already gone */
      }
    }
  };
  const endPointer = (e) => {
    const g = ptr.current;
    if (!g || g.id !== e.pointerId) return;
    ptr.current = null;
    if (g.captured) {
      try { boxRef.current.releasePointerCapture(e.pointerId); } catch { /* released */ }
    }
    const dx = e.clientX - g.x0;
    if (e.type === "pointerup" && g.horizontal && Math.abs(dx) > 40) go(dx < 0 ? active + 1 : active - 1, dx < 0 ? 1 : -1);
    resumeTimer.current = setTimeout(() => setPaused(false), RESUME_MS);
  };

  const lines = (v) => (v ? [v.name, placeOf(v), priceOf(v) ? `from ${priceOf(v)} / head` : ""] : ["", "", ""]);
  const capCur = n ? venues[((caption.cur % n) + n) % n] : null;
  const capPrev = caption.prev != null && n ? venues[((caption.prev % n) + n) % n] : null;
  const animate = caption.key > 0 && !reduced;

  return (
    <section className="max-w-5xl mx-auto px-5 pt-5" data-testid="home-hero">
     <div
       ref={boxRef}
       className="hero-swipe relative flex flex-col justify-center min-h-[460px] sm:min-h-[520px] rounded-3xl bg-[#1b1713] text-[#f8f5ee] overflow-hidden"
       onPointerDown={onPointerDown}
       onPointerMove={onPointerMove}
       onPointerUp={endPointer}
       onPointerCancel={endPointer}
     >
      {layers.map((l) => {
        const v = venues[((l.idx % n) + n) % n];
        const src = v && imageOf(v);
        return (
          <div key={l.key} className={`hero-layer hero-layer--${l.role}`} style={{ "--dir": l.dir || 1 }} aria-hidden="true">
            {src && <img src={src} alt="" onError={onImgError} decoding="async" draggable="false" className="hero-photo" />}
          </div>
        );
      })}
      <div className="absolute inset-0 bg-gradient-to-b from-[#1b1713]/65 via-[#1b1713]/30 to-[#1b1713]/80" />
      <div className="absolute inset-0 bg-gradient-to-r from-[#1b1713]/85 via-[#1b1713]/45 to-transparent" />
      <div className="absolute inset-0 bg-[#1b1713]/30 sm:hidden" />
      <div className="relative px-5 sm:px-12 pt-8 pb-20 sm:pt-14 sm:pb-24">
        <p style={SHADOW} className="text-[11px] sm:text-[13px] font-medium uppercase tracking-[0.22em] sm:tracking-[0.28em] text-paxo-gold mb-3 sm:mb-4">Delhi · Noida · Gurugram</p>
        <Headline />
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
        {cur && (
          <div className="mt-6 sm:mt-10 max-w-md">
            {n > 1 && (
              <div className="hero-bars" aria-hidden="true">
                {venues.map((v, i) => (
                  <span key={i} className="hero-bar">
                    <span
                      key={i === active ? `a${barKey}` : "s"}
                      className={i < active ? "hero-bar__fill hero-bar__fill--done" : i === active ? "hero-bar__fill hero-bar__fill--run" : "hero-bar__fill"}
                      style={i === active ? { animationPlayState: paused ? "paused" : "running", animationDuration: `${ADVANCE_MS}ms` } : undefined}
                      onAnimationEnd={i === active ? onBarDone : undefined}
                    />
                  </span>
                ))}
              </div>
            )}
            <button type="button" onClick={() => onOpen(cur)} style={SHADOW} className="hero-caption text-left text-white hover:text-white" aria-label={`Open ${cur.name}`}>
              {lines(capCur).map((text, li) => (
                <span key={li} className={`hero-cap-mask hero-cap-line${li}`}>
                  {animate && capPrev && (
                    <span key={`o${caption.key}`} className="hero-cap-out" style={{ "--dir": caption.dir }} aria-hidden="true">
                      {lines(capPrev)[li] || " "}
                      {li === 0 && <span className="hero-cap-arrow">→</span>}
                    </span>
                  )}
                  <span key={`i${caption.key}`} className={animate ? "hero-cap-in" : ""} style={{ "--dir": caption.dir }}>
                    {text || " "}
                    {li === 0 && <span className="hero-cap-arrow" aria-hidden="true">→</span>}
                  </span>
                </span>
              ))}
            </button>
            <p className="sr-only" aria-live="polite">{`${cur.name}, ${placeOf(cur)}`}</p>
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
